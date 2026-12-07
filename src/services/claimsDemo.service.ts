/**
 * TTTFG-4830 (claims demo): Tina's real channels for src/domain/claimsDemoHost.ts.
 *
 * Off unless CLAIMS_DEMO_NUMBERS is set. It lists `number:contactId` pairs; a message from any other number never
 * reaches this file, so Tina's clients are untouched. A demo number gets only the claims flow, against the CRM in
 * CLAIMS_DEMO_DATAVERSE_URL (TTT DEV by default), never Tina's own CRM. Settings:
 *   CLAIMS_DEMO_NUMBERS            27821234567:<contact id in the demo CRM>,...
 *   CLAIMS_DEMO_DATAVERSE_URL      default https://tttdevelopment.crm4.dynamics.com (CLAIMS_DATAVERSE_URL wins over it)
 *   CLAIMS_LIVE / CLAIMS_LIVE_NUMBERS / CLAIMS_DATAVERSE_URL / CLAIMS_SHAREPOINT_SITE
 *                                  claims go live (20 Nov 2026): real clients get this same flow against Tina's own CRM.
 *                                  See src/utils/claimsLiveSwitch.ts and docs/claims-go-live.md
 *   CLAIMS_DEMO_DATAVERSE_CLIENT_ID / _CLIENT_SECRET / _TENANT_ID
 *                                  an app registration that is an application user in that CRM (default: DYNAMICS_*)
 *   CLAIMS_DEMO_SHAREPOINT_SITE    default tttfinancialgroup.sharepoint.com:/sites/TTTDevelopment (Graph: GRAPH_*)
 *   CLAIMS_BATCH_QUIET_MS          TTTFG-4830: how long Tina waits, after a reply that answers part of her numbered
 *                                  questions, before she lists what's still open (default 45000; 0: lists it at once)
 *   CLAIMS_FILES_QUIET_MS          TTTFG-4830: how long she waits after a photo for an evidence item before answering
 *                                  about all of them (the front and back, photos of the scene; default 15000)
 *   CLAIMS_REMINDERS               TTTFG-5212: "off" stops the 08:00 reminder of what each demo client still has to
 *                                  send (on by default; the cron is GET /api/cron/claims-reminders)
 *   CLAIMS_REMINDER_TEMPLATE       TTTFG-5212: the approved WhatsApp template every reminder goes as (body:
 *                                  REMINDER_TEMPLATE.whatsappBody, 3 variables). Unset: no reminder goes (the claim
 *                                  owner's Follow-ups still do)
 *   CLAIMS_REMINDER_TEMPLATE_LANG  its language code (default en)
 *   CLAIMS_MISSING_TEMPLATE        the user (18 Nov 2026): the approved WhatsApp template the reminder for a claim the client has
 *                                  submitted goes as (body: MISSING_REMINDER_TEMPLATE.whatsappBody, 3 variables). Unset: that
 *                                  reminder goes as CLAIMS_REMINDER_TEMPLATE, as before. Needs CLAIMS_REMINDER_TEMPLATE set too
 *   CLAIMS_MISSING_TEMPLATE_LANG   its language code (default: CLAIMS_REMINDER_TEMPLATE_LANG)
 *   CLAIMS_BROKER_ALERT_DAYS       TTTFG-5212: only when the demo CRM's riivo_ClaimReminderBrokerAlertDay can't be read
 *                                  (TTT sets the day there): the day the claim owner gets a Follow-up that the missing
 *                                  items haven't come (default 5)
 *   CLAIMS_STOP_AFTER_DAYS         TTTFG-5212: the same for riivo_ClaimReminderStopDay: the day the reminders stop and
 *                                  the owner gets a Follow-up to phone the client (default 10)
 *   CLAIMS_VOICE_NOTES             TTTFG-4830: "off" stops voice notes being transcribed (Tina asks the client to type).
 *                                  On by default; needs OPENAI_API_KEY. CLAIMS_TRANSCRIBE_MODEL, CLAIMS_TRANSCRIBE_LANGUAGE
 *                                  and CLAIMS_VOICE_MAX_SECONDS: see transcribe.service.ts
 *   CLAIMS_SIGN_TEMPLATE_SIGNED_OFF  TTTFG-5196: "yes" lets the "ready to sign" message go out (draft-1 wording until
 *                                  Insurance and Advice signs it off). Otherwise the claim owner gets a Follow-up and
 *                                  the client no link. Needs the signing page set up (src/signing/env.ts: SIGNING_PUBLIC_URL)
 *   CLAIMS_MESSAGE_MAX_CHARS       TTTFG-4830: what one client message makes Tina say goes out as one WhatsApp message,
 *                                  split only past this many characters (default 700; 0: each part on its own). See
 *                                  src/domain/claimsOutbox.ts, which also sends the taps (reply buttons and lists)
 *   CLAIMS_CONTACT_NUMBER          TTTFG-4830 (28 Oct 2026): a TTT number the client can call about the claim, said on
 *                                  the burst-geyser list ("You can also call TTT on ..."). Unset or blank: not said. No
 *                                  default: which number TTT gives out is TTT's decision. Also read by claims.service.ts
 * Supabase: claim_conversations (migration 20261023120000_claim_conversations.sql); signing_requests (20261027120000).
 * TTTFG-4830: every message in and out also goes where Tina keeps her own: Supabase's message log (sessions and
 * messages) and the demo CRM's timeline (riivo_whatsappcommunications), under the claim, else the request, else the
 * contact; a voice note with its transcript and the recording attached (writeDemoLog).
 */
