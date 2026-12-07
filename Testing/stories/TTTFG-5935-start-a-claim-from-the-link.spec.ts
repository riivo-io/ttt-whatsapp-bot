/**
 * @test        A client starts a claim from the shareable link with their ID number and a one-time code
 * @area        claims
 * @platform    web
 * @story       TTTFG-5935
 * @description STUB, written from the acceptance criteria and not yet run as a journey. Covers criteria 1 to 8,
 *              10 and 11 of 11 (criterion 9 is delivered in ttt-preseason-agent). The client enters an SA ID
 *              number, gets a 6-digit code by SMS, picks a claim type and a policy, and lands on the guided
 *              claim form. Needs Tina running against DEV with CLAIMS_CLAIM_LINK=on, and a DEV test contact
 *              whose mobile number the tester can read. Steps that need the SMS code or CRM rows are fixme.
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.CLAIM_LINK_URL ?? 'http://localhost:3001/claim';
const TEST_ID = process.env.CLAIM_LINK_TEST_ID ?? '';

test('A client starts a claim from the shareable link with their ID number and a one-time code',
    { tag: ['@story:TTTFG-5935'] },
    async ({ page }) => {
        // AC 1: the first page asks only for an SA ID number and shows no client or claim data.
        await page.goto(BASE);
        await expect(page.getByRole('heading', { name: 'Start a claim' })).toBeVisible();
        await expect(page.getByLabel('ID number')).toBeVisible();
        await expect(page.getByRole('textbox')).toHaveCount(1);

        // AC 2: a matching contact with a mobile number gets the code page, showing only the last 3 digits.
        test.skip(!TEST_ID, 'set CLAIM_LINK_TEST_ID to a DEV test contact\'s ID number');
        await page.getByLabel('ID number').fill(TEST_ID);
        await page.getByRole('button', { name: 'Continue' }).click();
        await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
        await expect(page.getByText(/ending in •••\d{3}\./)).toBeVisible();

        // AC 5: the code page offers a new code and "This isn't my number".
        await expect(page.getByRole('button', { name: 'Send a new code' })).toBeVisible();
        await expect(page.getByRole('link', { name: "This isn't my number" })).toBeVisible();

        // AC 4 and AC 7 to 10 need the SMS code the tester receives.
        test.fixme(true, 'STUB: enter the SMS code, pick a claim type and policy, then Start my claim');
        await page.getByLabel('One-time code').fill(process.env.CLAIM_LINK_CODE ?? '');
        await page.getByRole('button', { name: 'Continue' }).click();
        await expect(page.getByRole('heading', { name: 'What is your claim for?' })).toBeVisible();
        await page.locator('label.choice').first().click();
        await page.getByRole('button', { name: 'Continue' }).click();
        // AC 7: policies show insurer, cover type and the full policy number.
        await expect(page.getByRole('heading', { name: 'Which policy is this claim on?' })).toBeVisible();
        await page.locator('label.choice').first().click();
        await page.getByRole('button', { name: 'Continue' }).click();
        // AC 8: an open claim on the policy is offered to carry on instead of a new one.
        // AC 9 and 10: Start my claim opens the guided claim form.
        await expect(page.getByRole('button', { name: /Start my claim|Carry on with/ })).toBeVisible();
        // AC 11: each ID entry, code sent, failed attempt and request is a claim_link_events row (checked in Supabase).
    });
