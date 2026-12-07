// GENERATED COPY of ttt-preseason-agent/src/departments/insurance/claim.ts (commit 409c99f). Do not edit here:
// change the source and run scripts/sync-insurance-package.sh. Replaced by the shared package in TTTFG-4830.
// TTTFG-5168: one claim turn on WhatsApp. Runs the walkthrough (walkthrough.ts), then carries out what it asks:
// reads the client and their policies, opens the riivo_claim, sets its owner, sends the acknowledgement template and
// writes the agent actions. Every outbound text goes through the claim-outcome gate (gate.ts).
//
// Seam for tests: ClaimPorts. Dataverse, WhatsApp and the clock are faked there. The real adapters come with
// TTTFG-4885 (riivo_claim, riivo_provider.riivo_assistnumber) and the SPEC-05 story that loads department packages
// into Tina (epic TTTFG-4830).
import { blockedBy, claimGate } from './gate';
import {
  advance, askedKey, atNight, CLAIM_CATEGORIES, complete, incidentLabel, isGeyser, isTheft, partiesNotAsked, PAUSED_TEXT, sastParts, start, STOP_AGAIN, STOP_QUESTION,
  STOPPED_TEXT, VOICE_OR_TEXT,
  type Answer, type ClaimType, type Effect, type Fact, type Facts, type FollowUpReason, type Policy, type Say, type Step, type WalkthroughState,
} from './walkthrough';

export const DEPARTMENT = 'Insurance and Advice';

/** TTTFG-5200: every claim pack Follow-up starts so (riivo_name), so a failure that repeats is raised once. */
export const PACK_FOLLOW_UP = 'Claim pack for ';

/** The riivo_policy owner as Dataverse has it. */
export type PolicyOwner = { kind: 'user'; id: string; firstName: string; enabled: boolean } | { kind: 'team'; id: string; name: string };

/**
 * Who owns the claim and its follow-ups. `name` is for the CRM and the broker's own texts: TTT asked (28 Oct 2026) that
 * Tina never names the person to the client (CLIENT_BROKER).
 */
export interface Owner { kind: 'user' | 'team'; id: string; name: string }

/** TTTFG-4830 (28 Oct 2026, TTT's feedback): who Tina says looks after the claim. Never the broker's own name. */
export const CLIENT_BROKER = 'your broker';

/** TTTFG-5168 step 10: the policy's broker. A team, a disabled user or no owner gives the Insurance and Advice team. */
export function claimOwner(policyOwner: PolicyOwner | null, team: { id: string; name: string }): Owner {
  if (policyOwner?.kind === 'user' && policyOwner.enabled) return { kind: 'user', id: policyOwner.id, name: policyOwner.firstName };
  return { kind: 'team', id: team.id, name: team.name };
}

/** The riivo_claim row (TTTFG-4885). Dataverse sets the claim reference (riivo_name, CLM-{SEQNUM:6}). */
export interface ClaimRow {
  contactId: string;
  policyId: string;
  providerId: string;
  /** TTTFG-5188 AC 4: on an email claim, a detail the email doesn't state stays blank, so these may be absent. */
  claimType?: ClaimType;
  reportedOn: string;
  /** TTTFG-5562: not yet known on a claim opened for the guided form, which asks them. */
  incidentAt?: string;
  place?: string;
  description?: string;
  thirdParties?: boolean;
  thirdPartyDetails?: string;
  saps?: boolean;
  injuries?: boolean;
  injuryDetails?: string;
  /** TTTFG-5935: 'Claim link', a claim the client opened on TTT's shareable claim link (no WhatsApp conversation). */
  channel: 'WhatsApp' | 'Email' | 'Claim link';
  status: 'FNOL logged';
  lastClientMessageOn: string;
  owner: Owner;
}

/** A riivo_agentaction row: the audit trail (SPEC-04 "AI governance") and the follow-ups (SPEC-05 "Follow-ups"). */
export interface AgentActionRow {
  /** TTTFG-5267: a row id from a key, so a second write with it is refused. Absent: Dataverse gives it one. */
  id?: string;
  kind: 'Created' | 'Follow-up';
  department: typeof DEPARTMENT;
  owner: Owner;
  regarding: { table: 'riivo_claim' | 'riivo_request'; id: string };
  /** The client (riivo_agentaction.riivo_client), so the row shows on the client's record and in My Day. */
  contactId?: string;
  detail: string;
  /** A Follow-up a person must act on now: Urgent, due within 2 working hours. */
  urgent?: true;
  /**
   * TTTFG-5299 AC 7: a Created row that stays open for a person to see in My Day (roadside help: the broker sees that
   * their client needed help). Absent: a Created row is written done, a record of what the agent did.
   */
  open?: true;
  /**
   * TTTFG-4830: why it is urgent (riivo_urgencyreason), when it isn't the 5168 one (someone hurt, no assist number).
   * TTTFG-5299: on an open Created row, why it is in My Day.
   */
  urgencyReason?: string;
  /** TTTFG-5212: the channel the row is about (riivo_channel). Absent: WhatsApp, Tina's. Null: the claim has none (TTTFG-5208). */
  channel?: 'WhatsApp' | 'Email' | null;
  /** TTTFG-5188: the Outlook thread the row came from (riivo_conversationid), so a later email in it finds the claim. */
  conversationId?: string;
  /** TTTFG-5188: riivo_subject, when it isn't a template's name and version. */
  subject?: string;
  at: string;
  /**
   * For a template send: which template and which version went out, and the text exactly as sent. For a Follow-up in
   * fixed wording (TTTFG-5212's broker steps): which wording and version, with no text.
   */
  template?: { name: string; version: string; text?: string };
}

/**
 * TTTFG-4830 (28 Oct 2026): an answer the client can tap instead of typing (a WhatsApp reply button or list row).
 * `reply`: what the tap says, read like a typed reply (default: the title). The host shows them as it can: buttons for
 * up to three short ones, a list for more, or numbered lines under the text.
 */
export interface Choice { title: string; description?: string; reply?: string }

export type Outbound =
  /** `choices` (TTTFG-4830): the message asks one closed question, and these answer it. */
  | {
    kind: 'text'; text: string; choices?: Choice[];
    /** TTTFG-5562: the message carries a link, as a button where WhatsApp can show one. */
    link?: { url: string; label: string };
  }
  /**
   * `params` (TTTFG-5212): the template's variables, in order, when it goes out as an approved WhatsApp template (the
   * morning reminder, always). Without them the client is inside the 24-hour window: send `text`.
   */
  /** `buttonUrl`: the template has a URL button ("Add missing items"), and this is where it goes: the host sends the part Meta's button takes. */
  | { kind: 'template'; name: string; version: string; text: string; params?: string[]; buttonUrl?: string };

