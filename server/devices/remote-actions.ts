import path from "node:path";
import { randomUUID } from "node:crypto";
import * as pty from "node-pty";
import { callNativeDevelopmentBroker } from "@/server/devices/native-development-broker";
import { callRemoteGatewayTool } from "@/server/devices/remote-gateway";
import { collectRemoteClientEvents, requestRemoteClient } from "@/server/devices/remote-client-gateway";
import { config } from "@/server/runtime/config";
import { getUserAgentCwd } from "@/server/runtime/mcp";
import { isInsideWorkspace } from "@/server/auth/user-isolation";
import { isHostAdmin, requireUserExecutionIdentity } from "@/server/auth/user-access";
import { stripReadFileLinePrefixes } from "@/server/workspaces/remote-file-content";
import { fileNameSearchPattern } from "@/server/workspaces/file-editor-search";
import { runFileIO } from "@/server/workspaces/file-sync-server";
import { usesMappedLinuxFileAccess } from "@/shared/contracts/os-file-access.mjs";

export type RemoteReply = { status: number; body: unknown };
const reply = (status: number, body: unknown): RemoteReply => ({ status, body });

const DEFAULT_CWD = config.agentCwd;
const terminalSessions = new Map<string, {
  ownerId?: string;
  cwd: string;
  process: pty.IPty;
  chunks: Array<{ id: number; data: string }>;
  nextChunkId: number;
  lastActivity: number;
}>();

function resolveRemotePath(value: unknown, cwd = DEFAULT_CWD) {
  const input = typeof value === "string" && value.trim() ? value.trim() : cwd;
  return path.resolve(input.startsWith("/") ? input : path.join(cwd, input));
}

function isInside(root: string, candidate: string) {
  return isInsideWorkspace(root, candidate);
}

function shellQuote(value: string) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function sessionFor(sessionId: string | null, ownerId?: string) {
  if (!sessionId) return null;
  const session = terminalSessions.get(sessionId);
  if (!session || session.ownerId !== ownerId) return null;
  return session;
}

function cleanupTerminalSessions() {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const [sessionId, session] of terminalSessions) {
    if (session.lastActivity < cutoff) {
      session.process.kill();
      terminalSessions.delete(sessionId);
    }
  }
}

export function gatewayContext(ownerId?: string) {
  const identity = requireUserExecutionIdentity(ownerId);
  return {
    userId: ownerId,
    uid: identity.uid,
    gid: identity.gid,
    osUsername: identity.username,
    workspaceRoot: identity.workspaceRoot,
    home: identity.home,
    rootMappingAuthorized: identity.uid === 0, allowRoot: identity.uid === 0 && config.allowRootAgents,
    isHostAdmin: isHostAdmin(ownerId),
  };
}
export type RemoteActionBody = {
  action?: string;
  query?: string;
  searchMode?: "files" | "content";
  regex?: boolean;
  caseSensitive?: boolean;
  path?: string;
  cwd?: string;
  content?: string;
  revision?: string;
  preview?: boolean;
  line?: number;
  newPath?: string;
  command?: string;
  timeout?: number;
  sessionId?: string;
  clientId?: string;
  data?: string;
  approvalId?: string;
  cols?: number;
  rows?: number;
};

/** GET /api/remote after authentication: poll terminal output chunks. */
export async function pollRemoteTerminal(ownerId: string | undefined, url: URL): Promise<RemoteReply> {
  const clientId = url.searchParams.get("clientId")?.trim();
  if (clientId) {
    const sessionId = url.searchParams.get("sessionId")?.trim() || "";
    if (!sessionId) return reply(400, { error: "Remote terminal session is required" });
    const cursor = Number(url.searchParams.get("cursor") || 0);
    const events = await collectRemoteClientEvents(sessionId, 0);
    const chunks = events
      .filter((event) => event.event === "stdout" || event.event === "stderr")
      .map((event, index) => ({ id: cursor + index + 1, data: String(event.data || "") }));
    return reply(200, { chunks, cursor: cursor + chunks.length });
  }
  if (process.env.METIS_DEVELOPMENT_BROKER) {
    const isolation = gatewayContext(ownerId);
    const result = await callNativeDevelopmentBroker({ action: "pty-chunks", uid: isolation.uid, root: isolation.workspaceRoot, owner: ownerId,
      body: { sessionId: url.searchParams.get("sessionId"), cursor: url.searchParams.get("cursor") } });
    const { status = 200, ...payload } = result;
    return reply(Number(status), payload);
  }
  const session = sessionFor(url.searchParams.get("sessionId"), ownerId);
  if (!session) return reply(404, { error: "Terminal session not found" });
  session.lastActivity = Date.now();
  const cursor = Number(url.searchParams.get("cursor") || 0);
  const chunks = session.chunks.filter((chunk) => chunk.id > cursor);
  const nextCursor = chunks.at(-1)?.id ?? cursor;
  return reply(200, { chunks, cursor: nextCursor });
}

