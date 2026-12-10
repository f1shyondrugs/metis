// File read/write/edit/list tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { buildFileEditProgram, buildFileWriteProgram, normalizeFileEdit } from "../../../../remote-client/file-edit.mjs";
import { storeFileEditSnapshot } from "./files/file-edit-snapshots.mjs";
import path from "node:path";
import { ROOT } from "../dispatch/runtime-config.mjs";
import { isHostAdminContext, currentIdentity, currentWorkspace, psq, q } from "../dispatch/execution-context.mjs";
import { asText } from "../dispatch/result-helpers.mjs";
import { runShell, runSpawn } from "./command/shell-runner.mjs";

async function handle_list_directory(args, ctx) {
  if (args.target === "pc") return asText(await runShell({ target: "pc", timeout: 60, command: `Get-ChildItem -Force -LiteralPath ${psq(args.path)} | Select-Object Mode,Length,LastWriteTime,Name,FullName | ConvertTo-Json -Depth 3` }));
  return asText(await runShell({ target: args.target, timeout: 60, command: `ls -la --time-style=long-iso -- ${q(args.path)}` }));
}

async function handle_read_file(args, ctx) {
  const offset = Math.max(1, Number(args.offset || 1));
  const limit = Math.max(1, Math.min(Number(args.limit || 200), 5000));
  if (args.target === "pc") return asText(await runShell({ target: "pc", timeout: 60, command: `$lines=Get-Content -LiteralPath ${psq(args.path)}; $start=${offset - 1}; $end=[Math]::Min($lines.Count-1,$start+${limit - 1}); if($start -lt $lines.Count){for($i=$start;$i -le $end;$i++){('{0,6}|{1}' -f ($i+1),$lines[$i])}}` }));
  return asText(await runShell({ target: args.target, timeout: 60, command: `set -o pipefail; nl -ba -- ${q(args.path)} | sed -n ${q(`${offset},${offset + limit - 1}p`)}` }));
}

async function handle_write_file(args, ctx) {
  const { name, context } = ctx;
  if (name === "write_file" && ["server", "local"].includes(String(args.target || "server"))) {
    if (context.userId && !currentIdentity() &&
        !(process.platform === "win32" && isHostAdminContext(context))) {
      throw new Error("Local file writes require a valid OS user mapping.");
    }
    if (typeof args.path !== "string" || !args.path.trim()) throw new Error("Path is required");
    const resolved = path.resolve(currentWorkspace() || ROOT, args.path);
    const result = await runSpawn(process.execPath, ["-"], 60,
      buildFileWriteProgram({ path: resolved, content: args.content }, !context.incognito),
      currentWorkspace() || ROOT, undefined, 16_000_000);
    if (result.exit_code !== 0) throw new Error(result.stderr || "File write failed under the mapped OS identity.");
    return asText(storeFileEditSnapshot(JSON.parse(result.stdout), context));
  }
  const b64 = Buffer.from(String(args.content || ""), "utf8").toString("base64");
  if (args.target === "pc") return asText(await runShell({ target: "pc", timeout: 60, command: `[IO.File]::WriteAllBytes(${psq(args.path)},[Convert]::FromBase64String(${psq(b64)})); 'WROTE ${args.path}'` }));
  return asText(await runShell({ target: args.target, timeout: 60, command: `printf %s ${q(b64)} | base64 -d > ${q(args.path)} && echo WROTE:${q(args.path)}` }));
}

async function handle_edit_file(args, ctx) {
  const { context } = ctx;
  const request = normalizeFileEdit(args);
  const filePath = request.path;
  const oldText = String(args.oldText ?? "");
  const newText = String(args.newText ?? "");
  const target = String(args.target || "server");
  if (target === "server" || target === "local") {
    const resolved = path.isAbsolute(filePath)
      ? filePath
      : path.join(currentWorkspace() || ROOT, filePath);
    if (context.userId && !currentIdentity() &&
        !(process.platform === "win32" && isHostAdminContext(context))) {
      throw new Error("Local file edits require a valid OS user mapping.");
    }
    const result = await runSpawn(process.execPath, ["-"],
    60, buildFileEditProgram({ ...request, path: resolved }, !context.incognito), currentWorkspace() || ROOT, undefined, 16_000_000);
    if (result.exit_code !== 0) throw new Error(result.stderr || "File edit failed under the mapped OS identity.");
    return asText(storeFileEditSnapshot(JSON.parse(result.stdout), context));
  }
  if (Array.isArray(args.edits) || args.dryRun || args.replaceAll || args.expectedOccurrences != null) {
    throw new Error("Batch edits and dry runs require target server or client:<remote-client-id>.");
  }
  const oldB64 = Buffer.from(oldText, "utf8").toString("base64");
  const newB64 = Buffer.from(newText, "utf8").toString("base64");
  if (target === "pc") {
    return asText(await runShell({
      target: "pc",
      timeout: 60,
      command: `$p=${psq(filePath)};$c=[IO.File]::ReadAllText($p);$o=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(${psq(oldB64)}));$n=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(${psq(newB64)}));$i=$c.IndexOf($o);if($i -lt 0){throw 'oldText was not found'};if($c.IndexOf($o,$i+$o.Length) -ge 0){throw 'oldText is not unique'};[IO.File]::WriteAllText($p,$c.Substring(0,$i)+$n+$c.Substring($i+$o.Length));'EDITED '+$p`,
    }));
  }
  return asText(await runShell({
    target,
    timeout: 60,
    command: `python3 -c "import pathlib,base64;p=pathlib.Path(${JSON.stringify(filePath)});c=p.read_text();o=base64.b64decode(${JSON.stringify(oldB64)}).decode();n=base64.b64decode(${JSON.stringify(newB64)}).decode();i=c.find(o);assert i>=0,'oldText was not found';assert c.find(o,i+len(o))<0,'oldText is not unique';p.write_text(c[:i]+n+c[i+len(o):]);print('EDITED',p)"`,
  }));
}

export const fileToolsHandlers = {
  list_directory: handle_list_directory,
  read_file: handle_read_file,
  write_file: handle_write_file,
  edit_file: handle_edit_file,
};
