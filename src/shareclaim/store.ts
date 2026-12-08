/**
 * TTTFG-5935: the shareable claim link's sessions and its audit trail (migration 20261207120000_claim_link_otp.sql).
 * In memory for the tests; Supabase (service role) when the link is set up.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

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
    id_hash: string | null;
    contact_id: string | null;
    /** Never an ID number, a code or a number the person typed. */
    detail: Record<string, unknown>;
}

/** Which events to count: one kind (or any of several), since a time, by ID number or by IP, and (number requests) only those that emailed. */
export interface EventQuery { kind: EventKind | EventKind[]; since: string; idHash?: string; ip?: string; emailed?: boolean }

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
    addEvent(event: ClaimLinkEvent): Promise<void>;
    countEvents(q: EventQuery): Promise<number>;
    /** The newest session for this ID number that holds a code, or null: a new session reuses its code while it works. */
    latestCodeSession(idHash: string): Promise<ClaimLinkSession | null>;
    /**
     * Takes one of the session's `max` code attempts, atomically: the new count, or null when none is left. Taken before
     * the code is compared, so requests in parallel can't compare more than `max` codes. `current` is the count the
     * session was read with: the first compare-and-set uses it, saving a read.
     */
    takeAttempt(id: string, max: number, current?: number): Promise<number | null>;
    /** The newest event matching the query's kind and ID number, or null. */
    lastEvent(q: Pick<EventQuery, 'kind' | 'idHash'>): Promise<ClaimLinkEvent | null>;
}

const kindIs = (k: EventKind, q: EventKind | EventKind[]) => (Array.isArray(q) ? q.includes(k) : k === q);
const kinds = (q: EventKind | EventKind[]) => (Array.isArray(q) ? q : [q]);

const matches = (e: ClaimLinkEvent, q: EventQuery) =>
    kindIs(e.kind, q.kind) && e.at >= q.since
    && (q.idHash === undefined || e.id_hash === q.idHash)
    && (q.ip === undefined || e.ip === q.ip)
    && (q.emailed === undefined || e.detail.emailed === q.emailed);

export function memoryClaimLinkStore(): ClaimLinkStore & { sessions: Map<string, ClaimLinkSession>; events: ClaimLinkEvent[] } {
    const sessions = new Map<string, ClaimLinkSession>();
    const events: ClaimLinkEvent[] = [];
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
        async latestCodeSession(idHash) {
            const s = [...sessions.values()].filter((x) => x.id_hash === idHash && x.code_hash).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
            return s ? { ...s } : null;
        },
        async addEvent(e) { events.push({ ...e, detail: { ...e.detail } }); },
        async countEvents(q) { return events.filter((e) => matches(e, q)).length; },
        async lastEvent(q) {
            const hit = events.filter((e) => kindIs(e.kind, q.kind) && (q.idHash === undefined || e.id_hash === q.idHash)).sort((a, b) => b.at.localeCompare(a.at))[0];
            return hit ? { ...hit } : null;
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
        async latestCodeSession(idHash) {
            const { data, error } = await db().from('claim_link_sessions').select('*').eq('id_hash', idHash).not('code_hash', 'is', null)
                .order('created_at', { ascending: false }).limit(1).maybeSingle();
            fail('code session', error);
            return (data as ClaimLinkSession | null) ?? null;
        },
        async addEvent(e) {
            const { error } = await db().from('claim_link_events').insert(e);
            fail('event', error);
        },
        async countEvents(q) {
            let query = db().from('claim_link_events').select('id', { count: 'exact', head: true }).in('kind', kinds(q.kind)).gte('at', q.since);
            if (q.idHash !== undefined) query = query.eq('id_hash', q.idHash);
            if (q.ip !== undefined) query = query.eq('ip', q.ip);
            if (q.emailed !== undefined) query = query.eq('detail->>emailed', String(q.emailed));
            const { count, error } = await query;
            fail('count events', error);
            return count ?? 0;
        },
        async lastEvent(q) {
            let query = db().from('claim_link_events').select('*').in('kind', kinds(q.kind));
            if (q.idHash !== undefined) query = query.eq('id_hash', q.idHash);
            const { data, error } = await query.order('at', { ascending: false }).limit(1).maybeSingle();
            fail('last event', error);
            return (data as ClaimLinkEvent | null) ?? null;
        },
    };
}
