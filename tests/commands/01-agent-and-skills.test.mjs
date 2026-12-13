import assert from "node:assert/strict";
import test from "node:test";

import {
  COMMAND_SURFACE_BY_ID,
  COMMAND_SURFACES,
  DOVE_INTERNAL_METHOD_PATHS,
  PROJECT_HOST_IDS,
  allGeneratedCommandAdapterPaths,
  adapterPathForCommand,
  commandAdapterPathsForHost,
  commandIdToSlug,
  hostCommandSlug
} from "../../src/core/command-manifest.mjs";
import { DOVE_AGENT_SURFACES, generatedDoveAgentEntries, renderClaudeDoveCheckAgent, renderClaudeDoveMentorAgent } from "../../src/core/dove-agent-definition.mjs";
import { PI_ROLES } from "../../src/core/pi-integration.mjs";
import { DOVE_OPERATING_DECISIONS, DOVE_OPERATING_DIVISION, DOVE_OPERATING_MOMENTS, DOVE_RESEARCH_QUALITY_REFERENCE_PATH, DOVE_RESEARCH_SECTIONS, DOVE_RESEARCH_STANCE_BULLETS, DOVE_SYNTHESIS_GUIDE, DOVE_WORK_REVIEW, renderDoveMessageReminder, renderDoveResearchReanchor, renderDoveResearchQualityReference, researchSubsection } from "../../src/core/dove-research-contract.mjs";
import { USER_RESPONSE_POLICY } from "../../src/core/user-response-policy.mjs";
import { DOVE_COLLABORATION_PREFERENCES, renderDoveAuthorPreferencesReference } from "../../src/core/dove-author-preferences.mjs";
import { momentParts } from "../../src/core/moment-guidance.mjs";

const SKILLS = ["communicate", "research", "status", "source", "experiment", "draft", "figure", "review", "collaborate", "mainline-switch"];
const PUBLIC_SKILLS = ["research", "status", "source", "experiment", "draft", "figure", "review"];

test("Dove keeps every method while exposing only its seven public capabilities", () => {
  const ids = SKILLS.map((slug) => `dove.${slug}`);
  assert.deepEqual(COMMAND_SURFACES.map(({ id }) => id), ids);
  assert.deepEqual(Object.keys(COMMAND_SURFACE_BY_ID), ids);
  assert.deepEqual(COMMAND_SURFACES.filter(({ userInvocable }) => userInvocable).map(({ id }) => id), PUBLIC_SKILLS.map((slug) => `dove.${slug}`));
  assert.deepEqual(DOVE_INTERNAL_METHOD_PATHS, {
    communicate: ".dove/install/COMMUNICATE.md",
    collaborate: ".dove/install/COLLABORATE.md",
    "mainline-switch": ".dove/install/MAINLINE_SWITCH.md"
  });
  assert.deepEqual(PROJECT_HOST_IDS, ["claude", "codex", "pi", "dsh"]);
  for (const [index, command] of COMMAND_SURFACES.entries()) {
    assert.equal(COMMAND_SURFACE_BY_ID[command.id], command);
    assert.equal(commandIdToSlug(command.id), SKILLS[index]);
    assert.equal(hostCommandSlug(command.id), SKILLS[index]);
    assert.ok(command.summary.trim());
    assert.ok(command.contract.actions.length);
    assert.ok(command.contract.boundaries.length);
    assert.equal(command.userInvocable, PUBLIC_SKILLS.includes(SKILLS[index]));
    assert.equal(command.examples.length > 0, command.userInvocable, "internal methods have no user-command examples");
  }
  const paths = SKILLS.map((slug) => `.claude/commands/dove/${slug}.md`);
  assert.deepEqual(commandAdapterPathsForHost("claude"), paths);
  for (const [index, command] of COMMAND_SURFACES.entries()) {
    assert.equal(adapterPathForCommand("claude", command), paths[index]);
    assert.equal(adapterPathForCommand("claude", command.id), paths[index]);
  }
  const skillPaths = (dir) => SKILLS.map((slug) => `${dir}/dove-${slug}/SKILL.md`);
  const onDemandPaths = SKILLS.map((slug) => DOVE_INTERNAL_METHOD_PATHS[slug] ?? `.agents/skills/dove-${slug}/SKILL.md`);
  for (const hostId of ["codex", "pi"]) {
    assert.deepEqual(commandAdapterPathsForHost(hostId), onDemandPaths);
    for (const [index, command] of COMMAND_SURFACES.entries()) {
      assert.equal(adapterPathForCommand(hostId, command), onDemandPaths[index]);
      assert.equal(adapterPathForCommand(hostId, command.id), onDemandPaths[index]);
    }
  }
  assert.deepEqual(commandAdapterPathsForHost("dsh"), skillPaths(".dsh/skills"));
  assert.deepEqual(allGeneratedCommandAdapterPaths(), [...paths, ...onDemandPaths, ...onDemandPaths, ...skillPaths(".dsh/skills")]);
  assert.throws(() => adapterPathForCommand("unknown", "dove.research"), /Unknown host/u);
});

