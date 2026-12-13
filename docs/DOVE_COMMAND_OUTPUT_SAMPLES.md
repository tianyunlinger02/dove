# Dove command output samples

These examples show output shapes, not mandatory templates, live project observations, or scientific guarantees. Human CLI prose is Chinese; commands, paths, JSON keys, and enums remain exact. JSON modes return one direct result without a prose wrapper. Piped output omits mascot art and ANSI styling. What the commands and records mean is described in [Usage](USAGE.md) and [Installation](INSTALL.md).

## Project setup

`dove init` on a new Claude project:

```text
Dove 已在此项目启用

项目  example-project
宿主  Claude Code
变更  <N> 个路径

下一步
Claude Code：新开会话加载接入，直接说明目标；/dove:* 是可选快捷入口。
```

`<N>` stands for the actual number of changed paths. Init creates `.dove/research/` if absent, not a research overview or a confirmed goal. An existing research tree is not filled in. Explicit [record maintenance](INSTALL.md#registered-projects-and-global-upgrades) differs from a global software upgrade.

### Native Codex setup

These are alternative setup examples, not commands to run successively on one project:

```bash
dove init --host codex
dove init --host claude,codex
```

The Codex lines of the same output:

```text
宿主  Codex
变更  <N> 个路径

下一步
Codex：进入项目并确认项目信任及 /hooks 审核，直接说明目标；/skills 浏览技能。
```

Host selection is a replacement set:

```bash
dove update --host pi,codex       # both use the shared workflow Skills
dove update --host codex          # remove pi, retain the Skills Codex needs
```

## Ordinary conversation

A question in an active round can be answered without closing it:

```text
用户：现在为什么还没做好？

已有开发集结果，但未见类别这一列没有改善，核心泛化还没证明。最近两轮只修了已见样本，继续加同类分支不能回答目标。现有判断是下一步针对共同原因换方法，不是继续加样本特例。
```

A bounded explanation-only request can finish without research records or execution. If the user explicitly asks to pause:

```text
用户：先别做，只讨论。

这次只讨论原因，不继续运行或修改方法。
```

Ending the reply needs no card edit, new round result or mentor call.

## Topic choice and direct judgments

Hypothetical shape, not a real candidate or user choice. Paper IDs below stand for actual full-text-grounded notes, not fabricated references:

```text
很多类别没有可单独训练的样本，但它们共享连接关系。若能在没见过的类别上直接得到正确映射，就能减少每增加一类都要补一套标注和规则的工作。

[论文A] 的共享表示仍按类别选分支；[论文B] 已经把分支合并。因此，不把“共享”本身当新意。值得比较的是能否从可见连接推断对应关系，保留跨类别都要遵守的约束，而不要求部署时知道类别。

现有输入能观察到连接，训练集有对应标注。[来源论文] 在结构可辨时支持这种匹配；对称结构可能有多个同样合理的答案。若关键输入实际缺失，改构造；若最强近邻已在相同条件下解决这一点，就另找有分量的改变。选题阶段先核原文与数据说明，选定前不实现，确需额外运行先请示。
```

```text
用户：达到要求了吗？

没达到。未见类别成功率仍为 57%，未达到你要求的 70%；耗时达标。最终留出确认也还没做。
```

## Mentor brief

For example, a Codex caller supplying its own materials:

```bash
dove mentor brief --host codex --project <root> --trigger "是否值得改用共享连接映射" \
  --user-original "<verbatim words, date and source>" --artifact <relevant-file>
```

Selected illustrative lines from `## Dove 算出的事实`, not a captured output:

```text
## Dove 算出的事实

- 当前轮次：第 4 轮（B）（rounds/004-B-brief.md，尚无结果）；Round status：ongoing（正在检验共享连接映射）。
  对准：用共享连接映射替换按类别分支的映射，让未见类别也能对应
  见分晓：2026-10-25（开始 2026-10-24）。
  规模：445 对全量，噪声约 1.5 点。
- 其他近期结果（逐文件列出，同号各阶段不表示先后或整轮结论）：
  - 第 4 轮（A）（.dove/research/rounds/004-A-result.md）：记录判定：未兑现；结果证据：真实评测；实测：未见类别正确 47/100 件；实测时间：2026-10-23；产物：artifacts/round-004-A.json
  - 第 3 轮（.dove/research/rounds/003-result.md）：记录判定：未兑现（未见类别 48%，低于说明里写的 55%）；结果证据：真实评测；实测：未见类别正确 48/100 件（上一版 46/100）；开发集 80/100 件；实测时间：2026-10-22；产物：artifacts/round-003.json
- 主指标：未见类别正确件数（eval.py，dev-unseen 100 件）；当前最好：48/100 件（2026-10-22，第 3 轮）
- 记录接续线索（第 4 轮（B））：记录对准“用共享连接映射替换按类别分支的映射，让未见类别也能对应”；接续位置是 rounds/004-B-brief.md 和 Round status 中的进展与下一步，结合已有结果、最新用户原话及本次授权判断如何接续。
- 记录里尚未有答复或仍列为笔记事项（不等于用户没有说过）：
  - 导师笔记快照：是否允许改变部署输入，在推理时提供类别。
```

A’s result does not close B. The two phases count as one round. The snapshot is not a new request for approval. An illustrative independent judgment at the preceding decision point, before round 4:

```text
作者：导师

现有分支方案在未见类别上只做对 48/100 件，低于预期的 55%。继续补已见类别分支不值得：未见类别仍会回落到这些分支。建议保留已学到的局部表示，改用输入里已有的连接关系推断映射。若能在不提供类别的条件下处理新结构，才接近目标。要先核清它比最强已有共享方法多解决了什么，再用同条件的直接映射比较，看连接约束能不能改善完整输出。

判定核对：本轮“未兑现”成立。几条样本能过拟合和指标复算一致，只支持有限的实现／评价检查，不足以排除其它解释或独立证明假设失败。

研究状态：……（简洁白话，完整含义优先，不是硬字数上限）

导师笔记：
- 两个按类别补分支的版本在当前数据和协议下未达预期；结论只覆盖这两个版本和相关前提，不凭方法族名称否定新候选。
- 可迁移（方法质量与可行性）：先在真实开发集上对齐最强外部方法和最简单参照，再判断新模块收益；条件是有官方评测脚本，出处为第 2–3 轮结果。

方法版本：v3。实际读过的文件：IDENTITY.md、EVAL.md、rounds/003-brief.md、rounds/003-result.md、src/mapping.py。用户原话范围：10-15 至 10-22。
```

Within authorized research, the host appends the notes and copies the research state only for a whole-mainline assessment. It checks the advice against original evidence, acts on it or explains why not. Missing evidence remains unknown, not zero.

## Round result and evaluation row

Hypothetical example:

```markdown
判定：未兑现（未见类别 48%，低于说明里写的 55%）
结果证据：真实评测
实测：未见类别正确 48/100 件（上一版 46/100）；开发集 80/100 件
实测时间：2026-10-22
产物：artifacts/round-003.json

一句话：按类别补齐分支在开发集上保持，但没解决未见类别。
## 改了什么
src/mapping.py 给缺分支的类别补上映射分支。
## 测到了什么
开发集 80/100 件，未见类别 48/100 件；artifacts/round-003.json。
## 预期与实际
预期未见类别 55–60%，实际 48%；已见类别做成，未见类别没做成。判断改变：单补类别分支未达预期；信息共享不足是下一步需区分的解释，共享映射是候选改法。
## 为什么没做成
现象：未见类别 48/100 件，只比上一版多 2 件。
证据：逐类输出里未见类别全部落到最近的已见类别分支；几条样本能过拟合，评测脚本复算一致。
归类：目前不足以区分完整实现问题与方法假设不足；不由过拟合或曲线现象直接定因。
弄清了什么：本版本未达到未见类别目标，且这批输出出现分支回落；局部过拟合和指标复算不证明整个学习机制已被充分检验。
下一步：结合代码、已有输出和相关工作判断共享映射是否值得替换；需要的辨别检验围绕能改变该选择的未知，不排查所有可能原因。
```

The top of EVAL:

```markdown
主指标：未见类别正确件数（eval.py，dev-unseen 100 件）；当前最好：48/100 件（2026-10-22，第 3 轮）

| Date | Version/round | Protocol/split | Measurements | Unseen data/train-test gap | Conclusion | Artifacts |
|---|---|---|---|---|---|---|
| 2026-10-22 | v3 / 003 | eval.py / dev-unseen | dev 80/100 件 | unseen 48/100 件；差 32 件 | 未兑现 | [结果](rounds/003-result.md) |
```

## Status example

Status is strictly read-only. Here the project has moved on since the last synthesis; the answer uses the current records without updating them or starting work:

```text
近况：上次整理时是 48/100 件。第 4 轮 A 阶段只做对 47/100 件；B 阶段已改用共享连接映射，10-25 见分晓，目前还没有 B 的实测。

总览：值得争取的是不用为每个新类别补规则也能得到正确映射。已有输出显示，新类别会退回到已见类别的分支；输入里仍有跨类别共用的连接信息。难点是多个对应关系可能同样合理。要看连接约束能否在这种歧义下改善整件结果，既与直接共享映射比较，也与同条件的最强外部方法比较。
```

## Status line

Claude-only external status line; Codex uses its native footer plus `$dove-status` or the dashboard.

```text
Opus (200K) · ctx 61% · main · 1h12m · 从可见连接推断未见类别的完整映射
第4轮（B） · 对准 用共享连接映射替换按类别分支的映射，让未见类别也能对应 · 10-25 见分晓 · 主指标 未见类别正确件数 48/100 件（第3轮）
/home/user/project
```

## Bounded identity card

```text
Current round: rounds/004-B-brief.md
Round status: ongoing（正在检验共享连接映射）
Mainline: <用户确认的原话>
Research scope: <研究中心、辐射的问题、预期贡献分量、近邻做到什么和还缺什么>
Research state: <简洁讲清当前结果、含义与缺口，不挤掉目标边界>
Method design: rounds/004-B-brief.md
Core capability: <必须证明什么，附用户原话>
Target tier: <用户要求的会议或期刊档次>
Deployment inputs/outputs: <实际输入输出>
Completion: <按目标档次选择的完成手段，保留明确硬约束>
User restrictions: <本人原话和已定额度，时间、出处与适用范围>
```

## Recurring corrections

The dashboard's 纠正 page groups the user's own words of the last 30 days by topic, with counts per project and recent wording, with source coverage labeled; supported original-message sources include Claude, Codex and pi, not an assertion of complete activity accounting.

## Research synthesis

Contexts read Dreamer's same derived research understanding, separate from original practice corrections. Illustrative wording only, not a measured project finding:

```text
Dreamer 研究整理（模型综合，包含推断；完成于 <时间>，来源 <本地材料与会话节选>；可修正，不替代实测结果或用户决定）：
两种方法虽然使用不同的表示，但都依赖局部信息能够判断全局一致性。据此推断，关键差别可能在信息怎样共享，而不只是局部模块的精度；值得先比较它们在相同歧义情形下如何形成一致解释。
```

The reader-facing project page keeps the dated synthesis and expandable history available even when no stages can be established. A later handoff or measurement can make that interpretation stale without undoing today’s saved synthesis.

The native Dreamer prepares materials, reads the reported files, develops its understanding and saves its result through the CLI:

```sh
dove dream --project /path/to/project
dove dream --project /path/to/project --save <resultFile>
```

Write the result in the supplied format to the first command’s `resultFile` beside its `materials.json`; substitute that actual path in the second command. The batch identifies the prepared materials; it does not prove they were read. Check `core.status` and each view: `saved` for the core may coexist with a `partial` publication or newer material awaiting review. Views never borrow from another batch. Neither command starts a model. Saving can [archive oversized records](INSTALL.md#registered-projects-and-global-upgrades).

## Paper review

Author-side self-check keeps its boundary clear:

```text
这是作者侧科学自检，不是独立论文审稿。Figure 3 支持趋势，但当前材料不足以证明因果机制；需要检查能区分替代解释的证据。
```

A shape-only return from the review Skill's fresh context:

```text
总体判断：当前证据还不足以支持全文的机制主张。

实质问题：第 4 节把整套方法增益解释为组件因果效应，但 Table 2 的两个实现还改变了输入信息。需要匹配信息条件的比较，或把结论限定到实际识别的整套方法效果。

依据：build/main.pdf 第 4 节与 Table 2 所列的输入条件。
建议作者：先判断比较是否能识别该主张，再选择有效补证据或修订，不能用格式检查代替。

实际读过的文件：build/main.pdf、build/supplement.pdf。
```

## Cross-project helper

Command shapes only; placeholders are not a live target or delivery record:

```bash
dove collaborate inspect --project <authorized-root> --socket /abs/socket \
  --pane %12 --lines 80 --json
dove collaborate paste --project <authorized-root> \
  --target-file <saved-complete-inspect.json> --message-file <message.txt> --json
```

A single-pane inspection contains `.target` mechanical identity plus bounded capture. The host checks actual UI safety before paste. A successful mechanical paste reports `submitted: false`: no Enter was sent. A report distinguishes “located / pasted / submitted / this-message queued / responded”; capture, metadata and exit 0 do not prove any unobserved step. No input clearing, interruption, shell trial, automatic retry or permission bypass is implied. See [Usage](USAGE.md#cross-project-collaboration).

## Error result

Parser errors preserve exact command/flag names while explaining plainly:

```text
Dove 不能继续：--host-migration 只接受 on 或 off。
```

If JSON was requested:

```json
{
  "status": "blocked",
  "message": "--host-migration 只接受 on 或 off。"
}
```

Operational errors name the real limit and next step without exposing private transcripts or irrelevant internal fields:

```text
Dove 不能继续：当前项目没有有效的 .dove/install/manifest.json，无法判断 Dove 管理的项目集成。
下一步：确认这是目标项目后，显式运行 dove init --host claude；不要从这里推断或修复其他项目的安装。
```
