// Proves, against the real ".write"/".validate" rule text in firebase/database.rules.json,
// that the new login_events and known_devices nodes behave exactly as intended:
// - a signed-in user can record their own login_success/new_device_login/registration,
//   but never on someone else's behalf, and never a second time over an existing entry
// - a signed-OUT visitor can record only a login_failed entry, in exactly the shape the
//   rule allows (this is the one unauthenticated write path anywhere in this database,
//   so it is deliberately the narrowest one)
// - an admin can read every entry; nobody else can read any of it
// - known_devices can only ever be written by the account it belongs to
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rules = JSON.parse(fs.readFileSync('firebase/database.rules.json', 'utf8')).rules;

class V {
  constructor(value) { this._v = value; }
  val() { return this._v === undefined ? null : this._v; }
  exists() { return this._v !== undefined && this._v !== null; }
  child(key) {
    const v = this._v;
    return new V(v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, key) ? v[key] : undefined);
  }
  hasChildren(list) { return list.every((key) => this.child(key).exists()); }
  isString() { return typeof this._v === 'string'; }
  isNumber() { return typeof this._v === 'number'; }
  isBoolean() { return typeof this._v === 'boolean'; }
}
globalThis.V = V;

const db = { admins: { admin1: { email: 'admin@vhmart.com', grantedAt: 1 } } };

function makeEvaluators(nodeRules, extraParams = []) {
  const write = new Function('auth', 'data', 'newData', 'root', ...extraParams, `return (${nodeRules['.write']});`);
  const validate = new Function('auth', 'data', 'newData', 'root', ...extraParams, `return (${nodeRules['.validate']});`);
  return { write, validate };
}

const loginEvents = makeEvaluators(rules.login_events['$id'], ['$id']);
function canWriteLoginEvent(auth, entry, existing = undefined, id = 'e1') {
  const newData = new V(entry);
  const data = new V(existing);
  const root = new V(db);
  return !!(loginEvents.write(auth, data, newData, root, id) && loginEvents.validate(auth, data, newData, root, id));
}

test('a signed-in user can record their own successful login', () => {
  const auth = { uid: 'cust1', token: {} };
  const entry = { action: 'login_success', actor: 'cust1', email: 'cust1@example.com', role: 'customer', deviceId: 'device-abc', timestamp: 1700000000000 };
  assert.equal(canWriteLoginEvent(auth, entry), true);
});

test('a signed-in user cannot record a login success for someone else\'s account', () => {
  const auth = { uid: 'cust1', token: {} };
  const entry = { action: 'login_success', actor: 'someoneElse', email: 'other@example.com', role: 'customer', deviceId: 'device-abc', timestamp: 1700000000000 };
  assert.equal(canWriteLoginEvent(auth, entry), false);
});

test('a signed-out visitor can record a failed login attempt (the one unauthenticated write in this database)', () => {
  const auth = null;
  const entry = { action: 'login_failed', attemptedEmail: 'victim@example.com', reason: 'wrong_password', deviceId: 'device-xyz', timestamp: 1700000000000 };
  assert.equal(canWriteLoginEvent(auth, entry), true);
});

test('a signed-out visitor cannot sneak a login_success entry in under the failed-login allowance', () => {
  const auth = null;
  const entry = { action: 'login_success', actor: 'cust1', email: 'cust1@example.com', deviceId: 'device-xyz', timestamp: 1700000000000 };
  assert.equal(canWriteLoginEvent(auth, entry), false);
});

test('a failed-login entry missing the required fields is rejected', () => {
  const auth = null;
  const entry = { action: 'login_failed', deviceId: 'device-xyz', timestamp: 1700000000000 }; // no attemptedEmail/reason
  assert.equal(canWriteLoginEvent(auth, entry), false);
});

test('an oversized attemptedEmail is rejected (bounds the one unauthenticated write path)', () => {
  const auth = null;
  const entry = { action: 'login_failed', attemptedEmail: 'a'.repeat(300), reason: 'wrong_password', deviceId: 'device-xyz', timestamp: 1700000000000 };
  assert.equal(canWriteLoginEvent(auth, entry), false);
});

test('an existing entry can never be overwritten, by anyone, including the admin or the original actor', () => {
  const existing = { action: 'login_success', actor: 'cust1', email: 'cust1@example.com', deviceId: 'device-abc', timestamp: 1700000000000 };
  const replacement = { action: 'login_success', actor: 'cust1', email: 'cust1@example.com', deviceId: 'device-abc', timestamp: 1800000000000 };
  assert.equal(canWriteLoginEvent({ uid: 'cust1', token: {} }, replacement, existing), false);
  assert.equal(canWriteLoginEvent({ uid: 'admin1', token: { email: 'admin@vhmart.com' } }, replacement, existing), false);
});

test('only an admin can read login_events', () => {
  const readRule = rules.login_events['.read'];
  const read = new Function('auth', 'root', `return (${readRule});`);
  assert.equal(!!read({ uid: 'admin1', token: { email: 'admin@vhmart.com' } }, new V(db)), true);
  assert.equal(!!read({ uid: 'cust1', token: {} }, new V(db)), false);
  assert.equal(!!read(null, new V(db)), false);
});

const knownDevices = makeEvaluators(rules.known_devices['$uid']['$deviceId'], ['$uid', '$deviceId']);
function canWriteDevice(auth, uid, deviceId, entry, existing = undefined) {
  const newData = new V(entry);
  const data = new V(existing);
  const root = new V(db);
  return !!(knownDevices.write(auth, data, newData, root, uid, deviceId) && knownDevices.validate(auth, data, newData, root, uid, deviceId));
}

test('a user can record their own known device', () => {
  const auth = { uid: 'cust1', token: {} };
  assert.equal(canWriteDevice(auth, 'cust1', 'device-abc', { firstSeen: 1700000000000, lastSeen: 1700000000000 }), true);
});

test('a user cannot write into another account\'s known_devices', () => {
  const auth = { uid: 'cust1', token: {} };
  assert.equal(canWriteDevice(auth, 'someoneElse', 'device-abc', { firstSeen: 1700000000000, lastSeen: 1700000000000 }), false);
});
