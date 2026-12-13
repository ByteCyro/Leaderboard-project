import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createApplication } from "../server/application.mjs";
import { createDatabase } from "../server/database.mjs";
import { createStorage } from "../server/storage.mjs";
import { videoPerk, videoUpgrade, videoPlans } from "../server/shop.mjs";
import {
  artworkSource,
  bannerArt,
  videoSource,
  cosmeticVideo,
} from "../public/cosmetics.js";

// Exercise the real HTTP handler, store, validators, and Supabase Storage client.
// Only the SQL transport and remote Storage HTTP service are fixtures; these
// checks do not substitute for the separate PostgreSQL integration suite.
async function mediaFixture() {
  const time = Date.parse("2027-01-10T12:00:00Z");
  const userId = "demo:media-owner";
  const token = "c".repeat(64);
  const hash = createHash("sha256").update(token).digest("hex");
  const profile = {
    id: userId,
    public_id: "e3df3ac1-285b-4f47-ad80-6e404dce1e2b",
    handle: "media-owner",
    name: "Media owner",
    bio: "",
    slogan: "",
    slogan_at: 0,
    course: "",
    year: "",
    instagram: "",
    link_label: "",
    link_url: "",
    frame: "classic",
    avatar: "",
    hidden: 0,
    pick_opt_in: 0,
    xp: 0,
  };
  const session = {
    hash,
    user_id: userId,
    name: profile.name,
    avatar: "",
    admin: 1,
    auth_at: time,
    mfa_at: null,
    last_seen: time,
    expires: time + 3600000,
  };
  const assets = new Map(),
    details = new Map(),
    catalog = new Map(),
    videos = new Map(),
    equipped = new Map();
  const perks = new Set();
  const sqlCalls = [],
    storageCalls = [],
    objects = new Map();
  const result = (rows) => ({
    rows: rows.filter(Boolean),
    rowCount: rows.filter(Boolean).length,
  });
  const detail = (id) => {
    const row = details.get(id);
    if (!row) return undefined;
    return {
      id: row.item_id,
      category: row.category,
      name: row.name,
      description: row.description,
      assetId: row.asset_id,
      animated: assets.get(row.asset_id)?.animated,
    };
  };
  const visible = (id, viewer) => {
    const clip = videos.get(id);
    return clip &&
      (viewer === clip.user_id || [...equipped.values()].includes(id))
      ? clip
      : undefined;
  };
  async function query(sql, values = []) {
    const q = sql.replace(/\s+/g, " ").trim();
    sqlCalls.push({ sql: q, values });
    if (/^(BEGIN|COMMIT|ROLLBACK|SELECT set_config|SELECT pg_advisory)/.test(q))
      return result([]);
    if (q.startsWith("SELECT value FROM settings"))
      return result([{ value: "empty" }]);
    if (q.startsWith("SELECT value FROM account_settings"))
      return result([{ value: "fixture-policy" }]);
    if (q.startsWith("SELECT * FROM sessions"))
      return result(values[0] === hash ? [session] : []);
    if (q.startsWith("SELECT * FROM profiles WHERE id"))
      return result(values[0] === userId ? [profile] : []);
    if (q.includes("WHERE p.handle ="))
      return result(
        values[0] === profile.handle
          ? [
              {
                ...profile,
                cosmetics: "{}",
                cosmetic_art: "{}",
                videos: JSON.stringify(Object.fromEntries(equipped)),
              },
            ]
          : [],
      );
    if (q.startsWith("SELECT 1 FROM owned_cosmetics"))
      return result(perks.has(values[1]) ? [{ one: 1 }] : []);
    if (q.startsWith("SELECT slot FROM profile_videos"))
      return result(
        [...videos.values()]
          .filter((v) => v.user_id === values[0] && v.slot <= values[1])
          .map((v) => ({ slot: v.slot })),
      );
    if (q.startsWith("SELECT slot,duration_ms")) {
      const v = videos.get(values[1]);
      return result(
        v && v.user_id === values[0]
          ? [
              {
                slot: v.slot,
                durationMs: v.duration_ms,
                byteSize: v.byte_size,
                storage_url: v.storage_url,
              },
            ]
          : [],
      );
    }
    if (q.startsWith("SELECT v.byte_size")) {
      const v = visible(...values);
      return result(v ? [{ size: v.byte_size }] : []);
    }
    if (q.startsWith("SELECT v.storage_url")) {
      const v = visible(...values);
      return result(v ? [{ storage_url: v.storage_url }] : []);
    }
    if (q.startsWith("SELECT d.item_id"))
      return result(
        q.includes("WHERE d.item_id=")
          ? [detail(values[0])]
          : [...details.keys()].map(detail),
      );
    if (q.startsWith("SELECT mime,byte_size")) {
      const a = assets.get(values[0]);
      return result(
        a
          ? [{ mime: a.mime, size: a.byte_size, storage_url: a.storage_url }]
          : [],
      );
    }
    if (q === "SELECT * FROM shop_catalog")
      return result([...catalog.values()]);
    if (
      q.startsWith("SELECT item_id FROM owned_cosmetics") ||
      q.startsWith("SELECT item_id FROM equipped_cosmetics") ||
      q.startsWith("SELECT id,item_id,amount_paise")
    )
      return result([]);
    if (q.startsWith("SELECT placement,video_id"))
      return result(
        [...equipped].map(([placement, id]) => ({ placement, id })),
      );
    if (q.startsWith("SELECT id,slot,title,duration_ms"))
      return result(
        [...videos.values()].map((v) => ({
          id: v.id,
          slot: v.slot,
          title: v.title,
          durationMs: v.duration_ms,
          byteSize: v.byte_size,
        })),
      );
    if (q.startsWith("INSERT INTO artwork_assets")) {
      const keys = [
        "id",
        "mime",
        "animated",
        "width",
        "height",
        "byte_size",
        "storage_url",
      ];
      assets.set(
        values[0],
        Object.fromEntries(keys.map((key, i) => [key, values[i]])),
      );
      return result([{}]);
    }
    if (q.startsWith("INSERT INTO shop_item_details")) {
      const keys = ["item_id", "category", "name", "description", "asset_id"];
      details.set(
        values[0],
        Object.fromEntries(keys.map((key, i) => [key, values[i]])),
      );
      return result([{}]);
    }
    if (q.startsWith("INSERT INTO shop_catalog")) {
      catalog.set(values[0], {
        item_id: values[0],
        amount_paise: values[1],
        active: values[2],
      });
      return result([{}]);
    }
    if (q.startsWith("INSERT INTO profile_videos")) {
      const keys = [
        "id",
        "user_id",
        "slot",
        "title",
        "duration_ms",
        "byte_size",
        "storage_url",
      ];
      videos.set(
        values[0],
        Object.fromEntries(keys.map((key, i) => [key, values[i]])),
      );
      return result([{}]);
    }
    if (q.startsWith("INSERT INTO equipped_videos")) {
      equipped.set(values[1], values[2]);
      return result([{}]);
    }
    if (q.startsWith("DELETE FROM equipped_videos")) {
      equipped.delete(values[1]);
      return result([]);
    }
    if (
      q.startsWith("DELETE FROM equipped_cosmetics") ||
      q.startsWith("DELETE FROM sessions WHERE admin=1")
    )
      return result([]);
    if (
      q.startsWith("INSERT INTO admin_activity") ||
      q.startsWith("INSERT INTO account_settings")
    )
      return result([{}]);
    if (q.startsWith("INSERT INTO request_limits"))
      return result([{ count: 1, expires: time + 600000 }]);
    throw new Error("Unexpected fixture SQL: " + q);
  }
  const client = { query, release() {} };
  const db = createDatabase(
    {},
    { schema: "spotlight_practice", pool: { connect: async () => client } },
  );
  const storageOrigin = "https://media-fixture.supabase.co";
  const fetchImpl = async (url, options) => {
    storageCalls.push({ url, options });
    assert.equal(options.headers.Authorization, "Bearer server-only-key");
    assert.equal(options.redirect, "error");
    const path = new URL(url).pathname;
    if (path === "/storage/v1/bucket/media")
      return Response.json({ public: false, file_size_limit: 24 * 1024 ** 2 });
    if (options.method === "POST") {
      assert.match(
        path,
        /^\/storage\/v1\/object\/media\/spotlight_practice\/(artwork|videos)\//,
      );
      objects.set(path, Buffer.from(options.body));
      return Response.json({ Key: path });
    }
    const bytes = objects.get(
      path.replace("/object/authenticated/", "/object/"),
    );
    if (!bytes) return new Response(null, { status: 404 });
    if (options.headers.Range) {
      const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(options.headers.Range);
      return new Response(bytes.subarray(Number(start), Number(end) + 1), {
        status: 206,
      });
    }
    return new Response(bytes);
  };
  const storage = createStorage({
    db,
    env: {
      SUPABASE_URL: storageOrigin,
      SUPABASE_SERVICE_ROLE_KEY: "server-only-key",
      SUPABASE_STORAGE_BUCKET: "media",
    },
    fetchImpl,
  });
  const app = await createApplication({
    env: { APP_ORIGIN: "http://localhost:3000", ENABLE_DEMO_ADMIN: "1" },
    database: db,
    storage,
    now: () => time,
    seedDemo: false,
    logger: { info() {}, error() {} },
  });
  async function request(
    path,
    { owner = true, method = "GET", body, headers = {} } = {},
  ) {
    const sent = new Headers(headers);
    if (owner) sent.set("cookie", "spotlight_session=" + token);
    if (method !== "GET" && method !== "HEAD") {
      sent.set("Origin", "http://localhost:3000");
      sent.set("X-Spotlight-Request", "1");
    }
    if (body && !(body instanceof FormData) && !Buffer.isBuffer(body)) {
      sent.set("Content-Type", "application/json");
      body = JSON.stringify(body);
    }
    return app.handle(
      new Request("http://localhost:3000" + path, {
        method,
        body,
        headers: sent,
      }),
      { peerIp: "127.0.0.1" },
    );
  }
  return {
    request,
    assets,
    details,
    videos,
    perks,
    equipped,
    storageCalls,
    sqlCalls,
  };
}

