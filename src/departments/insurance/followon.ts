// GENERATED COPY of ttt-preseason-agent/src/departments/insurance/followon.ts (commit 6d6b5f1). Do not edit here:
// change the source and run scripts/sync-insurance-package.sh. Replaced by the shared package in TTTFG-4830.
// TTTFG-5176: the claim conversation after the acknowledgement (SPEC-04 "Tina's claim walkthrough" steps 7 to 9).
// claimTurn() in claim.ts ends with { state: null, claim } once the FNOL acknowledgement is sent; this file takes over
// with its own state machine, keyed by claim id, and its own turn function in the same style.
//
// Order, all in code (TTTFG-5254 step 3): SAPS step (when needed) -> notification deadline note (when needed) -> duty
// of disclosure -> the form's questions -> evidence items, one at a time -> the closing line and the signing link, with
// "Things we still need from you" when something is still to come -> complete once every required item is in.
// TTTFG-5196 (27 Oct 2026) moved the signing step to the end. TTTFG-4830 (28 Oct 2026, TTT's feedback): TTT registers a
// claim with the insurer as soon as it has the signed form, so the link goes out once everything has been asked, not
// once everything is in; what's still to come (a SAPS case number, a photo the client said "not yet" to) follows it on
// the list, and the broker gets a Follow-up that the claim is ready to register (readyToRegister), and again once the
// client signs (signing.ts). Forms ask only what a client has on hand (contracts.ts `onHand`), so there is little left
// to come; what the insurer needs and Tina doesn't ask for is on that Follow-up, for TTT to get. A client who goes quiet
// on an optional item still gets the link, also with something required still to come: after a quiet spell the
// optional items left are "not yet" and the claim goes on (optionalQuiet). Claude only
// turns the client's reply into a typed value (FollowOnInput) and may rephrase a question (the `phrase` port). It never
// decides what comes next, and it writes none of the fixed texts.
//
// The state holds only where the conversation is (which key was asked, how many misses). What is answered and what is
// missing is read from the claim every turn (progress.ts), because the claim record is the source of truth: the
// client may continue later (TTTFG-5184) or by email (TTTFG-5188).
//
// Things this story must not do (TTTFG-5254 "Agent context"):
// - Flags: the risk flags are TTTFG-5263's (flags.ts). followOnTurn calls the claimFlags port once, at the end of the
//   turn; nothing here writes riivo_claimflag or riivo_latenotification, and no flag reaches Tina's reply.
// - Filing: Tina never files a file herself. Photos and documents go to the document pipeline (TTTFG-4945) with the
//   claim id; a video is stored and recorded but never read (no OCR, no model).
//
// TTTFG-5184 added the `resume` input: the client comes back to a claim after the conversation ended (resume.ts
// decides that). resumeFollowOn() rebuilds the state from the claim record alone, so the duty of disclosure and the
// deadline note are not sent again, and the conversation carries on from the first missing item.
//
// TTTFG-4830 (batches): the questions of one section of the form go out together, up to five in a numbered list
// (progress.ts nextBatch). The client may answer them in one message or in several. Every message's answers are saved
// at once; what is still open is listed again only when the client goes quiet (the host sends `nudge` after a quiet
// spell, when it can: ClaimSettings.waitForMore) or straight away when it can't. A question listed again and still open
// the next time goes to the broker, as after two misses on one question. Forms without sections are asked one question
// at a time, as before.
//
// TTTFG-4830 (still need): when everything has been asked, what the client still has to get (the items a form marks
// `chase`, the required evidence, the SAPS case number) goes out as one list, "Things we still need from you:", and the
// conversation stays on it (phase `still-need`): whatever the client sends next is read against the list, and the
// morning reminder (reminder.ts) puts a client back on it. "I don't know" to one of those items is "not yet", so it
// stays the client's to send; the broker takes only what the client can't get.
import { clientQuestionDetail, DEPARTMENT, FNOL_TEMPLATE, OWN_PLUMBER_NOTE, ownPlumberDetail, PACK_FOLLOW_UP, toBrokerText, YES_NO, type AgentActionRow, type Choice, type Conversation, type Outbound, type Owner } from './claim';
import type { AnswerRecord, ClaimAnswers, ClaimForm, QuestionItem, RequestClaimSignature } from './contracts';
import type { FlagTrigger } from './flags';
import type { FormChoice } from './formchoice';
import type { OutstandingList } from './outstanding';
import { formatProblem } from './formats';
import { blockedBy, claimGate } from './gate';
import {
  applies, chased, computedTotals, deferred, evidenceIn, formItems, itemName, missingItems, moreKey, nextBatch, nextItem, PHONE_OR_TABLET_KEY,
  phoneFromItems, sapsStepApplies,
  SAPS_CASE_KEY, SAPS_ITEMS, SAPS_STATION_KEY,
  type ClaimFacts, type ReceivedEvidence,
} from './progress';
import { DEADLINE_PASSED_TEMPLATE, DEADLINE_UPCOMING_TEMPLATE, DISCLOSURE_TEMPLATE, FORM_CLOSING, FORM_THANKS, itOrThem, longDate, MISSING_ITEMS_LABEL, type ClaimTemplate } from './templates';
import { factColumns, factsMissing, OPENED_FOR_FORM_KEY, ownPlumberChosen, plumberAsked, plumberDetail, withFacts, type FactColumns } from './formfacts';
import { isGeyser, VOICE_OR_TEXT, type ClaimType, type Facts } from './walkthrough';

/**
 * Package settings. `claims.notificationWarningDays`: send the Upcoming note when this many days or fewer are left.
 * `waitForMore` (TTTFG-4830): the host calls back with { kind: 'nudge' } after a quiet spell, so when a message answers
 * part of a batch Tina waits for the rest instead of listing what's open straight away.
 */
export interface ClaimSettings {
  notificationWarningDays?: number;
  waitForMore?: boolean;
  /** TTTFG-5562: a new claim gets one link to the guided form instead of the first question (ports.guidedFormLink). */
  guidedForm?: boolean;
  /**
   * The user (20 Nov 2026): the email agent thanks the client for a missing-items Submit (missingitems.ts, on the host's
   * CLAIMS_MISSING_ITEMS), so Tina sends the client nothing of her own on it: one message, and an approved template.
   */
  missingItemsByAgent?: boolean;
}
export const CLAIM_SETTINGS_DEFAULTS = { notificationWarningDays: 7 } as const;

/** riivo_claim.riivo_claimstatus (TTTFG-4885). */
export type ClaimStatus =
  | 'FNOL logged' | 'Cover verified' | 'Form sent' | 'Awaiting client docs' | 'Pack complete' | 'Submitted to insurer'
  | 'Under assessment' | 'Additional info requested' | 'Approved' | 'Partially approved' | 'Rejected' | 'Representations'
  | 'Ombud' | 'Settled' | 'Closed' | 'Withdrawn';
/** riivo_claim.riivo_signaturestatus (TTTFG-4885). */
export type SignatureStatus = 'Not sent' | 'Link sent' | 'Signed';

/** A riivo_claimform row. */
export type StoredClaimForm = ClaimForm & { id: string };

/** What this story reads from the riivo_claim row and its linked documents. */
export interface FollowOnClaim {
  id: string;
  reference: string;
  /** riivo_claim.riivo_contact: the agent actions name the client (TTTFG-5168 does the same). */
  contactId?: string;
  providerId: string;
  insurer: string;
  claimType: ClaimType;
  /**
   * The walkthrough's facts on the claim row; `incidentAt` drives the deadline note. The user (30 Nov 2026): with the broker's
   * confirmed list of what is outstanding (riivo_outstandingitems, outstanding.ts), so every reading of what's missing has it.
   */
  facts: Facts & { outstanding?: OutstandingList };
  sapsCaseNumber?: string;
  sapsStation?: string;
  /** riivo_claim.riivo_sapsrequired (TTTFG-5184): the SAPS step applies, set when the follow-on starts. */
  sapsRequired?: boolean;
  /**
   * TTTFG-5184: the duty of disclosure already went out on this claim (its Created agent action exists), so a client
   * who comes back is never sent it twice, even if they stopped before answering anything.
   */
  introSent?: boolean;
  status: ClaimStatus;
  signatureStatus: SignatureStatus;
  /** riivo_claim.riivo_claimform, once set. */
  claimFormId?: string;
  /** riivo_claim.riivo_answers. */
  answers: ClaimAnswers;
  /** riivo_clientdocument rows linked to the claim, by question list item. */
  evidence: ReceivedEvidence;
  owner: Owner;
  /**
   * TTTFG-4830: the client's address on the CRM (contact.address1_composite), for the address check. null: the CRM has
   * none (Tina asks for it). Absent: the host didn't read it, so there's no check.
   */
  contactAddress?: string | null;
  /** riivo_claim.riivo_evidencecomplete: the end ran once, and the signing step with it. */
  evidenceComplete?: boolean;
  /**
   * TTTFG-4830 (29 Oct 2026): the broker's ready-to-register Follow-up exists (READY_TO_REGISTER), so the end ran once,
   * the signing step with it, even when no link went out and something is still to come.
   */
  readySent?: boolean;
  /** The user (13 Nov 2026): the broker's "for TTT to get" Follow-up exists (FOR_TTT_TO_GET), so it is written once per claim. */
  forTttSent?: boolean;
}

/** A file the client sent on WhatsApp. `media` comes from the WhatsApp message type. */
export interface ClientFile { id: string; fileName: string; mimeType: string; media: 'photo' | 'document' | 'video' }

export interface FollowOnPorts {
  loadClaim(claimId: string): Promise<FollowOnClaim>;
  /** The active riivo_claimform for this provider and claim type, or null. */
  activeClaimForm(providerId: string, claimType: ClaimType): Promise<StoredClaimForm | null>;
  /**
   * 14 Dec 2026: every active form for this provider and claim type, oldest first, for the claim link's "which form?" step.
   * Optional: only the link asks.
   */
  claimFormChoices?(providerId: string, claimType: ClaimType): Promise<FormChoice[]>;
  /** The generic row (provider null): an insurer with no mapped form. */
  genericClaimForm(): Promise<StoredClaimForm>;
  claimForm(id: string): Promise<StoredClaimForm>;
  setClaimForm(claimId: string, formId: string): Promise<void>;
  /** riivo_sapscasenumber and riivo_sapsstation; a case number also sets riivo_sapsinvolved = Yes. */
  saveSaps(claimId: string, v: { caseNumber?: string; station?: string }): Promise<void>;
  /** The user (20 Nov 2026): the client took the case number (or station) off the form, so the claim stops holding it. */
  clearSaps?(claimId: string, v: { caseNumber?: true; station?: true }): Promise<void>;
  /** TTTFG-5562: what the form (or chat, on a claim opened for the form) asked instead of the walkthrough, on the claim's columns. */
  saveFacts?(claimId: string, v: Partial<FactColumns>): Promise<void>;
  /**
   * riivo_sapsrequired = Yes (TTTFG-5184). Claude's describedAsTheft lives only in the start message, so the claim keeps
   * whether the SAPS step applies; a client who comes back days later is still asked for the case number.
   */
  setSapsRequired(claimId: string): Promise<void>;
  /** Writes riivo_answers (the whole JSON). */
  saveAnswers(claimId: string, answers: ClaimAnswers): Promise<void>;
  setStatus(claimId: string, status: ClaimStatus): Promise<void>;
  /** riivo_evidencecomplete = Yes. */
  setEvidenceComplete(claimId: string): Promise<void>;
  setLastClientMessageOn(claimId: string, at: string): Promise<void>;
  /** The document pipeline (TTTFG-4945): files it, creates the riivo_clientdocument row with the claim lookup. */
  fileToPipeline(file: ClientFile, to: { claimId: string; itemKey?: string }): Promise<{ documentId: string }>;
  /** A video: into the client's SharePoint claim folder plus a riivo_clientdocument row. Never opened or read. */
  storeVideo(file: ClientFile, to: { claimId: string; itemKey?: string }): Promise<{ documentId: string }>;
  /** The signing seam (signature.ts by default; TTTFG-5192's fill once merged). */
  requestClaimSignature: RequestClaimSignature;
  /** TTTFG-5263: the staff-only risk flags (flags.ts). Absent: none are raised. */
  claimFlags?(input: { claimId: string; triggers: FlagTrigger[]; at: string }): Promise<unknown>;
  createAgentAction(row: AgentActionRow): Promise<{ id: string; dueOn?: string }>;
  send(to: string, message: Outbound): Promise<void>;
  /** Claude may rephrase a question in simpler words (never into insurance jargon). Absent: the prompt as written. */
  phrase?(text: string, ask: { key: string; simpler: boolean }): Promise<string>;
  /**
   * TTTFG-5200: evidence reached the claim in this turn (a file, or the end of the evidence stage): the completeness
   * score is worked out again (claimpack.ts updateClaimPack). Absent: no score, as before.
   */
  claimEvidence?(claimId: string): Promise<unknown>;
  /** TTTFG-5562: a new link to the claim's guided form, and the client's first name for the message. Absent: chat only. */
  guidedFormLink?(claimId: string): Promise<{ url: string; firstName?: string }>;
}

/** Stored on the Tina conversation, keyed by claim id. Where the conversation is, not what the claim holds. */
export interface FollowOnState {
  claimId: string;
  /**
   * `address` (TTTFG-4830): Tina is confirming the client's home address, between the duty of disclosure and the form.
   * `still-need` (TTTFG-4830): everything has been asked and Tina listed what the client still has to send; each message
   * is read for any of it. `asking` is empty.
   * `form` (TTTFG-5562): the client has the link to the guided form, and the answers come in there. `asking` is empty.
   */
  phase: 'saps' | 'address' | 'items' | 'still-need' | 'form';
  /** The key Tina asked last. */
  asking: string;
  /** Unreadable replies to `asking` in a row. */
  misses: number;
  sapsRequired: boolean;
  /** "Not yet" in this conversation. Still on the missing list. */
  skipped: string[];
  /**
   * TTTFG-4830: the question whose answer Tina said didn't look right (formats.ts). A second such answer is kept. A list
   * in a batch, where several answers may be pointed out.
   */
  formatChecked?: string | string[];
  /**
   * TTTFG-4830 (batches): the questions Tina asked together in her last message, in the order she numbered them;
   * `asking` is the first. Absent: one question at a time.
   */
  batch?: string[];
  /** TTTFG-4830: per question of the batch, how often Tina listed it again because the client's replies left it open. */
  relisted?: Record<string, number>;
  /**
   * TTTFG-4830: the client's message (its wamid) that answered part of the batch. Tina is waiting for the rest; the
   * host's `nudge` with this wamid lists what's still open. A later message replaces it, so an older nudge does nothing.
   */
  waiting?: string;
  /**
   * TTTFG-4830: what Tina is `waiting` for: 'files' when files are coming in for the evidence item she asked (`asking`).
   * Every file sent belongs to it, and she answers once they stop coming (the host waits less long than for answers).
   * TTTFG-5196: 'optional' when she asked an optional item before the link went out (TTTFG-4830, 29 Oct 2026: also with
   * something required still to come): if the client stays quiet, the claim goes on without it (optionalQuiet; the host
   * waits longer than for answers). followOnTurn sets `waiting` for it on every turn that ends on such an item.
   */
  waitingFor?: 'files' | 'optional';
  /**
   * The user (12 Nov 2026): in the `form` phase, the link couldn't be made, so the client has none. Tina tries again on
   * their next message instead of reminding them of a link they never got.
   */
  linkMissing?: boolean;
  /**
   * TTTFG-4830: before 28 Oct 2026, the evidence item whose files Tina asked "Are those all of them?" about. She no
   * longer asks (TTT's feedback): what the client sends is what they have. A conversation saved with it moves on.
   */
  confirming?: string;
  /** TTTFG-4830: Tina has said "if you don't know something, just say so" in this conversation. */
  batchHint?: true;
  /** TTTFG-4830: what the last batch was about, so the next one on the same topic says "a few more questions". */
  topic?: string;
  signingRequested: boolean;
  evidenceStarted: boolean;
  /** The deadline note and the duty of disclosure are out (TTTFG-5184: a resume doesn't send them again). */
  introSent?: boolean;
  /**
   * TTTFG-5184: on a resumed claim, the item Tina was left waiting on (asked last time, never answered). When it is
   * asked again it starts "Back to where we left off:", so the client doesn't get the same words twice.
   */
  waitingOn?: string;
  /**
   * TTTFG-4830 (still need): when Tina last sent the client the list of what she still needs (at the end of the
   * questions, or in the morning reminder). A reply within resumeAfterHours of it goes on the list (resume.ts).
   */
  listedAt?: string;
}

/** What Claude understood from the client's message. Code decides what happens next. */
/**
 * TTTFG-4830: a value for a form question other than the one Tina asked, from the same message (or, at the start,
 * from what the client said while reporting the claim). Code checks each one with accept() and saves only values for
 * questions that apply and are still open; it never answers the question Tina is asking, and never starts a new entry
 * of a repeating group.
 */
export interface OtherAnswer { key: string; value: string | number | boolean }

