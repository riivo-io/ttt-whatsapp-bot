/**
 * Tina "Sign up to TTT" form: what goes into the lead's referral code fields and lead source
 * (src/utils/referralCode.ts). See ttt-debug HANDOFF-tina-signup-leadsource.md.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseReferralCode, whatsappLeadSource } from '../../src/utils/referralCode';

test('a real-looking code is passed through as typed, trimmed', () => {
    assert.equal(normaliseReferralCode('junain117835'), 'junain117835');
    assert.equal(normaliseReferralCode('  junain117835 '), 'junain117835');
    assert.equal(normaliseReferralCode('12345'), '12345'); // made-up but code-shaped: the reroute flow just finds no match
});

test('no code, or junk people type into the box, leaves the fields blank', () => {
    for (const junk of [undefined, null, '', '   ', 'None', 'none', 'N/A', 'nil', 'Old customer', '21', 'no', '?', 'code: abc123']) {
        assert.equal(normaliseReferralCode(junk as any), undefined, `expected blank for ${JSON.stringify(junk)}`);
    }
    assert.equal(normaliseReferralCode('x'.repeat(51)), undefined);
});

test('lead source is blank by default and never "Refer and Earn"', () => {
    assert.equal(whatsappLeadSource(undefined), undefined);
    assert.equal(whatsappLeadSource(''), undefined);
    assert.equal(whatsappLeadSource('463630005'), undefined);
    assert.equal(whatsappLeadSource('not a number'), undefined);
    assert.equal(whatsappLeadSource('463630008'), 463630008);
    assert.equal(whatsappLeadSource(' 463630001 '), 463630001);
});
