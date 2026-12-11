# PRD: Tina hands WhatsApp documents to the TTT filing agent

**Author:** Luc Duval
**Date:** 2026-12-09
**Status:** Draft. Slices 1 and 2 built behind `WHATSAPP_INTAKE_ENABLED`; slice 3 waits for a stable Prod run
**Related:** [docs/document flow.md](./document%20flow.md) (how the agent files, section 2.2 is the WhatsApp door), [ADR 0004](./adr/0004-advice-only-document-guidance.md) (advice-only), agent story TTTFG-4945 (WhatsApp hand-over), Tina's SPEC-05

---

## 1. Problem

Tina files every WhatsApp document herself, and does it differently from the TTT filing agent (`riivo-io/ttt-preseason-agent`) that files emailed documents:

- She guesses the document type from the **file name**, so most files land as "Other" and `riivo_documenttype` stays empty.
- She **adds a new `riivo_taxsubmissionsdocuments` row for every upload** instead of ticking the line already on the client's list. To the agent and Scout, those look like unasked or duplicate lines.
- She files under the **calendar year** with the client's own file name, sets no SharePoint columns, and writes no `riivo_clientdocument` register row.
- There's no ID or name check, no duplicate check, no unlocking of password-protected files and no review in My Day. Whatever arrives from a number goes to that contact.
- She also writes a Note (annotation) on every upload, which the agent doesn't.
- A file from an unknown number is dropped.

So the same client gets two filing systems with different rules, and consultants can't trust the list.

The agent already has a door for Tina: `POST /api/intake/whatsapp`. It runs WhatsApp files through the same `fileDocuments` pipeline as email (OCR, catalogue type, ID guard, year rules, list ticking, reviews), and leaves the client conversation to Tina.

## 2. Goals

1. Every WhatsApp file a client sends is filed by the agent, under the same rules as email.
2. Tina stops writing document rows, SharePoint files, Notes and IRP5 records for files she hands over.
3. The client still gets an instant, warm receipt in WhatsApp, and after an IRP5 the full "what typically helps" list (ADR 0004 advice, unchanged).
4. No file is ever lost: if the hand-over fails, the file still lands somewhere a consultant sees it.
5. Roll out without a big bang: pilot on named numbers, then flip per environment.

## 3. Non-goals

- Insurance claim files. The agent only joins claims that come in by email, so the claim walkthrough keeps its own upload path.
- Staff uploads (staff mode) and the staff LoE upload tool.
- Telling clients what was received or is outstanding. ADR 0004 still holds.
- Changing the agent. Asks for the agent team are listed in section 9.

## 4. How it works

```
Client sends a file on WhatsApp
│
├─ Tina downloads it from Meta (as today)
├─ Flag on for this number?  no ─> today's path, unchanged
│                            yes
├─ POST /api/intake/whatsapp (Entra token with app role Intake.WhatsApp)
│    multipart: file + metadata {wamid, from (+27...), receivedAt, mimeType, fileName}
│    202 accepted / 202 already-received  ─> done
│    5xx / network                        ─> retry twice, then fallback
│    401 / 403 / 404 / 400 / 413          ─> fallback (no retry)
│
├─ Fallback: a Note on the contact (today's safety net), logged loudly
│
├─ State B Tax lead? Tina reads the file; if it's an IRP5, she stages the details only (decision 2)
│
└─ Reply to the client, the same for every file (decision 1):
     "Got it, thanks ✅ It's with our team now..."
```

The agent then matches the number, reads the file, files it (or holds it for a review in My Day), ticks the list and writes the IRP5 record. It sends the client nothing for WhatsApp; Tina's receipt is the only message.

### Paths covered in slices 1 and 2

| Path | Flag off (today) | Flag on |
|---|---|---|
| Client sends a document or photo | File-name guess, SharePoint, new list row, Note; IRP5 also gets Tina's OCR + `riivo_irp5s` write | Hand-over, then the plain receipt |
| Client returns a TTT tax form | Renamed, uploaded to the year folder, timeline entry | Hand-over (the agent knows TTT forms by their PDF fields and catches blank ones). Timeline entry kept |
| Unknown number sends a file | File dropped, sign-up template sent | Hand-over first (agent raises an Unknown sender review and keeps the file 90 days), then the sign-up template as today |
| Lead sends a file | Claude asks the type, Note on the lead; State-B IRP5 staged in Supabase | Hand-over (the agent files it in the Lead library), then the plain receipt. No type question. For a State B Tax lead, Tina also reads the file and, if it's an IRP5, stages the details only (decision 2) |

### Numbers the agent won't take

The agent only accepts South African numbers (`+27...`). A file from any other number keeps today's path, so it's never lost. Logged as `intake_skip_non_za`.