export type FollowOnInput =
  /** Right after claimTurn() opened the claim. `describedAsTheft`: Claude read the description as a theft, burglary or hijacking. */
  | {
    kind: 'start'; claimId: string; describedAsTheft: boolean;
    /** 14 Dec 2026: the form the client picked on the claim link (one of claimFormChoices). Else the active form for the provider and claim type. */
    formId?: string;
    /** TTTFG-5184: files the client sent before saying yes to "Is this a new claim?", kept for the new claim. */
    files?: ResumeFile[];
    /** TTTFG-4830: form answers Claude read from what the client said while reporting the claim. */
    reported?: OtherAnswer[];
  }
  /**
   * The value for the item being asked. `also`: values the same message gave for other open questions. `corrections`:
   * new values for questions the client answered earlier ("actually no, there was no other car"). `spoken`
   * (TTTFG-4830, here and on the replies below): the message was a voice note, so what is saved from it is said back.
   */
  | { kind: 'value'; value: string | number | boolean; wamid: string; also?: OtherAnswer[]; corrections?: OtherAnswer[]; spoken?: true }
  /**
   * TTTFG-4830: the reply to a batch. `answers`: values for questions of the batch; `dontKnow`: questions of the batch
   * the client says they don't know or don't have; `also` and `corrections` as for 'value'.
   */
  | {
    kind: 'batch'; answers: OtherAnswer[]; dontKnow: string[]; wamid: string; also?: OtherAnswer[]; corrections?: OtherAnswer[]; spoken?: true;
    /**
     * TTTFG-4830 (28 Oct 2026): the batch asked about one item and the client gave several ("a phone R20 000 and a TV
     * R5 000"): the others' values under the next entry numbers (itemValue.2). `answers` holds the first one only.
     */
    entries?: OtherAnswer[];
  }
  /**
   * TTTFG-4830: from the host, not the client: the quiet spell after the message `wamid` is over. Tina lists what's still
   * open in the batch, if she is still waiting on that message (FollowOnState.waiting).
   */
  | { kind: 'nudge'; wamid: string }
  | { kind: 'saps'; caseNumber?: string; station?: string; wamid: string; also?: OtherAnswer[]; corrections?: OtherAnswer[]; spoken?: true }
  /** "I don't have it yet." */
  | { kind: 'not-yet'; wamid: string; also?: OtherAnswer[]; corrections?: OtherAnswer[]; spoken?: true }
  /** Claude could not get a value from the reply (for the item asked; `also` and `corrections` may still apply). */
  | { kind: 'unparsed'; wamid: string; also?: OtherAnswer[]; corrections?: OtherAnswer[]; spoken?: true }
  /**
   * TTTFG-4830 (28 Oct 2026): the client asked Tina something instead of answering. `help`: Claude's short answer about
   * what Tina asked; absent: the question is for the claim's owner (cover, payment, advice), who gets a Follow-up.
   */
  | { kind: 'question'; question: string; help?: string; wamid: string; also?: OtherAnswer[]; corrections?: OtherAnswer[]; spoken?: true }
  /** `forItem`: Claude's reading of which evidence item the file is, when it can tell (TTTFG-5184). */
  | { kind: 'file'; file: ClientFile; wamid: string; forItem?: string }
  /**
   * TTTFG-5184: the client is back on this claim (resume.ts chose it). Files (a file sent with the message, or files
   * held while Tina asked which claim) are filed against the claim first, each as `forItem` (Claude's reading of which
   * missing item it is) when that item is still missing. Then the first missing item is asked. `introSent`: the
   * conversation's own state (kept, but stale) says the duty of disclosure already went out.
   */
  | {
    kind: 'resume'; claimId: string; wamid: string; files?: ResumeFile[]; introSent?: boolean;
    /** Words in front of the first question, in the same message ("No problem, back to your … claim."). */
    lead?: string;
    /** Items the client said "not yet" to earlier in this same conversation: not asked again. */
    skipped?: string[];
  }
  /**
   * The user (12 Nov 2026): claims are filled on the form only, never by chat. A client who asks to answer on WhatsApp
   * instead, or says the link won't open, gets a new link (guided.ts prefersChat). Replaces TTTFG-5562's AC 8.
   */
  | { kind: 'form-again'; wamid: string }
  /**
   * TTTFG-5562: from the host: the client submitted the guided form, so the claim carries on as a chat-answered one does (AC 6).
   * The user (18 Nov 2026): on a claim already submitted, it is the missing-items form (guided.ts topUp) that was sent. Its
   * `claimId` lets the turn run when the conversation has no state for the claim any more (resumeFollowOn rebuilds it).
   */
  | { kind: 'form-done'; wamid: string; claimId?: string };

/** A file for a resumed claim, with Claude's reading of which missing item it is. */
export interface ResumeFile { file: ClientFile; forItem?: string }

/** TTTFG-5184: in front of a question that still stands after the client sent something else, so it isn't repeated bare. */
export const SAVED_FILE = "Thanks, I've saved that with your claim. Back to my question:";
export const SAVED_SAPS = "Thanks, I've saved the SAPS case number. Back to my question:";
export const LEFT_OFF = 'Back to where we left off:';
/** TTTFG-4830: "I don't know" to a required question. */
export const BROKER_WILL_CHECK = 'No problem, your broker will check that with you.';
/** TTTFG-4830 (still need): "I don't know" to items the client can get (chased): they go on the list for later. */
export const sendLater = (items: readonly QuestionItem[]) =>
  `No problem, send me ${list(items.map(itemName))} when you have ${items.length === 1 ? 'it' : 'them'}.`;
/** TTTFG-4830 (still need): said after sendLater() when some of the same message's "don't know"s are the broker's. */
export const BROKER_THE_OTHERS = 'Your broker will check the others with you.';
/** TTTFG-4830 (still need): "not yet" to the list. */
export const WHEN_YOU_HAVE_THEM = 'No problem, send them here when you have them.';
/** TTTFG-4830 (still need): the list after the last of the insurer's questions. */
export const ALL_FOR_NOW = "Thanks, that's all for now.";
/** TTTFG-4830: the client changed an earlier answer. */
export const CORRECTED = "No problem, I've changed that.";
/** TTTFG-4830: the reply answered other questions but not the one Tina asked. */
export const NOTED_OTHERS = "Thanks, I've noted that.";
/** TTTFG-4830 (voice notes): around what Tina saved from a voice note, said back first (heardText). */
export const HEARD = { lead: 'From your voice note I noted:', end: 'If I misheard anything, just tell me.' } as const;
/** TTTFG-4830 (batches): said with the first batch of a conversation. */
export const BATCH_HINT = `If you don't know something, just say so. ${VOICE_OR_TEXT}`;
/** TTTFG-4830: what's still open after a reply that answered part of a batch (several, or one). */
export const STILL_NEED = { many: 'Thanks. I still need these:', one: 'Thanks. I still need this one:' } as const;
/** TTTFG-4830: a reply that answered none of the batch. One question left is asked "in simpler words", as before. */
export const SORRY_BATCH = "Sorry, I didn't quite get that. Could you answer these?";
/** TTTFG-4830: a file in the middle of a batch, acknowledged while Tina waits for the rest. */
export const FILE_SAVED = "Thanks, I've saved that with your claim.";
/** TTTFG-4830: "Back to my question:" for a batch. */
const plural = (lead: string) => lead.replace(/my question:$/, 'my questions:');

/** TTTFG-5254 step 4: fixed text, sent when the claim has no SAPS case number. */
export const SAPS_INSTRUCTION = "If you haven't yet, please report this to the SAPS. The insurer needs the case number.";
const SAPS_BOTH: QuestionItem = {
  ...SAPS_ITEMS[0],
  prompt: "What is the SAPS case number, and at which police station did you report it? If you don't have a case number yet, just tell me.",
};

// ---------------------------------------------------------------------------------------------------- pure decisions

const DAY = 86_400_000;
/** The calendar date in South Africa (UTC+2, no daylight saving), as YYYY-MM-DD. */
const sastDate = (d: Date) => new Date(d.getTime() + 2 * 3_600_000).toISOString().slice(0, 10);
const dayNumber = (isoDate: string) => Date.parse(`${isoDate}T00:00:00Z`) / DAY;

/**
 * TTTFG-5254 step 5: the deadline is the incident date plus the form's notification period, in calendar days. Upcoming
 * when `warningDays` or fewer are left (the deadline day itself included), Passed after it, otherwise no note.
 */
export function notificationDeadline(
  incidentAt: string, periodDays: number, now: Date, warningDays: number = CLAIM_SETTINGS_DEFAULTS.notificationWarningDays,
): { variant: 'upcoming' | 'passed'; deadline: string; daysLeft: number } | null {
  const deadline = new Date((dayNumber(sastDate(new Date(incidentAt))) + periodDays) * DAY).toISOString().slice(0, 10);
  const daysLeft = dayNumber(deadline) - dayNumber(sastDate(now));
  if (daysLeft < 0) return { variant: 'passed', deadline, daysLeft };
  if (daysLeft <= warningDays) return { variant: 'upcoming', deadline, daysLeft };
  return null;
}

/** Something Tina says or does, in order. */
type Out =
  | { kind: 'saps-instruction' }
  /** TTTFG-5562: the link to the guided form, as its own message. `lead`: words in front of it, in the same message. */
  | { kind: 'guided-link'; lead?: string }
  /**
   * `again`: the client said "not yet" to it in an earlier conversation, so it is asked as "Have you got … yet?", not
   * in the same words. `lead`: words in front of the question, in the same message.
   */
  | { kind: 'ask'; item: QuestionItem; simpler: boolean; again?: boolean; lead?: string }
  /**
   * TTTFG-4830: several questions in one numbered message. `intro`: a new batch ("A few questions about your car.",
   * with the hint the first time, "a few more" on the same topic); without it, `lead` says why they're listed again.
   */
  | { kind: 'ask-batch'; items: QuestionItem[]; lead?: string; intro?: { hint: boolean; same: boolean } }
  | { kind: 'saps-required' }
  /** `choices` (TTTFG-4830): the text asks one closed question, and these answer it. */
  | { kind: 'text'; text: string; choices?: Choice[] }
  | { kind: 'template'; template: ClaimTemplate; text: string }
  | { kind: 'received'; item: QuestionItem }
  /** `form` (the user, 9 Nov 2026): the client submitted the guided form, so the thank-you that ends the claim on WhatsApp. */
  | { kind: 'closing'; form?: boolean }
  /** `lead` (TTTFG-4830): the words in front of "Things we still need from you:" ('' for none). */
  | { kind: 'still-missing'; items: QuestionItem[]; lead: string }
  | { kind: 'save-answer'; key: string; record: AnswerRecord }
  /** TTTFG-4830: an answer that no longer belongs on the claim (a group entry the client took back). */
  | { kind: 'drop-answer'; key: string }
  | { kind: 'save-saps'; caseNumber?: string; station?: string }
  | { kind: 'file'; file: ClientFile; itemKey?: string }
  /** `stillToCome` (TTTFG-5212): the client still owes something, so a link that goes doesn't move the claim to Form sent. */
  | { kind: 'request-signature'; stillToCome?: boolean }
  | { kind: 'status'; status: 'Awaiting client docs' }
  /** `forTtt` (TTTFG-4830, 29 Oct 2026): what the insurer still needs that Tina doesn't ask the client for (forTtt()). */
  | { kind: 'evidence-complete'; forTtt?: QuestionItem[] }
  /**
   * TTTFG-4830: open work for the claim's owner (the broker), for example to update the client's address in the CRM.
   * `template`: the fixed wording's name and version (READY_TO_REGISTER). `withoutLink` (29 Oct 2026): the words when the
   * signing step just before it sent the client no link.
   */
  | { kind: 'follow-up'; detail: string; template?: { name: string; version: string }; withoutLink?: string; /** null: none when signed. */ signed?: string | null };

/** `waitForMore`: ClaimSettings.waitForMore. */
export interface Ctx {
  claim: FollowOnClaim; form: ClaimForm; now: Date; warningDays: number; waitForMore?: boolean; guided?: boolean;
  /**
   * The user (18 Nov 2026): the claim's form was submitted and the host has the guided form, so what's still to come is
   * never asked one item at a time on WhatsApp: it is listed, with the link to the missing-items form (askOrEnd).
   */
  topUp?: boolean;
  /** ClaimSettings.missingItemsByAgent: the agent thanks the client for a missing-items Submit; Tina says nothing. */
  agentThanks?: boolean;
}
/** The claim as it stands within this turn. */
interface Work { answers: ClaimAnswers; evidence: { key: string }[]; facts: ClaimFacts }

export interface Step { state: FollowOnState | null; out: Out[] }

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function work(claim: FollowOnClaim): Work {
  return {
    answers: { ...claim.answers },
    evidence: [...claim.evidence],
    facts: { ...claim.facts, claimType: claim.claimType, sapsCaseNumber: claim.sapsCaseNumber || undefined, sapsStation: claim.sapsStation || undefined },
  };
}

/** TTTFG-4830: a whole message that is only a no ("No", "none", "nobody"). */
export const BARE_NO = /^\s*(no|nope|nah|none|nothing|nobody|no one|n\/?a)\s*[.!]?\s*$/i;
/**
 * A free-text question that "no" answers: one asked as a yes/no ("Does the car have any marks…?") or one that invites
 * it ('Say "no" if not'). "What is that person's full name?" is not.
 */
const NO_INVITED = /^(do|does|did|is|are|was|were|has|have|had|can|could|will|would|any)\b|say "(no|none|nothing|don't know)"|"(no|none)" if/i;

/** The value Claude gave, checked against the item's answer type. undefined = not a usable value (a miss). */
export function accept(item: QuestionItem, v: string | number | boolean): string | number | boolean | undefined {
  const s = typeof v === 'string' ? v.trim() : undefined;
  switch (item.answerType) {
    case 'yes/no':
      return typeof v === 'boolean' ? v : undefined;
    case 'number': {
      const n = typeof v === 'number' ? v : s ? Number(s.replace(/[\s,]/g, '').replace(/^R/i, '')) : NaN;
      return Number.isFinite(n) ? n : undefined;
    }
    case 'date':
      // TTTFG-4830: a month and year (YYYY-MM) is enough for questions like "when did you buy it?".
      if (s && /^\d{4}-(0[1-9]|1[0-2])$/.test(s)) return s;
      return s && /^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(Date.parse(s)) ? s : undefined;
    case 'choice':
      return s ? item.choices?.find((c) => c.toLowerCase() === s.toLowerCase()) : undefined;
    default:
      // TTTFG-4830: "No" is not a name or a number. It answers a free-text question only when the question invites it.
      if (s && BARE_NO.test(s) && !NO_INVITED.test(item.prompt)) return undefined;
      return s || (typeof v === 'number' ? String(v) : undefined);
  }
}

/** The state without what belongs to the question (or batch) Tina was on. */
const moveOn = ({ waitingOn: _o, batch: _b, relisted: _r, waiting: _w, waitingFor: _f, confirming: _c, ...st }: FollowOnState): FollowOnState => st;

/**
 * The next question (or batch of questions, TTTFG-4830) or evidence item, and the end: evidence complete, the signing
 * step, the closing line. `thanks` (TTTFG-4830): the client just finished a batch, so the next question starts with
 * "Thanks.".
 */
function proceed(c: Ctx, w: Work, st: FollowOnState, out: Out[], thanks?: 'Thanks.', listLead: string = ALL_FOR_NOW): FollowOnState | null {
  workedOut(c, w, st, out);
  // The SAPS keys belong to the SAPS step; the questions never ask them again.
  const skip = [...st.skipped, SAPS_CASE_KEY, SAPS_STATION_KEY];
  return askOrEnd(c, w, st, out, skip, thanks, listLead);
}

/** The answers the client's other answers give, saved instead of asked. */
function workedOut(c: Ctx, w: Work, st: FollowOnState, out: Out[]): void {
  // TTTFG-4830 (28 Oct 2026): a total the client's amounts already give ("about how much for everything?") is worked
  // out, not asked. Worked out again when the items change; one the amounts no longer give is dropped and asked.
  for (const t of computedTotals(c.form, w.answers, w.facts, st.sapsRequired)) {
    if (t.value === null) {
      out.push({ kind: 'drop-answer', key: t.key });
      delete w.answers[t.key];
      continue;
    }
    const record: AnswerRecord = { value: t.value, status: 'answered', at: c.now.toISOString(), source: 'computed' };
    out.push({ kind: 'save-answer', key: t.key, record });
    w.answers[t.key] = record;
  }
  // TTTFG-4830 (30 Oct 2026): the items the client named say whether a phone or tablet was stolen.
  const phone = phoneFromItems(c.form, w.answers);
  if (phone !== undefined) {
    const record: AnswerRecord = { value: phone, status: 'answered', at: c.now.toISOString(), source: 'computed' };
    out.push({ kind: 'save-answer', key: PHONE_OR_TABLET_KEY, record });
    w.answers[PHONE_OR_TABLET_KEY] = record;
  }
}

function askOrEnd(c: Ctx, w: Work, st: FollowOnState, out: Out[], skip: string[], thanks: 'Thanks.' | undefined, listLead: string): FollowOnState | null {
  // The user (18 Nov 2026): after the form, nothing is asked on WhatsApp: the end below lists what's left, with the link.
  const batch = c.topUp && st.signingRequested ? [] : nextBatch(c.form, w.answers, w.evidence, { facts: w.facts, sapsRequired: st.sapsRequired, skip });
  const next = batch[0] ?? null;
  const leftOff = next && next.key === st.waitingOn && !deferred(next.key, w.answers) ? LEFT_OFF : undefined;
  const lead = [thanks, leftOff].filter(Boolean).join(' ') || undefined;
  const { topic: before, ...rest } = moveOn(st);
  st = before ? { ...rest, topic: before } : rest;
  if (next?.kind === 'question') {
    const topic = next.section ? batchTopic(batch) : undefined;
    const kept = { ...rest, phase: 'items' as const, asking: next.key, misses: 0, ...(topic ? { topic } : {}) };
    if (batch.length > 1) {
      out.push({ kind: 'ask-batch', items: batch, lead, intro: { hint: !st.batchHint, same: !!topic && topic === before } });
      return { ...kept, batch: batch.map((i) => i.key), batchHint: true };
    }
    out.push({ kind: 'ask', item: next, simpler: false, again: deferred(next.key, w.answers), lead });
    return kept;
  }
  const missing = missingItems(c.form, w.answers, w.evidence, { facts: w.facts, sapsRequired: st.sapsRequired });
  if (next) {
    if (!st.evidenceStarted) {
      out.push({ kind: 'status', status: 'Awaiting client docs' });
      st = { ...st, evidenceStarted: true };
    }
    out.push({ kind: 'ask', item: next, simpler: false, again: deferred(next.key, w.answers), lead });
    // TTTFG-5196: a quiet spell on an optional item moves the claim on to the link. TTTFG-4830 (29 Oct 2026): also with
    // something required still to come (a SAPS case number "not yet"), since the link no longer waits for it.
    const onOptional = !next.required && !st.signingRequested;
    return { ...st, phase: 'items', asking: next.key, misses: 0, ...(onOptional ? { waitingFor: 'optional' as const } : {}) };
  }
  // TTTFG-5212 AC 8: everything has been asked and the client still owes something, so the claim waits on them, link or
  // no link, and the morning reminder keeps going (reminder.ts REMINDED_STATUSES). Form sent is for a claim with nothing
  // left to come. Pack complete and Additional info requested aren't in BEFORE_EVIDENCE, so they are never set back.
  if (missing.length && BEFORE_EVIDENCE.includes(c.claim.status)) {
    out.push({ kind: 'status', status: 'Awaiting client docs' });
    st = { ...st, evidenceStarted: true };
  }
  const ttt = forTtt(c.form, w);
  const complete: Out = { kind: 'evidence-complete', ...(ttt.length ? { forTtt: ttt } : {}) };
  if (st.signingRequested) {
    // The form went out earlier. Everything is in now: evidence complete, and the broker is told.
    if (!missing.length) {
      out.push(complete, { kind: 'text', text: EVERYTHING_IN }, { kind: 'follow-up', detail: allInDetail(c.claim) });
      return null;
    }
    out.push({ kind: 'still-missing', items: missing, lead: listLead });
    return stillNeedState(c, st, missing);
  }
  // TTTFG-4830 (28 Oct 2026): everything has been asked. The form is filled now, with every answer the client gave, and
  // its link is the last message: the closing line first, without its sign line (closingText: only for a link sent
  // before), then what's still to come. The broker can register the claim straight away; the Follow-up's words wait for
  // the signing step's answer (29 Oct 2026: no "has the form to sign" when no link went).
  if (!missing.length) out.push(complete);
  out.push({ kind: 'closing' });
  if (missing.length) out.push({ kind: 'still-missing', items: missing, lead: '' });
  const ready = (signature: SignatureStatus) => readyToRegister(c.claim, missing, signature, ttt);
  out.push({ kind: 'request-signature', ...(missing.length ? { stillToCome: true } : {}) }, { kind: 'follow-up', detail: ready('Link sent'), withoutLink: ready('Not sent'), signed: ready('Signed'), template: READY_TO_REGISTER });
  return missing.length ? stillNeedState(c, { ...st, signingRequested: true }, missing) : null;
}

