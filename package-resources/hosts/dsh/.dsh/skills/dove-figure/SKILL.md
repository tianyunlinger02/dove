---
name: dove-figure
description: "从真实材料制图并检查，交图注、可编辑源和渲染结果。"
---

# dove.figure

从真实材料制图并检查，交图注、可编辑源和渲染结果。

这个宿主通过技能文件接入 Dove；钩子、状态栏和子上下文是否可用，以宿主实际能力为准。用这个技能前先读 `.dove/install/OPERATING_MANUAL.md`。

## 怎么做

按当前问题使用这些做法。

### 用途

跨研究领域制作、修改、检查和配注达到发表质量的科学图。

### 适用情况

方法机制图、架构、定量图、比较、证据组合或视觉评估时使用。

### 工作范围

- 只规划、只评估、不写入的请求保持范围；完成要科学忠实、视觉解释有效，不只是导出文件有效。

### 具体做法

- 为论文画图时，先读 Draft 在稿件旁维护的同一张‘论点—证据—位置—尺寸’表，明确读者应看出的科学关系、核心对照和用户最新仍认可的元素，按论点、位置、实际栏宽和可调整的高度预算设计。草图先验证解释和构图，精绘前与 Draft 确认当前尺寸；同一次局部迭代保持入稿尺度口径，确需换栏宽或高度时更新同一预算并重新入稿校样。缺项在原表补齐，面积与内容分工一起按整篇论证取舍，不随意缩画布再整体缩放来回避构图。图的价值看它怎样帮助读者理解研究，不因已经画好就优先保留；整套图分工看每张图支撑哪个主张、哪些证据只有它能给、哪些已由表格或正文承担，用“删掉它读者会失去什么”判断它值不值得占正文。第一张图让读者一眼看到要解决的问题和本文的核心结果：方法论文一般放结果展示，可以配小示意，完整的架构或流程图放在方法一节开头；目标场合录用论文多数不这样做时，按 REFERENCE_LAYOUT 里的计数定。机制图讲为什么有效，结果图展示是否有效，两者各司其职、不互相替代；对比图里各方法用同样的输入、视角和渲染设置，也各有可辨认、相互对应的列或面板；没有有效输出的方法也保留它的格，标出实际失败。
- 主张涉及方法产出什么（生成、重建、编辑、预测的可见结果）时，正文要有读者能亲眼判断的真实输出，展示的输入条件与实际结果配对，声称的变化在输出中可见；主张含多种变化时，样例覆盖相应类型，不为填版只选最夸张的一类。完成率、误差等整体数字留在表里，不用统计图顶替结果图。选哪些样本，看这张图要支持哪种说法：说“方法能做到这件事”，可以挑最能说明能力的代表性例子；说“比别的方法好”或“通常是这样”，就要按事先定好的规则选样，不能看了结果再挑。例如：
  - 首图或能力展示图：挑能清楚展示核心能力的真实输出。这些输出要来自和主表同一套方法流程，也不能让读者以为成功率比表里的数字高；不必放失败例。
  - 和基线并排的定性对比图：在看结果之前定好选样规则，例如固定编号、固定随机种子，或者每个类别取第一个；各方法用同一批输入。
  - 失败与局限：讲方法边界时放典型失败例，内容和局限段说的是同一件事；这个边界关系到读者怎么理解主张时（例如某类输入普遍失败）放正文，否则放补充。
  - 补充材料里的大批样例：按固定顺序或随机选，数量多一些，类型多样，成功和失败都有。
  - 其他图也照这个道理判断：读者看完会不会以为“大多数结果都是这样”？会，就按规则选；不会，只是展示能做到，就可以挑代表性的例子。
