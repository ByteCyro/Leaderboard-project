import assert from "node:assert/strict";
import test from "node:test";
import { createBoardMotion, watchMotion } from "../public/motion.js";
import {
  fixtureApplication as createApplication,
  integrationTest,
} from "./database-fixture.mjs";

function browser(t) {
  const media = Object.assign(new EventTarget(), { matches: false });
  const values = new Map();
  const window = Object.assign(new EventTarget(), {
    innerHeight: 800,
    matchMedia: () => media,
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  });
  const document = Object.assign(new EventTarget(), {
    hidden: false,
    documentElement: { dataset: {} },
    querySelector: () => null,
  });
  for (const [key, value] of Object.entries({ window, document })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    });
  }
  return { media, window, document };
}

test("a saved pause survives reloads; a device preference also stops existing motion", (t) => {
  const { media, window, document } = browser(t);
  const states = [];
  const first = watchMotion((value) => states.push(value));
  first.toggle();
  assert.equal(window.localStorage.getItem("spotlight.motion"), "off");
  first.dispose();
  const second = watchMotion((value) => states.push(value));
  assert.equal(document.documentElement.dataset.motion, "off");
  second.toggle();
  media.matches = true;
  media.dispatchEvent(new Event("change"));
  second.toggle();
  assert.equal(second.enabled(), false);
  media.matches = false;
  media.dispatchEvent(new Event("change"));
  assert.deepEqual(states, [true, false, false, true, false, true]);
  second.dispose();
});

test("only a moved visible student animates; paused and unsupported transitions still commit exactly once", async (t) => {
  const { document } = browser(t);
  const animations = [];
  function row(id, rank, y) {
    return {
      dataset: { studentId: id, rank },
      y,
      getBoundingClientRect() {
        return { top: this.y, bottom: this.y + 64 };
      },
      animate(keyframes) {
        animations.push([id, keyframes]);
        return { finished: Promise.resolve(), cancel() {} };
      },
    };
  }
  const rows = [row("a", "1", 200), row("b", "2", 264), row("c", "3", 328)];
  const root = {
    querySelector: (selector) =>
      selector === "tr[data-student-id]" ? rows[0] : null,
    querySelectorAll: (selector) =>
      selector === "tr[data-student-id]" ? rows : [],
  };
  const motion = createBoardMotion(root);
  const old = motion.captureRows();
  rows[0].dataset.rank = "2";
  rows[0].y = 264;
  rows[1].dataset.rank = "1";
  rows[1].y = 200;
  motion.moveRows(old);
  assert.deepEqual(
    animations.map(([id, frames]) => [id, frames[0].transform]),
    [
      ["a", "translateY(-64px)"],
      ["b", "translateY(64px)"],
    ],
  );
  let commits = 0;
  document.startViewTransition = () => {
    throw new Error("Snapshot unavailable");
  };
  await motion.changePage(() => {
    commits++;
  });
  motion.toggle();
  assert.equal(motion.captureRows().size, 0);
  document.startViewTransition = () =>
    assert.fail("A paused page should commit immediately");
  await motion.changePage(() => {
    commits++;
  });
  assert.equal(commits, 2);
  motion.dispose();
});

test("rapid profile changes capture one named portrait and commit only the latest route", async (t) => {
  const { document } = browser(t);
  const avatars = ["aanya", "kabir"].map((handle) => ({
    handle,
    style: {
      viewTransitionName: "",
      removeProperty() {
        this.viewTransitionName = "";
      },
    },
  }));
  const root = {
    contains: (element) => avatars.includes(element),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const motion = createBoardMotion(root);
  const captures = [],
    commits = [];
  const named = () =>
    avatars
      .filter((avatar) => avatar.style.viewTransitionName)
      .map((avatar) => avatar.handle);
  document.startViewTransition = (update) => {
    const frame = Promise.withResolvers(),
      end = Promise.withResolvers();
    const updated = frame.promise.then(update);
    captures.push({
      names: named(),
      update: frame.resolve,
      finish: end.resolve,
    });
    return {
      ready: updated,
      updateCallbackDone: updated,
      finished: end.promise,
      skipTransition: frame.resolve,
    };
  };
  const open = (avatar) =>
    motion.changePage(() => commits.push(avatar.handle), avatar.handle, avatar);
  const first = open(avatars[0]);
  const second = open(avatars[1]);
  assert.deepEqual(
    captures.map((capture) => capture.names),
    [["aanya"], ["kabir"]],
  );
  await first;
  captures[0].finish();
  await Promise.resolve();
  assert.deepEqual(named(), ["kabir"]);
  captures[1].update();
  await second;
  captures[1].finish();
  await Promise.resolve();
  assert.deepEqual(commits, ["kabir"]);
  assert.deepEqual(named(), []);

  const pending = open(avatars[0]);
  motion.toggle();
  await pending;
  assert.deepEqual(commits, ["kabir", "aanya"]);
  assert.deepEqual(named(), []);
  captures[2].finish();
  motion.dispose();
});

integrationTest(
  "the poster and font revalidate without downloading again; user sessions stay private",
  async (t) => {
    const app = await createApplication({
      env: {},
      dataDir: ":memory:",
      seedDemo: false,
    });
    t.after(() => app.close());
    const get = (path, options) =>
      app.handle(new Request("http://localhost:3000" + path, options));
    for (const path of ["/art/spotlight-crystal.webp", "/fonts/inter.woff2"]) {
      const file = await get(path);
      assert.equal(file.status, 200);
      assert.ok((await file.arrayBuffer()).byteLength > 1000);
      const tag = file.headers.get("etag");
      assert.ok(tag);
      const cached = await get(path, { headers: { "If-None-Match": tag } });
      assert.equal(cached.status, 304);
      assert.equal((await cached.arrayBuffer()).byteLength, 0);
    }
    assert.equal(
      (await get("/api/session")).headers.get("cache-control"),
      "no-store",
    );
  },
);
