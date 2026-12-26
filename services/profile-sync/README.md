# 100gram Profile Sync

A Cloudflare Worker + D1 service for sharing decorative 100gram profile data between users of the mod. It is designed for Cloudflare's free tier; no paid database or always-on VPS is required. Free-plan limits and availability are controlled by Cloudflare and may change.

## What is shared

- Nickname styling: font, colour and glow.
- Badge text, colour, Unicode emoji and Telegram custom-emoji document IDs.
- Up to eight profile tags.
- Avatar frame and scale, plus the 100gram message-frame preference.
- Alternate display usernames.
- Local 100gram collectibles (NFT-style display items) and validated local gift actions.

These are 100gram-only cosmetics. A local collectible is not a blockchain NFT or a Telegram collectible, and custom badge metadata does not grant Telegram verification, Premium or other server entitlements.

The API deliberately rejects phone numbers, Telegram session data, messages, passwords and payment credentials. Public profile reads expose only allow-listed decorative fields. There is no endpoint to enumerate users.

## Authentication model

The app never gets to choose the Telegram ID it writes as. Pairing works as follows:

1. The app asks the Worker for a one-time random link code.
2. The app opens the configured Telegram bot deep link.
3. The user starts the bot in a private chat. The Worker receives Telegram's webhook update and reads the actual sender ID from Telegram's message object.
4. The app polls with the one-time code and receives a random bearer token bound to the Telegram ID proven by the bot.
5. The app stores that token in iOS Keychain and uses it for profile writes.

The Worker validates every write, applies rate limits and permits edits to another user's profile only to configured admin IDs. Do not put bot tokens, Cloudflare tokens or private signing keys in the iOS app.

## Deploy on Cloudflare Free

You need a free Cloudflare account and a Telegram bot created with @BotFather. No paid database or always-on process is used by this service. Check the current terms shown in your Cloudflare account before deploying.

From this directory:

~~~sh
npm install
npx wrangler login
npx wrangler d1 create 100gram-profile-sync
~~~

Copy the returned D1 database ID into wrangler.toml. Then create the schema and deploy:

~~~sh
npx wrangler d1 execute 100gram-profile-sync --remote --file=./schema.sql
npx wrangler secret put BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler deploy
~~~

Set BOT_USERNAME in wrangler.toml to the bot username without @. Set OWNER_TELEGRAM_ID to the owner's numeric Telegram ID. Do not put bot tokens or other secrets in this variable. Optionally set ADMIN_TELEGRAM_IDS as a comma-separated Worker secret for additional administrators.

Generate a random webhook secret (at least 32 characters) and save exactly the same value as TELEGRAM_WEBHOOK_SECRET. After deploy, register the webhook:

~~~sh
curl -X POST "https://api.telegram.org/bot<YOUR_BOT_TOKEN>/setWebhook" \
  -d "url=https://100gram-profile-sync.<your-subdomain>.workers.dev/telegram/webhook" \
  -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
~~~

Replace the placeholders; never commit real secrets. Verify the Worker health endpoint returns JSON with ok=true.

## GitHub Actions deployment (optional)

A manual deploy workflow is included. Add these repository Actions secrets:

- CLOUDFLARE_API_TOKEN — token with Workers Scripts edit and D1 edit permissions.
- CLOUDFLARE_ACCOUNT_ID — Cloudflare account ID.

Then run Deploy 100gram profile sync from GitHub Actions. D1 must already exist and database_id must be set in wrangler.toml.

## Telegram bot, roles and moderation

The bot replies in Russian and supports Telegram Stars for digital supporter roles. Role prices are intentionally unset by default; the owner configures them after deploying the D1 migration.

User commands:

- `/start` or `/help` — instructions.
- `/id` — show Telegram ID.
- `/buy` — view available Sponsor and Donater roles.
- `/roles` — view assigned roles.

Owner/admin commands (private chat):

- `/admin` — inline administration panel.
- `/stats` — profiles, active sessions, bans, paid orders and role counts.
- `/user TELEGRAM_ID` — inspect account status, roles and purchases.
- `/grant TELEGRAM_ID sponsor|donater|tester|admin` — grant a role.
- `/revoke TELEGRAM_ID sponsor|donater|tester|admin` — remove a role.
- `/ban TELEGRAM_ID reason` and `/unban TELEGRAM_ID` — block or restore service access.
- `/setprice sponsor 100` or `/setprice donater 250` — configure Stars prices.
- `/sales on|off` — enable or disable sales.

Only the configured owner may grant or revoke the admin role. Additional admins can be assigned with `/grant TELEGRAM_ID admin`; all admin actions are recorded in `admin_audit`.

Telegram Stars purchases are processed using invoice payload, sender ID, currency, amount and Telegram charge ID validation. Roles are granted only after a successful payment update. Purchases are lifetime roles; prices and sales are disabled until configured.

Bans revoke active sync sessions and deny account linking, authenticated account access and public profile reads. This is server-side service enforcement; it does not remotely disable offline/local features already installed in the iOS app. A full app-wide lockout would require a mandatory account check in the native client.

The deploy workflow applies `migrations/0002_roles_payments.sql` before publishing the Worker. The migration is safe to rerun.

## API

- POST /v1/link/start — create a one-time pairing link.
- GET /v1/link/poll?code=... — finish pairing and receive a bearer token.
- GET /v1/profile/me — read the linked account's own profile.
- PUT /v1/profile/me — publish the linked account's decorative profile.
- GET /v1/profiles/{telegramId} — read one public profile.
- PUT /v1/profiles/{telegramId} — owner/admin-only edit of another user's profile.
- DELETE /v1/profile/me — delete the published profile.
- DELETE /v1/session — revoke the current bearer token.

The profile schema is validated and projected by src/index.js. The app should merge remote fields with local settings rather than overwrite unrelated local preferences.

## Local checks

~~~sh
npm test
node --check src/index.js
~~~

## Current integration status

The Worker source, schema and iOS settings UI are in the repository. The iOS source integration is applied by ci/apply_profile_sync.py. The service is not live merely because these files exist in GitHub: deployment still needs the account-specific D1 ID, bot username and secrets, and each app installation must be pointed at the deployed Worker URL before cross-user sync works.