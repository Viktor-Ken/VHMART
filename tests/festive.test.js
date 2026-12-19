// Proves the one piece of actual logic in js/festive.js -- the date check that
// decides whether the Christmas promo (banner, snow, lights) should be showing --
// without needing a browser. The DOM-mounting side is covered by the Playwright
// test in tests/browser/festive.browser.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// A classic script like js/lru-cache.js, loaded here the same way (no `document`
// in this sandbox, so the autoStart() call at the bottom of the file is a no-op).
const scope = {};
scope.self = scope;
vm.runInNewContext(fs.readFileSync('js/festive.js', 'utf8'), scope);
const festive = scope.VHMartFestive;

test('exposes the cutoff and the check as a plain object, even with no document', () => {
  assert.equal(typeof festive, 'object');
  assert.equal(typeof festive.isFestiveActive, 'function');
  assert.equal(festive.FESTIVE_END, new Date(2027, 0, 16, 0, 0, 0).getTime());
});

test('is active well before the 16 Jan 2027 cutoff', () => {
  assert.equal(festive.isFestiveActive(new Date(2026, 11, 18).getTime()), true);
});

test('is active right up to the last moment of 15 Jan 2027', () => {
  assert.equal(festive.isFestiveActive(new Date(2027, 0, 15, 23, 59, 59, 999).getTime()), true);
});

test('is inactive from the exact cutoff, 16 Jan 2027 00:00:00', () => {
  assert.equal(festive.isFestiveActive(new Date(2027, 0, 16, 0, 0, 0).getTime()), false);
});

test('is inactive well after the cutoff', () => {
  assert.equal(festive.isFestiveActive(new Date(2027, 2, 1).getTime()), false);
});

test('accepts a Date object directly, not just a timestamp number', () => {
  assert.equal(festive.isFestiveActive(new Date(2026, 11, 25)), true);
  assert.equal(festive.isFestiveActive(new Date(2027, 1, 1)), false);
});