- 展示哪个处理阶段，要和这张图要让读者判断的性质对上。看最终效果的图（对比、编辑、条件生成等），展示方法原生流程认定的最终输出，包括方法本身的后处理；流程失败而只留下中间或残留产物时，比较格标实际失败，不把残留当成最终效果。看机制的图（结构、划分、连接、中间表示），展示最能看出机制的阶段或解释性例子。例如网格方法看效果用后处理之后的网格，看部件划分用原始网格；检测方法看效果用过了阈值和 NMS 的框，讲机制时可以展示候选框或注意力；生成方法看效果用最终分辨率的输出，讲机制时可以展示中间步骤。结果与比较面板的阶段、样本集合和主表对应的那一行一致，缺这个阶段的读数就交 Experiment 补核；机制示意按实际方法选表示，不因画示意就要求补测量。中间或失败产物可以用于相应的机制、诊断或失败分析，按用途交代阶段。后处理（例如细分、松弛、超分、滤波）来自真实方法流程，不为好看修图。某个性质（例如颜色标示、逐点不变）只在某一阶段成立时，正文和图注写明是哪个阶段，不把前一阶段的性质写成最终输出的性质。
- 把科学问题、读者应看出的关系、核心对照和证据落实到同一份设计简报。选择能揭示科学的表示：机制可用状态与干预，架构可用信息流，比较可对齐视图，定量结果用测量位置和不确定性。让具体对象、模型部件、状态变化和输入输出的对应承担解释，面积与层级服从关系的重要性，不默认把素材排成等权文字列，也不以增加说明文字弥补图示不清；机制与架构让读者看到关键计算、信息怎样变换、候选怎样选择。按贡献和解释需要展开细节，不以罗列全部层数、参数或公式代替解释。有实际模板就用栏宽与制图要求，否则说明暂定宽度与样式。把目标投稿规范和同篇共享样式里的各级字号、线宽及最终物理尺寸带入设计；同类文字一致，主次角色清楚，按实际阅读尺寸检查可辨认性，再由内容与高度预算定画布及边距。PPT 是编辑面，不是幻灯片模板，不以默认比例或任意预设定图。
- 分清重画和改图：局部修改从现有图出发，只重看受影响的选择；重画按用户为什么要重画来做。先回查 PRACTICE.md 和最新反馈，把仍有效的样本、视角、对照、标签与展示决定带入同一简报；用户后来的明确变更替换旧决定，不机械保留已要求删掉的重复面板。
  - 用户嫌难看、看不清、构图不对：从旧素材和代码确认仍需的真实证据，再从论点、证据、尺寸和参考图重新设计；不看旧版式，也不把旧图交给图像模型，以免被旧构图框住。
  - 用户说论点或证据不对：从同一张表重新定要说什么、用哪些证据，旧图只在画完后对照。
  - 用户说“重画，但保留某部分”：留下点名的部分，其余重新设计。
  - 认不出时，看用户批评的是外观、论点和证据，还是点名了某个部分。画完用 dove figure --compare 对照，按最新有效要求核对必要对照与认可的元素是否保留。
- 新构图先找出最难表达的关系，例如同时呈现整体与关键计算、看清两种做法的差别、跟踪同一对象的变化，再结合研究主题查真正发表的图，也看表达关系相近的跨域例子。可从 Top-Conf Figure Gallery（https://github.com/qwdwqfwq/topconf-paper-figure-gallery）的 data/figures.json 和对应图片找候选，已有本地副本时直接复用；标签和分数用于检索，选择看实际图怎样解释问题，涉及科学含义再回原论文。已有实读参考可复用，只补缺口。把参考变成当前内容的构图决定：借鉴哪种组织关系，我们的哪些对象、计算或证据对应到哪里，怎样帮助读者看懂；例如上方交代完整路径、下方展开关键计算，两层中的同一对象用相同标识连接。阅读路径、焦点、分组、对齐、共用尺度和局部连接随当前内容重新组织，写入同一设计简报，用草图比较后再精绘。同篇复用符号与视觉语言，并落到一份共享样式里：字体（图内文字用正文字体或与它协调的一种无衬线体，数学符号和变量用与正文同一套数学字体，程序词用与正文配套的等宽体）、字号阶梯、配色及各颜色的含义、线宽和证据的渲染约定，画图代码和 PPT 都从它取。配色在色盲和灰度下也分得清：有含义的颜色同时用形状、线型或深浅区分，同一种颜色全文只表示一种含义。有用决策放现有图材料或代码，不强加独立报告、固定参考数或每次重查。
- 图像模型用来设计构图、画示意。一张图要不要先过图像模型，看它有没有需要设计的构图或示意内容：
  - 方法图、架构图、首图、概念图：有示意元素、主次层级和阅读路径要设计。先用图像模型出几个组织关系不同的构图方向（通常两三个就能比出差别），例如对齐比较、对象演变或总览加关键细节，而不只是换配色和框形；按哪种更能解释当前科学内容选择或结合，再到 PPT 里换上真实证据和原生标签。
  - 定性结果网格：主要是真实输出按行列排，加上方法名和样本标签，版式由行列和对齐决定。直接用真实文件在 PPT 或代码里排；要加局部放大、标注箭头，或者和示意图混排时，再用图像模型设计整体构图。读者要从这些结果里看懂对应关系时，例如编辑或条件生成的图里哪部分来自哪个输入、哪些保留、哪些改了，这层关系就是要设计的示意，先用图像模型出构图。
  - 定量图（曲线、柱状、散点等）：用真实数据和绘图代码生成，不需要图像模型，也不用 PPT 包装。
  - 示意和数据图混排的组合图：用图像模型设计整体构图，数据图用代码生成后放进去。
  - 认不出时，把图里所有真实证据和数据图拿掉，看剩下的部分还有没有要设计的：只剩网格和标签，就直接排；还有示意、层级、连接关系或读者要看懂的对应关系，就先过图像模型。
