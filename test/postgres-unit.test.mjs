import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import {
  createDatabase,
  databaseSchema,
  statements,
} from "../server/database.mjs";
import { createStorage } from "../server/storage.mjs";
import { providerConfig } from "../server/providers.mjs";
import { clientAddress } from "../server/http.mjs";
import { cleanAvatar } from "../server/store.mjs";

function transport({ failSql } = {}) {
  const calls = [];
  const clients = [];
  let active = 0;
  let maxActive = 0;
  const pool = {
    connect: async () => {
      let busy = false;
      const client = {
        query: async (sql, values) => {
          assert.equal(busy, false, "queries on one client must never overlap");
          busy = true;
          maxActive = Math.max(maxActive, ++active);
          calls.push({ client, sql, values });
          try {
            await setImmediate();
            if (sql === failSql) throw new Error("reject mutation");
            return { rows: [{ id: 42 }], rowCount: 1 };
          } finally {
            busy = false;
            active--;
          }
        },
        release() {
          assert.equal(busy, false, "release must wait for pending queries");
          calls.push({ client, sql: "release" });
        },
      };
      clients.push(client);
      return client;
    },
  };
  return {
    pool,
    calls,
    clients,
    get maxActive() {
      return maxActive;
    },
  };
}

test("Postgres transactions retain one connection across awaits and nested operations", async () => {
  const wire = transport();
  const db = createDatabase({}, { pool: wire.pool, schema: "test_board" });
  const gate = Promise.withResolvers();
  const first = db.transaction(
    async () => {
      await db.query("SELECT $1", "private-value");
      gate.resolve();
      await Promise.resolve();
      await Promise.all([
        db.transaction(() => db.query("SELECT $1", 7)),
        db.query("SELECT $1", 8),
      ]);
      return 5;
    },
    { lock: "board" },
  );
  await gate.promise;
  await db.query("SELECT $1", "independent");
  assert.equal(await first, 5);
  const inside = wire.calls.filter(
    (c) => [7, 8, "private-value"].includes(c.values?.[0]),
  );
  assert.equal(inside.length, 3);
  assert.ok(inside.every((call) => call.client === inside[0].client));
  assert.notEqual(
    inside[0].client,
    wire.calls.find((c) => c.values?.[0] === "independent").client,
  );
  assert.equal(wire.calls.filter((c) => c.sql === "BEGIN").length, 1);
  assert.equal(wire.calls.filter((c) => c.sql === "COMMIT").length, 1);
  assert.equal(wire.calls.filter((c) => c.sql === "release").length, 2);
  assert.equal(wire.maxActive, 2, "separate pooled clients can run in parallel");
});

test("a rolled-back upload schedules cleanup on the same available connection", async () => {
  const wire = transport({ failSql: "SELECT fail" });
  const db = createDatabase({}, { pool: wire.pool, schema: "test_board" });
  await assert.rejects(
    db.transaction(async () => {
      db.onRollback(() =>
        Promise.all([
          db.query("INSERT cleanup VALUES($1)", "object-key"),
          db.query("INSERT cleanup VALUES($1)", "other-object-key"),
        ]),
      );
      await db.query("INSERT media VALUES($1)", "metadata");
      await Promise.all([db.query("SELECT fail"), db.query("SELECT pending")]);
    }),
    /reject mutation/,
  );
  const rollback = wire.calls.findIndex((c) => c.sql === "ROLLBACK");
  const cleanup = wire.calls.findIndex((c) =>
    c.sql.startsWith("INSERT cleanup"),
  );
  assert.ok(rollback < cleanup);
  const pending = wire.calls.findIndex((c) => c.sql === "SELECT pending");
  assert.ok(pending >= 0 && pending < rollback);
  assert.equal(wire.calls.filter((c) => c.sql === "COMMIT").length, 0);
  assert.equal(wire.calls.at(-1).sql, "release");
  assert.equal(
    wire.calls.filter((c) => c.sql.startsWith("INSERT cleanup")).length,
    2,
  );
  assert.equal(wire.clients.length, 1);
  assert.throws(() => db.onRollback(() => {}), /require a transaction/);
});

test("Postgres parameter values remain separate from SQL, and identity results drive XP ordering", async () => {
  const wire = transport();
  const db = createDatabase({}, { pool: wire.pool, schema: "test_board" });
  const malicious = "x'); DROP TABLE profiles; --";
  const result = await statements(db)(
    "INSERT INTO profiles(name) VALUES($1) RETURNING id",
  ).run(malicious);
  assert.deepEqual(result, { changes: 1, lastInsertRowid: 42 });
  const call = wire.calls.find((c) => c.sql.startsWith("INSERT"));
  assert.equal(call.values[0], malicious);
  assert.ok(!call.sql.includes(malicious));
  assert.throws(
    () => createDatabase({}, { pool: wire.pool, schema: "x;drop" }),
    /Invalid database schema/,
  );
});

