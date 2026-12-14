/**
 * TTTFG-5935: the shareable claim link's pages. Plain HTML forms in the claim form's look (claimform/page.ts): every step is
 * a POST and a page, so it works on any phone. One small script (BUSY_SCRIPT) only shows that a tap was taken; the pages
 * work the same without it. Nothing here shows a client's name, email address or more
 * than the last 3 digits of their number (AC 2), and the first page shows nothing of anyone (AC 1).
 */
import crypto from 'crypto';
import { BRAND, esc, HEAD } from '../claimform/page';
import { CODE_DIGITS } from './otp';

/**
 * The user (8 Dec 2026): the steps felt slow, with nothing on screen after a tap, and a code was sent twice. A button that
 * was tapped shows a spinner and what is happening ("Checking your code…", its data-busy), and further taps on the page
 * do nothing until the next page comes. After 6 seconds a line asks the client to keep the page open. A page brought back
 * with the browser's Back is put back as it was.
 */
export const BUSY_SCRIPT = `(function(){var busy=false,timer;
function start(el){busy=true;document.body.classList.add('busy');
if(el){el.classList.add('busy');el.setAttribute('aria-busy','true');var t=el.getAttribute('data-busy');
if(t){el.setAttribute('data-was',el.innerHTML);el.textContent='';var s=document.createElement('span');s.className='spin';s.setAttribute('aria-hidden','true');el.appendChild(s);el.appendChild(document.createTextNode(t));}}
timer=setTimeout(function(){var m=document.querySelector('main');if(!m||document.getElementById('slow'))return;var n=document.createElement('div');n.id='slow';n.className='note';n.setAttribute('role','status');n.textContent='Still working on it. Please keep this page open.';m.appendChild(n);},6000);}
function reset(){busy=false;clearTimeout(timer);document.body.classList.remove('busy');var n=document.getElementById('slow');if(n)n.parentNode.removeChild(n);
var els=document.querySelectorAll('.busy');for(var i=0;i<els.length;i++){var el=els[i];el.classList.remove('busy');el.removeAttribute('aria-busy');var w=el.getAttribute('data-was');if(w!==null){el.innerHTML=w;el.removeAttribute('data-was');}}}
document.addEventListener('submit',function(e){if(busy){e.preventDefault();return;}start(e.submitter||e.target.querySelector('button'));});
document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[data-busy]'):null;if(!a)return;if(busy){e.preventDefault();return;}start(a);});
window.addEventListener('pageshow',function(e){if(e.persisted)reset();});})();`;
export const BUSY_SCRIPT_HASH = `'sha256-${crypto.createHash('sha256').update(BUSY_SCRIPT).digest('base64')}'`;

/**
 * Two scripts, each allowed by its hash only: the handler the claim form's head uses to load its font without holding up
 * the page (onload="this.media='all'") and BUSY_SCRIPT. Forms post only to this site; never framed.
 */
export const FONT_ONLOAD_HASH = "'sha256-MhtPZXr7+LpJUY5qtMutB+qWfQtMaPccfe7QXtCcEYc='";
export const CLAIM_LINK_CSP = [
    "default-src 'none'", `script-src 'unsafe-hashes' ${FONT_ONLOAD_HASH} ${BUSY_SCRIPT_HASH}`, "style-src 'unsafe-inline' https://fonts.googleapis.com", 'font-src https://fonts.gstatic.com', "img-src 'self' data:",
    "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'",
].join('; ');

/*
 * The user (7 Dec 2026, testing on a laptop): the choices stacked the radio above the text with a ring round it after a tap,
 * and the page was small and stretched to the full window. So: on a phone the page fills the screen as before; from 720px
 * it is a card in the middle of the screen with larger type. A choice is a whole card with its marker beside the text (never
 * above it). The picked card's marker fills with a tick through a sibling selector, so it shows on any browser; where CSS
 * :has works the whole card also takes the border and fill. No script. A choice card's focus ring shows only for the keyboard.
 */