/**
 * TTTFG-4830 (29 Oct 2026): the insurer's required evidence Tina doesn't ask a client for (contracts.ts `onHand: false`:
 * quotes, registration papers, a settlement letter) that applies to this claim and isn't on it. TTT gets it, so the
 * broker's Follow-up and the evidence complete note name it. A question of that kind is a box on the form, on the fill's
 * blank list. The quotes aren't for TTT to get when the insurer appoints the contractor (insurerAppoints).
 */
export function forTtt(form: ClaimForm, w: Pick<Work, 'answers' | 'evidence' | 'facts'>): QuestionItem[] {
  return form.questionList.filter((q) => q.kind === 'evidence' && q.onHand === false && q.required && !q.group
    && !(q.key === 'quotes' && insurerAppoints(w.facts))
    && applies(q, w.answers, w.facts) && !evidenceIn(q, w.evidence));
}

/**
 * What is still to come from the client: the required items the claim still lacks, other than those TTT gets itself (forTtt).
 * The Still to come line on the pack (registerNotes), and the user's (30 Nov 2026) list under Accept pack and Reject pack, where
 * the broker confirms what Tina follows up on (claimpack.ts packContext `outstanding`).
 */
export function fromClient(
  form: ClaimForm, claim: { answers: ClaimAnswers; evidence: ReceivedEvidence; facts?: ClaimFacts; sapsRequired?: boolean; sapsCaseNumber?: string; sapsStation?: string },
): QuestionItem[] {
  // The SAPS details live on the claim's own columns: on the facts as the pack reads them, on the claim as the follow-on does.
  const facts: ClaimFacts = { ...claim.facts, sapsCaseNumber: claim.facts?.sapsCaseNumber || claim.sapsCaseNumber || undefined, sapsStation: claim.facts?.sapsStation || claim.sapsStation || undefined };
  const w = { answers: claim.answers, evidence: [...claim.evidence], facts };
  const ttt = new Set(forTtt(form, w).map((i) => i.key));
  return missingItems(form, w.answers, w.evidence, { facts: w.facts, sapsRequired: !!claim.sapsRequired }).filter((i) => !ttt.has(i.key));
}

/**
 * The user (13 Nov 2026): what the broker needs to register the claim with the insurer, on the claim pack's Review item.
 * It was the ready-to-register Follow-up, written once on Submit and again on the signature (two identical Follow-ups,
 * CLM-000485), next to the pack item made at the same moment. `blank`: required items the client still has to send (Tina
 * reminds them each morning); `forTtt`: what the form never asks the client for, quotes and invoices among it (the
 * broker sorts those out with the client, 16 Nov 2026); `deadline`: the insurer's reporting date, when it's near or passed.
 */
export function registerNotes(
  form: ClaimForm, claim: { insurer: string; answers: ClaimAnswers; evidence: ReceivedEvidence; facts?: ClaimFacts; sapsRequired?: boolean }, now: Date,
  warningDays: number = CLAIM_SETTINGS_DEFAULTS.notificationWarningDays,
): { blank: string[]; forTtt: string[]; deadline?: string } {
  const w = { answers: claim.answers, evidence: [...claim.evidence], facts: claim.facts ?? {} };
  const ttt = forTtt(form, w);
  const blank = fromClient(form, claim);
  const d = w.facts.incidentAt ? notificationDeadline(w.facts.incidentAt, form.notificationPeriodDays, now, warningDays) : null;
  const names = (items: readonly QuestionItem[]) => [...new Set(items.map(itemName))];
  return {
    blank: names(blank), forTtt: names(ttt),
    ...(d ? { deadline: `${claim.insurer} asks for claims to be reported within ${form.notificationPeriodDays} days of the incident: `
      + `${d.variant === 'upcoming' ? 'by' : 'that date was'} ${longDate(d.deadline)}.` } : {}),
  };
}

/**
 * TTTFG-4830 (2 Nov 2026, TTT's feedback): the insurer appoints the contractor on a windscreen, and on a burst geyser
 * unless the client uses their own plumber.
 */
const insurerAppoints = (f: ClaimFacts) => f.claimType === 'Windscreen' || (isGeyser(f) && !f.description?.includes(OWN_PLUMBER_NOTE));

/** TTTFG-4830 (28 Oct 2026): what Tina says when the last thing still to come arrives after the form went out. */
export const EVERYTHING_IN = "Thanks, that's everything we need from you for now.";

/**
 * TTTFG-4830: the ready-to-register Follow-up's name (riivo_subject), so a later conversation finds that the end ran
 * (followon-dataverse.ts readySent).
 */
export const READY_TO_REGISTER = { name: 'Claim - ready to register', version: 'draft-1' } as const;

/**
 * The user (13 Nov 2026, CLM-000488): the client has given everything and the insurer still needs something TTT gets
 * itself (forTtt: the proof the items were theirs), but the only word of it was a Done line in My Day, so nobody acted.
 * This is the broker's Follow-up for it: in My Day, and emailed to them by the Follow-up email timer (followupemail.ts).
 * Its name (riivo_subject) lets a later turn find it, so it is written once per claim (followon-dataverse.ts forTttSent).
 */
export const FOR_TTT_TO_GET = { name: 'Claim - for TTT to get', version: 'draft-1' } as const;

/** The "for TTT to get" Follow-up's words. */
export function forTttDetail(claim: { reference: string; insurer: string }, items: readonly QuestionItem[]): string {
  const names = [...new Set(items.map(itemName))];
  return `Claim ${claim.reference}: everything the client can give is in, but ${claim.insurer} still needs ${list(names)}. `
    + `Tina doesn't ask the client for it, so it's for TTT to get. Please sort that out with the client and add it to the claim with the insurer.`;
}

/** TTTFG-4830 (29 Oct 2026): not "all required items" while the insurer still needs something TTT gets itself. */
export const evidenceCompleteNote = (reference: string, forTttItems: readonly QuestionItem[] = []): string => forTttItems.length
  ? `Every item Tina asks the client for is in for claim ${reference} (evidence complete). Still for TTT to get: ${list(forTttItems.map(itemName))}.`
  : `All required items are in for claim ${reference} (evidence complete).`;

/**
 * TTTFG-4830 (28 Oct 2026, TTT's feedback: "will we get notification of the claim while waiting for these items?"): the
 * broker's Follow-up once the client has answered everything, so the claim is registered with the insurer without
 * waiting for what's still to come. 29 Oct 2026: it says whether the form is signed ("Form signed: yes/no"): out to sign
 * (`Link sent`), no link went (`Not sent`), or signed (signing.ts, when the client signs); and what TTT gets itself (forTtt).
 */
export function readyToRegister(
  claim: { reference: string; insurer: string; claimType: string }, still: readonly QuestionItem[], signature: SignatureStatus = 'Link sent',
  ttt: readonly QuestionItem[] = [],
  /** `form`: the client submitted the guided form. `deadline`: the insurer's reporting date, when it's near or passed. */
  o: { form?: boolean; deadline?: string } = {},
): string {
  const how = o.form ? 'filled in the claim form' : "answered Tina's questions on WhatsApp";
  const form = signature === 'Signed' ? 'the client has signed the claim form.'
    : signature === 'Link sent' ? `the client ${how} and has the claim form to sign.`
      : `the client ${how}, but no signing link went to them, so the claim form isn't signed yet.`;
  // The user (16 Nov 2026): what the form leaves blank never held up signing; Tina keeps reminding the client of it.
  const later = !still.length ? '' : ` Still to come from the client: ${list(still.map(itemName))}. Tina keeps asking for it; it needn't hold the claim up.`;
  const ours = ttt.length ? ` Not asked of the client, for TTT to get: ${list(ttt.map(itemName))}. Please sort that out with the client.` : '';
  const when = o.deadline ? ` ${o.deadline}` : '';
  return `Claim ${claim.reference} (${claim.claimType}, ${claim.insurer}) is ready to register with the insurer: ${form}${later}${ours}${when} `
    + `Please check it and register it with ${claim.insurer}.`;
}

/**
 * TTTFG-4830 (28 Oct 2026): the broker's Follow-up when the last item still to come is in. `late` (29 Oct 2026): the
 * answers that came with it (lateAnswers).
 */
export const allInDetail = (claim: Pick<FollowOnClaim, 'reference'> & { status?: ClaimStatus }, late: readonly string[] = []) =>
  `Claim ${claim.reference}: the client has now sent everything Tina listed as still to come${late.length ? `, the last of it ${list([...late])}` : ''}. `
  // The user (13 Nov 2026): a pack the broker hasn't sent yet takes it in (claimpack.ts addLateDocuments).
  + (claim.status === 'Pack complete' ? "It's added to the claim pack in My Day, so it goes to the insurer with the rest." : 'Please add it to the claim with the insurer.');

/** TTTFG-4830 (29 Oct 2026): the broker's Follow-up for answers still to come that came in after the end (lateAnswers). */
export const lateDetail = (claim: Pick<FollowOnClaim, 'reference'>, late: readonly string[]) =>
  `Claim ${claim.reference}: after Tina's questions were done, the client sent ${list([...late])}. Please add ${late.length === 1 ? 'it' : 'them'} to the claim with the insurer.`;

/**
 * TTTFG-4830 (still need): the state once Tina has listed what the client still has to send. The listed items are
 * skipped in this conversation, so only something new (a question a correction opened) is asked one by one; the rest
 * comes in on the list.
 */
export function stillNeedState(c: Pick<Ctx, 'now'>, st: FollowOnState, missing: readonly QuestionItem[]): FollowOnState {
  const { topic: _t, formatChecked: _f, ...rest } = moveOn(st);
  return {
    ...rest, phase: 'still-need', asking: '', misses: 0,
    skipped: [...new Set([...st.skipped, ...missing.map((i) => i.key)])], listedAt: c.now.toISOString(),
  };
}

/** The note on the insurer's deadline, when it's near or passed. Nothing before the date of the incident is known. */
function deadlineNote(c: Ctx, out: Out[]): void {
  if (!c.claim.facts.incidentAt) return;
  const d = notificationDeadline(c.claim.facts.incidentAt, c.form.notificationPeriodDays, c.now, c.warningDays);
  if (!d) return;
  const template = d.variant === 'upcoming' ? DEADLINE_UPCOMING_TEMPLATE : DEADLINE_PASSED_TEMPLATE;
  const vars = { insurer: c.claim.insurer, periodDays: c.form.notificationPeriodDays, deadline: d.deadline };
  out.push({ kind: 'template', template, text: template.render(vars) });
}

/** After the SAPS step: the deadline note when needed, the duty of disclosure, then the first question. */
function intro(c: Ctx, w: Work, st: FollowOnState, out: Out[]): FollowOnState | null {
  if (st.introSent) return proceed(c, w, st, out);
  // TTTFG-5562: one link instead of the first question. The form opens with the duty of disclosure and the AI notice, and
  // the address is on its first screen. The deadline note waits for the date of the incident, which the form asks.
  if (c.guided) {
    out.push({ kind: 'guided-link' });
    return { ...st, phase: 'form', asking: '', misses: 0 };
  }
  st = { ...st, introSent: true };
  deadlineNote(c, out);
  out.push({ kind: 'template', template: DISCLOSURE_TEMPLATE, text: DISCLOSURE_TEMPLATE.render() });
  // TTTFG-4830: the client's home address goes on every form; confirmed first when it's missing or looks out of date.
  const check = addressAsk(c.claim, w.answers);
  if (check) {
    out.push({ kind: 'ask', item: check, simpler: false });
    return { ...st, phase: 'address', asking: check.key, misses: 0 };
  }
  return proceed(c, w, st, out);
}

// ------------------------------------------------------------------------------- TTTFG-4830: the client's address

/**
 * The address the client confirmed when it isn't the one on the CRM (or the CRM has none). The form's "physical
 * address" uses it instead of the CRM's (fill-dataverse.ts), and the broker gets a Follow-up to update the contact:
 * Tina never changes a client's address in the CRM herself.
 */
export const ADDRESS_KEY = 'clientAddress';
/** The answer to "is that still your address?": STILL, MOVED or OTHER. */
export const ADDRESS_CHECK_KEY = 'clientAddressCheck';
/** The answer to "is <the address where it happened> your home address?" when the CRM has none. */
export const ADDRESS_IS_HOME_KEY = 'clientAddressIsHome';
const STILL = 'Still the same';
const MOVED = 'Moved there';
const OTHER = 'Another address';

/** The address in the place the client gave ("8 Kingsbury Park Road, Rondebosch (home)"): a street number and name. */
export function addressIn(place?: string): string | undefined {
  if (!place || !/\d+[a-z]?\s+[A-Za-z]{2,}/.test(place)) return undefined;
  return place.replace(/\s*\((my )?home\)\s*$/i, '').replace(/^(at\s+)?(my\s+)?(home|house)\b[,:]?\s*/i, '').trim();
}

const plain = (a: string) => a.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** One line, as Tina says it. */
export const oneLine = (a: string) => a.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).join(', ');
/** The same address: the first line on file (street number and name) is in the other one. */
export function sameAddress(onFile: string, given: string): boolean {
  const first = plain(onFile.split(/\r?\n|,/)[0] ?? '');
  return !!first && plain(given).includes(first);
}

/** The question for an address key, in words for this claim. */
export function addressItem(claim: FollowOnClaim, key: string): QuestionItem | undefined {
  const onFile = claim.contactAddress?.trim();
  const here = claim.claimType === 'Property loss or damage' ? addressIn(claim.facts.place) : undefined;
  switch (key) {
    case ADDRESS_CHECK_KEY:
      return onFile && here ? {
        key, kind: 'question', answerType: 'choice', required: true, choices: [STILL, MOVED, OTHER], name: 'your home address',
        prompt: `We have ${oneLine(onFile)} as your home address. Is that still right, or do you live at ${here} now?`,
      } : undefined;
    case ADDRESS_IS_HOME_KEY:
      return here ? {
        key, kind: 'question', answerType: 'yes/no', required: true, name: 'your home address',
        prompt: `We don't have your home address on file. Is ${here} your home address?`,
      } : undefined;
    case ADDRESS_KEY:
      return {
        key, kind: 'question', answerType: 'text', required: true, name: 'your home address',
        prompt: onFile || here ? 'What is your home address now? Please include the suburb and town.' : "We don't have your home address on file. What is your home address? Please include the suburb and town.",
      };
  }
  return undefined;
}

/**
 * The first address question, or null when there's nothing to confirm: the claim at the client's home (Property loss
 * or damage) gave an address that isn't the one on the CRM, or the CRM has no address at all. Asked once per claim.
 */
export function addressAsk(claim: FollowOnClaim, answers: ClaimAnswers): QuestionItem | null {
  if (claim.contactAddress === undefined || [ADDRESS_KEY, ADDRESS_CHECK_KEY, ADDRESS_IS_HOME_KEY].some((k) => answers[k])) return null;
  const onFile = claim.contactAddress?.trim();
  const here = claim.claimType === 'Property loss or damage' ? addressIn(claim.facts.place) : undefined;
  if (onFile) return here && !sameAddress(onFile, here) ? addressItem(claim, ADDRESS_CHECK_KEY)! : null;
  return addressItem(claim, here ? ADDRESS_IS_HOME_KEY : ADDRESS_KEY)!;
}

/** The address question's answer: saved, the new address passed to the broker, then the next address question or the form. */
function advanceAddress(c: Ctx, w: Work, st: FollowOnState, input: ClientReply, out: Out[], at: string): FollowOnState | null {
  const item = addressItem(c.claim, st.asking);
  const toForm = () => proceed(c, w, { ...st, phase: 'items', misses: 0 }, out);
  if (!item) return toForm();
  const value = input.kind === 'value' ? accept(item, input.value) : undefined;
  if (value === undefined) {
    // "Not yet" or a miss: once in simpler words, then on to the form with the CRM's address (the broker checks it).
    if (input.kind !== 'not-yet' && st.misses + 1 < 2) {
      out.push({ kind: 'ask', item, simpler: true });
      return { ...st, misses: st.misses + 1 };
    }
    return toForm();
  }
  const save = (key: string, v: string | number | boolean) => {
    const record: AnswerRecord = { value: v, status: 'answered', at, wamid: input.wamid };
    out.push({ kind: 'save-answer', key, record });
    w.answers[key] = record;
  };
  const onFile = c.claim.contactAddress?.trim();
  const newAddress = (address: string) => {
    save(ADDRESS_KEY, address);
    out.push({
      kind: 'follow-up',
      detail: `The client gave their home address on WhatsApp as ${address}${onFile ? `; the CRM has ${oneLine(onFile)}` : '; the CRM has none'}. `
        + 'Please update the contact in the CRM, and check that the policy covers this address.',
    });
    out.push({ kind: 'text', text: "Thanks, I've noted your address. I'll use it on your claim and ask your broker to update it on our system." });
    return toForm();
  };
  const ask = (key: string) => {
    out.push({ kind: 'ask', item: addressItem(c.claim, key)!, simpler: false });
    return { ...st, asking: key, misses: 0 };
  };
  const here = addressIn(c.claim.facts.place);
  // The new address given in the same message ("No, I live at 5 Main Road, Claremont now"): not asked for again.
  const given = input.kind === 'value' ? input.also?.find((a) => a.key === ADDRESS_KEY && typeof a.value === 'string' && a.value.trim()) : undefined;
  const elsewhere = () => (given ? newAddress(String(given.value).trim()) : ask(ADDRESS_KEY));
  switch (st.asking) {
    case ADDRESS_CHECK_KEY:
      save(ADDRESS_CHECK_KEY, value);
      if (value === MOVED && here) return newAddress(here);
      if (value === OTHER || value === MOVED) return elsewhere();
      return toForm();
    case ADDRESS_IS_HOME_KEY:
      save(ADDRESS_IS_HOME_KEY, value);
      return value === true && here ? newAddress(here) : elsewhere();
    default:
      return typeof value === 'string' ? newAddress(value) : toForm();
  }
}

/** The SAPS question for what is still missing. */
function sapsAsk(f: ClaimFacts): QuestionItem {
  if (!f.sapsCaseNumber && !f.sapsStation) return SAPS_BOTH;
  return f.sapsCaseNumber ? SAPS_ITEMS[1] : SAPS_ITEMS[0];
}

/** The property forms' "Was it stolen, lost or damaged?" question. */
export const LOSS_KIND_KEY = 'lossKind';

