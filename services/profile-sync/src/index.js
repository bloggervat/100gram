const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff"
};
const LINK_TTL = 600;
const SESSION_TTL = 15552000;
const MAX_PROFILE_BYTES = 16384;
const PROFILE_FIELDS = new Set(["nameStyle", "badge", "badges", "tags", "frame", "frameScale", "messageFrame", "usernames", "nfts", "giftActions", "label", "labelKind", "labelText"]);

function reply(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}
function fail(error, status = 400) {
  return reply({ ok: false, error }, status);
}
function now() { return Math.floor(Date.now() / 1000); }
function randomToken(size = 32) {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}
function validId(value) {
  const id = String(value ?? "");
  return /^\d{1,19}$/.test(id) && id !== "0";
}
function cleanString(value, max, pattern) {
  if (typeof value !== "string") throw new Error("Expected a string");
  const result = value.trim();
  if (!result || result.length > max || (pattern && !pattern.test(result))) throw new Error("Invalid string or length");
  return result;
}
function optionalString(value, max, pattern) {
  return value == null || value === "" ? undefined : cleanString(value, max, pattern);
}
function cleanBadge(value) {
  if (value === null) return null;
  if (typeof value === "string") return { text: cleanString(value, 48) };
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("badge must be an object");
  const result = {};
  const emoji = optionalString(value.emoji, 32);
  const customEmojiId = optionalString(value.customEmojiId, 20, /^\d+$/);
  const text = optionalString(value.text, 48);
  const color = optionalString(value.color, 7, /^#[0-9a-fA-F]{6}$/);
  if (emoji) result.emoji = emoji;
  if (customEmojiId) result.customEmojiId = customEmojiId;
  if (text) result.text = text;
  if (color) result.color = color.toUpperCase();
  if (!Object.keys(result).length) throw new Error("Badge needs an emoji, custom emoji ID or text");
  return result;
}
function cleanGiftActions(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("giftActions must be an object");
  const allowedRoutes = new Set(["badge", "tag", "nft", "upgrade", "wear", "signature", "grant", "revoke", "frame", "style"]);
  const output = {};
  for (const [route, body] of Object.entries(value)) {
    if (!allowedRoutes.has(route)) throw new Error("Unsupported local collectible action");
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid local collectible action");
    const fields = Object.entries(body);
    if (fields.length > 16) throw new Error("Local collectible action has too many fields");
    const clean = {};
    for (const [key, item] of fields) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(key) || /(token|password|secret|session|phone|auth)/i.test(key)) {
        throw new Error("Unsupported local collectible action field");
      }
      if (item === null || typeof item === "boolean") clean[key] = item;
      else if (typeof item === "number" && Number.isFinite(item)) clean[key] = item;
      else if (typeof item === "string") clean[key] = item.slice(0, 96);
      else if (Array.isArray(item) && item.length <= 8 && item.every(entry => typeof entry === "string" && entry.length <= 64)) clean[key] = item;
      else throw new Error("Unsupported local collectible action value");
    }
    output[route] = clean;
  }
  return output;
}
function cleanNft(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("NFT must be an object");
  return {
    id: cleanString(String(value.id ?? ""), 64, /^[A-Za-z0-9_-]+$/),
    title: cleanString(value.title ?? "", 48),
    emoji: optionalString(value.emoji, 32) ?? "💎",
    model: optionalString(value.model, 64),
    backdrop: optionalString(value.backdrop, 64),
    pattern: optionalString(value.pattern, 64),
    kind: "local"
  };
}
export function validateProfile(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Profile must be an object");
  if (Object.keys(input).some(key => !PROFILE_FIELDS.has(key))) throw new Error("Unsupported profile field");
  const out = {};
  if ("nameStyle" in input) {
    if (input.nameStyle === null) out.nameStyle = null;
    else {
      const value = input.nameStyle;
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("nameStyle must be an object");
      const font = Number(value.font ?? 0);
      const glowMode = Number(value.glowMode ?? 0);
      if (!Number.isInteger(font) || font < 0 || font > 4) throw new Error("Invalid font");
      if (!Number.isInteger(glowMode) || glowMode < 0 || glowMode > 2) throw new Error("Invalid glow mode");
      if (typeof value.glow !== "boolean") throw new Error("glow must be boolean");
      const color = optionalString(value.color, 7, /^#[0-9a-fA-F]{6}$/);
      out.nameStyle = { font, glow: value.glow, glowMode };
      if (color) out.nameStyle.color = color.toUpperCase();
    }
  }
  if ("badge" in input) out.badge = cleanBadge(input.badge);
  if ("badges" in input) {
    if (!Array.isArray(input.badges) || input.badges.length > 8) throw new Error("At most 8 badges are allowed");
    out.badges = input.badges.map(cleanBadge);
  }
  if ("tags" in input) {
    if (!Array.isArray(input.tags) || input.tags.length > 8) throw new Error("At most 8 tags are allowed");
    out.tags = [...new Set(input.tags.map(tag => cleanString(tag, 24, /^[\p{L}\p{N}_ -]+$/u)))];
  }
  if ("frame" in input) out.frame = input.frame === null ? null : cleanString(input.frame, 64, /^[A-Za-z0-9._-]+$/);
  if ("frameScale" in input) {
    const scale = Number(input.frameScale);
    if (!Number.isFinite(scale) || scale < 0.5 || scale > 1.6) throw new Error("frameScale must be between 0.5 and 1.6");
    out.frameScale = Math.round(scale * 100) / 100;
  }
  if ("messageFrame" in input) {
    if (typeof input.messageFrame !== "boolean") throw new Error("messageFrame must be boolean");
    out.messageFrame = input.messageFrame;
  }
  if ("usernames" in input) {
    if (!Array.isArray(input.usernames) || input.usernames.length > 5) throw new Error("At most 5 alternate usernames are allowed");
    out.usernames = [...new Set(input.usernames.map(name => cleanString(name, 32, /^[A-Za-z0-9_]{1,32}$/)))];
  }
  if ("nfts" in input) {
    if (!Array.isArray(input.nfts) || input.nfts.length > 32) throw new Error("At most 32 local collectibles are allowed");
    const seen = new Set();
    out.nfts = input.nfts.map(cleanNft).filter(item => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  }
  if ("giftActions" in input) out.giftActions = cleanGiftActions(input.giftActions);
  if ("label" in input) out.label = optionalString(input.label, 48);
  if ("labelKind" in input) {
    const kind = cleanString(input.labelKind, 16);
    if (!["text", "badge", "tag"].includes(kind)) throw new Error("Invalid labelKind");
    out.labelKind = kind;
  }
  if ("labelText" in input) out.labelText = optionalString(input.labelText, 48);
  if (new TextEncoder().encode(JSON.stringify(out)).byteLength > MAX_PROFILE_BYTES) throw new Error("Profile too large");
  return out;
}
async function rateLimit(db, key, limit) {
  const windowStart = Math.floor(now() / 60) * 60;
  const row = await db.prepare(
    "INSERT INTO rate_limits (rate_key, window_start, count) VALUES (?, ?, 1) " +
    "ON CONFLICT(rate_key) DO UPDATE SET count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END, window_start = excluded.window_start RETURNING count"
  ).bind(key, windowStart).first();
  return Number(row?.count ?? limit + 1) <= limit;
}
function clientIp(request) { return request.headers.get("cf-connecting-ip") || "unknown"; }
async function authenticate(request, env) {
  const match = (request.headers.get("authorization") || "").match(/^Bearer ([A-Za-z0-9_-]{32,100})$/);
  if (!match) return null;
  const tokenHash = await sha256(match[1]);
  const row = await env.DB.prepare("SELECT telegram_id, expires_at FROM sessions WHERE token_hash = ?").bind(tokenHash).first();
  if (!row || Number(row.expires_at) <= now()) return null;
  return { telegramId: String(row.telegram_id), tokenHash };
}
function isAdmin(id, env) {
  const ids = String(env.ADMIN_TELEGRAM_IDS || env.OWNER_TELEGRAM_ID || "2013284980").split(",").map(x => x.trim());
  return ids.includes(String(id));
}
async function startLink(request, env) {
  if (!env.BOT_USERNAME) return fail("Bot username is not configured", 503);
  if (!(await rateLimit(env.DB, "link:" + clientIp(request), 8))) return fail("Too many attempts", 429);
  const code = randomToken(24);
  const timestamp = now();
  await env.DB.prepare("INSERT INTO link_codes (code_hash, created_at, expires_at) VALUES (?, ?, ?)").bind(await sha256(code), timestamp, timestamp + LINK_TTL).run();
  const username = String(env.BOT_USERNAME).replace(/^@/, "");
  return reply({ ok: true, code, botUrl: "https://t.me/" + username + "?start=link_" + code, expiresIn: LINK_TTL });
}
async function pollLink(request, env) {
  const code = new URL(request.url).searchParams.get("code") || "";
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(code)) return fail("Invalid link code");
  const codeHash = await sha256(code);
  const row = await env.DB.prepare("SELECT linked_telegram_id, expires_at, consumed_at FROM link_codes WHERE code_hash = ?").bind(codeHash).first();
  if (!row) return fail("Link code not found", 404);
  if (Number(row.expires_at) <= now()) return fail("Link code expired", 410);
  if (!row.linked_telegram_id) return reply({ ok: true, pending: true });
  if (row.consumed_at) return fail("Link code already used", 409);
  const token = randomToken(32);
  const tokenHash = await sha256(token);
  const timestamp = now();
  const expiresAt = timestamp + SESSION_TTL;
  const result = await env.DB.batch([
    env.DB.prepare("UPDATE link_codes SET consumed_at = ? WHERE code_hash = ? AND consumed_at IS NULL AND expires_at > ? AND linked_telegram_id IS NOT NULL").bind(timestamp, codeHash, timestamp),
    env.DB.prepare("INSERT INTO sessions (token_hash, telegram_id, created_at, expires_at) SELECT ?, linked_telegram_id, ?, ? FROM link_codes WHERE code_hash = ? AND consumed_at = ? AND expires_at > ?").bind(tokenHash, timestamp, expiresAt, codeHash, timestamp, timestamp)
  ]);
  if (Number(result[0]?.meta?.changes ?? 0) !== 1 || Number(result[1]?.meta?.changes ?? 0) !== 1) return fail("Link code already consumed", 409);
  return reply({ ok: true, pending: false, token, telegramId: String(row.linked_telegram_id), expiresAt });
}
async function getProfile(id, env) {
  if (!validId(id)) return fail("Invalid Telegram ID");
  const row = await env.DB.prepare("SELECT data, version, updated_at FROM profiles WHERE telegram_id = ?").bind(id).first();
  if (!row) return reply({ ok: true, telegramId: id, profile: null, version: 0 });
  try {
    return reply({ ok: true, telegramId: id, profile: validateProfile(JSON.parse(row.data)), version: Number(row.version), updatedAt: Number(row.updated_at) });
  } catch {
    return fail("Stored profile is invalid", 500);
  }
}
async function saveProfile(request, env, actor, targetId) {
  if (!validId(targetId)) return fail("Invalid Telegram ID");
  if (targetId !== actor.telegramId && !isAdmin(actor.telegramId, env)) return fail("You may only edit your own profile", 403);
  if (!(await rateLimit(env.DB, "write:" + actor.telegramId, 30))) return fail("Write rate limit exceeded", 429);
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_PROFILE_BYTES) return fail("Profile too large", 413);
  try {
    const body = JSON.parse(raw);
    const profile = validateProfile(body.profile ?? body);
    const timestamp = now();
    const row = await env.DB.prepare(
      "INSERT INTO profiles (telegram_id, data, version, created_at, updated_at) VALUES (?, ?, 1, ?, ?) " +
      "ON CONFLICT(telegram_id) DO UPDATE SET data = excluded.data, version = profiles.version + 1, updated_at = excluded.updated_at RETURNING version, updated_at"
    ).bind(targetId, JSON.stringify(profile), timestamp, timestamp).first();
    return reply({ ok: true, telegramId: targetId, profile, version: Number(row.version), updatedAt: Number(row.updated_at) });
  } catch (error) {
    return fail(error.message || "Invalid profile");
  }
}
async function sendTelegram(env, chatId, text) {
  const result = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendMessage", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true })
  });
  const data = await result.json();
  if (!result.ok || !data.ok) throw new Error(data.description || "Telegram API error");
}
async function webhook(request, env) {
  if (!env.BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) return fail("Bot is not configured", 503);
  if ((request.headers.get("x-telegram-bot-api-secret-token") || "") !== env.TELEGRAM_WEBHOOK_SECRET) return fail("Unauthorized", 401);
  let update;
  try { update = await request.json(); } catch { return fail("Invalid update"); }
  const message = update.message;
  if (!message?.from || message.from.is_bot || message.chat?.type !== "private") return reply({ ok: true });
  const senderId = String(message.from.id);
  if (!validId(senderId)) return reply({ ok: true });
  const text = String(message.text || "").trim();
  const start = text.match(/^\/start(?:@\w+)?(?:\s+link_([A-Za-z0-9_-]{24,64}))?$/);
  try {
    if (start?.[1]) {
      const result = await env.DB.prepare("UPDATE link_codes SET linked_telegram_id = ? WHERE code_hash = ? AND linked_telegram_id IS NULL AND consumed_at IS NULL AND expires_at > ?")
        .bind(senderId, await sha256(start[1]), now()).run();
      await sendTelegram(env, message.chat.id, Number(result.meta?.changes ?? 0) === 1
        ? "100gram: account linked. Return to the app to finish connecting."
        : "This link is invalid, expired or already used. Start linking again in 100gram.");
    } else if (/^\/id(?:@\w+)?$/.test(text)) {
      await sendTelegram(env, message.chat.id, "Your Telegram ID: " + senderId);
    } else if (/^\/start(?:@\w+)?$/.test(text) || /^\/help(?:@\w+)?$/.test(text)) {
      await sendTelegram(env, message.chat.id, "100gram profile sync\n\nOpen Settings → 100gram → Badge settings → Sync to connect.\n\n/id — show your Telegram ID.\n\nOnly decorative profile fields are shared. Your phone number, messages and Telegram session are never uploaded.");
    }
  } catch (error) {
    console.error("Telegram webhook error:", error.message);
  }
  return reply({ ok: true });
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    if (method === "GET" && url.pathname === "/health") return reply({ ok: true, service: "100gram-profile-sync", timestamp: now() });
    if (method === "POST" && url.pathname === "/telegram/webhook") return webhook(request, env);
    if (method === "POST" && url.pathname === "/v1/link/start") return startLink(request, env);
    if (method === "GET" && url.pathname === "/v1/link/poll") return pollLink(request, env);
    if (url.pathname === "/v1/session" && method === "DELETE") {
      const actor = await authenticate(request, env);
      if (!actor) return fail("Unauthorized", 401);
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(actor.tokenHash).run();
      return reply({ ok: true });
    }
    if (url.pathname === "/v1/profile/me" && method === "GET") {
      const actor = await authenticate(request, env);
      return actor ? getProfile(actor.telegramId, env) : fail("Unauthorized", 401);
    }
    if (url.pathname === "/v1/profile/me" && method === "PUT") {
      const actor = await authenticate(request, env);
      return actor ? saveProfile(request, env, actor, actor.telegramId) : fail("Unauthorized", 401);
    }
    if (url.pathname === "/v1/profile/me" && method === "DELETE") {
      const actor = await authenticate(request, env);
      if (!actor) return fail("Unauthorized", 401);
      if (!(await rateLimit(env.DB, "delete:" + actor.telegramId, 3))) return fail("Too many requests", 429);
      await env.DB.prepare("DELETE FROM profiles WHERE telegram_id = ?").bind(actor.telegramId).run();
      return reply({ ok: true });
    }
    const match = url.pathname.match(/^\/v1\/profiles\/(\d{1,19})$/);
    if (match && method === "GET") return getProfile(match[1], env);
    if (match && method === "PUT") {
      const actor = await authenticate(request, env);
      return actor ? saveProfile(request, env, actor, match[1]) : fail("Unauthorized", 401);
    }
    return fail("Not found", 404);
  }
};