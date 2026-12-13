import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  fixtureApplication as createApplication,
  integrationTest,
} from "./database-fixture.mjs";

const local = "http://localhost:3000";
const quiet = { error() {} };

// Exercise the same Fetch Request/Response boundary used by the Node and Next servers.
function browser(handle, origin = local) {
  const jar = new Map();

  async function request(path, { method = "GET", body, headers = {} } = {}) {
    const url = new URL(path, origin);
    const sent = new Headers(headers);
    const cookies = [...jar.values()].filter(
      (cookie) =>
        url.pathname.startsWith(cookie.path) &&
        (!cookie.secure || url.protocol === "https:"),
    );
    if (cookies.length)
      sent.set("cookie", cookies.map((c) => c.name + "=" + c.value).join("; "));
    if (!["GET", "HEAD"].includes(method) && !sent.has("origin"))
      sent.set("origin", origin);
    if (!["GET", "HEAD"].includes(method) && !sent.has("x-spotlight-request"))
      sent.set("x-spotlight-request", "1");
    let data = body;
    if (
      body !== undefined &&
      typeof body !== "string" &&
      !ArrayBuffer.isView(body) &&
      !(body instanceof FormData)
    ) {
      sent.set("Content-Type", "application/json");
      data = JSON.stringify(body);
    }
    const response = await handle(
      new Request(url, { method, headers: sent, body: data }),
    );
    for (const field of response.headers.getSetCookie()) {
      const [pair, ...attrs] = field.split(";").map((part) => part.trim());
      const split = pair.indexOf("=");
      const name = pair.slice(0, split);
      const value = pair.slice(split + 1);
      const path = attrs.find((a) => a.startsWith("Path="))?.slice(5) || "/";
      if (attrs.includes("Max-Age=0")) jar.delete(name);
      else
        jar.set(name, { name, value, path, secure: attrs.includes("Secure") });
    }
    return response;
  }

  async function json(path, options, status = 200) {
    const response = await request(path, options);
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body;
  }
  const post = async (path, body = {}, status = 200) =>
    await json(path, { method: "POST", body }, status);
  const profile = async (fields, status = 200) =>
    await json("/api/me/profile", { method: "PUT", body: fields }, status);
  return { request, json, post, profile };
}

const buyPack = (client, packId = "1000-xp") =>
  client.post("/api/orders", { packId }, 201);
const checkoutApp = async (options) =>
  await createApplication({ checkoutEnabled: true, ...options });

function authenticatorCode(secret, time) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret]
    .map((char) => alphabet.indexOf(char).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from(
    bits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 30_000)));
  const hash = createHmac("sha1", key).update(counter).digest();
  const number = (hash.readUInt32BE(hash.at(-1) & 15) & 0x7fffffff) % 1_000_000;
  return String(number).padStart(6, "0");
}

integrationTest(
  "local HTTP signup, task awards, XP purchase and private receipts persist through restart",
  async (t) => {
    const folder = mkdtempSync(join(tmpdir(), "spotlight-http-"));
    const open = async () =>
      await checkoutApp({
        env: {},
        seedDemo: false,
        dataDir: folder,
        logger: quiet,
      });
    let app = await open();
    t.after(async () => {
      await app.close();
      rmSync(folder, { recursive: true, force: true });
    });
    const owner = browser(async (r) => await app.handle(r));
    const visitor = browser(async (r) => await app.handle(r));
    const initial = await owner.json("/api/session");
    assert.equal(initial.authMode, "demo");
    assert.equal(initial.user, null);
    assert.deepEqual((await visitor.json("/api/board")).slots, []);
    assert.equal((await visitor.request("/xp")).status, 200);
    assert.equal((await visitor.json("/api/xp")).xp, null);
    await visitor.profile({ handle: "guest", name: "Guest" }, 401);
    await visitor.post("/api/me/tasks/bio/collect", {}, 401);
    await owner.post("/api/auth/demo");
    const id = (await owner.json("/api/session")).user.id;
    await owner.profile({
      handle: "arnav",
      name: "Arnav",
      bio: "Student projects",
      slogan: "Demo day",
      pickOptIn: true,
    });
    const publicProfile = (await visitor.json("/api/profiles/arnav")).profile;
    assert.equal(publicProfile.slogan, "Demo day");
    assert.notEqual(publicProfile.id, id);
    assert.equal(Object.hasOwn(publicProfile, "email"), false);

    const path = "/api/me/tasks/bio/collect";
    await owner.post(path, { xp: 1_000_000 }, 400);
    const bio = await Promise.all([owner.post(path), owner.post(path)]);
    assert.deepEqual(bio.map((result) => result.awarded).sort(), [false, true]);
    assert.equal(bio[0].totalXp, 100);
    await owner.post("/api/me/tasks/link/collect", {}, 409);
    await owner.post(
      "/api/orders",
      { amountPaise: 10000, expectedRank: 1 },
      400,
    );
    await owner.post(
      "/api/orders",
      { packId: "500-xp", amountPaise: 1, xp: 1_000_000 },
      400,
    );
    const { order } = await buyPack(owner, "500-xp");
    assert.equal(order.amountPaise, 5000);
    assert.equal(order.xp, 500);
    assert.equal((await owner.json("/api/xp")).xp, 100);
    const orderPath = "/api/orders/" + order.id;
    const settle = () => owner.post(orderPath + "/confirm");
    assert.equal((await settle()).order.status, "credited");
    assert.equal((await settle()).order.status, "credited");
    assert.equal((await visitor.json("/api/board")).slots[0].profile.xp, 600);
    await visitor.json(orderPath, {}, 401);
    await visitor.post("/api/auth/demo");
    await visitor.json(orderPath, {}, 404);
    await visitor.post(orderPath + "/confirm", {}, 404);
    await visitor.profile(
      { id, handle: "arnav", name: "Different account" },
      400,
    );
    await visitor.profile({ handle: "arnav", name: "Different account" }, 409);
    assert.equal((await visitor.json("/api/me/receipts")).orders.length, 0);
    await visitor.json("/api/admin", {}, 403);
    const wrongOrigin = await owner.request("/api/auth/logout", {
      method: "POST",
      headers: { Origin: "https://other.example" },
    });
    assert.equal(wrongOrigin.status, 403);
    await owner.post("/api/auth/logout");
    assert.equal((await owner.json("/api/session")).user, null);
    await app.close();
    app = await open();
    await owner.post("/api/auth/demo");
    const again = await owner.json("/api/session");
    assert.equal(again.user.id, id);
    assert.equal(again.profile.id, publicProfile.id);
    assert.equal(again.profile.rank, 1);
    assert.equal(again.profile.name, "Arnav");
    assert.equal(again.profile.xp, 600);
    const { orders } = await owner.json("/api/me/receipts");
    assert.equal(orders.length, 1);
    assert.equal(orders[0].status, "credited");
    assert.equal(Object.hasOwn(orders[0], "userId"), false);
  },
);

