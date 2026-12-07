/**
 * TTTFG-4830 claims demo: a demo number's whole claim on WhatsApp (src/domain/claimsDemoHost.ts). The claims package
 * runs for real; Claude, the CRM, WhatsApp and Supabase are faked. The package's own rules are tested in
 * ttt-preseason-agent (claims-open, claims-followon, claims-resume, claims-reply).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    batchQuietMs, BUSY, claimsDemoBatchCheck, claimsDemoReminder, claimsDemoTurn, claimsFormDone, demoContactFor, demoPhones, describedAsTheft, FILE_KEPT, helloText, parseDemoNumbers,
    filesQuietMs, linkClaimFollowOn, optionalQuietMs, reminderDays, VOICE_PROBLEM, voiceHint, type ClaimsDemoDeps, type DemoConversation, type VoiceHeard,
} from '../../src/domain/claimsDemoHost';
import { claimsContactNumber } from '../../src/domain/claimsHost';
import { SPOKEN_HELP } from '../../src/departments/insurance/walkthrough';

import { openLinkClaim, type AgentActionRow, type ClaimRow } from '../../src/departments/insurance/claim';
import type { ClaimAnswers, QuestionItem } from '../../src/departments/insurance/contracts';
import type { ClientFile, FollowOnClaim, StoredClaimForm } from '../../src/departments/insurance/followon';
import { remindersOff, REMINDERS_STOPPED } from '../../src/departments/insurance/optout';
import { isOpenClaim, type OpenClaim, type ResumePorts } from '../../src/departments/insurance/resume';
import type { Policy, WalkthroughState } from '../../src/departments/insurance/walkthrough';

const PHONE = '27821234567';
const CONTACT = '11111111-2222-3333-4444-555555555555';
const DAY1 = new Date('2026-10-23T08:00:00Z');
const SIPHO = { kind: 'user' as const, id: 'u-sipho', name: 'Sipho' };
const tick = (d: Date, minutes: number) => new Date(d.getTime() + minutes * 60_000);

const q = (key: string, prompt: string, o: Partial<QuestionItem> = {}): QuestionItem => ({ key, kind: 'question', prompt, answerType: 'text', required: true, ...o });
const MOTOR: StoredClaimForm = {
    id: 'cf-motor', provider: 'prov-discovery', claimType: 'Motor accident', formPdf: 'Forms/motor.pdf', notificationPeriodDays: 30, sapsCaseRequired: false,
    active: true, questionGroups: [], fieldMap: [],
    questionList: [q('driverName', 'Who was driving the vehicle?'), q('damagePhoto', 'Photos of the damage.', { kind: 'evidence', answerType: 'photo', name: 'the photos of the damage' })],
};
const GENERIC: StoredClaimForm = { ...MOTOR, id: 'cf-generic', provider: null, claimType: 'Other', formPdf: null, questionList: [q('whatHappened', 'What happened?')] };
const POLICY: Policy = { id: 'pol-car', providerId: 'prov-discovery', insurer: 'Discovery Insure', product: 'Motor', policyNumber: 'DI-9', assistNumber: '0860 333 444' };

type Row = FollowOnClaim & { contactId: string; lastClientMessageOn?: string };

/** The understand model answers by the walkthrough step it is asked about (the step help in its prompt). */
const STEP_ANSWERS: [RegExp, Record<string, unknown>][] = [
    [/which policy the claim is about/, { kind: 'yes' }],
    [/hurt or in danger right now/, { kind: 'no' }],
    [/what kind of claim it is/, { kind: 'facts', claimType: 'Motor accident', description: 'Someone drove into the back of my car at the Claremont robot' }],
    [/what happened, when and where/, { kind: 'facts', incidentDate: '2026-10-22', incidentTime: '17:30', place: 'Claremont' }],
    [/anyone else was involved/, { kind: 'facts', thirdParties: false, saps: false, injuries: false }],
    [/read back a summary/, { kind: 'confirm' }],
];
const blankAnswer = { kind: 'unclear', policyNumber: null, claimType: null, description: null, incidentDate: null, incidentTime: null, place: null,
    thirdParties: null, thirdPartyDetails: null, saps: null, injuries: null, injuryDetails: null, wrongFields: [] as string[] };
const blankReply = { kind: 'unparsed', valueText: null, valueNumber: null, valueBool: null, sapsCaseNumber: null, sapsStation: null, differentIncident: false,
    chosenClaim: null, yesNo: null, forItem: null, claimType: null, description: null, incidentDate: null, place: null, otherAnswers: [], corrections: [] };

function world(o: { isClaim?: boolean; rows?: Row[]; reported?: Record<string, unknown>[]; form?: StoredClaimForm; policies?: Policy[]; signing?: boolean; sapsOnFile?: boolean } = {}) {
    const form = o.form ?? MOTOR;
    const reportedSeen: string[] = [];
    const rows: Row[] = o.rows ?? [];
    const sent: string[] = [];
    const created: ClaimRow[] = [];
    const actions: AgentActionRow[] = [];
    const filed: { file: ClientFile; claimId: string; itemKey?: string }[] = [];
    const signatureCalls: string[] = [];
    const requests: string[] = [];
    const withdrawn: string[] = [];
    const store = new Map<string, DemoConversation>();
    const replies: Record<string, unknown>[] = [];
    const row = (id: string) => rows.find((r) => r.id === id)!;
    const ports = (sentTo: (t: string) => void): ResumePorts => ({
        contactByWhatsApp: async () => ({ id: CONTACT, firstName: 'Adriaan' }),
        activePolicies: async () => o.policies ?? [POLICY],
        policyOwner: async () => ({ kind: 'user', id: SIPHO.id, firstName: 'Sipho', enabled: true }),
        insuranceTeam: async () => ({ id: 't-ia', name: 'the Insurance and Advice team' }),
        createClaim: async (r) => {
            created.push(r);
            const id = `claim-${rows.length + 1}`;
            const reference = `CLM-00000${rows.length + 1}`;
            rows.push({
                id, reference, contactId: r.contactId, providerId: r.providerId, insurer: 'Discovery Insure', claimType: r.claimType,
                facts: { claimType: r.claimType, description: r.description, incidentAt: r.incidentAt, place: r.place, thirdParties: r.thirdParties, saps: r.saps, injuries: r.injuries },
                status: r.status, signatureStatus: 'Not sent', answers: {}, evidence: [], owner: r.owner, lastClientMessageOn: r.lastClientMessageOn,
                // A motor accident always gets the SAPS step (2 Nov 2026). Unless a test asks it (sapsOnFile: false), the
                // case number is on file, so the tests about other things start at the form's questions.
                ...(o.sapsOnFile === false ? {} : { sapsCaseNumber: 'AR 77/10/2026', sapsStation: 'Claremont' }),
            });
            return { id, reference };
        },
        openClaimsForClient: async (contactId): Promise<OpenClaim[]> => rows.filter((r) => r.contactId === contactId && isOpenClaim(r.status))
            .map((r) => ({ id: r.id, reference: r.reference, claimType: r.claimType, incidentAt: r.facts.incidentAt ?? '2026-11-02T08:00:00Z', status: r.status, lastClientMessageOn: r.lastClientMessageOn,
                ...(remindersOff(r.answers) ? { remindersOff: true as const } : {}) })),
        loadClaim: async (id) => structuredClone(row(id)),
        activeClaimForm: async (provider, type) => (provider === form.provider && type === form.claimType ? form : null),
        genericClaimForm: async () => GENERIC,
        claimForm: async (id) => (id === form.id ? form : GENERIC),
        setClaimForm: async (id, formId) => void (row(id).claimFormId = formId),
        saveSaps: async (id, v) => void Object.assign(row(id), v.caseNumber ? { sapsCaseNumber: v.caseNumber } : {}, v.station ? { sapsStation: v.station } : {}),
        setSapsRequired: async (id) => void (row(id).sapsRequired = true),
        saveAnswers: async (id, a: ClaimAnswers) => void (row(id).answers = structuredClone(a)),
        setStatus: async (id, s) => void (row(id).status = s),
        setEvidenceComplete: async () => {},
        setLastClientMessageOn: async (id, at) => void (row(id).lastClientMessageOn = at),
        fileToPipeline: async (file, to) => {
            filed.push({ file, ...to });
            if (to.itemKey) row(to.claimId).evidence = [...row(to.claimId).evidence, { key: to.itemKey }];
            return { documentId: `doc-${filed.length}` };
        },
        storeVideo: async () => ({ documentId: 'v' }),
        // `signing`: the signing page is set up, so the link goes out and the claim says so (as signature-fill.ts does).
        requestClaimSignature: async (id) => {
            signatureCalls.push(id);
            if (!o.signing) return 'notAvailable';
            row(id).signatureStatus = 'Link sent';
            return 'sent';
        },
        createAgentAction: async (r) => (actions.push(r), { id: `aa-${actions.length}`, dueOn: '2026-10-24T15:00:00Z' }),
        send: async (_to, m) => { sent.push(m.text); sentTo(m.text); },
    });
    const deps: ClaimsDemoDeps = {
        load: async (p) => store.get(p) ?? null,
        save: async (p, c) => void store.set(p, { ...structuredClone(c), updatedAt: DAY1.toISOString() }),
        remove: async (p) => void store.delete(p),
        ports: (_r, s) => ports(s),
        intentModel: async () => ({ reportingClaim: o.isClaim ?? true }),
        understandModel: async (req) => ({ ...blankAnswer, ...(STEP_ANSWERS.find(([re]) => re.test(req.system))?.[1] ?? {}) }),
        replyModel: async () => ({ ...blankReply, ...(replies.shift() ?? {}) }),
        reportedModel: async (req) => (reportedSeen.push(req.user), { answers: o.reported ?? [] }),
        openRequest: async (_c, _p, text) => (requests.push(text), 'req-1'),
        withdrawOpenClaims: async () => { const refs = rows.filter((r) => isOpenClaim(r.status)).map((r) => (r.status = 'Withdrawn', r.reference)); withdrawn.push(...refs); return refs; },
        say: async (_p, text) => void sent.push(text),
        signUpLink: 'https://ttt.example/signup',
    };
    let seen = 0;
    const since = () => { const t = sent.slice(seen); seen = sent.length; return t; };
    return { deps, rows, sent, since, created, actions, filed, signatureCalls, requests, withdrawn, store, replies, reportedSeen };
}

