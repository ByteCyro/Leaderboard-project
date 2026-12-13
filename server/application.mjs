import { randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import { extname, join } from "node:path";
import { createAccounts, verificationFreshness } from "./accounts.mjs";
import { createDatabase, databaseSchema } from "./database.mjs";
import { createStorage } from "./storage.mjs";
import { createStore } from "./store.mjs";
import { createProviders, providerConfig } from "./providers.mjs";
import { shopItems } from "./shop.mjs";
import { inspectVideo, mediaRange } from "./video.mjs";
import { inspectArtwork } from "./artwork.mjs";
import {
  clientAddress,
  errorResponse,
  fail,
  hexKey,
  HttpError,
  json,
  log,
  loopbackHost,
  preflight,
  responseHeaders,
} from "./http.mjs";
import {
  mediaType,
  readArtwork,
  readBytes,
  readJson,
  readQuery,
  schemas,
  uuid,
} from "./validation.mjs";

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};
const isRead = (method) => method === "GET" || method === "HEAD";
const inPath = (path, prefix) =>
  path === prefix || path.startsWith(prefix + "/");
const webhookPath = "/api/webhooks/razorpay";
const verificationRoutes = new Set([
  "GET /api/admin/verification",
  "POST /api/admin/verification/enroll",
  "POST /api/admin/verification/verify",
]);
const artworkPath = new RegExp("^/media/artwork/(" + uuid + ")$");
const shopCancelPath = new RegExp(
  "^/api/me/shop-orders/(" + uuid + ")/cancel$",
);
const videoEditPath = new RegExp(
  "^/api/me/videos/(" + uuid + ")/(equip|remove|delete)$",
);
const videoPath = new RegExp("^/media/videos/(" + uuid + ")[.]mp4$");
const xpOrderPath = new RegExp("^/api/orders/(" + uuid + ")(/confirm)?$");
const adminShopPath = new RegExp(
  "^/api/admin/shop/orders/(" + uuid + ")/(pay|refund|cancel)$",
);
const inboxPath = new RegExp("^/api/admin/contact/(" + uuid + ")$");
const rateRules = {
  login: [10, 40],
  callback: [10, 60],
  signup: [60, 60, 8],
  contact: [15, 15],
  report: [15, 60, 5],
  payment: [10, 150, 35],
  checkoutStatus: [5, 240, 120],
  avatar: [10, 90, 12],
  video: [10, 60, 20],
  artwork: [10, 100, 50],
  webhook: [1, 600],
  enrollment: [10, 40, 5],
  verification: [5, 60, 5],
  adminWrites: [10, 240, 120],
};

function requestArea(path) {
  if (inPath(path, "/api/admin") || inPath(path, "/admin")) return "admin";
  if (inPath(path, "/auth") || inPath(path, "/api/auth")) return "auth";
  if (inPath(path, "/api/webhooks")) return "webhook";
  if (inPath(path, "/api")) return "api";
  if (path === "/health") return "health";
  return "public";
}

const publicOrder = (order) => ({
  id: order.id,
  amountPaise: order.amountPaise,
  ...(order.packId
    ? { packId: order.packId, xp: order.xp }
    : { rank: order.rank }),
  status: order.status,
  at: order.at,
  settledAt: order.settledAt,
  refundedPaise: order.refundedPaise,
});
const publicShopOrder = ({
  id,
  itemId,
  itemName,
  amountPaise,
  status,
  at,
  updatedAt,
}) => ({
  id,
  itemId,
  itemName:
    itemName || shopItems.find((item) => item.id === itemId)?.name || itemId,
  amountPaise,
  status,
  at,
  updatedAt,
});

function redirect(target, cookies = []) {
  const response = new Response(null, {
    status: 303,
    headers: { Location: target, "Cache-Control": "no-store" },
  });
  for (const value of cookies) response.headers.append("Set-Cookie", value);
  return response;
}

