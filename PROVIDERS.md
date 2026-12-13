# Google sign-in and launch setup

Both local and hosted deployments use Supabase Postgres and Storage. Complete [DEPLOY_RENDER.md](DEPLOY_RENDER.md) first. The hosted leaderboard uses personal Google accounts through Supabase Auth.

## Personal Google accounts

1. Create a Google OAuth web client. Register the callback shown by Supabase under **Authentication → Sign In / Providers → Google** as the client's authorized redirect URI. For a hosted Supabase project it is usually `https://<project-ref>.supabase.co/auth/v1/callback`. Allow the personal Google accounts you are testing in the consent settings.
2. Enable Google in Supabase and enter the Google client ID and secret there. Set the Supabase **Site URL** to the app origin. Add `https://<your-app-host>/auth/callback?flow=*` to the allowed redirects. For local testing, use `http://localhost:3000/auth/callback?flow=*`.
3. Set these server environment values. Use the Supabase publishable or anon key from your project's API settings.

```dotenv
APP_ORIGIN=https://<your-app-host>
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_ANON_KEY=<project-publishable-or-anon-key>
```

Open Spotlight at the exact configured origin. The sign-in code binds to the browser and expires after ten minutes. Google and Supabase handle credentials and identity. Spotlight stores a provider account ID and a server-side session. [Supabase Google provider guide](https://supabase.com/docs/guides/auth/social-login/auth-google) · [Supabase redirect configuration](https://supabase.com/docs/guides/auth/redirect-urls)

## Administrator

Sign in with the moderator's Google account and open `/api/session`. Copy `user.id` into `ADMIN_USER_IDS` on the server. Separate multiple values with commas. Generate an independent encryption key with `openssl rand -hex 32` and save it as `SPOTLIGHT_MFA_KEY` in the host’s secret settings.

Restart the server, sign in again, and choose **Account → Admin** or open `/admin`. Add a time-based account to your authenticator app using the displayed setup key. Enter its six-digit code. Active student sessions last up to 30 days and expire after seven days of inactivity. Google admin sessions expire after 30 minutes of inactivity. Recording refunds and prize payouts requires Google sign-in and authenticator verification within the last ten minutes.

If you lose your authenticator, stop Spotlight and run this command from a private terminal configured with the deployment’s `DATABASE_URL`, `APP_ORIGIN`, and Supabase settings. It deletes that account’s factor and sessions in Postgres. Restart Spotlight, sign in with the allowlisted Google account, and enroll again.

```sh
npm run admin:reset-mfa -- 'google:<account-uuid>'
```

Gateway checkout is paused. When the payment method is ready, publish the instructions under **Admin → XP sales**. Record verified external XP payments there. The public Funds page shows the reward, confirmed XP proceeds after refunds, and recent transaction dates, XP amounts and prices. Test accounts and practice sales stay in the Mac preview.

Students place cosmetic orders in INR. Use **Admin → Shop** to set prices and confirm orders after checking the external payment and entering its reference. The Overview tab shows the final winners and lets you record external prize payouts after the run closes.

## Trusted reverse proxy

For this Render Free **Web Service** running `npm start`, `render.yaml` sets `SPOTLIGHT_TRUSTED_PROXY_HOPS=1`. If you create the service manually, set that variable in Render's Environment page too. Render terminates public traffic at its reverse proxy and appends the connecting address to `X-Forwarded-For`; Spotlight uses the rightmost appended address for network rate limits. It does not trust the first address supplied by the browser. Malformed trusted suffixes fall back to the socket address.

This setting assumes that all public requests arrive through Render's ingress. Keep the hop count at **0** for localhost, a directly exposed Node port, or any host without that trusted ingress. `.env.example` uses that safe local default. Do not expose the service's private Node port to untrusted internal callers when hop trust is enabled. If you add a CDN or another proxy, review the actual appended chain before changing the hop count; do not blindly trust more entries.

Before launch, send requests from two different networks and confirm their rate limits are independent. A supplied fake prefix such as `X-Forwarded-For: 198.51.100.66` must not change the address appended by ingress. This workspace cannot inspect your live Render headers; verify that deployment assumption when the service is available.

On other hosts with known proxy IPs, leave the hop count at 0 and use `SPOTLIGHT_TRUSTED_PROXIES` instead. It accepts comma-separated socket-peer IPs. Configure these proxies to append the actual connecting address or overwrite `X-Forwarded-For`.

The optional Next.js adapter receives a Fetch request without the socket peer address, so hop trust alone does not apply there. Generate `SPOTLIGHT_PROXY_KEY` with `openssl rand -hex 32` and have your trusted proxy overwrite `X-Spotlight-Client-IP` with the client IP and `X-Spotlight-Proxy-Key` with the private key. Requests without authenticated client IP information share the network limit. The Render blueprint uses the standalone Node server, not this adapter.
