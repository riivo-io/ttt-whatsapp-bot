/**
 * TTTFG-5935: the claim link's settings check and the name-and-number email's routing, kept free of the services so they
 * can be tested on their own. services/claimLink.service.ts wires them to the environment.
 */
import { numberRequestEmail, type NumberRequest, type Recipient } from './email';
import { claimLinkMode } from './switch';

export const MIN_SECRET_LENGTH = 32;

/** Why the link is off, or null when every setting is there. Never names a value. */
export function claimLinkMissing(env: NodeJS.ProcessEnv, guidedFormSetUp: boolean): string | null {
    if (!claimLinkMode(env)) return 'CLAIMS_CLAIM_LINK is not "on" (with claims live) or "dev"';
    if ((env.CLAIM_LINK_SECRET?.trim().length ?? 0) < MIN_SECRET_LENGTH) return `CLAIM_LINK_SECRET is missing or shorter than ${MIN_SECRET_LENGTH} characters`;
    if (!env.BULKSMS_USERNAME?.trim() || !env.BULKSMS_PASSWORD?.trim()) return 'BULKSMS_USERNAME or BULKSMS_PASSWORD is missing';
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing';
    if (!guidedFormSetUp) return 'the guided form is not set up (SIGNING_PUBLIC_URL)';
    if ((env.CLAIMS_GUIDED_FORM ?? '').trim().toLowerCase() !== 'on') return 'CLAIMS_GUIDED_FORM is not "on"';
    return null;
}

/** AC 6: the request's email goes to the client's broker, else the team's mailbox. Never throws. */
export function claimLinkNotify(o: {
    brokerFor: (contactId: string) => Promise<Recipient | null>;
    contactUrl: (contactId: string) => string;
    teamEmail: string | null;
    sendMail: (m: { to: string; subject: string; bodyText: string }) => Promise<boolean>;
}): (r: NumberRequest) => Promise<{ to: string | null; sent: boolean }> {
    return async (r) => {
        let broker: Recipient | null = null;
        if (r.contactId) {
            broker = await o.brokerFor(r.contactId).catch((e) => {
                console.error(`[ClaimLink] couldn't find the client's broker: ${(e as Error).message}`);
                return null;
            });
        }
        const to: Recipient | null = broker ?? (o.teamEmail ? { email: o.teamEmail } : null);
        if (!to) {
            console.error('[ClaimLink] a name-and-number request has no one to go to: set CLAIMS_IA_TEAM_EMAIL');
            return { to: null, sent: false };
        }
        const mail = numberRequestEmail(r, to, r.contactId ? o.contactUrl(r.contactId) : null);
        const sent = await o.sendMail({ to: to.email, ...mail }).catch(() => false);
        return { to: to.email, sent };
    };
}