integrationTest(
  "a checkout retry returns the same private order while distinct attempts remain distinct",
  async (t) => {
    const app = await checkoutApp({
      env: {},
      dataDir: ":memory:",
      seedDemo: false,
      logger: quiet,
    });
    t.after(async () => await app.close());
    const client = browser(app.handle);
    await client.post("/api/auth/demo");
    await client.profile({ handle: "buyer", name: "Buyer" });
    const attemptId = "905ca167-4eb0-4fe8-aa9a-0eeeb39bf011";
    const body = { packId: "100-xp", attemptId };
    const first = await client.post("/api/orders", body, 201);
    const retry = await client.post("/api/orders", body, 201);
    assert.deepEqual(retry, first);
    await client.post("/api/orders", { packId: "500-xp", attemptId }, 409);
    await client.post("/api/orders/" + first.order.id + "/confirm");
    assert.equal(
      (await client.post("/api/orders", body, 201)).order.status,
      "credited",
    );
    assert.equal((await client.json("/api/session")).profile.xp, 100);
    assert.equal((await client.json("/api/me/receipts")).orders.length, 1);
    assert.notEqual((await buyPack(client, "100-xp")).order.id, first.order.id);
  },
);

integrationTest(
  "two HTTP clients buying the same pack both receive XP and one receipt each",
  async (t) => {
    const app = await checkoutApp({
      env: {},
      dataDir: ":memory:",
      seedDemo: false,
      logger: quiet,
    });
    t.after(async () => await app.close());
    const setup = async (name) => {
      const client = browser(app.handle);
      await client.post("/api/auth/demo");
      await client.profile({ handle: name, name });
      const { order } = await buyPack(client);
      const path = "/api/orders/" + order.id;
      return { client, path, finish: () => client.post(path + "/confirm") };
    };
    const people = await Promise.all([
      await setup("rahul"),
      await setup("arnav"),
    ]);
    const results = await Promise.all(people.map((p) => p.finish()));
    assert.deepEqual(
      results.map((r) => r.order.status),
      ["credited", "credited"],
    );
    for (const [i, person] of people.entries()) {
      assert.deepEqual(await person.finish(), results[i]);
      assert.equal(
        (await person.client.json(person.path)).order.status,
        "credited",
      );
      assert.equal(
        (await person.client.json("/api/me/receipts")).orders.length,
        1,
      );
    }
    const board = await people[0].client.json("/api/board");
    assert.equal(board.recent.length, 2);
    assert.deepEqual(
      board.slots.map((slot) => slot.profile.xp),
      [1000, 1000],
    );
  },
);

integrationTest(
  "HTTP Google callback and signed test checkout settle the same owner once through callback and webhook",
  async (t) => {
    const origin = "https://campus.example";
    const authUser = "0a7ec051-1083-4590-8886-4c731ffa812b";
    const env = {
      APP_ORIGIN: origin,
      SUPABASE_URL: "https://auth.example",
      SUPABASE_ANON_KEY: "test-public",
      RAZORPAY_KEY_ID: "rzp_test_fixture",
      RAZORPAY_KEY_SECRET: "fixture-merchant-key",
      RAZORPAY_WEBHOOK_SECRET: "fixture-webhook-key",
    };
    const payment = {
      id: "pay_sample",
      order_id: "order_sample",
      currency: "INR",
      amount: 10000,
      amount_refunded: 0,
      status: "authorized",
      captured: false,
    };
    const fetchImpl = async (url, options) => {
      switch (new URL(url).pathname) {
        case "/auth/v1/token":
          return Response.json({ access_token: "private-access" });
        case "/auth/v1/user":
          return Response.json({
            id: authUser,
            app_metadata: { provider: "google" },
            user_metadata: { name: "Arnav" },
            email: "private@example.test",
          });
        case "/v1/orders": {
          const order = JSON.parse(options.body);
          return Response.json({
            id: payment.order_id,
            amount: order.amount,
            currency: order.currency,
          });
        }
        case "/v1/payments/pay_sample":
          return Response.json(payment);
        default:
          return Response.json({}, { status: 404 });
      }
    };
    const app = await checkoutApp({
      env,
      fetchImpl,
      seedDemo: false,
      dataDir: ":memory:",
      logger: quiet,
    });
    t.after(async () => await app.close());
    const client = browser(app.handle, origin);
    const guest = browser(app.handle, origin);
    const sign = (body, key) =>
      createHmac("sha256", key).update(body).digest("hex");
    await client.post("/api/auth/demo", {}, 403);
    const start = await client.request("/auth/google?returnTo=%2Fleaderboard");
    assert.equal(start.status, 303);
    const upstream = new URL(start.headers.get("location"));
    const callback = new URL(upstream.searchParams.get("redirect_to"));
    callback.searchParams.set("code", "fixture-google-code");
    assert.equal(
      (await guest.request(callback.href)).headers.get("location"),
      "/?signin=retry",
    );
    const accepted = await client.request(callback.href);
    assert.equal(accepted.headers.get("location"), "/leaderboard");
    assert.ok(
      accepted.headers
        .getSetCookie()
        .some(
          (v) =>
            v.startsWith("__Host-spotlight_session=") &&
            v.includes("HttpOnly") &&
            v.includes("Secure") &&
            v.includes("SameSite=Lax"),
        ),
    );
    const session = await client.json("/api/session");
    assert.equal(session.user.id, "google:" + authUser);
    assert.equal(session.paymentMode, "razorpay-test");
    assert.equal(Object.hasOwn(session.user, "email"), false);
    await client.profile({ handle: "arnav", name: "Arnav" });
    const { order, checkout } = await buyPack(client);
    assert.equal(checkout.id, payment.order_id);
    const confirm = "/api/orders/" + order.id + "/confirm";
    await client.post(confirm, {}, 400);
    const signed = {
      razorpay_order_id: checkout.id,
      razorpay_payment_id: payment.id,
      razorpay_signature: sign(
        checkout.id + "|" + payment.id,
        env.RAZORPAY_KEY_SECRET,
      ),
    };
    assert.equal((await client.post(confirm, signed)).order.status, "pending");
    payment.status = "captured";
    payment.captured = true;
    const event = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: payment } },
    });
    const webhook = async (signature, body = event) =>
      await app.handle(
        new Request(origin + "/api/webhooks/razorpay", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-razorpay-signature": signature,
          },
          body,
        }),
      );
    assert.equal((await webhook("invalid")).status, 400);
    const unrelated = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            ...payment,
            id: "pay_elsewhere",
            order_id: "order_elsewhere",
          },
        },
      },
    });
    assert.equal(
      (await webhook(sign(unrelated, env.RAZORPAY_WEBHOOK_SECRET), unrelated))
        .status,
      200,
    );
    assert.equal((await guest.json("/api/board")).slots.length, 0);
    const signature = sign(event, env.RAZORPAY_WEBHOOK_SECRET);
    assert.equal((await webhook(signature)).status, 200);
    assert.equal((await webhook(signature)).status, 200);
    assert.equal((await client.post(confirm, signed)).order.status, "credited");
    assert.equal((await client.json("/api/me/receipts")).orders.length, 1);
    const final = await guest.json("/api/board");
    assert.equal(final.recent.length, 1);
    assert.equal(final.slots[0].profile.handle, "arnav");
    assert.equal(final.slots[0].profile.xp, 1000);
  },
);

