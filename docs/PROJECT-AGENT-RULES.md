# Project Agent Rules

Every Project Hub has an **Agent Rules** tile, separate from **Instructions** and **Memories**. A **Rule** is a standing constraint for work in the project. A **Decision** records an established choice, such as “Metis must stay compatible with Linux.”

The project owner can add, edit, archive, and restore entries. Accepted project members can read them. Archived entries remain visible in the hub but are not injected into prompts. No account-wide rules, project instructions, or memories are migrated or changed.

Metis loads the current project's active rules for each eligible turn, including new chats and team-agent chats. If a request conflicts with an entry, the agent should cite that entry before acting. An explicit one-time exception leaves it in place. A confirmed permanent change updates or archives it. Examples, temporary assignments and guesses are not saved as decisions.

The canonical MCP tools are `list_project_rules` and `save_project_rule`. They are bound to the active chat and run lease. Writes require the owning account, a direct interactive run, and the usual mode and runtime permissions. A write specifies the current project ID and edits also carry the current entry version, so a project move or concurrent edit cannot silently update the wrong state. Incognito runs cannot access the feature.

Active entries are capped at 100 and 20,000 characters in total. Individual entries are capped at 2,000 characters. Up to 500 entries may be stored per project, including archived entries.
