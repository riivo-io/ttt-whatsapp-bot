/**
 * Pure rules for handing WhatsApp files to the TTT filing agent
 * (docs/PRD-whatsapp-intake-handover.md). No I/O here, so the flag, number and
 * response rules are unit-tested without HTTP.
 */

export type IntakeEnv = Record<string, string | undefined>;

/** Digits only, as Meta sends `from` (e.g. "27821234567"). */
function digits(phone: string): string {
    return (phone || '').replace(/\D/g, '');
}

/**
 * Whether files from this number go to the agent. Needs WHATSAPP_INTAKE_ENABLED=true;
 * when WHATSAPP_INTAKE_PHONES is set, only those numbers (pilot allowlist).
 */
export function intakeEnabledFor(phone: string, env: IntakeEnv = process.env): boolean {
    if (env.WHATSAPP_INTAKE_ENABLED !== 'true') return false;
    const list = (env.WHATSAPP_INTAKE_PHONES || '')
        .split(',')
        .map(p => digits(p.trim()))
        .filter(Boolean);
    if (list.length === 0) return true;
    return list.includes(digits(phone));
}

/** URL and scope are both needed to call the agent. */
export function intakeConfigured(env: IntakeEnv = process.env): boolean {
    return !!(env.WHATSAPP_INTAKE_URL && env.WHATSAPP_INTAKE_SCOPE);
}

/**
 * The agent only takes South African numbers, as +27 and 9 digits. Returns null
 * for anything else, so the caller keeps the file on Tina's own path.
 */
export function toIntakeNumber(phone: string): string | null {
    const d = digits(phone);
    let national: string | null = null;
    if (d.length === 11 && d.startsWith('27')) national = d.slice(2);
    else if (d.length === 10 && d.startsWith('0')) national = d.slice(1);
    if (!national || !/^[1-9]\d{8}$/.test(national)) return null;
    return `+27${national}`;
}

export interface IntakeMetadata {
    wamid: string;
    from: string;
    receivedAt: string;
    mimeType: string;
    fileName: string;
    caption?: string;
}

export function buildIntakeMetadata(input: {
    wamid: string;
    from: string;
    receivedAt: Date;
    mimeType: string;
    fileName: string;
    caption?: string;
    sendCaption: boolean;
}): IntakeMetadata {
    const meta: IntakeMetadata = {
        wamid: input.wamid,
        from: input.from,
        receivedAt: input.receivedAt.toISOString(),
        mimeType: input.mimeType,
        fileName: input.fileName,
    };
    const caption = (input.caption || '').trim();
    if (input.sendCaption && caption) meta.caption = caption;
    return meta;
}

export type IntakeOutcome = 'accepted' | 'retry' | 'fail';

/**
 * 2xx (202 accepted or already-received) is done. 5xx, 429 and network errors
 * (status undefined) are worth a retry. Every other 4xx (401 no token, 403 no
 * role, 404 endpoint off, 400 bad body, 413 too big) won't get better.
 */
export function classifyIntakeResponse(status: number | undefined): IntakeOutcome {
    if (status === undefined) return 'retry';
    if (status >= 200 && status < 300) return 'accepted';
    if (status === 429 || status >= 500) return 'retry';
    return 'fail';
}
