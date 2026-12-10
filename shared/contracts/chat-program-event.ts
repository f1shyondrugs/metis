export type HandoffState = "queued" | "running" | "completed" | "error" | "cancelled";
export type HandoffActivity = {
  id: string;
  sender: string;
  recipient: string;
  status: HandoffState;
  task: string;
  context?: string;
  projectId?: string;
  recipientAgentId?: string;
  recipientChatId?: string;
  prompt?: string;
  result?: string;
  error?: string;
  detailsUrl?: string;
};

export type ChatProgramEvent =
  | { type: "handoff"; activity: HandoffActivity }
  | { type: "team-review"; status: string };