test("mainline switching preserves resident moment order and points to the on-demand method", () => {
  assert.deepEqual(DOVE_OPERATING_MOMENTS.map((moment) => moment.match(/^\*\*(.+?)\*\*/u)[1]), [
    "用户叫停主线或改题时", "主线确认后", "动手做新方法或新核心模块前", "每轮开始", "每轮结束", "超时或停滞", "收到补充或纠正反馈后"
  ]);
  const command = COMMAND_SURFACE_BY_ID["dove.mainline-switch"];
  assert.ok(DOVE_OPERATING_MOMENTS[0].includes(hostCommandSlug(command.id)), "the first moment names the installed method");
  for (const action of command.contract.actions) {
    assert.equal(DOVE_OPERATING_MOMENTS.some((moment) => moment.includes(action)), false, "full operations stay in the on-demand method, not resident moments");
  }
});

test("the fixed agent roster separates technical design, mentoring and work review", () => {
  const entries = generatedDoveAgentEntries();
  assert.deepEqual(Object.keys(DOVE_AGENT_SURFACES), ["claude", "mentor", "check", "dreamer"]);
  assert.deepEqual(entries.map(({ relativePath }) => relativePath), [
    ".claude/agents/dove.md", ".claude/agents/dove-mentor.md", ".claude/agents/dove-check.md", ".claude/agents/dove-dreamer.md"
  ]);
  assert.deepEqual(entries.map(({ content }) => content.match(/^name: (.+)$/mu)?.[1]), ["dove", "dove-mentor", "dove-check", "dove-dreamer"]);
  assert.deepEqual(entries[3].content.match(/^tools: (.+)$/mu)?.[1].split(", "), ["Read", "Grep", "Glob", "Bash", "Edit", "Write"]);
  assert.equal(entries[2].content, renderClaudeDoveCheckAgent());
  assert.deepEqual(entries[1].content.match(/^tools: (.+)$/mu)?.[1].split(", "), ["Read", "Grep", "Glob", "Bash", "WebSearch", "WebFetch", "mcp__exa", "mcp__dove-paper-search"]);
  assert.equal(PI_ROLES["dove-mentor"].tools, "read,grep,find,ls,bash");
  assert.deepEqual(entries[2].content.match(/^tools: (.+)$/mu)?.[1].split(", "), ["Read", "Grep", "Glob", "Bash"]);
  assert.ok(entries[2].content.includes(DOVE_RESEARCH_QUALITY_REFERENCE_PATH));
  assert.equal(entries[2].content.includes(DOVE_WORK_REVIEW), false, "check reads the shared review standard instead of embedding it");
});

