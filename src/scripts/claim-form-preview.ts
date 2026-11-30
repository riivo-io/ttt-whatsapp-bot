/**
 * TTTFG-5562: the guided claim form on localhost, with every go-live form and a made-up claim held in memory. Nothing
 * touches the CRM, SharePoint or WhatsApp, so it's safe to click through on a phone-sized window.
 *
 *   npx tsx src/scripts/claim-form-preview.ts [--port 3456] [--configs ../ttt-preseason-agent/config/claimforms] [--https]
 *
 * --https (the user, 9 Nov 2026): a phone only lets a page use its microphone over https, so the voice buttons show on a
 * phone on the same Wi-Fi only with this. The certificate is made on the spot and signed by nobody, so the phone warns
 * once: tap through (Safari: Show Details, then visit this website).
 *
 * --email: the links are an email claim's (a callback to the email agent, and the email agent can use the signature), as the
 * email agent makes them. --carry fail: the email agent refuses when Submit tells it (what Tina's Submit then says);
 * --carry slow: it takes 20 seconds to answer (--carry-ms to change that).
 *
 * It prints one link per form. A voice recording comes back as a sample sentence; Submit prints what Tina would do next.
 * GET /__claim/<form name> shows what the form has saved so far, for the checks in the test walkthrough.
 *
 * --both (the user, 20 Nov 2026): each claim gets the client's link and the broker's link, as when both are out, to try the
 * two at once (open them in two windows). The list shows the broker's link under each form.
 *
 * --top-up (the user, 18 Nov 2026): every claim is one already submitted and signed, with its questions answered and its
 * files and SAPS case number still to come, so each link opens the missing-items form (guided.ts topUp).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import https from 'node:https';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { createGuidedLink, formSignatureFor, memoryLinkStore, type GuidedLinkDeps, type GuidedLinkRow } from '../claimform/links';
import { expandRows } from '../departments/insurance/claimform';
import type { ClaimForm } from '../departments/insurance/contracts';
import type { FollowOnClaim, FollowOnPorts, StoredClaimForm } from '../departments/insurance/followon';
import { fileGuided, finishGuided, guidedView, saveGuided, type GuidedPorts } from '../departments/insurance/guided';
import { claimFormRouter, type ClaimFormSession } from '../routes/claimForm.route';

const arg = (name: string, fallback: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : fallback;
};
const PORT = Number(arg('port', '3456'));
const DIR = arg('configs', '../ttt-preseason-agent/config/claimforms');
const HTTPS = process.argv.includes('--https');
const EMAIL = process.argv.includes('--email');
/** The user (20 Nov 2026): --broker opens each form as the claim's broker sees it (links.ts kind 'broker'). */
const BROKER = process.argv.includes('--broker');
const BOTH = process.argv.includes('--both');
const brokerLinks: Record<string, string> = {};
const CARRY = arg('carry', '');
const CARRY_MS = Number(arg('carry-ms', '20000'));
const TOP_UP = process.argv.includes('--top-up');
const SCHEME = HTTPS ? 'https' : 'http';
const LAN = Object.values(networkInterfaces()).flat().filter((a) => a?.family === 'IPv4' && !a.internal).map((a) => a!.address);

/** A certificate for localhost and this computer's addresses on the Wi-Fi, made now and kept in a temporary folder. */
function selfSigned() {
    const dir = mkdtempSync(join(tmpdir(), 'claim-form-preview-'));
    const san = ['DNS:localhost', 'IP:127.0.0.1', ...LAN.map((ip) => `IP:${ip}`)].join(',');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=claim-form-preview',
        '-addext', `subjectAltName=${san}`, '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
    return { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) };
}

const CRM = {
    contact: { fullname: 'Sipho Ndlovu', firstname: 'Sipho', lastname: 'Ndlovu', mobilephone: '082 413 7720', telephone1: '021 975 3310', emailaddress1: 'sipho@example.co.za', ttt_idnumber: '8406115123087' },
    riivo_policy: { riivo_policy_no: 'DI-7730 4415', riivo_broker: 'TTT Financial Group' },
};
const EARLIER = [{
    vehicleMake: { value: 'Toyota', status: 'answered' as const, at: '2026-03-01T08:00:00Z' },
    vehicleModel: { value: 'Hilux 2.4 GD-6 Raider', status: 'answered' as const, at: '2026-03-01T08:00:00Z' },
    vehicleRegistration: { value: 'CY 482-113', status: 'answered' as const, at: '2026-03-01T08:00:00Z' },
}];

