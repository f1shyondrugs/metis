import { hostRuleForTool } from "./host-tool-policy.mjs";
import { hostApprovalScope } from "./host-tool-approval.mjs";
import { INTERNAL_APPROVAL_URL, requestSignal, internalLeaseHeaders } from "../dispatch/runtime-config.mjs";
import { runtimeApprovalRequiredForTool, approvalPatternFor, shouldAutoApprove } from "./tool-categories.mjs";

function asApprovalError(message) {
  return {
    content: [{ type: "text", text: message }],
    isError: true,
  };
}

async function postRuntimeApproval(token, payload, headers, signal) {
  const response = await fetch(INTERNAL_APPROVAL_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...headers,
    },
    body: JSON.stringify(payload),
    signal: requestSignal(signal, 30_000),
  });
  const body = await response.json().catch(() => ({}));
  return { response, body };
}

export async function ensureRuntimeApproval(name, args, context = {}, signal, policy) {
  const forced = hostRuleForTool(policy, name) === "confirm";
  if (forced && context.automation) throw new Error(`${name} requires interactive host approval and is unavailable during automation.`);
  if (!forced && !runtimeApprovalRequiredForTool(name, context)) return false;
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId) throw new Error(`${name} requires a session context before runtime approval`);
  const token = String(process.env.MCP_BEARER_TOKEN || "").trim();
  const headers = {
    "X-AI-Chat-Id": chatId,
    "X-AI-Chat-User-Id": String(context.userId || ""),
    "X-AI-Chat-Job-Id": jobId,
    ...internalLeaseHeaders(context),
  };
  const sessionScope = forced ? hostApprovalScope(policy.revision, name, args) : approvalPatternFor(name, args);

  // The internal endpoint returns the chat's durable session allowlist. This
  // avoids a second HTTP gateway process silently missing an earlier decision.
  const status = await fetch(`${INTERNAL_APPROVAL_URL}?chatId=${encodeURIComponent(chatId)}&sessionScope=${encodeURIComponent(sessionScope)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": jobId,
      "X-AI-Chat-Lease-Token": headers["X-AI-Chat-Lease-Token"],
      "X-AI-Chat-Worker-Id": headers["X-AI-Chat-Worker-Id"],
    },
    signal: requestSignal(signal, 15_000),
  });
  const statusBody = await status.json().catch(() => ({}));
  if (!status.ok) throw new Error(`Runtime approval session lookup failed (HTTP ${status.status})`);
  if (
    statusBody.approvedOnce === true ||
    (!forced && shouldAutoApprove(Array.isArray(statusBody.approvedPatterns) ? statusBody.approvedPatterns : [], name, args))
  ) return true;

  const { response: created, body: createdBody } = await postRuntimeApproval(token, {
    action: "create",
    jobId,
    chatId,
    title: name === "execute_command" ? "Command approval required" : `${name} approval required`,
    toolName: name,
    args,
    command: typeof args.command === "string" && args.command.trim()
      ? args.command
      : JSON.stringify(args ?? {}),
    ...(typeof args.path === "string" && args.path.trim() ? { files: [{ path: args.path, status: "pending" }] } : {}),
    sessionScope,
  }, headers, signal);
  const approvalId = String(createdBody.approvalId || "");
  if (!created.ok || !approvalId) {
    throw new Error(`Runtime approval endpoint failed (HTTP ${created.status})`);
  }

  for (;;) {
    const poll = await fetch(`${INTERNAL_APPROVAL_URL}?id=${encodeURIComponent(approvalId)}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        ...headers,
      },
      signal: requestSignal(signal, 15_000),
    });
    const pollBody = await poll.json().catch(() => ({}));
    if (!poll.ok) throw new Error(`Runtime approval status failed (HTTP ${poll.status})`);
    if (pollBody.status === "resolved") {
      if (pollBody.decision === "deny") throw new Error("User denied this action");
      if (pollBody.decision === "allow-session") {
        if (forced) throw new Error("A host-required approval cannot be granted for a session.");
        return true;
      }
      if (pollBody.decision === "allow") {
        const consumed = await fetch(
          `${INTERNAL_APPROVAL_URL}?chatId=${encodeURIComponent(chatId)}&sessionScope=${encodeURIComponent(sessionScope)}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
              ...headers,
            },
            signal: requestSignal(signal, 15_000),
          },
        );
        const consumedBody = await consumed.json().catch(() => ({}));
        if (!consumed.ok || consumedBody.approvedOnce !== true) {
          throw new Error("The one-time runtime approval could not be consumed safely.");
        }
        return true;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}
