"""Standard-library regression tests. Keep files and model calls in memory/local."""
import io
import json
import os
import re
import secrets
import sys
import unittest
import zipfile
from email.message import Message
from pathlib import Path
from unittest.mock import Mock
from unittest.mock import patch

DEMO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DEMO))
with patch.dict(os.environ, MODELSCOPE_TOKEN=""):
    import serve

SAMPLES = json.loads((DEMO.parent / "eval" / "retrieval_eval.json").read_text(encoding="utf-8"))


class DemoTest(unittest.TestCase):
    def setUp(self):
        self.session_id = "test-" + secrets.token_urlsafe(18)
        serve.SESSION_LOCAL.session_id = self.session_id
        serve.reset_session(self.session_id)
        self.enterContext(patch.dict(os.environ, MODELSCOPE_TOKEN="", DEMO_ACCESS_CODE=""))

    def request(self, path, **payload):
        serve.SESSION_LOCAL.session_id = self.session_id
        status, data = serve.handle_api("POST", "/api" + path, payload)
        self.assertEqual(status, 200, data)
        return data

    def test_all_correct(self):
        state = self.request("/diagnostic/start")
        for question in serve.QUESTIONS:
            self.assertEqual(state["current_question"], serve.public_question(question))
            state = self.request("/diagnostic/answer", question_id=question["id"], answer=question["correct_answer"])["state"]
        self.assertEqual(state["phase"], "diagnostic_complete")
        self.assertEqual(len(state["answers"]), 20)
        self.assertFalse(state["mastery"])

    def test_retest_and_reset(self):
        for index, answer in [(0, "B"), (1, "B"), (3, "一直占用 CPU。")]:
            self.request("/diagnostic/start")
            for q in serve.QUESTIONS[:index]:
                self.request("/diagnostic/answer", question_id=q["id"], answer=q["correct_answer"])
            q = serve.QUESTIONS[index]
            wrong = self.request("/diagnostic/answer", question_id=q["id"], answer="A")
            self.assertFalse(wrong["correct"])
            self.assertTrue(wrong["mistake"]["evidence"]["full_text"])
            task = self.request("/review/task")["state"]
            self.assertEqual(task["phase"], "task")
            self.assertTrue(task["task"]["steps"])
            self.assertNotEqual(task["retest"]["question"], q["question"])
            self.request("/review/start-retest")
            self.assertEqual(serve.load_state(self.session_id)["phase"], "retest")
            fail = self.request("/review/retest", answer="A")["state"]
            self.assertEqual(fail["phase"], "retest_failed")
            self.assertFalse(fail["mastery"])
            self.request("/review/start-retest")
            success = self.request("/review/retest", answer=answer)["state"]
            self.assertEqual(success["mastery"][q["knowledge_point"]]["status"], "已掌握")
            reset = self.request("/reset")["state"]
            self.assertEqual(reset["phase"], "home")
            self.assertFalse(reset["history"] or reset["mastery"] or reset["answers"])

    def test_questions(self):
        key_phrases = {
            "RETR-06": "不同机器", "RETR-11": "-lpthread", "RETR-13": "munmap",
            "RETR-19": "地址空间", "RETR-21": "clone", "RETR-26": "信号量", "RETR-18": "页面失效次数",
        }
        for row in SAMPLES:
            with self.subTest(question=row["id"]):
                result = self.request("/ask", question=row["question"])
                if row["type"] == "no_evidence":
                    self.assertTrue(result["refused"])
                    self.assertEqual(result["citations"], [])
                    continue
                self.assertEqual(result["mode"], "retrieval_only")
                self.assertRegex(result["answer"], r"^[^。！？\n]{2,100}。$")
                self.assertIn(key_phrases.get(row["id"], ""), result["answer"])
                citations = result["citations"]
                self.assertLessEqual(len(citations), 2)
                self.assertIn({k: citations[0][k] for k in ("source", "slides")}, row["citations"])
                for item in citations:
                    text = next(c["text"] for c in serve.CHUNKS
                                if (c["source"], c["slides"]) == (item["source"], item["slides"]))
                    self.assertTrue(0 < len(item["excerpt"]) <= 200)
                    rest = " ".join(text.split())
                    for part in re.split("…", " ".join(item["excerpt"].split())):
                        if part.strip():
                            self.assertIn(part.strip(), rest)
                            rest = rest.split(part.strip(), 1)[1]

    def test_modes(self):
        question = "有名管道适合什么关系的进程？"
        with patch.object(serve.urllib.request, "urlopen") as model:
            plain = self.request("/ask", question=question)
            self.assertEqual(plain["notice"], "检索摘录模式 · 未接生成模型")
            self.assertEqual(plain["answer"], "有名管道允许无亲缘关系的进程通信。")
            model.assert_not_called()
            with patch.dict(os.environ, MODELSCOPE_TOKEN="test-only"):
                for unsupported in (
                    "量子纠缠的 Bell 不等式是什么？", "数据库索引如何优化？",
                    "有名管道与量子纠缠的区别是什么？", "有名管道可以跨机器通信吗？",
                    "信号量怎么解决哲学家就餐问题？", "共享内存如何实现零拷贝？",
                    "Kubernetes 共享内存的最大容量是多少？",
                ):
                    self.assertTrue(self.request("/ask", question=unsupported)["refused"])
                model.assert_not_called()

                def response(sentence):
                    data = {"choices": [{"message": {"content": sentence}}]}
                    return io.BytesIO(json.dumps(data).encode())

                model.side_effect = [
                    response("有名管道允许无亲缘关系的进程通信。"), TimeoutError(),
                    io.BytesIO(b'{"choices":[]}'), response("有名管道最多支持 1024 个进程。"),
                    response("资料不足"),
                ]
                generated = self.request("/ask", question=question)
                self.assertIn("生成回答", generated["notice"])
                self.assertEqual(generated["citations"], plain["citations"])
                for _ in range(3):
                    result = self.request("/ask", question=question)
                    self.assertEqual(result["mode"], "retrieval_fallback")
                    self.assertIn("检索摘录", result["notice"])
                    self.assertEqual(result["answer"], plain["answer"])
                self.assertTrue(self.request("/ask", question=question)["refused"])

    def test_upload_coverage_retrieval_and_pdf_notice(self):
        text = "Hive 静态分区需要在导入数据时指定分区值。\n动态分区由 Hive 根据查询结果生成目录。\n"
        status, result = serve.accept_uploads(self.session_id, [("建模笔记.md", text.encode())])
        self.assertEqual(status, 200, result)
        self.assertEqual(result["course"]["file_count"], 1)
        self.assertEqual(result["course"]["chunk_count"], 1)
        self.assertGreater(result["course"]["word_count"], 10)
        serve.SESSION_LOCAL.session_id = self.session_id
        self.assertEqual(serve.handle_api("POST", "/api/diagnostic/start", {})[0], 409)
        answer = serve.handle_api("POST", "/api/ask", {"question": "Hive 静态分区如何指定？"})[1]
        self.assertFalse(answer["refused"])
        self.assertIn("建模笔记.md", answer["citations"][0]["source"])
        self.assertIn("行 1", answer["citations"][0]["slides"])
        status, pdf = serve.accept_uploads(self.session_id, [("讲义.pdf", b"%PDF sample")])
        self.assertEqual(status, 400)
        self.assertIn("PDF", pdf["error"])
        self.assertIn("PPTX、DOCX、TXT 或 MD", pdf["error"])

    def test_multipart_upload_handler(self):
        boundary = "phase8-test-boundary"
        body = (
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"notes.txt\"\r\n"
            "Content-Type: text/plain; charset=utf-8\r\n\r\n"
            "事实表保存可度量事件，维度表描述分析角度。\r\n"
            f"--{boundary}--\r\n"
        ).encode("utf-8")
        handler = object.__new__(serve.DemoHandler)
        handler.headers = Message()
        handler.headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
        handler.headers["Content-Length"] = str(len(body))
        handler.headers["Cookie"] = f"demo_session={self.session_id}"
        handler.path = "/api/course/upload"
        handler.rfile = io.BytesIO(body)
        handler._send = Mock()
        handler.do_POST()
        status, raw, _content_type = handler._send.call_args.args
        self.assertEqual(status, 200)
        result = json.loads(raw.decode("utf-8"))
        self.assertEqual(result["course"]["files"], ["notes.txt"])
        self.assertIn("维度表", serve.SESSION_CHUNKS[self.session_id][0]["text"])

    def test_access_code_page_and_api_gate(self):
        handler = object.__new__(serve.DemoHandler)
        handler.headers = Message()
        handler._send = Mock()
        with patch.dict(os.environ, DEMO_ACCESS_CODE="phase8-code"):
            handler._deny_if_locked("/")
            status, body, _ = handler._send.call_args.args
            self.assertEqual(status, 200)
            self.assertIn("输入访问码", body.decode("utf-8"))
            handler._send.reset_mock()
            handler._deny_if_locked("/api/state")
            status, body, _ = handler._send.call_args.args
            self.assertEqual(status, 401)
            self.assertIn("访问码", body.decode("utf-8"))
            signature = serve.hmac.new(serve.ACCESS_SIGNING_KEY, b"phase8-code", serve.hashlib.sha256).hexdigest()
            handler.headers["Cookie"] = f"demo_access={signature}"
            self.assertTrue(handler._is_authorized())
            access_handler = object.__new__(serve.DemoHandler)
            access_handler.headers = Message()
            access_body = json.dumps({"code": "phase8-code"}).encode()
            access_handler.headers["Content-Length"] = str(len(access_body))
            access_handler.rfile = io.BytesIO(access_body)
            access_handler.path = "/api/access"
            access_handler._send = Mock()
            access_handler.do_POST()
            self.assertEqual(access_handler._send.call_args.args[0], 200)
            access_signature = access_handler.auth_cookie.split("=", 1)[1].split(";", 1)[0]
            access_handler.headers["Cookie"] = f"demo_access={access_signature}"
            self.assertTrue(access_handler._is_authorized())
        handler.headers = Message()
        with patch.dict(os.environ, DEMO_ACCESS_CODE=""):
            self.assertTrue(handler._is_authorized())

    def test_generated_question_rate_limit(self):
        status, _ = serve.accept_uploads(self.session_id, [("course.txt", "分区表使用 partitioned by 声明分区字段。".encode())])
        self.assertEqual(status, 200)
        response = {"questions": [{
            "question": "怎样声明分区字段？", "options": ["A. partitioned by", "B. order by", "C. group by", "D. where"],
            "correct_answer": "A", "knowledge_point": "分区", "chunk_id": "upload-01-001", "source": "course.txt", "slides": "行 1",
        }]}
        with patch.dict(os.environ, MODELSCOPE_TOKEN="test-only"), patch.object(serve, "model_chat", return_value=json.dumps(response)):
            for _ in range(4):
                self.assertEqual(serve.generate_custom_diagnostic(self.session_id)[0], 200)
            status, result = serve.generate_custom_diagnostic(self.session_id)
        self.assertEqual(status, 429)
        self.assertIn("生成请求太频繁", result["error"])

    def test_office_xml_extraction(self):
        pptx = io.BytesIO()
        with zipfile.ZipFile(pptx, "w") as archive:
            archive.writestr("ppt/presentation.xml", "<presentation />")
            archive.writestr("ppt/slides/slide1.xml", '<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>窗口函数</a:t></a:r></a:p></p:sld>')
            archive.writestr("ppt/slides/slide2.xml", '<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>按支付渠道分区计算</a:t></a:r></a:p></p:sld>')
        segments = serve.extract_document("函数.pptx", pptx.getvalue())
        self.assertEqual(segments, [("第 1 页", "窗口函数"), ("第 2 页", "按支付渠道分区计算")])

        docx = io.BytesIO()
        with zipfile.ZipFile(docx, "w") as archive:
            archive.writestr("word/document.xml", '<w:document xmlns:w="w"><w:body><w:p><w:r><w:t>数据建模</w:t></w:r></w:p><w:p><w:r><w:t>事实表与维度表</w:t></w:r></w:p></w:body></w:document>')
        self.assertEqual(serve.extract_document("模型.docx", docx.getvalue()), [("段落 1", "数据建模"), ("段落 2", "事实表与维度表")])

    def test_session_isolation_and_reset_scope(self):
        other = "other-" + secrets.token_urlsafe(18)
        serve.SESSION_LOCAL.session_id = self.session_id
        self.request("/diagnostic/start")
        status, _ = serve.accept_uploads(self.session_id, [("mine.txt", "私有分区键".encode())])
        self.assertEqual(status, 200)
        sample = self.request("/course/select", mode="sample")["state"]
        self.assertEqual(sample["course_mode"], "sample")
        custom = self.request("/course/select", mode="custom")["state"]
        self.assertEqual(custom["course_mode"], "custom")
        serve.SESSION_LOCAL.session_id = other
        serve.reset_session(other)
        other_state = serve.handle_api("GET", "/api/state", None)[1]
        self.assertEqual(other_state["course_mode"], "sample")
        self.assertEqual(other_state["phase"], "home")
        self.assertIsNone(other_state["custom_course"])
        serve.SESSION_LOCAL.session_id = self.session_id
        self.request("/reset")
        own = serve.handle_api("GET", "/api/state", None)[1]
        self.assertEqual(own["course_mode"], "sample")
        self.assertEqual(own["phase"], "home")
        self.assertNotIn(self.session_id, serve.SESSION_CHUNKS)
        self.assertIn(other, serve.SESSION_STATES)

    def test_custom_diagnostic_generation_gate_and_validated_answer(self):
        status, _ = serve.accept_uploads(self.session_id, [("课件.txt", "Hive 分区表通过 partitioned by 指定字段。".encode())])
        self.assertEqual(status, 200)
        status, data = serve.generate_custom_diagnostic(self.session_id)
        self.assertEqual(status, 503)
        self.assertIn("问答检索仍可使用", data["error"])
        generated = {
            "questions": [{
                "question": "Hive 使用哪个子句声明分区字段？",
                "options": ["A. partitioned by", "B. group by", "C. order by", "D. lateral view"],
                "correct_answer": "A", "knowledge_point": "Hive 分区表", "chunk_id": "upload-01-001",
                "source": "课件.txt", "slides": "行 1",
            }]
        }
        with patch.dict(os.environ, MODELSCOPE_TOKEN="test-only"), patch.object(serve, "model_chat", return_value=json.dumps(generated, ensure_ascii=False)):
            status, result = serve.generate_custom_diagnostic(self.session_id)
        self.assertEqual(status, 200, result)
        question = result["questions"][0]
        self.assertNotIn("correct_answer", question)
        self.assertEqual(question["source"], "课件.txt")
        self.assertEqual(question["slides"], "行 1")
        serve.SESSION_LOCAL.session_id = self.session_id
        public_state = serve.handle_api("GET", "/api/state", None)[1]
        self.assertNotIn("correct_answer", public_state["custom_questions"][0])
        questions = serve.handle_api("GET", "/api/diagnostic/questions", None)[1]
        self.assertNotIn("correct_answer", questions["questions"][0])
        self.assertEqual(self.request("/diagnostic/custom-answer", question_id=question["id"], answer="A")["correct"], True)

    def test_session_cookie_id(self):
        handler = object.__new__(serve.DemoHandler)
        handler.headers = Message()
        handler.headers["Cookie"] = "demo_session=abcdefghijklmnopqrstuvwx12345678"
        first = handler._session()
        self.assertEqual(first, "abcdefghijklmnopqrstuvwx12345678")
        handler.headers.replace_header("Cookie", "demo_session=zyxwvutsrqponmlkjihgfedcba987654")
        self.assertNotEqual(handler._session(), first)

    def test_report_shows_phase8_snapshot(self):
        report = serve.report_payload()
        values = {item["name"]: item["value"] for item in report["metrics"]}
        self.assertEqual(values["双课程 Recall@5"], "30/30 = 1.0000")
        self.assertEqual(values["双课程 MRR@5"], "0.7889")
        self.assertEqual(values["跨课程拒答"], "4/5")
        self.assertEqual(values["双课程答案有据且正确"], "未测")

    def test_upload_and_generation_rate_limits(self):
        self.assertTrue(serve.rate_limit(self.session_id, "unit", 1))
        self.assertFalse(serve.rate_limit(self.session_id, "unit", 1))
        for _ in range(5):
            self.assertEqual(serve.accept_uploads(self.session_id, [("a.txt", b"content")])[0], 200)
        self.assertEqual(serve.accept_uploads(self.session_id, [("a.txt", b"content")])[0], 429)

    def test_upload_size_and_type_limits(self):
        status, result = serve.accept_uploads(self.session_id, [("large.txt", b"x" * (serve.MAX_UPLOAD_FILE_BYTES + 1))])
        self.assertEqual(status, 413)
        self.assertIn("8 MiB", result["error"])
        files = [(f"part-{number}.txt", b"x" * (6 * 1024 * 1024 + 1)) for number in range(2)]
        status, result = serve.accept_uploads(self.session_id, files)
        self.assertEqual(status, 413)
        self.assertIn("12 MiB", result["error"])
        status, result = serve.accept_uploads(self.session_id, [("script.py", b"print(1)")])
        self.assertEqual(status, 400)
        self.assertIn("不支持", result["error"])


if __name__ == "__main__":
    unittest.main()
