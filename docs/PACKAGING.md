# Packaging

This page owns what the npm package contains, where each installed resource comes from, how the package is built and checked, and what different kinds of evidence establish. Installing it and managing projects is in [Installation](INSTALL.md); using it is in [Usage](USAGE.md).

## Delivery model

Dove is one host-neutral Node.js 22 npm artifact. It installs the user-level `dove` executable; projects invoke it from `PATH` and receive host-facing resources and software metadata, not copied runtime bundles. With lifecycle scripts enabled, global npm installation attempts [registered-project sync](INSTALL.md#registered-projects-and-global-upgrades) through `postinstall` for managed integration only, without archiving research records; ordinary non-global installation does not sync. A successful npm install does not establish that the sync succeeded, that hosts reloaded, or that models adopted the guidance. Release instructions use an exact trusted tarball, Git revision, or internal-registry artifact ([why](INSTALL.md)). Dove is not a library: the package has no `main` or `exports` entry, and hooks call the `dove` CLI.

Licensing is stated in the [README](../README.md#license) and `LICENSE`; bundled third-party components keep their own terms in `THIRD_PARTY_NOTICES.md`.

## Package contents

The package contains:

- one Dove identity, with callable technical collaboration (`dove`), fresh read-only mentor/work-review roles and native research understanding, exploration, explanation and useful project tidying (`dove-dreamer`);
- ten complete capability contracts: seven flat user-facing Skills (`research`, `status`, `source`, `experiment`, `draft`, `figure`, `review`) and three independent, on-demand internal methods (`communicate`, `collaborate`, `mainline-switch`); the operating manual retains timing/loading pointers, with Communicate used by default for complex requests, consequential delegation, integrating returned work and formal delivery ([capability list](CAPABILITY_MATRIX.md#skills));
- release projections of the host resources for `claude`, `codex`, `pi` and `dsh` under `package-resources/hosts/`;
- the CLI: project lifecycle commands, the dashboard, paper tracking, a direct configured Images API client, mentor and cold-read materials, native Dreamer material preparation and result saving, and the hooks;
- the [English](../README.md) and [Simplified Chinese](../README.zh-CN.md) READMEs, public guides, root `dove.png`, `LICENSE`, and `THIRD_PARTY_NOTICES.md`; and
- one standalone Node.js bundle, `bin/dove-package.mjs`, the packaged `dove` CLI.

The English and Chinese READMEs share a centered illustration (`docs/assets/dove-flight.webp`) and a Star animation (`docs/assets/star.gif`). Both ship in the package. The terminal mascot is still based on the original `dove.png`: static Unicode pixels with a cyan dove and green branch when colored. The CLI loads neither README image.

There is no Auto command, research-state MCP bundle/database, prompt-hook bundle, fallback runtime, separate researcher persona, third-party Python source, credentials or external model runtime. Mentor, work-review, Dreamer and paper-evaluation calls use the host's own agent mechanism, not a Dove model-launching CLI, frozen snapshot, project-external workspace, or socket launcher. Historical `.dove/reviews/**` stays in place. Paper-reading notes and the topic-grouped literature library remain project research, not a copied reference repository or model runtime.

## Canonical sources

Research guidance is single-source across hosts: every host's text is generated from the same sources, and no host gets its own rules.

| Installed destination | Canonical source and role |
|---|---|
| `.claude/rules/dove.md`; `.dove/install/OPERATING_MANUAL.md` for non-Claude hosts | `renderDoveOperatingManual` in `src/core/dove-research-contract.mjs`: the operating manual, defining operating responsibilities, user boundaries and when to load full methods, with host-appropriate entry guidance. |
| `.dove/install/RESEARCH_QUALITY.md` | `renderDoveResearchQualityReference` in the same file: the research standard, built from `DOVE_RESEARCH_SECTIONS` (stance, research-node dependencies and progression, problem and contribution, positioning, evidence and unknowns, method design and implementation, evidence and experiments, work review); `moment-guidance.mjs` points stage hooks to the relevant sections. |
| `.dove/install/AUTHOR_PREFERENCES.md` | `DOVE_COLLABORATION_PREFERENCES` in `src/core/dove-author-preferences.mjs`: short positive collaboration preferences, not a fixed quotation list. |
| `.dove/install/AUTHOR_PREFERENCES_FULL.md` | `docs/AUTHOR_PREFERENCES.md` is the sole editable full source, copied into `src/core/dove-author-preferences-content.generated.mjs` for bundled rendering. |
| `.dove/install/TOPIC_CRITERIA.md` | `docs/TOPIC_CRITERIA.md`, copied into `src/core/dove-topic-criteria-content.generated.mjs`. |
| `.dove/install/COLLABORATOR.md` | `renderDoveCollaboratorReference()` in `src/core/dove-research-contract.mjs`: research essentials and handoff for external contributors, not the internal operating workflow. |
| Author-side role bodies (`dove`, mentor, check, dreamer; Claude agents, Codex TOML and shared `DOVE.md` / `MENTOR.md` / `CHECK.md` / `DREAMER.md`) | `src/core/dove-agent-definition.mjs` and `src/core/dove-agent-persona.mjs`. |
| Seven user-facing Skills and the full internal Communicate / Collaborate / Mainline-switch methods | All ten contracts in `src/core/command-manifest.mjs`, rendered by `scripts/generate-command-adapters.mjs`. Communicate owns the delegation-and-return method; Mainline-switch owns the complete record transition after the user's mainline decision. Claude/dsh retain native internal Skills with `user-invocable: false`; Codex/pi receive `.dove/install/COMMUNICATE.md`, `.dove/install/COLLABORATE.md` and `.dove/install/MAINLINE_SWITCH.md`, not auto-discovered `.agents/skills/` entries. |
| How to answer this request | `src/core/user-response-policy.mjs`, rendered into the manual and host guidance; research standards do not duplicate response policy. |
| Whole goal/boundary fields and final hook budget | `identity-card.mjs`, `context-budget.mjs` and the hook assemblers; omitted fields retain explicit full-text pointers. |
| Round evidence and continuity | `round-files.mjs` and `round-state.mjs` pair phases and count distinct rounds; `handoff.mjs` and `hook-state.mjs` track incremental delivery. `dream.mjs`, `project-history.mjs` and `experience.mjs` keep the prepared material version and the dated interpretation separate from current evidence. |
| Conversation sources and mechanical collaboration | `session-messages.mjs` supplies user-original/history readers; `project-collaboration.mjs` implements the bounded `inspect` / `paste` CLI, not a model launcher. |
| Codex-native mapping and entry guidance (`AGENTS.md`, managed manual, MCP and footer blocks, hooks) | `src/core/codex-integration.mjs`. |
| What is installed for which host | `src/core/project-installation-resources.mjs`; the generic Skills hosts are declared in `SKILL_HOSTS` in `src/core/host-registry.mjs`. |

Edit canonical sources, not generated adapters. A host is one `SKILL_HOSTS` entry for its Skills folder plus its native files (`HOST_NATIVE_PATHS`: Codex's AGENTS.md block, config, hooks and agents; pi's extension, rendered by `src/core/pi-integration.mjs`; dsh's `AGENTS.local.md` and hooks file, rendered by `src/core/dsh-integration.mjs`). The generator includes every host's native resources in its expected output set alongside the public Skills and internal methods, rather than treating them as stale files from a separate pass. Paper-review instructions stay in the review Skill, not a dedicated named reviewer. The release projections under `package-resources/hosts/` live outside host-recognized repository roots; consumer installation uses the bundled renderers, not disk copies of those projections. What each host ends up with in a project is listed in [Installation](INSTALL.md#what-each-host-receives).

Communicate, Collaborate and Mainline-switch keep full independent contracts and use the same `generatedAdapterEntries()` → `resourcesForHosts()` → `preparePlan()` resource path. The resident manual retains timing/path pointers, host responsibilities and user boundaries; the main session and Dreamer load the same complete Communicate method when needed. The detailed delegation-and-return method lives only in Communicate; the complete transition after an explicit user mainline decision lives in Mainline-switch, with records handled before any optional Dreamer synthesis. Claude/dsh declare `user-invocable: false` without `disable-model-invocation`; Codex/pi internal projections stay outside auto-discovered Skills, without inventing unverified per-Skill visibility fields ([host mechanisms](INSTALL.md#internal-capability-loading)). Mainline-switch is a new exclusive-file managed resource, not a migration from a former public Skill. The two exact former Codex/pi public paths for Communicate and Collaborate remain the only retired entries; they use the existing ownership-aware transaction, with local-edit and unowned-file protection ([update behavior](INSTALL.md#update)). The `dove collaborate inspect|paste` CLI stays in the existing bundle, without a separate installer or delivery mechanism.

## Build

- `npm run commands:generate` first generates the preference and topic-criteria content modules from `docs/`, then the declared adapters, native agent definitions, and support/reference resources. `npm run commands:check` checks drift without writing.
- `npm run build` writes the CLI bundle `bin/dove-package.mjs` from `bin/dove.mjs` with esbuild. The bundle is not committed to Git. The package's `prepare` script runs `npm run build`, so `npm pack`/publish and installs from a Git revision build the bundle without rewriting generated resources; a tarball already contains it.

Neither command installs a consumer project. Consumer installation does not regenerate adapters; it uses the packaged renderers to refresh managed integration when sync runs.

## CLI inventory

The CLI exposes `init`, `update`, `uninstall`, `doctor`, `projects`, `settings`, `dashboard`, `watch`, `topic`, `figure`, `mentor brief`, `cold-read`, `dream`, `context`, `collaborate inspect|paste` and `hook`; `dove --help` prints the exact flags. Lifecycle commands and Doctor are described in [Installation](INSTALL.md); `settings --host-migration` in [host migration](INSTALL.md#host-migration-tasks); `hook session-start|user-prompt-submit|subagent-start|post-tool-use|stop|statusline` in [hooks](INSTALL.md#hooks) and [status line](INSTALL.md#status-line); `topic start`, `mentor brief`, `figure`, `cold-read`, `dashboard` and `watch run|configure` in [Usage](USAGE.md). `collaborate inspect|paste` is described in [cross-project collaboration](USAGE.md#cross-project-collaboration). `cold-read` and `mentor brief` prepare materials only; `dream` prepares native Dreamer materials. Write the formatted response to the returned `resultFile` beside `materials.json` and pass that path to `dream --save`. The source version describes the prepared materials, not proof of reading. Missing views are not filled from another publication. See [Dreamer](USAGE.md#dream-tidying-what-the-project-learned). Mentor, work-review, Dreamer and paper-evaluation model calls belong to the host; there is no extra background text service. There is no `install`, `mcp`, `migrate-research`, `review` or `run` command. The public inventory must match the parser, not preserve obsolete commands for documentation compatibility.

## Verification evidence

Keep these claims separate; none implies the next:

| Evidence | What it establishes |
|---|---|
| Canonical source instructions | Intended behavior encoded by the inspected revision. |
| Generated resources / built bundle | Source/projection agreement when relevant drift checks actually ran. |
| Installed project resources | Managed disk/configuration facts for the inspected project; build alone does not install. |
| Currently loaded context | Directly observed host loading facts, not CLI inference from versions or disk refresh. |
| Actual model behavior | What happened in the observed authorized task/context. |
| Scientific outcomes | Claim-matched research evidence, not tests, installation health, or model completion notices. |

These are evidence boundaries, not mandatory stages. Requested-work completion, scientific progress and software verification are separate claims. Documentation-only work can finish with static checks without regeneration, project initialization, real model invocation, or writes to consumer research. For Codex delivery, report software checks, observed native format/loading evidence, pending project/hook-hash trust decisions, and unverified model behavior separately. Static TOML/JSON correctness is not proof that a model read the guidance, definitions prove neither invocation nor reading, installed digests protect software ownership rather than scientific claims, and no such evidence implies scientific benefit.

## Build and release validation

Maintainer commands run from a source checkout. `npm install --ignore-scripts` (or `npm ci --ignore-scripts`) skips automatic lifecycle work, including the bundle build. A plain non-global install may invoke `postinstall`, but that hook does not sync registered projects unless npm is running globally. After editing canonical sources, generate their projections explicitly and review the diff before validation.

Run `commands:generate` only when canonical sources changed. For a release, use one complete check and retain its validated package in a new delivery directory:

```bash
npm run release:check -- --output-dir "runs/artifacts/release-$(date +%Y%m%d-%H%M%S)"
```

- `npm run test` runs every `tests/**/*.test.mjs`, found automatically, with an isolated Dove configuration directory so the developer's real settings stay out of the tests. Each behavior belongs in one focused test; when replacing a test, carry forward its unique cases rather than keeping both. Test observable behavior, not exact colors, font sizes or incidental CSS layout values.
- `npm run check` runs the read-only `commands:check`, then `build`, `test`, `uninstall:validate` and `installation:validate`. Drift fails before build. Source lifecycle checks retain ownership, user-file preservation and hook/Doctor boundaries.
- `npm run release:check` adds one `package:validate`: actual npm packing and isolated installation, inventory and CLI checks, four-host canonical resources and idempotence, standalone bundle installation, Codex host-switch/uninstall, Doctor package resolution and read-only behavior, and PTY menu exit without project writes. These product boundaries are distinct from source-level tests.
- `--output-dir` retains the exact tarball that passed those checks, reporting its absolute path and SHA-256. It never overwrites an existing same-name package. Without this option, package validation is temporary and retains no installable artifact.

Use focused checks during development or to diagnose a failure. The complete release check already includes its component commands: do not also run a separate build, full test suite or pack dry-run for the same unchanged revision. Install the retained tarball directly, without repacking or repeating its Doctor/PTY fixtures. Then check the actual user-level CLI version and registered projects' managed-resource sync results; package validation alone does not establish those live installation facts.

Changes confined to development tests and validation tools are committed without a separate product version or consumer update. Any package retained to validate such a change stays in its own validation directory, not in place of a previously delivered package. No validation step starts real models or consumer research, and no software result establishes that an active host loaded the updated guidance.

Select checks by changed contracts: the complete capability list and public/internal visibility, native agent definitions, adapter drift, installation ownership, CLI surface, source adapters, final hook budgets, round-state computation and package inventory. For internal-method delivery, check that all ten contracts remain complete, only seven have user shortcuts, Claude/dsh keep model invocation available, Codex/pi full methods stay outside Skill auto-discovery, and resident and Dreamer pointers reach the appropriate methods. Check the new Mainline-switch resource through upgrade from 3.6.23, shared-host retention, idempotence, uninstall and unowned-file protection; the two historical retired public paths still concern only Communicate and Collaborate. Delegation-and-return references must point to Communicate rather than the former operating-manual paragraph. Tests check functional behavior, not fixed prompt wording, word or negation counts, or prose-length ceilings. Inspect validator scope before running it; lifecycle operations and synthetic Git snapshots require suitable authorization. Build/check does not install a user-level artifact or reload a consumer context. Approved releases cascade only package-managed integration. In isolated fixtures with oversized records, distinguish the global `postinstall` path (no research archiving) from explicit `dove update`, `dove projects sync` and `dove dream --save` ([record maintenance](INSTALL.md#registered-projects-and-global-upgrades)).

Dove's effect is assessed against its research goal: a model with research judgment that can carry a complete study forward with only a few consequential user decisions and corrections, returning credible results and a sound paper. Workflow compliance, complete records, additional rules, passing tests and successful installation do not establish that improvement. Since 2026-11-23, project-copy replays are no longer used; old replay cases remain historical records, not a release requirement. Observe actual behavior and outcomes at the relevant stages of normal authorized research instead. Do not start or prolong research to fill an observation quota, fabricate user confirmations, or write test content into real research.

## Guidance observation

Start from the final research goal and the capability missing in the observed work, not from a request to add one rule per correction. Use the [canonical sources](#canonical-sources) to revise or merge the concept at its definition, resolve conflicting guidance and delivery, and keep other references short. Overall method trade-offs are defined in the research standard's “构思和重拟方法”, not duplicated here. In the ordinary development/release note, state what actual choice, action or result should change and which existing evidence could show it. Follow a complete decision: what alternative the host considered, what evidence shaped the implementation, what the output changed and what reached the next design or the paper. Argument-table row counts and reasoning labels cannot establish progress.

Read the relevant authorized conversations and artifacts directly, or use the read-only development tool to collect before/after evidence from an existing research project:

```bash
node scripts/observe-guidance.mjs --project /path/to/project \
  --from-round 12 --rounds 2 \
  --expect '先取得能改变当前决定的真实核心证据，必要对照按依赖安排'
```

`--from-round` is the first round where the changed guidance was actually used, not an inferred installation date. Count distinct round numbers, keeping each named phase and its evidence separate. `--format json` gives the same facts as JSON. The tool reads existing briefs/results from the current research mainline, `PRACTICE.md` and the presence of mentor notes; it writes nothing and starts no model, transcript scan or experiment. Save its output in the ordinary development/release note if useful, outside the consumer's research records.

- Compare the actual outputs and evaluation settings, not the presence of `判定：兑现`. The evidence label says what was recorded (reported, unmeasured or unlabeled), not that the artifacts were checked.
- Time to the first real result uses the brief's explicit start date and the result's `实测时间`, at day precision. Missing or inconsistent dates remain unknown; file modification time does not substitute for experiment time. A recorded result still needs a completeness check against the claim.
- Corrections come from existing `PRACTICE.md` entries in the observation windows. Repeated topics show candidate recurring errors with the user's words; same-day rounds and missing records limit attribution. A later round with no start date leaves the preceding window's corrections unknown. An absent file is unknown, not zero corrections, and raw counts alone do not show improvement.
- The existing result's optional `## 导师建议落实` links the recommendation, actual change/artifacts, or reasons for not adopting it. Follow those links against `MENTOR_NOTES.md`; a missing section does not establish that advice was ignored.

The development note records the observed choice, source artifacts, direct user/other-model interventions, task/resource differences, and whether the change should be retained or revised. An incomplete window stays pending. Observation supports a bounded behavior finding; it does not establish that Dove caused a scientific gain or completed a paper. Old rounds remain unchanged.
