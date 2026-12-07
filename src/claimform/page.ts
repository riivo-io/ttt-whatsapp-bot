/**
 * TTTFG-5562: the guided claim form's page. One self-contained page, phone first: one topic per screen, known details filled
 * in, and tapping wherever it can be tapped: options, sliders, dates and times to pick. A box only where the client has to
 * give a name or a number, and a recording only for their own words. A blank is an answer: it says they don't know. A step
 * doesn't scroll: the page measures the phone's screen and shows the questions that fit, and the rest are the next step. Only
 * the summary, a count of people's cards, and the list of photos and documents (it grows as photos go up, so it is never cut
 * into pages) may scroll. It never waits: a step moves on at the tap, and the answers save behind
 * it, in order, trying again until they're in. The
 * token is read from the address and everything else comes from /claim-form/<token>/state, so the page's source holds
 * nothing about a client. The design follows the guided form in the claims demo, in TTT's blue with TTT's logo.
 *
 * The page tests a question's conditions itself, so the next question shows on the tap. The server checks every answer
 * again when it's saved (claims package, guided.ts): it decides what counts, not the page.
 */
import type { LinkRefusal } from './links';
import { TTT_BLUE, TTT_LOGO } from './logo';
import { PHOTO_JS, UPLOAD_MAX_BYTES } from './photo';