integrationTest(
  "the hosted board keeps free XP when live checkout is enabled and isolates test checkout",
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "spotlight-release-"));
    const origin = "https://campus.example";
    const env = {
      APP_ORIGIN: origin,
      SPOTLIGHT_DATA_DIR: root,
      SUPABASE_URL: "https://auth.example",
      SUPABASE_ANON_KEY: "fixture-public",
      RAZORPAY_KEY_SECRET: "fixture-merchant",
      RAZORPAY_WEBHOOK_SECRET: "fixture-webhook",
    };
    const authUser = "62367320-346f-4ff1-ad85-b480ba31fe22";
    const payment = {
      id: "pay_liveFixture",
      order_id: "order_liveFixture",
      currency: "INR",
      amount: 1000,
      status: "captured",
      captured: true,
    };
    const refund = {
      id: "rfnd_liveFixture",
      payment_id: payment.id,
      amount: 1000,
      status: "processed",
    };
    let remoteOrders = 0;
    const fetchImpl = async (url, options) => {
      switch (new URL(url).pathname) {
        case "/auth/v1/token":
          return Response.json({ access_token: "fixture-token" });
        case "/auth/v1/user":
          return Response.json({
            id: authUser,
            app_metadata: { provider: "google" },
          });
        case "/v1/orders": {
          remoteOrders++;
          const body = JSON.parse(options.body);
          assert.equal(body.amount, 1000);
          return Response.json({
            id: payment.order_id,
            amount: body.amount,
            currency: "INR",
          });
        }
        case "/v1/payments/pay_liveFixture":
          return Response.json(payment);
        case "/v1/payments/pay_liveFixture/refunds":
          return Response.json({ items: [refund] });
        default:
          throw new Error("Unexpected provider path");
      }
    };
    const open = async (keyId) => {
      const config = { ...env };
      if (keyId) config.RAZORPAY_KEY_ID = keyId;
      else {
        delete config.RAZORPAY_KEY_SECRET;
        delete config.RAZORPAY_WEBHOOK_SECRET;
      }
      return await checkoutApp({ env: config, fetchImpl, logger: quiet });
    };
    let app = await open();
    t.after(async () => {
      await app.close();
      rmSync(root, { recursive: true, force: true });
    });
    const client = browser(
      async (request) => await app.handle(request),
      origin,
    );
    const start = async (returnTo) => {
      const response = await client.request(
        "/auth/google?returnTo=" + encodeURIComponent(returnTo),
      );
      return new URL(
        new URL(response.headers.get("location")).searchParams.get(
          "redirect_to",
        ),
      );
    };
    await client.post("/api/auth/demo", {}, 403);
    assert.equal((await client.json("/api/session")).paymentMode, "disabled");
    const canceled = await start("/xp?from=board#tasks");
    canceled.searchParams.set("error", "access_denied");
    assert.equal(
      (await client.request(canceled.href)).headers.get("location"),
      "/xp?from=board&signin=retry#tasks",
    );
    const callback = await start("/xp#tasks");
    callback.searchParams.set("code", "fixture");
    assert.equal(
      (await client.request(callback.href)).headers.get("location"),
      "/xp#tasks",
    );
    await client.profile({
      handle: "campus-student",
      name: "Campus Student",
      bio: "Student projects.",
    });
    await client.post("/api/me/tasks/bio/collect");
    await client.post("/api/orders", { packId: "100-xp" }, 503);

    await app.close();
    app = await open("rzp_live_fixture");
    const live = await client.json("/api/session");
    assert.equal(live.paymentMode, "razorpay-live");
    assert.equal(live.profile.xp, 100);
    const attempt = {
      packId: "100-xp",
      attemptId: "8ab3bc4a-542c-4c48-bef0-993baa9d639a",
    };
    const { order, checkout } = await client.post("/api/orders", attempt, 201);
    assert.equal(checkout.keyId, "rzp_live_fixture");
    assert.equal(
      (await client.post("/api/orders", attempt, 201)).order.id,
      order.id,
    );
    assert.equal(remoteOrders, 1);
    assert.equal(
      (await client.json("/api/me/receipts")).orders[0].status,
      "pending",
    );
    const fields = {
      razorpay_order_id: checkout.id,
      razorpay_payment_id: payment.id,
      razorpay_signature: createHmac("sha256", env.RAZORPAY_KEY_SECRET)
        .update(checkout.id + "|" + payment.id)
        .digest("hex"),
    };
    assert.equal(
      (await client.post("/api/orders/" + order.id + "/confirm", fields)).order
        .status,
      "credited",
    );
    assert.equal((await client.json("/api/session")).profile.xp, 200);
    payment.status = "refunded";
    payment.amount_refunded = 1000;
    const payload = JSON.stringify({
      event: "refund.processed",
      payload: { refund: { entity: refund } },
    });
    const signature = createHmac("sha256", env.RAZORPAY_WEBHOOK_SECRET)
      .update(payload)
      .digest("hex");
    const reversal = await app.handle(
      new Request(origin + "/api/webhooks/razorpay", {
        method: "POST",
        headers: {
          "x-razorpay-signature": signature,
          "Content-Type": "application/json",
        },
        body: payload,
      }),
    );
    assert.equal(reversal.status, 200);
    assert.equal((await client.json("/api/session")).profile.xp, 100);
    assert.equal(
      (await client.json("/api/me/receipts")).orders[0].status,
      "refunded",
    );

    await app.close();
    app = await open("rzp_test_fixture");
    const testing = await client.json("/api/session");
    assert.equal(testing.paymentMode, "razorpay-test");
    assert.equal(testing.user, null);
    assert.deepEqual((await client.json("/api/board")).slots, []);
  },
);

