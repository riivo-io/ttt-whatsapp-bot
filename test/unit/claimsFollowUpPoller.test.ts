// The user (30 Nov 2026): the worker polls for the follow-ups brokers asked for on the pack step (claimsFollowUpPoller.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followUpPollMs } from '../../src/workers/claimsFollowUpPoller';

test('CLAIMS_FOLLOW_UP_POLL_SECONDS: unset is a minute, 0 is off, never more often than every 15 seconds', () => {
    assert.equal(followUpPollMs(undefined), 60_000);
    assert.equal(followUpPollMs(''), 60_000);
    assert.equal(followUpPollMs('0'), 0);
    assert.equal(followUpPollMs('off'), 0);
    assert.equal(followUpPollMs('5'), 15_000);
    assert.equal(followUpPollMs('120'), 120_000);
});
