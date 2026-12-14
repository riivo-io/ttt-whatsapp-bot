/**
 * TTTFG-5935: the shareable claim link end to end, on a real Express app (listen(0)) with a fake CRM, a fake SMS gateway
 * and the in-memory store. Covers ACs 1 to 8, 10 and 11; AC 9 (the claim's status, channel and owner) is the claims
 * package's openLinkClaim, tested in the agent repo (test/claims-link-open.test.ts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { AHEAD_MINUTES, claimLinkRouter, COOKIE, policyLabel, type ClaimLinkDeps, type NumberRequest, type OpenClaimRef } from '../../src/routes/shareClaim.route';
import { memoryClaimLinkStore } from '../../src/shareclaim/store';
import crypto from 'crypto';
import { normaliseIdNumber } from '../../src/shareclaim/otp';
import {
    BUSY_SCRIPT, BUSY_SCRIPT_HASH, CLAIM_LINK_CSP, codePage, confirmPage, endedPage, errorPage, FONT_ONLOAD_HASH, idPage, laterPage, noCodePage, noPolicyPage,
    numberPage, openClaimPage, policyPage, typePage,
} from '../../src/shareclaim/page';
import { HEAD } from '../../src/claimform/page';
import { sameSite } from '../../src/routes/shareClaim.route';
import type { Policy } from '../../src/departments/insurance/walkthrough';

function saId(first12: string): string {
    for (let c = 0; c <= 9; c++) if (normaliseIdNumber(first12 + c)) return first12 + c;
    throw new Error('no check digit');
}

const ID_CLIENT = saId('800101500908');
const ID_NO_MOBILE = saId('750505400108');
const ID_UNKNOWN = saId('900909500108');
const PHONE = '27821234887';
const MOTOR: Policy = { id: 'pol-motor', providerId: 'prov-1', insurer: 'Santam Ltd', product: 'Motor Vehicle', policyNumber: 'MV-00123456' };
const HOME: Policy = { id: 'pol-home', providerId: 'prov-2', insurer: 'Old Mutual Insure Limited', product: 'Household Contents', policyNumber: 'HH 9981' };

interface World {
    base: string;
    origin: string;
    deps: ClaimLinkDeps;
    store: ReturnType<typeof memoryClaimLinkStore>;
    sms: { to: string; body: string }[];
    requests: NumberRequest[];
    opened: { contactId: string; policy: Policy; claimType: string; formId?: string }[];
    forms: { id: string; label: string }[];
    continued: string[];
    open: OpenClaimRef[];
    policies: Policy[];
    clock: { now: Date };
    close: () => Promise<void>;
}

async function world(o: { policies?: Policy[]; smsOk?: boolean; forms?: { id: string; label: string }[]; formsFail?: boolean } = {}): Promise<World & { gateway: { ok: boolean } }> {
    const store = memoryClaimLinkStore();
    const clock = { now: new Date('2026-12-07T10:00:00Z') };
    const gateway = { ok: o.smsOk ?? true };
    const w = { store, sms: [], requests: [], opened: [], continued: [], open: [], forms: o.forms ?? [], policies: o.policies ?? [MOTOR, HOME], clock, gateway } as unknown as World & { gateway: { ok: boolean } };
    const deps: ClaimLinkDeps = {
        store, secret: 's'.repeat(32), publicUrl: 'http://localhost', now: () => clock.now,
        findClient: async (id) => (id === ID_CLIENT ? { contactId: 'contact-1', mobile: PHONE } : id === ID_NO_MOBILE ? { contactId: 'contact-2', mobile: null } : null),
        sendSms: async (to, body) => { w.sms.push({ to, body }); return gateway.ok; },
        notify: async (r) => { w.requests.push(r); return { to: r.contactId ? 'marne@ttt.test' : 'team@ttt.test', sent: true }; },
        policies: async () => w.policies,
        openClaims: async () => w.open,
        continueClaim: async ({ claimId }) => { w.continued.push(claimId); return { url: `http://localhost/claim-form/continue-${claimId}` }; },
        formChoices: async () => { if (o.formsFail) throw new Error('CRM down'); return w.forms; },
        openClaim: async ({ contactId, policy, claimType, formId }) => {
            w.opened.push({ contactId, policy, claimType, ...(formId ? { formId } : {}) });
            return { claimId: 'claim-new', reference: 'CLM-0001', url: 'http://localhost/claim-form/new-token' };
        },
        contactNumber: '010 000 0000',
    };
    let on = true;
    const app = express();
    app.set('trust proxy', false);
    app.use('/claim', claimLinkRouter(() => (on ? deps : null)));
    app.use('/claim-form', (_req, res) => void res.send('the guided form'));
    const server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    const port = (server.address() as AddressInfo).port;
    Object.assign(w, {
        base: `http://localhost:${port}`, origin: `http://localhost:${port}`, deps,
        close: () => new Promise<void>((r) => server.close(() => r())),
        off: () => { on = false; },
    });
    deps.publicUrl = w.origin;
    return w;
}

/** One browser: keeps its cookie, posts forms from this site, never follows redirects. */
function browser(w: World, ip = '10.0.0.1') {
    let cookie = '';
    const take = (res: Response) => {
        for (const c of res.headers.getSetCookie()) {
            const [pair] = c.split(';');
            const [k, v] = pair.split('=');
            if (k === COOKIE) cookie = v ? pair : '';
        }
    };
    const headers = (extra: Record<string, string> = {}) => ({ ...(cookie ? { cookie } : {}), 'x-forwarded-for': ip, ...extra });
    return {
        get cookie() { return cookie; },
        async get(path = '/claim') {
            const res = await fetch(w.base + path, { headers: headers(), redirect: 'manual' });
            take(res);
            return { res, text: await res.text() };
        },
        async post(path: string, body: Record<string, string> = {}, origin = w.origin) {
            const res = await fetch(w.base + path, {
                method: 'POST', redirect: 'manual', body: new URLSearchParams(body).toString(),
                headers: headers({ 'content-type': 'application/x-www-form-urlencoded', origin }),
            });
            take(res);
            return { res, text: await res.text() };
        },
    };
}

