/**
 * The user (30 Nov 2026): "when they click confirm then that should trigger an initial follow up message from Tina". A broker
 * who confirms an outstanding list on the pack step in My Day, where there was nothing, stamps the claim
 * (riivo_outstandingfollowupon). This looks for those stamps every CLAIMS_FOLLOW_UP_POLL_SECONDS (default 60; 0 turns it off)
 * and queues each on the client's session (claimsDemo.service enqueueClaimsFollowUps), so the message goes within about a
 * minute. One query a minute against Dataverse; every worker instance polls, and the queue's message id and the claim's stamp
 * make sure each follow-up goes once. A failed poll is logged and tried on the next tick.
 */

let timer: NodeJS.Timeout | null = null;
let running = false;

/** CLAIMS_FOLLOW_UP_POLL_SECONDS as milliseconds: unset 60 s; 0 or not a number off. At least 15 s. */
export function followUpPollMs(raw: string | undefined): number {
    const s = raw === undefined || raw.trim() === '' ? 60 : Number(raw);
    return Number.isFinite(s) && s > 0 ? Math.max(15, s) * 1000 : 0;
}

export function startClaimsFollowUpPoller(): void {
    const every = followUpPollMs(process.env.CLAIMS_FOLLOW_UP_POLL_SECONDS);
    if (!every || timer) return;
    const tick = async () => {
        if (running) return;
        running = true;
        try {
            // Loaded on the first tick, not with the worker's imports: the service reads its settings when it loads.
            const { enqueueClaimsFollowUps } = await import('../services/claimsDemo.service');
            const r = await enqueueClaimsFollowUps();
            if (r.queued || r.noConversation) console.log(`[ClaimsFollowUp] queued ${r.queued}, no conversation ${r.noConversation}`);
        } catch (e) {
            console.error('[ClaimsFollowUp] poll failed:', (e as Error).message);
        } finally {
            running = false;
        }
    };
    timer = setInterval(() => void tick(), every);
    timer.unref();
    console.log(`[ClaimsFollowUp] polling every ${every / 1000}s`);
}

export function stopClaimsFollowUpPoller(): void {
    if (timer) clearInterval(timer);
    timer = null;
}
