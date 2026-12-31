/**
 * Design tokens and component styles. Inspired by the "Vercel" style of styles.refero.design:
 * disciplined monochrome, Geist Sans + Geist Mono, hairline rings instead of shadows, 6 px radius,
 * compact density. One addition: amber and red for "to check" and "failed" statuses, which the
 * reference style does not define.
 */
export const styles = /* css */ `
:root {
  --paper: #fafafa; --white: #ffffff; --hairline: #ebebeb; --ash: #c9c9c9; --smoke: #a8a8a8;
  --stone: #666666; --charcoal: #4d4d4d; --obsidian: #171717;
  --green: #297a3a; --green-bg: #ebf5ed; --amber: #8a4b00; --amber-bg: #fdf3e3; --red: #b42318; --red-bg: #fdecea;
  --sans: 'Geist', 'Inter', system-ui, -apple-system, sans-serif;
  --mono: 'Geist Mono', 'JetBrains Mono', ui-monospace, monospace;
  --ring: 0 0 0 1px rgba(0,0,0,.08), 0 0 0 2px var(--paper);
  --radius: 6px;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--paper); color: var(--obsidian); font: 400 14px/1.43 var(--sans);
  font-feature-settings: 'calt' 0, 'rlig', 'ss11'; -webkit-font-smoothing: antialiased; }
a { color: var(--obsidian); text-underline-offset: 3px; }
a:hover { color: var(--charcoal); }
:focus-visible { outline: 2px solid var(--obsidian); outline-offset: 2px; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

/* templates */
.topbar { position: sticky; top: 0; z-index: 10; height: 64px; display: flex; align-items: center; gap: 24px;
  padding: 0 24px; background: color-mix(in srgb, var(--paper) 85%, transparent); backdrop-filter: blur(20px); }
.wordmark { display: inline-flex; align-items: center; gap: 8px; font-weight: 500; font-size: 16px; text-decoration: none; letter-spacing: -.01em; }
.wordmark svg { width: 16px; height: 16px; }
.topbar .meta { margin-left: auto; }
.container { max-width: 1120px; margin: 0 auto; padding: 32px 24px 96px; }
.page-head { margin: 8px 0 32px; max-width: 720px; }
.page-head h1 { margin: 12px 0 0; font-size: 30px; line-height: 1.1; letter-spacing: -1.5px; font-weight: 450; }
.page-head p { margin: 12px 0 0; color: var(--charcoal); font-size: 16px; line-height: 1.5; }
.stack { display: grid; gap: 16px; }

/* atoms */
.eyebrow, .mono { font-family: var(--mono); font-size: 11px; line-height: 1.5; letter-spacing: .071em; text-transform: uppercase; }
.eyebrow { color: var(--obsidian); }
.mono { color: var(--stone); }
.muted { color: var(--stone); }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 36px; padding: 0 14px;
  border: 0; border-radius: var(--radius); font: 400 14px/1 var(--sans); cursor: pointer; text-decoration: none; white-space: nowrap; }
.btn-primary { background: var(--obsidian); color: var(--white); }
.btn-primary:hover { background: #333; color: var(--white); }
.btn-ghost { background: var(--white); color: var(--charcoal); box-shadow: 0 0 0 1px var(--hairline); }
.btn-ghost:hover { color: var(--obsidian); box-shadow: 0 0 0 1px var(--ash); }
.btn-danger { background: var(--white); color: var(--red); box-shadow: 0 0 0 1px var(--hairline); }
.btn-danger:hover { box-shadow: 0 0 0 1px var(--red); }
.btn-sm { min-height: 30px; padding: 0 10px; font-size: 13px; }
.input, .select { width: 100%; min-height: 38px; padding: 8px 12px; border: 0; border-radius: var(--radius); background: var(--white);
  box-shadow: 0 0 0 1px var(--hairline); color: var(--obsidian); font: 400 14px/1.43 var(--sans); }
.input::placeholder { color: var(--smoke); }
.input:hover, .select:hover { box-shadow: 0 0 0 1px var(--ash); }
.input:focus, .select:focus { outline: none; box-shadow: 0 0 0 1px var(--obsidian); }
.file { font: 400 13px var(--sans); color: var(--charcoal); max-width: 100%; }
.file::file-selector-button { margin-right: 10px; padding: 6px 10px; border: 0; border-radius: var(--radius); background: var(--white);
  box-shadow: 0 0 0 1px var(--hairline); font: inherit; color: var(--obsidian); cursor: pointer; }
.badge { display: inline-flex; align-items: center; gap: 6px; min-height: 22px; padding: 4px 8px; border-radius: 11px; line-height: 1.3;
  font: 500 11px/1 var(--mono); letter-spacing: .04em; text-transform: uppercase; background: var(--paper); color: var(--charcoal); box-shadow: 0 0 0 1px var(--hairline); }
.badge::before { content: ''; flex: none; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.badge-success { background: var(--green-bg); color: var(--green); box-shadow: none; }
.badge-warning { background: var(--amber-bg); color: var(--amber); box-shadow: none; }
.badge-danger { background: var(--red-bg); color: var(--red); box-shadow: none; }

/* molecules */
.field { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; min-width: 0; }
.field .hint { font-size: 12px; color: var(--stone); }
.form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; align-items: start; }
/* The submit cell lines up with the inputs, under the label row. */
.form-grid > .form-action { padding-top: 23px; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.flash { display: flex; gap: 10px; align-items: flex-start; padding: 12px 16px; border-radius: var(--radius); font-size: 14px; }
.flash-success { background: var(--green-bg); color: var(--green); }
.flash-danger { background: var(--red-bg); color: var(--red); }
.flash b { font-weight: 500; }

/* organisms */
.card { background: var(--white); border-radius: var(--radius); box-shadow: var(--ring); padding: 20px; min-width: 0; }
.card-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
.card-head h2 { margin: 6px 0 0; font-size: 18px; line-height: 1.3; letter-spacing: -.4px; font-weight: 500; }
.card-head p { margin: 4px 0 0; color: var(--charcoal); }
.table-wrap { overflow-x: auto; margin: 0 -20px; padding: 0 20px; }
.table { width: 100%; border-collapse: collapse; }
.table th { text-align: left; padding: 0 12px 10px 0; font: 400 11px/1.5 var(--mono); letter-spacing: .071em; text-transform: uppercase; color: var(--stone); }
.table td { padding: 12px 12px 12px 0; border-top: 1px solid var(--hairline); vertical-align: top; overflow-wrap: anywhere; }
.table .empty { color: var(--stone); }
/* column-reverse keeps the thread scrolled to its latest message, without JavaScript. */
.chat-scroll { display: flex; flex-direction: column-reverse; max-height: 520px; overflow-y: auto; border-radius: var(--radius);
  background: var(--paper); box-shadow: inset 0 0 0 1px var(--hairline); }
.chat { display: flex; flex-direction: column; gap: 8px; padding: 16px; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0; }
.chips .btn { white-space: normal; text-align: left; line-height: 1.35; padding-block: 7px; max-width: 100%; }
.bubble { max-width: 80%; padding: 10px 12px; border-radius: 10px; white-space: pre-wrap; line-height: 1.5; }
.bubble.in { align-self: flex-start; background: var(--white); box-shadow: 0 0 0 1px var(--hairline); }
.bubble.out { align-self: flex-end; background: var(--obsidian); color: var(--white); }
.bubble .meta { display: block; margin-top: 4px; font: 400 10px/1 var(--mono); letter-spacing: .05em; text-transform: uppercase; opacity: .6; }
.bubble .note { display: block; margin-top: 8px; padding-top: 7px; border-top: 1px solid rgba(128,128,128,.4);
  font: 400 12px/1.4 var(--mono); opacity: .85; }
.typing i { display: inline-block; width: 5px; height: 5px; margin-left: 4px; border-radius: 50%; background: currentColor;
  animation: typing 1s infinite ease-in-out; }
.typing i:first-of-type { margin-left: 8px; }
.typing i:nth-of-type(2) { animation-delay: .15s; }
.typing i:nth-of-type(3) { animation-delay: .3s; }
@keyframes typing { 0%, 60%, 100% { opacity: .3; transform: none; } 30% { opacity: 1; transform: translateY(-3px); } }
@media (prefers-reduced-motion: reduce) { .typing i { animation: none; } }
.chat-empty { color: var(--stone); text-align: center; padding: 24px 0; }

@media (max-width: 640px) {
  .container { padding: 20px 16px 64px; }
  .topbar { padding: 0 16px; }
  .page-head h1 { font-size: 26px; letter-spacing: -1px; }
  .card { padding: 16px; }
  .table-wrap { margin: 0 -16px; padding: 0 16px; }
  .bubble { max-width: 92%; }
  .form-grid > .form-action { padding-top: 0; }
  /* Tables become stacked cards: each cell shows its column name. */
  .table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  .table, .table tbody, .table tr, .table td { display: block; width: 100% !important; }
  .table tr { padding: 12px 0; border-top: 1px solid var(--hairline); }
  .table td { border: 0; padding: 4px 0; }
  .table td[data-label]::before { content: attr(data-label); display: block; margin-bottom: 2px;
    font: 400 10px/1.5 var(--mono); letter-spacing: .071em; text-transform: uppercase; color: var(--stone); }
}
`;
