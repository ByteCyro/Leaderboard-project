import { existsSync } from "node:fs";
import { createDatabase, databaseSchema } from "./database.mjs";
import { providerConfig } from "./providers.mjs";
import { uuid } from "./validation.mjs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const accountId = process.argv[2];
if (!new RegExp("^google:" + uuid + "$", "i").test(accountId ?? "")) {
  console.error("Usage: npm run admin:reset-mfa -- google:<account-uuid>");
  process.exitCode = 1;
} else {
  const db = createDatabase(process.env, {
    schema: databaseSchema(providerConfig(process.env, { payments: false })),
  });
  try {
    await db.transaction(
      async () => {
        const removed = await db.query(
          "DELETE FROM admin_factors WHERE user_id=$1",
          accountId,
        );
        if (!removed.rowCount) throw new Error("No enrolled authenticator.");
        await db.query("DELETE FROM sessions WHERE user_id=$1", accountId);
      },
      { lock: "accounts" },
    );
    console.log(
      "Admin authenticator reset. Sign in with Google to enroll again.",
    );
  } catch {
    console.error(
      "Could not reset the authenticator. Verify the database configuration and account ID.",
    );
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
