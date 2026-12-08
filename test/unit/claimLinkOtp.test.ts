/**
 * TTTFG-5935: the claim link's identity rules (src/shareclaim/otp.ts), the code's SMS (sms.ts), the name-and-number email
 * (email.ts) and who it goes to (services/claimLink.service.ts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    CODE_CHECKS, CODE_GAP_CHECK, codeMessage, EMAIL_CHECKS, GUESS_CHECKS, ID_CHECKS, ipKey, lastThree, MAX_WRONG_CODES_PER_ID_PER_HOUR, newCode,
    normaliseIdNumber, normaliseMobile, type LimitCheck,
} from '../../src/shareclaim/otp';
import { bulkSms, bulkSmsFromEnv, BULKSMS_URL } from '../../src/shareclaim/sms';
import { numberRequestEmail, type NumberRequest } from '../../src/shareclaim/email';
import { memoryClaimLinkStore, type ClaimLinkEvent } from '../../src/shareclaim/store';
import { claimLinkMissing, claimLinkNotify } from '../../src/shareclaim/settings';

/** A valid SA ID number: these 12 digits and their Luhn check digit. */
export function saId(first12: string): string {
    for (let c = 0; c <= 9; c++) if (normaliseIdNumber(first12 + c)) return first12 + c;
    throw new Error('no check digit');
}

const NOW = new Date('2026-12-07T10:00:00Z');
const ago = (s: number) => new Date(NOW.getTime() - s * 1000).toISOString();
const ev = (kind: ClaimLinkEvent['kind'], at: string, more: Partial<ClaimLinkEvent> = {}): ClaimLinkEvent =>
    ({ at, kind, session_id: null, ip: '1.2.3.4', ip_key: '1.2.3.4', id_hash: 'id-a', contact_id: null, detail: {}, ...more });

test('an SA ID number is 13 digits with a Luhn check digit; spaces and dashes are ignored', () => {
    const id = saId('800101500908');
    assert.equal(normaliseIdNumber(id), id);
    assert.equal(normaliseIdNumber(`${id.slice(0, 6)} ${id.slice(6, 10)}-${id.slice(10)}`), id);
    const wrong = id.slice(0, 12) + String((Number(id[12]) + 1) % 10);
    assert.equal(normaliseIdNumber(wrong), null);
    assert.equal(normaliseIdNumber('12345'), null);
    assert.equal(normaliseIdNumber('80010150090ab'), null);
    assert.equal(normaliseIdNumber(''), null);
});

test('a mobile number becomes 27XXXXXXXXX, and a landline or junk is no mobile', () => {
    assert.equal(normaliseMobile('082 123 4887'), '27821234887');
    assert.equal(normaliseMobile('+27 82 123 4887'), '27821234887');
    assert.equal(normaliseMobile('0027821234887'), '27821234887');
    assert.equal(normaliseMobile('27821234887'), '27821234887');
    assert.equal(normaliseMobile('021 123 4567'), null, 'a Cape Town landline takes no SMS');
    assert.equal(normaliseMobile(''), null);
    assert.equal(normaliseMobile(null), null);
    assert.equal(lastThree('27821234887'), '887');
});

test('AC 4: a code is 6 digits, and its message is the code, the 10 minutes and the warning, with no link', () => {
    for (let i = 0; i < 200; i++) assert.match(newCode(), /^\d{6}$/);
    const m = codeMessage('123456');
    assert.equal(m, 'Your TTT code is 123456. It expires in 10 minutes. TTT will never ask you for this code.');
    assert.doesNotMatch(m, /https?:|www\.|\/claim/i);
});

/** allow() at NOW, for ID number `id` from `ip`. */
const tryAt = (store: ReturnType<typeof memoryClaimLinkStore>, kind: ClaimLinkEvent['kind'], checks: readonly LimitCheck[], more: Partial<ClaimLinkEvent> = {}) =>
    store.allow(ev(kind, NOW.toISOString(), more), checks);

