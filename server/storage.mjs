import { randomUUID } from "node:crypto";
import { fail, log } from "./http.mjs";

export function createStorage({
  env = process.env,
  db,
  fetchImpl = fetch,
  now = Date.now,
  logger = console,
}) {
  const origin = env.SUPABASE_URL?.replace(/\/$/, "");
  const bucket = env.SUPABASE_STORAGE_BUCKET;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!origin || !bucket || !key)
    throw new Error(
      "Set SUPABASE_URL, SUPABASE_STORAGE_BUCKET, and SUPABASE_SERVICE_ROLE_KEY for uploads.",
    );
  const parsed = new URL(origin);
  if (
    parsed.protocol !== "https:" &&
    !(
      parsed.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(parsed.hostname)
    )
  ) {
    throw new Error("SUPABASE_URL must use HTTPS.");
  }
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/i.test(bucket))
    throw new Error("Invalid SUPABASE_STORAGE_BUCKET.");
  const base = parsed.origin + "/storage/v1/object/";
  const prefix = db.schema + "/";
  const objectPath = (url) => {
    if (!url.startsWith(base + "public/" + bucket + "/" + prefix))
      throw new Error("Invalid stored media URL.");
    const path = url.slice((base + "public/").length);
    if (!/^[a-zA-Z0-9_./-]+$/.test(path) || path.includes(".."))
      throw new Error("Invalid stored media path.");
    return path;
  };
  async function request(url, options = {}) {
    let response;
    try {
      response = await fetchImpl(url, {
        ...options,
        headers: {
          apikey: key,
          Authorization: "Bearer " + key,
          ...options.headers,
        },
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      fail(503, "Media storage is temporarily unavailable.");
    }
    if (
      !response.ok &&
      !(options.method === "DELETE" && response.status === 404)
    ) {
      fail(503, "Media storage could not complete this request.");
    }
    return response;
  }
  async function retire(url) {
    objectPath(url);
    await db.query(
      "INSERT INTO storage_deletions(storage_url,next_attempt) VALUES($1,$2) ON CONFLICT DO NOTHING",
      url,
      now(),
    );
  }
  async function upload(kind, bytes, mime) {
    if (!["videos", "artwork", "avatars"].includes(kind))
      throw new Error("Invalid media kind.");
    const path = bucket + "/" + prefix + kind + "/" + randomUUID();
    const url = base + "public/" + path;
    // Register before upload: even a lost upload response needs cleanup after rollback.
    db.onRollback(async () => {
      await retire(url);
    });
    await request(base + path, {
      method: "POST",
      body: bytes,
      headers: { "Content-Type": mime, "x-upsert": "false" },
    });
    return url;
  }
  async function download(url, { start, length } = {}) {
    const headers = {};
    if (start !== undefined)
      headers.Range = `bytes=${start}-${start + length - 1}`;
    const response = await request(base + "authenticated/" + objectPath(url), {
      headers,
    });
    const data = Buffer.from(await response.arrayBuffer());
    if (
      start !== undefined &&
      (response.status !== 206 || data.length !== length)
    ) {
      fail(503, "Media storage returned an invalid range.");
    }
    return data;
  }
  async function prune() {
    const rows = await db.all(
      "SELECT storage_url,attempts FROM storage_deletions WHERE next_attempt<=$1 ORDER BY next_attempt LIMIT 20",
      now(),
    );
    for (const row of rows) {
      try {
        const path = objectPath(row.storage_url).slice(bucket.length + 1);
        await request(base + bucket, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prefixes: [path] }),
        });
        await db.query(
          "DELETE FROM storage_deletions WHERE storage_url=$1",
          row.storage_url,
        );
      } catch {
        await db.query(
          "UPDATE storage_deletions SET attempts=attempts+1,next_attempt=$1 WHERE storage_url=$2",
          now() +
            Math.min(86_400_000, 60_000 * 2 ** Math.min(row.attempts, 10)),
          row.storage_url,
        );
        log(logger, "error", "storage_cleanup_failed");
      }
    }
  }
  async function verify() {
    const response = await request(
      parsed.origin + "/storage/v1/bucket/" + bucket,
    );
    const settings = await response.json();
    if (settings.public !== false)
      throw new Error("SUPABASE_STORAGE_BUCKET must be private.");
    const limit = Number(settings.file_size_limit);
    if (limit && limit < 24 * 1024 * 1024)
      throw new Error(
        "Set the storage bucket upload limit to at least 24 MiB.",
      );
  }
  return { upload, download, retire, prune, verify };
}
