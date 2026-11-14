// Proves, by actually running them, that the database rules in
// firebase/database.rules.json stop one signed-in person from reading another
// person's own data (their profile, their favourites, or an enquiry/message they
// are not a party to).
//
// This does not need the Firebase emulator (see tests/rules.test.js, which does,
// and is the fuller suite): it loads the real ".read" rule text straight out of
// the JSON file and runs it with a tiny stand-in for how Firebase evaluates a
// rule - a `data`/`root` value that supports .child()/.val()/.exists()/.hasChildren(),
// plain `auth`/`query` objects, and the path's own $variables in scope - so these
// checks exercise the actual rule text in the repository, not a paraphrase of it.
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

// A small, realistic slice of the database: two customers (A and B), a vendor
// (C) who owns product p1, an enquiry from B about it, and B's own favourite.
const db = {
  admins: {},
  users: {
    userA: { name: 'Ama', email: 'a@example.com', role: 'customer', active: true },
    userB: { name: 'Bayo', email: 'b@example.com', role: 'customer', active: true }
  },
  vendors: { userC: { ownerUid: 'userC', businessName: 'Shop C', categoryId: 'general', status: 'ACTIVE' } },
  products: { p1: { ownerUid: 'userC', vendorId: 'userC', name: 'Item', categoryId: 'general', status: 'PUBLISHED' } },
  enquiries: { enq1: { productId: 'p1', vendorId: 'userC', customerUid: 'userB', status: 'NEW', message: 'hi' } },
  vendor_enquiries: { userC: { enq1: { productId: 'p1', vendorId: 'userC', customerUid: 'userB', status: 'NEW', message: 'hi' } } },
  favourites: { userB: { p1: true } }
};

function ruleAt(path) {
  let node = rules;
  for (const segment of path) node = node[segment];
  const text = node['.read'];
  assert.equal(typeof text, 'string', `expected a ".read" rule at ${path.join('/')}`);
  // eslint-disable-next-line no-new-func
  return new Function('auth', 'data', 'newData', 'root', 'query', '$uid', '$vendorId', '$id', '$productId', '$visitorId', '$day',
    `return (${text});`);
}

function at(dbValue, path) {
  let node = dbValue;
  for (const segment of path) node = node && typeof node === 'object' ? node[segment] : undefined;
  return node;
}

function evalRead(path, dollars, authUid) {
  const fn = ruleAt(path);
  const auth = authUid ? { uid: authUid, token: { email: `${authUid}@example.com` } } : null;
  // Resolve the path's own $variables (e.g. '$uid' -> 'userB') to the real node, the
  // same way Firebase binds a wildcard segment to the key actually being accessed.
  const realPath = path.map((segment) => (segment.startsWith('$') ? dollars[segment] : segment));
  return !!fn(auth, new V(at(db, realPath)), new V(undefined), new V(db), {}, dollars.$uid, dollars.$vendorId, dollars.$id, dollars.$productId, dollars.$visitorId, dollars.$day);
}

test('a customer cannot read another customer\'s profile', () => {
  assert.equal(evalRead(['users', '$uid'], { $uid: 'userB' }, 'userA'), false, 'A must not read B\'s own profile');
  assert.equal(evalRead(['users', '$uid'], { $uid: 'userA' }, 'userA'), true, 'A must still be able to read A\'s own profile');
});

test('a customer cannot read another customer\'s favourites', () => {
  assert.equal(evalRead(['favourites', '$uid'], { $uid: 'userB' }, 'userA'), false, 'A must not read B\'s favourites');
  assert.equal(evalRead(['favourites', '$uid'], { $uid: 'userB' }, 'userB'), true, 'B must still be able to read B\'s own favourites');
});

test('an enquiry is readable only by the customer who sent it, the vendor it was sent to, or an admin', () => {
  assert.equal(evalRead(['enquiries', '$id'], { $id: 'enq1' }, 'userA'), false, 'an outsider must not read someone else\'s enquiry');
  assert.equal(evalRead(['enquiries', '$id'], { $id: 'enq1' }, 'userB'), true, 'the customer who sent it must still be able to read it');
  assert.equal(evalRead(['enquiries', '$id'], { $id: 'enq1' }, 'userC'), true, 'the vendor it was sent to must still be able to read it');
});

test('the vendor_enquiries mirror is readable only by that vendor, not by the customer or anyone else', () => {
  assert.equal(evalRead(['vendor_enquiries', '$vendorId'], { $vendorId: 'userC' }, 'userA'), false, 'an outsider must not read a vendor\'s mirror');
  assert.equal(evalRead(['vendor_enquiries', '$vendorId'], { $vendorId: 'userC' }, 'userB'), false, 'even the customer who wrote it must use their own enquiries record, not the vendor\'s mirror');
  assert.equal(evalRead(['vendor_enquiries', '$vendorId'], { $vendorId: 'userC' }, 'userC'), true, 'the vendor must still be able to read their own mirror');
});