test('AC 4: 60 seconds between codes, 3 codes per ID number an hour and 10 a day, 10 an hour from one IP', async () => {
    const store = memoryClaimLinkStore();
    assert.equal((await tryAt(store, 'code-sent', CODE_CHECKS)).ok, true, 'the first code is recorded');
    store.events.length = 0;
    await store.addEvent(ev('code-sent', ago(20)));
    assert.deepEqual(await tryAt(store, 'code-sent', CODE_CHECKS), { ok: false, check: CODE_GAP_CHECK, wait: 40 });
    assert.equal((await tryAt(store, 'code-sent', CODE_CHECKS, { id_hash: 'id-b', ip: '9.9.9.9', ip_key: '9.9.9.9' })).ok, true, 'another ID number is not held up');
    store.events.length = 0;
    await store.addEvent(ev('code-send-failed', ago(3000)));
    await store.addEvent(ev('code-sent', ago(2000)));
    assert.equal((await tryAt(store, 'code-sent', CODE_CHECKS)).ok, true, 'a refused send counts, and this third one is allowed');
    assert.deepEqual(await tryAt(store, 'code-sent', CODE_CHECKS), { ok: false, check: CODE_GAP_CHECK, wait: 60 });
    store.events.length = 0;
    for (const s of [3000, 2000, 1000]) await store.addEvent(ev('code-sent', ago(s)));
    assert.deepEqual(await tryAt(store, 'code-sent', CODE_CHECKS), { ok: false, check: 1 }, 'the hour\'s 3');
    store.events.length = 0;
    for (let i = 0; i < 10; i++) await store.addEvent(ev('code-sent', ago(3700 + i * 3700)));
    assert.deepEqual(await tryAt(store, 'code-sent', CODE_CHECKS), { ok: false, check: 2 }, 'the day\'s 10');
    store.events.length = 0;
    for (let i = 0; i < 10; i++) await store.addEvent(ev('code-sent', ago(100 + i), { id_hash: `id-${i}` }));
    assert.deepEqual(await tryAt(store, 'code-sent', CODE_CHECKS), { ok: false, check: 3 }, 'one IP\'s 10 an hour');
});

test('AC 4: one IP address enters at most 10 ID numbers an hour and 30 a day; an IPv6 address counts by its /64', async () => {
    const store = memoryClaimLinkStore();
    for (let i = 0; i < 9; i++) await store.addEvent(ev('id-entered', ago(60 * i), { id_hash: `id-${i}` }));
    assert.equal((await tryAt(store, 'id-entered', ID_CHECKS, { id_hash: 'id-9' })).ok, true, 'the tenth is allowed and recorded');
    assert.deepEqual(await tryAt(store, 'id-entered', ID_CHECKS, { id_hash: 'id-10' }), { ok: false, check: 0 });
    assert.equal((await tryAt(store, 'id-entered', ID_CHECKS, { ip: '5.6.7.8', ip_key: '5.6.7.8' })).ok, true);
    store.events.length = 0;
    for (let i = 0; i < 30; i++) await store.addEvent(ev('id-entered', ago(3700 + i * 1000)));
    assert.deepEqual(await tryAt(store, 'id-entered', ID_CHECKS), { ok: false, check: 1 }, 'the day\'s 30');
    assert.equal(ipKey('2001:db8:abcd:12:1::5'), '2001:db8:abcd:12::/64');
    assert.equal(ipKey('2001:0db8:abcd:0012:ffff:1:2:3'), '2001:db8:abcd:12::/64');
    assert.equal(ipKey('2001:db8::1'), '2001:db8:0:0::/64');
    assert.equal(ipKey('::ffff:196.25.1.1'), '196.25.1.1');
    assert.equal(ipKey('196.25.1.1'), '196.25.1.1');
    assert.equal(ipKey(null), null);
});

test('wrong codes for one ID number: 6 an hour and 10 a day across its sessions, 15 an hour from one IP', async () => {
    const store = memoryClaimLinkStore();
    for (let i = 0; i < MAX_WRONG_CODES_PER_ID_PER_HOUR - 1; i++) await store.addEvent(ev('code-failed', ago(i * 60)));
    assert.equal((await tryAt(store, 'code-failed', GUESS_CHECKS)).ok, true, 'the sixth guess is taken');
    assert.deepEqual(await tryAt(store, 'code-failed', GUESS_CHECKS), { ok: false, check: 0 });
    store.events.length = 0;
    for (let i = 0; i < 10; i++) await store.addEvent(ev('code-failed', ago(3700 + i * 3700)));
    assert.deepEqual(await tryAt(store, 'code-failed', GUESS_CHECKS), { ok: false, check: 1 });
    store.events.length = 0;
    for (let i = 0; i < 15; i++) await store.addEvent(ev('code-failed', ago(60 + i), { id_hash: `id-${i}` }));
    assert.deepEqual(await tryAt(store, 'code-failed', GUESS_CHECKS), { ok: false, check: 2 });
});

