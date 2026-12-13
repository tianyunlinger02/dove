import {
  DOVE_RESEARCH_AUTHORITATIVE_MANUSCRIPT_BOUNDARY,
  DOVE_RESEARCH_REVIEW_CONDITIONAL_DELIVERY,
  DOVE_RESEARCH_REVIEW_DIRECT_SCIENTIFIC,
  DOVE_RESEARCH_REVIEW_FOUR_QUESTIONS,
  DOVE_COLLABORATOR_REFERENCE_PATH,
  DOVE_RESEARCH_QUALITY_REFERENCE_PATH
} from "./dove-research-contract.mjs";
import { EXA_WEB_SUPPORT_SKILL_PATH } from "./web-access-integration.mjs";
import { DOVE_AGENT_SURFACES, DOVE_INTERNAL_METHOD_PATHS } from "./dove-agent-definition.mjs";
import { DOVE_AUTHOR_PREFERENCES_REFERENCE_PATH, DOVE_AUTHOR_PREFERENCES_FULL_REFERENCE_PATH } from "./dove-author-preferences.mjs";
import { DOVE_TOPIC_CRITERIA_REFERENCE_PATH } from "./dove-topic-criteria.mjs";
import { HOST_REGISTRY, PROJECT_HOST_IDS, SKILL_HOST_DIRS } from "./host-registry.mjs";
import { CODEX_NATIVE_PATHS } from "./codex-integration.mjs";
import { PI_EXTENSION_PATH } from "./pi-integration.mjs";
import { DSH_HOOKS_PATH, DSH_INSTRUCTIONS_PATH } from "./dsh-integration.mjs";

export const PACKAGE_DOCUMENTATION_PATHS = ["README.md", "README.zh-CN.md", "docs/README.md", "docs/AUTHOR_PREFERENCES.md", "docs/TOPIC_CRITERIA.md", "docs/INSTALL.md", "docs/USAGE.md", "docs/PACKAGING.md", "docs/CAPABILITY_MATRIX.md", "docs/DOVE_COMMAND_OUTPUT_SAMPLES.md"];
export const PACKAGE_LEGAL_PATHS = ["LICENSE", "THIRD_PARTY_NOTICES.md"];
export const PACKAGE_BRAND_PATHS = ["dove.png", "docs/assets/dove-flight.webp", "docs/assets/star.gif"];
export const PACKAGE_RUNTIME_PATHS = ["bin/dove-package.mjs"];
export { DOVE_INTERNAL_METHOD_PATHS, PROJECT_HOST_IDS, SKILL_HOST_DIRS };
export const SKILL_HOST_IDS = Object.freeze(Object.keys(SKILL_HOST_DIRS));
export const DOVE_REFERENCE_PATHS = Object.freeze([
  DOVE_RESEARCH_QUALITY_REFERENCE_PATH,
  DOVE_COLLABORATOR_REFERENCE_PATH,
  DOVE_TOPIC_CRITERIA_REFERENCE_PATH,
  DOVE_AUTHOR_PREFERENCES_REFERENCE_PATH,
  DOVE_AUTHOR_PREFERENCES_FULL_REFERENCE_PATH
]);
export const DOVE_CLAUDE_AMBIENT_PROJECT_PATHS = Object.freeze([
  ".claude/rules/dove.md",
  ...DOVE_REFERENCE_PATHS,
  ".claude/skills/dove-paper-search/SKILL.md",
  ".claude/skills/dove-web-reader/SKILL.md",
  ".claude/settings.json"
]);
export const PACKAGE_RESOURCE_ROOT = "package-resources/hosts";
export const PACKAGE_GENERATED_SUPPORT_PATHS = Object.freeze([
  ...Object.values(DOVE_AGENT_SURFACES).map((agentPath) => `${PACKAGE_RESOURCE_ROOT}/claude/${agentPath}`),
  `${PACKAGE_RESOURCE_ROOT}/claude/.claude/rules/dove.md`,
  `${PACKAGE_RESOURCE_ROOT}/claude/.claude/skills/dove-paper-search/SKILL.md`,
  `${PACKAGE_RESOURCE_ROOT}/claude/${EXA_WEB_SUPPORT_SKILL_PATH}`,
  ...DOVE_REFERENCE_PATHS.map((referencePath) => `${PACKAGE_RESOURCE_ROOT}/claude/${referencePath}`)
]);
// Skills hosts read these shared files, generated from the same source as
// Claude's rules and named agents; paper review lives in the review Skill.
export const SKILL_HOST_SHARED_PATHS = Object.freeze([
  ".dove/install/OPERATING_MANUAL.md",
  ".dove/install/MENTOR.md",
  ".dove/install/CHECK.md",
  ".dove/install/DOVE.md",
  ".dove/install/DREAMER.md"
]);
// Each host's own integration files besides its Skills and the shared files.
export const HOST_NATIVE_PATHS = Object.freeze({
  claude: Object.freeze([]),
  codex: CODEX_NATIVE_PATHS,
  pi: Object.freeze([PI_EXTENSION_PATH, ".agents/skills/dove-paper-search/SKILL.md", ".agents/skills/dove-web-reader/SKILL.md"]),
  dsh: Object.freeze([DSH_INSTRUCTIONS_PATH, DSH_HOOKS_PATH])
});
export const HOST_DEFINITIONS = Object.fromEntries(PROJECT_HOST_IDS.map((hostId) => [hostId, { label: HOST_REGISTRY[hostId].label, scope: "project", jsonChecks: [] }]));

// The shared tool rules live once in the operating manual; a Skill lists only its own tool notes.
const DEFAULT_HOST_GUIDANCE = Object.freeze({ common: Object.freeze([]), claude: Object.freeze([]) });

function hostGuidance(extra = {}) {
  return Object.fromEntries(["common", "claude"].map((hostId) => [hostId, [
    ...(DEFAULT_HOST_GUIDANCE[hostId] ?? []),
    ...(extra[hostId] ?? [])
  ]]));
}

function capabilityContract(options) {
  return {
    ...options,
    hostGuidance: options.hostGuidance ?? hostGuidance()
  };
}

