import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fixtureProviders as createProviders,
  fixtureStore as createStore,
  integrationTest,
} from "./database-fixture.mjs";

const googleEnv = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_ANON_KEY: "public-example",
  APP_ORIGIN: "https://campus.example",
};
const payEnv = {
  RAZORPAY_KEY_ID: "rzp_test_example",
  RAZORPAY_KEY_SECRET: "test-only-merchant",
  RAZORPAY_WEBHOOK_SECRET: "test-only-hook",
};
const accountId = "3d545416-2ea2-4fac-89f8-0f04dba58502";
const sign = (value, secret) =>
  createHmac("sha256", secret).update(value).digest("hex");
const sha = (value) => createHash("sha256").update(value).digest("base64url");
const response = (body, status = 200) => Response.json(body, { status });

async function googleSetup(t) {
  let time = 100;
  const calls = [];
  const providers = await createProviders({
    env: googleEnv,
    now: () => time,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith("/token?grant_type=pkce"))
        return response({
          access_token: "access-on-server",
          refresh_token: "unused",
        });
      if (url.endsWith("/user"))
        return response({
          id: accountId,
          app_metadata: { provider: "google" },
          email: "private@example.test",
          user_metadata: {
            full_name: "Ananya",
            avatar_url: "https://images.example.test/a.png",
          },
        });
      throw Error("unexpected path");
    },
  });
  t.after(async () => await providers.close());
  const start = async (path) => {
    const { url, cookie } = await providers.google.start(path);
    const upstream = new URL(url);
    const callback = new URL(upstream.searchParams.get("redirect_to"));
    callback.searchParams.set("code", "single-use-code");
    return { cookie, browser: cookie.split(";")[0], upstream, callback };
  };
  return {
    start,
    google: providers.google,
    calls,
    advance: (ms) => {
      time += ms;
    },
  };
}

integrationTest(
  "Google PKCE links two distinct browser flows to their own verifier and safe return path",
  async (t) => {
    const { start, google, calls } = await googleSetup(t);
    const a = await start("/leaderboard?q=ari");
    const b = await start("//outside.example/return");
    assert.match(a.cookie, /HttpOnly/);
    assert.match(a.cookie, /Secure/);
    assert.notEqual(a.browser, b.browser);
    assert.equal(a.upstream.origin, googleEnv.SUPABASE_URL);
    assert.equal(a.upstream.searchParams.get("provider"), "google");
    assert.equal(a.upstream.searchParams.get("code_challenge_method"), "s256");
    await assert.rejects(google.finish(a.callback, b.browser), { status: 400 });
    assert.equal(calls.length, 0);

    const both = [a.browser, b.browser].join("; ");
    const result = await google.finish(a.callback, both);
    assert.deepEqual(Object.keys(result).sort(), [
      "avatar",
      "clearCookie",
      "id",
      "name",
      "returnTo",
    ]);
    assert.equal(result.id, accountId);
    assert.equal(result.name, "Ananya");
    assert.equal(result.returnTo, "/leaderboard?q=ari");
    assert.match(result.clearCookie, /Max-Age=0/);
    const exchange = JSON.parse(calls[0].options.body);
    assert.equal(exchange.auth_code, "single-use-code");
    assert.equal(
      sha(exchange.code_verifier),
      a.upstream.searchParams.get("code_challenge"),
    );
    assert.equal(
      calls[1].options.headers.Authorization,
      "Bearer access-on-server",
    );
    await assert.rejects(google.finish(a.callback, both), { status: 400 });
    assert.equal((await google.finish(b.callback, both)).returnTo, "/");
  },
);

integrationTest(
  "Google rejects expired or mismatched callback origins before exchanging a code",
  async (t) => {
    const { start, google, advance, calls } = await googleSetup(t);
    const { callback, browser } = await start("/");
    const foreign = new URL(callback);
    foreign.host = "outside.example";
    await assert.rejects(google.finish(foreign, browser), { status: 400 });
    advance(601_000);
    await assert.rejects(google.finish(callback, browser), { status: 400 });
    assert.equal(calls.length, 0);
  },
);

