# Public AyuGram badge registry

`registry.json` is the public source of truth read by 100gram clients. Every entry has a Telegram numeric peer ID in `id`; the client applies an entry only after verifying the detached Ed25519 signature in `registry.sig` against its pinned public key. Do not put secrets or personal information here beyond the fields intentionally shown by the app.

## Updating entries

Edit `registry.json` and submit a pull request. After the change is merged to `main`, the **Sign public badge registry** GitHub Action validates the schema, advances `issuedAt`, signs the exact resulting file bytes and commits both `registry.json` and `registry.sig`. The application downloads both files from this repository and verifies the signature before applying anything. Duplicate/invalid IDs or RGB/glow styles without donor entitlement fail validation.

The action requires the repository Actions secret `BADGE_SIGNING_KEY`: the PEM Ed25519 private key matching the public key pinned in the client. Add it in **Settings → Secrets and variables → Actions → New repository secret**. Never commit this private key or send it in chat. The signing action refuses a key that does not match the app's pinned public key. If that private key cannot be recovered, a new key pair is needed and the public key must be updated in the app before the new registry can be accepted.

The signature workflow runs after registry changes reach `main`; it requires Actions to be enabled and the workflow token to be allowed to push the signature commit. It can also be manually re-run from Actions after configuring the secret.

This is a static read-only registry: changes are made through reviewed GitHub commits, not directly from the app. The iOS editor UI allowlist includes Telegram ID `2013284980`; that only makes the local admin/editor controls visible and does not grant GitHub write access. That account still needs normal GitHub repository permissions to submit or merge registry changes. The registry is suitable for client display and client-side feature presentation, but it is not an independent server-side proof of payment or donor status.
