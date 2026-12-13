export const DASHBOARD_CSS = `
:root {
  color-scheme: light;
  --paper: #f6f7f9; --ink: #1d2430; --muted: #5a6475; --line: #d8dde6;
  --chalk: #2c5b8f; --chalk-soft: #e3ecf6; --mark: #b3412f; --mark-soft: #f6e4e0;
  --ok: #2f7a4f; --ok-soft: #e1f0e7; --dot: rgba(44,91,143,.10);
  --f-body: "PingFang SC","Noto Sans SC","Microsoft YaHei",system-ui,sans-serif;
  --f-head: "Songti SC","Noto Serif SC","STSong",serif;
  --bg: var(--paper); --panel: var(--paper); --accent: var(--chalk); --accent-soft: var(--chalk-soft);
  --warn: var(--mark); --warn-soft: var(--mark-soft); --done: var(--ok); --done-soft: var(--ok-soft);
  --pause: var(--muted); --pause-soft: var(--paper); --mentor: var(--chalk); --mentor-soft: var(--chalk-soft);
  --user: var(--mark); --user-soft: var(--mark-soft); --external: var(--chalk); --external-soft: var(--chalk-soft);
  --code: var(--chalk-soft); --shadow: none;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --paper: #12161c; --ink: #e4e8ef; --muted: #9aa4b5; --line: #2a3240;
    --chalk: #8db6e6; --chalk-soft: #1b2a3d; --mark: #ec8b78; --mark-soft: #3a201b;
    --ok: #7cc89b; --ok-soft: #173025; --dot: rgba(141,182,230,.08);
  }
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --paper: #12161c; --ink: #e4e8ef; --muted: #9aa4b5; --line: #2a3240;
  --chalk: #8db6e6; --chalk-soft: #1b2a3d; --mark: #ec8b78; --mark-soft: #3a201b;
  --ok: #7cc89b; --ok-soft: #173025; --dot: rgba(141,182,230,.08);
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 16px/1.75 var(--f-body); overflow-x: hidden; background-image: radial-gradient(var(--dot) 1px, transparent 1px); background-size: 20px 20px; }
button, input, textarea, select { font: inherit; max-width: 100%; min-width: 0; }
button { cursor: pointer; }
img, svg { max-width: 100%; }
h1, h2, h3, h4, h5, h6 { font-family: var(--f-head); line-height: 1.35; overflow-wrap: anywhere; }
h1, h2 { text-wrap: balance; }
h1, h1.title { margin: 0; font-size: clamp(1.7rem, 4.5vw, 2.2rem); }
h2 { margin: 0 0 16px; font-size: 1.35rem; }
p { margin: 0 0 .9em; }
a { color: var(--chalk); }
header.top { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; padding: 12px 20px; border-bottom: 1px solid var(--line); background: var(--paper); position: sticky; top: 0; z-index: 5; }
header.top .brand { font-family: var(--f-head); font-weight: 700; font-size: 1.1rem; }
header.top .meta { color: var(--muted); font-size: .9rem; margin-left: auto; }
header.top button { background: none; border: 1px solid var(--line); color: var(--ink); border-radius: 6px; padding: 3px 9px; font: inherit; font-size: .85rem; }
nav.tabsnav { display: flex; gap: 4px; margin-left: 12px; flex-wrap: wrap; min-width: 0; }
nav.tabsnav button.on { background: var(--chalk-soft); color: var(--chalk); border-color: var(--chalk); }
.layout { display: grid; grid-template-columns: 260px minmax(0, 1fr); min-height: calc(100vh - 64px); }
aside { border-right: 1px solid var(--line); padding: 24px 12px; min-width: 0; overflow-y: auto; }
.project { display: block; width: 100%; text-align: left; background: transparent; border: 0; border-left: 3px solid transparent; border-radius: 0; padding: 12px; margin-bottom: 12px; color: inherit; font: inherit; }
.project.active { border-left-color: var(--chalk); }
.project:hover { background: var(--chalk-soft); }
.project .row { display: flex; align-items: center; gap: 8px; }
.project .name { font-weight: 500; min-width: 0; overflow-wrap: anywhere; }
.project .main { color: var(--muted); font-size: .9rem; margin-top: 4px; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.project .foot { color: var(--muted); font-size: .9rem; margin-top: 6px; }
.overview-link { display: block; width: 100%; text-align: left; background: transparent; border: 0; color: var(--muted); border-radius: 6px; padding: 8px 12px; margin-bottom: 20px; font: inherit; font-size: .9rem; }
.overview-link:hover, .overview-link:focus-visible, .overview-link.on { color: var(--chalk); background: var(--chalk-soft); }
select.mobile { display: none; }
main { padding: 40px 32px 72px; min-width: 0; width: 100%; max-width: 1120px; margin: 0 auto; }
.project-page { max-width: 760px; }
.empty { color: var(--muted); padding: 40px 0; }
.note, .path { color: var(--muted); font-size: .9rem; margin-top: 6px; overflow-wrap: anywhere; }
.path { font-family: ui-monospace, Menlo, monospace; }
section { margin-bottom: 40px; min-width: 0; }
section > h2 { display: flex; align-items: baseline; flex-wrap: wrap; gap: 12px; }
h2 .sub, h3.sub3 .sub { font-family: var(--f-body); color: var(--muted); font-size: .9rem; font-weight: 400; }
.section-label { font-family: var(--f-body); font-size: .8rem; color: var(--chalk); letter-spacing: .08em; font-weight: 700; }
.card { min-width: 0; padding: 16px 0; background: transparent; border: 0; border-radius: 0; box-shadow: none; }
.chip { display: inline-block; font-family: var(--f-body); font-size: .78rem; padding: 1px 8px; border-radius: 999px; font-weight: 500; max-width: 100%; overflow-wrap: anywhere; }
.chip.ongoing, .chip.mentor, .chip.external, .chip.ours { background: var(--chalk-soft); color: var(--chalk); }
.chip.completed { background: var(--ok-soft); color: var(--ok); }
.chip.user { background: var(--mark-soft); color: var(--mark); }
.chip.paused, .chip.none, .chip.other, .chip.host, .chip.candidate { background: var(--paper); color: var(--muted); }
.overview { display: grid; gap: 40px; }
.overview-section { margin-bottom: 0; }
.attention { display: grid; gap: 12px; border-left: 3px solid var(--mark); background: var(--mark-soft); padding: 16px 20px; border-radius: 6px; }
.attention-item { min-width: 0; padding: 0; color: inherit; font: inherit; text-align: left; background: transparent; border: 0; overflow-wrap: anywhere; }
.attention-item:focus-visible, .project:focus-visible { outline: 2px solid var(--chalk); outline-offset: 2px; }
.attention-item .attention-text { margin-top: 4px; }
.overview-projects { display: grid; }
.overview-project { display: grid; gap: 12px; width: 100%; text-align: left; color: inherit; background: transparent; border: 0; border-bottom: 1px solid var(--line); border-radius: 0; padding: 24px 0 32px; font: inherit; }
.overview-project:first-child { padding-top: 8px; }
.overview-project:last-child { border-bottom: 0; }
.overview-project:hover .name { color: var(--chalk); }
.overview-project:focus-visible { outline: 2px solid var(--chalk); outline-offset: 4px; }
.overview-project-main { display: grid; gap: 12px; min-width: 0; }
.overview-project > div { min-width: 0; overflow-wrap: anywhere; }
.overview-project .heading { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.overview-project .name { font-family: var(--f-head); font-size: 1.2rem; font-weight: 700; }
.overview-project .stage-title { color: var(--muted); font-size: .9rem; }
.overview-project .k { display: block; color: var(--muted); font-size: .85rem; margin-bottom: 4px; }
.overview-project .doing, .overview-project .progress { font-size: 1rem; font-weight: 400; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.overview-project .next { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 12px; align-items: baseline; }
.overview-project .next .k { color: var(--chalk); background: var(--chalk-soft); padding: 1px 8px; border-radius: 4px; }
.overview-project .next .v { font-weight: 400; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.overview-next { display: grid; gap: 12px; min-width: 0; }
.overview-next-row { display: grid; grid-template-columns: minmax(140px, .35fr) minmax(0, 1fr); gap: 16px; padding: 16px 0; border-bottom: 1px solid var(--line); }
.overview-next-row span, .overview-blocker { color: var(--muted); font-size: .9rem; overflow-wrap: anywhere; }
.project-heading { display: grid; gap: 10px; margin-bottom: 40px; }
.project-heading .note { margin: 0; }
.owner-page { display: flex; flex-direction: column; gap: 44px; max-width: 788px; overflow-wrap: anywhere; }
.owner-page > .project-heading, .owner-page > .project-decision, .owner-page > .page-section { margin: 0; }
.owner-page h1 { font-size: clamp(1.7rem, 4.5vw, 2.3rem); }
.owner-page .lead { margin: 0; font-size: 1.06rem; color: var(--muted); max-width: 62ch; }
.page-section { display: flex; flex-direction: column; gap: 16px; }
.page-section > h2, .page-section p { margin: 0; }
.page-goal { border: 1.5px dashed var(--chalk); background: var(--chalk-soft); border-radius: 6px; padding: 18px 20px; font-size: 1.08rem; line-height: 1.8; }
.page-quotes { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.page-quotes li { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 10px; min-width: 0; font-size: .95rem; }
.page-quotes .date { white-space: nowrap; color: var(--muted); font: .85rem/1.9 ui-monospace, Menlo, monospace; }
.page-path.tl { margin: 0 0 0 6px; }
.page-path.tl > li { display: flex; flex-direction: column; gap: 4px; }
.page-result { display: inline-block; margin-left: 6px; padding: 1px 8px; max-width: 100%; vertical-align: 1px; border-radius: 999px; background: var(--chalk-soft); color: var(--chalk); font-size: .78rem; font-weight: 500; }
.page-cause { border-left: 3px solid var(--mark); padding: 4px 0 4px 16px; display: grid; gap: 8px; min-width: 0; }
.page-cause h3 { margin: 0; font-size: 1.05rem; }
.page-numbers { display: flex; flex-wrap: wrap; gap: 12px; min-width: 0; }
.page-number { flex: 1 1 170px; min-width: 0; border: 1px solid var(--line); border-radius: 6px; padding: 12px 14px; background: var(--paper); }
.page-number .value { font: 700 1.5rem/1.75 ui-monospace, Menlo, monospace; font-variant-numeric: tabular-nums; }
.page-number .label { color: var(--muted); font-size: .8rem; letter-spacing: .06em; }
.page-number .note { margin: 0; font-size: .88rem; }
.page-holds { display: grid; gap: 6px; margin: 0; padding-left: 1.2em; }
.page-steps { display: grid; gap: 14px; margin: 0; padding: 0; list-style: none; counter-reset: page-step; }
.page-steps > li { display: grid; grid-template-columns: 2.2em minmax(0, 1fr); gap: 10px; min-width: 0; }
.page-steps > li::before { counter-increment: page-step; content: counter(page-step); width: 1.9em; height: 1.9em; border-radius: 50%; border: 1.5px solid var(--chalk); color: var(--chalk); display: grid; place-items: center; font-size: .9rem; font-weight: 700; }
.page-steps > li > div { min-width: 0; }
.page-steps strong { display: block; }
.page-branches { display: grid; gap: 10px; margin-top: 6px; }
.page-branches > div { border-radius: 4px; padding: 8px 10px; background: var(--chalk-soft); font-size: .9rem; }
.page-decided { display: flex; flex-wrap: wrap; gap: 8px; margin: 0; padding: 0; list-style: none; }
.page-decided li { display: flex; gap: 6px; align-items: baseline; min-width: 0; max-width: 100%; font-size: .85rem; border: 1px solid var(--ok); border-radius: 999px; padding: 3px 12px; color: var(--ok); background: var(--paper); }
.page-decided li > span { min-width: 0; }
.page-details.details-panel { margin: 0; border-top: 1px solid var(--line); padding-top: 14px; min-width: 0; }
.page-details.details-panel > summary { padding: 0; font-family: var(--f-body); font-size: .9rem; }
.page-details > .details-body { padding-top: 24px; }
.page-details > summary:focus-visible { outline: 2px solid var(--chalk); outline-offset: 4px; }
.overview-page .doing { -webkit-line-clamp: 2; }
.overview-page .next .k { margin-bottom: 0; }
.project-decision { margin: 0 0 40px; }
.project-decision h2 { margin: 0; font-size: 1.2rem; color: var(--mark); }
.project-decision.attention { border-right: 0; }
.prose { white-space: pre-wrap; overflow-wrap: anywhere; }
.plain-summary { display: grid; grid-template-columns: 7.5em minmax(0, 1fr); gap: 12px 16px; margin: 0; }
.plain-summary dt { color: var(--muted); font-size: .9rem; }
.plain-summary dd { margin: 0; min-width: 0; }
.research-history, .topic-comparison { min-width: 0; }
.research-synthesis { margin: 0; }
.reading { font-size: 1rem; line-height: 1.75; overflow-wrap: anywhere; }
.history-timeline { margin: 40px 0; }
.history-origin { margin: 16px 0; color: var(--muted); font-size: .9rem; }
.history-origin h3, .history-questions h3 { margin: 0 0 12px; font-size: 1.2rem; }
.tl { display: grid; gap: 0; padding: 0; margin: 16px 0 0 6px; list-style: none; border-left: 2px solid var(--line); }
.tl > li { position: relative; padding: 0 0 22px 22px; min-width: 0; }
.tl > li::before { content: ""; position: absolute; left: -7px; top: .55em; width: 12px; height: 12px; border-radius: 50%; background: var(--paper); border: 2px solid var(--chalk); }
.tl > li.now::before { background: var(--chalk); }
.tl .when { font-size: .85rem; color: var(--chalk); font-weight: 700; letter-spacing: .04em; }
.tl .what { font-size: 1rem; font-weight: 500; }
.tl .res { color: var(--muted); font-size: .95rem; font-weight: 400; }
.history-stage > summary { position: relative; display: grid; gap: 4px; padding-right: 24px; color: var(--ink); list-style: none; overflow-wrap: anywhere; }
.history-stage > summary::-webkit-details-marker { display: none; }
.history-stage > summary::after { content: "＋"; position: absolute; right: 0; top: 0; color: var(--muted); }
.history-stage[open] > summary::after { content: "−"; }
.history-stage > summary:focus-visible { outline: 2px solid var(--chalk); outline-offset: 4px; }
.history-stage .chip { margin-left: 8px; }
.stage-heading { display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; }
.stage-heading h3 { margin: 0; font-size: 1.2rem; }
.history-field { margin-top: 16px; min-width: 0; }
.history-field .k { color: var(--muted); font-size: .85rem; margin-bottom: 4px; }
.history-methods { display: grid; gap: 24px; margin-top: 24px; }
.history-method { min-width: 0; padding-left: 16px; border-left: 2px solid var(--line); }
.history-method h4 { margin: 0; font-size: 1.05rem; }
.history-questions { margin: 40px 0 0; }
.history-questions ul, .topic-comparison ul { margin: 0; padding-left: 1.2em; }
.history-questions li { margin: 6px 0; }
.details-panel { margin: 0 0 16px; }
.details-panel > summary { font-family: var(--f-head); font-size: 1.2rem; padding: 12px 0; }
.details-panel > .details-body { padding-bottom: 4px; }
.tablewrap { overflow: hidden; min-width: 0; max-width: 100%; border: 0; margin: 16px 0; }
table { border-collapse: collapse; width: 100%; max-width: 100%; table-layout: fixed; font-size: .93rem; }
th, td { min-width: 0 !important; max-width: none; padding: 9px 12px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: normal; overflow-wrap: anywhere; word-break: break-word; }
th { color: var(--muted); font-size: .8rem; font-weight: 500; letter-spacing: .05em; }
tr:last-child td { border-bottom: none; }
tr.latest td { background: var(--chalk-soft); }
td.num { font-variant-numeric: tabular-nums; }
table.wrap td { min-width: 0 !important; max-width: none; }
table.wrap td:first-child { white-space: normal !important; }
.md h1, .md h2 { font-size: 1.35rem; margin: 40px 0 16px; }
.md h3 { font-size: 1.2rem; margin: 32px 0 12px; }
.md h4, .md h5, .md h6 { font-size: 1.05rem; margin: 24px 0 12px; }
.md p { margin: .9em 0; }
.md ul, .md ol { margin: .9em 0; padding-left: 1.4em; }
.md li { margin: 6px 0; }
.md code { background: var(--code); padding: 1px 5px; border-radius: 4px; font-family: ui-monospace, Menlo, monospace; font-size: .85em; }
.md pre { background: var(--code); padding: 12px 16px; border-radius: 6px; overflow: visible; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
.md pre code { background: none; padding: 0; white-space: inherit; overflow-wrap: inherit; word-break: inherit; }
.md blockquote { margin: .9em 0; padding: 4px 0 4px 16px; border-left: 3px solid var(--line); color: var(--muted); }
.md table { margin: 0; }
.reading.md > :first-child { margin-top: 0; }
.reading.md > :last-child { margin-bottom: 0; }
details summary { cursor: pointer; color: var(--muted); }
h3.sub3 { font-size: 1.05rem; margin: 24px 0 12px; display: flex; align-items: baseline; gap: 12px; }
.pending li { margin: 6px 0; }
.warnbox { border-left: 3px solid var(--mark); background: var(--mark-soft); color: var(--mark); padding: 16px; margin-bottom: 16px; font-weight: 400; }
.mainline { margin: 16px 0 24px; }
.mainline .label, .tile .k { display: block; color: var(--muted); font-size: .85rem; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); gap: 20px; margin-bottom: 24px; }
.tile { min-width: 0; padding: 12px 0; }
.tile .v { font-size: 1.1rem; margin-top: 4px; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.action-summary { display: grid; gap: 16px; margin: 16px 0 24px; }
.action-summary .action { border-left: 3px solid var(--chalk); padding: 8px 16px; }
.action-summary .action.wait { border-color: var(--mark); background: var(--mark-soft); }
.action-summary .k { display: block; color: var(--muted); font-size: .85rem; margin-bottom: 4px; }
.round { min-width: 0; border-bottom: 1px solid var(--line); margin-bottom: 16px; }
.round .head { display: flex; align-items: center; gap: 12px; padding: 12px 0; flex-wrap: wrap; }
.round .no { font-weight: 700; }
.round .rtitle { flex: 1 1 200px; min-width: 0; overflow-wrap: anywhere; }
.round .time { color: var(--muted); font-size: .9rem; }
.tabs { display: inline-flex; flex-wrap: wrap; gap: 6px; }
.tabs button { border: 1px solid var(--line); background: none; color: var(--ink); border-radius: 6px; padding: 2px 9px; font: inherit; font-size: .85rem; }
.tabs button.on { background: var(--chalk-soft); color: var(--chalk); border-color: var(--chalk); }
.tabs button:disabled { opacity: .45; cursor: default; }
.round .body { padding: 16px 0; }
.round.current { border-color: var(--chalk); }
.hero { display: grid; gap: 16px; margin: 16px 0 40px; }
.hero .label, .hero .facts { color: var(--muted); font-size: .9rem; }
.hero .goal, .hero .state, .hero .facts { min-width: 0; overflow-wrap: anywhere; }
.hero .goal { font-size: 1.08rem; font-weight: 400; }
.hero .facts { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.hero .state { margin-top: 0; }
.method-design { display: grid; gap: 16px; }
.method-design .card { padding: 12px 0; }
.method-design .argument { min-width: 0; padding: 12px 0; overflow-wrap: anywhere; }
.method-design h3 { font-size: 1.05rem; margin: 0 0 8px; }
.method-design .text { white-space: pre-wrap; overflow-wrap: anywhere; }
.now:not(li) { padding: 16px 0; }
.now:not(li) .what { font-size: 1rem; font-weight: 500; margin: 4px 0 12px; }
.grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 16px; }
.box { min-width: 0; padding: 12px 0; overflow-wrap: anywhere; }
.box .k { color: var(--muted); font-size: .85rem; margin-bottom: 4px; }
.box.expect { border-left: 3px solid var(--chalk); padding-left: 16px; }
.box.actual { border-left: 3px solid var(--chalk); padding-left: 16px; }
.box.missing { color: var(--muted); }
.timeline { position: relative; padding-left: 22px; }
.timeline::before { content: ""; position: absolute; left: 7px; top: 6px; bottom: 6px; width: 2px; background: var(--line); }
.tl .dot { position: absolute; left: -20px; top: 14px; width: 12px; height: 12px; border-radius: 50%; background: var(--paper); border: 2px solid var(--muted); }
.tl.done .dot { border-color: var(--ok); background: var(--ok-soft); }
.tl.running .dot { border-color: var(--chalk); background: var(--chalk); }
.tl .round { margin-bottom: 0; }
.tl .lines { padding: 0 0 12px; display: grid; gap: 4px; }
.tl .lines .k { color: var(--muted); font-size: .85rem; margin-right: 6px; }
.more { display: block; margin-top: 8px; }
dl.kv { display: grid; grid-template-columns: 7.5em minmax(0, 1fr); gap: 12px 16px; margin: 0; }
dl.kv dt { color: var(--muted); font-size: .9rem; }
dl.kv dd { margin: 0; overflow-wrap: anywhere; }
.candidate-card > details { margin-top: 16px; }
.candidate-card > .prose { margin: 0; }
.candidate-comparison { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 24px; margin: 24px 0; }
.candidate-card { min-width: 0; padding: 16px 0; border-top: 1px solid var(--line); }
.candidate-card h3 { font-size: 1.2rem; margin: 0 0 16px; overflow-wrap: anywhere; }
.paper { padding: 20px 0; border-bottom: 1px solid var(--line); min-width: 0; }
.paper:last-child { border-bottom: 0; }
.paper a { color: var(--chalk); font-weight: 500; text-decoration: none; overflow-wrap: anywhere; }
.paper a:hover { text-decoration: underline; }
.paper .why, .paper .judge { color: var(--muted); font-size: .9rem; margin-top: 4px; }
.paper .abs { font-size: .9rem; margin-top: 8px; color: var(--muted); }
.paper .takeaway { margin: 8px 0; font-size: 1rem; }
.form { display: grid; gap: 16px; }
.form label { display: grid; gap: 6px; font-size: .9rem; color: var(--muted); }
.form input[type=text], .form input[type=url], .form input[type=password], .form input[type=number], .form textarea, .form select { font: inherit; font-size: 1rem; color: var(--ink); background: var(--paper); border: 1px solid var(--line); border-radius: 6px; padding: 9px 12px; width: 100%; }
.form textarea { min-height: 84px; resize: vertical; }
.form .row2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr)); gap: 16px; }
.btn { border: 1px solid var(--line); background: var(--paper); color: var(--ink); border-radius: 6px; padding: 6px 12px; font: inherit; font-size: .9rem; }
.btn.primary { background: var(--chalk); border-color: var(--chalk); color: var(--paper); }
.btn.danger { color: var(--mark); }
.btns { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.reg { display: flex; gap: 12px; align-items: center; padding: 12px 0; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.reg:last-child { border-bottom: 0; }
.reg .p { flex: 1 1 260px; font-family: ui-monospace, Menlo, monospace; font-size: .9rem; overflow-wrap: anywhere; }
.group { padding: 12px 0; font-size: .85rem; font-weight: 500; color: var(--muted); border-bottom: 1px solid var(--line); }
.group.overlap, .group.pending { color: var(--mark); }
.group.baseline { color: var(--muted); }
.group.borrow { color: var(--chalk); }
.library { margin-top: 24px; }
.library h2 { font-size: 1.35rem; margin: 0 0 16px; display: flex; align-items: baseline; gap: 12px; }
.library .btns { margin-bottom: 12px; }
tr.cardrow { cursor: pointer; }
tr.cardrow:hover td { background: var(--chalk-soft); }
.badge-draft { display: inline-block; font-size: .78rem; padding: 1px 8px; border-radius: 999px; background: var(--paper); color: var(--muted); margin-left: 6px; }
.framework-panel { min-width: 0; margin: 24px 0 40px; }
.framework-panel.stale { opacity: .62; filter: grayscale(.35); }
.framework-panel .framework-head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.framework-toolbar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin: 16px 0; }
.framework-toolbar .btn.on { background: var(--chalk-soft); color: var(--chalk); border-color: var(--chalk); }
.framework-switches { display: flex; gap: 6px; flex-wrap: wrap; }
.framework-path { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; color: var(--muted); font-size: .9rem; margin: 12px 0 16px; overflow-wrap: anywhere; }
.framework-path button { border: 0; padding: 0; background: none; color: var(--chalk); font: inherit; overflow-wrap: anywhere; }
.framework-flow { min-width: 0; display: grid; gap: 12px; }
.framework-mainline { min-width: 0; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; align-items: stretch; }
.framework-mainline > .framework-node:not(:last-child)::after { content: "→"; position: absolute; right: -13px; top: 50%; transform: translateY(-50%); color: var(--muted); z-index: 1; }
.framework-training { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); max-width: 360px; margin: 0 auto; }
.framework-training-links { display: flex; gap: 6px; justify-content: center; flex-wrap: wrap; color: var(--muted); font-size: .8rem; line-height: 1.4; text-align: center; }
.framework-training-links span { padding: 2px 6px; border: 1px dashed var(--line); border-radius: 999px; }
.framework-node { position: relative; min-width: 0; width: 100%; text-align: left; color: inherit; background: var(--paper); border: 1px solid var(--line); border-radius: 6px; padding: 12px; font: inherit; cursor: pointer; overflow-wrap: anywhere; word-break: break-word; }
.framework-node:hover, .framework-node:focus-visible { border-color: var(--chalk); outline: 2px solid var(--chalk-soft); outline-offset: 1px; }
.framework-node.no-children { cursor: default; }
.framework-node.no-children:hover { border-color: var(--line); outline: none; }
.framework-node.ours-node { border-color: var(--chalk); background: var(--chalk-soft); }
.framework-node.reused { opacity: .62; }
.framework-node.changed, .framework-node.new { border-color: var(--chalk); }
.framework-node.replaced { border-color: var(--muted); }
.framework-node.selected { outline: 2px solid var(--chalk); }
.framework-node.dimmed { opacity: .35; }
.framework-node .framework-name { display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; font-weight: 500; }
.framework-node .framework-text { margin-top: 6px; color: var(--muted); font-size: .9rem; font-weight: 400; white-space: pre-wrap; }
.framework-node .framework-marks { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 8px; }
.framework-mark { display: inline-block; padding: 1px 6px; border-radius: 999px; border: 1px solid var(--line); background: var(--paper); color: var(--muted); font-size: .78rem; font-weight: 500; }
.framework-mark.external { color: var(--chalk); border-color: var(--chalk); }
.framework-mark.candidate { color: var(--muted); border-color: var(--line); background: transparent; }
.framework-mark.ours { color: var(--paper); border-color: var(--chalk); background: var(--chalk); }
.framework-mark.inside { border-style: dashed; }
.framework-mark.highlight { outline: 2px solid var(--chalk-soft); }
.framework-node .framework-relation { display: inline-block; color: var(--chalk); font-size: .8rem; font-weight: 500; }
.framework-children { min-width: 0; display: grid; gap: 12px; margin: 4px 0 0 18px; padding-left: 12px; border-left: 2px solid var(--line); }
.framework-details { display: grid; gap: 16px; min-width: 0; margin-top: 24px; }
.framework-details .argument { min-width: 0; padding: 12px 0; overflow-wrap: anywhere; }
.framework-details .argument h3 { margin: 0 0 12px; font-size: 1.05rem; }
.framework-details .framework-work-line { padding: 12px 0; border-top: 1px solid var(--line); }
.framework-details .framework-work-line:first-child { border-top: 0; padding-top: 0; }
.framework-raw { margin-top: 12px; }
#backToTop { position: fixed; right: 16px; bottom: calc(16px + env(safe-area-inset-bottom)); z-index: 6; width: 44px; height: 44px; border: 1px solid var(--line); border-radius: 6px; background: var(--paper); color: var(--ink); font: inherit; font-size: 24px; line-height: 1; }
#backToTop:hover { border-color: var(--chalk); background: var(--chalk-soft); }
#backToTop:focus-visible { outline: 2px solid var(--chalk); outline-offset: 3px; }
#toast { position: fixed; right: 16px; bottom: calc(76px + env(safe-area-inset-bottom)); z-index: 7; background: var(--ink); color: var(--paper); padding: 8px 14px; border-radius: 6px; font-size: .9rem; opacity: 0; transition: opacity .2s; pointer-events: none; max-width: calc(100vw - 32px); overflow-wrap: anywhere; }
#toast.show { opacity: 1; }
body.login { min-height: 100vh; display: grid; place-items: center; padding: 16px; }
.login-form { width: min(360px, 100%); padding: 24px 0; display: grid; gap: 16px; }
.login-form h1 { font-size: 1.7rem; }
.login-form p { margin: 0; color: var(--muted); font-size: .9rem; }
.login-form input { width: 100%; padding: 10px 12px; border: 1px solid var(--line); border-radius: 6px; background: var(--paper); color: var(--ink); }
.login-form button { width: 100%; padding: 10px; border: 0; border-radius: 6px; background: var(--chalk); color: var(--paper); }
.login-form .bad { color: var(--mark); font-size: .9rem; }
@media (max-width: 820px) {
  header.top { padding: 12px 16px; gap: 8px; }
  header.top .brand { flex: 1 1 auto; }
  header.top .meta { order: 3; flex: 1 1 100%; margin-left: 0; }
  nav.tabsnav { order: 4; flex: 1 1 100%; margin-left: 0; padding-bottom: 2px; }
  nav.tabsnav button { flex: none; }
  .layout { grid-template-columns: 1fr; }
  aside { display: none; }
  select.mobile { display: block; width: calc(100% - 32px); margin: 16px 16px 0; padding: 8px; font: inherit; background: var(--paper); color: var(--ink); border: 1px solid var(--line); border-radius: 6px; }
  main { padding: 32px 16px 80px; }
}
@media (max-width: 720px) {
  .framework-mainline { grid-template-columns: 1fr; }
  .framework-mainline > .framework-node:not(:last-child)::after { content: "↓"; right: auto; left: 50%; top: auto; bottom: -15px; transform: translateX(-50%); }
  .framework-training { max-width: none; order: -1; }
  .framework-training-links { justify-content: stretch; }
  .framework-training-links span { flex: 1 1 180px; }
  .framework-children { margin-left: 10px; padding-left: 9px; }
}
@media (max-width: 560px) {
  main { padding: 24px 16px 80px; }
  .plain-summary, dl.kv, .overview-next-row { grid-template-columns: 1fr; gap: 4px; }
  .plain-summary dd, dl.kv dd { margin-bottom: 12px; }
  th, td { padding: 9px 7px; }
  .tl > li { padding-left: 16px; }
  .page-quotes li { grid-template-columns: minmax(0, 1fr); gap: 0; }
  .page-number { flex-basis: 100%; }
  .page-goal { padding: 16px; }
  .page-result { margin-left: 4px; }
  .attention { padding: 16px; }
  header.top button { padding: 3px 7px; }
}
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;
