/**
 * TTTFG-4830 (claims demo): the claims package's ports against the demo CRM (TTT DEV), shared by Tina
 * (claimsDemo.service.ts) and the terminal rehearsal (src/scripts/claims-demo-chat.ts). The caller passes the raw
 * channels (a Dataverse call, a Graph call, WhatsApp text and document sends, WhatsApp media); everything else is the
 * package's own Dataverse adapters, so the demo writes what production will write:
 *  - the claim, its answers, its documents and agent actions (resume-dataverse.ts, followon-dataverse.ts);
 *  - client files in the client's SharePoint claim folder: Contact library / <client folder> / Claims / CLM-… (the
 *    store-and-register stand-in until the WhatsApp document pipeline, TTTFG-4945);
 *  - the filled claim form (TTTFG-5192, fill-dataverse.ts), re-filled when a form answer changes before signing (AC 6);
 *  - the signing step (TTTFG-5196): with the signing page set up (`signing`), the client gets the "ready to sign" link
 *    and the claim goes to Form sent; the page's callback files the signed copy (demoClaimSigned). Without it, the
 *    filled PDF goes to the client on WhatsApp to look at and the step answers notAvailable, so the claim status doesn't
 *    change. Either way it is the conversation's last message, once every item is in (TTTFG-5196).
 */
import type { Choice } from '../departments/insurance/claim';
import { updateClaimPack, type PackOutcome } from '../departments/insurance/claimpack';
import { dataverseClaimPackPorts, type ClaimPackFiles } from '../departments/insurance/claimpack-dataverse';
import type { Dv } from '../departments/insurance/dataverse';
import { captureDate } from '../departments/insurance/exif';
import { dataverseFillPorts, type ClaimFormFiles } from '../departments/insurance/fill-dataverse';
import { CLAIM_STATUSES, type ClaimFileStore } from '../departments/insurance/followon-dataverse';
import type { ResumePorts } from '../departments/insurance/resume';
import { dataverseResumePorts, OPEN_STATUS_FILTER } from '../departments/insurance/resume-dataverse';
import { onClaimChanged, requestClaimSignature, type SigningStep } from '../departments/insurance/signature-fill';
import {
    claimSigningStep, onClaimFormSigned, type FormSignature, type SignedCallback, type SigningRequestCreated, type SigningRequestInput,
} from '../departments/insurance/signing';
import { dataverseSigningPorts } from '../departments/insurance/signing-dataverse';
import type { GuidedLinkRow } from '../claimform/links';
import { earlierClaimAnswers, fileGuided, finishGuided, loadGuided, saveGuided, type GuidedCrm } from '../departments/insurance/guided';
import { stopRemindersFor } from '../departments/insurance/optout';
import type { ClaimFormSession } from '../routes/claimForm.route';
import { roadsideRequestBody } from '../domain/claimsHost';
import { voiceNoteNote, whatsappCommunicationRow, type WhatsAppParty, type WhatsAppRegarding } from '../domain/whatsappLog';

const OPT = 463630000;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const guid = (id: string) => {
    if (!GUID.test(id)) throw new Error(`Not a Dataverse id: ${id}`);
    return id;
};

// ------------------------------------------------------------------------------------------------- Dataverse calls

/** How the CRM was used for one message: logged by Tina, counted by the load test. */
export interface CrmStats { reads: number; cached: number; writes: number; throttled: number }
export const newCrmStats = (): CrmStats => ({ reads: 0, cached: 0, writes: 0, throttled: 0 });

const MAX_THROTTLE_RETRIES = 3;

/**
 * The user (30 Nov 2026): Tina must not break when a release reaches an environment before its columns. #89 read two riivo_claim
 * columns that only DEV had, and every claim read in PROD failed (the form wouldn't open, Tina went quiet). A column a read
 * names in its $select that Dataverse says isn't there is now left out, with one warning, and the read goes on without it: the
 * feature that wanted it is off, not every claim. It is tried again after MISSING_RECHECK_MS, so a column deployed later is
 * picked up without a restart. A missing column in a filter or an order still fails the read.
 */
const missingColumns = new Map<string, number>(); // "<table>.<column>" -> when it was found missing
const MISSING_RECHECK_MS = 10 * 60_000;
export const clearMissingColumns = () => missingColumns.clear();
const TOP_SELECT = /(^|[?&])\$select=([^&]*)/;
const NO_PROPERTY = /Could not find a property named '([A-Za-z0-9_]+)' on type 'Microsoft\.Dynamics\.CRM\.[A-Za-z0-9_]+'/;

/** `path` with its top-level $select cut to the columns this environment has (as far as Tina knows). Never empties it. */
export function withoutMissing(path: string, now: number = Date.now()): string {
    const m = TOP_SELECT.exec(path);
    if (!m) return path;
    const table = tableOf(path);
    const cols = m[2].split(',');
    const kept = cols.filter((c) => {
        const at = missingColumns.get(`${table}.${c}`);
        return at === undefined || now - at >= MISSING_RECHECK_MS;
    });
    if (!kept.length || kept.length === cols.length) return path;
    return path.replace(TOP_SELECT, `$1$select=${kept.join(',')}`);
}

