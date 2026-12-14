/**
 * TTTFG-4830 (claims demo): the whole claims conversation on WhatsApp, for the numbers in CLAIMS_DEMO_NUMBERS only.
 *
 * Every message from a demo number comes here and nowhere else in Tina (no tax flows, no menus). Its claims run
 * against the CRM the demo is pointed at (TTT DEV), never Tina's own CRM. The claims package decides everything that
 * is said and written; this module only joins its parts the way the DEV drivers do:
 *  - a 5168 walkthrough in progress: Claude reads the reply (understand.ts), claimTurn() asks the next question;
 *  - the walkthrough opens the claim: the 5176 follow-on starts at once (SAPS step, duty of disclosure, the form's
 *    questions, the evidence, then the filled form to sign, even with items still to come). What the client said while
 *    reporting it already answers some of the form's questions (reportedAnswers): those are filled in, not asked;
 *  - otherwise: Claude reads the message against the open claims (reply.ts) and resumeTurn() (5184) decides which claim
 *    it belongs to, or that there is none. When it answers part of a batch of the form's questions, Tina waits for the
 *    rest and the queue brings back a check after a quiet spell (claimsDemoBatchCheck);
 *  - no open claim: a claim report starts the walkthrough under a new riivo_request, with what the report already
 *    says read first (openingFacts); anything else gets the demo hello.
 * "#reset" withdraws the demo client's open claims and forgets the conversation, so a demo can start clean.
 * A voice note (TTTFG-4830) is transcribed first (deps.transcribe, with Tina's last message as the hint) and read as
 * what the client said, with Claude told it is a transcript; the package says back what it saved from it. One that
 * can't be heard is answered here, and nothing is read or saved.
 * TTTFG-5299 (roadside help, ROADSIDE_ENABLED): a car that has broken down gets the insurer's assist number before
 * anything else is read (roadside*.ts); the roadside conversation is kept in the walkthrough's place. A yes to a claim
 * after an accident starts the walkthrough on the same policy, as a claim report would.
 * Every morning at 08:00 (TTTFG-5212, first cut) claimsDemoReminder() sends each demo number what it still has to send
 * on its open claims ("Things we still need from you"), and puts the conversation back on that list.
 *
 * Pure apart from the injected deps (Tina's Ports pattern), so it is tested without Meta, Dataverse, Supabase or Claude.
 * src/services/claimsDemo.service.ts wires the real ones.
 */
import { claimTurn, DEPARTMENT } from '../departments/insurance/claim';
import { followOnTurn, formSubmitted, type ClientFile, type ResumeFile } from '../departments/insurance/followon';
import { prefersChat } from '../departments/insurance/guided';
import { asksToStopReminders, REMINDERS_STOPPED, stopReminders } from '../departments/insurance/optout';
import { claimRoute, type IntentModel } from '../departments/insurance/intent';
import type { RoadsidePorts, RoadsideState } from '../departments/insurance/roadside';
import { roadsideRoute, type RoadsideModel } from '../departments/insurance/roadside-intent';
import { roadsideReply, roadsideStart } from '../departments/insurance/roadside-turn';
import { openQuestions, readReply, replyContext, reportedAnswers, type ReplyModel, type ReportedModel } from '../departments/insurance/reply';
import { remindTurn, type BrokerStep, type ReminderOutcome, type ReminderPorts, type ReminderSettings } from '../departments/insurance/reminder';
import { NO_RESUME_STATE, resumeTurn, type ResumePorts, type ResumeState } from '../departments/insurance/resume';
import { openingFacts, understand, type UnderstandModel } from '../departments/insurance/understand';
import type { Facts, WalkthroughState } from '../departments/insurance/walkthrough';
import { ABANDONED_AFTER_MS, claimsConversation } from './claimsHost';

export const RESET_COMMAND = '#reset';

