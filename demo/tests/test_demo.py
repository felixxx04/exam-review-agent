"""Standard-library regression tests. Keep all writes and model calls local."""
import io
import json
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

DEMO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DEMO))
with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, DEMO_STATE_FILE=str(Path(tmp) / "state.json")):
    import serve

SAMPLES = json.loads((DEMO.parent / "eval" / "retrieval_eval.json").read_text(encoding="utf-8"))


class DemoTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.enterContext(patch.object(serve, "STATE_PATH", Path(tmp.name) / "state.json"))
        self.enterContext(patch.dict(os.environ, MODELSCOPE_TOKEN=""))
        self.request("/reset")

    def request(self, path, **payload):
        status, data = serve.handle_api("POST", "/api" + path, payload)
        self.assertEqual(status, 200, data)
        return data

    def test_all_correct(self):
        state = self.request("/diagnostic/start")
        for question in serve.QUESTIONS:
            self.assertEqual(state["current_question"], question)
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
            self.assertEqual(serve.load_state()["phase"], "retest")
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
                    # Verify even non-contiguous code snippets in source order.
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


if __name__ == "__main__":
    unittest.main()