async function moneySetup(t) {
  const folder = mkdtempSync(join(tmpdir(), "spotlight-provider-test-"));
  let time = 1_000_000;
  let serial = 0;
  const statePath = join(folder, "providers.sqlite");
  const store = await createStore({
    path: join(folder, "board.sqlite"),
    now: () => time,
  });
  const payments = new Map();
  const refunds = new Map();
  const refundPosts = [];
  const remoteOrders = [];
  let loseRefundResponse = false;
  const fetchImpl = async (url, options) => {
    assert.equal(new URL(url).origin, "https://api.razorpay.com");
    assert.equal(
      options.headers.Authorization,
      "Basic " +
        Buffer.from(
          payEnv.RAZORPAY_KEY_ID + ":" + payEnv.RAZORPAY_KEY_SECRET,
        ).toString("base64"),
    );
    const path = new URL(url).pathname.slice(3);
    if (options.method === "POST" && path === "/orders") {
      const body = JSON.parse(options.body);
      const remote = { ...body, id: "order_" + ++serial };
      remoteOrders.push(remote);
      return response(remote);
    }
    const parts = path.slice(1).split("/");
    if (parts[0] === "orders" && parts[2] === "payments") {
      return response({
        items: [...payments.values()].filter((p) => p.order_id === parts[1]),
      });
    }
    if (parts[0] === "refunds")
      return response(
        refunds.get(parts[1]) || {},
        refunds.has(parts[1]) ? 200 : 404,
      );
    if (parts[0] !== "payments" || !payments.has(parts[1]))
      return response({}, 404);
    const payment = payments.get(parts[1]);
    if (parts.length === 2) return response(payment);
    if (parts[2] === "refunds")
      return response({
        items: [...refunds.values()].filter((r) => r.payment_id === payment.id),
      });
    if (parts[2] === "refund" && options.method === "POST") {
      const { amount } = JSON.parse(options.body);
      const refund = {
        id: "rfnd_" + ++serial,
        payment_id: payment.id,
        amount,
        status: "pending",
      };
      refunds.set(refund.id, refund);
      refundPosts.push(options);
      if (loseRefundResponse) {
        loseRefundResponse = false;
        throw new Error("response was lost");
      }
      return response(refund);
    }
    return response({}, 404);
  };
  const openProviders = async () =>
    await createProviders({
      env: payEnv,
      statePath,
      now: () => time,
      fetchImpl,
    });
  let providers = await openProviders();
  t.after(async () => {
    await providers.close();
    await store.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const purchase = async (user) => {
    if (!(await store.profile(user)))
      await store.saveProfile(user, { handle: user, name: user });
    const local = await store.createOrder(user, "1000-xp");
    const gateway = await providers.razorpay.createOrder(local);
    await store.bindProviderOrder(local.id, gateway.id);
    const payment = {
      id: "pay_" + ++serial,
      order_id: gateway.id,
      currency: "INR",
      amount: local.amountPaise,
      captured: true,
      status: "captured",
      amount_refunded: 0,
    };
    payments.set(payment.id, payment);
    return { local: await store.order(local.id), gateway, payment };
  };
  return {
    store,
    purchase,
    payments,
    refunds,
    refundPosts,
    remoteOrders,
    get r() {
      return providers.razorpay;
    },
    advance: (ms) => {
      time += ms;
    },
    loseResponse: () => {
      loseRefundResponse = true;
    },
    restart: async () => {
      await providers.close();
      providers = await openProviders();
    },
  };
}

integrationTest(
  "signed checkout and raw webhook agree, verified capture settles exactly once",
  async (t) => {
    const s = await moneySetup(t);
    const { local, gateway, payment } = await s.purchase("student_one");
    const again = await s.r.createOrder(local);
    assert.deepEqual(again, gateway);
    assert.equal(s.remoteOrders.length, 1);
    assert.deepEqual(Object.keys(gateway).sort(), [
      "amountPaise",
      "currency",
      "id",
      "keyId",
    ]);
    const fields = {
      razorpay_order_id: gateway.id,
      razorpay_payment_id: payment.id,
      razorpay_signature: sign(
        gateway.id + "|" + payment.id,
        payEnv.RAZORPAY_KEY_SECRET,
      ),
    };
    assert.equal(await s.r.verifyCheckout(local, fields), payment.id);
    await assert.rejects(
      async () =>
        await s.r.verifyCheckout(local, {
          ...fields,
          razorpay_order_id: "order_different",
        }),
      { status: 400 },
    );
    await assert.rejects(
      async () =>
        await s.r.verifyCheckout(local, {
          ...fields,
          razorpay_signature: "bad",
        }),
      { status: 400 },
    );
    const raw = Buffer.from(
      JSON.stringify({
        event: "payment.captured",
        payload: { payment: { entity: payment } },
      }),
    );
    const signature = sign(raw, payEnv.RAZORPAY_WEBHOOK_SECRET);
    assert.deepEqual(s.r.readWebhook(raw, signature), {
      providerOrderId: gateway.id,
      paymentId: payment.id,
    });
    assert.throws(
      () => s.r.readWebhook(Buffer.concat([raw, Buffer.from(" ")]), signature),
      { status: 400 },
    );
    await Promise.all([
      s.r.finalize(s.store, gateway.id, payment.id),
      s.r.finalize(s.store, gateway.id, payment.id),
    ]);
    await s.restart();
    assert.equal(
      (await s.r.finalize(s.store, gateway.id, payment.id)).status,
      "credited",
    );
    const first = (await s.store.board()).slots[0];
    assert.equal(first.profile.id, (await s.store.profile(local.userId)).id);
    assert.equal(first.profile.xp, 1000);
    assert.equal(s.refundPosts.length, 0);
  },
);

integrationTest(
  "a hidden profile's captured order creates one full refund and survives network uncertainty and restart",
  async (t) => {
    const s = await moneySetup(t);
    const winner = await s.purchase("first_student");
    const losing = await s.purchase("second_student");
    await s.r.finalize(s.store, winner.gateway.id, winner.payment.id);
    await s.store.moderate("second_student", true);
    await s.loseResponse();
    const pending = await s.r.finalize(
      s.store,
      losing.gateway.id,
      losing.payment.id,
    );
    assert.equal(pending.status, "refund_pending");
    assert.equal(s.refundPosts.length, 1);
    assert.ok(s.refundPosts[0].headers["X-Refund-Idempotency"]);
    assert.equal(JSON.parse(s.refundPosts[0].body).amount, 10_000);
    await s.restart();
    assert.equal(
      (await s.r.present(await s.store.order(losing.local.id))).status,
      "refund_pending",
    );
    await s.advance(61_000);
    await s.r.reconcile(s.store);
    assert.equal(s.refundPosts.length, 1);
    const refund = [...(await s.refunds.values())][0];
    refund.status = "processed";
    losing.payment.status = "refunded";
    losing.payment.amount_refunded = 10_000;
    await s.advance(61_000);
    await s.r.reconcile(s.store);
    assert.equal(
      (await s.r.present(await s.store.order(losing.local.id))).status,
      "refunded",
    );
    assert.equal(
      (await s.store.board()).slots[0].profile.handle,
      "first_student",
    );
    assert.equal(s.refundPosts.length, 1);
  },
);

integrationTest(
  "unconfirmed and mismatched payments cannot add XP, missing callback is reconciled",
  async (t) => {
    const s = await moneySetup(t);
    const bad = await s.purchase("wrong_currency");
    bad.payment.currency = "USD";
    await assert.rejects(
      s.r.finalize(s.store, bad.gateway.id, bad.payment.id),
      { status: 422 },
    );
    const waiting = await s.purchase("pending_capture");
    waiting.payment.status = "authorized";
    waiting.payment.captured = false;
    assert.equal(
      (await s.r.finalize(s.store, waiting.gateway.id, waiting.payment.id))
        .status,
      "pending",
    );
    assert.equal((await s.store.board()).slots.length, 0);
    const missed = await s.purchase("missed_callback");
    await s.advance(125_000);
    await s.r.reconcile(s.store);
    assert.equal(
      (await s.r.present(await s.store.order(missed.local.id))).status,
      "credited",
    );
    assert.equal(
      (await s.store.board()).slots[0].profile.handle,
      "missed_callback",
    );
  },
);

integrationTest(
  "a distinct second capture on an already credited order is refunded",
  async (t) => {
    const s = await moneySetup(t);
    const first = await s.purchase("one_student");
    await s.r.finalize(s.store, first.gateway.id, first.payment.id);
    const duplicate = { ...first.payment, id: "pay_second" };
    await s.payments.set(duplicate.id, duplicate);
    assert.equal(
      (await s.r.finalize(s.store, first.gateway.id, duplicate.id)).status,
      "refund_pending",
    );
    assert.equal(
      (await s.r.present(await s.store.order(first.local.id))).status,
      "credited",
    );
    assert.equal((await s.store.board()).slots[0].profile.xp, 1000);
    assert.equal(s.refundPosts.length, 1);
  },
);

integrationTest(
  "processed refund events reverse purchased XP proportionally and remain idempotent after restart",
  async (t) => {
    const s = await moneySetup(t);
    const { local, gateway, payment } = await s.purchase("refund_student");
    await s.store.saveProfile(local.userId, {
      bio: "Independent task credit.",
    });
    await s.store.collectTask(local.userId, "bio");
    await s.r.finalize(s.store, gateway.id, payment.id);

    const notify = async (id, amount) => {
      const refund = {
        id,
        payment_id: payment.id,
        amount,
        status: "processed",
      };
      await s.refunds.set(id, refund);
      const body = Buffer.from(
        JSON.stringify({
          event: "refund.processed",
          payload: { refund: { entity: refund } },
        }),
      );
      const event = s.r.readWebhook(
        body,
        sign(body, payEnv.RAZORPAY_WEBHOOK_SECRET),
      );
      return async () => await s.r.syncRefund(s.store, event);
    };
    payment.amount_refunded = 3333;
    const partial = await notify("rfnd_partial", 3333);
    await Promise.all([partial(), partial()]);
    assert.equal((await s.store.profile(local.userId)).xp, 767);
    assert.equal((await s.store.order(local.id)).refundedPaise, 3333);
    assert.equal(
      (await s.r.present(await s.store.order(local.id))).status,
      "partially_refunded",
    );
    assert.equal((await s.store.board()).recent.length, 1);

    await s.restart();
    await partial();
    assert.equal((await s.store.profile(local.userId)).xp, 767);
    payment.amount_refunded = 10_000;
    payment.status = "refunded";
    const remainder = await notify("rfnd_remainder", 6667);
    await remainder();
    await partial();
    assert.equal((await s.store.profile(local.userId)).xp, 100);
    assert.equal(
      (await s.store.receipts(local.userId))[0].refundedPaise,
      10_000,
    );
    assert.equal(
      (await s.r.present(await s.store.order(local.id))).status,
      "refunded",
    );
    assert.equal(
      (await s.r.finalize(s.store, gateway.id, payment.id)).status,
      "refunded",
    );
    assert.equal(s.refundPosts.length, 0);
  },
);
