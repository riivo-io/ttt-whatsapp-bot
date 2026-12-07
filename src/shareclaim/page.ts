/**
 * TTTFG-5935: the shareable claim link's pages. Plain HTML forms with no script, in the claim form's look (claimform/page.ts):
 * every step is a POST and a page, so it works on any phone. Nothing here shows a client's name, email address or more
 * than the last 3 digits of their number (AC 2), and the first page shows nothing of anyone (AC 1).
 */
import { BRAND, esc, HEAD } from '../claimform/page';
import { CODE_DIGITS } from './otp';

/**
 * No script, apart from the one handler the claim form's head uses to load its font without holding up the page
 * (onload="this.media='all'", allowed by its hash only); forms post only to this site; never framed.
 */
export const FONT_ONLOAD_HASH = "'sha256-MhtPZXr7+LpJUY5qtMutB+qWfQtMaPccfe7QXtCcEYc='";
export const CLAIM_LINK_CSP = [
    "default-src 'none'", `script-src 'unsafe-hashes' ${FONT_ONLOAD_HASH}`, "style-src 'unsafe-inline' https://fonts.googleapis.com", 'font-src https://fonts.gstatic.com', "img-src 'self' data:",
    "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'",
].join('; ');

const STYLE = `<style>
.body { padding:20px 18px 28px; overflow:auto; flex:1; display:grid; gap:16px; align-content:start; }
.body h1 { margin:0; font-size:21px; color:var(--ink); font-weight:600; letter-spacing:-.01em; }
.body p { margin:0; color:var(--text); font-size:15px; line-height:1.5; }
.body form { display:grid; gap:12px; margin:0; }
.body label { display:grid; gap:6px; font-size:14px; color:var(--ink); font-weight:500; }
.body input[type=text], .body input[type=tel] { font:inherit; font-size:17px; padding:12px 14px; border:1px solid var(--line-strong); border-radius:12px; background:#fff; color:var(--ink); }
.body input:focus { outline:2px solid var(--accent); outline-offset:1px; }
.btn { display:block; width:100%; min-height:48px; border-radius:12px; border:1px solid var(--accent); background:var(--accent); color:#fff; font:inherit; font-weight:500; font-size:15px; cursor:pointer; text-align:center; text-decoration:none; line-height:46px; padding:0 14px; box-sizing:border-box; }
.btn.plain { background:#fff; color:var(--accent); }
.note { padding:12px 14px; border-radius:12px; background:var(--accent-soft); color:var(--ink); font-size:14.5px; line-height:1.45; }
.warn { padding:12px 14px; border-radius:12px; background:var(--warn-soft); color:var(--warn); font-size:14.5px; line-height:1.45; }
.choice { display:flex; gap:12px; align-items:flex-start; padding:12px 14px; border:1px solid var(--line-strong); border-radius:12px; font-weight:400 !important; }
.choice input { margin-top:3px; }
.choice small { display:block; color:var(--muted); font-size:13px; margin-top:2px; }
.code { letter-spacing:.3em; text-align:center; font-family:var(--mono); }
</style>`;

const page = (title: string, inner: string) =>
    `${HEAD(title)}<body>${STYLE}<div class="app">${BRAND('Claims')}<main class="body">${inner}</main></div></body></html>`;

const notice = (text?: string, kind: 'note' | 'warn' = 'warn') => (text ? `<div class="${kind}" role="alert">${esc(text)}</div>` : '');

/** AC 1: the same page for everyone. It asks only for an ID number. */
export function idPage(problem?: string): string {
    return page('Start a claim', `<h1>Start a claim</h1>
<p>Enter your South African ID number. We'll send a one-time code to the mobile number we have for you.</p>
${notice(problem)}
<form method="post" action="/claim/id" autocomplete="off">
<label>ID number<input type="text" name="idNumber" inputmode="numeric" pattern="[0-9 ]*" maxlength="20" required autofocus></label>
<button class="btn" type="submit">Continue</button>
</form>`);
}

/** AC 2 and AC 5: the code page. */
export function codePage(masked: string, problem?: string, info?: string): string {
    return page('Enter your code', `<h1>Enter your code</h1>
<p>We're sending a one-time code to your mobile number ending in •••${esc(masked)}. If this number is wrong, tap <strong>This isn't my number</strong> and your broker will contact you.</p>
${notice(info, 'note')}${notice(problem)}
<form method="post" action="/claim/code" autocomplete="off">
<label>One-time code<input class="code" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="${CODE_DIGITS}" required autofocus></label>
<button class="btn" type="submit">Continue</button>
</form>
<form method="post" action="/claim/resend"><button class="btn plain" type="submit">Send a new code</button></form>
<a class="btn plain" href="/claim/number">This isn't my number</a>`);
}

/** AC 3: no code goes out, and no-one is told why. */
export function noCodePage(problem?: string): string {
    return page("We can't send you a code", `<h1>We can't send you a code</h1>
<p>We can't send you a code. Leave your name and mobile number and someone from TTT will contact you.</p>
${numberForm(problem)}`);
}

