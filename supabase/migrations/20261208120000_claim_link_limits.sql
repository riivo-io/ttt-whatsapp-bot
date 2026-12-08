-- =============================================================================
-- TTTFG-5935 security fix (8 Dec 2026): the claim link's limits, checked and
-- recorded in one step
-- =============================================================================
-- The limits (codes per ID number, wrong codes, ID numbers per IP, broker
-- emails) were counted from claim_link_events, then the SMS or email went, and
-- only then was the event written. Requests sent at the same moment all read
-- the old count, so a burst got past every limit (50 parallel requests sent 50
-- SMS; one code could be guessed about 100 times).
--
-- claim_link_allow(p_event, p_checks) is now the only way a limited action
-- starts. Under a lock on the ID number and on the IP, it counts the matching
-- events for each check and, only when every check passes, inserts p_event and
-- returns its id. The caller then sends the SMS or email, or compares the code,
-- and corrects the event afterwards (a failed SMS becomes code-send-failed, a
-- right code becomes code-verified).
--
--   p_event   { at, kind, session_id, ip, ip_key, id_hash, contact_id, detail }
--   p_checks  [{ kinds: [...], by: 'id' | 'ip' | 'all', within: seconds,
--                max: n, emailed?: true, gap?: true }]
--             max: refuse when there are already n matching events within the
--             window. gap: refuse while the newest matching event is younger
--             than the window (the 60 seconds between codes).
--   returns   { ok: true, id } or { ok: false, check: <index>, wait: seconds }
--
-- ip_key is what the IP limits count by: the IPv4 address, or an IPv6
-- address's /64 (one household or phone has a whole /64 to choose from).
--
-- Service role only, like the tables (Supabase's anon and authenticated roles
-- can't call it). Safe to run again.
-- =============================================================================

alter table claim_link_events add column if not exists ip_key text;
create index if not exists claim_link_events_by_ip_key on claim_link_events (ip_key, kind, at desc);
create index if not exists claim_link_events_by_kind on claim_link_events (kind, at desc);

create or replace function claim_link_allow(p_event jsonb, p_checks jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
    c        jsonb;
    i        integer := 0;
    n        integer;
    newest   timestamptz;
    v_at     timestamptz := coalesce((p_event->>'at')::timestamptz, now());
    v_id     text := nullif(p_event->>'id_hash', '');
    v_ip     text := nullif(p_event->>'ip_key', '');
    v_within interval;
    new_id   bigint;
begin
    -- Always in this order (ID number, IP, then whole-link counts), so two requests can't wait on each other.
    if v_id is not null then perform pg_advisory_xact_lock(hashtext('claim_link:id:' || v_id)); end if;
    if v_ip is not null then perform pg_advisory_xact_lock(hashtext('claim_link:ip:' || v_ip)); end if;
    for c in select value from jsonb_array_elements(coalesce(p_checks, '[]'::jsonb)) loop
        if c->>'by' = 'all' then perform pg_advisory_xact_lock(hashtext('claim_link:all:' || (c->'kinds')::text)); end if;
    end loop;

    for c in select value from jsonb_array_elements(coalesce(p_checks, '[]'::jsonb)) loop
        v_within := make_interval(secs => (c->>'within')::double precision);
        -- A check by ID number or IP that the event has none of doesn't apply.
        if (c->>'by' = 'id' and v_id is null) or (c->>'by' = 'ip' and v_ip is null) then
            i := i + 1;
            continue;
        end if;
        select count(*), max(e.at) into n, newest
          from claim_link_events e
         where e.kind in (select jsonb_array_elements_text(c->'kinds'))
           and e.at > v_at - v_within
           and (c->>'by' <> 'id' or e.id_hash = v_id)
           and (c->>'by' <> 'ip' or e.ip_key = v_ip)
           and (coalesce((c->>'emailed')::boolean, false) = false or e.detail->>'emailed' = 'true');
        if coalesce((c->>'gap')::boolean, false) then
            if newest is not null then
                return jsonb_build_object('ok', false, 'check', i,
                    'wait', greatest(1, ceil(extract(epoch from (newest + v_within - v_at)))::integer));
            end if;
        elsif n >= (c->>'max')::integer then
            return jsonb_build_object('ok', false, 'check', i);
        end if;
        i := i + 1;
    end loop;

    insert into claim_link_events (at, kind, session_id, ip, ip_key, id_hash, contact_id, detail)
    values (v_at, p_event->>'kind', nullif(p_event->>'session_id', '')::uuid, p_event->>'ip', v_ip, v_id,
            nullif(p_event->>'contact_id', ''), coalesce(p_event->'detail', '{}'::jsonb))
    returning id into new_id;
    return jsonb_build_object('ok', true, 'id', new_id);
end;
$$;

revoke all on function claim_link_allow(jsonb, jsonb) from public;
revoke all on function claim_link_allow(jsonb, jsonb) from anon;
revoke all on function claim_link_allow(jsonb, jsonb) from authenticated;
grant execute on function claim_link_allow(jsonb, jsonb) to service_role;
