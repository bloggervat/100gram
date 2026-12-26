const ROLE_LABELS = {
  sponsor: "Спонсор",
  donater: "Донатер",
  tester: "Тестер",
  admin: "Администратор"
};
const MANUAL_ROLES = new Set(["sponsor", "donater", "tester", "admin"]);
function now() { return Math.floor(Date.now() / 1000); }
function validId(value) { return /^\d{1,19}$/.test(String(value ?? "")) && String(value) !== "0"; }
async function telegram(env, method, body) {
  const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.description || "Telegram API error");
  return result.result;
}
async function setRussianCommands(env) {
  await telegram(env, "setMyCommands", {
    scope: { type: "default" }, language_code: "ru",
    commands: [
      { command: "start", description: "Начать работу с 100gram" },
      { command: "id", description: "Показать мой Telegram ID" },
      { command: "donate", description: "Поддержать разработку 100gram" },
      { command: "roles", description: "Посмотреть мои роли" },
      { command: "help", description: "Помощь и список команд" }
    ]
  });
}
async function send(env, chatId, text, replyMarkup) {
  const body = { chat_id: chatId, text, disable_web_page_preview: true };
  if (replyMarkup) body.reply_markup = replyMarkup;
  return telegram(env, "sendMessage", body);
}
export async function getRoles(id, env) {
  const result = await env.DB.prepare(
    "SELECT role, granted_at, expires_at, source FROM user_roles WHERE telegram_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY granted_at"
  ).bind(String(id), now()).all();
  return (result.results || []).map(row => ({
    id: row.role, title: ROLE_LABELS[row.role] || row.role,
    grantedAt: Number(row.granted_at),
    expiresAt: row.expires_at == null ? null : Number(row.expires_at),
    source: row.source
  }));
}
async function isAdmin(id, env) {
  const configured = [String(env.OWNER_TELEGRAM_ID || ""), ...String(env.ADMIN_TELEGRAM_IDS || "").split(",")]
    .map(value => value.trim()).filter(Boolean);
  if (configured.includes(String(id))) return true;
  const row = await env.DB.prepare(
    "SELECT role FROM user_roles WHERE telegram_id = ? AND role = 'admin' AND (expires_at IS NULL OR expires_at > ?)"
  ).bind(String(id), now()).first();
  return Boolean(row);
}
async function audit(env, adminId, action, targetId = null, details = "") {
  await env.DB.prepare(
    "INSERT INTO admin_audit (admin_id, action, target_id, details, created_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(String(adminId), action, targetId == null ? null : String(targetId), String(details).slice(0, 500), now()).run();
}
async function showRoles(env, chatId, telegramId) {
  const roles = await getRoles(telegramId, env);
  await send(env, chatId, roles.length
    ? "Твои роли в 100gram:\n" + roles.map(role => "• " + role.title).join("\n")
    : "У тебя пока нет дополнительных ролей.");
}
async function adminStats(env, chatId) {
  const [profiles, sessions, sponsors, donaters, testers] = await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM profiles").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?").bind(now()).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM user_roles WHERE role = 'sponsor'").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM user_roles WHERE role = 'donater'").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM user_roles WHERE role = 'tester'").first()
  ]);
  await send(env, chatId, "📊 Статистика 100gram\nПрофилей: " + Number(profiles?.n || 0) +
    "\nАктивных сессий: " + Number(sessions?.n || 0) +
    "\nСпонсоров: " + Number(sponsors?.n || 0) +
    "\nДонатеров: " + Number(donaters?.n || 0) +
    "\nТестеров: " + Number(testers?.n || 0));
}
async function adminPanel(env, chatId, userId) {
  if (!(await isAdmin(userId, env))) return send(env, chatId, "Нет доступа к панели администратора.");
  return send(env, chatId, "🛠 Панель управления 100gram\n\nВыдавай и снимай роли командами. Донатер подтверждается вручную после получения доната.", {
    inline_keyboard: [
      [{ text: "📊 Статистика", callback_data: "admin:stats" }, { text: "👤 Мои роли", callback_data: "admin:roles" }],
      [{ text: "📖 Команды", callback_data: "admin:help" }]
    ]
  });
}
async function adminCommand(env, chatId, adminId, text) {
  const parts = text.trim().split(/\s+/);
  const command = parts[0].split("@")[0].toLowerCase();
  if (command === "/admin") return adminPanel(env, chatId, adminId);
  if (!(await isAdmin(adminId, env))) return send(env, chatId, "Эта команда доступна только администраторам.");
  if (command === "/stats") return adminStats(env, chatId);
  if (command === "/grant" || command === "/revoke") {
    const target = parts[1], role = parts[2];
    if (!validId(target) || !MANUAL_ROLES.has(role)) {
      return send(env, chatId, "Формат: /grant TELEGRAM_ID donater|sponsor|tester|admin\nИли: /revoke TELEGRAM_ID donater|sponsor|tester|admin");
    }
    if (role === "admin" && String(env.OWNER_TELEGRAM_ID) !== String(adminId)) {
      return send(env, chatId, "Только владелец может назначать и снимать администраторов.");
    }
    if (command === "/grant") {
      await env.DB.prepare(
        "INSERT INTO user_roles (telegram_id, role, granted_by, source, granted_at, expires_at) VALUES (?, ?, ?, 'admin', ?, NULL) ON CONFLICT(telegram_id, role) DO UPDATE SET granted_by = excluded.granted_by, source = 'admin', granted_at = excluded.granted_at, expires_at = NULL"
      ).bind(target, role, String(adminId), now()).run();
    } else {
      await env.DB.prepare("DELETE FROM user_roles WHERE telegram_id = ? AND role = ?").bind(target, role).run();
    }
    await audit(env, adminId, command.slice(1) + "_role", target, role);
    return send(env, chatId, (command === "/grant" ? "✅ Выдана роль " : "Роль снята: ") + "«" + ROLE_LABELS[role] + "»\nПользователь: " + target);
  }
  if (command === "/user") {
    const target = parts[1];
    if (!validId(target)) return send(env, chatId, "Формат: /user TELEGRAM_ID");
    const [roles, profile] = await Promise.all([
      getRoles(target, env),
      env.DB.prepare("SELECT updated_at FROM profiles WHERE telegram_id = ?").bind(target).first()
    ]);
    return send(env, chatId, "👤 Пользователь " + target + "\nРоли: " +
      (roles.length ? roles.map(role => role.title).join(", ") : "нет") +
      "\nПрофиль: " + (profile ? new Date(Number(profile.updated_at) * 1000).toISOString() : "не опубликован"));
  }
  if (command === "/roles") return showRoles(env, chatId, adminId);
  if (command === "/help") return send(env, chatId,
    "Команды администратора:\n/admin — панель\n/stats — статистика\n/user ID — карточка пользователя\n" +
    "/grant ID donater|sponsor|tester|admin — выдать роль\n/revoke ID ROLE — снять роль\n" +
    "Донатер выдаётся вручную после того, как владелец подтвердит получение доната.");
  return send(env, chatId, "Неизвестная команда. Напиши /help.");
}
async function handleCallback(query, env) {
  const data = String(query.data || "");
  if (!(await isAdmin(query.from.id, env))) {
    await telegram(env, "answerCallbackQuery", { callback_query_id: query.id, text: "Нет доступа", show_alert: true });
    return;
  }
  await telegram(env, "answerCallbackQuery", { callback_query_id: query.id });
  if (data === "admin:stats") return adminStats(env, query.message.chat.id);
  if (data === "admin:roles") return showRoles(env, query.message.chat.id, query.from.id);
  if (data === "admin:help") return adminCommand(env, query.message.chat.id, query.from.id, "/help");
}
export async function handleTelegramUpdate(update, env) {
  if (update.callback_query) return handleCallback(update.callback_query, env);
  const message = update.message;
  if (!message?.from || message.from.is_bot || message.chat?.type !== "private") return;
  const telegramId = String(message.from.id);
  if (!validId(telegramId)) return;
  const text = String(message.text || "").trim();
  const start = text.match(/^\/start(?:@\w+)?(?:\s+link_([A-Za-z0-9_-]{24,64}))?$/);
  if (start?.[1]) {
    try { await setRussianCommands(env); } catch (error) { console.error("setMyCommands failed:", error.message); }
    const result = await env.DB.prepare("UPDATE link_codes SET linked_telegram_id = ? WHERE code_hash = ? AND linked_telegram_id IS NULL AND consumed_at IS NULL AND expires_at > ?")
      .bind(telegramId, await sha256(start[1]), now()).run();
    return send(env, message.chat.id, Number(result.meta?.changes ?? 0) === 1
      ? "Аккаунт успешно привязан! Вернись в 100gram — подключение завершится автоматически."
      : "Ссылка недействительна, устарела или уже использована. Начни подключение заново в 100gram.");
  }
  if (/^\/(?:start|help)(?:@\w+)?$/.test(text)) {
    if (/^\/start(?:@\w+)?$/.test(text)) {
      try { await setRussianCommands(env); } catch (error) { console.error("setMyCommands failed:", error.message); }
    }
    return send(env, message.chat.id,
      "100gram — синхронизация профиля и поддержка проекта\n\n" +
      "/id — показать мой Telegram ID\n/donate — поддержать разработку\n/roles — мои роли\n/help — помощь\n\n" +
      "После доната напиши владельцу проекта: роль «Донатер» выдаётся вручную после подтверждения.");
  }
  if (/^\/id(?:@\w+)?$/.test(text)) return send(env, message.chat.id, "Твой Telegram ID: " + telegramId);
  if (/^\/donate(?:@\w+)?$/.test(text)) return send(env, message.chat.id, "Поддержать 100gram: https://bloggervat.fun/donate\nПосле доната владелец вручную подтвердит его и выдаст роль «Донатер».");
  if (/^\/roles(?:@\w+)?$/.test(text)) return showRoles(env, message.chat.id, telegramId);
  if (/^\/admin(?:@\w+)?$/.test(text)) return adminPanel(env, message.chat.id, telegramId);
  if (/^\/(?:stats|grant|revoke|user)(?:@\w+)?(?:\s|$)/.test(text)) {
    return adminCommand(env, message.chat.id, telegramId, text);
  }
  if (/^\/help(?:@\w+)?$/.test(text)) return send(env, message.chat.id, "Команды: /id, /donate, /roles, /help. Администраторам: /admin.");
}
export { isAdmin };