const rows: Array<{ name: string; form: StoredClaimForm }> = readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'crm-columns.json').flatMap((f) =>
    expandRows(JSON.parse(readFileSync(join(DIR, f), 'utf8'))).map((r: ClaimForm) => {
        const name = `${f.replace('.json', '')}${r.claimType ? `--${r.claimType.toLowerCase().replace(/\s+/g, '-')}` : ''}`;
        return { name, form: { ...r, id: name } };
    }))
    // The user (30 Nov 2026): no insurer's form serves a windscreen, so the generic list does, as a Windscreen claim.
    .flatMap((row) => (row.name === 'generic' ? [row, { name: 'generic--windscreen', form: { ...row.form, id: 'generic--windscreen', claimType: 'Windscreen' } as StoredClaimForm }] : [row]));

const claims = new Map<string, FollowOnClaim>();
const done: string[] = [];

function claimFor(row: { name: string; form: StoredClaimForm }, i: number): FollowOnClaim {
    const claimType = (row.form.claimType ?? 'Other') as FollowOnClaim['claimType'];
    if (TOP_UP) {
        const at = '2026-11-17T08:00:00.000Z';
        const answers = Object.fromEntries(row.form.questionList.filter((q) => q.kind === 'question')
            .map((q) => [q.key, { value: null, status: 'broker-to-confirm' as const, at, source: 'form' as const }]));
        return {
            id: row.name, reference: `CLM-${String(24117 + i).padStart(6, '0')}`, contactId: 'preview', providerId: row.form.provider ?? '', insurer: row.form.provider ?? 'Your insurer', claimType,
            facts: { claimType, incidentAt: '2026-11-16T10:00:00+02:00', place: 'Main Road, Claremont', description: 'A taxi drove into the back of my car', thirdParties: false, injuries: false, saps: true },
            sapsRequired: ['Motor accident', 'Motor theft', 'Hijacking'].includes(claimType), sapsStation: 'Claremont',
            status: 'Awaiting client docs', signatureStatus: 'Signed', readySent: true, introSent: true, claimFormId: row.form.id,
            answers: { ...answers, sapsCaseNumber: { value: null, status: 'not-yet', at, source: 'form' } }, evidence: [],
            owner: { kind: 'user', id: 'u', name: 'Preview' }, contactAddress: '12 Oak Avenue\nDurbanville\n7550',
        };
    }
    return {
        id: row.name, reference: `CLM-${String(24117 + i).padStart(6, '0')}`, contactId: 'preview', providerId: row.form.provider ?? '', insurer: row.form.provider ?? 'Your insurer', claimType,
        facts: { claimType },
        sapsRequired: ['Motor accident', 'Motor theft', 'Hijacking'].includes(claimType), status: 'FNOL logged', signatureStatus: 'Not sent', claimFormId: row.form.id, answers: {}, evidence: [],
        owner: { kind: 'user', id: 'u', name: 'Preview' }, contactAddress: '12 Oak Avenue\nDurbanville\n7550',
    };
}

const keep = (to: { claimId: string; itemKey?: string }) => {
    const c = claims.get(to.claimId)!;
    if (to.itemKey) c.evidence = [...c.evidence, { key: to.itemKey }];
};

const ports = (form: StoredClaimForm): GuidedPorts => ({
    loadClaim: async (id: string) => structuredClone(claims.get(id)!),
    claimForm: async () => form,
    saveAnswers: async (id: string, answers) => { claims.get(id)!.answers = answers; },
    saveFacts: async (id: string, v) => { claims.get(id)!.facts = { ...claims.get(id)!.facts, ...v }; },
    setSapsRequired: async () => undefined,
    createAgentAction: async () => ({ id: 'preview' }),
    saveSaps: async (id: string, v) => {
        const c = claims.get(id)!;
        if (v.caseNumber) c.sapsCaseNumber = v.caseNumber;
        if (v.station) c.sapsStation = v.station;
    },
    // 20 Nov 2026: a case number or station the client takes off the form comes off the claim, as in the CRM.
    clearSaps: async (id: string, v) => {
        const c = claims.get(id)!;
        if (v.caseNumber) c.sapsCaseNumber = undefined;
        if (v.station) c.sapsStation = undefined;
    },
    fileToPipeline: async (file, to) => {
        console.log(`  filed ${file.fileName} (${file.mimeType}) as ${to.itemKey ?? 'other'}`);
        keep(to);
        return { documentId: 'preview' };
    },
    storeVideo: async (file, to) => {
        console.log(`  stored video ${file.fileName} as ${to.itemKey ?? 'other'}`);
        keep(to);
        return { documentId: 'preview' };
    },
} as Partial<FollowOnPorts> as GuidedPorts);

