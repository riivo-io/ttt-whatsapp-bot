/**
 * TTTFG-5935: TTT's shareable claim link. One address for every client (the website, an email signature, a broker's
 * message): an SA ID number, a one-time code sent by SMS to the mobile number on the client's CRM contact, the claim type,
 * the policy, and then the same guided claim form Tina sends (/claim-form/<token>).
 *
 *   GET  /claim            the step this browser's session is on (the ID page when it has none)
 *   POST /claim/id         { idNumber }                    AC 1-4
 *   POST /claim/code       { code }                        AC 4
 *   POST /claim/resend                                     AC 4, AC 5
 *   GET  /claim/number     the name-and-number form        AC 5
 *   POST /claim/number     { name, mobile }                AC 5, AC 6
 *   POST /claim/type       { type }  GET /claim/type: pick again   AC 7
 *   POST /claim/policy     { policy }                      AC 7, AC 8
 *   POST /claim/continue   { claim }                       AC 8
 *   POST /claim/start      { policy }                      AC 9, AC 10
 *   POST /claim/restart    a new session
 *
 * The session is an httpOnly, SameSite=Strict cookie of which only the SHA-256 is stored. Every POST must come from this
 * site (Origin). Each step is recorded in claim_link_events (AC 11) and the limits are counted from there (AC 4, AC 6).
 * Mounted before the global express.json(): it reads its own small form bodies.
 *
 * Speed (the user, 8 Dec 2026: the steps before the form were slow). The store and the CRM are each about 250 ms away, so a
 * step's reads that don't depend on each other go at the same time, and so do its writes. Once the code is right, the
 * client's policies and open claims are loaded in the background and kept for the session for a few minutes, so the claim
 * type, policy and confirm pages don't wait on the CRM. Starting or carrying on a claim reads the open claims again.
 */
import express, { Router, type Request, type Response } from 'express';
import crypto from 'crypto';
import { CLAIM_CATEGORIES, policiesFor, type ClaimType, type Policy } from '../departments/insurance/walkthrough';
import { shortInsurer } from '../departments/insurance/claim';
import { clientIp } from './signing.route';
import {
    codeAllowance, codeHash, codeMessage, CODE_MINUTES, emailAllowed, hmac, ipLimitReached, lastThree, MAX_WRONG_CODES,
    MAX_WRONG_CODES_PER_ID_PER_HOUR, newCode, normaliseIdNumber, RESEND_AFTER_SECONDS, sameHash, SESSION_MINUTES, sha256, wrongCodes,
    type CodeAllowance,
} from '../shareclaim/otp';
import {
    busyPage, CLAIM_LINK_CSP, codePage, confirmPage, endedPage, errorPage, idPage, laterPage, noCodePage, noPolicyPage, numberPage, offPage, openClaimPage,
    policyPage, thanksPage, typePage, type PolicyChoice,
} from '../shareclaim/page';
import type { NumberRequest } from '../shareclaim/email';
import type { SendSms } from '../shareclaim/sms';
import type { ClaimLinkEvent, ClaimLinkSession, ClaimLinkStore } from '../shareclaim/store';

export type { NumberRequest };

export const COOKIE = 'ttt_claim_link';
/** claim_id while the claim is being made, so a double tap can't make two. */
const OPENING = 'opening';
/** How long a verified session's policies and open claims are kept before they are read again. */
export const AHEAD_MINUTES = 5;
/** At most this many sessions' prefetched lists are held; the oldest goes first. */
const AHEAD_MAX = 500;

export interface OpenClaimRef { id: string; reference: string; policyId?: string }

