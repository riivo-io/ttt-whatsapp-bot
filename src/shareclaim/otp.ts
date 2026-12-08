/**
 * TTTFG-5935: the shareable claim link's identity check: an SA ID number, then a one-time code sent to the mobile number
 * already on the client's CRM contact (the 9 October 2026 rule: never a client from an ID number alone).
 *
 * Nothing here stores an ID number or a code: both are HMACs with CLAIM_LINK_SECRET. The limits (AC 4, AC 6) are counted
 * from the audit trail (store.ts), so they hold across sessions, browsers and Tina's instances.
 */
import crypto from 'crypto';
import type { ClaimLinkStore } from './store';

export const CODE_DIGITS = 6;
export const CODE_MINUTES = 10;
export const MAX_WRONG_CODES = 3;
export const MAX_CODES_PER_ID_PER_HOUR = 3;
export const RESEND_AFTER_SECONDS = 60;
export const MAX_IDS_PER_IP_PER_HOUR = 10;
export const EMAILS_PER_ID_PER_DAY = 1;
/** A session works for this long after the ID number was entered. */
export const SESSION_MINUTES = 30;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const since = (now: Date, ms: number) => new Date(now.getTime() - ms).toISOString();

/** AC 4: the code message holds only the code, the expiry and that TTT will never ask for it. No link. */
export const codeMessage = (code: string) =>
    `Your TTT code is ${code}. It expires in ${CODE_MINUTES} minutes. TTT will never ask you for this code.`;

/** An SA ID number: 13 digits whose last is the Luhn check digit. Spaces and dashes are ignored. */
export function normaliseIdNumber(raw: string): string | null {
    const id = String(raw ?? '').replace(/[\s-]/g, '');
    if (!/^\d{13}$/.test(id)) return null;
    let sum = 0;
    for (let i = 0; i < 13; i++) {
        let d = Number(id[12 - i]);
        if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
        sum += d;
    }
    return sum % 10 === 0 ? id : null;
}

/**
 * A South African mobile number as SMS gateways want it (27XXXXXXXXX), or null when it isn't one: a contact whose number
 * can't take an SMS is treated as having none (AC 3).
 */
export function normaliseMobile(raw: string | null | undefined): string | null {
    let d = String(raw ?? '').replace(/\D/g, '');
    if (d.startsWith('0027')) d = d.slice(2);
    if (/^0[6-8]\d{8}$/.test(d)) d = `27${d.slice(1)}`;
    return /^27[6-8]\d{8}$/.test(d) ? d : null;
}

/** AC 2: only the last 3 digits are ever shown. */
export const lastThree = (mobile: string) => mobile.replace(/\D/g, '').slice(-3);

export const hmac = (secret: string, ...parts: string[]) => crypto.createHmac('sha256', secret).update(parts.join('\u0000')).digest('hex');
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** A uniformly random 6-digit code. */
export const newCode = () => String(crypto.randomInt(0, 10 ** CODE_DIGITS)).padStart(CODE_DIGITS, '0');

/**
 * The code's hash, tied to the ID number it was sent for. A second visit for the same ID number within the code's 10
 * minutes (the page reloaded, another tab) reuses the code already sent instead of sending a fourth.
 */
export const codeHash = (secret: string, idHash: string, code: string) => hmac(secret, 'code', idHash, code);

/**
 * Wrong codes for one ID number in an hour, across sessions, before every session for it ends at once. Three a session
 * (AC 4) would otherwise let someone open sessions in parallel and guess on.
 */
export const MAX_WRONG_CODES_PER_ID_PER_HOUR = 6;

/** Wrong codes for this ID number in the last hour, across its sessions. */
export async function wrongCodes(store: ClaimLinkStore, idHash: string, now: Date): Promise<number> {
    return store.countEvents({ kind: 'code-failed', idHash, since: since(now, HOUR) });
}

export async function guessLimitReached(store: ClaimLinkStore, idHash: string, now: Date): Promise<boolean> {
    return (await wrongCodes(store, idHash, now)) >= MAX_WRONG_CODES_PER_ID_PER_HOUR;
}

export function sameHash(a: string | null | undefined, b: string): boolean {
    if (!a) return false;
    const x = Buffer.from(a), y = Buffer.from(b);
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** AC 4: one IP address enters at most 10 ID numbers in an hour. */
export async function ipLimitReached(store: ClaimLinkStore, ip: string | null, now: Date): Promise<boolean> {
    if (!ip) return false;
    return (await store.countEvents({ kind: 'id-entered', ip, since: since(now, HOUR) })) >= MAX_IDS_PER_IP_PER_HOUR;
}

export type CodeAllowance = { ok: true } | { ok: false; reason: 'hourly-limit' } | { ok: false; reason: 'too-soon'; waitSeconds: number };

/** What counts as a code sent for the limits: one the gateway refused counts too, so a failing gateway can't be tried without end. */
const SENDS = ['code-sent', 'code-send-failed'] as const;

/** AC 4: at most 3 codes for one ID number in an hour, and 60 seconds between two. */
export async function codeAllowance(store: ClaimLinkStore, idHash: string, now: Date): Promise<CodeAllowance> {
    // Both read at once: one round trip to the store instead of two.
    const [last, sent] = await Promise.all([
        store.lastEvent({ kind: [...SENDS], idHash }),
        store.countEvents({ kind: [...SENDS], idHash, since: since(now, HOUR) }),
    ]);
    if (last) {
        const wait = RESEND_AFTER_SECONDS - Math.floor((now.getTime() - Date.parse(last.at)) / 1000);
        if (wait > 0) return { ok: false, reason: 'too-soon', waitSeconds: wait };
    }
    return sent >= MAX_CODES_PER_ID_PER_HOUR ? { ok: false, reason: 'hourly-limit' } : { ok: true };
}

/** AC 6: at most one name-and-number email for one ID number in 24 hours. */
export async function emailAllowed(store: ClaimLinkStore, idHash: string, now: Date): Promise<boolean> {
    return (await store.countEvents({ kind: 'number-request', idHash, emailed: true, since: since(now, DAY) })) < EMAILS_PER_ID_PER_DAY;
}
