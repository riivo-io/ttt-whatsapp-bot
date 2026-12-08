/**
 * TTTFG-5935: the shareable claim link's identity check: an SA ID number, then a one-time code sent to the mobile number
 * already on the client's CRM contact (the 9 October 2026 rule: never a client from an ID number alone).
 *
 * Nothing here stores an ID number or a code: both are HMACs with CLAIM_LINK_SECRET. The limits (AC 4, AC 6) are checked
 * and recorded in one step by the store's allow() (one Postgres function under a lock), so they hold across sessions,
 * browsers, Tina's instances and requests sent at the same moment.
 */
import crypto from 'crypto';
import type { EventKind } from './store';

export const CODE_DIGITS = 6;
export const CODE_MINUTES = 10;
export const MAX_WRONG_CODES = 3;
export const MAX_CODES_PER_ID_PER_HOUR = 3;
export const RESEND_AFTER_SECONDS = 60;
export const MAX_IDS_PER_IP_PER_HOUR = 10;
export const EMAILS_PER_ID_PER_DAY = 1;
/** A session works for this long after the ID number was entered. */
export const SESSION_MINUTES = 30;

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
 * The code's hash, tied to the ID number it was sent for. The code works only in the session it was sent to: it is never
 * copied into another session (8 Dec 2026 security fix: copies let parallel sessions guess the same code).
 */
export const codeHash = (secret: string, idHash: string, code: string) => hmac(secret, 'code', idHash, code);

export function sameHash(a: string | null | undefined, b: string): boolean {
    if (!a) return false;
    const x = Buffer.from(a), y = Buffer.from(b);
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * What the IP limits count by: an IPv4 address as it is, an IPv6 address by its /64. A phone or a household gets a whole
 * /64, so counting single IPv6 addresses would let one device rotate through billions of them.
 */
export function ipKey(ip: string | null | undefined): string | null {
    const raw = String(ip ?? '').trim().toLowerCase();
    if (!raw) return null;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(raw);
    if (mapped) return mapped[1];
    if (!raw.includes(':')) return raw;
    const [head, tail = ''] = raw.split('::');
    const left = head ? head.split(':') : [];
    const right = tail ? tail.split(':') : [];
    const groups = raw.includes('::') ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
    return `${groups.slice(0, 4).map((g) => (g || '0').replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

// --- the limits (AC 4, AC 6), each checked and recorded in one step by the store's allow() ---------------------------
//
// 8 Dec 2026 security fix: they used to be counted, then acted on, then recorded, so a burst of requests got past all
// of them. Now a limited action starts only once allow() has counted and recorded it under a lock; the SMS, the email
// or the code comparison comes after. The daily and per-IP caps were added at the same time. A client using the link
// normally reaches none of them.

const HOUR_S = 3_600;
const DAY_S = 24 * HOUR_S;

/**
 * One limit: events of these kinds for the same ID number ('id'), the same IP ('ip', by ipKey) or the whole link
 * ('all'), within `within` seconds. `max`: refused once there are that many. `gap`: refused while the newest is younger
 * than `within` (the wait is given). `emailed`: only events whose detail says an email went.
 */
export interface LimitCheck { kinds: EventKind[]; by: 'id' | 'ip' | 'all'; within: number; max?: number; gap?: boolean; emailed?: boolean }
/** allow()'s answer: the recorded event's id, or which check refused it (and, for a gap, the seconds to wait). */
export type Allowed = { ok: true; eventId: number } | { ok: false; check: number; wait?: number };

/** AC 4: one IP enters at most 10 ID numbers an hour, and 30 a day. */
export const MAX_IDS_PER_IP_PER_DAY = 30;
export const ID_CHECKS: LimitCheck[] = [
    { kinds: ['id-entered'], by: 'ip', within: HOUR_S, max: MAX_IDS_PER_IP_PER_HOUR },
    { kinds: ['id-entered'], by: 'ip', within: DAY_S, max: MAX_IDS_PER_IP_PER_DAY },
];

/** What counts as a code sent: one the gateway refused counts too, so a failing gateway can't be tried without end. */
export const SENDS: EventKind[] = ['code-sent', 'code-send-failed'];
export const MAX_CODES_PER_ID_PER_DAY = 10;
export const MAX_CODES_PER_IP_PER_HOUR = 10;
/** AC 4: 60 seconds between codes, 3 an hour and 10 a day for one ID number; 10 an hour from one IP. */
export const CODE_CHECKS: LimitCheck[] = [
    { kinds: SENDS, by: 'id', within: RESEND_AFTER_SECONDS, gap: true },
    { kinds: SENDS, by: 'id', within: HOUR_S, max: MAX_CODES_PER_ID_PER_HOUR },
    { kinds: SENDS, by: 'id', within: DAY_S, max: MAX_CODES_PER_ID_PER_DAY },
    { kinds: SENDS, by: 'ip', within: HOUR_S, max: MAX_CODES_PER_IP_PER_HOUR },
];
/** Which CODE_CHECKS entry is the 60 seconds (the others mean "no more codes for now"). */
export const CODE_GAP_CHECK = 0;

/**
 * Wrong codes for one ID number across its sessions: 6 an hour and 10 a day; 15 an hour from one IP. A guess is
 * recorded as wrong before it is compared, and turned into code-verified when it was right, so guesses sent at once all
 * count.
 */
export const MAX_WRONG_CODES_PER_ID_PER_HOUR = 6;
export const MAX_WRONG_CODES_PER_ID_PER_DAY = 10;
export const MAX_WRONG_CODES_PER_IP_PER_HOUR = 15;
export const GUESS_CHECKS: LimitCheck[] = [
    { kinds: ['code-failed'], by: 'id', within: HOUR_S, max: MAX_WRONG_CODES_PER_ID_PER_HOUR },
    { kinds: ['code-failed'], by: 'id', within: DAY_S, max: MAX_WRONG_CODES_PER_ID_PER_DAY },
    { kinds: ['code-failed'], by: 'ip', within: HOUR_S, max: MAX_WRONG_CODES_PER_IP_PER_HOUR },
];

/** AC 6: one name-and-number email per ID number a day, 3 an hour from one IP, 30 an hour for the whole link. */
export const EMAILS_PER_IP_PER_HOUR = 3;
export const EMAILS_PER_HOUR = 30;
export const EMAIL_CHECKS: LimitCheck[] = [
    { kinds: ['number-request'], by: 'id', within: DAY_S, max: EMAILS_PER_ID_PER_DAY, emailed: true },
    { kinds: ['number-request'], by: 'ip', within: HOUR_S, max: EMAILS_PER_IP_PER_HOUR, emailed: true },
    { kinds: ['number-request'], by: 'all', within: HOUR_S, max: EMAILS_PER_HOUR, emailed: true },
];
