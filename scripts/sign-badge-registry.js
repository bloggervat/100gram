"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const publicKeyBase64 = "DHmI6K6i7ifyhv7wrHu5NUSauuTPBbF+TXMPfgVS0/8=";
const registryPath = path.join(__dirname, "..", "badges", "registry.json");
const signaturePath = path.join(__dirname, "..", "badges", "registry.sig");
const pem = process.env.BADGE_SIGNING_KEY;
if (!pem) throw new Error("Configure BADGE_SIGNING_KEY in GitHub Actions secrets");
const privateKey = crypto.createPrivateKey(pem);
if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("BADGE_SIGNING_KEY must be Ed25519");
const publicRaw = crypto.createPublicKey(privateKey).export({ type: "spki", format: "der" }).subarray(-32);
if (publicRaw.toString("base64") !== publicKeyBase64) throw new Error("Signing key does not match the iOS client's pinned public key");
const registry = JSON.parse(fs.readFileSync(registryPath, "utf8"));
if (registry.format !== "ayugram-badges" || !Array.isArray(registry.badges)) throw new Error("Invalid registry schema");
const ids = new Set();
for (const badge of registry.badges) {
  if (!Number.isSafeInteger(badge.id) || badge.id <= 0 || ids.has(badge.id)) throw new Error("Registry contains an invalid or duplicate peer ID");
  ids.add(badge.id);
}
const previousIssuedAt = Number.isSafeInteger(registry.issuedAt) ? registry.issuedAt : 0;
registry.issuedAt = Math.max(Math.floor(Date.now() / 1000), previousIssuedAt + 1);
const bytes = Buffer.from(JSON.stringify(registry), "utf8");
fs.writeFileSync(registryPath, bytes, { mode: 0o644 });
const signature = crypto.sign(null, bytes, privateKey).toString("base64") + "\n";
fs.writeFileSync(signaturePath, signature, { mode: 0o644 });
console.log(`Signed ${registry.badges.length} badge entries`);
