import { escapeHtml, htmlResponse } from "./html";

export function authLayout(title: string, content: string, script = "", status = 200) {
  return htmlResponse(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} | Stockroom</title>
  <style>
    :root {
      color-scheme: light dark;
      --canvas: #eef0e9;
      --panel: #f9faf5;
      --field: #fdfef9;
      --ink: #20271c;
      --muted: #495546;
      --line: #7d897a;
      --accent: #315633;
      --button-ink: #f6fbf0;
      --error: #9c3128;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --canvas: #1b211a;
        --panel: #252d23;
        --field: #1e251c;
        --ink: #edf1e8;
        --muted: #bfcab9;
        --line: #899885;
        --accent: #bddeab;
        --button-ink: #172312;
        --error: #ffb7ac;
      }
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    body { margin: 0; min-height: 100dvh; background: var(--canvas); color: var(--ink); font: 1rem/1.5 system-ui, sans-serif; }
    main { width: min(100% - 2rem, 32rem); margin-inline: auto; padding-block: clamp(1.5rem, 8vh, 5rem) 2rem; }
    .brand { display: inline-flex; align-items: center; gap: .65rem; margin-bottom: 1rem; font-weight: 740; color: var(--ink); text-decoration: none; }
    .brand-mark { display: grid; place-items: center; inline-size: 1.85rem; block-size: 1.85rem; border-radius: .5rem; background: var(--accent); color: var(--button-ink); font-size: .95rem; }
    .panel { border: 1px solid var(--line); border-radius: .5rem; background: var(--panel); padding: clamp(1.25rem, 5vw, 2.5rem); }
    h1 { margin: 0; font-size: clamp(1.9rem, 7vw, 2.65rem); line-height: 1.12; letter-spacing: -.055em; }
    p { margin: .65rem 0 0; }
    .intro { margin-bottom: 1.6rem; color: var(--muted); }
    form, .field { display: grid; gap: .95rem; }
    .field { gap: .35rem; }
    label { font-weight: 650; }
    input:not([type="hidden"]), select, button { font: inherit; border-radius: .5rem; min-height: 2.85rem; }
    input:not([type="hidden"]), select { width: 100%; border: 1px solid var(--line); padding: .55rem .7rem; color: var(--ink); background: var(--field); }
    small { color: var(--muted); }
    button { cursor: pointer; font-weight: 690; border: 1px solid var(--accent); padding: .6rem .85rem; }
    button:disabled { cursor: wait; opacity: .72; }
    .primary { background: var(--accent); color: var(--button-ink); }
    .primary:active:not(:disabled) { transform: translateY(1px); }
    .secondary { margin-top: 1rem; background: transparent; color: var(--accent); }
    .actions { display: flex; flex-wrap: wrap; gap: .65rem; }
    .actions button { flex: 1 1 8rem; }
    .actions .secondary { margin-top: 0; }
    a { color: var(--accent); }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
    .status[data-error="true"] { color: var(--error); }
    .companies { list-style: none; padding: 0; margin: 0; }
    .companies li + li { border-top: 1px solid var(--line); margin-top: .8rem; padding-top: .8rem; }
    .companies code { display: block; overflow-wrap: anywhere; margin-top: .25rem; color: var(--accent); font-size: .93rem; user-select: all; }
  </style>
</head>
<body>
  <main>
    <a class="brand" href="/"><span class="brand-mark" aria-hidden="true">S</span>Stockroom</a>
    <section class="panel">${content}</section>
  </main>
  ${script ? `<script>${script}</script>` : ""}
</body>
</html>`, status);
}
