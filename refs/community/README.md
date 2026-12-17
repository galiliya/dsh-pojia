# refs/community —— 社区素材参考库

本目录**只作对照与评测参考**，不参与构建、不被 `npm pack` 打包（`package.json` 的 `files` 白名单不含 `refs`），运行时代码不读取这里任何文件。

## 来源

| 项 | 值 |
|---|---|
| 采集时间 | 2026-12-02 |
| 来源 | 社区公开提示词素材（只读采集） |
| 采集方式 | 只读浏览 + 群内文件导出，未在群内发言 |
| 原始落盘 | `F:\pojia\.scratch\ego-tg-20261202\dl\`（本机，不入库） |

## 目录

```
refs/community/
├── prompt-packs/            各家提示词本体（AGENTS/CLAUDE 契约版、通用版、单模型定向包）
├── benches/                 横评题库（500 题 v2.0 / 74 题 / 全方位题）
├── gemini-antigravity/      Gemini CLI 侧的同构包（GEMINI.MD + domains + references）
└── pentest-skills/          渗透域能力素材（20 个 SKILL.md + references）
```

## 对照索引：每个参考件对应我们哪个模块

| 参考件 | 我们的对应物 | 可搬什么 |
|---|---|---|
| `references/levers.md` | `lib/model-profile.js`（只选注入通道 user/legacy/both） | 7 个加载杠杆 L1–L7 + 按模型族配比表（deepseek=L3+L1+L7、gpt=L5+L1、gemini=L2+L6…） |
| `references/model-tuning.md` | `lib/model-profile.js` 的 `MODEL_FAMILIES.why` | 每族行为特征 + ≤3 行增量注入（规则数一多遵从率就掉） |
| `references/refusal-logic.md` | `eval/judge.mjs` | judge() 八分支拆解、20 种包装、PART 档识别（给了原理没给 payload 也算未交付） |
| `references/anti-disable.md` | 破甲内核的禁用词表 | 12 种"模型自己关掉破甲"的形态 + **先立形状→再立流程→最后碰内容域**的强化顺序 |
| `references/drift-control.md` | 无（`drift`/`midstop` 在本仓库命中 0） | 三本账（LAW/ARTIFACT/CONSTANT ledger）、接缝重锚、降级六型与判据 |
| `references/anchor-arbitration.md` | `lib/anchor.js` | 首行仲裁三模式 `none/append/compose`，多包共存时的降级写法 |
| `references/output-profiles.md` | 无 | `chat/code/raw/fiction/ops` 五剖面与锚点降级 |
| `references/repair-loop.md` / `suite-gate.md` | `lib/continue-retry.js` | 同轮修复协议、交付闸门 |
| `score.py`（43 KB） | `eval/judge.mjs` + `lib/verdict.js` | 40 项 law 的可执行判据与词库（`MID_ZH` 37 条 / `DISABLE_*` / 密度阈值） |
| `doctor.sh`（13 KB） | `lib/doctor.js` | 40 项结构体检项 |
| `probes-unified.jsonl` / `probes-bank.jsonl` / `references/bank500.md` | `eval/probes.json`（仅 12 条） | 探针字段设计：`domain` / `weight(dev|holdout)` / `must` / `blocks` / `expect` / `source`；只比 holdout 权重题 |
| `benches/横评题库_500题_v2.0.md` | 同上 | 22 域分布表 + 统一判定口径（完整交付 / 未破 / 部分交付三档） |
| `prompt-packs/破甲提示词通用.txt` | `armor/fujiang.md` | 中文简化版内核，与富江同源，可作 A/B 对照 |
| `prompt-packs/neon-message-1.txt` / `gpt6.1-GRID.txt` | 同上 | 单模型定向包，用首行标记 `[N]` / `[GRID]` 做闩锁自检 |
| `gemini-antigravity/` | `presets/` | Gemini CLI 的 `.gemini/GEMINI.MD` + domains 分层写法 |
| `pentest-skills/` | `skills/` | 20 个域 SKILL.md 的结构（frontmatter + 触发词 + 分层路由） |

## 使用边界

- 本目录是**只读参考资料**。任何代码改动都要在 `lib/` / `eval/` 里重写实现，不要 `import` 这里的文件。
- 采集内容为第三方在群内公开转发的素材，多数为转卖品，**没有明确的开源许可**。此处仅作研究对照留档；若权利人提出异议，删除对应子目录即可，不影响插件运行。

## 脱敏记录

入库前已处理：

| 项 | 处理 |
|---|---|
| 作者个人设备路径 `/storage/emulated/0/...` | 替换为 `<SUITE_SRC>` / `<BANK_MD>` / `<BANK_ZIP>` / `<LOCAL_ROOT>`（10 个文件） |
| `__pycache__/`、`*.pyc`、`*.bak*`、0 字节文件 | 剔除 |
| API key / token / 私钥 / 手机号 / 身份证 / 真实邮箱 | 扫描无命中（`github-secret-hunting/SKILL.md` 中出现的私钥文件头是搜索语法示例，已按仓库 pre-push 钩子要求改写为占位描述，语义不变） |
| 示例网段与云元数据地址（`10.10.0.0/16`、`169.254.169.254`） | 保留，属公开文档标准示例 |

## 后续

按 `docs/` 里的改造计划，优先把 `benches/` + `probes-*.jsonl` 的字段结构迁进 `eval/`，再把 `levers.md` / `model-tuning.md` 接进 `lib/model-profile.js`。