export interface ClaimLinkDeps {
    store: ClaimLinkStore;
    /** CLAIM_LINK_SECRET: the key of every ID-number and code hash. */
    secret: string;
    /** Where the link is served (https://host): POSTs must come from it, and the cookie is Secure on https. */
    publicUrl: string;
    now?: () => Date;
    /** The one active CRM contact with this ID number and their mobile (null: none on file); null when none or several match. */
    findClient(idNumber: string): Promise<{ contactId: string; mobile: string | null } | null>;
    sendSms: SendSms;
    /** Emails the request (AC 6) and says who it went to. Never throws for a refused send: `sent: false`. */
    notify(request: NumberRequest): Promise<{ to: string | null; sent: boolean }>;
    /** The contact's active policies. */
    policies(contactId: string): Promise<Policy[]>;
    /** The contact's open claims. */
    openClaims(contactId: string): Promise<OpenClaimRef[]>;
    /** A fresh guided-form link for an open claim of this contact (AC 8). */
    continueClaim(input: { claimId: string; contactId: string; phone: string }): Promise<{ url: string }>;
    /** Opens the claim (AC 9) and its guided form (AC 10). */
    openClaim(input: { contactId: string; phone: string; policy: Policy; claimType: ClaimType }): Promise<{ claimId: string; reference: string; url: string }>;
    /** A number the client can call TTT on, when there is one (the no-policy page). */
    contactNumber?: string | null;
}

/**
 * AC 7: insurer, cover type and the policy number. The user (7 Dec 2026): the client has proved who they are with the code
 * by now, so the number is shown whole rather than as its last 4 characters.
 */
export function policyChoice(p: Policy): PolicyChoice {
    return { id: p.id, insurer: shortInsurer(p.insurer), cover: p.product, number: p.policyNumber.trim() };
}

/** AC 9's confirm page: the chosen policy on one line, insurer · cover type · the whole policy number. */
export function policyLabel(p: Pick<Policy, 'insurer' | 'product' | 'policyNumber'>): string {
    return [shortInsurer(p.insurer), p.product, p.policyNumber.trim()].filter(Boolean).join(' · ');
}

function privateHeaders(res: Response) {
    res.set({
        'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex, nofollow', 'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CLAIM_LINK_CSP,
    });
}

/** A POST's Origin is this site's: SIGNING_PUBLIC_URL's origin, or the host the request was made to. */
export function sameSite(origin: string, publicUrl: string, host: string | undefined): boolean {
    let o: URL;
    try { o = new URL(origin); } catch { return false; }
    return o.origin === new URL(publicUrl).origin || (!!host && o.host === host.toLowerCase());
}

function readCookie(req: Request): string | null {
    for (const part of String(req.headers.cookie ?? '').split(';')) {
        const [k, ...v] = part.trim().split('=');
        if (k === COOKIE) return decodeURIComponent(v.join('='));
    }
    return null;
}

