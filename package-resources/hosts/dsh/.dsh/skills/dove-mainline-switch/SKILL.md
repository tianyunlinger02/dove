---
name: dove-mainline-switch
description: "按用户已确认的主线切换决定当场更新记录，保留有价值的研究认识与后续做法。"
user-invocable: false
---

# dove.mainline-switch

按用户已确认的主线切换决定当场更新记录，保留有价值的研究认识与后续做法。

这个宿主通过技能文件接入 Dove；钩子、状态栏和子上下文是否可用，以宿主实际能力为准。用这个技能前先读 `.dove/install/OPERATING_MANUAL.md`。

## 怎么做

按当前问题使用这些做法。

### 用途

在用户明确放弃旧主线或确定新问题后，在授权内切换项目记录，保留有价值的研究认识，让后续工作对准新主线。

### 适用情况

用户已明确放弃当前主线或问题，或说新问题定下来了时使用；暂停工作、只换方法或部件不触发。

### 工作范围

- 旧主线的专属要求不约束新工作；不能以复用资产为由自行恢复用户放弃的目标。
- 暂停工作不等于放弃主线；只是换掉主线里的某个方法、部件或实验，或者用户把某种做法立为主线方法、问题没变，主线就没变，按操作说明“动手做新方法或新核心模块前”处理。

### 具体做法

- 获准切换记录后，把原有 Research state 全文连同日期和出处保存到下述反思记录；身份卡用 `Previous mainline:` 写明旧主线、到第几轮和叫停日期（YYYY-MM-DD），清掉 Current round、Round status 和 Method design，Research state 改为新主线尚待判断并指向旧判断的反思记录；FRAMEWORK.md 改名归档到 .dove/research/reflections/，还适用的框架可以抄进新文件；按用户已定的新方向和终点更新 Mainline、Research scope、Core capability、Target tier、Deployment inputs/outputs，未定主线写“选题中”。User restrictions 保留仍适用的硬约束，未定的用户取舍按操作说明处理。
- 按目标会议同类论文和新主线贡献选定 Completion 与适用的主指标，更新 EVAL，告知用户。
- 把有价值的研究积累保存在 .dove/research/reflections/YYYY-MM-DD-主题.md：按研究标准“下结论”保留已获能力、有效关系、可用的方法资产和仍值得发展的认识，注明成立条件与原始来源；失败部分按“失败原因和停滞”说明查清了什么、以后怎样做。做法纠正另记进 PRACTICE.md（`反思：` 后写这份文件）。按新目标复用仍适用且未被禁止的知识、部件和资产。
- 只读、讨论或没有写入权限时，只在回复里交代切换的影响和建议。需要整理时按操作说明“分工”执行。