import {
    batchQuietMs, claimsDemoBatchCheck, claimsFormDone, voiceHint, filesQuietMs, optionalQuietMs, claimsDemoReminder, claimsDemoTurn, demoContactFor, demoPhones, parseDemoNumbers, reminderDays, type ClaimsDemoDeps,
    type DemoConversation, type DemoOutcome, type DemoVoice, type VoiceHeard,
} from '../domain/claimsDemoHost';
import type { Dv } from '../departments/insurance/dataverse';
import type { ClientFile, ResumeFile } from '../departments/insurance/followon';
import type { IntentModel } from '../departments/insurance/intent';
import type { RoadsideModel } from '../departments/insurance/roadside-intent';
import { isRoadside } from '../departments/insurance/roadside-turn';
import type { ReplyModel, ReportedModel } from '../departments/insurance/reply';
import { NO_RESUME_STATE, type ResumeState } from '../departments/insurance/resume';
import { followUpPorts, lastReminderPort, reminderSettingsFromDataverse } from '../departments/insurance/resume-dataverse';
import type { UnderstandModel } from '../departments/insurance/understand';
import type { WalkthroughState } from '../departments/insurance/walkthrough';
import Anthropic from '@anthropic-ai/sdk';
import { claimsContactNumber, roadsideSwitch } from '../domain/claimsHost';
import { templateSettings, urlButtonSuffix, whatsAppTemplateFor } from '../domain/claimsTemplates';
import { interactiveFor, LINK_LOGGED, linkInteractive, loggedText, messageMaxChars, outbox, tappedText, withChoiceLines, withLinkLine, type OutPart } from '../domain/claimsOutbox';
import {
    blankForm, cachedDv, dataverseCall, demoClaimFormSession, demoClaimSigned, demoPorts, newCrmStats, newDemoLog, openDemoRequest, openRoadsideDemoRequest, withdrawOpenClaims, writeDemoLog,
    type CrmStats, type DemoChannels, type DemoLog, type DemoSigning, type Graph,
} from './claimsDemoWiring';
import type { SignedCallback } from '../departments/insurance/signing';
import { brokerFormOn, createGuidedLink, EMAIL_CLAIM_CALLER, guidedFormOn, guidedLinksFromEnv, postFormDone, type GuidedLinkDeps, type GuidedLinkRow } from '../claimform/links';
import type { ClaimFormDeps, ClaimFormSession } from '../routes/claimForm.route';
import { callbackSecretFromEnv, signingFromEnv } from '../signing/env';
import { callerCallbackKey, createSigningRequest } from '../signing/signing';
import { emailClaimSigning, signWithFormSignature } from '../claimform/signOnForm';
import { enqueueClaimsBatchCheck, enqueueClaimsFollowUp, enqueueClaimsFormDone, enqueueClaimsReminder } from '../queue/whatsappQueue';
import { getActivePhoneNumberId } from '../utils/messageContext';
import { metaWhatsAppService } from './meta.service';
import { supabaseService, type ClaimConversationRow } from './supabase.service';
import { transcribeVoiceNote } from './transcribe.service';
import { claimsCrmUrl, claimsLiveMode, claimsLiveOn, claimsSite } from '../utils/claimsLiveSwitch';
import { claimOwner, openLinkClaim } from '../departments/insurance/claim';
import { followOnTurn } from '../departments/insurance/followon';
import type { ClaimType, Policy } from '../departments/insurance/walkthrough';
import { ABANDONED_AFTER_MS, claimsConversation } from '../domain/claimsHost';
import { normaliseMobile } from '../shareclaim/otp';
import { claimLinkMode } from '../shareclaim/switch';

const INTENT_MODEL = process.env.CLAIMS_INTENT_MODEL || 'claude-haiku-4-5-20251001';
const UNDERSTAND_MODEL = process.env.CLAIMS_UNDERSTAND_MODEL || 'claude-sonnet-4-6';
const SIGN_UP_LINK = process.env.CLAIMS_SIGNUP_LINK || 'https://www.ttt-tax.co.za/client-onboarding';

/** The demo contact for this sender, or null: not a demo number (or no demo numbers set). */
export const claimsDemoContact = (from: string): string | null => demoContactFor(parseDemoNumbers(process.env.CLAIMS_DEMO_NUMBERS), from);

/**
 * Claims go live (20 Nov 2026): a live client's conversation counts as in progress for this long after its last turn.
 * Within it, their messages (files and voice notes too) go to the claims flow first; one that isn't about the claim is
 * let go to Tina's normal path. After it, a claim reply still reaches the claim through service routing's insurance side.
 */
const LIVE_IN_PROGRESS_MS = 14 * 24 * 3_600_000;

/** Claims go live: the contact of a live client's claim conversation, demo numbers aside. Null when there is none. */
async function liveContact(phone: string): Promise<{ contactId: string; row: ClaimConversationRow } | null> {
    if (claimsDemoContact(phone) || !claimsLiveOn(phone)) return null;
    const row = await supabaseService.getClaimConversation(phone);
    return row?.contact_id ? { contactId: row.contact_id, row } : null;
}

/**
 * Claims go live: the live client whose claim conversation is in progress on this number (a walkthrough, roadside, or a
 * claim the follow-on is on), else null. whatsappProcessor sends their message to handleClaimsLiveMessage first.
 */
export async function claimsLiveConversation(phone: string, now: Date = new Date()): Promise<string | null> {
    const live = await liveContact(phone);
    if (!live) return null;
    const { row } = live;
    if (now.getTime() - Date.parse(row.updated_at) > LIVE_IN_PROGRESS_MS) return null;
    const resume = row.resume as ResumeState | null;
    return row.walkthrough || resume?.followOn || resume?.pending ? live.contactId : null;
}

/** The contact a queued claims job (batch check, form done, reminder) is for: a demo number's, else a live client's. */
async function claimsContactFor(phone: string): Promise<{ contactId: string; live: boolean } | null> {
    const demo = claimsDemoContact(phone);
    if (demo) return { contactId: demo, live: false };
    const live = await liveContact(phone).catch(() => null);
    return live ? { contactId: live.contactId, live: true } : null;
}

// --- client-credential tokens ------------------------------------------------------------------------------------------
const tokens = new Map<string, { value: string; until: number }>();
async function appToken(tenant: string, clientId: string, secret: string, scope: string): Promise<string> {
    const key = `${clientId}|${scope}`;
    const t = tokens.get(key);
    if (t && t.until > Date.now() + 60_000) return t.value;
    const res = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
        method: 'POST',
        signal: AbortSignal.timeout(DEADLINE_MS),
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: secret, scope }),
    });
    if (!res.ok) throw new Error(`[ClaimsDemo] token for ${scope}: HTTP ${res.status}`);
    const j = (await res.json()) as { access_token: string; expires_in: number };
    tokens.set(key, { value: j.access_token, until: Date.now() + j.expires_in * 1000 });
    return j.access_token;
}

function dataverse(stats: CrmStats): Dv {
    const url = claimsCrmUrl();
    const tenant = process.env.CLAIMS_DEMO_DATAVERSE_TENANT_ID || process.env.DYNAMICS_TENANT_ID || '';
    const id = process.env.CLAIMS_DEMO_DATAVERSE_CLIENT_ID || process.env.DYNAMICS_CLIENT_ID || '';
    const secret = process.env.CLAIMS_DEMO_DATAVERSE_CLIENT_SECRET || process.env.DYNAMICS_CLIENT_SECRET || '';
    // Each row read once per message (cachedDv); a 429 waited out (dataverseCall).
    return cachedDv(dataverseCall(url, () => appToken(tenant, id, secret, `${url}/.default`), { deadlineMs: DEADLINE_MS, stats }), stats);
}

