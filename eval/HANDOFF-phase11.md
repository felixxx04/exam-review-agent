# Phase 11 视觉交接

## 方向与色板

将 Demo 调整为安静书房气质，使用暖矿物纸色、深炭墨与单一赭红强调色。配色写入 `AGENTS.md`，主要 token 为：

- 背景 `#f2efe8`
- 内容表面 `#faf8f3`
- 正文墨色 `#24211e`
- 次级正文 `#45403a`
- 辅助文字 `#6a635b`
- 强调色 `#713c2a`

强调色用于主操作、链接、焦点、当前阶段与证据强调。原有成功、风险等状态色归并到中性色面，避免形成第二个强调色。

## 参考借鉴

- Readwise Reader：借鉴长文阅读的安静底色、证据与摘录靠近正文呈现、来源信息作为次级阅读层，以及通过宽松留白形成段落和证据区域的边界。没有复刻其布局。
- Linear：借鉴稳定的间距刻度、紧凑而清晰的操作控件，以及有纪律的标题、正文、辅助信息字阶。流程不再依赖数字圆标。

## 实施范围

- 更新 `demo/static/style.css` 配色与证据栏呈现，减弱多层卡片感，保留现有 DOM、API、状态选择器与动效。
- 更新 `AGENTS.md` 的全局视觉规范。
- 首页、问答、复习任务、证据、报告页仍共用同一套样式体系。
- 未更改 `app.js`、HTML 交互结构或服务端 API。

## 验证

通过：

- `python3 -B -m unittest discover -s demo/tests -p 'test_*.py' -v`，15 项通过。
- `node demo/tests/test_ui.cjs`，输出 `PHASE8_DOM_FLOW_OK`。
- `python3 -B demo/tests/check_retrieval.py`，Recall@5 32/32，MRR@5 1.0000，无依据正确拒答 8/8，可答误拒 0/32，首引命中 32/32。

无法完成真实浏览器视口验收：`node demo/tests/check_viewports.cjs` 因 Playwright Chromium 可执行文件不存在而失败。本轮未能目视确认 1440/390/320，也未补装浏览器。检索回归仍有 RETR-27 引用覆盖缺页，与 phase 10 记录一致。

未提交 git。
