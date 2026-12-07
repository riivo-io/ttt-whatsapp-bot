/**
 * TTTFG-5935: the claim link's identity rules (src/shareclaim/otp.ts), the code's SMS (sms.ts), the name-and-number email
 * (email.ts) and who it goes to (services/claimLink.service.ts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    codeAllowance, codeMessage, emailAllowed, guessLimitReached, ipLimitReached, lastThree, newCode, normaliseIdNumber, normaliseMobile,
    MAX_WRONG_CODES_PER_ID_PER_HOUR,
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
    ({ at, kind, session_id: null, ip: '1.2.3.4', id_hash: 'id-a', contact_id: null, detail: {}, ...more });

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

test('AC 4: 60 seconds between codes and 3 codes per ID number an hour', async () => {
    const store = memoryClaimLinkStore();
    assert.deepEqual(await codeAllowance(store, 'id-a', NOW), { ok: true });
    await store.addEvent(ev('code-sent', ago(20)));
    assert.deepEqual(await codeAllowance(store, 'id-a', NOW), { ok: false, reason: 'too-soon', waitSeconds: 40 });
    assert.deepEqual(await codeAllowance(store, 'id-b', NOW), { ok: true }, 'another ID number is not held up');
    store.events.length = 0;
    await store.addEvent(ev('code-sent', ago(3000)));
    await store.addEvent(ev('code-sent', ago(2000)));
    assert.deepEqual(await codeAllowance(store, 'id-a', NOW), { ok: true });
    await store.addEvent(ev('code-sent', ago(1000)));
    assert.deepEqual(await codeAllowance(store, 'id-a', NOW), { ok: false, reason: 'hourly-limit' });
    store.events.shift();
    store.events.unshift(ev('code-sent', ago(3700)));
    assert.deepEqual(await codeAllowance(store, 'id-a', NOW), { ok: true }, 'a code over an hour old no longer counts');
});

test('AC 4: one IP address enters at most 10 ID numbers an hour', async () => {
    const store = memoryClaimLinkStore();
    for (let i = 0; i < 9; i++) await store.addEvent(ev('id-entered', ago(60 * i), { id_hash: `id-${i}` }));
    assert.equal(await ipLimitReached(store, '1.2.3.4', NOW), false);
    await store.addEvent(ev('id-entered', ago(5), { id_hash: 'id-9' }));
    assert.equal(await ipLimitReached(store, '1.2.3.4', NOW), true);
    assert.equal(await ipLimitReached(store, '5.6.7.8', NOW), false);
    assert.equal(await ipLimitReached(store, null, NOW), false);
});

test('wrong codes across sessions for one ID number end them all after 6 in an hour', async () => {
    const store = memoryClaimLinkStore();
    for (let i = 0; i < MAX_WRONG_CODES_PER_ID_PER_HOUR - 1; i++) await store.addEvent(ev('code-failed', ago(i * 60)));
    assert.equal(await guessLimitReached(store, 'id-a', NOW), false);
    await store.addEvent(ev('code-failed', ago(1)));
    assert.equal(await guessLimitReached(store, 'id-a', NOW), true);
});

test('AC 6: one name-and-number email for one ID number in 24 hours; a request that emailed nothing does not count', async () => {
    const store = memoryClaimLinkStore();
    await store.addEvent(ev('number-request', ago(60), { detail: { emailed: false } }));
    assert.equal(await emailAllowed(store, 'id-a', NOW), true);
    await store.addEvent(ev('number-request', ago(23 * 3600), { detail: { emailed: true } }));
    assert.equal(await emailAllowed(store, 'id-a', NOW), false);
    assert.equal(await emailAllowed(store, 'id-b', NOW), true);
    store.events.pop();
    await store.addEvent(ev('number-request', ago(25 * 3600), { detail: { emailed: true } }));
    assert.equal(await emailAllowed(store, 'id-a', NOW), true);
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
    assert.match(bodyText, /Name they gave: Thandi Mokoena/);
    assert.match(bodyText, /Mobile number they gave: 083 555 0101/);
    assert.match(bodyText, /ending in •••887/);
    assert.match(bodyText, /https:\/\/crm\/contact-1/);
    assert.match(bodyText, /Call them on the number they gave/);
    assert.match(bodyText, /Confirm who they are/);
    assert.match(bodyText, /Only then update their mobile number on the CRM/);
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