const graph: Graph = async (method, path, body, contentType) => {
    const token = await appToken(process.env.GRAPH_TENANT_ID || '', process.env.GRAPH_CLIENT_ID || '', process.env.GRAPH_CLIENT_SECRET || '', 'https://graph.microsoft.com/.default');
    // A file sent in one call gets a second more for every 250 kB on top of the usual limit (25 MB: about two more minutes).
    return fetch(path.startsWith('https://') ? path : `https://graph.microsoft.com/v1.0${path}`, {
        method, body, signal: AbortSignal.timeout(DEADLINE_MS + Math.ceil((body?.length ?? 0) / 250_000) * 1000), headers:{ Authorization: `Bearer ${token}`, ...(contentType ? { 'Content-Type': contentType } : {}) },
    });
};

/**
 * TTTFG-4830: one message as WhatsApp gets it: with its choices as buttons or a list when they fit (interactiveFor),
 * else as numbered lines. A send Meta refuses is tried once more, then (with choices) once as plain text with the lines,
 * then logged with Meta's reason. It never stops the turn halfway: the claim is already written, so the conversation
 * state must be saved with it.
 */
async function deliver(to: string, m: OutPart, log: DemoLog): Promise<void> {
    const at = new Date().toISOString();
    const interactive = m.choices?.length ? interactiveFor(m.text, m.choices) : null;
    // TTTFG-5562: a link goes as WhatsApp's button; the log keeps the words, never the address.
    const button = m.link ? linkInteractive(m.text, m.link) : null;
    const rich = interactive ?? button;
    const lines = m.link ? withLinkLine(m.text, m.link) : m.choices?.length ? withChoiceLines(m.text, m.choices) : m.text;
    const tries: (() => Promise<string | null>)[] = rich
        ? [() => metaWhatsAppService.sendInteractive(to, rich), () => metaWhatsAppService.sendInteractive(to, rich), () => metaWhatsAppService.sendMessage(to, lines)]
        : [() => metaWhatsAppService.sendMessage(to, lines), () => metaWhatsAppService.sendMessage(to, lines)];
    for (const [i, send] of tries.entries()) {
        try {
            const wamid = await send();
            if (!wamid) console.warn(`[ClaimsDemo] WhatsApp send to ${to} returned no message id`);
            log.outbound.push({ text: m.link ? `${m.text}\n${LINK_LOGGED}` : interactive && i < 2 ? loggedText(m) : lines, at, wamid });
            return;
        } catch (e: any) {
            console.error(`[ClaimsDemo] WhatsApp send to ${to} refused (attempt ${i + 1}):`, JSON.stringify(e?.response?.data ?? e?.message));
            if (i === 0) await new Promise((r) => setTimeout(r, 2000));
        }
    }
    log.outbound.push({ text: `${m.link ? `${m.text}\n${LINK_LOGGED}` : lines}\n(WhatsApp didn't deliver this message.)`, at });
}

/**
 * TTTFG-4830: every send goes into `log` as well (what WhatsApp didn't deliver says so), for writeDemoLog. Texts wait in
 * the outbox until flush(), at the end of the job, so one client message gets one message back (claimsOutbox.ts); a
 * document or a template goes after the texts before it.
 */
const channels = (stats: CrmStats, log: DemoLog): DemoChannels & { flush(): Promise<void> } => {
    const box = outbox((to, m) => deliver(to, m, log), messageMaxChars(process.env.CLAIMS_MESSAGE_MAX_CHARS));
    return {
        dv: dataverse(stats),
        graph,
        site: claimsSite(),
        sendText: async (to, text, choices, link) => box.push(to, { text, ...(choices?.length ? { choices } : {}), ...(link ? { link } : {}) }),
        flush: () => box.flush(),
        sendDocument: async (to, bytes, fileName, caption) => {
            await box.flush();
            const at = new Date().toISOString();
            const r = await metaWhatsAppService.sendDocument(to, bytes, fileName, caption);
            if (!r.delivered) console.warn(`[ClaimsDemo] Document ${fileName} to ${to} not delivered: ${r.error ?? (r.dryRun ? 'dry run' : 'unknown')}`);
            log.outbound.push({ text: `${caption}\n📎 ${fileName}${r.delivered ? '' : "\n(WhatsApp didn't deliver this document.)"}`, at });
        },
        ...(process.env.CLAIMS_REMINDER_TEMPLATE || process.env.CLAIMS_MISSING_TEMPLATE ? {
            sendTemplate: async (to: string, params: string[], message?: string, buttonUrl?: string) => {
                // The missing-items reminder has a template for each number of bullets: its body variables are the claim, then one a bullet.
                const template = whatsAppTemplateFor(message, process.env, params.length - 1);
                if (!template) throw new Error(`No WhatsApp template set up for "${message ?? 'the reminder'}"`);
                // The user (18 Nov 2026): the form's link is the template's "Add missing items" button; the token is the button's variable.
                const token = buttonUrl ? urlButtonSuffix(buttonUrl) : undefined;
                if (buttonUrl && !token) throw new Error(`The claim form link doesn't fit the button of WhatsApp template ${template.name} (it is registered as <SIGNING_PUBLIC_URL>/claim-form/{{1}})`);
                await box.flush();
                const at = new Date().toISOString();
                const r = await metaWhatsAppService.sendTemplate(to, {
                    name: template.name, languageCode: template.language, bodyVariables: params, ...(token ? { buttonUrlParams: [{ index: 0, text: token }] } : {}),
                });
                if (!r.delivered) throw new Error(`WhatsApp template ${template.name} to ${to} refused: ${r.error ?? 'unknown'}`);
                log.outbound.push({ text: `WhatsApp template ${template.name}: ${params.join(' | ')}${token ? ' [button: Add missing items]' : ''}`, at });
            },
        } : {}),
        mediaBytes: async (mediaId) => (await metaWhatsAppService.downloadMedia(mediaId)).buffer,
        note: (text) => console.log(`[ClaimsDemo] ${text}`),
        signing: signing(),
        ...guidedLinkMaker(),
    };
};

/** TTTFG-5562: the guided form's links, when the page is set up (src/claimform/links.ts). */
function guidedLinkMaker(): Pick<DemoChannels, 'guidedLink'> {
    const found = guidedLinksFromEnv();
    if (!found) return {};
    const d = withBrokerLink(found);
    return { guidedLink: ({ claimId, phone, contactId }) => createGuidedLink(d, { claimId, phone, contactId, phoneNumberId: getActivePhoneNumberId() || null }) };
}

/**
 * The user (20 Nov 2026): with CLAIMS_BROKER_FORM on, the client's form link also gives the claim's broker a link of their
 * own (links.ts), and it goes on the claim: My Day shows it with the claim, and the email agent emails it to the broker
 * (the claim's change step on riivo_brokerformlink). Both channels: the WhatsApp link here, an email claim's through the API.
 */
function withBrokerLink(d: GuidedLinkDeps): GuidedLinkDeps {
    if (!brokerFormOn(process.env.CLAIMS_BROKER_FORM)) return d;
    return {
        ...d,
        onBrokerLink: async ({ claimId, url, expiresAt }) => {
            await dataverse(newCrmStats())('PATCH', `riivo_claims(${claimId})`, { riivo_brokerformlink: url, riivo_brokerformlinkexpires: expiresAt });
        },
    };
}

