# 操作系统原理自适应复习 Demo

这是阶段 7 的自包含部署包。它把操作系统原理的预置课件、诊断题和固定自适应样例放进一个零依赖 Python 标准库服务中，用于演示诊断、定向复习和新题复测闭环。

## 一句话定位

把课程资料变成考前诊断、定向复习任务和新题复测的自适应复习引擎，每个结论都能回到课件页码核验。

## 运行内容

- 首页标题下可直接开始诊断。下方预置操作系统原理课程、课件样例和可调整的考试日期。
- 诊断数据来自 `data/diagnostic_questions.json` 的 20 道题。演示可以答完当前题后直接进入任务，完整诊断仍保留全部题目和进度。
- 故意答错后显示可能错因、正确答案、课件文件、页码和摘录。
- 定向复习任务来自 `data/adaptive_trajectories.json` 的固定样例，随后给出题干不同的新题复测。
- 复测通过后才把知识点标记为「已掌握」。失败会保留「待复习」。
- 问答入口使用预置操作系统课件做 BM25 + TF-IDF RRF 检索，先展示一句结论，再展示文件名、页码和原文，至多一段补充依据默认折叠。
- 没有足够依据时返回无依据拒答，不用相邻片段补造答案。
- Demo 按短段内的词项匹配和问题覆盖率判断依据是否充分。阶段 2 的离线检索与本版分开评测，复跑方法和局限见 [SELFTEST.md](SELFTEST.md)。
- 样例状态写入 `runtime/state.json`，页面和 API 均可重置。

## 本地运行

在仓库根目录运行：

```bash
python3 demo/serve.py
```

浏览器打开 `http://127.0.0.1:8787`。端口可用环境变量覆盖：

```bash
DEMO_PORT=8788 python3 demo/serve.py
```

健康检查：

```bash
curl http://127.0.0.1:8787/health/live
```

## 可选生成

Altare 上只把 token 放进当前 shell 环境，不写入文件：

```bash
export MODELSCOPE_TOKEN='在部署机环境中注入的 token'
export MODELSCOPE_MODEL='Qwen/Qwen3.8-27B'
python3 demo/serve.py
```

服务会把检索到的页码摘录作为上下文，尝试请求魔搭兼容的 Chat Completions 端点。`MODELSCOPE_ENDPOINT` 可以覆盖默认地址。没有 `MODELSCOPE_TOKEN` 时，问答区会标明「检索摘录模式 · 未接生成模型」。结论取自课件关键句或同页知识点摘要。已配置时，单条结果按实际情况标明「生成回答」或「检索摘录」。

## Altare 部署

Altare 约束是 Debian 13、Python 3.13、4 GiB RAM、1.25 核、15 GiB 盘，不使用 Docker 或 systemd。对外端口被 SSH 占用，所以这里选择免注册的 **cloudflared quick tunnel**，由出站连接提供 `https://*.trycloudflare.com` 地址。

```bash
cd repo/demo
# 可选：先在当前 shell 注入 MODELSCOPE_TOKEN
bash deploy.sh
```

脚本会按优先级使用 `tmux` 保活，缺少 `tmux` 时用 `nohup`，并启动 `watchdog.sh`。watchdog 每 30 秒检查 `/health/live`，服务或隧道退出会重启，5 MiB 以上日志会轮转。隧道地址写入 `logs/tunnel.log`，查看方式：

```bash
grep -Eo 'https://[^ ]+trycloudflare.com' logs/tunnel.log | tail -1
tmux ls
tail -f logs/server.log
```

部署机没有 `cloudflared` 时，脚本不会假装已经公开访问，只会给出安装提示和实际命令：

```bash
cloudflared tunnel --no-autoupdate --url http://127.0.0.1:8787
```

quick tunnel 是临时地址，进程重启后 URL 可能改变。Muse 负责在 Altare 实测安装、隧道连接、URL 可访问性和重连情况。

## 与生产全栈的差异

页面和闭环表达沿用 `frontend/src/app/workspace.css` 的苔绿色、纸面、细线分区和页注侧栏视觉 token。为了让部署包自包含，Demo 将这些视觉取舍重新写入 `static/style.css`，不依赖 Next.js 构建产物、Node.js 或前端依赖。

| 能力 | 本 Demo | 生产实现 |
|---|---|---|
| 服务 | Python 标准库单进程 `ThreadingHTTPServer` | Next.js + FastAPI |
| 检索 | 15 个 OS JSON 课件块，BM25 + TF-IDF RRF | PostgreSQL/pgvector 持久化 Dense + FTS + RRF + 重排 |
| 存储 | `runtime/state.json`，可重置样例状态 | PostgreSQL、Redis、MinIO 和对象存储权限控制 |
| 生成 | 可选魔搭 `Qwen/Qwen3.8-27B`，无 token 时检索摘录降级 | 生产模型服务和完整 Agent 业务层 |
| 课件 | 已打包种子摘录，不提供真实文件阅读器 | 私有 MinIO 文件、解析任务和页码链接 |
| 并发与运维 | tmux/nohup、watchdog、quick tunnel | 容器化、正式进程和公网入口由生产环境负责 |

这个包是演示和部署验证，不代表生产全栈的容量、隔离、可用性或模型质量。

## HR 三分钟路径

1. 打开预置课程和考试日期，点击「开始诊断」。
2. 第一题选择 `A. 无名管道`，展示答错、可能错因和右侧页码证据。
3. 点击「进入定向复习」，展示学习目标、编号步骤、完成标准和右侧课件依据。
4. 点击「开始新题复测」，选择 `B. 有名管道`，展示掌握状态变化和后续间隔复习提示。
5. 点击「查看评测报告」，只讲报告中的真实样本量、指标和误拒风险。
6. 问答输入“有名管道适合什么关系的进程？”查看引用。再输入“量子纠缠的 Bell 不等式是什么？”查看无依据拒答。
7. 用「重置样例」恢复演示起点。

## 文件清单

- `serve.py`：标准库 HTTP 服务、状态机、检索和可选生成。
- `static/index.html`、`static/app.js`、`static/style.css`、`static/report.html`：单页演示界面和评测报告页。
- `data/seed_chunks.json`：阶段 2 冻结样例中的 15 个 OS 课件块。
- `data/passages.json` 按来源与页码范围记录原文行号（从 1 开始，含首尾），可选的知识点编号关联 `data/knowledge_points.json` 中同页的说明。改动课件文本时需一并核对行号。
- `data/diagnostic_questions.json`：20 道诊断题。
- `data/adaptive_trajectories.json`：10 条固定自适应轨迹样例。
- `data/eval_report.md`：评测报告快照。
- `deploy.sh`、`watchdog.sh`：Altare 启动、健康检查、日志轮转和隧道重连。
- `SELFTEST.md`：本地全流程自测结果。

## 安全与边界

- token 只从环境变量读取，未写入仓库文件。
- 服务对 API 请求体设有 1 MiB 上限，仅用于演示，不替代生产安全边界。
- quick tunnel 是临时公共地址，请勿放入真实个人资料或生产凭证。