/** A GET refused for a column of its own $select that isn't there: that column, else null. */
function missingSelected(path: string, error: string): string | null {
    const column = NO_PROPERTY.exec(error)?.[1];
    const cols = TOP_SELECT.exec(path)?.[2].split(',') ?? [];
    return column && cols.includes(column) && cols.length > 1 ? column : null;
}

/**
 * One Dataverse Web API call, with a deadline, and a "too many requests" (HTTP 429, Dataverse's service protection
 * limits) waited out as the CRM asks (Retry-After, at most 30s, up to 3 times) rather than failing the message. A
 * refused request was never carried out, so retrying a write is safe. A read past the deadline is tried once more.
 */
export function dataverseCall(
    baseUrl: string, token: () => Promise<string> | string, o: { deadlineMs?: number; stats?: CrmStats } = {},
): Dv {
    const base = baseUrl.replace(/\/$/, '');
    return (async <T,>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown, opts: { formatted?: boolean; returnRow?: boolean } = {}) => {
        const prefer = [opts.formatted ? 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"' : '', opts.returnRow ? 'return=representation' : ''].filter(Boolean).join(', ');
        let timedOut = false;
        if (method === 'GET') path = withoutMissing(path);
        for (let attempt = 0; ; attempt++) {
            let res: Response;
            try {
                res = await fetch(`${base}/api/data/v9.2/${path}`, {
                    method,
                    signal: AbortSignal.timeout(o.deadlineMs ?? 20_000),
                    headers: {
                        Authorization: `Bearer ${await token()}`, Accept: 'application/json', 'Content-Type': 'application/json',
                        'OData-Version': '4.0', 'OData-MaxVersion': '4.0', ...(method === 'PATCH' ? { 'If-Match': '*' } : {}), ...(prefer ? { Prefer: prefer } : {}),
                    },
                    body: body === undefined ? undefined : JSON.stringify(body),
                });
            } catch (e) {
                // A read that ran past the deadline is tried once more (the load test saw the odd slow read). A write is
                // not: it may have been carried out.
                if (method === 'GET' && !timedOut && (e as Error).name === 'TimeoutError') { timedOut = true; continue; }
                throw e;
            }
            if (res.status === 429 && attempt < MAX_THROTTLE_RETRIES) {
                const after = Number(res.headers.get('Retry-After'));
                if (o.stats) o.stats.throttled++;
                await new Promise((r) => setTimeout(r, Math.min(30_000, Math.max(1000, (Number.isFinite(after) && after > 0 ? after : 5) * 1000))));
                continue;
            }
            if (!res.ok) {
                const err = ((await res.json().catch(() => ({}))) as { error?: { message?: string } }).error?.message ?? '';
                const column = method === 'GET' && res.status === 400 ? missingSelected(path, err) : null;
                if (column) {
                    const table = tableOf(path);
                    if (!missingColumns.has(`${table}.${column}`)) console.warn(`[Dataverse] ${table}.${column} is not in this environment: reads go on without it until it is deployed`);
                    missingColumns.set(`${table}.${column}`, Date.now());
                    path = withoutMissing(path);
                    continue;
                }
                throw new Error(`Dataverse ${method} ${path.split('?')[0]} ${res.status} ${err.slice(0, 300)}`);
            }
            return (res.status === 204 ? undefined : await res.json()) as T;
        }
    }) as Dv;
}

/** Reads that hardly ever change, kept across messages for SHARED_TTL_MS: claim forms, document types, contacts' names. */
const SHARED_SETS = new Set(['riivo_claimforms', 'riivo_documenttypes', 'contacts']);
const SHARED_TTL_MS = 10 * 60_000;
/** At most this many shared reads are kept. */
const SHARED_MAX = 2_000;
const shared = new Map<string, { at: number; value: Promise<unknown> }>();
/** The table a Web API path is about: `riivo_claims(…)`, `riivo_claims?$filter=…` → riivo_claims. */
const tableOf = (path: string) => path.split(/[(?/]/)[0];

/**
 * The claims package reads the same rows several times while handling one message (the claim, its documents, its claim
 * form, the client's open claims: about 18 reads for 2 writes). This keeps each read for the rest of the message, so
 * each row is read once. Any write to a table drops what was read from that table, so a read after a write is always
 * fresh; other tables are untouched by it. Callers get their own copy of each result. One per message: nothing but
 * SHARED_SETS outlives it.
 */
export function cachedDv(dv: Dv, stats?: CrmStats, now: () => number = Date.now): Dv {
    const mine = new Map<string, Promise<unknown>>();
    const forget = (table: string) => {
        for (const k of [...mine.keys()]) if (tableOf(k.slice(2)) === table) mine.delete(k);
        if (SHARED_SETS.has(table)) for (const k of [...shared.keys()]) if (tableOf(k.slice(2)) === table) shared.delete(k);
    };
    return (async <T,>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown, opts: { formatted?: boolean; returnRow?: boolean } = {}) => {
        const table = tableOf(path);
        if (method !== 'GET') {
            forget(table);
            if (stats) stats.writes++;
            return dv<T>(method, path, body, opts);
        }
        const key = `${opts.formatted ? 'F' : '-'} ${path}`;
        const kept = SHARED_SETS.has(table) ? shared.get(key) : undefined;
        let value = kept && now() - kept.at < SHARED_TTL_MS ? kept.value : mine.get(key);
        if (value) {
            if (stats) stats.cached++;
        } else {
            if (stats) stats.reads++;
            const read = dv<T>('GET', path, undefined, opts);
            read.catch(() => { mine.delete(key); shared.delete(key); });
            mine.set(key, read);
            if (SHARED_SETS.has(table)) {
                // Bounded: what has expired goes first, then the oldest, so the map can't grow without end.
                if (shared.size >= SHARED_MAX) {
                    for (const [k, v] of shared) if (now() - v.at >= SHARED_TTL_MS) shared.delete(k);
                    while (shared.size >= SHARED_MAX) shared.delete(shared.keys().next().value!);
                }
                shared.set(key, { at: now(), value: read });
            }
            value = read;
        }
        return structuredClone(await value) as T;
    }) as Dv;
}