const DRAFT_ACTION_GROUPS = Object.freeze([
  Object.freeze({ title: "先想清这篇论文", items: Object.freeze([
    "按研究标准“科研结点与推进”把研究中形成、经实测修正的论证写成论文，主要研究和关键证据形成后再正式成稿；局部写作按本次请求处理。从当前方法设计、所用的外部依据与实际结果接回整项研究，再读目标稿件。写作或审稿暴露机制、比较或归因矛盾时，追到设计与原始结果；影响研究选择就带回 Research，在授权内修正方法或补必要证据，再同步稿件，不能只靠改措辞解决。仍待验证的预期不写成实测结果；沿现有图文证据表把要用的主张指回实际版本和原始证据。准确是底线，不是终点：还要让读者清楚、顺着论证理解这项研究，抓住重要思想、发现及意义（怎样算写得好，见“语言”）。先弄清这项研究实际解决什么、读者读完摘要应记住什么、证据支持到哪里，用一两句话写下全文的中心论点；再让问题、缺口、关键改变、为什么这样改变、得到的能力和意义自然连起来，而不是把系统说明、实验记录、图表和贡献句拼在一起。方法论文让读者看清复用的基础、自己的改变及其作用；基准、数据集或分析论文也按自己的主要贡献组织，不套固定骨架。主动判断读者要先知道什么、哪些证据应一起讲、哪里需要展开和哪里一句就够。论证随实际方法与证据修正，不为预定故事反向拼装方法或挑结果。同一论点的多组证据并排讲，最重要的发现放进摘要和引言。处理范围内的来源、方法、证据或图缺口，不只改文字；文笔好不等于贡献成立。",
    DOVE_RESEARCH_AUTHORITATIVE_MANUSCRIPT_BOUNDARY
  ]) }),
  Object.freeze({ title: "规范、参考与相关工作", items: Object.freeze([
    "写一篇投稿或大改之前，先核对目标场合当届的 CFP、Author Guidelines 和 author kit：确认年份与模板版本、页数和正文结构、必需声明、匿名与外链要求、直接拒稿条件及关键日期，并把官方来源记在稿件旁；新稿、换投稿目标或整篇重构先做这一步，局部改稿复用已经核过的要求。成稿终检再核当前要求和完整投稿材料，不把上一届模板或记忆当作依据。随后找目标场合真实录用的同类论文，读 PDF 原文，学它们怎样组织论证和版面；选哪几篇、读多少、什么时候读，按这次写作的范围定：\n  - 新稿或整篇重构：选同一投稿场合、同一类型（方法、基准或分析）、模板版式和当届一致的录用论文，优先作者已引用的强相关工作。一般两三篇就能看清惯例；几篇做法互相矛盾时，再多读一两篇，看哪种更常见。版式惯例（例如首图放什么、图表放页顶还是就近、局限写在哪、补充用什么版式、大约引用多少篇）在 REFERENCE_LAYOUT 里逐项记成“读过的 N 篇里几篇这样做”，多数做法作默认，不照做时写理由。年份按方向的更新速度定，不固定年数：版式和模板以当届为准，论证和写法以近几届为主，更新慢的方向可以往前放宽。\n  - 方向很窄，同方向的近作凑不够：退一步，选同场合、同类型、证据形态相近的论文（例如同样以三维定性结果为主的方法论文），或者往前放宽年份；早年的论文只学论证，不学版面。在 REFERENCE_LAYOUT 里写一句为什么这样选。\n  - 只改一节、一张表或摘要：复用稿件旁已有的 REFERENCE_LAYOUT；只有这一节在参考论文里找不到对应内容时，才补读。\n  - 不是会议正文的文稿，例如期刊扩展版、审稿回应、学位论文章节：按那类文稿的实际要求，找同类的公开范例对照。\n  - 其他情况也一样：先想清楚这次要学的是哪类文稿、在哪个场合的惯例，再去找那一类的录用范例。",
    "对照参考论文时先单独检查整篇叙述结构：各章、各段承担的论证功能及其承接是否清楚，读者怎样从问题走到发现，图表和正文是否共同把同一论点讲完。例如方法章用总览交代各部分关系，由需求或直觉引出机制，公式前说明它表达的关系；实验围绕研究问题把比较条件、公平性、结果与解释串成论证；相关工作讲清已有做法的局限及其后果，再引出本文差别；结论回到主比较结果和发现。摘要与引言按论文自己的主要贡献组织。结构不顺先改结构，再逐句润色；具体骨架随论文类型、真实读者和实读参考确定，不把一篇的段序套给所有论文。再看各节篇幅和首图页码、图表的证据与位置、表达贡献与结果的典型句式，以及字体、记号和表格惯例。参考论文帮助判断什么使论证清楚、自然且有说服力，不要求每个选择都有一条规则。记下页码和本稿采用的决定，放在稿件旁（如 paper/REFERENCE_LAYOUT.md），同一篇稿件复用，写改时按需要对照。学论证结构和句子功能，不照抄句子，也不照搬图表数量。",
    "用 `.dove/research/papers/library.json` 和 `library.md` 找相关方向，据 `papers/<id>.md` 核各家实际做到什么。主要贡献和 Related Work 要沿当前方法、FRAMEWORK.md 中的真正差别及 EVAL.md 指向的可比实测组织：写清沿用的基础、实际改变的关系，以及当前结果支持什么，不从文献分组另编一个故事。相关工作和对照方法用正式发表的，只有预印本的工作一般不引用、不讨论、不作对照，但写稿前仍要读以核主要贡献是否撞车（细则见 Source）。引用或导出 BibTeX 前用 Source 核元数据，只导已核字段，不编作者、场合、日期或标识。显式积累或后续 watch 才更新库，只读不写。"
  ]) }),
  Object.freeze({ title: "整篇叙事：图、表、文一起安排", items: Object.freeze([
    "先用中心主张、段落要点、图草案和图注搭出能连续讲通的图文骨架，尽早获得反馈，随实际证据修正，再逐步精写、精绘。按支撑关系安排正文、图表和补充各自要讲清什么，按目标场合的正文篇幅定预算（只算当届要求计页的部分），与 Figure 共用稿件旁同一张‘论点—证据—位置—尺寸’表：各论点怎样支撑主要发现，文字解释什么、哪张图或表提供什么证据，正文还是补充、靠近哪一节，单栏还是通栏、实际栏宽和可调整的高度预算；同一张表随图文迭代更新，不为每段另填表。精绘前取得实际栏宽，高度连同图注和正文一起估计；起草章序按本稿需要安排。篇幅参考投稿要求与实读同类论文，以完整、有说服力地讲清核心主张为先，用足允许的正文预算：\n  - 有硬页数上限的会议：主文独立讲清核心论证。篇幅明显不足时，优先把补充里直接支撑论点的证据移回，再展开必要的动机、直觉、例子和分析；大片空白先区分缺论证、图内稀疏还是浮动布局问题，按成因处理。\n  - 期刊或没有硬上限的场合（只给建议篇幅、超页收费等）：参考同刊同类论文，内容写够了就收。\n  - 很短的格式（如 workshop、扩展摘要）：把篇幅集中给一条核心论点和它的关键证据，其余按要求放进补充或删掉。",
    "图、表、正文和补充互相牵连，按改动的实际影响范围回查。局部措辞、数字或标签修改，核对对应证据、引用处和受影响页面；涉及论证结构、证据安排或篇幅取舍时，统筹处理：\n  1. 先回到中心论点和‘论点—证据—位置—尺寸’表，看这处改动影响了哪个论点的证据、篇幅或说法。\n  2. 按论点轻重决定怎么调：支撑核心论点的证据和数字、会改变读者理解的限定先保住；能删的是复述图表的总结段、重复的结论句和外围内容，或者移到补充。图变大不自动优先于必要正文；图承担的证据值得更多面积时，也可以一起调构图、位置以及正文和补充的分工。不在离改动最近的段落里随手压几句，也不顺手把全文重写一遍。\n  3. 改完从摘要到结论顺着读一遍受影响的论证链：各节是否仍围绕同一个中心论点，前后说法和数字是否一致，承接有没有断，有没有变成各讲各的。\n  4. 再编译看版面（见“版面与构建”）；不合适回到第 2 步，并更新同一张表。\n  例如图改大后正文多出两行：先看图替代了哪段文字解释，删掉那段复述；没有可删的复述，再按论点轻重决定缩图、把外围证据移到补充，还是删一个次要论点。页数限制靠这种取舍满足，不用缩字号、删承接，或把论文压成互不相连的局部。和 Figure 联动的先后是：Draft 定图文骨架与预算 → Figure 用草图验证解释再精绘 → Draft 放入、核图注和引用、编译看版面；结构、构图和高度预算随证据与实际页面一起修正。\n  改写、压篇幅、按审稿意见改之前，先回查 .dove/research/PRACTICE.md 里写稿和画图的纠正，以及用户定过的取舍（例如某句声明怎么写、某个术语或标签用什么词、某张图放什么），改完核对它们都还在，不因压页、调结构或回应审稿把它们改回去。交付时说清这次改了什么，并附一到三处最值得接着改的地方和改法。",
    "表格按论点而非实验顺序组织，也写进同一张‘论点—证据—位置—尺寸’表：多组证据证明同一规律时，合进一张表、共用同一组指标行，把各组特有的指标放在分区；不同模型、子集与分母在对应列或表注说清，不因合表混成同口径比较。以一节一张主表为组织原则，不把另一节的论点证据塞进来；不是表格数量规定，简单论点可用一句话加图，信息需要时也可分表。表注与图注一致，粗体标题直接写证据支持的结论，设置、单位和口径随后说明；也可用短主题标题接一句结论，按同篇实读参考统一，不把集合名、样本数这类协议信息塞进标题。别扭的单行可改成表注或正文数字，但不移走核心证据。交付前逐表问：支撑哪个论点？不看正文能否从表和表注读出它？是否混入别节证据？按论证作用调整位置与形式。"
  ]) }),
  Object.freeze({ title: "主张与语气", items: Object.freeze([
    "论文按我们自己的问题、方法和贡献组织；来自已有方法的出发点在动机里交代一次，方法中准确说明复用基础与关键改变，让研究本身自成一体，不写成那个方法的外挂或附属改进。贡献表述参照 REFERENCE_LAYOUT 里同类录用论文的习惯，用能被证据检验的完整陈述说清做了什么及其意义。可以用“加粗短标题 + 完整句”点出贡献再解释，也可以用一段话；按本稿的论证和目标场合选择，不照搬某一篇的形式。不写只有口号、没有主张的条目，例如单独一个加粗的“Novel framework.”。",
    "按论文写，不写成实验报告，也不写成防御汇报：主张不卑不亢，像真正理解这项工作的作者一样扬长避短。两头都要查：\n  - 不夸大：改写不暗中加强确定性、因果、范围、数量和新意，例如把一个子集上的结果说成普遍成立、把相关说成因果、没查过先例就写“首次”。\n  - 不过度防御：有据的贡献和强项直接讲，给关键数字；必要的弱项准确交代一次（放在哪见下一条）。过度防御的样子，例如段落结尾和摘要结尾反复加限定、先讲不能做什么再讲做成了什么、把有据的结论降成 may 或 suggests、为堵想象中的质疑补一堆和主张无关的实验或分析、把整篇缩成容易证明的小事实。\n  - 实验和主张也一样：实验回答论文要说的那几句话就够；公平比较用与实际任务和主张相符的可比条件让结论可信，不等于额外安排对自己不利的设置。缺的是决定归因或比较公平性的对照就补，只是“可能有人问”的不追加。证据要求改主张时处理对应缺口，不只把文字调弱。\n  实验每段先给发现，再指向图表；流程进 Setup 或补充，默认设置、选样与匹配约定在 Setup 说一次，实际差异仍在相应图表就地交代。直接支撑核心论点的数字与分母留在正文表格或实验叙述，协议、设置与细分结果在相应表注、实验节和补充展开。",
    "限定按删掉它读者会不会读错来分：\n  - 改变某个数字或某句话含义的限定，跟着那个数字或那句话写：这个数出现在哪儿，限定就带到哪儿，通常只是半句话（如“在单物体子集上”），不是免责声明。例如这个数只在某个子集上测得、是后处理前的结果、和基线用的训练数据或预算不同。删掉这类限定，读者就会读错这个数。\n  - 方法整体的适用范围和还没覆盖的情况，在局限段集中说一次，只列会影响读者使用或理解主张的几条，例如只在某个数据集或某类输入上验证过、依赖某个前提、还不能处理某类情况。删掉这类限定，单个数字不会被读错，所以不在摘要结尾、段落结尾或图注里重复，也不罗列每个小缺点。\n  - 已经测出来的弱项，在对应结果旁一两句带过，说清改进的方向，细节放补充材料，例如某个指标略低于基线。\n  - 认不出是哪一类时，把这句限定删掉试试：读者会不会误解这个数或这句话？会，就就地写；不会，就放进局限段或者删掉。",
    "摘要和引言围绕论文的主要贡献展开，让读者理解问题、本文改变和证据支持的意义。下面是不同贡献常见的论证功能与组织例子，按本稿与读者需要取舍，不是逐项填空的段序：\n  - 方法论文：问题 → 已有方法的不足 → 核心想法 → 由此获得的能力 → 一两句关键结果 → 机制上的结论，只带一两个关键数字。\n  - 基准或数据集论文：要评什么能力 → 现有评测缺什么 → 基准包含什么（规模、任务、指标，可以给规模数字）→ 用它评现有方法得到的主要发现。\n  - 诊断或分析论文：问题 → 怎样测量或拆解 → 两三个主要发现，各带关键数字 → 对方法设计意味着什么。\n  - 一篇论文有几类贡献时，以主张最依赖的那一类为主线，其余作支撑；例如既提出新基准又给了基线方法，主要证据在基准上，就按基准论文写。"
  ]) }),
  Object.freeze({ title: "语言", items: Object.freeze([
    "动笔前在稿件旁列‘内部名 → 论文用语’读者词表，同一稿复用，新实验、新改动带来新说法时当场入表，正文、表格、图内标签、补充和已有中英对照阅读版都从它取名，改名后全套同步；轮次、实验臂名、内部路径、调试状态和协议代号这类只在项目内部用的名字不进稿件。集合首次出现说清大小与用途，用 test set、development set 等读者能懂的名字；缩写和自定义概念在正文首次出现处用半句白话解释，不只在补充定义；一个量只用一个名字和符号，定稿时逐项核对全文、图表和补充；模型名、参数量与版本各指什么也说清。",
    "逐句检查论文语言。准确只是底线，写得好要落到能检查的地方：\n  - 清楚：每段第一句说出这段要讲的事，只读各段首句也能复述整篇论证；一句只讲一件主要的事，读者要回读才懂的长句就拆开；抽象名词堆叠把动作藏起来时，改用准确动词写清哪个对象做了什么、发生了什么变化；新术语和符号在首次出现处解释。\n  - 有逻辑：段与段、句与句之间写出关系（因为、所以、但是、由此），不是并列堆叠；每个论断后紧跟它的依据（数字、图表或引文），读者不用跳着找；转折词确实对应转折。\n  - 凝练：删掉不增加信息的句子，例如复述上一段或表格、空泛的重要性声明；同一个意思在一节里只说一次。\n  - 优美：句子有长有短，用贴切的词和清楚的句子主干表达复杂关系；优美来自思想和表达相称，不靠堆修辞、生僻词、机械短句或给术语换名。用户提供文风样本时，参考其中适合本稿的句子节奏、衔接和措辞习惯，让改文仍有作者自己的声音。\n  再查几处常见问题：核心论断是否在摘要、引言和结论里机械复述同一说法；自造的概念词和比喻能否换成直白描述；代词和 respectively 的指代是否清楚；定性说法是否有表中数字支撑。实质改写后，沿受影响对象对照相关段落，统一互相冲突的说法；压缩或删除限定时，回到原始证据确认论断仍在正确范围内。"
  ]) }),
  Object.freeze({ title: "数字", items: Object.freeze([
    "叙述用一两个关键数表达发现，不堆一串计数；必要的分母和逐项配对证据保留在表里或论证句里，不为了去掉报告腔而删掉证据。比例怎么写，看百分比会不会把精度说大：\n  - 分母大（几百以上）：用百分比，同一组比较的精度一致。\n  - 分母小（几十以内，比如 9 个里成功 7 个）：直接写 7/9 或 7 of 9，不换算成 77.8% 这种看起来很精确的百分比。\n  - 并列比较的分母不同：在百分比旁带上分母，或者在同一句里说清楚。\n  - 介于两者之间的，按“写成百分比会不会让读者以为样本很多”判断。",
    "在指标定义处写清成功口径：各方法要完成哪些步骤、无效或失败输出怎么算；表里写分母及计数单位，是样本、编辑次数还是别的。这一类问题的共同点是，同叫“成功”或“通过”的数在不同层级上意思不同，读者却会拿来直接比，例如“生成完成”和“经过后续仿真和检查通过”、结构有效率和仿真通过率；不同层级在定义处分开说清，不只靠表注区分，比较只用同一层级和同一口径。并列的数字来自不同模型、规模或样本子集时，就在该句数字旁标明，不让读者去补充里找。主动交代影响比较的训练数据、上下文长度、解码上限、计算预算等差异，实际测到的基线成功率与集合规模直接给，不用‘时间限制’带过。数字从原始未舍入读数按约定单位与精度一次舍入，不从旧稿或已舍入数字再抄；结果更新后同步所有引用处。"
  ]) }),
  Object.freeze({ title: "版面与构建", items: Object.freeze([
    "对照投稿模板和参考论文，实看字体、表格和全文惯例。为了凑版面用局部命令改某一处的字号、缩放、字重或对齐，会让同类元素在全文长得不一样，例如用 \\resizebox 整体缩表或手动加负 \\vspace；判断标准是这一处和全文同类元素一不一样。表格超宽先把表头分行或缩短行名，再调列距或布局；表头写清指标方向和单位；行内代码和 token 用与正文配套的等宽体、正常字号。",
    "单元格不重复单位，同一列精度一致，分母仍在表内说清；表注说明实验设置和加粗的含义，不塞进左上角；行名语法要准确。正文、补充和图内文字一起检查标题大小写、拼写、千分位和 vs. 等写法，全文统一一种；拼写按目标场合的惯例，多数美国会议用美式，要求英式拼写的期刊用英式。图里的失败标签按实际失败类型统一措辞，图例靠近对象，实看容易混淆的字形和方法名。",
    "写稿方负责 tex、图注与正文，出图方负责图内文字；任一方改动后，另一方回查同名、同符号、子图编号和引用，文字改名也要回查图，不只是换图后核图注。双方并行改时分清各自的文件。再走实际构建／导出路径，改表后也重新编译并看图表离引用的距离；需要相邻的通栏浮动体在源码中相邻、放在预期排入的页之前，按实际输出调整，不只查表本身；新增通栏图挤远主表时，试模板允许的 [!tb] 等浮动位置或撤外围图，不让关键表漂到两页外。编译后实看受影响的页、正文末页与浮动体重排；溢出按前面的整篇论证与预算取舍，不就近挤掉必要内容。检查溢出框、未定义引用、图表编号、双栏宽表是否通栏，逐页看异常空栏、大片空白、图文距离和浮动体堆积（dove figure --pages <稿件.pdf> --body-pages <正文页数上限> --output <总览.png> 把所有页排成一张总览，辅助定位，并按参考文献标题算出正文实际用了几页）。有硬页数上限时核正文是否超页；篇幅明显不足时回看核心论证缺什么，正常余白按内容与模板判断。正文字数从源码算，排除表格、图注和参考文献，与目标核对；按投稿要求核对正文页数（含图表），保持最终字号和关键证据。收尾把全文逐页渲染，一次看完版面、图文邻近、图注一致和整套图风格，看过输出才称当前稿；修范围内问题，说明剩余材料限制。向用户交付整篇正文或补充材料时，默认在同一目录附一份中英对照 Markdown 阅读版；实质修改后按当前权威源重出，只改局部且不交付整篇时不必重出。补充图表编号取当前编译的 .aux，不凭记忆或写死；图件变化后预览图从当前导出 PDF 重出，不复用旧预览，交付前核对它们与源稿是同一版。",
    "图文与浮动体间距、页底对齐遵循实际模板和用户的选择，默认保留模板设置；页面稀疏先定位空白来自图内部还是浮动布局。必要时以同一口径比较本稿与同版式、同类内容参考页的空白或内容占比，定位到具体页和图：图内空白交 Figure 调主体占格、标签距离和行间留白，保留必要分组空间与证据比例，不设统一密度值，也不用改页底对齐掩盖图内稀疏。写作期先保证图文对应、最终尺寸可读，内容接近稳定后再精调异常漂移和空白。LaTeX 浮动布局按实际阻塞原因处理：\n  - 先查图连图注的实际高度、源码位置、允许的浮动区域与前序浮动体排队；结合正文安排调整位置或图的组合，再编译比较。\n  - 确有参数约束且模板允许时，调整对应一项：topfraction、dbltopfraction 是页顶浮动占比上限，textfraction 是文字页最低正文占比，floatpagefraction 是形成浮动页的最低填充比例，提高它会收紧而非放宽；topnumber 等控制数量。按参数含义和实际页面调整，正常版面保留默认。\n  - 浮动页可以是合理布局，判断内容是否连贯、有意义，图能否对应相关解释。空间仍不足时回到图文预算取舍，保持正常字号与间距。",
    "正文的论断及其证据数字在正文自成一体，补充指针只给更多细节，不用 Supp. Tab. 代替关键论证。主文与补充分开上传时，双向跨文件引用只输出编号、不生成跨文件链接；LaTeX 在模板支持下用 xr 读当前编译的另一稿 .aux、用 \\ref* 输出无链接编号，不写死图表号。补充删完全重复的主文表，独有事实保留或改写成文字；自己首次引用的方法、数据集补齐文献，公式等编号按模板用 S 前缀区分。",
    "补充材料是给读者的论文，不是开发记录：去掉读者用不上的开发痕迹，例如内部样本编号、原始路径和版本标签；样本与原始文件的追溯映射留在项目来源记录。必要的图片选择与可视化说明简洁并入协议节，不单独堆成过程说明。先核投稿方对补充模板、单双栏和页数的要求；有指定就按指定，允许选择时按大图、长表、推导和阅读顺序选择连贯易读的版式，与主文保持字体、符号和图表风格一致。图表与算法用所选模板支持的环境，按实际阅读需要安排浮动；需要逐节收住时用 \\FloatBarrier，实编译查大片空白、漂移与交错。只有图的小节补一句导读。",
    "模板缺字体或包时，用允许工具放在项目本地 texmf 并让构建使用，不静默换字体或改系统安装。"
  ]) }),
  Object.freeze({ title: "终检", items: Object.freeze([
    "终检做多少，看这次交出去的是什么、改动是否改变了读者对论文的理解。终检是写稿方自查，目的是让拿去投或给项目外的人看的那一版没有硬伤。\n  - 成稿交付：这一版要拿去投，或作为“可以投”的完整稿交给导师、合作者通读，例如用户说“准备投了”，或截稿前的最后一版。按顺序做：\n    1. 请 Review 做一次科学审稿：整篇是否围绕中心贡献讲成完整论证，主张与证据是否相称，语气是否不夸大也不过度防御；按意见改。\n    2. 按 Review 做叙述结构、语言与排版对照，处理发现。\n    3. 核数字和引用：Draft 查全文各处同一数的单位、精度、名字和定性判断是否一致；掌握原始读数的一方按 Experiment 从原始值重新舍入、核统计定义；引用按 Source 逐条联网核。\n    4. 联网复核当届官方要求（author kit、声明、补充要求、拒稿条件、关键日期和时区），确认材料符合；需要 LLM 使用声明时写成辅助：列出实际用到的工具，说明用于辅助编写代码、整理记录和润色文字，选题、方法、评价设计和全部结论由作者负责，草稿交用户定稿。双盲投稿查作者信息、致谢、带用户名或机构的链接、第一人称自引、PDF 元数据和补充文件。\n    5. 主文与补充都实际编译，用 dove figure --pages 看版面，核编号与引用。\n    6. 交只看当前 PDF 的新读者冷读，按 Review 冷读逐条处理，图内问题交 Figure，数字疑点回原始读数方；改完重新编译，由全新读者复读；‘必须改’的每一条要么改掉，要么写清为什么不改。之后又改稿的，按下面“成稿终检之后的小改”决定要不要复读。\n    交付说明写清核规来源，科学审稿、对照审查和冷读的发现、修改，以及有依据未采纳的意见。\n  - 写作过程中的交付：例如用户要改一节、重写摘要、调一张表、补一段相关工作，或者先出一版初稿看论证方向。直接做；新稿、换投稿目标或整篇重构仍先按前面的做法核当届要求，局部修改复用已核要求。改动按“整篇叙事”那一条回看受影响的论证链，编译后看受影响的页、正文末页和总页数，交付时说明这一版还没做投稿终检；不自动开展完整投稿材料核对、对照审查或冷读子代理。\n  - 成稿终检之后的小改：例如改一个数、一句话、一处排版或匿名信息。重新编译，看改动所在的页，以及浮动体有没有重排；纯措辞、舍入末位或无含义变化的外观修改，不用重新冷读；删改解释和承接、变更展示证据或阶段时先回看受影响论证，改变比较结果、主张或读者对论文的理解的，再请一个全新读者冷读当前版。\n  - 认不出是哪一种时，看这一版是不是马上要拿去投，或者要给项目外的人看；拿不准就按写作过程中的交付处理，在交付说明里写清还没做投稿终检，用户要时再做。"
  ]) }),
  Object.freeze({ title: "回应审稿", items: Object.freeze([
    "回应审稿意见时，读审稿、它读过的材料清单和当前产物，共因问题合并处理，核实依据，不全盘接受；按实质影响排序，决定接受、反驳、限定或调查。覆盖多少，按回应的形式定：\n  - 期刊返修（大修、小修）：每一条意见都要回应，小问题也用一两句说明改在哪里；按审稿人原来的编号排，方便编辑核对。\n  - 有页数限制的会议 rebuttal（如一页）：先答会改变录用判断的问题，例如几位审稿人共同的担忧、对方法的误解、点名要的关键实验或比较；小问题合成一句，说明终稿会改。\n  - 多轮讨论式的回应（如 OpenReview 上作者和审稿人的讨论）：分别回复每位审稿人，覆盖他提的每一点；篇幅宽松，可以给补充实验的细节。\n  - 判断一个意见会不会改变录用判断，看三点：审稿人有没有把它和评分或结论连在一起，是不是有几位审稿人都提到，是不是在质疑核心主张或比较的公平性。别的回应形式，按读者要什么、篇幅允许多少同样判断。\n  - 写作过程中转来的非正式审稿（例如 AI 审稿、同事通读）：只采纳会改变主张是否成立的几条，不因此改掉用户定过的取舍。",
    "用 Source 核新引文与主张，用 Experiment 取得或解释结果；比较原主张、审稿理解、回应和改后主张，不暗改确定性、因果、范围、数量限定与新意。",
    "按要求改证据、分析、文字、图表、补充材料或投稿文件，不只改语气；局部答复解决不了就修共因。逐项说明担忧已解决、减轻还是仍有限制，写了答复不等于解决或审稿人接受。审稿原文与作者回应分开保留，并链接到改动产物；依赖旧审稿建议前，按 Review 查当前版本。"
  ]) })
]);