test("practice, production, preview and test checkout schemas remain separate", () => {
  const mode = (appOrigin, supabaseOrigin = "", razorpayMode = null) =>
    databaseSchema({ appOrigin, supabaseOrigin, razorpayMode });
  assert.equal(mode("http://localhost:3000"), "spotlight_practice");
  assert.equal(
    mode("http://localhost:3000", "https://project.supabase.co"),
    "spotlight_google_practice",
  );
  assert.equal(
    mode("https://campus.example", "https://project.supabase.co"),
    "spotlight",
  );
  assert.equal(mode("https://campus.example"), "spotlight_preview");
  assert.equal(
    mode("https://campus.example", "https://project.supabase.co", "test"),
    "spotlight_checkout_test",
  );
});

function storageFixture(fetchImpl) {
  const queries = [],
    rollbacks = [];
  const db = {
    schema: "spotlight",
    query: async (...args) => {
      queries.push(args);
    },
    onRollback: (work) => rollbacks.push(work),
    all: async () => [],
  };
  const storage = createStorage({
    db,
    env: {
      SUPABASE_URL: "https://project.supabase.co",
      SUPABASE_STORAGE_BUCKET: "media",
      SUPABASE_SERVICE_ROLE_KEY: "server-secret",
    },
    fetchImpl,
    logger: { error() {} },
  });
  return { db, storage, queries, rollbacks };
}

test("uploads persist Storage URLs while media reads authenticate on the server and preserve byte ranges", async () => {
  const requests = [];
  const { storage, rollbacks, queries } = storageFixture(
    async (url, options) => {
      requests.push({ url, options });
      if (options.method === "POST") return Response.json({ Key: "saved" });
      return new Response(new Uint8Array([1, 2, 3]), { status: 206 });
    },
  );
  const url = await storage.upload(
    "videos",
    Buffer.from([1, 2, 3, 4]),
    "video/mp4",
  );
  assert.match(url, /\/object\/public\/media\/spotlight\/videos\//);
  assert.equal(
    requests[0].options.headers.Authorization,
    "Bearer server-secret",
  );
  assert.equal(requests[0].options.headers["x-upsert"], "false");
  assert.deepEqual(
    await storage.download(url, { start: 1, length: 3 }),
    Buffer.from([1, 2, 3]),
  );
  assert.equal(requests[1].options.headers.Range, "bytes=1-3");
  assert.match(requests[1].url, /\/object\/authenticated\/media\//);
  await rollbacks[0]();
  assert.equal(queries[0][1], url);
});

test("a lost upload response still registers durable object cleanup", async () => {
  const { storage, rollbacks, queries } = storageFixture(async () => {
    throw new Error("lost response");
  });
  await assert.rejects(
    storage.upload("avatars", Buffer.from([1]), "image/jpeg"),
    { status: 503 },
  );
  assert.equal(rollbacks.length, 1);
  await rollbacks[0]();
  assert.equal(queries.length, 1);
});

test("Storage refuses external or cross-schema object URLs and never follows redirects", async () => {
  let calls = 0;
  const { storage } = storageFixture(async (_url, options) => {
    calls++;
    assert.equal(options.redirect, "error");
    return new Response("bad", { status: 307 });
  });
  await assert.rejects(
    storage.download("https://attacker.test/object"),
    /Invalid stored media URL/,
  );
  await assert.rejects(
    storage.download(
      "https://project.supabase.co/storage/v1/object/public/media/spotlight_practice/videos/a",
    ),
    /Invalid stored media URL/,
  );
  assert.equal(calls, 0);
  await assert.rejects(
    storage.download(
      "https://project.supabase.co/storage/v1/object/public/media/spotlight/videos/a",
    ),
    { status: 503 },
  );
});

test("private bucket and upload capacity are verified before startup", async () => {
  let settings = { public: true, file_size_limit: 30 * 1024 * 1024 };
  const { storage } = storageFixture(async () => Response.json(settings));
  await assert.rejects(storage.verify(), /must be private/);
  settings = { public: false, file_size_limit: 1024 };
  await assert.rejects(storage.verify(), /24 MiB/);
  settings = { public: false, file_size_limit: 30 * 1024 * 1024 };
  await storage.verify();
});

test("Storage rejects truncated or ignored Range responses", async () => {
  const { storage } = storageFixture(
    async () => new Response(new Uint8Array([1, 2, 3, 4])),
  );
  await assert.rejects(
    storage.download(
      "https://project.supabase.co/storage/v1/object/public/media/spotlight/videos/a",
      { start: 1, length: 2 },
    ),
    { status: 503 },
  );
});

test("media deletions use the Supabase prefixes API and remain queued on service failures", async () => {
  let fail = false;
  const calls = [];
  const f = storageFixture(async (url, options) => {
    calls.push({ url, options });
    return fail ? new Response("", { status: 503 }) : Response.json([]);
  });
  f.db.all = async () => [
    {
      storage_url:
        "https://project.supabase.co/storage/v1/object/public/media/spotlight/videos/a",
      attempts: 0,
    },
  ];
  await f.storage.prune();
  assert.equal(
    calls[0].url,
    "https://project.supabase.co/storage/v1/object/media",
  );
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    prefixes: ["spotlight/videos/a"],
  });
  assert.ok(f.queries[0][0].startsWith("DELETE"));
  fail = true;
  await f.storage.prune();
  assert.ok(f.queries[1][0].startsWith("UPDATE"));
});