/** Scripts and styles from the page itself, the Geist font from Google, data only from itself, never framed. */
export const CLAIM_FORM_CSP = [
    "default-src 'none'", "script-src 'unsafe-inline'", "connect-src 'self'", "img-src 'self' data: blob:", "media-src 'self' blob:",
    "style-src 'unsafe-inline' https://fonts.googleapis.com", 'font-src https://fonts.gstatic.com', "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const STYLE = `
:root { --bg:#fff; --panel:#F7F8FA; --ink:#0B0F14; --text:#3A4450; --muted:#6B7684; --faint:#9AA3AE; --line:#E8EAED; --line-strong:#CDD2D8;
  --accent:${TTT_BLUE}; --accent-deep:#015A8E; --accent-soft:#E9F3FA; --good:#1F7A4D; --good-soft:#EAF5EF; --warn:#A15C07; --warn-soft:#FBF3E6; --rec:#B4483C;
  --sans:"Geist","Segoe UI",system-ui,-apple-system,sans-serif; --mono:"Geist Mono",ui-monospace,"SF Mono",Menlo,monospace; color-scheme:light; }
* { box-sizing:border-box; -webkit-tap-highlight-color:transparent; }
[hidden] { display:none !important; }
html, body { height:100%; }
/* The user (9 Nov 2026): a quick second tap on Continue or Back zoomed the page right in. Taps stay taps; pinching still zooms. */
html { touch-action:manipulation; -webkit-text-size-adjust:100%; }
/* The user (13 Nov 2026): scrolling past the top or bottom took the client back a step, or "refreshed" a claim they had just
   signed and submitted. The page itself never scrolls (only .body does), so a pull at its edge must not reach the browser:
   pull-to-refresh reloads the page, and the bounce moves the address bar, which the page took for a new screen size. */
html, body { overscroll-behavior:none; }
button, a, label, input, textarea, .body { touch-action:manipulation; }
body { margin:0; background:var(--panel); color:var(--text); font:15.5px/1.5 var(--sans); -webkit-font-smoothing:antialiased; }
button { font:inherit; color:inherit; }
:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.app { position:relative; display:flex; flex-direction:column; height:100vh; height:100dvh; height:var(--vvh,100dvh); background:var(--bg); max-width:520px; margin:0 auto; }
@media (min-width:560px) { body { padding:24px 0; } .app { height:calc(100dvh - 48px); border-radius:20px; overflow:hidden; box-shadow:0 1px 2px rgba(11,15,20,.04),0 12px 32px -12px rgba(11,15,20,.14); } }
.brand { display:flex; align-items:center; justify-content:space-between; gap:12px; background:var(--accent); padding:calc(10px + env(safe-area-inset-top,0px)) 18px 10px; color:#fff; }
.brand img { height:24px; width:auto; display:block; }
.brand span { font:500 11px/1 var(--mono); letter-spacing:.06em; text-transform:uppercase; opacity:.92; }
.top { padding:10px 18px 10px; border-bottom:1px solid var(--line); display:grid; gap:8px; }
.prog { height:4px; background:var(--line); border-radius:99px; overflow:hidden; }
.prog i { display:block; height:100%; width:0; background:var(--accent); border-radius:99px; transition:width .3s; }
.sec { font-size:18px; line-height:1.2; font-weight:500; letter-spacing:-.02em; color:var(--ink); }
.body { flex:1; min-height:0; overflow-y:auto; overscroll-behavior-y:contain; -webkit-overflow-scrolling:touch; padding:16px 18px; display:grid; gap:16px; align-content:start; }
h1 { margin:0; font-size:21px; line-height:1.2; font-weight:500; letter-spacing:-.025em; color:var(--ink); text-wrap:balance; }
.help { margin:0; font-size:13.5px; color:var(--muted); line-height:1.45; }
.q { display:grid; gap:7px; min-width:0; }
.ql { font-size:14px; font-weight:500; color:var(--ink); line-height:1.35; }
.opts { display:flex; flex-wrap:wrap; gap:8px; }
.opt { cursor:pointer; min-height:42px; border:1px solid var(--line-strong); background:var(--bg); border-radius:10px; padding:9px 13px; font-size:14px; color:var(--ink); line-height:1.25; text-align:left; transition:background .12s,border-color .12s; }
.opt[aria-pressed="true"] { background:var(--accent-soft); border-color:var(--accent); color:var(--accent-deep); font-weight:500; }
.inp { width:100%; min-height:44px; border:1px solid var(--line-strong); border-radius:10px; padding:10px 12px; font:inherit; font-size:16px; color:var(--ink); background:var(--bg); }
.inp:focus { outline:2px solid var(--accent); outline-offset:-1px; border-color:var(--accent); }
textarea.inp { min-height:96px; resize:vertical; line-height:1.45; display:block; }
.row2 { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
.opts.tight { gap:6px; }
.opts.tight .opt { min-height:36px; padding:7px 11px; font-size:13.5px; }
.tiles { display:grid; gap:8px; grid-template-columns:1fr 1fr; }
.tiles.t3 { grid-template-columns:.75fr 1.1fr 1fr; }
.tiles.t1 { grid-template-columns:1fr; }
.tile { display:grid; gap:3px; align-content:center; text-align:left; min-height:54px; padding:8px 12px; border:1px solid var(--line-strong); border-radius:12px; background:var(--bg); cursor:pointer; transition:background .12s,border-color .12s; }
.tile small { font:500 10.5px/1 var(--mono); letter-spacing:.06em; text-transform:uppercase; color:var(--muted); }
.tile b { font-size:16px; line-height:1.2; font-weight:400; color:var(--faint); }
.tile.on { border-color:var(--accent); background:var(--accent-soft); }
.tile.on small { color:var(--accent-deep); }
.tile.on b { color:var(--accent-deep); font-weight:500; }
.sheet { position:absolute; inset:0; z-index:5; display:flex; flex-direction:column; justify-content:flex-end; }
.scrim { position:absolute; inset:0; background:rgba(11,15,20,.38); }
.panel { position:relative; display:grid; gap:14px; grid-template-rows:auto minmax(0,1fr); max-height:72%; padding:16px 18px calc(18px + env(safe-area-inset-bottom,0px)); background:var(--bg); border-radius:20px 20px 0 0; box-shadow:0 -8px 28px rgba(11,15,20,.14); animation:rise .18s ease; }
@keyframes rise { from { transform:translateY(24px); opacity:.6; } to { transform:none; opacity:1; } }
.panel-head { display:flex; justify-content:space-between; align-items:center; font-size:16px; font-weight:500; color:var(--ink); }
.panel-head button { width:32px; height:32px; border:none; border-radius:50%; background:var(--panel); color:var(--muted); cursor:pointer; font-size:14px; }
.grid { display:grid; gap:8px; overflow-y:auto; -webkit-overflow-scrolling:touch; }
.grid.g7 { grid-template-columns:repeat(7,minmax(0,1fr)); gap:6px; }
.grid.g6 { grid-template-columns:repeat(6,minmax(0,1fr)); gap:6px; }
.grid.g4 { grid-template-columns:repeat(4,minmax(0,1fr)); }
.grid.g3 { grid-template-columns:repeat(3,minmax(0,1fr)); }
.grid.g1 .cell { text-align:left; padding:10px 12px; font-size:14px; line-height:1.3; }
.cell { min-height:44px; border:1px solid var(--line); border-radius:10px; background:var(--bg); color:var(--ink); font-size:15px; font-variant-numeric:tabular-nums; cursor:pointer; }
.cell.on { background:var(--accent); border-color:var(--accent); color:#fff; font-weight:500; }
.say { display:grid; grid-template-columns:minmax(0,1fr) 44px; gap:8px; align-items:start; }
.mic { width:44px; height:44px; border-radius:50%; border:none; background:var(--accent); color:#fff; cursor:pointer; display:grid; place-items:center; }
.mic svg { width:20px; height:20px; }
.mic.rec { background:var(--rec); animation:pulse 1.4s infinite; }
.mic[disabled] { opacity:.5; }
@keyframes pulse { 0% { box-shadow:0 0 0 0 rgba(180,72,60,.45); } 70% { box-shadow:0 0 0 12px rgba(180,72,60,0); } 100% { box-shadow:0 0 0 0 rgba(180,72,60,0); } }
.micnote { font-size:13px; color:var(--muted); }
.range { display:grid; gap:4px; }
.range input { -webkit-appearance:none; appearance:none; width:100%; height:48px; margin:0; background:transparent; cursor:pointer; touch-action:pan-y; --fill:0%; }
.range input::-webkit-slider-runnable-track { height:14px; border-radius:99px; background:linear-gradient(to right,var(--accent) 0,var(--accent) var(--fill),var(--line) var(--fill),var(--line) 100%); }
.range input::-webkit-slider-thumb { -webkit-appearance:none; appearance:none; width:36px; height:36px; margin-top:-11px; border-radius:50%; background:#fff; border:4px solid var(--accent); box-shadow:0 2px 10px rgba(11,15,20,.25); transition:transform .12s; }
.range input:active::-webkit-slider-thumb { transform:scale(1.15); }
.range input::-moz-range-track { height:14px; border-radius:99px; background:var(--line); }
.range input::-moz-range-progress { height:14px; border-radius:99px; background:var(--accent); }
.range input::-moz-range-thumb { width:28px; height:28px; border-radius:50%; background:#fff; border:4px solid var(--accent); box-shadow:0 2px 10px rgba(11,15,20,.25); }
.range input:focus-visible { outline:none; }
.range input:focus-visible::-webkit-slider-thumb { box-shadow:0 0 0 4px var(--accent-soft),0 2px 10px rgba(11,15,20,.25); }
.rv { display:flex; justify-content:space-between; gap:12px; align-items:baseline; }
.rv b { color:var(--accent-deep); font-weight:600; font-variant-numeric:tabular-nums; flex:none; font-size:20px; letter-spacing:-.01em; }
.rv b.unset { color:var(--faint); font-weight:400; font-size:15px; }
.rv b.bump { animation:bump .18s ease; }
@keyframes bump { 50% { transform:scale(1.08); } }
.ends { display:flex; justify-content:space-between; font-size:12px; color:var(--faint); font-variant-numeric:tabular-nums; margin-top:-4px; }
.qn { margin:-2px 0 2px; font-size:13px; color:var(--muted); line-height:1.4; }
.up .eg { display:block; font-size:12.5px; color:var(--muted); line-height:1.4; margin:2px 0 3px; }
.car { display:grid; gap:10px; }
.car-pic { display:grid; justify-items:center; gap:2px; }
.car-pic small { font:500 10.5px/1 var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--faint); }
.car svg { display:block; height:min(360px,48vh); width:auto; overflow:visible; }
.car .pt { fill:#fff; stroke:var(--line-strong); stroke-width:1.6; cursor:pointer; transition:fill .12s,stroke .12s; outline:none; }
.car .pt.glass { fill:#EEF3F7; }
.car .pt.lamp { fill:#FFF9E8; }
.car .pt.on { fill:var(--accent); stroke:var(--accent-deep); }
.car .pt:focus-visible { stroke:var(--accent-deep); stroke-width:3; }
.car .tyre { fill:#3A4450; pointer-events:none; }
.car text { font:500 10px var(--sans); fill:var(--muted); pointer-events:none; text-anchor:middle; dominant-baseline:middle; }
.car text.on { fill:#fff; }
.chips { display:flex; flex-wrap:wrap; gap:6px; min-height:30px; align-items:center; }
.chip { display:inline-flex; align-items:center; gap:6px; border:1px solid var(--accent); background:var(--accent-soft); color:var(--accent-deep); border-radius:99px; padding:4px 6px 4px 11px; font-size:13px; font-weight:500; cursor:pointer; }
.chip i { font-style:normal; width:18px; height:18px; border-radius:50%; display:grid; place-items:center; background:var(--accent); color:#fff; font-size:11px; line-height:1; }
.chips .help { font-size:13px; }
.step-n { display:flex; align-items:center; gap:14px; }
.step-n button { width:44px; height:44px; border-radius:50%; border:1px solid var(--line-strong); background:var(--bg); cursor:pointer; font-size:20px; color:var(--ink); }
.step-n b { font:400 26px/1 var(--sans); color:var(--ink); min-width:22px; text-align:center; font-variant-numeric:tabular-nums; }
.amt { position:relative; }
.amt span { position:absolute; left:12px; top:11px; color:var(--muted); font-size:16px; }
.amt .inp { padding-left:28px; }
.err { font-size:13.5px; color:var(--warn); background:var(--warn-soft); border-radius:8px; padding:8px 10px; }
.sub { display:grid; gap:12px; padding:14px; border:1px solid var(--line); border-radius:12px; }
.sub .sh { font:500 11px/1 var(--mono); letter-spacing:.06em; text-transform:uppercase; color:var(--muted); }
.card { border:1px solid var(--line); border-radius:12px; padding:2px 14px; background:var(--panel); }
.kv { display:flex; justify-content:space-between; align-items:baseline; gap:14px; width:100%; min-height:40px; padding:9px 0; font-size:14px; border:none; border-bottom:1px solid var(--line); background:none; cursor:pointer; text-align:left; }
.kv.fixed { cursor:default; }
.kv:last-child { border-bottom:none; }
.kv span { color:var(--muted); flex:none; }
.kv b { font-weight:500; color:var(--ink); text-align:right; overflow-wrap:anywhere; }
.ups { display:grid; gap:10px; }
.row { display:grid; gap:3px; padding:9px 0; border-bottom:1px solid var(--line); }
.row:last-child { border-bottom:none; }
.row .rl { font-size:12.5px; color:var(--muted); line-height:1.35; }
.row .rv2 { font-size:14.5px; font-weight:500; color:var(--ink); overflow-wrap:anywhere; }
.row .rv2.empty { color:var(--faint); font-weight:400; }
.head { display:flex; justify-content:space-between; align-items:baseline; gap:12px; }
.link { border:none; background:none; padding:2px 0 2px 8px; color:var(--accent-deep); font-size:13px; cursor:pointer; min-height:28px; }
.up { display:grid; grid-template-columns:40px minmax(0,1fr) auto; gap:12px; align-items:center; padding:12px; border:1px solid var(--line); border-radius:12px; }
.up .ic { width:40px; height:40px; border-radius:10px; background:var(--panel); display:grid; place-items:center; color:var(--muted); }
.up .ic.ok { background:var(--good-soft); color:var(--good); }
.up b { display:block; font-weight:500; font-size:14px; color:var(--ink); line-height:1.3; }
.up small { font-size:12.5px; color:var(--muted); }
.addb { cursor:pointer; min-height:40px; display:inline-flex; align-items:center; border:1px solid var(--line-strong); background:var(--bg); border-radius:99px; padding:6px 14px; font-size:13.5px; color:var(--ink); white-space:nowrap; }
.sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); }
.thumbs { display:flex; gap:6px; flex-wrap:wrap; grid-column:1 / -1; }
.thumbs img { width:58px; height:58px; object-fit:cover; border-radius:8px; border:1px solid var(--line); }
.done-ic { width:64px; height:64px; border-radius:50%; background:var(--good-soft); color:var(--good); display:grid; place-items:center; }
.stopline { text-align:center; padding:0 18px calc(8px + env(safe-area-inset-bottom,0px)); background:var(--bg); font-size:13px; color:var(--muted,#6b6b6b); }
.stopline .link { padding:2px 8px; }
.foot { padding:12px 18px calc(14px + env(safe-area-inset-bottom,0px)); border-top:1px solid var(--line); display:flex; gap:10px; background:var(--bg); }
.foot button, .foot a { flex:1; display:block; text-align:center; text-decoration:none; border-radius:12px; padding:13px; min-height:48px; font-weight:500; font-size:15px; cursor:pointer; border:1px solid var(--line-strong); background:var(--bg); color:var(--ink); }
.foot .go { background:var(--accent); color:#fff; border-color:var(--accent); flex:2.2; }
.foot button:disabled { opacity:.45; cursor:not-allowed; }
.center { text-align:center; padding:48px 18px; display:grid; gap:12px; justify-items:center; }
.up.need { border-color:#E2BC85; background:#FFFBF4; }
.up-acts { display:grid; gap:6px; justify-items:stretch; }
.up-acts .addb { justify-content:center; }
.addb.draw { background:var(--accent); border-color:var(--accent); color:#fff; }
.thumb { position:relative; width:58px; height:58px; border-radius:8px; overflow:hidden; border:1px solid var(--line); background:var(--panel); display:grid; place-items:center; font-size:10.5px; color:var(--muted); padding:0; }
.thumb img { width:100%; height:100%; object-fit:cover; display:block; border:0; border-radius:0; }
.thumb .cover { position:absolute; inset:0; display:grid; place-items:center; background:rgba(11,15,20,.42); }
.thumb.fail .cover { background:rgba(180,72,60,.85); color:#fff; font-size:11px; font-weight:500; }
.tw { position:relative; display:inline-block; }
.tx { position:absolute; top:-7px; right:-7px; z-index:1; width:24px; height:24px; border-radius:50%; border:1px solid var(--line-strong); background:var(--bg); color:var(--ink); font-size:14px; line-height:1; cursor:pointer; padding:0; box-shadow:0 1px 4px rgba(11,15,20,.18); }
/* The sheet that takes photos: one tap for the camera, and a way to take another straight after. */
.add-body { display:grid; gap:12px; }
.add-body .help { margin:0; }
.add-body .thumbs { padding-top:4px; }
.add-state { margin:0; font-size:13.5px; color:var(--muted); display:flex; align-items:center; min-height:20px; }
.add-state.bad { color:var(--rec); }
.add-btns { display:grid; gap:10px; }
.add-btns button { min-height:50px; border-radius:12px; font-weight:500; font-size:15px; cursor:pointer; border:1px solid var(--line-strong); background:var(--bg); color:var(--ink); }
.add-btns button.go { border-color:var(--accent); background:var(--accent); color:#fff; }
/* On a computer: a file can be dragged onto its row, or onto the sheet. */
.drop-hint { margin:0; padding:14px; border:1.5px dashed var(--line-strong); border-radius:12px; text-align:center; font-size:13.5px; color:var(--muted); }
.dragging { outline:2px dashed var(--accent); outline-offset:-2px; background:var(--accent-soft); }
.spin { width:22px; height:22px; border-radius:50%; border:2.5px solid rgba(255,255,255,.4); border-top-color:#fff; animation:spin .7s linear infinite; }
.spin.dark { border-color:var(--line-strong); border-top-color:var(--accent); width:14px; height:14px; border-width:2px; display:inline-block; vertical-align:-2px; margin-right:6px; }
.foot .spin { width:15px; height:15px; border-width:2px; display:inline-block; vertical-align:-2px; margin-right:8px; }
@keyframes spin { to { transform:rotate(360deg); } }
.brokerbar { padding:8px 18px; background:var(--accent-soft, #e8f0fb); color:var(--accent-deep); font-size:13px; line-height:1.35; }
.notice { display:flex; gap:10px; align-items:center; justify-content:space-between; padding:8px 18px; background:var(--warn-soft); color:var(--warn); font-size:13px; line-height:1.35; }
.notice button { flex:none; border:none; background:none; color:var(--accent-deep); font-weight:500; font-size:13px; cursor:pointer; padding:4px 0 4px 8px; }
.sign-pad { position:relative; height:200px; }
.sign-pad canvas { position:absolute; inset:0; width:100%; height:100%; touch-action:none; background:#fff; border:1px solid var(--line-strong); border-radius:12px; }
.sign-pad .line { position:absolute; left:18px; right:18px; bottom:44px; border-bottom:1px dashed var(--line-strong); pointer-events:none; }
.sign-acts { display:flex; justify-content:flex-end; }
.need-box { border:1px solid #E2BC85; background:#FFFBF4; border-radius:12px; padding:10px 14px; display:grid; gap:4px; font-size:13.5px; color:var(--text); }
.need-box b { color:var(--warn); font-weight:600; }
.need-box ul { margin:0; padding:0; list-style:none; display:grid; }
/* The user (9 Nov 2026): each line on the list takes the client straight to it, rather than scrolling back. */
.need-box .jump { display:flex; align-items:center; justify-content:space-between; gap:10px; width:100%; min-height:40px; padding:6px 0; border:none; border-top:1px solid #F1DFC4; background:none; text-align:left; font-size:13.5px; line-height:1.35; color:var(--text); cursor:pointer; }
.need-box li:first-child .jump { border-top:none; }
.need-box .jump svg { flex:none; width:18px; height:18px; color:var(--accent-deep); }
.panel.auto { grid-template-rows:auto auto auto; max-height:88%; }
.terms { display:grid; gap:10px; font-size:14.5px; color:var(--text); line-height:1.45; }
.terms p { margin:0; }
.panel .go { width:100%; min-height:48px; border-radius:12px; border:1px solid var(--accent); background:var(--accent); color:#fff; font-weight:500; font-size:15px; cursor:pointer; }
.wlabels { display:flex; gap:4px; font:500 10.5px/1 var(--mono); letter-spacing:.06em; text-transform:uppercase; color:var(--muted); text-align:center; }
.wlabels span { flex:1; }
.wheels { position:relative; display:flex; gap:4px; height:200px; }
.wband { position:absolute; left:0; right:0; top:80px; height:40px; border-radius:10px; background:var(--accent-soft); pointer-events:none; }
.wheel { position:relative; flex:1; min-width:0; height:200px; overflow-y:scroll; scroll-snap-type:y mandatory; -webkit-overflow-scrolling:touch; scrollbar-width:none; overscroll-behavior:contain; -webkit-mask-image:linear-gradient(transparent,#000 32%,#000 68%,transparent); mask-image:linear-gradient(transparent,#000 32%,#000 68%,transparent); }
.wheel::-webkit-scrollbar { display:none; }
.wpad { height:80px; }
.wi { display:block; width:100%; height:40px; border:0; background:none; padding:0; font-size:19px; color:var(--muted); scroll-snap-align:center; font-variant-numeric:tabular-nums; cursor:pointer; }
.wi.on { color:var(--accent-deep); font-weight:500; }
.wfoot { display:grid; grid-template-columns:1fr 2.2fr; gap:10px; }
.wnote { margin:0; font-size:13.5px; line-height:1.35; color:var(--warn); background:var(--warn-soft); border-radius:8px; padding:8px 10px; text-align:center; }
.panel .go:disabled { opacity:.45; cursor:not-allowed; }
.wfoot button { min-height:48px; border-radius:12px; font-weight:500; font-size:15px; cursor:pointer; border:1px solid var(--line-strong); background:var(--bg); color:var(--ink); }
.wfoot .go { border-color:var(--accent); background:var(--accent); color:#fff; }
.panel.full { height:100%; max-height:100%; border-radius:0; grid-template-rows:auto auto minmax(0,1fr); padding-top:calc(14px + env(safe-area-inset-top,0px)); animation:none; }
.list { overflow-y:auto; -webkit-overflow-scrolling:touch; padding-bottom:45vh; }
.li { display:block; width:100%; text-align:left; min-height:48px; padding:12px 4px; border:0; border-bottom:1px solid var(--line); background:none; font-size:16px; color:var(--ink); cursor:pointer; }
.li.use { color:var(--accent-deep); font-weight:500; }
.draw-area { position:relative; min-height:0; }
.draw-area canvas { position:absolute; inset:0; width:100%; height:100%; touch-action:none; background:#fff; border:1px solid var(--line-strong); border-radius:12px; }
.draw-hint { position:absolute; inset:0; display:grid; place-items:center; padding:24px; text-align:center; color:var(--faint); font-size:14px; pointer-events:none; }
.panel.drawing { grid-template-rows:auto minmax(0,1fr) auto; }
.draw-foot { display:grid; grid-template-columns:1fr 1fr 2fr; gap:8px; }
.draw-foot button { min-height:46px; border-radius:12px; font-weight:500; font-size:14px; cursor:pointer; border:1px solid var(--line-strong); background:var(--bg); color:var(--ink); }
.draw-foot .go { border-color:var(--accent); background:var(--accent); color:#fff; }
.draw-foot button:disabled { opacity:.45; }
textarea.live { background:var(--accent-soft); }
.sk { height:14px; border-radius:6px; background:linear-gradient(90deg,var(--panel),#E9ECEF,var(--panel)); background-size:200% 100%; animation:shim 1.1s linear infinite; }
.sk.tall { height:44px; border-radius:10px; }
@keyframes shim { from { background-position:200% 0; } to { background-position:-200% 0; } }
@media (prefers-reduced-motion:reduce) { * { animation:none !important; transition:none !important; } }
`;

// The font never holds up the first paint: the page shows in the phone's own font until it's in.
const FONTS = '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" media="print" onload="this.media=\'all\'" href="https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap">';
export const HEAD = (title: string) => `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content"><meta name="robots" content="noindex"><meta name="theme-color" content="${TTT_BLUE}">
<title>${esc(title)}</title>${FONTS}<style>${STYLE}</style>
</head>`;
export const BRAND = (right = 'Claims') => `<div class="brand"><img src="${TTT_LOGO}" alt="TTT Financial Group"><span id="brandTitle">${esc(right)}</span></div>`;

/** The page's script. Plain ES5-style, so an older phone's browser runs it; no client data is in it. */
const SCRIPT = String.raw`
(function () {
  var base = location.pathname.replace(/\/$/, '');
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var UPLOAD_MAX = ${UPLOAD_MAX_BYTES};
  ${PHOTO_JS}
  var ICON_OK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  var ICON_CAM = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
  var ICON_MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  var ICON_STOP = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var THIS_YEAR = new Date().getFullYear();

  var V = null, A = {}, NK = {}, here = null, draft = {}, errors = {}, checked = {}, busy = false, extra = 0;
  // The user (24 Nov 2026, code review): what the server last said the claim holds, without this page's saves still on their
  // way (A and NK have those on top). "seen" is read from here: a save not sent yet is this page's, never the other person's.
  var SA = {}, SNK = {};
  /** The claim is in. "Claim submitted" is the last thing on the page: nothing draws a step over it again. */
  var finished = false;
  /** Which "Other" box is open, which "Earlier" date picker is open. */
  var otherOpen = {}, earlierOpen = {}, FIELD = {}, PRE = {}, editing = {}, lastTenth = {};
  /** What's on the page now, whether more of this step comes after it, and the height a step has to fit in. */
  var page = [], morePages = false, pageH = 0;

  function api(path, opts) {
    return fetch(base + path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (b) {
        if (r.status === 410 || r.status === 404) { location.reload(); throw new Error('gone'); }
        if (!r.ok) { var e = new Error(b.message || 'failed'); e.body = b; e.status = r.status; throw e; }
        return b;
      });
    });
  }
  function post(path, body) { return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); }

  function same(a, b) { return String(a).trim().toLowerCase() === String(b).trim().toLowerCase(); }
  function sameStrict(a, b) { return typeof a === typeof b ? (typeof a === 'string' ? same(a, b) : a === b) : false; }
  // A value from the client's last claim counts until they change it, so the question after it shows straight away.
  function value(key) { return key in draft ? draft[key] : A[key] !== undefined ? A[key] : NK[key] ? undefined : PRE[key]; }
  function filled(v) { return v !== undefined && v !== null && v !== ''; }
  function stolen() {
    var p = V && V.policeIf || [];
    for (var i = 0; i < p.length; i++) {
      var v = value(p[i].key);
      if (filled(v)) for (var j = 0; j < p[i].oneOf.length; j++) if (sameStrict(v, p[i].oneOf[j])) return true;
    }
    return false;
  }
  function holds(c) {
    var v = value(c.key);
    // A case number says the police were involved, before anyone asks. So does "stolen" (policeIf): a theft needs the case.
    if (c.key === 'saps' && (filled(value('sapsCaseNumber')) || stolen())) v = true;
    var hit = false;
    if (filled(v)) for (var i = 0; i < c.oneOf.length; i++) if (sameStrict(v, c.oneOf[i])) hit = true;
    // "not": shows unless the answer is one of them, so a question nobody has answered yet doesn't hide it.
    return c.not ? !hit : hit;
  }
  function shows(f) {
    for (var i = 0; i < f.when.length; i++) if (!holds(f.when[i])) return false;
    return true;
  }
  function promptOf(f) {
    if (f.variants) for (var i = 0; i < f.variants.length; i++) if (holds(f.variants[i].when)) return f.variants[i].prompt;
    return f.prompt;
  }
  function visibleScreens() {
    var out = [];
    V.screens.forEach(function (s, i) { if (s.fields.some(function (f) { return shows(f) && !f.hidden; })) out.push(i); });
    return out;
  }
  function route() {
    // The user (18 Nov 2026): the missing-items form (V.topUp): its questions, then the files, and Send. Nothing to check
    // or sign: the claim is signed already.
    if (V.topUp) {
      var only = [];
      visibleScreens().forEach(function (i) { only.push({ id: 'screen', i: i }); });
      only.push({ id: 'photos' });
      return only;
    }
    var steps = [{ id: 'details' }];
    visibleScreens().forEach(function (i) { steps.push({ id: 'screen', i: i }); });
    steps.push({ id: 'photos' }, { id: 'review' });
    // The user (9 Nov 2026): the client signs here, so the form is done in one go.
    if (V.sign) steps.push({ id: 'sign' });
    return steps;
  }
  function sameStep(a, b) { return !!a && !!b && a.id === b.id && a.i === b.i; }
  function stepIndex(steps) {
    for (var i = 0; i < steps.length; i++) if (sameStep(steps[i], here)) return i;
    return 0;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function isoOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function daysAgo(n) { var d = new Date(); d.setDate(d.getDate() - n); return isoOf(d); }

  // ---- one question ------------------------------------------------------------------------------------------------
  function q(key) { return esc(key); }
  function optBtn(attrs, label, on) { return '<button type="button" class="opt" ' + attrs + ' aria-pressed="' + !!on + '">' + esc(label) + '</button>'; }
  function box(f, v, o) {
    o = o || {};
    var val = v === undefined || v === null ? '' : v;
    var ph = o.placeholder ? ' placeholder="' + esc(o.placeholder) + '"' : '';
    var attr = o.attr || ('data-bind="' + q(f.key) + '"');
    return '<input class="inp" type="' + (f.keyboard || 'text') + '" autocomplete="off" id="f-' + q(f.key) + '"' + (o.mode ? ' inputmode="' + o.mode + '"' : '') + ' ' + attr + ph + ' value="' + esc(val) + '">';
  }
  function micHtml(key) {
    if (!canRecord) return '';
    var on = recKey === key;
    return '<button type="button" class="mic' + (on ? ' rec' : '') + '" data-mic="' + q(key) + '" aria-label="' + (on ? 'Stop recording' : 'Record your answer') + '" title="Record your answer">' + (on ? ICON_STOP : ICON_MIC) + '</button>';
  }
  function longBox(key, v, attr, placeholder) {
    var ta = '<textarea class="inp" id="f-' + q(key) + '" ' + attr + (placeholder ? ' placeholder="' + esc(placeholder) + '"' : '') + '>' + esc(v == null ? '' : v) + '</textarea>';
    return canRecord ? '<div class="say">' + ta + micHtml(key) + '</div><div class="micnote" id="note-' + q(key) + '" hidden></div>' : ta;
  }
  function range(from, to) { var out = []; for (var i = from; from <= to ? i <= to : i >= to; i += from <= to ? 1 : -1) out.push(i); return out; }
  function tile(key, label, text, attrs) {
    return '<button type="button" class="tile' + (text ? ' on' : '') + '" ' + attrs + '><small>' + esc(label) + '</small><b>' + esc(text || 'Select') + '</b></button>';
  }
  function whenText(c, v) {
    if (!filled(v)) return '';
    if (c.kind === 'year' || c.kind === 'time') return String(v);
    var s = String(v), m = MONTHS[Number(s.slice(5, 7)) - 1];
    if (!m) return s;
    return (s.length >= 10 ? Number(s.slice(8, 10)) + ' ' : '') + m + ' ' + s.slice(0, 4) + (s.length > 10 ? ', ' + s.slice(11, 16) : '');
  }
  function whenLabel(c) { return c.kind === 'time' ? 'Time' : c.kind === 'datetime' ? 'Date and time' : c.kind === 'year' ? 'Year' : c.month ? 'Month' : 'Date'; }
  function whenTile(key, c, v) { return '<div class="tiles t1">' + tile(key, whenLabel(c), whenText(c, v), 'data-wheel="' + q(key) + '"') + '</div>'; }

  // ---- picking a date or a time: wheels to spin, one sheet for the lot ------------------------------------------------
  var ROW = 40, wheel = null, wheelTimer = null;
  function wheelCols(c) {
    if (c.kind === 'time') return ['h', 'i'];
    // The user (9 Nov 2026): a year wheel of its own, so the year is never guessed (a guess rolled a future day back a year).
    if (c.kind === 'datetime') return ['m', 'd', 'y', 'h', 'i'];
    if (c.kind === 'year') return ['y'];
    return c.month ? ['m', 'y'] : ['m', 'd', 'y'];
  }
  var WLABEL = { m: 'Month', d: 'Day', y: 'Year', h: 'Hour', i: 'Minute' };
  function daysIn(v) { return new Date(Number(v.y) || THIS_YEAR, Number(v.m) || 1, 0).getDate(); }
  function wheelOptions(col) {
    var c = wheel.c;
    if (col === 'm') return MONTHS.map(function (m, i) { return [pad(i + 1), m]; });
    if (col === 'd') return range(1, daysIn(wheel.vals)).map(function (x) { return [pad(x), String(x)]; });
    if (col === 'h') return range(0, 23).map(function (x) { return [pad(x), pad(x)]; });
    if (col === 'i') return range(0, 11).map(function (x) { return [pad(x * 5), pad(x * 5)]; });
    var years = c.kind === 'year' ? range(THIS_YEAR - 45, THIS_YEAR + 1) : c.recent ? range(THIS_YEAR - 2, THIS_YEAR)
      : c.kind === 'datetime' ? range(THIS_YEAR - 5, THIS_YEAR) : range(THIS_YEAR - 60, THIS_YEAR);
    return years.map(function (y) { return [String(y), String(y)]; });
  }
  /** What the wheels open on: the answer so far, else now. */
  function wheelStart(c, v) {
    var now = new Date(), s = filled(v) ? String(v) : '';
    var at = { y: String(now.getFullYear()), m: pad(now.getMonth() + 1), d: pad(now.getDate()), h: pad(now.getHours()), i: pad(Math.floor(now.getMinutes() / 5) * 5) };
    if (!s) return at;
    if (c.kind === 'year') { at.y = s; return at; }
    if (c.kind === 'time') { at.h = s.slice(0, 2); at.i = pad(Math.round(Number(s.slice(3, 5)) / 5) * 5 % 60); return at; }
    at.y = s.slice(0, 4); at.m = s.slice(5, 7);
    if (s.length >= 10) at.d = s.slice(8, 10);
    if (s.length > 10) { at.h = s.slice(11, 13); at.i = pad(Math.round(Number(s.slice(14, 16)) / 5) * 5 % 60); }
    return at;
  }
  function colHtml(col) {
    return '<div class="wpad"></div>' + wheelOptions(col).map(function (o, i) { return '<button type="button" class="wi" data-wi="' + i + '" tabindex="-1">' + esc(o[1]) + '</button>'; }).join('') + '<div class="wpad"></div>';
  }
  function colEl(col) { return document.querySelector('[data-col="' + col + '"]'); }
  function colIndex(el) { return Math.max(0, Math.round(el.scrollTop / ROW)); }
  function markCol(el) {
    var at = colIndex(el), rows = el.querySelectorAll('.wi');
    for (var i = 0; i < rows.length; i++) rows[i].className = i === at ? 'wi on' : 'wi';
  }
  function placeCol(col) {
    var el = colEl(col), opts = wheelOptions(col), at = 0;
    opts.forEach(function (o, i) { if (o[0] === wheel.vals[col]) at = i; });
    el.scrollTop = at * ROW;
    markCol(el);
  }
  function readWheels() {
    wheel.cols.forEach(function (col) {
      var el = colEl(col), opts = wheelOptions(col);
      wheel.vals[col] = opts[Math.min(opts.length - 1, colIndex(el))][0];
    });
  }
  /** A month with fewer days: the day wheel follows, and the day comes back to the end of the month. */
  function settleDays() {
    readWheels();
    var el = colEl('d');
    if (!el) return;
    var days = daysIn(wheel.vals);
    if (el.querySelectorAll('.wi').length === days) return;
    if (Number(wheel.vals.d) > days) wheel.vals.d = pad(days);
    el.innerHTML = colHtml('d');
    placeCol('d');
  }
  function openWheel(key) {
    var c = FIELD[key].control;
    wheel = { key: key, c: c, cols: wheelCols(c), vals: wheelStart(c, value(key)) };
    $('wheelTitle').textContent = promptOf(FIELD[key]);
    $('wheelLabels').innerHTML = wheel.cols.map(function (col) { return '<span>' + WLABEL[col] + '</span>'; }).join('');
    $('wheels').innerHTML = '<div class="wband"></div>' + wheel.cols.map(function (col) { return '<div class="wheel" data-col="' + col + '">' + colHtml(col) + '</div>'; }).join('');
    $('wheelSheet').hidden = false;
    wheel.cols.forEach(placeCol);
    noteFuture();
    wheel.cols.forEach(function (col) {
      colEl(col).addEventListener('scroll', function () {
        markCol(this);
        clearTimeout(wheelTimer);
        wheelTimer = setTimeout(function () { if (wheel) { settleDays(); noteFuture(); } }, 120);
      });
    });
  }
  /**
   * The user (9 Nov 2026): what happened can't be still to come. A date and time, or a recent date, that's after now can't
   * be chosen: Done waits, and a note says why, until the wheels say a moment that has passed.
   */
  function wheelFuture() {
    var c = wheel.c, v = wheel.vals;
    if (c.kind === 'datetime') return new Date(Number(v.y), Number(v.m) - 1, Number(v.d), Number(v.h), Number(v.i)) > new Date();
    if (c.kind === 'date' && c.recent && !c.month) return v.y + '-' + v.m + '-' + v.d > daysAgo(0);
    return false;
  }
  function noteFuture() {
    readWheels();
    var future = wheelFuture();
    $('wheelNote').hidden = !future;
    $('wheelNote').textContent = wheel.c.kind === 'datetime' ? "That's still to come. Pick a date and time that has passed." : "That's still to come. Pick a date that has passed.";
    document.querySelector('[data-wheel-done]').disabled = future;
  }
  function closeWheel() { wheel = null; $('wheelSheet').hidden = true; render(); }
  /** What the wheels say, as the question saves it. The year of a date and time: the last time that day has come round. */
  function wheelValue() {
    var c = wheel.c, v = wheel.vals;
    if (c.kind === 'time') return v.h + ':' + v.i;
    if (c.kind === 'year') return Number(v.y);
    if (c.month) return v.y + '-' + v.m;
    if (c.kind === 'datetime') return v.y + '-' + v.m + '-' + v.d + ' ' + v.h + ':' + v.i;
    return v.y + '-' + v.m + '-' + v.d;
  }
  // ---- a list of known names: a dropdown to type into ------------------------------------------------------------------
  var listSheet = null;
  function comboMatches(c, typed) {
    var t = typed.toLowerCase();
    if (!t) return c.options;
    var starts = [], inside = [];
    c.options.forEach(function (o) { var at = o.toLowerCase().indexOf(t); if (at === 0) starts.push(o); else if (at > 0) inside.push(o); });
    return starts.concat(inside);
  }
  function drawCombo() {
    var c = FIELD[listSheet].control, typed = $('comboInput').value.trim(), list = comboMatches(c, typed), exact = list.some(function (o) { return same(o, typed); });
    var html = list.map(function (o) { return '<button type="button" class="li" data-co="' + esc(o) + '">' + esc(o) + '</button>'; }).join('');
    if (typed && c.free && !exact) html += '<button type="button" class="li use" data-co="' + esc(typed) + '">Use "' + esc(typed) + '"</button>';
    $('comboList').innerHTML = html;
    $('comboList').scrollTop = 0;
  }
  function openCombo(key) {
    listSheet = key;
    $('comboTitle').textContent = promptOf(FIELD[key]);
    $('comboInput').value = '';
    $('comboInput').placeholder = FIELD[key].control.placeholder || 'Start typing';
    drawCombo();
    $('comboSheet').hidden = false;
    $('comboInput').focus();
  }
  function closeCombo() { listSheet = null; $('comboInput').blur(); $('comboSheet').hidden = true; render(); }
  function pickCombo(name) {
    var k = listSheet, c = FIELD[k].control, rest = (c.noDetail || []).some(function (n) { return same(n, name); }) ? '' : detailOf(c, value(k));
    draft[k] = name + (rest ? c.detail.joiner + rest : '');
    delete errors[k];
    closeCombo();
  }
  // ---- a long list of sentences: one to pick, on a sheet ----------------------------------------------------------------
  var picking = null;
  function openSheet(key) {
    picking = key;
    $('sheetTitle').textContent = 'Choose one';
    var cur = filled(value(key)) ? String(value(key)) : '', grid = $('sheetGrid');
    grid.className = 'grid g1';
    grid.innerHTML = FIELD[key].control.options.map(function (o) {
      return '<button type="button" class="cell' + (o === cur ? ' on' : '') + '" data-cell="' + esc(o) + '">' + esc(o) + '</button>';
    }).join('');
    $('sheet').hidden = false;
    grid.scrollTop = 0;
  }
  function closeSheet() { picking = null; $('sheet').hidden = true; render(); }
  function fmtNumber(n) { return Number(n).toLocaleString('en-ZA'); }
  function sliderShown(c, v) { return filled(v) ? fmtNumber(v) + ' ' + c.unit : 'Not set'; }
  function sliderFill(c, v) { return (filled(v) ? Math.max(0, Math.min(100, (Number(v) - c.min) / Math.max(1, c.max - c.min) * 100)) : 0) + '%'; }
  function stepCount(f, c) {
    // A count with no yes/no in front of it (the items claimed for) starts at its minimum.
    if (!c.min && value(f.key) !== true) return 0;
    var n = 1;
    while (value(c.group + '.more.' + n) === true) n++;
    return n;
  }
  function stepMax(c) { var n = 1; V.screens.forEach(function (s) { s.fields.forEach(function (x) { if (x.key.indexOf(c.group + '.more.') === 0) n++; }); }); return n; }
  /** Splits "Land Rover Defender" at the option it starts with, so a name with a space in it stays whole. */
  function pillBase(c, v) {
    var s = filled(v) ? String(v) : '';
    if (!c.detail) return s;
    var hit = null;
    (c.options || []).forEach(function (o) { if ((same(s, o) || s.toLowerCase().indexOf(o.toLowerCase() + c.detail.joiner.toLowerCase()) === 0) && (hit === null || o.length > hit.length)) hit = o; });
    return hit !== null ? s.slice(0, hit.length) : s.split(c.detail.joiner)[0];
  }
  function detailOf(c, v) {
    if (!c.detail || !filled(v)) return '';
    return String(v).slice(pillBase(c, v).length + c.detail.joiner.length);
  }
  function isOption(c, s) { return (c.options || []).some(function (o) { return same(o, s); }); }
  /** A multi's or the car's value, split: the options tapped, and the rest in the client's own words. */
  function partsOf(c, v) {
    var picked = filled(v) ? String(v).split(', ') : [];
    return {
      known: picked.filter(function (p) { return isOption(c, p); }),
      none: !!c.none && picked.some(function (p) { return same(p, c.none); }),
      more: picked.filter(function (p) { return !isOption(c, p) && !(c.none && same(p, c.none)); }).join(', '),
    };
  }
  /** The words typed or recorded in a multi's or the car's own box, kept after what's tapped. */
  function setMother(key, text) {
    var c = FIELD[key].control, cur = partsOf(c, value(key)).known;
    if (String(text || '').trim()) cur = cur.concat(String(text).trim());
    draft[key] = cur.join(', ');
  }

  // ---- the car, from above: each part a shape to tap. Front at the top, so the car's left is on the left. ----------
  var CAR_SHAPES = [
    ['Front bumper', 'M34 30 Q100 6 166 30 L166 44 L34 44 Z', ''],
    ['Headlights', 'M38 48 L66 48 L60 64 L38 62 Z M162 48 L134 48 L140 64 L162 62 Z', 'lamp'],
    ['Bonnet', 'M70 48 L130 48 L152 72 L154 138 L46 138 L48 72 Z', ''],
    ['Left side', 'M24 66 Q24 56 34 56 L40 56 L40 322 L34 322 Q24 322 24 312 Z', ''],
    ['Right side', 'M176 66 Q176 56 166 56 L160 56 L160 322 L166 322 Q176 322 176 312 Z', ''],
    ['Windscreen', 'M46 142 L154 142 L142 180 L58 180 Z', 'glass'],
    ['Roof', 'M58 184 L142 184 L142 246 L58 246 Z', ''],
    ['Rear window', 'M58 250 L142 250 L154 276 L46 276 Z', 'glass'],
    ['Boot', 'M46 280 L154 280 L152 318 L134 334 L66 334 L48 318 Z', ''],
    ['Tail lights', 'M38 324 L58 334 L58 346 L38 344 Z M162 324 L142 334 L142 346 L162 344 Z', 'lamp'],
    ['Rear bumper', 'M34 350 L166 350 L166 362 Q100 384 34 362 Z', ''],
  ];
  var CAR_TEXT = { Bonnet: [100, 98], Windscreen: [100, 161], Roof: [100, 215], 'Rear window': [100, 263], Boot: [100, 305] };
  function carHtml(f, c, v) {
    var k = f.key, p = partsOf(c, v), on = otherOpen[k] || !!p.more;
    var picked = function (name) { return p.known.some(function (x) { return same(x, name); }); };
    var shapes = CAR_SHAPES.map(function (s) {
      var lit = picked(s[0]);
      return '<path class="pt' + (s[2] ? ' ' + s[2] : '') + (lit ? ' on' : '') + '" d="' + s[1] + '" data-part="' + esc(s[0]) + '" data-car="' + q(k) + '" role="button" tabindex="0" aria-pressed="' + lit + '" aria-label="' + esc(s[0]) + '"><title>' + esc(s[0]) + '</title></path>';
    }).join('');
    var words = Object.keys(CAR_TEXT).map(function (n) { return '<text x="' + CAR_TEXT[n][0] + '" y="' + CAR_TEXT[n][1] + '"' + (picked(n) ? ' class="on"' : '') + '>' + esc(n) + '</text>'; }).join('');
    var tyres = '<rect class="tyre" x="14" y="80" width="10" height="40" rx="4"/><rect class="tyre" x="176" y="80" width="10" height="40" rx="4"/><rect class="tyre" x="14" y="262" width="10" height="40" rx="4"/><rect class="tyre" x="176" y="262" width="10" height="40" rx="4"/>';
    var list = p.none ? '<span class="help">' + esc(c.none) + '</span>' : p.known.length
      ? p.known.map(function (x) { return '<button type="button" class="chip" data-part="' + esc(x) + '" data-car="' + q(k) + '" aria-label="Remove ' + esc(x) + '">' + esc(x) + '<i aria-hidden="true">×</i></button>'; }).join('')
      : '<span class="help">Nothing picked yet</span>';
    return '<div class="car"><div class="car-pic"><small>Front</small><svg viewBox="0 0 200 384" role="group" aria-label="The car from above">' + tyres + shapes + words + '</svg><small>Back</small></div>'
      + '<div class="chips" aria-live="polite">' + list + '</div>'
      + '<div class="opts">' + optBtn('data-carnone="' + q(k) + '"', c.none, p.none) + (c.other ? optBtn('data-other="' + q(k) + '" data-multi="1"', 'Something else', on) : '') + '</div>'
      + (on ? '<input class="inp" autocomplete="off" id="f-' + q(k) + '" data-mother="' + q(k) + '" placeholder="What else is damaged?" value="' + esc(p.more) + '">' : '')
      + '</div>';
  }

  function controlHtml(f) {
    var c = f.control, v = value(f.key), k = f.key;
    switch (c.kind) {
      case 'yes-no':
        return '<div class="opts">' + optBtn('data-k="' + q(k) + '" data-b="true"', 'Yes', v === true) + optBtn('data-k="' + q(k) + '" data-b="false"', 'No', v === false) + '</div>';
      case 'pills': {
        // Long sentences don't fit as pills on one screen: they're a list to pick from, on the sheet.
        if (c.options.join('').length > 200 || c.options.some(function (o) { return o.length > 42; })) {
          return '<div class="tiles t1">' + tile(k, 'Choose one', filled(v) ? String(v) : '', 'data-pick="' + q(k) + '"') + '</div>';
        }
        var b = pillBase(c, v), other = otherOpen[k] || (filled(b) && !isOption(c, b));
        var html = '<div class="opts' + (c.options.length > 6 ? ' tight' : '') + '">' + c.options.map(function (o) { return optBtn('data-k="' + q(k) + '" data-v="' + esc(o) + '"', o, !other && same(b, o)); }).join('')
          + (c.other ? optBtn('data-other="' + q(k) + '"', 'Other', other) : '') + '</div>';
        if (other) html += box(f, filled(v) ? String(v) : '', { placeholder: 'Please tell us' });
        else if (c.detail && filled(b)) {
          var rest = detailOf(c, v);
          html += '<input class="inp" autocomplete="off" data-detail="' + q(k) + '" placeholder="' + esc(c.detail.placeholder) + '" value="' + esc(rest) + '">';
        }
        return html;
      }
      case 'combo': {
        var base = pillBase(c, v), then2 = c.detail && filled(base) && !(c.noDetail || []).some(function (n) { return same(n, base); }) ? '<input class="inp" autocomplete="off" data-detail="' + q(k) + '" placeholder="' + esc(c.detail.placeholder) + '" value="' + esc(detailOf(c, v)) + '">' : '';
        return '<div class="tiles t1">' + tile(k, 'Tap to choose or type', base, 'data-combo="' + q(k) + '"') + '</div>' + then2;
      }
      case 'multi': {
        var mp = partsOf(c, v), known = mp.known, more = mp.more;
        var on = otherOpen[k] || !!more;
        var taps = '<div class="opts' + (c.options.length > 6 ? ' tight' : '') + '">' + c.options.map(function (o) { return optBtn('data-m="' + q(k) + '" data-v="' + esc(o) + '"', o, known.some(function (p) { return same(p, o); })); }).join('')
          + (c.other ? optBtn('data-other="' + q(k) + '" data-multi="1"', 'Other', on) : '') + '</div>';
        // Their own words, typed or recorded, under the taps: always open.
        if (c.say) return taps + longBox(k, more, 'data-mother="' + q(k) + '"', c.say);
        return taps + (on ? '<input class="inp" autocomplete="off" data-mother="' + q(k) + '" placeholder="Please tell us" value="' + esc(more) + '">' : '');
      }
      case 'car': return carHtml(f, c, v);
      case 'yes-text': {
        var no = c.no || 'No', isNo = filled(v) && same(v, no), isYes = filled(v) && !isNo, text = isYes && !same(v, 'Yes') ? v : '';
        var then = '';
        if (isYes) then = c.long ? longBox(k, text, 'data-yt="' + q(k) + '"', c.then) : '<input class="inp" autocomplete="off" id="f-' + q(k) + '" data-yt="' + q(k) + '" placeholder="' + esc(c.then) + '" value="' + esc(text) + '">';
        return '<div class="opts">' + optBtn('data-ytb="' + q(k) + '" data-v="yes"', 'Yes', isYes) + optBtn('data-ytb="' + q(k) + '" data-v="no"', 'No', isNo) + '</div>' + then;
      }
      case 'slider':
        return '<div class="range"><div class="rv">' + (c.bare ? '<span class="ql">' + esc(promptOf(f)) + '</span>' : '<label class="ql" for="f-' + q(k) + '">' + esc(promptOf(f)) + '</label>')
          + '<b id="rv-' + q(k) + '"' + (filled(v) ? '' : ' class="unset"') + '>' + esc(sliderShown(c, v)) + '</b></div>'
          + '<input type="range" id="f-' + q(k) + '" data-range="' + q(k) + '" min="' + c.min + '" max="' + c.max + '" step="' + c.step + '" value="' + (filled(v) ? Number(v) : c.min) + '" style="--fill:' + sliderFill(c, v) + '">'
          + '<div class="ends" aria-hidden="true"><span>' + fmtNumber(c.min) + '</span><span>' + fmtNumber(c.max) + ' ' + esc(c.unit) + '</span></div></div>';
      case 'date': {
        if (!c.recent) return whenTile(k, c, v);
        var today = daysAgo(0), yest = daysAgo(1), early = earlierOpen[k] || (filled(v) && v !== today && v !== yest);
        return '<div class="opts">' + optBtn('data-day="' + q(k) + '" data-v="' + today + '"', 'Today', !early && v === today) + optBtn('data-day="' + q(k) + '" data-v="' + yest + '"', 'Yesterday', !early && v === yest)
          + optBtn('data-day="' + q(k) + '" data-v="earlier"', 'Earlier', early) + '</div>' + (early ? whenTile(k, c, v) : '');
      }
      case 'time': case 'datetime': case 'year': return whenTile(k, c, v);
      case 'stepper': {
        var n = stepCount(f, c);
        return '<div class="step-n"><button type="button" data-step="' + q(k) + '" data-d="-1" aria-label="Fewer">−</button><b>' + n + '</b><button type="button" data-step="' + q(k) + '" data-d="1" aria-label="More">+</button><span class="help">' + esc(n === 0 ? c.none : n === 1 ? c.one : c.many) + '</span></div>';
      }
      case 'amount':
        return '<div class="amt"><span>R</span>' + box(f, v, { mode: 'numeric', placeholder: c.placeholder }) + '</div>';
      case 'number': return box(f, v, { mode: 'decimal', placeholder: f.hint });
      case 'long': return longBox(k, v, 'data-bind="' + q(k) + '"');
      default: return box(f, v, { placeholder: c.placeholder || f.hint });
    }
  }
  function labelHtml(f) {
    var c = f.control;
    if (c.bare || c.kind === 'slider') return '';
    var text = c.kind === 'stepper' ? c.label : promptOf(f);
    var tappable = ['yes-no', 'pills', 'combo', 'multi', 'car', 'yes-text', 'date', 'time', 'datetime', 'year', 'stepper'].indexOf(c.kind) >= 0;
    // The user (16 Nov 2026): no "Required" pill on a field: nothing on the form holds up signing.
    return tappable ? '<div class="ql">' + esc(text) + '</div>' : '<label class="ql" for="f-' + q(f.key) + '">' + esc(text) + '</label>';
  }
  function fieldHtml(f) {
    var note = f.note ? '<p class="qn">' + esc(f.note) + '</p>' : '';
    return '<div class="q" data-q="' + q(f.key) + '">' + labelHtml(f) + note + controlHtml(f) + (errors[f.key] ? '<div class="err" role="alert">' + esc(errors[f.key]) + '</div>' : '') + '</div>';
  }
  // ---- a step shows what fits ---------------------------------------------------------------------------------------
  function err(k) { return errors[k] ? '<div class="err" role="alert">' + esc(errors[k]) + '</div>' : ''; }
  /** What can't be split across steps: one question, or two half-width boxes that share a row. */
  function blocksOf(fields) {
    var out = [];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i], g = fields[i + 1];
      var people = f.control.kind === 'stepper' || !!f.counted;
      if (f.control.half && g && g.control.half && f.entry === g.entry) { out.push({ key: f.key, fields: [f, g], entry: f.entry || null, people: people }); i++; }
      else out.push({ key: f.key, fields: [f], entry: f.entry || null, people: people });
    }
    return out;
  }
  function visibleBlocks(step) {
    if (step.id === 'photos') {
      return V.evidence.filter(shows).map(function (e) { return { key: e.key, ev: e }; })
        .concat([{ key: '__other', ev: { key: '', prompt: 'Anything else that may help', help: V.otherHelp, kind: 'photo', count: extra, required: false } }]);
    }
    return blocksOf(V.screens[step.i].fields.filter(function (f) { return shows(f) && !f.hidden; }));
  }
  function blockHtml(b) {
    if (b.fields.length === 1) return fieldHtml(b.fields[0]);
    return '<div class="q" data-q="' + q(b.key) + '">' + labelHtml(b.fields[0]) + '<div class="row2">' + controlHtml(b.fields[0]) + controlHtml(b.fields[1]) + '</div>' + err(b.fields[0].key) + err(b.fields[1].key) + '</div>';
  }
  function stepHtml(step, blocks) {
    if (step.id === 'photos') {
      return '<div class="ups">' + blocks.map(function (b) { return upHtml(b.ev); }).join('') + '</div>' + err('photos');
    }
    var s = V.screens[step.i], html = s.help ? '<p class="help">' + esc(s.help) + '</p>' : '', entry = null, run = '';
    function flush() {
      if (!run) return;
      html += entry ? '<div class="sub"><div class="sh">' + esc(entry) + '</div>' + run + '</div>' : run;
      run = '';
    }
    blocks.forEach(function (b) {
      if (b.entry !== entry) { flush(); entry = b.entry; }
      run += blockHtml(b);
    });
    flush();
    return html;
  }
  function typing() { var a = document.activeElement; return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName); }
  function overflows(body) { return body.scrollHeight > pageH + 1; }
  /**
   * Puts as many of the blocks on the page as fit, and says how many. One that can't fit alone still shows, and scrolls.
   * A count of people and their cards stay together on a step of their own: it may scroll, however many there are.
   */
  function fit(step, blocks) {
    var body = $('body'), run = 0;
    while (run < blocks.length && blocks[run].people) run++;
    if (run) { body.innerHTML = stepHtml(step, blocks.slice(0, run)); return run; }
    var cut = 0;
    while (cut < blocks.length && !blocks[cut].people) cut++;
    blocks = blocks.slice(0, cut);
    var n = blocks.length;
    body.innerHTML = stepHtml(step, blocks);
    if (!overflows(body)) return n;
    var limit = body.getBoundingClientRect().top + pageH, els = body.querySelectorAll('[data-q]');
    for (var i = 0; i < els.length; i++) if (els[i].getBoundingClientRect().bottom > limit) { n = Math.max(1, i); break; }
    body.innerHTML = stepHtml(step, blocks.slice(0, n));
    while (n > 1 && overflows(body)) { n--; body.innerHTML = stepHtml(step, blocks.slice(0, n)); }
    return n;
  }
  /** Where each page of a step starts, up to (not including) the page that starts at stopKey. */
  function pageStarts(step, stopKey) {
    var all = visibleBlocks(step), starts = [], start = 0, stop = -1;
    all.forEach(function (b, i) { if (b.key === stopKey) stop = i; });
    while (start < all.length && !(stop >= 0 && start >= stop)) {
      starts.push(all[start].key);
      start += fit(step, all.slice(start));
    }
    return starts;
  }
  function detailsHtml() {
    return '<p class="help">Tap anything that\'s out of date to change it.</p><div class="card">'
      + V.details.map(function (d) {
        var v = d.key in draft ? draft[d.key] : d.value;
        if (!d.editable) return '<div class="kv fixed"><span>' + esc(d.label) + '</span><b>' + esc(v) + '</b></div>';
        if (!editing[d.key]) return '<button type="button" class="kv" data-edit="' + q(d.key) + '"><span>' + esc(d.label) + '</span><b>' + (esc(v) || 'Add') + '</b></button>';
        var type = /cellphone|number$/i.test(d.label) && !/policy/i.test(d.label) ? 'tel' : /email/i.test(d.label) ? 'email' : 'text';
        return '<div class="q" style="padding:10px 0"><label class="ql" for="f-' + q(d.key) + '">' + esc(d.label) + '</label><input class="inp" type="' + type + '" autocomplete="off" id="f-' + q(d.key) + '" data-bind="' + q(d.key) + '" value="' + esc(v) + '">' + err(d.key) + '</div>';
      }).join('') + '</div>';
  }
  /** Being got ready (a photo is made small and upright first) or on its way. */
  function busyUp(u) { return u.state === 'prep' || u.state === 'up'; }
  function thumbHtml(u) {
    var inner = u.url ? '<img src="' + u.url + '" alt="">' : esc((u.name.split('.').pop() || 'file').toUpperCase().slice(0, 5));
    if (busyUp(u)) return '<div class="thumb" role="status" aria-label="Uploading">' + inner + '<div class="cover"><div class="spin"></div></div></div>';
    if (u.state === 'fail') {
      // A file that was too big, or that Tina won't take, can't be tried again: it can only be taken off.
      var again = !u.final && !!u.body;
      return '<div class="tw"><button type="button" class="thumb fail" ' + (again ? 'data-retry="' + u.id + '" aria-label="Try that upload again"' : 'data-drop="' + u.id + '" aria-label="Remove that file"') + '>' + inner + '<div class="cover">' + (again ? 'Retry' : 'Remove') + '</div></button>'
        + (again ? '<button type="button" class="tx" data-drop="' + u.id + '" aria-label="Remove that file">×</button>' : '') + '</div>';
    }
    return '<div class="thumb">' + inner + '</div>';
  }
  function upHtml(e) {
    var key = e.key, count = key ? e.count : extra, id = 'up-' + (key || 'other');
    var mine = uploads.filter(function (u) { return u.key === key; }), going = mine.filter(busyUp).length, failed = mine.filter(function (u) { return u.state === 'fail'; }).length;
    var need = e.required && !count && !going;
    // The user (16 Nov 2026): no "Required" pill, and no badge for a quote (TTT gets those). A file still to come is only said
    // to be needed: it never holds up signing, and the client is reminded.
    var note = going ? '<span class="spin dark"></span>Uploading ' + going + (going === 1 ? ' file…' : ' files…') : failed ? 'A file did not upload. Tap it to try again.' : count ? count + ' added' : need ? 'We need this for your claim. No problem if you don\'t have it now: you can add it later.' : 'Not added yet';
    // The button opens the sheet that takes photos (addSheet). The file inputs are not in the step: a step is drawn again whenever
    // an upload finishes, and a photo that came back from the camera to an input that had been drawn away was lost.
    return '<div class="up' + (need ? ' need' : '') + '" data-q="' + q(id) + '"><div class="ic' + (count ? ' ok' : '') + '">' + (count ? ICON_OK : ICON_CAM) + '</div><div><b>' + esc(e.prompt) + '</b>' + (e.help ? '<span class="eg">' + esc(e.help) + '</span>' : '') + '<small id="st-' + q(id) + '">' + note + '</small></div>'
      + '<div class="up-acts">' + (e.draw ? '<button type="button" class="addb draw" data-draw="' + q(key) + '">Draw</button>' : '') + '<button type="button" class="addb" data-add="' + q(key) + '">' + (e.draw ? 'Photo' : 'Add') + '</button></div>'
      + (mine.length ? '<div class="thumbs">' + mine.map(thumbHtml).join('') + '</div>' : '') + '</div>';
  }
  function shown(f, v) {
    var c = f.control;
    if (v === true) return 'Yes';
    if (v === false) return 'No';
    if (c.kind === 'slider') return fmtNumber(v) + ' ' + c.unit;
    if (c.kind === 'amount') return 'R ' + fmtNumber(v);
    if (c.kind === 'date' || c.kind === 'datetime') {
      var s = String(v), m = MONTHS[Number(s.slice(5, 7)) - 1];
      if (!m) return s;
      return (s.length >= 10 ? Number(s.slice(8, 10)) + ' ' : '') + m + ' ' + s.slice(0, 4) + (s.length > 10 ? ' at ' + s.slice(11, 16) : '');
    }
    return String(v);
  }
  /** The required photos and documents still to add (one being uploaded counts). */
  function missingUploads() {
    return V.evidence.filter(function (e) { return shows(e) && e.required && !e.count && !uploads.some(function (u) { return u.key === e.key && (busyUp(u) || u.state === 'ok'); }); });
  }
  var ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  /** items: { text, jump } where jump is 'f:<question key>' or 'e:<photo or document key>': a tap goes to it. */
  function listBox(title, items, note) {
    return '<div class="need-box"><b>' + esc(title) + '</b><ul>' + items.map(function (m) {
      return '<li><button type="button" class="jump" data-jump="' + q(m.jump) + '"><span>' + esc(m.text) + '</span>' + ARROW + '</button></li>';
    }).join('') + '</ul>' + (note ? '<span>' + esc(note) + '</span>' : '') + '</div>';
  }
  /**
   * The user (9 Nov 2026): from the list on the summary straight to the question or the upload. Continue then reads "Back
   * to summary" and goes back there, so the client doesn't step through the rest of the form to get back.
   */
  var toReview = false;
  function jumpTo(jump) {
    var kind = jump.slice(0, 2), key = jump.slice(2);
    errors = {};
    toReview = true;
    if (kind === 'e:') {
      here = { id: 'photos', anchor: visibleBlocks({ id: 'photos' }).some(function (b) { return b.key === key; }) ? key : null };
      return render();
    }
    goFix(key);
  }
  /** The summary: the one step that may scroll. */
  function reviewHtml() {
    var html = V.broker ? '<p class="help">Tap Change to fix anything. Everything here is saved on the client\'s claim. The client checks it and signs from their own link.</p>'
      : '<p class="help">Tap Change to fix anything. Next, ' + (V.sign ? 'you sign, and your claim is submitted' : V.emailed ? 'we email you your form to sign' : 'Tina sends your form to sign on WhatsApp') + '.</p>';
    // The user (16 Nov 2026): nothing holds up signing or submitting, so what is still blank is only listed, to jump back to. The
    // client is reminded of what is required, and the broker follows the rest up.
    var missing = missingUploads().map(function (e) { return { text: e.prompt, jump: 'e:' + e.key }; });
    visibleScreens().forEach(function (i) { V.screens[i].fields.forEach(function (f) { if (f.required && shows(f) && !f.hidden && !filled(A[f.key]) && f.control.kind !== 'stepper') missing.push({ text: promptOf(f), jump: 'f:' + f.key }); }); });
    if (missing.length) html += listBox('Still to come', missing, V.broker ? 'The client is reminded about these.' : 'You can still ' + (V.sign ? 'sign' : 'submit') + '. We will remind you about these, and your broker will follow them up with you.');
    visibleScreens().forEach(function (i) {
      var s = V.screens[i], rows = '';
      s.fields.forEach(function (f) {
        if (!shows(f) || f.hidden) return;
        var v = A[f.key], has = filled(v), step = f.control.kind === 'stepper';
        var text = step ? String(stepCount(f, f.control)) : has ? esc(shown(f, v)) : 'Left blank';
        rows += '<div class="row"><div class="rl">' + (f.entry ? esc(f.entry) + ': ' : '') + esc(step ? f.control.label : promptOf(f)) + '</div><div class="rv2' + (has || step ? '' : ' empty') + '">' + text + '</div></div>';
      });
      html += '<div class="q"><div class="head"><div class="ql">' + esc(s.title) + '</div><button type="button" class="link" data-go="' + i + '">Change</button></div><div class="card">' + rows + '</div></div>';
    });
    var count = V.evidence.reduce(function (n, e) { return n + (shows(e) ? e.count : 0); }, 0) + extra + uploads.filter(busyUp).length;
    var lostFiles = uploads.filter(function (u) { return u.state === 'fail'; }).length;
    html += '<div class="q"><div class="head"><div class="ql">Photos and documents</div><button type="button" class="link" data-go="photos">Change</button></div><div class="card"><div class="kv fixed"><span>Added</span><b>' + count + '</b></div>'
      + (lostFiles ? '<div class="kv fixed"><span>Not uploaded yet</span><b>' + lostFiles + '</b></div>' : '') + '</div></div>';
    return html + err('submit');
  }

  // ---- signing: the last step, when the client signs on the form (V.sign) -------------------------------------------
  var inked = false;
  function signHtml() {
    return '<p class="help">Draw your signature in the box with your finger. By signing, you confirm that your answers are true and complete, as far as you know, and that this signature goes on your claim form for ' + esc(V.insurer) + '.</p>'
      + '<div class="sign-pad"><canvas id="signPad" aria-label="Signature pad"></canvas><div class="line"></div></div>'
      // Whatever goes wrong on this step says so here (the 'submit' message is the review step's, and this step has no other
      // place to show it): a tap that changes nothing on screen reads as a button that doesn't work.
      + '<div class="sign-acts"><button type="button" class="link" id="signClear">Clear</button></div>' + err('sign') + err('submit');
  }
  /**
   * The drawing as it was when the pen last lifted. Any redraw of this step (a message after a failed Submit, the phone's
   * address bar moving) starts the pad again, and the client's signature must survive it: they signed once, and Confirm
   * is one tap away from trying again.
   */
  var inkKept = null;
  function startPad() {
    var pad = $('signPad'), ctx = pad.getContext('2d'), drawing = false, last = null, r = window.devicePixelRatio || 1;
    pad.width = pad.clientWidth * r; pad.height = pad.clientHeight * r;
    inked = false;
    if (inkKept) { ctx.drawImage(inkKept, 0, 0, pad.width, pad.height); inked = true; }
    ctx.setTransform(r, 0, 0, r, 0, 0);
    ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#13213f';
    var at = function (e) { var b = pad.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    pad.addEventListener('pointerdown', function (e) { drawing = true; last = at(e); pad.setPointerCapture(e.pointerId); e.preventDefault(); });
    pad.addEventListener('pointermove', function (e) {
      if (!drawing) return;
      var p = at(e);
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      last = p; inked = true; e.preventDefault();
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (t) {
      pad.addEventListener(t, function () {
        if (drawing && inked) { inkKept = document.createElement('canvas'); inkKept.width = pad.width; inkKept.height = pad.height; inkKept.getContext('2d').drawImage(pad, 0, 0); }
        drawing = false;
      });
    });
    $('signClear').addEventListener('click', function () { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, pad.width, pad.height); ctx.restore(); inked = false; inkKept = null; });
  }
  /** The signature as a PNG cut to the ink, as the signing page makes it, so it fills the box on the form. */
  function signature() {
    var pad = $('signPad');
    if (!pad || !inked) return null;
    var w = pad.width, h = pad.height, d = pad.getContext('2d').getImageData(0, 0, w, h).data, x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return null;
    var m = 6, c = document.createElement('canvas');
    x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
    c.width = x1 - x0 + 1; c.height = y1 - y0 + 1;
    c.getContext('2d').drawImage(pad, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }

  var drawnAt = null;
  function render() {
    if (finished) return;
    var body = $('body');
    var steps = route(), i = stepIndex(steps), step = steps[i], anchor = here && here.anchor;
    here = { id: step.id, i: step.i, anchor: anchor };
    // A signature belongs to the answers it was drawn under: back to a question and on again, the client signs again.
    if (step.id !== 'sign') inkKept = null;
    $('sec').textContent = step.id === 'details' ? 'Are these details still right?' : step.id === 'photos' ? 'Add your photos and documents' : step.id === 'review' ? 'Check your claim' : step.id === 'sign' ? 'Sign your claim' : V.screens[step.i].title;
    $('back').hidden = i === 0;
    // The height to fit is the page without the phone's keyboard open.
    if (!typing() || !pageH) pageH = body.clientHeight;
    // A tap on this step keeps its place; a new step opens at the top.
    var again = drawnAt && sameStep(drawnAt, here) && drawnAt.anchor === here.anchor, top = again ? body.scrollTop : 0;
    var part = 0;
    page = []; morePages = false;
    if (step.id === 'photos') {
      // The user (18 Nov 2026): the drawing of the accident only showed once something on this step changed. The rows' heights
      // change as photos go up (a row says "We need this..." and then shows thumbnails), so a step that shows only what fits
      // moved a row onto a second page, and brought it back a second or two later. Photos and documents are a list that grows:
      // all of it is here from the start, and it scrolls. A jump from the summary scrolls to its row.
      var rows = visibleBlocks(step);
      body.innerHTML = stepHtml(step, rows);
      page = rows; morePages = false;
      var row = anchor && !again ? body.querySelector('[data-q="up-' + (anchor === '__other' ? 'other' : String(anchor).replace(/"/g, '')) + '"]') : null;
      if (row) top = row.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - 8;
    } else if (step.id === 'screen') {
      var all = visibleBlocks(step), from = 0;
      all.forEach(function (b, x) { if (b.key === anchor) from = x; });
      var rest = all.slice(from), n = fit(step, rest);
      page = rest.slice(0, n);
      morePages = n < rest.length;
      part = all.length ? from / all.length : 0;
    } else body.innerHTML = step.id === 'review' ? reviewHtml() : step.id === 'sign' ? signHtml() : detailsHtml();
    if (step.id === 'sign') startPad();
    body.scrollTop = top;
    drawnAt = { id: here.id, i: here.i, anchor: here.anchor };
    $('prog').style.width = Math.round((i + part) / Math.max(1, steps.length - 1) * 100) + '%';
    if (!submitting) {
      if (step.id === 'review') { toReview = false; keptReviewed = keptCount; }
      $('next').textContent = step.id === 'details' ? 'All correct' : step.id === 'review' ? (V.broker ? 'Save for the client' : V.sign ? 'Confirm and sign' : 'Submit claim') : step.id === 'sign' ? 'Confirm'
        : V.topUp && step.id === 'photos' && !morePages ? (V.broker ? 'Save for the client' : 'Send')
        : toReview && (step.id === 'screen' || step.id === 'photos') ? 'Back to summary' : 'Continue';
    }
    $('next').disabled = busy;
    drawNotice();
  }

  // ---- saving: a blank says "I don't know" -------------------------------------------------------------------------
  function collect(blocks) {
    var answers = [], notKnown = [], cleared = [], seen = {}, seenNotKnown = [];
    // The user (20 Nov 2026): the client and the broker can have this claim open at once, each on their own link. Every key
    // saved here that wasn't typed on this screen (a blank, a pre-fill, a count nobody touched, the "no more" after the last
    // entry) goes with what this page showed for it, so the server keeps an answer the other person gave since (guided.ts
    // withoutStale). What was typed goes without: the latest typed answer wins.
    // The user (24 Nov 2026): what the claim held when this page last heard from the server (SA), not a value a save of this
    // page still has on its way: the server can never match that, and would keep the old answer over a box taken off. And
    // whether that was an "I don't know", so the other person's one given since isn't answered over (guided.ts withoutStale).
    function saw(k) { seen[k] = SA[k] !== undefined ? SA[k] : null; if (SNK[k] && seenNotKnown.indexOf(k) < 0) seenNotKnown.push(k); }
    blocks.forEach(function (b) {
      b.fields.forEach(function (f) {
        var v = value(f.key);
        if (f.control.kind === 'stepper') {
          // Passing the count with nobody added says there was nobody. "Is there another?" goes with it.
          if (!filled(v) && !f.control.min) v = false;
          Object.keys(draft).forEach(function (k) {
            if (k.indexOf(f.control.group + '.more.') !== 0) return;
            if (filled(draft[k])) answers.push({ key: k, value: draft[k] });
            else if (A[k] !== undefined) { cleared.push(k); saw(k); }
          });
          // The count the client sees is their answer, even untouched: "1" came from what they told Tina, so the
          // "is there another?" after the last card is a no. Without it the server holds that question open and
          // Submit keeps sending them back to this step.
          var n = stepCount(f, f.control), last = f.control.group + '.more.' + n;
          if ((v === true || f.control.min) && n < stepMax(f.control) && !filled(value(last))) { answers.push({ key: last, value: false }); if (!(last in draft)) saw(last); }
          // A count of items is the page's own: only the "is there another?" answers are saved.
          if (f.control.min) return;
        }
        if (filled(v)) {
          if (v !== A[f.key] || NK[f.key]) { answers.push({ key: f.key, value: v }); if (!(f.key in draft)) saw(f.key); }
          return;
        }
        var blank = false;
        if (A[f.key] !== undefined) { cleared.push(f.key); blank = true; }
        if (!NK[f.key] || A[f.key] !== undefined) { notKnown.push(f.key); blank = true; }
        if (blank) saw(f.key);
      });
    });
    return { answers: answers, notKnown: notKnown, cleared: cleared, seen: seen, seenNotKnown: seenNotKnown };
  }
  // ---- saving behind the page: in order, one at a time, trying again until it's in ---------------------------------------
  var queue = [], sending = false, failures = 0, refused = 0, lost = false, problems = {}, waiters = [], submitting = false, keptNote = false;
  // The user (24 Nov 2026, code review): how many saves came back with the other person's answers kept, and how many of those
  // the client had seen on the review page when it was last drawn. Submit never goes with kept answers the client hasn't seen.
  var keptCount = 0, keptReviewed = 0;
  function idle() { return !queue.length && !sending && !hearing && !uploads.some(busyUp); }
  function whenIdle(fn) { if (idle()) return fn(); waiters.push(fn); }
  function checkIdle() { if (!idle()) return; var w = waiters; waiters = []; w.forEach(function (f) { f(); }); }
  /** What this save says, on what the page holds, so the page is right before the server has answered. */
  function overlay(b) {
    (b.cleared || []).forEach(function (k) { delete A[k]; });
    (b.notKnown || []).forEach(function (k) { delete A[k]; NK[k] = true; });
    (b.answers || []).forEach(function (a) { A[a.key] = a.value; delete NK[a.key]; });
  }
  function mergeInto(to, b) {
    var keys = {};
    (b.answers || []).forEach(function (a) { keys[a.key] = 1; });
    (b.notKnown || []).forEach(function (k) { keys[k] = 1; });
    (b.cleared || []).forEach(function (k) { keys[k] = 1; });
    var keep = function (k) { return !keys[k]; };
    to.answers = (to.answers || []).filter(function (a) { return keep(a.key); }).concat(b.answers || []);
    to.notKnown = (to.notKnown || []).filter(keep).concat(b.notKnown || []);
    to.cleared = (to.cleared || []).filter(keep).concat(b.cleared || []);
    // What the later save says about a key replaces what the earlier one said: a key typed now has no "seen" any more.
    if (to.seen || b.seen) {
      var seen = {};
      Object.keys(to.seen || {}).forEach(function (k) { if (keep(k)) seen[k] = to.seen[k]; });
      Object.keys(b.seen || {}).forEach(function (k) { seen[k] = b.seen[k]; });
      to.seen = seen;
      to.seenNotKnown = (to.seenNotKnown || []).filter(function (k) { return keep(k) && k in seen; }).concat(b.seenNotKnown || []);
    }
    if (b.detailsConfirmed) to.detailsConfirmed = true;
    if (b.termsAccepted) to.termsAccepted = true;
  }
  function enqueue(b) {
    overlay(b);
    var open = queue.length - (sending ? 1 : 0);
    if (open > 0) mergeInto(queue[queue.length - 1], b); else queue.push(b);
    pump();
  }
  function pump() {
    if (sending || !queue.length) return checkIdle();
    sending = true;
    var body = queue[0];
    body.checked = Object.keys(checked);
    var text = JSON.stringify(body);
    // keepalive: an answer still goes through if the client closes the page straight after the tap.
    fetch(base + '/answers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: text, keepalive: text.length < 60000 }).then(function (r) {
      if (r.status === 410 || r.status === 404) { location.reload(); throw new Error('gone'); }
      if (!r.ok) {
        // The server answered and won't take it. A few more tries for a passing fault, then it's let go, so nothing waits behind it.
        refused = r.status < 500 ? 5 : refused + 1;
        throw new Error('failed');
      }
      refused = 0;
      return r.json();
    }).then(function (r) {
      sending = false; failures = 0;
      queue.shift();
      absorb(r, body);
      drawNotice();
      pump();
    }).catch(function (e) {
      sending = false;
      if (e.message === 'gone') return;
      if (refused >= 5) {
        refused = 0; failures = 0;
        queue.shift();
        lost = true;
        drawNotice();
        // What the server really holds, so the client sees which answers to give again.
        api('/state').then(function (s) { adopt(s); queue.forEach(overlay); if (!typing() && !sheetOpen()) render(); }).catch(function () {});
        return pump();
      }
      failures++;
      drawNotice();
      setTimeout(pump, Math.min(15000, 1000 * Math.pow(2, failures)));
    });
  }
  /** What the server holds now, with what's still on its way on top. */
  function absorb(r, sent) {
    A = r.answers; NK = {};
    r.notKnown.forEach(function (k) { NK[k] = true; });
    fromServer(r);
    rebase(sent, r.kept || []);
    queue.forEach(overlay);
    var redraw = false;
    (r.problems || []).forEach(function (p) {
      (sent.answers || []).forEach(function (a) { if (a.key === p.key) draft[p.key] = a.value; });
      V.details.forEach(function (d) { if (d.key === p.key && d.was !== undefined) { d.value = d.was; editing[d.key] = true; } });
      problems[p.key] = p.text; errors[p.key] = p.text; checked[p.key] = true;
      redraw = true;
    });
    // The user (20 Nov 2026): an answer the other link gave while this page showed it blank was kept. A is the claim's now,
    // so the review and any step gone back to show their answer; the bar says why it isn't what was left here.
    if (r.kept && r.kept.length) { keptNote = true; keptCount++; redraw = true; }
    // An answer can open a question only the server knows about. It's read in behind the page.
    if (r.open && !r.open.every(holdsKey)) api('/state').then(function (s) { adopt(s); queue.forEach(overlay); if (!typing() && !sheetOpen()) render(); }).catch(function () {});
    if (redraw && !typing() && !sheetOpen()) render();
  }
  /** What the server says the claim holds now (A and NK get this page's saves on their way on top). */
  function fromServer(s) {
    SA = {}; SNK = {};
    Object.keys(s.answers).forEach(function (k) { SA[k] = s.answers[k]; });
    s.notKnown.forEach(function (k) { SNK[k] = true; });
  }
  /**
   * A save still waiting was collected while the one just answered was on its way, so for a key that one wrote it says what
   * the claim held before this page's own write. It says what the claim holds now instead, unless the server kept the other
   * person's answer for that key: then the waiting save must still not go over it.
   */
  function rebase(sent, kept) {
    var wrote = {};
    (sent.answers || []).forEach(function (a) { wrote[a.key] = 1; });
    (sent.notKnown || []).concat(sent.cleared || []).forEach(function (k) { wrote[k] = 1; });
    kept.forEach(function (k) { delete wrote[k]; });
    queue.forEach(function (b) {
      Object.keys(b.seen || {}).forEach(function (k) {
        if (!wrote[k]) return;
        b.seen[k] = SA[k] !== undefined ? SA[k] : null;
        b.seenNotKnown = (b.seenNotKnown || []).filter(function (x) { return x !== k; }).concat(SNK[k] ? [k] : []);
      });
    });
  }
  function sheetOpen() { return !!(rec || hearing || wheel || picking || listSheet || drawing !== null || adding !== null || !$('terms').hidden); }
  function labelFor(key) {
    var d = V.details.filter(function (x) { return x.key === key; })[0];
    if (d) return d.label + ':';
    return FIELD[key] ? promptOf(FIELD[key]) : 'One answer:';
  }
  function onPage(key) { return page.some(function (b) { return (b.fields || []).some(function (f) { return f.key === key; }); }) || (here && here.id === 'details' && V.details.some(function (d) { return d.key === key; })); }
  /** A slim bar over the step: no connection, or an answer the client has moved past that needs another look. */
  function drawNotice() {
    if (finished) return;
    var el = $('notice'), html = '', keys = Object.keys(problems).filter(function (k) { return !onPage(k); });
    if (lost) html = '<span>Some answers could not be saved. Please go back and check them, or ask Tina for help.</span>';
    else if (camLost) html = '<span>Your phone closed this page while the camera was open, so that photo did not come through. Please take it again.</span><button type="button" data-camok>OK</button>';
    else if (failures >= 2) html = '<span>No connection. Your answers are safe here and save when you\'re back online.</span>';
    else if (keys.length) html = '<span>' + esc(labelFor(keys[0])) + ' ' + esc(problems[keys[0]]) + '</span><button type="button" data-fix="' + q(keys[0]) + '">Fix</button>';
    else if (keptNote) html = '<span>' + (V.broker ? 'Some answers were already filled in on the claim, so we kept them.' : 'Some answers were already filled in on your claim, so we kept them. You can check them before you submit.') + '</span><button type="button" data-keptok>OK</button>';
    el.innerHTML = html;
    el.hidden = !html;
  }
  function goFix(key) {
    errors[key] = problems[key];
    if (V.details.some(function (d) { return d.key === key; })) { here = { id: 'details', anchor: null }; editing[key] = true; return render(); }
    var at = -1;
    V.screens.forEach(function (s, i) { if (at < 0 && s.fields.some(function (f) { return f.key === key; })) at = i; });
    if (at < 0) { delete problems[key]; return render(); }
    here = { id: 'screen', i: at, anchor: anchorFor(at, function (f) { return f.key === key; }) };
    render();
  }
  function forgetSaved(keys) { keys.forEach(function (k) { delete draft[k]; delete problems[k]; }); }
  function move(by) {
    var steps = route(), i = stepIndex(steps), t = steps[Math.max(0, Math.min(steps.length - 1, i + by))];
    here = { id: t.id, i: t.i, anchor: null };
    errors = {};
    // Going back lands on the last page of that step.
    if (by < 0 && t.id === 'screen') here.anchor = pageStarts(t).pop() || null;
    render();
  }
  function back() {
    if (finished || busy || rec || hearing) return;
    if (here.id === 'screen' && here.anchor) {
      var earlier = pageStarts(here, here.anchor);
      if (earlier.length) { here.anchor = earlier.pop(); errors = {}; return render(); }
    }
    move(-1);
  }
  /** On from the page that ended at lastKey: the rest of this step, or the next step. */
  function advance(lastKey) {
    var all = visibleBlocks(here), at = -1;
    all.forEach(function (b, i) { if (b.key === lastKey) at = i; });
    if (at >= 0 && at + 1 < all.length) { here.anchor = all[at + 1].key; errors = {}; return render(); }
    // The question it ended at has gone (the SAPS case number, now on the claim): what the answers opened comes next.
    if (at < 0 && here.id === 'screen') {
      var open = all.filter(function (b) { return b.fields.some(function (f) { return A[f.key] === undefined && !NK[f.key]; }); })[0];
      if (open) { here.anchor = open.key; errors = {}; return render(); }
    }
    move(1);
  }
  // An answer can open a question only the server knows about: a SAPS case number means the police were involved, which
  // the form's conditions read from the claim. When one is open that the page doesn't hold, it reads the form again.
  function holdsKey(key) { return V.screens.some(function (s) { return s.fields.some(function (f) { return f.key === key; }); }); }
  function adopt(s) {
    // Answers can add or drop a topic, so the step is found again by what it is, not where it was.
    var at = here && here.id === 'screen' && V.screens[here.i] ? V.screens[here.i].id : null;
    if (at !== null) {
      var moved = -1;
      s.screens.forEach(function (x, i) { if (x.id === at) moved = i; });
      if (moved >= 0) here.i = moved; else here = { id: 'photos', anchor: null };
    }
    V.screens = s.screens; V.evidence = s.evidence; A = s.answers; NK = {}; FIELD = {};
    s.notKnown.forEach(function (k) { NK[k] = true; });
    fromServer(s);
    s.screens.forEach(function (x) { x.fields.forEach(function (f) { FIELD[f.key] = f; if (f.prefill !== undefined) PRE[f.key] = f.prefill; }); });
  }
  /** The page a question is on: it starts at that question, so the client lands right on it. */
  function anchorFor(i, test) {
    var hit = null;
    blocksOf(V.screens[i].fields.filter(function (f) { return shows(f) && !f.hidden; })).forEach(function (b) { if (!hit && b.fields.some(test)) hit = b.key; });
    return hit;
  }
  function next() {
    if (finished || busy || rec || hearing) return;
    var step = here;
    if (step.id === 'details') {
      var answers = V.details.filter(function (d) { return d.editable && d.key in draft && String(draft[d.key]).trim() !== d.value; }).map(function (d) { return { key: d.key, value: draft[d.key] }; });
      answers.forEach(function (a) { V.details.forEach(function (d) { if (d.key === a.key) { d.was = d.value; d.value = String(a.value).trim(); } }); delete problems[a.key]; });
      V.details.forEach(function (d) { delete draft[d.key]; });
      V.detailsConfirmed = true;
      editing = {};
      enqueue({ answers: answers, detailsConfirmed: true });
      return move(1);
    }
    var last = page.length ? page[page.length - 1].key : null;
    if (step.id === 'review' && V.sign) return move(1);
    if (step.id === 'sign') return submit(signature());
    if (step.id === 'review') return submit();
    if (step.id === 'photos') return toReview ? backToReview() : morePages ? advance(last) : V.topUp ? submit() : move(1);
    var c = collect(page);
    if (c.answers.length || c.notKnown.length || c.cleared.length) {
      forgetSaved(c.answers.map(function (a) { return a.key; }).concat(c.notKnown, c.cleared));
      enqueue(c);
    }
    if (toReview) return backToReview();
    advance(last);
  }
  function backToReview() {
    here = { id: 'review', anchor: null };
    errors = {};
    render();
  }
  /** The user (18 Nov 2026): the missing-items form's last words. Nothing to sign: the claim is signed already. */
  var TOP_UP_DONE = 'We have added this to your claim. Tina will let you know on WhatsApp if anything else is still needed.';
  function doneHtml(title, text) { return '<div class="center"><div class="done-ic">' + ICON_OK + '</div><h1>' + esc(title) + '</h1><p class="help">' + esc(text) + '</p></div>'; }
  /**
   * The user (20 Nov 2026): the broker's link. Each screen saved as they went; this waits for what is still on its way and
   * says so. Nothing is submitted or signed: that is the client's, from their own link. The link keeps working.
   */
  function brokerSave() {
    busy = true; submitting = true; $('next').disabled = true;
    $('next').innerHTML = '<span class="spin"></span>' + (uploads.some(busyUp) ? 'Uploading the photos…' : 'Saving…');
    whenIdle(function () {
      busy = false; submitting = false;
      if (uploads.some(function (u) { return u.state === 'fail'; })) {
        errors = { photos: 'A photo or file did not upload. Tap it to try again, or tap × to take it off, then carry on.' };
        here = { id: 'photos', anchor: null };
        return render();
      }
      finished = true;
      $('foot').hidden = true; $('notice').hidden = true;
      $('sec').textContent = '';
      $('prog').style.width = '100%';
      $('body').innerHTML = '<div class="center"><div class="done-ic">' + ICON_OK + '</div><h1>Saved for the client</h1><p class="help">' + (keptCount ? 'What you entered is on the client\'s claim, except where the client answered first: their answers were kept. ' : 'Everything you entered is on the client\'s claim. ') + 'Ask them to open their own link to check it and sign. You can open this link again to change anything.</p></div>';
    });
  }
  function submit(sig) {
    if (V.broker) return brokerSave();
    if (V.sign && !sig) { errors = { sign: 'Please sign in the box first.' }; return render(); }
    busy = true; submitting = true; $('next').disabled = true;
    $('next').innerHTML = '<span class="spin"></span>' + (uploads.some(busyUp) ? 'Uploading your photos…' : 'Submitting…');
    // Submitting can take a while (an email claim's form is filled and signed before the server answers), so the button
    // says it is still working rather than looking stuck.
    var slow = setTimeout(function () { if (submitting) $('next').innerHTML = '<span class="spin"></span>Still working. Please keep this page open…'; }, 15000);
    whenIdle(function () {
      // A photo that never got in is not left behind quietly: the client sees it, and tries it again or takes it off.
      if (uploads.some(function (u) { return u.state === 'fail'; })) {
        clearTimeout(slow);
        busy = false; submitting = false;
        errors = { photos: 'A photo or file did not upload. Tap it to try again, or tap × to take it off, then carry on.' };
        here = { id: 'photos', anchor: null };
        return render();
      }
      // A problem on a question that no longer shows (the second person's phone, after the count went back to one) has
      // nothing to fix: the server dropped that answer. Kept, it would send the client to that step on every Submit. Nor has
      // one on a key that is no question and no detail of ours: there is nowhere to send the client.
      Object.keys(problems).forEach(function (k) {
        var f = FIELD[k], onDetails = V.details.some(function (d) { return d.key === k; });
        if ((f && (f.hidden || !shows(f))) || (!f && !onDetails)) { delete problems[k]; delete errors[k]; }
      });
      drawNotice();
      var open = Object.keys(problems);
      if (open.length) { clearTimeout(slow); busy = false; submitting = false; goFix(open[0]); return; }
      // The user (24 Nov 2026, code review): a save that came back while the client was on the signing step, or while Submit
      // waited for it, kept answers the other person gave. The client sees them on the review page before anything is sent.
      if (keptCount !== keptReviewed) {
        clearTimeout(slow); busy = false; submitting = false;
        keptNote = true;
        // Drawing the review page counts them as seen (render: keptReviewed), and leaving the signing step drops the signature.
        here = { id: 'review', anchor: null };
        errors = { submit: 'Some answers were filled in on your claim while you were busy. Please check them, then ' + (V.sign ? 'sign' : 'submit') + ' again.' };
        return render();
      }
      $('next').innerHTML = '<span class="spin"></span>Submitting…';
      post('/submit', sig ? { signature: sig } : {}).then(function (r) {
        clearTimeout(slow);
        busy = false; submitting = false;
        // Nothing more to wait for: the same page the link now shows.
        finished = true;
        $('foot').hidden = true; $('stopline').hidden = true; $('notice').hidden = true;
        $('sec').textContent = '';
        $('prog').style.width = '100%';
        $('body').innerHTML = V.topUp ? doneHtml('Thank you', TOP_UP_DONE) : '<div class="center"><div class="done-ic">' + ICON_OK + '</div><h1>Claim submitted</h1><p class="help">Thank you, we have your claim. ' + (V.sign ? 'Your claim form is signed and with your broker. A consultant from TTT will be in touch with you shortly.' : V.emailed ? 'We will email you with anything still needed and your form to sign.' : 'Tina will message you on WhatsApp with anything still needed and your form to sign.') + '</p></div>';
      }).catch(function (e) {
        clearTimeout(slow);
        busy = false; submitting = false;
        if (e.message === 'gone') return;
        errors = sig ? { sign: (e.body && e.body.message) || 'No connection. Please try again.' } : { submit: (e.body && e.body.message) || 'No connection. Please try again.' };
        // The server refused the signature itself: that drawing is not used again. Any other failure keeps it, and Confirm tries again.
        if (sig && e.status === 400) { inked = false; inkKept = null; }
        render();
      });
    });
  }

  // ---- voice: only for the client's own words ----------------------------------------------------------------------
  var canRecord = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  var rec = null, recKey = null, recParts = [], recTimer = null, micStarting = false, hearing = false, liveTimer = null, liveBusy = false, liveRun = 0;
  function micNote(key, text) { var n = $('note-' + key); if (n) { n.textContent = text; n.hidden = !text; } }
  function mime() {
    var list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    for (var i = 0; i < list.length; i++) if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(list[i])) return list[i];
    return '';
  }
  function micBtn(key) { return document.querySelector('[data-mic="' + key.replace(/"/g, '') + '"]') || document.createElement('button'); }
  function heard(blob, key) {
    return fetch(base + '/voice?key=' + encodeURIComponent(key), { method: 'POST', headers: { 'Content-Type': (blob.type || 'audio/webm').split(';')[0] }, body: blob }).then(function (r) { return r.json(); });
  }
  function mic(key) {
    if (rec) { if (recKey === key) rec.stop(); return; }
    if (micStarting || hearing) return;
    micStarting = true;
    micNote(key, 'Starting the microphone…');
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      micStarting = false;
      var type = mime(), run = ++liveRun, startedAt = Date.now(), input = $('f-' + key), before = input ? input.value.trim() : '';
      var withWords = function (words) { return before ? before + ' ' + words : words; };
      rec = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream);
      recKey = key; recParts = [];
      rec.ondataavailable = function (e) { if (e.data && e.data.size) recParts.push(e.data); };
      // While they talk: what's been said so far goes to be read, one at a time, and the box shows it. The longer the
      // recording, the less often, because each read is of the whole recording so far.
      var listen = function () {
        if (run !== liveRun || !rec) return;
        if (liveBusy || !recParts.length) { liveTimer = setTimeout(listen, 500); return; }
        liveBusy = true;
        var seen = new Blob(recParts, { type: rec.mimeType || type || 'audio/webm' });
        heard(seen, key).then(function (j) {
          if (run !== liveRun || !rec || !j.text) return;
          var box = $('f-' + key);
          if (box) { box.value = withWords(j.text); box.scrollTop = box.scrollHeight; }
        }).catch(function () {}).then(function () {
          liveBusy = false;
          if (run === liveRun && rec) liveTimer = setTimeout(listen, Math.max(1500, (Date.now() - startedAt) / 12));
        });
      };
      rec.onstop = function () {
        clearTimeout(recTimer); clearTimeout(liveTimer);
        liveRun++;
        stream.getTracks().forEach(function (t) { t.stop(); });
        var blob = new Blob(recParts, { type: rec.mimeType || type || 'audio/webm' }), k = recKey;
        rec = null; recKey = null; liveBusy = false; hearing = true;
        var btn = micBtn(k), box = $('f-' + k);
        btn.classList.remove('rec'); btn.innerHTML = ICON_MIC; btn.disabled = true; btn.setAttribute('aria-label', 'Record your answer');
        micNote(k, 'Just finishing that…');
        var finish = function (note, text) {
          hearing = false;
          micBtn(k).disabled = false;
          var b = $('f-' + k);
          if (b) { b.readOnly = false; b.classList.remove('live'); }
          if (text !== null) {
            var fk = FIELD[k] && FIELD[k].control.kind;
            if (fk === 'multi' || fk === 'car') setMother(k, text); else draft[k] = text;
            if (b) b.value = text;
          }
          micNote(k, note);
          checkIdle();
        };
        var soFar = function () { return box && box.value.trim() !== before ? box.value : null; };
        heard(blob, k).then(function (j) {
          if (j.text) finish('Please check what I heard. You can change it.', withWords(j.text));
          else finish(j.message || 'I couldn\'t make that out. Please try again, or type your answer.', soFar());
        }).catch(function () { finish('No connection. Please try again, or type your answer.', soFar()); });
      };
      rec.start(1000);
      if (input) { input.readOnly = true; input.classList.add('live'); }
      var btn = micBtn(key);
      btn.classList.add('rec'); btn.innerHTML = ICON_STOP; btn.setAttribute('aria-label', 'Stop recording');
      micNote(key, 'Listening… your words show here as you talk. Tap again to stop.');
      liveTimer = setTimeout(listen, 2000);
      recTimer = setTimeout(function () { if (rec) rec.stop(); }, 180000);
    }).catch(function () { micStarting = false; micNote(key, 'The microphone isn\'t available. Please type your answer.'); });
  }

  // ---- photos ------------------------------------------------------------------------------------------------------
  // The user (18 Nov 2026): a photo taken for the form sometimes didn't go up. What the page does now, and why:
  //  - The file inputs are not in the step (see upHtml): a step is drawn again whenever an upload finishes, and a photo that came
  //    back from the camera to an input that had been drawn away was dropped without a word.
  //  - A phone's photo is 4 to 10 MB, the wrong way up in the file (the phone turns it when it shows it), and its file may be
  //    taken away again before the upload starts. So each photo is made into a small upright JPEG in the browser (the camera's
  //    EXIF goes with it: the "photo date before incident" flag reads the capture date from the bytes Tina receives) and held in
  //    memory. A PDF or a video is read into memory straight away.
  //  - Each upload has an id, a time limit and three tries. A try that failed for a passing reason is repeated; one that can't
  //    be helped (too big, not a photo) says so. Nothing is dropped: Submit waits for what's on its way, and stops at what
  //    failed, so the client can try it again or take it off.
  var uploads = [], upSeq = 0, upActive = 0, pendingKey = null, adding = null, camLost = false;
  var MAX_TRIES = 3, SMALL_ENOUGH = 3000000;
  var CAM_KEY = base + '#camera';
  // The user (30 Nov 2026): files from a computer didn't go up. A computer has no camera to open: "Take a photo" only opened a
  // picker that greys out every PDF, and the other button said "from your phone". On a computer the sheet offers one button that
  // chooses photos and PDFs, and a file can be dragged onto its row or the sheet. A mouse that hovers is what makes a computer.
  var COMPUTER = (function () { try { return window.matchMedia('(hover: hover) and (pointer: fine)').matches; } catch (x) { return false; } })();
  function isImage(f) { return /^image\//.test(f.type || '') || /\.(jpe?g|png|heic|heif|webp|gif|bmp)$/i.test(f.name || ''); }
  function readBytes(blob) {
    if (blob.arrayBuffer) return blob.arrayBuffer();
    return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(r.result); }; r.onerror = function () { no(r.error || new Error('read')); }; r.readAsArrayBuffer(blob); });
  }
  /** The picture as the browser draws it: through an image, which every phone browser turns upright for its EXIF. */
  function decode(file) {
    return new Promise(function (ok, no) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () { ok({ w: img.naturalWidth, h: img.naturalHeight, src: img, done: function () { URL.revokeObjectURL(url); } }); };
      img.onerror = function () { URL.revokeObjectURL(url); no(new Error('decode')); };
      img.src = url;
    });
  }
  /** The picture on a canvas whose long edge is at most "edge", turned upright by hand when the browser left it as stored. */
  function paintTo(img, edge, turn, byHand) {
    var sw = img.w, sh = img.h, upright = byHand && turn >= 5 ? [sh, sw] : [sw, sh], s = phScale(upright[0], upright[1], edge), k = s[0] / upright[0];
    var c = document.createElement('canvas'), g;
    c.width = s[0]; c.height = s[1];
    g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high';
    g.scale(k, k);
    if (byHand && turn > 1) g.transform.apply(g, phMatrix(turn, sw, sh));
    g.drawImage(img.src, 0, 0);
    return c;
  }
  function toJpeg(canvas, quality) {
    return new Promise(function (ok, no) {
      canvas.toBlob(function (b) { canvas.width = canvas.height = 0; if (b) ok(b); else no(new Error('encode')); }, 'image/jpeg', quality);
    });
  }
  /** A photo as a small upright JPEG with its own EXIF, and a thumbnail. Rejects when the browser can't read it. */
  function shrink(file) {
    return readBytes(file).then(function (buf) {
      var src = new Uint8Array(buf), at = phExifRange(src), seg = at ? src.subarray(at[0], at[1]) : null, turn = seg ? phOrientation(seg) : 1, stored = phJpegSize(src);
      return decode(file).then(function (img) {
        // A browser that turned it upright reports a phone-held-upright photo (6 and 8) with its height as its width. One that
        // reports it as stored left the turning to us.
        var byHand = turn >= 5 && !!stored && img.w === stored[0] && img.h === stored[1];
        var ladder = [[2400, 0.86], [2000, 0.8], [1600, 0.72], [1200, 0.65]], tried = 0;
        var attempt = function () {
          return toJpeg(paintTo(img, ladder[tried][0], turn, byHand), ladder[tried][1]).then(function (blob) {
            if (blob.size > SMALL_ENOUGH && tried < ladder.length - 1) { tried++; return attempt(); }
            return readBytes(blob);
          });
        };
        return attempt().then(function (jpeg) {
          var bytes = new Uint8Array(jpeg), out = seg ? phWithExif(bytes, phOrientationOne(seg)) : bytes;
          return toJpeg(paintTo(img, 160, turn, byHand), 0.7).catch(function () { return null; }).then(function (thumb) {
            img.done();
            return { blob: new Blob([out], { type: 'image/jpeg' }), type: 'image/jpeg', thumb: thumb };
          });
        }, function (e) { img.done(); throw e; });
      });
    });
  }
  /** A file as it is (a PDF, a video), held in memory so a phone that takes the original away can't spoil a later try. */
  function copyOf(file) {
    if (file.size > UPLOAD_MAX) { var big = new Error('big'); big.big = true; return Promise.reject(big); }
    return readBytes(file).then(function (buf) {
      var type = file.type || (/\.pdf$/i.test(file.name || '') ? 'application/pdf' : '');
      return { blob: new Blob([buf], { type: type }), type: type, thumb: null };
    });
  }
  /** raw: keep it exactly (the finger drawing is a PNG already, and a few kB). */
  function addFile(key, file, raw) {
    var u = { id: ++upSeq, uid: phId(), key: key, name: file.name || 'file', url: null, state: 'prep', started: false, tries: 0, after: 0, body: null, type: '', final: false };
    uploads.push(u);
    delete errors.photos;
    (raw || !isImage(file) ? copyOf(file) : shrink(file).catch(function () { return copyOf(file); })).then(function (p) {
      u.body = p.blob; u.type = p.type;
      u.url = p.thumb ? URL.createObjectURL(p.thumb) : p.type.indexOf('image/') === 0 && p.blob.size < SMALL_ENOUGH ? URL.createObjectURL(p.blob) : null;
      u.state = 'up';
      pumpUploads(); refresh();
    }).catch(function (e) {
      u.state = 'fail'; u.final = true;
      errors.photos = e && e.big ? 'That file is too big (' + Math.round(UPLOAD_MAX / 1048576) + ' MB is the most). Please try a smaller one.' : 'That file could not be read. Please try it again.';
      refresh(); checkIdle();
    });
    refresh();
  }
  /** Shows what the uploads are doing: in the sheet if it's open, else on the step. */
  function refresh() {
    if (adding !== null) drawAdd();
    else if (here && here.id === 'photos' && !sheetOpen()) render();
  }
  function pumpUploads() {
    while (upActive < 2) {
      var now = Date.now(), u = uploads.filter(function (x) { return x.state === 'up' && !x.started && x.after <= now; })[0];
      if (!u) break;
      u.started = true; upActive++;
      sendUpload(u);
    }
    // A try that is waiting out its pause is looked at again when the pause is over.
    var waits = uploads.filter(function (x) { return x.state === 'up' && !x.started && x.after > Date.now(); }).map(function (x) { return x.after - Date.now(); });
    if (waits.length) setTimeout(pumpUploads, Math.min.apply(null, waits) + 25);
  }
  function sendUpload(u) {
    u.tries++;
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, phTimeout(u.body.size));
    var settle = function (status, message) {
      clearTimeout(timer);
      upActive--; u.started = false;
      if (status === 200) {
        u.state = 'ok';
        if (u.key) V.evidence.forEach(function (e) { if (e.key === u.key) e.count++; }); else extra++;
      } else if (phRetryable(status) && u.tries < MAX_TRIES) {
        // Still on its way: again in 2 s, then 8 s. The same id, so a try that did get through isn't added twice.
        u.after = Date.now() + 2000 * u.tries * u.tries;
      } else {
        u.state = 'fail'; u.final = !phRetryable(status);
        errors.photos = message || (status === 0 ? 'No connection. Tap the photo to try again.' : 'That file could not be added right now. Tap it to try again.');
      }
      refresh(); pumpUploads(); checkIdle();
    };
    fetch(base + '/file' + (u.key ? '?item=' + encodeURIComponent(u.key) : ''), { method: 'POST', headers: { 'Content-Type': u.type || 'application/octet-stream', 'X-Upload-Id': u.uid }, body: u.body, signal: ctl ? ctl.signal : undefined })
      .then(function (r) {
        // The link has ended: the page the link shows now says why.
        if (r.status === 410 || r.status === 404) { location.reload(); return null; }
        return r.json().catch(function () { return {}; }).then(function (j) { settle(r.ok ? 200 : r.status, r.ok ? null : j.message); });
      })
      .catch(function () { settle(0, null); });
  }
  /** A tap on a thumbnail that failed: try again, or take it off. */
  function thumbTap(e) {
    var rt = e.target.closest('[data-retry]'), dr = e.target.closest('[data-drop]');
    if (rt) {
      uploads.forEach(function (u) { if (String(u.id) === rt.dataset.retry && u.body) { u.state = 'up'; u.started = false; u.tries = 0; u.after = 0; } });
      delete errors.photos;
      pumpUploads(); refresh();
      return true;
    }
    if (dr) {
      uploads = uploads.filter(function (u) { if (String(u.id) !== dr.dataset.drop) return true; if (u.url) URL.revokeObjectURL(u.url); return false; });
      if (!uploads.some(function (u) { return u.state === 'fail'; })) delete errors.photos;
      refresh(); checkIdle();
      return true;
    }
    return false;
  }
  // The connection is back: what failed for want of it goes again.
  window.addEventListener('online', function () {
    var any = false;
    uploads.forEach(function (u) { if (u.state === 'fail' && !u.final && u.body) { u.state = 'up'; u.started = false; u.tries = 0; u.after = 0; any = true; } });
    if (any) { delete errors.photos; pumpUploads(); refresh(); }
  });

  // ---- the sheet that takes photos: the camera, and another straight after -----------------------------------------------
  function evidenceOf(key) {
    if (!key) return { key: '', prompt: 'Anything else that may help', help: V.otherHelp, kind: 'photo' };
    return V.evidence.filter(function (e) { return e.key === key; })[0] || { key: key, prompt: 'Photos and documents', kind: 'photo' };
  }
  function openAdd(key) {
    adding = key;
    // A notice about a file that was never sent (one dragged in that the form doesn't take) is old news once the sheet opens.
    if (!uploads.some(function (u) { return u.state === 'fail'; })) delete errors.photos;
    $('addSheet').hidden = false; drawAdd();
  }
  function closeAdd() { adding = null; $('addSheet').hidden = true; render(); }
  function drawAdd() {
    var e = evidenceOf(adding), video = e.kind === 'video', mine = uploads.filter(function (u) { return u.key === adding; });
    var going = mine.filter(busyUp).length, bad = mine.filter(function (u) { return u.state === 'fail'; }).length, count = adding ? e.count : extra;
    $('addTitle').textContent = video ? 'Add a video' : e.kind === 'document' ? 'Add a document' : 'Add photos';
    var state = going ? '<p class="add-state"><span class="spin dark"></span>Uploading ' + going + (going === 1 ? ' file…' : ' files…') + '</p>'
      : errors.photos ? '<p class="add-state bad">' + esc(errors.photos) + '</p>'
      : bad ?'<p class="add-state bad">A file did not upload. Tap it to try again, or tap × to take it off.</p>'
      : count ? '<p class="add-state">' + count + ' added. Take another, or tap Done.</p>' : '';
    var done = mine.length || count ? '<button type="button" data-add-close>Done</button>' : '';
    var btns = COMPUTER
      ? '<p class="drop-hint">Drag ' + (video ? 'a video' : 'photos or PDFs') + ' here, or choose ' + (video ? 'one' : 'them') + ' from your computer.</p>'
        + '<div class="add-btns"><button type="button" class="go" data-pick="files">' + (video ? (count ? 'Choose another video' : 'Choose a video') : count ? 'Choose another file' : 'Choose a file') + '</button>' + done + '</div>'
      : '<div class="add-btns"><button type="button" class="go" data-pick="' + (video ? 'video' : 'camera') + '">' + (video ? (count ? 'Record another video' : 'Record a video') : count ? 'Take another photo' : 'Take a photo') + '</button>'
        + '<button type="button" data-pick="files">Choose from your phone</button>' + done + '</div>';
    $('addBody').innerHTML = '<p class="help">' + esc(e.prompt) + '</p>' + (e.help ? '<p class="help">' + esc(e.help) + '</p>' : '')
      + (mine.length ? '<div class="thumbs">' + mine.map(thumbHtml).join('') + '</div>' : '') + state + btns;
  }
  function camMark(on) { try { if (on) sessionStorage.setItem(CAM_KEY, String(Date.now())); else sessionStorage.removeItem(CAM_KEY); } catch (x) { /* no storage: only the notice below is lost */ } }
  function pick(kind) {
    var input = kind === 'camera' ? $('inCam') : kind === 'video' ? $('inVid') : $('inFile');
    if (kind === 'files') input.accept = evidenceOf(adding).kind === 'video' ? 'video/*' : 'image/*,application/pdf';
    pendingKey = adding;
    // Some phones close the page to make room for the camera. The mark is how the page knows, when it opens again. A computer's
    // picker never closes the page, and a browser that says nothing on Cancel would leave the mark to show a wrong notice.
    if (!COMPUTER) camMark(true);
    input.click();
  }
  /** What the form takes for this row: photos and PDFs (a video row: videos). Anything else is said, not sent. */
  function takes(key, f) {
    if (evidenceOf(key).kind === 'video') return /^video\//.test(f.type || '') || /\.(mp4|mov|m4v|3gp)$/i.test(f.name || '');
    return isImage(f) || f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');
  }
  /** Files dragged from the computer: onto the open sheet, or onto a row of the photos step. */
  function dropped(key, list) {
    var files = [].slice.call(list || []), ok = files.filter(function (f) { return takes(key, f); });
    if (files.length && !ok.length) {
      errors.photos = evidenceOf(key).kind === 'video' ? 'Please add a video file here.' : 'Please add a photo or a PDF. Other files (like Word documents) can be emailed to your broker.';
      return refresh();
    }
    camLost = false; drawNotice();
    ok.forEach(function (f) { addFile(key, f); });
  }
  function dropTarget(e) {
    if (adding !== null) return { key: adding, el: $('addSheet').querySelector('.panel') };
    var row = e.target && e.target.closest ? e.target.closest('.up') : null, btn = row && row.querySelector('[data-add]');
    return btn ? { key: btn.dataset.add, el: row } : null;
  }
  function hasFiles(e) { return !!e.dataTransfer && [].slice.call(e.dataTransfer.types || []).indexOf('Files') >= 0; }
  var dragEl = null;
  function dragMark(el) { if (dragEl && dragEl !== el) dragEl.classList.remove('dragging'); dragEl = el; if (el) el.classList.add('dragging'); }
  // A file let go anywhere else on the page is caught too: left alone, the browser would open it in place of the form.
  document.addEventListener('dragover', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    var t = dropTarget(e);
    e.dataTransfer.dropEffect = t ? 'copy' : 'none';
    dragMark(t ? t.el : null);
  });
  document.addEventListener('dragleave', function (e) { if (!e.relatedTarget) dragMark(null); });
  document.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    var t = dropTarget(e);
    dragMark(null);
    if (t) dropped(t.key, e.dataTransfer.files);
  });
  function took(input) {
    var files = [].slice.call(input.files || []), key = pendingKey;
    input.value = '';
    camMark(false);
    if (!files.length || key === null) return;
    camLost = false; drawNotice();
    files.forEach(function (f) { addFile(key, f); });
  }
  ['inCam', 'inFile', 'inVid'].forEach(function (id) {
    $(id).addEventListener('change', function () { took(this); });
    $(id).addEventListener('cancel', function () { camMark(false); });
  });
  // Back on the page and no photo came: the client cancelled. (If the phone had closed the page, this code wouldn't be running.)
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') setTimeout(function () { camMark(false); }, 4000); });
  $('addSheet').addEventListener('click', function (e) {
    if (e.target.closest('[data-add-close]')) return closeAdd();
    if (thumbTap(e)) return;
    var p = e.target.closest('[data-pick]');
    if (p) pick(p.dataset.pick);
  });

  // ---- a drawing of the accident: with a finger, like signing ------------------------------------------------------------
  var drawing = null, strokes = [], stroke = null, drawTries = 0;
  // Strokes are kept in the box's own (CSS) pixels, so the box can take a new size (the phone turned, the bar moved) and the
  // drawing is drawn again at it, not lost.
  function ink(g) { g.lineWidth = 3; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#0B0F14'; }
  function paint() {
    var cv = $('drawCanvas'), g = cv.getContext('2d'), dpr = window.devicePixelRatio || 1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width / dpr, cv.height / dpr);
    ink(g);
    strokes.forEach(function (s) {
      g.beginPath(); g.moveTo(s[0][0], s[0][1]);
      if (s.length === 1) g.lineTo(s[0][0] + 0.1, s[0][1]);
      for (var i = 1; i < s.length; i++) g.lineTo(s[i][0], s[i][1]);
      g.stroke();
    });
    $('drawHint').hidden = strokes.length > 0;
    $('drawSave').disabled = !strokes.length;
    $('drawUndo').disabled = !strokes.length;
  }
  function openDraw(key) {
    drawing = key; strokes = []; stroke = null;
    $('drawTitle').textContent = 'Draw the accident';
    $('drawHint').textContent = 'Use your finger. Show where the cars hit each other, with arrows for the way each car was going.';
    $('drawSheet').hidden = false;
    drawTries = 0;
    sizeDraw();
  }
  /** The box takes the size the sheet gives it. On a phone the sheet may not have its size the moment it opens: wait for it. */
  function sizeDraw() {
    if (drawing === null) return;
    var cv = $('drawCanvas'), dpr = window.devicePixelRatio || 1, box = cv.getBoundingClientRect();
    if (box.width < 40 || box.height < 40) { if (++drawTries < 90) requestAnimationFrame(sizeDraw); return; }
    cv.width = Math.round(box.width * dpr); cv.height = Math.round(box.height * dpr);
    paint();
  }
  // The window says it changed before the box has: the box is watched itself, and the window event is the fallback.
  window.addEventListener('resize', function () { if (drawing !== null) sizeDraw(); });
  if (window.ResizeObserver) new ResizeObserver(function () { if (drawing !== null) sizeDraw(); }).observe($('drawCanvas'));
  function closeDraw() { drawing = null; stroke = null; $('drawSheet').hidden = true; render(); }
  function drawPoint(e) {
    var box = $('drawCanvas').getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  }
  $('drawCanvas').addEventListener('pointerdown', function (e) {
    e.preventDefault();
    if (this.setPointerCapture) this.setPointerCapture(e.pointerId);
    stroke = [drawPoint(e)]; strokes.push(stroke);
    paint();
  });
  $('drawCanvas').addEventListener('pointermove', function (e) {
    if (!stroke) return;
    e.preventDefault();
    var to = drawPoint(e), from = stroke[stroke.length - 1], g = this.getContext('2d');
    stroke.push(to);
    ink(g);
    g.beginPath(); g.moveTo(from[0], from[1]); g.lineTo(to[0], to[1]); g.stroke();
  });
  var endStroke = function () { stroke = null; };
  $('drawCanvas').addEventListener('pointerup', endStroke);
  $('drawCanvas').addEventListener('pointercancel', endStroke);
  $('drawSheet').addEventListener('click', function (e) {
    var t = e.target.closest('button');
    if (!t) return;
    if (t.id === 'drawClose') return closeDraw();
    if (t.id === 'drawUndo') { strokes.pop(); return paint(); }
    if (t.id === 'drawClear') { strokes = []; return paint(); }
    if (t.id === 'drawSave') {
      var key = drawing;
      $('drawCanvas').toBlob(function (blob) {
        if (!blob) { $('drawHint').textContent = 'The drawing could not be saved. Please try again.'; $('drawHint').hidden = false; return; }
        addFile(key, blob, true);
        closeDraw();
      }, 'image/png');
    }
  });

  // ---- taps and typing ---------------------------------------------------------------------------------------------
  function setCount(f, c, n) {
    var max = stepMax(c);
    n = Math.max(c.min || 0, Math.min(max, n));
    if (!c.min) draft[f.key] = n > 0;
    for (var k = 1; k < max; k++) draft[c.group + '.more.' + k] = k < n ? true : k === n ? false : '';
  }
  function joinMulti(key, c) {
    var el = document.querySelector('[data-mother="' + key.replace(/"/g, '') + '"]');
    return el ? el.value.trim() : '';
  }
  // The user (18 Nov 2026): the reminders the client gets (WhatsApp or email) link here, so this is where they stop them. The
  // link keeps working, and the claim's broker is told.
  $('stopRem').addEventListener('click', function () {
    if (!window.confirm('Stop the reminders about this claim? This link will still work.')) return;
    var btn = $('stopRem');
    btn.disabled = true;
    post('/stop-reminders').then(function () {
      $('stopline').innerHTML = '<span>Reminders stopped. This link still works.</span>';
    }, function () { btn.disabled = false; btn.textContent = 'Could not stop them. Tap to try again'; });
  });
  $('body').addEventListener('click', function (e) {
    var o = e.target.closest('[data-k]');
    if (o) {
      var k = o.dataset.k, v = o.dataset.b !== undefined ? o.dataset.b === 'true' : o.dataset.v;
      // Tapping it again takes it back: a blank says "I don't know".
      var cur = FIELD[k] && FIELD[k].control.kind === 'pills' ? pillBase(FIELD[k].control, value(k)) : value(k);
      draft[k] = filled(cur) && sameStrict(typeof v === 'string' ? String(cur) : cur, v) ? '' : v;
      delete otherOpen[k]; delete errors[k];
      return render();
    }
    var other = e.target.closest('[data-other]');
    if (other) {
      var ok = other.dataset.other, f = FIELD[ok];
      var open = !(otherOpen[ok] || (f.control.kind === 'pills' && filled(pillBase(f.control, value(ok))) && !isOption(f.control, pillBase(f.control, value(ok)))));
      otherOpen[ok] = open;
      if (f.control.kind === 'pills') draft[ok] = '';
      else if (!open) draft[ok] = (filled(value(ok)) ? String(value(ok)).split(', ') : []).filter(function (p) { return isOption(f.control, p); }).join(', ');
      return render();
    }
    var m = e.target.closest('[data-m]');
    if (m) {
      var mk = m.dataset.m, mf = FIELD[mk], list = filled(value(mk)) ? String(value(mk)).split(', ') : [], opt = m.dataset.v;
      var has = list.some(function (p) { return same(p, opt); });
      draft[mk] = (has ? list.filter(function (p) { return !same(p, opt); }) : list.concat(opt)).join(', ');
      if (mf) delete errors[mk];
      return render();
    }
    var part = e.target.closest('[data-part]');
    if (part) {
      var ck = part.getAttribute('data-car'), cf = FIELD[ck], name = part.getAttribute('data-part'), cp = partsOf(cf.control, value(ck));
      var lit = cp.known.some(function (p) { return same(p, name); });
      draft[ck] = (lit ? cp.known.filter(function (p) { return !same(p, name); }) : cp.known.concat(name)).concat(cp.more ? [cp.more] : []).join(', ');
      delete errors[ck];
      return render();
    }
    var cn = e.target.closest('[data-carnone]');
    if (cn) {
      var nk = cn.dataset.carnone, nc = FIELD[nk].control;
      draft[nk] = partsOf(nc, value(nk)).none ? '' : nc.none;
      delete otherOpen[nk]; delete errors[nk];
      return render();
    }
    var yt = e.target.closest('[data-ytb]');
    if (yt) {
      var yk = yt.dataset.ytb, yc = FIELD[yk].control, no = yc.no || 'No', now = value(yk), isNo = filled(now) && same(now, no), isYes = filled(now) && !isNo;
      draft[yk] = yt.dataset.v === 'no' ? (isNo ? '' : no) : (isYes ? '' : 'Yes');
      return render();
    }
    var dy = e.target.closest('[data-day]');
    if (dy) {
      var dk = dy.dataset.day, dv = dy.dataset.v;
      if (dv === 'earlier') { earlierOpen[dk] = !earlierOpen[dk]; draft[dk] = ''; render(); if (earlierOpen[dk]) openWheel(dk); return; }
      delete earlierOpen[dk]; draft[dk] = value(dk) === dv ? '' : dv;
      return render();
    }
    var st = e.target.closest('[data-step]');
    if (st) {
      var sf = FIELD[st.dataset.step];
      setCount(sf, sf.control, stepCount(sf, sf.control) + Number(st.dataset.d));
      return render();
    }
    var mc = e.target.closest('[data-mic]');
    if (mc) { mic(mc.dataset.mic); return; }
    var wh = e.target.closest('[data-wheel]');
    if (wh) return openWheel(wh.dataset.wheel);
    var co = e.target.closest('[data-combo]');
    if (co) return openCombo(co.dataset.combo);
    var pk = e.target.closest('[data-pick]');
    if (pk) return openSheet(pk.dataset.pick);
    var dw = e.target.closest('[data-draw]');
    if (dw) return openDraw(dw.dataset.draw);
    var ad = e.target.closest('[data-add]');
    if (ad) return openAdd(ad.dataset.add);
    if (thumbTap(e)) return;
    var j = e.target.closest('[data-jump]');
    if (j) return jumpTo(j.dataset.jump);
    var g = e.target.closest('[data-go]');
    if (g) { here = g.dataset.go === 'photos' ? { id: 'photos', anchor: null } : { id: 'screen', i: Number(g.dataset.go), anchor: null }; errors = {}; return render(); }
    var ed = e.target.closest('[data-edit]');
    if (ed) {
      editing[ed.dataset.edit] = true;
      render();
      var input = $('f-' + ed.dataset.edit);
      if (input) input.focus();
    }
  });
  // A part of the car takes Enter and Space, as a button does.
  $('body').addEventListener('keydown', function (e) {
    var part = e.target.closest && e.target.closest('[data-part]');
    if (!part || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    part.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  $('body').addEventListener('input', function (e) {
    var t = e.target, d = t.dataset;
    if (d.bind) {
      draft[d.bind] = t.value;
      if (errors[d.bind]) { delete errors[d.bind]; var q0 = t.closest('.q'), er = q0 && q0.querySelector('.err'); if (er) er.remove(); }
      if (checked[d.bind]) delete checked[d.bind];
      delete problems[d.bind];
    } else if (d.detail) {
      var c = FIELD[d.detail].control, b = pillBase(c, value(d.detail));
      draft[d.detail] = t.value.trim() ? b + c.detail.joiner + t.value : b;
    } else if (d.mother) {
      setMother(d.mother, t.value);
    } else if (d.yt) {
      draft[d.yt] = t.value.trim() ? t.value : 'Yes';
    } else if (d.range) {
      var f = FIELD[d.range];
      draft[d.range] = Number(t.value);
      t.style.setProperty('--fill', sliderFill(f.control, draft[d.range]));
      var rv = $('rv-' + d.range);
      if (rv) { rv.textContent = sliderShown(f.control, draft[d.range]); rv.className = ''; void rv.offsetWidth; rv.className = 'bump'; }
      // A small tick under the thumb on a phone that can, every tenth of the way.
      var tenth = Math.floor((draft[d.range] - f.control.min) / Math.max(1, f.control.max - f.control.min) * 10);
      if (tenth !== lastTenth[d.range] && navigator.vibrate) { try { navigator.vibrate(6); } catch (x) { /* not allowed */ } }
      lastTenth[d.range] = tenth;
    }
  });
  $('sheet').addEventListener('click', function (e) {
    if (e.target.closest('[data-sheet-close]')) return closeSheet();
    var cell = e.target.closest('[data-cell]');
    if (!cell || !picking) return;
    draft[picking] = cell.dataset.cell;
    closeSheet();
  });
  $('wheelSheet').addEventListener('click', function (e) {
    if (e.target.closest('[data-wheel-close]')) return closeWheel();
    if (!wheel) return;
    var row = e.target.closest('[data-wi]');
    if (row) { row.parentNode.scrollTo({ top: Number(row.dataset.wi) * ROW, behavior: 'smooth' }); return; }
    if (e.target.closest('[data-wheel-clear]')) { draft[wheel.key] = ''; delete errors[wheel.key]; return closeWheel(); }
    if (e.target.closest('[data-wheel-done]')) {
      readWheels();
      if (wheelFuture()) return noteFuture();
      draft[wheel.key] = wheelValue(); delete errors[wheel.key]; closeWheel();
    }
  });
  $('comboSheet').addEventListener('click', function (e) {
    if (e.target.closest('[data-combo-close]')) return closeCombo();
    var row = e.target.closest('[data-co]');
    if (row) pickCombo(row.dataset.co);
  });
  $('comboInput').addEventListener('input', drawCombo);
  $('comboInput').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    var first = $('comboList').querySelector('[data-co]');
    if (first) pickCombo(first.dataset.co);
  });
  $('terms').addEventListener('click', function (e) {
    if (!e.target.closest('[data-agree]')) return;
    $('terms').hidden = true;
    V.terms = null;
    enqueue({ termsAccepted: true });
  });
  $('notice').addEventListener('click', function (e) {
    if (e.target.closest('[data-camok]')) { camLost = false; return drawNotice(); }
    if (e.target.closest('[data-keptok]')) { keptNote = false; return drawNotice(); }
    var b = e.target.closest('[data-fix]');
    if (b) goFix(b.dataset.fix);
  });
  $('next').addEventListener('click', next);
  $('back').addEventListener('click', back);
  // Turning the phone changes what fits. The keyboard opening doesn't: typing never moves a question to another step.
  // The user (13 Nov 2026): nor does the address bar. A phone's bar slides away as the client scrolls or pulls at the page,
  // and the window then changes height by a few lines: that redrew the step (and, once submitted, put the signing page back).
  // Only a new width (the phone turned) is a new screen; a step that is a little too tall for the new height just scrolls.
  var widthNow = window.innerWidth;
  window.addEventListener('resize', function () {
    if (window.innerWidth === widthNow) return;
    widthNow = window.innerWidth;
    if (V && !finished && !typing() && !sheetOpen()) { pageH = 0; render(); }
  });

  // ---- open --------------------------------------------------------------------------------------------------------
  // Was the camera open when this page was last closed? (Some phones close a page to make room for the camera.)
  (function () {
    var at = 0;
    try { at = Number(sessionStorage.getItem(CAM_KEY)) || 0; sessionStorage.removeItem(CAM_KEY); } catch (x) { /* no storage */ }
    camLost = !!at && Date.now() - at < 15 * 60 * 1000;
  })();
  api('/state').then(function (s) {
    V = s;
    adopt(s);
    if ($('brandTitle')) $('brandTitle').textContent = s.title;
    // The missing-items form with nothing left on it: everything came in some other way since the link went out.
    if (s.topUp && !s.screens.length && !s.evidence.length) {
      finished = true;
      $('foot').hidden = true; $('stopline').hidden = true;
      $('sec').textContent = '';
      $('body').innerHTML = doneHtml('Nothing more needed', 'We have everything we need from you for now. Tina will let you know on WhatsApp if anything else comes up.');
      return;
    }
    if (!s.detailsConfirmed) here = { id: 'details' };
    else {
      here = s.startAt >= s.screens.length ? { id: 'photos' } : { id: 'screen', i: s.startAt, anchor: anchorFor(s.startAt, function (f) { return A[f.key] === undefined && !NK[f.key]; }) };
      if (!route().some(function (x) { return sameStep(x, here); })) here = { id: 'photos' };
      // Back to where the camera was opened, not to the first question still blank.
      if (camLost) here = { id: 'photos' };
    }
    $('foot').hidden = false; $('stopline').hidden = !!s.broker;
    $('brokerbar').hidden = !s.broker;
    render();
    // What opens the form: read once, one tap, and straight on.
    if (s.terms) {
      $('termsTitle').textContent = s.terms.title;
      $('termsBody').innerHTML = s.terms.lines.map(function (l) { return '<p>' + esc(l) + '</p>'; }).join('');
      $('termsAgree').textContent = s.terms.agree;
      $('terms').hidden = false;
    }
  }).catch(function (e) {
    if (e.message === 'gone') return;
    $('body').innerHTML = '<p class="center help">The form could not be loaded. Please check your connection and refresh the page.</p>';
  });

  // ---- the keyboard never covers what's being typed (the user, 9 Nov 2026) -------------------------------------------
  // The form fits the part of the screen the keyboard leaves (a phone keeps the page its full height under the keyboard),
  // and the box being typed in comes to the middle of what's left.
  var vv = window.visualViewport;
  function fitScreen() {
    if (!vv) return;
    document.documentElement.style.setProperty('--vvh', Math.round(vv.height) + 'px');
    // iPhones move the whole page up to show the box; the form is already fitted, so the page goes back to the top.
    if (window.scrollY) window.scrollTo(0, 0);
  }
  function centreTyping() {
    var el = document.activeElement, body = $('body');
    if (!el || !body || !body.contains(el) || !/^(INPUT|TEXTAREA)$/.test(el.tagName) || /^(range|checkbox|radio|file|button)$/.test(el.type)) return;
    var b = body.getBoundingClientRect(), r = el.getBoundingClientRect();
    // A box taller than half of what's left shows from its top; anything else sits in the middle.
    body.scrollTop += r.height > b.height / 2 ? r.top - b.top - 12 : (r.top + r.height / 2) - (b.top + b.height / 2);
  }
  function keyboardMoved() { fitScreen(); centreTyping(); }
  if (vv) {
    vv.addEventListener('resize', keyboardMoved);
    vv.addEventListener('scroll', fitScreen);
    fitScreen();
  }
  // Some phones (and Android with resizes-content) say so on the window instead.
  window.addEventListener('resize', keyboardMoved);
  // Once now, and again when the keyboard has finished coming up.
  document.addEventListener('focusin', function () { setTimeout(centreTyping, 60); setTimeout(centreTyping, 400); });
})();
`;

/** The page for a link that works. */
export function claimFormPage(): string {
    return `${HEAD('Your claim form')}<body>
<div class="app" id="app">
  ${BRAND()}
  <div class="top">
    <div class="prog"><i id="prog"></i></div>
    <div class="sec" id="sec"></div>
  </div>
  <div class="brokerbar" id="brokerbar" hidden>You are filling in this claim form for your client. What you enter is saved on their claim. The client checks it and signs from their own link.</div>
  <div class="notice" id="notice" role="status" hidden></div>
  <main class="body" id="body"><div class="sk" style="width:62%"></div><div class="sk tall"></div><div class="sk tall"></div><div class="sk tall"></div><div class="sk" style="width:44%"></div></main>
  <div class="foot" id="foot" hidden><button type="button" id="back">Back</button><button type="button" class="go" id="next">Continue</button></div>
  <div class="stopline" id="stopline" hidden><button type="button" class="link" id="stopRem">Stop reminders</button></div>
  <div class="sheet" id="sheet" hidden>
    <div class="scrim" data-sheet-close></div>
    <div class="panel" role="dialog" aria-labelledby="sheetTitle">
      <div class="panel-head"><span id="sheetTitle"></span><button type="button" data-sheet-close aria-label="Close">✕</button></div>
      <div class="grid" id="sheetGrid"></div>
    </div>
  </div>
  <div class="sheet" id="wheelSheet" hidden>
    <div class="scrim" data-wheel-close></div>
    <div class="panel auto" role="dialog" aria-labelledby="wheelTitle">
      <div class="panel-head"><span id="wheelTitle"></span><button type="button" data-wheel-close aria-label="Close">✕</button></div>
      <div style="display:grid;gap:8px"><div class="wlabels" id="wheelLabels"></div><div class="wheels" id="wheels"></div></div>
      <p class="wnote" id="wheelNote" role="alert" hidden></p>
      <div class="wfoot"><button type="button" data-wheel-clear>Clear</button><button type="button" class="go" data-wheel-done>Done</button></div>
    </div>
  </div>
  <div class="sheet" id="comboSheet" hidden>
    <div class="panel full" role="dialog" aria-labelledby="comboTitle">
      <div class="panel-head"><span id="comboTitle"></span><button type="button" data-combo-close aria-label="Close">✕</button></div>
      <input class="inp" id="comboInput" autocomplete="off" autocapitalize="words">
      <div class="list" id="comboList"></div>
    </div>
  </div>
  <div class="sheet" id="addSheet" hidden>
    <div class="scrim" data-add-close></div>
    <div class="panel auto" role="dialog" aria-labelledby="addTitle">
      <div class="panel-head"><span id="addTitle"></span><button type="button" data-add-close aria-label="Close">✕</button></div>
      <div class="add-body" id="addBody"></div>
    </div>
  </div>
  <!-- The inputs the camera and the file picker answer to. They stay here, out of the steps, which are drawn again. -->
  <input class="sr" type="file" id="inCam" accept="image/*" capture="environment" tabindex="-1" aria-hidden="true">
  <input class="sr" type="file" id="inVid" accept="video/*" capture="environment" tabindex="-1" aria-hidden="true">
  <input class="sr" type="file" id="inFile" accept="image/*,application/pdf" multiple tabindex="-1" aria-hidden="true">
  <div class="sheet" id="drawSheet" hidden>
    <div class="panel full drawing" role="dialog" aria-labelledby="drawTitle">
      <div class="panel-head"><span id="drawTitle"></span><button type="button" id="drawClose" aria-label="Close">✕</button></div>
      <div class="draw-area"><canvas id="drawCanvas"></canvas><div class="draw-hint" id="drawHint"></div></div>
      <div class="draw-foot"><button type="button" id="drawUndo">Undo</button><button type="button" id="drawClear">Clear</button><button type="button" class="go" id="drawSave">Use this drawing</button></div>
    </div>
  </div>
  <div class="sheet" id="terms" hidden>
    <div class="scrim"></div>
    <div class="panel auto" role="dialog" aria-labelledby="termsTitle">
      <div class="panel-head"><span id="termsTitle"></span></div>
      <div class="terms" id="termsBody"></div>
      <button type="button" class="go" id="termsAgree" data-agree></button>
    </div>
  </div>
</div>
<script>${SCRIPT}</script>
</body></html>`;
}

const REFUSED: Record<LinkRefusal, { title: string; text: string; ok?: boolean }> = {
    'not-found': { title: 'This link does not work', text: 'Please check you opened the whole link, or ask Tina for a new one on WhatsApp.' },
    expired: { title: 'This link has expired', text: 'Links work for 7 days. Reply to Tina on WhatsApp and she will help you carry on.' },
    done: { title: 'Claim submitted', text: 'Thank you, we have your claim. Tina will message you on WhatsApp if anything else is needed.', ok: true },
    superseded: { title: 'There is a newer link', text: 'Please open the latest link Tina sent you.' },
};

/** TTTFG-5188: the same, for a link that went by email. */
const REFUSED_EMAILED: Partial<Record<LinkRefusal, { title: string; text: string; ok?: boolean }>> = {
    expired: { title: 'This link has expired', text: 'Links work for 7 days. Reply to our email and we will send you a new one.' },
    done: { title: 'Claim submitted', text: 'Thank you, we have your answers. We will email you with anything still needed and your form to sign.', ok: true },
    superseded: { title: 'There is a newer link', text: 'Please open the link in our latest email.' },
};

/** The page for a link that's done with, or doesn't work. `whatsApp`: Tina's number, for the way back. */
export function refusedPage(reason: LinkRefusal, whatsApp?: string | null, emailed?: boolean): string {
    const r: { title: string; text: string; ok?: boolean } = (emailed && REFUSED_EMAILED[reason]) || REFUSED[reason];
    const back = whatsApp && !emailed ? `<div class="foot"><a class="go" href="https://wa.me/${esc(whatsApp.replace(/\D/g, ''))}">Back to WhatsApp</a></div>` : '';
    const icon = r.ok ? '<div class="done-ic"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></div>' : '';
    return `${HEAD(r.title)}<body><div class="app">${BRAND()}<main class="body"><div class="center">${icon}<h1>${esc(r.title)}</h1><p class="help">${esc(r.text)}</p></div></main>${back}</div></body></html>`;
}