integrationTest(
  "reports, Campus Pick, uploaded photos, and hidden users’ receipts work in the student and admin flows",
  async (t) => {
    const app = await checkoutApp({
      env: { ENABLE_DEMO_ADMIN: "1" },
      dataDir: ":memory:",
      seedDemo: false,
      logger: quiet,
    });
    t.after(async () => await app.close());
    const student = browser(app.handle);
    const moderator = browser(app.handle);
    await moderator.json("/api/admin", {}, 401);
    await moderator.post("/api/auth/demo");
    await student.post("/api/auth/demo");
    const photo = readFileSync(
      new URL("../public/art/ember.jpg", import.meta.url),
    );
    const upload = await student.json(
      "/api/me/avatar",
      {
        method: "POST",
        body: photo,
        headers: { "Content-Type": "image/jpeg" },
      },
      201,
    );
    const image = await moderator.request(upload.url);
    assert.equal(image.headers.get("content-type"), "image/jpeg");
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), photo);
    await student.profile({
      handle: "creator",
      name: "Creator",
      avatar: upload.url,
      pickOptIn: true,
    });
    assert.equal(
      (await moderator.json("/api/profiles/creator")).profile.avatar,
      upload.url,
    );
    const { order } = await buyPack(student);
    await student.post("/api/orders/" + order.id + "/confirm");
    await moderator.post("/api/admin/pick", { handle: "creator" });
    assert.equal((await moderator.json("/api/board")).pick.handle, "creator");
    await moderator.post(
      "/api/reports",
      { handle: "creator", reason: "Review this example profile." },
      201,
    );
    assert.equal(
      (await moderator.json("/api/admin")).reports[0].status,
      "open",
    );
    await moderator.post("/api/admin/moderate", {
      handle: "creator",
      hidden: true,
    });
    assert.equal((await student.json("/api/session")).profileHidden, true);
    await student.json("/api/profiles/creator", {}, 404);
    assert.equal((await student.json("/api/board")).pick, null);
    assert.equal(
      (await student.json("/api/me/receipts")).orders[0].status,
      "credited",
    );
    await moderator.post("/api/admin/moderate", {
      handle: "creator",
      hidden: false,
    });
    assert.equal((await student.json("/api/session")).profile.xp, 1000);
  },
);

integrationTest(
  "launch pages are public, checkout is paused and practice sales stay out of funds",
  async (t) => {
    const app = await createApplication({
      env: { ENABLE_DEMO_ADMIN: "1", RAZORPAY_KEY_ID: "rzp_live_fixture" },
      dataDir: ":memory:",
      seedDemo: false,
      now: () => Date.parse("2027-01-31T08:30:00Z"),
      logger: quiet,
    });
    t.after(async () => await app.close());
    const client = browser(app.handle);
    for (const path of [
      "/funds",
      "/shop",
      "/about",
      "/how-to-use",
      "/contact",
    ]) {
      const page = await client.request(path);
      assert.equal(page.status, 200);
      assert.match(page.headers.get("content-type"), /text\/html/);
    }
    assert.deepEqual((await client.json("/api/funds")).transactions, []);
    assert.equal(
      (await client.json("/api/shop")).items.find(
        (item) => item.id === "violet-signal",
      ).amountPaise,
      1500,
    );
    await client.post("/api/me/shop/aurora/order", { amountPaise: 2000 }, 401);
    await client.post("/api/admin/campaign", { startDate: "2027-01-31" }, 401);
    await client.post("/api/auth/demo");
    await client.profile({
      handle: "collector",
      name: "Collector",
      bio: "Earned XP",
    });
    assert.equal((await client.json("/api/session")).paymentMode, "disabled");
    await client.post("/api/orders", { packId: "1000-xp" }, 503);
    await client.post(
      "/api/admin/sales",
      { handle: "collector", packId: "1000-xp", reference: "practice-1" },
      409,
    );
    const { funds } = await client.post("/api/admin/campaign", {
      startDate: "2027-01-31",
    });
    assert.equal(funds.ends, Date.parse("2027-02-28T00:00:00+05:30"));
    await client.post(
      "/api/admin/sales",
      {
        handle: "collector",
        packId: "1000-xp",
        reference: "practice-1",
        real: true,
      },
      400,
    );
    await client.post(
      "/api/admin/sales",
      { handle: "collector", packId: "1000-xp", reference: "practice-1" },
      201,
    );
    assert.equal((await client.json("/api/funds")).totalPaise, 0);
    assert.deepEqual((await client.json("/api/funds")).transactions, []);
    assert.equal((await client.json("/api/me/receipts")).orders[0].xp, 1000);

    await client.post("/api/me/shop/icewire/equip", {}, 403);
    await client.post("/api/me/shop/aurora/buy", {}, 404);
    await client.post("/api/me/shop/aurora/order", { amountPaise: 125 }, 409);
    const purchase = () =>
      client.post("/api/me/shop/aurora/order", { amountPaise: 2000 }, 201);
    const results = await Promise.all([purchase(), purchase()]);
    const order = results[0].order;
    assert.equal(results[1].order.id, order.id);
    assert.equal(order.status, "pending");
    assert.equal(
      (await client.json("/api/shop")).items.find(
        (item) => item.id === "aurora",
      ).owned,
      false,
    );
    await client.post("/api/admin/shop/catalog/aurora", {
      amountPaise: 2400,
      active: false,
    });
    assert.equal(
      (await client.json("/api/shop")).items.find(
        (item) => item.id === "aurora",
      ).pendingOrder.amountPaise,
      2000,
    );
    const adminOrder = "/api/admin/shop/orders/" + order.id;
    await client.post(adminOrder + "/pay", { reference: "practice-1" }, 409);
    const paid = await client.post(adminOrder + "/pay", {
      reference: "shop-pay-1",
    });
    assert.equal(paid.order.status, "paid");
    assert.equal(paid.order.amountPaise, 2000);
    assert.deepEqual(
      await client.post(adminOrder + "/pay", { reference: "shop-pay-1" }),
      paid,
    );
    await client.post("/api/me/shop/aurora/equip");
    let profile = (await client.json("/api/profiles/collector")).profile;
    assert.equal(profile.xp, 1000);
    assert.equal(profile.rank, 1);
    assert.deepEqual(profile.cosmetics, { frame: "aurora" });
    await client.post("/api/me/shop/aurora/remove");
    profile = (await client.json("/api/profiles/collector")).profile;
    assert.equal(Object.hasOwn(profile.cosmetics, "frame"), false);
    await client.post("/api/me/shop/aurora/equip");
    assert.equal(
      (await client.json("/api/board")).slots[0].profile.cosmetics.frame,
      "aurora",
    );
    const receipt = (await client.json("/api/me/receipts")).shopOrders[0];
    assert.equal(receipt.id, order.id);
    assert.equal(receipt.itemName, "Aurora");
    assert.equal(Object.hasOwn(receipt, "paymentReference"), false);
    await client.post(adminOrder + "/refund", { reference: "shop-refund-1" });
    assert.deepEqual(
      (await client.json("/api/profiles/collector")).profile.cosmetics,
      {},
    );
    assert.equal(
      (await client.json("/api/shop")).items.some(
        (item) => item.id === "aurora",
      ),
      false,
    );
    assert.equal((await client.json("/api/funds")).totalPaise, 0);
  },
);

