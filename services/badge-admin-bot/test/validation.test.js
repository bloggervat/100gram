import test from 'node:test';
import assert from 'node:assert/strict';
import { numericId, parseCommand, parseChange } from '../src/validation.js';

test('accepts Telegram IDs and rejects malformed or overflowing IDs', () => {
  assert.equal(numericId('2013284980'), '2013284980');
  assert.throws(() => numericId('0'));
  assert.throws(() => numericId('1e3'));
  assert.throws(() => numericId('9223372036854775808'));
});

test('parses bot commands including mentions', () => {
  assert.deepEqual(parseCommand('/allow@badge_bot 12345'), { command: 'allow', args: '12345' });
  assert.deepEqual(parseCommand('/id'), { command: 'id', args: '' });
  assert.deepEqual(parseCommand('/change {"peerId":"42","change":{"label":"x"}}'), {
    command: 'change', args: '{"peerId":"42","change":{"label":"x"}}'
  });
  assert.equal(parseCommand('not a command'), null);
});

test('validates change request envelope and size', () => {
  assert.equal(parseChange('{"peerId":"42","change":{"label":"x"}}').peerId, '42');
  assert.throws(() => parseChange('not json'), /valid JSON/);
  assert.throws(() => parseChange('{"peerId":"42"}'), /change or changes/);
  assert.throws(() => parseChange('x'.repeat(10), 5), /too large/);
});
