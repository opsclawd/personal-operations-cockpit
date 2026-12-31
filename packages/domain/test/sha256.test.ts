import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/index.js';

describe('Pure-TS sha256Hex', () => {
  it('matches node:crypto SHA-256 across empty, ASCII, UTF-8 multibyte, and multi-block inputs', () => {
    const samples = [
      '',
      'abc',
      'hello world',
      'Personal Operations Cockpit — UTF-8 🔐🔑',
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(64),
      'a'.repeat(200)
    ];

    for (const sample of samples) {
      const expected = createHash('sha256').update(sample, 'utf8').digest('hex');
      expect(sha256Hex(sample)).toBe(expected);
    }
  });
});