export interface ClaimPorts {
  /** The contact whose WhatsApp number this is, or null. Never an ID-number lookup. */
  contactByWhatsApp(phone: string): Promise<{ id: string; firstName: string } | null>;
  /** The contact's riivo_policy rows with an active status, with the provider name and riivo_assistnumber. Read only. */
  activePolicies(contactId: string): Promise<Policy[]>;
  policyOwner(policyId: string): Promise<PolicyOwner | null>;
  /** The Insurance and Advice fallback team. */
  insuranceTeam(): Promise<{ id: string; name: string }>;
  /** Creates the riivo_claim and reads it back for its reference. */
  createClaim(row: ClaimRow): Promise<{ id: string; reference: string }>;
  /** Writes a riivo_agentaction. A Follow-up comes back with its due date (the next working day). */
  createAgentAction(row: AgentActionRow): Promise<{ id: string; dueOn?: string }>;
  send(to: string, message: Outbound): Promise<void>;
}

export interface Conversation {
  /** The sender's WhatsApp number. */
  phone: string;
  /** The Tina request (riivo_request) this conversation belongs to. */
  requestId: string;
  /** The Insurance and Advice online sign-up link, for the unknown-number reply. */
  signUpLink: string;
  /**
   * TTTFG-4830 (28 Oct 2026): a TTT number the client can call about the claim (the host's setting). Not said since
   * TTTFG-5299 (9 Nov 2026): a claim that isn't about a car gets no number to call. Kept so the hosts still compile.
   */
  contactNumber?: string;
}

/** The AI disclosure, the same words on WhatsApp and by email. */
export const AI_HANDLING_LINE = 'TTT uses AI tools to enhance your experience. Your claim will be reviewed by a broker at TTT.';

/**
 * TTTFG-5168 AC 8: the acknowledgement. Fixed text filled with CRM data; Claude writes none of it, because the AI
 * disclosure is a POPIA and TCF requirement and a generated acknowledgement drops or rewords it on some runs.
 * DRAFT WORDING: riivo drafts it, the Insurance and Advice department approves it (decision D11, 12 October 2026), and
 * the approved text replaces this one with a new version before go-live.
 */
export const FNOL_TEMPLATE = {
  name: 'Claim - FNOL logged',
  // draft-2 (TTTFG-4830, 28 Oct 2026): shorter, with the reference in bold. The next question follows in the same message.
  // draft-3 (28 Oct 2026, TTT's feedback): no broker's name, and the AI disclosure in the words TTT asked for. TTT is the
  // broker, not the insurer, so it never "makes every decision" about the claim.
  version: 'draft-3',
  approved: false,
  render: (v: { firstName: string; reference: string }) =>
    `Thanks${v.firstName ? ` ${v.firstName}` : ''}, your claim is logged. Your claim reference is *${v.reference}*.\n\n${AI_HANDLING_LINE}`,
} as const;

/** SPEC-05 "Unknown numbers": the one reply an unknown number gets. */
export const unknownNumberText = (signUpLink: string) =>
  "I can't find this number on our system. If you're already a TTT client, please email us from the address we have on file. " +
  `If you're new, you can sign up here: ${signUpLink}`;

const FACT_QUESTIONS: Record<Fact, string> = {
  claimType: 'What kind of claim is it?',
  description: 'Please tell me in your own words what happened.',
  incidentAt: 'On what date and at roughly what time did it happen?',
  incidentDate: 'On what date did it happen?',
  incidentTime: 'At roughly what time did it happen?',
  place: 'Where did it happen?',
  thirdParties: 'Was anyone else involved?',
  thirdPartyDetails: 'Please send me their details, for example their name and phone number.',
  saps: 'Were the police (SAPS) involved?',
  injuries: 'Was anyone injured?',
  injuryDetails: 'I am sorry to hear that. Who was hurt, and what happened to them?',
  // TTTFG-4830 (28 Oct 2026, TTT's feedback): asked first on a burst geyser, with taps.
  contractor: "Would you like your insurer to send a plumber, or would you rather use your own? It's usually best to let the insurer send one.",
  timeUnknown: 'At roughly what time did it happen?',
};

/** TTTFG-4830: the kinds of claim Tina words her questions for. 'geyser' (28 Oct 2026): a burst geyser or pipe. */
export type ClaimKind = 'motor' | 'windscreen' | 'motor-theft' | 'hijacking' | 'home' | 'geyser' | 'home-theft' | 'lost-item' | 'stolen-item' | 'other';

export function claimKind(f: Facts, opening?: string): ClaimKind {
  switch (f.claimType) {
    case 'Motor accident': return 'motor';
    case 'Windscreen': return 'windscreen';
    case 'Motor theft': return 'motor-theft';
    case 'Hijacking': return 'hijacking';
    case 'Property loss or damage': return isTheft(f, opening) ? 'home-theft' : isGeyser(f, opening) ? 'geyser' : 'home';
    case 'Portable possessions': return isTheft(f, opening) ? 'stolen-item' : 'lost-item';
    default: return isTheft(f, opening) ? 'home-theft' : 'other';
  }
}

const THEFT_DETAILS = 'What do you know about who did it? For example a name, what they looked like, or anyone who saw it. Say "nothing" if you don\'t know.';
const SOMEONE_ELSE_AT_HOME = 'Was anyone else involved, or did someone else cause it? For example a contractor or a neighbour.';
const REPORTED = 'Have you reported it to the police (SAPS)?';
const WHEN_THEFT = 'On what date and at roughly what time did it happen? If you only noticed later, when did you notice?';

/**
 * TTTFG-4830: each question in words that fit the claim. "For example another driver" after a break-in, or "where did
 * it happen" for a burst geyser, reads as if Tina wasn't listening. Anything not listed uses FACT_QUESTIONS.
 */
const BY_KIND: Record<ClaimKind, Partial<Record<Fact, string>>> = {
  motor: {
    description: 'Please tell me in your own words what happened, for example how the cars hit each other.',
    place: 'Where did it happen? For example the street and suburb, or the road and the nearest exit.',
    thirdParties: 'Was anyone else involved, for example another driver?',
    thirdPartyDetails: 'Please send me their details, for example their name, phone number and vehicle registration.',
    // 2 Nov 2026: every accident gets the SAPS step, so the question is whether they've reported it yet.
    saps: REPORTED,
  },
  windscreen: {
    description: 'What happened to the glass? For example a stone hit the windscreen on the highway.',
    place: 'Where did it happen? For example the road you were on.',
  },
  'motor-theft': {
    description: 'Please tell me in your own words what happened, for example where the car was parked and when you noticed it was gone.',
    incidentAt: WHEN_THEFT,
    place: 'Where was the car when it was taken?',
    thirdPartyDetails: THEFT_DETAILS,
    saps: REPORTED,
  },
  hijacking: {
    description: "I'm sorry this happened to you. Please tell me in your own words what happened.",
    place: 'Where were you when it happened?',
    thirdPartyDetails: 'What do you know about the people who did it? For example how many there were, what they looked like, or their vehicle. Say "nothing" if you don\'t know.',
    saps: REPORTED,
    injuries: 'Was anyone hurt?',
  },
  home: {
    description: 'Please tell me in your own words what happened and what was damaged.',
    place: 'What is the address of the property?',
    thirdParties: SOMEONE_ELSE_AT_HOME,
  },
  geyser: {
    description: 'Please tell me in your own words what happened and what was damaged, for example "the geyser burst and flooded the bathroom".',
    place: 'What is the address of the property?',
    thirdParties: SOMEONE_ELSE_AT_HOME,
  },
  'home-theft': {
    description: 'Please tell me in your own words what happened: how they got in and what was taken.',
    incidentAt: WHEN_THEFT,
    place: 'What is the address of the property?',
    thirdPartyDetails: THEFT_DETAILS,
    saps: REPORTED,
  },
  'lost-item': {
    description: 'Please tell me in your own words what happened and what was lost.',
    incidentAt: 'On what date and at roughly what time did you last have it?',
    place: 'Where were you when you lost it?',
    saps: 'Have you reported the loss to the police (SAPS)?',
  },
  'stolen-item': {
    description: 'Please tell me in your own words what happened and what was taken.',
    incidentAt: WHEN_THEFT,
    place: 'Where were you when it was taken?',
    thirdPartyDetails: THEFT_DETAILS,
    saps: REPORTED,
  },
  other: {},
};


