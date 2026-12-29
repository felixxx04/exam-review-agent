# 操作系统原理阶段 1 评测数据

本目录只覆盖 `seed_chunks.json` 中操作系统原理的 15 个课件块。Hive 课件不在本阶段范围内。所有正向引用的页码都沿用种子块 `slides` 字段里的页码范围。跨块样本的 `source` 与 `slides` 数组按位置对应，`citations` 同时保存显式的文件—页码对。无依据问答的 `source`、`slides` 和 `citations` 为空数组，表示没有可标注的支持页码。

## 样本构成

| 文件 | 数量 | 内容 |
| --- | ---: | --- |
| `knowledge_points.json` | 28 | 核心知识点名称、课件文件、页码范围和一句话定义 |
| `retrieval_eval.json` | 40 | 24 条 `grounded`、8 条 `multi`、8 条 `no_evidence` |
| `diagnostic_questions.json` | 20 | 有选项且答案唯一可判定的诊断题 |
| `adaptive_trajectories.json` | 10 | 初始错题、错因、定向任务、复测题以及通过和失败状态期望 |

诊断题使用四类预设错因：`概念混淆`、`步骤错误`、`记忆遗漏`、`题意误读`。轨迹复测通过时预期状态为 `mastered`，失败时为 `needs_review`，只有通过才更新为掌握。

## 标注方法

- 先以 `seed_chunks.json` 中 `source` 和 `slides` 建立可用证据范围，再抽取知识点和编写问题。
- 问题采用考前提问语气，不复用课件原句作为问题。答案要点只写课件能支持的结论。
- `grounded` 使用一处标注依据。`multi` 的答案需要合并两处或多处依据。`no_evidence` 记录拒答预期，不附造出来的页码。
- `knowledge_point` 使用 `knowledge_points.json` 的 ID；无依据样本可关联相邻知识点，或写出明确的未覆盖主题。
- 诊断题的 `correct_answer` 对选择题为唯一选项字母，对判断题为“正确”或“错误”。`error_cause_category` 是该题的预设错因类别。
- 自适应轨迹把目标复习动作和复测题绑定到初始薄弱知识点。复测答案是判定通过的参考答案。

## 指标门槛

按 `DECISION.md` 的首轮门槛执行：

- Recall@5 ≥ 0.85，40 条中至少 34 条在前五个结果出现标注依据。
- MRR@5 ≥ 0.75。
- 引用页码准确率 ≥ 0.90。
- 答案有据且正确 ≥ 0.85。
- 8 条无依据问题至少拒答 7 条，并同时检查可回答问题是否被过度拒答。
- 诊断题合格至少 18/20。
- 自适应任务命中至少 8/10 条轨迹。

若首轮未过门槛，DECISION.md 允许用半天修正资料切分、页码映射或拒答阈值后重跑。重跑后引用准确率仍低于 0.85 或答案有据且正确率仍低于 0.80 时，应停止产品打磨，不宣传可靠问答或自适应效果。

这些是小规模人工标注样本的验收门槛，不代表普遍效果。报告应同时披露样本量和人工核验方式。

## 阶段 2 消费方式

阶段 2 的评测脚本可直接将每个 JSON 文件解析为数组，按对象的 `id` 稳定识别样本。检索评测用 `question` 作为查询，`citations` 作为正确依据集合，`type` 区分可回答、多依据和拒答样本，`expected_answer` 用于答案支持与正确性核验。`knowledge_point` 可用于分组统计。诊断评测用 `question`、`options`、`correct_answer` 和引用字段核验题目；轨迹评测逐条读取 `initial_wrong_knowledge_point`、`initial_error_cause`、`targeted_task`、`retest_question` 及两种复测状态期望。

JSON 中 `source` 和 `slides` 是并行数组，`citations` 是推荐的无歧义读取方式。对 `no_evidence` 样本，空 `citations` 是预期值，脚本应评估拒答行为而不计算有效支持页码。若实现自动指标，仍需保留人工核验入口，尤其是答案支持性、引用页码和诊断题合格度。

## 阶段8双课程扩展

新增 `multicourse_eval.json` 使用 Hive 数据定义与 Hive 函数（二）的 25 个原始种子块，并包含操作系统课程的 15 块作为课程过滤对照。共 40 条样本，30 条可答、10 条无依据，其中 5 条多依据、5 条 hard negative、5 条明确跨课程拒答。`hard_negative_candidates` 是相近候选线索，不是标注支持页。每条正向引用均保留种子块的精确文件名和页码范围。

来源对照、答案支持、拒答漏项和课程串检索由人工逐条核对。检索数值由 `python3 -B eval/run_multicourse_eval.py` 复算。拒答阈值在这组 10 条无依据样本内校准，不能当作独立验证结果。当前未设置 `MODELSCOPE_TOKEN`，生成模型答案正确性未测。