test('AC 6: one name-and-number email per ID number a day, 3 an hour from one IP, 30 an hour for the link; one that emailed nothing does not count', async () => {
    const store = memoryClaimLinkStore();
    const emailed = (more: Partial<ClaimLinkEvent> = {}) => tryAt(store, 'number-request', EMAIL_CHECKS, { detail: { emailed: true }, ...more });
    await store.addEvent(ev('number-request', ago(60), { detail: { emailed: false } }));
    assert.equal((await emailed()).ok, true);
    assert.deepEqual(await emailed(), { ok: false, check: 0 }, 'the day\'s one for this ID number');
    assert.equal((await emailed({ id_hash: 'id-b' })).ok, true);
    assert.equal((await emailed({ id_hash: 'id-c' })).ok, true);
    assert.deepEqual(await emailed({ id_hash: 'id-d' }), { ok: false, check: 1 }, 'this IP\'s 3 an hour');
    store.events.length = 0;
    for (let i = 0; i < 30; i++) await store.addEvent(ev('number-request', ago(60 + i), { id_hash: `x-${i}`, ip: `10.0.0.${i}`, ip_key: `10.0.0.${i}`, detail: { emailed: true } }));
    assert.deepEqual(await emailed(), { ok: false, check: 2 }, 'the whole link\'s 30 an hour');
});

test('limits recorded at the same moment: only as many as the limit allows get through', async () => {
    const store = memoryClaimLinkStore();
    const results = await Promise.all(Array.from({ length: 50 }, () => tryAt(store, 'code-sent', CODE_CHECKS)));
    assert.equal(results.filter((r) => r.ok).length, 1, 'one code, not 50');
    const guesses = await Promise.all(Array.from({ length: 100 }, (_, i) => tryAt(store, 'code-failed', GUESS_CHECKS, { session_id: `s-${i}` })));
    assert.equal(guesses.filter((r) => r.ok).length, MAX_WRONG_CODES_PER_ID_PER_HOUR);
});

test('the code goes to BulkSMS as JSON with basic auth; a refusal or a network failure is false, never a throw', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let status = 201;
    const fake = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('[]', { status }); }) as unknown as typeof fetch;
    const send = bulkSms('user', 'pass', fake);
    assert.equal(await send('27821234887', 'Your TTT code is 123456.'), true);
    assert.equal(calls[0].url, BULKSMS_URL);
    assert.equal(calls[0].init.method, 'POST');
    assert.equal((calls[0].init.headers as Record<string, string>).Authorization, `Basic ${Buffer.from('user:pass').toString('base64')}`);
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), { to: '27821234887', body: 'Your TTT code is 123456.' });
    status = 401;
    assert.equal(await send('27821234887', 'x'), false);
    const broken = bulkSms('u', 'p', (async () => { throw new Error('offline'); }) as unknown as typeof fetch);
    assert.equal(await broken('27821234887', 'x'), false);
    assert.equal(bulkSmsFromEnv({}), null);
    assert.equal(bulkSmsFromEnv({ BULKSMS_USERNAME: 'u' }), null);
    assert.equal(typeof bulkSmsFromEnv({ BULKSMS_USERNAME: 'u', BULKSMS_PASSWORD: 'p' }), 'function');
});

const REQUEST: NumberRequest = { name: 'Thandi Mokoena', mobile: '083 555 0101', contactId: 'contact-1', masked: '887', reason: 'wrong-number' };

test('AC 6: the email gives the name, the number given, the masked CRM number and the contact link, and what to do', () => {
    const { subject, bodyText } = numberRequestEmail(REQUEST, { email: 'broker@ttt.test', firstName: 'Marne' }, 'https://crm/contact-1');
    assert.match(subject, /call this person back/);
    assert.match(bodyText, /^Hi Marne,/);
    assert.match(bodyText, /Name they gave \(unverified\): Thandi Mokoena/);
    assert.match(bodyText, /Mobile number they gave \(unverified\): 083 555 0101/);
    assert.match(bodyText, /ending in •••887/);
    assert.match(bodyText, /https:\/\/crm\/contact-1/);
    // A matched client: the broker checks with the number already on the CRM first (a takeover would ask for this change).
    assert.match(bodyText, /First call the client on the number already on the CRM \(ending in •••887\)/);
    assert.match(bodyText, /Only then update their mobile number on the CRM/);
    assert.match(bodyText, /Anyone can fill this in/);
    const noMatch = numberRequestEmail({ ...REQUEST, contactId: null, masked: null, reason: 'no-code' }, { email: 'team@ttt.test' }, null);
    assert.match(noMatch.bodyText, /Call them on the number they gave/);
    assert.match(noMatch.bodyText, /Confirm who they are/);
    const none = numberRequestEmail({ ...REQUEST, contactId: null, masked: null, reason: 'no-code' }, { email: 'team@ttt.test' }, null);
    assert.match(none.bodyText, /^Hi there,/);
    assert.match(none.bodyText, /Mobile number on the CRM: none/);
    assert.match(none.bodyText, /no client matched/);
});

