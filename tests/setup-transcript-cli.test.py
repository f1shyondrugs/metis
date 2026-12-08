from importlib.util import find_spec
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

    def test_cursor_uses_complete_same_session_text_and_never_uses_tool_or_result_blocks(self):
        session = "c6b62c6f-7ead-4fd6-9922-e952131177ff"
        def event(**record):
            return {"session_id": session, **record}
        def message(role, text):
            return event(type=role, message={"role": role, "content": [{"type": "text", "text": text}]})
        events = [
            event(type="system", subtype="init", cwd="/discard-me"),
            message("user", "Synthetic question"),
            event(type="tool_call", subtype="completed", output="discard-me"),
            message("assistant", "Synthetic answer"),
            event(type="result", subtype="success", is_error=False, result="discard-me"),
        ]
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            file = self.write(root / "cursor.jsonl", events)
            saved = cli["transcript"]("Cursor CLI", file, root)
            self.assertEqual(saved["messages"], [
                {"role":"user","text":"Synthetic question"}, {"role":"assistant","text":"Synthetic answer"},
            ])
            self.assertNotIn("discard-me", json.dumps(saved))
            for invalid in [events[:-1], [*events[:3], {**events[3], "model_call_id":"partial"}, events[-1]],
                            [*events[:-1], {**events[-1], "session_id":"10e11780-df2f-45dc-a1ff-4540af32e9c0"}]]:
                with self.assertRaises(ValueError):
                    cli["transcript"]("Cursor CLI", self.write(file, invalid), root)

    @unittest.skipUnless(find_spec("tomllib") or find_spec("tomli"), "requires a TOML parser")
    def test_codex_config_conversion_is_local_and_excludes_auth_settings(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source, out = root / "config.toml", root / "mcp.json"
            source.write_text("""
secret = "discard-me"
[mcp_servers.docs]
url = "https://docs.example.invalid/mcp"
bearer_token_env_var = "discard-me"
[mcp_servers.docs.http_headers]
Authorization = "discard-me"
[mcp_servers.local]
command = "node"
args = ["./mcp.js"]
[mcp_servers.local.env]
KEY = "discard-me"
[mcp_servers.skip]
url = "https://docs.example.invalid/mcp?token=discard-me"
""", encoding="utf-8")
            cli["export_mcp_config"](source, out)
            self.assertEqual(json.loads(out.read_text()), {"mcpServers": {
                "docs": {"url": "https://docs.example.invalid/mcp"},
                "local": {"command": "node", "args": ["./mcp.js"]},
            }})
            with self.assertRaises(FileExistsError):
                cli["export_mcp_config"](source, out)

    def test_sender_accepts_only_explicit_https_origin_no_redirect(self):
        self.assertEqual(cli["endpoint"]("https://metis.example.com"), "https://metis.example.com/api/setup/chat-import")
        for value in ("http://metis.example.com", "https://u@metis.example.com", "https://metis.example.com#x",
                      "https://metis.example.com/?x=1", "https://metis.example.com/elsewhere", " https://metis.example.com"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                cli["endpoint"](value)
        self.assertIsNone(cli["NoRedirect"]().redirect_request(None, None, 307, "Redirect", {}, "https://other.example"))


if __name__ == "__main__":
    unittest.main()
