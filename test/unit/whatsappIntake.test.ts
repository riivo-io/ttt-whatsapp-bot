/**
 * Pure rules for handing WhatsApp files to the TTT filing agent
 * (docs/PRD-whatsapp-intake-handover.md): flag + pilot allowlist, SA number
 * normalisation, response classification, metadata, and the client replies.
 *
 * Run: npm test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    buildIntakeMetadata,
    classifyIntakeResponse,
    intakeConfigured,
    intakeEnabledFor,
    toIntakeNumber,
} from '../../src/domain/whatsappIntake';
import { buildIntakeReceiptAck, clientWrongYearNote, irp5ReadRecognised } from '../../src/domain/intakeReply';

// ── Flag and pilot allowlist ────────────────────────────────────────────

test('flag off: nobody is handed over', () => {
    assert.equal(intakeEnabledFor('27821234567', {}), false);
    assert.equal(intakeEnabledFor('27821234567', { WHATSAPP_INTAKE_ENABLED: 'false' }), false);
});

test('flag on, no allowlist: every number', () => {
    assert.equal(intakeEnabledFor('27821234567', { WHATSAPP_INTAKE_ENABLED: 'true' }), true);
});

test('flag on with allowlist: only listed numbers, whatever the spacing or plus', () => {
    const env = { WHATSAPP_INTAKE_ENABLED: 'true', WHATSAPP_INTAKE_PHONES: '+27 82 123 4567, 27831112222' };
    assert.equal(intakeEnabledFor('27821234567', env), true);
    assert.equal(intakeEnabledFor('27831112222', env), true);
    assert.equal(intakeEnabledFor('27849998888', env), false);
});

test('configured needs both the URL and the scope', () => {
    assert.equal(intakeConfigured({ WHATSAPP_INTAKE_URL: 'https://x/api/intake/whatsapp' }), false);
    assert.equal(intakeConfigured({ WHATSAPP_INTAKE_URL: 'https://x', WHATSAPP_INTAKE_SCOPE: 'api://y/.default' }), true);
});

// ── Numbers ─────────────────────────────────────────────────────────────

test('SA numbers normalise to +27 and 9 digits', () => {
    assert.equal(toIntakeNumber('27821234567'), '+27821234567');
    assert.equal(toIntakeNumber('+27 82 123 4567'), '+27821234567');
    assert.equal(toIntakeNumber('0821234567'), '+27821234567');
});

test('non-SA or malformed numbers are refused, so Tina keeps the file', () => {
    assert.equal(toIntakeNumber('447911123456'), null);
    assert.equal(toIntakeNumber('2782123456'), null);
    assert.equal(toIntakeNumber('27021234567'), null);
    assert.equal(toIntakeNumber(''), null);
});

// ── Responses ───────────────────────────────────────────────────────────

test('2xx is accepted (202 accepted and 202 already-received)', () => {
    assert.equal(classifyIntakeResponse(202), 'accepted');
    assert.equal(classifyIntakeResponse(200), 'accepted');
});

test('5xx, 429 and network errors are retried', () => {
    assert.equal(classifyIntakeResponse(500), 'retry');
    assert.equal(classifyIntakeResponse(503), 'retry');
    assert.equal(classifyIntakeResponse(429), 'retry');
    assert.equal(classifyIntakeResponse(undefined), 'retry');
});

test('other 4xx fail at once (no token, no role, endpoint off, bad body, too big)', () => {
    for (const s of [400, 401, 403, 404, 413]) assert.equal(classifyIntakeResponse(s), 'fail');
});

// ── Metadata ────────────────────────────────────────────────────────────

test('metadata carries the agent contract fields; caption only when switched on', () => {
    const base = {
        wamid: 'wamid.ABC', from: '+27821234567', receivedAt: new Date('2026-12-09T08:00:00Z'),
        mimeType: 'application/pdf', fileName: 'irp5.pdf', caption: ' my IRP5 ',
    };
    assert.deepEqual(buildIntakeMetadata({ ...base, sendCaption: false }), {
        wamid: 'wamid.ABC', from: '+27821234567', receivedAt: '2026-12-09T08:00:00.000Z',
        mimeType: 'application/pdf', fileName: 'irp5.pdf',
    });
    assert.equal(buildIntakeMetadata({ ...base, sendCaption: true }).caption, 'my IRP5');
    assert.equal('caption' in buildIntakeMetadata({ ...base, caption: '  ', sendCaption: true }), false);
});

// ── Client replies ──────────────────────────────────────────────────────

test('receipt confirms this file only: no type guess, no status claim, no em dash', () => {
    const ack = buildIntakeReceiptAck();
    assert.match(ack, /Got it/);
    assert.doesNotMatch(ack, /outstanding|still need|missing|received all/i);
    assert.doesNotMatch(ack, /—/);
    assert.match(buildIntakeReceiptAck({ formLabel: 'Vehicle Detail Sheet' }), /Got your Vehicle Detail Sheet/);
});

test('Tina names an IRP5 only when her read found codes or a certificate number', () => {
    assert.equal(irp5ReadRecognised({ sourceCodes: [], certificateNumber: null }), false);
    assert.equal(irp5ReadRecognised({ sourceCodes: ['3601'], certificateNumber: null }), true);
    assert.equal(irp5ReadRecognised({ sourceCodes: [], certificateNumber: '1234' }), true);
});

test('wrong-year note is client-facing, and absent for the season or an unknown year', () => {
    assert.equal(clientWrongYearNote(2027, 2027), undefined);
    assert.equal(clientWrongYearNote(null, 2027), undefined);
    const note = clientWrongYearNote(2026, 2027) as string;
    assert.match(note, /2026 tax year/);
    assert.doesNotMatch(note, /Ask the client/);
});
