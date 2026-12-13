
<!-- dove:codex:begin -->
## Dove for Codex

操作说明随项目配置（`.codex/config.toml` 的 developer_instructions）常驻。项目未被信任，或者项目保留了自己管理的 developer_instructions 时，它不在你的上下文里：主会话动手前分段读 `.dove/install/OPERATING_MANUAL.md`，压缩后再读要用的部分。主会话先读 `.dove/install/AUTHOR_PREFERENCES.md`；钩子按阶段给出研究标准的阅读索引，按需读对应小节。作为 dove、dove-mentor、dove-check、dove-dreamer 或 Review 读者时，只按角色和本次任务工作。

- 专项入口：`$dove-research`、`$dove-status`、`$dove-source`、`$dove-experiment`、`$dove-draft`、`$dove-figure`、`$dove-review`。论文和网页检索用项目 MCP 的 dove-paper-search 和 exa。
- 技术设计和按方案做大块实现、导师判断、工作复核、研究综合与项目说明分别用原生角色 `dove`、`dove-mentor`、`dove-check`、`dove-dreamer`，按子代理工具当前的参数选角色。新的判断用不带主会话历史的新上下文，由主会话交任务和材料；同一判断可以续用原上下文。角色不可用时说明，不拿普通子代理顶替。
- Review 每次用不带主会话历史的新子代理，交 Skill 正文和本次模式允许的材料，不续用旧读者。
- 导师材料用 `dove mentor brief --host codex --project <root>` 生成，用户原话从本项目的 Claude Code、Codex 和 pi 会话自动汇总；只在别处说过的话用 `--user-original` 或 `--user-source` 附上。
- 会话开始、每条消息、回合结束时（按需补送阶段参考）和 dove、dove-mentor、dove-check、dove-dreamer 启动时（项目近况）的 Dove 提示，要等项目被信任、钩子在 `/hooks` 里批准后才会送达；没收到时，主会话自己核对身份卡、当前阶段与近期交接，交给这几个角色的任务前先运行 `dove context --host codex --project <root>` 附上近况。
- 未接入 Dove 钩子的外部协作会话（如经 SSH 临时接入的外部工具），不按上述场内子角色调度，直接读 `.dove/install/COLLABORATOR.md`，在授权内改变方向、核心代码或长运行状态后，只追加一行 `.dove/research/HANDOFF.md` 交接。
<!-- dove:codex:end -->
