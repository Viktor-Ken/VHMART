import threading, http.server, socketserver, functools, sys, json
from playwright.sync_api import sync_playwright

# Proves that a vendor account signing in is sent back to wherever they were trying to
# go as a shopper (the enquiry page, a product page, etc.) instead of always being
# dumped on the vendor dashboard - while a vendor who just clicks "Sign in" with
# nowhere particular to go still lands on their dashboard, same as before.
#
# Run with RUN_MODE=before to exercise the code as it stands (to confirm the bug is
# real) and RUN_MODE=after (the default) to exercise it once fixed.

PORT = 8951
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(__import__('pathlib').Path(__file__).resolve().parents[2]))
H.log_message = lambda *a, **k: None
socketserver.TCPServer.allow_reuse_address = True
srv = socketserver.TCPServer(('127.0.0.1', PORT), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()

FAKE_FIREBASE = b"export const auth = { __fake: true }; export const database = { __fake: true };"
FAKE_AUTH_SDK = b"""
export function signInWithEmailAndPassword(auth, email, password) {
  return Promise.resolve({ user: window.__mockUser });
}
export function signInWithPopup(auth, provider) {
  return Promise.resolve({ user: window.__mockUser });
}
export function sendPasswordResetEmail() { return Promise.resolve(); }
export function GoogleAuthProvider() {}
export function signOut() { return Promise.resolve(); }
// Not exercised in this test: no callback is ever invoked, so the background
// nav/session-core code that calls this on every page stays quiet.
export function onAuthStateChanged(auth, cb) { return function unsubscribe() {}; }
"""
FAKE_DATABASE_SDK = b"""
export function ref(db, path) { return { path }; }
export function get(refObj) {
  return Promise.resolve({ exists: () => true, val: () => window.__mockProfile });
}
export function set() { return Promise.resolve(); }
export function serverTimestamp() { return 0; }
// js/login-audit.js, loaded by login.html/admin/login.html to record sign-in
// activity, also imports push/update from this same module - not exercised by
// this test's own assertions, but the import still has to resolve.
export function push(r) { return { path: (r && r.path || '') + '/fake' }; }
export function update() { return Promise.resolve(); }
"""

base = f'http://127.0.0.1:{PORT}'

def main():
    with sync_playwright() as p:
        b = p.chromium.launch()

        def new_page(ctx, mock_user, mock_profile):
            pg = ctx.new_page()
            pg.route('**/js/firebase.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_FIREBASE))
            pg.route('https://www.gstatic.com/firebasejs/12.10.0/firebase-auth.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_AUTH_SDK))
            pg.route('https://www.gstatic.com/firebasejs/12.10.0/firebase-database.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_DATABASE_SDK))
            pg.add_init_script(
                f"window.__mockUser = {json.dumps(mock_user)}; window.__mockProfile = {json.dumps(mock_profile)};"
            )
            return pg

        def sign_in(path, mock_user, mock_profile, via='password'):
            ctx = b.new_context()
            pg = new_page(ctx, mock_user, mock_profile)
            pg.goto(f'{base}{path}')
            pg.wait_for_selector('#loginForm')
            if via == 'password':
                pg.fill('#email', mock_user['email'])
                pg.fill('#password', 'correct-horse-battery')
                pg.click('button[type="submit"]')
            else:
                pg.click('#googleBtn')
            try:
                pg.wait_for_function("location.pathname.indexOf('login.html') === -1", timeout=4000)
            except Exception:
                pass
            pg.wait_for_timeout(300)
            url = pg.url
            pg.close(); ctx.close()
            return url

        results = []

        # Case 1: vendor arrived via a shopping flow (e.g. enquiry.html sent them here
        # with ?next=... because they tried to send an enquiry while signed out). After
        # signing in they must go back to that, not to the vendor dashboard.
        url = sign_in('/login.html?next=enquiry.html%3FproductId%3Dp1',
                       {'uid': 'vendorUid', 'email': 'vendor@example.com'},
                       {'role': 'vendor', 'active': True})
        results.append(('vendor with a shopping destination (next=) is sent back there, not to the dashboard',
                         'enquiry.html' in url and 'productId=p1' in url, url))

        # Case 2: same, via the Google sign-in button.
        url = sign_in('/login.html?next=enquiry.html%3FproductId%3Dp1',
                       {'uid': 'vendorUid', 'email': 'vendor@example.com'},
                       {'role': 'vendor', 'active': True}, via='google')
        results.append(('vendor via Google sign-in with a shopping destination is sent back there too',
                         'enquiry.html' in url and 'productId=p1' in url, url))

        # Case 3: a vendor who just signs in with nowhere particular to go still lands on
        # their dashboard, same as before this fix.
        url = sign_in('/login.html',
                       {'uid': 'vendorUid', 'email': 'vendor@example.com'},
                       {'role': 'vendor', 'active': True})
        results.append(('vendor with no destination still lands on the vendor dashboard (no regression)',
                         url.endswith('/vendor/dashboard.html'), url))

        # Case 4: a customer with a shopping destination still goes there (no regression).
        url = sign_in('/login.html?next=enquiry.html%3FproductId%3Dp1',
                       {'uid': 'customerUid', 'email': 'customer@example.com'},
                       {'role': 'customer', 'active': True})
        results.append(('customer with a shopping destination is still sent back there (no regression)',
                         'enquiry.html' in url and 'productId=p1' in url, url))

        # Case 5: a customer with no destination still lands on the homepage (no regression).
        url = sign_in('/login.html',
                       {'uid': 'customerUid', 'email': 'customer@example.com'},
                       {'role': 'customer', 'active': True})
        results.append(('customer with no destination still lands on the homepage (no regression)',
                         url.endswith('/index.html'), url))

        b.close()

    failed = [name for name, ok, _ in results if not ok]
    for name, ok, url in results:
        print(('PASS ' if ok else 'FAIL ') + name + f'  [-> {url}]')
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    main()