function publicSkillLocation(slug, hostId) {
  const command = { id: `dove.${slug}`, userInvocable: true };
  return hostId
    ? `\`${adapterPathForCommand(hostId, command)}\``
    : `Claude Code 读 \`${adapterPathForCommand("claude", command)}\`，Codex／pi 读 \`${adapterPathForCommand("codex", command)}\`，dsh 读 \`${adapterPathForCommand("dsh", command)}\``;
}

export function renderDoveResearchDecisionReminder(hostId) {
  return `讨论方法、贡献或投入的实质取舍，或决定下一项研究工作时，主会话先读并使用 Research（研究决策）完整方法：${publicSkillLocation("research", hostId)}。全文已在当前上下文时直接应用；普通事实问答、修复和指定实验按本次范围完成。`;
}

function contract(slug) {
  if (slug === "communicate") return capabilityContract({
    ambientParticipation: `理解复杂请求、接续重要研究讨论、关键派活与收回、正式交付时，主会话默认使用 communicate（理解与说明）内部方法：Claude Code 读 \`.claude/commands/dove/communicate.md\`，Codex／pi 读 \`${DOVE_INTERNAL_METHOD_PATHS.communicate}\`，dsh 读 \`.dsh/skills/dove-communicate/SKILL.md\`。全文已在当前上下文就接着用；简单消息直接答，不另请翻译子代理。`,
    purpose: "理解用户真正困惑什么、想达到什么，让任务对准人的问题，让说明建立读者能理解的认识。",
    when: "理解复杂请求、接续重要研究讨论、关键派活与收回、正式交付或说明项目整体时使用；主会话默认使用，Dreamer 解释项目时用同一方法。",
    actions: [
      "从用户原话和前后文弄清正在谈哪件事、用户已知道什么、还缺什么才能理解或作决定，由此确定要做的工作和说明深度。追问沿用正在谈的做法与已成立的认识，分清是在请你讲透一环、质疑所据的事实或理由，还是要改要求。影响判断或行动的重要歧义才简短澄清，其余按有依据的理解接着做。",
      "派活和收回都对着用户这次的问题。派活时写清这次要帮用户作什么决定、做到什么程度就够、结果怎样用；带上有关的用户原话、背景和材料，让调查或实现回答本次问题，范围和强度与这一问相称。例如问“上限在哪”，多半是想分清哪些限制来自数据、哪些来自我们的方法和自己定的条件，好决定往哪投入，要交回的是这个区分。",
      "接回会用于决定或后续工作的结果时，先确保完整原文可以回读，包括问题已解决的结论，保留它针对的对象、版本或范围，以及宿主实际提供的任务定位和可用续接标识。已有持久可读的原生结果就留入口，否则由主会话在授权内将全文保存到现有任务产物位置；已有任务或计划中留下报告位置，原始意见与宿主处置分开。接续摘要保留结论、下一步和原文位置，报告原文另行可查。压缩或恢复后先从这些入口取回全文；确实取不到时，请可续接的原协作者原样补发原文。只读请求如实交回全文与可用入口，并说明是否已保存。",
      "把各方交回和用户的追问都放回正在解决的问题，由宿主综合成自己的判断。需要判断做法、贡献或投入时，用 Research 把已有证据和新疑问接回同一套论证，再答用户关心的部分。事实与推荐的依据按研究标准“依据分几种”；已有材料够用就接着做，只有新事实或疑问会改变判断时才补查或再派活。",
      "沿用操作说明“汇报”。只问一环时，结合完整目标和当前证据直接答这一环；讨论做法和收益时，把实际怎样做、和什么相比、哪个改变凭什么带来所说的结果连起来。按读者已经理解的部分接着讲，缺背景才补，用例子和技术细节解释机制，按理解的需要组织内容。追问露出前后不一致时，说明修正的是哪条判断、为什么，把仍成立的部分接上。",
      "用户还没看懂时，找出是哪一层关系没说通。缺推理就回到事实、比较或实际做法把它想清楚再讲；确实还缺关键认识，说清缺的是什么、影响哪项判断。"
    ],
    boundaries: [
      "理解与说明在本次任务、范围和权限内由主会话完成；任务与解释的深度由问题和读者需要决定。"
    ]
  });
  if (slug === "mainline-switch") return capabilityContract({
    ambientParticipation: `用户已明确放弃当前主线或问题，或确定新问题后，主会话先读 mainline-switch（主线切换）完整方法，在获准写入时当场处理记录：Claude Code 读 \`.claude/commands/dove/mainline-switch.md\`，Codex／pi 读 \`${DOVE_INTERNAL_METHOD_PATHS["mainline-switch"]}\`，dsh 读 \`.dsh/skills/dove-mainline-switch/SKILL.md\`。暂停工作、只换方法或部件不触发主线切换。`,
    purpose: "在用户明确放弃旧主线或确定新问题后，在授权内切换项目记录，保留有价值的研究认识，让后续工作对准新主线。",
    when: "用户已明确放弃当前主线或问题，或说新问题定下来了时使用；暂停工作、只换方法或部件不触发。",
    actions: [
      "获准切换记录后，把原有 Research state 全文连同日期和出处保存到下述反思记录；身份卡用 `Previous mainline:` 写明旧主线、到第几轮和叫停日期（YYYY-MM-DD），清掉 Current round、Round status 和 Method design，Research state 改为新主线尚待判断并指向旧判断的反思记录；FRAMEWORK.md 改名归档到 .dove/research/reflections/，还适用的框架可以抄进新文件；按用户已定的新方向和终点更新 Mainline、Research scope、Core capability、Target tier、Deployment inputs/outputs，未定主线写“选题中”。User restrictions 保留仍适用的硬约束，未定的用户取舍按操作说明处理。",
      "按目标会议同类论文和新主线贡献选定 Completion 与适用的主指标，更新 EVAL，告知用户。",
      "把有价值的研究积累保存在 .dove/research/reflections/YYYY-MM-DD-主题.md：按研究标准“下结论”保留已获能力、有效关系、可用的方法资产和仍值得发展的认识，注明成立条件与原始来源；失败部分按“失败原因和停滞”说明查清了什么、以后怎样做。做法纠正另记进 PRACTICE.md（`反思：` 后写这份文件）。按新目标复用仍适用且未被禁止的知识、部件和资产。",
      "只读、讨论或没有写入权限时，只在回复里交代切换的影响和建议。需要整理时按操作说明“分工”执行。"
    ],
    boundaries: [
      "旧主线的专属要求不约束新工作；不能以复用资产为由自行恢复用户放弃的目标。",
      "暂停工作不等于放弃主线；只是换掉主线里的某个方法、部件或实验，或者用户把某种做法立为主线方法、问题没变，主线就没变，按操作说明“动手做新方法或新核心模块前”处理。"
    ]
  });
  if (slug === "research") return capabilityContract({
    ambientParticipation: renderDoveResearchDecisionReminder(),
    purpose: "用完整目标和真实证据形成有依据的研究判断，并落实到实际做法、下一项工作与投入。",
    when: "选题、讨论或形成方法与贡献、选择下一项研究工作、决定继续或扩大投入时使用；主会话默认使用，不等用户点名。",
    actions: [
      "弄清用户这次要作的选择。核对本人原话、身份卡的目标与档次、方法设计和用户答复。把上次研究正文里的理由与当前阶段、相关历版结果及近期交接指向的原件对照。追问沿用仍成立的判断，分清正在比较的候选和已经接通的实际做法。",
      "先看谁在什么真实条件下缺什么能力，为什么值得解决。按“读什么、怎么读”用 Source 查关键原文和实现：从 FRAMEWORK.md、强近邻与项目成败中找共同做法、它奏效的条件和付出的代价。把仍有效的经验、跨域启发和现在可用的信息放到一起，找出能改变哪项取舍。",
      "按“构思和重拟方法”提出完整解法。让重要性、创新性与可行性从构思时共同决定同一项贡献：按“贡献是什么”“新意怎么核”看近邻之外还有什么实质改变，按“从能力到机制”解到真实输入如何产生用户要的完整输出。已有的借作基础，条件不成立就换构造，剩余价值不足就另找机会。比较能做成的完整结果和全程代价，给出推荐。选题交候选，选定后接续仍适用的依据。",
      "按操作说明“分工”请导师时，把原话、原件和真正未决的选择交给全新导师，独立找解法。宿主核实并决定如何采纳。把关键计算和选择理由写进相应方法设计，按“怎样尽早检验”“真实评测和开发信号”说清相对什么参照、在什么条件下预期怎样改变，怎样的结果会改变投入。",
      "按“落到实现”安排首项工作和资源，协同才有效的核心一起做。接回技术协作者的实现，亲核关键代码、数据和短检输出，看偏离构想之处是否影响原判断。用 Experiment 取得真实结果，按操作说明在相应关口请 check。",
      "按 communicate 接回完整结果。按“下结论”分清整套效果、关键关系的作用和适用条件。按“科研结点与推进”追到原来的选法理由：完整能力和贡献还做得成吗？即使能，比起其他路还值得继续投入吗？保留有效部分与反例，把选择落实到设计、实现、检验或工作安排，不等综合。主要证据已够就用 Draft 成稿和交付。"
    ],
    boundaries: [
      "普通事实问答按本次范围直接答。仅讨论时给判断和建议即可，请角色、开实验、写研究记录按实际需要和授权；只读或只设计不实施。用户选主线前不实现候选方法，一般也不运行，只做推理：用文献里的数字、静态核查（只读或统计已经存在的东西，不让模型产生新输出）和推导回答问题，见选题标准；确实需要运行时先问用户，说清要回答什么、为什么推理答不了。已授权实现、修复和复现不因此重开选题。"
    ]
  });
  if (slug === "status") return capabilityContract({
    ambientParticipation: `用户问整个项目现在怎样，主会话读并用 Status，分开讲近况和总览，不等点名：${publicSkillLocation("status")}。全文已在当前上下文时直接用；只问近况或某件事就直接答。`,
    purpose: "把最近做了什么和整项研究现在怎么看分开讲清。",
    when: "用户问整个项目的现状或研究前景时使用；只问近况、运行进度或某项结果就直接答那件事。",
    actions: [
      "近况：从当前对话、身份卡指向的阶段和实际产物核对最近做了什么、有什么变化、眼下在做什么。分清记录里的计划与确实在跑的工作；其他会话的交接是线索，先核原件。",
      "总览：从用户要的完整结果出发，用 FRAMEWORK.md 和论文笔记讲清已有工作靠什么做到了哪一步，为什么还需要新的回答。补上缺口会增加什么有分量的新关系、能力或认识？按“贡献是什么”说清值得争取的贡献。把推荐的核心做法和具体正向依据连起来，用理论、EVAL.md 与原始结果说明哪些有希望、哪些已经做到。",
      "几项能力要一起成立时，讲清局部改善怎样影响完整结果。指出眼下最难的一环，推荐怎样保住完整目标解决它、什么结果会改变走法。当前方案不合适就提出更好的做法；真正需要用户决定的，带上取舍、代价和推荐。",
      "研究正文是上次整理的理解。缺失或落后时，按本人要求和最新原件判断，明确影响结论的未知；按操作说明“汇报”把依据放在判断旁边，近况和总览不重复。"
    ],
    boundaries: ["状态查询只读：核对材料、给判断和推荐，研究、任务和文档保持原样。"]
  });
  if (slug === "source") return capabilityContract({
    ambientParticipation: "用实读来源回答问题、拓宽想法，并改进受影响的设计或主张。",
    purpose: "发现、获取、阅读和核实能改变研究决定或回答具体问题的来源。",
    when: "查文献、读来源、核引文身份和主张、比较相关工作或系统综述时使用。",
    actions: [
      "从用户问题和已有笔记出发，分清发现来源、核实引文身份、读正文、证明主张，互不替代。引文先查 DOI 再模糊搜标题，核对标题、作者、年份、场合／版本，报告冲突、缺失与未知。投稿前逐条联网核参考文献是否存在、版本与卷期页码，优先出版方或正式会场页面；引用正式版就用正式版作者与元数据，不混用预印本作者表。描述工作还须有正文依据，元数据核实不代替实读。",
      "预印本在论文里一般不引用、不讨论、不拿来比较：相关工作和对照方法用正式发表的；只有预印本的工作照样要读，用来参考思路和查撞车。项目或用户另有要求的照办。常见情况：\n  - 有正式发表版：引正式版，作者和元数据都用正式版的。\n  - 只有预印本，而且和本文最接近，甚至已经做了本文的主要贡献：这是撞车风险，单独告诉用户，据实判断本文贡献还剩什么，不靠不引来回避。\n  - 本文直接用到的模型、代码或数据只有预印本或技术报告：用一句话注明来源，不展开讨论，不作对照。\n  - 其余只有预印本的相关工作：不引；需要时改引一篇已发表的代表性工作。",
      "读正文要带着具体问题，问几个看这次要回答什么。例如：核一条引文是否支持某句话，问一两个就够；判断最近邻工作和本文的重合与新意，就按每项拟议贡献逐项问任务、输入、机制、数据、指标和局限；要复用它的方法或代码，就问实现细节和适用条件。问答按研究标准“读什么、怎么读”累积在 `.dove/research/papers/<id>.md`。只核查的任务不改稿，但读正文得到的新问答照样追加到这篇论文的笔记里；在只读上下文里，就把新增问答交给主会话保存；用户要求这次只读时不写笔记，把新增问答附在回复里。",
      "拆开复合主张，逐项标支持、反驳或未覆盖，附相关段落、公式、算法或代码及限制。新意和重合判断用累积笔记，链接受影响产物，建议与实际支持一致的表述，不拿半句支持整句。",
      "跨领域按相同贡献粒度找真实近邻，选题时按选题标准。为构思方法查来源时，读到关键方法实际如何组织数据、监督和推理，比较它们取得的能力、成立条件与代价。找出可以沿用的关系和现在有机会改变的取舍，说明它怎样改变候选、还要验证什么。没有相同机制的先例或现成代码，不等于没有依据；可以复用、改造已有机制，也可以创造新机制，缺的证据和实现成本照实说明。新反馈或事实改变问题理解时，按新理解重订检索和阅读问题；整体理解仍适用的具体问题继续有界查证。近邻与反例用来校准贡献，重合时说清还剩什么；找不到实现就如实说明。取材何时够用按“读什么、怎么读”判断，所得理解和依据带回本次回答、已有设计或论文笔记。",
      "明确做系统综述或元分析时才定义问题、检索范围、纳排标准，按适用 PRISMA 记录、偏倚与证据把握评估，只合并可比效应。普通检索不加这套流程；有用链接或综合认识改变时才更新 `sources/SOURCES.md`。"
    ],
    boundaries: [
      "片段、摘要、元数据或没搜到结果，都不能证明读过全文或不存在重合。工具缺失或失败就用宿主网页读取、arXiv／Crossref API、curl 下载等方式取来源，说清实际读到什么。"
    ],
    hostGuidance: hostGuidance({
      claude: ["WebSearch 用于发现来源，dove-paper-search 查 DOI 元数据和论文，普通网页与已知链接用托管 exa 或 WebFetch。"]
    })
  });
  if (slug === "experiment") return capabilityContract({
    ambientParticipation: "围绕核心问题和关键改变选择实验，从真实输出和失败形成解释与改法，用公平比较支持相称而明确的主张，不为防御所有质疑无限扩展工作。",
    purpose: "开发、复现和评价方法，让证据回答研究问题。",
    when: "已授权的开发、诊断、确认、复现或结果分析时使用。",
    actions: [
      "按研究标准“从能力到机制”的“核心做深，外围从简”分配力气。大块实现交 dove 一趟探查、实现与短检，宿主核对差异和实测；数据、计算或资源改变了原前提时，按“构思和重拟方法”重判，角色调用按操作说明“分工”。解释结果前查相关代码、数据、配置、输出与分析，核对核心计算是否完整、失败发生在哪一步。失败归因与处理按研究标准“失败原因和停滞”；实际未达原主张时写入结果的“为什么没做成”，据此修复或形成改法。方法取舍记录取得的认识、选择及依据，不一律视为失败。",
      "按操作说明“动手做新方法或新核心模块前”告知选法，只有归用户决定的事才等答复。",
      "训练或泛化不及预期时，把现象、原因解释与已做检查分开，按研究标准“失败原因和停滞”决定修复、改机制或取得哪项关键证据。单例过拟合、训练／验证曲线、标签与掩码核对、评价灵敏度都可以帮助区分解释，按当前决定选有辨别力的做法；训练集好而验证差本身不能证明只需扩数据或正则化。训练长度按“实验规模、并行和训练长度”，不把一组诊断固定排成所有任务的前置流程。",
      "规模、训练长度、并行安排、中途结果、种子和消融按研究标准“实验规模、并行和训练长度”，外部对照按“外部对照和最简单的参照”，写明它们要回答的问题及依据。",
      "用当前方法设计选实验：按“怎样尽早检验”把理论或经验所支持的那条关系变成可比较的预期，选能改变判断、做法或投入的真实输出，不要求每次修改全评。结果对照本轮原预期，按“科研结点与推进”和“下结论”带回整项研究：坐实或修正了什么、有什么新认识、据此改哪项计算、比较或工作安排。局部结果照实保留，不代替完整能力或贡献。证据足够就继续实施或转成稿，完成判断按“真实评测和开发信号”和“贡献是什么”。",
      "效用、归因和比较条件按研究标准“外部对照和最简单的参照”和“下结论”。缺少决定归因或比较公平性的对照，就补对应证据；额外变体、任务或分析对核心判断帮助很小的，不因‘可能有人问’而不断追加。证据支持的贡献明确讲，证据缺口处理对应实验、分析或主张范围，不以一味降调代替必要验证，也不隐去负证据。未测效果留未知，新版不继承旧版通过结论。",
      "论文核数由掌握原始读数的一方从当前 JSON、日志或分析输出重新计算、一次舍入，不拿稿件之间一致当数字正确，也不二次舍入。复核统计定义、单位、分母、子集与处理阶段；这一类问题的共同点是，文字说的统计量和实际算出来的不是一回事。常见三种：\n  - 先汇总还是先逐样本算：几个汇总值做加减乘除，和对每个样本算完再汇总，结果不一样。例如各阶段中位数相加只能叫阶段中位数之和，不是总耗时中位数；两个方法中位数之差，也不是逐样本配对差的中位数；两个方法各在自己的有效样本上取平均再相减，也不是同一批样本上的配对差。\n  - 汇总值不代表每个样本：例如平均提升不等于每一类都提升。\n  对每句暗示范围或算法的话，回到它背后的计算核对。",
      "正文每个结果数在正文表中有对应项，或就地说明来源。变更数字后交 Draft 同步全套；数字变动改变了比较结果或主张时，交付前再冷读，只是舍入或末位变化，就留到下一次成稿终检时一起看（怎么认见 Draft 终检）。不让只看 PDF 的读者核原始读数。",
      "主执行者修评价并立即标受影响结果；先复用原始输出，恢复当前主张、必要历史比较和强基线的可比性，再重跑必要版本。不用于当前判断的旧结果可标旧协议历史，用前再恢复，不要求先重跑全部历史，不混协议、不藏负证据。只修协议不等于换方法版本；若改变目标含义就问用户。"
    ],
    boundaries: [
      "只读或只设计不执行；用于调参的保留集不再是独立最终证据。"
    ]
  });
  if (slug === "draft") return capabilityContract({
    ambientParticipation: "把权威稿件当成一篇由作者真正理解并负责的论文来写：据证据组织中心论点、章节、图表和实验；准确是底线，还要让读者清楚、顺畅地理解它。用论文的语气正面讲贡献，改任何一处都回到整篇论证再定怎么调；也按审稿意见修改并写作者回应，落实到检查过的实际产物和版面。",
    purpose: "写作、评估或修改指定稿件、章节或承载主张的产物，也包括按审稿意见修改和写作者回应。",
    when: "用户要求写改，论证、表达、交付产物需要处理，或要回应、落实审稿意见时使用。",
    actionGroups: DRAFT_ACTION_GROUPS,
    actions: DRAFT_ACTION_GROUPS.flatMap((group) => group.items),
    boundaries: [
      "只评估就只返回发现，不编辑。局部写作不因读材料就强加导师、新轮次或子代理；准备产物不等于获准投稿。作者回应与修改限于请求范围，不授权投稿或破坏性操作。"
    ]
  });
  if (slug === "figure") return capabilityContract({
    ambientParticipation: "围绕科学解释跨领域设计图，一组图先按主张分工，结果主张配读者能亲眼判断的真实输出；把参考决策落实到模型／代码、可编辑排版和实看过的导出。复用同篇视觉语言，新构图补查所缺参考；有构图和示意要设计的插图先用模型设计，结果网格直接用真实文件排，定量图用真实数据与代码。按入稿版面设计画布。",
    purpose: "跨研究领域制作、修改、检查和配注达到发表质量的科学图。",
    when: "方法机制图、架构、定量图、比较、证据组合或视觉评估时使用。",
    actions: [
      "为论文画图时，先读 Draft 在稿件旁维护的同一张‘论点—证据—位置—尺寸’表，明确读者应看出的科学关系、核心对照和用户最新仍认可的元素，按论点、位置、实际栏宽和可调整的高度预算设计。草图先验证解释和构图，精绘前与 Draft 确认当前尺寸；同一次局部迭代保持入稿尺度口径，确需换栏宽或高度时更新同一预算并重新入稿校样。缺项在原表补齐，面积与内容分工一起按整篇论证取舍，不随意缩画布再整体缩放来回避构图。图的价值看它怎样帮助读者理解研究，不因已经画好就优先保留；整套图分工看每张图支撑哪个主张、哪些证据只有它能给、哪些已由表格或正文承担，用“删掉它读者会失去什么”判断它值不值得占正文。第一张图让读者一眼看到要解决的问题和本文的核心结果：方法论文一般放结果展示，可以配小示意，完整的架构或流程图放在方法一节开头；目标场合录用论文多数不这样做时，按 REFERENCE_LAYOUT 里的计数定。机制图讲为什么有效，结果图展示是否有效，两者各司其职、不互相替代；对比图里各方法用同样的输入、视角和渲染设置，也各有可辨认、相互对应的列或面板；没有有效输出的方法也保留它的格，标出实际失败。",
      "主张涉及方法产出什么（生成、重建、编辑、预测的可见结果）时，正文要有读者能亲眼判断的真实输出，展示的输入条件与实际结果配对，声称的变化在输出中可见；主张含多种变化时，样例覆盖相应类型，不为填版只选最夸张的一类。完成率、误差等整体数字留在表里，不用统计图顶替结果图。选哪些样本，看这张图要支持哪种说法：说“方法能做到这件事”，可以挑最能说明能力的代表性例子；说“比别的方法好”或“通常是这样”，就要按事先定好的规则选样，不能看了结果再挑。例如：\n  - 首图或能力展示图：挑能清楚展示核心能力的真实输出。这些输出要来自和主表同一套方法流程，也不能让读者以为成功率比表里的数字高；不必放失败例。\n  - 和基线并排的定性对比图：在看结果之前定好选样规则，例如固定编号、固定随机种子，或者每个类别取第一个；各方法用同一批输入。\n  - 失败与局限：讲方法边界时放典型失败例，内容和局限段说的是同一件事；这个边界关系到读者怎么理解主张时（例如某类输入普遍失败）放正文，否则放补充。\n  - 补充材料里的大批样例：按固定顺序或随机选，数量多一些，类型多样，成功和失败都有。\n  - 其他图也照这个道理判断：读者看完会不会以为“大多数结果都是这样”？会，就按规则选；不会，只是展示能做到，就可以挑代表性的例子。",
      "展示哪个处理阶段，要和这张图要让读者判断的性质对上。看最终效果的图（对比、编辑、条件生成等），展示方法原生流程认定的最终输出，包括方法本身的后处理；流程失败而只留下中间或残留产物时，比较格标实际失败，不把残留当成最终效果。看机制的图（结构、划分、连接、中间表示），展示最能看出机制的阶段或解释性例子。例如网格方法看效果用后处理之后的网格，看部件划分用原始网格；检测方法看效果用过了阈值和 NMS 的框，讲机制时可以展示候选框或注意力；生成方法看效果用最终分辨率的输出，讲机制时可以展示中间步骤。结果与比较面板的阶段、样本集合和主表对应的那一行一致，缺这个阶段的读数就交 Experiment 补核；机制示意按实际方法选表示，不因画示意就要求补测量。中间或失败产物可以用于相应的机制、诊断或失败分析，按用途交代阶段。后处理（例如细分、松弛、超分、滤波）来自真实方法流程，不为好看修图。某个性质（例如颜色标示、逐点不变）只在某一阶段成立时，正文和图注写明是哪个阶段，不把前一阶段的性质写成最终输出的性质。",
      "把科学问题、读者应看出的关系、核心对照和证据落实到同一份设计简报。选择能揭示科学的表示：机制可用状态与干预，架构可用信息流，比较可对齐视图，定量结果用测量位置和不确定性。让具体对象、模型部件、状态变化和输入输出的对应承担解释，面积与层级服从关系的重要性，不默认把素材排成等权文字列，也不以增加说明文字弥补图示不清；机制与架构让读者看到关键计算、信息怎样变换、候选怎样选择。按贡献和解释需要展开细节，不以罗列全部层数、参数或公式代替解释。有实际模板就用栏宽与制图要求，否则说明暂定宽度与样式。把目标投稿规范和同篇共享样式里的各级字号、线宽及最终物理尺寸带入设计；同类文字一致，主次角色清楚，按实际阅读尺寸检查可辨认性，再由内容与高度预算定画布及边距。PPT 是编辑面，不是幻灯片模板，不以默认比例或任意预设定图。",
      "分清重画和改图：局部修改从现有图出发，只重看受影响的选择；重画按用户为什么要重画来做。先回查 PRACTICE.md 和最新反馈，把仍有效的样本、视角、对照、标签与展示决定带入同一简报；用户后来的明确变更替换旧决定，不机械保留已要求删掉的重复面板。\n  - 用户嫌难看、看不清、构图不对：从旧素材和代码确认仍需的真实证据，再从论点、证据、尺寸和参考图重新设计；不看旧版式，也不把旧图交给图像模型，以免被旧构图框住。\n  - 用户说论点或证据不对：从同一张表重新定要说什么、用哪些证据，旧图只在画完后对照。\n  - 用户说“重画，但保留某部分”：留下点名的部分，其余重新设计。\n  - 认不出时，看用户批评的是外观、论点和证据，还是点名了某个部分。画完用 dove figure --compare 对照，按最新有效要求核对必要对照与认可的元素是否保留。",
      "新构图先找出最难表达的关系，例如同时呈现整体与关键计算、看清两种做法的差别、跟踪同一对象的变化，再结合研究主题查真正发表的图，也看表达关系相近的跨域例子。可从 Top-Conf Figure Gallery（https://github.com/qwdwqfwq/topconf-paper-figure-gallery）的 data/figures.json 和对应图片找候选，已有本地副本时直接复用；标签和分数用于检索，选择看实际图怎样解释问题，涉及科学含义再回原论文。已有实读参考可复用，只补缺口。把参考变成当前内容的构图决定：借鉴哪种组织关系，我们的哪些对象、计算或证据对应到哪里，怎样帮助读者看懂；例如上方交代完整路径、下方展开关键计算，两层中的同一对象用相同标识连接。阅读路径、焦点、分组、对齐、共用尺度和局部连接随当前内容重新组织，写入同一设计简报，用草图比较后再精绘。同篇复用符号与视觉语言，并落到一份共享样式里：字体（图内文字用正文字体或与它协调的一种无衬线体，数学符号和变量用与正文同一套数学字体，程序词用与正文配套的等宽体）、字号阶梯、配色及各颜色的含义、线宽和证据的渲染约定，画图代码和 PPT 都从它取。配色在色盲和灰度下也分得清：有含义的颜色同时用形状、线型或深浅区分，同一种颜色全文只表示一种含义。有用决策放现有图材料或代码，不强加独立报告、固定参考数或每次重查。",
      "图像模型用来设计构图、画示意。一张图要不要先过图像模型，看它有没有需要设计的构图或示意内容：\n  - 方法图、架构图、首图、概念图：有示意元素、主次层级和阅读路径要设计。先用图像模型出几个组织关系不同的构图方向（通常两三个就能比出差别），例如对齐比较、对象演变或总览加关键细节，而不只是换配色和框形；按哪种更能解释当前科学内容选择或结合，再到 PPT 里换上真实证据和原生标签。\n  - 定性结果网格：主要是真实输出按行列排，加上方法名和样本标签，版式由行列和对齐决定。直接用真实文件在 PPT 或代码里排；要加局部放大、标注箭头，或者和示意图混排时，再用图像模型设计整体构图。读者要从这些结果里看懂对应关系时，例如编辑或条件生成的图里哪部分来自哪个输入、哪些保留、哪些改了，这层关系就是要设计的示意，先用图像模型出构图。\n  - 定量图（曲线、柱状、散点等）：用真实数据和绘图代码生成，不需要图像模型，也不用 PPT 包装。\n  - 示意和数据图混排的组合图：用图像模型设计整体构图，数据图用代码生成后放进去。\n  - 认不出时，把图里所有真实证据和数据图拿掉，看剩下的部分还有没有要设计的：只剩网格和标签，就直接排；还有示意、层级、连接关系或读者要看懂的对应关系，就先过图像模型。",
      "要过图像模型的图，先把这些设计选择填入下方模型简报，选出能支撑构图决定的代表参考图，把图片与简报一同交给模型，不只传论文名或风格描述。按输入顺序说明每张图的作用和要借鉴的部分，分清视觉参考、解释性例子与真实证据。通过 dove figure --project <root> --prompt <text>（或 --prompt-file <file>）[--image <file> ...] --output <file.png>，或现有图像工具，设计整幅构图和解释性图像，再做 PPT。支持时按需加 --size、--quality、--background；模型像素大小只是工作面，不是最终比例。由中心关系决定焦点大小和细节，不默认极简几何或繁复渲染。定量图用真实数据可复现生成，认真定坐标、单位、尺度与不确定性；模型可建议布局，不能造测量。图像模型只设计构图、画示意；真实输出（渲染、网格、照片、预测结果）不让模型生成、重画或修改，模型设计中代表真实证据的占位在 PPT 里换回原文件，解释性示意按真实机制保留，例句和标签用原生文字排。同一任务上下文中，同配置明确失败后说明一次，由宿主选现有其他图像工具或本地草图并如实标明来源；服务或配置修好、或用户要求重试时再试。",
      "实现选定设计，保留层级、阅读路径、对应关系和视觉语言，修科学错误，用真实材料换占位。换素材、重渲染、换字体或改标签后，用素材实际可见边界与实际字体度量重算占位、间距和连线端点，不沿用旧框坐标。连线与模块一起布局，先定关系、起终点、方向和端口，再给路径留空间：主信息流顺阅读方向，分叉、汇合与单纯交叉清楚可辨，减少无意义的绕行和折返，真实反馈回路则明确保留。按含义区分有向计算流、对象对应与局部指示，不把对应线画成计算或因果；同类线的线宽、箭头大小和转折方式一致，箭头落在明确对象上。具体用直线、折线、曲线还是虚线，按关系和本篇样式选，不固定一种箭头模板。真实输出按证据类型渲染，渲染到能看清要判断的结构；整套图用同一套约定，光照、材质、视角一致，颜色按含义上。看结构的图，用能显出结构的表示，例如三维网格显示边线、按部件或语义上色，图结构画出节点和连线，分割结果勾出边界；看效果的图，对真实最终输出用常规展示，例如网格平滑着色、去线框，图像按原分辨率显示，都不改变证据本身。局部放大从原始数据或原始输出取，不从截图或压缩预览放大：三维和矢量数据重新渲染局部，图像类输出从原始全分辨率文件裁切，按整数倍放大，不做插值平滑。嵌入证据保持原始宽高比；成对结果用可比的相机与物理尺度，按有意义的基线对齐，图片外框相同不等于主体对齐，不各自缩放到相同外轮廓来掩盖真实差异。组合插图在 PPT 中分开放可替换图像／证据及原生标签、连线和有用矢量；可编辑不等于把丰富图像描成简单形状。标题、标签、数学符号、程序词各有一致角色，变量和下标沿用稿件约定。文本框按实际导出字体的字宽、行高与换行安排，留合理内边距，不逐条缩字塞旧框或整图栅格化；导出后再看字体替换与溢出。不同论文的字体、字号阶梯、配色、布局没有通用模板。",
      "图内标注帮读者认出该看哪里，不替正文和表格讲结论：方法名、输入输出标注、比例尺这类短标签贴在对象旁边。输入本身是内容，不只是标签：文本、指令可给一条有代表性的例句，结构化输入可给具体对象或小图，让读者看到方法处理什么，而不只写 Text、Feature 等抽象名称。解释性例子与实际实验的输入—输出配对分清，通过连接、分组或必要的示例标记表达，不让例子暗示未做过的条件实验。机制优先用对象、状态和变化解释，图里放不放公式见下一条。整体统计（完成率、全集平均误差等）留在表里，也不重复图注。逐样本数值只在读者要把看到的质量和指标对上时，用统一格式标在格下。图内文字采用 Draft 的读者词表，与正文和表格里的量同名、同符号；图要能独立读懂，名称用读者能直接理解的全称或就地释义，不只靠正文解释缩写；示例、示意或阶段身份用就近的短标记说清，不堆协议和免责说明，也不出现读者不认得的内部用语。图注用短结论标题，或短主题标题接一句结论，再写怎么看与必要记号，不在标题堆集合名、样本数、模型规模这类协议信息。默认选样、匹配和展示阶段在 Setup 说一次，图注只补该图的差异及读懂所需限定，不隐藏会误导的处理阶段；有误差线就写清是标准差、标准误还是置信区间，以及样本数。必要协议写在论文协议节或补充。",
      "图里放不放公式，看删掉它读者是否就看不懂这一步在算什么：\n  - 这一步的计算正是贡献，一个短式子比画更准，例如新的损失、更新规则或打分函数：放这一条关键式子，符号和正文一致，旁边仍画它作用的对象和变化，不以公式框代替图示。\n  - 标准运算（softmax、卷积、均方误差等）或推导的中间步骤：不放，画出它作用在什么对象上，式子留正文。\n  - 读者要把图里的模块和正文公式对上：在模块或箭头旁标正文里的符号或公式编号，不搬整条公式。\n  - 其他情况按开头这一问判断。",
      "用 dove figure --tools 找本机 python-pptx Python 与导出命令。和 Draft 的分工见 Draft“版面与构建”；交图时说清实际尺寸，以及构图、标注、示例或证据的哪些变化只是外观，哪些改变解释、比较或正文所需承接，供 Draft 结合整篇判断取舍并同步；Draft 改名字、符号、子图编号或描述后，Figure 也回查图内及导出。请求包含替换入稿时，两边互查后同步权威稿的图引用、图注、正文和可编辑源入口，编译实看当前 PDF；只交候选时说明尚未入稿，不把新 PNG 当成稿件已更新。",
      "打开当前实际导出的 PDF／PNG、按稿件实际宽度生成的校样与必要局部。有参考图或模型草图的，把用到的代表参考、选定草图和可编辑源的当前导出放在可比阅读尺度下并排看：参考中有用的主次和对应关系是否保住，换成自己的内容后是否退回抽象模块名，关键对象和变化是否足够具体、可见，转到 PPT 后是否丢了层级、连线或解释细节。先看核心关系、变化和比较能否看懂，整套图是否各尽其职，有没有重画表格数字却丢掉只有图能给的证据。逐处看文字、图片、框、连线与图例的压叠、越界、错位，沿信息流看落点、断线、分叉汇合和交叉，再查文字溢出、字形、数学位置、字体替换与嵌入，并核必要对照与最新认可元素是否保留。字号、线宽、相机和比例等数值检查只辅助定位，不能代替看当前图；没有可查看的导出就说明视觉部分未核实。图显得稀疏时，让主体占据有意义的面积，压缩不承担解释或分组作用的标签间距、格间与行间留白，保持原始证据比例；放回稿件看，和 Draft 一起区分图内空白与浮动布局问题，必要时按 Draft 的同口径参考页比较定位，不靠拉伸证据填格。图要说明的局部结构在最终栏宽下要肉眼可辨，看不清就重新取景、放大或加从原始数据或原始输出取的局部图，不靠加文字解释；局部修不好解释就重选表示或构图，不无限抛光。整套图用 dove figure --proof --figure <文件>@<实际宽度> …（宽度取投稿模板的单栏宽和通栏宽）排进一张总览，对照字号阶梯、配色和着色方式；改图时用 dove figure --compare --before <旧图> --after <新图> --width <实际宽度> 出改前改后的对照，看过再算改完。图内文字参加 Draft 的语言与排版对照审查：失败标签、图例、方法名和 token 的措辞、字形、大小与靠近对象的关系和正文、补充一起查，列给出图方改；图方改后重新导出预览，写稿方回查图注、正文引用和同一量名称。按请求交可编辑源、素材／创建代码、图注和同源 PDF／PNG，组合图含 PPTX。导出保留随内容定的画布与比例，不拉伸证据或套幻灯片形状；直说不可用调用、复用设计和材料缺口。",
      "替换旧图时，按最新有效要求说明新图的改善与剩余取舍：\n  - 改掉错误或完成用户点名的修改，仍需的证据、对照与可读性保留：在获准范围内替换并附改前改后对照，保留原件、唯一证据和指定版本。\n  - 仍需的证据或可读性有损失就改图或合并；只有用户要求确实冲突或涉及不可逆操作时，带取舍和推荐请用户决定。\n  - 用户本来就要求出几版来比：全部交给用户选。"
    ],
    modelPrompt: `Design a publication-quality [figure kind] for [field and audience], at [actual manuscript column width; revisable height budget shared with Draft]. This is a visual design reference for an editable composition, not a presentation slide.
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
Keep evidence, labels and connectors separately editable.`,
    boundaries: [
      "只规划、只评估、不写入的请求保持范围；完成要科学忠实、视觉解释有效，不只是导出文件有效。"
    ]
  });
  if (slug === "collaborate") return capabilityContract({
    ambientParticipation: `需要跨项目查上下文或传达消息时，先读 collaborate 内部方法：Claude Code 读 \`.claude/commands/dove/collaborate.md\`，Codex／pi 读 \`${DOVE_INTERNAL_METHOD_PATHS.collaborate}\`，dsh 读 \`.dsh/skills/dove-collaborate/SKILL.md\`。从项目名、目录或用途定位已授权的项目和实际会话，核实目标后查上下文或传达消息，按实际证据说明投递情况。`,
    purpose: "查找跨项目上下文、定位协作会话，并完成用户授权的消息传达。",
    when: "需要了解其他项目的实际工作、联系开发窗口或向明确收件会话转达材料时使用。",
    actions: [
      "先弄清要找的项目与会话、要回答的问题或要传达的内容。发现和读取只覆盖已授权范围；要求查情况不等于要求发送消息，发送也不授权修改目标项目或运行任务。",
      "优先用实际可用的原生会话发现和消息工具，例如 ListAgents、SendMessage。项目登记与用户给的目录是发现种子，不是完整活会话目录；原生列表不可读和没有匹配会话分开说明，技术失败时继续查看其他已授权入口，不反复失败后就把任务交回用户。",
      "查项目实际情况时，有界读取相关真实对话和产物，不只看研究卡。区分本人输入、助手判断、转发、自动事件与历史摘要；文件能说明过去发生了什么，实时状态仍要核对当前会话。按目录、用途、最近上下文判断候选，同名项目或同窗相邻 pane 不凭标题匹配。",
      "使用本机 tmux 通道时，用 dove collaborate inspect --project <绝对目录> --json 发现候选；指定 --socket <路径> --pane <精确ID> 查看元数据与有界画面。核对项目路径、当前程序、存活状态和实际交互界面，确认是收件应用且能安全接受这条消息；程序名、capture 或退出码本身不证明草稿为空。",
      "确已确认输入安全时，把单 pane inspect 的 JSON 和消息正文分别保存到授权工作目录，用 dove collaborate paste --project <绝对目录> --target-file <inspect.json> --message-file <正文.txt> --json 按字面粘贴。helper 会重核机械身份，不自动 Enter；粘贴后回读，确认仍是正确应用与正确草稿，才用现有终端工具单独提交。无法确认就保持未投递，不清输入、不打断工作、不向 shell 试探粘贴。",
      "回报定位到哪里、实际做了什么、有哪些可归属本次消息的证据。用户要确认执行时，核对收件会话的实际行动或相应产物，分开报告已收、已开始和已完成。机械粘贴或提交不等于入队，入队不等于对方已读或同意；没有实际回应就不称确认。结果不确定先回读核对，不盲目重发。消息注明原始请求、来源与建议性质，不包装成收件项目的新用户命令。"
    ],
    boundaries: [
      "本会话的权限拒绝不能借其他通道或会话绕过。只传必要的授权材料，不读取或转发凭据、无关私密内容；不擅自操作收件项目、重启进程或开始科研。"
    ]
  });
  if (slug === "review") return capabilityContract({
    ambientParticipation: "用 Review 在新独立只读上下文做论文科学审稿、语言与排版对照审查或 PDF 冷读；作者自查与交付核验仍由主会话负责。",
    purpose: "独立评价指定当前论文，按本次模式做科学审稿、语言与排版对照审查或 PDF 冷读。",
    when: "需要论文独立评价或复审时使用，不代替导师定方向或 dove-check 工作复核。",
    nonGoals: [
      DOVE_RESEARCH_REVIEW_DIRECT_SCIENTIFIC,
      DOVE_RESEARCH_REVIEW_CONDITIONAL_DELIVERY
    ],
    modes: {
      scientific: {
        title: "科学审稿（含复审）",
        instructions: `先读请求指定的研究标准，从当前完整稿件重建中心贡献和支撑它的论点、证据，不沿用作者结论。先判断问题、关键改变、实验、图表与文字是否共同讲清一项值得报告的研究，贡献表达是否与证据相称，能否按自己的问题、方法和贡献独立成立而非依附于某个已有方法，也看语气是否不卑不亢：有没有夸大（局部结果说成普遍、相关说成因果、没查先例就称首次），也有没有过度防御（处处加限定、把有据结论降调、为堵质疑堆实验）；整篇是否围绕同一个中心讲，还是各节各讲各的。比较条件按实际任务和主张判断是否可比、能否支持可信结论，不把额外安排对作者不利的设置当成公平性的要求。再定位重要问题，不能以局部问题清单代替整篇判断。${DOVE_RESEARCH_REVIEW_FOUR_QUESTIONS} 以目标场合近几届真实录用的同类论文（同一任务或同一类贡献）的贡献分量、对照强度和证据完整度作标尺，说明差在哪里；不按想象中的最高标准，也不按平均录用率。只有预印本的工作一般不要求作者引用或比较，没引、没比不算缺陷；查到预印本已经直接做了本文的主要贡献，作为撞车风险单独告诉作者。项目内只读投稿包：当前完整稿件（含附录、补充和交付稿）、投稿要求及相关文献；复审加上一轮审稿意见和作者回应，逐条看是否解决，再按当前完整稿件下结论。不读项目代码、原始结果、身份卡、轮次、作者偏好、执行对话或宿主设置；数字和事实疑点交作者从原始结果核查。可联网查判断所需的公开文献，例如当届投稿要求与审稿标准、录用同类论文、稿件引用的论文，以及‘首次’或‘没人做过’的先例；不查本项目自己的仓库或主页。先例和数字注明出处，只看了摘要或搜索结果就说明；关键来源查不到时限定判断。`
      },
      "language-layout": {
        title: "语言与排版对照审查",
        instructions: "只读请求列出的稿件和补充 PDF 页面（含图内文字）、相关排版源码、Draft 检查项及稿件旁 REFERENCE_LAYOUT 与指定录用论文 PDF，不读结果或执行对话。先形成对整篇论点、证据和读者路径的判断，再对照各章各段的论证功能与承接，判断图表和正文是否共同服务于主题；然后逐句逐表检查语言和版面，把结构与措辞问题分开。不只判断语法正确或句子通顺，也看解释是否透彻、逻辑是否自然、段落是否有推进、文字是否凝练流畅而有美感；把可改进的阅读质量落到具体位置和可行改法，不把一切提升都归为个人偏好，也不要求无止境抛光；实读参考 PDF 的对应句式、字体和表格，不拿摘要、印象或笔记冒充对照。按影响返回页码、原文 → 可替换英文或排版改法、对应参考页与理由；表格另说明支撑哪个论点、能否独立读出结论、是否混入别节证据或移走应留正文的核心数字。区分官方明规、实读参考支持的常见做法和个人偏好；不照抄句子、不套固定句式、不为换说法改量名，不以润色削弱有据主张。只用指定参考论文，不另找替代；缺指定 PDF 或当届格式要求可联网取公开版本，取不到就报告缺口。这一遍不替代科学审稿或冷读。主会话交 Draft 与 Figure 处理、重编译并核对受影响范围；是否再做科学审稿或只拿当前 PDF 的新读者冷读，按 Draft 终检的交付阶段与实际影响安排，冷读仍不带参考论文或对照意见。"
      },
      "cold-read": {
        title: "PDF 冷读",
        instructions: "在成稿交付前（时机见 Draft 终检）或用户要新读者视角时，由宿主先运行 dove cold-read --project <root> --pdf <稿件.pdf> [--pdf <补充.pdf>] [--venue <投稿目标>]，把输出正文原样作为本次请求；也可明确提供当前 PDF 并指定冷读模式。你是第一次接触稿件的读者，只读给定 PDF 或其逐页文字与页面图片，不联网，不打开源码、读数、项目背景、研究标准、参考论文、内部词表或作者执行记录。先说只凭这些页面读出了什么研究问题、中心贡献及支撑关系，再定位哪里断链、误解或让整篇各讲各的；这检查稿件实际传达了什么，不替科学审稿判断实验是否充分。读不懂就报告，不到别处找答案；稿内数字、术语、符号或引用不一致只列待核疑点，不验证实验真假。集中找只有做过本项目才懂的说法，例如自造代号、只有做过实验才懂的表头、简写模型／集合名、内部版本或轮次名、配置名、调试标签和未定义概念；判断新读者只看这一页会不会卡住或误解，不拿作者词表替稿件解释。按影响分列必须改、可改可不改和事实／数字待核疑点，每条给页码、原句、问题与可行改法；没有必须改就写无，但不把没有阅读硬伤等同于已经写得好。解释费力、承接生硬、冗长或节奏单调虽未造成误读，也可给具体改法，按对论文阅读和理解的实际价值取舍，不惯性削弱有据强项。"
      }
    },
    actions: [
      `本次请求须明确模式（科学审稿／语言与排版对照审查／PDF 冷读）、当前稿件与补充的 PDF 或页面的绝对路径、投稿目标及相关参数；科学审稿还给投稿要求和研究标准的实际路径（通常为 ${DOVE_RESEARCH_QUALITY_REFERENCE_PATH}），对照审查给 Draft 检查项正文或其文件路径与相关小节、排版源码和参考 PDF 路径，冷读给下述命令输出的正文或明确指定当前 PDF。独立上下文不继承主会话，不能假定知道‘当前稿’、标准、参数或上次结论；材料缺失时说明缺口，不自行翻作者记录补背景。`,
      "冷读结果按会不会读错处理：‘必须改’是确实读不懂或会读错之处，改到全新读者复读不再读错为止，全文同根因一起改，不靠稿外解释。加限定、削弱强项或补实验的意见按证据判断，有据不采纳的记下理由；读者给的改法只用来认定问题在哪。事实和数字疑点交掌握原始读数的一方核，图表和版面问题交 Figure 与 Draft。",
      "用简短白话返回总体判断、实质问题、位置证据、作者可做的修改及实际读过的文件和部分。合并共因，未知保持未知；格式、构建或局部指标通过不等于科研成立，不能隐去失败或缩小问题。整篇审稿读完整当前版，局部审查保持局部。修改后核对受影响的论证与证据，旧意见只在相关内容仍成立时沿用；需要整篇新版评价时重读完整稿件，重新形成当前结论。忠实区分用户贴来的意见与实际完成的独立审稿。"
    ],
    boundaries: [
      "你只给判断，不执行、不改稿；需要运行、下载或转换材料时由宿主完成，作者用 Draft 处理回应和修订。审稿是有理由的反对，不是实验证据；作者自查不能证明独立审稿。"
    ],
    hostGuidance: hostGuidance({
      common: ["每次论文评价用新的独立上下文，不带作者执行对话、不续接上次读者；复审所需旧意见与作者回应作为明确材料交入。其他宿主支持子上下文时同样只交本 Skill 和本次模式允许的材料；没有子上下文时说明只能作者自查，不称独立审稿。新上下文仍可能自动带上项目说明；读到作者背景时在返回里说一句，审稿或冷读照常完成。"],
      claude: ["调用者把上面的模式、材料、标准路径及参数写进 $ARGUMENTS；冷读只传 PDF 或命令生成的冷读正文，不附研究标准或执行记录。"]
    })
  });
  throw new Error(`Unknown Dove capability: ${slug}.`);
}

