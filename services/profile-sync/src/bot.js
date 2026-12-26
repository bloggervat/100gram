const ROLE_LABELS = {
  sponsor: "Спонсор",
  donater: "Донатер",
  tester: "Тестировщик",
  admin: "Администратор"
};
const PURCHASE_ROLES = new Set(["sponsor", "donater"]);
const MANUAL_ROLES = new Set(["sponsor", "donater", "tester", "admin"]);

function now() { return Math.floor(Date.now() / 1000); }
async function rateLimit(env, key, limit) {
  const windowStart = Math.floor(now() / 60) * 60;
  const row = await env.DB.prepare(
    "INSERT INTO rate_limits (rate_key, window_start, count) VALUES (?, ?, 1) " +
    "ON CONFLICT(rate_key) DO UPDATE SET count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END, window_start = excluded.window_start RETURNING count"
  ).bind(key, windowStart).first();
  return Number(row?.count ?? limit + 1) <= limit;
}
function validId(value) { return /^\d{1,19}$/.test(String(value ?? "")) && String(value) !== "0"; }
async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
function randomPayload() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return "100g_" + Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
}
async function telegram(env, method, body) {
  const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.description || "Telegram API error");
  return result.result;
}
async function setRussianCommands(env) {
  await telegram(env, "setMyCommands", {
    scope: { type: "default" },
    language_code: "ru",
    commands: [
      { command: "start", description: "Начать работу с 100gram" },
      { command: "id", description: "Показать мой Telegram ID" },
      { command: "buy", description: "Поддержать проект и купить роль" },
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
async function isBanned(id, env) {
  const row = await env.DB.prepare("SELECT telegram_id FROM bans WHERE telegram_id = ?").bind(String(id)).first();
  return Boolean(row);
}
export async function getRoles(id, env) {
  const result = await env.DB.prepare(
    "SELECT role, granted_at, expires_at, source FROM user_roles WHERE telegram_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY granted_at"
  ).bind(String(id), now()).all();
  return (result.results || []).map(row => ({
    id: row.role,
    title: ROLE_LABELS[row.role] || row.role,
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
async function setting(env, key, fallback = "0") {
  const row = await env.DB.prepare("SELECT setting_value FROM bot_settings WHERE setting_key = ?").bind(key).first();
  return row?.setting_value ?? fallback;
}
async function rolePrices(env) {
  return {
    sponsor: Number(await setting(env, "price_sponsor")),
    donater: Number(await setting(env, "price_donater")),
    enabled: (await setting(env, "sales_enabled")) === "1"
  };
}
async function showRoles(env, chatId, telegramId) {
  const roles = await getRoles(telegramId, env);
  await send(env, chatId, roles.length
    ? "Твои роли в 100gram:\n" + roles.map(role => "• " + role.title).join("\n")
    : "У тебя пока нет дополнительных ролей. Посмотреть доступные роли: /buy");
}
async function showBuy(env, chatId, telegramId) {
  if (await isBanned(telegramId, env)) return send(env, chatId, "Доступ к 100gram приостановлен. Покупки недоступны.");
  const prices = await rolePrices(env);
  if (!prices.enabled) return send(env, chatId, "Продажа ролей пока отключена. Загляни позже!");
  const rows = [];
  if (prices.sponsor > 0) rows.push([{ text: "⭐ Спонсор — " + prices.sponsor + " Stars", callback_data: "buy:sponsor" }]);
  if (prices.donater > 0) rows.push([{ text: "💎 Донатер — " + prices.donater + " Stars", callback_data: "buy:donater" }]);
  if (!rows.length) return send(env, chatId, "Роли пока не выставлены на продажу.");
  await send(env, chatId, "Поддержи разработку 100gram и получи декоративную роль. Оплата проходит через Telegram Stars.", { inline_keyboard: rows });
}
async function createInvoice(env, chatId, telegramId, role) {
  if (!PURCHASE_ROLES.has(role)) return;
  if (await isBanned(telegramId, env)) return send(env, chatId, "Доступ к 100gram приостановлен.");
  if (!(await rateLimit(env, "invoice:" + telegramId, 3))) return send(env, chatId, "Слишком много запросов на покупку. Подожди минуту.");
  const prices = await rolePrices(env);
  if (!prices.enabled) return send(env, chatId, "Продажа ролей сейчас отключена.");
  const amount = prices[role];
  if (!Number.isInteger(amount) || amount < 1 || amount > 100000) return send(env, chatId, "Эта роль пока недоступна для покупки.");
  const payload = randomPayload();
  await env.DB.prepare(
    "INSERT INTO purchases (invoice_payload, telegram_id, role, stars, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)"
  ).bind(payload, String(telegramId), role, amount, now()).run();
  try {
    await telegram(env, "sendInvoice", {
      chat_id: chatId,
      title: "Роль «" + ROLE_LABELS[role] + "»",
      description: "Цифровая роль поддержки проекта 100gram. Выдаётся бессрочно.",
      payload,
      provider_token: "",
      currency: "XTR",
      prices: [{ label: ROLE_LABELS[role], amount }]
    });
  } catch (error) {
    await env.DB.prepare("UPDATE purchases SET status = 'failed' WHERE invoice_payload = ? AND status = 'pending'").bind(payload).run();
    await send(env, chatId, "Не удалось создать счёт. Попробуй позже. (" + error.message.slice(0, 120) + ")");
  }
}
async function adminPanel(env, chatId, userId) {
  if (!(await isAdmin(userId, env))) return send(env, chatId, "Нет доступа к панели администратора.");
  await send(env, chatId, "🛠 Панель управления 100gram\n\nВыбери раздел. Для изменения ролей и модерации используй команды из справки.", {
    inline_keyboard: [
      [{ text: "📊 Статистика", callback_data: "admin:stats" }, { text: "💰 Цены и продажи", callback_data: "admin:prices" }],
      [{ text: "👤 Мои роли", callback_data: "admin:roles" }, { text: "📖 Команды", callback_data: "admin:help" }]
    ]
  });
}
async function adminStats(env, chatId) {
  const queries = await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM profiles").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?").bind(now()).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM bans").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM purchases WHERE status = 'paid'").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM user_roles WHERE role = 'sponsor'").first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM user_roles WHERE role = 'donater'").first()
  ]);
  await send(env, chatId,
    "📊 Статистика 100gram\n" +
    "Профилей: " + Number(queries[0]?.n || 0) + "\n" +
    "Активных сессий: " + Number(queries[1]?.n || 0) + "\n" +
    "Заблокировано: " + Number(queries[2]?.n || 0) + "\n" +
    "Оплаченных заказов: " + Number(queries[3]?.n || 0) + "\n" +
    "Спонсоров: " + Number(queries[4]?.n || 0) + "\n" +
    "Донатеров: " + Number(queries[5]?.n || 0));
}
async function adminPrices(env, chatId) {
  const prices = await rolePrices(env);
  await send(env, chatId,
    "💰 Настройки продаж\n" +
    "Спонсор: " + (prices.sponsor > 0 ? prices.sponsor + " Stars" : "не выставлен") + "\n" +
    "Донатер: " + (prices.donater > 0 ? prices.donater + " Stars" : "не выставлен") + "\n" +
    "Продажи: " + (prices.enabled ? "включены" : "выключены") + "\n\n" +
    "Команды:\n/setprice sponsor 100\n/setprice donater 250\n/sales on\n/sales off\n\n" +
    "Цены по умолчанию не заданы — установи свои.");
}
async function adminCommand(env, chatId, adminId, text) {
  const parts = text.trim().split(/\s+/);
  const command = parts[0].split("@")[0].toLowerCase();
  if (command === "/admin") return adminPanel(env, chatId, adminId);
  if (!(await isAdmin(adminId, env))) return send(env, chatId, "Эта команда доступна только администраторам.");
  if (command === "/stats") return adminStats(env, chatId);
  if (command === "/setprice") {
    const role = parts[1];
    const amount = Number(parts[2]);
    if (!PURCHASE_ROLES.has(role) || !Number.isInteger(amount) || amount < 1 || amount > 100000) {
      return send(env, chatId, "Формат: /setprice sponsor 100\nИли: /setprice donater 250\nЦена указывается в Telegram Stars.");
    }
    await env.DB.prepare("INSERT INTO bot_settings (setting_key, setting_value) VALUES (?, ?) ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value")
      .bind("price_" + role, String(amount)).run();
    await audit(env, adminId, "set_price", null, role + "=" + amount);
    return send(env, chatId, "Цена роли «" + ROLE_LABELS[role] + "» установлена: " + amount + " Stars.");
  }
  if (command === "/sales") {
    const value = parts[1];
    if (!["on", "off"].includes(value)) return send(env, chatId, "Формат: /sales on или /sales off");
    await env.DB.prepare("INSERT INTO bot_settings (setting_key, setting_value) VALUES ('sales_enabled', ?) ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value")
      .bind(value === "on" ? "1" : "0").run();
    await audit(env, adminId, "sales_toggle", null, value);
    return send(env, chatId, value === "on" ? "Продажи включены." : "Продажи выключены.");
  }
  if (command === "/grant" || command === "/revoke") {
    const target = parts[1], role = parts[2];
    if (!validId(target) || !MANUAL_ROLES.has(role)) return send(env, chatId, "Формат: /" + command.slice(1) + " TELEGRAM_ID sponsor|donater|tester|admin");
    if (role === "admin" && String(env.OWNER_TELEGRAM_ID) !== String(adminId)) return send(env, chatId, "Только владелец может назначать и снимать администраторов.");
    if (command === "/grant") {
      await env.DB.prepare("INSERT INTO user_roles (telegram_id, role, granted_by, source, granted_at, expires_at) VALUES (?, ?, ?, 'admin', ?, NULL) ON CONFLICT(telegram_id, role) DO UPDATE SET granted_by = excluded.granted_by, source = 'admin', granted_at = excluded.granted_at, expires_at = NULL")
        .bind(target, role, String(adminId), now()).run();
    } else {
      await env.DB.prepare("DELETE FROM user_roles WHERE telegram_id = ? AND role = ?").bind(target, role).run();
    }
    await audit(env, adminId, command.slice(1) + "_role", target, role);
    return send(env, chatId, (command === "/grant" ? "Выдана роль " : "Снята роль ") + "«" + ROLE_LABELS[role] + "» для ID " + target + ".");
  }
  if (command === "/ban") {
    const target = parts[1];
    if (!validId(target)) return send(env, chatId, "Формат: /ban TELEGRAM_ID причина");
    if (target === String(env.OWNER_TELEGRAM_ID)) return send(env, chatId, "Нельзя заблокировать владельца проекта.");
    if (target !== String(adminId) && await isAdmin(target, env) && String(env.OWNER_TELEGRAM_ID) !== String(adminId)) {
      return send(env, chatId, "Только владелец может блокировать администратора.");
    }
    const reason = parts.slice(2).join(" ").slice(0, 300) || "Причина не указана";
    await env.DB.batch([
      env.DB.prepare("INSERT INTO bans (telegram_id, reason, banned_by, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(telegram_id) DO UPDATE SET reason = excluded.reason, banned_by = excluded.banned_by, created_at = excluded.created_at").bind(target, reason, String(adminId), now()),
      env.DB.prepare("DELETE FROM sessions WHERE telegram_id = ?").bind(target)
    ]);
    await audit(env, adminId, "ban", target, reason);
    return send(env, chatId, "Пользователь " + target + " заблокирован. Его сессии отозваны.");
  }
  if (command === "/unban") {
    const target = parts[1];
    if (!validId(target)) return send(env, chatId, "Формат: /unban TELEGRAM_ID");
    await env.DB.prepare("DELETE FROM bans WHERE telegram_id = ?").bind(target).run();
    await audit(env, adminId, "unban", target);
    return send(env, chatId, "Блокировка пользователя " + target + " снята. Для доступа потребуется подключиться заново.");
  }
  if (command === "/user") {
    const target = parts[1];
    if (!validId(target)) return send(env, chatId, "Формат: /user TELEGRAM_ID");
    const [roles, ban, profile, purchases] = await Promise.all([
      getRoles(target, env),
      env.DB.prepare("SELECT reason, created_at FROM bans WHERE telegram_id = ?").bind(target).first(),
      env.DB.prepare("SELECT updated_at FROM profiles WHERE telegram_id = ?").bind(target).first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM purchases WHERE telegram_id = ? AND status = 'paid'").bind(target).first()
    ]);
    return send(env, chatId,
      "👤 Пользователь " + target + "\nСтатус: " + (ban ? "заблокирован" : "активен") +
      (ban ? "\nПричина: " + ban.reason : "") +
      "\nРоли: " + (roles.length ? roles.map(role => role.title).join(", ") : "нет") +
      "\nПрофиль: " + (profile ? new Date(Number(profile.updated_at) * 1000).toISOString() : "не опубликован") +
      "\nОплаченных заказов: " + Number(purchases?.n || 0));
  }
  if (command === "/roles") return showRoles(env, chatId, adminId);
  if (command === "/help") return send(env, chatId, "Команды администратора:\n/admin — панель\n/stats — статистика\n/user ID — карточка пользователя\n/grant ID ROLE — выдать роль\n/revoke ID ROLE — снять роль\n/ban ID причина — блокировка\n/unban ID — разблокировка\n/setprice sponsor|donater STARS — цена\n/sales on|off — продажи");
  return send(env, chatId, "Неизвестная команда. Напиши /help.");
}
async function handlePreCheckout(query, env) {
  const purchase = await env.DB.prepare("SELECT telegram_id, role, stars, status FROM purchases WHERE invoice_payload = ?").bind(query.invoice_payload).first();
  const valid = purchase && purchase.status === "pending" &&
    Number(purchase.created_at || 0) > now() - 1800 &&
    String(purchase.telegram_id) === String(query.from.id) &&
    query.currency === "XTR" && Number(query.total_amount) === Number(purchase.stars) &&
    !(await isBanned(query.from.id, env));
  await telegram(env, "answerPreCheckoutQuery", valid
    ? { pre_checkout_query_id: query.id, ok: true }
    : { pre_checkout_query_id: query.id, ok: false, error_message: "Счёт недействителен или доступ к 100gram ограничен." });
}
async function handleSuccessfulPayment(message, env) {
  const payment = message.successful_payment;
  const purchase = await env.DB.prepare("SELECT telegram_id, role, stars, status FROM purchases WHERE invoice_payload = ?").bind(payment.invoice_payload).first();
  if (!purchase || String(purchase.telegram_id) !== String(message.from.id) ||
      payment.currency !== "XTR" || Number(payment.total_amount) !== Number(purchase.stars)) {
    console.error("Unmatched Telegram Stars payment", payment.telegram_payment_charge_id);
    return;
  }
  const banned = await isBanned(message.from.id, env);
  await env.DB.batch([
    env.DB.prepare("UPDATE purchases SET status = 'paid', paid_at = ?, charge_id = ? WHERE invoice_payload = ? AND status = 'pending' AND charge_id IS NULL")
      .bind(now(), payment.telegram_payment_charge_id, payment.invoice_payload),
    ...(banned ? [] : [env.DB.prepare(
      "INSERT INTO user_roles (telegram_id, role, granted_by, source, granted_at, expires_at) SELECT ?, ?, 'telegram-stars', 'stars', ?, NULL WHERE EXISTS (SELECT 1 FROM purchases WHERE invoice_payload = ? AND status = 'paid' AND charge_id = ?) ON CONFLICT(telegram_id, role) DO UPDATE SET source = 'stars', granted_at = excluded.granted_at, expires_at = NULL"
    ).bind(String(message.from.id), purchase.role, now(), payment.invoice_payload, payment.telegram_payment_charge_id)])
  ]);
  if (banned) {
    try {
      await telegram(env, "refundStarPayment", { user_id: message.from.id, telegram_payment_charge_id: payment.telegram_payment_charge_id });
    } catch (error) { console.error("Automatic Stars refund failed:", error.message); }
    return send(env, message.chat.id, "Платёж получен, но доступ к 100gram ограничен. Запрос на возврат Stars отправлен.");
  }
  await audit(env, "telegram-stars", "purchase_paid", message.from.id, purchase.role + ":" + purchase.stars);
  await send(env, message.chat.id, "Оплата прошла! Роль «" + ROLE_LABELS[purchase.role] + "» выдана бессрочно. Спасибо за поддержку 100gram ❤️");
}
async function handleCallback(query, env) {
  const data = String(query.data || "");
  if (data.startsWith("admin:")) {
    if (!(await isAdmin(query.from.id, env))) {
      await telegram(env, "answerCallbackQuery", { callback_query_id: query.id, text: "Нет доступа", show_alert: true });
      return;
    }
    await telegram(env, "answerCallbackQuery", { callback_query_id: query.id });
    if (data === "admin:stats") return adminStats(env, query.message.chat.id);
    if (data === "admin:prices") return adminPrices(env, query.message.chat.id);
    if (data === "admin:roles") return showRoles(env, query.message.chat.id, query.from.id);
    if (data === "admin:help") return adminCommand(env, query.message.chat.id, query.from.id, "/help");
    return;
  }
  if (data.startsWith("buy:")) {
    await telegram(env, "answerCallbackQuery", { callback_query_id: query.id });
    return createInvoice(env, query.message.chat.id, query.from.id, data.slice(4));
  }
  await telegram(env, "answerCallbackQuery", { callback_query_id: query.id, text: "Кнопка устарела." });
}
export async function handleTelegramUpdate(update, env) {
  if (update.pre_checkout_query) return handlePreCheckout(update.pre_checkout_query, env);
  if (update.callback_query) return handleCallback(update.callback_query, env);
  const message = update.message;
  if (!message?.from || message.from.is_bot || message.chat?.type !== "private") return;
  const telegramId = String(message.from.id);
  if (!validId(telegramId)) return;
  if (message.successful_payment) return handleSuccessfulPayment(message, env);
  const text = String(message.text || "").trim();
  const start = text.match(/^\/start(?:@\w+)?(?:\s+link_([A-Za-z0-9_-]{24,64}))?$/);
  if (start?.[1]) {
    if (await isBanned(telegramId, env)) return send(env, message.chat.id, "Доступ к 100gram приостановлен. Обратись к администратору.");
    try { await setRussianCommands(env); } catch (error) { console.error("setMyCommands failed:", error.message); }
    const result = await env.DB.prepare("UPDATE link_codes SET linked_telegram_id = ? WHERE code_hash = ? AND linked_telegram_id IS NULL AND consumed_at IS NULL AND expires_at > ?")
      .bind(telegramId, await sha256(start[1]), now()).run();
    return send(env, message.chat.id, Number(result.meta?.changes ?? 0) === 1
      ? "Аккаунт успешно привязан! Вернись в 100gram — подключение завершится автоматически."
      : "Ссылка недействительна, устарела или уже использована. Начни подключение заново в 100gram.");
  }
  if (/^\/id(?:@\w+)?$/.test(text)) return send(env, message.chat.id, "Твой Telegram ID: " + telegramId);
  if (/^\/(?:start|help)(?:@\w+)?$/.test(text)) {

    if (/^\/start(?:@\w+)?$/.test(text)) {
      try { await setRussianCommands(env); } catch (error) { console.error("setMyCommands failed:", error.message); }
    }
    return send(env, message.chat.id,
      "100gram — синхронизация профиля и поддержка проекта\n\n" +
      "/id — показать Telegram ID\n" +
      "/buy — купить роль Спонсор или Донатер\n" +
      "/roles — мои роли\n" +
      "/help — помощь\n\n" +
      "В синхронизацию попадают только декоративные поля профиля. Номер телефона, сообщения и Telegram-сессия не загружаются.");
  }
  if (/^\/buy(?:@\w+)?$/.test(text)) return showBuy(env, message.chat.id, telegramId);
  if (/^\/roles(?:@\w+)?$/.test(text)) return showRoles(env, message.chat.id, telegramId);
  if (/^\/admin(?:@\w+)?$/.test(text)) return adminPanel(env, message.chat.id, telegramId);
  if (/^\/(?:stats|setprice|sales|grant|revoke|ban|unban|user)(?:@\w+)?(?:\s|$)/.test(text)) {
    return adminCommand(env, message.chat.id, telegramId, text);
  }
  if (/^\/help(?:@\w+)?$/.test(text)) return send(env, message.chat.id, "Команды: /id, /buy, /roles, /help. Администраторам: /admin.");
}
export { isBanned, isAdmin };
