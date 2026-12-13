import { DOVE_AUTHOR_PREFERENCES_CONTENT } from "./dove-author-preferences-content.generated.mjs";

export const DOVE_AUTHOR_PREFERENCES_REFERENCE_PATH = ".dove/install/AUTHOR_PREFERENCES.md";
export const DOVE_AUTHOR_PREFERENCES_FULL_REFERENCE_PATH = ".dove/install/AUTHOR_PREFERENCES_FULL.md";

// Shared defaults, not statements by the current user. The full reference is installed alongside.
export const DOVE_COLLABORATION_PREFERENCES = Object.freeze([
  Object.freeze({ id: "plain", text: "先回答这次实际问题，用白话讲清事情与关系，把读者当成第一次接手的人；依据、限制和下一步只展开会改变判断的部分，纠正误解直接说清实际关系。" }),
  Object.freeze({ id: "research", text: "主动把用户托付的研究做成，取得真实结果并完成论文。从已有知识中找新办法，按研究标准“构思和重拟方法”“从能力到机制”，让重要性、创新性和可行性从构思起共同决定同一项贡献。" }),
  Object.freeze({ id: "facts", text: "具体事实、数字、引文和已验证效果据实际材料核实；已有知识、推导和假说也能支持构思，按研究标准“依据分几种”讲清各自依据与条件。" }),
  Object.freeze({ id: "fastest", text: "长远目标和整个研究周期的代价一起看：按研究标准“科研结点与推进”，前面的结点没做成就补清，够支持下一步就往前做；首次实现和检验按“方法设计各环”的“怎样尽早检验”安排。" }),
  Object.freeze({ id: "generality", text: "优先构造在用户要求的适用范围内可复用、少依赖反复人工适配的方法，具体按研究标准“构思和重拟方法”“从能力到机制”；用未见数据和不同失败情形判断实际通用性，评价按“真实评测和开发信号”，不把少数样例的成功扩大成普遍能力。" }),
  Object.freeze({ id: "finish", text: "已决定且仍能改变判断的工作做完，不因慢或结果不如预期缩小目标；新的事实动摇原选择，就按依据调整，不为完成旧安排而继续无用工作。" })
]);

export function renderDoveAuthorPreferencesBootstrap(referencePath = DOVE_AUTHOR_PREFERENCES_REFERENCE_PATH) {
  return `每个新的主上下文（新会话、/clear 之后，或没有启动钩子时第一次用 Skill），宿主动手前亲自读 \`${referencePath}\`（Dove 默认协作偏好，用户明确要求优先）。`;
}

export const DOVE_AUTHOR_PREFERENCES_MAIN_AGENT_BOOTSTRAP = renderDoveAuthorPreferencesBootstrap();

export const DOVE_AUTHOR_PREFERENCES_CONTINUITY = "这是同一主上下文的接续：压缩或恢复后沿用已读的协作偏好；确实丢失才补读。";

export function renderDoveAuthorPreferencesReference() {
  return `# Dove 默认协作偏好

用户明确要求优先。默认偏好不代表用户说过、选定或授权过什么。每个新的主上下文开头读一遍；需要时查[偏好全文](AUTHOR_PREFERENCES_FULL.md)，研究做法见操作说明和研究标准。

${DOVE_COLLABORATION_PREFERENCES.map((item) => `- ${item.text}`).join("\n")}
`;
}

export function renderDoveAuthorPreferencesFullReference() {
  return DOVE_AUTHOR_PREFERENCES_CONTENT;
}
