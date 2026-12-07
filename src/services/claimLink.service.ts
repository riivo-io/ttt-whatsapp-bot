/**
 * TTTFG-5935: the shareable claim link's settings (src/routes/shareClaim.route.ts). The link is on only when all of these
 * are there; otherwise /claim says it isn't available, and the reason is logged once.
 *
 *   CLAIMS_CLAIM_LINK                         "on" (needs claims live) or "dev" (src/shareclaim/switch.ts)
 *   CLAIM_LINK_SECRET                         32+ characters: the key of every ID-number and code hash
 *   BULKSMS_USERNAME / BULKSMS_PASSWORD       the code's SMS (src/shareclaim/sms.ts)
 *   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY  sessions and the audit (migration 20261207120000_claim_link_otp.sql)
 *   SIGNING_PUBLIC_URL                        where the link and the guided form are served
 *   CLAIMS_GUIDED_FORM=on                     the claim goes on to the guided form
 *   CLAIMS_IA_TEAM_EMAIL                      the Insurance and Advice team's mailbox, when no broker owns the client (AC 6)
 *   CLAIMS_CONTACT_NUMBER                     optional: the number on the "please contact TTT" page
 */
import { guidedLinksFromEnv } from '../claimform/links';
import type { ClaimLinkDeps } from '../routes/shareClaim.route';
import { claimLinkMissing, claimLinkNotify } from '../shareclaim/settings';
import { bulkSmsFromEnv } from '../shareclaim/sms';
import { supabaseClaimLinkStore, type ClaimLinkStore } from '../shareclaim/store';
import { claimLinkCrm } from './claimsDemo.service';
import { graphMailService } from './graphMail.service';

let deps: ClaimLinkDeps | null | undefined;
let store: ClaimLinkStore | undefined;
let warned = false;

/** The route's dependencies from the settings above, or null (the link is off). */
export function claimLinkDeps(): ClaimLinkDeps | null {
    const missing = claimLinkMissing(process.env, !!guidedLinksFromEnv());
    if (missing) {
        if (!warned && process.env.CLAIMS_CLAIM_LINK) console.warn(`[ClaimLink] the claim link is OFF: ${missing}`);
        warned = true;
        return null;
    }
    if (deps) return deps;
    const crm = claimLinkCrm();
    const sms = bulkSmsFromEnv()!;
    store ??= supabaseClaimLinkStore();
    deps = {
        store,
        secret: process.env.CLAIM_LINK_SECRET!.trim(),
        publicUrl: guidedLinksFromEnv()!.publicUrl,
        findClient: crm.findClient,
        sendSms: sms,
        notify: claimLinkNotify({
            brokerFor: crm.brokerFor,
            contactUrl: crm.contactUrl,
            teamEmail: process.env.CLAIMS_IA_TEAM_EMAIL?.trim() || null,
            sendMail: (m) => graphMailService.sendMail(m),
        }),
        policies: crm.policies,
        openClaims: crm.openClaims,
        continueClaim: crm.continueClaim,
        openClaim: crm.openClaim,
        contactNumber: process.env.CLAIMS_CONTACT_NUMBER?.trim() || null,
    };
    return deps;
}
