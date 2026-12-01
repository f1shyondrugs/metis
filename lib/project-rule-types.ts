export const PROJECT_RULE_KINDS = ["rule", "decision"] as const;
export type ProjectRuleKind = (typeof PROJECT_RULE_KINDS)[number];

export const MAX_PROJECT_RULE_LENGTH = 2_000;

export type ProjectRule = {
  id: string;
  kind: ProjectRuleKind;
  content: string;
  archived: boolean;
  version: number;
  lastChangedBy: "user" | "agent";
  updatedAt: string;
};

export type ProjectRuleList = {
  projectId: string;
  canEdit: boolean;
  rules: ProjectRule[];
};
