import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { statements } from "./database.mjs";
import { HttpError, loopbackHost } from "./http.mjs";

const minute = 60_000;
const day = 24 * 60 * minute;
const currency = "INR";
const digest = (value) =>
  createHash("sha256").update(value).digest("base64url");
const random = () => randomBytes(32).toString("base64url");

function fail(status, message) {
  return new HttpError(status, message);
}

function equal(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function checkSignature(message, supplied, secret) {
  const expected = createHmac("sha256", secret).update(message).digest("hex");
  if (
    typeof supplied !== "string" ||
    !/^[\da-f]{64}$/i.test(supplied) ||
    !equal(expected, supplied.toLowerCase())
  ) {
    throw fail(400, "Payment signature could not be verified.");
  }
}

function configured(env, names) {
  const set = names.filter(
    (name) => typeof env[name] === "string" && env[name].trim(),
  );
  if (set.length && set.length !== names.length) {
    throw new Error(
      "Complete the provider configuration by setting " +
        names.join(", ") +
        ".",
    );
  }
  return set.length > 0;
}

function serviceOrigin(value, label) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Set a valid " + label + ".");
  }
  if (
    !(
      url.protocol === "https:" ||
      (loopbackHost(url.hostname) && url.protocol === "http:")
    ) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error(label + " must be an HTTPS origin or a local HTTP origin.");
  }
  return url.origin;
}

export function providerConfig(env, { payments = true } = {}) {
  const localDemo = env.SPOTLIGHT_LOCAL_DEMO === "1";
  const google =
    !localDemo && configured(env, ["SUPABASE_URL", "SUPABASE_ANON_KEY"]);
  const razorpay =
    payments &&
    configured(env, [
      "RAZORPAY_KEY_ID",
      "RAZORPAY_KEY_SECRET",
      "RAZORPAY_WEBHOOK_SECRET",
    ]);
  const appOrigin =
    env.APP_ORIGIN?.trim() || google
      ? serviceOrigin(env.APP_ORIGIN, "APP_ORIGIN")
      : "";
  const supabaseOrigin = google
    ? serviceOrigin(env.SUPABASE_URL, "SUPABASE_URL")
    : "";
  if (localDemo && (!appOrigin || !loopbackHost(new URL(appOrigin).hostname))) {
    throw new Error(
      "SPOTLIGHT_LOCAL_DEMO requires an explicit localhost APP_ORIGIN.",
    );
  }
  const razorpayMode = razorpay
    ? /^rzp_(test|live)_[A-Za-z0-9]+$/.exec(env.RAZORPAY_KEY_ID.trim())?.[1]
    : null;
  if (razorpay && !razorpayMode)
    throw new Error(
      "Set a Razorpay key ID beginning with rzp_test_ or rzp_live_.",
    );
  if (razorpayMode === "live" && !appOrigin.startsWith("https://")) {
    throw new Error("Live Razorpay checkout requires an HTTPS APP_ORIGIN.");
  }
  return { appOrigin, supabaseOrigin, razorpayMode };
}

function safeReturn(value, origin) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    /[\\\u0000-\u001f]/.test(value)
  )
    return "/";
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.pathname.startsWith("//")) return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}

