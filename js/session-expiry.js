// A person who does not tick "stay signed in" gets a hard 8-hour cap on their
// session, tracked next to Firebase's own session rather than inside it: Firebase
// has no built-in "expire in exactly N hours from now" setting, since its ID
// tokens simply keep refreshing themselves for as long as the browser can reach
// Firebase.
//
// This is enforced by this app, in this browser: once the cap is reached it signs
// this browser out and sends it back to the sign-in page, including while the tab
// is left open the whole time. Being honest about its limit: it cannot invalidate
// a token already copied out of this browser before the cap was reached. Firebase
// checks a token's own signature and expiry, not a per-app clock, so a raw copied
// token keeps working until Firebase's own (shorter, about one hour) token
// lifetime runs out regardless of this cap.
import { auth } from './firebase.js';
import { signOut } from 'https://www.gstatic.com/firebasejs/12.10.0/firebase-auth.js';

const KEY = 'vhmart_session_meta';
const CAP_MS = 8 * 60 * 60 * 1000;
let timer = null;

function read() {
    try {
        const value = JSON.parse(localStorage.getItem(KEY));
        return value && typeof value.loginAt === 'number' ? value : null;
    } catch (e) { return null; }
}

// Called right after a successful sign-in, before redirecting to the account's
// first page. `remember` is the state of the "Stay signed in" checkbox.
export function startSession(remember) {
    try { localStorage.setItem(KEY, JSON.stringify({ loginAt: Date.now(), remember: !!remember })); }
    catch (e) { /* private mode: nothing can be capped, but sign-in still works */ }
}

export function clearSession() {
    try { localStorage.removeItem(KEY); } catch (e) { /* private mode */ }
    if (timer) { clearTimeout(timer); timer = null; }
}

// Called once a signed-in user is confirmed, on every page that checks who is
// signed in. Returns true while the session is still within its cap, and arms a
// timer that signs this browser out automatically the moment the cap is reached,
// in case the page is left open past it. `loginPath` is where that timer sends
// the browser; pass the same path the caller already uses to send a signed-out
// visitor to the sign-in page.
export function enforceSessionCap(loginPath) {
    const meta = read();
    if (!meta) {
        // No record: an account signed in before this feature existed, or through
        // a path that never called startSession(). Start the clock now rather than
        // signing the person out for a cap they never had a chance to agree to.
        startSession(false);
        arm(CAP_MS, loginPath);
        return true;
    }
    if (meta.remember) return true;
    const remaining = CAP_MS - (Date.now() - meta.loginAt);
    if (remaining <= 0) return false;
    arm(remaining, loginPath);
    return true;
}

function arm(ms, loginPath) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
        clearSession();
        try { localStorage.removeItem('vhmart_session'); } catch (e) { /* private mode */ }
        signOut(auth).catch(() => {}).then(() => {
            location.href = `${loginPath}${loginPath.includes('?') ? '&' : '?'}expired=1`;
        });
    }, ms);
}