/** The demo numbers: `27821234567:<contact id>` pairs, comma separated. Keyed by the number's last 9 digits. */
export function parseDemoNumbers(raw: string | undefined): Map<string, string> {
    const out = new Map<string, string>();
    for (const part of (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
        const [phone, contactId] = part.split(':').map((s) => s.trim());
        const local = phone?.replace(/\D/g, '').slice(-9);
        if (local?.length === 9 && /^[0-9a-f-]{36}$/i.test(contactId ?? '')) out.set(local, contactId.toLowerCase());
    }
    return out;
}

/**
 * TTTFG-4830: CLAIMS_BATCH_QUIET_MS, how long Tina waits after a reply that answers part of a batch before she lists
 * what's still open. Default 45 seconds; 0 lists it at once. Read on every message, so a changed setting needs no deploy.
 */
export function batchQuietMs(raw: string | undefined, fallback = 45_000): number {
    const ms = raw === undefined || raw.trim() === '' ? fallback : Number(raw);
    return Number.isFinite(ms) && ms >= 0 ? ms : fallback;
}

/**
 * TTTFG-4830: CLAIMS_FILES_QUIET_MS, how long Tina waits after a photo or document for an evidence item before she
 * answers about all of them (the front and back, several photos of the scene). Default 15 seconds: photos picked
 * together arrive within seconds of each other.
 */
export const filesQuietMs = (raw: string | undefined): number => batchQuietMs(raw, 15_000);

/**
 * TTTFG-5196: CLAIMS_OPTIONAL_QUIET_MS, how long Tina waits on an optional item, with nothing required missing, before
 * she ends the claim without it and sends the signing link. Default 10 minutes: long enough to find a document.
 */
export const optionalQuietMs = (raw: string | undefined): number => batchQuietMs(raw, 600_000);

/** TTTFG-5196: which quiet spell the follow-on is waiting on (FollowOnState.waitingFor). */
export const quietSpell = (waitingFor: 'files' | 'optional' | undefined): 'answers' | 'files' | 'optional' => waitingFor ?? 'answers';

/**
 * TTTFG-5212: the demo numbers as WhatsApp numbers (27 and nine digits, as Meta sends them and the conversation is kept
 * under), for the morning reminder, which starts from the list rather than from a message.
 */
export function demoPhones(raw: string | undefined): { phone: string; contactId: string }[] {
    return [...parseDemoNumbers(raw)].map(([local, contactId]) => ({ phone: `27${local}`, contactId }));
}

/**
 * TTTFG-5212: CLAIMS_BROKER_ALERT_DAYS and CLAIMS_STOP_AFTER_DAYS, the day of the claim owner's alert, and the day the
 * reminders stop and the owner gets a Follow-up to phone the client. Unset or not above 0: the package's 5 and 10. The
 * fallback for the CRM's own variables (riivo_ClaimReminderBrokerAlertDay, riivo_ClaimReminderStopDay), which TTT sets.
 */
export function reminderDays(alert: string | undefined, stop: string | undefined): Pick<ReminderSettings, 'brokerAlertDays' | 'stopAfterDays'> {
    const days = (raw: string | undefined) => (raw?.trim() && Number(raw) > 0 ? Number(raw) : undefined);
    const brokerAlertDays = days(alert);
    const stopAfterDays = days(stop);
    return { ...(brokerAlertDays ? { brokerAlertDays } : {}), ...(stopAfterDays ? { stopAfterDays } : {}) };
}

/** The demo contact for a WhatsApp sender, or null when the number isn't a demo number. */
export function demoContactFor(numbers: Map<string, string>, from: string): string | null {
    const local = from.replace(/\D/g, '').slice(-9);
    return local.length === 9 ? numbers.get(local) ?? null : null;
}

/** What Tina keeps between messages. Where the conversation is, never what the claim holds. */
export interface DemoConversation {
    contactId: string;
    /** The riivo_request the latest claim conversation runs under ('' before the first claim). */
    requestId: string;
    walk: WalkthroughState | null;
    /** TTTFG-5299: a roadside conversation in progress, with the riivo_request it runs under. */
    roadside?: RoadsideState | null;
    resume: ResumeState;
    /** Files sent before the claim existed, for the follow-on's start. */
    held: ResumeFile[];
    /** What the client wrote during the walkthrough in progress: read for the form's questions when the claim opens. */
    said?: string[];
    lastSent: string | null;
    updatedAt?: string;
}

export interface DemoMessage {
    phone: string;
    contactId: string;
    /** The text, or a photo's or document's caption ('' when there is none, and for a voice note). */
    text: string;
    file?: ClientFile;
    /** TTTFG-4830: a WhatsApp voice note (or audio file): Meta's media id and its type. */
    voice?: DemoVoice;
    wamid: string;
    /** Claims go live (20 Nov 2026): the client tapped Report a claim or sent the claim link: a claim, no check needed. */
    force?: boolean;
}

export interface DemoVoice { id: string; mimeType: string }

/**
 * TTTFG-4830: what the transcription made of a voice note. `unclear`: nothing came out (silence, noise); `too-long`:
 * over CLAIMS_VOICE_MAX_SECONDS; `unsupported`: an audio type speech recognition can't take; `unavailable`: voice
 * notes are off, or the service failed.
 */
export type VoiceHeard = { text: string } | { problem: 'unclear' | 'too-long' | 'unsupported' | 'unavailable' };

export interface ClaimsDemoDeps {
    load(phone: string): Promise<DemoConversation | null>;
    save(phone: string, c: DemoConversation): Promise<void>;
    remove(phone: string): Promise<void>;
    /** The claims package's ports against the demo CRM. Every text Tina sends through them is passed to `sent`. */
    ports(requestId: string, sent: (text: string) => void): ResumePorts;
    intentModel: IntentModel;
    understandModel: UnderstandModel;
    replyModel: ReplyModel;
    reportedModel: ReportedModel;
    /** Opens the riivo_request (Insurance, topic Claim) a new claim conversation runs under. Null when refused. */
    openRequest(contactId: string, phone: string, text: string): Promise<string | null>;
    /** "#reset": sets the client's open claims to Withdrawn. Returns their references. */
    withdrawOpenClaims(contactId: string): Promise<string[]>;
    /** Tina's own fixed texts (the hello, the reset, a file kept for later), outside the package. */
    say(phone: string, text: string): Promise<void>;
    signUpLink: string;
    /** TTTFG-4830: CLAIMS_CONTACT_NUMBER (claimsHost.ts claimsContactNumber). Absent: the client isn't given a TTT number. */
    contactNumber?: string;
    /**
     * TTTFG-4830: calls claimsDemoBatchCheck(phone, token) after a quiet spell, on the phone's own queue, so it comes
     * after anything the client sends meanwhile. With it, Tina waits for the rest of a part-answered batch of questions,
     * and for the rest of the photos for an evidence item (`what` 'files': a shorter spell); without it, she answers
     * straight away. TTTFG-5196: `what` 'optional' (a longer spell): on an optional item with nothing required missing,
     * the check ends the claim and the signing link goes out.
     */
    scheduleBatchCheck?(phone: string, token: string, what: 'answers' | 'files' | 'optional'): Promise<void>;
    /** TTTFG-5212: when the claim's last morning reminder went out (its agent action). Absent: never. */
    lastReminderOn?(claimId: string): Promise<string | null>;
    /** TTTFG-5212: when the claim owner last got this broker step's Follow-up (day 5's alert, the stop day's call). Absent: never. */
    lastBrokerStepOn?(claimId: string, step: BrokerStep): Promise<string | null>;
    /**
     * TTTFG-4830: a voice note as text. `hint`: what the client is answering (voiceHint), so names and numbers are
     * heard as they're likely meant. Absent: voice notes are off, and Tina asks the client to type.
     */
    transcribe?(voice: DemoVoice, hint: string): Promise<VoiceHeard>;
    /** TTTFG-5562: a new claim gets the link to the guided form (CLAIMS_GUIDED_FORM). Absent: every question on WhatsApp. */
    guidedForm?: boolean;
    /**
     * The user (20 Nov 2026): CLAIMS_MISSING_ITEMS. The email agent thanks the client for the missing-items form's Submit, so
     * Tina sends nothing of her own on it (the package's missingItemsByAgent).
     */
    missingItemsByAgent?: boolean;
    /** TTTFG-5299: roadside help (ROADSIDE_ENABLED). Absent: off, and a breakdown is read as anything else is. */
    roadsideModel?: RoadsideModel;
    /**
     * Claims go live (20 Nov 2026, src/utils/claimsLiveSwitch.ts): a real client, not a demo number. A message that is not
     * about a claim is let go ('not-claims': nothing said, nothing saved) for Tina's normal path, and "#reset" means nothing.
     */
    live?: boolean;
    /** TTTFG-5299: opens the riivo_request (Insurance, topic Roadside assistance). Null when refused: the number still goes. */
    openRoadsideRequest?(contactId: string, phone: string, text: string): Promise<string | null>;
}

/** A demo number is always a known client, so roadside never asks it which insurer: the insurer list isn't needed. */
const asRoadsidePorts = (ports: ResumePorts): RoadsidePorts => ({ ...ports, insurers: async () => [] });

export type DemoOutcome =
    | 'reset' | 'hello' | 'file-held' | 'walkthrough' | 'opened' | 'started' | 'follow-on' | 'new-claim' | 'no-request' | 'busy'
    | 'voice-unheard' | 'roadside' | 'reminders-stopped' | 'not-claims';

export const helloText = (firstName: string) =>
    `Hi ${firstName}, it's Tina from TTT. On this number I'm set up to help with insurance claims. Tell me what happened `
    + `(for example "someone drove into my car yesterday") and I'll open a claim for you.`;
export const resetText = (refs: string[]) =>
    `Demo reset. ${refs.length ? `I've withdrawn ${refs.join(', ')} and` : 'You had no open claims, and'} I've forgotten our chat. `
    + 'Say hi or tell me what happened to start again.';
export const FILE_KEPT = "Thanks, I've kept that for your claim. I'll add it once your claim is open.";
/**
 * Claude couldn't be reached (after the SDK's retries). The package reads that as "unclear", which would tell the
 * client they weren't understood and count a miss against a perfectly good answer. Instead nothing is read or saved,
 * and the client is asked to send it again.
 */
export const BUSY = "Sorry, I'm a bit slow right now and couldn't read that. Please send it again in a minute.";

/** TTTFG-4830: a voice note Tina couldn't use, by what went wrong (VoiceHeard). */
export const VOICE_PROBLEM: Record<Exclude<VoiceHeard, { text: string }>['problem'], string> = {
    unclear: "Sorry, I couldn't make out that voice note. Could you send it again, or type your answer?",
    'too-long': 'That voice note is a bit long for me. Could you send it in shorter parts, or type your answer?',
    unsupported: "Sorry, I can't play that kind of audio file. Could you record a WhatsApp voice note instead, or type your answer?",
    unavailable: "Sorry, I can't listen to voice notes right now. Please type your answer, or send the voice note again in a few minutes.",
};

/**
 * TTTFG-4830: the transcription's hint: who is speaking and what they're answering (Tina's last message, the numbered
 * questions of a batch), so the insurer's words, makes and names come out spelt as they're meant. The questions go
 * last and the hint is kept short: a speech model may keep only the end of a long prompt (Whisper: 224 tokens).
 */
export function voiceHint(lastSent: string | null): string {
    const asked = (lastSent ?? '').replace(/\s+/g, ' ').trim().slice(0, 900);
    return 'A South African client answers Tina, TTT Financial Group\'s assistant, about a short-term insurance claim '
        + '(insurers Discovery Insure, Hybrid, Momentum, Old Mutual; SAPS case number; registration number).'
        + (asked ? ` Tina asked: ${asked}` : '');
}

const THEFT = /\b(stol(e|en)|theft|thie(f|ves)|burglar|broke into|break[- ]in|robbed|robbery|hijack)/i;
/** The follow-on's `describedAsTheft`: the claim type says so, or the client's description does. */
export const describedAsTheft = (w: WalkthroughState) =>
    w.facts.claimType === 'Motor theft' || w.facts.claimType === 'Hijacking' || THEFT.test(w.facts.description ?? '');

export async function claimsDemoTurn(deps: ClaimsDemoDeps, m: DemoMessage, now: Date): Promise<DemoOutcome> {
    if (!deps.live && !m.file && !m.voice && m.text.trim().toLowerCase() === RESET_COMMAND) {
        const refs = await deps.withdrawOpenClaims(m.contactId);
        await deps.remove(m.phone);
        await deps.say(m.phone, resetText(refs));
        return 'reset';
    }

    const stored = await deps.load(m.phone);
    const c: DemoConversation = stored && stored.contactId === m.contactId
        ? stored
        : { contactId: m.contactId, requestId: '', walk: null, resume: NO_RESUME_STATE, held: [], lastSent: null };
    // A walkthrough untouched for three days is abandoned, as on Tina's claims path (claimsHost.ts).
    if (c.walk && c.updatedAt && now.getTime() - Date.parse(c.updatedAt) > ABANDONED_AFTER_MS) c.walk = null;

    // A model call that fails is noted, so the turn stops instead of treating the message as unclear.
    let unavailable = false;
    const watch = <F extends (req: never) => Promise<unknown>>(f: F): F =>
        (async (req: never) => { try { return await f(req); } catch (e) { unavailable = true; throw e; } }) as F;
    const busy = async () => {
        await deps.say(m.phone, BUSY);
        return done('busy');
    };

    let last: string | undefined;
    const sent = (text: string) => { last = text; };
    const done = async (outcome: DemoOutcome) => {
        if (last !== undefined) c.lastSent = last;
        await deps.save(m.phone, c);
        return outcome;
    };
    const conv = () => claimsConversation(m.phone, c.requestId, deps.signUpLink, deps.contactNumber);

    /** The claim is open: the follow-on starts at once, with any files the client sent on the way and the form answers their report already gave. */
    const openedFollowOn = async (ports: ResumePorts, claimId: string, walk: WalkthroughState): Promise<DemoOutcome> => {
        c.walk = null;
        const reported = await formAnswersFromReport(deps, ports, claimId, walk, c.said ?? [], now);
        const fo = await followOnTurn(ports, conv(), null, {
            kind: 'start', claimId, describedAsTheft: describedAsTheft(walk), files: c.held, reported,
        }, now, deps.guidedForm ? { guidedForm: true } : {});
        c.resume = { followOn: fo.state, pending: null };
        c.held = [];
        c.said = [];
        return done('opened');
    };

    /**
     * A claim report starts the walkthrough under a new riivo_request, with what the report already says read first.
     * `policyId` (TTTFG-5299 AC 8): the policy roadside help settled; with the guided form the claim may open at once.
     */
    const startClaim = async (text: string, policyId?: string, known: Facts = {}): Promise<DemoOutcome> => {
        const requestId = await deps.openRequest(m.contactId, m.phone, text);
        if (!requestId) {
            await deps.say(m.phone, "Sorry, I couldn't open your claim just now. Please try again in a few minutes.");
            return done('no-request');
        }
        c.requestId = requestId;
        c.said = [text.trim()];
        // TTTFG-4830 (28 Oct 2026): what the report already says goes into the start, so the policy question offers only the
        // policies that fit the claim. As before, a failed read here only means Tina asks for it.
        const read = await openingFacts(deps.understandModel, text, now);
        // 18 Nov 2026: `known` is what roadside already knows (a motor claim); what Claude reads from the words wins over it.
        const opening = { ...read, facts: { ...known, ...read.facts } };
        const ports = deps.ports(requestId, sent);
        const t = await claimTurn(ports, conv(), null, {
            kind: 'start', ...opening, ...(deps.guidedForm ? { guided: true } : {}), ...(policyId ? { policyId } : {}),
        }, now);
        if (t.claim) {
            const contact = await ports.contactByWhatsApp(m.phone);
            const walk: WalkthroughState = {
                contactId: m.contactId, firstName: contact?.firstName ?? '', policies: [], policyId, step: 'summary', facts: opening.facts ?? {},
                ...(opening.opening ? { opening: opening.opening } : {}),
            };
            return openedFollowOn(ports, t.claim.id, walk);
        }
        c.walk = t.state;
        return done('started');
    };

    // ---- TTTFG-4830: a voice note is read as what the client said ----
    const spoken = !!m.voice;
    if (m.voice) {
        const heard = deps.transcribe ? await deps.transcribe(m.voice, voiceHint(c.lastSent)) : { problem: 'unavailable' as const };
        if ('problem' in heard) {
            // Nothing is read or saved, and Tina's last message stays what the next reply is read against.
            await deps.say(m.phone, VOICE_PROBLEM[heard.problem]);
            return 'voice-unheard';
        }
        m = { ...m, text: heard.text };
    }

    // ---- TTTFG-5299: roadside help in progress ----
    if (c.roadside) {
        const rs = c.roadside;
        c.roadside = null;
        if (deps.roadsideModel && !m.file && m.text.trim()) {
            const requestId = rs.requestId ?? '';
            const r = await roadsideReply(asRoadsidePorts(deps.ports(requestId, sent)), claimsConversation(m.phone, requestId, deps.signUpLink, deps.contactNumber), rs, m.text, now);
            // 18 Nov 2026: `again` is not an answer to "Complete my claim" ("send the number again", another question). The
            // roadside conversation is over and the message goes on below as a new one, roadside check first.
            if (!r.again) {
                if (r.state) c.roadside = { ...r.state, requestId };
                if (r.claim) return startClaim(r.claim.opening, r.claim.policyId, r.claim.facts);
                return done('roadside');
            }
        }
    }

    // ---- a 5168 walkthrough in progress ----
    if (c.walk) {
        if (m.file && !m.text.trim()) {
            c.held = [...c.held, { file: m.file }];
            await deps.say(m.phone, FILE_KEPT);
            return done('file-held');
        }
        const ports = deps.ports(c.requestId, sent);
        const walk = c.walk;
        const answer = await understand(watch(deps.understandModel), walk, c.lastSent ?? '', m.text, now, { spoken });
        if (unavailable) return busy();
        const r = await claimTurn(ports, conv(), walk, answer, now);
        if (m.file) c.held = [...c.held, { file: m.file }];
        if (m.text.trim()) c.said = [...(c.said ?? []), m.text.trim()];
        if (!r.claim) {
            c.walk = r.state;
            // TTTFG-4830 (QC): the client stopped, or a person takes it from here: nothing carries over to a next claim.
            if (!r.state) {
                c.held = [];
                c.said = [];
            }
            return done('walkthrough');
        }
        return openedFollowOn(ports, r.claim.id, walk);
    }

    // ---- The user (18 Nov 2026): "stop" opts the client out of the morning reminders ----
    // Plain words (optout.ts), checked before the reply is read as anything else, but not while they are reporting a claim
    // (the walkthrough has its own "stop here"): every open claim of theirs stops being reminded and the claim owner is told.
    if (!m.file && m.text.trim() && asksToStopReminders(m.text)) {
        const ports = deps.ports(c.requestId, sent);
        await stopReminders(ports, m.contactId, now);
        await deps.say(m.phone, REMINDERS_STOPPED);
        sent(REMINDERS_STOPPED);
        return done('reminders-stopped');
    }

    // ---- TTTFG-5299: a car that has broken down, before anything is read against the open claims ----
    // Not while an open claim is waiting on an answer (a question of the follow-on, or "which claim?"): "it's stuck at
    // the tow yard" answers "Where is the vehicle now?" and must reach the claim (code review, 9 Nov 2026).
    const answering = !!c.resume.followOn?.asking || !!c.resume.pending;
    if (deps.roadsideModel && deps.openRoadsideRequest && !m.file && m.text.trim() && !answering) {
        const route = await roadsideRoute(watch(deps.roadsideModel), m.text);
        if (unavailable) return busy();
        if (route) {
            const requestId = (await deps.openRoadsideRequest(m.contactId, m.phone, m.text)) ?? '';
            const ports = deps.ports(requestId, sent);
            const contact = await ports.contactByWhatsApp(m.phone);
            const r = await roadsideStart(asRoadsidePorts(ports), claimsConversation(m.phone, requestId, deps.signUpLink, deps.contactNumber), contact, route, m.text, now);
            c.roadside = r.state ? { ...r.state, requestId } : null;
            return done('roadside');
        }
    }

    // ---- no walkthrough: which open claim is this about? ----
    const ports = deps.ports(c.requestId, sent);
    // The user (12 Nov 2026): the client has the form's link and asks to answer here, or can't open it: a new link. Claims
    // are filled on the form only, never by chat.
    if (c.resume.followOn?.phase === 'form' && !m.file && prefersChat(m.text)) {
        const fo = await followOnTurn(ports, conv(), c.resume.followOn, { kind: 'form-again', wamid: m.wamid }, now);
        c.resume = { followOn: fo.state, pending: null };
        return done('follow-on');
    }
    const ctx = await replyContext(ports, m.contactId, c.resume, c.lastSent ?? undefined);
    const reading = await readReply(watch(deps.replyModel), ctx, m.text, m.file, m.wamid, now, { spoken });
    if (unavailable) return busy();
    // The user (12 Nov 2026): with the guided form on, a client who already has a claim open gets the form for a new one
    // too, and the link again when they come back to a claim they haven't submitted. Without it, both went on chat.
    const r = await resumeTurn(ports, conv(), c.resume, reading, now, {
        ...(deps.scheduleBatchCheck ? { waitForMore: true } : {}), ...(deps.guidedForm ? { guidedForm: true } : {}),
    });
    if (r.route === 'claim') {
        c.resume = r.state;
        // TTTFG-4830: part of a batch answered: Tina waits for the rest, and lists what's open after a quiet spell. If
        // the check can't be scheduled, she lists it now rather than wait for nothing.
        const token = r.state.followOn?.waiting;
        if (token && deps.scheduleBatchCheck) {
            try {
                await deps.scheduleBatchCheck(m.phone, token, quietSpell(r.state.followOn?.waitingFor));
            } catch (e) {
                console.warn('[ClaimsDemo] Scheduling the batch check failed; listing what is open now:', (e as Error).message);
                const listed = await followOnTurn(ports, conv(), r.state.followOn, { kind: 'nudge', wamid: token }, now, { waitForMore: true, ...guided(deps) });
                c.resume = { followOn: listed.state, pending: null };
            }
        }
        return done('follow-on');
    }
    if (r.route === 'new-claim') {
        c.resume = NO_RESUME_STATE;
        c.walk = r.walkthrough;
        c.held = r.held;
        // 2 Dec 2026: the kind of claim was said and one policy fits, so the claim is open already: its form goes out now, as
        // on a first claim (startClaim). Without this Tina said nothing and the claim had no form.
        if (r.opened) {
            c.said = m.text.trim() ? [m.text.trim()] : [];
            return openedFollowOn(ports, r.opened.claimId, r.opened.walkthrough);
        }
        return done('new-claim');
    }

    // ---- no open claim ----
    const route = m.force ? true : m.text.trim() ? await claimRoute(watch(deps.intentModel), m.text, { wordFilter: false }) : null;
    if (unavailable) return busy();
    // Claims go live: not a claim and no open claim it answers. Tina's normal path has it (service routing: the broker's
    // hand-over, or tax), so nothing is said or kept here.
    if (!route && deps.live) return 'not-claims';
    c.resume = NO_RESUME_STATE;
    if (m.file) c.held = [...c.held, { file: m.file }];
    if (!route) {
        if (m.file) await deps.say(m.phone, FILE_KEPT);
        else {
            const contact = await ports.contactByWhatsApp(m.phone);
            await deps.say(m.phone, helloText(contact?.firstName ?? 'there'));
        }
        return done(m.file ? 'file-held' : 'hello');
    }
    return startClaim(m.text);
}

/**
 * TTTFG-4830: the quiet spell after a part-answered batch of questions is over (scheduleBatchCheck). If Tina is still
 * waiting on that message, she lists what's still open; if the client wrote since, or the conversation moved on,
 * nothing happens and nothing is read from the CRM. TTTFG-5196: when the check leaves Tina waiting again (the photos
 * stopped coming and she asked an optional item), the next check is scheduled; if it can't be, it runs now.
 */
export async function claimsDemoBatchCheck(deps: ClaimsDemoDeps, phone: string, token: string, now: Date): Promise<'listed' | 'stale'> {
    const c = await deps.load(phone);
    const followOn = c?.resume.followOn;
    if (!c || !followOn || followOn.waiting !== token) return 'stale';
    let last: string | undefined;
    const ports = deps.ports(c.requestId, (text) => { last = text; });
    const conversation = claimsConversation(phone, c.requestId, deps.signUpLink, deps.contactNumber);
    let r = await followOnTurn(ports, conversation, followOn, { kind: 'nudge', wamid: token }, now, { waitForMore: true, ...guided(deps) });
    const again = r.state?.waiting;
    if (again && again !== token) {
        try {
            if (!deps.scheduleBatchCheck) throw new Error('no scheduler');
            await deps.scheduleBatchCheck(phone, again, quietSpell(r.state?.waitingFor));
        } catch (e) {
            console.warn('[ClaimsDemo] Scheduling the next check failed; running it now:', (e as Error).message);
            r = await followOnTurn(ports, conversation, r.state, { kind: 'nudge', wamid: again }, now, { waitForMore: true, ...guided(deps) });
        }
    }
    c.resume = { followOn: r.state, pending: null };
    if (last !== undefined) c.lastSent = last;
    await deps.save(phone, c);
    return 'listed';
}

/** The user (18 Nov 2026): the guided form's switch on every follow-on turn, so what's still missing goes with its link. */
const guided = (deps: Pick<ClaimsDemoDeps, 'guidedForm' | 'missingItemsByAgent'>) => ({
    ...(deps.guidedForm ? { guidedForm: true } : {}),
    ...(deps.missingItemsByAgent ? { missingItemsByAgent: true } : {}),
});

/**
 * TTTFG-5562 (AC 6): the client submitted the guided form. The claim carries on as a chat-answered one does: what's still
 * missing is asked here, then the form is filled and the signing link goes out. A client who moved to chat in the meantime
 * simply gets the next open question; a conversation on another claim, or none, is left alone (the answers are on the claim).
 */
export async function claimsFormDone(deps: ClaimsDemoDeps, phone: string, claimId: string, now: Date): Promise<'carried-on' | 'stale'> {
    const c = await deps.load(phone);
    const followOn = c?.resume.followOn;
    if (!c || !followOn || followOn.claimId !== claimId) {
        const ports = deps.ports(c?.requestId ?? '', () => undefined);
        const claim = await ports.loadClaim(claimId);
        // The user (18 Nov 2026): the missing-items form of a claim already submitted. Its turn needs no state of this
        // conversation (the follow-on rebuilds it from the claim), so Tina thanks the client and lists what's left. A
        // conversation on another claim keeps its own state.
        if (formSubmitted(claim)) {
            let last: string | undefined;
            const own = deps.ports(c?.requestId ?? '', (text) => { last = text; });
            const r = await followOnTurn(own, claimsConversation(phone, c?.requestId ?? '', deps.signUpLink, deps.contactNumber), null,
                { kind: 'form-done', wamid: `${claimId}:form-done`, claimId }, now, guided(deps));
            const kept: DemoConversation = c ?? { contactId: claim.contactId ?? '', requestId: '', walk: null, resume: NO_RESUME_STATE, held: [], lastSent: null };
            if (!followOn) kept.resume = { followOn: r.state, pending: null };
            if (last !== undefined) kept.lastSent = last;
            await deps.save(phone, kept);
            return 'carried-on';
        }
        // The client has moved on to something else on WhatsApp, so Tina can't carry on here. The answers are on the claim:
        // the broker is told, so a submitted form is never simply left.
        await ports.createAgentAction({
            kind: 'Follow-up', department: DEPARTMENT, owner: claim.owner, regarding: { table: 'riivo_claim', id: claimId }, contactId: claim.contactId, at: now.toISOString(),
            detail: `The client submitted the claim form for ${claim.reference}, but their WhatsApp conversation has moved on, so no signing link went out. Please send them the form to sign.`,
        });
        return 'stale';
    }
    let last: string | undefined;
    const ports = deps.ports(c.requestId, (text) => { last = text; });
    const conversation = claimsConversation(phone, c.requestId, deps.signUpLink, deps.contactNumber);
    const r = await followOnTurn(ports, conversation, followOn, { kind: 'form-done', wamid: `${claimId}:form-done`, claimId }, now, {
        ...(deps.scheduleBatchCheck ? { waitForMore: true } : {}), ...guided(deps),
    });
    c.resume = { followOn: r.state, pending: null };
    if (last !== undefined) c.lastSent = last;
    await deps.save(phone, c);
    const token = r.state?.waiting;
    if (token && deps.scheduleBatchCheck) await deps.scheduleBatchCheck(phone, token, quietSpell(r.state?.waitingFor)).catch((e) => console.warn('[ClaimsDemo] Scheduling the check failed:', (e as Error).message));
    return 'carried-on';
}

/**
 * TTTFG-5935 AC 10: a claim opened (or carried on) on the shareable claim link. Its follow-on starts with the guided form,
 * as a WhatsApp claim's does, and goes on the conversation of the client's mobile number, so the form's Submit
 * (claimsFormDone) carries on to the signature, the claim pack and My Day. As when a client opens a new claim on WhatsApp,
 * it takes the place of an earlier claim's follow-on; a claim report the client is in the middle of on WhatsApp (touched
 * within ABANDONED_AFTER_MS) and a roadside conversation are kept. The ports' sends are the caller's to keep quiet.
 */
export async function linkClaimFollowOn(
    deps: ClaimsDemoDeps, phone: string, contactId: string, requestId: string,
    input: { kind: 'start'; claimId: string; describedAsTheft: boolean; formId?: string } | { kind: 'resume'; claimId: string }, now: Date,
): Promise<void> {
    const existing = await deps.load(phone);
    const same = !!existing && existing.contactId === contactId;
    const request = requestId || (same ? existing!.requestId : '');
    const ports = deps.ports(request, () => {});
    const conversation = claimsConversation(phone, request, deps.signUpLink, deps.contactNumber);
    const turn = input.kind === 'start' ? input : { ...input, wamid: `claim-link:${input.claimId}:${now.toISOString()}` };
    const r = await followOnTurn(ports, conversation, null, turn, now, { guidedForm: true });
    const resume: ResumeState = { followOn: r.state, pending: null };
    const reporting = same && !!existing!.walk && !!existing!.updatedAt && now.getTime() - Date.parse(existing!.updatedAt) <= ABANDONED_AFTER_MS;
    const kept: DemoConversation = reporting
        ? { ...existing!, resume }
        : { contactId, requestId: request, walk: null, ...(same && existing!.roadside ? { roadside: existing!.roadside } : {}), resume, held: [], lastSent: null };
    await deps.save(phone, kept);
}

/**
 * TTTFG-5212: the morning reminder for one demo number, on the number's own queue so it never crosses a message the
 * client is sending. Not while the client is reporting a claim (a 5168 walkthrough in progress). remindTurn() decides
 * per open claim, sends, and writes the claim owner's day-5 and stop-day Follow-ups; when it puts the conversation back
 * on a claim's list, that is kept, with the reminder as Tina's last message, so the reply is read against it. Nothing
 * sent: the conversation isn't written.
 */
export async function claimsDemoReminder(
    deps: ClaimsDemoDeps, phone: string, contactId: string, now: Date, settings: ReminderSettings = {},
): Promise<ReminderOutcome[] | 'walkthrough'> {
    const stored = await deps.load(phone);
    const c: DemoConversation = stored && stored.contactId === contactId
        ? stored
        : { contactId, requestId: '', walk: null, resume: NO_RESUME_STATE, held: [], lastSent: null };
    const abandoned = c.updatedAt && now.getTime() - Date.parse(c.updatedAt) > ABANDONED_AFTER_MS;
    if (c.walk && !abandoned) return 'walkthrough';
    const ports: ReminderPorts = {
        ...deps.ports(c.requestId, () => {}),
        lastReminderOn: deps.lastReminderOn ?? (async () => null),
        lastBrokerStepOn: deps.lastBrokerStepOn ?? (async () => null),
    };
    const r = await remindTurn(ports, claimsConversation(phone, c.requestId, deps.signUpLink, deps.contactNumber), c.resume, contactId, now, settings);
    if (!r.outcomes.some((o) => 'sent' in o)) return r.outcomes;
    c.resume = r.state;
    if (r.lastSent) c.lastSent = r.lastSent;
    await deps.save(phone, c);
    return r.outcomes;
}

/** The client's report as Claude reads it for the form: their own messages, then the facts they confirmed. */
export function reportText(walk: WalkthroughState, said: readonly string[]): string {
    const f = walk.facts;
    const yn = (v: boolean | undefined, details?: string) => (v === undefined ? undefined : v ? `yes${details ? ` (${details})` : ''}` : 'no');
    const confirmed = [
        ['Claim type', f.claimType], ['What happened', f.description], ['When', [f.incidentDate, f.incidentTime].filter(Boolean).join(' ')],
        ['Where', f.place], ['Anyone else involved', yn(f.thirdParties, f.thirdPartyDetails)], ['Police (SAPS) involved', yn(f.saps)],
        ['Anyone injured', yn(f.injuries, f.injuryDetails)],
    ].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
    return `The client's messages:\n${said.map((t) => `- ${t}`).join('\n')}\n\nWhat the client confirmed:\n${confirmed.join('\n')}`;
}

/** The form questions the client's report already answers, for the follow-on's start. Never fails the turn. */
async function formAnswersFromReport(
    deps: ClaimsDemoDeps, ports: ResumePorts, claimId: string, walk: WalkthroughState, said: readonly string[], now: Date,
) {
    try {
        const claim = await ports.loadClaim(claimId);
        const form = (await ports.activeClaimForm(claim.providerId, claim.claimType)) ?? (await ports.genericClaimForm());
        const questions = openQuestions(form, claim.answers, { ...claim.facts, claimType: claim.claimType });
        return await reportedAnswers(deps.reportedModel, questions, reportText(walk, said), now);
    } catch (e) {
        console.warn('[ClaimsDemo] Reading the report for form answers failed:', (e as Error).message);
        return [];
    }
}
