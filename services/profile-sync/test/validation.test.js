import test from "node:test";
import assert from "node:assert/strict";
import { validateProfile } from "../src/index.js";

test("accepts supported decorative profile fields", () => {
  const profile = validateProfile({
    nameStyle: { font: 1, color: "#8E5CF7", glow: true, glowMode: 2 },
    badge: { emoji: "🌙", customEmojiId: "5368324170671202286", text: "Founder" },
    badges: [{ emoji: "🪼" }, { text: "Developer", color: "#34C759" }],
    tags: ["creator", "music"],
    frame: "gold-orbit",
    frameScale: 1.2,
    messageFrame: true,
    usernames: ["my_alt_name"],
    nfts: [{ id: "local-1", title: "First collectible", emoji: "💎", model: "model-a" }],
    giftActions: { wear: { worn: true, index: 4 }, upgrade: { model: "orb", backdrop: "blue" } },
    label: "100gram creator",
    labelKind: "badge",
    labelText: "Creator"
  });
  assert.equal(profile.nameStyle.color, "#8E5CF7");
  assert.equal(profile.badges.length, 2);
  assert.equal(profile.nfts[0].kind, "local");
  assert.equal(profile.giftActions.wear.worn, true);
  assert.equal(profile.tags[0], "creator");
});

test("accepts a text-only badge", () => {
  const profile = validateProfile({ badge: "Founder" });
  assert.equal(profile.badge.text, "Founder");
});

test("rejects private, unknown and unsupported fields", () => {
  assert.throws(() => validateProfile({ phone: "+79990000000" }));
  assert.throws(() => validateProfile({ telegramSession: "secret" }));
  assert.throws(() => validateProfile({ unknown: true }));
  assert.throws(() => validateProfile({ giftActions: { wear: { sessionToken: "secret" } } }));
});

test("rejects invalid colours, oversized lists and frame scales", () => {
  assert.throws(() => validateProfile({ nameStyle: { font: 0, color: "red", glow: false, glowMode: 0 } }));
  assert.throws(() => validateProfile({ tags: Array(9).fill("tag") }));
  assert.throws(() => validateProfile({ frameScale: 3 }));
});

test("deduplicates tags and local collectible IDs", () => {
  const profile = validateProfile({
    tags: ["music", "music"],
    nfts: [{ id: "same", title: "One" }, { id: "same", title: "Duplicate" }]
  });
  assert.deepEqual(profile.tags, ["music"]);
  assert.equal(profile.nfts.length, 1);
});