/** Test use only: forget the cross-message reads. */
export const clearSharedCrmCache = () => shared.clear();

/** One Microsoft Graph call (v1.0 path or absolute URL), authenticated by the caller. */
export type Graph = (method: 'GET' | 'PUT' | 'POST', path: string, body?: Uint8Array, contentType?: string) => Promise<Response>;

/**
 * Microsoft Graph's simple upload (one PUT) takes files up to 250 MB (driveitem-put-content). The user (30 Nov 2026): files
 * from a computer didn't go up. A phone's photo is made small on the page, so only a computer's PDFs and photos were over the
 * old 3.5 MB line, and so the only files that went in an upload session; tried against DEV SharePoint that day, the session
 * was made and every piece of it refused (401), while the same 5 MB file in one PUT went in. Everything Tina takes (25 MB from
 * the form, 100 MB from WhatsApp) now goes in one call; the session is kept for anything bigger.
 */
export const SIMPLE_UPLOAD_MAX = 250 * 1024 * 1024;
/** A multiple of 320 KiB, as Graph requires, and under 4 MB so each piece is a request any proxy takes. */
const UPLOAD_CHUNK = 10 * 320 * 1024;

/**
 * A big file into SharePoint: an upload session on `itemPath` (`/drives/<id>/root:/<folder>/<name>`), then the file in pieces.
 * The session's address is already authorised: the pieces go to it without our token. A piece that fails for a passing reason
 * (a 5xx, a 429, no answer) is sent again from where it was; any other refusal stops the upload. Returns the file's web link.
 */
export async function uploadInChunks(graph: Graph, itemPath: string, bytes: Uint8Array, send: typeof fetch = fetch, pause: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<string> {
    const made = await graph('POST', `${itemPath}:/createUploadSession`, new TextEncoder().encode(JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'rename' } })), 'application/json');
    if (!made.ok) throw new Error(`SharePoint upload session: HTTP ${made.status} ${(await made.text()).slice(0, 200)}`);
    const { uploadUrl } = (await made.json()) as { uploadUrl?: string };
    if (!uploadUrl) throw new Error('SharePoint upload session: no upload address');
    for (let start = 0; start < bytes.length; start += UPLOAD_CHUNK) {
        const end = Math.min(start + UPLOAD_CHUNK, bytes.length);
        let sent: Response | undefined;
        for (let attempt = 1; attempt <= 4; attempt++) {
            try {
                sent = await send(uploadUrl, { method: 'PUT', headers: { 'Content-Range': `bytes ${start}-${end - 1}/${bytes.length}` }, body: bytes.subarray(start, end) });
            } catch (e) {
                if (attempt === 4) throw new Error(`SharePoint upload: ${(e as Error).message}`);
                await pause(500 * attempt);
                continue;
            }
            if (sent.ok || (sent.status < 500 && sent.status !== 429)) break;
            if (attempt === 4) break;
            await pause(500 * attempt);
        }
        if (!sent?.ok) throw new Error(`SharePoint upload: HTTP ${sent?.status} ${(await sent?.text().catch(() => '') ?? '').slice(0, 200)}`);
        // The last piece answers with the file; the ones before it with what's still to come.
        if (end === bytes.length) {
            const link = ((await sent.json()) as { webUrl?: string }).webUrl;
            if (!link) throw new Error('SharePoint upload: the finished file has no link');
            return link;
        }
        await sent.text().catch(() => '');
    }
    throw new Error('SharePoint upload: there was nothing to send');
}