const STYLE = `<style>
body.cl { height:auto; min-height:100%; }
.cl .app { height:auto; min-height:100vh; min-height:100dvh; }
.cl .body { padding:24px 20px 32px; overflow:visible; flex:1; display:grid; gap:18px; align-content:start; }
.cl .body h2 { margin:6px 0 0; font-size:17px; line-height:1.3; color:var(--ink); font-weight:600; }
.cl .body h1 { margin:0; font-size:23px; line-height:1.25; color:var(--ink); font-weight:600; letter-spacing:-.02em; }
.cl .body p { margin:0; color:var(--text); font-size:16px; line-height:1.55; }
.cl .eyebrow { font:500 12px/1 var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--accent-deep); margin-bottom:-8px; }
.cl .body form { display:grid; gap:12px; margin:0; }
.cl .body label { display:grid; gap:8px; font-size:14.5px; color:var(--ink); font-weight:500; }
.cl .body input[type=text], .cl .body input[type=tel] { font:inherit; font-size:18px; padding:13px 15px; border:1px solid var(--line-strong); border-radius:12px; background:#fff; color:var(--ink); transition:border-color .15s,box-shadow .15s; }
.cl .body input[type=text]:focus, .cl .body input[type=tel]:focus { outline:none; border-color:var(--accent); box-shadow:0 0 0 3px rgba(1,104,164,.18); }
.btn { display:block; width:100%; min-height:52px; border-radius:12px; border:1px solid var(--accent); background:var(--accent); color:#fff; font:inherit; font-weight:500; font-size:16px; cursor:pointer; text-align:center; text-decoration:none; line-height:50px; padding:0 16px; box-sizing:border-box; transition:background .15s,border-color .15s; }
.btn:hover { background:var(--accent-deep); border-color:var(--accent-deep); }
.btn.plain { background:#fff; color:var(--accent-deep); border-color:var(--line-strong); }
.btn.plain:hover { background:var(--panel); border-color:var(--line-strong); }
.cl form + .btn, .cl form + form { margin-top:-6px; }
.note { padding:13px 15px; border-radius:12px; background:var(--accent-soft); color:var(--ink); font-size:15px; line-height:1.5; }
.warn { padding:13px 15px; border-radius:12px; background:var(--warn-soft); color:var(--warn); font-size:15px; line-height:1.5; }
.choices { display:grid; gap:10px; margin-bottom:6px; }
.cl .body label.choice { position:relative; display:flex; flex-direction:row; align-items:center; gap:16px; padding:16px 18px; border:1px solid var(--line-strong); border-radius:14px; background:#fff; cursor:pointer; font-weight:400; text-align:left; transition:border-color .15s,background .15s,box-shadow .15s; }
.cl .body label.choice:hover { border-color:#9DB4C6; }
.choice input { position:absolute; inset:0; width:100%; height:100%; opacity:0; margin:0; pointer-events:none; }
.choice .mark { flex:none; width:24px; height:24px; border-radius:50%; border:1.5px solid var(--line-strong); background:#fff center/14px no-repeat; transition:background-color .15s,border-color .15s; }
.choice .txt { display:grid; gap:3px; min-width:0; flex:1; }
.choice b { font-weight:500; font-size:16.5px; line-height:1.3; color:var(--ink); }
.choice small { display:block; color:var(--muted); font-size:14px; line-height:1.45; }
.choice .num { font-family:var(--mono); font-size:13.5px; color:var(--text); letter-spacing:.01em; }
.cl .body label.choice:has(input:checked) { border-color:var(--accent); background:var(--accent-soft); box-shadow:inset 0 0 0 1px var(--accent); }
.choice input:checked + .mark { border-color:var(--accent); background-color:var(--accent); background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3.5 8.5l3 3 6-7' fill='none' stroke='%23fff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"); }
.choice input:focus-visible + .mark { box-shadow:0 0 0 3px rgba(1,104,164,.22); }
.cl .body label.choice:has(input:focus-visible) { box-shadow:inset 0 0 0 1px var(--accent),0 0 0 3px rgba(1,104,164,.22); }
.cl .body label.choice:has(input:focus-visible) .mark { box-shadow:none; }
@media (min-width:560px) and (max-width:719px) { .cl .app { min-height:calc(100vh - 48px); min-height:calc(100dvh - 48px); } }
.summary { display:grid; border:1px solid var(--line); border-radius:14px; overflow:hidden; }
.summary div { display:grid; gap:4px; padding:14px 18px; }
.summary div + div { border-top:1px solid var(--line); }
.summary span { font:500 11.5px/1.2 var(--mono); letter-spacing:.07em; text-transform:uppercase; color:var(--muted); }
.summary b { font-weight:500; font-size:16.5px; color:var(--ink); }
.cl .body input.code { letter-spacing:.35em; text-align:center; font-family:var(--mono); font-size:24px; }
@media (min-width:720px) {
  body.cl { display:grid; place-items:center; min-height:100vh; min-height:100dvh; padding:48px 24px; box-sizing:border-box; background:radial-gradient(1200px 600px at 50% -10%,#E3EEF7 0,var(--panel) 60%); }
  .cl .app { width:100%; max-width:640px; min-height:0; height:auto; margin:0; border-radius:22px; overflow:hidden; box-shadow:0 1px 2px rgba(11,15,20,.05),0 24px 60px -20px rgba(11,15,20,.22); }
  .cl .brand { padding:16px 32px; }
  .cl .brand img { height:28px; }
  .cl .brand span { font-size:12px; }
  .cl .body { padding:40px 48px 44px; gap:22px; }
  .cl .body h1 { font-size:30px; }
  .cl .body p { font-size:17.5px; }
  .cl .body label { font-size:15.5px; }
  .cl .body label.choice { padding:20px 22px; gap:18px; }
  .choice b { font-size:18px; }
  .choice small { font-size:15px; }
  .choice .num { font-size:14.5px; }
  .btn { min-height:56px; line-height:54px; font-size:17px; }
  .summary b { font-size:18px; }
  .note, .warn { font-size:16px; }
}
.btn.busy { pointer-events:none; }
.btn .spin { display:inline-block; width:18px; height:18px; margin-right:10px; vertical-align:-3px; box-sizing:border-box; border:2px solid currentColor; border-right-color:transparent; border-radius:50%; animation:cl-spin .7s linear infinite; }
@keyframes cl-spin { to { transform:rotate(360deg); } }
@media (prefers-reduced-motion:reduce) { .btn .spin { animation-duration:2s; } }
body.busy .choices, body.busy .btn:not(.busy), body.busy input { pointer-events:none; opacity:.55; transition:opacity .15s; }
</style>`;

