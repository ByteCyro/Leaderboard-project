import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  fixtureStore as createStore,
  integrationTest,
  fixtureDatabase,
} from "./database-fixture.mjs";

async function student(store, handle, extra = {}) {
  const id = "demo:" + handle;
  await store.saveProfile(id, { name: handle.toUpperCase(), handle, ...extra });
  return id;
}

async function buy(store, id, packId = "100-xp") {
  return await store.settle((await store.createOrder(id, packId)).id);
}

integrationTest(
  "XP packs add to the total at a server-set price even for the current leader",
  async (t) => {
    let time = 1000;
    const store = await createStore({ now: () => time++ });
    t.after(async () => await store.close());
    const rahul = await student(store, "rahul");
    const arnav = await student(store, "arnav");
    assert.deepEqual((await store.board()).slots, []);
    assert.equal((await store.profile(arnav)).xp, 0);
    const order = await store.createOrder(arnav, "500-xp");
    assert.equal(order.amountPaise, 5000);
    assert.equal(order.xp, 500);
    assert.equal(order.rank, null);
    assert.equal((await store.profile(arnav)).rank, null);
    await buy(store, rahul, "1000-xp");
    assert.equal((await store.settle(order.id)).status, "credited");
    assert.equal((await store.profile(arnav)).rank, 2);
    await buy(store, arnav, "1000-xp");
    await buy(store, arnav);
    assert.equal((await store.profile(arnav)).xp, 1600);
    assert.deepEqual(
      (await store.board()).slots.map((slot) => [
        slot.rank,
        slot.profile.handle,
      ]),
      [
        [1, "arnav"],
        [2, "rahul"],
      ],
    );
    assert.equal((await store.receipts(arnav)).length, 3);
  },
);

integrationTest(
  "equal totals favor the student who reached that XP first",
  async (t) => {
    const store = await createStore({ now: () => 100 });
    t.after(async () => await store.close());
    const first = await student(store, "zoya");
    const second = await student(store, "anika");
    await buy(store, first);
    await buy(store, second);
    assert.deepEqual(
      (await store.board()).slots.map((slot) => slot.profile.id),
      [(await store.profile(first)).id, (await store.profile(second)).id],
    );
    await store.saveProfile(first, { name: "Zoya Mir" });
    assert.equal((await store.profile(first)).rank, 1);
  },
);

integrationTest(
  "free tasks check the saved profile, award once per task, and reset the slogan task at midnight IST",
  async (t) => {
    let time = Date.UTC(2026, 11, 11, 18, 29);
    const store = await createStore({ now: () => time });
    t.after(async () => await store.close());
    const id = await student(store, "glow");
    await assert.rejects(async () => await store.collectTask(id, "bio"), {
      status: 409,
    });
    await assert.rejects(async () => await store.collectTask(id, "unknown"), {
      status: 404,
    });
    await store.saveProfile(id, {
      bio: "Building a timetable app.",
      linkUrl: "https://example.org/project",
      slogan: "Studio today.",
    });
    assert.deepEqual(
      (await store.xpHub(id)).tasks.map((task) => task.status),
      ["ready", "ready", "ready"],
    );
    assert.deepEqual(await store.collectTask(id, "bio"), {
      xp: 100,
      totalXp: 100,
      awarded: true,
    });
    assert.deepEqual(await store.collectTask(id, "link"), {
      xp: 150,
      totalXp: 250,
      awarded: true,
    });
    assert.deepEqual(await store.collectTask(id, "slogan"), {
      xp: 25,
      totalXp: 275,
      awarded: true,
    });
    assert.deepEqual(await store.collectTask(id, "slogan"), {
      xp: 25,
      totalXp: 275,
      awarded: false,
    });
    time += 60_000;
    assert.equal(
      (await store.xpHub(id)).tasks.find((task) => task.id === "slogan").status,
      "todo",
    );
    await assert.rejects(async () => await store.collectTask(id, "slogan"), {
      status: 409,
    });
    await store.saveProfile(id, { bio: "", slogan: "New sketchbook." });
    assert.equal((await store.collectTask(id, "bio")).awarded, false);
    assert.deepEqual(await store.collectTask(id, "slogan"), {
      xp: 25,
      totalXp: 300,
      awarded: true,
    });
    assert.equal((await store.board()).slots[0].profile.xp, 300);
    assert.equal((await store.board()).recent.length, 4);
  },
);

integrationTest(
  "concurrent Postgres writers settle a repeated capture only once across pools",
  async (t) => {
    const key = "capture-race";
    const db = await fixtureDatabase(key);
    const otherDb = await fixtureDatabase(key);
    const store = await createStore({ db });
    const other = await createStore({ db: otherDb });
    t.after(async () => {
      await db.close();
      await otherDb.close();
    });
    const a = await student(store, "first");
    const b = await student(store, "second");
    const x = await store.createOrder(a, "1000-xp");
    const y = await store.createOrder(b, "1000-xp");
    assert.deepEqual(
      (
        await Promise.all([
          store.settle(x.id),
          other.settle(x.id),
          other.settle(y.id),
        ])
      ).map((o) => o.status),
      ["credited", "credited", "credited"],
    );
    assert.equal((await store.profile(a)).xp, 1000);
    assert.equal((await store.profile(b)).xp, 1000);
  },
);

