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

    /* Sign-in page: a calm split layout with one clear authentication choice. */
    body:has(.signin-shell) { --canvas: #f1f3ed; --ink: #18251e; --muted: #627268; --line: #dce4dc; --accent: #28644d; --button-ink: #fff; background: #f1f3ed; }
    body:has(.signin-shell) main { width: min(100% - 2rem, 70rem); min-height: 100dvh; display: grid; align-items: center; padding-block: clamp(1rem, 5vh, 3.5rem); }
    body:has(.signin-shell) > main > .brand { display: none; }
    body:has(.signin-shell) .panel { padding: 0; border: 0; border-radius: 1.25rem; overflow: hidden; background: #fff; box-shadow: 0 24px 70px rgb(24 37 30 / 10%); }
    .signin-shell { display: grid; min-height: min(42rem, calc(100dvh - 3rem)); grid-template-columns: minmax(17rem, .86fr) minmax(24rem, 1.14fr); }
    .signin-brand { position: relative; display: flex; flex-direction: column; overflow: hidden; padding: clamp(1.5rem, 4vw, 3.25rem); color: #f5f7ef; background: #173e32; }
    .signin-brand::before, .signin-brand::after { position: absolute; content: ""; pointer-events: none; border: 1px solid rgb(216 238 209 / 12%); border-radius: 50%; }
    .signin-brand::before { width: 28rem; height: 28rem; right: -14rem; top: 13%; }
    .signin-brand::after { width: 19rem; height: 19rem; right: -9.5rem; top: 23%; }
    .signin-wordmark { position: relative; z-index: 1; display: inline-flex; align-items: center; gap: .7rem; width: fit-content; color: #f5f7ef; font-size: 1.15rem; font-weight: 750; letter-spacing: -.035em; text-decoration: none; }
    .signin-mark { display: grid; place-items: center; width: 2rem; height: 2rem; border: 1px solid rgb(255 255 255 / 28%); border-radius: .65rem; color: #173e32; background: #d8edc2; font-size: 1rem; font-weight: 850; }
    .signin-brand-copy { position: relative; z-index: 1; margin-top: clamp(2.5rem, 8vh, 5rem); max-width: 26rem; animation: signin-rise .55s both; }
    .signin-eyebrow, .signin-content-eyebrow { color: #a9caad; font-size: .72rem; font-weight: 760; letter-spacing: .13em; }
    .signin-brand-copy h2 { max-width: 14ch; margin: .8rem 0 0; font-size: clamp(2rem, 4vw, 3.15rem); line-height: 1.04; letter-spacing: -.06em; }
    .signin-brand-copy p { max-width: 31ch; margin-top: .9rem; color: #d0ded2; font-size: .98rem; }
    .signin-art { position: relative; z-index: 1; width: min(100%, 23rem); height: 14rem; margin: auto auto 1.1rem; }
    .signin-art-halo { position: absolute; inset: 2rem 1.5rem 0; border-radius: 50%; background: radial-gradient(ellipse, rgb(123 174 124 / 30%), transparent 68%); filter: blur(8px); }
    .signin-art-card { position: absolute; border: 1px solid rgb(255 255 255 / 17%); border-radius: .9rem; background: #f8faf4; box-shadow: 0 18px 45px rgb(0 0 0 / 19%); }
    .signin-art-card-back { width: 65%; height: 8rem; right: 7%; top: 1.2rem; transform: rotate(7deg); background: #bad2b4; opacity: .72; }
    .signin-art-card-front { width: 76%; height: 10.3rem; left: 8%; top: 2.2rem; padding: .85rem; transform: rotate(-3deg); animation: signin-float 5s ease-in-out infinite; }
    .signin-art-top { display: flex; gap: .25rem; padding-bottom: .55rem; border-bottom: 1px solid #e4eae1; }
    .signin-art-top span { width: .32rem; height: .32rem; border-radius: 50%; background: #a9bbab; }
    .signin-art-row { display: grid; grid-template-columns: 1fr 1.5fr .45fr; gap: .45rem; align-items: center; margin-top: .56rem; }
    .signin-art-row i, .signin-art-row b, .signin-art-row em { display: block; height: .32rem; border-radius: 2rem; background: #e4eae1; }
    .signin-art-row b { background: #cadaaf; }
    .signin-art-row em { background: #7bb18d; }
    .signin-art-chart { display: flex; align-items: end; gap: .28rem; height: 2.7rem; margin-top: .55rem; padding-inline: .2rem; }
    .signin-art-chart span { flex: 1; height: 42%; border-radius: .2rem .2rem 0 0; background: #8bb996; }
    .signin-art-chart span:nth-child(2), .signin-art-chart span:nth-child(6) { height: 65%; }
    .signin-art-chart span:nth-child(3), .signin-art-chart span:nth-child(5) { height: 50%; }
    .signin-art-chart span:nth-child(4), .signin-art-chart span:nth-child(7) { height: 90%; background: #367257; }
    .signin-art-note { position: absolute; right: 1%; bottom: .7rem; display: flex; align-items: center; gap: .5rem; padding: .55rem .8rem; border: 1px solid rgb(255 255 255 / 19%); border-radius: 99px; color: #e5eee3; background: rgb(28 70 54 / 88%); font-size: .72rem; box-shadow: 0 8px 20px rgb(0 0 0 / 16%); }
    .signin-art-dot, .signin-secure-dot { width: .45rem; height: .45rem; border-radius: 50%; background: #9fd294; box-shadow: 0 0 0 .2rem rgb(159 210 148 / 13%); }
    .signin-brand-foot { position: relative; z-index: 1; display: flex; align-items: center; gap: .65rem; color: #bdd0c0; font-size: .77rem; }
    .signin-content { display: grid; align-items: center; padding: clamp(1.5rem, 5vw, 4.5rem); background: #fff; }
    .signin-content-inner { width: min(100%, 28rem); margin-inline: auto; animation: signin-rise .45s .06s both; }
    .signin-content-eyebrow { color: #64816e; }
    .signin-content h1 { margin-top: .7rem; color: #1b2e24; font-size: clamp(1.8rem, 4vw, 2.35rem); letter-spacing: -.055em; }
    .signin-intro { margin-top: .7rem; color: #637268; }
    .signin-status { margin-top: 1rem; padding: .75rem .9rem; border: 1px solid #d8e6d8; border-radius: .7rem; color: #285b40; background: #f2f8ef; font-size: .9rem; }
    .signin-status[data-error="true"] { border-color: #efc7be; color: #963b2f; background: #fff5f1; }
    .signin-methods { display: grid; gap: .75rem; margin-top: 1.7rem; }
    .signin-method { display: grid; grid-template-columns: 2.7rem 1fr auto; align-items: center; gap: .9rem; width: 100%; min-height: 5rem; padding: .9rem 1rem; border: 1px solid #dce5dc; border-radius: .85rem; color: #20352a; text-align: left; background: #fff; transition: border-color .18s ease, box-shadow .18s ease, transform .18s ease, background .18s ease; }
    .signin-method:hover { transform: translateY(-2px); border-color: #8eaf98; background: #fbfdf9; box-shadow: 0 9px 24px rgb(27 62 44 / 8%); }
    .signin-method-icon { position: relative; display: grid; place-items: center; width: 2.65rem; height: 2.65rem; border-radius: .72rem; background: #edf5ed; }
    .signin-email-icon i { position: absolute; width: 1.1rem; height: .74rem; border: 1.5px solid #397556; border-radius: .2rem; }
    .signin-email-icon i:first-child::after { position: absolute; top: -.05rem; left: .1rem; width: .65rem; height: .65rem; border-right: 1.5px solid #397556; border-bottom: 1.5px solid #397556; content: ""; transform: rotate(45deg) scale(.55); }
    .signin-email-icon i:nth-child(2) { width: .45rem; height: .08rem; margin-top: .98rem; border: 0; background: #397556; }
    .signin-company-icon { grid-template-columns: repeat(2, .42rem); grid-template-rows: repeat(2, .42rem); gap: .17rem; }
    .signin-company-icon i { width: .42rem; height: .42rem; border-radius: .1rem; background: #438563; }
    .signin-company-icon i:nth-child(2) { background: #d0a44e; }
    .signin-company-icon i:nth-child(3) { background: #7198c0; }
    .signin-company-icon i:nth-child(4) { background: #be6d55; }
    .signin-method-copy { display: grid; gap: .16rem; }
    .signin-method-copy strong { font-size: .94rem; font-weight: 720; }
    .signin-method-copy small { color: #708078; font-size: .8rem; }
    .signin-method-arrow { color: #4c795f; font-size: 1.2rem; transition: transform .18s ease; }
    .signin-method:hover .signin-method-arrow { transform: translateX(3px); }
    .signin-detail { margin-top: 1.4rem; animation: signin-rise .28s both; }
    .signin-detail form { gap: 1rem; }
    .signin-field { display: grid; gap: .42rem; }
    .signin-field label { color: #26392e; font-size: .86rem; font-weight: 680; }
    .signin-field input { min-height: 3rem; border-color: #d5dfd6; border-radius: .65rem; padding: .7rem .8rem; color: #24362b; background: #fff; transition: border-color .18s ease, box-shadow .18s ease; }
    .signin-field input::placeholder { color: #9aa79d; }
    .signin-field input:focus { border-color: #4d8b65; box-shadow: 0 0 0 3px rgb(77 139 101 / 13%); outline: 0; }
    .signin-field small { color: #78877d; font-size: .77rem; }
    .signin-primary { display: flex; justify-content: center; align-items: center; gap: .55rem; width: 100%; min-height: 3.1rem; margin-top: .25rem; border: 0; border-radius: .68rem; color: #fff; background: #28644d; box-shadow: 0 5px 12px rgb(40 100 77 / 17%); transition: background .18s ease, transform .18s ease, box-shadow .18s ease; }
    .signin-primary:hover:not(:disabled) { transform: translateY(-1px); background: #20543f; box-shadow: 0 8px 18px rgb(40 100 77 / 22%); }
    .signin-switch-line { margin-top: 1.05rem; color: #718077; text-align: center; font-size: .85rem; }
    .signin-text-button, .signin-back { min-height: auto; padding: .15rem; border: 0; color: #28644d; background: transparent; font-size: .84rem; }
    .signin-text-button:hover, .signin-back:hover { text-decoration: underline; }
    .signin-back { display: block; margin: 1rem auto 0; color: #697a6d; font-size: .8rem; font-weight: 580; }
    .signin-sso-detail { text-align: center; }
    .signin-sso-symbol { display: flex; justify-content: center; align-items: center; gap: .28rem; width: 3.25rem; height: 3.25rem; margin: 0 auto 1rem; border-radius: 1rem; background: #edf5ed; }
    .signin-sso-symbol span { width: .5rem; height: .5rem; border-radius: .13rem; background: #438563; }
    .signin-sso-symbol span:nth-child(2) { background: #d0a44e; }
    .signin-sso-symbol span:nth-child(3) { background: #7198c0; }
    .signin-sso-detail h2 { margin: 0; color: #20352a; font-size: 1.12rem; letter-spacing: -.025em; }
    .signin-sso-detail p { max-width: 34ch; margin: .45rem auto 1.2rem; color: #697a70; font-size: .87rem; }
    .signin-privacy { margin-top: 1.65rem; color: #8a968e; text-align: center; font-size: .72rem; }
    @keyframes signin-rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes signin-float { 0%, 100% { transform: rotate(-3deg) translateY(0); } 50% { transform: rotate(-3deg) translateY(-5px); } }
    @media (max-width: 760px) {
      body:has(.signin-shell) main { width: min(100% - 1rem, 38rem); padding-block: .5rem; }
      body:has(.signin-shell) .panel { border-radius: .95rem; }
      .signin-shell { min-height: auto; grid-template-columns: 1fr; }
      .signin-brand { min-height: 10rem; padding: 1.15rem 1.35rem; }
      .signin-brand-copy { margin-top: 1.25rem; }
      .signin-brand-copy h2 { max-width: 18ch; margin-top: .4rem; font-size: 1.55rem; }
      .signin-brand-copy p, .signin-art, .signin-brand-foot { display: none; }
      .signin-content { padding: 1.7rem clamp(1.1rem, 6vw, 2rem) 1.3rem; }
    }
    @media (max-width: 420px) {
      .signin-method { grid-template-columns: 2.35rem 1fr auto; gap: .65rem; padding-inline: .7rem; }
      .signin-method-icon { width: 2.35rem; height: 2.35rem; }
      .signin-method-copy strong { font-size: .87rem; }
      .signin-method-copy small { font-size: .74rem; }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { scroll-behavior: auto !important; animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; }
    }

    /* OAuth company selection follows the compact, high-contrast chooser design. */
    body:has(.company-picker) { --canvas: #090909; --panel: #171717; --field: #090909; --ink: #f5f5f5; --muted: #a3a3a3; --line: #303030; --accent: #d4d4d4; --button-ink: #111; background: #090909; }
    body:has(.company-picker) main { width: min(100% - 2rem, 48rem); min-height: 100dvh; display: grid; align-content: center; padding-block: 2rem; }
    body:has(.company-picker) > main > .brand { display: none; }
    body:has(.company-picker) .panel { padding: clamp(1.4rem, 5vw, 3rem); border-color: #303030; border-radius: 1.25rem; background: #171717; box-shadow: 0 24px 80px rgb(0 0 0 / 38%); animation: company-picker-enter .32s ease-out both; }
    .company-picker h1 { font-size: clamp(1.55rem, 4vw, 2rem); font-weight: 680; letter-spacing: -.035em; }
    .company-picker .intro { margin: .65rem 0 2rem; font-size: clamp(.96rem, 2.4vw, 1.12rem); }
    .company-options { display: grid; gap: .75rem; margin: 0; padding: 0; list-style: none; }
    .company-option { display: flex; align-items: center; justify-content: space-between; width: 100%; min-height: 4.1rem; padding: .8rem 1rem; border: 1px solid #292929; border-radius: .75rem; color: #f5f5f5; text-align: left; font-size: 1.04rem; font-weight: 560; background: #090909; transition: border-color .16s ease, background .16s ease, transform .16s ease; }
    .company-option:hover:not(:disabled) { transform: translateY(-1px); border-color: #666; background: #111; }
    .company-option:disabled { cursor: wait; opacity: .68; }
    .company-option-arrow { color: #a3a3a3; font-size: 1.25rem; transition: transform .16s ease; }
    .company-option:hover .company-option-arrow { transform: translateX(3px); }
    .company-option-static { min-height: 3.7rem; display: flex; align-items: center; padding: .75rem 1rem; border: 1px solid #292929; border-radius: .75rem; color: #f5f5f5; background: #090909; }
    body:has(.company-picker) .status { margin-top: 1rem; color: #fca5a5; font-size: .9rem; }
    @keyframes company-picker-enter { from { opacity: 0; transform: translateY(7px); } to { opacity: 1; transform: translateY(0); } }
    @media (max-width: 520px) {
      body:has(.company-picker) main { width: min(100% - 1.25rem, 32rem); }
      body:has(.company-picker) .panel { padding: 1.35rem; border-radius: 1rem; }
      .company-picker .intro { margin-bottom: 1.4rem; }
      .company-option { min-height: 3.7rem; }
    }
    /* Why: The requested black and blue identity should be consistent across sign-in and company selection. */
    /* Kyun: Requested black aur blue identity sign-in aur company selection dono par aik jaisi honi chahiye. */
    /* Does: Replaces the older green surfaces with dark ink, electric blue actions, and stronger contrast. */
    /* Kya karta hai: Purane green surfaces ko dark ink, blue actions aur behtar contrast se badalta hai. */
    /* If removed: The pages return to mixed green and gray styles and the role chooser loses its hierarchy. */
    /* Agar hata dein: Pages mixed green/gray style par laut jayenge aur role chooser ki hierarchy khatam hogi. */
    :root { color-scheme: dark; --canvas: #050914; --panel: #0d1526; --field: #101c30; --ink: #f1f7ff; --muted: #a7bad3; --line: #294064; --accent: #4c9fff; --button-ink: #04101f; --error: #ff9caa; }
    body { background: radial-gradient(circle at 82% 6%, #113465 0, transparent 30%), radial-gradient(circle at 5% 94%, #0b2350 0, transparent 35%), #050914; }
    .panel { border-color: #24395c; border-radius: 1.15rem; box-shadow: 0 25px 80px rgb(0 0 0 / 30%); }
    .brand-mark { background: #4c9fff; color: #071323; }
    .primary { background: #4c9fff; color: #071323; }
    a, .secondary { color: #7ebaff; }
    body:has(.signin-shell) { --canvas: #050914; --ink: #f1f7ff; --muted: #a7bad3; --line: #294064; --accent: #4c9fff; --button-ink: #04101f; background: #050914; }
    body:has(.signin-shell) .panel { border: 1px solid #25416a; border-radius: 1.5rem; background: #0d1526; box-shadow: 0 35px 105px rgb(0 0 0 / 48%), 0 0 0 1px rgb(84 156 255 / 10%); }
    .signin-brand { background: radial-gradient(circle at 74% 73%, #153d79, transparent 42%), linear-gradient(155deg, #030712, #0b1d3b 75%, #07122a); }
    .signin-brand::before, .signin-brand::after { border-color: rgb(100 169 255 / 19%); animation: blue-orbit 11s linear infinite; }
    .signin-brand::after { animation-direction: reverse; animation-duration: 15s; }
    .signin-wordmark, .signin-brand-copy h2 { color: #f1f7ff; }
    .signin-mark { color: #061225; border-color: #a9d4ff; background: #6ab2ff; box-shadow: 0 0 24px rgb(58 148 255 / 30%); }
    .signin-eyebrow, .signin-content-eyebrow { color: #76baff; }
    .signin-brand-copy p, .signin-brand-foot { color: #b6cbea; }
    .signin-art-halo { background: radial-gradient(ellipse, rgb(40 130 255 / 42%), transparent 68%); }
    .signin-art-card { border-color: rgb(151 202 255 / 22%); box-shadow: 0 22px 55px rgb(0 0 0 / 36%); }
    .signin-art-card-back { background: #1b477d; }
    .signin-art-card-front { background: #d8eaff; }
    .signin-art-top { border-color: #a4c8f3; }
    .signin-art-top span, .signin-art-row i { background: #9cbce0; }
    .signin-art-row b { background: #6eb4ff; }
    .signin-art-row em, .signin-art-chart span { background: #317fd7; }
    .signin-art-chart span:nth-child(4), .signin-art-chart span:nth-child(7) { background: #0a3975; }
    .signin-art-note { color: #dceeff; background: #0b2548; }
    .signin-art-dot, .signin-secure-dot { background: #57b0ff; box-shadow: 0 0 0 .2rem rgb(74 160 255 / 16%), 0 0 16px #57b0ff; }
    .signin-content { background: radial-gradient(circle at 100% 0, rgb(24 70 130 / 20%), transparent 45%), #0d1526; }
    .signin-content h1, .signin-sso-detail h2 { color: #f1f7ff; }
    .signin-intro, .signin-switch-line, .signin-privacy, .signin-sso-detail p { color: #a7bad3; }
    .signin-status { border-color: #345b8e; color: #b7dbff; background: #132846; }
    .signin-status[data-error="true"] { border-color: #87394b; color: #ffabb7; background: #321b2a; }
    .signin-method { color: #f1f7ff; border-color: #29466d; background: #0e1c31; }
    .signin-method:hover { border-color: #58a6ff; background: #122b4f; box-shadow: 0 12px 32px rgb(36 126 248 / 16%); transform: translateY(-4px); }
    .signin-method-icon, .signin-sso-symbol { background: #17345a; }
    .signin-email-icon i { border-color: #82c1ff; }
    .signin-email-icon i:first-child::after { border-color: #82c1ff; }
    .signin-email-icon i:nth-child(2), .signin-company-icon i { background: #57aaff; }
    .signin-company-icon i:nth-child(2) { background: #a3d0ff; }
    .signin-company-icon i:nth-child(3) { background: #2b74c6; }
    .signin-company-icon i:nth-child(4) { background: #c0e0ff; }
    .signin-method-copy small, .signin-field small { color: #a9bfdb; }
    .signin-method-arrow { color: #76baff; }
    .signin-field label { color: #d7e9ff; }
    .signin-field input { color: #f1f7ff; border-color: #35537b; background: #09182c; }
    .signin-field input::placeholder { color: #7891b2; }
    .signin-field input:focus { border-color: #70b6ff; box-shadow: 0 0 0 3px rgb(78 162 255 / 18%); }
    .signin-primary { color: #061325; background: #60aeff; box-shadow: 0 10px 26px rgb(46 132 247 / 25%); }
    .signin-primary:hover:not(:disabled) { color: #04101e; background: #92c9ff; box-shadow: 0 16px 36px rgb(46 132 247 / 32%); }
    .signin-text-button, .signin-back { color: #8bc4ff; }
    .signin-sso-symbol span { background: #6cb3ff; }
    .signin-sso-symbol span:nth-child(2) { background: #aacfff; }
    .signin-sso-symbol span:nth-child(3) { background: #387bd4; }

    /* Why: Role selection needs a clear reveal from identity to matching company cards. */
    /* Kyun: Role selection par identity se matching company cards tak saaf transition chahiye. */
    /* Does: Styles Admin/Member choices and animates the revealed list and hover feedback. */
    /* Kya karta hai: Admin/Member choices style karta hai aur list reveal aur hover feedback animate karta hai. */
    /* If removed: The new buttons and revealed cards become visually indistinguishable. */
    /* Agar hata dein: Naye buttons aur revealed cards aik doosray se alag nazar nahi aayenge. */
    body:has(.company-picker) { --canvas: #050914; --panel: #0d1526; --ink: #f1f7ff; --muted: #a7bad3; --line: #294064; --accent: #4c9fff; --button-ink: #04101f; background: radial-gradient(circle at 50% -12%, #153d78, transparent 48%), #050914; }
    body:has(.company-picker) main { width: min(100% - 2rem, 54rem); }
    body:has(.company-picker) .panel { border-color: #29466d; background: linear-gradient(145deg, #101d32, #091322); box-shadow: 0 30px 90px rgb(0 0 0 / 48%), 0 0 40px rgb(43 124 242 / 10%); }
    .company-picker-kicker { color: #77baff; font-size: .72rem; font-weight: 780; letter-spacing: .16em; }
    .company-picker h1 { margin-top: .6rem; font-size: clamp(2rem, 5vw, 3rem); }
    .company-picker .intro { margin-bottom: 1.4rem; color: #a7bad3; }
    .company-picker .intro strong { color: #d7eaff; font-weight: 650; overflow-wrap: anywhere; }
    .role-choices { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .85rem; }
    .role-choice { display: grid; gap: .45rem; width: 100%; min-height: 9rem; padding: 1.15rem; border: 1px solid #35547d; border-radius: 1rem; color: #eaf4ff; text-align: left; background: #0a1a2f; transition: transform .25s, border-color .25s, box-shadow .25s, background .25s; }
    .role-choice:hover:not(:disabled), .role-choice.is-selected { transform: translateY(-4px); border-color: #6bb7ff; background: #102d50; box-shadow: 0 14px 36px rgb(23 94 194 / 22%); }
    .role-choice:disabled { cursor: not-allowed; opacity: .48; }
    .role-choice-top { display: flex; align-items: center; justify-content: space-between; gap: .5rem; font-size: 1.2rem; }
    .role-badge { display: inline-block; padding: .2rem .5rem; border: 1px solid #4d8bd3; border-radius: 99px; color: #add7ff; background: #14345a; font-size: .68rem; font-weight: 760; letter-spacing: .04em; text-transform: uppercase; }
    .role-email { color: #c7dcf5; font-size: .87rem; overflow-wrap: anywhere; }
    .role-count { align-self: end; color: #83baff; font-size: .82rem; }
    .company-results { margin-top: 1.55rem; padding: 1.2rem; border: 1px solid #2d4b75; border-radius: 1rem; background: #08172a; animation: company-reveal .38s cubic-bezier(.2,.8,.2,1) both; }
    .company-results h2 { margin: 0; font-size: 1.15rem; }
    .company-results > p { margin: .25rem 0 1rem; color: #9eb8d9; font-size: .88rem; }
    .company-option { border-color: #294970; color: #f1f7ff; background: #10223c; }
    .company-option:hover:not(:disabled) { border-color: #68b6ff; background: #173b68; transform: translateX(4px); }
    .company-option-main { display: grid; gap: .2rem; min-width: 0; }
    .company-option-main small { display: flex; align-items: center; flex-wrap: wrap; gap: .4rem; color: #abc4e3; font-size: .76rem; overflow-wrap: anywhere; }
    .company-option-arrow { color: #8ec7ff; }
    .company-help { margin-top: 1.2rem; color: #9eb8d9; font-size: .85rem; }
    .company-picker .status:not([data-error="true"]) { color: #95ccff; }
    @keyframes blue-orbit { 50% { transform: translateY(-14px) rotate(8deg); opacity: .55; } }
    @keyframes company-reveal { from { opacity: 0; transform: translateY(14px) scale(.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
    @media (max-width: 620px) { .role-choices { grid-template-columns: 1fr; } .role-choice { min-height: 7.5rem; } }
    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; scroll-behavior: auto !important; } }
    /* Why: Every linked Stockroom HTML page needs the same plain dark-black canvas. */
    /* Kyun: Har linked Stockroom HTML page ko aik jaisa sada dark-black background chahiye. */
    /* Does: Covers home, sign-in, company selection, consent, and invitation pages without changing their cards. */
    /* Kya karta hai: Home, sign-in, company selection, consent aur invitation pages ka background black karta hai; cards wohi rehte hain. */
    /* If removed: Earlier page-specific blue gradients and lighter backgrounds return. */
    /* Agar hata dein: Purane page-specific blue gradients aur halkay backgrounds wapas aa jayenge. */
    html, body, body:has(.signin-shell), body:has(.company-picker) { background: #050505; }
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

