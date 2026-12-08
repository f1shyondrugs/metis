#!/usr/bin/env python3
"""Opt-in Metis first-setup text import. Python 3.9+; no packages required."""
import argparse
from datetime import datetime
import getpass
import json
import os
from pathlib import Path
import re
import stat
import sys
import unicodedata
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import warnings

MAX_FILE = 8 * 1024 * 1024
MAX_BATCH = 4 * 1024 * 1024
MAX_CHATS = 16


def local_sources():
    home = Path.home()
    codex = Path(os.environ.get("CODEX_HOME") or home / ".codex").expanduser()
    claude = Path(os.environ.get("CLAUDE_CONFIG_DIR") or home / ".claude").expanduser()
    return {
        "Codex": ((codex / "sessions", codex / "archived_sessions"), "rollout-"),
        "Claude Code": ((claude / "projects",), ""),
    }


def discover(roots, prefix):
    found = []
    visited = 0
    for root in roots:
        if not root.is_dir():
            continue
        root = root.resolve()
        for folder, dirs, names in os.walk(root, followlinks=False):
            folder = Path(folder)
            if not folder.resolve().is_relative_to(root):
                dirs[:] = []
                continue
            dirs[:] = sorted(d for d in dirs if not d.startswith(".") and
                             d not in ("subagents", "tool-results", "tool-results-cache") and
                             not (folder / d).is_symlink()) if len(folder.relative_to(root).parts) < 4 else []
            visited += len(names) + 1
            if visited > 10000:
                break
            for name in names:
                if name.startswith(prefix) and not name.startswith((".", "agent-")) and name.endswith(".jsonl"):
                    path = folder / name
                    try:
                        info = path.lstat()
                        if stat.S_ISREG(info.st_mode) and info.st_size <= MAX_FILE:
                            found.append((info.st_mtime, path, root))
                    except OSError:
                        continue
    return sorted(found, reverse=True)[:50]


def safe_text(value):
    return "".join(ch for ch in value if unicodedata.category(ch) not in ("Cc", "Cf", "Cs"))


def read_history(path, root, limit):
    if path.is_symlink() or not path.resolve().is_relative_to(root):
        raise ValueError("Selected file is no longer in the provider’s history directory.")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(path, flags), "rb") as source:
        if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):
            raise ValueError("Selected file is not a regular file.")
        return source.read(limit)


def text_messages(provider, raw):
    if provider == "Cursor CLI":
        yield from cursor_text_messages(raw)
        return
    records = 0
    for line in raw.decode("utf-8-sig").split("\n"):
        if not line.strip():
            continue
        record = json.loads(line)
        if not isinstance(record, dict):
            raise ValueError("Invalid history record.")
        records += 1
        kind = record.get("type")
        if provider == "Codex":
            if records == 1:
                if kind != "session_meta" or not isinstance(record.get("payload"), dict):
                    raise ValueError("Not a Codex session.")
                continue
            if kind == "session_meta":
                raise ValueError("More than one Codex session in a single file.")
            payload = record.get("payload")
            if kind != "event_msg" or not isinstance(payload, dict):
                continue
            message_type = payload.get("type")
            role = "user" if message_type == "user_message" else "assistant" if message_type == "agent_message" else None
            text = payload.get("message")
        elif provider == "Claude Code":
            if kind not in ("user", "assistant") or record.get("isSidechain") or record.get("isMeta") or record.get("isCompactSummary"):
                continue
            message = record.get("message")
            if not isinstance(message, dict) or message.get("role") != kind:
                continue
            role, text = kind, message.get("content")
            if isinstance(text, list):
                text = "\n".join(block["text"] for block in text if isinstance(block, dict)
                                 and block.get("type") == "text" and isinstance(block.get("text"), str))
        else:
            raise ValueError("Unsupported provider.")
        if role and isinstance(text, str) and text.strip():
            yield role, text.replace("\r\n", "\n").replace("\r", "\n")


