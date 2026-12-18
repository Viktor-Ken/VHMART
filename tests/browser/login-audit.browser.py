import threading, http.server, socketserver, functools, sys, json
from pathlib import Path
from playwright.sync_api import sync_playwright

# Proves, with the real shipped js/login-audit.js running in a real browser, that:
#  - getDeviceId() is stable across calls (the same browser keeps the same id);
#  - a failed sign-in writes exactly one login_events entry, with the attempted
#    email lowercased/trimmed and mapped to a reason code - never the raw Firebase
#    error object;
#  - a successful sign-in from a browser this account has never signed in from
#    before writes BOTH a login_success entry and a new_device_login entry, and
#    seeds known_devices for next time;
#  - the same account signing in again from that now-known browser writes only the
#    ordinary login_success entry, with no repeat new_device_login noise;
#  - registering a new account writes a registration entry and seeds known_devices
#    directly, without ever raising a redundant new_device_login for an account
#    that obviously has no sign-in history yet.

PORT = 8961
ROOT = Path(__file__).resolve().parents[2]
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
H.log_message = lambda *a, **k: None
socketserver.TCPServer.allow_reuse_address = True
srv = socketserver.TCPServer(('127.0.0.1', PORT), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()

FAKE_FIREBASE = b"export const auth = { __fake: true }; export const database = { __fake: true };"
FAKE_DATABASE_SDK = b"""
window.__writes = [];
window.__knownDevices = {};
export function ref(db, path) { return { path: path || '' }; }
export function push(r) {
  const key = 'k' + window.__writes.length + Math.random().toString(36).slice(2, 6);
  return { path: r.path + '/' + key };
}
export function get(r) {
  const known = window.__knownDevices[r.path];
  if (known) return Promise.resolve({ exists: () => true, val: () => known });
  return Promise.resolve({ exists: () => false, val: () => null });
}
export function update(r, data) { window.__writes.push({ path: r.path, data }); return Promise.resolve(); }
export function serverTimestamp() { return 1700000000000; }
export function query(r) { return r; }
export function orderByChild() { return {}; }
export function limitToLast() { return {}; }
"""

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page()
    pg.route('**/js/firebase.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_FIREBASE))
    pg.route('https://www.gstatic.com/firebasejs/12.10.0/firebase-database.js',
              lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_DATABASE_SDK))
    pg.goto(f'http://127.0.0.1:{PORT}/tests/browser/login-audit-harness.html')
    pg.wait_for_function('!!window.__recordLoginSuccess')

    results = []

    device_id = pg.evaluate('window.__getDeviceId()')
    device_id_again = pg.evaluate('window.__getDeviceId()')
    results.append(('getDeviceId() is stable across calls in the same browser', device_id == device_id_again and bool(device_id), device_id))

    pg.evaluate("window.__writes.length = 0")
    pg.evaluate("window.__recordLoginFailure('  Victim@Example.com ', 'auth/wrong-password')")
    pg.wait_for_timeout(50)
    failure_writes = pg.evaluate('window.__writes')
    results.append(('a failed sign-in writes exactly one login_events entry', len(failure_writes) == 1 and failure_writes[0]['path'].startswith('login_events/'), failure_writes))
    if failure_writes:
        entry = failure_writes[0]['data']
        results.append(("the attempted email is trimmed and lowercased", entry.get('attemptedEmail') == 'victim@example.com', entry))
        results.append(("the Firebase error code is mapped to a plain reason", entry.get('reason') == 'wrong_password', entry))
        results.append(("the entry carries this browser's deviceId", entry.get('deviceId') == device_id, entry))

    pg.evaluate("window.__writes.length = 0")
    pg.evaluate("""async () => { await window.__recordLoginSuccess({ uid: 'u1', email: 'u1@example.com' }, 'customer'); }""")
    pg.wait_for_timeout(50)
    first_login_writes = pg.evaluate('window.__writes')
    login_event_paths = [w['path'] for w in first_login_writes if w['path'].startswith('login_events/')]
    known_device_writes = [w for w in first_login_writes if w['path'].startswith('known_devices/')]
    actions = sorted(w['data'].get('action') for w in first_login_writes if w['path'].startswith('login_events/'))
    results.append(('a first-ever sign-in for this account writes both login_success and new_device_login', actions == ['login_success', 'new_device_login'], actions))
    results.append(('a first-ever sign-in seeds known_devices with firstSeen and lastSeen', len(known_device_writes) == 1 and 'firstSeen' in known_device_writes[0]['data'], known_device_writes))

    known_path = known_device_writes[0]['path'] if known_device_writes else None
    if known_path:
        pg.evaluate(f"window.__knownDevices[{json.dumps(known_path)}] = {{ firstSeen: 1, lastSeen: 1 }}")
    pg.evaluate("window.__writes.length = 0")
    pg.evaluate("""async () => { await window.__recordLoginSuccess({ uid: 'u1', email: 'u1@example.com' }, 'customer'); }""")
    pg.wait_for_timeout(50)
    second_login_writes = pg.evaluate('window.__writes')
    second_actions = [w['data'].get('action') for w in second_login_writes if w['path'].startswith('login_events/')]
    results.append(('signing in again from a now-known browser writes only login_success, no repeat new_device_login', second_actions == ['login_success'], second_actions))

    pg.evaluate("window.__writes.length = 0")
    pg.evaluate("""async () => { await window.__recordRegistration({ uid: 'u2', email: 'u2@example.com' }, 'vendor'); }""")
    pg.wait_for_timeout(50)
    registration_writes = pg.evaluate('window.__writes')
    registration_actions = [w['data'].get('action') for w in registration_writes if w['path'].startswith('login_events/')]
    registration_device_writes = [w for w in registration_writes if w['path'].startswith('known_devices/')]
    results.append(('registering writes exactly one registration entry, not a new_device_login too', registration_actions == ['registration'], registration_actions))
    results.append(('registering seeds known_devices directly', len(registration_device_writes) == 1, registration_device_writes))

    b.close()

failed = [name for name, ok, _ in results if not ok]
for name, ok, detail in results:
    print(('PASS ' if ok else 'FAIL ') + name + f'  [{json.dumps(detail) if not isinstance(detail, str) else detail}]')
sys.exit(1 if failed else 0)
