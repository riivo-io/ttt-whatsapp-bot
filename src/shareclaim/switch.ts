/**
 * TTTFG-5935: the shareable claim link's switch. Off by default, so merging changes nothing.
 *
 *   CLAIMS_CLAIM_LINK   "on":  live, for real clients. Only with claims live (claimsLiveSwitch.ts: CLAIMS_LIVE=on and the
 *                              claims CRM is Tina's own), so a real client's ID number is never looked up in DEV.
 *                       "dev": on against the claims CRM whatever it is (TTT DEV by default), for testing.
 *                       Anything else: off; /claim says it isn't available.
 */
import { claimsLiveMode } from '../utils/claimsLiveSwitch';

let warned = false;

export function claimLinkMode(env: NodeJS.ProcessEnv = process.env): 'on' | 'dev' | null {
    const v = (env.CLAIMS_CLAIM_LINK ?? '').trim().toLowerCase();
    if (v === 'dev') return 'dev';
    if (v !== 'on') return null;
    if (claimsLiveMode(env)) return 'on';
    if (!warned) console.error('[ClaimLink] CLAIMS_CLAIM_LINK=on needs claims live (CLAIMS_LIVE=on on Tina\'s own CRM): the claim link stays OFF. Use "dev" to test against DEV.');
    warned = true;
    return null;
}