def cursor_text_messages(raw):
    # Same text-only contract as Metis' browser importer. Never import the
    # aggregate result, tool contents, login metadata or partial streaming chunks.
    lines = raw.decode("utf-8-sig").rstrip().split("\n")
    if len(raw) > MAX_BATCH or not 4 <= len(lines) <= 10000:
        raise ValueError("Invalid or oversized Cursor CLI export.")
    session = None
    messages = []
    for index, line in enumerate(lines):
        record = json.loads(line)
        if not isinstance(record, dict):
            raise ValueError("Invalid Cursor CLI event.")
        sid = record.get("session_id")
        if (not isinstance(sid, str) or not re.fullmatch(r"[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}", sid)
                or (session is not None and session != sid)):
            raise ValueError("Mixed or missing Cursor CLI conversation identity.")
        session = sid
        kind, subtype = record.get("type"), record.get("subtype")
        if index == 0:
            if kind != "system" or subtype != "init":
                raise ValueError("Expected a complete Cursor CLI export.")
            continue
        if index == len(lines) - 1:
            if kind != "result" or subtype != "success" or record.get("is_error") is not False or not isinstance(record.get("result"), str):
                raise ValueError("Cursor CLI export did not end successfully.")
            continue
        if kind == "tool_call" and subtype in ("started", "completed"):
            continue
        message = record.get("message")
        if (kind != ("assistant" if messages else "user") or not isinstance(message, dict) or message.get("role") != kind
                or not isinstance(message.get("content"), list)
                or (kind == "assistant" and ("timestamp_ms" in record or "model_call_id" in record))):
            raise ValueError("Cursor CLI output must use stream-json without partial output.")
        text = []
        for block in message["content"]:
            if not isinstance(block, dict) or not isinstance(block.get("type"), str):
                raise ValueError("Invalid Cursor CLI message block.")
            if block["type"] == "text":
                value = block.get("text")
                if not isinstance(value, str):
                    raise ValueError("Invalid Cursor CLI text.")
                if value.strip():
                    text.append(value)
        if not text or len(messages) >= 500:
            raise ValueError("Invalid or oversized Cursor CLI conversation.")
        messages.append((kind, "\n\n".join(text)))
    if len(messages) < 2:
        raise ValueError("Cursor CLI export has no complete text conversation.")
    yield from messages


def short_title(text):
    return safe_text(" ".join(text.split()))[:58].strip()


def local_label(provider, path, root):
    limit = 192 * 1024
    try:
        sample = read_history(path, root, limit)
        if len(sample) == limit:
            sample = sample.rpartition(b"\n")[0]
        return next((short_title(text) for role, text in text_messages(provider, sample)
                     if role == "user"), "") or safe_text(path.name)
    except (OSError, ValueError):
        return safe_text(path.name)


def transcript(provider, path, root):
    raw = read_history(path, root, MAX_FILE + 1)
    if len(raw) > MAX_FILE:
        raise ValueError("Selected file exceeds the local size limit.")
    messages = []
    size = 0
    for role, text in text_messages(provider, raw):
        count = len(text.encode("utf-8"))
        size += count
        if count > 32768 or size > 512 * 1024 or len(messages) >= 500:
            raise ValueError("Conversation exceeds the text limit; no partial chat was used.")
        messages.append({"role": role, "text": text})
    if not messages:
        raise ValueError("No supported conversation text was found.")
    first = next((message["text"] for message in messages if message["role"] == "user"), messages[0]["text"])
    title = short_title(first) or "Imported conversation"
    return {"format": "metis-chat-text-v1", "title": title, "messages": messages}


def select(prompt, count, limit):
    value = input(prompt).strip()
    if not value:
        return []
    chosen = list(dict.fromkeys(int(item) - 1 for item in value.split(",")))
    if len(chosen) > limit or any(index < 0 or index >= count for index in chosen):
        raise ValueError(f"Choose up to {limit} of the displayed numbers.")
    return chosen


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def endpoint(value):
    if any(ord(ch) < 33 or ord(ch) > 126 for ch in value):
        raise ValueError("Enter the HTTPS address shown in Metis setup.")
    url = urlsplit(value)
    if (url.scheme != "https" or not url.hostname or url.username is not None or url.password is not None
            or url.path not in ("", "/") or url.query or url.fragment or "\\" in url.netloc):
        raise ValueError("Enter the HTTPS origin shown in Metis setup, without a path.")
    return f"https://{url.netloc}/api/setup/chat-import"


def upload(url, body, code):
    request = Request(url, data=body, method="POST",
                      headers={"Content-Type": "application/json", "Authorization": "Bearer " + code})
    with build_opener(NoRedirect()).open(request, timeout=30) as reply:
        if reply.status != 201:
            raise ValueError(f"Unexpected response (HTTP {reply.status}). Check Metis before retrying.")
        result = json.loads(reply.read(8192))
        if not isinstance(result, dict) or not isinstance(result.get("chatIds"), list):
            raise ValueError("Unrecognized response. Check Metis before retrying.")
        return len(result["chatIds"])


