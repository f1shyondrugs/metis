export type PendingApprovalView = {
  id: string;
  title: string;
  onceOnly?: boolean;
  command?: string;
  files?: Array<{ path: string; status: string }>;
  createdAt: string;
};