/** AC 5: from the code page. */
export function numberPage(problem?: string): string {
    return page('Your current number', `<h1>Your current number</h1>
<p>Leave your name and the mobile number you use now. Your broker will contact you on it.</p>
${numberForm(problem)}`);
}

const numberForm = (problem?: string) => `${notice(problem)}
<form method="post" action="/claim/number">
<label>Your name<input type="text" name="name" maxlength="100" autocomplete="name" required></label>
<label>Mobile number<input type="tel" name="mobile" maxlength="20" autocomplete="tel" required></label>
<button class="btn" type="submit">Send</button>
</form>`;

/** AC 5: the same thank-you in every case. */
export const THANKS = 'Thanks. Your broker will contact you on this number.';
export function thanksPage(): string {
    return page('Thank you', `<h1>Thank you</h1><p>${esc(THANKS)}</p>`);
}

/** AC 4: a session that ended (three wrong codes, an expired code, or too long). No claim exists. */
export function endedPage(): string {
    return page('Please start again', `<h1>Please start again</h1>
<p>This session has ended, and no claim was made. You can start again.</p>
<form method="post" action="/claim/restart"><button class="btn" type="submit">Start again</button></form>`);
}

/** AC 4: no code can be sent for this ID number now (the 60 seconds, or 3 in the hour). No claim exists. */
export function laterPage(text: string): string {
    return page('Please try later', `<h1>Please try again later</h1><p>${esc(text)}</p>
<form method="post" action="/claim/restart"><button class="btn plain" type="submit">Start again</button></form>`);
}

/** AC 4: one connection tried too many ID numbers. */
export function busyPage(): string {
    return page('Please try later', `<h1>Please try again later</h1><p>There have been too many tries from this connection. Please try again in an hour.</p>`);
}

/** AC 7: the claim type. */
export function typePage(categories: readonly { title: string; description: string }[], problem?: string): string {
    const rows = categories.map((c, i) => `<label class="choice"><input type="radio" name="type" value="${i}" required><span>${esc(c.title)}<small>${esc(c.description)}</small></span></label>`).join('\n');
    return page('What is your claim for?', `<h1>What is your claim for?</h1>${notice(problem)}
<form method="post" action="/claim/type">${rows}<button class="btn" type="submit">Continue</button></form>`);
}

/** AC 7: each policy by insurer, cover type and the last 4 characters of its number. */
export function policyPage(typeTitle: string, policies: readonly { id: string; label: string }[], problem?: string): string {
    const rows = policies.map((p, i) => `<label class="choice"><input type="radio" name="policy" value="${esc(p.id)}"${i === 0 && policies.length === 1 ? ' checked' : ''} required><span>${esc(p.label)}</span></label>`).join('\n');
    return page('Which policy?', `<h1>Which policy is this claim on?</h1><p>${esc(typeTitle)}</p>${notice(problem)}
<form method="post" action="/claim/policy">${rows}<button class="btn" type="submit">Continue</button></form>
<a class="btn plain" href="/claim/type">Pick another claim type</a>`);
}

/** AC 7: no fitting policy. No claim is created. */
export function noPolicyPage(contactNumber?: string | null): string {
    const call = contactNumber ? ` on ${esc(contactNumber)}` : '';
    return page('Please contact TTT', `<h1>Please contact TTT</h1>
<p>We couldn't find a policy of yours for this kind of claim. Please contact TTT${call} and we'll help you with it.</p>
<a class="btn plain" href="/claim/type">Pick another claim type</a>`);
}

/** AC 8: the policy already has an open claim; the only way on is that claim. */
export function openClaimPage(reference: string, claimId: string): string {
    return page('You have an open claim', `<h1>You already have an open claim on this policy</h1>
<p>Claim ${esc(reference)} is still open on this policy. Carry on with it, so it isn't claimed twice.</p>
<form method="post" action="/claim/continue"><input type="hidden" name="claim" value="${esc(claimId)}"><button class="btn" type="submit">Carry on with ${esc(reference)}</button></form>
<a class="btn plain" href="/claim/type">Pick another claim type</a>`);
}

/** AC 9: the client confirms the claim type and the policy. */
export function confirmPage(typeTitle: string, policy: { id: string; label: string }): string {
    return page('Start your claim', `<h1>Start your claim</h1>
<p>${esc(typeTitle)}<br>${esc(policy.label)}</p>
<form method="post" action="/claim/start"><input type="hidden" name="policy" value="${esc(policy.id)}"><button class="btn" type="submit">Start my claim</button></form>
<a class="btn plain" href="/claim/type">Change something</a>`);
}

export function errorPage(): string {
    return page('Something went wrong', `<h1>Something went wrong</h1><p>Sorry, that didn't work. Please try again in a few minutes.</p>
<a class="btn plain" href="/claim">Try again</a>`);
}

export function offPage(): string {
    return page('Not available', `<h1>Not available</h1><p>Claims can't be started here right now. Please contact TTT.</p>`);
}
