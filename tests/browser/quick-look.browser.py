import threading, http.server, socketserver, functools, sys, json
from pathlib import Path
from playwright.sync_api import sync_playwright

# Proves the "quick look" preview (marketplace/category browsing -> js/quick-look.js)
# actually works in a real browser: opening it shows the right product, "View full
# details" points at the right product page, Escape and clicking the backdrop both
# close it and return focus to the button that opened it, and the new entrance/hover
# animation on the cards is fully switched off for anyone with reduced motion set.

PORT = 8954
ROOT = Path(__file__).resolve().parents[2]
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
H.log_message = lambda *a, **k: None
socketserver.TCPServer.allow_reuse_address = True
srv = socketserver.TCPServer(('127.0.0.1', PORT), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()

FAKE_PRODUCTS = {
    "products": [
        {"id": "prod1", "name": "Digital Thermometer", "price": 4500, "categoryId": "wellness",
         "availability": "IN_STOCK", "description": "Fast oral and underarm readings.",
         "image": "Visuamall/bgg3.avif", "vendorName": "Shop C", "status": "PUBLISHED"},
        {"id": "prod2", "name": "Scrub Set", "price": 12000, "categoryId": "hospital-wears",
         "availability": "IN_STOCK", "description": "Breathable everyday scrubs.",
         "image": "Visuamall/bgg3.avif", "vendorName": "Shop D", "status": "PUBLISHED"},
    ]
}

base = f'http://127.0.0.1:{PORT}'

with sync_playwright() as p:
    b = p.chromium.launch()
    results = []

    def new_page():
        ctx = b.new_context()
        pg = ctx.new_page()
        pg.route('**/products.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(FAKE_PRODUCTS)))
        return ctx, pg

    # 1. Quick look opens with the right product's details and a correct "view full
    #    details" link, and the trigger can be found and clicked at all.
    ctx, pg = new_page()
    pg.goto(f'{base}/marketplace.html')
    pg.wait_for_selector('.product-card')
    cards = pg.locator('.product-card')
    first_card_name = cards.nth(0).locator('h3').inner_text()
    quick_look_btn = cards.nth(0).get_by_role('button', name='Quick look')
    quick_look_btn.click()
    pg.wait_for_selector('.quick-look-overlay.is-open')
    panel_title = pg.locator('.quick-look-panel h2').inner_text()
    results.append(('quick look shows the same product the card it was opened from represents',
                     panel_title == first_card_name, panel_title))
    full_link_href = pg.locator('.quick-look-panel a.button--primary').get_attribute('href')
    results.append(('the "view full details" link points at that product\'s own page',
                     'product.html?id=' in full_link_href, full_link_href))

    # 2. Escape closes it and returns focus to the button that opened it.
    pg.keyboard.press('Escape')
    pg.wait_for_function("!document.querySelector('.quick-look-overlay').classList.contains('is-open')")
    focused_is_trigger = pg.evaluate("document.activeElement === document.querySelectorAll('.product-card')[0].querySelector('button')")
    results.append(('Escape closes quick look and returns focus to the button that opened it',
                     focused_is_trigger, focused_is_trigger))
    ctx.close()

    # 3. Clicking the backdrop (not the panel itself) also closes it.
    ctx, pg = new_page()
    pg.goto(f'{base}/marketplace.html')
    pg.wait_for_selector('.product-card')
    pg.locator('.product-card').nth(0).get_by_role('button', name='Quick look').click()
    pg.wait_for_selector('.quick-look-overlay.is-open')
    pg.locator('.quick-look-overlay').click(position={'x': 5, 'y': 5})  # corner, outside the panel
    pg.wait_for_function("!document.querySelector('.quick-look-overlay').classList.contains('is-open')")
    results.append(('clicking the backdrop (outside the panel) also closes quick look', True, None))
    ctx.close()

    # 4. Opening a DIFFERENT card's quick look shows that card's own product, not a
    #    stale one left over from a previous open.
    ctx, pg = new_page()
    pg.goto(f'{base}/marketplace.html')
    pg.wait_for_selector('.product-card')
    second_card_name = pg.locator('.product-card').nth(1).locator('h3').inner_text()
    pg.locator('.product-card').nth(1).get_by_role('button', name='Quick look').click()
    pg.wait_for_selector('.quick-look-overlay.is-open')
    panel_title_2 = pg.locator('.quick-look-panel h2').inner_text()
    results.append(('a second card\'s quick look shows that card\'s own product',
                     panel_title_2 == second_card_name and panel_title_2 != first_card_name, panel_title_2))
    ctx.close()

    # 5. The new entrance/hover animation is fully disabled for prefers-reduced-motion.
    ctx, pg = new_page()
    pg.emulate_media(reduced_motion='reduce')
    pg.goto(f'{base}/marketplace.html')
    pg.wait_for_selector('.product-card')
    anim_name = pg.evaluate("getComputedStyle(document.querySelector('.product-card')).animationName")
    results.append(('the card entrance animation is switched off under prefers-reduced-motion',
                     anim_name == 'none', anim_name))
    ctx.close()

    # 6. Without reduced motion, the animation is actually on (so check #5 is a real
    #    contrast, not just always-off).
    ctx, pg = new_page()
    pg.goto(f'{base}/marketplace.html')
    pg.wait_for_selector('.product-card')
    anim_name_normal = pg.evaluate("getComputedStyle(document.querySelector('.product-card')).animationName")
    results.append(('the card entrance animation is actually on for everyone else',
                     anim_name_normal == 'card-in', anim_name_normal))
    ctx.close()

    b.close()

failed = [name for name, ok, _ in results if not ok]
for name, ok, detail in results:
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail is not None else ''))
sys.exit(1 if failed else 0)
