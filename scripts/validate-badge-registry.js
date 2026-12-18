"use strict";
const fs = require("node:fs");
const path = require("node:path");
const file = path.join(__dirname, "..", "badges", "registry.json");
const registry = JSON.parse(fs.readFileSync(file, "utf8"));
if (registry.format !== "ayugram-badges" || !Number.isSafeInteger(registry.version) || registry.version < 1 || !Number.isSafeInteger(registry.issuedAt) || registry.issuedAt < 0 || !Array.isArray(registry.badges)) {
  throw new Error("Invalid registry envelope");
}
const ids = new Set();
for (const [index, badge] of registry.badges.entries()) {
  if (!badge || !Number.isSafeInteger(badge.id) || badge.id <= 0 || ids.has(badge.id)) {
    throw new Error(`Invalid or duplicate Telegram ID at badges[${index}]`);
  }
  ids.add(badge.id);
  if (badge.nameStyle != null) {
    const style = badge.nameStyle;
    if (!Number.isInteger(style.font ?? 0) || style.font < 0 || style.font > 4) throw new Error(`Invalid nameStyle.font for ${badge.id}`);
    if (style.color != null && !/^#[0-9A-Fa-f]{6}$/.test(style.color)) throw new Error(`Invalid nameStyle.color for ${badge.id}`);
    if (!Number.isInteger(style.glowMode ?? 0) || style.glowMode < 0 || style.glowMode > 2) throw new Error(`Invalid nameStyle.glowMode for ${badge.id}`);
    const donor = badge.donor === true || badge.rgbName === true || badge.tier === "donor";
    if ((style.color != null || (style.glowMode ?? 0) > 0) && !donor) throw new Error(`RGB and animated glow require donor entitlement for ${badge.id}`);
  }
}
console.log(`Validated ${registry.badges.length} registry entries`);