function session(link: GuidedLinkRow): ClaimFormSession {
    const form = rows.find((r) => r.name === link.claim_id)!.form;
    const p = ports(form);
    return {
        view: async () => guidedView(form, structuredClone(claims.get(link.claim_id)!), CRM, EARLIER),
        save: (input) => saveGuided(p, link.claim_id, input, new Date()),
        file: (file, _bytes, itemKey) => fileGuided(p, link.claim_id, { ...file, id: `upload:${Date.now()}` }, itemKey, new Date()),
        hear: async () => ({ text: 'I was driving to a job and a white Polo drove into the back of the bakkie.' }),
        finish: () => finishGuided(p, link.claim_id, new Date()),
        stopReminders: async () => console.log(`  ${link.claim_id}: the client stopped the reminders.`),
        carryOn: async () => {
            if (CARRY === 'fail') throw new Error("the form's caller answered 500");
            if (CARRY === 'slow') await new Promise((r) => setTimeout(r, CARRY_MS));
            done.push(link.claim_id);
            const signed = await formSignatureFor(D, link.claim_id);
            if (TOP_UP) return void console.log(`  ${link.claim_id}: missing items sent. Tina would now thank the client and list anything still missing, with a new link.`);
            console.log(signed
                ? `  ${link.claim_id}: submitted and signed on the form (signature ${signed.signature.length} characters). Tina would now fill the form and sign it with this signature: no signing link.`
                : `  ${link.claim_id}: submitted. Tina would now ask on WhatsApp for anything still missing, fill the form and send the signing link.`);
        },
    };
}

const D: GuidedLinkDeps = {
    store: memoryLinkStore(), publicUrl: `${SCHEME}://localhost:${PORT}`,
    ...(BOTH ? { onBrokerLink: async (l: { claimId: string; url: string }) => { brokerLinks[l.claimId] = l.url; } } : {}),
};

async function main() {
    const d = D;
    const app = express();
    // The user (9 Nov 2026): signing on the form, as when the signing page is set up. --no-sign shows the old Submit.
    const signOnForm = !process.argv.includes('--no-sign');
    const emailSigning = { hasFormSignature: async () => true, signWithForm: async () => ({ ok: true as const }) };
    app.use('/claim-form', claimFormRouter(() => ({ ...d, session, whatsApp: '27000000000', signOnForm, ...(EMAIL ? { emailSigning } : {}) })));
    app.get('/__claim/:name', async (req, res) => res.json({
        claim: claims.get(req.params.name), submitted: done.includes(req.params.name), signedOnForm: !!(await formSignatureFor(d, req.params.name)),
    }));
    const links: Record<string, string> = {};
    // A list of every form, so the preview opens on something to click.
    app.get('/', (_req, res) => res.type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Guided form preview</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:0 auto;max-width:520px;padding:20px 16px;color:#0B0F14}h1{font-size:20px;margin:0 0 4px}p{color:#6B7684;margin:0 0 16px}a{display:block;padding:12px 14px;margin:0 0 8px;border:1px solid #CDD2D8;border-radius:10px;color:#015A8E;text-decoration:none}</style>
<h1>Guided claim form preview</h1><p>Made-up claims in memory. Nothing here touches the CRM or WhatsApp.</p>${Object.entries(links).map(([name, url]) => `<a href="${new URL(url).pathname}">${name.replace('--', ' · ').replace(/-/g, ' ')}</a>${brokerLinks[name] ? `<a href="${new URL(brokerLinks[name]).pathname}" data-broker="${name}">↳ the broker's link</a>` : ''}`).join('')}`));
    const listening = async () => {
        for (const [i, row] of rows.entries()) {
            claims.set(row.name, claimFor(row, i));
            links[row.name] = (await createGuidedLink(d, { claimId: row.name, phone: EMAIL ? '' : '27000000000', contactId: 'preview', ...(EMAIL ? { callbackUrl: 'https://agent.example/claim-form-done' } : {}), ...(BROKER ? { kind: 'broker' as const } : {}) })).url;
        }
        console.log(JSON.stringify(links, null, 1));
        if (BOTH) console.log('Broker links:', JSON.stringify(brokerLinks, null, 1));
        console.log(`Preview on ${SCHEME}://localhost:${PORT}, ${rows.length} forms. Nothing here touches the CRM or WhatsApp.`);
        for (const ip of LAN) console.log(`On a phone on the same Wi-Fi: ${SCHEME}://${ip}:${PORT}/`);
    };
    if (HTTPS) https.createServer(selfSigned(), app).listen(PORT, listening);
    else app.listen(PORT, listening);
}

void main();
