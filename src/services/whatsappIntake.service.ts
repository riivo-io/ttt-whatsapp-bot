import * as msal from '@azure/msal-node';
import axios from 'axios';
import FormData from 'form-data';
import { dynamicsService } from './dynamics.service';
import { graphMailService } from './graphMail.service';
import {
    buildIntakeMetadata,
    classifyIntakeResponse,
    intakeConfigured,
    intakeEnabledFor,
    toIntakeNumber,
} from '../domain/whatsappIntake';

/**
 * Hands a WhatsApp file to the TTT filing agent's `POST /api/intake/whatsapp`
 * (docs/PRD-whatsapp-intake-handover.md, agent README "WhatsApp hand-over").
 * The agent files it under the same rules as email; Tina only replies to the
 * client. Auth is an Entra app token carrying the `Intake.WhatsApp` role.
 */

export type HandOverResult =
    | { status: 'accepted'; httpStatus: number }
    | { status: 'failed'; httpStatus?: number; error: string };

export type IntakeFile = {
    wamid: string;
    from: string;
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    caption?: string;
    receivedAt?: Date;
};

const RETRY_DELAYS_MS = [1000, 3000];

const TAXCREW_EMAIL = 'taxcrew@ttt-tax.co.za';
/** Graph's sendMail request is capped at 4 MB and base64 adds a third. */
const MAX_EMAIL_ATTACHMENT_BYTES = 3 * 1024 * 1024;

let cca: msal.ConfidentialClientApplication | null = null;
let cachedToken: { value: string; expiresAt: number } | null = null;

function client(): msal.ConfidentialClientApplication {
    if (!cca) {
        const tenant = process.env.WHATSAPP_INTAKE_TENANT_ID || process.env.GRAPH_TENANT_ID || '';
        cca = new msal.ConfidentialClientApplication({
            auth: {
                clientId: process.env.WHATSAPP_INTAKE_CLIENT_ID || process.env.GRAPH_CLIENT_ID || '',
                clientSecret: process.env.WHATSAPP_INTAKE_CLIENT_SECRET || process.env.GRAPH_CLIENT_SECRET || '',
                authority: `https://login.microsoftonline.com/${tenant}`,
            },
        });
    }
    return cca;
}