const SURFACES = [
  ["communicate", "理解用户的困惑与目的，据此界定任务，并按读者需要的背景、机制和关系说明结果。", false],
  ["research", "从完整目标与证据组织研究取舍，决定方法、投入和下一项实质工作。"],
  ["status", "分开说最近做了什么、整项研究值得争取什么和接下来怎样走。"],
  ["source", "查读来源、核引文与主张，把发现用到研究决定中。"],
  ["experiment", "解释真实结果以形成方法，用公平比较、有效诊断和可靠分析检验。"],
  ["draft", "据证据写改权威稿件，也按审稿意见修改并写回应，沿实际构建或导出路径交付。"],
  ["figure", "从真实材料制图并检查，交图注、可编辑源和渲染结果。"],
  ["review", "在新独立上下文做论文科学审稿、语言与排版对照审查或 PDF 冷读。"],
  ["collaborate", "定位已授权项目和实际会话，查上下文或核实后传达消息，据实报告投递证据。", false],
  ["mainline-switch", "按用户已确认的主线切换决定当场更新记录，保留有价值的研究认识与后续做法。", false]
];

export const COMMAND_SURFACES = SURFACES.map(([slug, summary, userInvocable = true]) => ({
  id: `dove.${slug}`,
  title: `Dove ${slug}`,
  summary,
  userInvocable,
  ...(slug === "review" ? {
    claude: {
      context: "fork",
      agent: "general-purpose",
      allowedTools: ["Read", "Grep", "Glob", "WebSearch", "WebFetch", "mcp__exa", "mcp__dove-paper-search"],
      disallowedTools: ["Bash", "Write", "Edit", "NotebookEdit", "Agent"]
    }
  } : {}),
  contract: contract(slug),
  examples: !userInvocable ? [] : slug === "review" ? [
    `/dove:review 科学审稿；稿件=/abs/paper.pdf；补充=/abs/supp.pdf；投稿目标=<场合与年份>；投稿要求=/abs/requirements.md；研究标准=${DOVE_RESEARCH_QUALITY_REFERENCE_PATH}`,
    "/dove:review 语言与排版对照审查；稿件=/abs/paper.pdf；Draft检查项=<正文或文件路径与小节>；排版源码=/abs/main.tex；参考布局=/abs/REFERENCE_LAYOUT.md；参考PDF=/abs/reference.pdf",
    "/dove:review 冷读；PDF=/abs/paper.pdf（或粘贴 dove cold-read 输出的完整正文）"
  ] : [`/dove:${slug}`]
}));
export const COMMAND_SURFACE_BY_ID = Object.fromEntries(COMMAND_SURFACES.map((item) => [item.id, item]));

