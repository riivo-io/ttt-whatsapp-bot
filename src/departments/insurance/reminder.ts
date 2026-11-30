// GENERATED COPY of ttt-preseason-agent/src/departments/insurance/reminder.ts (commit a9bd6c7). Do not edit here:
// change the source and run scripts/sync-insurance-package.sh. Replaced by the shared package in TTTFG-4830.
// TTTFG-5212: every morning, a client whose claim still needs something is sent the list again, so the claim doesn't
// stall on the client's side. The host calls remindTurn() once per client, at 08:00 South African time. What's needed
// is worked out from the claim record (progress.ts), never remembered.
//
// The clock is the client's last message about an open claim (the latest riivo_lastclientmessageon): anything the
// client sends resets it (AC 7). Days are calendar days in South Africa: the day they wrote is day 0, the next day 1.
//
// Per open claim of the client, a reminder goes out when (AC 1, 8):
// - the claim is at Awaiting client docs or Additional info requested (REMINDED_STATUSES). Tina sets Awaiting client
//   docs when she starts on the evidence; a client who stopped part way through the form (FNOL logged) gets the form's
//   reminder instead (remindForm, below). A claim stays there when the signing link goes with something still to come: Form sent is for a
//   claim with nothing left to come (followon.ts proceed), and gets no message but the link;
// - something is still needed (missingItems): the items the client can get, by name; on a claim the client left half
//   way, the questions still open, counted. A claim marked evidence complete (riivo_evidencecomplete) is finished as far
//   as the client is concerned, whatever the list works out later (SAPS required afterwards, say): no reminder, no broker step;
// - it is day `fromDay` (1) or later, and before `stopAfterDays` (10). The reminders stop there and the claim goes to
//   the broker as a call to make (below; TTTFG-5289 may move the day);
// - it isn't Sunday in South Africa;
// - the client hasn't opted out of the reminders on this claim (optout.ts: they replied "stop", or tapped Stop reminders on
//   the form's page). The reminder doesn't go; the broker's steps below still do, since nobody else is chasing now;
// - the client hasn't said the claim isn't theirs (TTTFG-4830: OpenClaim.disputed, while the broker checks it). Such a
//   claim gets no reminder and no broker step: the broker already has an urgent Follow-up on it;
// - the claim wasn't reminded already today (its Created agent action), so a second run the same day sends nothing.
//
// The user (13 Nov 2026): a claim whose form went out and was never submitted is reminded too (FORM_STAGES, remindForm).
// It sits at FNOL logged with nothing signed, so the rules above would pass it over and nobody would ever hear of it. It
// gets the same clock, Sundays and broker steps, but its reminder is a fresh link to the form (the answers already saved
// are kept, so the client carries on where they stopped): on WhatsApp the approved REMINDER_TEMPLATE with the link as
// what's still needed (formStillNeeded), by email FORM_REMINDER_EMAIL_TEMPLATE. Saving a screen of the form counts as the
// client's activity, so a client who is busy on it isn't reminded or reported to the broker.
//
// On the claim's own channel only (AC 2), as a fixed template filled with CRM values (AC 9):
// - a WhatsApp claim: the approved WhatsApp template (REMINDER_TEMPLATE), whatever the 24-hour window, the list in one
//   line because a template variable can't hold line breaks. The host must have it (`template: true`), and Tina must
//   not be waiting on "which claim?";
// - an email claim: an email (REMINDER_EMAIL_TEMPLATE) through the host's `email` port. The email agent has one, and runs
//   remindEmailClaims() each morning. Tina has none, so an email claim gets no reminder from her, and never a WhatsApp one.
// Each reminder writes a Created agent action with the time, the template's name and version and the text as sent.
//
// The broker (the claim's owner) gets a Follow-up, from the same clock, per claim that would be reminded (AC 4, 5):
// - on day `brokerAlertDays` (5): the client hasn't sent the missing items (BROKER_STEPS.alert). Once per quiet spell:
//   a client who writes, then goes quiet again, gets there again (28 Oct);
// - on day `stopAfterDays`, the day the reminders stop: phone the client (BROKER_STEPS.call). Once per claim.
// Each is found again by its wording's name, as the reminder is. They don't wait on the reminder: they go on Sunday,
// without a template or an email sender, and while Tina waits on "which claim?". Both days are settings (AC 6): the
// host reads TTT's Dataverse environment variables (REMINDER_SETTING_VARIABLES, resume-dataverse.ts).
//
// The conversation: a WhatsApp claim whose questions are all asked goes back on its list (FollowOnState phase
// `still-need`), so a reply ("the case number is CAS 123/10/2026") is read against it. A claim the client left half way
// keeps its state: the reply resumes the questions, as it would without a reminder. When two claims are reminded, the
// state is left alone and a reply goes through "which claim?".
import { DEPARTMENT, type Conversation, type Owner } from './claim';
import {
  CLAIM_SETTINGS_DEFAULTS, list, resumeFollowOn, formSubmitted, type FollowOnClaim, resumeMissing, stillNeedLines, stillNeedNames, stillNeedState, type ClaimSettings, type ClaimStatus,
  type StoredClaimForm,
} from './followon';
import { chased } from './progress';
import { claimWords, isOpenClaim, NO_RESUME_STATE, type OpenClaim, type ResumePorts, type ResumeState } from './resume';
import type { ClaimAnswers } from './contracts';
import { FORM_REMINDER_EMAIL_TEMPLATE, formStillNeeded, MISSING_REMINDER_TEMPLATE, missingOnForm, REMINDER_EMAIL_TEMPLATE, REMINDER_TEMPLATE } from './templates';

