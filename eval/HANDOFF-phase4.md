# 阶段 4 交接 · 页注诊断与复测

核查日期为 2026-12-29。工作目录为 `repo`。本轮保留重启前的未提交改动，没有执行 Git 提交，没有新增依赖或修改锁文件。阶段 3 的后端代码、API 契约、评测数据和既有报告均未改动。

## 续跑起点

- 已有页注问答、文档侧栏、插图、命令面板和主题样品。上一轮还写了首页、诊断流程初稿、部分 API 客户端、类型和考试日期传递。
- 初次类型检查发现首页漏取 `setMode`、复测数字题号与诊断字符串题号不兼容、错题测试数据缺两个错因字段。首页与流程尚无配套样式，错题从最近 50 条中匹配，复习详情和今日复习仍能手动标记掌握。

## 完成内容

1. 登录后默认进入「诊断」。首屏按决策文案呈现标题、副标题、三项承诺、同一课程的已就绪资料、考试日期和「生成15分钟诊断卷」。可直接上传课件，问答放在末位标签和辅助链接。未答题时首页没有掌握度或准备度分数。
2. 答题区顶部显示「诊断 → 定向复习 → 复测」。主区随作答切换到可能错因、定向任务和新题。支持单选与填空、部分覆盖提示、资料不足拒答、操作失败重试和稍后再复习。
3. 右侧页注按 `chunk_id` 合并任务页码与对应的题目引用。仅有页码时保留来源并说明缺少片段，其他题目引用单独标识。点击页码可展开服务端返回的原文。只有库中有唯一可用的同名文件时才请求 `access-url?disposition=inline`。PDF 附加页码锚点，其他文件打开原件供对照。窄屏将依据放到任务下方。
4. 错题目录、详情和今日复习使用同一套任务和复测组件，移除手动掌握与取消掌握。订正笔记不覆盖待复测或已掌握状态。普通练习与相似题仍可用，不更新掌握。复测失败可再次生成任务，成功后返回复习页会重新读取记录。
5. 页注浅色和深色 token 提升到根布局，覆盖 Quiz、Review、计划弹窗、Admin、登录和注册，保留苔绿、纸面、琥珀和细线分区。去掉工作区弹层背景模糊与测验、复习背景渐变。

## 接口核对

| 请求 | 前端行为 |
| --- | --- |
| `POST /api/quiz/diagnostic/generate` | 发送 `course_id`、`material_scope` 和 `knowledge_points`，区分未覆盖与完全拒答。 |
| `POST /api/quiz/submit` | 保留字符串题号和原契约的作答上下文，直接读取 `mistake_id`、`possible_error_cause` 和服务端判分。缺少错题 ID 时提示且允许继续，不猜测关联记录。 |
| `PATCH /api/review/mistakes/{id}` | 发送四类之一的 `error_cause_category`。若开始任务时仍有未保存的修订，先保存，失败则停在可重试的错因面板。 |
| `POST /api/review/mistakes/{id}/adaptive-task` | 不添加请求体，使用服务端返回的任务、证据及待复测题。 |
| `POST /api/review/mistakes/{id}/retest` | 仅发送数字 `question_id` 和 `student_answer`。核对题号和错题 ID，只有正确、`state=mastered`、`mastery_updated=true` 且错题状态一致时显示「复测通过 · 已掌握」。 |

## 改动清单

以下路径相对 `frontend/`，包含续接的文件。