export interface DemoChannels {
    dv: Dv;
    graph: Graph;
    /** The SharePoint site with the client folders, as Graph names it: 'host:/sites/Name'. */
    site: string;
    /** `choices` (TTTFG-4830): the text asks one closed question, and the client can tap one of these to answer. */
    sendText(to: string, text: string, choices?: Choice[], link?: { url: string; label: string }): Promise<void>;
    sendDocument(to: string, bytes: Buffer, fileName: string, caption: string): Promise<void>;
    /**
     * TTTFG-5212: the morning reminder as Tina's approved WhatsApp template (outside the 24-hour window), its variables
     * in order. `message` is the package's name for it (templates.ts), which says which approved template it goes as
     * (src/domain/claimsTemplates.ts). Absent: no template is set up, and the claims package doesn't ask for one.
     */
    sendTemplate?(to: string, params: string[], message?: string, buttonUrl?: string): Promise<void>;
    /** A WhatsApp media item's bytes (Meta keeps them for 30 days, so a file held for later still downloads). */
    mediaBytes(mediaId: string): Promise<Buffer>;
    /** Where the blank insurer form comes from when SharePoint won't give it (the rehearsal's local copies). */
    blankFormFallback?(formUrl: string): Promise<Uint8Array | null>;
    /** The rehearsal prints what happens; Tina logs it. */
    note?(text: string): void;
    /**
     * TTTFG-5196: the signing page (src/signing/), when it's set up. `signedOff`: the "ready to sign" message may go out
     * (the demo runs on draft wording, like its other claims messages, once this is switched on).
     */
    signing?: DemoSigning;
    /** TTTFG-5562: makes a link to the claim's guided form, when the page is set up. */
    guidedLink?(input: { claimId: string; phone: string; contactId: string }): Promise<{ url: string }>;
}

export interface DemoSigning {
    create(input: SigningRequestInput): Promise<SigningRequestCreated>;
    signedOff: boolean;
    /** The user (9 Nov 2026): the signature the client drew at the end of the guided form, waiting for this claim. */
    formSignature?(claimId: string): Promise<FormSignature | null>;
    /** Signs a new request with that signature, and waits for the callback that files it. False: it couldn't. */
    signWithFormSignature?(request: SigningRequestCreated, signature: FormSignature): Promise<boolean>;
}

export const FORM_CAPTION = "Here's your claim form, filled in from your answers. Please have a look. "
    + 'Any box I left blank is one your broker will complete with you.';

const shareId = (url: string) => `u!${Buffer.from(url).toString('base64').replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-')}`;
/** The folder name Dynamics gives a contact in SharePoint: "<full name>_<CONTACTID>". */
export const contactFolderName = (fullName: string, contactId: string) =>
    `${fullName.replace(/["*:<>?/\\|#%&{}~]/g, '').replace(/\s+/g, ' ').trim()}_${contactId.replace(/-/g, '').toUpperCase()}`;