/** TTTFG-5196: the signing page, when it's set up. Its callback comes back to /webhook/claim-signed (handleClaimSigned). */
function signing(): DemoSigning | undefined {
    const d = signingFromEnv();
    if (!d) return undefined;
    const links = guidedLinksFromEnv();
    return {
        create: (input) => createSigningRequest(d, { ...input, callbackUrl: `${d.publicUrl}/webhook/claim-signed` }),
        signedOff: process.env.CLAIMS_SIGN_TEMPLATE_SIGNED_OFF === 'yes',
        ...(links ? signWithFormSignature(d, links) : {}),
    };
}


/**
 * TTTFG-5196: the client signed a demo claim's form (routes/claimSigned.route.ts). The callback sends the client
 * nothing, so its message log stays empty and isn't written.
 */
export const handleClaimSigned = (cb: SignedCallback) => demoClaimSigned(channels(newCrmStats(), newDemoLog()), cb);

/** Every outside call gets a deadline, so one slow call can't hold the client's queue. */
const DEADLINE_MS = 20_000;

/**
 * The demo's Claude call: one forced tool call. A rate limit or overload is retried here, with the SDK's backoff,
 * rather than sending the message back to the queue: a message handled twice is read against the next question.
 */
let anthropic: Anthropic | undefined;
const claude = () => (anthropic ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY || '', maxRetries: 3, timeout: 30_000 }));
function demoModel(model: string, name: string) {
    return async (req: { system: string; user: string; schema: object }): Promise<unknown> => {
        const t = Date.now();
        const res = await claude().messages.create({
            model, max_tokens: 2048, system: req.system, messages: [{ role: 'user', content: req.user }],
            tools: [{ name, description: 'Record the answer.', input_schema: req.schema as Anthropic.Tool.InputSchema }],
            tool_choice: { type: 'tool', name },
        });
        console.log(`[ClaimsDemo] Claude ${name} ${Date.now() - t}ms`);
        return res.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')?.input;
    };
}

/**
 * TTTFG-4830: a voice note as text: downloaded from Meta and transcribed. Logged with its length and timing, never its
 * words. A failure is logged and read as "can't listen right now", so the client is asked to type or send it again.
 */
async function hear(ch: DemoChannels, phone: string, voice: DemoVoice, hint: string, log: DemoLog): Promise<VoiceHeard> {
    const started = Date.now();
    // The recording and what was heard go on the timeline (writeDemoLog), even when it couldn't be used.
    const kept: NonNullable<NonNullable<DemoLog['inbound']>['voice']> = { seconds: null, mimeType: voice.mimeType };
    if (log.inbound) log.inbound.voice = kept;
    try {
        const bytes = await ch.mediaBytes(voice.id);
        kept.bytes = bytes;
        const r = await transcribeVoiceNote(bytes, voice.mimeType, hint);
        kept.seconds = r.seconds;
        const length = r.seconds === null ? `${Math.round(bytes.length / 1024)} KB` : `${r.seconds}s`;
        if ('problem' in r) {
            console.log(`[ClaimsDemo] ${phone}: voice note (${voice.mimeType}, ${length}) not used: ${r.problem}`);
            kept.problem = r.problem;
            return { problem: r.problem };
        }
        console.log(`[ClaimsDemo] ${phone}: voice note ${length} heard in ${Date.now() - started}ms (${r.model} ${r.ms}ms, ${r.text.length} chars)`);
        kept.transcript = r.text;
        return { text: r.text };
    } catch (e: any) {
        console.error(`[ClaimsDemo] ${phone}: voice note not transcribed after ${Date.now() - started}ms:`, e?.response?.data ?? e?.message);
        kept.problem = 'unavailable';
        return { problem: 'unavailable' };
    }
}

/**
 * TTTFG-4830: the job's messages to Supabase's message log and the demo CRM's timeline, filed under the claim the
 * conversation is on after the job (or was on before it), else its request. Never throws.
 */
async function writeLog(ch: DemoChannels, log: DemoLog, phone: string, contactId: string, before: ClaimConversationRow | null): Promise<void> {
    try {
        const after = await supabaseService.getClaimConversation(phone).catch(() => null);
        const claimOf = (row: ClaimConversationRow | null) => (row?.resume as ResumeState | null)?.followOn?.claimId || undefined;
        await writeDemoLog({
            dv: ch.dv,
            saveMessages: async (to, contact, messages) => {
                const session = await supabaseService.getOrCreateSession(to, contact, 'client');
                for (const m of messages) await supabaseService.saveMessage(session.id, m.role, m.content);
            },
        }, log, { phone, contactId, claimId: claimOf(after) ?? claimOf(before), requestId: after?.request_id || before?.request_id || undefined });
    } catch (e) {
        console.error(`[ClaimsDemo] ${phone}: conversation log not written:`, (e as Error).message);
    }
}