const page = (title: string, inner: string) =>
    `${HEAD(title)}<body class="cl">${STYLE}<div class="app">${BRAND('Claims')}<main class="body">${inner}</main></div><script>${BUSY_SCRIPT}</script></body></html>`;

/** What a button says while its step is under way. */
const busy = (text: string) => ` data-busy="${esc(text)}"`;

const notice = (text?: string, kind: 'note' | 'warn' = 'warn') => (text ? `<div class="${kind}" role="alert">${esc(text)}</div>` : '');

/** AC 1: the same page for everyone. It asks only for an ID number. */
export function idPage(problem?: string): string {
    return page('Start a claim', `<h1>Start a claim</h1>
<p>Enter your South African ID number. We'll send a one-time code to the mobile number we have for you.</p>
${notice(problem)}
<form method="post" action="/claim/id" autocomplete="off">
<label>ID number<input type="text" name="idNumber" inputmode="numeric" pattern="[0-9 ]*" maxlength="20" required autofocus></label>
<button class="btn" type="submit"${busy('Checking your ID number…')}>Continue</button>
</form>`);
}

/** AC 2 and AC 5: the code page. */
export function codePage(masked: string, problem?: string, info?: string): string {
    return page('Enter your code', `<h1>Enter your code</h1>
<p>We're sending a one-time code to your mobile number ending in •••${esc(masked)}. If this number is wrong, tap <strong>This isn't my number</strong> and your broker will contact you.</p>
${notice(info, 'note')}${notice(problem)}
<form method="post" action="/claim/code" autocomplete="off">
<label>One-time code<input class="code" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="${CODE_DIGITS}" required autofocus></label>
<button class="btn" type="submit"${busy('Checking your code…')}>Continue</button>
</form>
<form method="post" action="/claim/resend"><button class="btn plain" type="submit"${busy('Sending a new code…')}>Send a new code</button></form>
<a class="btn plain" href="/claim/number"${busy('One moment…')}>This isn't my number</a>`);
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
<button class="btn" type="submit"${busy('Sending…')}>Send</button>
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
<form method="post" action="/claim/restart"><button class="btn" type="submit"${busy('Starting again…')}>Start again</button></form>`);
}

/** AC 4: no code can be sent for this ID number now (the 60 seconds, or 3 in the hour). No claim exists. */
export function laterPage(text: string): string {
    return page('Please try later', `<h1>Please try again later</h1><p>${esc(text)}</p>
<form method="post" action="/claim/restart"><button class="btn plain" type="submit"${busy('Starting again…')}>Start again</button></form>`);
}

/** AC 4: one connection tried too many ID numbers. */
export function busyPage(): string {
    return page('Please try later', `<h1>Please try again later</h1><p>There have been too many tries from this connection. Please try again in an hour.</p>`);
}

/** AC 7: the claim type. */
export function typePage(categories: readonly { title: string; description: string }[], problem?: string): string {
    const rows = categories.map((c, i) => choice('type', String(i), `<b>${esc(c.title)}</b><small>${esc(c.description)}</small>`)).join('\n');
    return page('What is your claim for?', `<h1>What is your claim for?</h1>${notice(problem)}
<form method="post" action="/claim/type"><div class="choices">${rows}</div><button class="btn" type="submit"${busy('Finding your policies…')}>Continue</button></form>`);
}

/** One choice card: the hidden radio, its marker beside the text (never above it), and the text. */
const choice = (name: string, value: string, inner: string, checked = false) =>
    `<label class="choice"><input type="radio" name="${name}" value="${esc(value)}"${checked ? ' checked' : ''} required><span class="mark" aria-hidden="true"></span><span class="txt">${inner}</span></label>`;

/** What a policy card shows: the insurer, then the cover type and the whole policy number (the client is verified by now). */
export interface PolicyChoice { id: string; insurer: string; cover: string; number: string }

/** AC 7: each policy by insurer, cover type and its policy number. */
export function policyPage(typeTitle: string, policies: readonly PolicyChoice[], problem?: string): string {
    const rows = policies.map((p) => choice('policy', p.id, `<b>${esc(p.insurer)}</b><small>${[esc(p.cover), p.number ? `<span class="num">${esc(p.number)}</span>` : ''].filter(Boolean).join(' · ')}</small>`, policies.length === 1)).join('\n');
    return page('Which policy?', `<div class="eyebrow">${esc(typeTitle)}</div><h1>Which policy is this claim on?</h1>${notice(problem)}
<form method="post" action="/claim/policy"><div class="choices">${rows}</div><button class="btn" type="submit"${busy('One moment…')}>Continue</button></form>
<a class="btn plain" href="/claim/type"${busy('One moment…')}>Pick another claim type</a>`);
}

/** AC 7: no fitting policy. No claim is created. */
export function noPolicyPage(contactNumber?: string | null): string {
    const call = contactNumber ? ` on ${esc(contactNumber)}` : '';
    return page('Please contact TTT', `<h1>Please contact TTT</h1>
<p>We couldn't find a policy of yours for this kind of claim. Please contact TTT${call} and we'll help you with it.</p>
<a class="btn plain" href="/claim/type"${busy('One moment…')}>Pick another claim type</a>`);
}

/** AC 8: the policy already has an open claim; the only way on is that claim. */
export function openClaimPage(reference: string, claimId: string): string {
    return page('You have an open claim', `<h1>You already have an open claim on this policy</h1>
<p>Claim ${esc(reference)} is still open on this policy. Carry on with it, so it isn't claimed twice.</p>
<form method="post" action="/claim/continue"><input type="hidden" name="claim" value="${esc(claimId)}"><button class="btn" type="submit"${busy('Opening your claim…')}>Carry on with ${esc(reference)}</button></form>
<a class="btn plain" href="/claim/type"${busy('One moment…')}>Pick another claim type</a>`);
}

/**
 * AC 9: the client confirms the claim type and the policy. 14 Dec 2026: when the insurer has several forms for this kind of
 * claim, "What happened?" lists them, the first (the one WhatsApp would use) ticked.
 */
export function confirmPage(typeTitle: string, policy: { id: string; label: string }, forms: readonly { id: string; label: string }[] = [], problem?: string): string {
    const pick = forms.length
        ? `<h2>What happened?</h2><div class="choices">${forms.map((f, i) => choice('form', f.id, `<b>${esc(f.label)}</b>`, i === 0)).join('\n')}</div>`
        : '';
    return page('Start your claim', `<h1>Start your claim</h1>${notice(problem)}
<div class="summary"><div><span>Claim type</span><b>${esc(typeTitle)}</b></div><div><span>Policy</span><b>${esc(policy.label)}</b></div></div>
<form method="post" action="/claim/start"><input type="hidden" name="policy" value="${esc(policy.id)}">${pick}<button class="btn" type="submit"${busy('Starting your claim…')}>Start my claim</button></form>
<a class="btn plain" href="/claim/type"${busy('One moment…')}>Change something</a>`);
}

export function errorPage(): string {
    return page('Something went wrong', `<h1>Something went wrong</h1><p>Sorry, that didn't work. Please try again in a few minutes.</p>
<a class="btn plain" href="/claim"${busy('One moment…')}>Try again</a>`);
}

export function offPage(): string {
    return page('Not available', `<h1>Not available</h1><p>Claims can't be started here right now. Please contact TTT.</p>`);
}
