/**
 * TTTFG-5935: the shareable claim link's sessions and its audit trail (migrations 20261207120000_claim_link_otp.sql and
 * 20261208120000_claim_link_limits.sql). In memory for the tests; Supabase (service role) when the link is set up.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Allowed, LimitCheck } from './otp';

export type SessionStatus = 'code-sent' | 'no-code' | 'verified' | 'requested' | 'ended';

export interface ClaimLinkSession {
    id: string;
    token_hash: string;
    id_hash: string;
    contact_id: string | null;
    phone: string | null;
    masked: string | null;
    status: SessionStatus;
    code_hash: string | null;
    code_expires_at: string | null;
    failed_attempts: number;
    claim_type: string | null;
    claim_id: string | null;
    ip: string | null;
    created_at: string;
    expires_at: string;
}

export type EventKind =
    | 'id-entered' | 'code-sent' | 'code-send-failed' | 'code-failed' | 'code-verified'
    | 'session-ended' | 'number-request' | 'claim-opened' | 'claim-continued';

export interface ClaimLinkEvent {
    at: string;
    kind: EventKind;
    session_id: string | null;
    ip: string | null;
    /** What the IP limits count by (otp.ts ipKey): the IPv4 address, or an IPv6 address's /64. */
    ip_key: string | null;
    id_hash: string | null;
    contact_id: string | null;
    /** Never an ID number, a code or a number the person typed. */
    detail: Record<string, unknown>;
}

export interface ClaimLinkStore {
    insertSession(row: ClaimLinkSession): Promise<void>;
    sessionByToken(tokenHash: string): Promise<ClaimLinkSession | null>;
    updateSession(id: string, patch: Partial<ClaimLinkSession>): Promise<void>;
    /** Sets claim_id to `value` only while it is still empty; false when another request got there first. */
    claimSlot(id: string, value: string): Promise<boolean>;
    /**
     * Clears the code on every session for this ID number (but `exceptId`'s): a code works once, and a new one replaces
     * it everywhere. Leaving the session that gets the new code alone lets its own write go at the same time.
     */
    clearCodes(idHash: string, exceptId?: string): Promise<void>;
    /** Records an event that no limit counts on its way in. */
    addEvent(event: ClaimLinkEvent): Promise<void>;
    /**
     * The limits (otp.ts): counts the events each check covers and, only when every check passes, records `event`, all
     * in one step that no other request can interleave with (the claim_link_allow function, under a lock on the ID number
     * and the IP). The limited action (the SMS, the email, comparing the code) comes after, and updateEvent corrects the
     * event once its outcome is known.
     */
    allow(event: ClaimLinkEvent, checks: readonly LimitCheck[]): Promise<Allowed>;
    /** Changes a recorded event: a refused SMS becomes code-send-failed, a right code code-verified, an email's outcome. */
    updateEvent(id: number, patch: Partial<Pick<ClaimLinkEvent, 'kind' | 'detail' | 'contact_id'>>): Promise<void>;
    /**
     * Takes one of the session's `max` code attempts, atomically: the new count, or null when none is left. Taken before
     * the code is compared, so requests in parallel can't compare more than `max` codes. `current` is the count the
     * session was read with: the first compare-and-set uses it, saving a read.
     */
    takeAttempt(id: string, max: number, current?: number): Promise<number | null>;
}

/** The events a check counts, out of `events`, as claim_link_allow counts them. */
function counted(events: readonly ClaimLinkEvent[], event: ClaimLinkEvent, c: LimitCheck) {
    const from = Date.parse(event.at) - c.within * 1000;
    return events.filter((e) => c.kinds.includes(e.kind) && Date.parse(e.at) > from
        && (c.by !== 'id' || e.id_hash === event.id_hash)
        && (c.by !== 'ip' || e.ip_key === event.ip_key)
        && (!c.emailed || e.detail.emailed === true));
}

/** claim_link_allow, in memory: nothing awaits between the counts and the push, so it is one step here too. */
export function allowIn(events: ClaimLinkEvent[] & { ids?: number[] }, event: ClaimLinkEvent, checks: readonly LimitCheck[], nextId: () => number): Allowed {
    for (const [i, c] of checks.entries()) {
        if ((c.by === 'id' && !event.id_hash) || (c.by === 'ip' && !event.ip_key)) continue;
        const hits = counted(events, event, c);
        if (c.gap) {
            if (hits.length) {
                const newest = Math.max(...hits.map((e) => Date.parse(e.at)));
                return { ok: false, check: i, wait: Math.max(1, Math.ceil((newest + c.within * 1000 - Date.parse(event.at)) / 1000)) };
            }
        } else if (hits.length >= (c.max ?? Infinity)) {
            return { ok: false, check: i };
        }
    }
    const id = nextId();
    events.push({ ...event, detail: { ...event.detail } });
    (events.ids ??= []).push(id);
    return { ok: true, eventId: id };
}