test('AC 6: the email goes to the broker who owns the client, else the team; it never fails the request', async () => {
    const sent: { to: string; subject: string; bodyText: string }[] = [];
    const base = {
        contactUrl: (id: string) => `https://crm/${id}`,
        teamEmail: 'team@ttt.test',
        sendMail: async (m: { to: string; subject: string; bodyText: string }) => { sent.push(m); return true; },
    };
    const toBroker = claimLinkNotify({ ...base, brokerFor: async () => ({ email: 'marne@ttt.test', firstName: 'Marne' }) });
    assert.deepEqual(await toBroker(REQUEST), { to: 'marne@ttt.test', sent: true });
    const noOwner = claimLinkNotify({ ...base, brokerFor: async () => null });
    assert.deepEqual(await noOwner(REQUEST), { to: 'team@ttt.test', sent: true });
    let asked = false;
    const noMatch = claimLinkNotify({ ...base, brokerFor: async () => { asked = true; return null; } });
    assert.deepEqual(await noMatch({ ...REQUEST, contactId: null, masked: null }), { to: 'team@ttt.test', sent: true });
    assert.equal(asked, false, 'no contact: no broker lookup');
    const crmDown = claimLinkNotify({ ...base, brokerFor: async () => { throw new Error('503'); } });
    assert.deepEqual(await crmDown(REQUEST), { to: 'team@ttt.test', sent: true });
    const nobody = claimLinkNotify({ ...base, teamEmail: null, brokerFor: async () => null });
    assert.deepEqual(await nobody(REQUEST), { to: null, sent: false });
    const refused = claimLinkNotify({ ...base, sendMail: async () => false, brokerFor: async () => null });
    assert.deepEqual(await refused(REQUEST), { to: 'team@ttt.test', sent: false });
    assert.equal(sent.length, 4);
    for (const m of sent) assert.equal(m.to === 'marne@ttt.test' || m.to === 'team@ttt.test', true);
});

test('AC 6: the email never contains the ID number', () => {
    const id = saId('800101500908');
    // The request type has no ID number field; a name or number that happens to hold one is still only what was typed.
    const { bodyText, subject } = numberRequestEmail(REQUEST, { email: 'b@ttt.test' }, 'https://crm/contact-1');
    assert.equal(`${subject}\n${bodyText}`.includes(id), false);
    assert.equal(Object.keys(REQUEST).some((k) => /id.?number/i.test(k)), false);
});

test('the link is off until every setting is there, and says which is missing without its value', () => {
    const full = {
        CLAIMS_CLAIM_LINK: 'dev', CLAIM_LINK_SECRET: 'x'.repeat(32), BULKSMS_USERNAME: 'u', BULKSMS_PASSWORD: 'p',
        SUPABASE_URL: 'https://s', SUPABASE_SERVICE_ROLE_KEY: 'k', CLAIMS_GUIDED_FORM: 'on',
    };
    assert.equal(claimLinkMissing(full, true), null);
    assert.match(claimLinkMissing({ ...full, CLAIMS_CLAIM_LINK: '' }, true)!, /CLAIMS_CLAIM_LINK/);
    assert.match(claimLinkMissing({ ...full, CLAIMS_CLAIM_LINK: 'on' }, true)!, /CLAIMS_CLAIM_LINK/, '"on" needs claims live');
    assert.match(claimLinkMissing({ ...full, CLAIM_LINK_SECRET: 'short' }, true)!, /CLAIM_LINK_SECRET/);
    assert.match(claimLinkMissing({ ...full, BULKSMS_PASSWORD: '' }, true)!, /BULKSMS/);
    assert.match(claimLinkMissing({ ...full, SUPABASE_URL: '' }, true)!, /SUPABASE/);
    assert.match(claimLinkMissing(full, false)!, /guided form/);
    assert.match(claimLinkMissing({ ...full, CLAIMS_GUIDED_FORM: '27820000000' }, true)!, /CLAIMS_GUIDED_FORM/);
    assert.doesNotMatch(claimLinkMissing({ ...full, CLAIM_LINK_SECRET: 'short' }, true)!, /short"/);
});
