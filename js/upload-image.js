// Uploads an already-processed product photo (see products.js, which checks the
// file's real content and shrinks it before this runs) to Firebase Storage under a
// random name the vendor never chose, and hands back its public download URL to save
// on the product record instead of the picture itself.
//
// Loaded only by the two pages that actually upload a photo (vendor/add-product.html,
// vendor/edit-product.html, via a dynamic import). Every other page - including the
// rest of the vendor dashboard - never downloads the Storage SDK at all.
import { app } from './firebase-app.js';

function randomName(ext) {
  const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
  return `${id}.${ext}`;
}

export async function uploadProductImage({ blob, ext, vendorId, productId, previousUrl }) {
  if (!blob || !vendorId || !productId) throw new Error('Could not upload the image.');
  const { getStorage, ref, uploadBytes, getDownloadURL, deleteObject } =
    await import('https://www.gstatic.com/firebasejs/12.10.0/firebase-storage.js');
  const storage = getStorage(app);
  // Matches firebase/storage.rules: products/{vendorId}/{productId}/{fileName}, where
  // only that vendor (or an admin) may write or delete.
  const objectRef = ref(storage, `products/${vendorId}/${productId}/${randomName(ext)}`);
  await uploadBytes(objectRef, blob, { contentType: blob.type });
  const url = await getDownloadURL(objectRef);
  if (previousUrl && previousUrl.startsWith('https://firebasestorage.googleapis.com/')) {
    // Best effort: replacing a photo should not leave the old one taking up storage
    // forever, but failing to clean it up is not worth failing the save over.
    try { await deleteObject(ref(storage, previousUrl)); } catch (error) { /* ignore */ }
  }
  return url;
}
