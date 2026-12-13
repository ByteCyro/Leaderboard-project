# UPES Campus Spotlight

A student-run nonprofit campus leaderboard by DoomSlayers, led by CyroByte. The one-month run awards 90% of confirmed XP sale proceeds to the top five students at the close.

The podium shows the top three students. An animated purple-and-black crystal adapted from Ascent floats above the #1 student’s name and XP. Drag sideways to turn the crystal or use **Rotate** for a quarter-turn. The motion control pauses animated effects. Reduced-motion, data-saving and unsupported devices can display the crystal poster. Artwork, fonts and rendering code ship with the app.

## Run locally

Node.js 22.16+ and `npm install` are required. All durable data now lives in Supabase Postgres and Storage, including local previews. Follow [the Render and Supabase setup guide](DEPLOY_RENDER.md), copy `.env.example` to `.env.local`, and use `APP_ORIGIN=http://localhost:3000` with `NODE_ENV=development` for local testing. For the existing test-account flow, set `SPOTLIGHT_LOCAL_DEMO=1`; add `ENABLE_DEMO_ADMIN=1` for local Admin. Use separate Supabase projects for development and production.

```sh
npm install
npm run db:check
npm start
```

Open http://localhost:3000, or use **Launch Spotlight.command** after configuration. Stop the process before restarting an update. Existing SQLite files remain untouched; the one-time importer is described in the deployment guide.

The theme button offers purple/black, Ascent lime/black, and white/black. The mobile header has a hamburger menu and a compact circular account button. Theme and motion preferences persist in the browser.

## Try Spotlight

1. Open **Get XP**, choose **Add bio**, then select **Continue with test account**. Enter a display name, username and bio to earn your first 100 XP.
2. Earn another 150 XP by adding a featured link. Publish a new daily slogan for 25 XP. The bio and link rewards are available once per profile. The slogan task refreshes at midnight IST.
3. Open **Shop** to preview and order cosmetics in INR. A nameplate fills your leaderboard row, a banner sits behind your profile details, and a profile background decorates the portrait panel. Check **Payment receipts** for the order status. Once Admin confirms payment, use **Equip** in the shop to display your item.
4. Open **View full leaderboard** and choose **Find my rank**. Your public profile shows your XP and has a downloadable Story card. A private window gives you a separate test account for trying the leaderboard with two students.

The **How to use** page has links to each step. Messages sent through **Contact** go to the DoomSlayers admin inbox.

Practice sign-in is tied to that browser. Profiles, XP, cosmetics and receipts persist in the project's `.data/` directory. Practice and hosted accounts use separate databases.

## Milestones and video uploads

The default milestone badges unlock at 100, 500, 1,000, 2,500, 5,000 and 10,000 XP. Profiles show all earned milestones, and the podium and leaderboard show the highest one. Badge eligibility follows the current XP total. Shop badges are equipable cosmetics.

Confirm **Video Uploads** to unlock a library with two saved clips of up to 30 seconds and 12 MiB each. The **Video Uploads Plus** add-on raises the limits to six saved clips of up to 60 seconds and 24 MiB each. Both prices are editable in **Admin → Shop**. The base perk is required before confirming Plus.

To upload, go to **Shop → Your video library** and choose an H.264 MP4 file. Use **Use as nameplate** for the leaderboard row or **Use as banner** for the profile details panel. Each placement shows one video, plays it muted, and respects the site's motion setting. Your saved clips are private until you equip them. A refund removes clips from public display when they exceed the new limits. You can still delete those clips from your library.

## Board rules

Students enter the board with their first XP. The highest 1,000 totals rank, and the homepage shows the top 15. Ties favor the student who reached the tied score first. Daily slogans and Recent Activity entries last 24 hours. Ranks use cumulative XP. The shop uses INR and keeps its sales total separate from XP sales.

The **Funds** page shows all confirmed real XP sale proceeds after refunds and up to 20 recent transactions. Payment references and buyer identities stay private. The pack catalog and task rewards are in [server/xp.mjs](server/xp.mjs).

## Run dates and confirmed sales

In **Admin**, choose the start date in IST. The run begins at midnight on that date and ends at midnight on the same date the following month, or the last day of that month when it has fewer days. The final top five are saved at the close. The Funds page shows their combined prize pool.