/**
 * TTTFG-4830: what to gather while the client is still at the scene, by kind of claim, sent once the kind is known
 * (walkthrough.ts), so they have it all before the questions start. One short line each, the thing to get in bold.
 * `towLine`: a car that may need a tow, so the insurer's assist line is given for it (when it's on file).
 * DRAFT WORDING (decision D11): the Insurance and Advice department approves it before go-live.
 */
const EASIER = 'They make your claim easier:';
/**
 * `note` (TTTFG-4830, 28 Oct 2026): a line after the list. TTTFG-5299 (9 Nov 2026): only a car gets a number to call (the
 * tow line); the burst geyser's assist line and TTT's number are gone, and no list names 10111.
 */
export const ON_SCENE: Record<ClaimKind, { lead: string; items: string[]; towLine?: true; note?: string }> = {
  motor: {
    lead: `While you're still at the scene, try to get these. ${EASIER}`, towLine: true,
    items: [
      "The other car's *registration number*",
      "The other driver's *name, number and insurer*, and a photo of their *licence*",
      '*Photos* of both cars, the damage and the road',
      'Names and numbers of anyone who *saw it*',
      'If the police come: the *accident report (AR) number*',
    ],
  },
  windscreen: {
    lead: `While you're still there, try to get these. ${EASIER}`,
    items: [
      '*Photos* of the damaged glass, close up and from further away',
      'If a truck threw something up: its *registration* or company name',
      '*Where* it happened: the road, and the nearest exit or landmark',
    ],
  },
  'motor-theft': {
    lead: `As soon as you can, try to do these. ${EASIER}`,
    items: [
      'Call your *tracking company* now, if the car has one',
      'Report it to the *police (SAPS)* and get the case number',
      '*Photos* of where the car was parked, and of any broken glass',
      'Ask security at the building or centre for the *CCTV footage*',
      'Keep your *parking ticket*, if you have one',
      'Names and numbers of anyone who *saw anything*',
    ],
  },
  hijacking: {
    lead: `Once you're safe, try to do these. ${EASIER}`,
    items: [
      'Report it to the *police (SAPS)* and get the case number',
      'Call your *tracking company* now, if the car has one',
      'Write down what you remember: *how many* there were, what they looked like, and their car',
      '*Which way* they went',
      'Names and numbers of anyone who *saw it*',
    ],
  },
  home: {
    lead: `If you're at the property, try to do these. ${EASIER}`,
    items: [
      "*Stop more damage* if it's safe, for example turn off the water or the electricity",
      'Take *photos* of the damage before you clean up or fix anything',
      '*Keep the damaged items*: the assessor may want to see them',
    ],
  },
  geyser: {
    lead: `If you're at the property, try to do these. ${EASIER}`,
    items: [
      "*Turn off the water* at the mains, and *switch off the geyser* at the electrical box, if it's safe",
      'Take *photos* of the damage before you clean up',
      '*Keep the damaged items*: the assessor may want to see them',
    ],
  },
  'home-theft': {
    lead: `If you're at the property, try to do these. ${EASIER}`,
    items: [
      "*Don't touch anything* until the police have been",
      'Report it to the *police (SAPS)* and get the case number',
      '*Photos* of how they got in, and of the rooms',
      "A *list of what's missing*",
      'Your *alarm or armed response* report, and any CCTV footage',
      'Names and numbers of anyone who *saw anything*',
    ],
  },
  'lost-item': {
    lead: `As soon as you can, try to do these. ${EASIER}`,
    items: [
      'Ask at *lost and found* or security, and note who you spoke to',
      "For a phone: ask your network to *block the SIM*, and note the *IMEI number* (it's on the box)",
      'Report the loss to the *police (SAPS)* and get the reference number',
      "*Proof it's yours*: the receipt, the box, or a photo of you with it",
    ],
  },
  'stolen-item': {
    lead: `If you're still where it happened, try to do these. ${EASIER}`,
    items: [
      'Report it to the *police (SAPS)* and get the case number',
      'Ask security at the shop or centre for the *CCTV footage*',
      "For a phone: ask your network to *block the SIM and the phone* (they'll need the IMEI number on the box)",
      'Names and numbers of anyone who *saw it*',
    ],
  },
  other: {
    lead: `While you're still there, try to get these. ${EASIER}`,
    items: [
      '*Photos* of the damage and of where it happened',
      'Names and numbers of anyone *involved or who saw it*',
      '*Keep anything damaged*: the assessor may want to see it',
    ],
  },
};

/** TTTFG-4830: the end of the on-scene message: why the questions come, and the "Ready" the client taps to start them. */
export const READY_TEXT = "Next, I'll ask about what happened. Your insurer needs the answers for your claim. Tap *Ready* to begin.";

/**
 * TTTFG-4830: the on-scene checklist for this claim, then READY_TEXT. A car that may need a tow gets the insurer's
 * assist line for it, when it's on file.
 */
export function onSceneText(state: WalkthroughState): string {
  const c = ON_SCENE[claimKind(state.facts, state.opening)];
  const policy = state.policies.find((p) => p.id === state.policyId);
  const number = policy?.assistNumber?.trim();
  const tow = c.towLine && number ? `Need a tow? Call ${policy!.insurer} on ${number}. Don't use a tow truck you didn't call.` : undefined;
  return [c.lead, c.items.map((item, i) => `${i + 1}. ${item}`).join('\n'), ...(tow ? [tow] : []), ...(c.note ? [c.note] : []), READY_TEXT]
    .join('\n\n');
}

const EXAMPLE_TIME = 'Your best estimate is fine, for example "about 11pm" or "around 6 in the morning".';

const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

/**
 * TTTFG-4830: the question again, never in the same words. `n`: how often it was asked before (1 = second time). Three
 * other wordings each, in turn: the first adds an example, the next ones ask for less ("what's the closest you can
 * say"), so a client stuck on a question gets a different way in each time.
 */
