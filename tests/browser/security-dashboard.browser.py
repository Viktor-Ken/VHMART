import threading, http.server, socketserver, functools, sys, json
from pathlib import Path
from playwright.sync_api import sync_playwright

# Proves, against the real admin/security.html and the real js/security-alerts.js
# running together in a browser, that a signed-in admin actually sees: the right
# sign-in counts, the recent activity list, the recent admin-action list, and the
# alerts that js/security-alerts.js's own logic (separately unit-tested in
# tests/security-alerts.test.js) is supposed to raise from that same data - this is
# the one check that the page actually wires the alert logic in and renders it,
# not just that the logic is correct in isolation.

PORT = 8966
ROOT = Path(__file__).resolve().parents[2]
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
H.log_message = lambda *a, **k: None
socketserver.TCPServer.allow_reuse_address = True
srv = socketserver.TCPServer(('127.0.0.1', PORT), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()

FAKE_FIREBASE = b"export const auth = { __fake: true }; export const database = { __fake: true };"
FAKE_AUTH_SDK = b"""
export function onAuthStateChanged(auth, cb) { cb(window.__mockUser); return function unsubscribe() {}; }
export function signOut() { return Promise.resolve(); }
"""
FAKE_DATABASE_SDK = b"""
export function ref(db, path) { return { path }; }
export function query(r) { return r; }
export function orderByChild() { return {}; }
export function limitToLast() { return {}; }
export function get(r) {
  if (r.path === 'users/admin1') return Promise.resolve({ exists: () => true, val: () => ({ role: 'admin', name: 'Admin' }) });
  if (r.path === 'login_events') return Promise.resolve({ exists: () => true, val: () => window.__fakeEvents });
  if (r.path === 'audit_logs') return Promise.resolve({ exists: () => true, val: () => window.__fakeAudit });
  return Promise.resolve({ exists: () => false, val: () => null });
}
"""

T0 = 1700000000000

fake_events = {}
for i in range(5):
    fake_events[f'fail{i}'] = {
        'action': 'login_failed', 'attemptedEmail': 'attacker-target@example.com', 'reason': 'wrong_password',
        'deviceId': 'devX', 'timestamp': T0 + i * 60000
    }
fake_events['newdev1'] = {
    'action': 'new_device_login', 'role': 'vendor', 'email': 'vendor1@example.com', 'actor': 'vend1', 'timestamp': T0 + 999999
}
fake_events['ok1'] = {
    'action': 'login_success', 'role': 'customer', 'email': 'cust1@example.com', 'actor': 'cust1', 'timestamp': T0 + 500
}

fake_audit = {
    'a1': {'actor': 'admin1', 'action': 'suspend_user', 'target': 'u5', 'detail': 'someone@example.com', 'timestamp': T0}
}

base = f'http://127.0.0.1:{PORT}'

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page()
    console_errors = []
    pg.on('pageerror', lambda e: console_errors.append(str(e)))
    pg.route('**/js/firebase.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_FIREBASE))
    pg.route('https://www.gstatic.com/firebasejs/12.10.0/firebase-auth.js',
              lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_AUTH_SDK))
    pg.route('https://www.gstatic.com/firebasejs/12.10.0/firebase-database.js',
              lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_DATABASE_SDK))
    pg.route('**firebaseio.com/**', lambda r: r.abort())
    pg.route('**gstatic.com/firebasejs/12.10.0/firebase-app.js', lambda r: r.abort())

    pg.add_init_script(f"""
      window.__mockUser = {{ uid: 'admin1', email: 'admin@vhmart.com', getIdTokenResult: () => Promise.resolve({{ claims: {{}} }}) }};
      window.__fakeEvents = {json.dumps(fake_events)};
      window.__fakeAudit = {json.dumps(fake_audit)};
    """)

    pg.goto(f'{base}/admin/security.html')
    pg.wait_for_selector('#counts .category-card')

    results = []

    counts_text = pg.inner_text('#counts')
    results.append(('the failed-sign-in count is correct', 'Failed sign-ins: 5' in counts_text, counts_text))
    results.append(('the successful-sign-in count is correct', 'Successful sign-ins: 1' in counts_text, counts_text))
    results.append(('the new-device count is correct', 'New-device sign-ins: 1' in counts_text, counts_text))

    pg.wait_for_selector('#alerts .form-panel')
    alerts_text = pg.inner_text('#alerts')
    results.append(('a brute-force pattern across 5 failed attempts is surfaced as a high-priority alert', 'High priority' in alerts_text and 'attacker-target@example.com' in alerts_text, alerts_text))
    results.append(('a vendor account signing in from a new browser is surfaced as an alert', 'vendor1@example.com' in alerts_text, alerts_text))

    events_text = pg.inner_text('#events')
    results.append(('the recent-activity list shows the failed attempts', 'attacker-target@example.com' in events_text, events_text))

    audit_text = pg.inner_text('#audit')
    results.append(('the recent admin-actions list shows the real audit_logs entry', 'suspend_user' in audit_text and 'u5' in audit_text, audit_text))

    results.append(('no console errors while loading the dashboard', len(console_errors) == 0, console_errors))

    b.close()

failed = [name for name, ok, _ in results if not ok]
for name, ok, detail in results:
    print(('PASS ' if ok else 'FAIL ') + name + f'  [{json.dumps(detail) if not isinstance(detail, str) else detail}]')
sys.exit(1 if failed else 0)
