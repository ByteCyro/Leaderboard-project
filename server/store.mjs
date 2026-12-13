import { randomUUID } from "node:crypto";
import { statements } from "./database.mjs";
import { demoStudents } from "./seed.mjs";
import { taskRef, xpPacks, xpTasks } from "./xp.mjs";
import {
  artworkCategories,
  shopItems,
  videoPerk,
  videoUpgrade,
  videoPlacements,
  videoPlans,
} from "./shop.mjs";
import { campaignWindow } from "./campaign.mjs";
import { fail } from "./http.mjs";

const DAY = 24 * 60 * 60 * 1000;
const LAST_RANK = 1000;
const stock = new Map(shopItems.map((item) => [item.id, item]));
const milestones = [
  { xp: 100, id: "spark", name: "First Light", mark: "✦" },
  { xp: 500, id: "signal", name: "Signal Boost", mark: "»" },
  { xp: 1000, id: "star", name: "Rising Star", mark: "✧" },
  { xp: 2500, id: "orbit", name: "Orbit Breaker", mark: "◎" },
  { xp: 5000, id: "nova", name: "Supernova", mark: "✷" },
  { xp: 10000, id: "zenith", name: "Zenith", mark: "◇" },
];
const rankDefaults = ["#e7b478", "#b6cee4", "#b8795c"].map((color, index) => ({
  rank: index + 1,
  enabled: false,
  color,
  thickness: 3,
  stroke: "solid",
  glow: 0,
  slice: 18,
}));

function cleanText(value, label, limit, required = false) {
  if (typeof value !== "string") fail(400, label + " must be text.");
  const result = value.trim();
  if ((required && !result) || result.length > limit) {
    fail(
      400,
      label + (required && !result ? " is required." : " is too long."),
    );
  }
  return result;
}

function normalizeHandle(value) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/^@/, "").toLowerCase();
}

function webUrl(value, label) {
  if (!value) return "";
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(400, "Enter a valid " + label + " URL.");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    fail(400, label + " must use HTTP or HTTPS.");
  }
  return url.href;
}

function normalizeInstagram(value) {
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) {
    let url;
    try {
      url = new URL(value);
    } catch {
      fail(400, "Enter your Instagram username.");
    }
    if (!["www.instagram.com", "instagram.com"].includes(url.hostname)) {
      fail(400, "Enter your Instagram username.");
    }
    value = url.pathname.replace(/^\/|\/$/g, "");
  }
  value = value.replace(/^@/, "");
  if (!/^[a-z0-9._]{1,30}$/i.test(value))
    fail(400, "Enter your Instagram username.");
  return value;
}

export function cleanAvatar(value) {
  if (!value) return "";
  if (/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(value))
    return value;
  if (
    /^\/avatars\/[a-f0-9]{64}$/.test(value) ||
    /^\/media\/artwork\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(
      value,
    ) ||
    /^\/media\/videos\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.mp4$/.test(
      value,
    )
  )
    return value;
  if (value.startsWith("/")) fail(400, "Choose a supported profile photo URL.");
  return webUrl(value, "Photo");
}

const STANDINGS = `WITH standings AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY xp DESC, xp_reached, id) AS rank
  FROM profiles WHERE hidden = 0 AND xp > 0
  ORDER BY xp DESC, xp_reached, id LIMIT ${LAST_RANK}
)`;
const PUBLIC_FIELDS = `p.*, s.rank, (
  SELECT coalesce(json_object_agg(c.category, c.item_id)::text,'{}') FROM equipped_cosmetics c WHERE c.user_id = p.id
) AS cosmetics, (
  SELECT coalesce(json_object_agg(c.category,json_build_object('id',a.id,'animated',a.animated,'name',d.name))::text,'{}')
  FROM equipped_cosmetics c JOIN shop_item_details d ON d.item_id=c.item_id
  JOIN artwork_assets a ON a.id=d.asset_id WHERE c.user_id=p.id
) AS cosmetic_art, (
  SELECT coalesce(json_object_agg(v.placement,v.video_id)::text,'{}') FROM equipped_videos v WHERE v.user_id=p.id
) AS videos`;
const PROFILE_QUERY = `${STANDINGS}
  SELECT ${PUBLIC_FIELDS} FROM profiles p LEFT JOIN standings s ON s.id = p.id`;
const prizeShare = 90;
const prizePlaces = 5;

const ORDER_QUERY = `
  SELECT id, user_id AS "userId", pack_id AS "packId", xp, NULLIF(quoted_rank, 0) AS "quotedRank",
         NULLIF(COALESCE(placed_rank, quoted_rank), 0) AS rank, amount_paise AS "amountPaise",
         CASE
           WHEN status = 'placed' AND refunded_paise > 0 THEN 'partially_refunded'
           WHEN status = 'placed' AND pack_id IS NOT NULL THEN 'credited'
           ELSE status
         END AS status,
         created_at AS at, settled_at AS "settledAt", provider_order_id AS "providerOrderId", refunded_paise AS "refundedPaise"
  FROM orders`;
const SHOP_ORDER_QUERY = `
  SELECT o.id, o.user_id AS "userId", o.item_id AS "itemId", o.amount_paise AS "amountPaise", o.status,
    o.created_at AS at, o.updated_at AS "updatedAt", o.payment_reference AS "paymentReference",
    o.refund_reference AS "refundReference", o.real, p.handle, p.name, d.name AS "itemName"
  FROM cosmetic_orders o JOIN profiles p ON p.id = o.user_id LEFT JOIN shop_item_details d ON d.item_id=o.item_id`;
const SHOP_DETAILS = `SELECT d.item_id AS id,d.category,d.name,d.description,d.asset_id AS "assetId",a.animated
  FROM shop_item_details d LEFT JOIN artwork_assets a ON a.id=d.asset_id`;

