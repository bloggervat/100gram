# 100gram Badge Admin Telegram bot

A small long-polling Node.js bot for Bot-Hosting.net (or another always-on Node host). It authorizes commands using Telegram's actual `from.id`, keeps the admin list in a persistent JSON file, and asks GitHub Actions to apply badge changes. The Ed25519 signing key remains only in GitHub Actions Secrets; it is never copied to the bot host.

## Free-host note

Bot-Hosting.net's Free plan currently advertises 256 MB RAM, 512 MB storage, one deployment, and no card, but requires manually renewing the deployment every four days. It may therefore stop until renewed. Check the host's current terms before deploying. The bot itself has no paid dependencies or API service.

## What it does

- `/start` or `/help`: instructions.
- `/id`: show your own Telegram ID so the owner can grant access accurately.
- `/allow <Telegram ID>` and `/deny <Telegram ID>`: owner-only access management.
- `/admins`: list authorized Telegram IDs.
- `/change <JSON>`: submit the JSON produced by the existing 100gram badge editor to the existing `admin-badge-registry.yml` workflow.
- Only private chats are processed. Unknown users cannot administer the bot. The owner ID is always retained.

The iOS admin editor opens Telegram's message composer with `/change <JSON>` prefilled. Choose this bot and tap Send. This removes the GitHub Actions form and review-request step from the admin flow; Telegram sender authorization and the signed registry publication remain in place.

## Deployment

1. Create a bot with Telegram's `@BotFather`; keep its token private.
2. Create a GitHub App for `bloggervat/100gram`, install it on that repository, and grant **Actions: Read and write**. The bot needs `workflow_dispatch`, not repository contents write. Generate an App private key and note its App ID and installation ID. Do not use a PAT.
3. Create a Node.js deployment from this directory (`services/badge-admin-bot`). Use Node 20+ and start command `npm start` (no `npm install` dependencies are required).
4. Add these environment variables in the host panel; mark credentials as secrets:

   | Variable | Value |
   | --- | --- |
   | `BOT_TOKEN` | Token from `@BotFather` (secret) |
   | `OWNER_TELEGRAM_ID` | Owner's numeric Telegram ID; defaults to `2013284980` |
   | `GITHUB_APP_ID` | GitHub App ID |
   | `GITHUB_INSTALLATION_ID` | Installation ID for `bloggervat/100gram` |
   | `GITHUB_APP_PRIVATE_KEY` | Full PEM private key, stored only as a host secret |
   | `DATA_FILE` | Path on the host's persistent storage, e.g. `/data/admins.json` |

   `GITHUB_REPOSITORY_OWNER`, `GITHUB_REPOSITORY_NAME`, and `GITHUB_WORKFLOW_FILE` default to `bloggervat`, `100gram`, and `admin-badge-registry.yml` respectively. `GITHUB_APP_PRIVATE_KEY` accepts either literal newlines or `\\n` escapes.
5. Enable the host's persistent storage and point `DATA_FILE` to it. Without persistent storage, `/allow` and `/deny` changes may be lost on restart. The owner can still recover access because the owner ID is configured separately.
6. Start the deployment and message the bot privately with `/start`. Test `/admins`, then grant one test account with `/allow <id>`.

## Important integration check

The repository's current admin workflow updates `badges/registry.json`; the separate signing workflow must run afterward for clients to accept the new signed registry. GitHub suppresses most workflow triggers caused by `GITHUB_TOKEN` pushes. Before relying on the bot, verify that the repo's signing workflow is triggered after an admin workflow run and that `BADGE_SIGNING_KEY` exists in repository Actions Secrets. The bot does not read or need that signing key. Never paste it into Telegram or the hosting panel.

## Local checks

```sh
node --check src/index.js
npm test
```
