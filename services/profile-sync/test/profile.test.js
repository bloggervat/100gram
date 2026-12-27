import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

test("public role rows exclude private grant metadata, even without cosmetics", async () => {
  const DB = { prepare(sql) {
    return { bind(id) {
      assert.equal(id, "42");
      if (sql.includes("FROM profiles")) return { first: async () => null };
      assert.match(sql, /FROM user_roles/);
      return { all: async () => ({ results: [
        { role: "tester", granted_at: 100, source: "internal" },
        { role: "admin", granted_at: 101, source: "internal" }
      ] }) };
    } };
  } };
  const result = await worker.fetch(new Request("https://example.org/v1/profiles/42"), { DB });
  assert.deepEqual(await result.json(), { ok: true, telegramId: "42", version: 0, profile: null,
    roles: [{ id: "tester" }, { id: "admin" }] });
});

test("profile writes require an authenticated account", async () => {
  for (const path of ["profile/me", "profiles/42"]) {
    const request = new Request("https://example.org/v1/" + path, { method: "PUT", body: "{}" });
    assert.equal((await worker.fetch(request, {})).status, 401);
  }
});