export async function createStore({
  db,
  storage,
  seedDemo = false,
  now = Date.now,
} = {}) {
  const sql = statements(db);
  const transaction = async (work, readOnly = false) =>
    await db.transaction(work, {
      readOnly,
      lock: readOnly ? undefined : "board",
    });

  let demoTime;
  const clock = () => demoTime ?? now();
  const accountRow = async (id) =>
    await sql("SELECT * FROM profiles WHERE id = $1").get(id);
  const profileRow = async (id) =>
    await sql(PROFILE_QUERY + " WHERE p.id = $1").get(id);
  const handleRow = async (handle) =>
    await sql(PROFILE_QUERY + " WHERE p.handle = $1").get(
      normalizeHandle(handle),
    );

  function asPublic(row, at = clock()) {
    if (!row || row.hidden) return null;
    return {
      id: row.public_id,
      handle: row.handle,
      name: row.name,
      bio: row.bio,
      slogan: row.slogan_at > at - DAY ? row.slogan : "",
      course: row.course,
      year: row.year,
      instagram: row.instagram,
      linkLabel: row.link_label,
      linkUrl: row.link_url,
      frame: row.frame,
      avatar: row.avatar,
      rank: row.rank ?? null,
      xp: row.xp,
      pickOptIn: Boolean(row.pick_opt_in),
      cosmetics: JSON.parse(row.cosmetics ?? "{}"),
      cosmeticArt: JSON.parse(row.cosmetic_art ?? "{}"),
      videos: JSON.parse(row.videos ?? "{}"),
    };
  }

  const readCampaign = async () => {
    const row = await sql(
      "SELECT value FROM settings WHERE key = 'campaign'",
    ).get();
    return row ? JSON.parse(row.value) : null;
  };
  const campaignStatus = (campaign, time) =>
    !campaign
      ? "unscheduled"
      : time < campaign.begins
        ? "scheduled"
        : time < campaign.ends
          ? "active"
          : "closed";
  async function saveCampaign(campaign) {
    await sql(
      "INSERT INTO settings(key,value) VALUES ('campaign',$1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(JSON.stringify(campaign));
  }
  async function resolveCampaign(time) {
    const campaign = await readCampaign();
    if (campaignStatus(campaign, time) === "closed" && !campaign.winners) {
      const winners = await sql(`${STANDINGS}
        SELECT s.rank, s.id, p.xp FROM standings s JOIN profiles p ON p.id=s.id ORDER BY s.rank LIMIT ${prizePlaces}`).all();
      campaign.winners = winners;
      await saveCampaign(campaign);
    }
    return campaign;
  }

  async function scheduleCampaign(startDate) {
    const window = campaignWindow(startDate);
    if (!window || window.ends <= clock())
      fail(400, "Choose a valid start date for the one-month run.");
    return await transaction(async () => {
      const existing = await readCampaign();
      if (existing?.startDate === window.startDate) return;
      if (existing && existing.begins <= clock())
        fail(409, "The run has already started.");
      await saveCampaign(window);
    });
  }

  async function funds() {
    return await transaction(async () => {
      const time = clock();
      const campaign = await resolveCampaign(time);
      const sales =
        "FROM confirmed_sales s JOIN orders o ON o.id = s.order_id WHERE s.real = 1";
      const { total, count } = await sql(
        `SELECT coalesce(sum(o.amount_paise - o.refunded_paise),0) AS total, count(*) AS count ${sales}`,
      ).get();
      const transactions =
        await sql(`SELECT s.at, o.amount_paise AS "amountPaise", o.refunded_paise AS "refundedPaise", o.xp
        ${sales} ORDER BY s.at DESC, s.sequence DESC LIMIT 20`).all();
      const winners = await Promise.all(
        (campaign?.winners || []).map(async ({ id, rank, xp }) => {
          const profile = await accountRow(id);
          return {
            rank,
            xp,
            name: profile?.hidden ? "Profile unavailable" : profile?.name,
            handle: profile?.hidden ? null : profile?.handle,
          };
        }),
      );
      return {
        totalPaise: total,
        transactionCount: count,
        transactions,
        winners,
        prizePlaces,
        prizeShare,
        prizePoolPaise: Number((BigInt(total) * BigInt(prizeShare)) / 100n),
        campaignStatus: campaignStatus(campaign, time),
        startDate: campaign?.startDate ?? null,
        begins: campaign?.begins ?? null,
        ends: campaign?.ends ?? null,
      };
    });
  }

  async function recordSale(adminId, { reference, handle, packId }, real) {
    reference = cleanText(reference, "Payment reference", 160, true);
    return await transaction(async () => {
      const buyer = await sql("SELECT id FROM profiles WHERE handle = $1").get(
        normalizeHandle(handle),
      );
      if (!buyer) fail(404, "Student profile not found.");
      const previous = await sql(
        "SELECT order_id FROM confirmed_sales WHERE lower(reference) = lower($1)",
      ).get(reference);
      if (previous) {
        const saved = await order(previous.order_id);
        if (saved.userId !== buyer.id || saved.packId !== packId)
          fail(409, "That payment reference is already recorded.");
        return saved;
      }
      if (await usedShopReference(reference))
        fail(409, "That reference is already recorded in the shop.");
      const time = clock();
      if (campaignStatus(await readCampaign(), time) !== "active")
        fail(409, "XP sales can be recorded during the one-month run.");
      const credited = await settle(
        (await createOrder(buyer.id, packId)).id,
        time,
      );
      await sql(
        "INSERT INTO confirmed_sales(order_id,reference,admin_id,at,real) VALUES ($1,$2,$3,$4,$5)",
      ).run(credited.id, reference, adminId, time, Number(real));
      return credited;
    });
  }

  const paymentInstructions = async () =>
    (
      await sql(
        "SELECT value FROM settings WHERE key='payment_instructions'",
      ).get()
    )?.value || "";

  async function setPaymentInstructions(value) {
    value = cleanText(value, "Payment instructions", 800);
    await sql(
      "INSERT INTO settings VALUES ('payment_instructions',$1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    ).run(value);
    return value;
  }

  async function recordSaleRefund({ reference, refundedPaise }) {
    reference = cleanText(reference, "XP sale reference", 160, true);
    return await transaction(async () => {
      const sale = await sql(
        "SELECT order_id FROM confirmed_sales WHERE lower(reference)=lower($1)",
      ).get(reference);
      if (!sale) fail(404, "That XP sale reference was not found.");
      if (!Number.isSafeInteger(refundedPaise) || refundedPaise <= 0)
        fail(400, "Enter the total amount refunded.");
      return await applyRefund(sale.order_id, refundedPaise);
    });
  }

  const cosmeticOrder = async (id) =>
    await sql(SHOP_ORDER_QUERY + " WHERE o.id=$1").get(id);
  const usedShopReference = async (reference) =>
    await sql(
      "SELECT id FROM cosmetic_orders WHERE lower(payment_reference)=lower($1) OR lower(refund_reference)=lower($2)",
    ).get(reference, reference);
  const owns = async (id, item) =>
    Boolean(
      await sql(
        "SELECT 1 FROM owned_cosmetics WHERE user_id=$1 AND item_id=$2",
      ).get(id, item),
    );

  async function videoPlan(id) {
    if (!(await owns(id, videoPerk))) return videoPlans.none;
    return videoPlans[
      (await owns(id, videoUpgrade)) ? videoUpgrade : videoPerk
    ];
  }

  async function studio(id) {
    if (!id) return { ...videoPlans.none, clips: [] };
    const plan = await videoPlan(id);
    const equipment = await sql(
      "SELECT placement,video_id AS id FROM equipped_videos WHERE user_id=$1",
    ).all(id);
    const clips = (
      await sql(`SELECT id,slot,title,duration_ms AS "durationMs",byte_size AS "byteSize"
      FROM profile_videos WHERE user_id=$1 ORDER BY slot`).all(id)
    ).map((clip) => ({
      ...clip,
      available:
        clip.slot <= plan.slots &&
        clip.durationMs <= plan.seconds * 1000 &&
        clip.byteSize <= plan.maxBytes,
      placements: equipment
        .filter((entry) => entry.id === clip.id)
        .map((entry) => entry.placement),
    }));
    return { ...plan, clips };
  }

  async function videoUploadLimits(id) {
    await requireProfile(id, "Create a profile to upload videos.");
    const plan = await videoPlan(id);
    if (!plan.slots) fail(403, "Buy Video Uploads to save a clip.");
    const used = await sql(
      "SELECT slot FROM profile_videos WHERE user_id=$1 AND slot<=$2 ORDER BY slot",
    ).all(id, plan.slots);
    const slot = Array.from(
      { length: plan.slots },
      (_, index) => index + 1,
    ).find((number) => !used.some((entry) => entry.slot === number));
    if (!slot)
      fail(
        409,
        "Your slots are full. Delete a clip or upgrade for more slots.",
      );
    return { ...plan, slot };
  }

  async function saveVideo(id, title, durationMs, data) {
    title = cleanText(title, "Clip name", 60);
    return await transaction(async () => {
      const limits = await videoUploadLimits(id);
      if (durationMs > limits.seconds * 1000)
        fail(400, `Choose a video up to ${limits.seconds} seconds long.`);
      if (data.length > limits.maxBytes)
        fail(413, "This file is too large for your video perk.");
      const videoId = randomUUID();
      const url = await storage.upload("videos", data, "video/mp4");
      await sql("INSERT INTO profile_videos VALUES ($1,$2,$3,$4,$5,$6,$7)").run(
        videoId,
        id,
        limits.slot,
        title || "Video clip",
        durationMs,
        data.length,
        url,
      );
      return { id: videoId };
    });
  }

  async function changeVideo(id, videoId, action, placement) {
    return await transaction(async () => {
      const clip = await sql(
        'SELECT slot,duration_ms AS "durationMs",byte_size AS "byteSize",storage_url FROM profile_videos WHERE user_id=$1 AND id=$2',
      ).get(id, videoId);
      if (!clip) fail(404, "Saved video not found.");
      if (action === "delete") {
        await storage.retire(clip.storage_url);
        await sql("DELETE FROM profile_videos WHERE user_id=$1 AND id=$2").run(
          id,
          videoId,
        );
        return;
      }
      if (!videoPlacements.includes(placement))
        fail(400, "Choose a nameplate or banner.");
      if (action === "remove") {
        await sql(
          "DELETE FROM equipped_videos WHERE user_id=$1 AND placement=$2 AND video_id=$3",
        ).run(id, placement, videoId);
        return;
      }
      await requireProfile(id, "Create a profile to equip videos.");
      const plan = await videoPlan(id);
      if (
        clip.slot > plan.slots ||
        clip.durationMs > plan.seconds * 1000 ||
        clip.byteSize > plan.maxBytes
      ) {
        fail(403, "Your current video perk does not cover this clip.");
      }
      await sql(
        "DELETE FROM equipped_cosmetics WHERE user_id=$1 AND category=$2",
      ).run(id, placement);
      await sql(
        `INSERT INTO equipped_videos VALUES ($1,$2,$3) ON CONFLICT(user_id,placement) DO UPDATE SET video_id=excluded.video_id`,
      ).run(id, placement, videoId);
    });
  }

  const mediaFilter = `FROM profile_videos v JOIN profiles p ON p.id=v.user_id WHERE v.id=$1 AND (
    v.user_id=$2 OR (p.hidden=0 AND EXISTS (SELECT 1 FROM equipped_videos e WHERE e.user_id=v.user_id AND e.video_id=v.id)))`;
  const videoInfo = async (id, viewer) =>
    await sql(`SELECT v.byte_size AS size ${mediaFilter}`).get(
      id,
      viewer ?? null,
    );
  const videoBytes = async (id, viewer, start, length) => {
    const row = await sql(`SELECT v.storage_url ${mediaFilter}`).get(
      id,
      viewer ?? null,
    );
    return row
      ? storage.download(row.storage_url, { start, length })
      : undefined;
  };

  const artworkDetails = (row) =>
    row?.assetId ? { id: row.assetId, animated: Boolean(row.animated) } : null;
  const shopDetails = ({ id, category, name, description, ...asset }) => ({
    id,
    category,
    name,
    description,
    art: artworkDetails(asset),
  });
  async function shopItem(id) {
    const row = await sql(SHOP_DETAILS + " WHERE d.item_id=$1").get(id);
    return row ? { ...stock.get(id), ...shopDetails(row) } : stock.get(id);
  }

  async function catalog() {
    const prices = new Map(
      (await sql("SELECT * FROM shop_catalog").all()).map((row) => [
        row.item_id,
        row,
      ]),
    );
    const details = new Map(
      (await sql(SHOP_DETAILS + " ORDER BY d.sequence").all()).map((row) => [
        row.id,
        shopDetails(row),
      ]),
    );
    const items = shopItems.map((item) => ({
      ...item,
      ...details.get(item.id),
    }));
    for (const item of details.values())
      if (!stock.has(item.id)) items.push(item);
    return items.map((item) => {
      const row = prices.get(item.id);
      return {
        ...item,
        amountPaise: row?.amount_paise ?? item.amountPaise,
        active: row ? Boolean(row.active) : true,
      };
    });
  }

  async function updateCatalog(itemId, { amountPaise, active }) {
    if (!(await shopItem(itemId))) fail(404, "Shop item not found.");
    if (
      !Number.isSafeInteger(amountPaise) ||
      amountPaise <= 0 ||
      typeof active !== "boolean"
    )
      fail(400, "Enter a valid INR price and listing setting.");
    await sql(`INSERT INTO shop_catalog VALUES ($1,$2,$3) ON CONFLICT(item_id) DO UPDATE SET
      amount_paise=excluded.amount_paise, active=excluded.active`).run(
      itemId,
      amountPaise,
      Number(active),
    );
  }

  async function nextArtwork(fields, upload, previous = null) {
    if (!upload) return fields.removeArtwork === true ? null : previous;
    const id = randomUUID();
    const url = await storage.upload("artwork", upload.data, upload.mime);
    await sql(
      "INSERT INTO artwork_assets(id,mime,animated,width,height,byte_size,storage_url) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    ).run(
      id,
      upload.mime,
      Number(upload.animated),
      upload.width,
      upload.height,
      upload.data.length,
      url,
    );
    return id;
  }

  async function retireArtwork(previous, next) {
    if (!previous || previous === next) return;
    const retired = await sql(`DELETE FROM artwork_assets WHERE id=$1
      AND NOT EXISTS (SELECT 1 FROM shop_item_details WHERE asset_id=artwork_assets.id)
      AND NOT EXISTS (SELECT 1 FROM milestone_badges WHERE asset_id=artwork_assets.id)
      AND NOT EXISTS (SELECT 1 FROM rank_borders WHERE asset_id=artwork_assets.id) RETURNING storage_url`).get(
      previous,
    );
    if (retired) await storage.retire(retired.storage_url);
  }

  function creationId(prefix, key = randomUUID()) {
    if (
      typeof key !== "string" ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(key)
    )
      fail(400, "Invalid creation key.");
    return prefix + key;
  }

  async function saveShopItem(itemId, fields, upload) {
    const creating = !itemId;
    const id = itemId || creationId("custom-", fields.creationKey);
    return await transaction(async () => {
      const existing = await shopItem(id);
      if (creating && existing) return { id };
      if (!creating && !existing) fail(404, "Shop item not found.");
      const category = existing?.category ?? fields.category;
      if (!artworkCategories.includes(category))
        fail(400, "Choose a shop item type.");
      const name = cleanText(fields.name, "Item name", 64, true);
      const description = cleanText(
        fields.description ?? "",
        "Description",
        240,
      );
      const previous = existing?.art?.id;
      const artId = await nextArtwork(fields, upload, previous);
      if (!stock.has(id) && !artId) fail(400, "Upload artwork for this item.");
      await sql(`INSERT INTO shop_item_details(item_id,category,name,description,asset_id) VALUES ($1,$2,$3,$4,$5) ON CONFLICT(item_id) DO UPDATE SET
        name=excluded.name,description=excluded.description,asset_id=excluded.asset_id`).run(
        id,
        category,
        name,
        description,
        artId,
      );
      await updateCatalog(id, fields);
      await retireArtwork(previous, artId);
      return { id };
    });
  }

  async function appearance(includeDisabled = false) {
    const badges = new Map(
      milestones.map((item) => [
        item.id,
        { ...item, enabled: true, art: null },
      ]),
    );
    for (const row of await sql(`SELECT b.id,b.name,b.xp,b.enabled,b.asset_id AS "assetId",a.animated FROM milestone_badges b
      LEFT JOIN artwork_assets a ON a.id=b.asset_id`).all()) {
      badges.set(row.id, {
        id: row.id,
        name: row.name,
        xp: row.xp,
        mark: badges.get(row.id)?.mark || "✦",
        enabled: Boolean(row.enabled),
        art: artworkDetails(row),
      });
    }
    const borders = new Map(
      (
        await sql(`SELECT r.rank,r.enabled,r.color,r.thickness,r.stroke,r.glow,r.slice,r.asset_id AS "assetId",a.animated
      FROM rank_borders r LEFT JOIN artwork_assets a ON a.id=r.asset_id`).all()
      ).map(({ assetId, animated, ...row }) => [
        row.rank,
        {
          ...row,
          enabled: Boolean(row.enabled),
          art: artworkDetails({ assetId, animated }),
        },
      ]),
    );
    return {
      milestones: [...badges.values()]
        .filter((item) => includeDisabled || item.enabled)
        .sort((a, b) => a.xp - b.xp || a.id.localeCompare(b.id)),
      rankBorders: rankDefaults
        .map((item) => borders.get(item.rank) ?? { ...item, art: null })
        .filter((item) => includeDisabled || item.enabled),
    };
  }

  async function saveMilestone(milestoneId, fields, upload) {
    const creating = !milestoneId;
    const id = milestoneId || creationId("badge-", fields.creationKey);
    return await transaction(async () => {
      const existing = await sql(
        'SELECT asset_id AS "assetId" FROM milestone_badges WHERE id=$1',
      ).get(id);
      if (creating && existing) return { id };
      if (!creating && !existing && !milestones.some((item) => item.id === id))
        fail(404, "Milestone badge not found.");
      const name = cleanText(fields.name, "Badge name", 64, true);
      if (
        !Number.isSafeInteger(fields.xp) ||
        fields.xp < 1 ||
        typeof fields.enabled !== "boolean"
      )
        fail(400, "Enter a positive XP milestone and choose its visibility.");
      const previous = existing?.assetId;
      const artId = await nextArtwork(fields, upload, previous);
      await sql(`INSERT INTO milestone_badges VALUES ($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET
        name=excluded.name,xp=excluded.xp,enabled=excluded.enabled,asset_id=excluded.asset_id`).run(
        id,
        name,
        fields.xp,
        Number(fields.enabled),
        artId,
      );
      await retireArtwork(previous, artId);
      return { id };
    });
  }

  async function saveRankBorder(rank, fields, upload) {
    const { enabled, color, thickness, stroke, glow, slice } = fields;
    const between = (value, min, max) =>
      Number.isInteger(value) && value >= min && value <= max;
    if (!between(rank, 1, 3))
      fail(404, "Choose a podium rank from one to three.");
    if (
      typeof enabled !== "boolean" ||
      typeof color !== "string" ||
      !/^#[0-9a-f]{6}$/i.test(color) ||
      !["solid", "dashed", "dotted", "double"].includes(stroke) ||
      !between(thickness, 1, 16) ||
      !between(glow, 0, 30) ||
      !between(slice, 5, 45)
    )
      fail(
        400,
        "Check the border color, style, thickness, glow and artwork slice.",
      );
    return await transaction(async () => {
      const previous = (
        await sql("SELECT asset_id AS id FROM rank_borders WHERE rank=$1").get(
          rank,
        )
      )?.id;
      const artId = await nextArtwork(fields, upload, previous);
      await sql(`INSERT INTO rank_borders VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(rank) DO UPDATE SET
        enabled=excluded.enabled,color=excluded.color,thickness=excluded.thickness,stroke=excluded.stroke,
        glow=excluded.glow,slice=excluded.slice,asset_id=excluded.asset_id`).run(
        rank,
        Number(enabled),
        color,
        thickness,
        stroke,
        glow,
        slice,
        artId,
      );
      await retireArtwork(previous, artId);
    });
  }

  const artwork = async (id, head) => {
    const row = await sql(
      "SELECT mime,byte_size AS size,storage_url FROM artwork_assets WHERE id=$1",
    ).get(id);
    if (!row) return undefined;
    return {
      mime: row.mime,
      size: row.size,
      ...(head ? {} : { data: await storage.download(row.storage_url) }),
    };
  };

  async function shop(id) {
    const row = id && (await accountRow(id));
    const profile = row && !row.hidden ? row : null;
    const owned = new Set(
      profile
        ? (
            await sql(
              "SELECT item_id FROM owned_cosmetics WHERE user_id=$1",
            ).all(id)
          ).map((item) => item.item_id)
        : [],
    );
    const equipped = new Set(
      profile
        ? (
            await sql(
              "SELECT item_id FROM equipped_cosmetics WHERE user_id=$1",
            ).all(id)
          ).map((item) => item.item_id)
        : [],
    );
    const pending = new Map(
      profile
        ? (
            await sql(
              "SELECT id,item_id,amount_paise FROM cosmetic_orders WHERE user_id=$1 AND status='pending'",
            ).all(id)
          ).map((order) => [
            order.item_id,
            { id: order.id, amountPaise: order.amount_paise },
          ])
        : [],
    );
    return {
      instructions: await paymentInstructions(),
      items: (await catalog())
        .filter(
          (item) => item.active || owned.has(item.id) || pending.has(item.id),
        )
        .map((item) => ({
          ...item,
          owned: owned.has(item.id),
          equipped: equipped.has(item.id),
          pendingOrder: pending.get(item.id) ?? null,
        })),
      studio: await studio(profile?.id),
    };
  }

  async function requestCosmetic(id, itemId, amountPaise) {
    return await transaction(async () => {
      await requireProfile(id, "Create a profile to use the shop.");
      const item = (await catalog()).find((entry) => entry.id === itemId);
      if (!item) fail(404, "Shop item not found.");
      if (await owns(id, itemId)) fail(409, "You already own this item.");
      const previous = await sql(
        SHOP_ORDER_QUERY +
          " WHERE o.user_id=$1 AND o.item_id=$2 AND o.status='pending'",
      ).get(id, itemId);
      if (previous) return previous;
      if (!item.active) fail(409, "This item is currently unavailable.");
      if (item.requires && !(await owns(id, item.requires)))
        fail(403, "Buy Video Uploads before adding the upgrade.");
      if (amountPaise !== item.amountPaise)
        fail(409, "Review the current price and try again.");
      const orderId = randomUUID(),
        time = clock();
      await sql(`INSERT INTO cosmetic_orders(id,user_id,item_id,amount_paise,status,created_at,updated_at)
        VALUES ($1,$2,$3,$4,'pending',$5,$6)`).run(
        orderId,
        id,
        itemId,
        item.amountPaise,
        time,
        time,
      );
      return await cosmeticOrder(orderId);
    });
  }

  async function cancelCosmetic(orderId, ownerId) {
    return await transaction(async () => {
      const current = await cosmeticOrder(orderId);
      if (!current || (ownerId && current.userId !== ownerId))
        fail(404, "Shop order not found.");
      if (current.status === "canceled") return current;
      if (current.status !== "pending")
        fail(409, "This order is already settled.");
      await sql(
        "UPDATE cosmetic_orders SET status='canceled',updated_at=$1 WHERE id=$2",
      ).run(clock(), orderId);
      return await cosmeticOrder(orderId);
    });
  }

  async function settleCosmetic(
    orderId,
    reference,
    { refund = false, real = false } = {},
  ) {
    reference = cleanText(
      reference,
      refund ? "Refund reference" : "Payment reference",
      160,
      true,
    );
    return await transaction(async () => {
      const current = await cosmeticOrder(orderId);
      if (!current) fail(404, "Shop order not found.");
      const status = refund ? "refunded" : "paid";
      const recorded = refund
        ? current.refundReference
        : current.paymentReference;
      if (
        current.status === status &&
        recorded?.toLowerCase() === reference.toLowerCase()
      )
        return current;
      if (current.status !== (refund ? "paid" : "pending"))
        fail(409, "This shop order is already settled.");
      if (
        (await usedShopReference(reference)) ||
        (await sql(
          "SELECT 1 FROM confirmed_sales WHERE lower(reference)=lower($1)",
        ).get(reference))
      ) {
        fail(409, "That reference has already been recorded.");
      }
      const time = clock();
      if (refund) {
        await sql(
          "DELETE FROM equipped_cosmetics WHERE user_id=$1 AND item_id=$2",
        ).run(current.userId, current.itemId);
        await sql("DELETE FROM owned_cosmetics WHERE shop_order_id=$1").run(
          orderId,
        );
        await sql(
          "UPDATE cosmetic_orders SET status='refunded',refund_reference=$1,updated_at=$2 WHERE id=$3",
        ).run(reference, time, orderId);
        if (current.itemId === videoPerk || current.itemId === videoUpgrade) {
          const plan = await videoPlan(current.userId);
          await sql(`DELETE FROM equipped_videos WHERE user_id=$1 AND video_id IN (
            SELECT id FROM profile_videos WHERE user_id=$2 AND (slot>$3 OR duration_ms>$4 OR byte_size>$5))`).run(
            current.userId,
            current.userId,
            plan.slots,
            plan.seconds * 1000,
            plan.maxBytes,
          );
        }
      } else {
        const requirement = stock.get(current.itemId)?.requires;
        if (requirement && !(await owns(current.userId, requirement)))
          fail(409, "Confirm Video Uploads before confirming the upgrade.");
        await sql(
          "INSERT INTO owned_cosmetics(user_id,item_id,cost,acquired_at,shop_order_id) VALUES ($1,$2,$3,$4,$5)",
        ).run(
          current.userId,
          current.itemId,
          current.amountPaise,
          time,
          orderId,
        );
        await sql(
          "UPDATE cosmetic_orders SET status='paid',payment_reference=$1,real=$2,updated_at=$3 WHERE id=$4",
        ).run(reference, Number(real), time, orderId);
      }
      return await cosmeticOrder(orderId);
    });
  }

  async function updateShop(id, itemId, action) {
    const item = await shopItem(itemId);
    if (!item) fail(404, "Shop item not found.");
    if (item.category === "perk")
      fail(400, "Video perks apply automatically after payment confirmation.");
    return await transaction(async () => {
      await requireProfile(id, "Create a profile to use the shop.");
      if (!(await owns(id, itemId)))
        fail(403, "Own this item before equipping it.");
      if (action === "remove") {
        await sql(
          "DELETE FROM equipped_cosmetics WHERE user_id = $1 AND item_id = $2",
        ).run(id, item.id);
      } else {
        await sql(
          "DELETE FROM equipped_videos WHERE user_id=$1 AND placement=$2",
        ).run(id, item.category);
        await sql(
          `INSERT INTO equipped_cosmetics VALUES ($1,$2,$3) ON CONFLICT(user_id,category) DO UPDATE SET item_id=excluded.item_id`,
        ).run(id, item.category, item.id);
      }
      return await shop(id);
    });
  }

  async function receiveContact(input) {
    const name = cleanText(input.name, "Name", 64, true);
    const email = cleanText(input.email, "Email", 254, true).toLowerCase();
    const subject = cleanText(input.subject, "Subject", 100, true);
    const message = cleanText(input.message, "Message", 1800, true);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      fail(400, "Enter a valid email address.");
    return await transaction(async () => {
      const time = clock(),
        recent = time - 3_600_000;
      const messages = await sql(
        "SELECT subject,message FROM contact_messages WHERE email=$1 AND at>$2",
      ).all(email, recent);
      if (
        messages.some(
          (entry) => entry.subject === subject && entry.message === message,
        )
      )
        return;
      if (messages.length >= 5)
        fail(429, "Please wait before sending another message.");
      await sql(
        "INSERT INTO contact_messages(id,name,email,subject,message,at) VALUES ($1,$2,$3,$4,$5,$6)",
      ).run(randomUUID(), name, email, subject, message, time);
    });
  }

  async function updateContact(id, status) {
    if (!["open", "resolved"].includes(status))
      fail(400, "Choose a message status.");
    if (
      !(
        await sql("UPDATE contact_messages SET status=$1 WHERE id=$2").run(
          status,
          id,
        )
      ).changes
    )
      fail(404, "Message not found.");
  }

  async function recordPayout({ rank, amountPaise, reference }) {
    reference = cleanText(reference, "Payout reference", 160, true);
    if (
      !Number.isInteger(rank) ||
      !Number.isSafeInteger(amountPaise) ||
      amountPaise <= 0
    )
      fail(400, "Choose a winner and enter the paid amount.");
    return await transaction(async () => {
      const ledger = await funds();
      if (
        ledger.campaignStatus !== "closed" ||
        !ledger.winners.some((winner) => winner.rank === rank)
      ) {
        fail(
          409,
          "Payouts are available for the final winners after the run closes.",
        );
      }
      const previous = await sql(
        "SELECT rank,amount_paise FROM prize_payouts WHERE lower(reference)=lower($1)",
      ).get(reference);
      if (previous?.rank === rank && previous.amount_paise === amountPaise)
        return;
      if (previous)
        fail(409, "That payout reference has already been recorded.");
      const paid = (
        await sql(
          "SELECT coalesce(sum(amount_paise),0) AS total FROM prize_payouts",
        ).get()
      ).total;
      if (amountPaise > ledger.prizePoolPaise - paid)
        fail(409, "This amount exceeds the remaining prize pool.");
      await sql(
        "INSERT INTO prize_payouts(id,rank,amount_paise,reference,at) VALUES ($1,$2,$3,$4,$5)",
      ).run(randomUUID(), rank, amountPaise, reference, clock());
    });
  }

  async function saveProfile(id, input) {
    id = cleanText(id, "Account ID", 200, true);
    if (!input || typeof input !== "object" || Array.isArray(input))
      fail(400, "Enter profile details.");
    return await transaction(async () => {
      const old = await accountRow(id);
      if (old?.hidden) fail(403, "This profile is hidden.");
      const field = (key, stored, limit, required = false) =>
        cleanText(
          Object.hasOwn(input, key) ? input[key] : (stored ?? ""),
          key,
          limit,
          required,
        );
      const handle = normalizeHandle(field("handle", old?.handle, 32, true));
      if (!/^[a-z0-9][a-z0-9._-]{0,29}$/.test(handle)) {
        fail(
          400,
          "Use 1–30 letters, numbers, underscores, dots or hyphens for your username.",
        );
      }
      const owner = await sql("SELECT id FROM profiles WHERE handle = $1").get(
        handle,
      );
      if (owner && owner.id !== id) fail(409, "That username is taken.");
      const name = field("name", old?.name, 64, true);
      const bio = field("bio", old?.bio, 320);
      const slogan = field("slogan", old?.slogan, 120);
      const moment = clock();
      const republished =
        Object.hasOwn(input, "slogan") && old?.slogan_at <= moment - DAY;
      const sloganAt =
        !old || old.slogan !== slogan || republished ? moment : old.slogan_at;
      const course = field("course", old?.course, 100);
      const year = field("year", old?.year, 40);
      const instagram = normalizeInstagram(
        field("instagram", old?.instagram, 160),
      );
      const linkLabel = field("linkLabel", old?.link_label, 64);
      const linkUrl = webUrl(
        field("linkUrl", old?.link_url, 2048),
        "Featured link",
      );
      const frame = field("frame", old?.frame ?? "classic", 32) || "classic";
      if (!/^[a-z0-9][a-z0-9_-]*$/i.test(frame))
        fail(400, "Choose a valid frame.");
      const avatar = cleanAvatar(field("avatar", old?.avatar, 850000));
      const optIn = Object.hasOwn(input, "pickOptIn")
        ? input.pickOptIn
        : Boolean(old?.pick_opt_in);
      if (typeof optIn !== "boolean")
        fail(400, "Choose whether to enter Campus Pick.");
      await sql(`INSERT INTO profiles
           (id,handle,name,bio,slogan,slogan_at,course,year,instagram,link_label,link_url,frame,avatar,public_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT(id) DO UPDATE SET
           handle=excluded.handle, name=excluded.name, bio=excluded.bio, slogan=excluded.slogan,
           slogan_at=excluded.slogan_at, course=excluded.course, year=excluded.year,
           instagram=excluded.instagram, link_label=excluded.link_label, link_url=excluded.link_url,
           frame=excluded.frame, avatar=excluded.avatar`).run(
        id,
        handle,
        name,
        bio,
        slogan,
        sloganAt,
        course,
        year,
        instagram,
        linkLabel,
        linkUrl,
        frame,
        avatar,
        old?.public_id ?? randomUUID(),
      );
      await sql("UPDATE profiles SET pick_opt_in=$1 WHERE id=$2").run(
        Number(optIn),
        id,
      );
      if (!optIn)
        await sql(
          "DELETE FROM settings WHERE key='campus_pick' AND value=$1",
        ).run(id);
      return asPublic(await profileRow(id), moment);
    });
  }

  async function requireProfile(id, message) {
    const row = await accountRow(id);
    if (!row) fail(404, message);
    if (row.hidden) fail(403, "This profile is hidden.");
    return row;
  }

  async function award(userId, source, ref, xp, at) {
    await resolveCampaign(at);
    const result =
      await sql(`INSERT INTO xp_awards(user_id,source,ref,xp,at) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT(user_id,source,ref) DO NOTHING RETURNING id`).run(
        userId,
        source,
        ref,
        xp,
        at,
      );
    if (result.changes) {
      await sql(
        "UPDATE profiles SET xp = xp + $1, xp_reached = $2 WHERE id = $3",
      ).run(xp, result.lastInsertRowid, userId);
    }
    return Boolean(result.changes);
  }

  async function taskCollected(id, ref) {
    return Boolean(
      await sql(
        "SELECT 1 FROM xp_awards WHERE user_id = $1 AND source = 'task' AND ref = $2",
      ).get(id, ref),
    );
  }

  async function xpHub(id) {
    return await transaction(async () => {
      const time = clock();
      const row = id && (await accountRow(id));
      const profile = row && !row.hidden ? row : null;
      const tasks = await Promise.all(
        xpTasks.map(async (task) => {
          const { eligible, period, ...details } = task;
          let status = "todo";
          if (profile && (await taskCollected(id, taskRef(task, time))))
            status = "collected";
          else if (profile && eligible(profile, time)) status = "ready";
          return { ...details, cadence: period ? "Daily" : "One time", status };
        }),
      );
      return {
        packs: xpPacks,
        tasks,
        xp: profile?.xp ?? null,
        campaignStatus: campaignStatus(await readCampaign(), time),
      };
    }, true);
  }

  async function collectTask(id, taskId) {
    const task = xpTasks.find((item) => item.id === taskId);
    if (!task) fail(404, "Task not found.");
    return await transaction(async () => {
      const row = await requireProfile(id, "Create a profile to earn XP.");
      const time = clock();
      const ref = taskRef(task, time);
      if (await taskCollected(id, ref))
        return { xp: task.xp, totalXp: row.xp, awarded: false };
      const phase = campaignStatus(await readCampaign(), time);
      if (phase === "scheduled")
        fail(409, "XP tasks open when the one-month run begins.");
      if (phase === "closed") fail(409, "The one-month XP run has closed.");
      if (!task.eligible(row, time)) fail(409, task.description);
      const awarded = await award(id, "task", ref, task.xp, time);
      return {
        xp: task.xp,
        totalXp: row.xp + (awarded ? task.xp : 0),
        awarded,
      };
    });
  }

  const order = async (id) =>
    (await sql(ORDER_QUERY + " WHERE id = $1").get(id)) ?? null;
  const byProviderOrder = async (id) =>
    (await sql(ORDER_QUERY + " WHERE provider_order_id = $1").get(id)) ?? null;

  async function createOrder(userId, packId, attemptId = null) {
    const pack = xpPacks.find((item) => item.id === packId);
    if (!pack) fail(400, "Choose an XP pack.");
    if (
      attemptId !== null &&
      (typeof attemptId !== "string" ||
        attemptId.length !== 36 ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(attemptId))
    ) {
      fail(400, "Start a new checkout and try again.");
    }
    return await transaction(async () => {
      await requireProfile(userId, "Create a profile to buy XP.");
      if (attemptId) {
        const existing = await sql(
          ORDER_QUERY + " WHERE user_id = $1 AND attempt_id = $2",
        ).get(userId, attemptId);
        if (existing) {
          if (existing.packId !== packId)
            fail(409, "This checkout belongs to a different XP pack.");
          return existing;
        }
      }
      const id = randomUUID();
      // Keep the required legacy rank column at zero for XP orders.
      await sql(`INSERT INTO orders(id,user_id,amount_paise,quoted_rank,created_at,status,pack_id,xp,attempt_id)
           VALUES ($1,$2,$3,0,$4,'pending',$5,$6,$7)`).run(
        id,
        userId,
        pack.amountPaise,
        clock(),
        pack.id,
        pack.xp,
        attemptId,
      );
      return await order(id);
    });
  }

  async function bindProviderOrder(id, providerOrderId) {
    providerOrderId = cleanText(
      providerOrderId,
      "Provider order ID",
      160,
      true,
    );
    return await transaction(async () => {
      const current = await order(id);
      if (!current) fail(404, "Order not found.");
      if (current.providerOrderId === providerOrderId) return current;
      if (
        current.providerOrderId ||
        current.status !== "pending" ||
        (await byProviderOrder(providerOrderId))
      ) {
        fail(409, "This payment order already has an assignment.");
      }
      await sql("UPDATE orders SET provider_order_id = $1 WHERE id = $2").run(
        providerOrderId,
        id,
      );
      return await order(id);
    });
  }

  async function settle(id, time = clock()) {
    return await transaction(async () => {
      const current = await order(id);
      if (!current) fail(404, "Order not found.");
      if (current.status !== "pending") return current;
      const buyer = await accountRow(current.userId);
      if (!current.packId || buyer.hidden) return await refundOrder(id);
      await award(current.userId, "purchase", id, current.xp, time);
      await sql(
        "UPDATE orders SET status = 'placed', settled_at = $1 WHERE id = $2",
      ).run(time, id);
      return await order(id);
    });
  }

  async function refundOrder(id) {
    await sql(
      "UPDATE orders SET status = 'refunded', settled_at = $1 WHERE id = $2 AND status = 'pending'",
    ).run(clock(), id);
    return await order(id);
  }

  async function applyRefund(id, refundedPaise) {
    return await transaction(async () => {
      const current = await order(id);
      if (!current) fail(404, "Order not found.");
      if (
        !Number.isSafeInteger(refundedPaise) ||
        refundedPaise < 0 ||
        refundedPaise > current.amountPaise
      ) {
        fail(422, "The refund did not match the order.");
      }
      if (refundedPaise <= current.refundedPaise) return current;
      const grant = await sql(
        "SELECT xp FROM xp_awards WHERE user_id = $1 AND source IN ('purchase','legacy') AND ref = $2",
      ).get(current.userId, id);
      const time = clock();
      if (grant) {
        const removed = (amount) =>
          Number(
            (BigInt(grant.xp) * BigInt(amount)) / BigInt(current.amountPaise),
          );
        const change = removed(refundedPaise) - removed(current.refundedPaise);
        if (change)
          await award(
            current.userId,
            "refund",
            id + "/" + refundedPaise,
            -change,
            time,
          );
      }
      const status =
        grant && refundedPaise < current.amountPaise ? "placed" : "refunded";
      await sql(
        "UPDATE orders SET status = $1, refunded_paise = $2, settled_at = $3 WHERE id = $4",
      ).run(status, refundedPaise, time, id);
      return await order(id);
    });
  }

  async function board() {
    return await transaction(async () => {
      const time = clock();
      const ranked = await sql(`${STANDINGS}
        SELECT ${PUBLIC_FIELDS} FROM standings s JOIN profiles p ON p.id = s.id ORDER BY s.rank`).all();
      const slots = ranked.map((row) => ({
        rank: row.rank,
        profile: asPublic(row, time),
      }));
      const activity = await sql(`${STANDINGS}
        SELECT a.xp AS gained_xp, a.at, ${PUBLIC_FIELDS}
        FROM xp_awards a JOIN profiles p ON p.id = a.user_id
        LEFT JOIN standings s ON s.id = p.id
        LEFT JOIN orders o ON a.source IN ('purchase','legacy') AND o.id = a.ref
        WHERE p.hidden = 0 AND a.xp > 0 AND COALESCE(o.refunded_paise, 0) = 0 AND a.at > $1
        ORDER BY a.at DESC, a.id DESC LIMIT 20`).all(time - DAY);
      const recent = activity.map((row) => ({
        xp: row.gained_xp,
        at: row.at,
        profile: asPublic(row, time),
      }));
      const selected = await sql(
        "SELECT value FROM settings WHERE key = 'campus_pick'",
      ).get();
      const pick = selected
        ? asPublic(await profileRow(selected.value), time)
        : null;
      return { slots, recent, pick: pick?.pickOptIn ? pick : null };
    }, true);
  }

  async function setPick(handle) {
    return await transaction(async () => {
      if (!handle) {
        await sql("DELETE FROM settings WHERE key = 'campus_pick'").run();
        return null;
      }
      const row = await handleRow(handle);
      const selection = asPublic(row);
      if (!selection) fail(404, "Profile not found.");
      if (!selection.pickOptIn)
        fail(409, "This student has not opted into Campus Pick.");
      await sql(
        "INSERT INTO settings(key,value) VALUES ('campus_pick',$1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(row.id);
      return selection;
    });
  }

  async function report(reporterId, handle, reason) {
    reporterId = cleanText(reporterId, "Account ID", 200, true);
    reason = cleanText(reason, "Report reason", 500, true);
    return await transaction(async () => {
      const target = await handleRow(handle);
      if (!target || target.hidden) fail(404, "Profile not found.");
      const existing = await sql(
        "SELECT id FROM reports WHERE reporter_id = $1 AND target_id = $2 AND status = 'open'",
      ).get(reporterId, target.id);
      if (existing) return { id: existing.id, status: "open" };
      const id = randomUUID();
      await sql(
        "INSERT INTO reports(id,reporter_id,target_id,reason,at) VALUES ($1,$2,$3,$4,$5)",
      ).run(id, reporterId, target.id, reason, clock());
      return { id, status: "open" };
    });
  }

  async function moderate(handle, hidden) {
    if (typeof hidden !== "boolean") fail(400, "Choose a visibility setting.");
    return await transaction(async () => {
      const row = await handleRow(handle);
      if (!row) fail(404, "Profile not found.");
      await resolveCampaign(clock());
      await sql("UPDATE profiles SET hidden = $1 WHERE id = $2").run(
        Number(hidden),
        row.id,
      );
      if (hidden) {
        await sql(
          "DELETE FROM settings WHERE key = 'campus_pick' AND value = $1",
        ).run(row.id);
      }
      await sql(
        "UPDATE reports SET status = 'resolved' WHERE target_id = $1 AND status = 'open'",
      ).run(row.id);
      return { handle: row.handle, hidden };
    });
  }

  const api = {
    board,
    profile: async (id) => asPublic(await profileRow(id)),
    findProfile: async (handle) => asPublic(await handleRow(handle)),
    hasProfile: async (id) =>
      Boolean(await sql("SELECT 1 FROM profiles WHERE id=$1").get(id)),
    healthy: async () =>
      Boolean(
        await sql("SELECT 1 FROM settings WHERE key='initialized'").get(),
      ),
    adminChange: async (actor, action, requestId, change) =>
      await transaction(async () => {
        const result = await change();
        await sql(
          "INSERT INTO admin_activity(actor_id,actor_name,action,request_id,at) VALUES($1,$2,$3,$4,$5)",
        ).run(actor.id, actor.name, action, requestId, clock());
        return result;
      }),
    adminActivity: async () =>
      await sql(`SELECT actor_name AS actor,action,request_id AS "requestId",at
      FROM admin_activity ORDER BY id DESC LIMIT 100`).all(),
    funds,
    scheduleCampaign,
    recordSale,
    recordSaleRefund,
    paymentInstructions,
    setPaymentInstructions,
    recordPayout,
    shop: async (id) => await transaction(async () => await shop(id), true),
    updateShop,
    requestCosmetic,
    cancelCosmetic,
    settleCosmetic,
    updateCatalog,
    artwork,
    appearance,
    saveShopItem,
    saveMilestone,
    saveRankBorder,
    videoUploadLimits,
    saveVideo,
    changeVideo,
    videoInfo,
    videoBytes,
    shopOrders: async (id) =>
      await sql(
        SHOP_ORDER_QUERY +
          " WHERE o.user_id=$1 ORDER BY o.updated_at DESC,o.sequence DESC",
      ).all(id),
    receiveContact,
    updateContact,
    searchStudents: async (term) => {
      const query = cleanText(term ?? "", "Search", 64)
        .toLowerCase()
        .replace(/^@/, "");
      return await sql(`${STANDINGS} SELECT p.handle,p.name,p.xp,p.hidden,p.pick_opt_in AS "pickOptIn",s.rank
        FROM profiles p LEFT JOIN standings s ON s.id=p.id
        WHERE strpos(p.handle,$1)>0 OR strpos(lower(p.name),$2)>0 ORDER BY s.rank IS NULL,s.rank,p.name LIMIT 30`).all(
        query,
        query,
      );
    },
    profileHidden: async (id) => Boolean((await accountRow(id))?.hidden),
    saveProfile,
    xpHub,
    collectTask,
    createOrder,
    settle,
    refundOrder,
    applyRefund,
    order,
    byProviderOrder,
    bindProviderOrder,
    report,
    moderate,
    setPick,
    receipts: async (id) =>
      await sql(
        ORDER_QUERY +
          ` WHERE user_id = $1 AND (status != 'pending' OR provider_order_id IS NOT NULL)
      ORDER BY COALESCE(settled_at, created_at) DESC, sequence DESC`,
      ).all(id),
    adminData: async (orderSearch = "") => ({
      appearance: await appearance(true),
      reports:
        await sql(`SELECT r.id, r.reporter_id AS "reporterId", p.handle, p.name, p.hidden, r.reason, r.at, r.status
                    FROM reports r JOIN profiles p ON p.id = r.target_id ORDER BY r.at DESC, r.sequence DESC`).all(),
      refunds: await sql(
        ORDER_QUERY +
          " WHERE status = 'refunded' OR refunded_paise > 0 ORDER BY settled_at DESC, sequence DESC",
      ).all(),
      sales:
        await sql(`SELECT s.reference,s.at,s.real,p.handle,o.amount_paise AS "amountPaise",o.refunded_paise AS "refundedPaise",o.xp
        FROM confirmed_sales s JOIN orders o ON o.id=s.order_id JOIN profiles p ON p.id=o.user_id
        ORDER BY s.at DESC,s.sequence DESC LIMIT 50`).all(),
      shopOrders: await sql(
        SHOP_ORDER_QUERY +
          ` WHERE strpos(o.id,$1)>0 OR strpos(p.handle,$2)>0
        ORDER BY o.status!='pending',o.updated_at DESC,o.sequence DESC LIMIT 100`,
      ).all(orderSearch, orderSearch),
      shopTotalPaise: (
        await sql(
          "SELECT coalesce(sum(amount_paise),0) AS total FROM cosmetic_orders WHERE status='paid' AND real=1",
        ).get()
      ).total,
      catalog: await catalog(),
      instructions: await paymentInstructions(),
      payouts: await sql(
        'SELECT rank,amount_paise AS "amountPaise",reference,at FROM prize_payouts ORDER BY at DESC,sequence DESC',
      ).all(),
      contacts: await sql(
        "SELECT * FROM contact_messages ORDER BY status!='open',at DESC,sequence DESC LIMIT 100",
      ).all(),
      openContactCount: (
        await sql(
          "SELECT count(*) AS count FROM contact_messages WHERE status='open'",
        ).get()
      ).count,
    }),
    close: async () => {},
  };
  try {
    await transaction(async () => {
      if (
        await sql("SELECT value FROM settings WHERE key = 'initialized'").get()
      )
        return;
      if (seedDemo) {
        const reference = now();
        for (const [index, student] of demoStudents.entries()) {
          demoTime = reference - student.minutesAgo * 60000;
          const id = "sample-" + student.handle;
          await saveProfile(id, {
            ...student,
            pickOptIn: student.handle === "isha",
            year: String((index % 4) + 1),
            frame: ["classic", "mint", "violet"][index % 3],
          });
          await award(id, "demo", student.handle, student.xp, demoTime);
        }
        await setPick("isha");
      }
      await sql(
        "INSERT INTO settings(key,value) VALUES ('initialized',$1)",
      ).run(seedDemo ? "demo" : "empty");
    });
  } catch (error) {
    throw error;
  } finally {
    demoTime = undefined;
  }
  return api;
}