export function startFollowOn(c: Ctx, describedAsTheft: boolean, files: readonly ResumeFile[] = [], reported: readonly OtherAnswer[] = []): Step {
  const w = work(c.claim);
  const out: Out[] = [];
  const st: FollowOnState = {
    claimId: c.claim.id, phase: 'items', asking: '', misses: 0, skipped: [], signingRequested: false,
    sapsRequired: sapsStepApplies(c.claim.claimType, c.form, describedAsTheft, c.claim.facts.saps === true),
    evidenceStarted: c.claim.status === 'Awaiting client docs',
  };
  if (st.sapsRequired) out.push({ kind: 'saps-required' });
  // Files kept from before the claim opened: filed now, so Tina never asks for one the client already sent.
  fileHeld(c, w, files, out, st.sapsRequired);
  // TTTFG-4830: what the client already said while reporting the claim answers those questions; they aren't asked, and
  // Tina doesn't announce it (one message less before the first question).
  const report = { at: c.now.toISOString(), source: 'report' } as const;
  applyOthers(c, w, st.sapsRequired, reported, report, out);
  // TTTFG-4830 (28 Oct 2026): a theft needn't be asked "Was it stolen, lost or damaged?" (Hybrid and Discovery property).
  const lossKind = formItems(c.form, w.answers, w.facts, st.sapsRequired).find((i) => i.key === LOSS_KIND_KEY);
  if (describedAsTheft && lossKind?.choices?.includes('Stolen') && !w.answers[LOSS_KIND_KEY]) {
    const record: AnswerRecord = { value: 'Stolen', status: 'answered', at: c.now.toISOString(), source: 'report' };
    out.push({ kind: 'save-answer', key: LOSS_KIND_KEY, record });
    w.answers[LOSS_KIND_KEY] = record;
    // The report's answers that hang on it ("they stole my phone": "Was a cellphone or tablet stolen?") apply now.
    applyOthers(c, w, st.sapsRequired, reported, report, out);
  }
  // TTTFG-5562: the SAPS questions are on the form, with the rest of the list.
  if (c.guided) {
    if (factsMissing(c.claim.facts)) out.push({ kind: 'save-answer', key: OPENED_FOR_FORM_KEY, record: { value: true, status: 'answered', at: c.now.toISOString(), source: 'form' } });
    return { state: intro(c, w, st, out), out };
  }
  if (st.sapsRequired && (!w.facts.sapsCaseNumber || !w.facts.sapsStation)) {
    // TTTFG-4830: "please report it" only to a client who didn't say they had.
    if (!w.facts.sapsCaseNumber && !c.claim.facts.saps) out.push({ kind: 'saps-instruction' });
    const item = sapsAsk(w.facts);
    out.push({ kind: 'ask', item, simpler: false });
    return { state: { ...st, phase: 'saps', asking: item.key }, out };
  }
  return { state: intro(c, w, st, out), out };
}

/**
 * TTTFG-4830: saves the values a message (or the client's report) gave for open questions other than `except` (the one
 * Tina is asking). Each is checked with accept() against its question; a question already answered, a SAPS key or a
 * group's "another one?" question is never set this way, so no repeating-group entry is started. An answer can open a
 * question (a yes to "Were there passengers?" opens the passenger's name), so it goes round until nothing more fits.
 * Returns how many were saved.
 */
function applyOthers(
  c: Ctx, w: Work, sapsRequired: boolean, others: readonly OtherAnswer[] | undefined,
  rec: { at: string; wamid?: string; source: 'report' | 'same-message' }, out: Out[], except?: string | readonly string[],
): number {
  if (!others?.length) return 0;
  // The question (or TTTFG-4830 batch of questions) Tina is asking: answered as such, never on the side.
  const asked = new Set(typeof except === 'string' ? [except] : except ?? []);
  let saved = 0;
  for (let pass = 0, progress = true; progress && pass < 5; pass++) {
    progress = false;
    const items = formItems(c.form, w.answers, w.facts, sapsRequired);
    for (const o of others) {
      if (asked.has(o.key) || o.key.includes('.more.') || isSaps(o.key)) continue;
      const prev = w.answers[o.key];
      if (prev && prev.status !== 'not-yet') continue;
      const item = items.find((i) => i.key === o.key);
      if (!item || item.kind !== 'question' || !applies(item, w.answers, w.facts)) continue;
      const value = accept(item, o.value);
      // A value that doesn't look right isn't saved on the side: Tina asks the question later and checks it then.
      if (value === undefined || formatProblem(item, value)) continue;
      // TTTFG-4830: a "no" read from the report is nearly always the absence of a mention ("stole my TV" -> "no phone
      // stolen", "a break-in at midnight" -> "nobody home"). A wrong "no" goes to the insurer; a missed one costs a question.
      if (rec.source === 'report' && item.answerType === 'yes/no' && value === false) continue;
      const record: AnswerRecord = { value, status: 'answered', at: rec.at, ...(rec.wamid ? { wamid: rec.wamid } : {}), source: rec.source };
      out.push({ kind: 'save-answer', key: item.key, record });
      w.answers[item.key] = record;
      saved++;
      progress = true;
    }
  }
  return saved;
}

/**
 * TTTFG-4830: new values for questions already answered (the host lets Claude see only recent answers and the
 * "another one?" answers). Each is checked with accept(); the question Tina is asking and SAPS keys are left alone. A
 * "no" to a group's "another one?" ends the group there: the entries after it are dropped from the claim, so a car the
 * client took back never reaches the form. A new value that doesn't look right (formats.ts) is pointed out and not
 * saved. Returns how many answers changed and how many corrections were pointed out.
 */
function applyCorrections(
  c: Ctx, w: Work, sapsRequired: boolean, corrections: readonly OtherAnswer[] | undefined, rec: { at: string; wamid?: string }, out: Out[], except?: string,
): { changed: number; flagged: number; ownReading: boolean } {
  let changed = 0;
  let flagged = 0;
  let ownReading = 0;
  if (!corrections?.length) return { changed, flagged, ownReading: false };
  for (const k of corrections) {
    const prev = w.answers[k.key];
    if (k.key === except || isSaps(k.key) || !prev || prev.status === 'not-yet') continue;
    const item = formItems(c.form, w.answers, w.facts, sapsRequired).find((i) => i.key === k.key);
    if (!item || item.kind !== 'question') continue;
    const value = accept(item, k.value);
    if (value === undefined || (prev.status === 'answered' && prev.value === value)) continue;
    const problem = formatProblem(item, value);
    if (problem) {
      // The corrected value doesn't look right either: say so, and keep the earlier answer until it comes back right.
      out.push({ kind: 'text', text: problem });
      flagged++;
      continue;
    }
    const record: AnswerRecord = { value, status: 'answered', at: rec.at, ...(rec.wamid ? { wamid: rec.wamid } : {}), source: 'correction' };
    out.push({ kind: 'save-answer', key: item.key, record });
    w.answers[item.key] = record;
    changed++;
    if (prev.source === 'report') ownReading++;
    const more = /^(.+)\.more\.(\d+)$/.exec(item.key);
    if (more && value === false) {
      const [, group, n] = more;
      const members = new Set(c.form.questionList.filter((q) => q.group === group).map((q) => q.key));
      for (const key of Object.keys(w.answers)) {
        const m = /^(.+)\.more\.(\d+)$/.exec(key) ?? /^(.+)\.(\d+)$/.exec(key);
        const later = m && Number(m[2]) > Number(n) && (members.has(m[1]) || m[1] === group);
        if (later) {
          out.push({ kind: 'drop-answer', key });
          delete w.answers[key];
        }
      }
    }
  }
  // Every change was to Tina's own reading of the report: nothing the client said is being taken back.
  return { changed, flagged, ownReading: changed > 0 && ownReading === changed };
}

// ---------------------------------------------------------------------------------------- TTTFG-5184: resuming

const BEFORE_FORM: readonly ClaimStatus[] = ['FNOL logged', 'Cover verified'];
const BEFORE_EVIDENCE: readonly ClaimStatus[] = [...BEFORE_FORM, 'Form sent'];
/** The statuses before the pack is complete: the conversation still gets to the end, and the signing step with it. */
const isOpenStage = (s: ClaimStatus) => [...BEFORE_EVIDENCE, 'Awaiting client docs'].includes(s);

/**
 * Whether the claim's end has run: the form was submitted (or the chat finished), and the signing step with it. The
 * signature status says so once it is past Not sent, or the claim is evidence complete, or the broker has the
 * ready-to-register Follow-up (the end ran with no link), or the claim is past the pack. The user (18 Nov 2026): such a
 * claim's form link is the missing-items form (guided.ts topUp): only what's still to come, and nothing to sign.
 */
export const formSubmitted = (claim: Pick<FollowOnClaim, 'signatureStatus' | 'evidenceComplete' | 'readySent' | 'status'>) =>
  claim.signatureStatus !== 'Not sent' || !!claim.evidenceComplete || !!claim.readySent || !isOpenStage(claim.status);

/** The required items still missing on a claim, from the record alone (resumeMissing without a turn's clock). */
export function claimMissing(form: ClaimForm, claim: FollowOnClaim): QuestionItem[] {
  return resumeMissing({ claim, form, now: new Date(0), warningDays: 0 });
}
const isSaps = (key: string) => key === SAPS_CASE_KEY || key === SAPS_STATION_KEY;

/**
 * Whether the SAPS step applies, from the claim record alone. Known gap: Claude's `describedAsTheft` isn't stored on
 * the claim, so a theft described in words on a non-theft claim type loses the step on resume unless the claim already
 * has a SAPS case number or station (a column for it is suggested to TTTFG-4885).
 */
function resumedSaps(c: Ctx): boolean {
  return !!c.claim.sapsRequired || sapsStepApplies(c.claim.claimType, c.form, false, c.claim.facts.saps === true, c.claim.answers)
    || !!(c.claim.sapsCaseNumber || c.claim.sapsStation);
}

/**
 * Files the client sent before Tina could ask for them (on a resumed claim, or held until a new claim opened): each is
 * filed as `forItem` (Claude's reading) when that evidence item is still open, else as the only open evidence item
 * when there is one, else against the claim with no item for the pipeline to sort. A matched file is thanked by name
 * and counts as received, so Tina doesn't ask for it.
 */
function fileHeld(c: Ctx, w: Work, files: readonly ResumeFile[], out: Out[], sapsRequired: boolean) {
  for (const f of files) {
    const open = formItems(c.form, w.answers, w.facts, sapsRequired)
      .filter((i) => i.kind === 'evidence' && applies(i, w.answers, w.facts) && !evidenceIn(i, w.evidence));
    const item = namedEvidence(c, w, sapsRequired, f.forItem) ?? (open.length === 1 ? open[0] : undefined);
    out.push({ kind: 'file', file: f.file, itemKey: item?.key });
    if (item) {
      w.evidence.push({ key: item.key });
      if (evidenceIn(item, w.evidence)) out.push({ kind: 'received', item });
    }
  }
}

/**
 * The evidence item Claude read a file as (`forItem`), when it applies and has no file yet. TTTFG-4830 (29 Oct 2026):
 * also one Tina never asks for (`onHand: false`: the panelbeater's quote a client sends anyway), so the file is filed as
 * what it is and the item Tina asked stays open; it is still never asked or chased.
 */
function namedEvidence(c: Ctx, w: Work, sapsRequired: boolean, forItem: string | undefined): QuestionItem | undefined {
  if (!forItem) return undefined;
  const item = formItems(c.form, w.answers, w.facts, sapsRequired).find((i) => i.key === forItem)
    ?? c.form.questionList.find((q) => q.key === forItem && q.onHand === false && !q.group);
  return item?.kind === 'evidence' && applies(item, w.answers, w.facts) && !evidenceIn(item, w.evidence) ? item : undefined;
}

/** The required items still missing on the claim, as resume.ts lists them in the welcome-back line. */
export function resumeMissing(c: Ctx): QuestionItem[] {
  const w = work(c.claim);
  return missingItems(c.form, w.answers, w.evidence, { facts: w.facts, sapsRequired: resumedSaps(c) });
}

/**
 * TTTFG-5184: the follow-on state rebuilt from the claim record, for a client who comes back after the conversation
 * ended. Nothing is read from an earlier conversation:
 * - the intro (deadline note, duty of disclosure) went out if the claim holds a form answer or a document, or the
 *   caller says so (a stale follow-on state of the same claim). Otherwise it is sent (again), because the disclosure
 *   must come before the first form question;
 * - the signing step was asked for once the signature status says so, or the claim is evidence complete (the two go
 *   together, TTTFG-5196), or the broker has the ready-to-register Follow-up (TTTFG-4830: the end ran, with something
 *   still to come, also when no link went), or it is past the pack. Otherwise it runs at the end, as in a first
 *   conversation;
 * - the evidence stage has started once the status is past Form sent. Pack complete and Additional info requested are
 *   never set back to Awaiting client docs;
 * - "not yet" items from the earlier conversation are asked again: the client may have them now.
 */
export function resumeFollowOn(c: Ctx, introSent = false, skipped: readonly string[] = []): FollowOnState {
  const w = work(c.claim);
  const sapsRequired = resumedSaps(c);
  const { status, signatureStatus } = c.claim;
  const st: FollowOnState = {
    claimId: c.claim.id, phase: 'items', asking: '', misses: 0, skipped: [...skipped], sapsRequired,
    signingRequested: formSubmitted(c.claim),
    evidenceStarted: !BEFORE_EVIDENCE.includes(status),
    introSent: introSent || !!c.claim.introSent || Object.keys(w.answers).some((k) => !isSaps(k)) || w.evidence.length > 0,
  };
  const next = nextItem(c.form, w.answers, w.evidence, { facts: w.facts, sapsRequired, skip: [...skipped, SAPS_CASE_KEY, SAPS_STATION_KEY] });
  // Past the duty of disclosure, the first open item is the one Tina asked last and is still waiting on.
  if (st.introSent && next) st.waitingOn = next.key;
  if (sapsRequired && (!w.facts.sapsCaseNumber || !w.facts.sapsStation) && !skipped.includes(SAPS_CASE_KEY)) {
    return { ...st, phase: 'saps', asking: sapsAsk(w.facts).key };
  }
  return { ...st, asking: next?.key ?? '' };
}

/**
 * TTTFG-5184: the client is back. Files are filed first, each as `forItem` when Claude named a missing evidence item,
 * else as the only missing evidence item when there is one, else against the claim with no item: the pipeline sorts
 * it, and Tina asks for the item again rather than guess. Then the SAPS step or the first missing item, the same way
 * the follow-on goes on after an answer. With no file and nothing left to ask, nothing is said or written (resume.ts
 * sent the welcome-back line), so evidence complete isn't set a second time.
 */
export function resumeStep(c: Ctx, files: readonly ResumeFile[] = [], introSent = false, lead?: string, skipped: readonly string[] = []): Step {
  const out: Out[] = [];
  const held = work(c.claim);
  fileHeld(c, held, files, out, resumedSaps(c));
  const claim = { ...c.claim, evidence: held.evidence };
  const ctx = { ...c, claim };
  // What Tina was waiting on is read from the claim as it stood before these files.
  let st: FollowOnState = { ...resumeFollowOn(ctx, introSent, skipped), waitingOn: resumeFollowOn(c, introSent, skipped).waitingOn };
  // No file and no lead: resume.ts has just sent the welcome-back line naming what's needed, so the first item needs no
  // "back to where we left off" (nor after "No problem, back to your … claim."). After the SAPS step it does.
  if (st.phase === 'items' && (lead || !files.length)) st = { ...st, waitingOn: undefined };
  const w = work(claim);
  // The user (12 Nov 2026): the form is the only way to answer. Until the client has submitted it (the signing step ran),
  // a client who comes back gets its link again, never the questions on WhatsApp, the SAPS step included: it is on the form.
  if (c.guided && !st.signingRequested) {
    out.push({ kind: 'guided-link', ...(lead ? { lead } : {}) });
    return { state: { ...st, phase: 'form', asking: '', misses: 0, waitingOn: undefined }, out };
  }
  if (st.phase === 'saps' && !c.topUp) {
    const item = sapsAsk(w.facts);
    out.push({ kind: 'ask', item, simpler: false, again: deferred(SAPS_CASE_KEY, w.answers), lead });
    return { state: st, out };
  }
  if (!files.length && !st.asking && st.signingRequested) return { state: null, out: lead ? [...out, { kind: 'text', text: lead }] : out };
  const first = out.length;
  // Past the form (handled above), a client who comes back is asked as before.
  const next = intro({ ...ctx, guided: false }, w, st, out);
  // The words in front go on the first question asked, if one is (not on a template or a closing line).
  const ask = out.slice(first).find((o): o is Extract<Out, { kind: 'ask' | 'ask-batch' }> => o.kind === 'ask' || o.kind === 'ask-batch');
  // The user (18 Nov 2026): a submitted claim gets the list instead (askOrEnd), with the welcome-back words in front.
  const listed = out.slice(first).find((o): o is Extract<Out, { kind: 'still-missing' }> => o.kind === 'still-missing');
  if (c.topUp && listed) listed.lead = lead ?? '';
  else if (lead && ask) ask.lead = lead;
  else if (lead) out.splice(first, 0, { kind: 'text', text: lead });
  return { state: next, out };
}

/** A client message, as the follow-on reads it (not the start, a resume or the host's nudge). */
export type ClientReply = Exclude<FollowOnInput, { kind: 'start' | 'resume' | 'nudge' | 'form-again' | 'form-done' }>;

/**
 * TTTFG-4830: a reply read for one question while Tina asked a batch, or for a batch while she asked one question
 * (the host reads against the state it had), in the shape the state needs.
 */
function fitted(st: FollowOnState, input: ClientReply): ClientReply {
  if (st.batch && st.phase === 'items') {
    const rest = { wamid: input.wamid, ...('also' in input && input.also ? { also: input.also } : {}), ...('corrections' in input && input.corrections ? { corrections: input.corrections } : {}) };
    if (input.kind === 'value') return { kind: 'batch', answers: [{ key: st.asking, value: input.value }], dontKnow: [], ...rest };
    if (input.kind === 'not-yet' || input.kind === 'unparsed') return { kind: 'batch', answers: [], dontKnow: [], ...rest };
    return input;
  }
  if (input.kind !== 'batch') return input;
  const also = [...(input.also ?? []), ...input.answers.filter((a) => a.key !== st.asking)];
  const rest = { wamid: input.wamid, ...(also.length ? { also } : {}), ...(input.corrections ? { corrections: input.corrections } : {}) };
  const mine = input.answers.find((a) => a.key === st.asking);
  if (mine) return { kind: 'value', value: mine.value, ...rest };
  return { kind: input.dontKnow.includes(st.asking) ? 'not-yet' : 'unparsed', ...rest };
}

export function advanceFollowOn(c: Ctx, st: FollowOnState, raw: Exclude<FollowOnInput, { kind: 'start' | 'resume' }>): Step {
  const step = lateAnswers(c, st, advanceReply(c, st, raw));
  return 'spoken' in raw && raw.spoken ? withHeard(c, st, raw.wamid, step) : step;
}

/**
 * TTTFG-4830 (29 Oct 2026): what was still to come and came in as an answer after the end (the number plate the client
 * said "not yet" to, the SAPS case number), for the broker: the form went out before it, so the broker adds it, and gets
 * a Follow-up with each value. When the same message brings the last of it, the all-in Follow-up says them. A file needs
 * none: it is on the claim, and the pack takes it.
 */
function lateAnswers(c: Ctx, st: FollowOnState, step: Step): Step {
  if (!st.signingRequested) return step;
  const answers = { ...c.claim.answers };
  for (const o of step.out) if (o.kind === 'save-answer') answers[o.key] = o.record;
  const items = formItems(c.form, answers, c.claim.facts, st.sapsRequired);
  const named = (key: string, value: string | number | boolean) => {
    const item = items.find((i) => i.key === key) ?? SAPS_ITEMS.find((i) => i.key === key);
    return `${item ? itemName(item) : key} (${heardValue(item, value)})`;
  };
  const late: string[] = [];
  for (const o of step.out) {
    if (o.kind === 'save-answer' && o.record.status === 'answered' && o.record.value !== null
      && (deferred(o.key, c.claim.answers) || st.skipped.includes(o.key))) late.push(named(o.key, o.record.value));
    if (o.kind === 'save-saps') {
      if (o.caseNumber) late.push(named(SAPS_CASE_KEY, o.caseNumber));
      if (o.station) late.push(named(SAPS_STATION_KEY, o.station));
    }
  }
  if (!late.length) return step;
  const all = step.out.findIndex((o) => o.kind === 'follow-up' && o.detail === allInDetail(c.claim));
  const out = [...step.out];
  if (all >= 0) out[all] = { kind: 'follow-up', detail: allInDetail(c.claim, late) };
  else out.push({ kind: 'follow-up', detail: lateDetail(c.claim, late) });
  return { ...step, out };
}

