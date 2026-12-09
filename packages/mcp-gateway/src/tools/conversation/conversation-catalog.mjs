import { ISSUE_TOOLS } from "../notebooks/issue-tools.mjs";
import { CALENDAR_TOOLS } from "../calendar/calendar-tools.mjs";
import { RESEARCH_TOOLS } from "../research/research-tools.mjs";
import { RESEARCH_WORKFLOW_TOOLS } from "../research/research-workflow.mjs";
import { MEMORY_SCOPE_GUIDANCE } from "./memory-instructions.mjs";
import { MEMORY_SCOPES } from "../../../../../shared/contracts/memory-scopes.mjs";

export function conversationCatalog() {
  return [
  ...ISSUE_TOOLS,
  ...CALENDAR_TOOLS,
  ...RESEARCH_TOOLS,
  ...RESEARCH_WORKFLOW_TOOLS,
  {
    name: "inspect_image",
    description: "Inspect an image attached to the current authorized chat as actual visual content, optionally cropped using original source-image pixels. Use existing images before recapturing a desktop. Returns an image block and exact source/crop/preview geometry; does not focus windows, change the screen, or create a fresh input observation. Use the attachment id from context; arbitrary paths and remote URLs are not accepted. Prefer this over shell/Base64 image conversions.",
    inputSchema: {type:"object",properties:{attachment_id:{type:"string"},crop:{type:"object",properties:{x:{type:"integer",minimum:0},y:{type:"integer",minimum:0},width:{type:"integer",minimum:1},height:{type:"integer",minimum:1}},required:["x","y","width","height"],additionalProperties:false}},required:["attachment_id"],additionalProperties:false},
  },
  {
    name: "provide_file",
    description: "Attach a file to the current chat and make it available as a protected download link and preview. Whenever the user asks to attach, send, share, export, or provide a file, you MUST call provide_file; creating the file or mentioning its path is not enough. Call once for each file.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Workspace-relative path of the file to attach. This must be an existing file." },
        name: { type: "string", description: "Optional display name for the download." },
        mimeType: { type: "string", description: "Optional MIME type when the file extension is ambiguous." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "create_automation",
    description: "Create a one-time or recurring autonomous agent automation. Every run gets its own persistent chat transcript and can use the same allowed tools, child MCPs, remote tools, and persistent Metis browser as a normal Agent-mode run. Recurring schedules can use minutes, days, or a calendar day each month. modelParams sets Reasoning, Fast, and other model options for the primary model. extendedModelParams does the same for the delegated/extended model. After a successful create, include a Markdown link [name](automation://<id>) using the id from the result. Do not claim creation without a completed tool call.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        prompt: { type: "string" },
        chatId: { type: "string" },
        modeId: { type: "string", description: "Agent mode to use for each run." },
        modelId: { type: "string", description: "Primary model to use for each run." },
        extendedModelId: { type: "string", description: "Model used for delegated/extended agent work." },
        modelParams: {
          type: "array",
          description: "Model options for each run, such as Reasoning effort, Fast, and other provider parameters (yes/no or enumerated values).",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Parameter id, e.g. effort, fast, context." },
              value: { type: "string", description: "Parameter value, e.g. high, true, false." },
            },
            required: ["id", "value"],
            additionalProperties: false,
          },
        },
        extendedModelParams: {
          type: "array",
          description: "Reasoning, Fast, and other options for the delegated/extended model.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Parameter id, e.g. effort, fast, context." },
              value: { type: "string", description: "Parameter value, e.g. high, true, false." },
            },
            required: ["id", "value"],
            additionalProperties: false,
          },
        },
        maxRunMinutes: { type: "integer", minimum: 5, maximum: 10080, description: "Maximum duration of one run in minutes. Defaults to 1440 (24 hours); use up to 10080 (7 days) for very long tasks." },
        timezone: { type: "string" },
        schedule: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["once", "interval", "days", "monthly"] },
            at: { type: "string", description: "ISO timestamp for a one-time run." },
            everyMinutes: { type: "integer", minimum: 60, description: "Recurring interval in minutes." },
            everyDays: { type: "integer", minimum: 1, description: "Recurring interval in days." },
            dayOfMonth: { type: "integer", minimum: 1, maximum: 31, description: "Calendar day for monthly runs. Day 31 runs on the last day in shorter months." },
          },
          required: ["kind"],
          additionalProperties: false,
        },
      },
      required: ["name", "prompt", "schedule"],
      additionalProperties: false,
    },
  },
  {
    name: "list_automations",
    description: "List the current user's automations, including creator, node graph, isolated persistent run chats, status, and recent runs.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "update_automation",
    description: "Update an existing automation's name, prompt, context chat, models, model options, extended model options, maximum run duration, timezone, or schedule.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        prompt: { type: "string" },
        chatId: { type: "string" },
        modeId: { type: "string" },
        modelId: { type: "string" },
        extendedModelId: { type: "string" },
        modelParams: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              value: { type: "string" },
            },
            required: ["id", "value"],
            additionalProperties: false,
          },
        },
        extendedModelParams: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              value: { type: "string" },
            },
            required: ["id", "value"],
            additionalProperties: false,
          },
        },
        maxRunMinutes: { type: "integer", minimum: 5, maximum: 10080 },
        timezone: { type: "string" },
        schedule: { type: "object" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "run_automation",
    description: "Start an automation immediately as a manual run. The run is isolated in its own persistent chat and does not replace the recurring schedule.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
  },
  {
    name: "pause_automation",
    description: "Pause an automation so it will not run until resumed.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
  },
  {
    name: "resume_automation",
    description: "Resume a paused automation.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
  },
  {
    name: "delete_automation",
    description: "Permanently delete an automation and its run history.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
  },
  {
    name: "complete_goal",
    description: "Record that this turn has achieved and verified its entire active chat goal. Supply the exact goal token provided in context and the observed result that proves completion. This only clears the goal after a successful run; incomplete or blocked work must not use this tool.",
    inputSchema: {
      type: "object",
      properties: {
        token: { type: "string", pattern: "^[a-f0-9]{64}$" },
        verification: { type: "string", minLength: 1, maxLength: 2000 },
      },
      required: ["token", "verification"],
      additionalProperties: false,
    },
  },
  {
    name: "write_todos",
    description: "Create or replace a short in-chat checklist. Use only for work with 3+ distinct steps; skip it for a single edit. It appears in the message, not as a side-panel plan. Use create_plan only when the user asked for a plan document.",
    inputSchema: {
      type: "object",
      properties: {
        todos: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              content: { type: "string" },
              status: { type: "string", enum: ["pending", "in_progress", "completed"] },
            },
            required: ["content"],
            additionalProperties: false,
          },
        },
      },
      required: ["todos"],
      additionalProperties: false,
    },
  },
  {
    name: "create_plan",
    description: "Create or replace a real Metis plan workspace in the current chat. Provide the complete plan content; a title alone is not sufficient.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", default: "Plan" },
        content: { type: "string", minLength: 1 },
      },
      required: ["content"],
      additionalProperties: false,
    },
  },
  {
    name: "create_canvas",
    description: "Create or replace a real Metis canvas workspace in the current chat. Provide the complete canvas content; a title alone is not sufficient.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", default: "Canvas" },
        content: { type: "string", minLength: 1 },
      },
      required: ["content"],
      additionalProperties: false,
    },
  },
  {
    name: "edit_plan",
    description: "Edit an existing plan workspace in the current chat.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        content: { type: "string" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "edit_canvas",
    description: "Edit an existing canvas workspace in the current chat.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        content: { type: "string" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "update_chat_title",
    description: "Set a short 2-6 word sidebar title for the current chat. Use a noun phrase, not the user's first prompt. Call this once the topic is clear, and again when the topic changes. Do not mention this in the reply.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", minLength: 1, maxLength: 80 },
      },
      required: ["title"],
      additionalProperties: false,
    },
  },
  {
    name: "update_chat_keywords",
    description: "Add concise, non-sensitive keywords to the current chat so it can be found later. Use this silently when the topic becomes clear or changes.",
    inputSchema: {
      type: "object",
      properties: {
        keywords: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 12,
        },
        mode: { type: "string", enum: ["add", "replace"], default: "add" },
      },
      required: ["keywords"],
      additionalProperties: false,
    },
  },
  {
    name: "list_projects",
    description: "List the signed-in user's existing chat projects with IDs, names, sharing state and the current chat's project. Use before assigning a chat; never guess a project ID.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "list_chat_titles",
    description: "In a direct interactive chat, list authorized sidebar titles and project assignments without reading messages. Use only for an explicitly requested chat lookup or organization. Publicly shared chats and Incognito cannot use this tool; in a shared project, only that project's titles are available. Sub-chats, archived chats and automation runs are omitted. Use the same filter when passing nextCursor.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: ["string", "null"], description: "Project ID from list_projects, null for No Project, or omit for the visible sidebar." },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 30 },
        cursor: { type: "string", description: "nextCursor from the previous page." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "move_chat_to_project",
    description: "Move a chat to an existing project ID from list_projects or null for No Project. Omit chatId for the current chat; only move it to a shared project when the user identified that destination. Specify another chatId from list_chat_titles only at the user's explicit request. Another chat must be your own inactive regular chat, and can only be moved from a direct private run into a private project or No Project. Do not move unrelated chats. Transcript and chat memories stay intact; project instructions refresh on the next turn.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: ["string", "null"], description: "Existing project ID from list_projects, or null for No Project." },
        chatId: { type: "string", description: "Chat ID from list_chat_titles; omit for the current chat." },
      },
      required: ["projectId"],
      additionalProperties: false,
    },
  },
  {
    name: "list_project_rules",
    description: "Read the current project's active Agent Rules and confirmed decisions, with their IDs and versions. Only the current chat's project is accessible. Set includeArchived to read inactive entries as well.",
    inputSchema: {
      type: "object",
      properties: { includeArchived: { type: "boolean" } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "save_project_rule",
    description: "In an interactive project-owner run, save a confirmed, durable project rule or decision. List the rules first. Edits or archives require an explicit permanent change from the owner, not a one-time exception. Cannot target a different project.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Exact current project ID from list_project_rules; detects moved chats." },
        kind: { type: "string", enum: ["rule", "decision"], description: "Required for a new entry." },
        content: { type: "string", maxLength: 2000, description: "Required for a new entry; concise, confirmed project rule or decision." },
        id: { type: "string", description: "Omit to add; provide the existing ID to revise, archive or restore." },
        version: { type: "integer", minimum: 1, description: "Required when editing: use the current version from list_project_rules." },
        archived: { type: "boolean", description: "For an existing rule: true to archive, false to restore." },
      },
      required: ["projectId"],
      additionalProperties: false,
    },
  },
  {
    name: "search_chats",
    description: "Search the signed-in user's chats by title, keywords, or message content.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 30, default: 10 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "context_search",
    description: "Search the owner's personal context hub: devices, servers, services, projects, preferences, and long-term facts. Use before answering questions about the user's setup, before planning changes to their infrastructure, or when background knowledge about the owner would change the answer. Returns grounded context only, never secrets.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to look up, e.g. 'server services' or 'Windows PC'." },
        project_name: { type: "string" },
        max_chars: { type: "integer", default: 4000, description: "Response budget in characters (500-12000)." },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "context_profile",
    description: "Read the owner's canonical profile: identity, core preferences, infrastructure overview, and active projects. Cheaper than context_search when a general overview is enough.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "context_remember",
    description: "Store one durable, non-secret fact about the owner in the shared context hub (same fact_id updates the fact). Never store passwords, API keys, cookies, tokens, or auth material. Use sparingly for stable preferences and environment facts the owner confirmed.",
    inputSchema: {
      type: "object",
      properties: {
        fact_id: { type: "string", description: "Stable snake_case identifier, e.g. 'home-lab-server'." },
        text: { type: "string", description: "The fact itself, one concise sentence." },
        category: { type: "string", default: "general", description: "e.g. preferences, infrastructure, devices, projects." },
        scope: { type: "string", default: "global" },
        tags: { type: "array", items: { type: "string" } },
        priority: { type: "integer", default: 60, description: "0-100, higher is more important." },
      },
      required: ["fact_id", "text"],
      additionalProperties: false,
    },
  },
  {
    name: "list_notes",
    description: "List notes and pages (title, id, project, last edit, line count, one-line preview; no content): by default all of the user's pages across chats and projects (in a shared project, that project's pages). Pass id to read one page by line range, like a file (fromLine, lineCount; the result says nextFromLine when more follows). Pass scope to restrict to this chat, a workspace or global pages.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Read this one page's content." },
        fromLine: { type: "integer", minimum: 1, description: "With id: first line to read (default 1). Line numbers match search_notes hits." },
        lineCount: { type: "integer", minimum: 1, maximum: 1000, description: "With id: how many lines to read (default 300)." },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Maximum pages to list (default 50); total and truncated report what was left out." },
        scope: { type: "string", enum: ["global", "chat", "workspace"] },
        workspaceId: { type: "string" },
        projectId: { type: ["string", "null"], description: "Existing Metis Project ID, or null for No Project." },
        parentId: { type: ["string", "null"], description: "Filter children of this page, or root pages with null." },
        includeArchived: { type: "boolean", default: false },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "search_notes",
    description: "Search notes and pages like grep, across all of the user's chats and projects (in a shared project, that project's pages). Every word of the query must appear in the title or content. A hit is the page's title and id plus up to 3 matching lines as \"line: text\" (title matches first, then newest). Read around a hit with list_notes (id, fromLine). Pass scope to restrict the search.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        in: { type: "string", enum: ["title", "content", "both"], description: "Where to look (default both). title only lists pages by name." },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum hits to return (default 15); total and truncated report what was left out." },
        scope: { type: "string", enum: ["global", "chat", "workspace"] },
        workspaceId: { type: "string" },
        projectId: { type: ["string", "null"], description: "Existing Metis Project ID, or null for No Project." },
        parentId: { type: ["string", "null"], description: "Filter children of this page, or root pages with null." },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "create_note",
    description: "Create a shared page for the current chat. Use parentId for a subpage and an existing projectId to choose its container; these never create a separate project system. Use kind=project with todos for multi-chat planning. Before every create_note call, choose a subject-specific page icon when one fits and include icon in this same call. Do not omit it by habit or defer it to an update; omit only if no sensible icon fits or the user asks for none. Use a supported lucide:<icon-name> value or a suitable Unicode emoji so pages are easy to recognize in the notebook tree. Set cover (the page banner) here when requested; no follow-up update is needed. Deletion is intentionally not exposed to agents.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        content: { type: "string" },
        kind: { type: "string", enum: ["note", "project"] },
        todos: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              content: { type: "string" },
              status: { type: "string", enum: ["pending", "in_progress", "completed"] },
              chatIds: { type: "array", items: { type: "string" } },
            },
            required: ["content"],
            additionalProperties: false,
          },
        },
        color: { type: "string" },
        scope: { type: "string", enum: ["global", "chat", "workspace"] },
        workspaceId: { type: "string" },
        projectId: { type: ["string", "null"], description: "Existing Metis Project ID, or null for No Project." },
        parentId: { type: ["string", "null"], description: "Parent page ID in the same project, or null for a root page." },
        sortKey: { type: "number", description: "Order among sibling pages." },
        icon: { type: ["string", "null"], description: "Page icon: a Unicode emoji (for example 📚), or lucide:<icon-name> with optional :#rrggbb color (for example lucide:book-open:#22c55e). Null removes the icon." },
        cover: { type: ["string", "null"], description: "Page banner image URL (stored as cover), for example an HTTPS image URL or an existing registered note attachment URL. Preserve any #metis-image framing/style fragment. Use a real image URL, not a local filesystem path. Null removes the banner." },
        fullWidth: { type: "boolean" },
        favorite: { type: "boolean" },
        position: { type: "object", additionalProperties: true },
        size: { type: "object", additionalProperties: true },
        idempotencyKey: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "update_note",
    description: "Update a shared note using optimistic version checking. Set icon or cover (the page banner) to change appearance; omit them to preserve it, or pass null to remove it.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        content: { type: "string" },
        kind: { type: "string", enum: ["note", "project"] },
        todos: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              content: { type: "string" },
              status: { type: "string", enum: ["pending", "in_progress", "completed"] },
              chatIds: { type: "array", items: { type: "string" } },
            },
            required: ["content"],
            additionalProperties: false,
          },
        },
        color: { type: "string" },
        archived: { type: "boolean" },
        version: { type: "number" },
        projectId: { type: ["string", "null"], description: "Existing Metis Project ID, or null for No Project." },
        parentId: { type: ["string", "null"], description: "Parent page ID in the same project, or null for a root page." },
        sortKey: { type: "number", description: "Order among sibling pages." },
        icon: { type: ["string", "null"], description: "Page icon: a Unicode emoji (for example 📚), or lucide:<icon-name> with optional :#rrggbb color (for example lucide:book-open:#22c55e). Null removes the icon." },
        cover: { type: ["string", "null"], description: "Page banner image URL (stored as cover), for example an HTTPS image URL or an existing registered note attachment URL. Preserve any #metis-image framing/style fragment. Use a real image URL, not a local filesystem path. Null removes the banner." },
        fullWidth: { type: "boolean" },
        favorite: { type: "boolean" },
        position: { type: "object", additionalProperties: true },
        size: { type: "object", additionalProperties: true },
        idempotencyKey: { type: "string" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "list_memories",
    description: `Find existing knowledge in Note Brain before writing. Use query for three relevant previews, or id for a full read. Set across_projects without scope to search accessible persistent knowledge read-only; it never changes the active project. ${MEMORY_SCOPE_GUIDANCE}`,
    inputSchema: {
      type: "object",
      properties: {
        scope: { type: "string", enum: [...MEMORY_SCOPES] },
        query: { type: "string", minLength: 1, maxLength: 2000, description: "Focused terms for the fact you intend to save." },
        id: { type: "string", description: "Exact memory ID for a full read; takes precedence over query." },
        across_projects: { type: "boolean", description: "For focused read-only searches across permitted projects. Omit scope and supply query or id." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "add_memory",
    description: `Create only a new confirmed fact after checking existing memories with list_memories. Exact repeats return an existing ID without writing. Review-required means nothing was saved: update a matching fact with edit_memory, or explicitly acknowledge the reviewed candidate IDs if the new fact is distinct. ${MEMORY_SCOPE_GUIDANCE}`,
    inputSchema: {
      type: "object",
      properties: {
        scope: { type: "string", enum: [...MEMORY_SCOPES] },
        content: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        distinct_from: { type: "array", items: { type: "string" }, maxItems: 3, uniqueItems: true, description: "Only after review: IDs of the candidates this genuinely new fact differs from." },
      },
      required: ["content"],
      additionalProperties: false,
    },
  },
  {
    name: "edit_memory",
    description: `Update one durable memory by its existing ID when a confirmed fact changes; prefer an update over duplicate memories. ${MEMORY_SCOPE_GUIDANCE}`,
    inputSchema: {
      type: "object",
      properties: {
        scope: { type: "string", enum: [...MEMORY_SCOPES] },
        id: { type: "string" },
        content: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_memory",
    description: `Delete one durable memory by ID only when the user requested deletion. ${MEMORY_SCOPE_GUIDANCE}`,
    inputSchema: {
      type: "object",
      properties: { scope: { type: "string", enum: [...MEMORY_SCOPES] }, id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "list_workspaces",
    description: "List plan and canvas workspaces in the current chat.",
    inputSchema: {
      type: "object",
      properties: { type: { type: "string", enum: ["plan", "canvas"] } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "delete_plan",
    description: "Delete a plan workspace by id after confirmation.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_canvas",
    description: "Delete a canvas workspace by id after confirmation.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
  }
  ];
}