export interface ReminderSettings extends ClaimSettings {
  /** The first reminder goes on this calendar day after the client's last message (a test by hand: 0, today). */
  fromDay?: number;
  /** The broker's alert (BROKER_STEPS.alert) on this calendar day after the client's last message. */
  brokerAlertDays?: number;
  /** No reminder from this calendar day after the client's last message; the broker phones (BROKER_STEPS.call). */
  stopAfterDays?: number;
  /** The host can send REMINDER_TEMPLATE as an approved WhatsApp template. Without it no WhatsApp reminder goes. */
  template?: boolean;
  /**
   * The user (18 Nov 2026): the host can also send MISSING_REMINDER_TEMPLATE, the approved template for a claim the client has
   * submitted and still owes something on. Without it that reminder goes as REMINDER_TEMPLATE, as before.
   */
  missingTemplate?: boolean;
  /** The email agent's run: only the client's email claims are looked at. WhatsApp claims and their broker steps are Tina's. */
  emailOnly?: boolean;
  /**
   * The user (30 Nov 2026): the broker confirmed a list of what is outstanding on this claim, where there was nothing before
   * (outstanding.ts): Tina follows up on it now, not the next morning. Only this claim, whatever the day or the clock, and even
   * if it was reminded today; no broker step. The client's opt-out, a dispute and an open "which claim?" still hold it back.
   */
  followUp?: { claimId: string };
}
export const REMINDER_SETTINGS_DEFAULTS = { fromDay: 1, brokerAlertDays: 5, stopAfterDays: 10 } as const;

/** AC 6: the Dataverse environment variables TTT sets the two days in (resume-dataverse.ts reads them). */
export const REMINDER_SETTING_VARIABLES = {
  brokerAlertDays: 'riivo_ClaimReminderBrokerAlertDay',
  stopAfterDays: 'riivo_ClaimReminderStopDay',
} as const;

/** AC 1, 8: the claims waiting on the client. Any other status gets no reminder and no broker step. */
export const REMINDED_STATUSES = ['Awaiting client docs', 'Additional info requested'] as const satisfies readonly ClaimStatus[];
const isReminded = (status: ClaimStatus) => (REMINDED_STATUSES as readonly string[]).includes(status);

/** The user (13 Nov 2026): where a claim sits while its form is out and not submitted. remindForm decides from the claim. */
export const FORM_STAGES = ['FNOL logged', 'Cover verified'] as const satisfies readonly ClaimStatus[];
const atFormStage = (status: ClaimStatus) => (FORM_STAGES as readonly string[]).includes(status);

/**
 * The user (16 Nov 2026): where a signed claim may sit while the client still owes something required (remindSigned): nothing
 * on the form holds up signing, so a client may sign with the case number or a required file still to come.
 */
export const SIGNED_STAGES = [...FORM_STAGES, 'Pack complete', 'Submitted to insurer', 'Under assessment'] as const satisfies readonly ClaimStatus[];
const atSignedStage = (status: ClaimStatus) => (SIGNED_STAGES as readonly string[]).includes(status);

/**
 * Nothing more is needed from the client: the claim is marked evidence complete. The user (30 Nov 2026): unless the broker
 * confirmed a list with something on it (outstanding.ts), which is then what decides, item by item.
 */
const finished = (claim: Pick<FollowOnClaim, 'evidenceComplete' | 'facts'>) => !!claim.evidenceComplete && !claim.facts.outstanding?.items.length;

/** The latest the client did anything on a claim: wrote to TTT (`heard`), or saved a screen of its form. */
export function lastActivity(heard: string | undefined, answers: ClaimAnswers): string | undefined {
  const saved = Object.values(answers).flatMap((a) => (a?.source === 'form' && a.at ? [a.at] : []));
  return [heard, ...saved].filter((d): d is string => !!d).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1);
}

/** The broker's two Follow-ups: `alert` on day 5, `call` on the stop day. */
export type BrokerStep = 'alert' | 'call';

/** AC 2: the host's email sender, for a claim that came in by email. */
export interface ReminderEmailPort {
  /** The client's first name, or null when they can't be emailed (no address, Do Not Email). */
  contact(contactId: string): Promise<{ firstName: string } | null>;
  /** `template`: the wording sent, when it isn't REMINDER_EMAIL_TEMPLATE (the form reminder's). */
  send(contactId: string, message: { subject: string; text: string; template?: { name: string; version: string } }, claim: { id: string; owner: Owner }): Promise<void>;
}

export interface ReminderPorts extends ResumePorts {
  /** When the claim's last reminder went out (its Created agent action, WhatsApp or email), or null. */
  lastReminderOn(claimId: string): Promise<string | null>;
  /** When the claim's last Follow-up for this broker step was written, or null. */
  lastBrokerStepOn(claimId: string, step: BrokerStep): Promise<string | null>;
  /** Absent (Tina): an email claim gets no reminder ('no-email-sender'). The broker steps still go. */
  email?: ReminderEmailPort;
}