async function request(fetchImpl, url, options, service) {
  let response;
  try {
    response = await fetchImpl(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw fail(503, service + " is temporarily unavailable. Please try again.");
  }
  if (!response.ok)
    throw fail(502, service + " could not complete this request.");
  try {
    return await response.json();
  } catch {
    throw fail(502, service + " returned an unreadable response.");
  }
}

async function googleProvider(
  env,
  { appOrigin: app, supabaseOrigin },
  db,
  now,
  fetchImpl,
) {
  const sql = statements(db);
  const auth = supabaseOrigin + "/auth/v1";
  const cookieSuffix =
    "; Path=/auth/callback; HttpOnly; SameSite=Lax" +
    ((await app.startsWith("https:")) ? "; Secure" : "");
  const key = env.SUPABASE_ANON_KEY.trim();
  const insert = sql("INSERT INTO spotlight_oauth VALUES ($1, $2, $3, $4, $5)");
  const take = sql(
    "DELETE FROM spotlight_oauth WHERE id = $1 AND binding = $2 AND expires > $3 RETURNING verifier, return_to",
  );
  const prune = sql("DELETE FROM spotlight_oauth WHERE expires <= $1");

  async function start(returnTo = "/", { reauth = false } = {}) {
    const id = random();
    const browser = random();
    const verifier = random();
    const startTime = now();
    await prune.run(startTime);
    await insert.run(
      id,
      digest(browser),
      verifier,
      safeReturn(returnTo, app),
      startTime + 10 * minute,
    );
    const callback = new URL("/auth/callback", app);
    callback.searchParams.set("flow", id);
    const authorize = new URL(auth + "/authorize");
    authorize.searchParams.set("provider", "google");
    authorize.searchParams.set("redirect_to", callback.href);
    authorize.searchParams.set("code_challenge", digest(verifier));
    authorize.searchParams.set("code_challenge_method", "s256");
    if (reauth) authorize.searchParams.set("prompt", "select_account");
    return {
      url: authorize.href,
      cookie:
        "spot_oauth_" + id + "=" + browser + "; Max-Age=600" + cookieSuffix,
    };
  }

  async function finish(callbackUrl, cookieHeader = "") {
    const url = new URL(callbackUrl, app);
    const id = url.searchParams.get("flow") || "";
    if (
      url.origin !== app ||
      url.pathname !== "/auth/callback" ||
      !/^[A-Za-z0-9_-]{43}$/.test(id)
    ) {
      throw fail(400, "This sign-in link is invalid. Start sign-in again.");
    }
    const cookieName = "spot_oauth_" + id + "=";
    const value = String(cookieHeader)
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(cookieName))
      ?.slice(cookieName.length);
    const clearCookie = cookieName + "; Max-Age=0" + cookieSuffix;
    let returnTo = "/";
    try {
      const flow = value && (await take.get(id, digest(value), now()));
      if (!flow)
        throw fail(400, "This sign-in session expired. Start sign-in again.");
      returnTo = flow.return_to;
      const code = url.searchParams.get("code");
      if (!code || url.searchParams.has("error"))
        throw fail(400, "Sign-in was interrupted. Please try again.");
      const tokens = await request(
        fetchImpl,
        auth + "/token?grant_type=pkce",
        {
          method: "POST",
          headers: { apikey: key, "Content-Type": "application/json" },
          body: JSON.stringify({
            auth_code: code,
            code_verifier: flow.verifier,
          }),
        },
        "Google sign-in",
      );
      if (typeof tokens.access_token !== "string" || !tokens.access_token)
        throw fail(401, "Sign-in could not be verified.");
      const user = await request(
        fetchImpl,
        auth + "/user",
        {
          headers: {
            apikey: key,
            Authorization: "Bearer " + tokens.access_token,
          },
        },
        "Google sign-in",
      );
      const linkedGoogle =
        user.app_metadata?.provider === "google" ||
        user.app_metadata?.providers?.includes("google") ||
        user.identities?.some((identity) => identity.provider === "google");
      if (
        !linkedGoogle ||
        user.is_anonymous ||
        typeof user.id !== "string" ||
        !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(user.id)
      ) {
        throw fail(401, "Your Google account could not be verified.");
      }
      const metadata = user.user_metadata || {};
      const name =
        [metadata.full_name, metadata.name].find(
          (v) => typeof v === "string" && v !== user.email,
        ) || "";
      const photo = metadata.avatar_url || metadata.picture;
      let avatar = "";
      try {
        const image = new URL(photo);
        if (
          image.protocol === "https:" &&
          !image.username &&
          !image.password &&
          image.href.length <= 2048
        )
          avatar = image.href;
      } catch {}
      return {
        id: user.id,
        name: name.slice(0, 100),
        avatar,
        returnTo,
        clearCookie,
      };
    } catch (err) {
      err.clearCookie = clearCookie;
      err.returnTo = returnTo;
      throw err;
    }
  }
  return { start, finish, prune: async () => await prune.run(now()) };
}