async function token(): Promise<string> {
    if (cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value;
    const res = await client().acquireTokenByClientCredential({ scopes: [process.env.WHATSAPP_INTAKE_SCOPE || ''] });
    if (!res?.accessToken) throw new Error('no access token for the intake scope');
    // Refresh a minute early so a token never expires mid-upload.
    const expiresAt = (res.expiresOn ? res.expiresOn.getTime() : Date.now() + 55 * 60 * 1000) - 60 * 1000;
    cachedToken = { value: res.accessToken, expiresAt };
    return res.accessToken;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * Whether this inbound file should go to the agent. False keeps Tina's own path:
 * flag off, number not on the pilot list, agent not configured, or a number the
 * agent can't take (non-SA).
 */
export function shouldHandOver(from: string): boolean {
    if (!intakeEnabledFor(from)) return false;
    if (!intakeConfigured()) {
        console.warn(`[Intake] intake_misconfigured: WHATSAPP_INTAKE_URL or WHATSAPP_INTAKE_SCOPE missing, keeping Tina's own filing for ${from}`);
        return false;
    }
    if (!toIntakeNumber(from)) {
        console.log(`[Intake] intake_skip_non_za phone=${from}, keeping Tina's own filing`);
        return false;
    }
    return true;
}

async function postOnce(file: IntakeFile): Promise<number | undefined> {
    const metadata = buildIntakeMetadata({
        wamid: file.wamid,
        from: toIntakeNumber(file.from) as string,
        receivedAt: file.receivedAt || new Date(),
        mimeType: file.mimeType,
        fileName: file.fileName,
        caption: file.caption,
        sendCaption: process.env.WHATSAPP_INTAKE_SEND_CAPTION === 'true',
    });
    const form = new FormData();
    form.append('file', file.buffer, { filename: file.fileName, contentType: file.mimeType });
    form.append('metadata', JSON.stringify(metadata), { contentType: 'application/json' });

    const res = await axios.post(process.env.WHATSAPP_INTAKE_URL as string, form, {
        headers: { ...form.getHeaders(), Authorization: `Bearer ${await token()}` },
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
        timeout: 60_000,
        validateStatus: () => true,
    });
    return res.status;
}

/** POST the file, retrying 5xx / 429 / network errors twice. */
export async function handOverToIntake(file: IntakeFile): Promise<HandOverResult> {
    let lastStatus: number | undefined;
    let lastError = '';
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
        try {
            lastStatus = await postOnce(file);
            lastError = `HTTP ${lastStatus}`;
        } catch (err: any) {
            lastStatus = undefined;
            lastError = err?.message || String(err);
        }
        const outcome = classifyIntakeResponse(lastStatus);
        if (outcome === 'accepted') {
            console.log(`[Intake] intake_accepted wamid=${file.wamid} phone=${file.from} file="${file.fileName}" status=${lastStatus}`);
            return { status: 'accepted', httpStatus: lastStatus as number };
        }
        if (outcome === 'fail' || attempt === RETRY_DELAYS_MS.length) break;
        console.warn(`[Intake] intake_retry wamid=${file.wamid} attempt=${attempt + 1} reason=${lastError}`);
        await sleep(RETRY_DELAYS_MS[attempt]);
    }
    console.error(`[Intake] intake_failed wamid=${file.wamid} phone=${file.from} file="${file.fileName}" reason=${lastError}`);
    return { status: 'failed', httpStatus: lastStatus, error: lastError };
}

/**
 * Last resort for a file from a number with no contact or lead (so no Note is
 * possible): email it to taxcrew so a person still sees it. A file too big to
 * attach still gets an email with the sender's number and file name, so the
 * team can ask for it again. Returns whether the file itself reached the inbox.
 */
async function emailToTeam(file: IntakeFile): Promise<boolean> {
    const attach = file.buffer.length <= MAX_EMAIL_ATTACHMENT_BYTES;
    const bodyText = [
        `A file arrived on WhatsApp from ${file.from}, a number with no contact or lead in Dynamics.`,
        'The hand-over to the filing agent failed, so it was not filed anywhere.',
        '',
        `File: ${file.fileName} (${file.mimeType}, ${file.buffer.length} bytes)`,
        file.caption ? `Caption: ${file.caption}` : '',
        `WhatsApp message id: ${file.wamid}`,
        '',
        attach
            ? 'The file is attached. Please file it or link it once the sender is identified.'
            : 'The file was too large to attach. Please ask the sender to send it again.',
    ].filter(line => line !== '').join('\n');
    const sent = await graphMailService.sendMail({
        to: TAXCREW_EMAIL,
        subject: `WhatsApp file from an unknown number (${file.from}) needs filing`,
        bodyText,
        attachments: attach ? [{ name: file.fileName, contentType: file.mimeType, content: file.buffer }] : undefined,
    });
    return sent && attach;
}

/**
 * Hand over; if that fails, put the file on the contact/lead as a Note, or for
 * an unknown number email it to taxcrew, so a consultant still sees it (the
 * file is never lost). No list rows or SharePoint copies, so nothing clashes
 * with the agent. Returns whether the file landed.
 */
export async function handOverOrKeep(
    file: IntakeFile,
    entity: { id: string; type: string } | null,
): Promise<{ landed: boolean; via: 'intake' | 'note' | 'email' | 'none' }> {
    const result = await handOverToIntake(file);
    if (result.status === 'accepted') return { landed: true, via: 'intake' };
    if (!entity) {
        const emailed = await emailToTeam(file);
        if (emailed) {
            console.error(`[Intake] intake_fallback wamid=${file.wamid} phone=${file.from} file="${file.fileName}" emailed to taxcrew`);
            return { landed: true, via: 'email' };
        }
        console.error(`[Intake] intake_fallback_failed wamid=${file.wamid} phone=${file.from} file="${file.fileName}" no contact, file not emailed`);
        return { landed: false, via: 'none' };
    }
    const saved = await dynamicsService.uploadDocument(entity, `[WhatsApp intake failed] ${file.fileName}`, file.mimeType, file.buffer);
    if (saved) {
        console.error(`[Intake] intake_fallback wamid=${file.wamid} ${entity.type}=${entity.id} file="${file.fileName}" kept as a Note`);
        return { landed: true, via: 'note' };
    }
    console.error(`[Intake] intake_fallback_failed wamid=${file.wamid} ${entity.type}=${entity.id} file="${file.fileName}"`);
    return { landed: false, via: 'none' };
}
