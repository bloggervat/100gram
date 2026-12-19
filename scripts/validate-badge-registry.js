"use strict";
const fs = require("node:fs");
const path = require("node:path");

function isString(value, max = 512) {
  return typeof value === "string" && value.length <= max;
}

// Shared by the CLI below and by apply-badge-registry-change.js, so a change that will be
// published is checked with exactly the rules the signing workflow uses.
function validateRegistry(registry) {
  if (!registry || registry.format !== "ayugram-badges" || !Number.isSafeInteger(registry.version) || registry.version < 1 || !Number.isSafeInteger(registry.issuedAt) || registry.issuedAt < 0 || !Array.isArray(registry.badges)) {
    throw new Error("Invalid registry envelope");
  }
  const ids = new Set();
  for (const badge of registry.badges) {
    if (!badge || typeof badge !== "object" || Array.isArray(badge)) throw new Error("Every badge must be an object");
    if (!Number.isSafeInteger(badge.id) || badge.id <= 0) throw new Error(`Invalid badge id: ${badge.id}`);
    if (ids.has(badge.id)) throw new Error(`Duplicate badge id: ${badge.id}`);
    ids.add(badge.id);
    for (const flag of ["selfEdit", "grantsGifts", "editsSelf", "bubbleFrame"]) {
      if (badge[flag] !== undefined && typeof badge[flag] !== "boolean") throw new Error(`${badge.id}: ${flag} must be a boolean`);
    }
    for (const field of ["badge", "badgeId"]) {
      if (badge[field] !== undefined && !(Number.isSafeInteger(badge[field]) && badge[field] > 0)) throw new Error(`${badge.id}: ${field} must be a positive integer`);
    }
    // Telegram custom-emoji document IDs are Int64 values and can exceed JavaScript's safe integer range.
    if (badge.documentId !== undefined && !(Number.isSafeInteger(badge.documentId) && badge.documentId > 0) && !(typeof badge.documentId === "string" && /^[1-9]\d{0,18}$/.test(badge.documentId) && BigInt(badge.documentId) <= 9223372036854775807n)) {
      throw new Error(`${badge.id}: documentId must be a positive Int64 or decimal string`);
    }
    for (const field of ["emoji", "label", "labelKind", "labelText", "phone", "frame", "nameStyle", "handle"]) {
      if (badge[field] !== undefined && !isString(badge[field])) throw new Error(`${badge.id}: ${field} must be a string`);
    }
    for (const field of ["ton", "tonNano"]) {
      if (badge[field] !== undefined && !Number.isSafeInteger(badge[field])) throw new Error(`${badge.id}: ${field} must be an integer`);
    }
    if (badge.ratingLevel !== undefined && !Number.isSafeInteger(badge.ratingLevel)) throw new Error(`${badge.id}: ratingLevel must be an integer`);
    if (badge.frameScale !== undefined && !(typeof badge.frameScale === "number" && Number.isFinite(badge.frameScale) && badge.frameScale >= 0.5 && badge.frameScale <= 3)) throw new Error(`${badge.id}: frameScale must be between 0.5 and 3`);
    if (badge.expiresAt !== undefined && !(typeof badge.expiresAt === "number" && Number.isFinite(badge.expiresAt) && badge.expiresAt >= 0)) throw new Error(`${badge.id}: expiresAt must be a positive timestamp`);
    if (badge.usernames !== undefined) {
      if (!Array.isArray(badge.usernames) || badge.usernames.length > 16 || badge.usernames.some((name) => !isString(name, 64) || !/^[A-Za-z][A-Za-z0-9_]{2,63}$/.test(name))) throw new Error(`${badge.id}: usernames must be a list of valid usernames`);
    }
    for (const field of ["label", "labelText", "emoji", "frame", "nameStyle"]) {
      if (badge[field] !== undefined && /[\u0000-\u001f]/.test(badge[field])) throw new Error(`${badge.id}: ${field} holds control characters`);
    }
  }
  return registry;
}

module.exports = { validateRegistry };

if (require.main === module) {
  const file = path.join(__dirname, "..", "badges", "registry.json");
  validateRegistry(JSON.parse(fs.readFileSync(file, "utf8")));
}
