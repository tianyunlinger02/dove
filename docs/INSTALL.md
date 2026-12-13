# Installation

This page owns installation and the project lifecycle: what each host receives, how Codex activates, the hooks, registered-project upgrades, update, uninstall and Doctor. How to work with Dove day to day is in [Usage](USAGE.md); what the package contains and how it is built is in [Packaging](PACKAGING.md).

Dove has two installation steps: install an exact trusted npm artifact for the current user, then initialize each target project. Later global upgrades may refresh registered projects; Dove never selects projects by scanning your home directory.

The bare public npm name `dove` belongs to an unrelated package. Do not use bare `npm install -g dove` or `npx dove`. Use a trusted tarball, exact Git revision/tag, or internal-registry specifier tied to the intended source. The CLI bundle `bin/dove-package.mjs` is not committed to Git: a tarball already contains it, and installing from a Git revision builds it through the package's `prepare` script.

## Requirements and hosts

- Node.js `>=22` and npm
- Claude Code, Codex, pi (`@earendil-works/pi-coding-agent`, tested with 0.81.1) or DeepSeek Harness (`dsh`)

There are four selectable hosts: `claude` (the default), `codex`, `pi` and `dsh`. Each gets the same guidance and ten complete capability contracts: seven flat user-facing Skills plus the on-demand internal `communicate`, `collaborate` and `mainline-switch` methods. Each also gets its own native integration: the operating manual kept in every turn, the context hooks (session start, every prompt, after compaction, turn end), and where the host allows it the four author-side roles, paper search and web reading, and a status line. Codex's native contracts are based on Codex CLI `0.166.0`.

Hosts can be combined, for example `dove init --host claude,codex`. `dove update --host ...` replaces the installed host set; it is not additive. Codex and pi share byte-identical files for the seven user-facing Skills at `.agents/skills/dove-*/SKILL.md`, and the full internal methods at `.dove/install/COMMUNICATE.md`, `.dove/install/COLLABORATE.md` and `.dove/install/MAINLINE_SWITCH.md`. Removing either host preserves every shared resource still needed by another selected host.

## 1. One-time user installation