integrationTest(
  "hosted funds show only 20 recent confirmed sales and save the top five at the close",
  async (t) => {
    const origin = "https://campus.example";
    const adminId = "fe4eba74-23a3-4930-a6ff-105422010b35";
    const studentId = "0a7ec051-1083-4590-8886-4c731ffa812b";
    const accounts = new Map([
      ["admin", adminId],
      ["student", studentId],
    ]);
    for (let i = 1; i <= 5; i++)
      await accounts.set(
        "student-" + i,
        "0a7ec051-1083-4590-8886-4c731ffa812" + i,
      );
    let time = Date.parse("2027-01-31T08:30:00Z");
    const fetchImpl = async (url, options) => {
      const path = new URL(url).pathname;
      if (path === "/auth/v1/token")
        return Response.json({
          access_token: JSON.parse(options.body).auth_code,
        });
      if (path === "/auth/v1/user") {
        const id = await accounts.get(
          options.headers.Authorization.slice("Bearer ".length),
        );
        return Response.json({
          id,
          app_metadata: { provider: "google" },
          user_metadata: { name: id === adminId ? "Moderator" : "Student" },
        });
      }
      throw new Error("Unexpected payment gateway request");
    };
    const app = await createApplication({
      env: {
        APP_ORIGIN: origin,
        SUPABASE_URL: "https://auth.example",
        SUPABASE_ANON_KEY: "fixture",
        ADMIN_USER_IDS: "google:" + adminId,
        SPOTLIGHT_MFA_KEY: "19".repeat(32),
      },
      dataDir: ":memory:",
      seedDemo: false,
      now: () => time,
      fetchImpl,
      logger: quiet,
    });
    t.after(async () => await app.close());
    const admin = browser(app.handle, origin);
    const student = browser(app.handle, origin);
    const visitor = browser(app.handle, origin);
    const login = async (client, code, name) => {
      const start = await client.request("/auth/google");
      const callback = new URL(
        new URL(start.headers.get("location")).searchParams.get("redirect_to"),
      );
      callback.searchParams.set("code", code);
      assert.equal((await client.request(callback.href)).status, 303);
      await client.profile({ handle: code, name, bio: "Campus profile" });
    };
    await login(admin, "admin", "Moderator");
    await login(student, "student", "UPES Student");
    assert.equal((await visitor.request("/admin")).status, 303);
    assert.equal((await student.request("/admin")).status, 403);
    await student.json("/api/admin/verification", {}, 403);
    assert.equal(
      (await admin.request("/admin")).headers.get("location"),
      "/admin/verify",
    );
    assert.equal(
      (await admin.json("/api/admin", {}, 403)).code,
      "MFA_REQUIRED",
    );
    const { secret } = await admin.post("/api/admin/verification/enroll");
    assert.match(secret, /^[A-Z2-7]{32}$/);
    const proof = () => ({ code: authenticatorCode(secret, time) });
    const initialCode = proof();
    await admin.post("/api/admin/verification/verify", initialCode);
    await admin.post("/api/admin/verification/verify", initialCode, 400);
    assert.equal(
      (await admin.request("/admin")).headers.get("cache-control"),
      "no-store",
    );
    await student.post("/api/admin/campaign", { startDate: "2027-01-31" }, 403);
    await admin.post("/api/admin/campaign", { startDate: "2027-02-31" }, 400);
    await admin.post("/api/admin/campaign", { startDate: "2027-01-31" });
    await admin.post("/api/admin/campaign", { startDate: "2027-02-01" }, 409);
    for (let i = 1; i <= 5; i++) {
      const competitor = browser(app.handle, origin);
      await login(competitor, "student-" + i, "Student " + i);
      await competitor.post("/api/me/tasks/bio/collect");
    }
    const sale = (i) => ({
      handle: "student",
      packId: i === 20 ? "1000-xp" : "100-xp",
      reference: "receipt-" + i,
    });
    for (let i = 0; i <= 20; i++) {
      time += 1000;
      await admin.post("/api/admin/sales", sale(i), 201);
    }
    await admin.post("/api/admin/sales", sale(0), 201);
    await admin.post("/api/admin/sales", { ...sale(0), packId: "500-xp" }, 409);
    const funds = await visitor.json("/api/funds");
    assert.equal(funds.totalPaise, 30000);
    assert.equal(funds.prizePoolPaise, 27000);
    assert.equal(funds.prizePlaces, 5);
    assert.equal(funds.transactionCount, 21);
    assert.equal(funds.transactions.length, 20);
    assert.deepEqual(funds.transactions[0], {
      at: time,
      amountPaise: 10000,
      refundedPaise: 0,
      xp: 1000,
    });
    assert.equal((await student.json("/api/session")).profile.xp, 3000);

    const { order } = await student.post(
      "/api/me/shop/violet-signal/order",
      { amountPaise: 1500 },
      201,
    );
    await student.post("/api/me/shop-orders/" + order.id + "/cancel", {}, 200);
    const { order: replacement } = await student.post(
      "/api/me/shop/violet-signal/order",
      { amountPaise: 1500 },
      201,
    );
    await admin.post("/api/admin/shop/orders/" + replacement.id + "/pay", {
      reference: "real-shop-1",
    });
    assert.equal((await admin.json("/api/admin")).shopTotalPaise, 1500);
    await student.json("/api/admin?order=" + order.id, {}, 403);
    assert.deepEqual(
      (await admin.json("/api/admin?order=" + order.id)).shopOrders.map(
        (entry) => entry.id,
      ),
      [order.id],
    );
    assert.equal(
      (await admin.json("/api/admin?order=%40STUDENT")).shopOrders.length,
      2,
    );
    assert.deepEqual(
      (await admin.json("/api/admin?order=unknown")).shopOrders,
      [],
    );
    assert.equal(
      (await visitor.json("/api/funds")).totalPaise,
      funds.totalPaise,
    );
    const refund = { reference: "receipt-0", refundedPaise: 100 };
    time += 11 * 60_000;
    assert.equal(
      (await admin.post("/api/admin/sales/refund", refund, 403)).code,
      "REAUTH_REQUIRED",
    );
    await login(admin, "admin", "Moderator");
    await admin.post("/api/admin/verification/verify", proof());
    await admin.post("/api/admin/sales/refund", refund);
    assert.equal((await visitor.json("/api/funds")).prizePoolPaise, 26910);

    time = funds.ends;
    await admin.json("/api/admin", {}, 401);
    await login(admin, "admin", "Moderator");
    await admin.post("/api/admin/verification/verify", proof());
    await login(student, "student", "UPES Student");
    await admin.post("/api/admin/sales", sale(21), 409);
    await student.post("/api/me/tasks/bio/collect", {}, 409);
    const closed = await visitor.json("/api/funds");
    assert.equal(closed.campaignStatus, "closed");
    assert.equal(closed.winners.length, 5);
    assert.deepEqual(closed.winners[0], {
      rank: 1,
      xp: 2990,
      name: "UPES Student",
      handle: "student",
    });
    assert.deepEqual(
      closed.winners.slice(1).map((winner) => winner.handle),
      ["student-1", "student-2", "student-3", "student-4"],
    );
    const payout = { rank: 1, amountPaise: 10000, reference: "prize-1" };
    await admin.post("/api/admin/payouts", payout, 201);
    await admin.post("/api/admin/payouts", payout, 201);
    await admin.post(
      "/api/admin/payouts",
      { rank: 2, amountPaise: 16911, reference: "too-high" },
      409,
    );
    const dashboard = await admin.json("/api/admin");
    assert.equal(dashboard.payouts.length, 1);
    assert.ok(
      dashboard.activity.some(
        (entry) => entry.action === "payout" && entry.actor === "Moderator",
      ),
    );
    assert.ok(!JSON.stringify(dashboard.activity).includes(payout.reference));
    assert.equal(
      Object.hasOwn(await visitor.json("/api/funds"), "payouts"),
      false,
    );
    await admin.post("/api/admin/moderate", {
      handle: "student",
      hidden: true,
    });
    assert.equal(
      (await visitor.json("/api/board")).slots[0].profile.handle,
      "student-1",
    );
    const [winner, ...runnersUp] = (await visitor.json("/api/funds")).winners;
    assert.deepEqual(winner, {
      rank: 1,
      xp: 2990,
      name: "Profile unavailable",
      handle: null,
    });
    assert.deepEqual(runnersUp, closed.winners.slice(1));
  },
);