export type ReminderSkip =
  | 'nothing-needed' | 'wrote-today' | 'quiet-too-long' | 'no-message-yet' | 'reminded-today' | 'no-template' | 'question-open'
  | 'sunday' | 'disputed' | 'opted-out' | 'status' | 'no-email-sender' | 'no-email-address' | 'no-form-link';
/** `broker`: the claim's owner got that step's Follow-up this run. */
export type ReminderOutcome =
  | { reference: string; sent: 'template' | 'email'; lines: string[]; broker?: BrokerStep }
  | { reference: string; skipped: ReminderSkip; broker?: BrokerStep };

export interface BrokerVars {
  reference: string;
  /** Calendar days since the client's last message. */
  days: number;
  /** What's still needed (followon.ts stillNeedLines). */
  lines: readonly string[];
  stopAfterDays: number;
}

/**
 * TTTFG-5212 AC 4 and 5: the broker's Follow-ups. Fixed wording, for the claim owner (never sent to the client). The
 * name goes on the agent action (riivo_subject), so the next run finds it (lastBrokerStepOn).
 */
export const BROKER_STEPS = {
  alert: {
    name: 'Claim - client quiet (broker alert)',
    version: 'draft-1',
    render: (v: BrokerVars) => `Claim ${v.reference}: the client hasn't sent the missing items in ${v.days} days. Still needed: `
      + `${v.lines.join('; ')}. If nothing comes by day ${v.stopAfterDays}, the morning reminders stop and you get a follow-up to phone them.`,
  },
  call: {
    name: 'Claim - client quiet (phone the client)',
    version: 'draft-1',
    render: (v: BrokerVars) => `Claim ${v.reference}: please phone the client. They haven't sent the missing items in ${v.days} days, `
      + `and the morning reminders have stopped. Still needed: ${v.lines.join('; ')}.`,
  },
} as const satisfies Record<BrokerStep, { name: string; version: string; render: (v: BrokerVars) => string }>;

/**
 * The user (13 Nov 2026): the same two Follow-ups for a claim whose form isn't submitted. Same names as BROKER_STEPS, so
 * lastBrokerStepOn finds either and a claim never gets both kinds for one step.
 */
export const FORM_BROKER_STEPS = {
  alert: {
    name: BROKER_STEPS.alert.name,
    version: 'form-draft-1',
    render: (v: Omit<BrokerVars, 'lines'>) => `Claim ${v.reference}: the client hasn't finished the claim form in ${v.days} days. They get a fresh `
      + `link each morning. If it isn't submitted by day ${v.stopAfterDays}, the morning reminders stop and you get a follow-up to phone them.`,
  },
  call: {
    name: BROKER_STEPS.call.name,
    version: 'form-draft-1',
    render: (v: Omit<BrokerVars, 'lines'>) => `Claim ${v.reference}: please phone the client. They haven't finished the claim form in ${v.days} days, `
      + `and the morning reminders have stopped. The claim can't go to the insurer until the form is submitted and signed.`,
  },
} as const satisfies Record<BrokerStep, { name: string; version: string; render: (v: Omit<BrokerVars, 'lines'>) => string }>;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The calendar date in South Africa (UTC+2, no daylight saving). */
const sastDate = (iso: string) => new Date(Date.parse(iso) + 2 * HOUR).toISOString().slice(0, 10);
const sastSunday = (now: Date) => new Date(now.getTime() + 2 * HOUR).getUTCDay() === 0;

/** Calendar days in South Africa from the client's last message to `now`: 0 the day they wrote, 1 the next day. */
export const quietDays = (lastHeard: string, now: Date) =>
  Math.round((Date.parse(sastDate(now.toISOString())) - Date.parse(sastDate(lastHeard))) / DAY);

/**
 * The user (30 Nov 2026): the reminder clock of a claim whose outstanding list the broker confirmed (outstanding.ts): from the
 * later of the client's last activity and the Confirm, so a list confirmed on a claim the client left days ago is chased from
 * day 1 again, with the broker's steps on days 5 and 10 after it.
 */
export function clockFrom(activity: string | undefined, confirmedOn: string | undefined): string | undefined {
  if (!confirmedOn) return activity;
  return !activity || Date.parse(confirmedOn) > Date.parse(activity) ? confirmedOn : activity;
}

/** Sent now, whatever the day: a follow-up the broker asked for (ReminderSettings.followUp). */
const NOW: Today = { ok: true };

/** Whether this morning is a reminder day, from when the client last wrote about an open claim. Pure. */
export function reminderToday(lastHeard: string | undefined, now: Date, settings: ReminderSettings = {}):
  { ok: true } | { ok: false; skipped: ReminderSkip } {
  if (!lastHeard) return { ok: false, skipped: 'no-message-yet' };
  const days = quietDays(lastHeard, now);
  if (days < (settings.fromDay ?? REMINDER_SETTINGS_DEFAULTS.fromDay)) return { ok: false, skipped: 'wrote-today' };
  if (days >= (settings.stopAfterDays ?? REMINDER_SETTINGS_DEFAULTS.stopAfterDays)) return { ok: false, skipped: 'quiet-too-long' };
  if (sastSunday(now)) return { ok: false, skipped: 'sunday' };
  return { ok: true };
}

