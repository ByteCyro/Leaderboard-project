import { existsSync } from "node:fs";
import { createDatabase, databaseSchema } from "./database.mjs";
import { providerConfig } from "./providers.mjs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const schema = databaseSchema(providerConfig(process.env, { payments: false }));
const db = createDatabase(process.env, { schema });
try {
  await db.one("SELECT 1 FROM profiles LIMIT 1");
  await db.one("SELECT 1 FROM sessions LIMIT 1");
  await db.one("SELECT 1 FROM spotlight_oauth LIMIT 1");
  console.log(
    "Postgres is reachable and the Spotlight schema is installed (" +
      schema +
      ").",
  );
} catch {
  console.error(
    "Database check failed. Verify DATABASE_URL, TLS certificate, and supabase_schema.sql.",
  );
  process.exitCode = 1;
} finally {
  await db.close();
}
