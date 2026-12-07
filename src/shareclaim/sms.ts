/**
 * TTTFG-5935: the one-time code goes by SMS through BulkSMS, the same account the CRM's flows text from
 * (riivo_BulkSMS_Username / riivo_BulkSMS_Password). Tina calls it directly, so the code never sits on a CRM row and
 * arrives in seconds. https://www.bulksms.com/developer/json/v1/#tag/Message
 *
 *   BULKSMS_USERNAME   the account's username (or API token id)
 *   BULKSMS_PASSWORD   its password (or API token secret)
 */
export const BULKSMS_URL = 'https://api.bulksms.com/v1/messages';
const TIMEOUT_MS = 10_000;

export type SendSms = (to: string, body: string) => Promise<boolean>;

/** A sender with these credentials. Never throws: a failed send is false, and the reason is logged without the text. */
export function bulkSms(username: string, password: string, fetcher: typeof fetch = fetch): SendSms {
    const auth = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
    return async (to, body) => {
        try {
            const res = await fetcher(BULKSMS_URL, {
                method: 'POST',
                headers: { Authorization: auth, 'Content-Type': 'application/json' },
                body: JSON.stringify({ to, body }),
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (res.ok) return true;
            console.error(`[ClaimLink] BulkSMS refused the code (HTTP ${res.status})`);
            return false;
        } catch (e) {
            console.error(`[ClaimLink] BulkSMS send failed: ${(e as Error).message}`);
            return false;
        }
    };
}

/** The sender from BULKSMS_USERNAME and BULKSMS_PASSWORD, or null when either is unset. */
export function bulkSmsFromEnv(env: NodeJS.ProcessEnv = process.env): SendSms | null {
    const user = env.BULKSMS_USERNAME?.trim();
    const pass = env.BULKSMS_PASSWORD?.trim();
    return user && pass ? bulkSms(user, pass) : null;
}
