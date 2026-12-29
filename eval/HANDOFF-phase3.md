# 阶段3交接

核查日期为 2026-12-29。本阶段按 `DECISION.md` 的单 Agent 约束实现 Quiz/Review/Tracker 闭环，没有新增 Agent、知识图谱、LMS 或数据库迁移。

## 实现内容

1. **诊断卷。** 新增 `POST /api/quiz/diagnostic/generate`。
   输入知识点清单后逐个复用现有 `QuizAgent`、`RetrievalService` 和配置中的 `QuizGenerator`。
   题目只在 chunk 引用可核验且有页码/幻灯片号时保存。支持部分覆盖，未覆盖知识点单独返回。
2. **诊断判分和错因。** 诊断题存于 `QuizSession` / `Question`，答案存于 `AnswerRecord`。
   `POST /api/quiz/submit` 对已持久化题目使用服务端正确答案。错误写入既有错题仓库，
   限定四种错因，分类标注「可能原因」，并提供 `PATCH /api/review/mistakes/{id}` 的错因修订字段。
3. **定向任务和复测。** `POST /api/review/mistakes/{id}/adaptive-task` 以错题知识点在当前课程重新检索，
   按错因给复习动作，要求真实 chunk、来源、页码/幻灯片号。它生成的复测题必须引用检索结果，
   且题干与原题不同。任务与题目关联写入 `MistakeRecord.review_history`。
4. **状态更新。** `POST /api/review/mistakes/{id}/retest` 只接受当前待复测题。
   通过后记 `mastered` 并更新现有 `ConceptMastery`，未通过记 `needs_review` / `needs_requiz`，
   不写入掌握分数。状态 helper 拒绝缺少“新题且答对”条件的 mastered 转移。
   普通错题 PATCH 不能手工置为掌握，已掌握错题也不再进入 Tracker 薄弱点聚合。
5. **轨迹评测。** 新增 `eval/run_adaptive_trajectories.py`，依赖本地 `../seed_chunks.json`。
   10/10 条轨迹的知识点、文件和页码映射通过。通过状态和失败状态迁移各 10/10。

诊断、答案、错因和复测记录复用既有 Quiz/Review 表与 `MistakeRecord.review_history`。
掌握更新复用 `Concept` / `ConceptMastery`。没有增加数据库迁移。

## 拒答门槛

- 沿用既有生产 `RetrievalService` 的 reranker `quality_threshold=0.3`。
  诊断和复测使用 strict evidence 模式，不在 `material_scope` 请求时关闭质量门。
- 接受生成题前验证引用 chunk ID 来自本次结果，且材料属于当前用户/课程并有位置元数据。缺依据时返回未覆盖或明确拒答，不创建诊断题/复测题、不更新掌握状态。
- 阶段2的 `top1_bm25_score < 10.660333` 仅为小样本离线模拟，出现 6 条可答误拒。本阶段没有把该阈值当生产门槛。0.3 也是现有分数门槛，尚未跨课程校准。
- 已引用页码不等于答案蕴含性已经人工审核。本阶段没有测答案有据且正确率。

## 验证

- `python3 eval/run_adaptive_trajectories.py` 验证任务映射 10/10，
  通过状态 10/10，失败状态 10/10。
- 轨迹脚本使用 JSON 中固定的任务文字/复测题和 `../seed_chunks.json` 页码元数据。
  它不调用生产检索、模型或数据库。后端共享状态 helper 实际执行迁移。
  结果是 mock/种子验证，不代表真实模型出题成功率。
- `python3 -m compileall -q backend/app backend/tests eval/run_adaptive_trajectories.py` 通过。
- 前端 `npm run typecheck` 通过。
- 前端 `npm test` 为 24 文件、136 项通过。
- 后端新测试未执行。当前环境没有 pytest、FastAPI、SQLAlchemy，运行 pytest 命令得到
  `No module named pytest`。新测试文件已经加入，须在具备后端依赖的环境实跑。

## 本轮文件清单

- `backend/app/agents/quiz_agent.py`
- `backend/app/agents/tracker_agent.py`
- `backend/app/api/quiz.py`
- `backend/app/api/review.py`
- `backend/app/schemas/quiz.py`
- `backend/app/schemas/review.py`
- `backend/app/services/adaptive_state.py`
- `backend/app/specialists/quiz_generator.py`
- `backend/tests/test_adaptive_review.py`
- `backend/tests/test_adaptive_state.py`
- `backend/tests/test_api/test_review.py`
- `backend/tests/test_quiz_agent.py`
- `backend/tests/test_tracker_agent.py`
- `eval/REPORT.md`
- `eval/run_adaptive_trajectories.py`
- `eval/HANDOFF-phase3.md`

未修改或提交前端工作区内已有的其它改动。没有执行 git commit。

## 遗留事项

- Review 页面还没有连接 `adaptive-task` 和 `/retest` API。已有“标记已掌握”动作会收到后端 409，避免绕过复测。界面接入应放在后续页注/工作台阶段。
- 错因 LLM 不可用时采用 `fallback` 可能原因并允许修订，不能当作确定诊断。
- 后端测试在完整依赖环境补跑，尤其验证 SQLite ORM 路由集成、服务端判分和 RLS/租户隔离。
- 之后评估模型答案支持性时保留人工复核格式，不把检索命中率或引用存在当作答案正确率。