function advanceReply(c: Ctx, st: FollowOnState, raw: Exclude<FollowOnInput, { kind: 'start' | 'resume' }>): Step {
  if (raw.kind === 'nudge') return nudged(c, st, raw.wamid);
  if (raw.kind === 'form-again') return formAgain(st);
  if (raw.kind === 'form-done') return formDone(c, st);
  const input = fitted(st, raw);
  const w = work(c.claim);
  const out: Out[] = [];
  const at = c.now.toISOString();
  // TTTFG-4830: an earlier answer the client changed, then the other questions this message answered, are saved first,
  // so Tina neither carries on from a wrong answer nor asks for something she was just told.
  const { changed: corrected, flagged, ownReading } = input.kind === 'file'
    ? { changed: 0, flagged: 0, ownReading: false }
    : applyCorrections(c, w, st.sapsRequired, input.corrections, { at, wamid: input.wamid }, out, st.asking);
  const noted = input.kind === 'file' ? 0 : applyOthers(c, w, st.sapsRequired, input.also, { at, wamid: input.wamid, source: 'same-message' }, out, st.batch ?? st.asking);

  if (input.kind === 'question') return { state: answerQuestion(c, w, st, input, out, at), out };
  if (st.phase === 'address') return { state: advanceAddress(c, w, st, input, out, at), out };
  if (st.phase === 'form') return { state: advanceForm(c, w, st, input, out), out };
  if (st.phase === 'still-need') return { state: advanceStillNeed(c, w, st, input, out, { corrected, flagged, ownReading, noted }), out };

  if (st.phase === 'saps') {
    let caseNumber = input.kind === 'saps' ? input.caseNumber?.trim() || undefined : undefined;
    let station = input.kind === 'saps' ? input.station?.trim() || undefined : undefined;
    if (input.kind === 'value' && typeof input.value === 'string' && input.value.trim()) {
      if (st.asking === SAPS_STATION_KEY) station = input.value.trim();
      else caseNumber = input.value.trim();
    }
    if (input.kind === 'not-yet') {
      // Move on; the case number stays on the missing list (TTTFG-5184 and TTTFG-5212 ask for it again, as "yet?").
      for (const key of [SAPS_CASE_KEY, SAPS_STATION_KEY]) {
        if (key === SAPS_CASE_KEY ? w.facts.sapsCaseNumber : w.facts.sapsStation) continue;
        const record: AnswerRecord = { value: null, status: 'not-yet', at, wamid: input.wamid };
        out.push({ kind: 'save-answer', key, record });
        w.answers[key] = record;
      }
      return { state: intro(c, w, { ...st, skipped: [...st.skipped, SAPS_CASE_KEY, SAPS_STATION_KEY] }, out), out };
    }
    if (input.kind === 'file') {
      // A photo of the SAPS slip, say: filed against the claim, and the question stands (not repeated bare).
      out.push({ kind: 'file', file: input.file }, { kind: 'ask', item: sapsAsk(w.facts), simpler: false, lead: SAVED_FILE });
      return { state: st, out };
    }
    if (caseNumber || station) {
      out.push({ kind: 'save-saps', caseNumber, station });
      w.facts = { ...w.facts, sapsCaseNumber: caseNumber ?? w.facts.sapsCaseNumber, sapsStation: station ?? w.facts.sapsStation };
      if (w.facts.sapsCaseNumber && w.facts.sapsStation) return { state: intro(c, w, st, out), out };
      const item = sapsAsk(w.facts);
      out.push({ kind: 'ask', item, simpler: false });
      return { state: { ...st, asking: item.key, misses: 0 }, out };
    }
    if (st.misses + 1 >= 2) return { state: intro(c, w, { ...st, skipped: [...st.skipped, SAPS_CASE_KEY, SAPS_STATION_KEY] }, out), out };
    out.push({ kind: 'ask', item: sapsAsk(w.facts), simpler: true });
    return { state: { ...st, misses: st.misses + 1 }, out };
  }

  if (st.batch) return { state: advanceBatch(c, w, st, input, out, at, { corrected, flagged, ownReading, noted }), out };

  const item = formItems(c.form, w.answers, w.facts, st.sapsRequired).find((i) => i.key === st.asking);
  if (!item || !applies(item, w.answers, w.facts)) {
    // The correction took away the question Tina was asking (no second car, so no second car's make): on to the next.
    if (corrected) out.push({ kind: 'text', text: ownReading ? NOTED_OTHERS : CORRECTED });
    if (input.kind === 'file') {
      // TTTFG-4830 (29 Oct 2026): the item Tina asked is no longer on the list (one now `onHand: false`, asked before
      // the form changed). The file still goes to the pipeline: as the form's evidence item Claude read it as, else the
      // one Tina asked, else against the claim.
      const ofForm = (key?: string) => c.form.questionList.find((q) => q.kind === 'evidence' && q.key === key);
      const target = ofForm(input.forItem) ?? ofForm(st.asking);
      out.push({ kind: 'file', file: input.file, itemKey: target?.key }, { kind: 'text', text: FILE_SAVED });
      if (target) w.evidence.push({ key: target.key });
    }
    return { state: proceed(c, w, { ...st, misses: 0 }, out), out };
  }

  // A conversation saved while Tina asked "Are those all of them?" (before 28 Oct 2026): what came is what they have.
  if (item.kind === 'evidence' && st.confirming === item.key && input.kind !== 'file') {
    out.push({ kind: 'received', item });
    return { state: proceed(c, w, { ...st, waiting: undefined, waitingFor: undefined }, out), out };
  }
  // TTTFG-4830: files were coming in for this item and the client wrote before the quiet spell was over: Tina answers
  // about the files now. "I don't have the back" passes over what's missing, as "not yet" does.
  if (item.kind === 'evidence' && st.waitingFor === 'files' && input.kind !== 'file') {
    st = { ...st, waiting: undefined, waitingFor: undefined };
    if (input.kind !== 'not-yet') return { state: filesIn(c, w, st, item, out), out };
  }

  if (input.kind === 'saps' && input.caseNumber) {
    // The case number the client didn't have earlier: saved, and the current item stands.
    out.push({ kind: 'save-saps', caseNumber: input.caseNumber.trim(), station: input.station?.trim() || undefined });
    out.push({ kind: 'ask', item, simpler: false, lead: SAVED_SAPS });
    return { state: st, out };
  }

  if (input.kind === 'file') {
    // TTTFG-5184: Claude reads the file as another open evidence item: filed and thanked as that item. Tina's question
    // stands; on an evidence item she just waits (asking again straight away would ask the same thing twice).
    // TTTFG-4830: while Tina asks for an evidence item, every file sent belongs to it (the front and the back, several
    // photos of the scene); she answers once they stop coming. Only a file the client named themself (a document's own
    // file name, "quote.pdf") can be another item: a camera photo's name is Tina's (image-<time>), so Claude's reading of
    // it is a guess from her question.
    const other = (item.kind === 'question' || clientNamed(input.file)) && input.forItem !== item.key
      ? namedEvidence(c, w, st.sapsRequired, input.forItem)
      : undefined;
    if (other) {
      out.push({ kind: 'file', file: input.file, itemKey: other.key });
      w.evidence.push({ key: other.key });
      const complete = evidenceIn(other, w.evidence);
      if (complete) out.push({ kind: 'received', item: other });
      // On a question Tina asks it again; on an evidence item she just waits (asking again would ask the same thing twice).
      if (item.kind === 'question') out.push({ kind: 'ask', item, simpler: false, lead: complete ? 'Back to my question:' : SAVED_FILE });
      else if (!complete) out.push({ kind: 'text', text: FILE_SAVED });
      return { state: st, out };
    }
    if (item.kind === 'evidence') {
      out.push({ kind: 'file', file: input.file, itemKey: item.key });
      w.evidence.push({ key: item.key });
      if (c.waitForMore) return { state: { ...st, waiting: input.wamid, waitingFor: 'files', misses: 0 }, out };
      return { state: filesIn(c, w, st, item, out), out };
    }
    // A file in the middle of the questions still goes to the pipeline against the claim; the question stands.
    out.push({ kind: 'file', file: input.file }, { kind: 'ask', item, simpler: false, lead: SAVED_FILE });
    return { state: st, out };
  }

  if (item.kind === 'question' && input.kind === 'value') {
    const value = accept(item, input.value);
    // TTTFG-4830: a phone number, email or ID number that doesn't look right is pointed out once. The same again is kept
    // as given, with the reason for the broker: a client who means it is never stuck on a question.
    const problem = value === undefined ? null : formatProblem(item, value);
    if (problem && !formatChecked(st).includes(item.key)) {
      out.push({ kind: 'text', text: problem });
      return { state: { ...st, formatChecked: item.key }, out };
    }
    if (value !== undefined) {
      const record: AnswerRecord = { value, status: 'answered', at, wamid: input.wamid, ...(problem ? { doubt: problem.replace(/ Could you.*$/, '') } : {}) };
      out.push({ kind: 'save-answer', key: item.key, record });
      w.answers[item.key] = record;
      // The answer may open questions the same message also answered ("yes, my aunt Arona" opens the passenger's name).
      applyOthers(c, w, st.sapsRequired, input.also, { at, wamid: input.wamid, source: 'same-message' }, out, st.asking);
      return { state: proceed(c, w, st, out), out };
    }
  }

  // "Not yet" passes over an evidence item or an optional question. TTTFG-4830 (still need): and over a question the
  // client can get (chased), which goes on their list for later rather than to the broker.
  if (input.kind === 'not-yet' && (item.kind === 'evidence' || !item.required || chased(item))) {
    // Kept on the claim, so a later conversation doesn't ask an optional item again, and asks a required one as "yet?".
    const record: AnswerRecord = { value: null, status: 'not-yet', at, wamid: input.wamid };
    out.push({ kind: 'save-answer', key: item.key, record });
    w.answers[item.key] = record;
    if (item.kind === 'question' && item.required) out.push({ kind: 'text', text: sendLater([item]) });
    return { state: proceed(c, w, { ...st, skipped: [...st.skipped, item.key] }, out), out };
  }

  // A required question is never left on a guess, but "I don't know" (the thief's name) isn't a miss either: asking
  // again would go in circles (TTTFG-4830). The broker confirms it with the client, and Tina says so.
  if (input.kind === 'not-yet' && item.kind === 'question') {
    const record: AnswerRecord = { value: null, status: 'broker-to-confirm', at, wamid: input.wamid };
    out.push({ kind: 'save-answer', key: item.key, record }, { kind: 'text', text: BROKER_WILL_CHECK });
    w.answers[item.key] = record;
    return { state: proceed(c, w, st, out), out };
  }

  // The message changed an earlier answer or answered other questions, but not this one: that isn't a miss. Say so and
  // ask it again as it was.
  if ((corrected || noted || flagged) && input.kind === 'unparsed') {
    out.push({ kind: 'ask', item, simpler: false, lead: corrected ? (ownReading ? NOTED_OTHERS : CORRECTED) : noted ? NOTED_OTHERS : undefined });
    return { state: st, out };
  }

  // A miss. Once: ask again in simpler words. Twice: the broker confirms it (a question) or it stays missing (evidence).
  if (st.misses + 1 < 2) {
    out.push({ kind: 'ask', item, simpler: true });
    return { state: { ...st, misses: st.misses + 1 }, out };
  }
  // TTTFG-4830 (still need): an item the client can get stays theirs: it goes on the list at the end.
  if (item.kind === 'evidence' || chased(item)) return { state: proceed(c, w, { ...st, skipped: [...st.skipped, item.key] }, out), out };
  const record: AnswerRecord = { value: null, status: 'broker-to-confirm', at, wamid: input.wamid };
  out.push({ kind: 'save-answer', key: item.key, record });
  w.answers[item.key] = record;
  return { state: proceed(c, w, st, out), out };
}

// ---------------------------------------------------------------------- TTTFG-4830: the client's own questions

/**
 * The client asked Tina something instead of answering (28 Oct 2026). A question about what she asked gets Claude's
 * short answer; anything else (cover, payment, advice) goes to the claim's owner as a Follow-up, and Tina says so. Then
 * she asks what she was asking, again: a question isn't a miss, and the state stays where it was.
 */
// ---------------------------------------------------------------------------------- TTTFG-5562: the guided form

export const GUIDED_LINK_LABEL = 'Open claim form';
/**
 * The link's message: the form and nothing else (the user, 9 Nov 2026). No claim reference, no notes and no offer to
 * answer on WhatsApp instead: the form opens with what the client needs to know. The user (12 Nov 2026): the form is the
 * only way to answer, so a client who can't open it, or asks to chat, gets a new link (formAgain), never the questions.
 */
export const guidedLinkText = (_first?: string, _minutes?: number) => 'Fill out the form below to submit your claim.';
export const FORM_OPEN = 'Your claim form is in the link I sent you. You can stop and come back to it with the same link.';
/** The user (12 Nov 2026): a client who asks to chat instead, or can't open the link. A new link follows in the same message. */
export const FORM_ONLY = "Claims are filled in on the form, so here's a new link to it.";
/** The link couldn't be made. Tina tries again on the client's next message, and the claim's owner hears of it. */
export const FORM_LINK_FAILED = "Sorry, I couldn't send your claim form just now. Please send me a message in a few minutes and I'll send it again.";

/** About how long the form takes: most answers are a tap, so about eight a minute. */
export function guidedMinutes(form: ClaimForm, claim: FollowOnClaim, sapsRequired: boolean): number {
  const facts = { ...claim.facts, claimType: claim.claimType };
  const n = formItems(form, claim.answers, facts, sapsRequired).filter((i) => i.kind === 'question' && applies(i, claim.answers, facts)).length;
  return Math.max(2, Math.min(15, Math.ceil(n / 8)));
}

/**
 * A message while the client has the link: a file goes on the claim, anything else gets a reminder of the link, or the
 * link itself when the last one couldn't be made (linkMissing). Never a question on WhatsApp (the user, 12 Nov 2026).
 */
function advanceForm(c: Ctx, w: Work, st: FollowOnState, input: ClientReply, out: Out[]): FollowOnState {
  if (input.kind === 'file') {
    const item = namedEvidence(c, w, st.sapsRequired, input.forItem);
    out.push({ kind: 'file', file: input.file, itemKey: item?.key }, { kind: 'text', text: FILE_SAVED });
    if (st.linkMissing) out.push({ kind: 'guided-link' });
    return st;
  }
  out.push(st.linkMissing ? { kind: 'guided-link' } : { kind: 'text', text: FORM_OPEN });
  return st;
}

/** The user (12 Nov 2026): the client asked to answer on WhatsApp, or can't open the link: a new link, never the questions. */
function formAgain(st: FollowOnState): Step {
  return { state: { ...st, phase: 'form', asking: '', misses: 0 }, out: [{ kind: 'guided-link', lead: FORM_ONLY }] };
}

/**
 * What the form said brings the SAPS step with it, now the client can't change it there: a yes to "Was it reported to the
 * police?", or (the user, 20 Nov 2026) a theft ("Stolen" on a household form, TTT 18 Nov), which the form's save marks on the
 * claim (riivo_sapsrequired). The conversation started before either was known, so its own flag can't be the only one read:
 * CLM-000508 went to evidence complete with the case number "not yet", and the morning reminder never asked for it.
 */
function policeFromForm(c: Ctx, w: Work, st: FollowOnState, out: Out[]): FollowOnState {
  if (st.sapsRequired) return st;
  const police = w.answers.saps?.value === true || c.claim.facts.saps === true;
  if (!police && !c.claim.sapsRequired && !sapsStepApplies(c.claim.claimType, c.form, false, false, w.answers)) return st;
  if (!c.claim.sapsRequired) out.push({ kind: 'saps-required' });
  return { ...st, sapsRequired: true };
}

/** The labels of what TTT holds, as the broker reads them in the Follow-up. */
const DETAIL_NAMES: Record<string, string> = {
  'crm:contact.fullname': 'full name', 'crm:contact.firstname': 'first name', 'crm:contact.lastname': 'surname', 'crm:contact.mobilephone': 'cellphone',
  'crm:contact.telephone1': 'other number', 'crm:contact.emailaddress1': 'email', 'crm:riivo_policy.riivo_policy_no': 'policy number', [ADDRESS_KEY]: 'home address',
};

/**
 * AC 6: the client submitted the form. Whatever is still missing is asked on WhatsApp, the form is filled and the signing
 * link goes out, by the same end as a chat-answered claim. The broker hears of any detail the client changed: Tina uses
 * the new value on the form and never changes the CRM herself.
 */
function formDone(c: Ctx, st: FollowOnState): Step {
  if (formSubmitted(c.claim)) return topUpDone(c, st);
  const w = work(c.claim);
  const out: Out[] = [];
  const changed = Object.entries(DETAIL_NAMES).flatMap(([key, name]) => {
    const a = w.answers[key];
    return a?.status === 'answered' && a.source === 'form' && typeof a.value === 'string' ? [`${name}: ${a.value}`] : [];
  });
  if (changed.length) {
    out.push({
      kind: 'follow-up',
      detail: `The client changed details on the claim form for ${c.claim.reference}. ${changed.join('; ')}. The new values are on the form. Please update the CRM, and check the policy still fits.`,
    });
  }
  st = policeFromForm(c, w, st, out);
  return { state: formEnd(c, w, st, out), out };
}

/**
 * The user (9 Nov 2026): "when the form is submitted, that's it; it's done". The form is filled and signed (with the
 * signature from the form, or with a link when that can't be used), the client gets one thank-you, and the broker's
 * Follow-up says what the form left blank and the insurer's reporting date.
 *
 * The user (16 Nov 2026): nothing on the form blocks signing, so the client may submit with a required item still to
 * come (the SAPS case number, a required file). It is theirs to send: the claim goes to Awaiting client docs, Tina lists
 * it after the thank-you, and the morning reminder keeps asking until it's in (reminder.ts). A quote or an invoice is never
 * on that list: TTT gets those (forTtt), and the broker is told.
 */