## 5. Decisions

### Decision 1: the advice list after an IRP5

Today Tina OCRs the IRP5, reads the SARS source codes and turns them into the tailored "what typically helps" list. Once the agent files the cert, Tina has no codes unless she reads the file herself.

| Option | Client impact | Cost and risk |
|---|---|---|
| **A. Keep a read-only read in Tina (recommended)** | Same instant, tailored list as today, in the same message as the receipt. A first-time client with no profile still gets a list that fits their payslip (travel allowance means a logbook, and so on) | One extra Mistral OCR and one Claude extraction per IRP5, both already paid today. The agent reads the file too, so two reads of one file. No writes, so nothing to clash |
| B. Profile only | First-time clients, the people who most need guidance, get the generic baseline list. Returning clients are fine | Cheapest. Loses the best moment to guide the client |
| C. Wait for the agent's IRP5 record, then send the list | List arrives minutes later as a second message, or not at all if the agent holds the file for review. The client may already have left the chat | Needs polling or a callback. More moving parts |

~~**Recommendation: A.**~~ First recommendation, built in slice 1: the list right after the IRP5 is the moment the client is engaged.

**Decided 2026-12-11 (Luc): D. No list, one plain receipt for every file.** TTT isn't ready for Tina to send the document list unprompted. Every upload, IRP5 or not, client or lead, flag on or off, gets "Got it, thanks ✅ It's with our team now...". No type, employer, year or wrong-year note is named. Tina doesn't read a client's file at all, which also saves the second OCR per IRP5. The list is still there when a client asks (`get_required_documents`). Revisit once TTT wants proactive guidance; option A is the way back.

### Decision 2: IRP5s from leads (State B: LoE signed, OTP not done)

Today Tina stores the cert under `leads/{id}/{year}/`, stages the extracted fields in Supabase `pending_irp5s`, and on conversion writes the `riivo_irp5s` record and a list row on the new contact. The agent files lead files into the **Lead library**, which TTT's "Convert to Contact" flow moves to the contact on conversion, but it writes **no IRP5 record for a lead and none on conversion**.

| Option | Client impact | Cost and risk |
|---|---|---|
| A. Hand over and drop Tina's staging | After conversion there's no IRP5 record, so Scout's list stays open and **the client may be asked for the IRP5 they already sent**. Worst client outcome | Simplest |
| **B. Hand over, and keep a records-only staging in Tina until the agent covers it (recommended)** | The file sits in the right place before and after conversion, and the IRP5 record appears the moment they convert, so they're never asked twice | Tina keeps `pending_irp5s`, but on conversion writes only the `riivo_irp5s` record (deduped by certificate number, the same key the agent uses), no list row and no SharePoint copy. Retire once the agent does it |
| C. Keep today's lead path | No change for the client | The file lives in Tina's `leads/` folder, which the conversion flow doesn't move, so consultants won't find it next to the client's other documents |

**Recommendation: B, and ask the agent team (section 9) to write the IRP5 record when a lead converts.** Built in slice 2:

- A State B lead's file is handed over like a client's. Alongside it, Tina reads **every** file from a State B Tax lead, not only files named IRP5, because her record is the only one the lead will get. A photo called "WhatsApp Image ..." is the usual way an IRP5 arrives.
- If the read finds source codes or a certificate number, the details go into `pending_irp5s` with `sharepoint_url` null. A null URL marks a **records-only** row. Needs migration `20261210100000_pending_irp5s_records_only.sql`.
- On conversion (the inbound drain or the safety-net cron), a records-only row writes the `riivo_irp5s` record and nothing else. If the contact already has a record with that certificate number, it's left as it is, so Tina never overwrites the agent's values.
- Rows staged by Tina's own filing (flag off) keep today's behaviour: record plus list row.
- The receipt names the employer and year only when the read recognised an IRP5, with no advice list (a lead has no profile yet).

### Decision 3: the case and consultant summary email for an upload

Today a doc-only upload opens a case (REQ) if the session has none, and the session close emails the consultant a summary because `had_doc_upload` is set.

| Option | Client impact | Cost and risk |
|---|---|---|
| **A. Keep both during the pilot (recommended for now)** | None directly. The consultant still hears "this client sent documents" and sees any caption or question sent with them, which is what gets the client a reply | Some double signal with My Day reviews |
| B. Drop the case and summary for doc-only sessions after cutover | None if consultants live in My Day, where held files show up. A clean file ticks the list and moves to Document Preparation without a ping | Consultants lose the "new docs from this client" nudge for clean files. Only safe once My Day is the team's daily screen |

**Recommendation: A now, revisit B two weeks after cutover** with the consultants. Keeping it costs nothing for the client, and dropping a consultant's signal too early risks slower replies. It's a small change when we're ready.

