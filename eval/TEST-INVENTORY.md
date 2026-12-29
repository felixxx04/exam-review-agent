# 阶段2测试分类清单

核查日期为 2026-12-29。分类只统计实际存在的测试文件和测试函数，不使用 `DECISION.md` 中的 536 作为先验数字。

## 后端

后端目录中有 51 个 `test_*.py` 文件。环境没有安装 pytest，执行

```text
cd backend && python3 -m pytest --collect-only -q
```

结果为 `No module named pytest`，系统中也没有 `pytest` 可执行文件。因此本轮使用 Python 标准库 `ast` 对 51 个文件做静态收集，统计名称以 `test_` 开头的同步或异步测试函数。结果为 **536 个测试函数**。这不是 pytest 参数化展开后的 case 数，8 个文件包含 `pytest.mark.parametrize`，实际安装 pytest 后的收集数量可能更高。

按每个测试的主要断言主题归入一个类别，避免重复计数。文件级归类如下。

| 类别 | 文件数 | 测试函数数 | 归类范围示例 |
| --- | ---: | ---: | --- |
| 检索 | 8 | 78 | `test_retrieval_service.py`、`test_retrieval_persistence.py`、`test_retrieval_review_contracts.py`、`test_rag_agent.py`、检索 benchmark、`integration/test_postgres_retrieval.py` |
| 评分 | 5 | 62 | `test_quiz.py`、`test_review.py`、`test_review_extended.py`、`test_quiz_agent.py`、`test_tracker_agent.py` |
| 权限 | 13 | 95 | auth、admin、tenant/RLS、course scope、account deletion、私有对象访问 |
| 注入边界 | 2 | 26 | `test_middleware.py` 的注入模式和限流边界、上传包路径穿越/符号链接/压缩炸弹边界 |
| Schema校验 | 8 | 83 | 数据库模型、迁移、配置/健康检查、解析元数据、LLM smoke contract |
| 其他 | 15 | 192 | 会话、聊天流、材料任务、对象存储实现细节、编排和兼容性等 |
| **合计** | **51** | **536** |  |

## 前端单测

运行命令为 `cd frontend && npm test`。Vitest 实际结果为 **24 个文件通过，136 个测试通过**。

前端单测按同一套主类别规则统计。Playwright 的 `frontend/e2e/smoke.spec.ts` 是端到端测试，不计入下面的 Vitest 单测总数。

| 类别 | 文件数 | 测试数 | 归类范围示例 |
| --- | ---: | ---: | --- |
| 检索 | 2 | 4 | `useChatStream.test.tsx`、`conversationMessages.test.ts` |
| 评分 | 6 | 49 | `QuizCard`、`ReviewWorkbench`、`StudyPlanDialog`、评分和 quiz store |
| 权限 | 4 | 28 | `AdminPage`、`AuthGate`、`AuthPages`、`authApi` |
| 注入边界 | 1 | 4 | `ChatInput.test.tsx` |
| Schema校验 | 4 | 9 | `nextConfig`、材料 scope/status、`useMaterials` |
| 其他 | 7 | 42 | 侧栏、Header、消息列表、chat store、样式 |
| **合计** | **24** | **136** |  |

## 汇总与限制

- 后端静态测试函数数为 536，前端实际运行单测数为 136，按这两个可核查口径合计为 672。
- 后端没有 pytest，因此未声称 536 是参数化展开后的最终收集数，也没有把无法执行的后端测试标为通过。
- 本轮没有运行 Playwright、后端集成服务或外部数据库。分类清单用于阶段2真实盘点，不替代完整 CI 收集结果。