function formEnd(c: Ctx, w: Work, st: FollowOnState, out: Out[]): FollowOnState | null {
  workedOut(c, w, st, out);
  const missing = missingItems(c.form, w.answers, w.evidence, { facts: w.facts, sapsRequired: st.sapsRequired });
  const ttt = forTtt(c.form, w);
  if (!missing.length) out.push({ kind: 'evidence-complete', ...(ttt.length ? { forTtt: ttt } : {}) });
  else if (BEFORE_EVIDENCE.includes(c.claim.status)) out.push({ kind: 'status', status: 'Awaiting client docs' });
  const deadline = reportingDate(c);
  const ready = (signature: SignatureStatus) => readyToRegister(c.claim, missing, signature, ttt, { form: true, deadline });
  // The signing step first, so the thank-you knows whether a link went after all.
  out.push(
    { kind: 'request-signature', ...(missing.length ? { stillToCome: true } : {}) },
    { kind: 'closing', form: true },
    ...(missing.length ? [{ kind: 'still-missing' as const, items: missing, lead: '' }] : []),
    // The user (13 Nov 2026): signed on the form, the pack's Review item says it all (registerNotes), so no Follow-up.
    { kind: 'follow-up', detail: ready('Link sent'), withoutLink: ready('Not sent'), signed: null, template: READY_TO_REGISTER },
  );
  return missing.length ? stillNeedState(c, { ...st, signingRequested: true }, missing) : null;
}

/**
 * The user (18 Nov 2026): the client sent the missing-items form (guided.ts topUp). What they added is on the claim already:
 * the files are in the document pipeline (a pack the broker hasn't sent takes them in, claimpack.ts addLateDocuments), the
 * answers and the SAPS step's values are saved. Nothing is signed again. Then, as for an answer on WhatsApp after the end:
 * - everything is in: evidence complete, Tina says so, and the broker's all-in Follow-up names the answers that came in;
 * - something is still to come: Tina thanks the client and lists the rest (with the form's link again), and the broker gets
 *   the answers that came in, to add to the claim with the insurer. A file needs no Follow-up: the pack takes it.
 * The list Tina sent is the conversation's (phase `still-need`, its `skipped`). Without it (the conversation moved on, so
 * the state was rebuilt) the broker is asked to look at the claim instead.
 */
function topUpDone(c: Ctx, st0: FollowOnState): Step {
  const w = work(c.claim);
  const out: Out[] = [];
  // The user (20 Nov 2026): a theft said on the form, as at the first submit (policeFromForm).
  const st = policeFromForm(c, w, st0, out);
  const missing = missingItems(c.form, w.answers, w.evidence, { facts: w.facts, sapsRequired: st.sapsRequired });
  const listed = st.phase === 'still-need' ? st.skipped : [];
  const open = new Set(missing.map((i) => i.key));
  const late = cameIn(c, w, st.sapsRequired, listed.filter((k) => !open.has(k)));
  const checkClaim = !listed.length
    ? [{ kind: 'follow-up' as const, detail: `Claim ${c.claim.reference}: the client added to the claim on the form Tina sent for what was still missing. Please check the claim and add anything new to the claim with the insurer.` }]
    : [];
  if (!missing.length) {
    const ttt = forTtt(c.form, w);
    out.push(
      { kind: 'evidence-complete', ...(ttt.length ? { forTtt: ttt } : {}) },
      // The user (20 Nov 2026): the agent thanks the client (missingitems.ts), with the approved template.
      ...(c.agentThanks ? [] : [{ kind: 'text' as const, text: EVERYTHING_IN }]),
      ...(listed.length ? [{ kind: 'follow-up' as const, detail: allInDetail(c.claim, late) }] : checkClaim),
    );
    return { state: null, out };
  }
  // The user (20 Nov 2026): with the agent's thanks, nothing more now: the next morning reminder lists what is left.
  if (!c.agentThanks) out.push({ kind: 'still-missing', items: missing, lead: FILE_SAVED });
  if (late.length) out.push({ kind: 'follow-up', detail: lateDetail(c.claim, late) });
  out.push(...checkClaim);
  return { state: stillNeedState(c, { ...st, signingRequested: true }, missing), out };
}

/** The listed questions (the SAPS step's two included) that now have a value, as lateAnswers names them for the broker. */
function cameIn(c: Ctx, w: Work, sapsRequired: boolean, keys: readonly string[]): string[] {
  const items = formItems(c.form, w.answers, w.facts, sapsRequired);
  return keys.flatMap((key) => {
    const item = items.find((i) => i.key === key) ?? SAPS_ITEMS.find((i) => i.key === key);
    if (!item || item.kind !== 'question') return [];
    const value = key === SAPS_CASE_KEY ? w.facts.sapsCaseNumber : key === SAPS_STATION_KEY ? w.facts.sapsStation
      : w.answers[key]?.status === 'answered' ? w.answers[key].value ?? undefined : undefined;
    return value === undefined || value === '' ? [] : [`${itemName(item)} (${heardValue(item, value)})`];
  });
}

/** The insurer's reporting date for the broker, when it's near or passed (as the deadline note said to the client). */
function reportingDate(c: Ctx): string | undefined {
  if (!c.claim.facts.incidentAt) return undefined;
  const d = notificationDeadline(c.claim.facts.incidentAt, c.form.notificationPeriodDays, c.now, c.warningDays);
  if (!d) return undefined;
  return `${c.claim.insurer} asks for claims to be reported within ${c.form.notificationPeriodDays} days of the incident: `
    + `${d.variant === 'upcoming' ? 'by' : 'that date was'} ${longDate(d.deadline)}.`;
}

function answerQuestion(c: Ctx, w: Work, st: FollowOnState, input: Extract<ClientReply, { kind: 'question' }>, out: Out[], at: string): FollowOnState | null {
  if (input.help) out.push({ kind: 'text', text: input.help });
  else {
    out.push({ kind: 'follow-up', detail: clientQuestionDetail(input.question) });
    out.push({ kind: 'text', text: toBrokerText() });
  }
  if (st.phase === 'saps') {
    out.push({ kind: 'ask', item: sapsAsk(w.facts), simpler: false, lead: BACK.one });
    return st;
  }
  if (st.phase === 'address') {
    const item = addressItem(c.claim, st.asking);
    if (item) out.push({ kind: 'ask', item, simpler: false, lead: BACK.one });
    return st;
  }
  // The list went out a moment ago; the answer is all the client asked for (28 Oct 2026: "What happens next?" got the
  // list again).
  if (st.phase === 'still-need') return st;
  if (st.batch) return relist(c, w, st, out, BACK, at, input.wamid);
  const item = formItems(c.form, w.answers, w.facts, st.sapsRequired).find((i) => i.key === st.asking);
  if (!item) return st;
  out.push({ kind: 'ask', item, simpler: false, lead: BACK.one });
  return st;
}

// ------------------------------------------------------------------------------------ TTTFG-4830: voice notes

/** A saved value as the client reads it back: yes or no, a date in words ("12 October 2026"), otherwise as saved. */
export function heardValue(item: QuestionItem | undefined, v: string | number | boolean): string {
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return String(v);
  if (item?.answerType === 'date' && /^\d{4}-\d{2}(-\d{2})?$/.test(v)) {
    const month = v.length === 7;
    return new Date(`${month ? `${v}-01` : v}T00:00:00Z`)
      .toLocaleDateString('en-GB', { timeZone: 'UTC', ...(month ? {} : { day: 'numeric' }), month: 'long', year: 'numeric' });
  }
  return v;
}

/**
 * What Tina saved from a voice note, as she says it back: one line each, the question in bold and the answer after it
 * (TTTFG-4830, 28 Oct 2026), so the client can check each answer at a glance. Answers to the batch Tina asked (the list
 * the client just answered) keep its numbers; the others follow. Null when nothing was saved (only "don't know", or
 * nothing understood).
 */
export function heardText(entries: ReadonlyArray<{ item?: QuestionItem; key: string; value: string | number | boolean }>, st: FollowOnState): string | null {
  if (!entries.length) return null;
  const batch = st.phase === 'items' ? st.batch ?? [] : [];
  const at = (key: string) => (batch.includes(key) ? batch.indexOf(key) : batch.length);
  const lines = [...entries].sort((a, b) => at(a.key) - at(b.key)).map((e) => {
    // The question in Tina's words when it is one ("What make is the car?"), otherwise its name ("Your home address:").
    const asked = e.item?.prompt.split(/(?<=[.?!])\s/)[0].trim();
    const label = asked?.endsWith('?') ? asked : `${e.item ? capital(itemName(e.item)) : e.key}:`;
    const line = `*${label}* ${heardValue(e.item, e.value)}`;
    return batch.includes(e.key) ? `${batch.indexOf(e.key) + 1}. ${line}` : line;
  });
  return [HEARD.lead, lines.join('\n'), HEARD.end].join('\n\n');
}

/** Out items Tina says to the client (the others are writes). */
const SAYS = new Set<Out['kind']>(['saps-instruction', 'ask', 'ask-batch', 'text', 'template', 'received', 'closing', 'still-missing']);

/**
 * TTTFG-4830 (voice notes): the step for a voice note, with what it saved said back before anything else Tina says, so
 * a misheard registration or date is caught by the client rather than the insurer.
 */
function withHeard(c: Ctx, st: FollowOnState, wamid: string, step: Step): Step {
  const w = work(c.claim);
  const answers = { ...w.answers };
  for (const o of step.out) if (o.kind === 'save-answer') answers[o.key] = o.record;
  const list = formItems(c.form, answers, w.facts, st.sapsRequired);
  const entries: Array<{ item?: QuestionItem; key: string; value: string | number | boolean }> = [];
  for (const o of step.out) {
    if (o.kind === 'save-answer' && o.record.status === 'answered' && o.record.value !== null && o.record.wamid === wamid) {
      entries.push({ item: list.find((i) => i.key === o.key) ?? addressItem(c.claim, o.key), key: o.key, value: o.record.value });
    } else if (o.kind === 'save-saps') {
      if (o.caseNumber) entries.push({ item: SAPS_ITEMS.find((i) => i.key === SAPS_CASE_KEY), key: SAPS_CASE_KEY, value: o.caseNumber });
      if (o.station) entries.push({ item: SAPS_ITEMS.find((i) => i.key === SAPS_STATION_KEY), key: SAPS_STATION_KEY, value: o.station });
    }
  }
  // A key written twice says what was saved last (TTTFG-4830, 29 Oct 2026: the batch's "no other item" that addEntries
  // turned into a yes), in the place of its first write.
  const text = heardText([...new Map(entries.map((e) => [e.key, e])).values()], st);
  if (!text) return step;
  const first = step.out.findIndex((o) => SAYS.has(o.kind));
  const out = [...step.out];
  out.splice(first < 0 ? out.length : first, 0, { kind: 'text', text });
  return { ...step, out };
}

// -------------------------------------------------------------------------------- TTTFG-4830: questions in batches

/** The questions whose answers Tina said didn't look right (FollowOnState.formatChecked). */
const formatChecked = (st: FollowOnState): string[] => (Array.isArray(st.formatChecked) ? st.formatChecked : st.formatChecked ? [st.formatChecked] : []);

/** The batch's questions still open: unanswered and applying, or waiting on a yes or a no still open in the batch. */
function openBatch(c: Ctx, w: Work, st: FollowOnState): QuestionItem[] {
  const list = formItems(c.form, w.answers, w.facts, st.sapsRequired);
  const open: QuestionItem[] = [];
  for (const key of st.batch ?? []) {
    const item = list.find((i) => i.key === key);
    const a = w.answers[key];
    if (!item || item.kind !== 'question' || st.skipped.includes(key) || (a && a.status !== 'not-yet')) continue;
    if (applies(item, w.answers, w.facts) || (item.onlyIf && open.some((o) => o.key === item.onlyIf!.key))) open.push(item);
  }
  return open;
}

/**
 * How Tina leads into the batch's open questions when she lists them again (`many`), or the one left (`one`; absent: the
 * question alone, in simpler words when `simpler`). `count`: the listing counts as asking them again.
 */
interface Relist { many: string; one?: string; simpler?: boolean; count: boolean }
const BACK: Relist = { many: 'Back to my questions:', one: 'Back to my question:', count: false };

/**
 * One reply to a batch. Its answers are saved, each checked against its own question as for one question; "don't
 * know" goes to the broker (a required question) or is "not yet" (an optional one); a file or a SAPS case number is
 * filed as in the middle of one question. Then:
 * - nothing open: the next batch, after "Thanks.";
 * - the message moved things on (or Tina was already waiting) and the host can wait (waitForMore): Tina says nothing
 *   more until the client goes quiet;
 * - otherwise what's still open is listed again (relist): "Thanks. I still need these:" after some answers, "Sorry, I
 *   didn't quite get that." after none, "Back to my questions:" after a file or a correction (not counted).
 */
function advanceBatch(
  c: Ctx, w: Work, st: FollowOnState, input: ClientReply, out: Out[], at: string,
  side: { corrected: number; flagged: number; ownReading: boolean; noted: number },
): FollowOnState | null {
  const batch = st.batch ?? [];
  const list = () => formItems(c.form, w.answers, w.facts, st.sapsRequired);
  const save = (key: string, record: AnswerRecord) => {
    out.push({ kind: 'save-answer', key, record });
    w.answers[key] = record;
  };
  let answered = false;
  let back: Relist | undefined;
  if (side.corrected) {
    out.push({ kind: 'text', text: side.ownReading ? NOTED_OTHERS : CORRECTED });
    back = BACK;
  } else if (side.flagged) back = BACK;
  else if (side.noted) back = { ...BACK, many: `${NOTED_OTHERS} ${BACK.many}`, one: `${NOTED_OTHERS} ${BACK.one}` };

  if (input.kind === 'file') {
    // Filed against the claim, as the evidence item Claude read it as when that one is still missing.
    const item = namedEvidence(c, w, st.sapsRequired, input.forItem);
    out.push({ kind: 'file', file: input.file, itemKey: item?.key });
    if (item) w.evidence.push({ key: item.key });
    if (item && evidenceIn(item, w.evidence)) {
      out.push({ kind: 'received', item });
      back = BACK;
    } else back = { many: plural(SAVED_FILE), one: SAVED_FILE, count: false };
  } else if (input.kind === 'saps' && input.caseNumber) {
    out.push({ kind: 'save-saps', caseNumber: input.caseNumber.trim(), station: input.station?.trim() || undefined });
    back = { many: plural(SAVED_SAPS), one: SAVED_SAPS, count: false };
  } else if (input.kind === 'batch') {
    const checked = new Set(formatChecked(st));
    // An answer can open another question of the batch (a "no" to "Is the car registered in your name?" opens whose
    // name it is), so go round until nothing more fits.
    const given = new Map(input.answers.filter((a) => batch.includes(a.key)).map((a) => [a.key, a.value] as const));
    for (let pass = 0, more = true; more && pass < batch.length; pass++) {
      more = false;
      for (const [key, v] of given) {
        const item = list().find((i) => i.key === key);
        if (!item || item.kind !== 'question' || !applies(item, w.answers, w.facts)) continue;
        given.delete(key);
        more = true;
        const prev = w.answers[key];
        const value = prev && prev.status !== 'not-yet' ? undefined : accept(item, v);
        if (value === undefined) continue;
        answered = true;
        // A phone number, email or ID number that doesn't look right is pointed out once, by its number; the same
        // again is kept as given, with the reason for the broker.
        const problem = formatProblem(item, value);
        if (problem && !checked.has(key)) {
          out.push({ kind: 'text', text: `About number ${batch.indexOf(key) + 1}: ${problem}` });
          checked.add(key);
          continue;
        }
        save(key, { value, status: 'answered', at, wamid: input.wamid, ...(problem ? { doubt: problem.replace(/ Could you.*$/, '') } : {}) });
      }
    }
    if (checked.size) st = { ...st, formatChecked: [...checked] };
    let broker = false;
    const later: QuestionItem[] = [];
    for (const key of input.dontKnow) {
      const item = list().find((i) => i.key === key);
      const prev = w.answers[key];
      if (!batch.includes(key) || item?.kind !== 'question' || !applies(item, w.answers, w.facts) || (prev && prev.status !== 'not-yet')) continue;
      answered = true;
      if (item.required && !chased(item)) {
        // "I don't know" isn't a miss: the broker confirms it with the client, as for one question.
        save(key, { value: null, status: 'broker-to-confirm', at, wamid: input.wamid });
        broker = true;
      } else {
        // An optional question, or (TTTFG-4830, still need) one the client can get: theirs, for later.
        save(key, { value: null, status: 'not-yet', at, wamid: input.wamid });
        st = { ...st, skipped: [...st.skipped, key] };
        if (item.required) later.push(item);
      }
    }
    if (later.length) out.push({ kind: 'text', text: broker ? `${sendLater(later)} ${BROKER_THE_OTHERS}` : sendLater(later) });
    else if (broker) out.push({ kind: 'text', text: BROKER_WILL_CHECK });
    // A voice note's entries are said back with the rest of it (withHeard).
    if (input.entries?.length && addEntries(c, w, st, input.entries, { at, wamid: input.wamid }, out, !input.spoken)) answered = true;
  }

  if (!openBatch(c, w, st).length) return proceed(c, w, st, out, 'Thanks.');
  if (c.waitForMore && (answered || back || st.waiting)) {
    // A file or a case number is acknowledged now; answers are thanked when Tina next writes.
    if (input.kind === 'file' && !out.some((o) => o.kind === 'received')) out.push({ kind: 'text', text: FILE_SAVED });
    if (input.kind === 'saps' && input.caseNumber) out.push({ kind: 'text', text: SAVED_SAPS.replace(/ Back to.*$/, '') });
    return { ...st, waiting: input.wamid };
  }
  if (answered) return relist(c, w, st, out, { ...STILL_NEED, count: true }, at, input.wamid);
  return relist(c, w, st, out, back ?? { many: SORRY_BATCH, simpler: true, count: true }, at, input.wamid);
}

/**
 * TTTFG-4830 (28 Oct 2026, TTT's feedback: "the values are not separated on the claim form"): the items after the
 * first that one reply gave, each saved as its own entry of the group (entry 2, 3, …), so each keeps its own amount. The
 * "is there another?" answer before each one becomes yes, and the client's answer to it (no other item) moves to the
 * last one they gave. An entry past the form's rows is left out. `readBack` (29 Oct 2026, "and read the list back"):
 * the entries are said back, each with its amount (entriesText). Returns whether anything was saved.
 */
function addEntries(
  c: Ctx, w: Work, st: FollowOnState, entries: readonly OtherAnswer[], rec: { at: string; wamid: string }, out: Out[], readBack: boolean,
): boolean {
  const byEntry = new Map<number, OtherAnswer[]>();
  for (const e of entries) {
    const n = Number(/\.(\d+)$/.exec(e.key)?.[1]);
    if (n > 1) byEntry.set(n, [...(byEntry.get(n) ?? []), e]);
  }
  const base = (key: string) => key.replace(/\.\d+$/, '');
  const group = c.form.questionList.find((q) => q.key === base(entries[0]?.key ?? ''))?.group;
  const g = group ? c.form.questionGroups.find((x) => x.key === group) : undefined;
  if (!g) return false;
  const save = (key: string, value: string | number | boolean) => {
    const record: AnswerRecord = { value, status: 'answered', at: rec.at, wamid: rec.wamid, source: 'same-message' };
    out.push({ kind: 'save-answer', key, record });
    w.answers[key] = record;
  };
  let saved = false;
  let last = 0;
  let said: AnswerRecord | undefined;
  for (const n of [...byEntry.keys()].sort((a, b) => a - b)) {
    if (n > g.max) break;
    const before = moreKey(g.key, n - 1);
    // Only the entry right after one the client is on: a gap (entry 3 with no entry 2) is never filled.
    const after = last ? n - 1 === last : formItems(c.form, w.answers, w.facts, st.sapsRequired).some((i) => i.group === g.key && i.key.endsWith(`.${n - 1}`) && !i.key.includes('.more.'));
    if (!after) break;
    const prev = w.answers[before];
    if (!last && prev?.status === 'answered' && prev.value === false) said = prev;
    save(before, true);
    const list = formItems(c.form, w.answers, w.facts, st.sapsRequired);
    for (const e of byEntry.get(n)!) {
      const item = list.find((i) => i.key === e.key);
      const a = w.answers[e.key];
      if (!item || item.kind !== 'question' || !applies(item, w.answers, w.facts) || (a && a.status !== 'not-yet')) continue;
      const value = accept(item, e.value);
      if (value !== undefined && !formatProblem(item, value)) save(e.key, value);
    }
    saved = true;
    last = n;
  }
  if (said && last && last < g.max) save(moreKey(g.key, last), false);
  if (saved && readBack) out.push({ kind: 'text', text: entriesText(c.form, w.answers, g.key, last) });
  return saved;
}