- 入口和样式涉及 `src/app/{layout.tsx,page.tsx,globals.css,workspace.css,study.css}`。
- 首页、导航与证据涉及 `src/components/{DiagnosticHome,AdaptiveStudyFlow,EvidencePanel,QuizCard,DashboardCard,AppSidebar,Header,StudyCommands}.tsx`。
- 复习涉及 `src/components/review/{ReviewWorkbench,MistakeList,MistakeDetailPanel,DailyReviewFlow,StudyPlanDialog,WeakConceptList,ReviewSummaryBar}.tsx` 和 `review-workbench.module.css`。
- 认证与管理涉及 `src/components/auth/{AuthGate,AuthShell}.tsx` 和 `src/components/admin/AdminPage.tsx`。
- 数据访问和状态涉及 `src/lib/{api,studySession}.ts`、`src/stores/{chatStore,quizStore,adaptiveStore,clearWorkspace}.ts`、`src/types/index.ts`。
- 测试涉及 `src/__tests__/components/{AdaptiveStudyFlow,Header,QuizCard,ReviewWorkbench}.test.tsx` 和 `e2e/smoke.spec.ts`。
- 沿用了工作树已有的 `DESIGN.md`、`ChatInput.tsx`、`MessageList.tsx`、`StudyIllustration.tsx` 和 `ChatInput.test.tsx`。设计文档中描述的样品范围和旧环境限制属于前一轮，当前验证见下文。

## 验证

以下命令在 `repo/frontend` 执行，使用已有的 Node.js 24.22.1 和 npm 10.9.4。

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 25 个文件，148 项全部通过 |
| `npm run lint` | 通过，0 警告 |
| `npm run build` | Next.js 15.5.22 生产构建通过，8/8 个静态页面生成完毕 |
| 改动文件 Prettier 检查、`git diff --check -- frontend` | 均通过 |
| 生产产物检查 | 首页、登录、注册、Admin 的 HTML 及其引用的 CSS 均包含主题配置和页注 token，首页 CSS 包含诊断、证据与流程样式 |
| `./node_modules/.bin/playwright test --list` | 发现 6 项冒烟用例，仅列出，未执行 |

组件测试在 jsdom 中运行。新测试通过真实前端 API 客户端和模拟的 HTTP 响应验证五个写请求的路径、方法、字段、答错修订、保存失败、部分出题、拒答、页码与片段匹配、PDF 跳页 URL、复测失败重试、状态不一致、当前题目恢复、模式切换及考试日期传递。另有 Review 组件测试模拟 API 方法，验证错题详情、今日复习、待复测题恢复和复测后刷新汇总。

## 边界和未验证项

- 阶段 3 的诊断请求没有考试日期或时长字段。沿用续跑前的映射，将已选文件名去扩展名、限制到 100 字符并去重后作为知识点，最多 40 项。每个知识点最多一题。文件标题过宽会影响定位粒度。「15分钟」是产品预计时长，没有做计时或题量校准。考试日期在本标签页保存，供复习计划预填。
- 任务的 `evidence` 只有片段 ID、来源和位置。原文来自诊断题和复测题的 `citations[].excerpt`，服务端每段最多返回 1200 字符。没有补造相邻页，也未验证真实对象存储、PDF 阅读器跳转和 PPTX 打开行为。
- 切换应用内标签保留当前进度。待复测题保存在 `sessionStorage`，同一标签页刷新后从「复习」进入原错题，按服务端历史中待复测的题号恢复，提交后删除缓存。主动退出或会话失效会清理。完整诊断卷只保留在内存中。其他设备、关闭标签页、禁用存储或丢失任务响应时，历史缺少完整选项，无法仅凭记录恢复待复测题。界面提示回到原标签页，不重复创建任务。
- 未连接真实 FastAPI、数据库、检索和模型，本轮没有重跑后端测试或阶段 3 轨迹。后端旧错题缺少初始诊断事件时会补入默认错因，需联调核对这类记录首次修订后生成的任务。
- 预装 Chromium 启动时报缺少 Hatch WebGL 域策略。尝试将 Playwright 浏览器放到临时目录，下载因网络限制返回 `EPERM`。未完成浏览器端到端、键盘、亮暗主题和不同屏宽的目视验收。

## 下一轮建议

使用真实课程和可用浏览器，选择同一课程课件并填写日期，故意答错，修改可能原因，核对任务动作、页码和原文，再用新题先答错后答对。检查「复习」汇总、今日复习、刷新后继续待复测题，以及窄屏下的证据面板。阶段 5 演示前优先核验文件标题能否定位到足够具体的知识点。