export function claimLinkRouter(getDeps: () => ClaimLinkDeps | null): Router {
    const router = Router();
    const form = express.urlencoded({ extended: false, limit: '4kb' });
    // The claims package's rule: a policy whose name doesn't say what it covers ("Personal") fits any claim type.
    const fitting = (p: Policy[], t: ClaimType) => policiesFor(p, t);

    /**
     * The verified session's policies and open claims, loaded once and kept for AHEAD_MINUTES (per Tina instance). A read
     * that fails is not kept, so the next step tries again.
     */
    type Ahead = { at: number; policies?: Promise<Policy[]>; open?: Promise<OpenClaimRef[]> };
    const ahead = new Map<string, Ahead>();
    function kept<K extends 'policies' | 'open'>(d: ClaimLinkDeps, s: ClaimLinkSession, key: K, load: () => NonNullable<Ahead[K]>): NonNullable<Ahead[K]> {
        const now = nowOf(d).getTime();
        let entry = ahead.get(s.id);
        if (!entry || now - entry.at > AHEAD_MINUTES * 60_000) {
            ahead.delete(s.id);
            for (const [k, v] of ahead) if (now - v.at > AHEAD_MINUTES * 60_000) ahead.delete(k);
            while (ahead.size >= AHEAD_MAX) ahead.delete(ahead.keys().next().value!);
            entry = { at: now };
            ahead.set(s.id, entry);
        }
        const hit = entry[key];
        if (hit) return hit;
        const p = load();
        entry[key] = p;
        p.catch(() => {
            const e = ahead.get(s.id);
            if (e?.[key] === p) delete e[key];
        });
        return p;
    }
    const policiesOf = (d: ClaimLinkDeps, s: ClaimLinkSession) => kept(d, s, 'policies', () => d.policies(s.contact_id!));
    /** `fresh`: read again (starting or carrying on a claim), and keep the new list. */
    const openClaimsOf = (d: ClaimLinkDeps, s: ClaimLinkSession, fresh = false) => {
        const e = ahead.get(s.id);
        if (fresh && e) delete e.open;
        return kept(d, s, 'open', () => d.openClaims(s.contact_id!));
    };
    /** Starts both reads for a session that has just been verified, without waiting for them. */
    function loadAhead(d: ClaimLinkDeps, s: ClaimLinkSession) {
        policiesOf(d, s).catch((e) => console.error('[ClaimLink] policies (ahead) failed:', (e as Error).message));
        openClaimsOf(d, s).catch((e) => console.error('[ClaimLink] open claims (ahead) failed:', (e as Error).message));
    }

    router.use((req, res, next) => {
        privateHeaders(res);
        const d = getDeps();
        if (!d) return void res.status(404).type('html').send(offPage());
        if (req.method === 'POST') {
            // Forms post only from this site. Browsers send Origin on a POST; a different one is someone else's page.
            // The host the page was served on counts too (a custom domain in front of SIGNING_PUBLIC_URL's host).
            const origin = req.headers.origin;
            if (origin && !sameSite(origin, d.publicUrl, req.headers.host)) return void res.status(403).type('html').send(errorPage());
        }
        res.locals.deps = d;
        next();
    });

    const deps = (res: Response) => res.locals.deps as ClaimLinkDeps;
    const nowOf = (d: ClaimLinkDeps) => d.now?.() ?? new Date();
    const html = (res: Response, body: string, status = 200) => void res.status(status).type('html').send(body);
    const see = (res: Response, to = '/claim') => void res.redirect(303, to);

    const event = (d: ClaimLinkDeps, req: Request, s: { id: string | null; id_hash: string; contact_id: string | null } | null, kind: ClaimLinkEvent['kind'], detail: Record<string, unknown> = {}) =>
        d.store.addEvent({ at: nowOf(d).toISOString(), kind, session_id: s?.id ?? null, ip: clientIp(req), id_hash: s?.id_hash ?? null, contact_id: s?.contact_id ?? null, detail });

    function setCookie(d: ClaimLinkDeps, res: Response, token: string) {
        const secure = d.publicUrl.startsWith('https://') ? '; Secure' : '';
        res.append('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; Path=/claim; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MINUTES * 60}${secure}`);
    }
    function clearCookie(res: Response) {
        res.append('Set-Cookie', `${COOKIE}=; Path=/claim; HttpOnly; SameSite=Strict; Max-Age=0`);
    }

    /** This browser's session, or null. An expired one is ended first. */
    async function session(d: ClaimLinkDeps, req: Request): Promise<ClaimLinkSession | null> {
        const token = readCookie(req);
        if (!token) return null;
        const s = await d.store.sessionByToken(sha256(token));
        if (!s) return null;
        if (s.status !== 'ended' && Date.parse(s.expires_at) <= nowOf(d).getTime()) {
            await end(d, req, s, 'session-expired');
            return { ...s, status: 'ended', code_hash: null };
        }
        return s;
    }

    async function end(d: ClaimLinkDeps, req: Request, s: ClaimLinkSession, why: string) {
        await d.store.updateSession(s.id, { status: 'ended', code_hash: null });
        await event(d, req, s, 'session-ended', { reason: why });
    }

    /**
     * Sends a code to the session's number, or says why not (AC 4). A send the gateway refuses is recorded as such, counts
     * towards the limits, leaves the earlier code working and is said on the page. The session's wrong-code count is never
     * reset: three wrong codes end it, however many codes were sent.
     */
    /**
     * `pre.allowance`: the limits, already read alongside the step's other reads. `pre.saved`: the session's row is still
     * being written (the ID page writes it while the SMS goes); the code is saved on it only once it is there.
     */
    async function sendCode(d: ClaimLinkDeps, req: Request, s: ClaimLinkSession, pre: { allowance?: CodeAllowance; saved?: Promise<unknown> } = {}): Promise<{ sent: boolean; refused?: 'too-soon' | 'hourly-limit'; info?: string }> {
        const allowed = pre.allowance ?? await codeAllowance(d.store, s.id_hash, nowOf(d));
        if (!allowed.ok) {
            return { sent: false, refused: allowed.reason, info: allowed.reason === 'too-soon'
                ? `You can ask for a new code in ${allowed.waitSeconds} seconds.`
                : "We've sent the most codes we can for now. Please use the last code we sent, or try again in an hour." };
        }
        const code = newCode();
        const expires = new Date(nowOf(d).getTime() + CODE_MINUTES * 60_000).toISOString();
        if (!(await d.sendSms(s.phone!, codeMessage(code)))) {
            await Promise.all([pre.saved, event(d, req, s, 'code-send-failed', { channel: 'sms' })]);
            return { sent: false, info: `We couldn't send the code just now. Please tap Send a new code in ${RESEND_AFTER_SECONDS} seconds.` };
        }
        await pre.saved;
        // The new code replaces every earlier one for this ID number, in this session and any other: the others are
        // cleared while this one is saved.
        await Promise.all([
            d.store.clearCodes(s.id_hash, s.id),
            d.store.updateSession(s.id, { code_hash: codeHash(d.secret, s.id_hash, code), code_expires_at: expires }),
            event(d, req, s, 'code-sent', { channel: 'sms' }),
        ]);
        return { sent: true };
    }

    async function render(d: ClaimLinkDeps, req: Request, res: Response, s: ClaimLinkSession | null, problem?: string) {
        if (!s) return html(res, idPage(problem));
        switch (s.status) {
            case 'code-sent': return html(res, codePage(s.masked ?? '', problem));
            case 'no-code': return html(res, noCodePage(problem));
            case 'requested': return html(res, thanksPage());
            case 'ended': return html(res, endedPage());
            case 'verified': {
                // A claim being opened right now (a second tap, another tab): it is the other request's to finish.
                if (s.claim_id === OPENING) return html(res, errorPage());
                if (s.claim_id) {
                    const { url } = await d.continueClaim({ claimId: s.claim_id, contactId: s.contact_id!, phone: s.phone! });
                    return see(res, url);
                }
                const category = CLAIM_CATEGORIES.find((c) => c.claimType === s.claim_type);
                if (!category) return html(res, typePage(CLAIM_CATEGORIES, problem));
                const fit = fitting(await policiesOf(d, s), category.claimType);
                if (!fit.length) return html(res, noPolicyPage(d.contactNumber));
                return html(res, policyPage(category.title, fit.map(policyChoice), problem));
            }
        }
    }

    const handle = (work: (d: ClaimLinkDeps, req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
        const d = deps(res);
        try {
            await work(d, req, res);
        } catch (e) {
            console.error(`[ClaimLink] ${req.method} ${req.path} failed:`, (e as Error).message);
            if (!res.headersSent) html(res, errorPage(), 500);
        }
    };

    router.get('/', handle(async (d, req, res) => render(d, req, res, await session(d, req))));

    // AC 1-4: the ID number. The same page follows whether or not it matched, apart from what AC 2 allows.
    router.post('/id', form, handle(async (d, req, res) => {
        const now = nowOf(d);
        const ip = clientIp(req);
        const raw = String(req.body?.idNumber ?? '').slice(0, 40);
        const id = normaliseIdNumber(raw);
        // AC 11: every ID number entered is recorded, as a hash: one that isn't valid and one this IP may not try too.
        const idHash = hmac(d.secret, 'id', id ?? raw.replace(/[\s-]/g, ''));
        if (!id) {
            const blocked = await ipLimitReached(d.store, ip, now);
            await event(d, req, { id: null, id_hash: idHash, contact_id: null }, 'id-entered', blocked ? { blocked: 'ip-limit' } : { valid: false });
            if (blocked) return html(res, busyPage(), 429);
            return html(res, idPage("That isn't a valid South African ID number. Please check it and try again."));
        }
        // Everything this step reads, at once: the IP's limit, the contact, a code already sent for this ID number and
        // the code limits. A blocked IP is still answered with the busy page only, whatever the CRM said.
        const [blocked, client, earlier, allowance] = await Promise.all([
            ipLimitReached(d.store, ip, now), d.findClient(id), d.store.latestCodeSession(idHash), codeAllowance(d.store, idHash, now),
        ]);
        if (blocked) {
            await event(d, req, { id: null, id_hash: idHash, contact_id: null }, 'id-entered', { blocked: 'ip-limit' });
            return html(res, busyPage(), 429);
        }
        const phone = client?.mobile ?? null;
        const token = crypto.randomBytes(32).toString('base64url');
        const s: ClaimLinkSession = {
            id: crypto.randomUUID(), token_hash: sha256(token), id_hash: idHash, contact_id: client?.contactId ?? null, phone: client ? phone : null,
            masked: phone ? lastThree(phone) : null, status: phone ? 'code-sent' : 'no-code', code_hash: null, code_expires_at: null, failed_attempts: 0,
            claim_type: null, claim_id: null, ip, created_at: now.toISOString(), expires_at: new Date(now.getTime() + SESSION_MINUTES * 60_000).toISOString(),
        };
        const entered = () => event(d, req, s, 'id-entered', { matched: !!client, mobile: !!phone });
        setCookie(d, res, token);
        if (!phone) {
            await Promise.all([d.store.insertSession(s), entered()]);
            return see(res);
        }
        // A code sent for this ID number moments ago (a reload, another tab) still works here: no fourth code.
        const reusable = earlier && earlier.code_hash && earlier.code_expires_at && Date.parse(earlier.code_expires_at) > now.getTime() && earlier.phone === phone;
        if (reusable) {
            await Promise.all([d.store.insertSession({ ...s, code_hash: earlier.code_hash, code_expires_at: earlier.code_expires_at }), entered()]);
            return html(res, codePage(s.masked ?? ''));
        }
        // No code can go now, and this session would hold none: it is saved ended, and the client can only come back later.
        if (!allowance.ok) {
            await Promise.all([d.store.insertSession({ ...s, status: 'ended' }), entered(), event(d, req, s, 'session-ended', { reason: 'code-limit' })]);
            return html(res, laterPage(allowance.reason === 'too-soon'
                ? 'A code was asked for this ID number moments ago. Please wait a minute, then start again.'
                : "We've sent the most codes we can for this ID number for now. Please try again in an hour."));
        }
        // The session is saved while the SMS goes.
        const saved = Promise.all([d.store.insertSession(s), entered()]);
        saved.catch(() => {});
        const r = await sendCode(d, req, s, { allowance, saved });
        await saved;
        html(res, codePage(s.masked ?? '', undefined, r.info));
    }));

    // AC 4: the code. Single use; 10 minutes; three wrong ends the session.
    router.post('/code', form, handle(async (d, req, res) => {
        const s = await session(d, req);
        if (!s || s.status !== 'code-sent') return see(res);
        const now = nowOf(d);
        // No code yet (the SMS failed) or it was replaced elsewhere: nothing to check, and no try is used.
        if (!s.code_hash || !s.code_expires_at) return html(res, codePage(s.masked ?? '', "There's no code to check yet. Please tap Send a new code."));
        if (Date.parse(s.code_expires_at) <= now.getTime()) {
            await end(d, req, s, 'code-expired');
            return see(res);
        }
        // Too many wrong codes for this ID number across its sessions: counted while one of the session's three tries is
        // taken. The try is taken before the code is compared, so parallel requests can't take more.
        const [wrongBefore, attempt] = await Promise.all([
            wrongCodes(d.store, s.id_hash, now), d.store.takeAttempt(s.id, MAX_WRONG_CODES, s.failed_attempts),
        ]);
        if (wrongBefore >= MAX_WRONG_CODES_PER_ID_PER_HOUR || attempt === null) {
            await end(d, req, s, 'wrong-codes');
            return see(res);
        }
        const typed = String(req.body?.code ?? '').replace(/\D/g, '');
        if (sameHash(s.code_hash, codeHash(d.secret, s.id_hash, typed))) {
            // Single use: the code stops working in every session that holds it (a reload copied it there).
            await Promise.all([
                d.store.clearCodes(s.id_hash),
                d.store.updateSession(s.id, { status: 'verified', code_hash: null, code_expires_at: null }),
                event(d, req, s, 'code-verified'),
            ]);
            // The next pages need the client's policies and open claims: their reads start now.
            loadAhead(d, s);
            return see(res);
        }
        const wrong = attempt;
        await event(d, req, s, 'code-failed', { attempt: wrong });
        if (wrong >= MAX_WRONG_CODES || wrongBefore + 1 >= MAX_WRONG_CODES_PER_ID_PER_HOUR) {
            await end(d, req, s, 'wrong-codes');
            return see(res);
        }
        const left = MAX_WRONG_CODES - wrong;
        html(res, codePage(s.masked ?? '', `That code isn't right. You have ${left} ${left === 1 ? 'try' : 'tries'} left.`));
    }));

    router.post('/resend', form, handle(async (d, req, res) => {
        const s = await session(d, req);
        if (!s || s.status !== 'code-sent' || !s.phone) return see(res);
        const r = await sendCode(d, req, s);
        html(res, codePage(s.masked ?? '', undefined, r.sent ? 'We sent you a new code. The one before it no longer works.' : r.info));
    }));

    // AC 5: "This isn't my number".
    router.get('/number', handle(async (d, req, res) => {
        const s = await session(d, req);
        if (!s || s.status !== 'code-sent') return see(res);
        html(res, numberPage());
    }));

    // AC 3, AC 5, AC 6: the name and number. The same thank-you in every case; no code, no CRM change, no claim.
    router.post('/number', form, handle(async (d, req, res) => {
        const s = await session(d, req);
        if (!s || (s.status !== 'code-sent' && s.status !== 'no-code')) return see(res);
        const name = String(req.body?.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 100);
        const mobile = String(req.body?.mobile ?? '').trim().slice(0, 20);
        const digits = mobile.replace(/\D/g, '');
        const again = (problem: string) => html(res, s.status === 'no-code' ? noCodePage(problem) : numberPage(problem));
        if (!name) return again('Please enter your name.');
        if (digits.length < 9 || digits.length > 15 || /[^\d\s+()-]/.test(mobile)) return again('Please enter a mobile number we can call.');
        const reason = s.status === 'no-code' ? 'no-code' : 'wrong-number';
        let to: string | null = null;
        let sent = false;
        const allowed = await emailAllowed(d.store, s.id_hash, nowOf(d));
        if (allowed) ({ to, sent } = await d.notify({ name, mobile, contactId: s.contact_id, masked: s.masked, reason }));
        await d.store.updateSession(s.id, { status: 'requested', code_hash: null, code_expires_at: null });
        await event(d, req, s, 'number-request', { reason, emailed: sent, emailTo: to, ...(allowed ? {} : { skipped: 'daily-limit' }) });
        see(res);
    }));

    // AC 7: the claim type, then the policies that fit it.
    router.post('/type', form, handle(async (d, req, res) => {
        const s = await session(d, req);
        if (!s || s.status !== 'verified' || s.claim_id) return see(res);
        const category = CLAIM_CATEGORIES[Number(req.body?.type)];
        if (!category) return html(res, typePage(CLAIM_CATEGORIES, 'Please pick one.'));
        // The policies (normally already loaded since the code) are made ready while the choice is saved. The redirect stays:
        // answering the POST would save one store read but leave Back on a "resubmit the form?" screen.
        await Promise.all([d.store.updateSession(s.id, { claim_type: category.claimType }), policiesOf(d, s).catch(() => undefined)]);
        see(res);
    }));
    router.get('/type', handle(async (d, req, res) => {
        const s = await session(d, req);
        if (s?.status === 'verified' && !s.claim_id) await d.store.updateSession(s.id, { claim_type: null });
        see(res);
    }));

    /** The verified session's chosen policy, if it fits the chosen claim type. */
    async function chosen(d: ClaimLinkDeps, s: ClaimLinkSession, policyId: string) {
        const category = CLAIM_CATEGORIES.find((c) => c.claimType === s.claim_type);
        if (!category) return null;
        const policy = fitting(await policiesOf(d, s), category.claimType).find((p) => p.id === policyId);
        return policy ? { category, policy } : null;
    }

    // AC 8: an open claim on the policy is the way on; otherwise AC 9's confirmation.
    router.post('/policy', form, handle(async (d, req, res) => {
        const s = await session(d, req);
        if (!s || s.status !== 'verified' || s.claim_id) return see(res);
        const [pick, claims] = await Promise.all([chosen(d, s, String(req.body?.policy ?? '')), openClaimsOf(d, s)]);
        if (!pick) return render(d, req, res, s, 'Please pick one of your policies.');
        const open = claims.find((c) => c.policyId === pick.policy.id);
        if (open) return html(res, openClaimPage(open.reference, open.id));
        html(res, confirmPage(pick.category.title, { id: pick.policy.id, label: policyLabel(pick.policy) }));
    }));

    router.post('/continue', form, handle(async (d, req, res) => {
        const s = await session(d, req);
        if (!s || s.status !== 'verified') return see(res);
        const claimId = String(req.body?.claim ?? '');
        // Only this client's own open claim, read again: it may have closed since the policy page.
        const open = (await openClaimsOf(d, s, true)).find((c) => c.id === claimId);
        if (!open) return see(res);
        const { url } = await d.continueClaim({ claimId: open.id, contactId: s.contact_id!, phone: s.phone! });
        await Promise.all([d.store.updateSession(s.id, { claim_id: open.id }), event(d, req, s, 'claim-continued', { claimId: open.id })]);
        see(res, url);
    }));

    // AC 9, AC 10: the claim is created and the client goes straight to the guided form.
    router.post('/start', form, handle(async (d, req, res) => {
        const s = await session(d, req);
        if (!s || s.status !== 'verified') return see(res);
        if (s.claim_id) return render(d, req, res, s);
        // The open claims are read again here: a second tab may have opened one since the policy page.
        const [pick, claims] = await Promise.all([chosen(d, s, String(req.body?.policy ?? '')), openClaimsOf(d, s, true)]);
        if (!pick) return render(d, req, res, s, 'Please pick one of your policies.');
        const open = claims.find((c) => c.policyId === pick.policy.id);
        if (open) return html(res, openClaimPage(open.reference, open.id));
        // Marked before the claim is made, only while unmarked, so a double tap or a second tab can't make two.
        if (!(await d.store.claimSlot(s.id, OPENING))) return see(res);
        try {
            const made = await d.openClaim({ contactId: s.contact_id!, phone: s.phone!, policy: pick.policy, claimType: pick.category.claimType });
            await Promise.all([
                d.store.updateSession(s.id, { claim_id: made.claimId }),
                event(d, req, s, 'claim-opened', { claimId: made.claimId, reference: made.reference }),
            ]);
            see(res, made.url);
        } catch (e) {
            await d.store.updateSession(s.id, { claim_id: null });
            throw e;
        }
    }));

    router.post('/restart', form, handle(async (_d, _req, res) => {
        clearCookie(res);
        see(res);
    }));

    return router;
}
