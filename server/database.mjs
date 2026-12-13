import { AsyncLocalStorage } from "node:async_hooks";
import pg from "pg";
import { log, loopbackHost } from "./http.mjs";

export function databaseSchema({ appOrigin, supabaseOrigin, razorpayMode }) {
  if (razorpayMode === "test") return "spotlight_checkout_test";
  const hosted = appOrigin && !loopbackHost(new URL(appOrigin).hostname);
  if (supabaseOrigin)
    return hosted || razorpayMode === "live"
      ? "spotlight"
      : "spotlight_google_practice";
  return hosted ? "spotlight_preview" : "spotlight_practice";
}

function safeInteger(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number))
    throw new RangeError("Database integer exceeds the supported range.");
  return number;
}

const types = {
  getTypeParser(oid, format) {
    return [20, 1700].includes(oid) && format !== "binary"
      ? safeInteger
      : pg.types.getTypeParser(oid, format);
  },
};

export function createDatabase(
  env = process.env,
  { schema = "spotlight", logger = console, pool: injectedPool } = {},
) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema))
    throw new Error("Invalid database schema.");
  let pool = injectedPool;
  if (!pool) {
    if (!env.DATABASE_URL?.trim())
      throw new Error(
        "Set DATABASE_URL to the Supabase session pooler connection string.",
      );
    let connection;
    try {
      connection = new URL(env.DATABASE_URL.trim());
    } catch {
      throw new Error("DATABASE_URL must be a PostgreSQL connection string.");
    }
    if (!["postgres:", "postgresql:"].includes(connection.protocol))
      throw new Error("DATABASE_URL must be a PostgreSQL connection string.");
    const hosted =
      env.APP_ORIGIN && !loopbackHost(new URL(env.APP_ORIGIN).hostname);
    const production =
      env.NODE_ENV === "production" || Boolean(env.RENDER || hosted);
    const ssl = production
      ? {
          rejectUnauthorized: true,
          ...(env.DATABASE_CA_CERT
            ? { ca: env.DATABASE_CA_CERT.replace(/\\n/g, "\n") }
            : {}),
        }
      : undefined;
    if (production) {
      for (const option of [
        "ssl",
        "sslmode",
        "sslcert",
        "sslrootcert",
        "sslkey",
        "uselibpqcompat",
      ])
        connection.searchParams.delete(option);
    }
    pool = new pg.Pool({
      connectionString: connection.href,
      ssl,
      types,
      max: 5,
      connectionTimeoutMillis: 8_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 15_000,
      application_name: "spotlight",
    });
  }
  pool.on?.("error", () => log(logger, "error", "postgres_connection_error"));
  const context = new AsyncLocalStorage();
  const configured = new WeakSet();

  async function use(work) {
    const existing = context.getStore();
    if (existing) {
      if (existing.closed) throw new Error("The database transaction has ended.");
      // A transaction owns one connection; Promise.all callers must queue on it.
      const result = existing.pending.then(() => work(existing.client));
      existing.pending = result.catch(() => {});
      return result;
    }
    const client = await pool.connect();
    try {
      if (!configured.has(client)) {
        await client.query("SELECT set_config('search_path',$1,false)", [
          schema + ",pg_catalog",
        ]);
        configured.add(client);
      }
      return await work(client);
    } finally {
      client.release();
    }
  }

  function query(sql, ...values) {
    return use((client) => client.query(sql, values));
  }

  function transaction(work, { readOnly = false, lock } = {}) {
    if (context.getStore()) return work();
    return use(async (client) => {
      await client.query(
        readOnly ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN",
      );
      const state = {
        client,
        rollbacks: [],
        pending: Promise.resolve(),
        closed: false,
      };
      try {
        if (lock)
          await client.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            [schema + ":" + lock],
          );
        const result = await context.run(state, work);
        state.closed = true;
        await state.pending;
        await client.query("COMMIT");
        return result;
      } catch (error) {
        state.closed = true;
        // Promise.all can reject while other queries are still waiting to run.
        await state.pending;
        try {
          await client.query("ROLLBACK");
        } catch {
          /* pg discards broken connections. */
        }
        // Use this client's autocommit connection for cleanup without exhausting the pool.
        state.closed = false;
        try {
          await context.run(state, async () => {
            for (const cleanup of state.rollbacks)
              await cleanup().catch(() =>
                log(logger, "error", "media_rollback_cleanup_failed"),
              );
          });
        } finally {
          state.closed = true;
          await state.pending;
        }
        throw error;
      }
    });
  }

  return {
    schema,
    query,
    transaction,
    exec: query,
    onRollback: (cleanup) => {
      const state = context.getStore();
      if (!state) throw new Error("Media uploads require a transaction.");
      state.rollbacks.push(cleanup);
    },
    all: async (sql, ...values) => (await query(sql, ...values)).rows,
    one: async (sql, ...values) => (await query(sql, ...values)).rows[0],
    close: () => (injectedPool ? Promise.resolve() : pool.end()),
  };
}

// Keep SQL definitions beside the feature code; values always travel separately.
export function statements(db) {
  return (sql) => ({
    get: async (...values) => db.one(sql, ...values),
    all: async (...values) => db.all(sql, ...values),
    run: async (...values) => {
      const result = await db.query(sql, ...values);
      return { changes: result.rowCount, lastInsertRowid: result.rows[0]?.id };
    },
  });
}
