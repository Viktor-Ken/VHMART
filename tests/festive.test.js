// Proves the actual logic in js/festive.js -- the date check that decides
// whether the Christmas promo should be showing, the countdown string it ticks
// in the topbar, and the end-date label shown next to it -- without needing a
// browser. The DOM-mounting side is covered by the Playwright test in
// tests/browser/festive.browser.py.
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

test('the end-date label is the last day the promo actually runs, not the cutoff day itself', () => {
  // FESTIVE_END is 16 Jan 2027 00:00 (the takedown moment), so the label should
  // read the day before it, not that date.
  assert.equal(festive.endDateLabel(), '15 Jan 2027');
});

test('formats a countdown with days, hours, minutes and seconds, zero-padded', () => {
  const ms = 2 * 86400000 + 3 * 3600000 + 4 * 60000 + 5000; // 2d 03h 04m 05s
  assert.equal(festive.formatCountdown(ms), '2d 03h 04m 05s');
});

test('formats a countdown under a day with 0 days shown, not omitted', () => {
  const ms = 5 * 3600000 + 6 * 60000 + 7000; // 0d 05h 06m 07s
  assert.equal(festive.formatCountdown(ms), '0d 05h 06m 07s');
});

test('formats the last second before the cutoff correctly', () => {
  assert.equal(festive.formatCountdown(999), '0d 00h 00m 00s');
  assert.equal(festive.formatCountdown(1000), '0d 00h 00m 01s');
});

test('formats zero or negative remaining time as "0s" instead of a negative countdown', () => {
  assert.equal(festive.formatCountdown(0), '0s');
  assert.equal(festive.formatCountdown(-5000), '0s');
});
