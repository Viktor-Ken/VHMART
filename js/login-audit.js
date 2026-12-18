// Records sign-in and registration activity to firebase/database.rules.json's
// login_events node, and keeps a per-account list of browsers that have signed in
// before (known_devices) so a login from an unrecognised one can be flagged.
//
// What this can and can't see, honestly:
// - deviceId is a random value this browser stores in localStorage, not a real
//   device fingerprint. Clearing site data, a private window, or a different
//   browser on the same phone or laptop all look like a "new device" even for the
//   person who owns the account; conversely nothing stops someone else from
//   signing in from a browser that already has the real owner's deviceId if they
//   somehow got hold of it. It is a useful, weak signal, not identification.
// - There is no real IP address here. Static pages running in the visitor's own
//   browser cannot see the network address a request came from - only a server
//   can, and this site has none. IP-based checks (new-IP alerts, geo anomalies)
//   need a backend and are not implemented.
// - A technically capable attacker can call Firebase's own sign-in API directly,
//   bypassing this file entirely, so a failed attempt made that way (rather than
//   through login.html/admin/login.html) will not appear here. Firebase
//   Authentication's own server-side throttling still applies regardless.
import { database } from './firebase.js';
import { get, push, ref, serverTimestamp, update } from 'https://www.gstatic.com/firebasejs/12.10.0/firebase-database.js';

const DEVICE_KEY = 'vhmart_device_id';

export function getDeviceId() {
    try {
        let id = localStorage.getItem(DEVICE_KEY);
        if (!id) {
            id = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
            localStorage.setItem(DEVICE_KEY, id);
        }
        return id;
    } catch (error) { return 'unknown-device'; } // private mode: every visit then looks "new", which is the safe direction to be wrong in
}

function reasonFromCode(code) {
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') return 'wrong_password';
    if (code === 'auth/user-not-found') return 'no_such_account';
    if (code === 'auth/invalid-email') return 'invalid_email';
    if (code === 'auth/too-many-requests') return 'too_many_requests';
    if (code === 'not_admin_email') return 'not_admin_email';
    return 'other';
}

async function writeEvent(entry) {
    try { await update(push(ref(database, 'login_events')), { ...entry, timestamp: serverTimestamp() }); }
    catch (error) { console.warn('Login event not recorded:', error); }
}

// Called from a sign-in form's catch block, before any account is known to exist
// or not: this is the only write in the whole database allowed while signed out,
// and the rules narrow it to exactly this shape.
export async function recordLoginFailure(attemptedEmail, errorCode) {
    await writeEvent({
        action: 'login_failed',
        attemptedEmail: String(attemptedEmail || '').trim().toLowerCase().slice(0, 254),
        reason: reasonFromCode(errorCode),
        deviceId: getDeviceId()
    });
}

// Called right after a successful sign-in. Also checks this browser against the
// account's known_devices and, the first time it sees a new one, writes a second,
// higher-signal "new_device_login" entry alongside the ordinary "login_success".
export async function recordLoginSuccess(user, role) {
    const deviceId = getDeviceId();
    await writeEvent({ action: 'login_success', actor: user.uid, email: user.email || '', role: role || 'customer', deviceId });
    try {
        const deviceRef = ref(database, `known_devices/${user.uid}/${deviceId}`);
        const now = Date.now();
        const existing = await get(deviceRef);
        if (existing.exists()) { await update(deviceRef, { lastSeen: now }); return; }
        await update(deviceRef, { firstSeen: now, lastSeen: now });
        await writeEvent({ action: 'new_device_login', actor: user.uid, email: user.email || '', role: role || 'customer', deviceId });
    } catch (error) { console.warn('Known-device record not updated:', error); }
}

// Called right after an account is created. Seeds known_devices for this first
// browser silently (every brand-new account is trivially a "new device"; raising
// that as its own alert would just be noise) and records the registration itself.
export async function recordRegistration(user, role) {
    const deviceId = getDeviceId();
    await writeEvent({ action: 'registration', actor: user.uid, email: user.email || '', role: role || 'customer', deviceId });
    try { await update(ref(database, `known_devices/${user.uid}/${deviceId}`), { firstSeen: Date.now(), lastSeen: Date.now() }); }
    catch (error) { console.warn('Known-device record not seeded:', error); }
}
