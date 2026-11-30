import { database } from './firebase.js';
import { get, push, ref, remove, serverTimestamp, update, query, orderByChild, equalTo } from 'https://www.gstatic.com/firebasejs/12.10.0/firebase-database.js';

export async function ownedProducts(uid) { const snapshot = await get(query(ref(database, 'products'), orderByChild('ownerUid'), equalTo(uid))); if (!snapshot.exists()) return []; return Object.entries(snapshot.val()).map(([id, product]) => ({ id, ...product })).filter((product) => product.ownerUid === uid); }
export async function saveProduct(id, data) { const productRef = id ? ref(database, `products/${id}`) : push(ref(database, 'products')); await update(productRef, { ...data, updatedAt: serverTimestamp() }); return productRef.key; }
export async function deleteProduct(id) { await remove(ref(database, `products/${id}`)); }
export { formatPrice } from './marketplace.js';
import { compressImage } from './image-compress.js';

const MAX_ORIGINAL_BYTES = 12 * 1024 * 1024;

// Real file-format signatures, read from the file's own first bytes. The browser's
// reported MIME type and the file's name are both whatever the person picking the
// file set them to, so neither is trusted as proof of what the file actually is.
const SIGNATURES = [
  { type: 'image/jpeg', ext: 'jpg', bytes: [0xff, 0xd8, 0xff] },
  { type: 'image/png', ext: 'png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { type: 'image/webp', ext: 'webp', bytes: [0x52, 0x49, 0x46, 0x46], riff: true } // "RIFF"...."WEBP"
];

export async function sniffImageType(file) {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  for (const sig of SIGNATURES) {
    if (!sig.bytes.every((byte, i) => head[i] === byte)) continue;
    if (sig.riff && String.fromCharCode(head[8], head[9], head[10], head[11]) !== 'WEBP') continue;
    return sig;
  }
  return null;
}

export async function processProductImage(file) {
  if (!file) throw new Error('Please choose an image file (JPEG, PNG or WebP).');
  if (file.size > MAX_ORIGINAL_BYTES) throw new Error('Images must be under 12 MB.');
  const real = await sniffImageType(file);
  if (!real) throw new Error('That file is not a real JPEG, PNG or WebP photo.');
  const dataUrl = await compressImage(file);
  const blob = await (await fetch(dataUrl)).blob();
  return { blob, ext: blob.type === 'image/jpeg' ? 'jpg' : 'webp' };
}
