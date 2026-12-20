import { createPrivateKey, sign as cryptoSign, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { numericId, parseCommand, parseChange } from './validation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = process.env.DATA_FILE || path.resolve(__dirname, '../data/admins.json');
const BOT_TOKEN = required('BOT_TOKEN');
const OWNER_ID = numericId(process.env.OWNER_TELEGRAM_ID || '2013284980');
const GH_APP_ID = required('GITHUB_APP_ID');
const GH_INSTALLATION_ID = required('GITHUB_INSTALLATION_ID');
const GH_PRIVATE_KEY = required('GITHUB_APP_PRIVATE_KEY').replace(/\\n/g, '\n');
const GH_OWNER = process.env.GITHUB_REPOSITORY_OWNER || 'bloggervat';
const GH_REPO = process.env.GITHUB_REPOSITORY_NAME || '100gram';
const WORKFLOW = process.env.GITHUB_WORKFLOW_FILE || 'admin-badge-registry.yml';
const API = 'https://api.telegram.org/bot' + BOT_TOKEN;
const MAX_JSON_BYTES = 3500;
let admins;
let offset = 0;
let stopping = false;

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

async function loadAdmins() {
  await mkdir(path.dirname(DATA_FILE), { recursive: true });
  try {
    const data = JSON.parse(await readFile(DATA_FILE, 'utf8'));
    const ids = Array.isArray(data.adminIds) ? data.adminIds.map(numericId) : [];
    return new Set([OWNER_ID, ...ids]);
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`Cannot read ${DATA_FILE}: ${error.message}`);
    return new Set([OWNER_ID]);
  }
}

async function saveAdmins() {
  const temp = `${DATA_FILE}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(temp, JSON.stringify({ adminIds: [...admins].sort((a, b) => BigInt(a) < BigInt(b) ? -1 : 1) }, null, 2) + '\n', { mode: 0o600 });
  await rename(temp, DATA_FILE);
}

async function telegram(method, body) {
  const response = await fetch(`${API}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(`Telegram ${method} failed: ${result.description || response.status}`);
  return result.result;
}

async function send(chatId, text) {
  return telegram('sendMessage', { chat_id: chatId, text, disable_web_page_preview: true });
}

function getChatId(message) {
  return String(message.chat.id);
}

async function githubInstallationToken() {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iat: now - 30, exp: now + 8 * 60, iss: GH_APP_ID })).toString('base64url');
  const input = `${header}.${payload}`;
  const jwt = `${input}.${cryptoSign('RSA-SHA256', Buffer.from(input), createPrivateKey(GH_PRIVATE_KEY)).toString('base64url')}`;
  const response = await fetch(`https://api.github.com/app/installations/${GH_INSTALLATION_ID}/access_tokens`, {
    method: 'POST',
    headers: { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': '100gram-badge-admin-bot' }
  });
  const data = await response.json();
  if (!response.ok || !data.token) throw new Error(`Could not get GitHub App installation token: ${data.message || response.status}`);
  return data.token;
}

async function submitChange(changeText) {
  const { request, peerId } = parseChange(changeText, MAX_JSON_BYTES);
  const token = await githubInstallationToken();
  const response = await fetch(`https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': '100gram-badge-admin-bot', 'content-type': 'application/json' },
    body: JSON.stringify({ ref: 'main', inputs: { registry_change: JSON.stringify(request) } })
  });
  if (response.status !== 204) {
    const data = await response.json().catch(() => ({}));
    throw new Error(`GitHub rejected the update (${response.status}): ${data.message || 'check GitHub App permissions'}`);
  }
  return peerId;
}

async function handleMessage(message) {
  if (!message?.from || message.from.is_bot || !message.chat || message.chat.type !== 'private') return;
  const chatId = getChatId(message);
  const senderId = String(message.from.id);
  const parsed = parseCommand(message.text);
  if (!parsed) return;

  if (parsed.command === 'start' || parsed.command === 'help') {
    return send(chatId, '100gram Badge Admin\n\nSend the JSON copied from the badge editor to publish an update.\n\n/id — show your Telegram ID\nOwner commands:\n/allow <Telegram ID> — grant admin access\n/deny <Telegram ID> — revoke admin access\n/admins — list admins\n\nAccess is checked against the real Telegram sender ID. Use this bot only in a private chat.');
  }

  if (parsed.command === 'id') return send(chatId, `Your Telegram ID: ${senderId}`);

  if (!admins.has(senderId)) return send(chatId, 'Access denied. Ask the bot owner to grant you access.');

  if (parsed.command === 'admins') return send(chatId, `Admin Telegram IDs:\n${[...admins].sort().join('\n')}`);

  if (parsed.command === 'allow' || parsed.command === 'deny') {
    if (senderId !== OWNER_ID) return send(chatId, 'Only the configured owner can grant or revoke access.');
    let id;
    try { id = numericId(parsed.args); } catch { return send(chatId, `Usage: /${parsed.command} <Telegram ID>`); }
    if (id === OWNER_ID) return send(chatId, 'The owner access cannot be changed.');
    if (parsed.command === 'allow') admins.add(id);
    else admins.delete(id);
    await saveAdmins();
    return send(chatId, parsed.command === 'allow' ? `Granted badge-admin access to ${id}.` : `Revoked badge-admin access from ${id}.`);
  }

  if (parsed.command === 'change') {
    if (!parsed.args) return send(chatId, 'Send /change followed by the JSON from the badge editor.');
    try {
      const peerId = await submitChange(parsed.args);
      return send(chatId, `Update for Telegram ID ${peerId} was sent to GitHub Actions. It will appear after the signed registry is published.`);
    } catch (error) {
      console.error(`Update rejected for Telegram actor ${senderId}:`, error.message);
      return send(chatId, `Could not submit update: ${error.message}`);
    }
  }
  return send(chatId, 'Unknown command. Send /help for instructions.');
}

async function poll() {
  while (!stopping) {
    try {
      const updates = await telegram('getUpdates', { offset, timeout: 40, allowed_updates: ['message'] });
      for (const update of updates) {
        offset = update.update_id + 1;
        try { await handleMessage(update.message); }
        catch (error) { console.error('Could not handle Telegram update:', error.message); }
      }
    } catch (error) {
      console.error('Telegram polling failed:', error.message);
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  }
}

process.once('SIGINT', () => { stopping = true; });
process.once('SIGTERM', () => { stopping = true; });

admins = await loadAdmins();
console.log(`Badge admin bot starting; ${admins.size} authorized Telegram account(s).`);
await poll();