### Decision 4: cutover

| Option | Client impact | Cost and risk |
|---|---|---|
| A. Run both side by side | Nothing visible, but every file lands twice with different names and rows, which confuses consultants and the metric | Doubles the mess we're fixing |
| B. Hard flip per environment | Every client moves at once, including onto any bug we didn't catch | Simple |
| **C. Pilot on named numbers, then flip (recommended)** | Staff and friendly clients try it first. Everyone else keeps today's behaviour until it's proven | `WHATSAPP_INTAKE_PHONES` allowlist. Same code path as the full flip |

**Recommendation: C.** Dev first, then UAT with staff phones, then Prod with staff phones, then remove the allowlist.

## 6. Configuration

| Env var | Meaning |
|---|---|
| `WHATSAPP_INTAKE_ENABLED` | `true` turns the hand-over on. Anything else: today's behaviour |
| `WHATSAPP_INTAKE_PHONES` | Optional comma-separated allowlist (digits, as Meta sends them, e.g. `27821234567`). Empty means every number |
| `WHATSAPP_INTAKE_URL` | Full URL of the agent's `/api/intake/whatsapp` |
| `WHATSAPP_INTAKE_SCOPE` | Token scope for the agent's intake app registration, e.g. `api://<intake-app-id>/.default` |
| `WHATSAPP_INTAKE_CLIENT_ID` / `_CLIENT_SECRET` / `_TENANT_ID` | Optional. Default to the `GRAPH_*` values (the "tara-bot" app registration in TTT's tenant) |
| `WHATSAPP_INTAKE_SEND_CAPTION` | `true` adds the client's caption to the metadata. Off until the agent accepts the field (section 9) |

If the flag is on but URL or scope is missing, Tina logs `intake_misconfigured` and keeps today's path.

## 7. Rollout

1. Apply migration `20261210100000_pending_irp5s_records_only.sql` in each Supabase project before the flag goes on (migrations are applied by hand). Without it, a State B lead's IRP5 still reaches the agent, but its details aren't staged (`[IRP5 lead read] stage_failed`).
2. Agent team sets `intakeAudience` in the UAT and Prod param files (the endpoint returns 404 until then) and assigns the `Intake.WhatsApp` app role to the tara-bot app registration.
3. Dev: flag on, no allowlist. Send a PDF IRP5, a photo of a slip, a password-protected PDF, a TTT form, a file from an unknown number, and an IRP5 from a State B lead that you then convert. Check the register rows, list lines and reviews in Dataverse.
4. UAT, then Prod, with `WHATSAPP_INTAKE_PHONES` set to staff numbers. Run for a week.
5. Remove the allowlist in Prod.
6. Slice 3 cleanup: delete Tina's filing code (`dualWriteClientDocument`, `createTaxSubmissionDocument`, `uploadDocumentFile`, the IRP5 writes, the file-name type guess, `processStateBLeadIrp5Upload` and the lead branch of `upload_irp5` / `save_document`). Keep the records-only lead staging until the agent writes lead IRP5 records on conversion (section 9, ask 3).

## 8. Slices

1. **Slice 1 (merged, #97):** intake client, flag + allowlist, client documents, tax form returns, unknown numbers, Note fallback. (The read-only IRP5 advice read was removed on 2026-12-11, decision 1.)
2. **Slice 2 (merged, #98):** leads (decision 2), including the records-only `pending_irp5s` drain.
3. **Slice 3:** after a stable Prod run, remove Tina's filing code and the Note safety net.

## 9. Asks for the agent team

1. Set `intakeAudience` for UAT and Prod, and grant `Intake.WhatsApp` to the tara-bot app registration.
2. Accept an optional `caption` in the metadata, and use it as the "email body" so a password a client types with a locked PDF can be tried (today a WhatsApp file gets an empty body).
3. Write the `riivo_irp5` record for IRP5s filed against a lead when the lead converts (decision 2).
4. Phone matching: Tina finds clients through her own cache and `getContactByPhone`. The agent matches the 4 contact mobile columns. If they disagree, Tina treats someone as a client while the agent raises an Unknown sender review. Worth a shared check on a sample of numbers before cutover.

## 10. Success measures

| Measure | Target |
|---|---|
| WhatsApp files handed over (202) | 99%+ of files from enabled numbers |
| Files that fell back to a Note | Under 1%, each one logged as `intake_fallback` |
| New `riivo_taxsubmissionsdocuments` rows written by Tina for enabled numbers | 0 |
| WhatsApp register rows that are straight through | Tracked by the agent's filing metric (channel WhatsApp) |
| Client receipt sent within 10 seconds of the file | Same as today |
