/**
 * What the "Sign up to TTT" WhatsApp Flow writes about referrals and lead source on new_lead.
 *
 * Tina matches the website's contract: the typed code goes to riivo_referralcode / riivo_referralcodeused /
 * riivo_referraldate, and the PROD flow "Lead - Automated - Assign Referrer and Reroute Owner from Referral Code"
 * does the matching, sets riivo_referrer, reroutes the owner and (via the referrer link) thanks the referrer.
 * Tina does not match codes itself on sign-up.
 */

// Things people type into the optional code box that are not codes. A junk value would still fire the reroute flow.
const PLACEHOLDERS = new Set([
    'none', 'nil', 'null', 'nothing', 'unknown', 'n/a', 'na', 'no', 'nope', 'not applicable', 'test',
]);

// Website codes look like `junain117835`. Allow letters, digits, `_` and `-`; no spaces ("Old customer" is not a code).
const CODE_SHAPE = /^[A-Za-z0-9_-]{4,50}$/;

/** The code to write to the lead, or undefined when the field should stay blank. */
export function normaliseReferralCode(raw: string | null | undefined): string | undefined {
    const code = (raw || '').trim();
    if (!code) return undefined;
    if (PLACEHOLDERS.has(code.toLowerCase())) return undefined;
    if (!CODE_SHAPE.test(code)) return undefined;
    return code;
}

/**
 * riivo_leadsource for Tina sign-ups, from WHATSAPP_LEAD_SOURCE. Unset (the default) leaves the field blank.
 * Set it once a "WhatsApp - Tina" option exists in the global riivo_leadsources option set in that environment.
 * 463630005 is refused: in PROD it is "Refer and Earn", which is what made every Tina sign-up look like a referral.
 */
export function whatsappLeadSource(env: string | undefined = process.env.WHATSAPP_LEAD_SOURCE): number | undefined {
    const value = Number((env || '').trim());
    if (!Number.isInteger(value) || value <= 0) return undefined;
    if (value === 463630005) return undefined;
    return value;
}