def export_mcp_config(source, destination):
    try:
        import tomllib
    except ModuleNotFoundError:
        import tomli as tomllib  # Optional for this conversion on Python 3.10.
    with source.open("rb") as file:
        raw = file.read(3_000_001)
    if len(raw) > 3_000_000:
        raise ValueError("Selected configuration is too large.")
    original = tomllib.loads(raw.decode("utf-8")).get("mcp_servers")
    if not isinstance(original, dict):
        raise ValueError("No Codex MCP servers found.")
    servers = {}
    for name, config in original.items():
        if not isinstance(config, dict):
            continue
        if isinstance(config.get("url"), str):
            target = urlsplit(config["url"])
            if target.scheme == "https" and target.hostname and not (target.username or target.password or target.query or target.fragment):
                servers[name] = {"url": config["url"]}
        elif isinstance(config.get("command"), str):
            arguments = config.get("args", [])
            if isinstance(arguments, list) and all(isinstance(value, str) for value in arguments):
                servers[name] = {"command": config["command"], "args": arguments}
    if not servers:
        raise ValueError("No supported Codex MCP servers found.")
    data = json.dumps({"mcpServers": servers}, ensure_ascii=False, indent=2).encode("utf-8")
    with os.fdopen(os.open(destination, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as file:
        file.write(data + b"\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    command = parser.add_mutually_exclusive_group(required=True)
    command.add_argument("--url", help="HTTPS address from Metis setup")
    command.add_argument("--export-mcp-config", nargs=2, type=Path, metavar=("CODEX_TOML", "NEW_JSON"),
                         help="Project Codex MCP configuration into a local file for Quick import; no upload")
    parser.add_argument("--cursor-export-dir", type=Path, help="Directory with explicitly exported Cursor CLI stream-json files")
    args = parser.parse_args()
    if args.export_mcp_config:
        try:
            export_mcp_config(*args.export_mcp_config)
            print("Local JSON created. Review it for secrets before opening Quick import.")
            return 0
        except (ImportError, OSError, ValueError, UnicodeError):
            print("Could not export. Use Python 3.11+, a valid Codex config and a new output file.", file=sys.stderr)
            return 1
    if not sys.stdin.isatty():
        parser.exit(2, "Run this command in an interactive terminal.\n")
    try:
        url = endpoint(args.url)
        sources = local_sources()
        if args.cursor_export_dir is not None:
            directory = args.cursor_export_dir.expanduser()
            if directory.is_symlink() or not directory.is_dir():
                raise ValueError("Choose an existing directory of exported Cursor CLI conversations.")
            sources["Cursor CLI"] = ((directory,), "")
        providers = [(provider, choices) for provider, (roots, prefix) in sources.items()
                     if (choices := discover(roots, prefix))]
        if not providers:
            print("No supported chat histories were found. For Cursor CLI exports use --cursor-export-dir.")
            return 0
        for index, (provider, choices) in enumerate(providers, 1):
            print(f"{index}. {provider} ({len(choices)} recent local files)")
        picks = select("Choose providers (comma-separated, or Enter to cancel): ", len(providers), len(providers))
        chats = []
        for pick in picks:
            provider, choices = providers[pick]
            print(f"\n{provider}:")
            for index, (modified, path, root) in enumerate(choices, 1):
                date = datetime.fromtimestamp(modified).strftime("%Y-%m-%d")
                print(f"{index:>2}. {date}  {local_label(provider, path, root)}")
            for index in select("Choose conversation numbers (or Enter to skip): ", len(choices), MAX_CHATS - len(chats)):
                _, path, root = choices[index]
                chats.append(transcript(provider, path, root))
            if len(chats) == MAX_CHATS:
                break
        if not chats:
            return 0
        for chat in chats:
            print(f"  {chat['title']} ({len(chat['messages'])} text messages)")
        body = json.dumps({"chats": chats}, ensure_ascii=False).encode("utf-8")
        if len(body) > MAX_BATCH:
            raise ValueError("Selected chats exceed 4 MiB. Select fewer and try again.")
        print(f"\nSend {len(chats)} private text-only chats to {urlsplit(url).netloc}?")
        if input("Type yes to continue: ").strip().lower() != "yes":
            return 0
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            code = getpass.getpass("One-time setup code (hidden): ").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{43}", code):
            raise ValueError("Invalid setup code format.")
        count = upload(url, body, code)
        print(f"{count} chats imported. You can now finish setup.")
        return 0
    except HTTPError as error:
        print(f"Import rejected (HTTP {error.code}). Check setup and the one-time code; no redirect was followed.", file=sys.stderr)
    except URLError:
        print("Could not confirm upload. Check the HTTPS address and whether Metis already imported the chats.", file=sys.stderr)
    except (OSError, ValueError, UnicodeError, EOFError, KeyboardInterrupt, getpass.GetPassWarning):
        # Never echo arbitrary provider JSON, upload content, hidden code or an untrusted server response.
        print("Import did not complete. Check the address, selected history files and limits (16 chats / 4 MiB), then check Metis before retrying.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
