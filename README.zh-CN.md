<div align="center">

# Dove

[English](./README.md) | **简体中文**

<img src="./docs/assets/dove-flight.webp" width="900" alt="一只白鸽衔着橄榄枝，飞过晨曦中的山湖">

</div>

**Dove 是装在 Claude Code、Codex、pi 和 DeepSeek Harness（dsh）里的科研搭档。** 它和你在同一个项目里工作，从读文献、想方法、写代码、做实验，一直到画图、成稿和审改。

Dove 这个名字取自信鸽。你告诉它要去哪里：想解决什么问题、最终要得到什么结果、有哪些限制。中途走哪条路可以变，最后要带回你能核实的成果。

<p align="center">
  如果 Dove 对你的研究有帮助，欢迎在 GitHub 仓库右上角点一下 <strong>Star</strong>，让更多研究者发现它。<br>
  <img src="./docs/assets/star.gif" width="182" alt="点击 Star，空心星星亮起，按钮变为 Starred">
</p>

[下载安装包](https://github.com/tianyunlinger02/dove/releases) · [快速开始](#快速开始) · [研究示例](#从一个研究问题开始) · [文档索引](./docs/README.md) · [许可](#许可)

## 快速开始

需要 **Node.js 22 或更高版本**、npm，以及上面任意一个 AI 编程工具。这里用 npm 安装下载到本地的文件。**公共 npm 仓库里的 `dove` 是另一个项目**，请勿直接按包名安装，也不要运行 `npx dove`。

**1. 下载安装包。** 打开 [GitHub Releases](https://github.com/tianyunlinger02/dove/releases)，选择要安装的版本，在 **Assets** 下下载 **`dove-X.Y.Z.tgz`**。不要选 GitHub 自动生成的两个 **Source code** 压缩包，它们不含构建好的命令行程序。

**2. 安装或升级。** 在下载目录里运行以下命令，把 `X.Y.Z` 换成文件名中的实际版本号。确认 `dove --version` 显示的版本与下载的一致。

```bash
npm install --global ./dove-X.Y.Z.tgz
dove --version
```

**3. 初始化项目。** 进入你要开展研究的项目根目录，运行 `dove`：

```bash
cd /path/to/your/project
dove
```

在菜单中选择 `claude`（默认）、`codex`、`pi` 或 `dsh`。如果要同时配置多种工具，也可以跳过菜单，直接运行 `dove init --host claude,codex`。按[对应的启用说明](./docs/INSTALL.md#what-each-host-receives)完成设置后，在项目里打开新会话，直接用自然语言交代任务即可。

<details>
<summary>需要从源码构建？</summary>

如果所需版本还没有 `.tgz` 附件，在来源可信的 Dove 仓库根目录运行：

```bash
npm ci --ignore-scripts
npm pack
```

使用 `npm pack` 输出的 `.tgz` 文件，从第 2 步接着安装。

</details>

## 从一个研究问题开始

> 我们的文档分类模型在训练时见过的扫描仪上效果很好，换一台扫描仪就容易分错。实际使用时，模型只能拿到页面图像。已有研究解决到了哪一步？还有什么值得做？先比较方案，不改代码，也不启动训练。

Dove 会先查已有工作具体怎么解决这个问题。动手之前，就要想清楚**同一项贡献**的三个方面：它为什么重要？比最强的已有做法多解决了什么？凭现有的数据和资源，怎样做出来并验证？

方向定下来后，你可以把下一步也交给它：

> 按推荐的方案实现，第一轮对比最多用 2 个 GPU 小时。留出几台扫描仪的数据，只用于验证。对照已发表的方法、简单的数据增强方案，以及去掉新模块的自家模型，看看哪些文档还是容易分错。

假设整套系统超过了已发表的基线，但去掉新模块后，在没见过的扫描仪上反而分得更准。那就值得保留系统已经做出的能力，同时重新判断：提升究竟来自哪里？这个模块还值得继续投入吗？答案既会改变下一次实验，也会改变论文里能写成贡献的内容。

**哪些事由你拍板？** 研究方向和目标档次、改变明确的硬约束、超预算或不可逆的操作，以及要求之间确实存在的冲突。在授权范围内，Dove 可以自行换方法、做实现、验证和改稿。只让它分析时，它就止于分析。普通工程任务则以交付能用的软件为准。[了解研究中的分工与授权 →](./docs/USAGE.md#scope-plans-and-progress)

## 日常怎么用

平时直接对话就行。想指定某类工作时，也可以用这七个[快捷入口](./docs/CAPABILITY_MATRIX.md#skills)：

| 你想做的事 | 对应能力 |
| --- | --- |
| 找到值得研究的问题，核实文献，比较完整方案 | `research` · `source` |
| 设计对照实验，核实代码做了什么，解释结果 | `experiment` |
| 只读了解项目近况、最有价值的进展和关键困难 | `status` |
| 写作与修订论文，制作图件和图注，或请独立读者审稿 | `draft` · `figure` · `review` |

主会话对整项结果负责。大块实现可以交给技术协作者 `dove`；需要重新审视整条路线时，由 `dove-mentor` 独立判断；昂贵实验启动前、采纳核心结论前和完整稿件交付前，由 `dove-check` 复核。[独立审稿](./docs/USAGE.md#paper-review-and-cold-reading)与作者自己的工作复核分开进行。

## 换个会话，研究怎么接得上？

- **研究记录**保存在项目的 `.dove/research/` 目录里，是你可以直接查看和编辑的 Markdown 文件。新会话或压缩恢复时，Dove 会把目标、当前证据和近期交接放在一起。同一轮里，甲阶段的结果不会被当成乙阶段的结论。
- **[Dreamer](./docs/USAGE.md#dream-tidying-what-the-project-learned)** 用当前工具的原生代理，把有价值的发现、成立条件和出处整理起来，供后续设计使用。获准推进的研究有实质变化时，可以在工作间隙整理，每天最多一次。研究不必等整理完成。
- **`dove dashboard`** 启动[本地面板](./docs/USAGE.md#dashboard-tracking-and-topics)，集中查看已登记的项目。你能分清现在有什么结果、上次整理时怎么判断、为什么换过路线，以及还有什么事需要你决定。打开页面不会启动模型。

全局升级可以更新已登记项目中由 Dove 管理的文件，不会顺带归档研究记录。详见[升级与主动维护](./docs/INSTALL.md#registered-projects-and-global-upgrades)。

以下详细指南以英文为主：[安装](./docs/INSTALL.md) · [使用](./docs/USAGE.md) · [能力一览](./docs/CAPABILITY_MATRIX.md) · [输出示例](./docs/DOVE_COMMAND_OUTPUT_SAMPLES.md) · [打包](./docs/PACKAGING.md)

## 许可

Dove 采用 [PolyForm Noncommercial License 1.0.0](./LICENSE)。**你可以按条款出于非商业目的使用、修改和分发 Dove。** 许可还明确允许教育机构、公共研究机构等使用，不受资金来源限制。分发副本时，须附上许可全文或其网址，并保留许可要求的声明。

Dove 属于源码可用（source-available）软件。该许可不授予一般商业使用权，不属于 OSI 认可的开源许可证。目前不另行提供商业许可。

随包分发的第三方组件仍适用各自的 MIT、ISC 或 BSD-3-Clause 许可证，详见[第三方声明](./THIRD_PARTY_NOTICES.md)。

## 致谢

感谢以下项目的作者和贡献者。Dove 在几个具体问题上受到了他们的启发：

- **怎样让工作接得上。** [Trellis](https://github.com/mindfold-ai/Trellis) 和 [CodeStable](https://github.com/liuzhengdongfortest/CodeStable) 启发了任务交接与分派的设计。[OpenCode](https://github.com/opencode-ai/opencode) 和 [oh-my-openagent](https://github.com/code-yeongyu/oh-my-openagent) 帮助我们理解如何接入宿主、组织不同角色协作。
- **怎样从实验走向论文。** [ARIS](https://github.com/wanshuiyin/Auto-claude-code-research-in-sleep)、[autoresearch](https://github.com/karpathy/autoresearch) 和 [Academic Research Skills](https://github.com/Imbad0202/academic-research-skills) 为自主实验、积累证据和组织论文提供了不同的思路。
- **怎样从文献中找到新思路。** [IdeaScientist](https://github.com/jiarui-liu/IdeaScientist) 启发我们跨领域寻找可借鉴的机制。[AISafetyHot-Hub](https://github.com/wuyoscar/AISafetyHot-Hub) 展示了怎样把日常阅读积累成可以按方向复用的文献库。
- **怎样把研究讲清楚。** [AutoFigure-Edit](https://github.com/ResearAI/AutoFigure-Edit) 和 [Top-Conf Figure Gallery](https://github.com/qwdwqfwq/topconf-paper-figure-gallery) 为论文图的构思和可编辑制图提供了参考。[Paper Writing Tips](https://github.com/jbhuang0604/awesome-tips/blob/main/paper-writing.md) 和 [Academic Humanizer](https://github.com/AIScientists-Dev/academic-humanizer) 启发我们把科学解释写得更清楚，同时保持原有的证据强度。

我们认同 [LINUX DO](https://linux.do/) 社区倡导的“真诚、友善、团结、专业”。感谢每一位乐于分享经验、耐心答疑的社区成员。