integrationTest(
  "contact submissions are deduplicated and the admin inbox can resolve and reopen them",
  async (t) => {
    const app = await createApplication({
      env: { ENABLE_DEMO_ADMIN: "1" },
      dataDir: ":memory:",
      logger: quiet,
    });
    t.after(async () => await app.close());
    const guest = browser(app.handle);
    const admin = browser(app.handle);
    const message = {
      name: "Visitor",
      email: "reply@example.test",
      subject: "Shop order",
      message: "Where can I check my order?",
    };
    await guest.post("/api/contact", { ...message, email: "invalid" }, 400);
    await guest.post("/api/contact", message, 201);
    await guest.post("/api/contact", message, 201);
    await guest.json("/api/admin", {}, 401);
    await admin.post("/api/auth/demo");
    const data = await admin.json("/api/admin");
    assert.equal(data.contacts.length, 1);
    assert.equal(data.openContactCount, 1);
    const { id } = data.contacts[0];
    await guest.post("/api/admin/contact/" + id, { status: "resolved" }, 401);
    await admin.post("/api/admin/contact/" + id, { status: "resolved" });
    assert.equal((await admin.json("/api/admin")).openContactCount, 0);
    await admin.post("/api/admin/contact/" + id, { status: "open" });
    assert.equal((await admin.json("/api/admin")).contacts[0].status, "open");
    await admin.post("/api/admin/payment-instructions", {
      instructions: "Team instructions",
    });
    assert.equal(
      (await guest.json("/api/shop")).instructions,
      "Team instructions",
    );
  },
);

integrationTest(
  "paid video perks enforce the MP4 timeline and slot limits and control public playback",
  async (t) => {
    const folder = mkdtempSync(join(tmpdir(), "spotlight-video-"));
    const open = async () =>
      await createApplication({
        env: { ENABLE_DEMO_ADMIN: "1" },
        dataDir: folder,
        seedDemo: false,
        logger: quiet,
      });
    let app = await open();
    t.after(async () => {
      await app.close();
      rmSync(folder, { recursive: true, force: true });
    });
    const owner = browser(async (request) => await app.handle(request));
    const admin = browser(async (request) => await app.handle(request));
    const visitor = browser(async (request) => await app.handle(request));
    const sample = readFileSync(
      new URL("./fixtures/profile-video.mp4", import.meta.url),
    );
    // Retiming the fixture preserves its encoded frames while exercising the exact duration boundaries.
    const timed = (seconds, headerSeconds = seconds) => {
      const clip = Buffer.from(sample);
      for (const [box, durationOffset] of [
        ["mvhd", 20],
        ["mdhd", 20],
        ["tkhd", 24],
      ]) {
        clip.writeUInt32BE(
          headerSeconds * 6000,
          clip.indexOf(box) + durationOffset,
        );
      }
      clip.writeUInt32BE(seconds * 1000, clip.indexOf("stts") + 16);
      return clip;
    };
    const headers = { "Content-Type": "video/mp4" };
    const upload = (title, body, status = 201) =>
      owner.json(
        "/api/me/videos?title=" + title,
        { method: "POST", headers, body },
        status,
      );
    const order = (item, amountPaise, status = 201) =>
      owner.post("/api/me/shop/" + item + "/order", { amountPaise }, status);
    const settlement = (id, action) =>
      "/api/admin/shop/orders/" + id + "/" + action;
    const change = (clip, action, placement, status = 200) =>
      owner.post(
        "/api/me/videos/" + clip.id + "/" + action,
        { placement },
        status,
      );
    const mediaPath = (clip) => "/media/videos/" + clip.id + ".mp4";
    const profile = async () =>
      (await visitor.json("/api/profiles/editor")).profile;

    await visitor.json(
      "/api/me/videos",
      { method: "POST", headers, body: sample },
      401,
    );
    await owner.post("/api/auth/demo");
    await admin.post("/api/auth/demo");
    await owner.profile({
      handle: "editor",
      name: "Video editor",
      bio: "Studio test",
    });
    await owner.post("/api/me/tasks/bio/collect");
    await order("video-studio-plus", 14900, 403);
    const { order: base } = await order("video-studio", 9900);
    await upload("Pending", sample, 403);
    await admin.post(settlement(base.id, "pay"), { reference: "video-base" });
    await owner.post("/api/me/shop/video-studio/equip", {}, 400);
    await upload("Fake", Buffer.from("<p>video</p>"), 415);
    await upload("TooLong", timed(31, 3), 400);
    await owner.json(
      "/api/me/videos",
      {
        method: "POST",
        headers: { ...headers, "Content-Length": "12582913" },
        body: sample,
      },
      413,
    );
    const { video: standard } = await upload("Standard", timed(30));
    const { video: spare } = await upload("Spare", sample);
    await upload("Full", sample, 409);
    const plan = (await owner.json("/api/shop")).studio;
    assert.equal(plan.seconds, 30);
    assert.equal(plan.slots, 2);
    assert.equal(plan.clips[0].durationMs, 30000);
    assert.deepEqual((await visitor.json("/api/shop")).studio.clips, []);
    assert.equal(
      (await owner.request(mediaPath(standard), { method: "HEAD" })).status,
      200,
    );
    await visitor.json(mediaPath(standard), {}, 404);
    await change(standard, "equip", "nameplate");
    assert.deepEqual((await profile()).videos, { nameplate: standard.id });
    const range = await visitor.request(mediaPath(standard), {
      headers: { Range: "bytes=4-11" },
    });
    assert.equal(range.status, 206);
    assert.equal(
      range.headers.get("Content-Range"),
      `bytes 4-11/${sample.length}`,
    );
    assert.equal(range.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(
      Buffer.from(await range.arrayBuffer()),
      sample.subarray(4, 12),
    );
    assert.equal(
      (
        await visitor.request(mediaPath(standard), {
          headers: { Range: "bytes=999999-" },
        })
      ).status,
      416,
    );

    const { order: upgrade } = await order("video-studio-plus", 14900);
    await admin.post(settlement(upgrade.id, "pay"), {
      reference: "video-upgrade",
    });
    await upload("Over60", timed(61), 400);
    const { video: long } = await upload("Long", timed(60));
    await change(long, "equip", "banner");
    assert.deepEqual((await profile()).videos, {
      nameplate: standard.id,
      banner: long.id,
    });
    assert.equal((await profile()).xp, 100);
    const full = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        owner.request("/api/me/videos?title=Extra" + index, {
          method: "POST",
          headers,
          body: sample,
        }),
      ),
    );
    assert.deepEqual(
      full.map((response) => response.status).sort(),
      [201, 201, 201, 409],
    );
    assert.equal((await owner.json("/api/shop")).studio.clips.length, 6);
    assert.equal((await owner.json("/api/me/receipts")).shopOrders.length, 2);

    await app.close();
    app = await open();
    assert.deepEqual((await profile()).videos, {
      nameplate: standard.id,
      banner: long.id,
    });
    await admin.post("/api/admin/moderate", { handle: "editor", hidden: true });
    await visitor.json(mediaPath(long), {}, 404);
    await admin.post("/api/admin/moderate", {
      handle: "editor",
      hidden: false,
    });
    assert.equal((await visitor.request(mediaPath(long))).status, 200);
    await admin.post(settlement(upgrade.id, "refund"), {
      reference: "video-upgrade-refund",
    });
    assert.deepEqual((await profile()).videos, { nameplate: standard.id });
    assert.equal(
      (await owner.json("/api/shop")).studio.clips.find(
        (clip) => clip.id === long.id,
      ).available,
      false,
    );
    await visitor.json(mediaPath(long), {}, 404);
    assert.equal((await owner.request(mediaPath(long))).status, 200);
    await change(long, "equip", "banner", 403);
    await change(spare, "delete");
    const { order: banner } = await order("event-horizon", 7900);
    await admin.post(settlement(banner.id, "pay"), {
      reference: "video-test-banner",
    });
    await owner.post("/api/me/shop/event-horizon/equip");
    assert.equal((await profile()).cosmetics.banner, "event-horizon");
    await change(standard, "equip", "banner");
    assert.equal((await profile()).cosmetics.banner, undefined);
    await change(standard, "delete");
    await visitor.json(mediaPath(standard), {}, 404);
    assert.deepEqual((await profile()).videos, {});
    assert.equal((await visitor.json("/api/funds")).totalPaise, 0);
  },
);