test("only the paper review Skill declares Claude's fresh built-in context", () => {
  const review = COMMAND_SURFACE_BY_ID["dove.review"];
  assert.deepEqual(review.claude, {
    context: "fork",
    agent: "general-purpose",
    allowedTools: ["Read", "Grep", "Glob", "WebSearch", "WebFetch", "mcp__exa", "mcp__dove-paper-search"],
    disallowedTools: ["Bash", "Write", "Edit", "NotebookEdit", "Agent"]
  });
  assert.deepEqual(Object.keys(review.contract.modes), ["scientific", "language-layout", "cold-read"]);
  assert.ok(COMMAND_SURFACES.filter(({ id }) => id !== review.id).every(({ claude }) => claude === undefined));
});

test("author responses to reviews live in the draft Skill", () => {
  const draft = COMMAND_SURFACE_BY_ID["dove.draft"].contract;
  const text = [draft.purpose, draft.when, ...draft.actions, ...draft.boundaries].join("\n");
  assert.match(text, /审稿意见/u);
  assert.match(text, /接受、反驳、限定或调查/u);
  assert.equal(COMMAND_SURFACE_BY_ID["dove.rebuttal"], undefined);
  assert.equal(COMMAND_SURFACE_BY_ID["dove.lessons"], undefined);
});

test("experiment, round decisions and both work reviews refer to the shared evidence standard", () => {
  const experiment = COMMAND_SURFACE_BY_ID["dove.experiment"].contract.actions.join("\n");
  const roundStart = DOVE_OPERATING_MOMENTS.find((moment) => moment.startsWith("**每轮开始**"));
  const roundEnd = DOVE_OPERATING_MOMENTS.find((moment) => moment.startsWith("**每轮结束**"));
  const [planReview, workReview] = DOVE_WORK_REVIEW.split("**动手前审计划。**")[1].split("**做完后审工作。**");
  const evidence = DOVE_RESEARCH_SECTIONS.find(({ title }) => title === "证据与实验");
  const names = [evidence.title, ...evidence.parts.map(([name]) => name)];
  const standard = renderDoveResearchQualityReference();
  for (const [name] of evidence.parts) assert.ok(standard.includes(`### ${name}\n`), name);
  for (const text of [experiment, roundStart, roundEnd, planReview, workReview]) assert.ok(names.some((name) => text.includes(`“${name}”`)), text.slice(0, 40));
  assert.ok(planReview.includes("“依据与未知”"), "the plan review checks premises against the one definition of evidence");
});

test("the contribution definition names the six kinds of novelty, each with how it counts as done", () => {
  const { text } = researchSubsection("贡献是什么");
  const kinds = [...text.matchAll(/^(\d)\. ([^：\n]+)：/gmu)].map((match) => match[2]);
  assert.deepEqual(kinds, ["新问题／新任务", "新方法／新机制", "新数据／新资源", "新评价／新基准", "新发现／新认识", "新理论／新性质／新边界"]);
  for (const line of text.split("\n").filter((entry) => /^\d\. /u.test(entry))) assert.match(line, /做成看/u, line.slice(0, 12));
  assert.ok(renderDoveResearchQualityReference().includes(text), "the installed research standard carries the one definition");
});

test("research, source and mentoring reference shared standards instead of duplicating them", () => {
  const consumers = [
    {
      text: COMMAND_SURFACE_BY_ID["dove.research"].contract.actions.join("\n"),
      titles: ["读什么、怎么读", "从能力到机制", "贡献是什么", "新意怎么核", "构思和重拟方法", "下结论"]
    },
    {
      text: COMMAND_SURFACE_BY_ID["dove.source"].contract.actions.join("\n"),
      titles: ["读什么、怎么读"]
    },
    {
      text: renderClaudeDoveMentorAgent(),
      titles: ["从能力到机制", "贡献是什么", "新意怎么核", "构思和重拟方法", "下结论"]
    }
  ];
  for (const { text, titles } of consumers) {
    for (const title of titles) {
      const standard = researchSubsection(title);
      assert.ok(standard, title);
      assert.ok(text.includes(`“${title}”`), `the method references ${title}`);
      assert.equal(text.includes(standard.text), false, `the method does not duplicate ${title}`);
    }
  }
});

