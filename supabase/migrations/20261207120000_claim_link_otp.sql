-- =============================================================================
-- TTTFG-5935: TTT's shareable claim link (src/shareclaim/)
-- =============================================================================
-- A client opens one link, enters their SA ID number and a one-time code sent to
-- the mobile number on their CRM contact, then opens a claim on the guided form.
-- Neither table holds an ID number or a code: both are HMACs with
-- CLAIM_LINK_SECRET.
--
-- claim_link_sessions: one browser's visit, keyed by its cookie.
--   token_hash       SHA-256 of the session cookie (the cookie is never stored)
--   id_hash          HMAC of the ID number entered
--   contact_id       the matched CRM contact, or null (no match, or no mobile)
--   phone            that contact's mobile (27...), where the code went
--   masked           its last 3 digits, as the page shows them
--   status           code-sent, no-code, verified, requested, ended
--   code_hash        HMAC of the current code, cleared once it is used
--   code_expires_at  10 minutes after it was sent
--   failed_attempts  wrong codes for this session (3 ends it)
--   claim_type       the claim type picked after the code was verified
--   claim_id         the claim the session opened or continued
--   expires_at       the session stops working after this
--
-- claim_link_events: the audit (AC 11) and the rate limits (AC 4, AC 6).
--   kind     id-entered, code-sent, code-send-failed, code-failed, code-verified,
--            session-ended, number-request, claim-opened, claim-continued
--   ip       the client's address
--   id_hash  as above; contact_id when one matched
--   detail   what else the event needs (who an email went to); never an ID
--            number, a code or a mobile number the person typed
--
-- Service role only (RLS on, no policies). Safe to run again.
-- =============================================================================

create table if not exists claim_link_sessions (
    id               uuid primary key,
    token_hash       text not null unique,
    id_hash          text not null,
    contact_id       text,
    phone            text,
    masked           text,
    status           text not null check (status in ('code-sent', 'no-code', 'verified', 'requested', 'ended')),
    code_hash        text,
    code_expires_at  timestamptz,
    failed_attempts  integer not null default 0,
    claim_type       text,
    claim_id         text,
    ip               text,
    created_at       timestamptz not null default now(),
    expires_at       timestamptz not null
);

create table if not exists claim_link_events (
    id          bigint generated always as identity primary key,
    at          timestamptz not null default now(),
    kind        text not null check (kind in ('id-entered', 'code-sent', 'code-send-failed', 'code-failed', 'code-verified',
                                              'session-ended', 'number-request', 'claim-opened', 'claim-continued')),
    session_id  uuid,
    ip          text,
    id_hash     text,
    contact_id  text,
    detail      jsonb not null default '{}'::jsonb
);

create index if not exists claim_link_events_by_id on claim_link_events (id_hash, kind, at desc);
create index if not exists claim_link_events_by_ip on claim_link_events (ip, kind, at desc);

alter table claim_link_sessions enable row level security;
alter table claim_link_events enable row level security;
