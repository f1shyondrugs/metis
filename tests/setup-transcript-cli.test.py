import json
from pathlib import Path
import runpy
import tempfile
import unittest

cli = runpy.run_path(str(Path(__file__).resolve().parents[1] / "public" / "metis-setup-import.py"))


class SetupImportTest(unittest.TestCase):
    def write(self, file, records):
        file.write_text("\n".join(map(json.dumps, records)), encoding="utf-8")
        return file

    def test_codex_main_text_only_and_discovery_excludes_other_stores(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            history = root / "sessions"
            history.mkdir()
            file = self.write(history / "rollout-fixture.jsonl", [
                {"type": "session_meta", "payload": {"cwd": "/private/path", "secret": "discard-me"}},
                {"type": "event_msg", "payload": {"type": "user_message", "message": "Question"}},
                {"type": "response_item", "payload": {"type": "function_call_output", "output": "discard-me"}},
                {"type": "event_msg", "payload": {"type": "agent_message", "message": "Antwort"}},
            ])
            self.write(root / "auth.jsonl", [{"secret": "discard-me"}])
            children = history / "subagents"
            children.mkdir()
            self.write(children / "rollout-child.jsonl", [{"secret": "discard-me"}])
            self.assertEqual([entry[1] for entry in cli["discover"]((history,), "rollout-")], [file])
            result = cli["transcript"]("Codex", file, history)
            self.assertEqual(result["title"], "Question")
            self.assertEqual(result["messages"], [{"role": "user", "text": "Question"}, {"role": "assistant", "text": "Antwort"}])
            self.assertNotIn("discard-me", json.dumps(result))

    def test_claude_text_blocks_never_include_tool_or_sidechain_data(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            file = self.write(root / "session.jsonl", [
                {"type": "user", "message": {"role": "user", "content": "Question"}},
                {"type": "assistant", "message": {"role": "assistant", "content": [
                    {"type": "thinking", "thinking": "discard-me"}, {"type": "text", "text": "Answer"},
                    {"type": "tool_use", "input": "discard-me"},
                ]}},
                {"type": "user", "message": {"role": "user", "content": [
                    {"type": "tool_result", "content": "discard-me"},
                ]}},
                {"type": "assistant", "isSidechain": True, "message": {"role": "assistant", "content": "discard-me"}},
                {"type": "user", "isCompactSummary": True, "message": {"role": "user", "content": "discard-me"}},
            ])
            result = cli["transcript"]("Claude Code", file, root)
            self.assertEqual(result["messages"], [{"role": "user", "text": "Question"}, {"role": "assistant", "text": "Answer"}])
            self.assertNotIn("discard-me", json.dumps(result))

    def test_sender_accepts_only_explicit_https_origin_no_redirect(self):
        self.assertEqual(cli["endpoint"]("https://metis.example.com"), "https://metis.example.com/api/setup/chat-import")
        for value in ("http://metis.example.com", "https://u@metis.example.com", "https://metis.example.com#x",
                      "https://metis.example.com/?x=1", "https://metis.example.com/elsewhere", " https://metis.example.com"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                cli["endpoint"](value)
        self.assertIsNone(cli["NoRedirect"]().redirect_request(None, None, 307, "Redirect", {}, "https://other.example"))


if __name__ == "__main__":
    unittest.main()