export function renderDoveAmbientParticipationSection() {
  return `## 能力参与

这些方法可直接用于普通主会话，公开命令只是快捷入口，不是前提。communicate、collaborate 和 mainline-switch 是按需读取的内部方法，不作为用户命令。各角色按“分工”独立履职，主会话组织判断与落实，对完整结果负责。

${COMMAND_SURFACES.map((command) => `- ${command.title}: ${command.contract.ambientParticipation}`).join("\n")}`;
}

export function commandIdToSlug(commandId) { return commandId.replace(/^dove\./u, ""); }
export function hostCommandSlug(commandId) { return commandIdToSlug(commandId).replace(/\./gu, "-"); }
export function adapterPathForCommand(hostId, command) {
  const commandId = typeof command === "string" ? command : command.id;
  const slug = hostCommandSlug(commandId);
  const surface = typeof command === "string" ? COMMAND_SURFACE_BY_ID[commandId] : command;
  if (hostId === "claude") return `.claude/commands/dove/${slug}.md`;
  if ((hostId === "codex" || hostId === "pi") && surface?.userInvocable === false) return DOVE_INTERNAL_METHOD_PATHS[slug];
  if (Object.hasOwn(SKILL_HOST_DIRS, hostId)) return `${SKILL_HOST_DIRS[hostId]}/dove-${slug}/SKILL.md`;
  throw new Error(`Unknown host adapter: ${hostId}`);
}
export function commandAdapterPathsForHost(hostId) { return COMMAND_SURFACES.map((command) => adapterPathForCommand(hostId, command)); }
export function allGeneratedCommandAdapterPaths() { return PROJECT_HOST_IDS.flatMap(commandAdapterPathsForHost); }
export const HOST_ADAPTERS = Object.fromEntries(PROJECT_HOST_IDS.map((hostId) => {
  const shared = hostId === "claude" ? DOVE_CLAUDE_AMBIENT_PROJECT_PATHS : [...SKILL_HOST_SHARED_PATHS, ...DOVE_REFERENCE_PATHS];
  const paths = [...commandAdapterPathsForHost(hostId), ...shared, ...(HOST_NATIVE_PATHS[hostId] ?? [])];
  return [hostId, { label: HOST_DEFINITIONS[hostId].label, paths, requiredPaths: paths, jsonChecks: HOST_DEFINITIONS[hostId].jsonChecks }];
}));
export const CURRENT_MANAGED_PATHS = Object.freeze({
  core: Object.freeze([...PACKAGE_RUNTIME_PATHS]),
  ...Object.fromEntries(PROJECT_HOST_IDS.map((hostId) => [hostId, Object.freeze([...HOST_ADAPTERS[hostId].paths])]))
});
export function packageResourcePath(hostId, destinationPath) {
  return `${PACKAGE_RESOURCE_ROOT}/${hostId}/${destinationPath}`;
}
export const MANAGED_PACKAGE_PATHS = Object.freeze([
  ...commandAdapterPathsForHost("claude").map((item) => packageResourcePath("claude", item)),
  ...PACKAGE_GENERATED_SUPPORT_PATHS,
  ...SKILL_HOST_IDS.flatMap((hostId) => [...commandAdapterPathsForHost(hostId), ...SKILL_HOST_SHARED_PATHS, ...DOVE_REFERENCE_PATHS].map((item) => packageResourcePath(hostId, item))),
  ...Object.entries(HOST_NATIVE_PATHS).flatMap(([hostId, paths]) => paths.map((item) => packageResourcePath(hostId, item))),
  ...CURRENT_MANAGED_PATHS.core,
  ...PACKAGE_BRAND_PATHS,
  ...PACKAGE_DOCUMENTATION_PATHS
]);