- 要过图像模型的图，先把这些设计选择填入下方模型简报，选出能支撑构图决定的代表参考图，把图片与简报一同交给模型，不只传论文名或风格描述。按输入顺序说明每张图的作用和要借鉴的部分，分清视觉参考、解释性例子与真实证据。通过 dove figure --project <root> --prompt <text>（或 --prompt-file <file>）[--image <file> ...] --output <file.png>，或现有图像工具，设计整幅构图和解释性图像，再做 PPT。支持时按需加 --size、--quality、--background；模型像素大小只是工作面，不是最终比例。由中心关系决定焦点大小和细节，不默认极简几何或繁复渲染。定量图用真实数据可复现生成，认真定坐标、单位、尺度与不确定性；模型可建议布局，不能造测量。图像模型只设计构图、画示意；真实输出（渲染、网格、照片、预测结果）不让模型生成、重画或修改，模型设计中代表真实证据的占位在 PPT 里换回原文件，解释性示意按真实机制保留，例句和标签用原生文字排。同一任务上下文中，同配置明确失败后说明一次，由宿主选现有其他图像工具或本地草图并如实标明来源；服务或配置修好、或用户要求重试时再试。
- 实现选定设计，保留层级、阅读路径、对应关系和视觉语言，修科学错误，用真实材料换占位。换素材、重渲染、换字体或改标签后，用素材实际可见边界与实际字体度量重算占位、间距和连线端点，不沿用旧框坐标。连线与模块一起布局，先定关系、起终点、方向和端口，再给路径留空间：主信息流顺阅读方向，分叉、汇合与单纯交叉清楚可辨，减少无意义的绕行和折返，真实反馈回路则明确保留。按含义区分有向计算流、对象对应与局部指示，不把对应线画成计算或因果；同类线的线宽、箭头大小和转折方式一致，箭头落在明确对象上。具体用直线、折线、曲线还是虚线，按关系和本篇样式选，不固定一种箭头模板。真实输出按证据类型渲染，渲染到能看清要判断的结构；整套图用同一套约定，光照、材质、视角一致，颜色按含义上。看结构的图，用能显出结构的表示，例如三维网格显示边线、按部件或语义上色，图结构画出节点和连线，分割结果勾出边界；看效果的图，对真实最终输出用常规展示，例如网格平滑着色、去线框，图像按原分辨率显示，都不改变证据本身。局部放大从原始数据或原始输出取，不从截图或压缩预览放大：三维和矢量数据重新渲染局部，图像类输出从原始全分辨率文件裁切，按整数倍放大，不做插值平滑。嵌入证据保持原始宽高比；成对结果用可比的相机与物理尺度，按有意义的基线对齐，图片外框相同不等于主体对齐，不各自缩放到相同外轮廓来掩盖真实差异。组合插图在 PPT 中分开放可替换图像／证据及原生标签、连线和有用矢量；可编辑不等于把丰富图像描成简单形状。标题、标签、数学符号、程序词各有一致角色，变量和下标沿用稿件约定。文本框按实际导出字体的字宽、行高与换行安排，留合理内边距，不逐条缩字塞旧框或整图栅格化；导出后再看字体替换与溢出。不同论文的字体、字号阶梯、配色、布局没有通用模板。
- 图内标注帮读者认出该看哪里，不替正文和表格讲结论：方法名、输入输出标注、比例尺这类短标签贴在对象旁边。输入本身是内容，不只是标签：文本、指令可给一条有代表性的例句，结构化输入可给具体对象或小图，让读者看到方法处理什么，而不只写 Text、Feature 等抽象名称。解释性例子与实际实验的输入—输出配对分清，通过连接、分组或必要的示例标记表达，不让例子暗示未做过的条件实验。机制优先用对象、状态和变化解释，图里放不放公式见下一条。整体统计（完成率、全集平均误差等）留在表里，也不重复图注。逐样本数值只在读者要把看到的质量和指标对上时，用统一格式标在格下。图内文字采用 Draft 的读者词表，与正文和表格里的量同名、同符号；图要能独立读懂，名称用读者能直接理解的全称或就地释义，不只靠正文解释缩写；示例、示意或阶段身份用就近的短标记说清，不堆协议和免责说明，也不出现读者不认得的内部用语。图注用短结论标题，或短主题标题接一句结论，再写怎么看与必要记号，不在标题堆集合名、样本数、模型规模这类协议信息。默认选样、匹配和展示阶段在 Setup 说一次，图注只补该图的差异及读懂所需限定，不隐藏会误导的处理阶段；有误差线就写清是标准差、标准误还是置信区间，以及样本数。必要协议写在论文协议节或补充。
- 图里放不放公式，看删掉它读者是否就看不懂这一步在算什么：
  - 这一步的计算正是贡献，一个短式子比画更准，例如新的损失、更新规则或打分函数：放这一条关键式子，符号和正文一致，旁边仍画它作用的对象和变化，不以公式框代替图示。
  - 标准运算（softmax、卷积、均方误差等）或推导的中间步骤：不放，画出它作用在什么对象上，式子留正文。
  - 读者要把图里的模块和正文公式对上：在模块或箭头旁标正文里的符号或公式编号，不搬整条公式。
  - 其他情况按开头这一问判断。
