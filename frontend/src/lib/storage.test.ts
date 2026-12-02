import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { getFavorites, getRecent, pushRecent, toggleFavorite } from './storage';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

test('corrupt storage falls back to empty lists', () => {
  localStorage.setItem('cts.favorites.v1', 'not-json');
  localStorage.setItem('cts.recent.v1', '{"id":"a"}');
  expect(getFavorites()).toEqual([]);
  expect(getRecent()).toEqual([]);
});

test('favorites toggle persists without leaking unrelated entries', () => {
  expect(toggleFavorite('a')).toBe(true);
  expect(toggleFavorite('b')).toBe(true);
  expect(toggleFavorite('a')).toBe(false);
  expect(getFavorites()).toEqual(['b']);
});

test('recent tools are deduplicated with the newest first and capped at eight', () => {
  for (let n = 0; n < 10; n++) pushRecent(String(n));
  pushRecent('5');
  expect(getRecent().map(e => e.id)).toEqual(['5', '9', '8', '7', '6', '4', '3', '2']);
});

test('disabled storage never throws during reads or writes', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  expect(getFavorites()).toEqual([]);
  expect(getRecent()).toEqual([]);
  expect(() => toggleFavorite('a')).not.toThrow();
  expect(() => pushRecent('a')).not.toThrow();
});