export function memoryClaimLinkStore(): ClaimLinkStore & { sessions: Map<string, ClaimLinkSession>; events: ClaimLinkEvent[] } {
    const sessions = new Map<string, ClaimLinkSession>();
    const events: ClaimLinkEvent[] & { ids?: number[] } = [];
    let seq = 0;
    return {
        sessions,
        events,
        async insertSession(row) { sessions.set(row.id, { ...row }); },
        async sessionByToken(h) {
            const s = [...sessions.values()].find((x) => x.token_hash === h);
            return s ? { ...s } : null;
        },
        async updateSession(id, patch) {
            const s = sessions.get(id);
            if (s) Object.assign(s, patch);
        },
        async claimSlot(id, value) {
            const s = sessions.get(id);
            if (!s || s.claim_id) return false;
            s.claim_id = value;
            return true;
        },
        async takeAttempt(id, max) {
            const s = sessions.get(id);
            if (!s || s.failed_attempts >= max) return null;
            return ++s.failed_attempts;
        },
        async clearCodes(idHash, exceptId) {
            for (const s of sessions.values()) if (s.id_hash === idHash && s.id !== exceptId) Object.assign(s, { code_hash: null, code_expires_at: null });
        },
        async addEvent(e) {
            events.push({ ...e, detail: { ...e.detail } });
            (events.ids ??= []).push(++seq);
        },
        async allow(e, checks) { return allowIn(events, e, checks, () => ++seq); },
        async updateEvent(id, patch) {
            const i = (events.ids ?? []).indexOf(id);
            if (i >= 0) Object.assign(events[i], patch, patch.detail ? { detail: { ...patch.detail } } : {});
        },
    };
}

export function supabaseClaimLinkStore(client?: SupabaseClient): ClaimLinkStore {
    let c = client;
    const db = () => (c ??= createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } }));
    const fail = (what: string, e: { message: string } | null) => { if (e) throw new Error(`[ClaimLink] ${what}: ${e.message}`); };
    return {
        async insertSession(row) {
            const { error } = await db().from('claim_link_sessions').insert(row);
            fail('insert session', error);
        },
        async sessionByToken(h) {
            const { data, error } = await db().from('claim_link_sessions').select('*').eq('token_hash', h).maybeSingle();
            fail('read session', error);
            return (data as ClaimLinkSession | null) ?? null;
        },
        async updateSession(id, patch) {
            const { error } = await db().from('claim_link_sessions').update(patch).eq('id', id);
            fail('update session', error);
        },
        async claimSlot(id, value) {
            const { data, error } = await db().from('claim_link_sessions').update({ claim_id: value }).eq('id', id).is('claim_id', null).select('id');
            fail('claim slot', error);
            return (data ?? []).length === 1;
        },
        async takeAttempt(id, max, current) {
            // Compare-and-set on the count: a request that lost the race reads it again. The first try uses the count the
            // session was read with, when the caller has it.
            let known = current;
            for (let tries = 0; tries < 5; tries++) {
                let n = known;
                known = undefined;
                if (n === undefined) {
                    const { data: row, error } = await db().from('claim_link_sessions').select('failed_attempts').eq('id', id).maybeSingle();
                    fail('read attempts', error);
                    n = (row as { failed_attempts: number } | null)?.failed_attempts;
                }
                if (n === undefined || n >= max) return null;
                const { data, error: e2 } = await db().from('claim_link_sessions').update({ failed_attempts: n + 1 }).eq('id', id).eq('failed_attempts', n).select('id');
                fail('take attempt', e2);
                if ((data ?? []).length === 1) return n + 1;
            }
            return null;
        },
        async clearCodes(idHash, exceptId) {
            let query = db().from('claim_link_sessions').update({ code_hash: null, code_expires_at: null }).eq('id_hash', idHash).not('code_hash', 'is', null);
            if (exceptId) query = query.neq('id', exceptId);
            const { error } = await query;
            fail('clear codes', error);
        },
        async addEvent(e) {
            const { error } = await db().from('claim_link_events').insert(e);
            fail('event', error);
        },
        async allow(e, checks) {
            const { data, error } = await db().rpc('claim_link_allow', { p_event: e, p_checks: checks });
            fail('allow', error);
            const r = data as { ok: boolean; id?: number; check?: number; wait?: number };
            return r.ok ? { ok: true, eventId: Number(r.id) } : { ok: false, check: Number(r.check), ...(r.wait ? { wait: Number(r.wait) } : {}) };
        },
        async updateEvent(id, patch) {
            const { error } = await db().from('claim_link_events').update(patch).eq('id', id);
            fail('update event', error);
        },
    };
}