const say = (w: ReturnType<typeof world>, text: string, now: Date, file?: ClientFile) =>
    claimsDemoTurn(w.deps, { phone: PHONE, contactId: CONTACT, text, file, wamid: `wamid.${now.getTime()}` }, now);
const photo: ClientFile = { id: 'media-1', fileName: 'image-1.jpeg', mimeType: 'image/jpeg', media: 'photo' };

test('demo numbers: any SA format matches; anything else, or a bad entry, does not', () => {
    const n = parseDemoNumbers(`27723203629:${CONTACT}, +27 83 285 2913:${CONTACT.replace('1', '9')}, 0821234567:not-a-guid, 123:${CONTACT}`);
    assert.equal(n.size, 2);
    assert.equal(demoContactFor(n, '27723203629'), CONTACT);
    assert.equal(demoContactFor(n, '+27723203629'), CONTACT);
    assert.equal(demoContactFor(n, '0832852913'), CONTACT.replace('1', '9'));
    assert.equal(demoContactFor(n, '27821234567'), null);
    assert.equal(demoContactFor(parseDemoNumbers(undefined), '27723203629'), null);
});

test('a hello with no open claim gets the demo hello, and opens nothing', async () => {
    const w = world({ isClaim: false });
    assert.equal(await say(w, 'Hi Tina', DAY1), 'hello');
    assert.deepEqual(w.since(), [helloText('Adriaan')]);
    assert.equal(w.requests.length, 0);
    assert.equal(w.created.length, 0);
});

test('the whole claim: walkthrough, the questions, the photo, then the form to sign at the end; nothing asked twice', async () => {
    const w = world({ sapsOnFile: false });
    let t = DAY1;
    assert.equal(await say(w, 'Someone drove into the back of my car at the Claremont robot', t), 'started');
    assert.deepEqual(w.requests, ['Someone drove into the back of my car at the Claremont robot']);
    assert.match(w.since().join('\n'), /Discovery Insure/); // 18 Nov 2026: the only policy is taken; the on-scene list names its tow line

    let outcome = '';
    for (let i = 0; i < 8 && outcome !== 'opened'; i++) outcome = await say(w, 'reply', (t = tick(t, 1)));
    assert.equal(outcome, 'opened');
    assert.equal(w.rows.length, 1);
    // TTTFG-4830: what to gather at the scene went out once, before what happened. TTTFG-5299: no safety line before it.
    const onScene = w.sent.filter((t) => t.startsWith("While you're still at the scene, try to get these. They make your claim easier:\n\n1. The other car's *registration number*"));
    assert.equal(onScene.length, 1);
    assert.doesNotMatch(w.sent.join('\n'), /10111|hurt or in danger/);
    assert.ok(w.sent.indexOf(onScene[0]) < w.sent.findIndex((t) => /in your own words what happened|On what date/.test(t)));
    const opened = w.since().join('\n');
    assert.match(opened, /CLM-000001/); // the acknowledgement
    // 2 Nov 2026: a motor accident always gets the SAPS step: not reported yet, so the instruction, then the case number.
    assert.match(opened, /please report this to the SAPS/);
    assert.match(opened, /What is the SAPS case number, and at which police station did you report it\?/);
    assert.equal(w.store.get(PHONE)?.walk, null);
    assert.equal(w.store.get(PHONE)?.resume.followOn?.asking, 'sapsCaseNumber');
    assert.equal(w.rows[0].sapsRequired, true);

    w.replies.push({ kind: 'saps', sapsCaseNumber: 'AR 123/10/2026', sapsStation: 'Claremont' });
    assert.equal(await say(w, 'AR 123/10/2026 at Claremont', (t = tick(t, 2))), 'follow-on');
    assert.equal(w.rows[0].sapsCaseNumber, 'AR 123/10/2026');
    assert.match(w.since().join('\n'), /Who was driving the vehicle\?/); // then the form's first question
    assert.equal(w.store.get(PHONE)?.resume.followOn?.asking, 'driverName');

    w.replies.push({ kind: 'value', valueText: 'Me, Adriaan' });
    assert.equal(await say(w, 'Me, Adriaan', (t = tick(t, 2))), 'follow-on');
    assert.deepEqual(w.signatureCalls, []); // the form waits until everything has been asked
    assert.equal(w.rows[0].answers.driverName?.value, 'Me, Adriaan');
    assert.match(w.since().join('\n'), /Please send me photos of the damage/i);

    w.replies.push({});
    assert.equal(await say(w, '', (t = tick(t, 2)), photo), 'follow-on');
    assert.deepEqual(w.filed.map((f) => [f.file.id, f.claimId, f.itemKey]), [['media-1', 'claim-1', 'damagePhoto']]);
    // TTTFG-4830 (28 Oct 2026, TTT's feedback): no "Is that all the photos, or do you have more?". The client sent what
    // they have, and that was the last thing to ask: TTT's closing line, and the form to sign, once.
    assert.deepEqual(w.since(), ["Thanks, I've got the photos of the damage.", 'Thank you for submitting the details. One of our consultants will be in contact with you.']);
    assert.equal(w.store.get(PHONE)?.resume.followOn, null); // nothing more to ask
    assert.deepEqual(w.signatureCalls, ['claim-1']); // the form, once, at the end
    assert.match(w.actions.at(-1)!.detail, /^Claim CLM-000001 \(Motor accident, Discovery Insure\) is ready to register with the insurer/);
});

