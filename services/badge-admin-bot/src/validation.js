export function numericId(value) {
  const id = String(value ?? '').trim();
  if (!/^\d{1,19}$/.test(id) || id === '0' || BigInt(id) > 9223372036854775807n) {
    throw new Error('Telegram IDs must be positive decimal integers');
  }
  return id;
}

export function parseCommand(text = '') {
  const match = text.trim().match(/^\/(\w+)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/);
  return match ? { command: match[1].toLowerCase(), args: (match[2] || '').trim() } : null;
}

export function parseChange(changeText, maxBytes = 3500) {
  if (Buffer.byteLength(changeText, 'utf8') > maxBytes) throw new Error(`JSON is too large (limit ${maxBytes} bytes)`);
  let request;
  try { request = JSON.parse(changeText); } catch { throw new Error('Send valid JSON copied from the badge editor.'); }
  if (!request || Array.isArray(request) || typeof request !== 'object') throw new Error('Expected a JSON object.');
  const peerId = numericId(request.peerId);
  if (!request.change && !request.changes) throw new Error('JSON must include change or changes.');
  return { request, peerId };
}