/** Which broker step the client's silence has reached, from when they last wrote about an open claim, or null. Pure. */
export function brokerStep(lastHeard: string | undefined, now: Date, settings: ReminderSettings = {}): BrokerStep | null {
  if (!lastHeard) return null;
  const days = quietDays(lastHeard, now);
  if (days >= (settings.stopAfterDays ?? REMINDER_SETTINGS_DEFAULTS.stopAfterDays)) return 'call';
  if (days >= (settings.brokerAlertDays ?? REMINDER_SETTINGS_DEFAULTS.brokerAlertDays)) return 'alert';
  return null;
}

/** The step's Follow-up is still to write: the call once per claim, the alert once since the client last wrote. */
async function brokerDue(ports: ReminderPorts, claimId: string, step: BrokerStep, heard: string): Promise<boolean> {
  const last = await ports.lastBrokerStepOn(claimId, step);
  return !last || (step === 'alert' && Date.parse(last) < Date.parse(heard));
}

type Today = { ok: true } | { ok: false; skipped: ReminderSkip };

/**
 * One client's morning reminders: one per reminded claim that still needs something, on the claim's channel, and the
 * broker's Follow-ups, as the rules at the top of this file say. Returns the conversation state to keep (see above),
 * what happened per claim, and the last WhatsApp text sent (the host keeps it as Tina's last message, so the reply is
 * read against it).
 */