integrationTest(
  "admin artwork, shop pricing, milestone badges and per-rank borders persist independently of student purchases",
  async (t) => {
    const folder = mkdtempSync(join(tmpdir(), "spotlight-artwork-"));
    const open = async (enable) =>
      await createApplication({
        env: { ENABLE_DEMO_ADMIN: enable ? "1" : "0" },
        dataDir: folder,
        seedDemo: false,
        logger: quiet,
      });
    let app = await open(true);
    t.after(async () => {
      await app.close();
      rmSync(folder, { recursive: true, force: true });
    });
    const admin = browser(async (request) => await app.handle(request));
    const student = browser(async (request) => await app.handle(request));
    const visitor = browser(async (request) => await app.handle(request));
    const png = readFileSync(
      new URL("../public/art/mark.png", import.meta.url),
    );
    const gif = Buffer.from(
      "R0lGODlhAQABAIAAAAAAAP///yH5BAAAAAAALAAAAAABAAEAAAIBRAA7",
      "base64",
    );
    const animated = Buffer.concat([gif.subarray(0, -1), gif.subarray(19)]);
    const upload = (client, path, fields, art = png, status = 200) => {
      const form = new FormData();
      form.set("fields", JSON.stringify(fields));
      form.set("artwork", new Blob([art]), "artwork");
      return client.json(
        "/api/admin" + path,
        { method: "POST", body: form },
        status,
      );
    };
    const catalogItem = async (client, id) =>
      (await client.json("/api/shop")).items.find((item) => item.id === id);
    const design = () => visitor.json("/api/appearance");
    const media = (id) => "/media/artwork/" + id;
    const creationKey = "f3cc7e4a-a07a-4b8b-8c53-00bf7732468a";
    const original = {
      creationKey,
      category: "nameplate",
      name: "Forest Trail",
      description: "Hand-painted.",
      amountPaise: 6500,
      active: true,
    };
    await upload(visitor, "/shop/items", original, png, 401);
    await admin.post("/api/auth/demo");
    await student.post("/api/auth/demo");
    await student.profile({
      handle: "artisan",
      name: "Art Student",
      bio: "Studio work",
    });
    await student.post("/api/me/tasks/bio/collect");
    assert.deepEqual((await design()).rankBorders, []);
    assert.equal((await design()).milestones.length, 6);
    await upload(admin, "/shop/items", original, Buffer.from("<svg/>"), 415);
    await upload(
      admin,
      "/shop/items",
      original,
      Buffer.alloc(5 * 1024 ** 2 + 1),
      413,
    );
    const { id } = await upload(admin, "/shop/items", original, png, 201);
    assert.deepEqual(await upload(admin, "/shop/items", original, png, 201), {
      id,
    });
    const item = await catalogItem(visitor, id);
    assert.equal(item.category, "nameplate");
    const image = await visitor.request(media(item.art.id));
    assert.equal(image.headers.get("Content-Type"), "image/png");
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);

    const { order } = await student.post(
      "/api/me/shop/" + id + "/order",
      { amountPaise: 6500 },
      201,
    );
    await admin.post("/api/admin/shop/items/" + id, {
      name: "Forest Trail",
      description: "Revised.",
      amountPaise: 8200,
      active: false,
    });
    assert.equal(await catalogItem(visitor, id), undefined);
    assert.equal(
      (await catalogItem(student, id)).pendingOrder.amountPaise,
      6500,
    );
    await admin.post("/api/admin/shop/orders/" + order.id + "/pay", {
      reference: "verified-artwork",
    });
    await student.post("/api/me/shop/" + id + "/equip");
    const publicProfile = async () =>
      (await visitor.json("/api/profiles/artisan")).profile;
    assert.equal((await publicProfile()).cosmeticArt.nameplate.id, item.art.id);
    const receipt = (await student.json("/api/me/receipts")).shopOrders[0];
    assert.equal(receipt.itemName, "Forest Trail");
    assert.equal(receipt.amountPaise, 6500);

    await upload(
      admin,
      "/shop/items/" + id,
      {
        name: "Forest Trail",
        description: "Now animated.",
        amountPaise: 8200,
        active: true,
      },
      animated,
    );
    const replacement = (await catalogItem(visitor, id)).art;
    assert.equal(replacement.animated, true);
    assert.notEqual(replacement.id, item.art.id);
    await visitor.json(media(item.art.id), {}, 404);
    const { id: milestone } = await upload(
      admin,
      "/appearance/milestones",
      { name: "Studio Spark", xp: 75, enabled: true },
      png,
      201,
    );
    assert.equal((await design()).milestones[0].id, milestone);
    await admin.post("/api/admin/appearance/milestones/spark", {
      name: "First Light",
      xp: 100,
      enabled: false,
    });
    assert.ok(
      !(await design()).milestones.some((badge) => badge.id === "spark"),
    );
    const settings = {
      enabled: true,
      color: "#f7be49",
      thickness: 4,
      stroke: "solid",
      glow: 12,
      slice: 18,
    };
    await admin.post(
      "/api/admin/appearance/ranks/2",
      { ...settings, color: "red; background: yellow" },
      400,
    );
    await upload(admin, "/appearance/ranks/1", settings);
    await admin.post("/api/admin/appearance/ranks/2", {
      ...settings,
      stroke: "dashed",
    });
    await admin.post("/api/admin/appearance/ranks/3", {
      ...settings,
      enabled: false,
    });
    const appearance = await design();
    assert.deepEqual(
      appearance.rankBorders.map((border) => border.rank),
      [1, 2],
    );
    assert.ok(appearance.rankBorders[0].art);
    assert.equal(appearance.rankBorders[1].stroke, "dashed");
    assert.equal((await visitor.request("/leader-fire.css")).status, 404);

    await app.close();
    app = await open(false);
    assert.deepEqual(await design(), appearance);
    assert.equal(
      (await publicProfile()).cosmeticArt.nameplate.id,
      replacement.id,
    );
    assert.equal(
      (
        await visitor.request(media(replacement.id), { method: "HEAD" })
      ).headers.get("Content-Type"),
      "image/gif",
    );
    await upload(student, "/shop/items", original, png, 401);
    await student.post("/api/auth/demo");
    await upload(student, "/shop/items", original, png, 403);
    await student.post("/api/admin/appearance/ranks/1", settings, 403);
  },
);

