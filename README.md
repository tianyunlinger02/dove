<div align="center">

# Dove

**English** | [简体中文](./README.zh-CN.md)

<img src="./docs/assets/dove-flight.webp" width="900" alt="A white dove carrying an olive branch over a mountain lake at dawn">

</div>

**Dove is a research partner for Claude Code, Codex, pi and DeepSeek Harness (dsh).** It works in your project, from reading the literature and designing a method to running experiments, making figures and revising a paper.

The name comes from the homing pigeon. You set the destination: the problem, the result you need and the limits. Dove's job is to come back with results you can check, even if the best route changes along the way.

<p align="center">
  If Dove helps your research, click <strong>Star</strong> at the top right of this repository on GitHub to help others find it.<br>
  <img src="./docs/assets/star.gif" width="182" alt="A click turns the outlined star gold and changes Star to Starred">
</p>

[Download](https://github.com/tianyunlinger02/dove/releases) · [Quick start](#quick-start) · [Example](#a-research-question-in-practice) · [Documentation](./docs/README.md) · [License](#license)

## Quick start

You'll need **Node.js 22 or later**, npm and one of the supported hosts. Use npm to install the downloaded file, **not** the unrelated public package named `dove`. Don't run `npx dove`.

**1. Download Dove.** Open [GitHub Releases](https://github.com/tianyunlinger02/dove/releases), choose a release and download **`dove-X.Y.Z.tgz`** under **Assets**. The two **Source code** archives GitHub generates do not include the built CLI.

**2. Install or upgrade.** In the download directory, replace `X.Y.Z` with the version in the filename. Check that `dove --version` reports the same version.

```bash
npm install --global ./dove-X.Y.Z.tgz
dove --version
```

**3. Set up your project.** Run `dove` in the project root:

```bash
cd /path/to/your/project
dove
```

Choose `claude` (default), `codex`, `pi` or `dsh` in the menu. To set up multiple hosts directly, use `dove init --host claude,codex` instead. Follow the [activation steps for your host](./docs/INSTALL.md#what-each-host-receives), then open a new session in the project and describe your task.

<details>
<summary>Building from source instead?</summary>

If there is no `.tgz` asset for the version you need, run these commands at the root of a trusted Dove checkout:

```bash
npm ci --ignore-scripts
npm pack
```

Use the `.tgz` file printed by `npm pack` in step 2.

</details>

## A research question in practice

> Our document classifier works on scans from devices we trained on, but struggles with new scanners. At inference we only get the page image. What have published methods already solved, and what would be worth testing? For now, just compare approaches. Don't change the code or start training.

Dove starts by looking at how prior work actually handles the problem. Before implementation, it asks three questions about **the same contribution**: why would it matter, what would it add to the strongest existing work, and how could we build and test it with the data and resources available?

Once you've chosen a direction, you can authorize the next step:

> Implement the proposed method. Use at most two GPU-hours for the first comparison. Reserve scans from some devices for validation only. Compare against a published method, simple data augmentation and our own model without the new module. Show me which kinds of documents still fail.

Suppose the full system beats the published baseline, but removing the proposed module improves accuracy on unseen scanners. The system may be useful, yet the evidence points away from the module as the source of that gain. That distinction changes both the next experiment and what belongs in the paper.

**You decide** the direction, target venue or standard, changes to hard constraints, extra spending, irreversible actions and trade-offs between conflicting requirements. Within that scope, Dove can choose a different method, implement it and revise the paper. A read-only request stays read-only. For ordinary engineering tasks, the goal is working software. [How decisions work →](./docs/USAGE.md#scope-plans-and-progress)

## Working with Dove

Ordinary conversation is enough. Seven optional [shortcuts](./docs/CAPABILITY_MATRIX.md#skills) let you ask for a particular kind of help:

| What you need | Skills |
| --- | --- |
| Find a worthwhile question, check sources and compare methods | `research` · `source` |
| Design a comparison, check the implementation and interpret results | `experiment` |
| Catch up on progress and the most important open question, without changing files | `status` |
| Write and revise the manuscript, prepare figures and captions, or request an independent review | `draft` · `figure` · `review` |

The main session is responsible for the result. It can delegate substantial implementation to `dove`, ask `dove-mentor` for an independent view of the whole approach, and use `dove-check` to verify costly runs, central conclusions and the final manuscript. [Paper review](./docs/USAGE.md#paper-review-and-cold-reading) is separate from the author's own checks.

## Picking up where you left off

- **Project records** live in `.dove/research/` as Markdown you control. When a session starts or resumes, Dove connects the goal and current evidence with recent handoffs. Results from different stages of the same round stay separate.
- **[Dreamer](./docs/USAGE.md#dream-tidying-what-the-project-learned)** uses the host's own agent to connect findings, sources and conditions worth remembering. When authorized work changes the research materially, it can do this during a break, at most once a day. Work doesn't wait for it.
- **`dove dashboard`** opens a [local dashboard](./docs/USAGE.md#dashboard-tracking-and-topics) for registered projects. It separates current records from the last dated interpretation, shows how the research evolved and highlights decisions that still need you. Viewing it doesn't start a model.

Global upgrades can refresh managed files in registered projects without archiving research records. See [upgrades and explicit maintenance](./docs/INSTALL.md#registered-projects-and-global-upgrades).

[Installation](./docs/INSTALL.md) · [Usage](./docs/USAGE.md) · [Capabilities](./docs/CAPABILITY_MATRIX.md) · [Output samples](./docs/DOVE_COMMAND_OUTPUT_SAMPLES.md) · [Packaging](./docs/PACKAGING.md)

## License

Dove is **source-available** under the [PolyForm Noncommercial License 1.0.0](./LICENSE). You can use, modify and redistribute Dove for noncommercial purposes under its terms. The license also explicitly permits use by educational institutions and public research organizations regardless of funding source. When sharing copies, include the license or its URL and any required notices.

The license does not grant general commercial use rights. It is not an OSI-approved open-source license. No separate commercial license is offered.

Bundled third-party components retain their own MIT, ISC and BSD-3-Clause licenses. See [Third-Party Notices](./THIRD_PARTY_NOTICES.md).

## Acknowledgments

Thank you to the people behind these projects. Here are a few ideas we learned from them:

- **Working across sessions.** [Trellis](https://github.com/mindfold-ai/Trellis) and [CodeStable](https://github.com/liuzhengdongfortest/CodeStable) informed how we hand off tasks. [OpenCode](https://github.com/opencode-ai/opencode) and [oh-my-openagent](https://github.com/code-yeongyu/oh-my-openagent) shaped our early work on host integration and agent roles.
- **Research and experiments.** [ARIS](https://github.com/wanshuiyin/Auto-claude-code-research-in-sleep), [autoresearch](https://github.com/karpathy/autoresearch) and [Academic Research Skills](https://github.com/Imbad0202/academic-research-skills) gave us different ways to think about running experiments and carrying their evidence into a paper.
- **Finding ideas in the literature.** [IdeaScientist](https://github.com/jiarui-liu/IdeaScientist) inspired the search for mechanisms across fields. [AISafetyHot-Hub](https://github.com/wuyoscar/AISafetyHot-Hub) showed how to turn daily reading into a reusable, topic-based library.
- **Figures and writing.** [AutoFigure-Edit](https://github.com/ResearAI/AutoFigure-Edit) and [Top-Conf Figure Gallery](https://github.com/qwdwqfwq/topconf-paper-figure-gallery) informed figure planning and editable artwork. [Paper Writing Tips](https://github.com/jbhuang0604/awesome-tips/blob/main/paper-writing.md) and [Academic Humanizer](https://github.com/AIScientists-Dev/academic-humanizer) helped us make scientific explanations clearer without overstating the evidence.

We share the [LINUX DO](https://linux.do/) community’s values of sincerity, kindness, solidarity and professionalism. Thank you to everyone who takes the time to share what they’ve learned and answer questions.