function askedAgain(fact: Fact, f: Facts, n: number, opening?: string): string {
  const base = BY_KIND[claimKind(f, opening)][fact] ?? FACT_QUESTIONS[fact];
  // TTTFG-4830 (QC): no "Sorry, I didn't catch that" here: a question asked again isn't always one Tina couldn't read.
  // When it is, walkthrough.ts says so first (NOT_UNDERSTOOD).
  const yesNo = [`${base} Please just answer yes or no.`, `${base} Yes or no?`, `Just a yes or a no, please: ${lowerFirst(base)}`];
  const ways: Record<Fact, string[]> = {
    incidentTime: [
      `Thanks. Roughly what time was that? ${EXAMPLE_TIME}`,
      'What\'s the closest you can say, for example "after 10pm" or "between 1 and 3am"? A rough time is enough: your broker will confirm it with you.',
      'Was it in the morning, the afternoon, the evening or at night, and roughly what time? For example "evening, around 7".',
    ],
    incidentDate: [
      'Thanks. And on what date was that? For example "yesterday" or "Saturday the 18th".',
      'Which day was it? For example "last Friday" or "the 18th".',
      'Roughly which day was it? For example "last Monday".',
    ],
    incidentAt: [
      `On what date did it happen, and roughly what time? ${EXAMPLE_TIME}`,
      'When did it happen? The day and a rough time is all I need, for example "Friday night, after 10pm".',
      'Which day was it, and was it in the morning, the afternoon, the evening or at night?',
    ],
    place: [`${base} An address, a street and suburb, or a place like a shopping centre is fine.`, 'Where was it? A street, a suburb or a landmark is fine.', 'Which suburb or town was it in?'],
    description: [
      'Could you tell me a bit more about what happened, in a sentence or two?',
      'In a sentence or two, what happened?',
      'A short answer is fine, for example "my phone was taken from my bag at the mall". What happened?',
    ],
    claimType: [
      'Which of these is closest: a car accident, a stolen car, a hijacking, a windscreen, damage or loss at home, or something you carry with you that was lost or stolen?',
      'Is the claim about your car, your home, or something you carry with you?',
      'In a few words, what is the claim for? For example "my car was hit" or "my phone was stolen".',
    ],
    thirdParties: yesNo,
    saps: yesNo,
    injuries: yesNo,
    thirdPartyDetails: [
      `${base.replace(/^Please send me/, 'Could you send me')}${/nothing/.test(base) ? '' : ' Even a little helps.'}`,
      'Anything you know helps, for example a name, a phone number or a description. If you know nothing, just say "nothing".',
      'What do you know about them? A few words is fine, or "nothing".',
    ],
    injuryDetails: ['Who was hurt, and how? A short description is fine.', 'Who was hurt? For example "my passenger, a cut on the arm".', 'In a few words, who was hurt and how badly?'],
    contractor: [
      'Should your insurer send a plumber, or will you use your own? Please tap one.',
      'Would you like your insurer to send a plumber? Please tap one.',
      'Insurer\'s plumber, or your own? Please tap one.',
    ],
    timeUnknown: [base, base, base],
  };
  return ways[fact][(n - 1) % 3];
}

/** TTTFG-4830: the details questions, as the "If yes to N:" line under their yes/no. */
const INJURY_DETAILS_IF_YES = 'who was hurt, and what happened to them?';
const thirdPartyDetailsIfYes = (state: WalkthroughState) => {
  const q = BY_KIND[claimKind(state.facts, state.opening)].thirdPartyDetails ?? FACT_QUESTIONS.thirdPartyDetails;
  return lowerFirst(q);
};

/** "Monday 27 October", for a YYYY-MM-DD date. */
const dayWords = (date: string) =>
  new Date(`${date}T12:00:00+02:00`).toLocaleDateString('en-GB', { timeZone: 'Africa/Johannesburg', weekday: 'long', day: 'numeric', month: 'long' });

/** One question, in words for this claim; asked before (`n` > 0): in other words. */
function factQuestion(fact: Fact, f: Facts, n = 0, opening?: string): string {
  if (n > 0) return askedAgain(fact, f, n, opening);
  // TTTFG-4830 (28 Oct 2026, TTT's feedback: "no date asked"): a date Tina worked out from "this afternoon" is said, so
  // the client can see it and put it right (clients often report it a day later). "Last night" is the night of that
  // date, so "around 2am" is read as the early hours after it (understand.ts).
  if (fact === 'incidentTime' && f.incidentDate) {
    return `At roughly what time did it happen on ${atNight(`${f.description ?? ''} ${opening ?? ''}`) ? 'the night of ' : ''}${dayWords(f.incidentDate)}?`;
  }
  return BY_KIND[claimKind(f, opening)][fact] ?? FACT_QUESTIONS[fact];
}

/** TTTFG-4830 (28 Oct 2026): how the summary and Tina's lines name a claim type. TTT calls a phone claim "All risk". */
export function claimLabel(t: ClaimType | undefined): string {
  return t === 'Portable possessions' ? 'All risk (an item you carry)' : t ?? '';
}