export async function remindTurn(
  ports: ReminderPorts, conv: Conversation, state: ResumeState, contactId: string, now: Date, settings: ReminderSettings = {},
): Promise<{ state: ResumeState; outcomes: ReminderOutcome[]; lastSent?: string }> {
  const at = now.toISOString();
  const all = (await ports.openClaimsForClient(contactId)).filter((c) => isOpenClaim(c.status));
  const heard = all.map((c) => c.lastClientMessageOn).filter((d): d is string => !!d).sort().at(-1);
  // A follow-up the broker asked for is about one claim (ReminderSettings.followUp): the others wait for the morning.
  const only = settings.followUp?.claimId;
  const open = only ? all.filter((c) => c.id === only) : all;

  const outcomes: ReminderOutcome[] = [];
  const reminded: Array<{ ctx: Parameters<typeof resumeMissing>[0]; missing: ReturnType<typeof resumeMissing> }> = [];
  let firstName: string | undefined;
  let lastSent: string | undefined;
  for (const o of open) {
    const email = o.channel === 'Email';
    if (settings.emailOnly && !email) continue;
    if (o.disputed) { outcomes.push({ reference: o.reference, skipped: 'disputed' }); continue; }
    if (atFormStage(o.status)) {
      const r = await remindForm(ports, conv, state, contactId, o, now, settings, heard);
      if (r) {
        outcomes.push(r.outcome);
        if (r.sent) lastSent = r.sent;
        continue;
      }
    }
    if (!isReminded(o.status)) {
      // The user (16 Nov 2026): a signed claim whose client still owes something required, before and after it went to the insurer.
      const r = atSignedStage(o.status) ? await remindSigned(ports, conv, state, contactId, o, now, settings, heard) : null;
      outcomes.push(r?.outcome ?? { reference: o.reference, skipped: 'status' });
      if (r?.sent && r.reminded) { lastSent = r.sent; reminded.push(r.reminded); }
      continue;
    }
    // The user (30 Nov 2026): a list the broker confirmed restarts this claim's clock (clockFrom).
    const clock = clockFrom(heard, o.outstandingOn);
    const today = only ? NOW : reminderToday(clock, now, settings);
    const step = only ? null : brokerStep(clock, now, settings);
    // The user (18 Nov 2026): the client stopped the reminders on this claim (optout.ts). The broker's steps below still go.
    const when: Today = !today.ok ? today
      : o.remindersOff ? { ok: false, skipped: 'opted-out' }
      : email ? (ports.email ? today : { ok: false, skipped: 'no-email-sender' })
      // Tina asked "which claim?" or "is this a new claim?" and is waiting: a reminder now would cross it.
      : state.pending ? { ok: false, skipped: 'question-open' }
      : !settings.template ? { ok: false, skipped: 'no-template' }
      : today;
    const due = step && (await brokerDue(ports, o.id, step, clock!)) ? step : undefined;
    if (!when.ok && !due) { outcomes.push({ reference: o.reference, skipped: when.skipped }); continue; }

    const claim = await ports.loadClaim(o.id);
    if (finished(claim)) { outcomes.push({ reference: o.reference, skipped: 'nothing-needed' }); continue; }
    const form: StoredClaimForm = claim.claimFormId
      ? await ports.claimForm(claim.claimFormId)
      : (await ports.activeClaimForm(claim.providerId, claim.claimType)) ?? (await ports.genericClaimForm());
    const ctx = { claim, form, now, warningDays: settings.notificationWarningDays ?? CLAIM_SETTINGS_DEFAULTS.notificationWarningDays };
    const missing = resumeMissing(ctx);
    if (!missing.length) { outcomes.push({ reference: o.reference, skipped: 'nothing-needed' }); continue; }
    const lines = stillNeedLines(missing, claim.answers);
    const channel = email ? 'Email' as const : 'WhatsApp' as const;

    if (due) {
      const wording = BROKER_STEPS[due];
      await ports.createAgentAction({
        kind: 'Follow-up', department: DEPARTMENT, owner: claim.owner, regarding: { table: 'riivo_claim', id: claim.id }, contactId: claim.contactId,
        channel, at,
        detail: wording.render({
          reference: claim.reference, days: quietDays(clock!, now), lines,
          stopAfterDays: settings.stopAfterDays ?? REMINDER_SETTINGS_DEFAULTS.stopAfterDays,
        }),
        template: { name: wording.name, version: wording.version },
      });
    }
    const broker = due ? { broker: due } : {};
    if (!when.ok) { outcomes.push({ reference: o.reference, skipped: when.skipped, ...broker }); continue; }
    const last = only ? null : await ports.lastReminderOn(o.id);
    if (last && sastDate(last) === sastDate(at)) { outcomes.push({ reference: o.reference, skipped: 'reminded-today', ...broker }); continue; }

    // TTTFG-4830 (29 Oct 2026): named as Tina names it back on the claim ("your all risk claim", A6).
    const label = `${claimWords(claim.claimType)} claim (${claim.reference})`;
    const row = { kind: 'Created', department: DEPARTMENT, owner: claim.owner, regarding: { table: 'riivo_claim', id: claim.id }, contactId: claim.contactId, channel, at } as const;
    if (email) {
      const contact = await ports.email!.contact(contactId);
      if (!contact) { outcomes.push({ reference: o.reference, skipped: 'no-email-address', ...broker }); continue; }
      const missingLink = await missingFormLink(ports, claim);
      const vars = { firstName: contact.firstName, claim: label, lines, questionsLeft: missing.some((i) => !chased(i)), ...(missingLink ? { missingLink } : {}) };
      const message = { subject: REMINDER_EMAIL_TEMPLATE.subject(vars), text: REMINDER_EMAIL_TEMPLATE.render(vars) };
      await ports.email!.send(contactId, message, { id: claim.id, owner: claim.owner });
      await ports.createAgentAction({
        ...row, detail: `Reminder email sent for claim ${claim.reference}: ${lines.join('; ')}.`,
        // The link is the client's key to the form, so the record keeps the words without it.
        template: { name: REMINDER_EMAIL_TEMPLATE.name, version: REMINDER_EMAIL_TEMPLATE.version, text: `${message.subject}\n\n${REMINDER_EMAIL_TEMPLATE.render({ ...vars, ...(missingLink ? { missingLink: '(the link)' } : {}) })}` },
      });
      outcomes.push({ reference: o.reference, sent: 'email', lines, ...broker });
      continue;
    }

    firstName ??= (await ports.contactByWhatsApp(conv.phone))?.firstName ?? 'there';
    const msg = await whatsAppReminder(ports, claim, label, firstName, missing, settings);
    await ports.send(conv.phone, { kind: 'template', name: msg.name, version: msg.version, text: msg.text, params: msg.params, ...(msg.buttonUrl ? { buttonUrl: msg.buttonUrl } : {}) });
    await ports.createAgentAction({
      ...row, detail: `Morning reminder sent on WhatsApp for claim ${claim.reference}: ${lines.join('; ')}.`,
      template: { name: msg.name, version: msg.version, text: msg.recorded },
    });
    outcomes.push({ reference: o.reference, sent: 'template', lines, ...broker });
    reminded.push({ ctx, missing });
    lastSent = msg.text;
  }

  // One claim reminded on WhatsApp, and all its questions asked: the conversation goes back on its list.
  const single = reminded.length === 1 ? reminded[0] : undefined;
  // Not while a guided form is open (TTTFG-5562): the client is still on it, and its Submit carries on from that phase.
  if (single && single.missing.every(chased) && state.followOn?.phase !== 'form') {
    const followOn = stillNeedState({ now }, resumeFollowOn(single.ctx, true), single.missing);
    return { state: { followOn, pending: null }, outcomes, lastSent };
  }
  return { state, outcomes, lastSent };
}

/**
 * The user (13 Nov 2026): one claim at a FORM_STAGES status. Its form is out when nothing is signed or on its way to be
 * signed and the claim isn't complete; otherwise it was submitted (or the claim was answered on chat) and is left alone,
 * as before. The clock is this claim's own: the client's last message or the last screen they saved on the form.
 */