const codeOf = (w: World) => /code is (\d{6})/.exec(w.sms.at(-1)!.body)![1];
const kinds = (w: World) => w.store.events.map((e) => e.kind);
const later = (w: World, seconds: number) => { w.clock.now = new Date(w.clock.now.getTime() + seconds * 1000); };

async function verified(w: World, b = browser(w)) {
    await b.post('/claim/id', { idNumber: ID_CLIENT });
    const r = await b.post('/claim/code', { code: codeOf(w) });
    assert.equal(r.res.status, 303);
    return b;
}

test('AC 1: one link for everyone; its first page asks only for an ID number and shows no client data', async () => {
    const w = await world();
    try {
        const { res, text } = await browser(w).get();
        assert.equal(res.status, 200);
        assert.match(text, /name="idNumber"/);
        assert.equal((text.match(/<input /g) ?? []).length, 1, 'one field');
        assert.doesNotMatch(text, /887|contact-1|Santam|claim-/);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.equal(res.headers.get('referrer-policy'), 'same-origin');
        assert.match(res.headers.get('content-security-policy')!, /default-src 'none'.*form-action 'self'.*frame-ancestors 'none'/);
        const bad = await browser(w).post('/claim/id', { idNumber: '8001015009081' });
        assert.match(bad.text, /isn&#39;t a valid South African ID number/);
        assert.equal(w.sms.length, 0);
    } finally { await w.close(); }
});

test('AC 2: a matched contact with a mobile sees only •••887, and the code goes only to that number', async () => {
    const w = await world();
    try {
        const b = browser(w);
        const { text } = await b.post('/claim/id', { idNumber: ID_CLIENT });
        assert.match(text, /We're sending a one-time code to your mobile number ending in •••887\. If this number is wrong, tap <strong>This isn't my number<\/strong> and your broker will contact you\./);
        assert.doesNotMatch(text, /82123|0821|27821|contact-1/);
        assert.doesNotMatch(/<main[\s\S]*<\/main>/.exec(text)![0], /@/, 'no email address on the page');
        assert.deepEqual(w.sms.map((s) => s.to), [PHONE]);
        const cookie = (await fetch(w.base + '/claim/id', {
            method: 'POST', redirect: 'manual', body: `idNumber=${ID_CLIENT}`,
            headers: { 'content-type': 'application/x-www-form-urlencoded', origin: w.origin },
        })).headers.getSetCookie()[0];
        assert.match(cookie, /HttpOnly/);
        assert.match(cookie, /SameSite=Strict/);
        assert.match(cookie, /Path=\/claim/);
        // Only the cookie's hash is stored.
        const token = decodeURIComponent(b.cookie.split('=')[1]);
        assert.equal([...w.store.sessions.values()].some((s) => s.token_hash === token), false);
        // Nothing stored holds the ID number.
        assert.equal(JSON.stringify([...w.store.sessions.values(), ...w.store.events]).includes(ID_CLIENT), false);
    } finally { await w.close(); }
});

test('AC 3: no match and no mobile show the same page and send no code', async () => {
    const w = await world();
    try {
        const pages: string[] = [];
        for (const id of [ID_UNKNOWN, ID_NO_MOBILE]) {
            const b = browser(w);
            const r = await b.post('/claim/id', { idNumber: id });
            assert.equal(r.res.status, 303);
            pages.push((await b.get()).text);
        }
        assert.equal(pages[0], pages[1]);
        assert.match(pages[0], /We can't send you a code\. Leave your name and mobile number and someone from TTT will contact you\./);
        assert.match(pages[0], /name="name"[\s\S]*name="mobile"/);
        assert.equal(w.sms.length, 0);
    } finally { await w.close(); }
});

test('AC 4: a code works once, and three wrong codes end the session with no claim', async () => {
    const w = await world();
    try {
        const b = browser(w);
        await b.post('/claim/id', { idNumber: ID_CLIENT });
        const right = codeOf(w);
        const wrong = right === '000000' ? '111111' : '000000';
        let r = await b.post('/claim/code', { code: wrong });
        assert.match(r.text, /You have 2 tries left/);
        r = await b.post('/claim/code', { code: wrong });
        assert.match(r.text, /You have 1 try left/);
        r = await b.post('/claim/code', { code: wrong });
        assert.equal(r.res.status, 303);
        assert.match((await b.get()).text, /This session has ended, and no claim was made/);
        // The right code no longer works in the ended session.
        await b.post('/claim/code', { code: right });
        assert.match((await b.get()).text, /This session has ended/);
        assert.equal(w.opened.length, 0);
        assert.deepEqual(kinds(w).filter((k) => k === 'code-failed').length, 3);
        assert.ok(kinds(w).includes('session-ended'));

        // Security fix 8 Dec: a code works only in the session it was sent to. Another browser for the same ID number gets
        // no copy of it (and no second SMS within the minute), so the code can't be guessed from many sessions at once.
        const w2 = await world();
        try {
            const first = browser(w2);
            await first.post('/claim/id', { idNumber: ID_CLIENT });
            const code = codeOf(w2);
            const second = browser(w2);
            const other = await second.post('/claim/id', { idNumber: ID_CLIENT });
            assert.equal(w2.sms.length, 1, 'no second SMS within the minute');
            assert.match(other.text, /less than a minute ago, in another window/);
            await second.post('/claim/code', { code });
            assert.doesNotMatch((await second.get()).text, /What is your claim for\?/, 'the first session\'s code does not work here');
            await first.post('/claim/code', { code });
            assert.match((await first.get()).text, /What is your claim for\?/);
            // Single use: once used, it works nowhere else either.
            const third = browser(w2);
            later(w2, 61);
            await third.post('/claim/id', { idNumber: ID_CLIENT });
            await third.post('/claim/code', { code });
            assert.doesNotMatch((await third.get()).text, /What is your claim for\?/);

            // The same browser sending its ID number again (a reload) carries on with its own session and code: no new SMS.
            const w3 = await world();
            try {
                const b3 = browser(w3);
                await b3.post('/claim/id', { idNumber: ID_CLIENT });
                const again = await b3.post('/claim/id', { idNumber: ID_CLIENT });
                assert.match(again.text, /name="code"/);
                assert.doesNotMatch(again.text, /another window/);
                assert.equal(w3.sms.length, 1);
                await b3.post('/claim/code', { code: codeOf(w3) });
                assert.match((await b3.get()).text, /What is your claim for\?/);
            } finally { await w3.close(); }
        } finally { await w2.close(); }
    } finally { await w.close(); }
});

test('AC 4: a code expires after 10 minutes and ends the session', async () => {
    const w = await world();
    try {
        const b = browser(w);
        await b.post('/claim/id', { idNumber: ID_CLIENT });
        const code = codeOf(w);
        later(w, 10 * 60 + 1);
        await b.post('/claim/code', { code });
        assert.match((await b.get()).text, /This session has ended/);
        assert.equal(w.store.events.find((e) => e.kind === 'session-ended')!.detail.reason, 'code-expired');
    } finally { await w.close(); }
});

test('AC 4, AC 5: Send a new code waits 60 seconds, sends at most 3 an hour, and the old code stops working', async () => {
    const w = await world();
    try {
        const b = browser(w);
        const first = await b.post('/claim/id', { idNumber: ID_CLIENT });
        assert.match(first.text, /Send a new code/);
        assert.match(first.text, /This isn't my number/);
        const old = codeOf(w);
        let r = await b.post('/claim/resend');
        assert.match(r.text, /You can ask for a new code in 60 seconds/);
        assert.equal(w.sms.length, 1);
        later(w, 61);
        r = await b.post('/claim/resend');
        assert.match(r.text, /We sent you a new code/);
        assert.equal(w.sms.length, 2);
        later(w, 61);
        await b.post('/claim/resend');
        assert.equal(w.sms.length, 3);
        later(w, 61);
        r = await b.post('/claim/resend');
        assert.match(r.text, /most codes we can for now/);
        assert.equal(w.sms.length, 3, 'no fourth code in the hour');
        assert.ok(w.sms.every((s) => s.to === PHONE));
        const newest = codeOf(w);
        if (old !== newest) {
            r = await b.post('/claim/code', { code: old });
            assert.match(r.text, /That code isn&#39;t right/);
        }
        await b.post('/claim/code', { code: newest });
        assert.match((await b.get()).text, /What is your claim for\?/);
    } finally { await w.close(); }
});

test('AC 4: a failed SMS says so, is recorded, counts towards the limits and leaves the earlier code working', async () => {
    const w = await world({ smsOk: false });
    try {
        const b = browser(w);
        let r = await b.post('/claim/id', { idNumber: ID_CLIENT });
        assert.match(r.text, /ending in •••887/);
        assert.match(r.text, /We couldn&#39;t send the code just now/);
        assert.deepEqual(kinds(w).filter((k) => k.startsWith('code-')), ['code-send-failed']);
        // Nothing to check yet: no try is used and the session stays.
        r = await b.post('/claim/code', { code: '123456' });
        assert.match(r.text, /There&#39;s no code to check yet/);
        assert.equal(kinds(w).includes('code-failed'), false);
        // The 60 seconds count from the failed send too.
        w.gateway.ok = true;
        r = await b.post('/claim/resend');
        assert.match(r.text, /You can ask for a new code in 60 seconds/);
        later(w, 61);
        await b.post('/claim/resend');
        const good = codeOf(w);
        // A later send that fails leaves that code working.
        later(w, 61);
        w.gateway.ok = false;
        r = await b.post('/claim/resend');
        assert.match(r.text, /We couldn&#39;t send the code just now/);
        assert.doesNotMatch(r.text, /We sent you a new code/);
        // The hour's 3 sends are used up, failed ones included.
        later(w, 61);
        r = await b.post('/claim/resend');
        assert.match(r.text, /most codes we can for now/);
        await b.post('/claim/code', { code: good });
        assert.match((await b.get()).text, /What is your claim for\?/);
    } finally { await w.close(); }
});

test('AC 4: three wrong codes end the session even with new codes in between', async () => {
    const w = await world();
    try {
        const b = browser(w);
        await b.post('/claim/id', { idNumber: ID_CLIENT });
        const wrong = () => (codeOf(w) === '000000' ? '111111' : '000000');
        await b.post('/claim/code', { code: wrong() });
        await b.post('/claim/code', { code: wrong() });
        later(w, 61);
        const r = await b.post('/claim/resend');
        assert.match(r.text, /We sent you a new code/);
        await b.post('/claim/code', { code: wrong() });
        assert.match((await b.get()).text, /This session has ended/);
        assert.equal(w.store.events.filter((e) => e.kind === 'code-failed').length, 3);
    } finally { await w.close(); }
});

test('AC 4: codes posted in parallel get no more than three tries', async () => {
    const w = await world();
    try {
        const b = browser(w);
        await b.post('/claim/id', { idNumber: ID_CLIENT });
        const right = codeOf(w);
        const guesses = Array.from({ length: 20 }, (_, i) => String(i).padStart(6, '0')).filter((g) => g !== right);
        await Promise.all(guesses.map((code) => b.post('/claim/code', { code })));
        assert.equal(w.store.events.filter((e) => e.kind === 'code-failed').length, 3);
        await b.post('/claim/code', { code: right });
        assert.match((await b.get()).text, /This session has ended/);
    } finally { await w.close(); }
});

test('AC 4: after 6 wrong codes for an ID number in an hour, even the right code is refused in a new session', async () => {
    const w = await world();
    try {
        const first = browser(w);
        await first.post('/claim/id', { idNumber: ID_CLIENT });
        const right = codeOf(w);
        const wrong = right === '000000' ? '111111' : '000000';
        for (let i = 0; i < 3; i++) await first.post('/claim/code', { code: wrong });
        later(w, 61);
        const second = browser(w);
        await second.post('/claim/id', { idNumber: ID_CLIENT });
        for (let i = 0; i < 3; i++) await second.post('/claim/code', { code: wrong });
        const third = browser(w);
        later(w, 61);
        await third.post('/claim/id', { idNumber: ID_CLIENT });
        await third.post('/claim/code', { code: codeOf(w) });
        assert.match((await third.get()).text, /This session has ended/);
        assert.equal(kinds(w).includes('code-verified'), false);
    } finally { await w.close(); }
});

test('AC 4: with no code allowed, the ID page leads to a try-later page, not a code page', async () => {
    const w = await world();
    try {
        const b = browser(w);
        await b.post('/claim/id', { idNumber: ID_CLIENT });
        await b.post('/claim/code', { code: codeOf(w) });
        // Used at once; a new visit within the 60 seconds can't get a code yet: it is told when it can ask for its own.
        const again = await browser(w).post('/claim/id', { idNumber: ID_CLIENT });
        assert.match(again.text, /less than a minute ago[\s\S]*Send a new code here in \d+ seconds/);
        assert.equal(w.sms.length, 1);
        later(w, 61);
        const b2 = browser(w);
        await b2.post('/claim/id', { idNumber: ID_CLIENT });
        later(w, 61);
        await b2.post('/claim/resend');
        assert.equal(w.sms.length, 3);
        // Once that code has expired, the hour's 3 codes are used: no code page, no fourth code.
        later(w, 10 * 60 + 1);
        const done = await browser(w).post('/claim/id', { idNumber: ID_CLIENT });
        assert.match(done.text, /most codes we can for this ID number for now\. Please try again later/);
        assert.doesNotMatch(done.text, /name="code"/);
        assert.equal(w.sms.length, 3);
    } finally { await w.close(); }
});

test('AC 4: one IP address enters at most 10 ID numbers an hour', async () => {
    const w = await world();
    try {
        for (let i = 0; i < 10; i++) {
            const r = await browser(w, '10.9.9.9').post('/claim/id', { idNumber: ID_UNKNOWN });
            assert.equal(r.res.status, 303);
        }
        const blocked = await browser(w, '10.9.9.9').post('/claim/id', { idNumber: ID_CLIENT });
        assert.equal(blocked.res.status, 429);
        assert.equal(w.sms.length, 0);
        const other = await browser(w, '10.9.9.10').post('/claim/id', { idNumber: ID_CLIENT });
        assert.equal(other.res.status, 200);
        later(w, 3601);
        assert.equal((await browser(w, '10.9.9.9').post('/claim/id', { idNumber: ID_UNKNOWN })).res.status, 303);
    } finally { await w.close(); }
});

test('AC 5, AC 6: This isn\'t my number takes a name and number, emails once a day, sends no code and changes nothing', async () => {
    const w = await world();
    try {
        const b = browser(w);
        await b.post('/claim/id', { idNumber: ID_CLIENT });
        const form = await b.get('/claim/number');
        assert.match(form.text, /name="name"[\s\S]*name="mobile"/);
        let r = await b.post('/claim/number', { name: 'Thandi', mobile: 'call me' });
        assert.match(r.text, /Please enter a mobile number we can call/);
        r = await b.post('/claim/number', { name: 'Thandi Mokoena', mobile: '083 555 0101' });
        assert.equal(r.res.status, 303);
        const thanks = (await b.get()).text;
        assert.match(thanks, /Thanks\. Your broker will contact you on this number\./);
        assert.equal(w.sms.length, 1, 'no code to the new number');
        assert.deepEqual(w.requests, [{ name: 'Thandi Mokoena', mobile: '0835550101', contactId: 'contact-1', masked: '887', reason: 'wrong-number' }]);
        assert.equal(w.opened.length, 0);
        const ev = w.store.events.find((e) => e.kind === 'number-request')!;
        assert.equal(ev.detail.emailTo, 'marne@ttt.test');
        assert.equal(ev.detail.emailed, true);
        assert.equal(JSON.stringify(ev).includes('083 555 0101'), false, 'the typed number is not in the audit');

        // A second request for the same ID number in 24 hours: the same thank-you, no second email.
        later(w, 120);
        const again = browser(w);
        await again.post('/claim/id', { idNumber: ID_CLIENT });
        await again.post('/claim/number', { name: 'Thandi', mobile: '0835550101' });
        assert.equal((await again.get()).text, thanks);
        assert.equal(w.requests.length, 1);
        assert.equal(w.store.events.filter((e) => e.kind === 'number-request').at(-1)!.detail.skipped, 'daily-limit');

        // No match (AC 3's form): the same thank-you; the team is emailed.
        const stranger = browser(w);
        await stranger.post('/claim/id', { idNumber: ID_UNKNOWN });
        await stranger.post('/claim/number', { name: 'Sipho', mobile: '+27 72 000 1111' });
        assert.equal((await stranger.get()).text, thanks);
        assert.deepEqual(w.requests.at(-1), { name: 'Sipho', mobile: '+27720001111', contactId: null, masked: null, reason: 'no-code' });
        assert.equal(w.store.events.filter((e) => e.kind === 'number-request').at(-1)!.detail.emailTo, 'team@ttt.test');
    } finally { await w.close(); }
});

test('AC 7: the claim type, then only the policies that fit, each as insurer · cover type · policy number', async () => {
    const w = await world();
    try {
        const b = await verified(w);
        const types = (await b.get()).text;
        assert.match(types, /Car accident[\s\S]*Car stolen or hijacked[\s\S]*Windscreen[\s\S]*Household/);
        await b.post('/claim/type', { type: '0' });
        const pols = (await b.get()).text;
        assert.match(pols, /<b>Santam<\/b><small>Motor Vehicle · <span class="num">MV-00123456<\/span><\/small>/);
        assert.doesNotMatch(pols, /Household Contents/);
        assert.equal(policyLabel(HOME), 'Old Mutual Insure · Household Contents · HH 9981');
        // Another type.
        await b.get('/claim/type');
        await b.post('/claim/type', { type: '3' });
        const home = (await b.get()).text;
        assert.match(home, /<b>Old Mutual Insure<\/b><small>Household Contents · <span class="num">HH 9981<\/span><\/small>/);
        assert.doesNotMatch(home, /Motor Vehicle/);
        // A policy that doesn't fit can't be chosen by posting its id.
        const r = await b.post('/claim/policy', { policy: MOTOR.id });
        assert.match(r.text, /Please pick one of your policies/);
    } finally { await w.close(); }
});

test('AC 7: no fitting policy shows the contact-TTT message and creates nothing', async () => {
    const w = await world({ policies: [HOME] });
    try {
        const b = await verified(w);
        await b.post('/claim/type', { type: '0' });
        const r = await b.get();
        assert.match(r.text, /We couldn't find a policy of yours for this kind of claim\. Please contact TTT on 010 000 0000/);
        const start = await b.post('/claim/start', { policy: HOME.id });
        assert.equal(start.res.status, 200);
        assert.equal(w.opened.length, 0);
    } finally { await w.close(); }
});

test('AC 8: an open claim on the policy is offered to continue, and no second claim is created', async () => {
    const w = await world();
    try {
        w.open.push({ id: 'claim-old', reference: 'CLM-0042', policyId: MOTOR.id });
        const b = await verified(w);
        await b.post('/claim/type', { type: '0' });
        const r = await b.post('/claim/policy', { policy: MOTOR.id });
        assert.match(r.text, /Claim CLM-0042 is still open on this policy/);
        assert.match(r.text, /Carry on with CLM-0042/);
        // Even a direct start for that policy goes nowhere new.
        const start = await b.post('/claim/start', { policy: MOTOR.id });
        assert.match(start.text, /Carry on with CLM-0042/);
        assert.equal(w.opened.length, 0);
        // Another client's claim can't be continued by id.
        let c = await b.post('/claim/continue', { claim: 'someone-elses' });
        assert.equal(c.res.headers.get('location'), '/claim');
        c = await b.post('/claim/continue', { claim: 'claim-old' });
        assert.equal(c.res.status, 303);
        assert.equal(c.res.headers.get('location'), 'http://localhost/claim-form/continue-claim-old');
        assert.deepEqual(w.continued, ['claim-old']);
        assert.equal(w.opened.length, 0);
        assert.ok(kinds(w).includes('claim-continued'));
    } finally { await w.close(); }
});

test('AC 9, AC 10: confirming opens one claim on that client and policy and goes straight to the guided form', async () => {
    const w = await world();
    try {
        const b = await verified(w);
        await b.post('/claim/type', { type: '1' });
        const confirm = await b.post('/claim/policy', { policy: MOTOR.id });
        assert.match(confirm.text, /<span>Claim type<\/span><b>Car stolen or hijacked<\/b><\/div><div><span>Policy<\/span><b>Santam · Motor Vehicle · MV-00123456<\/b>/);
        const [one, two] = await Promise.all([b.post('/claim/start', { policy: MOTOR.id }), b.post('/claim/start', { policy: MOTOR.id })]);
        assert.deepEqual(w.opened, [{ contactId: 'contact-1', policy: MOTOR, claimType: 'Motor theft' }], 'a double tap opens one claim');
        const go = [one, two].find((r) => r.res.headers.get('location')?.includes('/claim-form/'))!;
        assert.equal(go.res.headers.get('location'), 'http://localhost/claim-form/new-token');
        // Back on the link later: it goes on to the same claim's form, never a new claim.
        const back = await b.get();
        assert.equal(back.res.headers.get('location'), 'http://localhost/claim-form/continue-claim-new');
        assert.equal(w.opened.length, 1);
        assert.ok(kinds(w).includes('claim-opened'));
    } finally { await w.close(); }
});

test('a POST from another site is refused, and the link is off without its settings', async () => {
    const w = await world();
    try {
        const r = await browser(w).post('/claim/id', { idNumber: ID_CLIENT }, 'https://evil.example');
        assert.equal(r.res.status, 403);
        assert.equal(w.sms.length, 0);
        assert.equal(w.store.events.length, 0);
        (w as unknown as { off: () => void }).off();
        const off = await browser(w).get();
        assert.equal(off.res.status, 404);
        assert.match(off.text, /Claims can't be started here right now/);
    } finally { await w.close(); }
});

test('AC 11: every ID number, code sent, failed code and request is recorded with time, IP, contact and email recipient', async () => {
    const w = await world();
    try {
        const b = browser(w, '196.25.1.1');
        await b.post('/claim/id', { idNumber: ID_CLIENT });
        await b.post('/claim/code', { code: codeOf(w) === '999999' ? '888888' : '999999' });
        await b.post('/claim/number', { name: 'Thandi', mobile: '0835550101' });
        await browser(w, '196.25.1.2').post('/claim/id', { idNumber: ID_UNKNOWN });
        const byKind = (k: string) => w.store.events.filter((e) => e.kind === k);
        assert.equal(byKind('id-entered').length, 2);
        assert.equal(byKind('code-sent').length, 1);
        assert.equal(byKind('code-failed').length, 1);
        assert.equal(byKind('number-request').length, 1);
        for (const e of w.store.events) {
            assert.match(e.at, /^2026-12-07T10:00:00/);
            assert.ok(e.ip === '196.25.1.1' || e.ip === '196.25.1.2');
            assert.match(e.id_hash!, /^[0-9a-f]{64}$/);
        }
        assert.equal(byKind('id-entered')[0].contact_id, 'contact-1');
        assert.equal(byKind('id-entered')[1].contact_id, null);
        assert.equal(byKind('code-failed')[0].contact_id, 'contact-1');
        assert.equal(byKind('number-request')[0].detail.emailTo, 'marne@ttt.test');
        // An ID number that isn't valid, and one this IP may no longer try, are recorded too.
        await browser(w, '196.25.1.1').post('/claim/id', { idNumber: '8001015009081' });
        const invalid = byKind('id-entered').at(-1)!;
        assert.deepEqual(invalid.detail, { valid: false });
        assert.equal(invalid.ip, '196.25.1.1');
        assert.match(invalid.id_hash!, /^[0-9a-f]{64}$/);
        for (let i = 0; i < 10; i++) await browser(w, '196.25.1.9').post('/claim/id', { idNumber: ID_UNKNOWN });
        const r = await browser(w, '196.25.1.9').post('/claim/id', { idNumber: ID_CLIENT });
        assert.equal(r.res.status, 429);
        const blocked = byKind('id-entered').at(-1)!;
        assert.deepEqual(blocked.detail, { blocked: 'ip-limit' });
        assert.equal(blocked.ip, '196.25.1.9');
        const all = JSON.stringify(w.store.events);
        assert.equal(all.includes(ID_CLIENT) || all.includes(ID_UNKNOWN) || all.includes('8001015009081'), false, 'no ID number in the audit');
        assert.equal(all.includes(codeOf(w)), false, 'no code in the audit');
    } finally { await w.close(); }
});

test('a POST from the host the page was served on is accepted (a custom domain), any other origin is not', () => {
    assert.equal(sameSite('https://tina.azurewebsites.net', 'https://tina.azurewebsites.net', 'claims.ttt-tax.co.za'), true);
    assert.equal(sameSite('https://claims.ttt-tax.co.za', 'https://tina.azurewebsites.net', 'claims.ttt-tax.co.za'), true);
    assert.equal(sameSite('https://evil.example', 'https://tina.azurewebsites.net', 'claims.ttt-tax.co.za'), false);
    assert.equal(sameSite('null', 'https://tina.azurewebsites.net', 'claims.ttt-tax.co.za'), false);
    assert.equal(sameSite('https://claims.ttt-tax.co.za', 'https://tina.azurewebsites.net', undefined), false);
});

test("the claim form's font loader and the busy script are allowed by their hashes only: no other script runs", () => {
    const handler = /onload="([^"]+)"/.exec(HEAD('x'))![1];
    const hash = `'sha256-${crypto.createHash('sha256').update(handler).digest('base64')}'`;
    assert.equal(hash, FONT_ONLOAD_HASH);
    const inline = /<script>([\s\S]*?)<\/script>/.exec(idPage())![1];
    assert.equal(inline, BUSY_SCRIPT);
    assert.equal(`'sha256-${crypto.createHash('sha256').update(inline).digest('base64')}'`, BUSY_SCRIPT_HASH);
    assert.match(CLAIM_LINK_CSP, new RegExp(`script-src 'unsafe-hashes' ${FONT_ONLOAD_HASH.replace(/[+/]/g, '\\$&')} ${BUSY_SCRIPT_HASH.replace(/[+/]/g, '\\$&')}(;|$)`));
    assert.doesNotMatch(CLAIM_LINK_CSP, /unsafe-inline'[^;]*script|script-src[^;]*unsafe-inline/);
    // One script element on a page, and no src: nothing is loaded from elsewhere.
    assert.equal((idPage().match(/<script/g) ?? []).length, 1);
});

test('Developer test 8 Dec: every button that goes to the server says what is happening while it does', () => {
    const pages = [
        idPage(), codePage('887'), noCodePage(), numberPage(), endedPage(), laterPage('x'), typePage([{ title: 'Car accident', description: 'd' }]),
        policyPage('Car accident', [{ id: 'p1', insurer: 'Santam', cover: 'Motor', number: 'MV-1' }]), noPolicyPage(), openClaimPage('CLM-1', 'c1'),
        confirmPage('Car accident', { id: 'p1', label: 'Santam · Motor · MV-1' }), errorPage(),
    ];
    for (const p of pages) {
        for (const b of p.match(/<button [^>]*>/g) ?? []) assert.match(b, / data-busy="[^"]+"/, b);
        for (const a of p.match(/<a class="btn[^>]*>/g) ?? []) assert.match(a, / data-busy="[^"]+"/, a);
        assert.match(p, /<script>/);
    }
    assert.match(codePage('887'), /data-busy="Checking your code…">Continue</);
    assert.match(confirmPage('Car accident', { id: 'p1', label: 'x' }), /data-busy="Starting your claim…">Start my claim</);
    // A second tap does nothing while the first is under way, and a page brought back with Back is usable again.
    assert.match(BUSY_SCRIPT, /if\(busy\)\{e\.preventDefault\(\);return;\}/);
    assert.match(BUSY_SCRIPT, /pageshow[\s\S]*persisted\)reset\(\)/);
    assert.match(idPage(), /\.btn \.spin \{[^}]*animation:cl-spin/);
});

test("Developer test 8 Dec: once the code is right the client's policies and open claims are read once, and a claim is started on a fresh read of the open claims", async () => {
    const w = await world();
    const calls = { policies: 0, open: 0 };
    const policies = w.deps.policies, openClaims = w.deps.openClaims;
    w.deps.policies = async (c) => { calls.policies++; return policies(c); };
    w.deps.openClaims = async (c) => { calls.open++; return openClaims(c); };
    try {
        const b = await verified(w);
        assert.deepEqual(calls, { policies: 1, open: 1 }, 'both read as soon as the code is right');
        assert.match((await b.get()).text, /What is your claim for\?/);
        await b.post('/claim/type', { type: '0' });
        assert.match((await b.get()).text, /Which policy is this claim on\?/);
        const confirm = await b.post('/claim/policy', { policy: MOTOR.id });
        assert.match(confirm.text, /Start my claim/);
        assert.deepEqual(calls, { policies: 1, open: 1 }, 'the type, policy and confirm pages use what was read');
        // Another tab opened a claim on the policy meanwhile: Start reads the open claims again and offers that one.
        w.open.push({ id: 'claim-other-tab', reference: 'CLM-0999', policyId: MOTOR.id });
        const start = await b.post('/claim/start', { policy: MOTOR.id });
        assert.match(start.text, /Claim CLM-0999 is still open/);
        assert.equal(w.opened.length, 0);
        assert.equal(calls.open, 2);
        // After AHEAD_MINUTES the policies are read again.
        later(w, AHEAD_MINUTES * 60 + 1);
        await b.get();
        assert.equal(calls.policies, 2);
    } finally { await w.close(); }
});

test('Developer test 8 Dec: a policies read that failed is tried again on the next page, not kept', async () => {
    const w = await world();
    let fail = true;
    const policies = w.deps.policies;
    w.deps.policies = async (c) => { if (fail) throw new Error('CRM busy'); return policies(c); };
    try {
        const b = await verified(w);
        await b.post('/claim/type', { type: '0' });
        const r = await b.get();
        assert.equal(r.res.status, 500);
        fail = false;
        assert.match((await b.get()).text, /Which policy is this claim on\?/);
    } finally { await w.close(); }
});

test('Developer test 7 Dec: each choice is a card with its marker beside the text, no ring after a tap, and a centred card on a laptop', () => {
    const types = typePage([{ title: 'Car accident', description: 'Your car was in an accident or damaged' }]);
    // The radio, then the marker, then the text, all inside one row (flex row), so the marker sits beside the text.
    assert.match(types, /<label class="choice"><input type="radio" name="type" value="0" required><span class="mark" aria-hidden="true"><\/span><span class="txt"><b>Car accident<\/b><small>Your car was in an accident or damaged<\/small><\/span><\/label>/);
    assert.match(types, /label\.choice \{[^}]*display:flex; flex-direction:row; align-items:center;/);
    // No outline round the radio after a tap: the ring is for the keyboard only (:focus-visible).
    assert.doesNotMatch(types, /\.body input:focus \{/);
    assert.match(types, /label\.choice:has\(input:focus-visible\)/);
    // The pick shows on the marker without CSS :has (older phones), through the sibling selector.
    assert.match(types, /\.choice input:checked \+ \.mark \{ border-color:var\(--accent\); background-color:var\(--accent\);/);
    // A laptop: the page is a card centred on the screen, and the text is larger.
    assert.match(types, /<body class="cl">/);
    assert.match(types, /@media \(min-width:720px\) \{\s*body\.cl \{ display:grid; place-items:center;/);
    // One policy is picked for the client.
    const one = policyPage('Car accident', [{ id: 'p1', insurer: 'Discovery Insure', cover: 'Motor', number: 'DI-LINK-0195' }]);
    assert.match(one, /value="p1" checked required/);
    assert.match(one, /<b>Discovery Insure<\/b><small>Motor · <span class="num">DI-LINK-0195<\/span><\/small>/);
});

// 14 Dec 2026 (the user): the link is the main way in, so the client picks the insurer's form themselves.
const HOWDIE_FORMS = [
    { id: 'form-property', label: 'Home or belongings: lost, stolen or damaged' },
    { id: 'form-geyser', label: 'Burst or leaking geyser' },
];

test('forms: with several forms for the kind of claim the confirm page asks what happened, the first ticked', async () => {
    const w = await world({ forms: HOWDIE_FORMS });
    try {
        const b = await verified(w);
        await b.post('/claim/type', { type: '3' });
        const r = await b.post('/claim/policy', { policy: HOME.id });
        assert.match(r.text, /What happened\?/);
        assert.match(r.text, /<input type="radio" name="form" value="form-property" checked required>/);
        assert.match(r.text, /name="form" value="form-geyser" required>/);
        assert.match(r.text, /Burst or leaking geyser/);
    } finally { await w.close(); }
});

test('forms: the picked form goes to the claim; a form that is not one of them, or none, opens nothing', async () => {
    const w = await world({ forms: HOWDIE_FORMS });
    try {
        const b = await verified(w);
        await b.post('/claim/type', { type: '3' });
        const none = await b.post('/claim/start', { policy: HOME.id });
        assert.match(none.text, /Please pick what happened/);
        const wrong = await b.post('/claim/start', { policy: HOME.id, form: 'form-of-another-insurer' });
        assert.match(wrong.text, /Please pick what happened/);
        assert.equal(w.opened.length, 0);
        const ok = await b.post('/claim/start', { policy: HOME.id, form: 'form-geyser' });
        assert.equal(ok.res.status, 303);
        assert.deepEqual(w.opened.map((o) => o.formId), ['form-geyser']);
    } finally { await w.close(); }
});

test('forms: one form, no forms, or a CRM read that fails: no question, and the usual form', async () => {
    for (const o of [{ forms: [HOWDIE_FORMS[0]] }, { forms: [] }, { forms: HOWDIE_FORMS, formsFail: true }]) {
        const w = await world(o);
        try {
            const b = await verified(w);
            await b.post('/claim/type', { type: '3' });
            const r = await b.post('/claim/policy', { policy: HOME.id });
            assert.doesNotMatch(r.text, /What happened/);
            const start = await b.post('/claim/start', { policy: HOME.id, form: 'form-geyser' });
            assert.equal(start.res.status, 303);
            assert.equal(w.opened[0].formId, undefined);
        } finally { await w.close(); }
    }
});