const sample = readFileSync(
  new URL("./fixtures/profile-video.mp4", import.meta.url),
);
function timedVideo(seconds, headerSeconds = seconds) {
  const clip = Buffer.from(sample);
  for (const [box, offset] of [
    ["mvhd", 20],
    ["mdhd", 20],
    ["tkhd", 24],
  ])
    clip.writeUInt32BE(headerSeconds * 6000, clip.indexOf(box) + offset);
  clip.writeUInt32BE(seconds * 1000, clip.indexOf("stts") + 16);
  return clip;
}

test("admin custom banners and nameplates upload to Storage, persist artwork metadata, and render through the artwork route", async () => {
  const f = await mediaFixture();
  const image = readFileSync(
    new URL("../public/art/mark.png", import.meta.url),
  );
  for (const [index, category] of ["banner", "nameplate"].entries()) {
    const form = new FormData();
    form.set(
      "fields",
      JSON.stringify({
        creationKey: `f3cc7e4a-a07a-4b8b-8c53-00bf7732468${index}`,
        category,
        name: "Custom " + category,
        description: "Uploaded artwork",
        amountPaise: 4500,
        active: true,
      }),
    );
    form.set("artwork", new Blob([image], { type: "image/png" }), "art.png");
    const denied = await f.request("/api/admin/shop/items", {
      owner: false,
      method: "POST",
      body: form,
    });
    assert.equal(denied.status, 401);
    const response = await f.request("/api/admin/shop/items", {
      method: "POST",
      body: form,
    });
    const body = await response.json();
    assert.equal(response.status, 201, JSON.stringify(body));
    const details = f.details.get(body.id),
      asset = f.assets.get(details.asset_id);
    assert.equal(details.category, category);
    assert.equal(asset.byte_size, image.length);
    assert.match(
      asset.storage_url,
      /\/object\/public\/media\/spotlight_practice\/artwork\//,
    );
    assert.equal(Object.hasOwn(asset, "data"), false);
    const path = artworkSource(asset.id);
    const media = await f.request(path, { owner: false });
    assert.equal(media.status, 200);
    assert.equal(media.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await media.arrayBuffer()), image);
    const head = await f.request(path, { owner: false, method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    const shop = await (await f.request("/api/shop", { owner: false })).json();
    const item = shop.items.find((i) => i.id === body.id);
    assert.equal(item.art.id, asset.id);
    assert.ok(bannerArt(item.id, item.art).includes(path));
  }
  assert.equal(
    f.storageCalls.filter((c) => c.options.method === "POST").length,
    2,
  );
  const badForm = new FormData();
  badForm.set(
    "fields",
    JSON.stringify({
      category: "banner",
      name: "Bad",
      amountPaise: 100,
      active: true,
    }),
  );
  badForm.set("artwork", new Blob(["<svg/>"]), "bad.svg");
  assert.equal(
    (
      await f.request("/api/admin/shop/items", {
        method: "POST",
        body: badForm,
      })
    ).status,
    415,
  );
  assert.equal(f.assets.size, 2);
});

test("video uploads enforce 30/60 second perks, store remote metadata, and stream private/equipped placements with Range support", async () => {
  const f = await mediaFixture();
  const upload = (bytes, owner = true) =>
    f.request("/api/me/videos?title=Custom", {
      owner,
      method: "POST",
      body: bytes,
      headers: { "Content-Type": "video/mp4" },
    });
  assert.equal((await upload(sample, false)).status, 401);
  assert.equal((await upload(sample)).status, 403);
  f.perks.add(videoPerk);
  assert.equal((await upload(timedVideo(31, 3))).status, 400);
  assert.equal((await upload(Buffer.from("fake MP4"))).status, 415);
  const overSize = await f.request("/api/me/videos", {
    method: "POST",
    body: sample,
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(videoPlans[videoPerk].maxBytes + 1),
    },
  });
  assert.equal(overSize.status, 413);
  assert.equal(f.videos.size, 0);
  assert.equal(
    f.storageCalls.filter((c) => c.options.method === "POST").length,
    0,
  );
  const standard = timedVideo(30);
  let response = await upload(standard);
  let body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  const id = body.video.id,
    row = f.videos.get(id),
    path = videoSource(id);
  assert.equal(row.duration_ms, 30000);
  assert.equal(row.byte_size, standard.length);
  assert.match(
    row.storage_url,
    /\/object\/public\/media\/spotlight_practice\/videos\//,
  );
  assert.equal(Object.hasOwn(row, "data"), false);
  assert.equal((await f.request(path, { owner: false })).status, 404);
  assert.equal((await f.request(path, { method: "HEAD" })).status, 200);
  for (const placement of ["nameplate", "banner"]) {
    const equip = await f.request(`/api/me/videos/${id}/equip`, {
      method: "POST",
      body: { placement },
    });
    assert.equal(equip.status, 200, await equip.text());
    const profile = await (
      await f.request("/api/profiles/media-owner", { owner: false })
    ).json();
    assert.equal(profile.profile.videos[placement], id);
    assert.ok(cosmeticVideo(profile.profile.videos[placement]).includes(path));
  }
  const streamed = await f.request(path, {
    owner: false,
    headers: { Range: "bytes=4-11" },
  });
  assert.equal(streamed.status, 206);
  assert.equal(
    streamed.headers.get("content-range"),
    `bytes 4-11/${standard.length}`,
  );
  assert.equal(streamed.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(
    Buffer.from(await streamed.arrayBuffer()),
    standard.subarray(4, 12),
  );
  assert.equal(
    (
      await f.request(path, {
        owner: false,
        headers: { Range: "bytes=999999-" },
      })
    ).status,
    416,
  );
  const full = await f.request(path, { owner: false });
  assert.equal(full.status, 200);
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), standard);
  f.perks.add(videoUpgrade);
  assert.equal((await upload(timedVideo(61))).status, 400);
  response = await upload(timedVideo(60));
  body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  assert.equal(f.videos.get(body.video.id).duration_ms, 60000);
  for (let index = 0; index < 4; index++) {
    assert.equal((await upload(sample)).status, 201);
  }
  assert.equal((await upload(sample)).status, 409);
  assert.equal(f.videos.size, videoPlans[videoUpgrade].slots);
  f.perks.delete(videoUpgrade);
  assert.equal(
    (
      await f.request(`/api/me/videos/${body.video.id}/equip`, {
        method: "POST",
        body: { placement: "banner" },
      })
    ).status,
    403,
  );
  assert.equal(
    f.storageCalls.filter((c) => c.options.method === "POST").length,
    6,
  );
  assert.ok(
    f.storageCalls.some((c) => c.options.headers.Range === "bytes=4-11"),
  );
});
