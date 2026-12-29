# 阶段6交接：按真实截存评审清单改造 Demo

核查日期：2026-12-29

## 改动清单

- 修复进入定向复习后回首页的状态同步 bug。`POST /api/review/task` 现在返回 `{ state }`，前端统一从响应状态渲染，不再把状态误设为 `undefined`。
- 新增 `POST /api/review/start-retest`，开始新题复测时写回服务状态。刷新或重新读取状态仍停留在 `retest` 阶段。
- 首页 Hero 仅在首页显示。诊断、归因、定向任务和复测阶段只保留品牌栏、`01/03 识别薄弱点`、`02/03 修复`、`03/03 验证` 进度和当前内容。
- 证据卡改为来源文件名、页码或页码范围置顶，展示最多四行关键句、淡绿关键词高亮，并将完整课件文本放进“展开课件原文”。页码范围继续按范围显示，没有生成精确页码。
- 定向任务卡拆成学习目标、编号执行步骤、完成标准。任务卡不再重复整段课件摘录，证据统一放在侧栏。
- 复测通过页突出大号“已掌握”和状态变化说明，保留间隔复习语境，没有使用绝对掌握宣传。
- 诊断阶段隐藏辅助问答入口，其他阶段保留为次级工具。
- 清理 `DEPLOYABLE DEMO`、`15 个种子块`、`Demo 链接占位` 等界面开发者文案，页脚简化为一行诚实说明。
- 评测报告增加“可答样本误拒 6 条”风险提示和更醒目的样本边界，降低报告遮罩不透明度，保持表格和注释的技术报告结构。
- 更新 `demo/README.md`、`demo/SELFTEST.md`，记录阶段6路径与限制。

## 文件清单

- `demo/serve.py`
- `demo/static/app.js`
- `demo/static/index.html`
- `demo/static/style.css`
- `demo/static/report.html`
- `demo/README.md`
- `demo/SELFTEST.md`

## P0 bug 根因

`/api/review/task` 原来直接返回 `update_state(mutate)` 产生的状态对象。前端点击“进入定向复习”时却读取 `(await post(...)).state`，结果得到 `undefined`。随后 `render()` 读取空状态并走默认分支，于是主面板回到首页。修复方式是让接口统一返回 `{ state }`，前端也统一使用 `stateFrom()` 读取接口响应。

“开始新题复测”原来只执行 `state.phase = 'retest'`，没有写入服务状态。页面刷新后服务仍然认为当前阶段是 `task`。新增持久化路由后，按钮和失败重试都经过服务状态机。

## 验证结果

- `python3 -m py_compile demo/serve.py` 通过。
- `node --check demo/static/app.js` 通过。
- `bash -n demo/deploy.sh demo/watchdog.sh` 通过。
- 服务层直接全流程通过：诊断答错、可能错因、定向任务、不跳首页、进入复测、复测通过并更新掌握、问答引用、无依据拒答、重置。输出 `PHASE6_DIRECT_FLOW_OK`。
- 阶段6自测确认任务返回学习目标、步骤和完成标准，证据同时包含短摘录与完整原文，报告风险提示包含“可答样本误拒 6 条”。

## 未验证项

- 当前执行环境禁止监听本机 TCP 端口，因此没有完成真实浏览器 socket 端到端验收。
- Altare 上的公开 HTTPS、cloudflared quick tunnel 和隧道重连需要在部署环境复测。
- 未配置 `MODELSCOPE_TOKEN`，问答验证的是检索摘录降级路径，没有验证在线生成模型输出。
- 本轮没有修改生产前端或后端业务代码，也没有提交 git。
