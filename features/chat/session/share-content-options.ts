"use client";


export const SHARE_CONTENT_OPTIONS = [
  ["attachments", "Attachments", "Allow visitors to open shared files and images."],
  ["thinking", "Agent thinking", "Show the agent’s thinking blocks."],
  ["tools", "Agent tool calls", "Show tool calls and their details."],
  ["suggestions", "Suggested next steps", "Show suggestions below agent messages."],
  ["sources", "Sources", "Show source links included in agent messages."],
  ["workspaces", "Plans & canvas", "Share read-only plans and canvas documents."],
] as const;
