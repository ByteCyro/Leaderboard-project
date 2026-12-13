import { createHash, randomBytes, randomUUID } from "node:crypto";
import { statements } from "./database.mjs";
import { fail } from "./http.mjs";
import { openSecret, sealSecret, totpSecret, totpStep } from "./totp.mjs";

const minute = 60_000;
const day = 24 * 60 * minute;
const sessionLife = 30 * day;
const memberIdle = 7 * day;
const adminIdle = 30 * minute;
const enrollmentLife = 10 * minute;
export const verificationFreshness = 10 * minute;
const digest = (value) => createHash("sha256").update(value).digest("hex");
const sessionCookie = (secure) =>
  secure ? "__Host-spotlight_session" : "spotlight_session";

function readCookie(request, name) {
  const cookies = (request.headers.get("cookie") || "")
    .split(";")
    .map((part) => part.trim());
  const match = cookies.find((part) => part.startsWith(name + "="));
  return match?.slice(name.length + 1) || "";
}

function cookie(name, value, seconds, secure) {
  return (
    name +
    "=" +
    value +
    "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
    seconds +
    (secure ? "; Secure" : "")
  );
}

export async function createAccounts(
  db,
  {
    now = Date.now,
    adminIds = new Set(),
    demoAdmin = false,
    mfaKey = null,
    storage,
  } = {},
) {
  const sql = statements(db);
  const idleWindow = (id) =>
    id.startsWith("google:") && grantsAdmin(id) ? adminIdle : memberIdle;
  const grantsAdmin = (id) =>
    adminIds.has(id) || (demoAdmin && id.startsWith("demo:"));
  const transaction = async (work) =>
    await db.transaction(work, { lock: "accounts" });
  await transaction(async () => {
    const policy = digest(
      JSON.stringify({
        admins: [...adminIds].sort(),
        demoAdmin,
        key: mfaKey?.toString("hex") ?? null,
      }),
    );
    const previous = await sql(
      "SELECT value FROM account_settings WHERE key='admin_policy'",
    ).get();
    if (previous?.value !== policy) {
      await db.query("DELETE FROM sessions WHERE admin=1");
      await sql(
        "INSERT INTO account_settings VALUES('admin_policy',$1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(policy);
    }
  });

  const sessions = {
    get: sql("SELECT * FROM sessions WHERE hash=$1"),
    remove: sql("DELETE FROM sessions WHERE hash=$1"),
    insert: sql(
      "INSERT INTO sessions(hash,user_id,name,avatar,expires,last_seen,auth_at,admin,mfa_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    ),
    touch: sql(
      "UPDATE sessions SET last_seen=greatest(last_seen,$1) WHERE hash=$2 AND last_seen=$3",
    ),
  };
  const factor = sql(
    "SELECT secret,last_step FROM admin_factors WHERE user_id=$1",
  );
  const pending = sql(
    "SELECT secret,expires FROM mfa_enrollments WHERE session_hash=$1 AND expires>$2",
  );

  async function findSession(request, secure, time, touch) {
    const token = readCookie(request, sessionCookie(secure));
    if (!/^[a-f0-9]{64}$/.test(token)) return null;
    const hash = digest(token);
    const row = await sessions.get.get(hash);
    if (!row) return null;
    if (
      row.expires <= time ||
      row.last_seen <= time - idleWindow(row.user_id) ||
      Boolean(row.admin) !== grantsAdmin(row.user_id)
    ) {
      await sessions.remove.run(hash);
      return null;
    }
    // Coalesce touches to limit database writes during page loads.
    if (touch && row.last_seen <= time - minute)
      await sessions.touch.run(time, hash, row.last_seen);
    return row;
  }

  async function get(request, secure) {
    const row = await findSession(request, secure, now(), true);
    if (!row) return null;
    return {
      user: { id: row.user_id, name: row.name, avatar: row.avatar },
      admin: Boolean(row.admin),
      authAt: row.auth_at,
      mfaAt: row.mfa_at,
    };
  }

  async function issue(
    request,
    { id, name = "", avatar = "" },
    secure,
    { time, expires, authAt, mfaAt = null },
  ) {
    const token = randomBytes(32).toString("hex");
    const old = readCookie(request, sessionCookie(secure));
    if (old) await sessions.remove.run(digest(old));
    await sessions.insert.run(
      digest(token),
      id,
      name,
      avatar,
      expires,
      time,
      authAt,
      Number(grantsAdmin(id)),
      mfaAt,
    );
    return cookie(
      sessionCookie(secure),
      token,
      Math.ceil((expires - time) / 1000),
      secure,
    );
  }

  async function login(request, identity, secure) {
    const time = now();
    return await transaction(
      async () =>
        await issue(request, identity, secure, {
          time,
          expires: time + sessionLife,
          authAt: time,
        }),
    );
  }

  async function demo(request, secure) {
    const token = readCookie(request, "spotlight_device");
    let id =
      /^[a-f0-9]{64}$/.test(token) &&
      (
        await sql("SELECT user_id FROM devices WHERE hash=$1").get(
          digest(token),
        )
      )?.user_id;
    const cookies = [];
    if (!id) {
      id = "demo:" + randomUUID();
      const newDevice = randomBytes(32).toString("hex");
      await sql("INSERT INTO devices VALUES($1,$2)").run(digest(newDevice), id);
      cookies.push(cookie("spotlight_device", newDevice, 365 * 86400, secure));
    }
    cookies.push(await login(request, { id }, secure));
    return cookies;
  }

  async function logout(request, secure) {
    await sessions.remove.run(
      digest(readCookie(request, sessionCookie(secure))),
    );
    return cookie(sessionCookie(secure), "", 0, secure);
  }

  async function verificationSession(request, secure, time) {
    if (!mfaKey)
      fail(
        503,
        "Administrator verification is unavailable until the server is configured.",
      );
    const row = await findSession(request, secure, time, false);
    if (!row) fail(401, "Sign in to continue.");
    if (!row.admin || !row.user_id.startsWith("google:"))
      fail(403, "Administrator access is required.");
    return row;
  }

  function requireRecentSignin(row, time) {
    if (row.auth_at <= time - verificationFreshness) {
      fail(403, "Sign in with Google again to continue.", {
        code: "REAUTH_REQUIRED",
      });
    }
  }

  async function verificationStatus(request, secure) {
    const time = now();
    const row = await verificationSession(request, secure, time);
    return {
      enrolled: Boolean(await factor.get(row.user_id)),
      recentSignin: row.auth_at > time - verificationFreshness,
    };
  }

  async function beginVerification(request, secure) {
    const time = now();
    return await transaction(async () => {
      const row = await verificationSession(request, secure, time);
      if (await factor.get(row.user_id))
        fail(409, "Your authenticator is already set up.");
      requireRecentSignin(row, time);
      const context = "enrollment:" + row.hash;
      const current = await pending.get(row.hash, time);
      if (current) return openSecret(mfaKey, current.secret, context);
      const secret = totpSecret();
      await sql(`INSERT INTO mfa_enrollments VALUES($1,$2,$3) ON CONFLICT(session_hash)
        DO UPDATE SET secret=excluded.secret,expires=excluded.expires`).run(
        row.hash,
        sealSecret(mfaKey, secret, context),
        Math.min(row.auth_at + verificationFreshness, time + enrollmentLife),
      );
      return secret;
    });
  }

  async function verify(request, code, secure) {
    const time = now();
    return await transaction(async () => {
      const row = await verificationSession(request, secure, time);
      const existing = await factor.get(row.user_id);
      const context = "authenticator:" + row.user_id;
      let secret;
      if (existing) {
        secret = openSecret(mfaKey, existing.secret, context);
      } else {
        requireRecentSignin(row, time);
        const enrollment = await pending.get(row.hash, time);
        if (!enrollment) fail(409, "Start authenticator setup first.");
        secret = openSecret(
          mfaKey,
          enrollment.secret,
          "enrollment:" + row.hash,
        );
      }
      const step = totpStep(secret, code, time, existing?.last_step ?? -1);
      if (step === null)
        fail(400, "Enter a current, unused authenticator code.");
      await sql(
        `INSERT INTO admin_factors VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET last_step=excluded.last_step`,
      ).run(
        row.user_id,
        existing?.secret ?? sealSecret(mfaKey, secret, context),
        step,
      );
      return await issue(
        request,
        { id: row.user_id, name: row.name, avatar: row.avatar },
        secure,
        { time, expires: row.expires, authAt: row.auth_at, mfaAt: time },
      );
    });
  }

  const increment =
    sql(`INSERT INTO request_limits VALUES($1,$2,1,$3) ON CONFLICT(scope,subject) DO UPDATE SET
    count=CASE WHEN request_limits.expires<=$4 THEN 1 ELSE least(request_limits.count+1,$5) END,
    expires=CASE WHEN request_limits.expires<=$6 THEN excluded.expires ELSE request_limits.expires END RETURNING count,expires`);
  async function limit(scope, subject, max, duration) {
    const time = now();
    const row = await increment.get(
      scope,
      digest(subject),
      time + duration,
      time,
      max + 1,
      time,
    );
    if (row.count > max) {
      fail(429, "Too many requests. Please wait and try again.", {
        code: "RATE_LIMITED",
        headers: {
          "Retry-After": String(
            Math.max(1, Math.ceil((row.expires - time) / 1000)),
          ),
        },
      });
    }
  }

  async function prune() {
    const time = now();
    await sql(
      "DELETE FROM sessions WHERE expires<=$1 OR last_seen<=$2 OR (admin=1 AND user_id LIKE $3 AND last_seen<=$4)",
    ).run(time, time - memberIdle, "google:%", time - adminIdle);
    await sql("DELETE FROM mfa_enrollments WHERE expires<=$1").run(time);
    await sql("DELETE FROM request_limits WHERE expires<=$1").run(time);
  }

  async function saveAvatar(bytes) {
    const id = digest(bytes);
    return await transaction(async () => {
      if (!(await sql("SELECT 1 FROM avatars WHERE id=$1").get(id))) {
        const url = await storage.upload("avatars", bytes, "image/jpeg");
        await sql(
          "INSERT INTO avatars(id,storage_url,byte_size) VALUES($1,$2,$3)",
        ).run(id, url, bytes.length);
      }
      return "/avatars/" + id;
    });
  }
  async function avatar(id) {
    const row = await sql("SELECT storage_url FROM avatars WHERE id=$1").get(
      id,
    );
    return row ? storage.download(row.storage_url) : undefined;
  }

  return {
    get,
    login,
    demo,
    logout,
    saveAvatar,
    verificationStatus,
    beginVerification,
    verify,
    limit,
    prune,
    healthy: async () =>
      Boolean(
        await sql(
          "SELECT 1 FROM account_settings WHERE key='admin_policy'",
        ).get(),
      ),
    avatar,
    close: async () => {},
  };
}