function deps(phone: string, contactId: string, ch: DemoChannels, log: DemoLog, live = false): ClaimsDemoDeps {
    return {
        ...(live ? { live: true } : {}),
        async load(phone) {
            const row = await supabaseService.getClaimConversation(phone);
            return row ? {
                contactId: row.contact_id, requestId: row.request_id,
                // TTTFG-5299: the walkthrough column holds a roadside conversation instead, when there is one.
                walk: isRoadside(row.walkthrough) ? null : (row.walkthrough as WalkthroughState | null) ?? null,
                roadside: isRoadside(row.walkthrough) ? row.walkthrough : null,
                said: ((row.walkthrough as { said?: string[] } | null)?.said) ?? [],
                resume: (row.resume as ResumeState) ?? NO_RESUME_STATE, held: (row.held as ResumeFile[]) ?? [], lastSent: row.last_sent, updatedAt: row.updated_at,
            } : null;
        },
        save: (phone, c: DemoConversation) => supabaseService.saveClaimConversation({
            // The client's walkthrough messages ride along in the walkthrough column (no extra column needed).
            phone_number: phone, contact_id: c.contactId, request_id: c.requestId,
            walkthrough: c.walk ? { ...c.walk, said: c.said ?? [] } : c.roadside ?? null,
            resume: c.resume, held: c.held, last_sent: c.lastSent,
        }),
        remove: (phone) => supabaseService.deleteClaimConversation(phone),
        ports: (_requestId, sent) => demoPorts(ch, phone, contactId, sent),
        intentModel: demoModel(INTENT_MODEL, 'record_claim_intent') as IntentModel,
        // TTTFG-5299: roadside help, off unless ROADSIDE_ENABLED=true (read on every message).
        ...(roadsideSwitch(process.env.ROADSIDE_ENABLED) ? {
            roadsideModel: demoModel(process.env.CLAIMS_ROADSIDE_MODEL || INTENT_MODEL, 'record_roadside_intent') as RoadsideModel,
            openRoadsideRequest: (contactId: string, phone: string, text: string) => openRoadsideDemoRequest(ch.dv, contactId, phone, text),
        } : {}),
        understandModel: demoModel(UNDERSTAND_MODEL, 'record_answer') as UnderstandModel,
        replyModel: demoModel(UNDERSTAND_MODEL, 'record_reply') as ReplyModel,
        reportedModel: demoModel(UNDERSTAND_MODEL, 'record_known_answers') as ReportedModel,
        openRequest: (contactId, phone, text) => openDemoRequest(ch.dv, contactId, phone, text),
        withdrawOpenClaims: (contactId) => withdrawOpenClaims(ch.dv, contactId),
        say: (phone, text) => ch.sendText(phone, text),
        signUpLink: SIGN_UP_LINK,
        contactNumber: claimsContactNumber(process.env.CLAIMS_CONTACT_NUMBER),
        lastReminderOn: (claimId) => lastReminderPort(ch.dv).lastReminderOn(claimId),
        lastBrokerStepOn: (claimId, step) => lastReminderPort(ch.dv).lastBrokerStepOn(claimId, step),
        // Without a way to make the link the claim must carry on as chat, walkthrough and all.
        ...(ch.guidedLink && guidedFormOn(process.env.CLAIMS_GUIDED_FORM, phone) ? { guidedForm: true } : {}),
        // The user (20 Nov 2026): the email agent thanks the client for the missing-items form's Submit (and stamps nothing else).
        ...(missingItemsOn(process.env.CLAIMS_MISSING_ITEMS) ? { missingItemsByAgent: true } : {}),
        ...((process.env.CLAIMS_VOICE_NOTES || '').trim().toLowerCase() === 'off'
            ? {}
            : { transcribe: (voice: DemoVoice, hint: string) => hear(ch, phone, voice, hint, log) }),
        ...(batchQuietMs(process.env.CLAIMS_BATCH_QUIET_MS) > 0
            ? { scheduleBatchCheck: (to: string, token: string, what: 'answers' | 'files' | 'optional') => enqueueClaimsBatchCheck(to, token,
                what === 'files' ? filesQuietMs(process.env.CLAIMS_FILES_QUIET_MS)
                : what === 'optional' ? optionalQuietMs(process.env.CLAIMS_OPTIONAL_QUIET_MS)
                : batchQuietMs(process.env.CLAIMS_BATCH_QUIET_MS), getActivePhoneNumberId() || null) }
            : {}),
    };
}
/**
 * TTTFG-5562 (AC 6): the worker's half of Submit, on the client's own queue. Never throws: the answers are on the claim,
 * and the client's next message carries on from them.
 */
export async function handleClaimsFormDone(phone: string, claimId: string): Promise<void> {
    const who = (await claimsContactFor(phone)) ?? (await claimLinkContact(phone, claimId));
    if (!who || !claimId) return;
    const { contactId, live } = who;
    const stats = newCrmStats();
    const log = newDemoLog();
    const ch = channels(stats, log);
    try {
        const outcome = await claimsFormDone(deps(phone, contactId, ch, log, live), phone, claimId, new Date());
        console.log(`[ClaimsDemo] ${phone}: guided form ${outcome}; CRM ${stats.reads} reads (${stats.cached} from cache), ${stats.writes} writes`);
    } catch (e) {
        console.error(`[ClaimsDemo] ${phone} guided form end failed:`, (e as Error).message, (e as Error).stack);
    }
    await ch.flush();
    await writeLog(ch, log, phone, contactId, null);
}

/** TTTFG-5562: the web host's half of the guided form: one link's claim, through the same ports as a WhatsApp message. */
/**
 * CLAIMS_MISSING_ITEMS (the user, 20 Nov 2026): "on" stamps the claim when the client submits the missing-items form, and the email
 * agent (on its own CLAIMS_MISSING_ITEMS) files a PDF of what they entered, clears the SAPS flag, emails the broker and thanks the
 * client; Tina then sends nothing of her own on that Submit. Needs riivo_claim.riivo_missingitemsreceivedon. Off by default.
 */
const missingItemsOn = (raw: string | undefined) => (raw ?? '').trim().toLowerCase() === 'on';

function claimFormSession(link: GuidedLinkRow): ClaimFormSession {
    const session = baseClaimFormSession(link);
    if (!missingItemsOn(process.env.CLAIMS_MISSING_ITEMS)) return session;
    return {
        ...session,
        missingItemsSent: async () => {
            await dataverse(newCrmStats())('PATCH', `riivo_claims(${link.claim_id})`, { riivo_missingitemsreceivedon: new Date().toISOString() });
        },
    };
}

function baseClaimFormSession(link: GuidedLinkRow): ClaimFormSession {
    return demoClaimFormSession(channels(newCrmStats(), newDemoLog()), link, {
        hear: (bytes, mimeType, hint) => transcribeVoiceNote(bytes, mimeType, voiceHint(hint)),
        async carryOn() {
            // TTTFG-5188: an email claim's link: the email agent carries on, under the signing callback's key for its caller.
            if (link.callback_url) {
                const secret = callbackSecretFromEnv();
                if (!secret) throw new Error('No callback key');
                await postFormDone(link, callerCallbackKey(secret, EMAIL_CLAIM_CALLER), EMAIL_CLAIM_CALLER);
                return;
            }
            try {
                await enqueueClaimsFormDone(link.phone, link.claim_id, link.phone_number_id);
            } catch (e) {
                // No queue (the bus is down): run it here rather than leave the client waiting.
                console.warn('[ClaimForm] Queueing the end of the form failed; running it now:', (e as Error).message);
                await handleClaimsFormDone(link.phone, link.claim_id);
            }
        },
    });
}

/** TTTFG-5562: the guided form's route, when the page is set up. */
export function claimFormDeps(): ClaimFormDeps | null {
    const found = guidedLinksFromEnv();
    const d = found ? withBrokerLink(found) : null;
    const signingDeps = signingFromEnv();
    return d ? { ...d, session: claimFormSession, whatsApp: process.env.CLAIMS_TINA_NUMBER?.trim() || null, apiKey: process.env.SIGNING_API_KEY || undefined,
        // The user (9 Nov 2026): with the signing page set up, the client signs at the end of the form.
        // The user (9 Nov 2026): an email claim's client too; the email agent has its own request signed with it.
        ...(signingDeps ? { signOnForm: true, emailSigning: emailClaimSigning(signingDeps, d) } : {}),
        blankForm: (url) => blankForm(channels(newCrmStats(), newDemoLog()), url) } : null;
}