integrationTest(
  "CORS, CSRF and health responses enforce the site origin and keep private inputs out of logs",
  async (t) => {
    const logs = [];
    const logger = {
      info: (line) => logs.push(JSON.parse(line)),
      error: (line) => logs.push(JSON.parse(line)),
    };
    const app = await createApplication({
      env: { APP_ORIGIN: local },
      dataDir: ":memory:",
      seedDemo: false,
      logger,
    });
    const request = async (path, options) =>
      await app.handle(new Request(local + path, options));
    const contact = {
      method: "POST",
      headers: { Origin: local, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Student",
        email: "private@example.test",
        subject: "Help",
        message: "Private message",
      }),
    };
    let closed = false;
    t.after(async () => {
      if (!closed) await app.close();
    });
    const live = await request("/health");
    assert.deepEqual(await live.json(), { ok: true });
    assert.match(live.headers.get("x-request-id"), /^[0-9a-f-]{36}$/);
    assert.equal(live.headers.get("x-frame-options"), "DENY");
    const foreign = "https://unrelated.example";
    for (const origin of [foreign, local]) {
      const preflight = await request("/api/contact", {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type,x-spotlight-request",
        },
      });
      assert.equal(preflight.status, origin === local ? 204 : 403);
      assert.equal(
        preflight.headers.get("access-control-allow-origin"),
        origin === local ? local : null,
      );
    }
    assert.equal((await request("/api/contact", contact)).status, 403);
    const wrong = await request("/api/contact", {
      ...contact,
      headers: {
        ...contact.headers,
        Origin: foreign,
        "X-Spotlight-Request": "1",
      },
    });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.headers.has("access-control-allow-origin"), false);
    const valid = await request("/api/contact", {
      ...contact,
      headers: { ...contact.headers, "X-Spotlight-Request": "1" },
    });
    assert.equal(valid.status, 201);
    assert.equal((await request("/api/session?admin=1")).status, 400);
    assert.equal(
      (await request("/auth/google?returnTo=/&returnTo=/admin")).status,
      400,
    );
    assert.ok(
      logs.some(
        (entry) =>
          entry.requestId === valid.headers.get("x-request-id") &&
          entry.status === 201,
      ),
    );
    assert.doesNotMatch(
      JSON.stringify(logs),
      /Private message|private@example.test/,
    );
    await app.close();
    closed = true;
    const unavailable = await request("/health");
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), {
      error: "Service unavailable.",
    });
  },
);

integrationTest(
  "request throttling survives restart and uses the socket IP for untrusted peers",
  async (t) => {
    const folder = mkdtempSync(join(tmpdir(), "spotlight-limits-"));
    let time = Date.parse("2027-01-31T08:30:00Z");
    const open = async () =>
      await createApplication({
        env: {},
        dataDir: folder,
        seedDemo: false,
        now: () => time,
        logger: quiet,
      });
    let app = await open();
    t.after(async () => {
      await app.close();
      rmSync(folder, { recursive: true, force: true });
    });
    const contact = async (peerIp, claimedIp) =>
      await app.handle(
        new Request(local + "/api/contact", {
          method: "POST",
          headers: {
            Origin: local,
            "X-Spotlight-Request": "1",
            "X-Forwarded-For": claimedIp,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            name: "Student",
            email: "student@example.test",
            subject: "Help",
            message: "Same message",
          }),
        }),
        { peerIp },
      );
    const peer = "192.0.2.51";
    for (let i = 1; i <= 15; i++)
      assert.equal((await contact(peer, "198.51.100." + i)).status, 201);
    const blocked = await contact(peer, "198.51.100.16");
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get("retry-after"), "900");
    assert.equal((await blocked.json()).code, "RATE_LIMITED");
    await app.close();
    app = await open();
    assert.equal((await contact(peer, "198.51.100.17")).status, 429);
    assert.equal((await contact("192.0.2.52", "198.51.100.17")).status, 201);
    time += 15 * 60_000;
    assert.equal((await contact(peer, "198.51.100.18")).status, 201);
  },
);