const providerOrderPattern = /^order_[A-Za-z0-9_-]{1,100}$/;
const paymentPattern = /^pay_[A-Za-z0-9_-]{1,100}$/;
const refundPattern = /^rfnd_[A-Za-z0-9_-]{1,100}$/;

function razorpayProvider(env, db, now, fetchImpl) {
  const keyId = env.RAZORPAY_KEY_ID.trim();
  const secret = env.RAZORPAY_KEY_SECRET.trim();
  const webhookSecret = env.RAZORPAY_WEBHOOK_SECRET.trim();
  const authorization =
    "Basic " + Buffer.from(keyId + ":" + secret).toString("base64");
  const creating = new Map();
  const finalizing = new Map();
  let reconciliation;
  const sql = statements(db);
  const orders = {
    local: sql("SELECT * FROM spotlight_rp_orders WHERE local_id = $1"),
    remote: sql("SELECT * FROM spotlight_rp_orders WHERE provider_id = $1"),
    bind: sql(
      "INSERT INTO spotlight_rp_orders(local_id,provider_id,amount,created,next_check) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
    ),
    reserve: sql(
      "UPDATE spotlight_rp_orders SET primary_payment = coalesce(primary_payment, $1) WHERE provider_id = $2",
    ),
    poll: sql(
      "SELECT * FROM spotlight_rp_orders WHERE primary_payment IS NULL AND next_check <= $1 ORDER BY next_check LIMIT 12",
    ),
    delay: sql(
      "UPDATE spotlight_rp_orders SET next_check = $1 WHERE provider_id = $2",
    ),
  };
  const jobs = {
    add: sql(
      "INSERT INTO spotlight_rp_jobs(payment_id,local_id,stage,next_check) VALUES($1,$2,'verify',$3) ON CONFLICT DO NOTHING",
    ),
    get: sql("SELECT * FROM spotlight_rp_jobs WHERE payment_id = $1"),
    update: sql(
      "UPDATE spotlight_rp_jobs SET stage = $1, next_check = $2, refund_id = coalesce($3,refund_id) WHERE payment_id = $4",
    ),
    poll: sql(
      "SELECT j.payment_id, o.provider_id FROM spotlight_rp_jobs j JOIN spotlight_rp_orders o USING(local_id) WHERE j.stage IN ('verify','refund_pending') AND j.next_check <= $1 ORDER BY j.next_check LIMIT 20",
    ),
  };

  async function api(path, body, headers = {}) {
    return await request(
      fetchImpl,
      "https://api.razorpay.com/v1" + path,
      {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
      "Razorpay",
    );
  }

  function checkoutView(binding) {
    return {
      id: binding.provider_id,
      keyId,
      amountPaise: binding.amount,
      currency,
    };
  }

  async function createRemote(local) {
    let saved = await orders.local.get(local.id);
    if (!saved) {
      const amount = local.amountPaise;
      const remote = await api("/orders", {
        amount,
        currency,
        receipt: digest(local.id).slice(0, 38),
        notes: { spotlight_order: local.id },
      });
      if (
        !providerOrderPattern.test(remote.id) ||
        remote.amount !== amount ||
        remote.currency !== currency
      ) {
        throw fail(502, "Razorpay returned an unexpected order.");
      }
      await orders.bind.run(local.id, remote.id, amount, now(), now() + minute);
      saved = await orders.local.get(local.id);
    }
    if (!saved || saved.amount !== local.amountPaise)
      throw fail(409, "This order no longer matches the quoted price.");
    return checkoutView(saved);
  }

  async function createOrder(local) {
    if (
      typeof local?.id !== "string" ||
      !Number.isSafeInteger(local.amountPaise) ||
      local.amountPaise <= 0
    ) {
      throw fail(400, "A valid local checkout order is required.");
    }
    if (!creating.has(local.id))
      creating.set(
        local.id,
        db
          .transaction(() => createRemote(local), { lock: "board" })
          .finally(() => creating.delete(local.id)),
      );
    return creating.get(local.id);
  }

  async function verifyCheckout(local, body = {}) {
    const id =
      local?.providerOrderId ||
      (local?.id && (await orders.local.get(local.id))?.provider_id);
    if (
      !body ||
      !id ||
      id !== body.razorpay_order_id ||
      !providerOrderPattern.test(id) ||
      typeof body.razorpay_payment_id !== "string" ||
      !paymentPattern.test(body.razorpay_payment_id)
    ) {
      throw fail(400, "This payment does not belong to this order.");
    }
    checkSignature(
      id + "|" + body.razorpay_payment_id,
      body.razorpay_signature,
      secret,
    );
    return body.razorpay_payment_id;
  }

  function readWebhook(raw, signature) {
    if (!(typeof raw === "string" || Buffer.isBuffer(raw)))
      throw fail(400, "Invalid webhook body.");
    checkSignature(raw, signature, webhookSecret);
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      throw fail(400, "Invalid webhook body.");
    }
    if (event?.event === "refund.processed") {
      const refund = event.payload?.refund?.entity;
      if (
        !refundPattern.test(refund?.id) ||
        !paymentPattern.test(refund?.payment_id)
      ) {
        throw fail(400, "Invalid processed refund.");
      }
      return { refundId: refund.id, paymentId: refund.payment_id };
    }
    if (event?.event !== "payment.captured") return null;
    const entity = event.payload?.payment?.entity;
    if (
      !entity ||
      !providerOrderPattern.test(entity.order_id) ||
      !paymentPattern.test(entity.id)
    ) {
      throw fail(400, "Invalid captured payment.");
    }
    return { providerOrderId: entity.order_id, paymentId: entity.id };
  }

  async function localFor(store, providerId) {
    let binding = await orders.remote.get(providerId);
    let local = await store.byProviderOrder(providerId);
    if (!local && binding) {
      local = await store.order(binding.local_id);
      if (local && !local.providerOrderId)
        await store.bindProviderOrder(local.id, providerId);
      if (local?.providerOrderId && local.providerOrderId !== providerId)
        throw fail(409, "This order has a different checkout.");
    }
    if (!local)
      throw Object.assign(fail(404, "Unknown checkout order."), {
        code: "UNKNOWN_LOCAL_ORDER",
      });
    if (!binding) {
      await orders.bind.run(
        local.id,
        providerId,
        local.amountPaise,
        now(),
        now() + minute,
      );
      binding = await orders.remote.get(providerId);
    }
    if (
      !binding ||
      binding.local_id !== local.id ||
      binding.amount !== local.amountPaise
    ) {
      throw fail(409, "This order no longer matches the stored checkout.");
    }
    return local;
  }

  async function present(local) {
    if (!local) return local;
    const primary = (await orders.local.get(local.id))?.primary_payment;
    const job = primary && (await jobs.get.get(primary));
    if (job?.stage === "refunded") return { ...local, status: "refunded" };
    if (
      job?.stage === "refund_pending" ||
      (primary &&
        local.status === "refunded" &&
        local.refundedPaise < local.amountPaise)
    ) {
      return { ...local, status: "refund_pending" };
    }
    return { ...local };
  }

  async function update(paymentId, stage, refundId = null) {
    await jobs.update.run(stage, now() + minute, refundId, paymentId);
  }

  async function refundSummary(paymentId, knownId) {
    const path = "/payments/" + paymentId;
    const refunds = new Map();
    for (let skip = 0; ; skip += 100) {
      const list = await api(path + "/refunds?count=100&skip=" + skip);
      if (!Array.isArray(list.items))
        throw fail(502, "The refund history is unavailable.");
      for (const item of list.items) {
        if (
          item.payment_id !== paymentId ||
          !refundPattern.test(item.id) ||
          !Number.isSafeInteger(item.amount) ||
          item.amount <= 0
        ) {
          throw fail(502, "The refund history could not be verified.");
        }
        refunds.set(item.id, item);
      }
      if (list.items.length < 100) break;
    }
    if (knownId && !refunds.has(knownId)) {
      const known = await api("/refunds/" + knownId);
      if (
        known.id !== knownId ||
        known.payment_id !== paymentId ||
        !Number.isSafeInteger(known.amount) ||
        known.amount <= 0
      ) {
        throw fail(502, "The previous refund could not be verified.");
      }
      refunds.set(known.id, known);
    }
    let completed = 0;
    let reserved = 0;
    let failures = 0;
    for (const refund of refunds.values()) {
      if (refund.status === "failed") failures++;
      else reserved += refund.amount;
      if (refund.status === "processed") completed += refund.amount;
    }
    return { refunds, completed, reserved, failures };
  }

  async function finishRefund(store, local, payment, job, primary) {
    const { completed, reserved, failures } = await refundSummary(
      payment.id,
      job.refund_id,
    );
    if (primary) await store.applyRefund(local.id, completed);
    if (completed >= local.amountPaise) {
      await update(payment.id, "refunded");
      return "refunded";
    }
    const remaining =
      local.amountPaise - Math.max(reserved, payment.amount_refunded || 0);
    if (remaining <= 0) return "refund_pending";
    const idempotencyKey = digest([payment.id, remaining, failures].join("/"));
    const refund = await api(
      "/payments/" + payment.id + "/refund",
      {
        amount: remaining,
        speed: "normal",
        notes: { spotlight_order: local.id },
      },
      { "X-Refund-Idempotency": idempotencyKey },
    );
    if (
      !refundPattern.test(refund.id) ||
      refund.payment_id !== payment.id ||
      refund.amount !== remaining
    ) {
      throw fail(502, "Razorpay returned an unexpected refund.");
    }
    const processed =
      refund.status === "processed" ? completed + remaining : completed;
    if (primary && processed > completed)
      await store.applyRefund(local.id, processed);
    const stage =
      processed >= local.amountPaise ? "refunded" : "refund_pending";
    await update(payment.id, stage, refund.id);
    return stage;
  }

  const matchesPayment = (payment, local, providerId, paymentId) =>
    payment.id === paymentId &&
    payment.order_id === providerId &&
    payment.currency === currency &&
    payment.amount === local.amountPaise &&
    Number.isSafeInteger(payment.amount_refunded ?? 0) &&
    (payment.amount_refunded ?? 0) >= 0 &&
    (payment.amount_refunded ?? 0) <= payment.amount;

  const isCaptured = (payment) =>
    payment.status === "refunded" ||
    (payment.status === "captured" && payment.captured === true);
  const delivered = (status) =>
    ["credited", "partially_refunded", "placed"].includes(status);

  async function processCapture(store, providerId, paymentId) {
    const local = await localFor(store, providerId);
    await jobs.add.run(paymentId, local.id, now());
    const job = await jobs.get.get(paymentId);
    if (job.local_id !== local.id)
      throw fail(400, "This payment belongs to another order.");
    if (job.stage === "invalid")
      throw fail(422, "This payment did not match the checkout.");
    if (job.stage === "placed") return await present(local);
    if (job.stage === "refunded") return { ...local, status: "refunded" };
    await update(paymentId, job.stage);
    const payment = await api("/payments/" + paymentId);
    if (!matchesPayment(payment, local, providerId, paymentId)) {
      await update(paymentId, "invalid");
      throw fail(422, "This payment did not match the checkout.");
    }
    if (payment.status === "failed") {
      await update(paymentId, "invalid");
      throw fail(422, "This payment failed.");
    }
    if (!isCaptured(payment)) return await present(local);
    await orders.reserve.run(paymentId, providerId);
    const first =
      (await orders.remote.get(providerId)).primary_payment === paymentId;
    const alreadyReturning =
      payment.status === "refunded" || payment.amount_refunded > 0;
    const current = await store.order(local.id);
    if (first && alreadyReturning && delivered(current.status)) {
      const { completed } = await refundSummary(paymentId, job.refund_id);
      const settled = await store.applyRefund(local.id, completed);
      await update(
        paymentId,
        settled.status === "refunded" ? "refunded" : "placed",
      );
      return settled;
    }
    if (first && alreadyReturning) await store.refundOrder(local.id);
    if (first && job.stage !== "refund_pending" && !alreadyReturning) {
      const settled = await store.settle(local.id);
      if (delivered(settled.status)) {
        await update(paymentId, "placed");
        return settled;
      }
      if (settled.status !== "refunded")
        throw fail(503, "The order is awaiting confirmation.");
    }
    await update(paymentId, "refund_pending");
    try {
      const stage = await finishRefund(store, local, payment, job, first);
      return { ...(await store.order(local.id)), status: stage };
    } catch {
      // This durable job is retried even if the browser closes or the webhook is acknowledged.
      return { ...(await store.order(local.id)), status: "refund_pending" };
    }
  }

  async function finalize(store, providerId, paymentId) {
    if (
      !providerOrderPattern.test(providerId) ||
      !paymentPattern.test(paymentId)
    )
      throw fail(400, "Invalid checkout identifiers.");
    const jobKey = providerId + "/" + paymentId;
    if (!finalizing.has(jobKey)) {
      finalizing.set(
        jobKey,
        db
          .transaction(() => processCapture(store, providerId, paymentId), {
            lock: "board",
          })
          .finally(() => finalizing.delete(jobKey)),
      );
    }
    return finalizing.get(jobKey);
  }

  async function syncRefund(store, { refundId, paymentId }) {
    const payment = await api("/payments/" + paymentId);
    const providerId = payment.order_id;
    if (!providerOrderPattern.test(providerId)) return;
    const local = await localFor(store, providerId);
    if (
      !matchesPayment(payment, local, providerId, paymentId) ||
      !isCaptured(payment)
    ) {
      throw fail(422, "This refund did not match a captured payment.");
    }
    const { refunds, completed } = await refundSummary(paymentId, refundId);
    if (refunds.get(refundId)?.status !== "processed")
      throw fail(503, "Razorpay is still updating this refund.");
    await jobs.add.run(paymentId, local.id, now());
    await orders.reserve.run(paymentId, providerId);
    const primary =
      (await orders.remote.get(providerId)).primary_payment === paymentId;
    const current = await store.order(local.id);
    if (primary) await store.applyRefund(local.id, completed);
    if (completed >= local.amountPaise)
      await update(paymentId, "refunded", refundId);
    else if (primary && delivered(current.status))
      await update(paymentId, "placed");
    else await finalize(store, providerId, paymentId);
  }

  async function runReconciliation(store) {
    const time = now();
    for (const job of await jobs.poll.all(time)) {
      try {
        await finalize(store, job.provider_id, job.payment_id);
      } catch {
        /* finalize delays the next attempt or records a terminal mismatch. */
      }
    }
    for (const order of await orders.poll.all(time)) {
      const age = Math.max(0, time - order.created);
      const delay = age < day ? 2 * minute : Math.min(day, age / 8);
      await orders.delay.run(Math.round(time + delay), order.provider_id);
      try {
        const payments = await api(
          "/orders/" + order.provider_id + "/payments",
        );
        for (const p of payments.items || []) {
          if (
            p.order_id === order.provider_id &&
            paymentPattern.test(p.id) &&
            ["captured", "refunded"].includes(p.status)
          ) {
            await finalize(store, order.provider_id, p.id);
          }
        }
      } catch {
        /* The next scan retries after the stored delay. */
      }
    }
  }

  async function reconcile(store) {
    reconciliation ??= runReconciliation(store).finally(() => {
      reconciliation = undefined;
    });
    return reconciliation;
  }

  return {
    createOrder,
    verifyCheckout,
    readWebhook,
    finalize,
    syncRefund,
    reconcile,
    present,
  };
}

export async function createProviders({
  db,
  env = process.env,
  config = providerConfig(env),
  fetchImpl = fetch,
  now = Date.now,
} = {}) {
  return {
    google: config.supabaseOrigin
      ? await googleProvider(env, config, db, now, fetchImpl)
      : null,
    razorpay: config.razorpayMode
      ? razorpayProvider(env, db, now, fetchImpl)
      : null,
    healthy: async () =>
      Boolean(
        (await db.one("SELECT 1 FROM spotlight_oauth LIMIT 1")) ??
        (await db.one("SELECT 1")),
      ),
    close: async () => {},
  };
}
