import threading, http.server, socketserver, functools, sys, base64, json, io, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

def make_test_photo_bytes():
    # A real, decodable JPEG, generated here so this test does not depend on any
    # fixture file existing on disk - it works the same on any machine that runs it.
    from PIL import Image
    import random
    random.seed(42)
    im = Image.new('RGB', (640, 480))
    px = im.load()
    for y in range(0, 480, 4):
        for x in range(0, 640, 4):
            c = (random.randint(0, 255), random.randint(0, 255), random.randint(0, 255))
            for dy in range(4):
                for dx in range(4):
                    px[x + dx, y + dy] = c
    buf = io.BytesIO()
    im.save(buf, format='JPEG', quality=90)
    return buf.getvalue()

# Proves, with the real shipped modules running in a real browser, that:
#  - a disguised file (plain text renamed to .jpg, even with the browser told it is a
#    real JPEG) is rejected by the real content sniff in products.js, not just by
#    trusting the name or the claimed type;
#  - a real photo still passes, gets compressed, and is handed to Storage under a
#    random name - never the name the vendor gave it - with a resulting URL short
#    enough to satisfy the database's own size limit on that field (500 characters);
#  - replacing a photo asks Storage to delete the previous one, but only when there
#    was a previous one that actually lives in Storage.

PORT = 8953
ROOT = Path(__file__).resolve().parents[2]
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
H.log_message = lambda *a, **k: None
socketserver.TCPServer.allow_reuse_address = True
srv = socketserver.TCPServer(('127.0.0.1', PORT), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()

FAKE_STORAGE_SDK = b"""
window.__storageCalls = { uploads: [], deletes: [] };
export function getStorage() { return { __fake: true }; }
export function ref(storage, pathOrUrl) { return { path: pathOrUrl }; }
export function uploadBytes(refObj, blob, metadata) {
  window.__storageCalls.uploads.push({ path: refObj.path, size: blob.size, contentType: metadata && metadata.contentType });
  return Promise.resolve({ ref: refObj });
}
export function getDownloadURL(refObj) {
  const encoded = encodeURIComponent(refObj.path);
  return Promise.resolve(`https://firebasestorage.googleapis.com/v0/b/visuamall-a620f.firebasestorage.app/o/${encoded}?alt=media&token=11111111-1111-1111-1111-111111111111`);
}
export function deleteObject(refObj) {
  window.__storageCalls.deletes.push(refObj.path);
  return Promise.resolve();
}
"""

FAKE_FIREBASE = b"export const auth = { __fake: true }; export const database = { __fake: true };"
FAKE_APP_SDK = b"export function initializeApp() { return { __fakeApp: true }; } export function getApps() { return []; } export function getApp() { return { __fakeApp: true }; }"
# products.js also imports these directly from the real database SDK at module top
# level (for saveProduct/ownedProducts/deleteProduct), even though this test never
# calls those functions - the import still has to resolve.
FAKE_DATABASE_SDK = b"""
export function get() { return Promise.resolve({ exists: () => false, val: () => null }); }
export function push(r) { return { key: 'fake', ...r }; }
export function ref(db, path) { return { path }; }
export function remove() { return Promise.resolve(); }
export function serverTimestamp() { return 0; }
export function update() { return Promise.resolve(); }
export function query(r) { return r; }
export function orderByChild() { return {}; }
export function equalTo() { return {}; }
"""

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page()
    # products.js imports { database } from firebase.js at the top of the file, even
    # though the functions this test calls (sniffImageType/processProductImage) never
    # use it - that import still has to resolve, so it is stubbed out the same way
    # tests/browser/session-expiry.browser.py stubs it, to avoid a real network call.
    # upload-image.js imports the real js/firebase-app.js, which itself imports the
    # real gstatic firebase-app.js SDK - stub that too, so this test needs nothing
    # that isn't already stubbed.
    pg.route('**/js/firebase.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_FIREBASE))
    pg.route('https://www.gstatic.com/firebasejs/12.10.0/firebase-app.js',
              lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_APP_SDK))
    pg.route('https://www.gstatic.com/firebasejs/12.10.0/firebase-database.js',
              lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_DATABASE_SDK))
    pg.route('https://www.gstatic.com/firebasejs/12.10.0/firebase-storage.js',
              lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_STORAGE_SDK))
    pg.goto(f'http://127.0.0.1:{PORT}/tests/browser/upload-image-harness.html')
    pg.wait_for_function('!!window.__process && !!window.__upload')

    def b64_of_bytes(raw):
        return base64.b64encode(raw).decode('ascii')

    disguised_bytes = b'<?php system($_GET["c"]); ?>\n'  # not an image at all, just renamed .jpg below
    real_photo_bytes = make_test_photo_bytes()

    results = []

    # 1. A disguised file - plain text renamed to .jpg, and the browser told it really
    #    is image/jpeg - must still be rejected: the sniff looks at the actual bytes.
    disguised_rejected = pg.evaluate(
        """async (b64) => {
            const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
            const file = new File([bytes], 'fake-photo.jpg', { type: 'image/jpeg' });
            const real = await window.__sniff(file);
            if (real) return { rejectedBySniff: false };
            try { await window.__process(file); return { rejectedBySniff: true, threw: false }; }
            catch (e) { return { rejectedBySniff: true, threw: true, message: e.message }; }
        }""",
        b64_of_bytes(disguised_bytes),
    )
    results.append(('a disguised file (text renamed .jpg, claimed as image/jpeg) is rejected by the real content check',
                     disguised_rejected.get('rejectedBySniff') and disguised_rejected.get('threw'), disguised_rejected))

    # 2. A real photo passes the sniff, compresses, and uploads under a RANDOM name
    #    inside the right vendor/product folder, never the name the vendor gave it.
    real_photo = pg.evaluate(
        """async (b64) => {
            const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
            const file = new File([bytes], 'my totally real vacation photo.jpg', { type: 'image/jpeg' });
            const { blob, ext } = await window.__process(file);
            const url = await window.__upload({ blob, ext, vendorId: 'vendUid123', productId: 'prodKey456', previousUrl: null });
            return { url, uploads: window.__storageCalls.uploads, deletes: window.__storageCalls.deletes, urlLength: url.length };
        }""",
        b64_of_bytes(real_photo_bytes),
    )
    uploaded_path = real_photo['uploads'][-1]['path']
    results.append(('the uploaded object lives under products/<vendor>/<product>/ as required by storage.rules',
                     uploaded_path.startswith('products/vendUid123/prodKey456/'), uploaded_path))
    results.append(("the stored filename is random, not the vendor's own filename",
                     'vacation' not in uploaded_path and 'totally real' not in uploaded_path, uploaded_path))
    results.append(('the resulting URL fits the database field limit (500 characters)',
                     real_photo['urlLength'] <= 500, real_photo['urlLength']))
    results.append(('nothing was deleted - there was no previous image',
                     len(real_photo['deletes']) == 0, real_photo['deletes']))

    # 3. Replacing an existing photo deletes the old Storage object, but a legacy
    #    value that is not a Storage URL (e.g. an old inline picture) is left alone.
    replace_photo = pg.evaluate(
        """async (b64) => {
            const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
            const file = new File([bytes], 'new-photo.jpg', { type: 'image/jpeg' });
            const { blob, ext } = await window.__process(file);
            window.__storageCalls.deletes.length = 0;
            await window.__upload({ blob, ext, vendorId: 'vendUid123', productId: 'prodKey456', previousUrl: 'https://firebasestorage.googleapis.com/v0/b/x/o/old?alt=media' });
            const afterRealPrevious = window.__storageCalls.deletes.length;
            window.__storageCalls.deletes.length = 0;
            await window.__upload({ blob, ext, vendorId: 'vendUid123', productId: 'prodKey456', previousUrl: 'data:image/webp;base64,AAAA' });
            const afterLegacyPrevious = window.__storageCalls.deletes.length;
            return { afterRealPrevious, afterLegacyPrevious };
        }""",
        b64_of_bytes(real_photo_bytes),
    )
    results.append(('replacing a photo that was in Storage deletes the old Storage object',
                     replace_photo['afterRealPrevious'] == 1, replace_photo))
    results.append(('a legacy non-Storage value is left alone, not sent to deleteObject',
                     replace_photo['afterLegacyPrevious'] == 0, replace_photo))

    b.close()

failed = [name for name, ok, _ in results if not ok]
for name, ok, detail in results:
    print(('PASS ' if ok else 'FAIL ') + name + f'  [{json.dumps(detail) if not isinstance(detail, str) else detail}]')
sys.exit(1 if failed else 0)
