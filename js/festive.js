// Christmas 2026 promo: snowfall and a full-width "SALES ONGOING" topbar (with a
// string-lights pattern built into its own background), switched on and off
// automatically by date so nobody has to remember to take it down by hand.
// Active on every page from whenever this ships until the cutoff below; the
// cutoff is each visitor's own device clock, since this is a static site with no
// server to anchor one single "real" time for everyone.
//
// A classic script (not a module) like js/theme.js and js/track.js, so every page
// can load it the same plain way; also exposed to module.exports so the date
// logic can be unit-tested without a browser, the same pattern js/lru-cache.js
// uses.
(function (root, factory) {
  var festive = factory();
  if (typeof module === 'object' && module.exports) module.exports = festive;
  root.VHMartFestive = festive;
  if (typeof document !== 'undefined') festive.autoStart();
})(typeof self !== 'undefined' ? self : this, function () {
  // 16 Jan 2027, 00:00 -- the moment everything below comes down. Change this one
  // line (and only this line) to move the promo.
  var FESTIVE_END = new Date(2027, 0, 16, 0, 0, 0).getTime();

  function isFestiveActive(now) {
    // Duck-typed rather than `now instanceof Date`: a Date built in one JS realm
    // (e.g. a test's `vm.runInNewContext` sandbox) isn't `instanceof` another
    // realm's Date constructor even though it is one, so checking for a
    // `getTime` method instead works everywhere a real Date would.
    var t = now && typeof now.getTime === 'function' ? now.getTime() : (typeof now === 'number' ? now : Date.now());
    return t < FESTIVE_END;
  }

  var mounted = false;
  var RECHECK_MS = 5 * 60 * 1000; // re-check periodically so a tab left open across the cutoff still takes the decorations down

  function reducedMotion() {
    try { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch (e) { return false; }
  }

  function buildTopbar() {
    var b = document.createElement('div');
    b.className = 'festive-topbar';
    b.setAttribute('aria-hidden', 'true');
    b.textContent = '🎄 SALES ONGOING 🎁';
    return b;
  }

  function buildSnow(reduce) {
    var wrap = document.createElement('div');
    wrap.className = 'festive-snow';
    wrap.setAttribute('aria-hidden', 'true');
    var count = reduce ? 10 : 40;
    for (var i = 0; i < count; i++) {
      var flake = document.createElement('span');
      flake.className = 'festive-flake';
      flake.textContent = '\u2744';
      flake.style.left = (Math.random() * 100) + '%';
      flake.style.fontSize = (10 + Math.random() * 14) + 'px';
      flake.style.opacity = String(0.4 + Math.random() * 0.6);
      if (!reduce) {
        flake.style.animationDuration = (8 + Math.random() * 10) + 's';
        flake.style.animationDelay = '-' + (Math.random() * 18) + 's';
      }
      wrap.appendChild(flake);
    }
    return wrap;
  }

  function mount() {
    if (mounted || !document.body) return;
    mounted = true;
    document.documentElement.classList.add('festive-on');
    document.body.appendChild(buildTopbar());
    document.body.appendChild(buildSnow(reducedMotion()));
  }

  function unmount() {
    if (!mounted) return;
    mounted = false;
    document.documentElement.classList.remove('festive-on');
    var nodes = document.querySelectorAll('.festive-topbar, .festive-snow');
    for (var i = 0; i < nodes.length; i++) nodes[i].parentNode.removeChild(nodes[i]);
  }

  function check() {
    if (isFestiveActive(Date.now())) mount(); else unmount();
  }

  function start() {
    check();
    setInterval(check, RECHECK_MS);
  }

  function autoStart() {
    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start);
  }

  return { isFestiveActive: isFestiveActive, mount: mount, unmount: unmount, check: check, autoStart: autoStart, FESTIVE_END: FESTIVE_END };
});