/** TTTFG-4830 (C6): in front of the entries one reply gave, said back. */
export const EACH_NOTED = "I've noted each one separately:";

/**
 * TTTFG-4830 (C6, 29 Oct 2026): a group's entries 1 to `last` as Tina reads them back, one line each with what the claim
 * holds for it, in the group's order ("1. Samsung S20, R20 000"). An amount the form takes in rand (the field map's
 * currency boxes) reads as one.
 */
export function entriesText(form: ClaimForm, answers: ClaimAnswers, group: string, last: number): string {
  const members = form.questionList.filter((q) => q.group === group);
  const rand = new Set(form.fieldMap.flatMap((e) => (e.format === 'currency' ? [/^answer:(.+?)(\.\d+)?$/.exec(e.source)?.[1]] : [])));
  const shown = (q: QuestionItem, v: string | number | boolean) => {
    if (typeof v !== 'number' || !rand.has(q.key)) return heardValue(q, v);
    const [whole, cents] = String(v).split('.');
    return `R${whole.replace(/\B(?=(\d{3})+$)/g, ' ')}${cents ? `.${cents}` : ''}`;
  };
  const lines: string[] = [];
  for (let n = 1; n <= last; n++) {
    const values = members.flatMap((q) => {
      const a = answers[`${q.key}.${n}`];
      return a?.status === 'answered' && a.value !== null ? [shown(q, a.value)] : [];
    });
    if (values.length) lines.push(`${n}. ${values.join(', ')}`);
  }
  return [EACH_NOTED, ...lines].join('\n');
}

/**
 * What's still open in the batch, listed again after `lead` and numbered from 1. When the listing counts, a question
 * listed again before and still open goes to the broker, as after two misses on one question (a question waiting on its
 * yes or no isn't counted). One question left is asked on its own, as before; none, and Tina moves on.
 */
function relist(c: Ctx, w: Work, st: FollowOnState, out: Out[], lead: Relist, at: string, wamid: string): FollowOnState | null {
  const relisted = { ...(st.relisted ?? {}) };
  if (lead.count) {
    const later: string[] = [];
    for (const item of openBatch(c, w, st)) {
      if (!applies(item, w.answers, w.facts)) continue;
      if (!relisted[item.key]) {
        relisted[item.key] = 1;
        continue;
      }
      // TTTFG-4830 (still need): one the client can get stays theirs (on the list at the end), not the broker's.
      const record: AnswerRecord = { value: null, status: chased(item) ? 'not-yet' : 'broker-to-confirm', at, wamid };
      out.push({ kind: 'save-answer', key: item.key, record });
      w.answers[item.key] = record;
      if (record.status === 'not-yet') later.push(item.key);
    }
    if (later.length) st = { ...st, skipped: [...st.skipped, ...later] };
  }
  const open = openBatch(c, w, st);
  if (!open.length) return proceed(c, w, st, out);
  const base = { ...moveOn(st), phase: 'items' as const, asking: open[0].key };
  if (open.length === 1) {
    out.push({ kind: 'ask', item: open[0], simpler: !lead.one && !!lead.simpler, lead: lead.one });
    return { ...base, misses: relisted[open[0].key] ?? 0 };
  }
  out.push({ kind: 'ask-batch', items: open, lead: lead.many });
  return { ...base, batch: open.map((i) => i.key), misses: 0, relisted };
}

/** The host's nudge: when Tina is still waiting on that message, what's open is listed again. */
/** TTTFG-4830: a file whose name the client gave (a document), not one Tina's host named (image-<time>.jpeg). */
export const clientNamed = (file: ClientFile) => !/^(image|document|video|audio)-\d+(\.\w+)?$/i.test(file.fileName);

/**
 * TTTFG-4830: Tina's one answer about the files the client sent for the evidence item she asked, once they stop coming:
 * thanked, and on to the next item. 28 Oct 2026 (TTT's feedback): she no longer asks "Are those all of them?" or for the
 * back of a licence; what the client sends is what they have, and the broker follows up on anything missing.
 */
function filesIn(c: Ctx, w: Work, st: FollowOnState, item: QuestionItem, out: Out[]): FollowOnState | null {
  out.push({ kind: 'received', item });
  return proceed(c, w, st, out);
}

function nudged(c: Ctx, st: FollowOnState, wamid: string): Step {
  if (st.waiting !== wamid) return { state: st, out: [] };
  if (st.phase === 'still-need') return stillNeedNudged(c, st);
  if (st.waitingFor === 'optional') return optionalQuiet(c, st);
  if (st.waitingFor === 'files') {
    // TTTFG-4830: the files for the evidence item have stopped coming: one answer about all of them.
    const w = work(c.claim);
    const item = formItems(c.form, w.answers, w.facts, st.sapsRequired).find((i) => i.key === st.asking && i.kind === 'evidence');
    const s = { ...st, waiting: undefined, waitingFor: undefined };
    if (!item) return { state: s, out: [] };
    const out: Out[] = [];
    return { state: filesIn(c, w, s, item, out), out };
  }
  if (!st.batch) return { state: st, out: [] };
  const out: Out[] = [];
  return { state: relist(c, work(c.claim), st, out, { ...STILL_NEED, count: true }, c.now.toISOString(), wamid), out };
}

// ------------------------------------------------------------- TTTFG-4830: what the client still has to send

/**
 * A message while Tina is on the list of what the client still has to send (phase `still-need`). It may bring any of
 * it: answers to the listed questions (saved before this, as `also`), the SAPS case number or station, a file. Then:
 * - something new to ask (a correction opened a question), or nothing left (evidence complete): on as after any answer;
 * - something came in and the host can wait (waitForMore): a file is thanked now, and the list goes out again after the
 *   quiet spell, because a client often sends several photos in a row;
 * - otherwise the list again, after "Thanks." when something came in. "Not yet" lists nothing.
 */
function advanceStillNeed(
  c: Ctx, w: Work, st: FollowOnState, input: ClientReply, out: Out[],
  side: { corrected: number; flagged: number; ownReading: boolean; noted: number },
): FollowOnState | null {
  let got = side.noted > 0 || side.corrected > 0;
  let filed = false;
  if (side.corrected) out.push({ kind: 'text', text: side.ownReading ? NOTED_OTHERS : CORRECTED });
  const caseNumber = input.kind === 'saps' ? input.caseNumber?.trim() || undefined : undefined;
  const station = input.kind === 'saps' ? input.station?.trim() || undefined : undefined;
  if (caseNumber || station) {
    out.push({ kind: 'save-saps', caseNumber, station });
    w.facts = { ...w.facts, sapsCaseNumber: caseNumber ?? w.facts.sapsCaseNumber, sapsStation: station ?? w.facts.sapsStation };
    got = true;
  } else if (input.kind === 'file') {
    // As the evidence item Claude read it as, else the only one missing, else against the claim for the pipeline to sort.
    const open = formItems(c.form, w.answers, w.facts, st.sapsRequired)
      .filter((i) => i.kind === 'evidence' && applies(i, w.answers, w.facts) && !evidenceIn(i, w.evidence));
    const item = namedEvidence(c, w, st.sapsRequired, input.forItem) ?? (open.length === 1 ? open[0] : undefined);
    out.push({ kind: 'file', file: input.file, itemKey: item?.key });
    if (item) w.evidence.push({ key: item.key });
    if (item && evidenceIn(item, w.evidence)) out.push({ kind: 'received', item });
    else out.push({ kind: 'text', text: FILE_SAVED });
    got = filed = true;
  } else if (input.kind === 'not-yet' && !got) {
    out.push({ kind: 'text', text: WHEN_YOU_HAVE_THEM });
    return { ...st, waiting: undefined };
  }
  // A new value that doesn't look right was pointed out (formats.ts): Tina waits for it again.
  if (!got && side.flagged) return { ...st, waiting: undefined };

  const thanks = got && !filed ? 'Thanks.' : undefined;
  const next = nextItem(c.form, w.answers, w.evidence, { facts: w.facts, sapsRequired: st.sapsRequired, skip: [...st.skipped, SAPS_CASE_KEY, SAPS_STATION_KEY] });
  const missing = missingItems(c.form, w.answers, w.evidence, { facts: w.facts, sapsRequired: st.sapsRequired });
  if (next || !missing.length) return proceed(c, w, { ...st, waiting: undefined }, out, thanks, thanks ?? '');
  if (got && c.waitForMore) return { ...st, waiting: input.wamid };
  out.push({ kind: 'still-missing', items: missing, lead: thanks ?? '' });
  return stillNeedState(c, st, missing);
}

/**
 * TTTFG-5196: the client went quiet on an optional item (proceed's `waitingFor: 'optional'`). The optional items left are
 * kept as "not yet", as if the client had said so to each (a later conversation doesn't ask them), Tina says they can
 * still send the one she asked, and the claim ends as after the last item: evidence complete (or, TTTFG-4830, what's
 * still to come), the closing line, the signing link. Something required not asked yet is asked instead.
 */
function optionalQuiet(c: Ctx, st: FollowOnState): Step {
  const w = work(c.claim);
  const out: Out[] = [];
  const at = c.now.toISOString();
  const asked = formItems(c.form, w.answers, w.facts, st.sapsRequired).find((i) => i.key === st.asking);
  const skipped = [...st.skipped];
  const opts = () => ({ facts: w.facts, sapsRequired: st.sapsRequired, skip: [...skipped, SAPS_CASE_KEY, SAPS_STATION_KEY] });
  for (let i = nextItem(c.form, w.answers, w.evidence, opts()); i && !i.required; i = nextItem(c.form, w.answers, w.evidence, opts())) {
    const record: AnswerRecord = { value: null, status: 'not-yet', at, wamid: st.waiting ?? `quiet:${at}` };
    out.push({ kind: 'save-answer', key: i.key, record });
    w.answers[i.key] = record;
    skipped.push(i.key);
  }
  if (asked) out.push({ kind: 'text', text: sendItLater(asked) });
  return { state: proceed(c, w, { ...st, waiting: undefined, waitingFor: undefined, skipped }, out), out };
}

/** TTTFG-5196: what Tina says when she ends the claim without an optional item the client went quiet on. */
export const sendItLater = (item: QuestionItem) => `If you find ${itemName(item)} later, you can still send it here.`;

/** The host's nudge after a quiet spell on the list: what's still needed, listed again (or the end, if nothing is). */
function stillNeedNudged(c: Ctx, st: FollowOnState): Step {
  const w = work(c.claim);
  const out: Out[] = [];
  return { state: proceed(c, w, { ...st, waiting: undefined }, out, undefined, 'Thanks.'), out };
}

// ------------------------------------------------------------------------------------------------------- the texts

const HINT: Partial<Record<QuestionItem['answerType'], string>> = {
  'yes/no': ' Please just answer yes or no.',
  date: ' For example: 3 November 2026.',
  number: ' Please reply with a number.',
  photo: ' You can send it here as a photo.',
  document: ' You can send it here as a photo or a PDF.',
  video: ' You can send it here as a video.',
};

/**
 * An evidence item's prompt as a request. The go-live configs (TTTFG-5172) describe the item ("A copy of the car's
 * registration papers (NaTIS document).", "If the car was found damaged: a damage report from the panelbeater."), so
 * Tina puts "Please send me" in front, keeping the config's words. A prompt that already asks is left alone.
 */
export function evidenceRequest(item: QuestionItem): string {
  const p = item.prompt.trim();
  if (/^(please|can you|could you|send|upload|share|attach)\b/i.test(p)) return p;
  const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
  const cond = /^(If [^:]+):\s*(.+)$/s.exec(p);
  return cond ? `${cond[1]}, please send me ${lower(cond[2])}` : `Please send me ${lower(p)}`;
}

/**
 * The default wording: the question list's plain-language prompt (an evidence item's as a request; an optional one
 * says the client can tell Tina they don't have it). A second try adds how to answer.
 */
export function askText(item: QuestionItem, simpler: boolean, again = false): string {
  // TTTFG-5184: asked again only because the client said "not yet" last time; never the same words twice.
  if (again && !simpler) {
    if (item.key === SAPS_CASE_KEY) return 'Do you have the SAPS case number yet? If so, please send it with the name of the police station you reported it at.';
    if (item.kind === 'evidence' || chased(item)) return `Have you got ${itemName(item)} yet? If so, please send it here.`;
  }
  const prompt = item.kind === 'evidence'
    ? `${evidenceRequest(item)}${item.required || /if you have/i.test(item.prompt) ? '' : " If you don't have this, just say so."}`
    : item.prompt;
  if (!simpler) return prompt;
  // A choice question's choices are its taps (itemChoices), so they aren't listed in the text; more than a list holds
  // still are, as before.
  const many = item.answerType === 'choice' && (item.choices?.length ?? 0) > MAX_CHOICES;
  const choices = many ? `\n${item.choices!.map((c, i) => `${i + 1}. ${c}`).join('\n')}` : '';
  return `Sorry, I didn't quite get that. ${prompt}${item.answerType === 'choice' ? '' : HINT[item.answerType] ?? ''}${choices}`;
}

/** TTTFG-4830: the most choices one question offers to tap (a WhatsApp list holds ten). More are typed, as before. */
export const MAX_CHOICES = 10;

/**
 * TTTFG-4830 (28 Oct 2026): what the client can tap to answer one question: Yes or No, a choice question's choices, or
 * for a file Tina asks for, that they don't have it. Nothing for an answer in their own words.
 */
