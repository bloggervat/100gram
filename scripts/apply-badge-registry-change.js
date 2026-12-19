"use strict";
const fs = require("node:fs");
const path = require("node:path");

const raw = process.env.REGISTRY_CHANGE;
if (!raw || Buffer.byteLength(raw, "utf8") > 16_000) throw new Error("REGISTRY_CHANGE is missing or too large");
const request = JSON.parse(raw);
if (!request || !/^\d{1,19}$/.test(String(request.peerId))) throw new Error("Expected a Telegram peerId");
let change = request.change;
if (!change && Array.isArray(request.changes)) {
  change = {};
  for (const step of request.changes) {
    if (!step || typeof step.route !== "string" || !step.change || typeof step.change !== "object") throw new Error("Invalid changes step");
    const route = step.change;
    if (step.route === "frame") {
      if (Object.hasOwn(route, "frame")) change.frame = route.frame;
      if (Object.hasOwn(route, "scale")) change.frameScale = route.scale;
    } else if (step.route === "style") {
      if (Object.hasOwn(route, "style")) change.nameStyle = route.style;
    } else throw new Error(`Unsupported change route: ${step.route}`);
  }
}
if (!change || Array.isArray(change) || typeof change !== "object") throw new Error("Expected { peerId, change }");
const id = Number(request.peerId);
if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid Telegram ID");
const allowed = new Set(["documentId", "title", "label", "usernames", "phone", "handle", "rating", "ton", "grantsGifts", "selfEdit", "bubbleFrame", "frame", "frameScale", "nameStyle", "donor", "rgbName", "tier"]);
for (const key of Object.keys(change)) if (!allowed.has(key)) throw new Error(`Unsupported registry field: ${key}`);

const file = process.env.REGISTRY_PATH || path.join(__dirname, "..", "badges", "registry.json");
const registry = JSON.parse(fs.readFileSync(file, "utf8"));
if (registry.format !== "ayugram-badges" || !Array.isArray(registry.badges)) throw new Error("Invalid registry envelope");
let entry = registry.badges.find(item => item.id === id);
if (!entry) {
  entry = { id };
  registry.badges.push(entry);
}
for (const [key, value] of Object.entries(change)) {
  if (value === null) delete entry[key];
  else entry[key] = value;
}
registry.badges.sort((a, b) => a.id - b.id);
fs.writeFileSync(file, JSON.stringify(registry, null, 2) + "\n");
console.log(`Updated registry entry for Telegram ID ${id}`);
