/**
 * TTTFG-5935 security review (8 Dec 2026): /api/cron and /admin need CRON_SECRET, and without it are open only on a
 * developer's machine, never on a deployed Tina, whether or not NODE_ENV is set (Azure App Service doesn't set it).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cronAuthorized, deployed } from '../../src/utils/cronAuth';

const req = (headers: Record<string, string>) => ({ header: (name: string) => headers[name.toLowerCase()] }) as never;

test('without CRON_SECRET: open on a developer machine, closed on Azure or in production', () => {
    assert.equal(cronAuthorized(req({}), {}, {}), true);
    assert.equal(cronAuthorized(req({}), {}, { WEBSITE_SITE_NAME: 'ttt-prod-bot' }), false);
    assert.equal(cronAuthorized(req({}), {}, { NODE_ENV: 'production' }), false);
    assert.equal(deployed({ WEBSITE_SITE_NAME: 'ttt-prod-bot' }), true);
    assert.equal(deployed({}), false);
});

test('with CRON_SECRET: only the right Bearer (or, for cron, x-cron-secret) gets in', () => {
    const env = { CRON_SECRET: 's3cret-value', WEBSITE_SITE_NAME: 'ttt-prod-bot' };
    assert.equal(cronAuthorized(req({ authorization: 'Bearer s3cret-value' }), {}, env), true);
    assert.equal(cronAuthorized(req({ authorization: 'Bearer wrong' }), {}, env), false);
    assert.equal(cronAuthorized(req({}), {}, env), false);
    assert.equal(cronAuthorized(req({ 'x-cron-secret': 's3cret-value' }), {}, env), false, 'admin takes the Bearer only');
    assert.equal(cronAuthorized(req({ 'x-cron-secret': 's3cret-value' }), { allowHeader: true }, env), true);
    assert.equal(cronAuthorized(req({}), {}, { ...env, CRON_SECRET: 's3cret-value' }), false);
});