const yesNo = (b: boolean | undefined) => (b ? 'Yes' : 'No');
const when = (iso: string) => {
  const t = Date.parse(iso);
  const day = (ms: number, o: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'Africa/Johannesburg', ...o });
  // TTTFG-4830: midnight said plainly, so the client can see which night was recorded.
  if (sastParts(iso).time === '00:00') {
    const before = t - 60_000;
    const sameMonth = day(before, { month: 'long' }) === day(t, { month: 'long' });
    return `the night of ${day(before, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'long' })} to ${day(t, { day: 'numeric', month: 'long', year: 'numeric' })}, at midnight`;
  }
  return new Date(t).toLocaleString('en-GB', { timeZone: 'Africa/Johannesburg', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

/** How a policy is named to the client: "Discovery Insure Motor policy (DI-1)". TTTFG-5299: roadside's taps use it too. */
export const describe = (p: Policy) => `${p.insurer} ${p.product} policy (${p.policyNumber})`;

/**
 * Default wording for a question. Plain and short; Claude may phrase it instead (never for the fixed messages).
 * `tries` (TTTFG-4830): how often each question was asked before, so a second ask is never the same words.
 */
export function question(step: Step, missing: Fact[], state: WalkthroughState, correcting = false, tries: Record<string, number> = {}): string {
  if (correcting) {
    return missing.length ? `What should it be? ${missing.map((f) => factQuestion(f, state.facts, 0, state.opening)).join(' ')}` : 'Sorry about that. What should I change?';
  }
  const again = tries[step] ?? 0;
  switch (step) {
    case 'policy': {
      // 6 Nov 2026: what happened goes in front of each policy ("Theft – Hybrid Household policy (HY-1)").
      const label = incidentLabel(state.facts, state.opening);
      const list = state.policies.map((p, i) => `${i + 1}. ${label ? `${label} – ` : ''}${describe(p)}`).join('\n');
      const one = state.policies.length === 1 ? describe(state.policies[0]) : '';
      if (one) {
        // 6 Nov 2026: Tina worked out from what happened which policy it goes on (the client's others don't fit it).
        const suggest = label && state.allPolicies && !state.policyChecked ? `That sounds like a claim on your ${one}. Is that right?` : '';
        return [suggest || `Is this claim about your ${one}?`, `Sorry, I just need to check: is this claim about your ${one}? Please answer yes or no.`,
          `Is it your ${one}? Yes or no?`][again ? ((again - 1) % 2) + 1 : 0];
      }
      // TTTFG-4830: the policies are also the choices the client taps (policyChoices), so the first ask needn't list them.
      // 6 Nov 2026: what happened is asked first, so the question names it, and so does each policy to pick from.
      return [label ? `Which policy should your ${label.toLowerCase()} claim go on?` : 'Which policy is this claim about?', `Which one is it? Please pick it from the list, or reply with its number:\n${list}`,
        `Please reply with 1${state.policies.length > 1 ? `, 2${state.policies.length > 2 ? ' or another number' : ''}` : ''}:\n${list}`][again ? ((again - 1) % 2) + 1 : 0];
    }
    case 'ready':
    case 'danger':
      return ["No problem, take your time. Tap *Ready* when you're ready to begin.", "Tap *Ready* whenever you're ready, and I'll ask my questions."][again ? (again - 1) % 2 : 0];
    case 'summary':
      return again
        ? [`Is everything in the summary above correct? ${SUMMARY_ASK}`, `Is that all correct? ${SUMMARY_ASK}`][(again - 1) % 2]
        : summary(state);
    default: {
      // 18 Nov 2026: the kind of claim is Tina's first question, before the policy, picked from CLAIM_CATEGORY_CHOICES.
      if (step === 'claim-type' && !state.policyId) {
        const n = tries[askedKey('claimType')] ?? 0;
        return n ? CATEGORY_AGAIN[(n - 1) % CATEGORY_AGAIN.length] : CATEGORY_QUESTION;
      }
      // TTTFG-4830: a yes/no asked for the first time brings its details question with it ("If yes to 1: please send me
      // their details"), so the yes and the details can come in one reply. Two or more questions are numbered, so the
      // client can answer by number, with a blank line between them so each stands out. A yes/no asked on its own is
      // tapped (Yes or No buttons), so its details are asked after a yes.
      const parts: string[] = [];
      for (const f of missing) {
        const n = tries[askedKey(f)] ?? 0;
        parts.push(factQuestion(f, state.facts, n, state.opening));
        const details = f === 'thirdParties' ? thirdPartyDetailsIfYes(state) : f === 'injuries' ? INJURY_DETAILS_IF_YES : undefined;
        if (details && n === 0 && missing.length > 1) parts.push(`If yes to ${parts.length}: ${details}`);
      }
      // "Thanks." belongs at the start of the message, once, not in the middle of it.
      const thanks = parts.some((p) => p.startsWith('Thanks. '));
      const clean = parts.map((p) => p.replace(/^Thanks\. /, ''));
      const many = clean.length > 1;
      const text = many ? clean.map((p, i) => `${i + 1}. ${p}`).join('\n\n') : clean.join(' ');
      // TTTFG-4830 (voice notes): the first "what happened" says they can answer by voice note.
      const voice = missing.includes('description') && !(tries[askedKey('description')] ?? 0) ? `${many ? '\n\n' : ' '}${VOICE_OR_TEXT}` : '';
      return `${thanks ? `Thanks.${many ? '\n\n' : ' '}` : ''}${text}${voice}`;
    }
  }
}

/** SPEC-04 step 10: read back a summary for the client to confirm. TTTFG-4830: each label in bold, the question last. */
export function summary(state: WalkthroughState): string {
  const f = state.facts;
  const p = state.policies.find((x) => x.id === state.policyId)!;
  // TTTFG-4830 (28 Oct 2026): what Tina didn't ask (it never fits this kind of claim) isn't read back either, unless the
  // client said otherwise themselves (the glass cut them).
  const skipped = partiesNotAsked(f, state.opening);
  const theft = isTheft(f, state.opening);
  const plumber = { insurer: 'your insurer to send one', own: 'your own', 'not-known': 'not decided yet' } as const;
  const lines = [
    `*Policy:* ${p.insurer} ${p.product}`,
    `*Claim:* ${claimLabel(f.claimType)}`,
    `*When:* ${f.incidentAt ? `${f.timeUnknown ? when(f.incidentAt).replace(/,? (at )?\d{2}:\d{2}$/, '') : when(f.incidentAt)}${f.timeUnknown ? ' (time not known)' : ''}` : ''}`,
    `*Where:* ${f.place}`,
    `*What happened:* ${f.description}`,
    ...(f.contractor ? [`*Plumber:* ${plumber[f.contractor]}`] : []),
    // 16 Nov 2026: a windscreen isn't asked who else was involved, so it isn't read back unless the client said.
    ...(f.claimType === 'Windscreen' && f.thirdParties === undefined ? [] : [
      theft ? `*Who did it or saw it:* ${f.thirdPartyDetails ?? 'not known'}` : `*Anyone else involved:* ${yesNo(f.thirdParties)}${f.thirdPartyDetails ? ` (${f.thirdPartyDetails})` : ''}`,
    ]),
    ...(skipped.saps === false && !f.saps ? [] : [theft ? `*Reported to the police (SAPS):* ${yesNo(f.saps)}` : `*Police (SAPS) involved:* ${yesNo(f.saps)}`]),
    ...(skipped.injuries === false && !f.injuries ? [] : [`*Anyone injured:* ${yesNo(f.injuries)}${f.injuryDetails ? ` (${f.injuryDetails})` : ''}`]),
  ];
  return ["Here's what I have:", lines.join('\n'), `Is it all correct? ${SUMMARY_ASK}`].join('\n\n');
}

/**
 * TTTFG-4830 (28 Oct 2026): the summary has one tap, for "correct"; a change is typed (or spoken), with the new value,
 * so no extra "What should I change?" turn is needed.
 */
const SUMMARY_ASK = "Tap *Yes, that's correct*, or type what needs to change.";

/** TTTFG-4830: the client started on another incident in the middle of this one. */
export const ONE_AT_A_TIME_TEXT = "Let's finish this claim first. When we're done, send me the details of the other one and I'll start a new claim for it.";
/** TTTFG-4830: a question asked twice without an answer. */
export const NOT_KNOWN_TEXT = 'No problem, your broker will check that with you.';

/** TTTFG-4830 (28 Oct 2026): the taps for each closed question of the walkthrough. */
export const YES_NO: Choice[] = [{ title: 'Yes' }, { title: 'No' }];
export const READY: Choice[] = [{ title: 'Ready' }];
/** TTTFG-4830 (QC): "Would you like me to stop?" (understand.ts reads these taps without a model). */
export const STOP_CHOICES: Choice[] = [{ title: 'Stop here' }, { title: 'Carry on' }];
/** TTTFG-4830 (28 Oct 2026): the taps for a burst geyser's plumber question. */
export const CONTRACTOR_CHOICES: Choice[] = [{ title: "Insurer's plumber" }, { title: 'My own plumber' }];
const SUMMARY_CHOICES: Choice[] = [{ title: "Yes, that's correct" }];
/** The kinds of claim in the client's words; Claude reads the tap as one of CLAIM_TYPES. */
export const CLAIM_TYPE_CHOICES: Choice[] = [
  { title: 'Car accident' },
  { title: 'Stolen car' },
  { title: 'Hijacking' },
  { title: 'Windscreen or glass' },
  { title: 'Damage or theft at home', description: 'For example a burst geyser, a storm or a break-in' },
  { title: 'Lost or stolen item', description: 'Something you carry, like a phone, a laptop or a bag' },
  { title: 'Something else' },
];
/**
 * 6 Nov 2026: the first question for a client with more than one policy, answered in their own words (no taps). Since
 * 18 Nov 2026 only a conversation saved before then can still be waiting on it; CATEGORY_QUESTION took its place.
 */
export const INCIDENT_FIRST_QUESTION = 'What happened? Just tell me in a few words, for example "someone crashed into my car" or "someone stole my TV".';

/** 18 Nov 2026: the four kinds of claim (walkthrough.ts CLAIM_CATEGORIES), tapped before the policy. */
export const CLAIM_CATEGORY_CHOICES: Choice[] = CLAIM_CATEGORIES.map(({ title, description }) => ({ title, description }));
/** 18 Nov 2026: Tina's first question when the client hasn't said what happened ("I'd like to open an insurance claim"). */
export const CATEGORY_QUESTION = 'What is your claim for? Please pick one from the list.';
/** 18 Nov 2026: the same question again, after a reply that didn't say. Typed words still work. */
const CATEGORY_AGAIN = [
  'Which of these is it: a car accident, a stolen or hijacked car, a windscreen, or your home or belongings? Tap one, or tell me in a few words.',
  'Is the claim about your car, your windscreen, or your home and belongings? Please tap one from the list.',
];

/** An insurer's name without "Ltd" or "(Pty) Ltd", so it fits a tap after what happened ("Theft – Santam"). */
export const shortInsurer = (name: string) => name.replace(/\s*(\(Pty\)\s*)?(Ltd|Limited)\.?\s*$/i, '').trim() || name;

/** The most characters of a list row's title WhatsApp shows; a longer one is cut with "…" (Tina's ROW_TITLE, domain/claimsOutbox.ts). */
export const ROW_TITLE_MAX = 24;

/** Words an insurer's name can end in without being what tells it from another ("Discovery Insure", "Hollard Insurance"). */
const NAME_TAIL = new Set(['pty', '(pty)', 'ltd', 'limited', 'insurance', 'insure', 'insurers', 'insurer', 'assurance', 'holdings', 'group', 'company', 'co', 'sa', 'short', 'term', 'short-term']);

/**
 * 16 Nov 2026: the insurer's main name, for a list row's title, where the whole name does not fit: "Discovery Insure" is
 * "Discovery", "Momentum Short Term Insurance" is "Momentum", "Santam Ltd" is "Santam". A name that is only such words stays as it is.
 * The whole name stays in the line under the title (describe).
 */
export function mainInsurer(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  while (words.length > 1 && NAME_TAIL.has(words[words.length - 1].toLowerCase().replace(/\.$/, ''))) words.pop();
  return words.join(' ') || name.trim();
}

const clip = (t: string, max: number) => (t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`);
/** What happened, a little shorter, where the full label and the insurer's name would not fit in a title. */
const SHORT_LABEL: Record<string, string> = { 'Car accident': 'Accident', 'Damage at home': 'Home damage', 'Burst geyser': 'Geyser' };

/**
 * 16 Nov 2026: the title of a policy in the tap list, never more than the 24 characters WhatsApp shows. What happened and the
 * insurer ("Theft – Hybrid"); the name without "Ltd" when that fits, else the insurer's main name ("Car accident – Discovery").
 * The policy's number follows when it is asked for and fits. The insurer's name always stays whole: if what happened does not
 * fit beside it, its short form is tried ("Accident – Old Mutual"), and with no room for that the title is the insurer alone
 * ("Auto & General"). The whole policy goes in the line under the title (describe), which is also where a client tells two
 * policies at one insurer apart when the number does not fit.
 */
export function policyTitle(label: string, insurer: string, number?: string, max = ROW_TITLE_MAX): string {
  const names = [...new Set([shortInsurer(insurer), mainInsurer(insurer)])];
  const whats = label ? [...new Set([label, SHORT_LABEL[label]].filter((w): w is string => !!w))] : [''];
  for (const what of whats) {
    const lead = what ? `${what} – ` : '';
    const tries = [...(number ? names.map((n) => `${lead}${n} (${number})`) : []), ...names.map((n) => `${lead}${n}`)];
    const fits = tries.find((t) => t.length <= max);
    if (fits) return fits;
  }
  return clip(names[names.length - 1], max);
}

/**
 * The client's policies, by insurer; the tap says the policy's number in the list, as a typed reply would. 6 Nov 2026:
 * what happened goes in front ("Theft – Hybrid", "Theft – Momentum"), so the client sees which policy it goes on.
 * 16 Nov 2026: the title is the insurer's main name, so it is not cut ("Car accident – Discovery"); see policyTitle.
 */
const policyChoices = (state: WalkthroughState): Choice[] => {
  const label = incidentLabel(state.facts, state.opening);
  // Two policies with one insurer would read the same: their numbers tell them apart (in the title when it fits, else in the line under it).
  const twice = (p: Policy) => state.policies.filter((x) => policyTitle(label, x.insurer) === policyTitle(label, p.insurer)).length > 1;
  return state.policies.map((p, i) => ({
    title: policyTitle(label, p.insurer, twice(p) ? p.policyNumber : undefined),
    // The whole policy is in the line under the title, which WhatsApp shows in full.
    description: describe(p),
    reply: `${i + 1}. ${describe(p)}`,
  }));
};

/**
 * TTTFG-4830: what the client can tap to answer what this Say asks, or nothing when the answer is the client's own
 * words. A yes/no of the parties step is tapped only when it's asked on its own.
 */
export function choicesFor(say: Say, state: WalkthroughState | null): Choice[] | undefined {
  if (say.kind === 'on-scene') return READY;
  if (say.kind === 'stop-ask') return STOP_CHOICES;
  if (say.kind !== 'ask' || say.correcting || !state) return undefined;
  switch (say.step) {
    case 'policy':
      return state.policies.length === 1 ? YES_NO : policyChoices(state);
    case 'ready':
    case 'danger':
      return READY;
    case 'claim-type':
      // 18 Nov 2026: asked before the policy, the kind of claim is one of four taps.
      return state.policyId ? CLAIM_TYPE_CHOICES : CLAIM_CATEGORY_CHOICES;
    case 'summary':
      return SUMMARY_CHOICES;
    default:
      if (say.missing.length === 1 && say.missing[0] === 'contractor') return CONTRACTOR_CHOICES;
      return say.missing.length === 1 && ['thirdParties', 'saps', 'injuries'].includes(say.missing[0]) ? YES_NO : undefined;
  }
}

const FOLLOW_UP_DETAIL: Record<Exclude<FollowUpReason, 'client-question' | 'no-policy-for-claim'>, string> = {
  'no-active-policy': 'Client asked on WhatsApp to report a claim but has no active policy on the CRM. Please contact them.',
  'policy-not-on-file': 'Client asked on WhatsApp to report a claim on a policy that is not on the CRM. Please contact them.',
};

/** 18 Nov 2026: what kind of policy a claim needs, in the client's words ("a car policy"). */
const policyWord = (t?: ClaimType) => (t === 'Property loss or damage' || t === 'Portable possessions' ? 'a household' : 'a car');

/** 18 Nov 2026: the Follow-up for a client who picked a kind of claim none of their policies is for. */
export const noPolicyForClaimDetail = (t?: ClaimType) =>
  `Client asked on WhatsApp to report a ${claimLabel(t) || 'claim'} claim but has no active ${policyWord(t).replace(/^an? /, '')} policy on the CRM. Please contact them.`;

/** TTTFG-4830: the Follow-up for a client's question Tina leaves to a person. */
export const clientQuestionDetail = (question: string) =>
  `The client asked on WhatsApp: "${question}". Tina didn't answer it (it's about cover, payment or advice, or she couldn't). Please answer them.`;
/** TTTFG-4830: what Tina says when she leaves the client's question to a person. */
export const toBrokerText = () => `That's a good question for ${CLIENT_BROKER}. I've passed it on, and they'll get back to you.`;

export interface TurnResult {
  state: WalkthroughState | null;
  claim?: { id: string; reference: string; owner: Owner };
  /** The last text Tina sent this turn, so the next client message is read against the question it answers. */
  lastSent?: string;
}

/** One message from the client: { kind: 'start' } when Anchor first routes a claim here, else what Claude understood. */
export async function claimTurn(
  ports: ClaimPorts, conv: Conversation, state: WalkthroughState | null,
  /** `policyId` (TTTFG-5299 AC 8): the policy roadside help settled, so the claim goes on from it. */
  input: { kind: 'start'; facts?: Facts; opening?: string; guided?: boolean; policyId?: string } | Answer, now: Date,
): Promise<TurnResult> {
  const at = now.toISOString();
  let turn;
  let contactId = state?.contactId;
  if (input.kind === 'start' || !state) {
    const contact = await ports.contactByWhatsApp(conv.phone);
    contactId = contact?.id;
    turn = start(contact, contact ? await ports.activePolicies(contact.id) : [], input.kind === 'start' ? input.facts : undefined, input.kind === 'start' ? input.opening : undefined, input.kind === 'start' && input.guided,
      input.kind === 'start' ? input.policyId : undefined);
  } else {
    turn = advance(state, input as Answer);
  }
  const working = turn.state ?? state;

  // Follow-ups first: their due date goes into what Tina says.
  let passedOn: { owner: Owner; dueOn?: string } | undefined;
  for (const e of turn.effects.filter((x): x is Extract<Effect, { kind: 'follow-up' }> => x.kind === 'follow-up')) {
    const owner = await ownerFor(ports, e.to === 'broker' ? working?.policyId : undefined);
    const detail = e.reason === 'client-question' ? clientQuestionDetail(e.question ?? '')
      : e.reason === 'no-policy-for-claim' ? noPolicyForClaimDetail(e.claimType) : FOLLOW_UP_DETAIL[e.reason];
    const row = await ports.createAgentAction({
      kind: 'Follow-up', department: DEPARTMENT, owner, regarding: { table: 'riivo_request', id: conv.requestId }, contactId, detail, at,
    });
    if (e.to === 'team') passedOn = { owner, dueOn: row.dueOn };
  }

  let lastSent: string | undefined;
  for (const say of turn.say) {
    const st = turn.state ?? working;
    lastSent = await sendText(ports, conv, render(say, st, conv, passedOn), null, at, contactId, choicesFor(say, st));
  }

  if (turn.effects.some((e) => e.kind === 'open-claim')) {
    // TTTFG-5562: for the guided form, the policy and the kind of claim are enough: the form asks the rest.
    const from = turn.state?.guided ? turn.state : state;
    if (!from || !(from.guided ? from.policyId && from.facts.claimType : complete(from))) throw new Error('TTTFG-5168: open-claim before the walkthrough is complete');
    const claim = await openClaim(ports, conv, from as WalkthroughState & { policyId: string }, at);
    return { state: null, claim, lastSent: claim.text };
  }
  return { state: turn.state, lastSent };
}

/** Who owns a follow-up: the policy's broker, else the Insurance and Advice team (claimOwner). TTTFG-5299: roadside's rows too. */
export async function ownerFor(ports: ClaimPorts, policyId: string | undefined): Promise<Owner> {
  const team = await ports.insuranceTeam();
  return claimOwner(policyId ? await ports.policyOwner(policyId) : null, team);
}

/**
 * TTTFG-5935 AC 9: the client opened a claim on TTT's shareable claim link (ID number, a one-time code, then the claim type
 * and the policy on the page). The claim is created as a WhatsApp claim's is (FNOL logged, the policy's broker else the
 * Insurance and Advice team), with channel Claim link. The guided form asks everything else, so no facts are set here,
 * and nothing goes to the client: the page takes them straight to the form.
 */
export async function openLinkClaim(
  ports: Pick<ClaimPorts, 'policyOwner' | 'insuranceTeam' | 'createClaim' | 'createAgentAction'>,
  input: { contactId: string; policy: Pick<Policy, 'id' | 'providerId'>; claimType: ClaimType; at: string },
): Promise<{ id: string; reference: string; owner: Owner }> {
  const owner = claimOwner(await ports.policyOwner(input.policy.id), await ports.insuranceTeam());
  const { id, reference } = await ports.createClaim({
    contactId: input.contactId, policyId: input.policy.id, providerId: input.policy.providerId, claimType: input.claimType,
    reportedOn: input.at, channel: 'Claim link', status: 'FNOL logged', lastClientMessageOn: input.at, owner,
  });
  await ports.createAgentAction({
    kind: 'Created', department: DEPARTMENT, owner, regarding: { table: 'riivo_claim', id }, contactId: input.contactId, at: input.at,
    channel: null, detail: `Claim ${reference} opened on the claim link (FNOL logged).`,
  });
  return { id, reference, owner };
}

function render(say: Say, state: WalkthroughState | null, conv: Conversation, passedOn?: { owner: Owner; dueOn?: string }): string {
  switch (say.kind) {
    case 'unknown-number':
      return unknownNumberText(conv.signUpLink);
    case 'help':
    case 'lead':
      return say.text;
    case 'paused':
      return PAUSED_TEXT;
    case 'stop-ask':
      return say.again ? STOP_AGAIN : STOP_QUESTION;
    case 'stopped':
      return STOPPED_TEXT;
    case 'to-broker':
      return toBrokerText();
    case 'on-scene':
      return onSceneText(state!);
    case 'one-at-a-time':
      return ONE_AT_A_TIME_TEXT;
    case 'not-known':
      return NOT_KNOWN_TEXT;
    case 'policy-mismatch': {
      const p = state?.allPolicies?.find((x) => x.id === say.policyId) ?? state?.policies.find((x) => x.id === say.policyId);
      const what = ['Property loss or damage', 'Portable possessions'].includes(state?.facts.claimType ?? '') ? 'your home or your belongings' : 'your car';
      return `You picked your ${p ? `${p.insurer} ${p.product} policy` : 'policy'}, but this sounds like a claim about ${what}.`;
    }
    case 'passed-on': {
      const why = say.reason === 'no-active-policy' ? "I can't see an active policy for you on our system"
        // 18 Nov 2026: the client picked a kind of claim none of their policies is for.
        : say.reason === 'no-policy-for-claim' ? `I can't see ${policyWord(say.claimType)} policy for you on our system`
        : "I can only open a claim on a policy we have on file";
      const by = passedOn?.dueOn ? ` by ${new Date(passedOn.dueOn).toLocaleDateString('en-GB', { timeZone: 'Africa/Johannesburg', weekday: 'long', day: 'numeric', month: 'long' })}` : '';
      return `${why}, so I've passed this to our insurance team, who will contact you${by}.`;
    }
    case 'ask': {
      return question(say.step, say.missing, state!, say.correcting, say.tries);
    }
  }
}

/** Every outbound text passes the policy gate (gate.ts claimGate). A blocked text becomes the holding line and a
 *  Follow-up, without its `choices`. Returns the text that went out. */
export async function sendText(
  ports: ClaimPorts, conv: Conversation, text: string, claim: { id: string; owner: Owner } | null, at: string, contactId?: string,
  choices?: Choice[],
): Promise<string> {
  const gate = claimGate(text);
  if (!gate.ok) {
    const owner = claim?.owner ?? (await ownerFor(ports, undefined));
    await ports.createAgentAction({
      kind: 'Follow-up', department: DEPARTMENT, owner,
      regarding: claim ? { table: 'riivo_claim', id: claim.id } : { table: 'riivo_request', id: conv.requestId }, contactId,
      detail: `Tina's reply was blocked by ${blockedBy(gate)}. The client got the holding line. Please update them.`,
      at,
    });
  }
  await ports.send(conv.phone, { kind: 'text', text: gate.text, ...(gate.ok && choices?.length ? { choices } : {}) });
  return gate.text;
}

/** TTTFG-4830: on the claim's description when the client uses their own plumber; followon.ts forTtt reads it. */
export const OWN_PLUMBER_NOTE = 'The client will use their own plumber.';

/**
 * The user (16 Nov 2026): the client will use their own plumber, so the broker is reminded to get in touch with them. The
 * plumber's quote and invoice are TTT's to get, not the client's (the form never asks for them).
 */
export const ownPlumberDetail = (reference: string) =>
  `Claim ${reference}: the client will use their own plumber. Please get in touch with the client to talk it through, `
  + `including the plumber's quote and invoice: the form doesn't ask the client for them.`;

async function openClaim(ports: ClaimPorts, conv: Conversation, state: WalkthroughState & { policyId: string }, at: string) {
  const policy = state.policies.find((p) => p.id === state.policyId)!;
  const owner = await ownerFor(ports, policy.id);
  const f = state.facts as Required<Pick<Facts, 'claimType'>> & Facts;
  // TTTFG-4830 (28 Oct 2026): what the claim's columns can't hold goes on the description, for the broker.
  const notes = [f.timeUnknown ? 'Time not known.' : '', f.contractor === 'insurer' ? 'The client would like the insurer to send a plumber.' : '',
    f.contractor === 'own' ? OWN_PLUMBER_NOTE : '',
    f.contractor === 'not-known' ? "The client didn't say whether the insurer should send a plumber." : ''].filter(Boolean).join(' ');
  const { id, reference } = await ports.createClaim({
    contactId: state.contactId, policyId: policy.id, providerId: policy.providerId,
    claimType: f.claimType, reportedOn: at, incidentAt: f.incidentAt, place: f.place, description: notes && f.description ? `${f.description} (${notes})` : f.description,
    thirdParties: f.thirdParties, thirdPartyDetails: f.thirdPartyDetails, saps: f.saps, injuries: f.injuries, injuryDetails: f.injuryDetails,
    channel: 'WhatsApp', status: 'FNOL logged', lastClientMessageOn: at, owner,
  });
  await ports.createAgentAction({
    kind: 'Created', department: DEPARTMENT, owner, regarding: { table: 'riivo_claim', id }, contactId: state.contactId, at,
    detail: `Claim ${reference} opened on WhatsApp (FNOL logged).`,
  });
  // TTTFG-4830 (28 Oct 2026, TTT's feedback): a plumber the insurer should send is arranged now, not after the form.
  if (f.contractor === 'insurer') {
    await ports.createAgentAction({
      kind: 'Follow-up', department: DEPARTMENT, owner, regarding: { table: 'riivo_claim', id }, contactId: state.contactId, at, urgent: true,
      urgencyReason: 'The client needs a plumber', detail: `Claim ${reference}: the client asked on WhatsApp for ${policy.insurer} to send a plumber. Please arrange it with the insurer.`,
    });
  }

  // The user (16 Nov 2026): a client with their own plumber is for the broker to talk to.
  if (f.contractor === 'own') {
    await ports.createAgentAction({
      kind: 'Follow-up', department: DEPARTMENT, owner, regarding: { table: 'riivo_claim', id }, contactId: state.contactId, at, detail: ownPlumberDetail(reference),
    });
  }

  // The user (9 Nov 2026): a claim opened for the guided form gets the form's link and nothing else, so no
  // acknowledgement here. If the link can't be made, followon.ts sends it before the questions go on WhatsApp.
  if (state.guided) return { id, reference, owner, text: '' };
  const text = FNOL_TEMPLATE.render({ firstName: state.firstName, reference });
  await ports.send(conv.phone, { kind: 'template', name: FNOL_TEMPLATE.name, version: FNOL_TEMPLATE.version, text });
  await ports.createAgentAction({
    kind: 'Created', department: DEPARTMENT, owner, regarding: { table: 'riivo_claim', id }, contactId: state.contactId, at,
    detail: `Acknowledgement sent on WhatsApp for claim ${reference}.`,
    template: { name: FNOL_TEMPLATE.name, version: FNOL_TEMPLATE.version, text },
  });
  return { id, reference, owner, text };
}
