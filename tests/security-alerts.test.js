import test from 'node:test';
import assert from 'node:assert/strict';
import { detectAlerts } from '../js/security-alerts.js';

const T0 = 1_700_000_000_000;
const minutes = (n) => n * 60 * 1000;

function failedLogin(overrides) {
    return { action: 'login_failed', attemptedEmail: 'victim@example.com', reason: 'wrong_password', deviceId: 'dev1', timestamp: T0, ...overrides };
}

test('five failed attempts for the same email within 15 minutes raises a brute-force alert', () => {
    const events = Array.from({ length: 5 }, (_, i) => failedLogin({ timestamp: T0 + minutes(i * 2) }));
    const alerts = detectAlerts(events);
    const alert = alerts.find((a) => a.type === 'brute_force_attempt');
    assert.ok(alert, 'expected a brute_force_attempt alert');
    assert.equal(alert.severity, 'high');
    assert.equal(alert.count, 5);
});

test('four failed attempts for the same email within 15 minutes does not raise an alert', () => {
    const events = Array.from({ length: 4 }, (_, i) => failedLogin({ timestamp: T0 + minutes(i * 2) }));
    assert.equal(detectAlerts(events).some((a) => a.type === 'brute_force_attempt'), false);
});

test('five failed attempts spread over two hours do not raise a brute-force alert', () => {
    const events = Array.from({ length: 5 }, (_, i) => failedLogin({ timestamp: T0 + minutes(i * 40) }));
    assert.equal(detectAlerts(events).some((a) => a.type === 'brute_force_attempt'), false);
});

test('one browser failing against five different emails raises a credential-stuffing alert', () => {
    const events = Array.from({ length: 5 }, (_, i) => failedLogin({ attemptedEmail: `person${i}@example.com`, timestamp: T0 + minutes(i) }));
    const alert = detectAlerts(events).find((a) => a.type === 'credential_stuffing_suspected');
    assert.ok(alert);
    assert.equal(alert.deviceId, 'dev1');
    assert.equal(alert.count, 5);
});

test('a new-device login on a customer account raises no alert, but on a vendor or admin account it does', () => {
    const customerEvent = { action: 'new_device_login', role: 'customer', email: 'cust@example.com', actor: 'u1', timestamp: T0 };
    assert.equal(detectAlerts([customerEvent]).length, 0);

    const vendorEvent = { action: 'new_device_login', role: 'vendor', email: 'vendor@example.com', actor: 'u2', timestamp: T0 };
    const alert = detectAlerts([vendorEvent]).find((a) => a.type === 'new_device_privileged_account');
    assert.ok(alert);
    assert.equal(alert.severity, 'medium');
    assert.match(alert.message, /vendor@example\.com/);
});

test('attempts to use the admin sign-in page with the wrong email raise an admin_login_probe alert', () => {
    const events = [failedLogin({ reason: 'not_admin_email', attemptedEmail: 'notadmin@example.com' })];
    const alert = detectAlerts(events).find((a) => a.type === 'admin_login_probe');
    assert.ok(alert);
    assert.equal(alert.count, 1);
});

test('alerts are sorted with the highest severity first', () => {
    const events = [
        { action: 'new_device_login', role: 'vendor', email: 'v@example.com', actor: 'u1', timestamp: T0 }, // medium
        ...Array.from({ length: 5 }, (_, i) => failedLogin({ timestamp: T0 + minutes(i * 2) })) // high
    ];
    const alerts = detectAlerts(events);
    assert.equal(alerts[0].severity, 'high');
    assert.ok(alerts.slice(1).every((a) => a.severity !== 'high'));
});

test('an empty or ordinary event list raises no alerts', () => {
    assert.deepEqual(detectAlerts([]), []);
    assert.deepEqual(detectAlerts([{ action: 'login_success', role: 'customer', actor: 'u1', email: 'a@example.com', timestamp: T0 }]), []);
});
