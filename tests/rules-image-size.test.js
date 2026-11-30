// Proves, against the real ".validate" rule text in firebase/database.rules.json,
// that a product record saved the new way (image = a Firebase Storage download URL,
// produced by js/upload-image.js) is accepted, while the old way this project used to
// save a photo (image = the whole compressed picture, inlined as a data: URL) is
// rejected - which is exactly why that old way needed migrating to object storage in
// the first place: a real compressed photo is tens of thousands of characters long,
// far past any sane size limit on a database row.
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

const validateText = rules.products['$id']['.validate'];
// eslint-disable-next-line no-new-func
const validate = new Function('auth', 'data', 'newData', 'root', '$id',
  `return (${validateText});`);

const db = { admins: {}, vendors: { vendUid: { ownerUid: 'vendUid', businessName: 'Shop', categoryId: 'general', status: 'ACTIVE' } } };

function validNewProduct(image) {
  return { ownerUid: 'vendUid', vendorId: 'vendUid', name: 'A product', categoryId: 'general', status: 'PUBLISHED', image };
}

function runValidate(image) {
  const auth = { uid: 'vendUid', token: { email: 'vendor@example.com' } };
  return !!validate(auth, new V(undefined), new V(validNewProduct(image)), new V(db), 'p1');
}

test('a real Firebase Storage download URL (the new way a photo is saved) passes the rule', () => {
  const realUrl = 'https://firebasestorage.googleapis.com/v0/b/visuamall-a620f.firebasestorage.app/o/'
    + 'products%2FvendUid%2Fp1%2F5454b131-522b-439a-a471-cc0757ed5dfc.webp?alt=media&token=11111111-1111-1111-1111-111111111111';
  assert.ok(realUrl.length < 300, 'sanity check: this is a realistic URL length, not a contrived short one');
  assert.equal(runValidate(realUrl), true, 'a real Storage download URL must be accepted');
});

test('a whole compressed photo inlined as a data: URL (the old way) is rejected - this is why it had to move to object storage', () => {
  const dataUrlLength = 119599; // measured from the real compressor on a real photo; see tests/browser/repro-image-field-cap.browser.py
  const fakeButRealisticallySizedDataUrl = 'data:image/webp;base64,' + 'A'.repeat(dataUrlLength - 24);
  assert.equal(runValidate(fakeButRealisticallySizedDataUrl), false, 'a multi-hundred-kilobyte inline picture must still be rejected by the size limit');
});

test('a product with no image at all is still accepted (the photo is optional)', () => {
  const auth = { uid: 'vendUid', token: { email: 'vendor@example.com' } };
  const data = { ownerUid: 'vendUid', vendorId: 'vendUid', name: 'A product', categoryId: 'general', status: 'PUBLISHED' };
  assert.equal(!!validate(auth, new V(undefined), new V(data), new V(db), 'p1'), true);
});
