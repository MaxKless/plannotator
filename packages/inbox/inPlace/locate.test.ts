import { expect, test } from 'bun:test';
import { changedPart } from './locate';

test('the changed part is the inserted words, out to whole words but not past punctuation', () => {
  expect(changedPart('caches nightly, so a stale read', 'caches nightly (compare both sides), so a stale read')).toBe('(compare both sides)');
  expect(changedPart('retries three times', 'retries five times')).toBe('five');
  expect(changedPart('the cache', 'the caches')).toBe('caches');
});
