import test from "node:test";
import assert from "node:assert/strict";
import { getRoles, isAdmin } from "../src/bot.js";
function database({ first = null, all = [] } = {}) {
  return { prepare() { return { bind() { return { first: async () => first, all: async () => ({ results: all }) }; } }; } };
}
test("role lookup returns localized labels and active role metadata", async () => {
  const env = { DB: database({ all: [
    { role: "sponsor", granted_at: 100, expires_at: null, source: "admin" },
    { role: "donater", granted_at: 200, expires_at: 9999999999, source: "admin" },
    { role: "tester", granted_at: 300, expires_at: null, source: "admin" }
  ] }) };
  const roles = await getRoles("123", env);
  assert.deepEqual(roles.map(role => role.title), ["Спонсор", "Донатер", "Тестер"]);
  assert.equal(roles[0].source, "admin");
  assert.equal(roles[0].expiresAt, null);
});
test("owner and database-assigned administrators are recognized", async () => {
  assert.equal(await isAdmin("123", { OWNER_TELEGRAM_ID: "123", DB: database() }), true);
  assert.equal(await isAdmin("456", { OWNER_TELEGRAM_ID: "123", DB: database({ first: { role: "admin" } }) }), true);
  assert.equal(await isAdmin("789", { OWNER_TELEGRAM_ID: "123", DB: database() }), false);
});