Gateway checkout is paused while the team chooses a payment method. Publish the team's instructions under **Admin → XP sales** when they are ready. After verifying an external XP payment, record the student's username, XP pack and private payment reference during the run. Each reference credits XP once. In the Mac preview, these entries are practice sales and the public funds total stays at ₹0.

Under **Admin → Shop**, set prices in INR and choose which items to list. A pending order keeps its original price. Find an order by its ID or the student's username, then confirm it with a private payment reference after verifying receipt of payment. Record any XP or shop refund after returning the money outside Spotlight. Under **Overview**, you can record the amount and reference of each prize payment after the run closes and the team has paid the winner.

## Upload shop artwork, badges and rank borders

**Admin → Shop → Add a shop item** lets you choose a type, set the name and INR price, and select an artwork file. Keep **Listed in Shop** checked to publish it. Open an existing item under **Catalog** to replace the artwork, edit its details, or unlist it. Students who already own an unlisted item can still equip it.

**Admin → Appearance → Milestone badges** lets you set the XP threshold and artwork for each earned badge. **Top 3 borders** controls the border for each rank on the podium and leaderboard. Enable the rank, pick a colour, line style, thickness and glow, and save. You can also choose an artwork file. With a border texture, the artwork slice sets how much of each edge to use. Start at 18% and adjust to fit your design.

Artwork uploads accept PNG, WebP, GIF and JPEG up to 5 MiB and 4,096 pixels per side. Use PNG or WebP for transparency, and GIF or animated WebP for motion. The website's motion control also applies to uploaded animations.

| Artwork | Suggested size | Layout |
|---|---:|---|
| Avatar image | 512 × 512 px | Centre the subject for a circular crop |
| Avatar frame | 512 × 512 px | Leave the centre transparent |
| Banner | 1,200 × 960 px | Leave room for text in the profile details panel |
| Nameplate | 1,200 × 340 px | Place the main design on the right |
| Profile background | 900 × 1,125 px | Compose for the portrait panel |
| Badge | 128 × 128 px | Use a clear silhouette and transparent background |
| Rank border | 512 × 512 px | Leave the centre transparent and draw the edge bands and corners |

## Host on Render Free

Follow [DEPLOY_RENDER.md](DEPLOY_RENDER.md) for the SQL Editor, private bucket, Google OAuth, environment variables, optional data import, and exact Render settings. `render.yaml` defines a Free web service using `npm start`, `0.0.0.0`, and the platform's `PORT`.

SQLite and database/media files on the web service are no longer used. `pg` connects through `DATABASE_URL`; production verifies TLS certificates. Postgres advisory locks serialize board mutations and transactions keep XP, payment records, and admin activity consistent. Local practice, hosted production, and test checkout use separate private database schemas and Storage prefixes.

`GET /health` checks Postgres and returns `200` with `{ "ok": true }`, or `503` on failure. Logs use request IDs and omit cookies, bodies, connection strings, and payment details. Uploaded media is fetched through the existing routes after permission checks; private bucket URLs and service credentials stay on the server.

Daily backups must run outside the sleeping Free web service. The included scheduled GitHub workflow exports Postgres and Storage to an encrypted archive in your own S3 bucket. Configure it as described in the deployment guide. Supabase Free should not be assumed to include managed daily backups. The old local SQLite backup/restore commands have been retired.

## Admin access and moderation

Sign in and choose **Account → Admin**, or open `/admin`. For local practice, set `ENABLE_DEMO_ADMIN=1` and restart. Hosted admins sign in with an allowlisted Google account and verify with an authenticator app. [Enrollment and recovery](PROVIDERS.md#administrator)

Use **Students** to search profiles, review reports, hide or restore a profile, and feature a student who opted in to Campus Pick. Open **Inbox** to read contact messages, reply through your email app, and mark messages resolved. **Activity** shows recent dashboard changes with the administrator and timestamp.

## Tests and Next.js

Run `npm test` for unit checks. To execute the database and HTTP regressions, set `TEST_DATABASE_URL` to a **disposable PostgreSQL database** before running the suite. Tests install the actual schema under randomly named test schemas and remove those schemas afterward; they use mock provider/storage services. Never point this variable at production. Without it, database integration tests are explicitly skipped.

After editing the crystal source in `artwork/`, run `npm install` and `npm run build:crystal` to regenerate the browser bundle.

The Next.js App Router entry point uses the same request handler as the standalone server. With registry access, run `npm install` and `npm run dev:next` to try that entry point. For a production-mode framework build, use `npm run build` and `npm run start:next`.
