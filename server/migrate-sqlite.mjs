import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createDatabase, databaseSchema } from "./database.mjs";
import { createStorage } from "./storage.mjs";
import { providerConfig } from "./providers.mjs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
if (!process.argv[2])
  throw new Error("Usage: npm run db:import-sqlite -- <old-mode-directory>");
const tables = [
  "settings",
  "profiles",
  "orders",
  "confirmed_sales",
  "shop_catalog",
  "artwork_assets",
  "shop_item_details",
  "milestone_badges",
  "rank_borders",
  "cosmetic_orders",
  "owned_cosmetics",
  "equipped_cosmetics",
  "profile_videos",
  "equipped_videos",
  "xp_awards",
  "reports",
  "contact_messages",
  "prize_payouts",
  "admin_activity",
  "devices",
  "avatars",
  "admin_factors",
  "spotlight_rp_orders",
  "spotlight_rp_jobs",
];
// Python is needed only for this one-time local export, never by the Render service.
const source = JSON.parse(
  execFileSync(
    "python3",
    [
      fileURLToPath(new URL("../scripts/export-sqlite.py", import.meta.url)),
      process.argv[2],
    ],
    { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024 },
  ),
);
const config = providerConfig(process.env, { payments: false });
const db = createDatabase(process.env, { schema: databaseSchema(config) });
const storage = createStorage({ env: process.env, db });
try {
  await storage.verify();
  await db.transaction(
    async () => {
      await db.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        db.schema + ":accounts",
      );
      for (const table of tables) {
        if (["settings"].includes(table)) continue;
        const count = await db.one(
          'SELECT count(*) AS count FROM "' + table + '"',
        );
        if (count.count)
          throw new Error(
            "Import requires an empty destination. Use a new Supabase project or export it first.",
          );
      }
      await db.query("DELETE FROM settings");
      for (const table of tables) {
        const columns = (
          await db.all(
            "SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2",
            db.schema,
            table,
          )
        ).map((c) => c.column_name);
        for (const original of source[table] || []) {
          const row = { ...original };
          if (columns.includes("sequence")) row.sequence = row.__sequence;
          if (row.data?.base64) {
            const bytes = Buffer.from(row.data.base64, "base64");
            const kind =
              table === "profile_videos"
                ? "videos"
                : table === "avatars"
                  ? "avatars"
                  : "artwork";
            row.storage_url = await storage.upload(
              kind,
              bytes,
              row.mime || (kind === "videos" ? "video/mp4" : "image/jpeg"),
            );
            row.byte_size = bytes.length;
          }
          const selected = columns.filter((c) => Object.hasOwn(row, c));
          const values = selected.map((c) => row[c]);
          if (!selected.length) continue;
          await db.query(
            'INSERT INTO "' +
              table +
              '" (' +
              selected.map((c) => '"' + c + '"').join(",") +
              ") VALUES (" +
              values.map((_, i) => "$" + (i + 1)).join(",") +
              ")",
            ...values,
          );
        }
        const identity = columns.includes("sequence")
          ? "sequence"
          : ["xp_awards", "admin_activity"].includes(table)
            ? "id"
            : null;
        if (identity)
          await db.query(
            `SELECT setval(pg_get_serial_sequence($1,$2),coalesce((SELECT max("${identity}") FROM "${table}"),1),(SELECT count(*)>0 FROM "${table}"))`,
            db.schema + "." + table,
            identity,
          );
      }
      await db.query(
        "INSERT INTO settings VALUES('initialized','imported') ON CONFLICT(key) DO NOTHING",
      );
      await db.query("DELETE FROM sessions");
      await db.query("DELETE FROM spotlight_oauth");
    },
    { lock: "board" },
  );
  console.log(
    "Imported legacy records and media. All users must sign in again. Keep the original SQLite directory as your backup.",
  );
} catch (error) {
  console.error(
    error.message.startsWith("Import requires")
      ? error.message
      : "Import failed and database changes were rolled back. Check the destination schema and storage configuration.",
  );
  process.exitCode = 1;
} finally {
  await db.close();
}