test('TTTFG-4830 (28 Oct 2026): the report is read before the walkthrough starts, so the policy question offers only the policies that fit', async () => {
    const HOME: Policy = { id: 'pol-home', providerId: 'prov-discovery', insurer: 'Discovery Insure', product: 'Household', policyNumber: 'DI-HOME', assistNumber: '' };
    const w = world({ policies: [HOME, POLICY] });
    const reads: { sentBefore: number; user: string }[] = [];
    const understandModel = w.deps.understandModel;
    w.deps.understandModel = async (req) => (reads.push({ sentBefore: w.sent.length, user: req.user }), understandModel(req));
    assert.equal(await say(w, 'Someone drove into the back of my car at the Claremont robot', DAY1), 'started');
    // One read of the report, before Tina says anything.
    assert.equal(reads.length, 1);
    assert.equal(reads[0].sentBefore, 0);
    assert.match(reads[0].user, /Someone drove into the back of my car at the Claremont robot/);
    // A car accident: the motor policy is the only one for it, so it is taken (18 Nov 2026); the household one is kept
    // in case the kind of claim is put right at the summary.
    const out = w.since();
    assert.equal(out.length, 1);
    assert.match(out[0], /^While you're still at the scene/);
    const walk = w.store.get(PHONE)!.walk!;
    assert.equal(walk.policyId, 'pol-car');
    assert.deepEqual(walk.policies.map((p) => p.id), ['pol-car']);
    assert.deepEqual(walk.allPolicies?.map((p) => p.id), ['pol-home', 'pol-car']);
    assert.equal(walk.facts.claimType, 'Motor accident');
    assert.equal(walk.facts.description, 'Someone drove into the back of my car at the Claremont robot');
});

test('TTTFG-5299 (9 Nov 2026): the burst-geyser list gives no TTT number, whatever CLAIMS_CONTACT_NUMBER says', async () => {
    const HOME: Policy = { id: 'pol-home', providerId: 'prov-om', insurer: 'Old Mutual Insure', product: 'Household', policyNumber: 'OM-1', assistNumber: '' };
    const GEYSER = 'My geyser burst this morning and water came through the bedroom ceiling';
    const geyserList = async (raw: string | undefined) => {
        const w = world({ policies: [HOME] });
        w.deps.contactNumber = claimsContactNumber(raw);
        w.deps.understandModel = async (req) => ({
            ...blankAnswer,
            ...(/which policy the claim is about/.test(req.system) ? { kind: 'yes' } : { kind: 'facts', claimType: 'Property loss or damage', description: GEYSER }),
        });
        assert.equal(await say(w, GEYSER, DAY1), 'started');
        assert.equal(await say(w, 'yes', tick(DAY1, 1)), 'walkthrough');
        const list = w.sent.find((t) => t.startsWith("If you're at the property")) ?? '';
        assert.match(list, /Turn off the water/);
        return list;
    };
    for (const raw of [' 021 555 0100 ', undefined, '', '  ']) assert.doesNotMatch(await geyserList(raw), /call TTT|plumber urgently/i);
});

test('a photo sent during the walkthrough is kept and filed when the claim opens', async () => {
    const w = world();
    let t = DAY1;
    await say(w, 'Someone drove into the back of my car at the Claremont robot', t);
    assert.equal(await say(w, '', (t = tick(t, 1)), photo), 'file-held');
    assert.deepEqual(w.since().at(-1), FILE_KEPT);
    let outcome = '';
    for (let i = 0; i < 8 && outcome !== 'opened'; i++) outcome = await say(w, 'reply', (t = tick(t, 1)));
    assert.equal(outcome, 'opened');
    assert.deepEqual(w.filed.map((f) => [f.file.id, f.claimId]), [['media-1', 'claim-1']]);
    assert.deepEqual(w.store.get(PHONE)?.held, []);
});

test('#reset withdraws the open claims and forgets the conversation', async () => {
    const w = world();
    await say(w, 'Someone drove into the back of my car at the Claremont robot', DAY1);
    for (let i = 0; i < 8 && !w.rows.length; i++) await say(w, 'reply', tick(DAY1, i + 1));
    assert.equal(await say(w, ' #RESET ', tick(DAY1, 30)), 'reset');
    assert.deepEqual(w.withdrawn, ['CLM-000001']);
    assert.equal(w.store.has(PHONE), false);
    assert.match(w.sent.at(-1)!, /Demo reset\. I've withdrawn CLM-000001/);
    // A fresh start: no open claim, so a new report starts a new walkthrough.
    assert.equal(await say(w, 'My geyser burst this morning', tick(DAY1, 31)), 'started');
});

test('the SAPS step applies when the client describes a theft', () => {
    const w = (claimType: string, description: string) => ({ facts: { claimType, description } }) as unknown as WalkthroughState;
    assert.equal(describedAsTheft(w('Motor theft', '')), true);
    assert.equal(describedAsTheft(w('Property loss or damage', 'Someone broke into the house and took the TV')), true);
    assert.equal(describedAsTheft(w('Motor accident', 'A taxi drove into me')), false);
});

test('what the client said while reporting the claim answers the form: that question is skipped, without a word about it', async () => {
    const w = world({ reported: [{ key: 'driverName', valueText: 'Adriaan', valueNumber: null, valueBool: null }] });
    let t = DAY1;
    await say(w, 'I was driving my car when someone drove into the back of it at the Claremont robot', t);
    let outcome = '';
    for (let i = 0; i < 8 && outcome !== 'opened'; i++) outcome = await say(w, 'reply', (t = tick(t, 1)));
    assert.equal(outcome, 'opened');
    // Claude read the whole report: the opening message, the replies and the facts confirmed.
    assert.match(w.reportedSeen[0], /I was driving my car when someone drove into the back of it/);
    assert.match(w.reportedSeen[0], /What the client confirmed:/);
    assert.equal(w.rows[0].answers.driverName?.value, 'Adriaan');
    assert.equal(w.rows[0].answers.driverName?.source, 'report');
    const opened = w.since().join('\n');
    assert.doesNotMatch(opened, /filled in|already told me/); // TTTFG-4830: one message less before the questions
    assert.doesNotMatch(opened, /Who was driving the vehicle\?/);
    assert.match(opened, /Please send me photos of the damage/i); // straight on to what's still missing
    assert.deepEqual(w.store.get(PHONE)?.said, []);
});

test('Claude unavailable: Tina asks for the message again, and nothing is read, saved or counted as a miss', async () => {
    const w = world();
    let t = DAY1;
    await say(w, 'Someone drove into the back of my car at the Claremont robot', t);
    let outcome = '';
    for (let i = 0; i < 8 && outcome !== 'opened'; i++) outcome = await say(w, 'reply', (t = tick(t, 1)));
    w.since();
    const before = structuredClone(w.store.get(PHONE)!.resume);
    const down = w.deps.replyModel;
    w.deps.replyModel = async () => { throw new Error('529 overloaded'); };
    assert.equal(await say(w, 'Me, Adriaan', (t = tick(t, 1))), 'busy');
    assert.deepEqual(w.since(), [BUSY]);
    assert.deepEqual(w.store.get(PHONE)!.resume, before); // still asking the same question, no miss
    assert.equal(w.rows[0].answers.driverName, undefined);
    w.deps.replyModel = down;
    w.replies.push({ kind: 'value', valueText: 'Me, Adriaan' });
    assert.equal(await say(w, 'Me, Adriaan', (t = tick(t, 1))), 'follow-on');
    assert.equal(w.rows[0].answers.driverName?.value, 'Me, Adriaan');
    assert.doesNotMatch(w.since().join('\n'), /didn't quite get that/);
});

test('Claude unavailable during the walkthrough or on the first message: the same, never "I didn\'t get that"', async () => {
    const w = world();
    const intent = w.deps.intentModel;
    w.deps.intentModel = async () => { throw new Error('429'); };
    assert.equal(await say(w, 'Someone drove into my car', DAY1), 'busy');
    assert.deepEqual(w.since(), [BUSY]);
    assert.equal(w.requests.length, 0);
    w.deps.intentModel = intent;
    assert.equal(await say(w, 'Someone drove into my car', tick(DAY1, 1)), 'started');
    w.since();
    const step = w.store.get(PHONE)!.walk!.step;
    w.deps.understandModel = async () => { throw new Error('timeout'); };
    // 18 Nov 2026: the only policy was taken, so Tina waits for "Ready" (read without Claude); anything else needs Claude.
    assert.equal(await say(w, 'It happened on the N1 this morning', tick(DAY1, 2)), 'busy');
    assert.deepEqual(w.since(), [BUSY]);
    assert.equal(w.store.get(PHONE)!.walk!.step, step);
});

// ---- TTTFG-4830: the form's questions in batches, and the quiet spell before Tina lists what's still open ----

/** A form whose three car questions go together (one section), then a photo. */
const CAR: StoredClaimForm = {
    ...MOTOR, id: 'cf-car',
    questionList: [
        q('carMake', 'What make is the car?', { section: 'your car' }),
        q('carModel', 'What model is it?', { section: 'your car' }),
        q('carRegistration', "What is the car's registration number?", { section: 'your car' }),
        q('damagePhoto', 'Photos of the damage.', { kind: 'evidence', answerType: 'photo', name: 'the photos of the damage' }),
    ],
};
const other = (key: string, valueText: string) => ({ key, valueText, valueNumber: null, valueBool: null });

/** A claim opened on the CAR form; the first batch has just gone out. */
async function openedOnCar(o: { schedule?: (phone: string, token: string) => Promise<void> } = {}) {
    const w = world({ form: CAR });
    const scheduled: [string, string][] = [];
    if (o.schedule !== null) w.deps.scheduleBatchCheck = o.schedule ?? (async (phone, token) => void scheduled.push([phone, token]));
    let t = DAY1;
    await say(w, 'Someone drove into the back of my car at the Claremont robot', t);
    let outcome = '';
    for (let i = 0; i < 8 && outcome !== 'opened'; i++) outcome = await say(w, 'reply', (t = tick(t, 1)));
    assert.equal(outcome, 'opened');
    assert.match(w.since().join('\n'), /A few questions about \*your car\*\. If you don't know something, just say so\. You can type your answers or send a voice note\.\n\n1\. What make is the car\?\n\n2\. What model is it\?/);
    return { w, scheduled, t };
}

test('TTTFG-4830: part of a batch answered: saved at once, Tina waits, and the check after the quiet spell lists the rest', async () => {
    const { w, scheduled, t } = await openedOnCar();
    w.replies.push({ kind: 'value', otherAnswers: [other('carMake', 'Toyota')] });
    const first = tick(t, 1);
    assert.equal(await say(w, '1. Toyota', first), 'follow-on');
    assert.deepEqual(w.since(), []); // nothing said while the client may still be typing
    assert.equal(w.rows[0].answers.carMake?.value, 'Toyota');
    const token = `wamid.${first.getTime()}`;
    assert.deepEqual(scheduled, [[PHONE, token]]);
    assert.equal(w.store.get(PHONE)?.resume.followOn?.waiting, token);

    assert.equal(await claimsDemoBatchCheck(w.deps, PHONE, 'wamid.older', tick(first, 1)), 'stale');
    assert.deepEqual(w.since(), []);
    assert.equal(await claimsDemoBatchCheck(w.deps, PHONE, token, tick(first, 1)), 'listed');
    const listed = w.since();
    assert.deepEqual(listed, ["Thanks. I still need these:\n\n1. What model is it?\n\n2. What is the car's registration number?"]);
    assert.equal(w.store.get(PHONE)?.resume.followOn?.waiting, undefined);
    assert.equal(w.store.get(PHONE)?.lastSent, listed[0]); // the next reply is read against the list as renumbered
});

test('TTTFG-4830: a second small message finishes the batch: Tina moves on at once, and the old check does nothing', async () => {
    const { w, scheduled, t } = await openedOnCar();
    w.replies.push({ kind: 'value', otherAnswers: [other('carMake', 'Toyota')] });
    await say(w, 'Toyota', tick(t, 1));
    w.replies.push({ kind: 'value', otherAnswers: [other('carModel', 'Corolla'), other('carRegistration', 'CA 123-456')] });
    assert.equal(await say(w, 'Corolla, CA 123-456', tick(t, 2)), 'follow-on');
    assert.match(w.since().join('\n'), /Please send me photos of the damage/i);
    assert.equal(scheduled.length, 1);
    assert.equal(await claimsDemoBatchCheck(w.deps, PHONE, scheduled[0][1], tick(t, 3)), 'stale');
    assert.deepEqual(w.since(), []);
});

test('TTTFG-4830: with no scheduler (CLAIMS_BATCH_QUIET_MS=0), or when scheduling fails, Tina lists what is open straight away', async () => {
    for (const schedule of [null, async () => { throw new Error('Service Bus down'); }] as const) {
        const { w } = await openedOnCar({ schedule: schedule as never });
        if (schedule === null) delete w.deps.scheduleBatchCheck;
        w.replies.push({ kind: 'value', otherAnswers: [other('carMake', 'Toyota')] });
        await say(w, 'Toyota', tick(DAY1, 30));
        assert.deepEqual(w.since(), ["Thanks. I still need these:\n\n1. What model is it?\n\n2. What is the car's registration number?"]);
        assert.equal(w.store.get(PHONE)?.resume.followOn?.waiting, undefined);
    }
    assert.equal(batchQuietMs(undefined), 45_000);
    assert.equal(batchQuietMs('0'), 0);
    assert.equal(batchQuietMs('20000'), 20_000);
    assert.equal(batchQuietMs('soon'), 45_000);
});

test('TTTFG-4830: the end of the questions lists what the client still has to send, and the 08:00 reminder (TTTFG-5212) sends it again', async () => {
    const w = world({ signing: true });
    let t = DAY1;
    await say(w, 'Someone drove into the back of my car at the Claremont robot', t);
    let outcome = '';
    for (let i = 0; i < 8 && outcome !== 'opened'; i++) outcome = await say(w, 'reply', (t = tick(t, 1)));
    w.replies.push({ kind: 'value', valueText: 'Me, Adriaan' });
    await say(w, 'Me, Adriaan', (t = tick(t, 2)));
    w.since();

    // "Not yet" to the photos: everything has been asked, so the closing line, then the list, and Tina stays on it.
    // TTTFG-4830 (28 Oct 2026): the form goes out now, with the photos still to come; the broker can register the claim.
    w.replies.push({ kind: 'not-yet' });
    await say(w, "I'll take them tonight", (t = tick(t, 2)));
    assert.deepEqual(w.since(), [
        'Thank you for submitting the details. One of our consultants will be in contact with you.',
        '*Things we still need from you:*\n\n- Photos of the damage\n\nPlease send them here when you have them.',
    ]);
    assert.equal(w.store.get(PHONE)?.resume.followOn?.phase, 'still-need');
    assert.deepEqual(w.signatureCalls, ['claim-1']);
    assert.match(w.actions.at(-1)!.detail, /is ready to register with the insurer.*Still to come from the client: the photos of the damage/);

    // 08:00 the next day. The link went out with the photos still to come, so the claim waits at Awaiting client docs
    // (TTTFG-5212) and the reminder goes, as the approved template although the client wrote less than 24 hours ago
    // (AC 2). At Form sent it would not (AC 8, only Awaiting client docs and Additional info requested).
    const morning = new Date('2026-10-24T06:00:00Z');
    assert.equal(w.rows[0].status, 'Awaiting client docs');
    w.rows[0].status = 'Form sent';
    assert.deepEqual(await claimsDemoReminder(w.deps, PHONE, CONTACT, morning, { template: true }), [{ reference: 'CLM-000001', skipped: 'status' }]);
    w.rows[0].status = 'Awaiting client docs';
    const outcomes = await claimsDemoReminder(w.deps, PHONE, CONTACT, morning, { template: true });
    assert.deepEqual(outcomes, [{ reference: 'CLM-000001', sent: 'template', lines: ['Photos of the damage'] }]);
    const reminder = w.since();
    assert.deepEqual(reminder, ["Good morning Adriaan, it's Tina from TTT. For your motor accident claim (CLM-000001) we still need the photos of the "
        + 'damage. Please send them here when you have them.']);
    assert.equal(w.store.get(PHONE)?.lastSent, reminder[0]);
    assert.match(w.actions.at(-1)!.detail, /^Morning reminder sent on WhatsApp for claim CLM-000001: Photos of the damage\.$/);
    // A second run the same morning sends nothing (the agent action says it went out today).
    w.deps.lastReminderOn = async () => morning.toISOString();
    assert.deepEqual(await claimsDemoReminder(w.deps, PHONE, CONTACT, tick(morning, 5), { template: true }), [{ reference: 'CLM-000001', skipped: 'reminded-today' }]);
    assert.deepEqual(w.since(), []);

    // The photo half an hour later goes on the list: filed as the photos of the damage, and that's everything.
    w.replies.push({});
    assert.equal(await say(w, '', tick(morning, 30), photo), 'follow-on');
    assert.deepEqual(w.filed.map((f) => f.itemKey), ['damagePhoto']);
    assert.match(w.since().join('\n'), /Thanks, that's everything we need from you for now\./);
    assert.equal(w.store.get(PHONE)?.resume.followOn, null);
    assert.deepEqual(w.signatureCalls, ['claim-1']); // the form went out once, the evening before
    assert.match(w.actions.at(-1)!.detail, /^Claim CLM-000001: the client has now sent everything Tina listed as still to come\./);
});

test('TTTFG-5212: no reminder while the client is reporting a claim; the demo numbers as WhatsApp numbers', async () => {
    const w = world();
    await say(w, 'Someone drove into the back of my car at the Claremont robot', DAY1);
    w.since();
    assert.equal(await claimsDemoReminder(w.deps, PHONE, CONTACT, tick(DAY1, 22 * 60)), 'walkthrough');
    assert.deepEqual(w.since(), []);
    assert.deepEqual(demoPhones(`27723203629:${CONTACT}, +27 83 285 2913:${CONTACT}, bad`), [
        { phone: '27723203629', contactId: CONTACT }, { phone: '27832852913', contactId: CONTACT },
    ]);
});

test('the user (18 Nov 2026): replying STOP stops the reminders on the open claims, tells the owner, and the next morning sends nothing', async () => {
    const quiet: Row = {
        id: 'claim-1', reference: 'CLM-000001', contactId: CONTACT, providerId: 'prov-discovery', insurer: 'Discovery Insure', claimType: 'Motor accident',
        facts: { claimType: 'Motor accident', description: 'Rear-ended at the Claremont robot', incidentAt: '2026-10-12T15:30:00Z', place: 'Claremont',
            thirdParties: false, saps: false, injuries: false },
        sapsCaseNumber: 'AR 77/10/2026', sapsStation: 'Claremont',
        status: 'Awaiting client docs', signatureStatus: 'Not sent', claimFormId: MOTOR.id, answers: {}, evidence: [], owner: SIPHO,
        lastClientMessageOn: '2026-10-14T05:00:00.000Z',
    };
    const w = world({ rows: [quiet] });
    // Day 1: a reminder goes. The client answers "STOP".
    assert.deepEqual(await claimsDemoReminder(w.deps, PHONE, CONTACT, new Date('2026-10-15T06:00:00Z'), { template: true }), [{ reference: 'CLM-000001', sent: 'template', lines: ['The answer to 1 more question', 'Photos of the damage'] }]);
    w.since();
    assert.equal(await say(w, 'STOP', new Date('2026-10-15T07:00:00Z')), 'reminders-stopped');
    assert.deepEqual(w.since(), [REMINDERS_STOPPED]);
    assert.equal(remindersOff(w.rows[0].answers), true);
    const note = w.actions.filter((a) => a.kind === 'Follow-up');
    assert.equal(note.length, 1);
    assert.equal(note[0].owner.name, 'Sipho');
    assert.match(note[0].detail, /^Claim CLM-000001: the client asked to stop the morning reminders/);
    // The next morning (and the day after): nothing goes to the client.
    w.rows[0].lastClientMessageOn = '2026-10-14T05:00:00.000Z';
    assert.deepEqual(await claimsDemoReminder(w.deps, PHONE, CONTACT, new Date('2026-10-16T06:00:00Z'), { template: true }), [{ reference: 'CLM-000001', skipped: 'opted-out' }]);
    assert.deepEqual(w.since(), []);
    // A message that only mentions stopping something else is read as it always was.
    assert.notEqual(await say(w, 'the car will not stop leaking', new Date('2026-10-16T09:00:00Z')), 'reminders-stopped');
});

test("TTTFG-5212: the claim owner's day-5 alert and stop-day call go through the host, once each; the days are settings", async () => {
    const quiet: Row = {
        id: 'claim-1', reference: 'CLM-000001', contactId: CONTACT, providerId: 'prov-discovery', insurer: 'Discovery Insure', claimType: 'Motor accident',
        facts: { claimType: 'Motor accident', description: 'Rear-ended at the Claremont robot', incidentAt: '2026-10-12T15:30:00Z', place: 'Claremont',
            thirdParties: false, saps: false, injuries: false },
        sapsCaseNumber: 'AR 77/10/2026', sapsStation: 'Claremont', // a motor accident always gets the SAPS step (2 Nov 2026)
        status: 'Awaiting client docs', signatureStatus: 'Not sent', claimFormId: MOTOR.id, answers: {}, evidence: [], owner: SIPHO,
        lastClientMessageOn: '2026-10-14T05:00:00.000Z',
    };
    const w = world({ rows: [quiet] });
    const followUps = () => w.actions.filter((a) => a.kind === 'Follow-up');

    // Day 5 (Monday 08:00): the reminder goes as the template, and Sipho gets the alert.
    assert.deepEqual(await claimsDemoReminder(w.deps, PHONE, CONTACT, new Date('2026-10-19T06:00:00Z'), { template: true }),
        [{ reference: 'CLM-000001', sent: 'template', broker: 'alert', lines: ['The answer to 1 more question', 'Photos of the damage'] }]);
    assert.deepEqual(followUps().map((a) => [a.owner.name, a.regarding.id, a.template?.name]), [['Sipho', 'claim-1', 'Claim - client quiet (broker alert)']]);
    assert.match(followUps()[0].detail, /^Claim CLM-000001: the client hasn't sent the missing items in 5 days\. Still needed: /);

    // Day 10 (Saturday): no reminder, and the call. The alert isn't written twice.
    w.deps.lastBrokerStepOn = async (_id, step) => (step === 'alert' ? '2026-10-19T06:00:05.000Z' : null);
    w.since();
    assert.deepEqual(await claimsDemoReminder(w.deps, PHONE, CONTACT, new Date('2026-10-24T06:00:00Z'), { template: true }),
        [{ reference: 'CLM-000001', skipped: 'quiet-too-long', broker: 'call' }]);
    assert.deepEqual(w.since(), []);
    assert.deepEqual(followUps().map((a) => a.template?.name), ['Claim - client quiet (broker alert)', 'Claim - client quiet (phone the client)']);
    assert.match(followUps()[1].detail, /^Claim CLM-000001: please phone the client\. They haven't sent the missing items in 10 days/);

    // CLAIMS_BROKER_ALERT_DAYS and CLAIMS_STOP_AFTER_DAYS: a number above 0, else the package's 5 and 10.
    assert.deepEqual(reminderDays('3', ' 7 '), { brokerAlertDays: 3, stopAfterDays: 7 });
    assert.deepEqual(reminderDays(undefined, ''), {});
    assert.deepEqual(reminderDays('0', 'ten'), {});
});

// ---- TTTFG-4830: voice notes ----

const VOICE = { id: 'media-voice-1', mimeType: 'audio/ogg; codecs=opus' };
const speak = (w: ReturnType<typeof world>, now: Date) =>
    claimsDemoTurn(w.deps, { phone: PHONE, contactId: CONTACT, text: '', voice: VOICE, wamid: `wamid.${now.getTime()}` }, now);
/** The transcription answers `heard`, and keeps the hint it was given. */
function hearing(w: ReturnType<typeof world>, heard: VoiceHeard) {
    const hints: string[] = [];
    w.deps.transcribe = async (voice, hint) => { assert.equal(voice.id, VOICE.id); hints.push(hint); return heard; };
    return hints;
}

test('TTTFG-4830: a voice note answering the batch: transcribed with the questions as the hint, read as a transcript, and said back', async () => {
    const { w, t } = await openedOnCar({ schedule: null as never });
    delete w.deps.scheduleBatchCheck;
    const asked = w.store.get(PHONE)!.lastSent!;
    const hints = hearing(w, { text: 'um ja so one is a Toyota two Corolla and the registration is C A one two three four five six' });
    const systems: string[] = [];
    const reply = w.deps.replyModel;
    w.deps.replyModel = async (req) => (systems.push(req.system), reply(req));
    w.replies.push({ kind: 'value', otherAnswers: [other('carMake', 'Toyota'), other('carModel', 'Corolla'), other('carRegistration', 'CA 123456')] });

    assert.equal(await speak(w, tick(t, 1)), 'follow-on');
    assert.ok(hints[0].endsWith(`Tina asked: ${asked.replace(/\s+/g, ' ')}`), hints[0]);
    assert.match(hints[0], /1\. What make is the car\? 2\. What model is it\?/);
    assert.ok(systems[0].includes(SPOKEN_HELP));
    const said = w.since();
    assert.equal(said[0], "From your voice note I noted:\n\n1. *What make is the car?* Toyota\n2. *What model is it?* Corolla\n3. *What is the car's registration number?* CA 123456\n\nIf I misheard anything, just tell me.");
    assert.match(said.slice(1).join('\n'), /Please send me photos of the damage/i);
    assert.equal(w.rows[0].answers.carRegistration?.value, 'CA 123456');
});

test('TTTFG-4830: a voice note Tina can\'t use: she says why, and nothing is read or saved', async () => {
    for (const problem of ['unclear', 'too-long', 'unsupported', 'unavailable'] as const) {
        const { w, t } = await openedOnCar();
        const before = structuredClone(w.store.get(PHONE));
        hearing(w, { problem });
        let read = 0;
        w.deps.replyModel = async () => (read++, blankReply);
        assert.equal(await speak(w, tick(t, 1)), 'voice-unheard');
        assert.deepEqual(w.since(), [VOICE_PROBLEM[problem]]);
        assert.equal(read, 0);
        assert.deepEqual(w.store.get(PHONE), before); // Tina's questions stay what the next reply is read against
        assert.deepEqual(w.rows[0].answers, {});
    }
    // Voice notes off (no transcription): "can't listen right now".
    const { w, t } = await openedOnCar();
    delete w.deps.transcribe;
    assert.equal(await speak(w, tick(t, 1)), 'voice-unheard');
    assert.deepEqual(w.since(), [VOICE_PROBLEM.unavailable]);
});

test('TTTFG-4830: a voice note while reporting the claim is read as a transcript too; a voice note is never "#reset"', async () => {
    const w = world();
    await say(w, 'Someone drove into the back of my car at the Claremont robot', DAY1);
    w.since();
    const systems: string[] = [];
    const understand = w.deps.understandModel;
    w.deps.understandModel = async (req) => (systems.push(req.system), understand(req));
    hearing(w, { text: 'yes the discovery one' });
    assert.equal(await speak(w, tick(DAY1, 1)), 'walkthrough');
    assert.ok(systems[0].includes(SPOKEN_HELP));
    assert.deepEqual(w.store.get(PHONE)?.said, ['Someone drove into the back of my car at the Claremont robot', 'yes the discovery one']);

    hearing(w, { text: '#reset' });
    assert.notEqual(await speak(w, tick(DAY1, 2)), 'reset');
    assert.equal(w.withdrawn.length, 0);
});

test('TTTFG-4830: the transcription hint says who is speaking and ends with what Tina asked, kept short', () => {
    assert.match(voiceHint(null), /^A South African client answers Tina/);
    assert.ok(!voiceHint(null).includes('Tina asked'));
    const long = voiceHint(`A few questions about your car.\n1. ${'What make is the car? '.repeat(100)}`);
    assert.match(long, /Tina asked: A few questions about your car\. 1\. What make/);
    assert.ok(long.length < 1200);
});

// ---- TTTFG-4830: photos for one item, sent together ----

test('TTTFG-4830: the front and back of the licence: both filed as the licence, one answer after the photos stop', async () => {
    const LICENCE: StoredClaimForm = {
        ...MOTOR, id: 'cf-licence',
        questionList: [
            q('driverName', 'Who was driving the vehicle?'),
            q('driversLicence', "A photo of the front and back of the driver's licence.", { kind: 'evidence', answerType: 'photo', name: "the photo of the driver's licence" }),
            q('driverId', "A photo of the driver's ID document or ID card.", { kind: 'evidence', answerType: 'photo', name: "the photo of the driver's ID" }),
        ],
    };
    const w = world({ form: LICENCE });
    const scheduled: [string, string, string][] = [];
    w.deps.scheduleBatchCheck = async (phone, token, what) => void scheduled.push([phone, token, what]);
    let t = DAY1;
    await say(w, 'Someone drove into the back of my car at the Claremont robot', t);
    let outcome = '';
    for (let i = 0; i < 8 && outcome !== 'opened'; i++) outcome = await say(w, 'reply', (t = tick(t, 1)));
    w.replies.push({ kind: 'value', valueText: 'Me' });
    await say(w, 'Me', (t = tick(t, 1)));
    assert.match(w.since().at(-1)!, /front and back of the driver's licence/);

    // Two photos in a row; Claude guesses the second is the ID (the licence looks in): it is still the licence.
    const front: ClientFile = { ...photo, id: 'media-front' };
    const back: ClientFile = { ...photo, id: 'media-back' };
    w.replies.push({});
    await say(w, '', (t = tick(t, 1)), front);
    w.replies.push({ forItem: 'driverId' });
    await say(w, '', (t = tick(t, 0.1)), back);
    assert.deepEqual(w.since(), []); // nothing while the photos come in
    assert.deepEqual(w.filed.map((f) => [f.file.id, f.itemKey]), [['media-front', 'driversLicence'], ['media-back', 'driversLicence']]);
    assert.deepEqual(scheduled.map(([, , what]) => what), ['files', 'files']);
    assert.equal(await claimsDemoBatchCheck(w.deps, PHONE, scheduled[0][1], tick(t, 1)), 'stale'); // the first photo's check: the second came since
    assert.equal(await claimsDemoBatchCheck(w.deps, PHONE, scheduled[1][1], tick(t, 1)), 'listed');
    assert.deepEqual(w.since(), ["Thanks, I've got the photo of the driver's licence.", "Please send me a photo of the driver's ID document or ID card."]);
    assert.equal(filesQuietMs(undefined), 15_000);
    assert.equal(filesQuietMs('5000'), 5_000);
});

test('TTTFG-5196: quiet on the optional item after the last required one: the next check is scheduled, and it sends the link', async () => {
    const FORM: StoredClaimForm = {
        ...MOTOR, id: 'cf-optional',
        questionList: [
            q('driverName', 'Who was driving the vehicle?'),
            q('driversLicence', "A photo of the driver's licence.", { kind: 'evidence', answerType: 'photo', name: "the photo of the driver's licence" }),
            q('dashcam', 'Any dashcam video, if you have one.', { kind: 'evidence', answerType: 'video', required: false, name: 'the dashcam video' }),
        ],
    };
    const w = world({ form: FORM });
    const scheduled: [string, string, string][] = [];
    w.deps.scheduleBatchCheck = async (phone, token, what) => void scheduled.push([phone, token, what]);
    let t = DAY1;
    await say(w, 'Someone drove into the back of my car at the Claremont robot', t);
    let outcome = '';
    for (let i = 0; i < 8 && outcome !== 'opened'; i++) outcome = await say(w, 'reply', (t = tick(t, 1)));
    w.replies.push({ kind: 'value', valueText: 'Me' });
    await say(w, 'Me', (t = tick(t, 1)));
    w.replies.push({});
    await say(w, '', (t = tick(t, 1)), photo);
    assert.deepEqual(scheduled.map(([, , what]) => what), ['files']);

    // The photo's quiet spell: the licence is in, the dashcam video is asked, and the next check (a longer one) is set.
    assert.equal(await claimsDemoBatchCheck(w.deps, PHONE, scheduled[0][1], tick(t, 1)), 'listed');
    assert.match(w.since().at(-1)!, /dashcam video/);
    assert.deepEqual(scheduled.map(([, , what]) => what), ['files', 'optional']);
    assert.deepEqual(w.signatureCalls, []);

    // Nothing from the client: the claim ends without the video, with the link.
    assert.equal(await claimsDemoBatchCheck(w.deps, PHONE, scheduled[1][1], tick(t, 11)), 'listed');
    assert.deepEqual(w.signatureCalls, ['claim-1']);
    assert.deepEqual(w.since(), ['If you find the dashcam video later, you can still send it here.', 'Thank you for submitting the details. One of our consultants will be in contact with you.']);
    assert.equal(w.store.get(PHONE)?.resume.followOn, null);
    assert.equal(optionalQuietMs(undefined), 600_000);
});


test('TTTFG-4830 (QC, 28 Oct): "this claim is fraud, I never logged it" on the list: Tina stops, tells the broker, and offers a new claim', async () => {
    const w = world();
    let t = DAY1;
    await say(w, 'Someone drove into the back of my car at the Claremont robot', t);
    let outcome = '';
    for (let i = 0; i < 8 && outcome !== 'opened'; i++) outcome = await say(w, 'reply', (t = tick(t, 1)));
    w.replies.push({ kind: 'value', valueText: 'Me, Adriaan' });
    await say(w, 'Me, Adriaan', (t = tick(t, 2)));
    w.replies.push({ kind: 'not-yet' });
    await say(w, "I'll take them tonight", (t = tick(t, 2)));
    w.since();

    const fraud = 'Can you help me this claim is fraud or hijacked because I never logged it';
    w.replies.push({ kind: 'question', clientQuestion: 'Can you help me?', forBroker: true, offTrack: 'not-theirs' });
    assert.equal(await say(w, fraud, (t = tick(t, 30))), 'follow-on');
    // TTTFG-4830 (28 Oct 2026, TTT's feedback): the client is never told the broker's name.
    assert.deepEqual(w.since(), ["I'm sorry about that. I've asked your broker to look into claim *CLM-000001* (motor accident, 22/10/2026) and contact you. "
        + "I won't ask you anything more about it for now.\n\nWould you like to open a new claim instead?"]);
    const followUp = w.actions.at(-1)!;
    assert.equal(followUp.kind, 'Follow-up');
    assert.equal(followUp.urgent, true);
    assert.match(followUp.detail, new RegExp(`"${fraud}"`));
    assert.equal(w.store.get(PHONE)?.resume.pending?.kind, 'clarify');

    // The "Open a new claim" tap is read without Claude, and the walkthrough starts.
    assert.equal(await say(w, 'Open a new claim', (t = tick(t, 1))), 'new-claim');
    assert.equal(w.since().at(-1), 'What is your claim for? Please pick one from the list.'); // 18 Nov 2026: the kind of claim first
    assert.notEqual(w.store.get(PHONE)?.walk, null);
});

test('TTTFG-4830 (QC, 28 Oct): "Can we not continue with this claim?" at the summary: Tina asks, "Stop here" ends it with nothing logged', async () => {
    const w = world();
    let t = DAY1;
    await say(w, 'Someone drove into the back of my car at the Claremont robot', t);
    // Through to the summary, a photo on the way.
    for (let i = 0; i < 6 && !/Here's what I have/.test(w.sent.at(-1) ?? ''); i++) await say(w, 'reply', (t = tick(t, 1)));
    await say(w, '', (t = tick(t, 1)), photo);
    assert.match(w.sent.join('\n'), /Here's what I have/);
    w.since();
    const understandModel = w.deps.understandModel;
    w.deps.understandModel = async () => ({ ...blankAnswer, kind: 'stop' });
    assert.equal(await say(w, 'Can we not continue with this claim because it is a fraudulent claim?', (t = tick(t, 1))), 'walkthrough');
    assert.deepEqual(w.since(), ["Would you like me to stop? I haven't logged a claim yet, so nothing goes to your insurer."]);
    w.deps.understandModel = understandModel;
    // The "Stop here" tap is read without Claude.
    assert.equal(await say(w, 'Stop here', (t = tick(t, 1))), 'walkthrough');
    assert.deepEqual(w.since(), ["No problem, I've stopped, and no claim was logged. If you want to report something later, just send me a message."]);
    assert.equal(w.rows.length, 0);
    assert.equal(w.store.get(PHONE)?.walk, null);
    assert.deepEqual(w.store.get(PHONE)?.held, []); // the photo doesn't go to their next claim
});

// ---- TTTFG-5562: the guided form ----------------------------------------------------------------------------------

function guidedWorld() {
    const w = world();
    const ports = w.deps.ports;
    w.deps.ports = (r, sent) => ({ ...ports(r, sent), guidedFormLink: async () => ({ url: 'https://tina.example/claim-form/abc', firstName: 'Adriaan' }) });
    w.deps.guidedForm = true;
    return w;
}
async function openClaim(w: ReturnType<typeof world>) {
    let t = DAY1;
    // 18 Nov 2026: with the form, a car accident on the only motor policy opens at once.
    let outcome = await say(w, 'Someone drove into the back of my car at the Claremont robot', t);
    for (let i = 0; i < 8 && outcome !== 'opened'; i++) outcome = await say(w, 'reply', (t = tick(t, 1)));
    assert.equal(outcome, 'opened');
    return t;
}

test('TTTFG-5562 AC 1: with the setting on, the link goes straight after the policy and the kind of claim: the form asks the rest', async () => {
    const w = guidedWorld();
    await openClaim(w);
    const followOn = w.store.get(PHONE)?.resume.followOn;
    assert.equal(followOn?.phase, 'form');
    // The user (9 Nov 2026): the form and nothing else after the walkthrough: no reference, no AI notice, no offer to chat.
    assert.equal(w.sent.at(-1), 'Fill out the form below to submit your claim.');
    const all = w.sent.join('\n');
    assert.doesNotMatch(all, /Your claim reference is/);
    assert.doesNotMatch(all, /TTT uses AI tools/);
    assert.doesNotMatch(all, /"chat"/);
    assert.doesNotMatch(all, /all the facts that matter/);
    assert.doesNotMatch(all, /Tap \*Ready\*/);
    assert.doesNotMatch(all, /Please tell me in your own words/);
    // The user (13 Nov 2026, agent #348): no Done row for the link going out; the claim and the conversation already say so.
    assert.ok(!w.actions.some((a) => /Guided claim form link sent/.test(a.detail)));
});

test('TTTFG-5562: without the setting, the claim asks on WhatsApp as before', async () => {
    const w = world();
    await openClaim(w);
    assert.notEqual(w.store.get(PHONE)?.resume.followOn?.phase, 'form');
    assert.doesNotMatch(w.sent.join('\n'), /tap below to fill in your claim form/);
});

test('12 Nov 2026: a client who asks to chat gets a new link, never the questions: claims are filled on the form only', async () => {
    const w = guidedWorld();
    const t = await openClaim(w);
    w.since();
    assert.equal(await say(w, "I'd rather just chat", tick(t, 1)), 'follow-on');
    assert.equal(w.store.get(PHONE)?.resume.followOn?.phase, 'form');
    assert.deepEqual(w.since(), ["Claims are filled in on the form, so here's a new link to it. Fill out the form below to submit your claim."]);
    assert.equal(await say(w, "the link doesn't open", tick(t, 2)), 'follow-on');
    assert.equal(w.store.get(PHONE)?.resume.followOn?.phase, 'form');
    assert.match(w.since().join('\n'), /here's a new link/);
});

test('12 Nov 2026 (Netasha, DEV): a client with a claim open who reports a new one gets the form after the policy, not every question first', async () => {
    const w = guidedWorld();
    let t = await openClaim(w);
    w.since();
    // "My car windscreen cracked", read as a different incident: "Is this a new claim?", then yes.
    w.replies.push({ differentIncident: true });
    await say(w, 'My car windscreen cracked', (t = tick(t, 60)));
    w.replies.push({ kind: 'value', yesNo: true, valueBool: true });
    assert.equal(await say(w, 'yes', (t = tick(t, 1))), 'new-claim');
    assert.equal(w.store.get(PHONE)?.walk?.guided, true);
    let outcome = '';
    for (let i = 0; i < 8 && outcome !== 'opened'; i++) outcome = await say(w, 'reply', (t = tick(t, 1)));
    assert.equal(outcome, 'opened');
    const said = w.since().join('\n');
    assert.match(said, /Fill out the form below to submit your claim\.$/);
    assert.doesNotMatch(said, /Tap \*Ready\*/);
    assert.doesNotMatch(said, /what time did it happen/i);
    assert.doesNotMatch(said, /Here's what I have/);
    assert.equal(w.store.get(PHONE)?.resume.followOn?.phase, 'form');
});

test('2 Dec 2026 (PROD, CLM-001007): a second claim that can open at once gets its form link, not silence', async () => {
    const w = guidedWorld();
    let t = await openClaim(w);
    w.since();
    // "I'd like to open a windshield claim": the kind is said and one policy fits, so nothing is asked. The claim was logged,
    // Tina said nothing, and the claim had no form (the morning reminder's link then failed).
    w.replies.push({ wantsNewClaim: true, claimType: 'Windscreen', description: "I'd like to open a windshield claim" });
    assert.equal(await say(w, "I'd like to open a windshield claim", (t = tick(t, 60))), 'opened');
    assert.equal(w.rows.length, 2);
    assert.equal(w.rows[1].claimType, 'Windscreen');
    assert.equal(w.rows[1].claimFormId, 'cf-generic');
    assert.deepEqual(w.since(), ['Fill out the form below to submit your claim.']);
    const c = w.store.get(PHONE)!;
    assert.equal(c.walk, null);
    assert.equal(c.resume.followOn?.claimId, 'claim-2');
    assert.equal(c.resume.followOn?.phase, 'form');
    // What they said is read for the form's answers, as on a first claim.
    assert.match(w.reportedSeen.at(-1)!, /I'd like to open a windshield claim/);
});

test('2 Dec 2026: the same after "Is this a new claim?" and yes, with the photo sent on the way filed on the new claim', async () => {
    const w = guidedWorld();
    let t = await openClaim(w);
    w.since();
    w.replies.push({ differentIncident: true, claimType: 'Windscreen', description: 'My car windscreen cracked' });
    await say(w, 'My car windscreen cracked', (t = tick(t, 60)));
    w.replies.push({});
    await say(w, '', (t = tick(t, 1)), photo);
    w.replies.push({ kind: 'value', yesNo: true, valueBool: true });
    assert.equal(await say(w, 'yes', (t = tick(t, 1))), 'opened');
    assert.equal(w.rows[1].claimFormId, 'cf-generic');
    assert.deepEqual(w.filed.map((f) => [f.file.id, f.claimId]), [['media-1', 'claim-2']]);
    assert.deepEqual(w.store.get(PHONE)?.held, []);
    assert.match(w.since().at(-1)!, /Fill out the form below to submit your claim\.$/);
});

test('TTTFG-5562: any other message while the form is open gets a reminder of the link', async () => {
    const w = guidedWorld();
    const t = await openClaim(w);
    w.since();
    w.replies.push({ decision: 'follow-on' });
    await say(w, 'ok thanks', tick(t, 1));
    assert.equal(w.store.get(PHONE)?.resume.followOn?.phase, 'form');
    assert.match(w.since().join('\n'), /Your claim form is in the link I sent you/);
});

test('TTTFG-5562 AC 6: when the client submits, the claim carries on as a chat-answered one; a stale call changes nothing', async () => {
    const w = guidedWorld();
    const t = await openClaim(w);
    w.since();
    const claimId = w.rows[0].id;
    assert.equal(await claimsFormDone(w.deps, PHONE, claimId, tick(t, 1)), 'carried-on');
    assert.notEqual(w.store.get(PHONE)?.resume.followOn?.phase, 'form');
    assert.ok(w.since().length > 0);
});

test('TTTFG-5562: a form submitted after the conversation moved on tells the broker, so it is never simply left', async () => {
    const w = guidedWorld();
    const t = await openClaim(w);
    w.since();
    w.store.get(PHONE)!.resume = { followOn: null, pending: null };
    assert.equal(await claimsFormDone(w.deps, PHONE, w.rows[0].id, tick(t, 1)), 'stale');
    assert.deepEqual(w.since(), []);
    assert.ok(w.actions.some((a) => a.kind === 'Follow-up' && /submitted the claim form/.test(a.detail)));
});

test('the user (18 Nov 2026): after Submit, what is still missing is a list with the button to the missing-items form', async () => {
    const w = guidedWorld();
    const t = await openClaim(w);
    w.since();
    // Everything answered on the form, no photo sent: the photos of the damage are still to come.
    const claim = w.rows[0];
    claim.answers = { driverName: { value: 'Adriaan', status: 'answered', at: t.toISOString(), source: 'form' } };
    assert.equal(await claimsFormDone(w.deps, PHONE, claim.id, tick(t, 1)), 'carried-on');
    const said = w.since().join('\n');
    assert.match(said, /\*Things we still need from you:\*\n\n- Photos of the damage/);
    // The user, 18 Nov 2026: the form is the way to add it; never "or send it here".
    assert.match(said, /Tap \*Add missing items\* to add (it|them) to your claim\./);
    assert.doesNotMatch(said, /send (it|them) here/);
    assert.equal(w.store.get(PHONE)?.resume.followOn?.phase, 'still-need');
});

test('the user (18 Nov 2026): the missing-items form sent after the conversation moved on still carries on, and keeps no other claim\'s state', async () => {
    const w = guidedWorld();
    const t = await openClaim(w);
    const claim = w.rows[0];
    claim.answers = { driverName: { value: 'Adriaan', status: 'answered', at: t.toISOString(), source: 'form' } };
    claim.signatureStatus = 'Signed';
    claim.status = 'Awaiting client docs';
    w.store.get(PHONE)!.resume = { followOn: null, pending: null };
    w.since();
    assert.equal(await claimsFormDone(w.deps, PHONE, claim.id, tick(t, 1)), 'carried-on');
    assert.match(w.since().join('\n'), /Tap \*Add missing items\*/);
    assert.ok(!w.actions.some((a) => /no signing link went out/.test(a.detail)), 'not the stale Follow-up');
    assert.equal(w.store.get(PHONE)?.resume.followOn?.claimId, claim.id);
});

// ---- TTTFG-5935 AC 10: a claim opened on the shareable claim link ----

/** What the link does on Start my claim: openLinkClaim, then the follow-on on the client's conversation. */
async function linkClaim(w: ReturnType<typeof world>, at: Date) {
    const made = await openLinkClaim(w.deps.ports('', () => {}), { contactId: CONTACT, policy: POLICY, claimType: 'Motor accident', at: at.toISOString() });
    await linkClaimFollowOn(w.deps, PHONE, CONTACT, 'req-link', { kind: 'start', claimId: made.id, describedAsTheft: false }, at);
    return made;
}

test('TTTFG-5935 AC 10: a link claim goes on the guided form, and its Submit carries on as a Tina claim\'s does', async () => {
    const w = guidedWorld();
    const made = await linkClaim(w, DAY1);
    const c = w.store.get(PHONE)!;
    assert.equal(c.resume.followOn?.claimId, made.id);
    assert.equal(c.resume.followOn?.phase, 'form');
    assert.equal(c.requestId, 'req-link');
    assert.equal(w.rows[0].status, 'FNOL logged');
    // The form's answers, then Submit: the same path as a WhatsApp claim's form (TTTFG-5562 AC 6 above).
    const claim = w.rows[0];
    claim.answers = { driverName: { value: 'Adriaan', status: 'answered', at: DAY1.toISOString(), source: 'form' } };
    w.since();
    assert.equal(await claimsFormDone(w.deps, PHONE, made.id, tick(DAY1, 5)), 'carried-on');
    assert.ok(!w.actions.some((a) => /no signing link went out/.test(a.detail)), 'not the stale Follow-up');
    assert.match(w.since().join('\n'), /Tap \*Add missing items\*/);
    assert.equal(w.store.get(PHONE)?.resume.followOn?.claimId, made.id);
});

test('TTTFG-5935 AC 10: a link claim takes over from an earlier WhatsApp claim, as a new WhatsApp claim does', async () => {
    const w = guidedWorld();
    const t = await openClaim(w);
    const first = w.rows[0].id;
    const made = await linkClaim(w, tick(t, 10));
    assert.notEqual(made.id, first);
    assert.equal(w.store.get(PHONE)?.resume.followOn?.claimId, made.id);
    assert.equal(await claimsFormDone(w.deps, PHONE, made.id, tick(t, 20)), 'carried-on');
    // The earlier claim's form, submitted later, reaches its broker as on WhatsApp when a newer claim has the conversation.
    assert.equal(await claimsFormDone(w.deps, PHONE, first, tick(t, 30)), 'stale');
});

test('TTTFG-5935 AC 10: a claim report in progress on WhatsApp is kept when a link claim opens', async () => {
    const w = guidedWorld();
    const walk = { contactId: CONTACT, firstName: 'Adriaan', policies: [], step: 'describe', facts: {} } as unknown as WalkthroughState;
    w.store.set(PHONE, { contactId: CONTACT, requestId: 'req-chat', walk, resume: { followOn: null, pending: null }, held: [], said: ['my geyser burst'], lastSent: 'What happened?', updatedAt: DAY1.toISOString() });
    const made = await linkClaim(w, tick(DAY1, 60));
    const c = w.store.get(PHONE)!;
    assert.deepEqual(c.walk, walk);
    assert.equal(c.requestId, 'req-chat');
    assert.equal(c.lastSent, 'What happened?');
    assert.equal(c.resume.followOn?.claimId, made.id);
    // Abandoned (over 72 hours): the link claim's conversation replaces it.
    const w2 = guidedWorld();
    w2.store.set(PHONE, { contactId: CONTACT, requestId: 'req-chat', walk, resume: { followOn: null, pending: null }, held: [], lastSent: null, updatedAt: DAY1.toISOString() });
    await linkClaim(w2, tick(DAY1, 73 * 60));
    assert.equal(w2.store.get(PHONE)?.walk, null);
    assert.equal(w2.store.get(PHONE)?.requestId, 'req-link');
});

test('TTTFG-5935 AC 8, AC 10: Carry on puts the open claim back on the conversation, so its Submit carries on too', async () => {
    const w = guidedWorld();
    const made = await linkClaim(w, DAY1);
    // Something else took the conversation since.
    w.store.get(PHONE)!.resume = { followOn: null, pending: null };
    await linkClaimFollowOn(w.deps, PHONE, CONTACT, '', { kind: 'resume', claimId: made.id }, tick(DAY1, 60));
    const c = w.store.get(PHONE)!;
    assert.equal(c.resume.followOn?.claimId, made.id);
    assert.equal(c.requestId, 'req-link', 'the conversation\'s request is kept');
    assert.equal(w.rows.length, 1, 'no second claim');
    assert.equal(await claimsFormDone(w.deps, PHONE, made.id, tick(DAY1, 70)), 'carried-on');
});

// ---- TTTFG-5299: roadside help on the demo numbers ----
const ROADSIDE = { roadside: true, fromDamage: false, someoneHurt: false };
const withRoadside = (w: ReturnType<typeof world>, route: Record<string, unknown> = ROADSIDE) => {
    const roadsideRequests: string[] = [];
    w.deps.roadsideModel = async () => route;
    w.deps.openRoadsideRequest = async (_c, _p, text) => (roadsideRequests.push(text), 'req-roadside');
    return roadsideRequests;
};

test('TTTFG-5299: a demo client who has broken down gets the insurer\'s number, and no claim opens', async () => {
    const w = world({ isClaim: false });
    const roadside = withRoadside(w);
    assert.equal(await say(w, "I've broken down on the N1", DAY1), 'roadside');
    const [reply] = w.since();
    assert.match(reply, /Discovery Insure's roadside assistance line on \*0860 333 444\*/);
    assert.match(reply, /tap the button below to complete your claim/);
    assert.match(reply, /Discovery Insure will confirm what your policy includes when you call\./);
    assert.deepEqual(roadside, ["I've broken down on the N1"]);
    assert.deepEqual(w.requests, [], 'no claim request');
    assert.equal(w.rows.length, 0);
    assert.deepEqual(w.actions.map((a) => [a.kind, a.open, a.regarding.id]), [['Created', true, 'req-roadside']]);
    assert.equal(w.store.get(PHONE)!.roadside?.step, 'claim-offer', 'kept for the "Complete my claim" tap');
});

test('TTTFG-5299: the "Complete my claim" tap starts the claim walkthrough on the same policy; the roadside state is kept between', async () => {
    const OM: Policy = { id: 'pol-om', providerId: 'prov-om', insurer: 'Old Mutual Insure', product: 'Motor', policyNumber: 'OM-1', assistNumber: '0860 600 600' };
    const w = world({ policies: [POLICY, OM] });
    withRoadside(w);
    assert.equal(await say(w, 'My car broke down and I need a tow', DAY1), 'roadside');
    assert.deepEqual(w.since(), ['Which policy is this car on?']);
    assert.equal(w.store.get(PHONE)!.roadside?.requestId, 'req-roadside');
    assert.equal(await say(w, '2', tick(DAY1, 1)), 'roadside');
    const [number, ...more] = w.since();
    assert.match(number, /0860 600 600/);
    assert.match(number, /tap the button below to complete your claim/);
    assert.deepEqual(more, [], 'one message: the number and the button together');
    assert.equal(await say(w, 'Complete my claim', tick(DAY1, 2)), 'started');
    assert.deepEqual(w.requests, ['My car broke down and I need a tow']);
    const kept = w.store.get(PHONE)!;
    assert.equal(kept.roadside ?? null, null);
    assert.equal(kept.walk?.policyId, 'pol-om');
    assert.doesNotMatch(w.since().join('\n'), /Which policy|Is this claim about/);
});

test('TTTFG-5299 (18 Nov 2026): with the guided form on, the tap opens the claim at once and sends the form: no question in between', async () => {
    const w = guidedWorld();
    withRoadside(w);
    assert.equal(await say(w, "I've broken down on the N1", DAY1), 'roadside');
    const [number, ...more] = w.since();
    assert.match(number, /roadside assistance line on \*0860 333 444\*/);
    assert.deepEqual(more, []);
    assert.equal(w.rows.length, 0, 'nothing opens before the tap');
    assert.equal(await say(w, 'Complete my claim', tick(DAY1, 1)), 'opened');
    assert.equal(w.rows.length, 1);
    assert.equal(w.rows[0].claimType, 'Motor accident', 'roadside knows it is a car: a motor claim');
    assert.equal(w.store.get(PHONE)!.resume.followOn?.phase, 'form');
    const after = w.since().join('\n');
    assert.match(after, /Fill out the form below to submit your claim\./);
    assert.doesNotMatch(after, /What kind of claim|Which policy|Is this claim about/);
    assert.equal(w.store.get(PHONE)!.roadside ?? null, null, 'roadside is over');
});

test('TTTFG-5299 (18 Nov 2026): "ok" keeps the button on offer; "send the number again" is a new roadside request', async () => {
    const w = world({ isClaim: false });
    const roadside = withRoadside(w);
    assert.equal(await say(w, "I've broken down on the N1", DAY1), 'roadside');
    w.since();
    assert.equal(await say(w, 'ok', tick(DAY1, 1)), 'roadside');
    assert.match(w.since()[0], /^You're welcome\./);
    assert.equal(w.store.get(PHONE)!.roadside?.step, 'claim-offer');
    assert.equal(await say(w, "I'm still stuck, please send the roadside number again", tick(DAY1, 2)), 'roadside');
    assert.match(w.since()[0], /0860 333 444/);
    assert.deepEqual(roadside, ["I've broken down on the N1", "I'm still stuck, please send the roadside number again"]);
    assert.equal(w.rows.length, 0, 'still no claim');
});

test('TTTFG-5299: roadside off (no model): a breakdown is read as anything else, and no roadside request opens', async () => {
    const w = world({ isClaim: false });
    assert.equal(await say(w, "I've broken down on the N1", DAY1), 'hello');
});

test('TTTFG-5299 (code review): an answer to an open claim\'s question is never read as roadside', async () => {
    const w = world({ isClaim: false });
    let roadsideCalls = 0;
    w.deps.roadsideModel = async () => (roadsideCalls++, ROADSIDE);
    w.deps.openRoadsideRequest = async () => 'req-roadside';
    await w.deps.save(PHONE, {
        contactId: CONTACT, requestId: 'req-1', walk: null, held: [], lastSent: 'Where is the vehicle now?',
        resume: { followOn: { claimId: 'claim-1', phase: 'items', asking: 'vehicleWhere', misses: 0 } as never, pending: null },
    });
    // The message goes on to be read against the claim (this world holds no claim row, so that part may throw here):
    // the point is that roadside never saw it.
    const out = await say(w, "It's stuck at the tow yard in Epping", DAY1).catch(() => 'read against the claim');
    assert.notEqual(out, 'roadside');
    assert.equal(roadsideCalls, 0);
});

// ---- Claims go live (20 Nov 2026): a real client, through the same host (deps.live) ----

test('claims go live: a live client who says something that is not a claim is let go: nothing said, opened or kept', async () => {
    const w = world({ isClaim: false });
    w.deps.live = true;
    assert.equal(await say(w, 'Can you check my car cover is up to date?', DAY1), 'not-claims');
    assert.deepEqual(w.sent, []);
    assert.equal(w.requests.length, 0);
    assert.equal(w.store.has(PHONE), false);
    // A file with no claim: let go too (service routing files it for the broker), not held for a claim that never comes.
    assert.equal(await say(w, '', tick(DAY1, 1), photo), 'not-claims');
    assert.equal(w.store.has(PHONE), false);
});

test('claims go live: the claim tap or link (force) starts a claim without asking the model whether it is one', async () => {
    const w = guidedWorld();
    w.deps.live = true;
    w.deps.intentModel = async () => { throw new Error('the intent model must not be asked'); };
    const outcome = await claimsDemoTurn(w.deps, { phone: PHONE, contactId: CONTACT, text: "Hi Tina, I'd like to open an insurance claim.", wamid: 'w1', force: true }, DAY1);
    assert.ok(['started', 'opened'].includes(outcome), outcome);
    assert.equal(w.requests.length, 1);
});

test('claims go live: a live claim runs to the form exactly as on a demo number', async () => {
    const w = guidedWorld();
    w.deps.live = true;
    await openClaim(w);
    assert.equal(w.store.get(PHONE)?.resume.followOn?.phase, 'form');
    assert.equal(w.sent.at(-1), 'Fill out the form below to submit your claim.');
});

test('claims go live: "#reset" means nothing to a real client: no claim is withdrawn', async () => {
    const w = guidedWorld();
    w.deps.live = true;
    const t = await openClaim(w);
    assert.equal(w.rows.length, 1);
    assert.notEqual(await say(w, '#reset', tick(t, 30)), 'reset');
    assert.deepEqual(w.withdrawn, []);
    assert.notEqual(w.rows[0].status, 'Withdrawn');
    assert.ok(w.store.has(PHONE));
});
