// Christmas 2026 promo: snowfall, a corner tree/gift decoration and a full-width
// "SALES ONGOING" topbar -- with a twinkling string-lights pattern, the actual end
// date and a live countdown -- switched on and off automatically by date so
// nobody has to remember to take it down by hand. Active on every page from
// whenever this ships until the cutoff below; the cutoff is each visitor's own
// device clock, since this is a static site with no server to anchor one single
// "real" time for everyone.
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
  // line (and only this line) to move the promo: the countdown and the "ends"
  // date shown in the topbar are both worked out from it, not written separately.
  var FESTIVE_END = new Date(2027, 0, 16, 0, 0, 0).getTime();

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function isFestiveActive(now) {
    // Duck-typed rather than `now instanceof Date`: a Date built in one JS realm
    // (e.g. a test's `vm.runInNewContext` sandbox) isn't `instanceof` another
    // realm's Date constructor even though it is one, so checking for a
    // `getTime` method instead works everywhere a real Date would.
    var t = now && typeof now.getTime === 'function' ? now.getTime() : (typeof now === 'number' ? now : Date.now());
    return t < FESTIVE_END;
  }

  // The last day the promo is actually running (one millisecond before the
  // cutoff), shown in the topbar so visitors know when it ends without having to
  // do the maths from the countdown themselves.
  function endDateLabel() {
    var lastDay = new Date(FESTIVE_END - 1);
    return lastDay.getDate() + ' ' + MONTHS[lastDay.getMonth()] + ' ' + lastDay.getFullYear();
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  // "27d 03h 45m 12s", or "0s" once time's up (the bar will already be gone by
  // then in practice, since check() unmounts at the same cutoff).
  function formatCountdown(msRemaining) {
    if (msRemaining <= 0) return '0s';
    var totalSeconds = Math.floor(msRemaining / 1000);
    var days = Math.floor(totalSeconds / 86400);
    var hours = Math.floor((totalSeconds % 86400) / 3600);
    var minutes = Math.floor((totalSeconds % 3600) / 60);
    var seconds = totalSeconds % 60;
    return days + 'd ' + pad2(hours) + 'h ' + pad2(minutes) + 'm ' + pad2(seconds) + 's';
  }

  var mounted = false;
  var TICK_MS = 1000; // also doubles as how often a tab left open notices the cutoff has passed

  function reducedMotion() {
    try { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch (e) { return false; }
  }

  var countdownEl = null;

  function buildTopbar() {
    var b = document.createElement('div');
    b.className = 'festive-topbar';
    b.setAttribute('aria-hidden', 'true');

    var msg = document.createElement('span');
    msg.className = 'festive-topbar__msg';
    msg.textContent = '🎄 SALES ONGOING \u2014 ends ' + endDateLabel() + ' \ud83c\udf81';

    countdownEl = document.createElement('span');
    countdownEl.className = 'festive-topbar__countdown';
    countdownEl.textContent = formatCountdown(FESTIVE_END - Date.now());

    b.appendChild(msg);
    b.appendChild(countdownEl);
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

  // A small, quiet corner decoration (bottom-right) so the promo reads as
  // "festive" even away from the topbar -- not just snow falling.
  function buildCorner() {
    var c = document.createElement('div');
    c.className = 'festive-corner';
    c.setAttribute('aria-hidden', 'true');
    c.textContent = '\ud83c\udf84\ud83c\udf81\u2744\ufe0f';
    return c;
  }

  function mount() {
    if (mounted || !document.body) return;
    mounted = true;
    document.documentElement.classList.add('festive-on');
    document.body.appendChild(buildTopbar());
    document.body.appendChild(buildSnow(reducedMotion()));
    document.body.appendChild(buildCorner());
  }

  function unmount() {
    if (!mounted) return;
    mounted = false;
    countdownEl = null;
    document.documentElement.classList.remove('festive-on');
    var nodes = document.querySelectorAll('.festive-topbar, .festive-snow, .festive-corner');
    for (var i = 0; i < nodes.length; i++) nodes[i].parentNode.removeChild(nodes[i]);
  }

  function check() {
    var now = Date.now();
    if (isFestiveActive(now)) {
      mount();
      if (countdownEl) countdownEl.textContent = formatCountdown(FESTIVE_END - now);
    } else {
      unmount();
    }
  }

  function start() {
    check();
    setInterval(check, TICK_MS);
  }

  function autoStart() {
    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start);
  }

  return {
    isFestiveActive: isFestiveActive,
    formatCountdown: formatCountdown,
    endDateLabel: endDateLabel,
    mount: mount,
    unmount: unmount,
    check: check,
    autoStart: autoStart,
    FESTIVE_END: FESTIVE_END
  };
});
