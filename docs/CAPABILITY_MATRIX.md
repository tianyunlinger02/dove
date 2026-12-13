# Capability matrix

A one-page map of what Dove provides on each surface. Each row links to the page that describes it in full. Roles and capabilities add no personas, stages or permissions; bounded requests keep their scope.

## Skills

All ten complete capability contracts share the canonical `src/core/command-manifest.mjs`. The first seven below are flat user-facing shortcuts. `communicate`, `collaborate` and `mainline-switch` are independent internal methods: loaded in full on demand, not user commands and not reduced to resident paragraphs. The operating manual retains their timing and loading pointers, along with host responsibilities and user decision boundaries.

| User-facing Skill | What it helps with |
|---|---|
| `dove.research` | Form candidates whose importance, novelty and feasibility belong to the same contribution. Before selection, do not implement and ask before extra runs. After selection, turn the rationale into implementation, evidence and the next investment. |
| `dove.status` | Read-only. Check current sources if the synthesis lags. Separate recent activity from the worthwhile contribution, its positive basis, the main difficulty and a way forward that preserves the full goal. Answer narrower questions directly. |
| `dove.source` | Find what existing work establishes and which mechanisms and implementations can be borrowed, verify citations and claims, and accumulate question-led full-text notes in `papers/<id>.md`. |
| `dove.experiment` | Test grounded expectations at a decisive scale. Distinguish external competitiveness, value over a direct approach, the mechanism’s effect and its limits. Use results to revise the method and investment. |
| `dove.draft` | Write and revise the authoritative manuscript from evidence, group related work from the paper library, export verified BibTeX, respond to reviews with evidence-backed revisions, and run delivery checks along the real build path. |
| `dove.figure` | Gather real materials, draw, inspect and deliver figures, captions and editable sources; compare revisions and the whole set at printed widths. |
| `dove.review` | In a fresh evidence-bounded context: scientific paper review, a language-and-layout comparison audit, or a cold read of the compiled PDF; kept distinct from author self-check and delivery checks. |

| Internal capability | What it helps with |
|---|---|
| `communicate` | Understand the person's question and purpose, define work at the needed depth with relevant user words and materials, then synthesize returned work to answer the original question. This is the single method for delegation and return, used by default for complex requests, consequential delegation, integrating returned work and formal delivery. Dreamer reads the same method for project explanations. |
| `collaborate` | On demand, discover authorized live project contexts, read relevant conversations and artifacts, relay a bounded message and distinguish location, paste, submission, queue evidence and actual response. The `dove collaborate inspect\|paste` CLI remains available. |
| `mainline-switch` | After the user explicitly abandons the old mainline or settles a new problem, complete the existing identity, round-pointer, framework, evaluation and lesson transition, then apply normal Dreamer timing to substantive changes. A pause or a method/component change is not a topic change. |

