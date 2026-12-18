// Turns a list of firebase/database.rules.json login_events rows into a short list
// of alerts worth an admin's attention. Pure function, no Firebase, no DOM - kept
// separate from admin/security.html so the pattern-matching itself can be tested
// on its own with plain data (see tests/security-alerts.test.js).
//
// This looks for patterns in what this site can actually see. It cannot see a real
// IP address or a real device (js/login-audit.js explains why), so it works only
// from attempted email addresses, the browser-generated deviceId, and account roles.
const BRUTE_FORCE_WINDOW_MS = 15 * 60 * 1000;
const BRUTE_FORCE_THRESHOLD = 5;
const STUFFING_EMAIL_THRESHOLD = 5;

const SEVERITY_RANK = { high: 2, medium: 1, low: 0 };

export function detectAlerts(events) {
    const alerts = [];
    const failed = events.filter((e) => e.action === 'login_failed');

    alerts.push(...bruteForceAlerts(failed));
    alerts.push(...credentialStuffingAlerts(failed));
    alerts.push(...newDeviceOnPrivilegedAccountAlerts(events));
    alerts.push(...adminLoginProbeAlerts(failed));

    return alerts.sort((a, b) => (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0));
}

// Five or more failed attempts against the same attempted email within 15 minutes.
function bruteForceAlerts(failed) {
    const byEmail = new Map();
    for (const event of failed) {
        const key = event.attemptedEmail || '(no email given)';
        if (!byEmail.has(key)) byEmail.set(key, []);
        byEmail.get(key).push(event);
    }
    const alerts = [];
    for (const [email, list] of byEmail) {
        const sorted = [...list].sort((a, b) => a.timestamp - b.timestamp);
        for (let i = 0; i < sorted.length; i += 1) {
            const windowEnd = sorted[i].timestamp + BRUTE_FORCE_WINDOW_MS;
            const inWindow = sorted.filter((e) => e.timestamp >= sorted[i].timestamp && e.timestamp <= windowEnd);
            if (inWindow.length >= BRUTE_FORCE_THRESHOLD) {
                alerts.push({
                    severity: 'high',
                    type: 'brute_force_attempt',
                    message: `${inWindow.length} failed sign-in attempts for ${email} within 15 minutes`,
                    at: inWindow[inWindow.length - 1].timestamp,
                    count: inWindow.length,
                    email
                });
                break; // one alert for this email is enough; don't repeat for every overlapping window
            }
        }
    }
    return alerts;
}

// One browser (by its stored deviceId) trying many different email addresses that
// all failed - the shape of a credential-stuffing run, not a person mistyping their
// own password.
function credentialStuffingAlerts(failed) {
    const byDevice = new Map();
    for (const event of failed) {
        const key = event.deviceId || '(unknown device)';
        if (!byDevice.has(key)) byDevice.set(key, new Set());
        if (event.attemptedEmail) byDevice.get(key).add(event.attemptedEmail);
    }
    const alerts = [];
    for (const [deviceId, emails] of byDevice) {
        if (emails.size >= STUFFING_EMAIL_THRESHOLD) {
            alerts.push({
                severity: 'high',
                type: 'credential_stuffing_suspected',
                message: `One browser tried ${emails.size} different email addresses that all failed to sign in`,
                deviceId,
                count: emails.size
            });
        }
    }
    return alerts;
}

// A vendor or admin account signing in from a browser login-audit.js had not seen
// before for that account - worth a look, even though it's also what happens
// harmlessly every time that person uses a new phone or clears their browser.
function newDeviceOnPrivilegedAccountAlerts(events) {
    return events
        .filter((e) => e.action === 'new_device_login' && (e.role === 'admin' || e.role === 'vendor'))
        .map((e) => ({
            severity: 'medium',
            type: 'new_device_privileged_account',
            message: `${e.role} account ${e.email || e.actor} signed in from a browser not seen before for this account`,
            at: e.timestamp,
            email: e.email,
            actor: e.actor
        }));
}

// Someone tried the admin sign-in page with an email other than the one admin
// account - a wrong guess, or a scan for an admin panel.
function adminLoginProbeAlerts(failed) {
    const probes = failed.filter((e) => e.reason === 'not_admin_email');
    if (!probes.length) return [];
    return [{
        severity: 'medium',
        type: 'admin_login_probe',
        message: `${probes.length} attempt${probes.length === 1 ? '' : 's'} to use the admin sign-in page with a non-admin email address`,
        count: probes.length,
        at: probes[probes.length - 1].timestamp
    }];
}