export interface DemoInbound {
    from: string;
    text: string;
    document?: { id: string; filename: string; mimeType: string };
    /** TTTFG-4830: a voice note or audio file. */
    audio?: { id: string; mimeType: string };
    /** TTTFG-4830: the id of a reply button or list row the client tapped; a claims choice's id says what the tap means. */
    interactiveId?: string;
    wamid?: string;
}

/**
 * TTTFG-4830: the check scheduled after a part-answered batch of claim questions (whatsappProcessor routes it here).
 * Never throws: a check that fails leaves Tina waiting, and the client's next message carries on as usual.
 */
export async function handleClaimsDemoBatchCheck(phone: string, token: string): Promise<void> {
    const who = (await claimsContactFor(phone)) ?? (await claimLinkContact(phone));
    if (!who || !token) return;
    const { contactId, live } = who;
    const stats = newCrmStats();
    const log = newDemoLog();
    const ch = channels(stats, log);
    try {
        const outcome = await claimsDemoBatchCheck(deps(phone, contactId, ch, log, live), phone, token, new Date());
        console.log(`[ClaimsDemo] ${phone}: batch check ${outcome}; CRM ${stats.reads} reads (${stats.cached} from cache), ${stats.writes} writes`);
    } catch (e) {
        console.error(`[ClaimsDemo] ${phone} batch check failed:`, (e as Error).message, (e as Error).stack);
    }
    await ch.flush();
    await writeLog(ch, log, phone, contactId, null);
}

/**
 * TTTFG-5212 (first cut): the 08:00 cron queues one reminder per demo number on its own session (the worker runs
 * handleClaimsDemoReminder). Returns how many were queued; none when CLAIMS_REMINDERS is "off".
 * `testPhone`: a test by hand: only that demo number (any SA format), now, even if the client wrote today.
 */
export async function enqueueClaimsDemoReminders(now: Date = new Date(), testPhone?: string): Promise<number> {
    if ((process.env.CLAIMS_REMINDERS || '').trim().toLowerCase() === 'off') return 0;
    const day = new Date(now.getTime() + 2 * 3_600_000).toISOString().slice(0, 10);
    const local = testPhone?.replace(/\D/g, '').slice(-9);
    const demo = demoPhones(process.env.CLAIMS_DEMO_NUMBERS).map((p) => p.phone);
    // Claims go live: every live client who has had a claim conversation (the reminder itself finds their open claims).
    const live = claimsLiveMode()
        ? (await supabaseService.listClaimConversationPhones()).filter((p) => !claimsDemoContact(p) && claimsLiveOn(p))
        : [];
    const phones = [...demo, ...live].filter((p) => !testPhone || p.endsWith(local ?? '-'));
    for (const phone of phones) await enqueueClaimsReminder(phone, day, !!testPhone);
    return phones.length;
}

/**
 * TTTFG-5212 AC 6: the broker alert day and the stop day, as TTT sets them in the demo CRM's environment variables; the
 * app settings stand in for one that can't be read.
 */
async function reminderDaysFromCrm(dv: Dv) {
    const fallback = reminderDays(process.env.CLAIMS_BROKER_ALERT_DAYS, process.env.CLAIMS_STOP_AFTER_DAYS);
    try {
        return { ...fallback, ...(await reminderSettingsFromDataverse(dv)) };
    } catch (e) {
        console.warn('[ClaimsDemo] reminder days not read from the CRM, the app settings apply:', (e as Error).message);
        return fallback;
    }
}

/** TTTFG-5212: one demo number's morning reminder (whatsappProcessor routes it here). Never throws. */
export async function handleClaimsDemoReminder(phone: string, o: { test?: boolean } = {}): Promise<void> {
    const who = await claimsContactFor(phone);
    if (!who) return;
    const { contactId, live } = who;
    const stats = newCrmStats();
    const log = newDemoLog();
    const ch = channels(stats, log);
    try {
        // A test by hand goes out even if the client wrote today (still once per claim per day).
        const r = await claimsDemoReminder(deps(phone, contactId, ch, log, live), phone, contactId, new Date(), {
            ...templateSettings(), ...(o.test ? { fromDay: 0 } : {}),
            ...(await reminderDaysFromCrm(ch.dv)),
        });
        const said = r === 'walkthrough' ? 'reporting a claim, no reminder' : r.map((o) => `${o.reference} ${'sent' in o ? `sent (${o.sent})` : o.skipped}`
            + (o.broker ? `, owner's ${o.broker} Follow-up` : '')).join(', ') || 'no open claims';
        console.log(`[ClaimsDemo] ${phone}: ${o.test ? 'test' : 'morning'} reminder: ${said}; CRM ${stats.reads} reads, ${stats.writes} writes`);
    } catch (e) {
        console.error(`[ClaimsDemo] ${phone} morning reminder failed:`, (e as Error).message, (e as Error).stack);
    }
    await ch.flush();
    await writeLog(ch, log, phone, contactId, null);
}

/**
 * The user (30 Nov 2026): the WhatsApp number Tina follows a contact up on: a demo number's, else the latest live claim
 * conversation's (live clients only while claims are live for them). Null: Tina has no conversation with them.
 */
async function claimsPhoneFor(contactId: string): Promise<string | null> {
    const id = contactId.toLowerCase();
    const demo = demoPhones(process.env.CLAIMS_DEMO_NUMBERS).find((p) => p.contactId.toLowerCase() === id);
    if (demo) return demo.phone;
    if (!claimsLiveMode()) return null;
    const phones = await supabaseService.claimConversationPhonesFor(contactId);
    return phones.find((p) => !claimsDemoContact(p) && claimsLiveOn(p)) ?? null;
}

/**
 * The user (30 Nov 2026): on the pack step in My Day the broker confirmed a list of what is outstanding on a WhatsApp claim
 * where there was nothing, and My Day stamped riivo_outstandingfollowupon. Each one found here is queued on the client's own
 * session (handleClaimsFollowUp sends it). The email agent sends an email claim's. Polled every minute by the worker
 * (claimsFollowUpPoller.ts); CLAIMS_REMINDERS=off: none. A claim whose client Tina has no conversation with has its stamp
 * taken, so it isn't looked at again: the broker's steps and the morning reminder are all there is for it.
 */
export async function enqueueClaimsFollowUps(): Promise<{ queued: number; noConversation: number }> {
    const out = { queued: 0, noConversation: 0 };
    if ((process.env.CLAIMS_REMINDERS || '').trim().toLowerCase() === 'off') return out;
    const ports = followUpPorts(dataverse(newCrmStats()));
    for (const due of (await ports.followUpsDue()).filter((d) => d.channel === 'WhatsApp')) {
        const phone = await claimsPhoneFor(due.contactId);
        if (phone) {
            await enqueueClaimsFollowUp(phone, due.claimId, due.at);
            out.queued++;
            continue;
        }
        if (await ports.takeFollowUp(due.claimId, due.at)) {
            out.noConversation++;
            console.warn(`[ClaimsDemo] follow-up on claim ${due.claimId}: no WhatsApp conversation with the client, nothing sent`);
        }
    }
    return out;
}