async function remindForm(
  ports: ReminderPorts, conv: Conversation, state: ResumeState, contactId: string, o: OpenClaim, now: Date, settings: ReminderSettings,
  heard: string | undefined,
): Promise<{ outcome: ReminderOutcome; sent?: string } | null> {
  const at = now.toISOString();
  const email = o.channel === 'Email';
  const claim = await ports.loadClaim(o.id);
  // Submitted (signed, or a signing link out) or complete: not a form that is out. A signed claim may still owe its quote.
  if (claim.signatureStatus !== 'Not sent' || claim.evidenceComplete) return null;
  const mine = lastActivity(heard, claim.answers);
  const today = reminderToday(mine, now, settings);
  const step = brokerStep(mine, now, settings);
  const when: Today = !today.ok ? today
    : o.remindersOff ? { ok: false, skipped: 'opted-out' }
    : !ports.guidedFormLink ? { ok: false, skipped: 'no-form-link' }
    : email ? (ports.email ? today : { ok: false, skipped: 'no-email-sender' })
    : state.pending ? { ok: false, skipped: 'question-open' }
    : !settings.template ? { ok: false, skipped: 'no-template' }
    : today;
  const due = step && (await brokerDue(ports, o.id, step, mine!)) ? step : undefined;
  if (!when.ok && !due) return { outcome: { reference: o.reference, skipped: when.skipped } };

  const channel = email ? 'Email' as const : 'WhatsApp' as const;
  const base = { department: DEPARTMENT, owner: claim.owner, regarding: { table: 'riivo_claim', id: claim.id }, contactId: claim.contactId, channel, at } as const;
  if (due) {
    const wording = FORM_BROKER_STEPS[due];
    await ports.createAgentAction({
      ...base, kind: 'Follow-up',
      detail: wording.render({ reference: claim.reference, days: quietDays(mine!, now), stopAfterDays: settings.stopAfterDays ?? REMINDER_SETTINGS_DEFAULTS.stopAfterDays }),
      template: { name: wording.name, version: wording.version },
    });
  }
  const broker = due ? { broker: due } : {};
  if (!when.ok) return { outcome: { reference: o.reference, skipped: when.skipped, ...broker } };
  const last = await ports.lastReminderOn(o.id);
  if (last && sastDate(last) === sastDate(at)) return { outcome: { reference: o.reference, skipped: 'reminded-today', ...broker } };

  const label = `${claimWords(claim.claimType)} claim (${claim.reference})`;
  const row = { ...base, kind: 'Created' } as const;
  const lines = ['the claim form'];
  // Who it goes to first: a new link stops the one the client has, so none is made for a reminder that can't go.
  const contact = email ? await ports.email!.contact(contactId) : undefined;
  if (email && !contact) return { outcome: { reference: o.reference, skipped: 'no-email-address', ...broker } };
  let link: string;
  try {
    link = (await ports.guidedFormLink!(claim.id)).url;
  } catch {
    // Tried again the next morning; the broker steps above still go.
    return { outcome: { reference: o.reference, skipped: 'no-form-link', ...broker } };
  }
  if (email) {
    const t = FORM_REMINDER_EMAIL_TEMPLATE;
    const vars = { firstName: contact!.firstName, claim: label, link };
    await ports.email!.send(contactId, { subject: t.subject(vars), text: t.render(vars), template: { name: t.name, version: t.version } }, { id: claim.id, owner: claim.owner });
    // The link is the client's key to the form, so the record keeps the words without it.
    await ports.createAgentAction({
      ...row, detail: `Reminder email sent for claim ${claim.reference}: the claim form isn't finished, with a new link to it.`,
      template: { name: t.name, version: t.version, text: `${t.subject(vars)}\n\n${t.render({ ...vars, link: '(the link)' })}` },
    });
    return { outcome: { reference: o.reference, sent: 'email', lines, ...broker } };
  }
  const firstName = (await ports.contactByWhatsApp(conv.phone))?.firstName ?? 'there';
  const vars = { firstName, claim: label, list: formStillNeeded(link) };
  const text = REMINDER_TEMPLATE.render(vars);
  await ports.send(conv.phone, { kind: 'template', name: REMINDER_TEMPLATE.name, version: REMINDER_TEMPLATE.version, text, params: REMINDER_TEMPLATE.params(vars) });
  await ports.createAgentAction({
    ...row, detail: `Morning reminder sent on WhatsApp for claim ${claim.reference}: the claim form isn't finished, with a new link to it.`,
    template: { name: REMINDER_TEMPLATE.name, version: REMINDER_TEMPLATE.version, text: REMINDER_TEMPLATE.render({ ...vars, list: formStillNeeded('(the link)') }) },
  });
  return { outcome: { reference: o.reference, sent: 'template', lines, ...broker }, sent: text };
}

/**
 * The user (18 Nov 2026): the link to the missing-items form (guided.ts topUp) for a reminder on a claim the client has submitted.
 * Undefined for a claim not yet submitted (its form isn't the missing-items form), a host with no form page, or a link that
 * can't be made: the reminder then goes without it, as before.
 */
async function missingFormLink(ports: ReminderPorts, claim: FollowOnClaim): Promise<string | undefined> {
  if (!ports.guidedFormLink || !formSubmitted(claim)) return undefined;
  try {
    return (await ports.guidedFormLink(claim.id)).url;
  } catch (e) {
    console.error(`The missing-items link for claim ${claim.reference} couldn't be made for the reminder: ${e}`);
    return undefined;
  }
}

/**
 * The template's list of what's still needed, for REMINDER_TEMPLATE. The user (18 Nov 2026): on a submitted claim, with the link
 * to the missing-items form after it, in the same {{3}}, so the approved template carries it. A link that can't be made: the
 * list alone, as before.
 */
async function signedList(ports: ReminderPorts, claim: FollowOnClaim, missing: ReturnType<typeof resumeMissing>): Promise<string> {
  const names = list(stillNeedNames(missing, claim.answers));
  const link = await missingFormLink(ports, claim);
  return link ? missingOnForm(names, link) : names;
}