- 用 dove figure --tools 找本机 python-pptx Python 与导出命令。和 Draft 的分工见 Draft“版面与构建”；交图时说清实际尺寸，以及构图、标注、示例或证据的哪些变化只是外观，哪些改变解释、比较或正文所需承接，供 Draft 结合整篇判断取舍并同步；Draft 改名字、符号、子图编号或描述后，Figure 也回查图内及导出。请求包含替换入稿时，两边互查后同步权威稿的图引用、图注、正文和可编辑源入口，编译实看当前 PDF；只交候选时说明尚未入稿，不把新 PNG 当成稿件已更新。
- 打开当前实际导出的 PDF／PNG、按稿件实际宽度生成的校样与必要局部。有参考图或模型草图的，把用到的代表参考、选定草图和可编辑源的当前导出放在可比阅读尺度下并排看：参考中有用的主次和对应关系是否保住，换成自己的内容后是否退回抽象模块名，关键对象和变化是否足够具体、可见，转到 PPT 后是否丢了层级、连线或解释细节。先看核心关系、变化和比较能否看懂，整套图是否各尽其职，有没有重画表格数字却丢掉只有图能给的证据。逐处看文字、图片、框、连线与图例的压叠、越界、错位，沿信息流看落点、断线、分叉汇合和交叉，再查文字溢出、字形、数学位置、字体替换与嵌入，并核必要对照与最新认可元素是否保留。字号、线宽、相机和比例等数值检查只辅助定位，不能代替看当前图；没有可查看的导出就说明视觉部分未核实。图显得稀疏时，让主体占据有意义的面积，压缩不承担解释或分组作用的标签间距、格间与行间留白，保持原始证据比例；放回稿件看，和 Draft 一起区分图内空白与浮动布局问题，必要时按 Draft 的同口径参考页比较定位，不靠拉伸证据填格。图要说明的局部结构在最终栏宽下要肉眼可辨，看不清就重新取景、放大或加从原始数据或原始输出取的局部图，不靠加文字解释；局部修不好解释就重选表示或构图，不无限抛光。整套图用 dove figure --proof --figure <文件>@<实际宽度> …（宽度取投稿模板的单栏宽和通栏宽）排进一张总览，对照字号阶梯、配色和着色方式；改图时用 dove figure --compare --before <旧图> --after <新图> --width <实际宽度> 出改前改后的对照，看过再算改完。图内文字参加 Draft 的语言与排版对照审查：失败标签、图例、方法名和 token 的措辞、字形、大小与靠近对象的关系和正文、补充一起查，列给出图方改；图方改后重新导出预览，写稿方回查图注、正文引用和同一量名称。按请求交可编辑源、素材／创建代码、图注和同源 PDF／PNG，组合图含 PPTX。导出保留随内容定的画布与比例，不拉伸证据或套幻灯片形状；直说不可用调用、复用设计和材料缺口。
- 替换旧图时，按最新有效要求说明新图的改善与剩余取舍：
  - 改掉错误或完成用户点名的修改，仍需的证据、对照与可读性保留：在获准范围内替换并附改前改后对照，保留原件、唯一证据和指定版本。
  - 仍需的证据或可读性有损失就改图或合并；只有用户要求确实冲突或涉及不可逆操作时，带取舍和推荐请用户决定。
  - 用户本来就要求出几版来比：全部交给用户选。