/**
 * The user (30 Nov 2026): the follow-up the broker asked for, on the client's session: Tina takes the claim's stamp (so it goes
 * once, whichever worker got here first) and sends the list now, as the morning reminder would (ReminderSettings.followUp), then
 * every morning as usual. Never throws.
 */
export async function handleClaimsFollowUp(phone: string, claimId: string, at: string): Promise<void> {
    const who = await claimsContactFor(phone);
    if (!who || !claimId || !at) return;
    const { contactId, live } = who;
    const stats = newCrmStats();
    const log = newDemoLog();
    const ch = channels(stats, log);
    try {
        if (!(await followUpPorts(ch.dv).takeFollowUp(claimId, at))) return;
        const r = await claimsDemoReminder(deps(phone, contactId, ch, log, live), phone, contactId, new Date(), {
            ...templateSettings(), ...(await reminderDaysFromCrm(ch.dv)), followUp: { claimId },
        });
        const said = r === 'walkthrough' ? 'reporting a claim, not sent (the morning reminder has it)'
            : r.map((o) => `${o.reference} ${'sent' in o ? `sent (${o.sent})` : o.skipped}`).join(', ') || 'claim not open';
        console.log(`[ClaimsDemo] ${phone}: follow-up the broker asked for: ${said}; CRM ${stats.reads} reads, ${stats.writes} writes`);
    } catch (e) {
        console.error(`[ClaimsDemo] ${phone} follow-up on claim ${claimId} failed:`, (e as Error).message, (e as Error).stack);
    }
    await ch.flush();
    await writeLog(ch, log, phone, contactId, null);
}

/**
 * One message from a demo number, handled exactly once. Nothing is thrown back to the worker: a redelivered message
 * would be read again against the next question (and could open the same claim twice). An error is logged and
 * answered with an apology.
 */
export async function handleClaimsDemoMessage(m: DemoInbound, contactId: string): Promise<void> {
    await claimsMessage(m, contactId, { live: false });
}

/**
 * Claims go live: one message from a live client, for the claims flow against Tina's own CRM. `force`: the client tapped
 * Report a claim or sent the claim link. False when it wasn't about a claim (nothing was said or kept): Tina's normal
 * path carries on with it.
 */
export async function handleClaimsLiveMessage(m: DemoInbound, contactId: string, o: { force?: boolean } = {}): Promise<boolean> {
    return (await claimsMessage(m, contactId, { live: true, ...o })) !== 'not-claims';
}

async function claimsMessage(m: DemoInbound, contactId: string, o: { live: boolean; force?: boolean }): Promise<DemoOutcome | 'failed'> {
    const started = Date.now();
    const stats = newCrmStats();
    const file: ClientFile | undefined = m.document
        ? { id: m.document.id, fileName: m.document.filename, mimeType: m.document.mimeType, media: m.document.mimeType.startsWith('image/') ? 'photo' : 'document' }
        : undefined;
    const log = newDemoLog();
    log.inbound = { text: file ? `${m.text ? `${m.text}\n` : ''}📎 ${file.fileName}` : m.text, wamid: m.wamid, at: new Date().toISOString() };
    const ch = channels(stats, log);
    const before = await supabaseService.getClaimConversation(m.from).catch(() => null);
    const tag = o.live ? '[ClaimsLive]' : '[ClaimsDemo]';
    let outcome: DemoOutcome | 'failed';
    try {
        // A tap on a claims choice is read as what it says ("1. Discovery Insure Motor policy (DI-1)"), not its short title.
        const text = tappedText(m.interactiveId) ?? m.text;
        outcome = await claimsDemoTurn(deps(m.from, contactId, ch, log, o.live), {
            phone: m.from, contactId, text, file, ...(m.audio ? { voice: m.audio } : {}), wamid: m.wamid || `wamid.local.${Date.now()}`,
            ...(o.force ? { force: true } : {}),
        }, new Date());
        console.log(`${tag} ${m.from}: ${outcome} in ${Date.now() - started}ms; CRM ${stats.reads} reads (${stats.cached} from cache), ${stats.writes} writes${stats.throttled ? `, ${stats.throttled} throttled` : ''}`);
    } catch (e) {
        console.error(`${tag} ${m.from} failed after ${Date.now() - started}ms:`, (e as Error).message, (e as Error).stack);
        await ch.sendText(m.from, 'Sorry, something went wrong on my side. Please send that again in a minute.');
        outcome = 'failed';
    }
    await ch.flush();
    // Let go: Tina's normal path logs the message itself.
    if (outcome !== 'not-claims') await writeLog(ch, log, m.from, contactId, before);
    return outcome;
}

// --- TTTFG-5935: the shareable claim link (src/routes/shareClaim.route.ts) -------------------------------------------

/**
 * The claim link's CRM side, on the claims CRM (claimsCrmUrl). The client is found by ID number only to send a code to
 * the number already on their contact; nothing here is reached before that code is checked, apart from findClient and
 * the broker's address for a name-and-number request.
 */
export function claimLinkCrm() {
    const dv = () => dataverse(newCrmStats());
    const ports = (phone: string, contactId: string) => demoPorts(channels(newCrmStats(), newDemoLog()), phone, contactId, () => {});
    return {
        /** AC 2, AC 3: the one active contact with this ID number (13 digits, checked), and their mobile if it can take an SMS. */
        async findClient(idNumber: string): Promise<{ contactId: string; mobile: string | null } | null> {
            if (!/^\d{13}$/.test(idNumber)) return null;
            const r = await dv()<{ value: { contactid: string; mobilephone?: string | null }[] }>('GET',
                `contacts?$select=contactid,mobilephone&$top=2&$filter=statecode eq 0 and ttt_idnumber eq '${idNumber}'`);
            // Two contacts with one ID number can't be told apart: neither gets a code.
            if (r.value.length !== 1) return null;
            return { contactId: r.value[0].contactid, mobile: normaliseMobile(r.value[0].mobilephone) };
        },
        policies: (contactId: string) => ports('', contactId).activePolicies(contactId),
        async openClaims(contactId: string) {
            return (await ports('', contactId).openClaimsForClient(contactId)).map((c) => ({ id: c.id, reference: c.reference, policyId: c.policyId }));
        },
        /**
         * AC 6: who a name-and-number request goes to. The broker who owns the client's most recent active policy (the
         * WhatsApp claim's owner rule: an enabled user), else null: the Insurance and Advice team's mailbox.
         */
        async brokerFor(contactId: string): Promise<{ email: string; firstName?: string } | null> {
            const p = ports('', contactId);
            const policies = await p.activePolicies(contactId);
            const latest = policies[policies.length - 1];
            if (!latest) return null;
            const owner = claimOwner(await p.policyOwner(latest.id), await p.insuranceTeam());
            if (owner.kind !== 'user') return null;
            const u = await dv()<{ internalemailaddress?: string | null }>('GET', `systemusers(${owner.id})?$select=internalemailaddress`);
            const email = u.internalemailaddress?.trim();
            return email ? { email, firstName: owner.name } : null;
        },
        contactUrl: (contactId: string) => `${claimsCrmUrl()}/main.aspx?pagetype=entityrecord&etn=contact&id=${contactId}`,
        continueClaim: continueClaimFromLink,
        openClaim: openClaimFromLink,
    };
}

