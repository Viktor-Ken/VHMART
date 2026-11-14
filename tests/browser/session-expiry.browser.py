import threading, http.server, socketserver, functools, sys, time
from playwright.sync_api import sync_playwright

PORT = 8950
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(__import__('pathlib').Path(__file__).resolve().parents[2]))
H.log_message = lambda *a, **k: None
socketserver.TCPServer.allow_reuse_address = True
srv = socketserver.TCPServer(('127.0.0.1', PORT), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()

FAKE_FIREBASE = b"export const auth = { __fake: true };"
FAKE_AUTH_SDK = b"""
window.__signOutCalls = 0;
export function signOut(auth) { window.__signOutCalls++; return Promise.resolve(); }
"""

with sync_playwright() as p:
    b = p.chromium.launch()
    results = []

    def fresh_page(ctx):
        pg = ctx.new_page()
        pg.route('**/js/firebase.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_FIREBASE))
        pg.route('https://www.gstatic.com/firebasejs/12.10.0/firebase-auth.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=FAKE_AUTH_SDK))
        return pg

    base = f'http://127.0.0.1:{PORT}'

    # Test 1: without "remember", the cap expires after 8 hours, signing out on its own
    # even with no reload, and sends the browser to the sign-in page with a reason.
    ctx = b.new_context()
    ctx.clock.install(time=0)
    pg = fresh_page(ctx)
    pg.goto(f'{base}/tests/browser/session-expiry-harness.html')
    pg.wait_for_function('window.__sxReady === true')
    pg.evaluate("window.__sx.startSession(false)")
    ok_immediately = pg.evaluate("window.__sx.enforceSessionCap('/login.html')")
    ctx.clock.fast_forward(7 * 3600 * 1000 + 59 * 60 * 1000 + 59 * 1000)
    still_ok_at_759 = pg.evaluate("window.__sx.enforceSessionCap('/login.html')")
    signouts_before = pg.evaluate("window.__signOutCalls || 0")
    print('DEBUG ok_immediately', ok_immediately, 'still_ok_at_759', still_ok_at_759, 'signouts_before', signouts_before)
    ctx.clock.fast_forward(2000)
    try:
        pg.wait_for_url('**/login.html?expired=1', timeout=3000)
        fired = True
    except Exception as e:
        fired = False
        print('DEBUG timer never fired:', e)
    redirected = pg.url
    print('DEBUG redirected to', redirected)
    results.append(('no-remember: capped at start', ok_immediately is True))
    results.append(('no-remember: still ok just under 8h', still_ok_at_759 is True))
    results.append(('no-remember: signOut not yet called before 8h', signouts_before == 0))
    results.append(('no-remember: timer fires signOut on its own past 8h', fired))
    results.append(('no-remember: redirected to login with expired=1', 'login.html?expired=1' in redirected))
    pg.close(); ctx.close()

    # Test 2: a fresh page load (simulating a reload) after 8h have already passed must
    # also refuse the session, not just the live in-tab timer.
    ctx = b.new_context()
    ctx.clock.install(time=0)
    pg = fresh_page(ctx)
    pg.goto(f'{base}/tests/browser/session-expiry-harness.html')
    pg.wait_for_function('window.__sxReady === true')
    pg.evaluate("window.__sx.startSession(false)")
    ctx.clock.fast_forward(8 * 3600 * 1000 + 1000)
    pg.reload()
    pg.wait_for_function('window.__sxReady === true')
    still_good = pg.evaluate("window.__sx.enforceSessionCap('/login.html')")
    results.append(('no-remember: a reload after 8h is also refused, not just the live timer', still_good is False))
    pg.close(); ctx.close()

    # Test 3: "remember" checked bypasses the cap entirely, even far more than 8 hours later.
    ctx = b.new_context()
    ctx.clock.install(time=0)
    pg = fresh_page(ctx)
    pg.goto(f'{base}/tests/browser/session-expiry-harness.html')
    pg.wait_for_function('window.__sxReady === true')
    pg.evaluate("window.__sx.startSession(true)")
    ctx.clock.fast_forward(100 * 3600 * 1000)
    pg.reload()
    pg.wait_for_function('window.__sxReady === true')
    still_fine = pg.evaluate("window.__sx.enforceSessionCap('/login.html')")
    results.append(('remember=true: still signed in 100 hours later', still_fine is True))
    pg.close(); ctx.close()

    # Test 4: logout (clearSession) really removes the record, so a later fresh sign-in
    # starts its own clean 8-hour window rather than inheriting a stale one.
    ctx = b.new_context()
    ctx.clock.install(time=0)
    pg = fresh_page(ctx)
    pg.goto(f'{base}/tests/browser/session-expiry-harness.html')
    pg.wait_for_function('window.__sxReady === true')
    pg.evaluate("window.__sx.startSession(false)")
    ctx.clock.fast_forward(7 * 3600 * 1000)
    pg.evaluate("window.__sx.clearSession()")
    cleared = pg.evaluate("localStorage.getItem('vhmart_session_meta')")
    results.append(('logout clears the stored session record', cleared is None))
    pg.close(); ctx.close()

    b.close()

failed = [name for name, ok in results if not ok]
for name, ok in results:
    print(('PASS ' if ok else 'FAIL ') + name)
sys.exit(1 if failed else 0)
