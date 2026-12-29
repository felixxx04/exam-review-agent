# 阶段8交接

日期：2026-12-29

## 完成内容

- Demo 首页可以切换预置操作系统样例课和当前 cookie 会话的自有课程。支持 PPTX、DOCX、TXT、MD，使用标准库在内存抽取文字、切块并显示文件数、块数和去空白字符数。PDF 会提示不支持及可用替代格式。
- 上传有单文件 8 MiB、单次 12 MiB、每次 20 文件的上限，验证扩展名、UTF-8 文本、Office ZIP/XML 结构和压缩限制。上传文本不会写入磁盘。
- 自有课程问答使用会话内课件块检索并附来源页或块。无模型时诊断生成返回明确提示，检索问答仍可用。有模型时，生成题必须回指实际输入块并通过字段校验。生成题的标准答案只保留服务端，答题后才返回结果。
- 服务状态改为随机 cookie session id 对应的进程内存映射。会话闲置 12 小时后清理，重置只删除自己的状态和上传块。
- `DEMO_ACCESS_CODE` 设置后页面、资源与 API 受保护，访问码通过后发签名 cookie。未设置时为公开演示，页脚显示模式。健康检查 `/health/live` 保持可公开访问。
- 上传每会话 5 次/分钟、诊断生成 4 次/分钟、问答 60 次/分钟。JSON API 保留 1 MiB 请求限制。
- 新增 25 块 Hive 课件与 40 条双课程评测样本，包含 25 条单依据、5 条多依据、5 条 hard negative、5 条明确跨课程拒答。更新 `eval/REPORT.md`、`demo/data/eval_report.md` 和 Demo 报告 API 使用的 `demo/data/multicourse_eval_report.json`。

## 关键文件

- Demo 服务与页面：`demo/serve.py`、`demo/static/index.html`、`demo/static/app.js`、`demo/static/style.css`。
- 标准库和 UI 测试：`demo/tests/test_demo.py`、`demo/tests/test_ui.cjs`。
- 种子与报告：`demo/data/hive_seed_chunks.json`、`demo/data/multicourse_eval_report.json`、`demo/data/eval_report.md`。
- 评测数据与脚本：`eval/multicourse_eval.json`、`eval/run_multicourse_eval.py`、`eval/REPORT.md`、`eval/README.md`。
- 本地自测记录：`demo/SELFTEST.md`。

## 验证结果

- `python3 -B demo/tests/test_demo.py -v`：15 项通过。
- `node demo/tests/test_ui.cjs`：输出 `PHASE8_DOM_FLOW_OK`，包括上传样例、覆盖范围、mock 生成诊断题、核对来源、答题与上传课件问答。
- `python3 -B eval/run_multicourse_eval.py --output demo/data/multicourse_eval_report.json`：Recall@5 30/30，MRR@5 0.7889，页码命中 30/30；无依据拒答 7/10，可答误拒 3/30，跨课程拒答 4/5，难负例拒答 3/5。未加课程过滤的 top1 错课程 4/40，按课程过滤后为 0/40。
- `python3 -B eval/run_eval.py`：原 OS 样本 Recall@5 32/32、MRR@5 0.9219、无依据拒答 7/8、可答误拒 6。
- `python3 -B demo/tests/check_retrieval.py`：接口引用覆盖 31/32，`RETR-27` 仍缺第二页引用。
- 服务 Python 语法、Node 脚本语法、部署 shell 语法和 `git diff --check` 通过。

## 边界与遗留

- 当前没有 `MODELSCOPE_TOKEN`，真实生成模型答案正确性未测，也没有人工抽查生成答案。诊断题生成成功路径在测试中用 mock 验证，不代表真实模型质量。
- 双课程拒答阈值 10.263794 是在同一组 10 条无依据样本中选出的。三个难负例和一个跨课程问题漏拒，三条可答问题误拒。结果不证明泛化可靠性。
- Playwright Chromium 可执行文件缺失，viewport 脚本无法启动。当前只完成 DOM/UI 检查，没有浏览器像素截图或外部部署验收。
- 未提交 git，等待 Muse 验收后提交。

## 复跑命令

```bash
python3 -B demo/tests/test_demo.py -v
node demo/tests/test_ui.cjs
python3 -B eval/run_eval.py
python3 -B eval/run_multicourse_eval.py --output demo/data/multicourse_eval_report.json
python3 -B demo/tests/check_retrieval.py
```