/**
 * The claim link's channels: Tina's own, with nothing sent to the client on WhatsApp (they are on the page, and it takes
 * them to the form) and the guided-form link the turn makes kept for the page.
 */
function quietLinkChannels(): { ch: DemoChannels; url: () => string | undefined } {
    const base = channels(newCrmStats(), newDemoLog());
    if (!base.guidedLink) throw new Error('the guided form is not set up');
    let url: string | undefined;
    const quiet = async () => {};
    const ch: DemoChannels = {
        ...base, sendText: quiet, sendDocument: quiet, ...(base.sendTemplate ? { sendTemplate: quiet } : {}),
        guidedLink: async (i) => { const r = await base.guidedLink!(i); url = r.url; return r; },
    };
    return { ch, url: () => url };
}

/**
 * AC 10: the claim's follow-on goes on the conversation of the client's number, so the form's Submit carries on to the
 * signature, the claim pack and My Day as a Tina claim's does. As when a client opens a new claim on WhatsApp, it takes
 * the place of an earlier claim's follow-on; a claim report the client is in the middle of on WhatsApp (untouched for
 * less than ABANDONED_AFTER_MS) is kept, with its request.
 */
async function pointConversationAt(phone: string, contactId: string, requestId: string, followOn: unknown, now: Date): Promise<void> {
    const existing = await supabaseService.getClaimConversation(phone).catch(() => null);
    const sameClient = !!existing && existing.contact_id === contactId;
    const reporting = sameClient && !!existing!.walkthrough && now.getTime() - Date.parse(existing!.updated_at) <= ABANDONED_AFTER_MS;
    const resume = { followOn, pending: null } as unknown as ClaimConversationRow['resume'];
    await supabaseService.saveClaimConversation(reporting
        ? { phone_number: phone, contact_id: contactId, request_id: existing!.request_id, walkthrough: existing!.walkthrough, resume, held: existing!.held ?? [], last_sent: existing!.last_sent ?? null }
        : { phone_number: phone, contact_id: contactId, request_id: requestId || (sameClient ? existing!.request_id : ''), walkthrough: null, resume, held: [], last_sent: null });
}

/**
 * AC 9, AC 10: opens the claim (the claims package's openLinkClaim: FNOL logged, channel Claim link, the WhatsApp owner
 * rule) and starts its follow-on with the guided form, as a WhatsApp claim's does. Once the claim exists, a step after it
 * that fails is logged and the client still gets the form: the claim is never left without its follow-on on purpose,
 * and continueClaimFromLink rebuilds it if saving it failed.
 */
async function openClaimFromLink(input: { contactId: string; phone: string; policy: Policy; claimType: ClaimType }): Promise<{ claimId: string; reference: string; url: string }> {
    const { ch, url } = quietLinkChannels();
    const now = new Date();
    const { contactId, phone, policy, claimType } = input;
    const requestId = (await openDemoRequest(ch.dv, contactId, phone, `Claim opened on the claim link (${claimType}).`)) ?? '';
    const ports = demoPorts(ch, phone, contactId, () => {});
    const made = await openLinkClaim(ports, { contactId, policy, claimType, at: now.toISOString() });
    try {
        const conversation = claimsConversation(phone, requestId, SIGN_UP_LINK, claimsContactNumber(process.env.CLAIMS_CONTACT_NUMBER));
        const fo = await followOnTurn(ports, conversation, null, { kind: 'start', claimId: made.id, describedAsTheft: claimType === 'Motor theft' }, now, { guidedForm: true });
        await pointConversationAt(phone, contactId, requestId, fo.state, now);
    } catch (e) {
        console.error(`[ClaimLink] claim ${made.reference} is open, but its follow-on wasn't saved: ${(e as Error).message}`);
    }
    const link = url() ?? (await ch.guidedLink!({ claimId: made.id, phone, contactId })).url;
    return { claimId: made.id, reference: made.reference, url: link };
}

/**
 * AC 8, AC 10: carries on with the client's open claim: its follow-on is rebuilt from the claim (the package's resume, as
 * when a client comes back to an unfinished claim on WhatsApp) and put on the conversation, so its Submit reaches the
 * claim pack too, and the client gets a fresh link to its form.
 */
async function continueClaimFromLink(input: { claimId: string; contactId: string; phone: string }): Promise<{ url: string }> {
    const { ch, url } = quietLinkChannels();
    const now = new Date();
    const { claimId, contactId, phone } = input;
    const existing = await supabaseService.getClaimConversation(phone).catch(() => null);
    const requestId = existing?.contact_id === contactId ? existing.request_id : '';
    try {
        const ports = demoPorts(ch, phone, contactId, () => {});
        const conversation = claimsConversation(phone, requestId, SIGN_UP_LINK, claimsContactNumber(process.env.CLAIMS_CONTACT_NUMBER));
        const fo = await followOnTurn(ports, conversation, null, { kind: 'resume', claimId, wamid: `claim-link:${claimId}:${now.toISOString()}` }, now, { guidedForm: true });
        await pointConversationAt(phone, contactId, requestId, fo.state, now);
    } catch (e) {
        console.error(`[ClaimLink] couldn't put claim ${claimId}'s follow-on on the conversation: ${(e as Error).message}`);
    }
    return { url: url() ?? (await ch.guidedLink!({ claimId, phone, contactId })).url };
}

/**
 * The claim link's claims (TTTFG-5935) have no WhatsApp conversation of their own, so a queued job for one (the form's
 * Submit, the check after it) finds its contact on the conversation the link saved, when the claim link is switched on.
 */
async function claimLinkContact(phone: string, claimId?: string): Promise<{ contactId: string; live: boolean } | null> {
    if (!claimLinkMode()) return null;
    const row = await supabaseService.getClaimConversation(phone).catch(() => null);
    const followOn = (row?.resume as ResumeState | null | undefined)?.followOn;
    if (!row?.contact_id || !followOn || (claimId && followOn.claimId !== claimId)) return null;
    return { contactId: row.contact_id, live: claimsLiveMode() };
}