const cleanName = (s: string) => s.replace(/["*:<>?/\\|#%&{}~]/g, '-').trim() || 'file';

/** The client's SharePoint claim folder: evidence files and the filled claim form. */
export function claimFolders(ch: DemoChannels): { files: ClaimFileStore; forms: ClaimFormFiles } {
    let drive: Promise<string> | undefined;
    const driveId = () => (drive ??= (async () => {
        const site = await ch.graph('GET', `/sites/${ch.site}?$select=id`);
        if (!site.ok) throw new Error(`SharePoint site ${ch.site}: HTTP ${site.status}`);
        const { id } = (await site.json()) as { id: string };
        const drives = (await (await ch.graph('GET', `/sites/${id}/drives?$select=id,name,webUrl`)).json()) as { value: { id: string; name: string; webUrl: string }[] };
        const d = drives.value.find((x) => /\/contact$/i.test(x.webUrl)) ?? drives.value.find((x) => x.name === 'Contact');
        if (!d) throw new Error(`No Contact library on ${ch.site}`);
        return d.id;
    })().catch((e) => { drive = undefined; throw e; }));

    const put = async (path: string, bytes: Uint8Array, contentType: string): Promise<string> => {
        const res = await ch.graph('PUT', path, bytes, contentType);
        if (!res.ok) throw new Error(`SharePoint upload: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
        return ((await res.json()) as { webUrl: string }).webUrl;
    };
    const folder = (to: { contactId: string; contactName: string; claimReference: string }) =>
        [contactFolderName(to.contactName, to.contactId), 'Claims', to.claimReference].map(encodeURIComponent).join('/');
    /** A file in a claim folder by its link: the pack's evidence, and (the user, 18 Nov 2026) the drawing for the form's sketch box. */
    const read = async (fileRef: string): Promise<Uint8Array> => {
        const res = await ch.graph('GET', `/shares/${shareId(fileRef)}/driveItem/content`);
        if (!res.ok) throw new Error(`SharePoint download: HTTP ${res.status}`);
        return new Uint8Array(await res.arrayBuffer());
    };

    return {
        files: {
            async put(file, to) {
                const bytes = await ch.mediaBytes(file.id);
                const item = `/drives/${await driveId()}/root:/${folder(to)}/${encodeURIComponent(cleanName(file.fileName))}`;
                // One call up to Graph's 250 MB (every file Tina takes); an upload session only past that.
                const link = bytes.length > SIMPLE_UPLOAD_MAX
                    ? await uploadInChunks(ch.graph, item, new Uint8Array(bytes))
                    : await put(`${item}:/content?@microsoft.graph.conflictBehavior=rename`, new Uint8Array(bytes), file.mimeType);
                ch.note?.(`SharePoint: ${file.fileName} filed in ${to.claimReference}`);
                // TTTFG-5263: the photo's capture date from the bytes as they arrived, for the Photo date before incident
                // flag. A WhatsApp picture has none (WhatsApp drops it); a photo sent as a document keeps it.
                return { link, capturedOn: captureDate(new Uint8Array(bytes)) };
            },
        },
        forms: {
            read,
            async save(to, fileName, bytes, replaces) {
                const drive = await driveId();
                let path = `/drives/${drive}/root:/${folder(to)}/${encodeURIComponent(cleanName(fileName))}:/content?@microsoft.graph.conflictBehavior=replace`;
                if (replaces) {
                    // TTTFG-5248 step 8: overwrite the very item the claim's document row links to.
                    const item = await ch.graph('GET', `/shares/${shareId(replaces)}/driveItem?$select=id`);
                    if (item.ok) path = `/drives/${drive}/items/${((await item.json()) as { id: string }).id}/content`;
                }
                const fileRef = await put(path, bytes, 'application/pdf');
                ch.note?.(`SharePoint: ${fileName} ${replaces ? 'replaced' : 'filed'} in ${to.claimReference}`);
                return { fileRef };
            },
        },
    };
}

/**
 * The insurer's blank PDF from its riivo_formurl: Graph's download link, else Graph's content route, else the caller's
 * fallback. (A delegated `az login` token reads the item but may be refused the bytes; Tina's app token is not.)
 */
export async function blankForm(ch: DemoChannels, formUrl: string): Promise<Uint8Array> {
    const why: string[] = [];
    try {
        const meta = await ch.graph('GET', `/shares/${shareId(formUrl)}/driveItem`);
        const url = meta.ok ? ((await meta.json()) as { '@microsoft.graph.downloadUrl'?: string })['@microsoft.graph.downloadUrl'] : undefined;
        why.push(`item HTTP ${meta.status}`);
        if (url) {
            const res = await fetch(url);
            if (res.ok) return new Uint8Array(await res.arrayBuffer());
            why.push(`download link HTTP ${res.status}`);
        }
        const content = await ch.graph('GET', `/shares/${shareId(formUrl)}/driveItem/content`);
        if (content.ok) return new Uint8Array(await content.arrayBuffer());
        why.push(`content HTTP ${content.status}`);
    } catch (e) {
        why.push((e as Error).message);
    }
    ch.note?.(`Blank form not downloaded from SharePoint (${why.join(', ')})`);
    const local = await ch.blankFormFallback?.(formUrl);
    if (local) return local;
    throw new Error(`The blank claim form could not be read: ${formUrl}`);
}

/** The demo's signing step: the filled form goes to the client on WhatsApp to look at; nothing to sign yet. */
export const demoSigningStep = (ch: DemoChannels, phone: string, sent?: (text: string) => void): SigningStep => async (_claimId, doc) => {
    await ch.sendDocument(phone, Buffer.from(doc.bytes), doc.fileName, FORM_CAPTION);
    sent?.(FORM_CAPTION);
    ch.note?.(`WhatsApp: ${doc.fileName} sent to the client (signing page TTTFG-5196 not built: notAvailable)`);
    return 'notAvailable';
};

/**
 * TTTFG-5196: the real signing step. The link goes to the demo number, the client's WhatsApp (a DEV demo contact's
 * mobile number may be someone else's, or missing), as text: the client has just answered, so Tina is inside
 * WhatsApp's 24-hour window.
 */
export function demoClaimSigningStep(ch: DemoChannels, signing: DemoSigning, phone: string, sent?: (text: string) => void): SigningStep {
    const dvPorts = dataverseSigningPorts({ dv: ch.dv, files: claimFolders(ch).forms });
    return claimSigningStep({
        ...dvPorts,
        signingClaim: async (claimId) => ({ ...(await dvPorts.signingClaim(claimId)), whatsApp: phone }),
        signedOff: () => signing.signedOff,
        createSigningRequest: (input) => signing.create(input),
        ...(signing.formSignature && signing.signWithFormSignature ? {
            formSignature: (claimId: string) => signing.formSignature!(claimId),
            signWithFormSignature: async (request: SigningRequestCreated, signature: FormSignature) => {
                const ok = await signing.signWithFormSignature!(request, signature);
                ch.note?.(ok ? 'Claim form signed with the signature from the guided form' : "The guided form's signature couldn't be used; signing link instead");
                return ok;
            },
        } : {}),
        send: {
            whatsapp: async (to, m) => {
                await ch.sendText(to, m.text);
                sent?.(m.text);
                ch.note?.(`WhatsApp: signing link sent (${m.template.name}, ${m.template.version})`);
            },
        },
    });
}

/**
 * TTTFG-5200: the claim pack for a demo claim (claimpack.ts updateClaimPack): the score worked out again, and once the
 * claim is signed with every required item in, the pack (signed form, summary page, evidence PDFs) filed in the claim
 * folder and its Claim pack Review item in the claim owner's My Day. The pack reads the evidence back by its link.
 */
export function demoClaimPack(ch: DemoChannels): (claimId: string) => Promise<PackOutcome> {
    const { save, read } = claimFolders(ch).forms;
    const files: ClaimPackFiles = { save, read: read! };
    const ports = dataverseClaimPackPorts({ dv: ch.dv, files });
    return async (claimId) => {
        const out = await updateClaimPack(ports, claimId, new Date().toISOString());
        if ('built' in out) ch.note?.(`Claim pack ${out.built.fileName} filed (${out.score}%), Review item ${out.built.itemId}`);
        else if ('failed' in out) console.error(`[ClaimsDemo] Claim pack failed for ${claimId}: ${out.failed}`);
        return out;
    };
}

/** TTTFG-5196: the signing page's callback for a demo claim: the signed copy filed and the claim set to Signed. */
export const demoClaimSigned = (ch: DemoChannels, cb: SignedCallback) =>
    onClaimFormSigned(dataverseSigningPorts({ dv: ch.dv, files: claimFolders(ch).forms, claimPack: demoClaimPack(ch) }), cb);

/**
 * The package's ports for one conversation. `contactId` is the demo number's contact: the number lookup is replaced,
 * because a demo number may sit on several test contacts in DEV (an ambiguous number opens no claim).
 */
export function demoPorts(ch: DemoChannels, phone: string, contactId: string, sent: (text: string) => void): ResumePorts {
    const { files, forms } = claimFolders(ch);
    const signingStep = ch.signing ? demoClaimSigningStep(ch, ch.signing, phone, sent) : demoSigningStep(ch, phone, sent);
    const fill = dataverseFillPorts({ dv: ch.dv, files: forms, blankForm: (url) => blankForm(ch, url), signingStep });
    const sign = requestClaimSignature(fill);
    const base = dataverseResumePorts({
        dv: ch.dv,
        files,
        // TTTFG-5200: the score after evidence, and the pack when the claim is ready for one.
        claimEvidence: demoClaimPack(ch),
        // A fill that fails (the blank PDF unreachable, say) must not stop the conversation: Tina ends it without a link
        // and the broker fills the form. The error is logged.
        requestClaimSignature: async (claimId) => {
            try {
                return await sign(claimId);
            } catch (e) {
                console.error(`[ClaimsDemo] Claim form fill failed for ${claimId}:`, (e as Error).message);
                ch.note?.(`Claim form not filled (${(e as Error).message}): no signing link; the broker sends the form`);
                return 'notAvailable';
            }
        },
        send: async (to, m) => {
            // Templates (the duty of disclosure, the deadline note) go as text: the client is inside the 24-hour window.
            // TTTFG-5212: one with params (the morning reminder, always) goes as the approved template.
            if (m.kind === 'template' && m.params) {
                if (!ch.sendTemplate) throw new Error(`No WhatsApp template set up for "${m.name}"`);
                await ch.sendTemplate(to, m.params, m.name, m.buttonUrl);
            } else await ch.sendText(to, m.text, m.kind === 'text' ? m.choices : undefined, m.kind === 'text' ? m.link : undefined);
            sent(m.text);
        },
    });
    let contact: Promise<{ id: string; firstName: string }> | undefined;
    return {
        ...base,
        contactByWhatsApp: () => (contact ??= ch.dv<{ firstname?: string; fullname?: string }>('GET', `contacts(${guid(contactId)})?$select=firstname,fullname`)
            .then((c) => ({ id: contactId, firstName: (c.firstname || c.fullname || '').trim().split(/\s+/)[0] || 'there' }))),
        ...(ch.guidedLink ? {
            // TTTFG-5562: the link to the guided form, with the client's first name for Tina's message.
            guidedFormLink: async (claimId: string) => {
                const first = await ch.dv<{ firstname?: string; fullname?: string }>('GET', `contacts(${guid(contactId)})?$select=firstname,fullname`)
                    .then((c) => (c.firstname || c.fullname || '').trim().split(/\s+/)[0] || undefined).catch(() => undefined);
                return { url: (await ch.guidedLink!({ claimId, phone, contactId })).url, firstName: first };
            },
        } : {}),
        // AC 6 (TTTFG-5192): a form answer that changes after the form was filled, before signing, fills it again.
        async saveAnswers(claimId, answers) {
            const before = (await base.loadClaim(claimId)).answers;
            await base.saveAnswers(claimId, answers);
            const r = await onClaimChanged(fill, claimId, { columns: ['riivo_answers'], answersBefore: before, answersAfter: answers });
            if ('refilled' in r) ch.note?.(`Claim form filled again after an answer changed (${claimId})`);
        },
    };
}

/**
 * TTTFG-5562: one guided form link's claim, through the same ports as a WhatsApp message, so the page's answers and files
 * land where chat's do. A file from the page has no WhatsApp media id: its bytes go to the store under an id of their own.
 * `hear` and `carryOn` are the host's: Tina's transcription and queue, or the rehearsal's.
 */
const askedOnForm = new Map<string, string | null>();

export function demoClaimFormSession(
    base: DemoChannels, link: GuidedLinkRow,
    o: { hear(bytes: Buffer, mimeType: string, asked: string | null): Promise<{ text: string } | { problem: string }>; carryOn(): Promise<void> },
): ClaimFormSession {
    const uploads = new Map<string, Buffer>();
    const ch: DemoChannels = { ...base, mediaBytes: async (id) => uploads.get(id) ?? base.mediaBytes(id) };
    // `dv` may be a getter (the rehearsal swaps its per-message cache), so it isn't copied by the spread above.
    Object.defineProperty(ch, 'dv', { get: () => base.dv });
    const ports = demoPorts(ch, link.phone, link.contact_id, () => undefined);
    const fill = dataverseFillPorts({ dv: ch.dv, files: claimFolders(ch).forms, blankForm: (url) => blankForm(ch, url), signingStep: async () => 'notAvailable' });
    return {
        view: () => loadGuided(ports, link.claim_id,
            async (claim) => {
                const values = await fill.crmValues(await fill.claim(claim.id));
                return { contact: values.contact ?? {}, riivo_policy: values.riivo_policy ?? {} } as GuidedCrm;
            },
            (claim) => (claim.contactId ? earlierClaimAnswers(ch.dv, guid(claim.contactId), guid(claim.id)) : Promise.resolve([]))),
        save: (input) => saveGuided(ports, link.claim_id, input, new Date()),
        async file(file, bytes, itemKey) {
            const id = `upload:${link.id}:${uploads.size}`;
            uploads.set(id, bytes);
            return fileGuided(ports, link.claim_id, { ...file, id }, itemKey, new Date());
        },
        async hear(bytes, mimeType, questionKey) {
            if ((process.env.CLAIMS_VOICE_NOTES || '').trim().toLowerCase() === 'off') return { problem: 'unavailable' };
            // The page reads what's been said every few seconds while the client talks, so the question is looked up once.
            const seenKey = `${link.id}:${questionKey ?? ''}`;
            if (!askedOnForm.has(seenKey)) {
                const claim = await ports.loadClaim(link.claim_id);
                const form = claim.claimFormId ? await ports.claimForm(claim.claimFormId) : null;
                if (askedOnForm.size > 500) askedOnForm.clear();
                askedOnForm.set(seenKey, form?.questionList.find((q) => q.key === questionKey?.replace(/\.\d+$/, ''))?.prompt ?? null);
            }
            const r = await o.hear(bytes, mimeType, askedOnForm.get(seenKey) ?? null);
            return 'problem' in r ? { problem: r.problem } : { text: r.text };
        },
        finish: () => finishGuided(ports, link.claim_id, new Date()),
        carryOn: o.carryOn,
        stopReminders: async () => void (await stopRemindersFor(ports, link.claim_id, new Date())),
    };
}

/** A new claim conversation's riivo_request (Insurance, topic Claim), as Tina's claims path opens it. */
export async function openDemoRequest(dv: Dv, contactId: string, phone: string, text: string): Promise<string | null> {
    try {
        const r = await dv<{ riivo_requestid: string }>('POST', 'riivo_requests?$select=riivo_requestid', {
            riivo_clientmobilenumber: phone, riivo_channel: 1, riivo_category: 1, riivo_priority: 1, riivo_description: text.slice(0, 100),
            riivo_classificationtopic: 'Claim', statecode: 0, statuscode: 1, 'riivo_Client@odata.bind': `/contacts(${guid(contactId)})`,
        }, { returnRow: true });
        return r.riivo_requestid;
    } catch (e) {
        console.error('[ClaimsDemo] Could not open the claim request:', (e as Error).message);
        return null;
    }
}

/** TTTFG-5299: a roadside conversation's riivo_request (Insurance, topic Roadside assistance), as Tina's claims path opens it. */
export async function openRoadsideDemoRequest(dv: Dv, contactId: string, phone: string, text: string): Promise<string | null> {
    try {
        const r = await dv<{ riivo_requestid: string }>('POST', 'riivo_requests?$select=riivo_requestid', roadsideRequestBody(guid(contactId), phone, text), { returnRow: true });
        return r.riivo_requestid;
    } catch (e) {
        console.error('[ClaimsDemo] Could not open the roadside request:', (e as Error).message);
        return null;
    }
}

/** "#reset": the demo client's open claims go to Withdrawn. Nothing is deleted. */
export async function withdrawOpenClaims(dv: Dv, contactId: string): Promise<string[]> {
    const r = await dv<{ value: { riivo_claimid: string; riivo_name: string }[] }>('GET',
        `riivo_claims?$select=riivo_claimid,riivo_name&$filter=_riivo_contact_value eq ${guid(contactId)} and ${OPEN_STATUS_FILTER}`);
    const withdrawn = OPT + CLAIM_STATUSES.indexOf('Withdrawn');
    for (const c of r.value) await dv('PATCH', `riivo_claims(${c.riivo_claimid})`, { riivo_claimstatus: withdrawn });
    return r.value.map((c) => c.riivo_name);
}

// ---- TTTFG-4830: the conversation in Tina's message log and on the CRM timeline ----------------------------------------

/**
 * What one demo job said and heard: the client's message (a voice note with its transcript and recording) and every
 * message Tina sent. Collected while the job runs and written once it's done (writeDemoLog), so a slow write never
 * holds up a reply.
 */
export interface DemoLog {
    inbound?: {
        text: string; wamid?: string; at: string;
        voice?: { seconds: number | null; mimeType: string; bytes?: Buffer; transcript?: string; problem?: string };
    };
    outbound: { text: string; at: string; wamid?: string | null }[];
}
export const newDemoLog = (): DemoLog => ({ outbound: [] });

/** The client's message as the log shows it: a voice note says so, with what Tina heard. */
export function inboundText(i: NonNullable<DemoLog['inbound']>): string {
    if (!i.voice) return i.text;
    const length = i.voice.seconds === null ? '' : ` (${i.voice.seconds}s)`;
    return i.voice.transcript !== undefined
        ? `🎙️ Voice note${length}: ${i.voice.transcript}`
        : `🎙️ Voice note${length}, not transcribed (${i.voice.problem ?? 'unknown'})`;
}

export interface DemoLogPorts {
    /** The demo's CRM. */
    dv: Dv;
    /** Tina's own message log (Supabase sessions and messages), in order. */
    saveMessages(phone: string, contactId: string, messages: { role: 'user' | 'assistant'; content: string }[]): Promise<void>;
}

/**
 * One job's messages, where Tina keeps her own: Supabase's message log, and the CRM timeline (riivo_whatsappcommunications
 * rows, as dynamicsService.logMessage writes them), with a voice note's recording attached to its row as a note.
 * Filed under the claim the conversation is on, else its request, else the contact: a claim has no link to its
 * request, so the claim is where the broker looks. A link the CRM refuses falls back to the next one; a write that timed
 * out or failed on the CRM's side may have gone through, so it is never written again (QC, 28 Oct 2026: on a slow DEV,
 * one reply showed four times on the timeline, 20 seconds apart, each under the next link). The contact is
 * each row's From or To, so the whole conversation shows on the contact's timeline too; if the CRM refuses it there,
 * the job's rows go without it. Never throws: the conversation has happened; a failed write is logged.
 */
/** A failed write the CRM may still have made: no answer in time, or an error on its side (5xx). A refusal (4xx) wasn't. */
export function mayBeWritten(e: unknown): boolean {
    const err = e as Error | undefined;
    return err?.name === 'TimeoutError' || err?.name === 'AbortError' || /^Dataverse \w+ \S+ 5\d\d\b/.test(err?.message ?? '');
}

export async function writeDemoLog(
    ports: DemoLogPorts, log: DemoLog, where: { phone: string; contactId: string; claimId?: string; requestId?: string },
): Promise<void> {
    const messages = [
        ...(log.inbound ? [{ role: 'user' as const, content: inboundText(log.inbound) }] : []),
        ...log.outbound.map((o) => ({ role: 'assistant' as const, content: o.text })),
    ];
    if (!messages.length) return;
    try {
        await ports.saveMessages(where.phone, where.contactId, messages);
    } catch (e) {
        console.error(`[ClaimsDemo] ${where.phone}: message log not saved:`, (e as Error).message);
    }

    const regardings: (WhatsAppRegarding | null)[] = [
        ...(where.claimId ? [{ table: 'riivo_claim' as const, id: where.claimId }] : []),
        ...(where.requestId ? [{ table: 'riivo_request' as const, id: where.requestId }] : []),
        { table: 'contact', id: where.contactId },
        null,
    ];
    let tried = 0;
    let party: WhatsAppParty | null = { table: 'contact', id: where.contactId };
    const post = async (row: (regarding: WhatsAppRegarding | null, party: WhatsAppParty | null) => Record<string, unknown>): Promise<string | null> => {
        for (; tried < regardings.length; tried++) {
            // With the contact, then without: refused both ways, it's the link that's refused.
            for (const p of party ? [party, null] : [null]) {
                try {
                    const r = await ports.dv<{ activityid?: string }>('POST', 'riivo_whatsappcommunicationses?$select=activityid', row(regardings[tried], p), { returnRow: true });
                    party = p;
                    return r?.activityid ?? null;
                } catch (e) {
                    if (mayBeWritten(e)) {
                        console.warn(`[ClaimsDemo] ${where.phone}: timeline row under ${regardings[tried]?.table ?? 'nothing'} not confirmed, so not written again:`, (e as Error).message);
                        return null;
                    }
                    console.warn(`[ClaimsDemo] ${where.phone}: timeline row under ${regardings[tried]?.table ?? 'nothing'}${p ? ' with the contact' : ''} refused:`, (e as Error).message);
                }
            }
        }
        return null;
    };

    if (log.inbound) {
        const i = log.inbound;
        const tooBig = !!i.voice?.bytes && !voiceNoteNote({ communicationId: '-', bytes: i.voice.bytes, mimeType: i.voice.mimeType, seconds: null, at: i.at });
        const text = `${inboundText(i)}${tooBig ? ' (the recording is over the 5 MB attachment limit, so it is not attached)' : ''}`;
        const id = await post((regarding, party) => whatsappCommunicationRow({ text, direction: 'Incoming', phone: where.phone, wamid: i.wamid, regarding, party, at: i.at }));
        if (id && i.voice?.bytes && !tooBig) {
            try {
                await ports.dv('POST', 'annotations', voiceNoteNote({ communicationId: id, bytes: i.voice.bytes, mimeType: i.voice.mimeType, seconds: i.voice.seconds, at: i.at }));
            } catch (e) {
                console.error(`[ClaimsDemo] ${where.phone}: voice note recording not attached:`, (e as Error).message);
            }
        }
    }
    for (const o of log.outbound) {
        await post((regarding, party) => whatsappCommunicationRow({ text: o.text, direction: 'Outgoing', phone: where.phone, wamid: o.wamid, regarding, party, at: o.at }));
    }
}