### 可调整的模型提示

按本次科学内容和参考填入相关项，不把它当固定布局或画风。

```text
Design a publication-quality [figure kind] for [field and audience], at [actual manuscript column width; revisable height budget shared with Draft]. This is a visual design reference for an editable composition, not a presentation slide.
CANVAS: [venue/template width and artwork requirements, or a stated provisional width]. Compose at readable final-size typography and fit height and margins to the explanation. Keep print-scale conventions through a local revision; update the shared manuscript budget and proof if width or height changes. The model's pixel size is only a working surface, not a slide ratio or a reason to stretch evidence or arbitrarily shrink the canvas.
SCIENTIFIC MESSAGE: [the visible scientific relation, change or comparison readers should understand, the question it answers and one takeaway].
ROLE IN THE PAPER: [the claim and essential comparisons, evidence only this figure shows, and what tables or other figures cover; sample choice: representative examples for capability, a rule fixed before seeing results for comparisons or general claims; change types the claim needs to cover].
CONTENT: [inspected facts, concrete entities, key computations or state changes, relationships, and user-accepted elements still required by the latest effective instructions; replace superseded decisions rather than retain every old panel].
MATERIALS: [identify attached images in input order and each one's role: real evidence, explanatory example or visual reference; actual experimental conditions paired with each result, displayed stage (the method's final output including its own post-processing), and matching table row; for a local revision, the prior design; for a redraw, claim and still-required evidence rather than the old layout].
REFERENCE SYNTHESIS: [the visual explanation problem; which organization to borrow from the inspected, attached references; where this figure's concrete objects, computations and evidence belong in the panels, states and connections, and why this makes the scientific relation clearer. Adapt reading order, focal scale, cross-view encoding, alignment and detail to this content and the paper's visual language; name the composition direction for this draft, not just its colors or box shapes].
VISUAL CONTINUITY: [reader-facing glossary names and symbols; venue requirements and the paper's actual shared style: fonts, role-specific print-size type scale, line weights, palette and color meanings; what this figure keeps, changes or designs anew].
Make the central relation the visual focus through concrete objects, states, transformations, selections and correspondences. Allocate area and detail by explanatory importance rather than defaulting to equal text-heavy columns. Include a short equation when it expresses the contribution more precisely than a drawing, beside the objects it acts on in the manuscript's symbols; standard operations and derivations stay in the body. Design connections with the modules: clear endpoints and direction, main flow along the reading order, branches and merges distinct from crossings, real feedback loops retained; distinguish computation, correspondence and callouts. Show claim-relevant local structure at final size with a close-up from original data or full-resolution output. Let subjects occupy meaningful area; trim unused spacing while retaining grouping space and evidence proportions.
Give each entity one visual identity and each color one meaning across the paper, distinguishable in grayscale and for color-blind readers through shape, line style or lightness. Typography follows VISUAL CONTINUITY: body or harmonizing sans-serif, manuscript math font for symbols and matching monospace for program tokens, with readable role-specific print sizes and line weights. No fixed palette, layout or minimal or rich style applies to every field.
Place real outputs from original files at their own aspect ratio, never regenerate, redraw or retouch them; mark their positions. Paired results preserve comparable cameras, physical scale and meaningful baselines, not independently normalized outer contours. Compared methods share inputs and rendering settings in recognizable corresponding panels; retain the actual failure's position when no valid output exists. Actual input conditions and claimed changes must be visible in their paired outputs, covering the claim's change types rather than only the most dramatic one. Quantitative marks come from supplied data and plotting code. Schematics read as explanatory, not measured; distinguish example inputs from actual experimental conditions. Labels are short, close to objects and reader-understandable; use a representative sentence or concrete input rather than generic Text or Feature where helpful. Aggregate statistics and caption prose stay outside; a short per-sample metric belongs only where readers need to match it to visible quality. Internal ids, versions, debug states and file names stay out.
Keep evidence, labels and connectors separately editable.
```