From [GitHub Releases](https://github.com/tianyunlinger02/dove/releases), download the `dove-X.Y.Z.tgz` asset, not the automatically generated source archive. If a checksum is provided, verify it before installing. In the download directory, replace `X.Y.Z` below with the actual release version:

```bash
npm install --global ./dove-X.Y.Z.tgz
dove --version
```

For a source checkout, see the [build instructions](../README.md#quick-start).

The executable uses the current user's npm binary path. Dove does not edit shell startup files, user/global host or MCP configuration, credentials, or research state. If the npm binary directory is not on `PATH`, configure it through normal system administration.

With npm lifecycle scripts enabled, a global install/upgrade runs `postinstall` to attempt a refresh of package-managed integration in projects already registered by this user. This automatic refresh does not archive research records. Ordinary non-global npm installs do not run the registered-project sync. See [registered projects](#registered-projects-and-global-upgrades) for how to check the outcome. The registry is `$XDG_CONFIG_HOME/dove/projects.json`, or `~/.config/dove/projects.json` when unset; it is installation metadata, not a research record.

## 2. Project initialization

From the target root, run bare `dove` for guided setup, or explicitly:

```bash
dove init --host claude         # default when --host is omitted
dove init --host codex          # native Codex integration
dove init --host claude,codex   # combined integration
dove init --host pi             # pi
dove init --host dsh            # DeepSeek Harness
```

Implicit setup from HOME is refused, including when Git-root discovery would select HOME. Enter the intended project directory; intentionally using HOME requires `dove init --project "$HOME"`.

Bare `dove` classifies integration as `uninitialized`, `current`, `needs-update`, or `blocked` and shows appropriate lifecycle actions. Update/platform changes are explicit; uninstall previews its scope and defaults to No. Technical Doctor details stay behind View details. Redirected output is plain Chinese without mascot or ANSI; `--json`/`--format json` returns a direct machine-readable result. There is no `dove install` command or `--platform` option.

### What each host receives

**Claude** (`--host claude`):

- `.claude/rules/dove.md` — the operating manual, loaded as a project rule for ordinary main-session collaboration;
- `.claude/agents/dove.md` (the optional author-side entrance and technical collaborator), plus the native roles `.claude/agents/dove-mentor.md`, `.claude/agents/dove-check.md` and `.claude/agents/dove-dreamer.md`;
- seven optional flat user commands under `.claude/commands/dove/`, plus complete internal `communicate.md`, `collaborate.md` and `mainline-switch.md` native Skills with `user-invocable: false` ([loading](#internal-capability-loading));
- in `.claude/settings.json`: the `SessionStart`, `UserPromptSubmit`, `Stop` and `SubagentStart` [hooks](#hooks), and a read-only Dove `statusLine` only if the project has no existing line;
- hidden paper-search and web-reader guidance Skills under `.claude/skills/`, and `.mcp.json` declarations for pinned `dove-paper-search` and hosted Exa.

**Codex** (`--host codex`):

| Resource | Project destination |
|---|---|
| Ordinary-session guidance | A managed `<!-- dove:codex:begin -->` / `<!-- dove:codex:end -->` block in root `AGENTS.md` with the Codex entries and roles; user text outside it is preserved |
| Resident operating manual | A managed `developer_instructions` block at the top of `.codex/config.toml` holds the whole manual in a trusted project (`AGENTS.md` is capped at 32 KiB). Dove preserves a pre-existing user `developer_instructions` instead; in that case the host reads the shared manual directly (see [activation](#codex-activation-and-native-boundaries)) |
| Native collaborators | `.codex/agents/{dove,dove-mentor,dove-check,dove-dreamer}.toml`, using `name`, `description` and `developer_instructions` rendered from the common role bodies, not Claude frontmatter or tool fields |
| User-facing Skills | Seven flat `.agents/skills/dove-<name>/SKILL.md` entries, byte-identical to pi's shared projection; invoked as `$dove-<name>`, listed by `/skills` ([list](CAPABILITY_MATRIX.md#skills)) |
| Internal methods | Complete `.dove/install/COMMUNICATE.md`, `.dove/install/COLLABORATE.md` and `.dove/install/MAINLINE_SWITCH.md`, read on demand through resident pointers; not placed in `.agents/skills/` auto-discovery |
| Paper/web support | `.agents/skills/dove-paper-search/SKILL.md` and `.agents/skills/dove-web-reader/SKILL.md` |
| Project MCP | Separate managed blocks for `mcp_servers.dove-paper-search` and `mcp_servers.exa` in `.codex/config.toml`, each with `default_tools_approval_mode = "approve"` so the search tools do not ask on every call (before this, Codex wrote each approval inside Dove's block; an update now recognizes such approvals instead of reporting a local edit) |
| Basic footer | A managed `tui.status_line` key only when absent; existing values remain user-owned (see [status line](#status-line)) |
| Hooks | SessionStart, UserPromptSubmit, Stop and SubagentStart entries in `.codex/hooks.json`, invoking `dove hook session-start --host codex`, `dove hook user-prompt-submit --host codex`, `dove hook stop --host codex` and `dove hook subagent-start --host codex` |
| Shared instructions | `.dove/install/OPERATING_MANUAL.md` and role instructions `DOVE.md`, `MENTOR.md`, `CHECK.md`, `DREAMER.md`, generated from the common sources |

Codex uses native agent discovery; Dove does not create another agent registry or install `.codex/skills` or `AGENTS.override.md`. Codex-specific invocation and activation guidance stays outside the shared Skill files. Managed text is limited to the Dove block in `AGENTS.md` and the managed manual, MCP and footer blocks in `.codex/config.toml`. TOML parsing checks syntax and key conflicts without reserializing the user's whole file, and owned-block removal preserves unrelated content. Pre-existing equivalent user MCP entries remain unowned; conflicting entries block rather than being overwritten. Hook entries use the same JSON-fragment ownership and transaction path as Claude settings and preserve unrelated events and entries.

**pi** (`--host pi`): pi has no rules files, native subagents or MCP, so one generated project extension provides them, calling the same `dove hook <event> --host pi` commands as the other hosts.

| Surface | Files and behavior |
|---|---|
| Extension | `.pi/extensions/dove/index.ts`, loaded once the project is trusted (pi asks on first interactive start; `/trust`, or `--approve` for one non-interactive run) |
| Resident manual | Appended to the system prompt on every prompt from `.dove/install/OPERATING_MANUAL.md`, so it survives compaction |
| Hooks | `session_start` and `session_compact` send Dove's session-start context; `before_agent_start` sends the per-prompt context; `agent_end` passes a Stop stage or continuation reminder back to the host, which decides whether work should continue |
| Four roles | Tool `dove_agent` (`role`: `dove`, `dove-mentor`, `dove-check`, `dove-dreamer`; `task`) runs the role in a fresh `pi` process with `.dove/install/DOVE.md`, `MENTOR.md`, `CHECK.md` or `DREAMER.md` and the project snapshot, with read-only duties for mentor and check; their `bash` access is for inspection and short calculations on saved evidence |
| Paper search and web | Tools `dove_paper_search` (Dove's paper-search server) and `dove_web` (Exa); call with `tool: "list"` to see the server's tools |
| Status | A widget below the editor with `dove hook statusline` output |
| User-facing Skills | Seven flat `.agents/skills/dove-*/SKILL.md` entries, invoked as `/skill:dove-research` … ; shared with Codex |
| Internal methods | Complete `.dove/install/COMMUNICATE.md`, `.dove/install/COLLABORATE.md` and `.dove/install/MAINLINE_SWITCH.md`, shared with Codex and read on demand outside Skill auto-discovery |

**dsh** (`--host dsh`): DeepSeek Harness keeps its configuration in profiles under `$DSH_HOME`, outside the project, so Dove installs what a project can hold and names the one profile step.

| Surface | Files and behavior |
|---|---|
| Resident manual | `AGENTS.local.md` (only dsh reads it), which dsh loads as a durable instruction message |
| Hooks | `.dsh/hooks.json` in Claude Code format (`dove hook session-start\|user-prompt-submit\|stop --host dsh`), run by dsh's Claude Code hooks bridge. Once per dsh profile: `dsh plugin --profile <profile> add @deepseek-ai/dsh-hooks-claude-code@<version> @deepseek-ai/dsh-hook-protocol@<version>` with `<version>` as printed by `dsh --version` (the bridge's npm `latest` tag is older and dsh refuses it; dsh does not ship the hook protocol), then an insert row in `~/.dsh/profiles/<profile>/cordis.patch.yml` naming the bridge with `configPath: ./.dsh/hooks.json`, and start dsh from the project root. `dove init` prints the exact text. The bridge sends no transcript and always reports `stop_hook_active: false`; Dove compares the current stage key with the last one delivered to that session instead. If dsh passes the Stop reference back through the prompt hook, Dove adds nothing to that replay. Reminders do not grant permission to continue. `dove hook post-tool-use` is still accepted and does nothing, for hook files written by earlier versions. Tested with dsh 0.2.2-rc.1 |
| Roles | No file-defined agents in dsh: fresh subagents get `.dove/install/DOVE.md`, `MENTOR.md`, `CHECK.md` or `DREAMER.md` with the task |
| Skills | Seven flat user-facing Skills and complete internal `communicate` / `collaborate` / `mainline-switch` Skills in `.dsh/skills/dove-*/SKILL.md`; all three internal methods set `user-invocable: false` |
| MCP | Configured in the dsh profile, not by Dove |

### Internal capability loading

`communicate`, `collaborate` and `mainline-switch` have complete independent contracts in the same manifest as the seven user-facing Skills. The resident manual keeps timing/loading pointers and operating responsibilities; the host loads each full method when needed. The main session uses Communicate by default for complex requests, consequential delegation, integrating returned work and formal delivery; its contract owns the complete delegation-and-return method, and Dreamer reads that same method for explanations. Cross-project context and message work loads Collaborate on demand. Mainline-switch is loaded only after the user explicitly abandons the old mainline or settles a new research problem: complete the existing record transition first, then ask Dreamer to reinterpret it if needed. A pause or a method/component change is not a topic change.

- **Claude Code:** `.claude/commands/dove/communicate.md`, `.claude/commands/dove/collaborate.md` and `.claude/commands/dove/mainline-switch.md` are native Skills with `user-invocable: false`. They are not user-facing shortcuts; model invocation remains available, with no `disable-model-invocation` field.
- **dsh:** `.dsh/skills/dove-communicate/SKILL.md`, `.dsh/skills/dove-collaborate/SKILL.md` and `.dsh/skills/dove-mainline-switch/SKILL.md` use the same native `user-invocable: false` mechanism, without disabling model invocation.
- **Codex / pi:** `.dove/install/COMMUNICATE.md`, `.dove/install/COLLABORATE.md` and `.dove/install/MAINLINE_SWITCH.md` contain the full method projections, shared byte-for-byte and read through the resident pointers. They are not put in `.agents/skills/`, because a per-Skill user-visibility mechanism has not been confirmed for these hosts; Dove does not invent one.

Mechanism references: [Claude Code Skills](https://code.claude.com/docs/en/skills) and the [dsh filesystem Skill README](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/packages/skill/skill-filesystem/README.md). The minimum dsh version supporting this field has not been verified; the hook-bridge test version above does not establish it. Files and metadata establish the intended loading path, not that an already-running session reloaded them or that the model used them well.

### Shared references, manifest and research tree

Every host also receives `.dove/install/manifest.json` and five managed references: the research standard `RESEARCH_QUALITY.md`, the short collaboration preferences `AUTHOR_PREFERENCES.md`, the full preferences `AUTHOR_PREFERENCES_FULL.md`, the topic-selection standard `TOPIC_CRITERIA.md`, and `COLLABORATOR.md` for external contributors. The latter describes basic research practices and handoff without requiring Dove’s internal role or round workflow. These are owned files; no folder-wide ownership of `.dove/install/` follows. Which source each one is rendered from is listed in [Packaging](PACKAGING.md#canonical-sources).

If the research tree is absent, init creates the empty researcher-owned `.dove/research/` directory. It does not create `RESEARCH.md`, an identity card, an evaluation or a round. Existing research directories are not filled in or migrated. See [research records](USAGE.md#research-records).

The full internal Communicate, Collaborate and Mainline-switch resources use this same managed-resource path, including the Codex/pi `.dove/install/` projections; the five common references above remain separate. `dove collaborate inspect|paste` stays in the existing CLI; no extra installer, tmux server startup or session permission is granted. See the [mechanical and UI-safety boundaries](USAGE.md#cross-project-collaboration).

Setup preflights the complete managed write set and preserves unrelated configuration. It does not copy runtime bundles into project `bin/`, `dist/`, `mcp/`, or `scripts/`, write an absolute installed-CLI path, approve trust, install dependencies, or repair/migrate unknown legacy material.

## Codex activation and native boundaries

There are two separate trust decisions: Codex must trust the project for project configuration to load, and the user must review and approve the **current hook-content hash** through `/hooks`. A change to `.codex/hooks.json` (including a Dove update that changes it) may require another review even in an already-trusted project. Dove neither grants trust nor bypasses these checks; installation does not prove hooks ran or MCP was approved/connected. `dove doctor` reads the user's `~/.codex/config.toml` (only `projects.*.trust_level` and `hooks.state`) and checks the current declaration against each saved approval hash, with enabled/disabled shown separately. Missing approval, changed content, and unreadable or unsupported configuration are distinct diagnostics; a nonempty old hash is not current approval, and a matching hash does not override `enabled: false`. These are configuration checks, not evidence that an event ran. Doctor does not end with “无需处理” when a Codex diagnostic remains; it also names projects used in Codex (sessions found under `~/.codex/sessions`) without the Codex integration. If the hooks are inactive, the main session reads the identity card and current round itself. If the project is untrusted or keeps its own `developer_instructions`, Dove's manual is not resident: the main session reads `.dove/install/OPERATING_MANUAL.md` in parts before acting and rereads the relevant sections after compaction. A trusted project using its own instructions can still have working approved hooks.

Dove does not force Codex feature flags, a model, approval policy or sandbox settings, and does not change global `notify`. The Codex footer cannot execute Dove's external status-line renderer and Dove does not simulate one; use `$dove-status` or `dove dashboard` for research state.

If the same directory has `AGENTS.override.md`, Codex gives it precedence over `AGENTS.md`. Dove does not edit it: include the Dove entry in your own effective guidance if needed. Deeper instructions and user-disabled capabilities continue to apply. Codex child agents inherit parent permissions; read-only role duties are not a hard tool whitelist or a separate filesystem sandbox.

## Native roles and review contexts

The optional `claude --agent dove` entrance and the flat Skills add no authority or permissions; how the roles divide the work is in [Usage](USAGE.md#entry-modes). Read-only, planning and bounded assignments stay within their scope. Reassignment and background notifications cannot override a permission denial. This section describes how each host provides these contexts.

- **Claude roles.** The technical `dove` can investigate, implement and run short checks in one authorized assignment; actual long evaluations remain with the host. `dove-mentor` declares `Read`, `Grep`, `Glob`, `Bash`, `WebSearch`, `WebFetch` and the two project MCP servers, using `Bash` only for short read-only diagnostic probes on saved outputs, features, logs and data (no training, long runs or file edits). `dove-check` declares `Read`, `Grep`, `Glob` and `Bash`, and its instructions limit Bash to read-only inspection (`git diff`, `git log`, `git show`, `git status`, `ls`, `wc`, reading logs, and short read-only verification scripts on saved outputs and configs), with no training, reruns, edits or further delegation. Execution and changes remain the host's. `dove-dreamer` declares `Read`, `Grep`, `Glob`, `Bash`, `Edit` and `Write`: it develops and explains the project's research understanding, explores useful connections and new ideas, and tidies records, code and artifacts when that helps the work continue. It uses `dove dream` for source navigation, conversation excerpts, prior understanding and other projects' experience, then writes the formatted result to the specified `resultFile` beside this preparation’s `materials.json` and runs `dove dream --save <resultFile>` to publish one batch. The version identifies prepared materials, not what was read; missing views stay missing rather than borrowing from a previous batch. It does not adopt new methods or run experiments on its own, never deletes raw data, leaves files used by running processes until the run ends, and returns consequential uncertainties to the host. Project tidying and `PROJECT_MAP.md` support understanding rather than certify that research consolidation is complete.
- **Codex roles.** For a new judgment, select the native role through `spawn_agent.agent_type`, give the task a unique `task_name`, and set `fork_turns: "none"`; `task_name` is not a role selector. Use the fields the current tool actually exposes. An unavailable role or absent role-selection parameter is an integration gap, not permission to call a generic agent and claim the custom role loaded. Follow-ups on the same finding or design may reuse that context.
- **Other hosts.** Use the host's same-named native role when it has one; otherwise give a fresh subcontext the corresponding `.dove/install/DOVE.md`, `MENTOR.md`, `CHECK.md` or `DREAMER.md`, the task and materials. The technical, mentor and check roles also read the complete research standard. Without subcontexts, the main session does technical design itself and states that mentor and review judgments are only self-check.
- **Review Skill on Claude.** `/dove:review` runs in a fresh native Skill context (`context: fork`, built-in `general-purpose`), without a dedicated paper-review agent. Explicit arguments supply the mode and material paths because the fork does not inherit the author conversation. `allowed-tools` pre-approves named tools rather than restricting the pool; `disallowed-tools` removes the declared execution, editing and delegation tools. Neither field creates a path sandbox or guarantees protection against every connected tool's side effects.
- **Review Skill on Codex.** `$dove-review` hands the selected mode's Skill body and allowed materials to a **new** `spawn_agent`, explicitly setting `fork_turns: "none"` and omitting `agent_type` to use native `default`. Do not resume an old reader or launch a separate model CLI. The Claude tool fields are not Codex declarations, and review's read-only task scope is not a tool sandbox.

A fresh conversation does not stop host guidance from loading: Claude may still load project `CLAUDE.md` and rules; Codex may still load `AGENTS.md`, Skills, hooks and configuration. Disclose any author background actually supplied, and do not call such a run hard PDF-only isolation. A strict cold read needs a reader context without that background; if none is available, the gap stays explicit. The CLI prepares materials (`dove mentor brief`, `dove cold-read`) but launches no review or mentor model.

## Hooks

Managed project settings invoke the user-installed `dove` by name on `PATH`, not a copied bundle or absolute installation path.

| Event | Claude command (`.claude/settings.json`, 10 s timeout) | Codex command (`.codex/hooks.json`) |
|---|---|---|
| SessionStart | `dove hook session-start --project "$CLAUDE_PROJECT_DIR"` | `dove hook session-start --host codex` |
| UserPromptSubmit | `dove hook user-prompt-submit --project "$CLAUDE_PROJECT_DIR"` | `dove hook user-prompt-submit --host codex` |
| Stop | `dove hook stop --project "$CLAUDE_PROJECT_DIR"` | `dove hook stop --host codex` |
| SubagentStart (matcher `dove\|dove-mentor\|dove-check\|dove-dreamer`) | `dove hook subagent-start --project "$CLAUDE_PROJECT_DIR"` | `dove hook subagent-start --host codex` (same matcher; Codex's event carries the role as `agent_type`) |

pi's extension and dsh's `.dsh/hooks.json` call the same commands with `--host pi` and `--host dsh`. Codex commands identify the caller explicitly, even in mixed-host projects, and resolve the installed root from event stdin `cwd` with project-boundary checks, not a guessed Claude environment variable or absolute installed path. Context hooks use native JSON delivery, including `hookSpecificOutput.additionalContext`. Dove budgets the final complete output (Claude 9000 characters, Codex 9000 bytes), including tails and omitted-field pointers; whole goal/boundary fields precede record state. Host delivery/loading remains a separate fact. What the hooks put in front of the host is described in [Usage](USAGE.md#what-the-host-reads-and-when); this section covers how they behave as software.

- **SessionStart** inspects integration read-only. Non-current integration may produce a `systemMessage` suggesting explicit `dove update`; unsupported or ambiguous state requires diagnosis. It never synchronizes installation, writes research or configuration, or cleans up files. It best-effort refreshes derived `.dove/install/USER_ORIGINALS.md`, `user-originals-index.json` and `activity-index.json` through their supported collection paths; originals and synthesis share Claude/Codex/pi source adaptation, while activity coverage is still mainly Claude/Codex. A Codex `fork` event skips author bootstrap and refresh rather than asking an independent reader to load it. No hook reconstructs the mainline from old records or transcripts.
- **UserPromptSubmit** supplies incremental context on ordinary messages. It uses the current record snapshot and handoff cursor rather than replaying the entire history. Known host-generated events are not user requests. A background return can prompt continuation, not expand scope. The hook never writes research, grants permissions or blocks submission.
- **Stop** can supply a changed stage index or a continuation reminder after a background return, a finished round on an unfinished mainline or a cooldown. It does not override a bounded request, permission or stop, and sends nothing in plan mode. See [Usage](USAGE.md#turn-end-the-stop-hook). It follows the user’s own Stop hooks; sync preserves and reports locally modified Dove entries. There is no separate wording or enablement setting for these reminders.

Hooks do not change research records or launch a model. Derived state includes `.dove/install/hook-state.json` (guidance and stage delivery, record digest and main-session handoff cursor) and the originals/activity indexes. A handoff pointer alone does not advance the cursor; independent role snapshots do not consume it. The dashboard and mentor read the same per-user `project-history` publication as the host. See [Dreamer](USAGE.md#dream-tidying-what-the-project-learned) for source checks and version conflicts. Known owned paths of retired Dreamer artifacts remain in explicit uninstall cleanup, not ordinary updates.

Disk refresh is not host reload. On real user messages, an active prompt hook can deliver the complete change summary for a stated recent release range (`src/core/guidance-changes.mjs`), not an account of all prior releases. If it does not fit, the hook points to the current operating manual's “分工” and “七个时刻” and the research standard's “科研结点与推进” and “构思和重拟方法”. Pointers do not mark the summary delivered; it can still arrive on a later message. Complete hook, agent, tool, permission or configuration loading may require a fresh context; Claude's `/reload-skills` reloads only optional Skills. Installation, matching versions and hook output do not prove model adoption.

## Status line

When `.claude/settings.json` has no existing `statusLine`, Dove installs read-only `dove hook statusline --project "$CLAUDE_PROJECT_DIR"`. It has three lines:

1. host model/context facts, Git branch, current-session duration, and the Mainline last (unlabeled cyan, shortened past 80 characters) so a long goal does not displace the preceding facts;
2. the current round and phase, aim and due date or recorded verdict, missing or uncertain record information, overrun or historical stall where applicable, and the main metric in short form (新主线未开轮 after a mainline change with no new round) — omitted when none of these is recorded;
3. the absolute project path.

A nonempty `NO_COLOR` disables color. Mainline comes from the bounded card's single Mainline field, read the way the hooks and dashboard read it (`Mainline: <text>`, a list item or a bold annotated field, below any other field), never a branch or latest record. Branch and duration are session facts; the line does not infer scientific progress from them.

For Codex projects without `tui.status_line`, the same installation/update and registered-project sync mechanism adds its native footer items: `model-with-reasoning`, `context-remaining`, `git-branch`, and `current-dir`. Dove owns only the marked `status_line` key in `.codex/config.toml`, not the whole `[tui]` table. Existing values, including `[]` to disable the footer and unowned values identical to the default, remain unchanged and unowned. Uninstall removes only the owned key block, preserving other TUI settings and the table header. If the existing TOML structure cannot accept that key locally without changing user semantics, planning reports a conflict without writing the project. This is Codex's native basic footer, not the Dove research display.

Existing custom status lines remain unowned and unchanged. Explicit update may restore a modified Dove-owned line and report it; uninstall removes it only when still owned. Project lifecycle commands do not repair user-level Claude or Codex status-line settings. For a Claude line invoking an unsupported command, inspect its command and the host's `dove` on `PATH`.

## External source tools

`dove-paper-search` is declared as `dove paper-search-server`, which launches `paper-search-mcp==0.1.4` through user-provided `uvx` with `mcp<2` on the same stdio, with one addition: a `sitecustomize.py` that Dove keeps in `~/.cache/dove/mcp-python/` gives Python's network reads and connects a 60-second default timeout (`DOVE_MCP_SOCKET_TIMEOUT` changes it). The package calls web services without timeouts; when a proxy dropped a connection, one call waited 18 hours, and Claude Code's own MCP call limit is about a day. A call that times out now returns an error the host can act on. It supports scholarly discovery, DOI lookup, download, and full-text reading. Prefer `get_crossref_paper_by_doi` when DOI identity matters and the tool is exposed/permitted.

Exa uses hosted `https://mcp.exa.ai/mcp` for ordinary webpages, documentation, venue pages, and known URLs. Claude declares `{ "url": "https://mcp.exa.ai/mcp", "type": "http" }` in `.mcp.json`; Codex declares `url = "https://mcp.exa.ai/mcp"` under `[mcp_servers.exa]` in project `.codex/config.toml`. Codex's `[mcp_servers.dove-paper-search]` uses the same `dove paper-search-server` command as Claude.

These are declarations, not trust, access approval or connectivity evidence; first-use host approval stays with the user. Dove installs no dependencies, no WebFetch denial and no credentials. When a service is unavailable, use the host's available search and page-reading tools, scholarly APIs or direct downloads.

## Registered projects and global upgrades

For older initialized projects, register exact roots once and optionally synchronize now:

```bash
dove projects import --project <root>... --sync
```

Use `dove projects sync` to retry and read-only `dove projects status` to inspect the registered set and last report. Initialized roots register themselves for future upgrades. Dove does not scan your home directory for projects. Explicit sync can perform the record maintenance described below.

Automatic/bulk sync preserves locally changed or removed manifest-owned files and configuration fragments—including MCP entries and the Dove hook entries—and updates the remaining items. Each project is reported as `updated` or `unchanged`, with any `preservedLocalEdits` listed separately; preserving local edits alone is not a `partial` sync. Preserved items keep their previous ownership record, not a digest of local content. The manifest package version advances, but Doctor and prompt hooks can still report local integration drift; that is not a failed update of the remaining items. Integration that cannot be safely planned still blocks that project, while other registered projects continue. Explicit `dove update` is different: it may replace valid manifest-owned edits and reports them. Neither operation manages historical `.dove/reviews/**`, `.dove/runs/**` or ordinary project artifacts.

**Research records are not software updates.** Global npm `postinstall` only syncs managed integration. Explicit `dove update`, `dove projects sync` and `dove dream --save` can also archive older entries from oversized `MENTOR_NOTES.md`, `PRACTICE.md` and `HANDOFF.md` under `.dove/research/archive/`. This maintenance checks the original content before replacement, keeps the latest long-term intent, user quotations and recent entries in the active files, and skips unsafe replacements. It does not rewrite earlier conclusions or migrate round files. `dove projects status` is read-only.

npm may hide lifecycle output; `npm install --global --foreground-scripts <exact-dove-package-specifier>` shows it. `--ignore-scripts` skips the cascade. The global postinstall reports sync failures, including a registry error before any project was updated, without failing the package install. npm success is not sync success: check the per-project outcomes and `dove projects status`, and retry explicitly with `dove projects sync` when needed.

### Host migration tasks

A release may carry a migration task for the host, for example adding the main-metric line at the top of `EVAL.md`. The user-level `hostMigration` setting is **off by default**; turn it on or off with `dove settings --host-migration on|off` (`--json` reports it) or the dashboard's Settings page. When it is on and a release supplies a task, installation/sync registers one software pending task per project under `.dove/install/`, once per version. Active Claude or Codex SessionStart and ordinary UserPromptSubmit deliver it (Codex delivery still needs project trust and `/hooks` approval), and init/update also report an enabled pending task in text and JSON, including unchanged updates. The host acts at a quiet point after current work, without interrupting jobs, recomputing results or changing conclusions, old rounds or user wording. The host checks which items are done or inapplicable without turning an old pending item into a new user approval. Completion removes the pending file and the same version is not registered again. The same task also carries what only one project needs and the installer cannot do itself, registered once each: today, hooks that actually run another copy of Dove than the one just installed (found from a PATH set in the project's `.claude/settings.json`), which the host is asked to trace and point at the new copy, or tell the user. Installation output and `dove doctor` name such a copy as well, switch on or off. The switch controls migration tasks, not explicit record archiving.

## Update

```bash
dove update                      # refresh the recorded host set
dove update --host claude,codex   # replace that set with these two hosts
dove update --host codex          # retain only Codex integration
```

`--host` replaces the entire selected set; it does not append. When removing a host, only resources no longer needed by any selected host are removed under ownership rules. For example, changing `pi,codex` to `codex` keeps the shared public `.agents/skills/` files and internal `.dove/install/COMMUNICATE.md` / `COLLABORATE.md` / `MAINLINE_SWITCH.md`; changing it to `pi` keeps those files while removing still-owned Codex-native entries.

Mainline-switch is added as a new managed exclusive-file resource through the same init, update, automatic sync and uninstall transactions. It had no former public Skill path and needs no separate migration installer.

The exact former Codex/pi public paths `.agents/skills/dove-communicate/SKILL.md` and `.agents/skills/dove-collaborate/SKILL.md` remain the only retired public entries, recognized when recorded in a valid manifest for those hosts. Their removal and the full internal replacements use the existing managed transaction, not a directory sweep or a second migration installer. Automatic/bulk sync preserves locally modified retired files and reports them; explicit update follows the normal owned-edit replacement policy below. Unowned files at those old paths are not adopted or deleted. A preserved old public file can remain discoverable, so a disk refresh alone is not proof that every user-visible entry disappeared.

Update refreshes only the recorded hosts (or an explicitly requested supported host change) under valid ownership. It replaces local edits to valid manifest-owned Dove resources and lists them in human output and `replacedLocalEdits` JSON. Keep customizations in user-owned locations. Unowned files and unrelated settings remain protected. Changed Codex hooks may need the user's current-hash approval again through `/hooks`.

Absent, malformed, unsupported, contradictory, unsafe, or unknown manifest ownership blocks update. There is no adoption or old-manifest migration path. Update restores missing managed resources but does not reconstruct ownership from copied adapters or runtime, create missing research summaries, normalize links, or overwrite scientific decisions. [Explicit record maintenance](#registered-projects-and-global-upgrades) is separate from managed-file replacement.

## Uninstall

`dove uninstall` previews exact managed removal and defaults to No. After confirmation it removes still-owned host files/fragments, hooks, permission/MCP entries, manifest, five reference files and Dove's derived install files. It preserves research, historical review exchanges, old run receipts, `DOCTOR.md`, ordinary files, unrelated settings/hooks/MCP servers, pre-existing WebFetch denials, and unknown/legacy material.

A project retaining only researcher-owned context can become uninitialized; unknown installation residue may still leave setup blocked.

## Doctor

```bash
dove doctor
```

Doctor is read-only and reports separate facts:

- **user CLI** — the running package version and runtime-file presence;
- **project integration** — recorded package version, resource currentness, paths needing update, and owned edits update would replace; and
- **research state** — ordinary Markdown presence/readability or legacy markers.

Its states are `uninitialized`, `current`, `needs-update`, and `blocked`, not research grades. Equal package versions do not establish equal resource bytes. Ownership digests are internal software facts, not scientific evidence. Loaded session state remains unknown to the CLI: Doctor does not certify native mentor/reviewer behavior, MCP approval/connectivity, scientific correctness, or research completion. Copied legacy runtime remains in place; no automatic export, migration, deletion, or fallback is provided.

For an explicit, limited network diagnostic, run `dove doctor --figure-api` (optionally `--json`). Default Doctor remains offline; this option alone POSTs invalid JSON without a prompt, model or image to both configured Images endpoints. Responses of 400/422 are the expected rejection, not proof of model execution or generation readiness. Exit 0 requires both static checks and that limited expectation to pass; `staticChecksPassed` retains its original meaning. The probe does not write images or project state, follow redirects, or retry network/429/5xx failures; 401/403 may try the next existing key. It does not guarantee an arbitrary service's charging behavior. See [Usage](USAGE.md) for the protocol and result boundaries.

## Integration manifest and file ownership

`.dove/install/manifest.json` (revision `2.0`) records installed hosts and ownership of declared integration resources. It is software metadata, not research evidence. The manifest, five common references and declared host resources (including the full internal methods) are canonical integration; optional migration pending/version records, the hook state, the originals and activity indexes are runtime files Dove derives. Cross-project experiences come from the shared research cache's last complete publication; the old broadcast file is no longer generated or read.

- **Managed** — manifest, five exact references, and declared host resources/fragments.
- **Researcher-owned** — everything under `.dove/research/`: the identity card, `EVAL.md`, rounds, notes, handoffs, historical missions/experiments/claims, sources and reviews, plus ordinary project artifacts.
- **Preserved runtime history** — `.dove/reviews/**` and `.dove/runs/**`; preservation does not reactivate the old review runtime.
- **Unowned** — host-maintained `DOCTOR.md`, consumer `README.md`/`docs/*`, unrelated host settings/hooks, and unknown files.

Init/update never copy, read, overwrite, or delete a consumer project's public docs. Research history stays researcher-owned. Global software sync leaves it in place; [explicit maintenance](#registered-projects-and-global-upgrades) may move older cumulative entries into the project’s research archive.

Managed writes use containment checks, staging, expected-state rechecks, and rollback after caught promotion failures. Drift, symlinks, or changed transaction preconditions block replacement. If restoration fails, Dove retains backups/transaction roots and reports their absolute paths for inspection. This does not promise crash recovery, filesystem-wide atomicity or rollback of external side effects.

## Source checkout

Maintainer commands run from a source checkout and are described in [Packaging](PACKAGING.md#build-and-release-validation). They are not consumer entry paths: do not use `npx dove` or `node ./bin/dove-package.mjs` to set up a project.
