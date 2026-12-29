import test from 'node:test';
import assert from 'node:assert/strict';
import { createLogger } from '../src/log.js';

test('one JSON line per call, errors and newlines included', () => {
  const lines = [];
  createLogger((line) => lines.push(line)).error('boom', { error: new Error('a\nb'), note: 'c\nd' });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].indexOf('\n'), lines[0].length - 1);
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.level, 'error');
  assert.equal(entry.msg, 'boom');
  assert.equal(entry.error.message, 'a\nb');
  assert.ok(entry.error.stack && entry.time);
});