User invocation forms are in [Usage](USAGE.md#entry-modes); full internal-method paths and host visibility mechanisms are in [Installation](INSTALL.md#internal-capability-loading).

## Host integration

| Host | Guidance and Skills | Native integration |
|---|---|---|
| `claude` (default) | `.claude/rules/dove.md`; seven flat `/dove:*` shortcuts; full internal native Skills with `user-invocable: false` | Four `.claude/agents/*.md` roles (`dove`, `dove-mentor`, `dove-check`, `dove-dreamer`); project `.mcp.json`; SessionStart, UserPromptSubmit, SubagentStart and Stop hooks; conditional external status line |
| `codex` | Managed root `AGENTS.md` block pointing to `.dove/install/OPERATING_MANUAL.md`; seven `$dove-*` Skills in `.agents/skills/` (shared with pi); full internal methods in `.dove/install/COMMUNICATE.md`, `COLLABORATE.md` and `MAINLINE_SWITCH.md` | The four roles in `.codex/agents/*.toml`; project MCP blocks in `.codex/config.toml`; SessionStart, UserPromptSubmit, SubagentStart and Stop in `.codex/hooks.json`, active after project trust and `/hooks` approval; conditional native basic footer |
| `pi` | Manual appended to the system prompt on every prompt by `.pi/extensions/dove/index.ts`; seven `/skill:dove-*` Skills in `.agents/skills/` (shared with Codex); the same full internal methods under `.dove/install/` | The extension supplies session-start, per-prompt, compaction and Stop hooks; `dove_agent` for fresh role contexts; `dove_paper_search` and `dove_web`; a status widget |
| `dsh` | Manual in `AGENTS.local.md`; seven user-facing Skills and three full internal native Skills with `user-invocable: false` in `.dsh/skills/` | `.dsh/hooks.json` (SessionStart, UserPromptSubmit, Stop) through the Claude Code hooks bridge; fresh role subagents with shared role files; MCP lives in the dsh profile |

Exact files, activation and ownership: [Installation](INSTALL.md#what-each-host-receives).

## Surfaces

| Surface | What it provides | Details |
|---|---|---|
| Operating manual | Host responsibility, division of work, seven operating moments, five kinds of user decisions, when to continue or stop, reporting and records. Handoffs, reminders and reassignment grant no permission. | [Usage](USAGE.md#what-the-host-reads-and-when) |
| Collaboration preferences | Short positive preferences from `DOVE_COLLABORATION_PREFERENCES`; the full author-preference document is a separate reference | [Usage](USAGE.md#what-the-host-reads-and-when) |
| Research standard | One definition per concept, in subsections: researcher stance, research dependencies, problem and contribution, positioning, evidence and unknowns, method design and implementation, evidence and experiments, work review; the hooks point to relevant sections by record stage | [Usage](USAGE.md#what-the-host-reads-and-when) |
| SessionStart / UserPromptSubmit | Startup and recovery prioritize the goal, current evidence and recent handoff, then the dated argument and useful experience. Ordinary messages get incremental context; exact pointers and reminders share the final budget. | [Usage](USAGE.md#what-the-host-reads-and-when) |
| Stop hook | Stage pointers and conditional continuation reminders after handback, round completion or a cooldown. The actual request, plan/read-only limits, user stops and permissions take precedence. | [Usage](USAGE.md#turn-end-the-stop-hook) |
| Computed record facts | Brief/result pairs by round number and full stage name, evidence with its own provenance, reply presence, overrun and stall by distinct round. Not authorization, an argument-row score or a scientific decision. | [Usage](USAGE.md#what-dove-computes) |
| `dove` | Within authorization, investigate, implement on the project trunk or a branch, run appropriate short checks and return evidence and design differences in one pass. Read-only work stays read-only. Also an optional Claude main-session entrance. | [Usage](USAGE.md#technical-collaborator) |
| `dove-mentor` | Fresh, independent judgment of the full goal, strongest alternatives and next investment; may run short read-only diagnostics on existing data. Called at four specific moments, at most once per day for the same stall. | [Usage](USAGE.md#mentor) |
| `dove-check` | Fresh read-only checks before high-cost runs or locked manuscript comparisons, before adopting positive or negative core findings, and before delivering a complete paper. May verify existing outputs by short calculations. | [Usage](USAGE.md#independent-work-review) |
| `dove-dreamer` | Native synthesis of substantive changes on authorized research days, at most once a day without blocking work. Publishes the argument, history, reusable insights and reader views in one batch; no separate text API. | [Usage](USAGE.md#dream-tidying-what-the-project-learned) |
| Review Skill | Explicit mode and allowed materials in a fresh context; no persistent paper-review agent or model-launching CLI | [Usage](USAGE.md#paper-review-and-cold-reading), [contexts](INSTALL.md#native-roles-and-review-contexts) |
| Claude status line | Session facts and mainline; this round, its aim, flags and the main metric; project path. Codex uses its native footer plus `$dove-status` or the dashboard | [Installation](INSTALL.md#status-line) |
| Paper-search / Exa MCP | Native project declarations on Claude/Codex, not trust, access approval or connectivity evidence | [Installation](INSTALL.md#external-source-tools) |
| User originals / research synthesis | Shared Claude, Codex and pi message adapter, including verified queued human input; source and event identity stay distinct from authority. Activity statistics still mainly cover Claude/Codex; other hosts need source-labeled supplied materials where unsupported | [Usage](USAGE.md#mentor-materials) |
| Collaboration helper | Read-only `inspect` and identity-rechecked literal `paste`; no Enter, retry, UI-safety inference or permission bypass | [Usage](USAGE.md#cross-project-collaboration) |
| Dashboard | Current facts beside the dated interpretation and plan; only still-valid decisions needing the user. Project history, interactive topic comparison, cross-project insights, tracking and the paper library. | [Usage](USAGE.md#dashboard-tracking-and-topics) |

Installation does not prove reading or behavior, and requested-work completion, scientific progress and software verification are different claims; see [verification evidence](PACKAGING.md#verification-evidence).