/**
 * The WhatsApp template for one claim's morning reminder, with its variables, the text the client sees and the text the record
 * keeps. The user (18 Nov 2026): a claim the client has submitted gets MISSING_REMINDER_TEMPLATE ("Update on your claim: Things we
 * still need from you: the items as bullets, tap Add missing items below, you don't need to sign again", with the link as its button) when the host has it (`settings.missingTemplate`) and the
 * link can be made; every other reminder goes as REMINDER_TEMPLATE, as before. The record never keeps the form's link.
 */
async function whatsAppReminder(
  ports: ReminderPorts, claim: FollowOnClaim, label: string, firstName: string, missing: ReturnType<typeof resumeMissing>, settings: ReminderSettings,
): Promise<{ name: string; version: string; text: string; params: string[]; buttonUrl?: string; recorded: string }> {
  const link = settings.missingTemplate ? await missingFormLink(ports, claim) : undefined;
  if (link) {
    const t = MISSING_REMINDER_TEMPLATE;
    const vars = { claim: label, items: stillNeedLines(missing, claim.answers) };
    // The link is the template's button, so it is in neither the text nor the record (it is the client's key to the form).
    return { name: t.name, version: t.version, text: t.render(vars), params: t.params(vars), buttonUrl: link, recorded: t.render(vars) };
  }
  const t = REMINDER_TEMPLATE;
  const vars = { firstName, claim: label, list: await signedList(ports, claim, missing) };
  const text = t.render(vars);
  return { name: t.name, version: t.version, text, params: t.params(vars), recorded: text };
}

/**
 * The user (16 Nov 2026): one signed claim at a SIGNED_STAGES status whose client still owes something required (followon.ts
 * resumeMissing): they signed without it, as nothing on the form holds that up. The same clock, Sundays and broker steps as
 * any reminder, from the client's last message or the last screen they saved; the same templates. A quote or an invoice is
 * never on the list: TTT gets those. On WhatsApp the conversation goes back on that list (remindTurn), so the file they send
 * is read against it.
 */
async function remindSigned(
  ports: ReminderPorts, conv: Conversation, state: ResumeState, contactId: string, o: OpenClaim, now: Date, settings: ReminderSettings,
  heard: string | undefined,
): Promise<{ outcome: ReminderOutcome; sent?: string; reminded?: { ctx: Parameters<typeof resumeMissing>[0]; missing: ReturnType<typeof resumeMissing> } } | null> {
  const at = now.toISOString();
  const email = o.channel === 'Email';
  const claim = await ports.loadClaim(o.id);
  if (claim.signatureStatus !== 'Signed' || finished(claim)) return null;
  const form: StoredClaimForm = claim.claimFormId
    ? await ports.claimForm(claim.claimFormId)
    : (await ports.activeClaimForm(claim.providerId, claim.claimType)) ?? (await ports.genericClaimForm());
  const ctx = { claim, form, now, warningDays: settings.notificationWarningDays ?? CLAIM_SETTINGS_DEFAULTS.notificationWarningDays };
  const missing = resumeMissing(ctx);
  if (!missing.length) return { outcome: { reference: o.reference, skipped: 'nothing-needed' }};
  const mine = clockFrom(lastActivity(heard, claim.answers), claim.facts.outstanding?.confirmedOn);
  const today = settings.followUp ? NOW : reminderToday(mine, now, settings);
  const step = settings.followUp ? null : brokerStep(mine, now, settings);
  const when: Today = !today.ok ? today
    : o.remindersOff ? { ok: false, skipped: 'opted-out' }
    : email ? (ports.email ? today : { ok: false, skipped: 'no-email-sender' })
    : state.pending ? { ok: false, skipped: 'question-open' }
    : !settings.template ? { ok: false, skipped: 'no-template' }
    : today;
  const due = step && (await brokerDue(ports, o.id, step, mine!)) ? step : undefined;
  const lines = stillNeedLines(missing, claim.answers);
  const channel = email ? 'Email' as const : 'WhatsApp' as const;
  const base = { department: DEPARTMENT, owner: claim.owner, regarding: { table: 'riivo_claim', id: claim.id }, contactId: claim.contactId, channel, at } as const;
  if (due) {
    const wording = BROKER_STEPS[due];
    await ports.createAgentAction({
      ...base, kind: 'Follow-up',
      detail: wording.render({ reference: claim.reference, days: quietDays(mine!, now), lines, stopAfterDays: settings.stopAfterDays ?? REMINDER_SETTINGS_DEFAULTS.stopAfterDays }),
      template: { name: wording.name, version: wording.version },
    });
  }
  const broker = due ? { broker: due } : {};
  const skip = (skipped: ReminderSkip) => ({ outcome: { reference: o.reference, skipped, ...broker }});
  if (!when.ok) return skip(when.skipped);
  const last = settings.followUp ? null : await ports.lastReminderOn(o.id);
  if (last && sastDate(last) === sastDate(at)) return skip('reminded-today');
  const label = `${claimWords(claim.claimType)} claim (${claim.reference})`;
  const row = { ...base, kind: 'Created' } as const;
  if (email) {
    const contact = await ports.email!.contact(contactId);
    if (!contact) return skip('no-email-address');
    const missingLink = await missingFormLink(ports, claim);
    const vars = { firstName: contact.firstName, claim: label, lines, questionsLeft: false, ...(missingLink ? { missingLink } : {}) };
    const message = { subject: REMINDER_EMAIL_TEMPLATE.subject(vars), text: REMINDER_EMAIL_TEMPLATE.render(vars) };
    await ports.email!.send(contactId, message, { id: claim.id, owner: claim.owner });
    await ports.createAgentAction({
      ...row, detail: `Reminder email sent for claim ${claim.reference}: ${lines.join('; ')}.`,
      // The link is the client's key to the form, so the record keeps the words without it.
      template: { name: REMINDER_EMAIL_TEMPLATE.name, version: REMINDER_EMAIL_TEMPLATE.version, text: `${message.subject}\n\n${REMINDER_EMAIL_TEMPLATE.render({ ...vars, ...(missingLink ? { missingLink: '(the link)' } : {}) })}` },
    });
    return { outcome: { reference: o.reference, sent: 'email', lines, ...broker }};
  }
  const firstName = (await ports.contactByWhatsApp(conv.phone))?.firstName ?? 'there';
  const msg = await whatsAppReminder(ports, claim, label, firstName, missing, settings);
  await ports.send(conv.phone, { kind: 'template', name: msg.name, version: msg.version, text: msg.text, params: msg.params, ...(msg.buttonUrl ? { buttonUrl: msg.buttonUrl } : {}) });
  await ports.createAgentAction({
    ...row, detail: `Morning reminder sent on WhatsApp for claim ${claim.reference}: ${lines.join('; ')}.`,
    template: { name: msg.name, version: msg.version, text: msg.recorded },
  });
  return { outcome: { reference: o.reference, sent: 'template', lines, ...broker }, sent: msg.text, reminded: { ctx, missing } };
}

