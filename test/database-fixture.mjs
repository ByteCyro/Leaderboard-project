import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, test } from "node:test";
import { createDatabase, databaseSchema } from "../server/database.mjs";
import { createApplication } from "../server/application.mjs";
import { createStore } from "../server/store.mjs";
import { createProviders, providerConfig } from "../server/providers.mjs";

export const integrationTest = (name, fn) =>
  test(
    name,
    {
      skip:
        !process.env.TEST_DATABASE_URL &&
        "Set TEST_DATABASE_URL to a disposable PostgreSQL database.",
    },
    fn,
  );
const prefix = "test_" + randomUUID().replaceAll("-", "").slice(0, 16);
const schemas = new Map();
const admin = process.env.TEST_DATABASE_URL
  ? createDatabase({ DATABASE_URL: process.env.TEST_DATABASE_URL })
  : null;
const quiet = { error() {} };

export async function fixtureDatabase(key = randomUUID()) {
  if (!admin) throw new Error("Set TEST_DATABASE_URL.");
  if (!schemas.has(key)) {
    const schema = prefix + "_" + schemas.size;
    schemas.set(key, {
      schema,
      ready: (async () => {
        const sql = (
          await readFile(
            new URL("../supabase_schema.sql", import.meta.url),
            "utf8",
          )
        ).replace(
          "ARRAY['spotlight','spotlight_practice','spotlight_google_practice','spotlight_checkout_test','spotlight_preview']",
          "ARRAY['" + schema + "']",
        );
        await admin.query(sql);
      })(),
    });
  }
  const { schema, ready } = schemas.get(key);
  await ready;
  return createDatabase(
    { DATABASE_URL: process.env.TEST_DATABASE_URL },
    { schema, logger: quiet },
  );
}

export function fixtureStorage() {
  const blobs = new Map();
  return {
    upload: async (kind, bytes) => {
      const url =
        "https://fixture.supabase.co/storage/v1/object/public/private-media/" +
        kind +
        "/" +
        randomUUID();
      blobs.set(url, Buffer.from(bytes));
      return url;
    },
    download: async (url, { start = 0, length } = {}) => {
      const bytes = blobs.get(url);
      if (!bytes) throw new Error("Missing fixture blob.");
      return bytes.subarray(
        start,
        length === undefined ? undefined : start + length,
      );
    },
    retire: async (url) => {
      blobs.delete(url);
    },
    prune: async () => {},
    blobs,
  };
}
const media = new Map();
export async function fixtureApplication(options = {}) {
  const config = providerConfig(options.env || {}, {
    payments: options.checkoutEnabled === true,
  });
  const directory = options.dataDir || options.env?.SPOTLIGHT_DATA_DIR;
  // Preserve explicit restart identities, but give each in-memory app its own schema.
  const identity =
    !directory || directory === ":memory:" ? randomUUID() : directory;
  const key = identity + ":" + databaseSchema(config);
  const db = await fixtureDatabase(key);
  if (!media.has(key)) media.set(key, fixtureStorage());
  let app;
  try {
    app = await createApplication({
      ...options,
      database: db,
      storage: media.get(key),
    });
  } catch (error) {
    await db.close();
    throw error;
  }
  return { ...app, close: () => db.close() };
}
export async function fixtureStore(options = {}) {
  const db = options.db || (await fixtureDatabase(options.path));
  const store = await createStore({
    ...options,
    db,
    storage: options.storage || fixtureStorage(),
  });
  return {
    ...store,
    close: () => (options.db ? Promise.resolve() : db.close()),
  };
}
export async function fixtureProviders(options = {}) {
  const db = options.db || (await fixtureDatabase(options.statePath));
  const providers = await createProviders({ ...options, db });
  return {
    ...providers,
    close: () => (options.db ? Promise.resolve() : db.close()),
  };
}
after(async () => {
  if (!admin) return;
  for (const { schema, ready } of schemas.values()) {
    await ready.catch(() => {});
    await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
  }
  await admin.close();
});
