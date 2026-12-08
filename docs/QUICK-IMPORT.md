# Quick import

Open **Settings → Chats → Quick import**. Select a skill directory containing `SKILL.md`, or, as host administrator, a Claude Code `.mcp.json` or Cursor `mcp.json` configuration. Review the selection and confirm. Use **Import transcript** in the same section for chat history.

For Codex, convert its configuration locally with Python 3.11 or later:

```sh
python3 metis-setup-import.py --export-mcp-config /path/to/config.toml /path/to/new-mcp.json
```

Open the new JSON in Quick import. This conversion does not connect to Metis. It leaves out authentication settings and does not overwrite existing files. Inspect URLs, arguments, skill instructions and files for sensitive content before confirming.

- MCP connections start disabled. Metis never starts an imported process or requests an imported URL during import. Confirm that the target and its executable exist on the Metis host before enabling a connection. Add necessary credentials separately using protected connection settings.
- Skill packages are personal to the importing account, include selected supporting files and use standard match-based activation.
- Existing IDs are not replaced. The result reports saved, unchanged and failed items separately.