export async function createApplication({
  env = process.env,
  projectRoot = process.cwd(),
  database,
  storage: injectedStorage,
  seedDemo,
  now = Date.now,
  fetchImpl = fetch,
  logger = console,
  checkoutEnabled = false,
} = {}) {
  const config = providerConfig(env, { payments: checkoutEnabled });
  const { appOrigin: configuredOrigin, razorpayMode } = config;
  const hasGoogle = Boolean(config.supabaseOrigin);
  const hosted =
    configuredOrigin && !loopbackHost(new URL(configuredOrigin).hostname);
  if (razorpayMode && !hasGoogle)
    throw new Error("Set up Google sign-in before using Razorpay checkout.");
  const adminIds = new Set(
    (env.ADMIN_USER_IDS || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  const mfaKey = hexKey(env.SPOTLIGHT_MFA_KEY, "SPOTLIGHT_MFA_KEY");
  const requiresMfa = Boolean(hasGoogle && (hosted || mfaKey));
  const getClientAddress = clientAddress(env);
  const db =
    database ?? createDatabase(env, { schema: databaseSchema(config), logger });
  let store, accounts, providers, storage;
  try {
    storage =
      injectedStorage ?? createStorage({ env, db, now, logger, fetchImpl });
    await storage.verify?.();
    providers = await createProviders({ db, env, config, now, fetchImpl });
    store = await createStore({
      db,
      storage,
      seedDemo:
        seedDemo ?? (!hasGoogle && !hosted && env.SPOTLIGHT_SEED_DEMO !== "0"),
      now,
    });
    accounts = await createAccounts(db, {
      storage,
      now,
      adminIds,
      demoAdmin: !hosted && !hasGoogle && env.ENABLE_DEMO_ADMIN === "1",
      mfaKey,
    });
  } catch (error) {
    if (!database) await db.close();
    throw error;
  }
  const checkout = providers.razorpay;
  const present = async (order) =>
    publicOrder(checkout ? await checkout.present(order) : order);

  async function serve(request, url, requestId, peerIp) {
    const path = url.pathname;
    const method = request.method;
    const secure = url.protocol === "https:";
    const local = loopbackHost(url.hostname);
    const siteOrigin = configuredOrigin || url.origin;
    if (url.origin !== siteOrigin || (!configuredOrigin && !local))
      fail(403, "Use the configured site address.");
    const origin = request.headers.get("origin");
    const webhook = method === "POST" && path === webhookPath;
    if (method === "OPTIONS") return preflight(request, siteOrigin);
    if (!webhook && origin !== null && origin !== siteOrigin)
      fail(403, "Open this action from Spotlight.");
    if (
      !webhook &&
      !isRead(method) &&
      (origin !== siteOrigin ||
        request.headers.get("x-spotlight-request") !== "1")
    ) {
      fail(403, "Open this action from Spotlight.");
    }
    const rate = async (name, userId) => {
      const [minutes, perNetwork, perUser] = rateRules[name];
      const duration = minutes * 60_000;
      if (userId && perUser)
        await accounts.limit(name + ":user", userId, perUser, duration);
      await accounts.limit(
        name + ":ip",
        getClientAddress(request, peerIp) || "unavailable",
        perNetwork,
        duration,
      );
    };
    if (path === "/health" && isRead(method)) {
      readQuery(url);
      let ready;
      try {
        ready =
          (await store.healthy()) &&
          (await accounts.healthy()) &&
          (await providers.healthy());
      } catch {
        ready = false;
      }
      if (!ready) fail(503, "Service unavailable.");
      return json({ ok: true });
    }
    const authMode = hasGoogle ? "google" : local ? "demo" : "disabled";
    const paymentMode = checkout
      ? "razorpay-" + razorpayMode
      : checkoutEnabled && local
        ? "demo"
        : "disabled";
    const realSales = Boolean(hasGoogle && !local && razorpayMode !== "test");
    const initSession = await accounts.get(request, secure);
    const session = initSession?.user.id.startsWith(authMode + ":")
      ? initSession
      : null;
    const user = session?.user ?? null;
    const signedIn = () => {
      if (!user) fail(401, "Sign in to continue.");
      return user.id;
    };
    const adminPage = inPath(path, "/admin");
    const adminApi = inPath(path, "/api/admin");
    function requireAdmin(current, verified = true, fresh = false) {
      if (!current || !current.user.id.startsWith(authMode + ":"))
        fail(401, "Sign in to continue.");
      if (!current.admin) fail(403, "Administrator access is required.");
      if (verified && requiresMfa) {
        if (!mfaKey)
          fail(
            503,
            "Administrator verification is unavailable until the server is configured.",
          );
        if (current.mfaAt === null)
          fail(403, "Verify your authenticator to continue.", {
            code: "MFA_REQUIRED",
          });
        const validAfter = now() - verificationFreshness;
        if (
          fresh &&
          (current.mfaAt <= validAfter || current.authAt <= validAfter)
        ) {
          fail(
            403,
            "Sign in again and verify your authenticator to continue.",
            { code: "REAUTH_REQUIRED" },
          );
        }
      }
    }
    if (adminPage || adminApi) {
      if (adminPage && isRead(method) && !session) {
        if (hasGoogle && !url.searchParams.has("signin"))
          return redirect("/auth/google?returnTo=%2Fadmin");
        return redirect(hasGoogle ? "/?signin=retry" : "/");
      }
      const verification = verificationRoutes.has(method + " " + path);
      requireAdmin(session, !adminPage && !verification);
      if (
        adminPage &&
        requiresMfa &&
        session.mfaAt === null &&
        path === "/admin"
      )
        return redirect("/admin/verify");
      if (adminApi && !isRead(method) && !verification)
        await rate("adminWrites", user.id);
    }
    const query =
      inPath(path, "/api") || inPath(path, "/auth") ? readQuery(url) : {};
    const body = (schema) => readJson(request, schema);
    const adminChange = async (action, change, fresh = false) => {
      requireAdmin(await accounts.get(request, secure), true, fresh);
      return await store.adminChange(user, action, requestId, change);
    };
    if (method === "GET" && path === "/api/session") {
      const profile = user ? await store.profile(user.id) : null;
      return json({
        user,
        profile,
        profileHidden: Boolean(
          user && !profile && (await store.profileHidden(user.id)),
        ),
        authMode,
        paymentMode,
        isAdmin: Boolean(session?.admin),
      });
    }
    if (method === "POST" && path === "/api/auth/demo") {
      if (providers.google || !local)
        fail(403, "Practice sign-in is available on the local preview.");
      await rate("login");
      await body();
      const response = json({ ok: true });
      for (const value of await accounts.demo(request, secure))
        response.headers.append("Set-Cookie", value);
      return response;
    }
    if (method === "GET" && path === "/auth/google") {
      if (!providers.google)
        fail(503, "Google sign-in needs a configured Supabase project.");
      await rate("login");
      const flow = await providers.google.start(query.returnTo || "/", {
        reauth: query.reauth === "1",
      });
      return redirect(flow.url, [flow.cookie]);
    }
    if (method === "GET" && path === "/auth/callback") {
      if (!providers.google)
        fail(404, "Google sign-in is unavailable in this preview.");
      await rate("callback");
      try {
        const result = await providers.google.finish(
          url.href,
          request.headers.get("cookie") || "",
        );
        const session = await accounts.login(
          request,
          {
            id: "google:" + result.id,
            name: result.name,
            avatar: result.avatar,
          },
          secure,
        );
        return redirect(result.returnTo, [result.clearCookie, session]);
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        if (error.status >= 500)
          log(logger, "error", "google_signin_failed", {
            requestId,
            status: error.status,
          });
        const retry = new URL(error.returnTo || "/", url.origin);
        retry.searchParams.set("signin", "retry");
        return redirect(
          retry.pathname + retry.search + retry.hash,
          error.clearCookie ? [error.clearCookie] : [],
        );
      }
    }
    if (method === "POST" && path === "/api/auth/logout") {
      await body();
      const response = json({ ok: true });
      response.headers.append(
        "Set-Cookie",
        await accounts.logout(request, secure),
      );
      return response;
    }
    if (method === "GET" && path === "/api/board")
      return json(await store.board());
    if (method === "GET" && path === "/api/xp")
      return json({
        ...(await store.xpHub(user?.id)),
        instructions: await store.paymentInstructions(),
      });
    if (method === "GET" && path === "/api/funds")
      return json(await store.funds());
    if (method === "GET" && path === "/api/shop")
      return json(await store.shop(user?.id));
    if (method === "GET" && path === "/api/appearance")
      return json(await store.appearance());
    const artworkMatch = path.match(artworkPath);
    if (artworkMatch && ["GET", "HEAD"].includes(method)) {
      const image = await store.artwork(artworkMatch[1], method === "HEAD");
      if (!image) fail(404, "Artwork unavailable.");
      return new Response(image.data ?? null, {
        headers: {
          "Content-Type": image.mime,
          "Content-Length": String(image.size),
          "Cache-Control": "public, max-age=31536000, immutable",
          "Cross-Origin-Resource-Policy": "same-origin",
        },
      });
    }
    const shopMatch = path.match(
      /^\/api\/me\/shop\/([a-z0-9-]{1,56})\/(order|equip|remove)$/,
    );
    if (method === "POST" && shopMatch) {
      const id = signedIn();
      const [, itemId, action] = shopMatch;
      if (action === "order") {
        await rate("payment", id);
        const { amountPaise } = await body(schemas.shopOrder);
        return json(
          {
            order: publicShopOrder(
              await store.requestCosmetic(id, itemId, amountPaise),
            ),
          },
          201,
        );
      }
      await body();
      return json(await store.updateShop(id, itemId, action));
    }
    const cancelShop = path.match(shopCancelPath);
    if (method === "POST" && cancelShop) {
      const id = signedIn();
      await rate("payment", id);
      await body();
      return json({
        order: publicShopOrder(await store.cancelCosmetic(cancelShop[1], id)),
      });
    }
    if (method === "POST" && path === "/api/me/videos") {
      const id = signedIn();
      await rate("video", id);
      const limits = await store.videoUploadLimits(id);
      if (
        !["video/mp4", "application/octet-stream"].includes(mediaType(request))
      )
        fail(415, "Choose a playable H.264 MP4 file.");
      const data = await readBytes(request, limits.maxBytes);
      const { durationMs } = inspectVideo(data, limits.seconds);
      return json(
        {
          video: await store.saveVideo(id, query.title ?? "", durationMs, data),
        },
        201,
      );
    }
    const videoChange = path.match(videoEditPath);
    if (method === "POST" && videoChange) {
      const id = signedIn();
      const [, videoId, action] = videoChange;
      const fields = await body(
        action === "delete" ? undefined : schemas.placement,
      );
      await store.changeVideo(id, videoId, action, fields.placement);
      return json({ saved: true });
    }
    const publicVideo = path.match(videoPath);
    if (publicVideo && ["GET", "HEAD"].includes(method)) {
      const [, videoId] = publicVideo;
      const info = await store.videoInfo(videoId, user?.id);
      if (!info) fail(404, "Video unavailable.");
      const headers = new Headers({
        "Content-Type": "video/mp4",
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        "Cross-Origin-Resource-Policy": "same-origin",
      });
      const range = request.headers.get("range");
      const bounds = mediaRange(range, info.size);
      if (!bounds) {
        headers.set("Content-Range", `bytes */${info.size}`);
        return new Response(null, { status: 416, headers });
      }
      const { start, end } = bounds;
      const length = end - start + 1;
      headers.set("Content-Length", String(length));
      if (range)
        headers.set("Content-Range", `bytes ${start}-${end}/${info.size}`);
      const body =
        method === "HEAD"
          ? null
          : await store.videoBytes(videoId, user?.id, start, length);
      if (method !== "HEAD" && !body) fail(404, "Video unavailable.");
      return new Response(body, { status: range ? 206 : 200, headers });
    }
    if (method === "POST" && path === "/api/contact") {
      await rate("contact");
      await store.receiveContact(await body(schemas.contact));
      return json({ received: true }, 201);
    }
    const taskMatch = path.match(/^\/api\/me\/tasks\/([a-z-]{1,32})\/collect$/);
    if (method === "POST" && taskMatch) {
      const id = signedIn();
      await body();
      return json(await store.collectTask(id, taskMatch[1]));
    }
    const profileMatch = path.match(
      /^\/api\/profiles\/([a-z0-9][a-z0-9._-]{0,29})$/i,
    );
    if (method === "GET" && profileMatch) {
      const profile = await store.findProfile(profileMatch[1]);
      if (!profile) fail(404, "This profile is unavailable.");
      return json({ profile });
    }
    if (method === "PUT" && path === "/api/me/profile") {
      const id = signedIn();
      if (!(await store.hasProfile(id))) await rate("signup", id);
      const fields = await body(schemas.profile);
      if (
        typeof fields.avatar === "string" &&
        fields.avatar.startsWith("data:")
      )
        fail(400, "Use the profile photo upload.");
      return json({ profile: await store.saveProfile(id, fields) });
    }
    if (method === "POST" && path === "/api/me/avatar") {
      await rate("avatar", signedIn());
      if (mediaType(request) !== "image/jpeg")
        fail(415, "Choose a JPEG photo.");
      const data = await readBytes(request, 350000);
      if (inspectArtwork(data).mime !== "image/jpeg")
        fail(415, "Choose a JPEG photo.");
      return json({ url: await accounts.saveAvatar(data) }, 201);
    }
    const avatarMatch = path.match(/^\/avatars\/([a-f0-9]{64})$/);
    if (["GET", "HEAD"].includes(method) && avatarMatch) {
      const data = await accounts.avatar(avatarMatch[1]);
      if (!data) fail(404, "Photo not found.");
      return new Response(method === "HEAD" ? null : data, {
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "public, max-age=86400",
        },
      });
    }
    if (method === "POST" && path === "/api/orders") {
      const id = signedIn();
      if (paymentMode === "disabled")
        fail(503, "XP purchases are currently unavailable.");
      await rate("payment", id);
      const { packId, attemptId } = await body(schemas.order);
      let order = await store.createOrder(id, packId, attemptId);
      let providerOrder = null;
      if (checkout && order.status === "pending") {
        providerOrder = await checkout.createOrder(order);
        order = await store.bindProviderOrder(order.id, providerOrder.id);
      }
      return json(
        { order: await present(order), checkout: providerOrder },
        201,
      );
    }
    const orderMatch = path.match(xpOrderPath);
    if (orderMatch) {
      const owner = signedIn();
      if (method === "GET" && !orderMatch[2])
        await rate("checkoutStatus", owner);
      if (method === "POST" && orderMatch[2]) await rate("payment", owner);
      const order = await store.order(orderMatch[1]);
      if (!order || order.userId !== owner) fail(404, "Order not found.");
      if (method === "GET" && !orderMatch[2])
        return json({ order: await present(order) });
      if (method === "POST" && orderMatch[2]) {
        if (paymentMode === "disabled")
          fail(503, "XP purchases are currently unavailable.");
        const fields = await body(checkout ? schemas.payment : undefined);
        if (!checkout)
          return json({ order: await present(await store.settle(order.id)) });
        const paymentId = await checkout.verifyCheckout(order, fields);
        const settled = await checkout.finalize(
          store,
          order.providerOrderId,
          paymentId,
        );
        return json({ order: publicOrder(settled) });
      }
    }
    if (webhook) {
      if (!checkout) fail(404, "Razorpay checkout is unavailable.");
      if (mediaType(request) !== "application/json")
        fail(415, "Send this request as JSON.");
      const signature = request.headers.get("x-razorpay-signature");
      if (!/^[a-f0-9]{64}$/i.test(signature ?? ""))
        fail(400, "Payment signature could not be verified.");
      const event = checkout.readWebhook(
        await readBytes(request, 1024 * 1024),
        signature,
      );
      await rate("webhook");
      if (event) {
        try {
          if (event.refundId) await checkout.syncRefund(store, event);
          else
            await checkout.finalize(
              store,
              event.providerOrderId,
              event.paymentId,
            );
        } catch (error) {
          if (error.code !== "UNKNOWN_LOCAL_ORDER") throw error;
        }
      }
      return json({ received: true });
    }
    if (method === "GET" && path === "/api/me/receipts") {
      const id = signedIn();
      return json({
        orders: await Promise.all((await store.receipts(id)).map(present)),
        shopOrders: (await store.shopOrders(id)).map(publicShopOrder),
      });
    }
    if (method === "POST" && path === "/api/reports") {
      const id = signedIn();
      await rate("report", id);
      const { handle, reason } = await body(schemas.report);
      return json({ report: await store.report(id, handle, reason) }, 201);
    }
    if (path === "/api/admin/verification" && method === "GET") {
      if (!requiresMfa)
        fail(404, "Administrator verification is unavailable in this preview.");
      return json(await accounts.verificationStatus(request, secure));
    }
    if (path === "/api/admin/verification/enroll" && method === "POST") {
      if (!requiresMfa)
        fail(404, "Administrator verification is unavailable in this preview.");
      await rate("enrollment", user.id);
      await body();
      return json({
        secret: await accounts.beginVerification(request, secure),
      });
    }
    if (path === "/api/admin/verification/verify" && method === "POST") {
      if (!requiresMfa)
        fail(404, "Administrator verification is unavailable in this preview.");
      await rate("verification", user.id);
      const { code } = await body(schemas.verification);
      return json({ ok: true }, 200, {
        "Set-Cookie": await accounts.verify(request, code, secure),
      });
    }
    if (path === "/api/admin" && method === "GET") {
      const orderSearch = (query.order || "")
        .trim()
        .toLowerCase()
        .replace(/^@/, "");
      const data = await store.adminData(orderSearch);
      return json({
        ...data,
        refunds: await Promise.all(data.refunds.map(present)),
        pick: (await store.board()).pick,
        funds: await store.funds(),
        packs: (await store.xpHub()).packs,
        realSales,
        activity: await store.adminActivity(),
      });
    }
    if (path === "/api/admin/students" && method === "GET") {
      return json({ students: await store.searchStudents(query.q) });
    }
    if (path === "/api/admin/campaign" && method === "POST") {
      const { startDate } = await body(schemas.campaign);
      await adminChange(
        "campaign",
        async () => await store.scheduleCampaign(startDate),
      );
      return json({ funds: await store.funds() });
    }
    if (path === "/api/admin/sales" && method === "POST") {
      const fields = await body(schemas.sale);
      const order = await adminChange(
        "xp_sale",
        async () => await store.recordSale(user.id, fields, realSales),
      );
      return json({ order: await present(order) }, 201);
    }
    if (path === "/api/admin/sales/refund" && method === "POST") {
      const fields = await body(schemas.saleRefund);
      return json({
        order: await present(
          await adminChange(
            "xp_refund",
            async () => await store.recordSaleRefund(fields),
            true,
          ),
        ),
      });
    }
    if (path === "/api/admin/payment-instructions" && method === "POST") {
      const { instructions } = await body(schemas.instructions);
      return json({
        instructions: await adminChange(
          "instructions",
          async () => await store.setPaymentInstructions(instructions),
        ),
      });
    }
    const catalogMatch = path.match(
      /^\/api\/admin\/shop\/catalog\/([a-z0-9-]{1,56})$/,
    );
    if (method === "POST" && catalogMatch) {
      const fields = await body(schemas.catalog);
      await adminChange(
        "catalog",
        async () => await store.updateCatalog(catalogMatch[1], fields),
      );
      return json({ saved: true });
    }
    const productMatch = path.match(
      /^\/api\/admin\/shop\/items(?:\/([a-z0-9-]{1,56}))?$/,
    );
    if (method === "POST" && productMatch) {
      await rate("artwork", user.id);
      const { fields, upload } = await readArtwork(request, schemas.shopItem);
      return json(
        await adminChange(
          "shop_item",
          async () => await store.saveShopItem(productMatch[1], fields, upload),
        ),
        productMatch[1] ? 200 : 201,
      );
    }
    const milestoneMatch = path.match(
      /^\/api\/admin\/appearance\/milestones(?:\/([a-z0-9-]{1,56}))?$/,
    );
    if (method === "POST" && milestoneMatch) {
      await rate("artwork", user.id);
      const { fields, upload } = await readArtwork(request, schemas.milestone);
      return json(
        await adminChange(
          "milestone",
          async () =>
            await store.saveMilestone(milestoneMatch[1], fields, upload),
        ),
        milestoneMatch[1] ? 200 : 201,
      );
    }
    const borderMatch = path.match(
      /^\/api\/admin\/appearance\/ranks\/([1-3])$/,
    );
    if (method === "POST" && borderMatch) {
      await rate("artwork", user.id);
      const { fields, upload } = await readArtwork(request, schemas.border);
      await adminChange(
        "rank_border",
        async () =>
          await store.saveRankBorder(Number(borderMatch[1]), fields, upload),
      );
      return json({ saved: true });
    }
    const adminShopMatch = path.match(adminShopPath);
    if (method === "POST" && adminShopMatch) {
      const [, id, action] = adminShopMatch;
      const fields = await body(
        action === "cancel" ? undefined : schemas.reference,
      );
      const refund = action === "refund";
      const order = await adminChange(
        "shop_" + action,
        async () =>
          action === "cancel"
            ? await store.cancelCosmetic(id)
            : await store.settleCosmetic(id, fields.reference, {
                refund,
                real: realSales,
              }),
        refund,
      );
      return json({ order: publicShopOrder(order) });
    }
    const contactMatch = path.match(inboxPath);
    if (method === "POST" && contactMatch) {
      const { status } = await body(schemas.contactStatus);
      await adminChange(
        "contact_" + status,
        async () => await store.updateContact(contactMatch[1], status),
      );
      return json({ saved: true });
    }
    if (path === "/api/admin/payouts" && method === "POST") {
      const fields = await body(schemas.payout);
      await adminChange(
        "payout",
        async () => await store.recordPayout(fields),
        true,
      );
      return json({ saved: true }, 201);
    }
    if (path === "/api/admin/moderate" && method === "POST") {
      const { handle, hidden } = await body(schemas.moderate);
      return json(
        await adminChange(
          hidden ? "profile_hide" : "profile_restore",
          async () => await store.moderate(handle, hidden),
        ),
      );
    }
    if (path === "/api/admin/pick" && method === "POST") {
      const { handle } = await body(schemas.pick);
      return json({
        pick: await adminChange(
          "campus_pick",
          async () => await store.setPick(handle),
        ),
      });
    }
    if (!isRead(method) || inPath(path, "/api") || inPath(path, "/auth"))
      fail(404, "Route not found.");
    const appPath =
      [
        "/",
        "/leaderboard",
        "/xp",
        "/shop",
        "/funds",
        "/about",
        "/how-to-use",
        "/contact",
        "/admin",
        "/admin/verify",
      ].includes(path) || /^\/u\/[a-z0-9][a-z0-9._-]{0,29}$/i.test(path);
    const asset = appPath ? "/index.html" : path;
    if (
      !/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+\.(css|js|html|txt|svg|jpg|webp|png|ico|woff2?)$/i.test(
        asset,
      )
    )
      fail(404, "Page not found.");
    let file;
    try {
      file = await open(join(projectRoot, "public", asset));
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR")
        fail(404, "Page not found.");
      throw error;
    }
    try {
      const info = await file.stat({ bigint: true });
      if (!info.isFile()) fail(404, "Page not found.");
      if (adminPage) {
        return new Response(method === "HEAD" ? null : await file.readFile(), {
          headers: {
            "Content-Type": types[".html"],
            "Cache-Control": "no-store",
          },
        });
      }
      const tag =
        '"' + info.size.toString(16) + "-" + info.mtimeNs.toString(16) + '"';
      const headers = {
        "Content-Type": types[extname(asset)],
        "Cache-Control": "no-cache",
        ETag: "W/" + tag,
      };
      const cached = (request.headers.get("if-none-match") || "")
        .split(",")
        .map((value) => value.trim().replace(/^W\//, ""));
      if (cached.includes(tag) || cached.includes("*"))
        return new Response(null, { status: 304, headers });
      return new Response(method === "HEAD" ? null : await file.readFile(), {
        headers,
      });
    } finally {
      await file.close();
    }
  }

  async function handle(request, { peerIp } = {}) {
    const url = new URL(request.url);
    const area = requestArea(url.pathname);
    const requestId = randomUUID();
    const started = performance.now();
    let response;
    try {
      response = await serve(request, url, requestId, peerIp);
    } catch (error) {
      response = errorResponse(error);
    }
    if (response.status >= 400 || (area !== "public" && area !== "health")) {
      log(logger, response.status >= 500 ? "error" : "info", "http_request", {
        requestId,
        area,
        method: request.method,
        status: response.status,
        durationMs: Math.round(performance.now() - started),
      });
    }
    const siteOrigin =
      configuredOrigin || (loopbackHost(url.hostname) ? url.origin : "");
    const corsOrigin =
      siteOrigin &&
      url.origin === siteOrigin &&
      request.headers.get("origin") === siteOrigin
        ? siteOrigin
        : "";
    if (request.method === "HEAD") response = new Response(null, response);
    return responseHeaders(response, {
      requestId,
      corsOrigin,
      secure: url.protocol === "https:",
    });
  }
  return {
    origin: configuredOrigin,
    handle,
    reconcile: async () => checkout?.reconcile(store),
    prune: async () => {
      await accounts.prune();
      await providers.google?.prune();
      await storage.prune();
    },
    close: async () => {
      if (!database) await db.close();
    },
  };
}
