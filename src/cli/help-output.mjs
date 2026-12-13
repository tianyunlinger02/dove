export function renderDoveHelp() {
  return `dove

用法：
  dove --help
  dove --version
  dove init [--project <dir>] [--host <host>...] [--json|--format json]
  dove update [--project <dir>] [--host <host>...] [--json|--format json]
  dove uninstall [--project <dir>] [--json|--format json]
  dove doctor [--project <dir>] [--figure-api] [--json|--format json]
  dove projects import --project <dir>... [--sync] [--json|--format json]
  dove projects sync [--json|--format json]
  dove projects status [--json|--format json]
  dove collaborate inspect [--project <dir>] [--socket <absolute-path>] [--pane <%id>] [--lines <1..200>] [--json|--format json]
  dove collaborate paste --project <dir> --target-file <inspect.json> --message-file <text-file> [--json|--format json]
  dove dashboard [--port <port>] [--bind <address>] [--password-file <file>] [--json|--format json]
  dove watch run [--project <dir>] [--json|--format json]
  dove watch configure --project <root> --mentor <json-file> [--json|--format json]  # --mentor 是建议 JSON 文件路径
  dove topic start [--project <dir>] [--json|--format json]
  dove figure --project <root> (--prompt <text>|--prompt-file <file>) [--image <file> ...] --output <file.png> [--size <size>] [--quality <q>] [--background <b>] [--json|--format json]
  dove figure --tools [--json|--format json]
  dove figure --compare --before <file> --after <file> --width <length> --output <file.png> [--dpi <n>] [--project <root>] [--json|--format json]
  dove figure --proof --figure <file>@<length> [--figure <file>@<length> ...] --output <file.png> [--dpi <n>] [--project <root>] [--json|--format json]
  dove figure --pages <manuscript.pdf> [--body-pages <n>] --output <file.png> [--dpi <n>] [--project <root>] [--json|--format json]
  dove settings [--host-migration on|off] [--json|--format json]
  dove cold-read --pdf <manuscript.pdf> [--pdf <supplement.pdf>] [--venue <text>] [--project <dir>] [--json|--format json]
  dove dream [--project <dir>] [--host <host>] [--transcript <file>] [--save <json-file>] [--json|--format json]
  dove context [--project <dir>] [--host claude|codex|pi|dsh]
  dove paper-search-server        （宿主按项目 MCP 配置启动，带网络超时的论文检索服务）
  dove mentor brief [--project <dir>] [--host <host>] [--trigger <text>] [--user-source <path>] [--since <range>] [--until <range>] [--user-original <text>] [--opinion <path>] [--artifact <path>...] [--watch] [--json|--format json]
  dove hook session-start --project <dir>
  dove hook user-prompt-submit --project <dir>
  dove hook session-start --host codex
  dove hook user-prompt-submit --host codex
  dove hook stop --project <dir>
  dove hook stop --host codex
  dove hook subagent-start --host codex
  dove hook <事件> --host pi|dsh  （pi 扩展和 dsh 钩子文件调用）
  dove hook statusline --project <dir>

宿主可选 claude、codex、pi、dsh，可用逗号多选；默认 claude。Codex 使用 AGENTS.md、.agents/skills、.codex/agents、项目 MCP（检索工具默认放行）、由 Dove 管理的常驻操作说明（保留自有 developer_instructions 的项目需读文件版）、两个上下文 hook、回合结束时按需送阶段参考的 Stop hook 和 Dove 角色启动时的近况 hook；需项目信任及 /hooks 审核，不自动代批，dove doctor 会列出还没信任或没批准的部分。/skills 浏览技能，$dove-* 显式调用；不安装 Dove 状态栏。pi 用生成的项目扩展 .pi/extensions/dove/index.ts（信任项目后生效）：操作说明常驻、同一套 hook、dove_agent 跑 Dove 角色、论文和网页两个工具、状态挂件。dsh 的操作说明在 AGENTS.local.md，hook 写在 .dsh/hooks.json，经 dsh 的 Claude Code 钩子桥接插件运行，配置档里接一次（dove init 会打印步骤）。update --host 替换已选集合，不传则保留。

普通 Claude 会话是 Dove 的主要入口；--agent dove 与平铺的 /dove:* Skills 只是可选快捷入口。CLI 管理项目接入、诊断、面板和论文追踪，也可通过 dove figure 调用配置的图像模型，但不启动审稿模型。dove dream 只准备旧理解、研究原文导航、过滤后的会话节选和跨项目经验，附件放项目外的 $TMPDIR 隔离目录；由宿主原生、有工具的 dove-dreamer 理解研究、提出有依据的新思路并说明项目，不另调文字 API。把结果写入本次 materials.json 同目录的 resultFile，用 dove dream --save <json-file> 校验并保存本批 synthesis、history、experiences 及面板展示，逐项返回保存结果。来源版本对应准备时的材料；缺失视图不借用旧批。原文整理或归档后重新取材料清单，核对来源再保存；无效结果和陈旧版本不覆盖已有理解。没有宿主运行时不会产生新理解或解释性展示，面板继续显示上次结果及真实更新时间，不自动后台整理。导师 dove-mentor 与工作复核 dove-check 的新判断使用宿主原生全新只读子 agent，不传执行对话；同一结果的修正可回原 check 定点复看，不支持续接的宿主交完整原报告、修正与证据给新上下文。完整交回按 communicate 保存和接续，已解决的问题不重复确认。导师可检索网页和论文，靠自己的 MENTOR_NOTES.md 延续判断；Review Skill 按任务选择论文审稿、冷读或语言排版对照审查的独立上下文，不固定使用同一个论文 reviewer。

Dove 按用户要求的方向、完整能力、目标档次和边界选择做法。研究构思从一开始就要在同一项贡献上兼顾重要性、新意与可行性；普通工程以实际可用为准。接手时对照当前阶段的记录、近期结果与交接，核实上次整理后有什么变化。同号不同阶段分别配对，记录为进行中不证明任务仍在运行。状态栏显示本轮目标和主指标；阶段变化和压缩恢复时，钩子提供研究标准的小节索引。历史停滞或没有答复记录不等于需要用户决定。指导更新后送近期变更；摘要放不下时先给现行说明入口，送出后不重复。

dove figure 调用 settings.figure（baseURL、model，可选 apiKeyEnv）配置的图像模型，向服务发送 prompt 和输入图；用户配置了图像服务并要求画图，就是对这些请求的授权，不必每次另行确认。无 --image 时生成，有图时编辑，--image 可重复；图片和输出可在任意位置，相对路径按 --project（默认当前目录）解析，输出文件已存在时自动加序号，不覆盖。密钥依次取 Dove 配置目录里的 figure-api-key 文件、apiKeyEnv 指定的环境变量；图像接口就是宿主所用的模型网关时，也用宿主已有的密钥。遇到限流或网关错误会自动重试，失败时显示服务返回的原因。它用来做构图和示意素材，真实结果与文字在 PPT 里组合；dove figure --tools 列出本机做 PPT 的 Python、PPTX 转 PDF 与 PDF 转 PNG 的命令。CLI 不能调用宿主内置 image_gen，Claude Code 宿主也没有这种工具。

dove doctor 默认离线、只读，检查软件、项目接入、已记录宿主配置和 Markdown 研究文档外层可读性。显式加 --figure-api 时，向已配置服务的 /images/generations 与 /images/edits 各 POST 非法 JSON（不含 prompt、model 或图片），约 5 秒超时、禁止重定向；401/403 可换用已有的下一个密钥，其余失败不重试。静态检查通过且两端点均返回 400/422 时退出 0，表示拒绝测试符合预期，不代表真实生图成功；其他响应、超时或缺配置退出 1。

dove figure --compare 把同一张图的改前和改后按投稿里的实际宽度（如 83.34mm、3.28in、236.84pt）排成对照，单栏图并排、通栏图上下排；--proof 把整套图各按自己的实际宽度排进一张总览，单栏图两两并排、通栏图独占一行，用来对照字号阶梯、配色和着色方式。输入是 PNG、JPEG、WebP 或 PDF（取第一页），默认 150 dpi；位图按 300 dpi 印刷不够清晰时会提示。合成用 dove figure --tools 找到的带 python-pptx 的 Python（自带 Pillow），PDF 用 pdftoppm 转换；相对路径按 --project 解析，输出文件已存在时自动加序号。dove figure --pages 把编译好的稿件 PDF 所有页排成一张版面总览，标出各栏底部空白、中间大片空白和几乎只放图表的栏，并按参考文献标题算出正文用了几页；给 --body-pages（如 8）时再和正文页数上限比较。需要 pdftoppm 和 pdftotext。

dove dashboard 在本机起一个网页，分开显示当前阶段记录、上次整理的时间与当时判断；材料变化后保留旧理解供回看，只有明确有效的待决事项才集中提醒。项目页可展开研究正文与历程；--json 提供完整记录数据。另有跨项目经验和各项目反复出现的纠正（默认 127.0.0.1:7788，远程用 SSH 端口转发打开；挂到公网隧道时用 --password-file 开启密码登录，所有页面和数据接口都要先登录）。面板的「设置」页可管理项目登记、论文追踪（关键词、作者、arXiv 分类、每天运行时间、代理、可选的 Semantic Scholar key）和面板密码；论文追踪在面板运行期间每天自动执行，也可用 dove watch run 手动执行，结果写入各项目 .dove/research/watch/。导师追踪判断由主会话每周自主安排一次，用户要求时也做，不依赖轮次。dove mentor brief 无已保存判断或满七天时附追踪材料，--watch 可在未到期时也附材料；附件选择不自动把本次有界判断改成完整追踪。本次做完整追踪时返回论文影响表和领域扫描，配置确需修正时再给建议 JSON；有用论文累积为可导 BibTeX 的项目文献库。无新论文时补旧文默认关闭。

dove collaborate inspect 只读一个现有 tmux server（当前／默认 socket 或明确 --socket），列出 pane 元数据与登记项目；--project 是精确目录范围，不要求安装 Dove，嵌套登记项目单独归属。只有指定 --pane 才回读有界画面，默认 80 行、最多 200 行及 64 KiB；--lines 只随 --pane 使用。列表失败与空列表分别返回，输出始终为 JSON，可将单 pane 的 inspect 输出保存为 --target-file；消息和 target 文件的相对路径按当前工作目录解析。paste 只消费明确身份字段，重核 socket、进程、路径、程序与活性；支持程序 basename 为 claude、codex、pi、dsh（含 .exe），拒绝 shell、node 和不明应用，不凭标题猜 UI。宿主须先从真实界面确认输入安全和草稿；元数据、capture 关键词都不是许可或 UI 就绪证明。正文通过 stdin 装入独立 buffer，按字面 paste-buffer -r -p -d，不自动 Enter、不自动重试，只清本次 buffer；-p 仅在应用请求时启用 bracketed paste，不保证任意应用安全。粘贴后另行 inspect 核实草稿，再由宿主现有终端工具单独提交；退出码不证明本次入队或对方已读。此命令不扫描其他 socket、不启动 tmux、不调用会话或模型。

dove watch configure 显式保存导师追踪建议，只修改 --project 解析到的单个已接入项目。--mentor 接收 JSON 文件路径（相对路径按当前工作目录解析），不是内联 JSON 或导师文本；对象只允许 keywords、authors、venues、institutions、seedPapers 的字符串数组，至少提供一项。出现字段替换，缺席保留，[] 清空；enabled、categories 保持不变，source: mentor 只表示导师建议已落盘，不代表用户确认。此命令不调用导师、模型或网络，不执行追踪；watch run 行为不变。

dove cold-read 只准备冷读材料，不启动模型：把编译好的稿件 PDF 转成逐页文字和页面图片，放在项目外的临时目录，并输出调用正文；由 Review Skill 使用全新的独立论文评价上下文，读者只看这份稿件，不读源码、结果或项目背景，返回读完第一页的理解、行话清单、读不懂的地方、防御性措辞、图表和版面问题。需要 pdftotext 和 pdftoppm。

dove mentor brief 生成导师调用材料：用户原话摘录、身份卡里的完整目标和核心能力、明确提供的原始结果、Dove 算出的事实，以及宿主记录的目录。--host 默认 claude，其他宿主请显式选择；本人原话与讨论按项目目录从 Claude Code、Codex 和 pi 的现有会话提取，注明来源，排队 human 按送达身份去重，dsh 无本地会话适配。历史计数、追踪清单和模型综合只是材料，不替代本次范围或用户决定；完整追踪和其他判断按本次任务展开。渲染器不写科研文件；CLI 可刷新已支持宿主的原话摘录及其派生索引，不启动导师模型或保存导师判断。hostMigration 默认关闭，开启后升级只登记一次待办，宿主在工作告一段落时处理，不停任务、不改结论或原话。磁盘更新不等于活会话重载。
`;
}