/** A claim whose broker asked for a follow-up now (outstanding.ts FOLLOW_UP_COLUMN): the stamp, as the claim holds it. */
export interface FollowUpDue { claimId: string; contactId: string; at: string; channel: 'WhatsApp' | 'Email' }

export interface FollowUpPorts {
  /** The claims with the stamp, oldest first. */
  followUpsDue(): Promise<FollowUpDue[]>;
  /**
   * Clears the claim's stamp if it is still `at`. True: this run took it, and sends. False: another run did, or the broker
   * confirmed again since (that newer stamp is the one to send for). Taken before the send, so a follow-up goes at most once;
   * one that fails is the next morning reminder's (the clock started again at Confirm).
   */
  takeFollowUp(claimId: string, at: string): Promise<boolean>;
}

export interface EmailReminderPorts extends ReminderPorts {
  email: ReminderEmailPort;
  /** The clients with an email claim at a reminded status. */
  emailClaimClients(): Promise<string[]>;
}

/**
 * The user (30 Nov 2026): the email agent's part of a follow-up the broker asked for on the pack step: an email claim's list goes
 * to the client now, as the morning reminder email (ReminderSettings.followUp). Tina sends the WhatsApp claims'. Run every few
 * minutes. One claim's failure doesn't stop the others.
 */
export async function followUpEmailClaims(ports: EmailReminderPorts & FollowUpPorts, now: Date, settings: ReminderSettings = {}) {
  const counts = { due: 0, sent: 0, skipped: 0, failed: 0 };
  const errors: Array<{ claimId: string; error: string }> = [];
  for (const due of (await ports.followUpsDue()).filter((d) => d.channel === 'Email')) {
    counts.due++;
    try {
      if (!(await ports.takeFollowUp(due.claimId, due.at))) continue;
      const { outcomes } = await remindTurn(ports, NO_CONVERSATION, NO_RESUME_STATE, due.contactId, now, { ...settings, emailOnly: true, followUp: { claimId: due.claimId } });
      if (outcomes.some((o) => 'sent' in o)) counts.sent++; else counts.skipped++;
    } catch (e) {
      counts.failed++;
      errors.push({ claimId: due.claimId, error: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  }
  return { counts, errors };
}

/** AC 2: there is no conversation on an email claim, and emailOnly keeps remindTurn off the WhatsApp parts. */
const NO_CONVERSATION: Conversation = { phone: '', requestId: '', signUpLink: '' };

/**
 * AC 2: one morning's email reminders and their broker steps, for every client with an email claim waiting on them. One
 * client's failure (a mailbox refused) doesn't stop the others; nothing was recorded for the failed claim, so the next
 * morning tries it again.
 */
export async function remindEmailClaims(ports: EmailReminderPorts, now: Date, settings: ReminderSettings = {}) {
  const counts = { clients: 0, sent: 0, brokerSteps: 0, failed: 0 };
  const errors: Array<{ contactId: string; error: string }> = [];
  for (const contactId of await ports.emailClaimClients()) {
    counts.clients++;
    try {
      const { outcomes } = await remindTurn(ports, NO_CONVERSATION, NO_RESUME_STATE, contactId, now, { ...settings, emailOnly: true });
      counts.sent += outcomes.filter((o) => 'sent' in o).length;
      counts.brokerSteps += outcomes.filter((o) => o.broker).length;
    } catch (e) {
      counts.failed++;
      errors.push({ contactId, error: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  }
  return { counts, errors };
}
