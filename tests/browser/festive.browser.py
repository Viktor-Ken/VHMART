import threading, http.server, socketserver, functools, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

# Proves the real shipped js/festive.js actually puts the Christmas decorations
# (snow, the twinkling "SALES ONGOING" topbar with its end date and live
# countdown, and the corner tree/gift decoration) on the page before the 16 Jan
# 2027 cutoff, takes them down automatically once the clock passes it -- both on
# first load AND for a tab that was already open when the cutoff arrives -- and
# that it works the same way from a nested page (admin/, vendor/) as it does from
# the site root, since every page loads it with its own relative path.

import datetime

PORT = 8963
ROOT = Path(__file__).resolve().parents[2]
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
H.log_message = lambda *a, **k: None
socketserver.TCPServer.allow_reuse_address = True
srv = socketserver.TCPServer(('127.0.0.1', PORT), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()

base = f'http://127.0.0.1:{PORT}'
FESTIVE_END = int(datetime.datetime(2027, 1, 16, 0, 0, 0).timestamp() * 1000)
BEFORE_CUTOFF = int(datetime.datetime(2026, 12, 20).timestamp() * 1000)
AFTER_CUTOFF = int(datetime.datetime(2027, 2, 1).timestamp() * 1000)

def freeze_at(pg, fixed_ms):
    pg.add_init_script(f"Date.now = () => {fixed_ms};")

def expected_countdown(ms_remaining):
    # Mirrors js/festive.js's formatCountdown exactly, so the test isn't just
    # checking "some string" but the actual value for a known remaining time.
    if ms_remaining <= 0:
        return '0s'
    total_seconds = ms_remaining // 1000
    days = total_seconds // 86400
    hours = (total_seconds % 86400) // 3600
    minutes = (total_seconds % 3600) // 60
    seconds = total_seconds % 60
    return f'{days}d {hours:02d}h {minutes:02d}m {seconds:02d}s'

with sync_playwright() as p:
    b = p.chromium.launch()
    results = []

    def new_page(reduced_motion=None):
        ctx = b.new_context()
        pg = ctx.new_page()
        if reduced_motion:
            pg.emulate_media(reduced_motion=reduced_motion)
        # These requests are irrelevant to this test and otherwise just add noise.
        pg.route('https://visuamall-a620f-default-rtdb.firebaseio.com/**', lambda r: r.abort())
        return ctx, pg

    # 1. Before the cutoff, the homepage shows the topbar (banner text + built-in
    #    lights pattern) and a full set of snowflakes, and marks <html> so other
    #    CSS can key off it too.
    ctx, pg = new_page()
    freeze_at(pg, BEFORE_CUTOFF)
    pg.goto(f'{base}/index.html')
    pg.wait_for_selector('.festive-topbar')
    banner_text = pg.locator('.festive-topbar').inner_text()
    results.append(('the topbar reads "SALES ONGOING" before the cutoff', 'SALES ONGOING' in banner_text, banner_text))
    results.append(('the topbar states the actual end date', 'ends 15 Jan 2027' in banner_text, banner_text))
    has_class = pg.evaluate("document.documentElement.classList.contains('festive-on')")
    results.append(('<html> is marked festive-on while the promo is active', has_class, has_class))
    flake_count = pg.locator('.festive-flake').count()
    results.append(('a full set of snowflakes is falling (not the reduced-motion count)', flake_count == 40, flake_count))
    corner_count = pg.locator('.festive-corner').count()
    results.append(('the corner tree/gift decoration is present', corner_count == 1, corner_count))
    countdown_text = pg.locator('.festive-topbar__countdown').inner_text()
    expected = expected_countdown(FESTIVE_END - BEFORE_CUTOFF)
    results.append(('the live countdown shows the correct time remaining', countdown_text == expected, (countdown_text, expected)))
    advanced_ms = BEFORE_CUTOFF + 3661000  # +1h 1m 1s later
    pg.evaluate(f"Date.now = () => {advanced_ms}; window.VHMartFestive.check();")
    countdown_text_later = pg.locator('.festive-topbar__countdown').inner_text()
    expected_later = expected_countdown(FESTIVE_END - advanced_ms)
    results.append(('the countdown actually ticks down as time passes', countdown_text_later == expected_later, (countdown_text_later, expected_later)))
    # The topbar must not cover the page's own logo/nav: the sticky .live-header
    # (index.html's header) has to sit fully below the topbar at every scroll
    # position, not just on first paint.
    topbar_h = pg.evaluate("document.querySelector('.festive-topbar').getBoundingClientRect().height")
    header_top_initial = pg.evaluate("document.querySelector('.live-header').getBoundingClientRect().top")
    results.append(('the sticky header starts below the topbar, not overlapped by it', header_top_initial >= topbar_h, header_top_initial))
    pg.evaluate("window.scrollTo(0, 800)")
    pg.wait_for_timeout(50)
    header_top_scrolled = pg.evaluate("document.querySelector('.live-header').getBoundingClientRect().top")
    results.append(('the sticky header still clears the topbar after scrolling', header_top_scrolled >= topbar_h, header_top_scrolled))
    ctx.close()

    # 2. The same holds from a nested page, proving the relative "../js/festive.js"
    #    path on admin/vendor pages actually resolves and runs, and that a plain,
    #    non-sticky admin .nav (no .site-header wrapper) also ends up below the topbar.
    ctx, pg = new_page()
    freeze_at(pg, BEFORE_CUTOFF)
    pg.goto(f'{base}/admin/login.html')
    pg.wait_for_selector('.festive-topbar')
    nested_banner = pg.locator('.festive-topbar').count()
    results.append(('the topbar also shows up on a nested admin page', nested_banner == 1, nested_banner))
    ctx.close()

    ctx, pg = new_page()
    freeze_at(pg, BEFORE_CUTOFF)
    pg.goto(f'{base}/admin/dashboard.html')
    pg.wait_for_selector('.festive-topbar')
    admin_topbar_h = pg.evaluate("document.querySelector('.festive-topbar').getBoundingClientRect().height")
    admin_nav_top = pg.evaluate("document.querySelector('nav.nav').getBoundingClientRect().top")
    results.append(('a plain admin nav (no sticky header wrapper) also clears the topbar', admin_nav_top >= admin_topbar_h, admin_nav_top))
    ctx.close()

    # 3. prefers-reduced-motion gets a smaller, static set of flakes: fewer snowflakes,
    #    and no actual CSS animation running.
    ctx, pg = new_page(reduced_motion='reduce')
    freeze_at(pg, BEFORE_CUTOFF)
    pg.goto(f'{base}/index.html')
    pg.wait_for_selector('.festive-topbar')
    reduced_flake_count = pg.locator('.festive-flake').count()
    results.append(('reduced motion shows fewer snowflakes', reduced_flake_count == 10, reduced_flake_count))
    anim_name = pg.evaluate("getComputedStyle(document.querySelector('.festive-flake')).animationName")
    results.append(('reduced motion actually turns the falling animation off', anim_name == 'none', anim_name))
    ctx.close()

    # 4. From a first load on or after 16 Jan 2027, nothing festive appears at all.
    ctx, pg = new_page()
    freeze_at(pg, AFTER_CUTOFF)
    pg.goto(f'{base}/index.html')
    pg.wait_for_timeout(150)
    after_banner_count = pg.locator('.festive-topbar').count()
    after_snow_count = pg.locator('.festive-snow').count()
    after_corner_count = pg.locator('.festive-corner').count()
    after_class = pg.evaluate("document.documentElement.classList.contains('festive-on')")
    results.append(('no banner on a fresh load after the cutoff', after_banner_count == 0, after_banner_count))
    results.append(('no snow on a fresh load after the cutoff', after_snow_count == 0, after_snow_count))
    results.append(('no corner decoration on a fresh load after the cutoff', after_corner_count == 0, after_corner_count))
    results.append(('<html> is not marked festive-on after the cutoff', after_class is False, after_class))
    ctx.close()

    # 5. A tab left open across the cutoff takes itself down too, not just a fresh
    #    load: this is what the dashboard's periodic re-check (js/festive.js) is for.
    ctx, pg = new_page()
    freeze_at(pg, BEFORE_CUTOFF)
    pg.goto(f'{base}/index.html')
    pg.wait_for_selector('.festive-topbar')
    pg.evaluate(f"Date.now = () => {AFTER_CUTOFF}; window.VHMartFestive.check();")
    gone_banner_count = pg.locator('.festive-topbar').count()
    gone_class = pg.evaluate("document.documentElement.classList.contains('festive-on')")
    results.append(('decorations are removed from an already-open tab once the clock passes the cutoff', gone_banner_count == 0, gone_banner_count))
    results.append(('festive-on is removed from an already-open tab too', gone_class is False, gone_class))
    ctx.close()

    b.close()

failed = [name for name, ok, _ in results if not ok]
for name, ok, detail in results:
    print(('PASS ' if ok else 'FAIL ') + name + f'  [{detail}]')
sys.exit(1 if failed else 0)
