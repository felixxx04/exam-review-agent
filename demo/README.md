# 操作系统原理自适应复习 Demo

这是阶段 8 的自包含部署包。它保留操作系统原理样例课的诊断、定向复习和新题复测闭环，并支持每个浏览器会话临时导入自己的课程资料。

## 一句话定位

把课程资料变成考前诊断、定向复习任务和新题复测的自适应复习引擎，每个结论都能回到课件页码或来源块核验。

## 运行内容

- 首页可在操作系统原理样例课与当前会话的自有课程之间切换，也可上传自己的课件并查看文件数、块数和去空白字符数。
- 支持 PPTX、DOCX、TXT、MD，使用 Python 标准库内存解析。PDF 暂不支持，页面会说明可另存为支持格式。单文件上限 8 MiB，本次上传总量上限 12 MiB。
- 上传会话数据只留在单进程内存，不写共享状态文件。启用生成模型后，所选课件块会发送给配置的模型服务用于生成题目。浏览器会话 cookie 隔离课程、诊断和复习状态。重置只清当前会话的数据和上传课件。
- 首页标题下可直接开始预置课程诊断。自有课程可尝试基于课件块生成诊断题，每题经过引用块校验并展示来源页或块。
- 诊断数据来自 `data/diagnostic_questions.json` 的 20 道题。演示可以答完当前题后直接进入任务，完整诊断仍保留全部题目和进度。
- 故意答错后显示可能错因、正确答案、课件文件、页码和摘录。
- 定向复习任务来自 `data/adaptive_trajectories.json` 的固定样例，随后给出题干不同的新题复测。
- 复测通过后才把知识点标记为「已掌握」。失败会保留「待复习」。
- 问答入口使用预置操作系统课件做 BM25 + TF-IDF RRF 检索，先展示一句结论，再展示文件名、页码和原文，至多一段补充依据默认折叠。
- 没有足够依据时返回无依据拒答，不用相邻片段补造答案。
- Demo 按短段内的词项匹配和问题覆盖率判断依据是否充分。阶段 2 的离线检索与本版分开评测，复跑方法和局限见 [SELFTEST.md](SELFTEST.md)。
- 无生成 token 时明确告知不能生成自有课程诊断题，上传后的课件检索问答仍可使用。
- 上传和诊断生成接口有会话级频率限制，问答也有限流。API 输入会校验扩展名、文件大小、Office 压缩包与 XML 结构。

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

## 可选生成与访问码

Altare 上只把 token 放进当前 shell 环境，不写入文件：

```bash
export MODELSCOPE_TOKEN='在部署机环境中注入的 token'
export MODELSCOPE_MODEL='Qwen/Qwen3.8-27B'
python3 demo/serve.py
```

服务会把检索到的课件块作为上下文，尝试请求魔搭兼容的 Chat Completions 端点。`MODELSCOPE_ENDPOINT` 可以覆盖默认地址。没有 `MODELSCOPE_TOKEN` 时，自有课件诊断题不会伪装成已生成，页面明确提示原因；课件检索问答继续可用。配置 token 后，生成题必须回指传入的课件块，服务会校验块 ID、文件、页码范围、四个选项和答案字段。

设置访问码后，业务页面、静态资源与 `/api/*` 需要先输入访问码。`/health/live` 保持公开供 watchdog 监控，响应不包含课程或会话数据。未设置时保持公开演示，并在页脚显示当前模式。

```bash
export DEMO_ACCESS_CODE='仅用于演示的访问码'
python3 demo/serve.py
```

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
| 存储 | 进程内的 cookie 会话映射，服务重启即清除 | PostgreSQL、Redis、MinIO 和对象存储权限控制 |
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
7. 用「重置当前会话」恢复演示起点。

## 文件清单

- `serve.py`：标准库 HTTP 服务、状态机、检索和可选生成。
- `static/index.html`、`static/app.js`、`static/style.css`、`static/report.html`：单页演示界面和评测报告页。
- `data/seed_chunks.json`：操作系统原理的 15 个预置课件块。
- `data/hive_seed_chunks.json`：阶段 8 双课程评测使用的 25 个 Hive 种子块，不作为预置首页课程。
- `data/multicourse_eval_report.json`：双课程评测的逐条检索和拒答快照。
- `data/passages.json` 按来源与页码范围记录原文行号（从 1 开始，含首尾），可选的知识点编号关联 `data/knowledge_points.json` 中同页的说明。改动课件文本时需一并核对行号。
- `data/diagnostic_questions.json`：20 道诊断题。
- `data/adaptive_trajectories.json`：10 条固定自适应轨迹样例。
- `data/eval_report.md`：评测报告快照。
- `deploy.sh`、`watchdog.sh`：Altare 启动、健康检查、日志轮转和隧道重连。
- `SELFTEST.md`：会话隔离、访问码、上传与生成降级的本地自测结果。

## 安全与边界

- token 只从环境变量读取，未写入仓库文件。
- JSON API 请求体设有 1 MiB 上限。文件上传每文件最多 8 MiB、每次总计最多 12 MiB，仅用于演示，不替代生产安全边界。
- quick tunnel 是临时公共地址，请勿放入真实个人资料或生产凭证。