test("our own gates are one subsection, named from the resident stance and sent when a mainline starts and at a stall", () => {
  const { section, text } = researchSubsection("自己定的门");
  assert.equal(section, "证据与实验");
  for (const part of ["认法：", "做法："]) assert.ok(text.includes(part), part);
  assert.ok(DOVE_RESEARCH_SECTIONS[0].text.includes("“自己定的门”"), "the resident stance points to it");
  for (const name of ["跳出当前框架复盘", "下结论", "真实评测和开发信号"]) assert.ok(researchSubsection(name).text.includes("“自己定的门”"), name);
  assert.ok(DOVE_WORK_REVIEW.includes("“自己定的门”"), "work review asks about it");
  for (const kind of ["start", "stalled"]) assert.ok(momentParts({ kind, key: kind }).some((part) => part.text.includes("“自己定的门”")), kind);
});

test("reanchoring renders the full resident stance while ordinary message reminders stay concise", () => {
  assert.equal(renderDoveResearchReanchor(), DOVE_RESEARCH_STANCE_BULLETS.join(" "));
  assert.ok(renderDoveMessageReminder().trim());
  assert.ok(!renderDoveMessageReminder().includes(renderDoveResearchReanchor()));
  assert.equal(DOVE_RESEARCH_SECTIONS[0].text, DOVE_RESEARCH_STANCE_BULLETS.map((item) => `- ${item}`).join("\n"));
  for (const match of USER_RESPONSE_POLICY.join("\n").matchAll(/研究标准“([^”]+)”/gu)) assert.ok(researchSubsection(match[1]), match[1]);
});

test("where effort goes is defined once, in the mechanism subsection, and every consumer points there", () => {
  const reference = "“从能力到机制”的“核心做深，外围从简”";
  assert.equal(renderDoveResearchQualityReference().split("核心做深，外围从简：").length - 1, 1, "one definition");
  const core = researchSubsection("从能力到机制").text;
  for (const phrase of ["核心做深，外围从简：", "速度是方法的一部分", "外围用最简单可靠的现成做法"]) assert.ok(core.includes(phrase), phrase);
  assert.ok(DOVE_RESEARCH_STANCE_BULLETS.some((item) => item.includes(reference)), "the resident stance points to it");
  for (const name of ["方法设计各环", "落到实现"]) assert.ok(researchSubsection(name).text.includes(reference), name);
  assert.ok(DOVE_WORK_REVIEW.includes(reference), "work review weighs investment by it");
  const agents = Object.fromEntries(generatedDoveAgentEntries().map(({ relativePath, content }) => [relativePath, content]));
  for (const file of [".claude/agents/dove.md", ".claude/agents/dove-mentor.md"]) assert.ok(agents[file].includes(reference), file);
  assert.ok(COMMAND_SURFACE_BY_ID["dove.experiment"].contract.actions.join("\n").includes(reference), "experiment");
  for (const kind of ["design", "running", "stalled"]) assert.ok(momentParts({ kind, key: kind }).some((part) => part.text.includes("“从能力到机制”")), kind);
});