test("explicit proxy hops use the appended client address and default trust ignores spoofed headers", () => {
  const req = new Request("https://campus.example", {
    headers: { "x-forwarded-for": "198.51.100.66, 192.0.2.1" },
  });
  assert.equal(clientAddress({})(req, "127.0.0.1"), "127.0.0.1");
  assert.equal(
    clientAddress({ SPOTLIGHT_TRUSTED_PROXY_HOPS: "1" })(req, "127.0.0.1"),
    "192.0.2.1",
  );
  assert.throws(
    () => clientAddress({ SPOTLIGHT_TRUSTED_PROXY_HOPS: "-1" }),
    /zero to five/,
  );
});

test("Render proxy trust separates visitors and ignores spoofed or malformed client prefixes", () => {
  const resolve = clientAddress({ SPOTLIGHT_TRUSTED_PROXY_HOPS: "1" });
  const request = (chain) =>
    new Request("https://campus.example", {
      headers: { "X-Forwarded-For": chain },
    });
  assert.equal(
    resolve(request("198.51.100.66, 192.0.2.10"), "10.0.0.1"),
    "192.0.2.10",
  );
  assert.equal(
    resolve(request("198.51.100.66, 192.0.2.11"), "10.0.0.1"),
    "192.0.2.11",
  );
  assert.equal(
    resolve(request("invalid-browser-prefix, 192.0.2.10"), "10.0.0.1"),
    "192.0.2.10",
  );
  assert.equal(
    resolve(request("192.0.2.10, invalid-proxy-suffix"), "10.0.0.1"),
    "10.0.0.1",
  );
  assert.equal(
    resolve(new Request("https://campus.example"), "10.0.0.1"),
    "10.0.0.1",
  );
  assert.equal(resolve(request("192.0.2.10"), undefined), null);
  const twoHops = clientAddress({ SPOTLIGHT_TRUSTED_PROXY_HOPS: "2" });
  assert.equal(
    twoHops(request("fake, 192.0.2.10, 10.0.0.2"), "10.0.0.1"),
    "192.0.2.10",
  );
  assert.equal(twoHops(request("192.0.2.10, fake"), "10.0.0.1"), "10.0.0.1");
});

test("avatar validation rejects unsupported local files and preserves supported media URLs", () => {
  for (const url of [
    "/uploads/portrait.jpg",
    "/assets/portrait.webp",
    "/UPLOADS/a.jpg",
    "/avatars/../uploads/a.jpg",
    "//attacker.example/portrait.jpg",
    "/avatars/short",
    "/media/artwork/not-a-uuid",
    "/media/videos/not-a-uuid.mp4",
  ]) {
    assert.throws(() => cleanAvatar(url), { status: 400 }, url);
  }
  const id = "12fbc6ea-bc32-4eee-b7b7-f9dafb2ce8cb";
  for (const url of [
    "",
    "/avatars/" + "a".repeat(64),
    "/media/artwork/" + id,
    "/media/videos/" + id + ".mp4",
    "https://images.example/portrait.jpg",
  ]) {
    assert.equal(cleanAvatar(url), url);
  }
});

test("provider config keeps incomplete credentials and unsafe hosted origins out of startup", () => {
  assert.equal(providerConfig({}).supabaseOrigin, "");
  assert.throws(
    () => providerConfig({ SUPABASE_ANON_KEY: "partial" }),
    /Complete/,
  );
  assert.throws(
    () => providerConfig({ APP_ORIGIN: "https://campus.example/path" }),
    /HTTPS origin/,
  );
  assert.throws(
    () =>
      providerConfig({
        RAZORPAY_KEY_ID: "rzp_live_fixture",
        RAZORPAY_KEY_SECRET: "x",
        RAZORPAY_WEBHOOK_SECRET: "x",
      }),
    /HTTPS APP_ORIGIN/,
  );
});

test("local demo auth remains available with remote storage and cannot be enabled for public origins", () => {
  const env = {
    SPOTLIGHT_LOCAL_DEMO: "1",
    APP_ORIGIN: "http://localhost:3000",
    SUPABASE_URL: "https://project.supabase.co",
  };
  assert.equal(providerConfig(env).supabaseOrigin, "");
  assert.throws(
    () => providerConfig({ ...env, APP_ORIGIN: "https://campus.example" }),
    /localhost/,
  );
});