/** POST /api/remote after auth, isolation and JSON parsing: dispatch one remote action. */
export async function runRemoteAction(
  ownerId: string,
  isolation: ReturnType<typeof gatewayContext>,
  body: RemoteActionBody,
): Promise<RemoteReply> {
  const defaultCwd = getUserAgentCwd(ownerId);
  const cwd = resolveRemotePath(body.cwd, defaultCwd);
  const targetPath = resolveRemotePath(body.path, cwd);
  // Only local actions dispatched under the mapped OS identity can leave
  // the starting directory. Keep broker and remote-device sessions scoped.
  const localFileActions = ["list", "read", "search", "snapshot", "save", "create", "write", "exec", "mkdir", "rename", "delete"];
  const usesOsPermissions = !body.clientId && localFileActions.includes(body.action || "") &&
    usesMappedLinuxFileAccess(isolation);
  if (!usesOsPermissions && (!isInside(defaultCwd, cwd) || !isInside(defaultCwd, targetPath))) {
    return reply(400, { error: "Path must be inside the agent workspace." });
  }

  try {
    if (!body.clientId && process.env.METIS_DEVELOPMENT_BROKER &&
        ["pty-create", "pty-attach", "pty-input", "pty-resize", "pty-close"].includes(body.action || "")) {
      const result = await callNativeDevelopmentBroker({ action: body.action, uid: isolation.uid, root: defaultCwd, owner: ownerId, body: { ...body, cwd } });
      const { status = 200, ...payload } = result;
      return reply(Number(status), payload);
    }
    cleanupTerminalSessions();
    if (body.clientId) {
      const clientId = body.clientId.trim();
      if (!ownerId) return reply(401, { error: "Account context is required" });
      if (body.action === "pty-create") {
        const result = await requestRemoteClient({
          clientId,
          ownerId,
          action: "pty_open",
          ...(body.approvalId ? { approvalId: body.approvalId } : {}),
          params: { cwd },
        });
        return reply(200, result);
      }
      if (body.action === "pty-input") {
        const result = await requestRemoteClient({
          clientId,
          ownerId,
          action: "pty_input",
          ...(body.approvalId ? { approvalId: body.approvalId } : {}),
          params: { sessionId: body.sessionId, data: body.data || "" },
        });
        return reply(200, { result });
      }
      if (body.action === "pty-close") {
        const result = await requestRemoteClient({
          clientId,
          ownerId,
          action: "pty_close",
          ...(body.approvalId ? { approvalId: body.approvalId } : {}),
          params: { sessionId: body.sessionId },
        });
        return reply(200, result);
      }
      if (body.action === "pty-resize") return reply(200, { ok: true });
      return reply(400, { error: "Unsupported remote client terminal action" });
    }
    if (body.action === "pty-attach") {
      const session = sessionFor(body.sessionId || null, ownerId);
      if (!session || session.cwd !== cwd) {
        return reply(404, { error: "Terminal session not found" });
      }
      session.lastActivity = Date.now();
      return reply(200, { sessionId: body.sessionId });
    }
    if (body.action === "pty-create") {
      const sessionId = randomUUID();
      const shell = process.env.SHELL?.trim() || "/bin/bash";
      const shellName = path.basename(shell);
      const shellArgs = shellName === "bash" || shellName === "zsh" ? ["--login"] : [];
      const terminal = pty.spawn(shell, shellArgs, {
        name: "xterm-256color",
        cols: Math.max(20, Math.min(Number(body.cols) || 80, 240)),
        rows: Math.max(5, Math.min(Number(body.rows) || 24, 100)),
        cwd,
        env: {
          ...process.env,
          HOME: isolation.home || process.env.HOME,
          TERM: "xterm-256color",
          COLORTERM: "truecolor",
        } as Record<string, string>,
        uid: isolation.uid,
        gid: isolation.gid,
      });
      const session = {
        ownerId,
        cwd,
        process: terminal,
        chunks: [] as Array<{ id: number; data: string }>,
        nextChunkId: 1,
        lastActivity: Date.now(),
      };
      terminal.onData((data) => {
        session.chunks.push({ id: session.nextChunkId++, data });
        if (session.chunks.length > 2000) session.chunks.splice(0, session.chunks.length - 2000);
      });
      terminal.onExit(() => terminalSessions.delete(sessionId));
      terminalSessions.set(sessionId, session);
      return reply(200, { sessionId });
    }
    if (body.action === "pty-input") {
      const session = sessionFor(body.sessionId || null, ownerId);
      if (!session || typeof body.data !== "string") {
        return reply(404, { error: "Terminal session not found" });
      }
      session.lastActivity = Date.now();
      session.process.write(body.data);
      return reply(200, { ok: true });
    }
    if (body.action === "pty-resize") {
      const session = sessionFor(body.sessionId || null, ownerId);
      if (!session) return reply(404, { error: "Terminal session not found" });
      session.lastActivity = Date.now();
      session.process.resize(
        Math.max(20, Math.min(Number(body.cols) || 80, 240)),
        Math.max(5, Math.min(Number(body.rows) || 24, 100)),
      );
      return reply(200, { ok: true });
    }
    if (body.action === "pty-close") {
      const session = sessionFor(body.sessionId || null, ownerId);
      if (session) {
        session.process.kill();
        terminalSessions.delete(body.sessionId!);
      }
      return reply(200, { ok: true });
    }
    if (body.action === "search") {
      if (typeof body.query !== "string" || !body.query.trim() || body.query.length > 500 ||
        !["files", "content"].includes(body.searchMode || "") ||
        (body.regex !== undefined && typeof body.regex !== "boolean") ||
        (body.caseSensitive !== undefined && typeof body.caseSensitive !== "boolean")) {
        return reply(400, { error: "Enter a search query of up to 500 characters and choose Files or Contents." });
      }
      if (body.searchMode === "content" && body.regex) {
        try { new RegExp(body.query); }
        catch { return reply(400, { error: "Invalid regular expression." }); }
      }
      const scope = { path: targetPath, include_hidden: true, limit: 100 };
      const searchNames = async () => JSON.parse(await callRemoteGatewayTool("file_search", {
        ...scope, pattern: fileNameSearchPattern(body.query!.trim()),
      }, isolation));
      if (body.searchMode === "files") return reply(200, { search: await searchNames() });

      // Name matches never need to open a file. Keep them distinct from matches
      // on actual text, even when a file cannot be scanned.
      const [content, names] = await Promise.allSettled([
        callRemoteGatewayTool("grep_search", {
          ...scope, pattern: body.query, regex: body.regex === true, case_sensitive: body.caseSensitive === true,
        }, isolation).then(output => JSON.parse(output)),
        searchNames(),
      ]);
      if (content.status === "rejected" && names.status === "rejected") throw content.reason;
      return reply(200, {
        ...(content.status === "fulfilled" ? { search: content.value } : { contentSearchError: "File contents could not be searched." }),
        ...(names.status === "fulfilled" ? { fileNames: names.value } : { fileNamesError: "File names could not be searched." }),
      });
    }
    if (body.action === "list") {
      const output = await callRemoteGatewayTool("list_directory", { target: "server", path: targetPath }, isolation);
      return reply(200, { path: targetPath, output });
    }
    if (body.action === "snapshot" || body.action === "save") {
      if ((body.revision !== undefined && (typeof body.revision !== "string" || !/^[a-f0-9]{64}$/.test(body.revision))) ||
          (body.action === "save" && (typeof body.content !== "string" || !body.revision))) {
        return reply(400, { error: "A valid file revision and content are required." });
      }
      const result = await runFileIO({ action: body.action, path: targetPath, root: defaultCwd, revision: body.revision, content: body.content }, isolation) as {
        status: number; error?: string; revision?: string; content?: string; unchanged?: boolean;
      };
      if (![200,400,403,404,409,413,415,502].includes(result.status)) throw new Error("Invalid file server response.");
      const { status, ...payload } = result;
      return reply(status, { path: targetPath, ...payload });
    }
    if (body.action === "read") {
      const output = await callRemoteGatewayTool("read_file", {
        target: "server",
        path: targetPath,
        offset: body.preview === true && Number.isSafeInteger(body.line) && body.line! > 0 ? Math.max(1, body.line! - 3) : 1,
        limit: body.preview === true ? 80 : 5000,
      }, isolation);
      const content = stripReadFileLinePrefixes(output);
      return reply(200, { path: targetPath, content: body.preview === true ? content.slice(0, 8000) : content });
    }
    if (body.action === "create") {
      const script = "const fs=require('node:fs');const p=process.argv[1];try{fs.closeSync(fs.openSync(p,'wx'));console.log('METIS_FILE_CREATED')}catch(e){console.error(e.code==='EEXIST'?'A file or folder with this name already exists.':e.message);process.exitCode=1}";
      const output = await callRemoteGatewayTool("execute_command", {
        target: "server", command: `${shellQuote(process.execPath)} -e ${shellQuote(script)} ${shellQuote(targetPath)}`,
        cwd, timeout: 60, sudo: false,
      }, isolation);
      if (!output.includes("METIS_FILE_CREATED")) throw new Error(output.trim() || "File could not be created.");
      return reply(200, { path: targetPath });
    }
    if (body.action === "write") {
      if (typeof body.content !== "string") {
        return reply(400, { error: "File content is required" });
      }
      const output = await callRemoteGatewayTool("write_file", {
        target: "server",
        path: targetPath,
        content: body.content,
      }, isolation);
      return reply(200, { path: targetPath, output });
    }
    if (body.action === "exec") {
      if (!body.command?.trim()) {
        return reply(400, { error: "Command is required" });
      }
      const output = await callRemoteGatewayTool("execute_command", {
        target: "server",
        command: body.command,
        cwd,
        timeout: Math.max(1, Math.min(body.timeout || 60, 3600)),
        sudo: false,
      }, isolation);
      return reply(200, { cwd, output });
    }
    if (body.action === "mkdir") {
      const output = await callRemoteGatewayTool("execute_command", {
        target: "server",
        command: `mkdir -- ${shellQuote(targetPath)} && printf METIS_FOLDER_CREATED`,
        cwd,
        timeout: 60,
        sudo: false,
      }, isolation);
      if (!output.includes("METIS_FOLDER_CREATED")) throw new Error(output.trim() || "Folder could not be created.");
      return reply(200, { path: targetPath, output });
    }
    if (body.action === "rename") {
      const newPath = resolveRemotePath(body.newPath, cwd);
      if (!usesOsPermissions && !isInside(defaultCwd, newPath)) {
        return reply(400, { error: "Path must be inside the agent workspace." });
      }
      const output = await callRemoteGatewayTool("execute_command", {
        target: "server",
        command: `mv -T -n -- ${shellQuote(targetPath)} ${shellQuote(newPath)} && test ! -e ${shellQuote(targetPath)} && test ! -L ${shellQuote(targetPath)} && printf METIS_ENTRY_RENAMED`,
        cwd,
        timeout: 60,
        sudo: false,
      }, isolation);
      if (!output.includes("METIS_ENTRY_RENAMED")) throw new Error("Could not rename: the destination may already exist, or the entry is not writable.");
      return reply(200, { path: targetPath, newPath, output });
    }
    if (body.action === "delete") {
      if (!body.path?.trim() || targetPath === path.parse(targetPath).root || targetPath === defaultCwd) {
        return reply(400, { error: "Select a file or subdirectory to delete." });
      }
      const output = await callRemoteGatewayTool("execute_command", {
        target: "server",
        command: `rm -rf -- ${shellQuote(targetPath)}`,
        cwd,
        timeout: 60,
        sudo: false,
      }, isolation);
      return reply(200, { path: targetPath, output });
    }
    return reply(400, { error: "Unknown remote action" });
  } catch (error) {
    if (error && typeof error === "object" && "approvalId" in error) {
      return reply(409, {
        error: error instanceof Error ? error.message : "Remote action requires explicit user approval",
        approvalId: String((error as { approvalId: unknown }).approvalId),
      });
    }
    return reply(502, { error: error instanceof Error ? error.message : "Remote action failed" });
  }
}
