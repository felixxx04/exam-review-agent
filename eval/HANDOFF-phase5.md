# 阶段 5 交接 · 可部署 Demo 打包与演示准备

核查日期：2026-12-29。未提交 Git，未修改现有业务代码。README 是本轮唯一修改的仓库级说明文件。

## 已完成

- 在 `demo/` 建立自包含零依赖部署包。
- `serve.py` 提供单进程 Python 标准库页面服务和 API，包含诊断、答错错因、页码证据、定向任务、新题复测、掌握状态、报告、检索问答、无依据拒答和重置。
- `data/` 打包 20 道诊断题、10 条固定自适应轨迹、28 个知识点、评测报告快照和 15 个操作系统种子课件块。
- `static/` 复用页注视觉语言。样式 token 参考 `frontend/src/app/workspace.css`，为了自包含重新写入 `demo/static/style.css`，没有依赖 Next.js 构建产物。
- `static/report.html` 提供独立评测报告页，主页面也保留报告弹窗入口。
- 没有 `MODELSCOPE_TOKEN` 时问答明确降级为 BM25 + TF-IDF RRF 检索摘录。设置 token 后尝试魔搭 `Qwen/Qwen3.8-27B`，接口失败仍退回摘录。
- 检索增加 Demo 专用 BM25 分数底线，过滤“数据库索引如何优化”这类仅偶然 bigram 重叠的无依据问题。该阈值没有冒充阶段 2 的校准结果。
- `deploy.sh` 和 `watchdog.sh` 使用 tmux/nohup 保活、日志轮转、健康检查和 cloudflared quick tunnel 重连说明。
- 根 `README.md` 增加一句话定位、Mermaid 架构图、指标表、Demo 链接占位、测试分类、本地运行和 AI 工具痕迹清单。痕迹只列未删，删除需 Felix 批准。

## 验证

- `python3 -m py_compile demo/serve.py` 通过。
- `node --check demo/static/app.js` 通过。
- `bash -n demo/deploy.sh demo/watchdog.sh` 通过。
- 直接路由集成自测通过：诊断答错 → 任务 → 复测通过 → 掌握状态、问答引用、无依据拒答、重置。
- 20 道题全量正确提交通过，状态索引达到 20。
- 结果记录在 `demo/SELFTEST.md`。

## 已知边界

- 当前执行环境禁止监听本机 TCP 端口，实际启动 `ThreadingHTTPServer` 收到 `PermissionError: [Errno 1] Operation not permitted`。因此没有把浏览器端到端和真实 HTTP socket 验收写成已通过。
- `cloudflared` 是否预装、Altare 出站隧道 URL、HTTPS 可访问性和重连需要 Muse 在部署机实测。
- Demo 使用固定样例状态机和 JSON 文件，不代表生产 PostgreSQL、Redis、MinIO、向量模型、并发能力或模型质量。
- 阶段 2 报告存在 6 条可答误拒，答案有据且正确和诊断题人工合格率未在阶段 2 重新测量。页面按报告原文保留风险。

## Muse 下一步

1. 在 Altare 安装或确认 `python3`、`tmux`、`curl`、`cloudflared`。
2. 在当前 shell 注入 `MODELSCOPE_TOKEN`，不得写入文件。
3. 运行 `cd repo/demo && bash deploy.sh`，检查 `/health/live`。
4. 从 `logs/tunnel.log` 取得 `https://*.trycloudflare.com` 地址，在外部网络访问并走完 `demo/README.md` 的 HR 三分钟路径。
5. 断开 tunnel 或服务进程，确认 `watchdog.sh` 在 30 秒周期内重连并轮转日志。
6. 把实测 Demo URL 写回根 `README.md` 的占位符，并在 `handoffs/HANDOFF.md` 追加验收日志。
