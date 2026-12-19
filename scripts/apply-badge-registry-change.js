"use strict";
// Applies one admin change, copied from the 100gram badge desk, to badges/registry.json.
// The desk sends { "peerId": "<telegram id>", "change": { <field>: <value> } }; a null value
// removes the field, an entry left with no fields removes the badge. Only the fields the desk
// can edit are accepted, and nothing is written when the result would be invalid.
const fs = require("node:fs");
const path = require("node:path");
const { validateRegistry } = require("./validate-badge-registry.js");

const MAX_RAW_BYTES = 16_000;
const MAX_FIELDS = 32;
const ALLOWED_FIELDS = new Set([
  "badge", "badgeId", "documentId", "emoji", "label", "labelKind", "labelText",
  "usernames", "username", "phone", "ton", "tonNano", "ratingLevel", "holds",
  "selfEdit", "grantsGifts", "bubbleFrame", "frame", "frameScale", "nameStyle", "editsSelf",
  "expiresAt", "rating"
]);

function fail(message) {
  const error = new Error(message);
  error.userFacing = true;
  throw error;
}

function asPlainValue(value) {
  if (value === null) return null;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail("Change holds a non-finite number");
    return value;
  }
  if (typeof value === "string") {
    if (value.length > 4096) fail("Change holds an overlong string");
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 64) fail("Change holds an overlong list");
    return value.map((item) => {
      if (typeof item === "string") return item.slice(0, 512);
      if (typeof item === "number" && Number.isFinite(item)) return item;
      if (item && typeof item === "object") return item;
      fail("Change holds an unsupported list item");
    });
  }
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length > 64) fail("Change holds an overlong object");
    return value;
  }
  fail(`Unsupported value type: ${typeof value}`);
}

function flattenChange(raw) {
  if (Array.isArray(raw)) {
    const merged = {};
    for (const step of raw) {
      const inner = step && typeof step === "object" && !Array.isArray(step) ? step : null;
      if (!inner) fail("Each change step must be an object");
      for (const [key, value] of Object.entries(inner)) {
        if (!ALLOWED_FIELDS.has(key)) fail(`Field "${key}" is not part of the badge registry`);
        merged[key] = asPlainValue(value);
      }
    }
    return merged;
  }
  if (raw && typeof raw === "object") {
    const out = {};
    for (const [key, value] of Object.entries(raw)) {
      if (!ALLOWED_FIELDS.has(key)) fail(`Field "${key}" is not part of the badge registry`);
      out[key] = asPlainValue(value);
    }
    return out;
  }
  fail("Expected a change object");
}

function main() {
  const raw = process.env.REGISTRY_CHANGE;
  if (!raw || !raw.trim()) fail("REGISTRY_CHANGE is empty");
  if (Buffer.byteLength(raw, "utf8") > MAX_RAW_BYTES) fail("REGISTRY_CHANGE is too large");

  let request;
  try {
    request = JSON.parse(raw);
  } catch (error) {
    fail(`REGISTRY_CHANGE is not valid JSON: ${error.message}`);
  }
  if (!request || typeof request !== "object" || Array.isArray(request)) fail("Expected a JSON object");
  const peerId = String(request.peerId ?? "").trim();
  if (!/^\d{1,19}$/.test(peerId) || peerId === "0") fail("Expected a numeric Telegram peerId");

  const explicitSteps = request.change ?? request.changes;
  if (explicitSteps === undefined) fail("The request has no change");
  const change = flattenChange(explicitSteps);
  if (Object.keys(change).length > MAX_FIELDS) fail("Too many fields in one change");

  const file = path.join(__dirname, "..", "badges", "registry.json");
  const originalText = fs.readFileSync(file, "utf8");
  const registry = JSON.parse(originalText);
  if (!Array.isArray(registry.badges)) fail("Registry has no badges list");

  const before = registry.badges.find((entry) => String(entry.id) === peerId);
  const current = before ? { ...before } : { id: Number(peerId) };
  let touched = 0;
  for (const [key, value] of Object.entries(change)) {
    const had = Object.prototype.hasOwnProperty.call(current, key);
    if (value === null || (Array.isArray(value) && value.length === 0 && key === "usernames")) {
      if (had) {
        delete current[key];
        touched += 1;
      }
      continue;
    }
    if (had && JSON.stringify(current[key]) === JSON.stringify(value)) continue;
    current[key] = value;
    touched += 1;
  }
  if (touched === 0) {
    console.log(`No change for ${peerId}: the registry already matches the request`);
    return;
  }

  const remaining = Object.keys(current).filter((key) => key !== "id");
  const index = registry.badges.findIndex((entry) => String(entry.id) === peerId);
  if (remaining.length === 0) {
    if (index >= 0) registry.badges.splice(index, 1);
  } else if (index >= 0) {
    registry.badges[index] = current;
  } else {
    registry.badges.push(current);
  }

  validateRegistry(registry);

  const serialized = JSON.stringify(registry);
  if (serialized === originalText.trim()) {
    console.log(`No change for ${peerId} after normalisation`);
    return;
  }
  fs.writeFileSync(file, `${serialized}\n`);
  console.log(`${before ? "Updated" : "Added"} ${peerId}: ${Object.keys(change).join(", ")}`);
}

try {
  main();
} catch (error) {
  const message = error.userFacing ? error.message : `Unexpected failure: ${error.stack || error}`;
  console.error(message);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Registry change rejected\n\n\`\`\`\n${message}\n\`\`\`\n`);
  }
  process.exit(1);
}