export function itemChoices(item: QuestionItem, again = false): Choice[] | undefined {
  if (item.kind === 'evidence') return [{ title: again ? 'Not yet' : item.required ? "I don't have it yet" : "I don't have it" }];
  if (item.answerType === 'yes/no') return YES_NO;
  if (item.answerType === 'choice' && item.choices?.length && item.choices.length <= MAX_CHOICES) return item.choices.map((c) => ({ title: c }));
  return undefined;
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

/**
 * TTTFG-4830: what a batch is about, as "A few questions about …" ends: its first question's section, and for a later
 * entry of a repeating group, which one ("the passenger (the second one)").
 */
export function batchTopic(items: readonly QuestionItem[]): string {
  const first = items[0];
  const section = first?.section ?? 'your claim';
  const n = first?.group ? Number(/\.(\d+)$/.exec(first.key)?.[1] ?? 1) : 1;
  if (n < 2) return section;
  return `${section} (${ORDINALS[n - 1] ? `the ${ORDINALS[n - 1]} one` : `number ${n}`})`;
}

/** "What is…" becomes "what is…"; "SAPS…" stays. */
const uncap = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/**
 * TTTFG-4830: a batch's questions as Tina words them, without the numbers. A question asked ahead of the yes or no it
 * depends on says so ("If no to 4: whose name is the car registered in?"). `choices`: a choice question shows its
 * choices (when it's listed again).
 */
export function batchLines(items: readonly QuestionItem[], choices = false): string[] {
  return items.map((item) => {
    const c = item.onlyIf;
    const parent = c && typeof c.equals === 'boolean' ? items.findIndex((p) => p.key === c.key) : -1;
    const text = parent >= 0 ? `If ${c!.equals ? 'yes' : 'no'} to ${parent + 1}: ${uncap(item.prompt)}` : item.prompt;
    return `${text}${choices && item.answerType === 'choice' && item.choices?.length ? ` (${item.choices.join(', ')})` : ''}`;
  });
}

/**
 * TTTFG-4830: a batch as Tina sends it: the lead and the intro (the topic in bold), then the questions numbered from 1,
 * with a blank line between them so each one stands out (28 Oct 2026).
 */
export function batchText(items: readonly QuestionItem[], o: { lead?: string; intro?: { hint: boolean; same: boolean } } = {}): string {
  const intro = o.intro
    ? `${o.intro.same ? 'A few more questions about' : o.intro.hint ? 'A few questions about' : 'Next, a few questions about'} *${batchTopic(items)}*.`
      + (o.intro.hint ? ` ${BATCH_HINT}` : '')
    : undefined;
  const lines = batchLines(items, !o.intro).map((l, i) => `${i + 1}. ${l}`);
  return [[o.lead, intro].filter(Boolean).join(' '), ...lines].filter(Boolean).join('\n\n');
}

/**
 * TTTFG-5254 step 14. The sign line only while a signing link is out: not when signed, and not when none was sent.
 * 28 Oct 2026 (TTT's feedback): TTT's own words, and no broker's name.
 */
export function closingText(signature: SignatureStatus): string {
  return [
    'Thank you for submitting the details.',
    signature === 'Link sent' ? SIGN_WITH_LINK : '',
    'One of our consultants will be in contact with you.',
  ].filter(Boolean).join(' ');
}

/**
 * The user (9 Nov 2026): the only thing Tina says once the client submits the guided form. The sign line only when the
 * signature from the form couldn't be used and a link went instead.
 */
export { FORM_CLOSING, FORM_THANKS };
const SIGN_WITH_LINK = 'Please check and sign the form using the link I sent.';
export const formClosingText = (signature: SignatureStatus) =>
  [FORM_THANKS, signature === 'Link sent' ? SIGN_WITH_LINK : '', FORM_CLOSING].filter(Boolean).join(' ');

/** "a, b and c". Names that come out the same (several missing questions of one group entry) are listed once. */
export const list = (names: string[]) => {
  const n = [...new Set(names)];
  return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`;
};

/** TTTFG-4830 (still need): the heading of the list, in the client's words (in bold in the list's message). */
export const STILL_NEED_HEADING = 'Things we still need from you:';

/** "the vehicle registration number" as a line of a list: "Vehicle registration number". */
export const lineName = (item: QuestionItem) => {
  const name = itemName(item).replace(/^the\s+/i, '');
  return name.charAt(0).toUpperCase() + name.slice(1);
};

/**
 * TTTFG-4830 (still need): the lines of "Things we still need from you", one per item the client can get (chased), in
 * the question list's order. On a claim the client left half way (TTTFG-5212's reminder), the questions Tina hasn't
 * asked yet are counted in one line instead, after the questions: she asks those one by one when the client is back.
 * The SAPS items, the documents and anything the client said "not yet" to are named there too.
 */
export function stillNeedLines(items: readonly QuestionItem[], answers: ClaimAnswers = {}): string[] {
  return stillNeed(items, answers, lineName, (n) => (n === 1 ? 'The answer to 1 more question' : `The answers to ${n} more questions`));
}

/**
 * TTTFG-5212: the same items as stillNeedLines, worded for one line of text ("the vehicle registration number"), for
 * the WhatsApp template's list variable, which can't hold line breaks. One rule picks the items, so the two never count
 * differently (CLM-000096, 28 Oct 2026: "16 more questions" in the template, 17 in the list).
 */
export function stillNeedNames(items: readonly QuestionItem[], answers: ClaimAnswers = {}): string[] {
  return stillNeed(items, answers, itemName, (n) => (n === 1 ? 'the answer to 1 more question' : `the answers to ${n} more questions`));
}

function stillNeed(
  items: readonly QuestionItem[], answers: ClaimAnswers, name: (i: QuestionItem) => string, counted: (n: number) => string,
): string[] {
  const halfWay = items.some((i) => !chased(i));
  const named = (i: QuestionItem) => chased(i) && (!halfWay || i.kind === 'evidence' || isSaps(i.key) || deferred(i.key, answers));
  const questions = [...new Set(items.filter((i) => i.kind === 'question' && named(i)).map(name))];
  const others = items.filter((i) => !named(i)).length;
  const evidence = [...new Set(items.filter((i) => i.kind === 'evidence' && named(i)).map(name))];
  return [...questions, ...(others ? [counted(others)] : []), ...evidence];
}

/**
 * TTTFG-4830 (still need): "Thanks, that's all for now. Things we still need from you:", the items as a bulleted list
 * (WhatsApp shows "- " lines as bullets), then how to send them. `lead` replaces "Thanks, that's all for now." ('' for none).
 */
export function stillMissingText(items: readonly QuestionItem[], lead: string = ALL_FOR_NOW, form?: { signed: boolean }): string {
  const lines = stillNeedLines(items);
  const them = itOrThem(lines);
  // The user (18 Nov 2026): with the link, the form is the way to add it: never "or send it here".
  const how = form
    ? `Tap *${MISSING_LINK_LABEL}* to add ${them} to your claim.${form.signed ? " You don't need to sign again." : ''}`
    : `Please send ${them} here when you have ${them}.`;
  return [[lead, `*${STILL_NEED_HEADING}*`].filter(Boolean).join(' '), lines.map((l) => `- ${l}`).join('\n'), how].join('\n\n');
}

/**
 * The user (18 Nov 2026): the button under the list, to the missing-items form (guided.ts topUp). WhatsApp's limit for a
 * button's words is 20 characters.
 */
export const MISSING_LINK_LABEL = MISSING_ITEMS_LABEL;

// ----------------------------------------------------------------------------------------------------- the turn

/**
 * One turn: { kind: 'start', claimId } right after claimTurn() opened the claim, else what Claude understood from the
 * client's message. Returns the state to keep, or null when Tina has nothing more to ask.
 */
export async function followOnTurn(
  ports: FollowOnPorts, conv: Conversation, state: FollowOnState | null, input: FollowOnInput, now: Date, settings: ClaimSettings = {},
): Promise<{ state: FollowOnState | null }> {
  const at = now.toISOString();
  // TTTFG-4830: a nudge Tina isn't waiting on any more (the client wrote again since) reads and writes nothing.
  if (input.kind === 'nudge' && (!state || state.waiting !== input.wamid)) return { state };
  // The user (18 Nov 2026): the missing-items form's Submit names its claim, and may come with no state for it (topUpDone).
  const topUp = input.kind === 'form-done' && !!input.claimId && state?.claimId !== input.claimId;
  if (input.kind !== 'start' && input.kind !== 'resume' && !state && !topUp) throw new Error('TTTFG-5176: a follow-on message with no follow-on state');
  const claimId = input.kind === 'start' || input.kind === 'resume' ? input.claimId : topUp ? (input as { claimId: string }).claimId : state!.claimId;
  const claim = await ports.loadClaim(claimId);

  let form: StoredClaimForm;
  if (input.kind === 'start' || !claim.claimFormId) {
    // TTTFG-5254 step 2: the active form for the provider and claim type, else the generic row. The claim link's client may
    // have picked one of the insurer's forms for this kind of claim: it counts only while it is still one of them.
    const picked = input.kind === 'start' && input.formId && ports.claimFormChoices
      ? (await ports.claimFormChoices(claim.providerId, claim.claimType)).find((c) => c.id === input.formId) : undefined;
    form = picked ? await ports.claimForm(picked.id)
      : (await ports.activeClaimForm(claim.providerId, claim.claimType)) ?? (await ports.genericClaimForm());
    await ports.setClaimForm(claimId, form.id);
  } else {
    form = await ports.claimForm(claim.claimFormId);
  }
  if (input.kind !== 'start' && input.kind !== 'nudge') await ports.setLastClientMessageOn(claimId, at);
  // TTTFG-5562: a claim opened for the form holds no walkthrough facts yet; a client who moves to chat is asked them first.
  const openedForForm = factsMissing(claim.facts) && (input.kind === 'start' ? !!settings.guidedForm && !!ports.guidedFormLink : !!claim.answers[OPENED_FOR_FORM_KEY]);
  if (openedForForm) form = withFacts(form, claim, 'skip');

  const ctx: Ctx = {
    claim, form, now, warningDays: settings.notificationWarningDays ?? CLAIM_SETTINGS_DEFAULTS.notificationWarningDays,
    ...(settings.waitForMore ? { waitForMore: true } : {}),
    // The user (12 Nov 2026): a client who comes back to a claim they haven't finished gets the form's link again.
    ...((input.kind === 'start' || input.kind === 'resume') && settings.guidedForm && ports.guidedFormLink ? { guided: true } : {}),
    ...(settings.guidedForm && ports.guidedFormLink && formSubmitted(claim) && !claim.evidenceComplete ? { topUp: true } : {}),
    ...(settings.missingItemsByAgent ? { agentThanks: true } : {}),
  };
  // TTTFG-5196: a message from the client ends the quiet spell on an optional item; the turn sets a new one if it ends
  // on one again.
  if (topUp && !formSubmitted(claim)) throw new Error(`The form for claim ${claim.reference} isn't submitted, and the conversation is on another claim`);
  const from = topUp ? resumeFollowOn(ctx, true)
    : state?.waitingFor === 'optional' && input.kind !== 'nudge' ? { ...state, waiting: undefined } : state;
  let step =
    input.kind === 'start' ? startFollowOn(ctx, input.describedAsTheft, input.files, input.reported)
    : input.kind === 'resume' ? resumeStep(ctx, input.files, input.introSent, input.lead, input.skipped)
    : advanceFollowOn(ctx, from!, input);
  if (step.state?.waitingFor === 'optional' && !step.state.waiting) {
    // Without the host's nudge (waitForMore) nobody would end the wait, so there is none: the client answers as before.
    // A turn that was itself a nudge (the files went quiet) gets a token of its own, so the host schedules a new check.
    const { waitingFor: _f, ...rest } = step.state;
    const token = input.kind !== 'nudge' && 'wamid' in input && input.wamid ? input.wamid : `quiet:${claimId}:${at}`;
    step.state = ctx.waitForMore ? { ...step.state, waiting: token } : rest;
  }

  const answers: ClaimAnswers = { ...claim.answers };
  let status = claim.status;
  let signature = claim.signatureStatus;
  // The user (13 Nov 2026): the ready-to-register Follow-up went out this turn, and it names what TTT still gets.
  let readyWritten = false;
  const action = (detail: string, template?: { name: string; version: string; text: string }) =>
    ports.createAgentAction({
      kind: 'Created', department: DEPARTMENT, owner: claim.owner, regarding: { table: 'riivo_claim', id: claimId }, contactId: claim.contactId, detail, at, template,
    });
  const say = (text: string, choices?: Choice[]) => sendClaimText(ports, conv, text, claim, at, choices);
  const setStatus = async (to: ClaimStatus) => {
    if (status === to) return;
    await ports.setStatus(claimId, to);
    await action(`Claim ${claim.reference} status set to ${to}.`);
    status = to;
  };

  // By index: a link that can't be made adds the chat's own messages to the end of this list.
  for (let i = 0; i < step.out.length; i++) {
    const o = step.out[i];
    switch (o.kind) {
      case 'saps-instruction':
        await say(SAPS_INSTRUCTION);
        break;
      case 'guided-link':
        try {
          if (!ports.guidedFormLink) throw new Error('the guided form is not set up on this host');
          const link = await ports.guidedFormLink(claimId);
          const body = guidedLinkText(link.firstName, guidedMinutes(form, claim, !!step.state?.sapsRequired));
          const text = o.lead ? `${o.lead} ${body}` : body;
          await ports.send(conv.phone, { kind: 'text', text, link: { url: link.url, label: GUIDED_LINK_LABEL } });
          // The user (13 Nov 2026): no Done row for the link going out: "Claim opened on WhatsApp" is the row for this moment.
          if (step.state?.linkMissing) {
            const { linkMissing: _m, ...rest } = step.state;
            step = { ...step, state: rest };
          }
        } catch (e) {
          // The user (12 Nov 2026): never the questions on WhatsApp instead. The client is told, Tina sends the link on
          // their next message, and the claim's owner hears of it once, in case the client doesn't write again.
          console.error(`TTTFG-5562: no guided form link for claim ${claim.reference}: ${e}`);
          const first = !step.state?.linkMissing && !state?.linkMissing;
          if (step.state) step = { ...step, state: { ...step.state, phase: 'form', asking: '', misses: 0, linkMissing: true } };
          step.out.push({ kind: 'text', text: FORM_LINK_FAILED });
          if (first) {
            step.out.push({
              kind: 'follow-up',
              detail: `Tina couldn't send the claim form link for ${claim.reference} on WhatsApp. She sends it when the client writes again; if they don't, please send it to them.`,
            });
          }
        }
        break;
      case 'ask': {
        const text = askText(o.item, o.simpler, o.again);
        const phrased = ports.phrase ? await ports.phrase(text, { key: o.item.key, simpler: o.simpler }) : text;
        await say(o.lead ? `${o.lead} ${phrased}` : phrased, itemChoices(o.item, o.again));
        break;
      }
      case 'ask-batch':
        // TTTFG-4830: code text, never rephrased: the numbers are what the client answers by.
        await say(batchText(o.items, o));
        break;
      case 'saps-required':
        await ports.setSapsRequired(claimId);
        break;
      case 'text':
        await say(o.text, o.choices);
        break;
      case 'template':
        await ports.send(conv.phone, { kind: 'template', name: o.template.name, version: o.template.version, text: o.text });
        await action(`${o.template.name} sent on WhatsApp for claim ${claim.reference}.`, { name: o.template.name, version: o.template.version, text: o.text });
        break;
      case 'received':
        await say(`Thanks, I've got ${itemName(o.item)}.`);
        break;
      case 'closing':
        await say(o.form ? formClosingText(signature) : closingText(signature));
        break;
      case 'still-missing': {
        // The user (18 Nov 2026): on a claim with the guided form, the list comes with a link to a form of only those
        // items, and nothing to sign. A link that can't be made: the list as before, to send here.
        let url: string | undefined;
        if (settings.guidedForm && ports.guidedFormLink) {
          try {
            url = (await ports.guidedFormLink(claimId)).url;
          } catch (e) {
            console.error(`The missing-items link for claim ${claim.reference} couldn't be made: ${e}`);
          }
        }
        if (url) await sendClaimText(ports, conv, stillMissingText(o.items, o.lead, { signed: signature === 'Signed' }), claim, at, undefined, { url, label: MISSING_LINK_LABEL });
        else await say(stillMissingText(o.items, o.lead));
        break;
      }
      case 'save-answer':
      case 'drop-answer':
        if (o.kind === 'save-answer') answers[o.key] = o.record;
        else delete answers[o.key];
        // Several changes from one message are written together.
        if (!['save-answer', 'drop-answer'].includes(step.out[i + 1]?.kind ?? '')) await ports.saveAnswers(claimId, answers);
        break;
      case 'save-saps':
        await ports.saveSaps(claimId, { caseNumber: o.caseNumber, station: o.station });
        break;
      case 'file':
        if (o.file.media === 'video') await ports.storeVideo(o.file, { claimId, itemKey: o.itemKey });
        else await ports.fileToPipeline(o.file, { claimId, itemKey: o.itemKey });
        break;
      case 'request-signature': {
        const result = await ports.requestClaimSignature(claimId);
        if (result === 'sent') {
          if (!o.stillToCome) await setStatus('Form sent');
          signature = 'Link sent';
        }
        // Signed at the end of the guided form: the signed callback has set the status already.
        if (result === 'signed') signature = 'Signed';
        break;
      }
      case 'status':
        await setStatus(o.status);
        break;
      case 'evidence-complete':
        // The user (13 Nov 2026): no Done row for it. The claim's own Evidence complete flag says so, and what TTT still
        // gets itself is in the ready-to-register notes (TTTFG-4830, 29 Oct 2026).
        await ports.setEvidenceComplete(claimId);
        break;
      case 'follow-up':
        if (o.signed === null && signature === 'Signed') break;
        if (o.template?.name === READY_TO_REGISTER.name) readyWritten = true;
        await ports.createAgentAction({
          kind: 'Follow-up', department: DEPARTMENT, owner: claim.owner, regarding: { table: 'riivo_claim', id: claimId }, contactId: claim.contactId,
          // TTTFG-4830 (29 Oct 2026): the ready-to-register words when the signing step before it sent no link.
          detail: o.signed != null && signature === 'Signed' ? o.signed
            : o.withoutLink !== undefined && signature !== 'Link sent' ? o.withoutLink : o.detail, at, ...(o.template ? { template: o.template } : {}),
        });
        break;
    }
  }
  // The user (13 Nov 2026): evidence complete with something still for TTT to get is the broker's to act on, so it is a
  // Follow-up (My Day, and an email), not only a Done line. The ready-to-register Follow-up names it too, so one that went
  // out (this turn, or when the form went out earlier) is enough. A form signed on the page writes no ready Follow-up.
  const chase = (step.out.find((o): o is Extract<Out, { kind: 'evidence-complete' }> => o.kind === 'evidence-complete')?.forTtt ?? []);
  if (chase.length && !readyWritten && !claim.readySent && !claim.forTttSent) {
    await ports.createAgentAction({
      kind: 'Follow-up', department: DEPARTMENT, owner: claim.owner, regarding: { table: 'riivo_claim', id: claimId }, contactId: claim.contactId, at,
      detail: forTttDetail(claim, chase), template: FOR_TTT_TO_GET,
    });
  }
  // TTTFG-5562: a claim opened for the form: what was asked instead of the walkthrough goes on the claim's own columns.
  if (openedForForm && ports.saveFacts) {
    const columns = factColumns(form, claim.facts, answers);
    if (Object.keys(columns).length) await ports.saveFacts(claimId, columns);
    if (plumberAsked(claim.answers, answers)) {
      await ports.createAgentAction({
        kind: 'Follow-up', department: DEPARTMENT, owner: claim.owner, regarding: { table: 'riivo_claim', id: claimId }, contactId: claim.contactId, at, urgent: true,
        urgencyReason: 'The client needs a plumber', detail: plumberDetail(claim.reference, claim.insurer),
      });
    }
    if (ownPlumberChosen(claim.answers, answers)) {
      await ports.createAgentAction({
        kind: 'Follow-up', department: DEPARTMENT, owner: claim.owner, regarding: { table: 'riivo_claim', id: claimId }, contactId: claim.contactId, at, detail: ownPlumberDetail(claim.reference),
      });
    }
  }
  // TTTFG-5200: once, after the turn's writes, so the score reads every file this message brought. An answer counts
  // when a conditional evidence item depends on it ("If the car was found: …"), and the SAPS step when one tests a claim
  // column. Best effort: the client's turn is done by now, the next evidence works the score out again, and a pack that
  // can't be built raises its own Follow-up, so a failure here never fails the turn (it would send the replies twice).
  // The one turn that ends the evidence may make the pack, so a failure there tells the owner (it happens once).
  if (ports.claimEvidence && step.out.some((o) => movesScore(o, form))) {
    await ports.claimEvidence(claimId).catch(async (err) => {
      if (!step.out.some((o) => o.kind === 'evidence-complete')) return;
      const msg = String(err instanceof Error ? err.message : err).replace(/\s+/g, ' ').slice(0, 300);
      await ports.createAgentAction({
        kind: 'Follow-up', department: DEPARTMENT, owner: claim.owner, regarding: { table: 'riivo_claim', id: claimId }, contactId: claim.contactId, at,
        detail: `${PACK_FOLLOW_UP}${claim.reference}: every required item is in, but the agent could not check whether the pack is due: ${msg}. Please check the claim, and put the pack together by hand once the client has signed.`,
      }).catch(() => undefined);
    });
  }

  // TTTFG-5263: the risk flags, once everything this turn sends has gone out. Tina starts the follow-on straight after the
  // claim opens; the walkthrough ends with the still-need list or the closing line. Nothing comes back into the turn,
  // and a failure is logged, never thrown: a flag never slows the claim down (AC 8).
  const triggers: FlagTrigger[] = [
    // TTTFG-5562: a claim opened for the form gets its date on the form, and the flags need the date.
    ...((input.kind === 'start' && claim.facts.incidentAt) || (input.kind === 'form-done' && !state?.introSent) ? ['open' as const] : []),
    ...(step.out.some((o) => o.kind === 'still-missing' || o.kind === 'closing') ? ['walkthrough-end' as const] : []),
    ...(step.out.some((o) => o.kind === 'file') ? ['document' as const] : []),
  ];
  if (triggers.length && ports.claimFlags) {
    try {
      await ports.claimFlags({ claimId, triggers, at });
    } catch (e) {
      console.error(`TTTFG-5263: risk flags for claim ${claim.reference} failed: ${e}`);
    }
  }
  return { state: step.state };
}

/** TTTFG-5200: whether an effect can change the completeness score (claimpack.ts completeness). */
function movesScore(o: Out, form: ClaimForm): boolean {
  if (o.kind === 'file' || o.kind === 'evidence-complete') return true;
  const conditions = form.questionList.filter((q) => q.kind === 'evidence' && q.onlyIf).map((q) => q.onlyIf!.key);
  if (o.kind === 'save-answer' || o.kind === 'drop-answer') return conditions.includes(o.key);
  return o.kind === 'save-saps' && conditions.some((k) => k.startsWith('crm:'));
}

/**
 * Every text Tina sends on the claim passes the policy gate. A blocked one becomes the holding line (without its
 * `choices`) and a Follow-up.
 */
async function sendClaimText(
  ports: FollowOnPorts, conv: Conversation, text: string, claim: FollowOnClaim, at: string, choices?: Choice[], link?: { url: string; label: string },
) {
  const gate = claimGate(text);
  if (!gate.ok) {
    await ports.createAgentAction({
      kind: 'Follow-up', department: DEPARTMENT, owner: claim.owner, regarding: { table: 'riivo_claim', id: claim.id }, contactId: claim.contactId, at,
      detail: `Tina's reply on claim ${claim.reference} was blocked by ${blockedBy(gate)}. The client got the holding line. Please update them.`,
    });
  }
  await ports.send(conv.phone, { kind: 'text', text: gate.text, ...(gate.ok && choices?.length ? { choices } : {}), ...(gate.ok && link ? { link } : {}) });
}