integrationTest(
  "hidden profiles retain XP, leave the podium and cannot receive additional awards",
  async (t) => {
    const store = await createStore();
    t.after(async () => await store.close());
    const first = await student(store, "first");
    const second = await student(store, "second", { bio: "Campus projects." });
    await buy(store, second);
    const a = await store.createOrder(first, "100-xp");
    const b = await store.createOrder(second, "100-xp");
    assert.equal((await store.bindProviderOrder(a.id, "provider-a")).id, a.id);
    assert.equal((await store.byProviderOrder("provider-a")).id, a.id);
    await assert.rejects(
      async () => await store.bindProviderOrder(b.id, "provider-a"),
      { status: 409 },
    );
    await store.report(first, "second", "Please review this profile.");
    await assert.rejects(async () => await store.setPick("second"), {
      status: 409,
    });
    await store.saveProfile(second, { pickOptIn: true });
    await store.setPick("second");
    await store.saveProfile(second, { pickOptIn: false });
    assert.equal((await store.board()).pick, null);
    await store.saveProfile(second, { pickOptIn: true });
    await store.setPick("second");
    await store.moderate("second", true);
    assert.equal((await store.settle(b.id)).status, "refunded");
    assert.equal(await store.findProfile("second"), null);
    assert.equal((await store.board()).slots.length, 0);
    assert.equal((await store.board()).pick, null);
    assert.equal((await store.adminData()).reports[0].status, "resolved");
    await assert.rejects(async () => await store.collectTask(second, "bio"), {
      status: 403,
    });
    await assert.rejects(
      async () => await store.saveProfile(second, { name: "Different name" }),
      { status: 403 },
    );
    await store.moderate("second", false);
    assert.equal((await store.profile(second)).xp, 100);
    assert.equal((await store.profile(second)).rank, 1);
  },
);

integrationTest(
  "slogans and recent activity expire while earned XP and campus rank persist",
  async (t) => {
    let time = Date.UTC(2026, 11, 1);
    const store = await createStore({ now: () => time });
    t.after(async () => await store.close());
    const id = await student(store, "glow", {
      bio: "Always here.",
      slogan: "Open studio today.",
    });
    await buy(store, id);
    time += 12 * 3_600_000;
    await store.saveProfile(id, { bio: "New bio" });
    assert.equal((await store.profile(id)).slogan, "Open studio today.");
    time += 12 * 3_600_000;
    assert.equal((await store.profile(id)).slogan, "");
    assert.equal((await store.board()).recent.length, 0);
    assert.equal((await store.board()).slots[0].profile.xp, 100);
    await store.saveProfile(id, { slogan: "Open studio today." });
    assert.equal((await store.profile(id)).slogan, "Open studio today.");
  },
);

integrationTest(
  "invalid pack IDs and profile inputs leave the previous records intact",
  async (t) => {
    const store = await createStore();
    t.after(async () => await store.close());
    const id = await student(store, "holder", {
      instagram: "https://www.instagram.com/sample.name/",
      linkUrl: "https://example.org/project",
      avatar: "/avatars/" + "a".repeat(64),
      xp: 100000,
    });
    assert.equal((await store.profile(id)).instagram, "sample.name");
    assert.equal((await store.profile(id)).xp, 0);
    await assert.rejects(
      async () =>
        await store.saveProfile("other", { handle: "HOLDER", name: "Other" }),
      { status: 409 },
    );
    await assert.rejects(
      async () =>
        await store.saveProfile(id, { linkUrl: "javascript:alert(1)" }),
      { status: 400 },
    );
    assert.equal(
      (await store.profile(id)).linkUrl,
      "https://example.org/project",
    );
    for (const packId of ["", "10000-xp", 1000, null]) {
      await assert.rejects(async () => await store.createOrder(id, packId), {
        status: 400,
      });
    }
    await assert.rejects(
      async () => await store.createOrder("unknown", "100-xp"),
      { status: 404 },
    );
    assert.equal((await store.receipts(id)).length, 0);
  },
);

integrationTest(
  "only the highest 1,000 totals rank and other students keep their XP",
  async (t) => {
    let time = 1;
    const store = await createStore({ now: () => time++ });
    t.after(async () => await store.close());
    const lowest = await student(store, "lowest");
    await buy(store, lowest);
    for (let i = 0; i < 1000; i++)
      await buy(store, await student(store, "student" + i), "500-xp");
    const { slots } = await store.board();
    assert.equal(slots.length, 1000);
    assert.equal(slots[0].profile.handle, "student0");
    assert.equal(slots.at(-1).profile.handle, "student999");
    assert.equal((await store.profile(lowest)).rank, null);
    assert.equal((await store.profile(lowest)).xp, 100);
    await buy(store, lowest, "1000-xp");
    assert.equal((await store.profile(lowest)).rank, 1);
  },
);

integrationTest(
  "the fictional board seeds a podium and activity without recording purchases",
  async (t) => {
    const store = await createStore({ seedDemo: true });
    t.after(async () => await store.close());
    const { slots, recent, pick } = await store.board();
    assert.deepEqual(
      slots.slice(0, 3).map((row) => row.profile.handle),
      ["aanya", "kabir", "meera"],
    );
    assert.ok(slots.length > 15);
    assert.equal(recent[0].profile.id, slots[0].profile.id);
    assert.equal(pick.handle, "isha");
    assert.deepEqual(await store.receipts("sample-aanya"), []);
  },
);