test("the earliest test, mechanism and evaluation use canonical subsections and stage delivery", () => {
  const earlyTestLinks = researchSubsection("方法设计各环").text.split("\n").filter((line) => line.startsWith("- 怎样尽早检验："));
  assert.equal(earlyTestLinks.length, 1, "the method design owns the earliest-test definition");
  for (const name of ["依据分几种", "从能力到机制", "落到实现", "外部对照和最简单的参照"]) assert.ok(researchSubsection(name).text.includes("“怎样尽早检验”"), name);
  assert.ok(DOVE_WORK_REVIEW.includes("“怎样尽早检验”"));
  for (const prefix of ["**主线确认后**", "**动手做新方法或新核心模块前**"]) assert.ok(DOVE_OPERATING_MOMENTS.find((moment) => moment.startsWith(prefix)).includes("“怎样尽早检验”"), prefix);
  const core = researchSubsection("从能力到机制");
  assert.equal(core.section, "方法设计与落到实现");
  for (const phrase of ["部署时要算出什么", "训练里要有这个能力针对的情况", "围着核心转的认法"]) assert.ok(core.text.includes(phrase), phrase);
  assert.ok(DOVE_RESEARCH_SECTIONS[0].text.includes("“从能力到机制”"), "the resident stance points to it");
  assert.ok(DOVE_WORK_REVIEW.includes("“从能力到机制”"), "the plan review checks the mechanism");
  for (const kind of ["design", "running", "stalled"]) assert.ok(momentParts({ kind, key: kind }).some((part) => part.text.includes("“从能力到机制”")), kind);
  const evaluation = researchSubsection("真实评测和开发信号");
  assert.equal(evaluation.section, "证据与实验");
  assert.ok(renderDoveResearchQualityReference().includes(evaluation.text));
  for (const kind of ["start", "design"]) assert.ok(momentParts({ kind, key: kind }).some((part) => part.text.includes(`“${evaluation.title}”`)), kind);
});

test("how a piece of work proceeds is decided in one place, and Dove's own formats are means too", () => {
  const division = DOVE_OPERATING_DIVISION.join("\n");
  assert.match(division, /一件工作怎样推进，看两件事/u);
  assert.match(division, /请导师的时刻：/u);
  assert.doesNotMatch(DOVE_OPERATING_DECISIONS.join("\n"), /请独立导师判断的时刻/u, "the mentor's times live in one place");
  assert.ok(researchSubsection("自己定的门").text.includes("“构思和重拟方法”"));
});

test("evaluation references resolve from comparison, core implementation and operating decisions", () => {
  const title = researchSubsection("真实评测和开发信号").title;
  for (const name of ["外部对照和最简单的参照", "从能力到机制"]) assert.ok(researchSubsection(name).text.includes(`“${title}”`), name);
  assert.ok(DOVE_OPERATING_MOMENTS.find((moment) => moment.startsWith("**主线确认后**")).includes(`“${title}”`));
  assert.ok(DOVE_OPERATING_DECISIONS.join("\n").includes(`“${title}”`));
});

test("collaboration preferences render their canonical entries", () => {
  const reference = renderDoveAuthorPreferencesReference();
  assert.equal(new Set(DOVE_COLLABORATION_PREFERENCES.map(({ id }) => id)).size, DOVE_COLLABORATION_PREFERENCES.length);
  for (const { text } of DOVE_COLLABORATION_PREFERENCES) assert.ok(reference.includes(text));
});

test("the mentor returns what Dove and the host read from its judgment", () => {
  const mentor = renderClaudeDoveMentorAgent();
  // Returns that the dashboard and the hooks read back.
  for (const field of ["### 待用户决定", "研究状态", "导师笔记", "判定核对", "实际读过的文件和片段", "用户原话的范围"]) assert.ok(mentor.includes(field), field);
});

test("research and Dreamer share the same argument; a status question has no writing or delegation step", () => {
  const agents = Object.fromEntries(generatedDoveAgentEntries().map(({ relativePath, content }) => [relativePath, content]));
  assert.ok(researchSubsection("科研结点与推进").text.includes(DOVE_SYNTHESIS_GUIDE));
  assert.ok(agents[DOVE_AGENT_SURFACES.dreamer].includes(DOVE_SYNTHESIS_GUIDE));
  const status = COMMAND_SURFACE_BY_ID["dove.status"].contract;
  assert.match(status.boundaries.join("\n"), /只读/u);
  assert.doesNotMatch(status.actions.join("\n"), /dove-dreamer|dream --save/u);
});
