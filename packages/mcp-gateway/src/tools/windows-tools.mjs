// Windows UI, screenshot, Electron and desktop-job tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { windowsScreenshotScript } from "./devices/windows-client-bridge.mjs";
import { HOSTS } from "../dispatch/runtime-config.mjs";
import { screenshotArtifact, psq, clampTimeout, psEncoded } from "../dispatch/execution-context.mjs";
import { asText } from "../dispatch/result-helpers.mjs";
import { runWindowsJob, runWindowsPowerShell } from "./command/shell-runner.mjs";

async function handle_windows_ui(args, ctx) {
  const { context, runWindowsJobForContext } = ctx;
  const command = ["winapp", "ui", String(args.action)];
  if (args.selector !== undefined) command.push(String(args.selector));
  if (args.second !== undefined) command.push(String(args.second));
  if (args.app) command.push("-a", String(args.app));
  if (args.window) command.push("-w", String(args.window));
  command.push(...(args.extra_args || []).map(String));
  if (!command.includes("--json") && !["invoke", "click", "set-value", "send-keys", "focus", "hover", "drag", "touch", "pen", "scroll", "scroll-into-view"].includes(args.action)) command.push("--json");
  return asText(await runWindowsJobForContext({ action: "run", command, timeout: clampTimeout(args.timeout || 120, 3600), cwd: HOSTS.pc?.home }, context, args.client_id, args.approval_id));
}

async function handle_windows_screenshot(args, ctx) {
  const { context, runWindowsJobForContext } = ctx;
  const command = ["winapp", "ui", "screenshot", String(args.selector || "window")];
  if (args.app) command.push("-a", String(args.app));
  if (args.window) command.push("-w", String(args.window));
  if (args.capture_screen) command.push("--capture-screen");
  command.push("--json");
  if (!HOSTS.pc || args.client_id) {
    const script = windowsScreenshotScript(command);
    const result = await runWindowsJobForContext({
      action: "run",
      command: ["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", psEncoded(script)],
      timeout: 120,
    }, context, args.client_id, args.approval_id);
    if (result.exit_code !== 0) return asText(result);
    let screenshot;
    try { screenshot = JSON.parse(result.stdout); } catch { throw new Error("Windows screenshot returned invalid JSON"); }
    if (!screenshot.image_base64 || !screenshot.screenshot) throw new Error("Windows screenshot returned no PNG data");
    const artifact = await screenshotArtifact(screenshot.image_base64, "image/png", args, context);
    return { content: [
      { type: "text", text: JSON.stringify({ screenshot: screenshot.screenshot, command_result: screenshot.command_result, ...artifact }, null, 2) },
      { type: "image", data: screenshot.image_base64, mimeType: "image/png" },
    ] };
  }
  const result = await runWindowsJob({ action: "run", command, timeout: 120, cwd: HOSTS.pc.home });
  let parsed;
  try { parsed = JSON.parse(result.stdout); } catch { parsed = result.stdout; }
  const serialized = JSON.stringify(parsed);
  const match = serialized.match(/[A-Za-z]:\\\\[^\"']+?\.png/);
  if (!match) return asText({ result, warning: "Screenshot completed but no PNG path was found." });
  const winPath = match[0].replaceAll("\\\\", "\\");
  const imageRead = await runWindowsPowerShell(`[Convert]::ToBase64String([IO.File]::ReadAllBytes(${psq(winPath)}))`, 60);
  if (imageRead.exit_code !== 0) return asText({ result, warning: imageRead.stderr });
  const artifact = await screenshotArtifact(imageRead.stdout.trim(), "image/png", args, context);
  return { content: [{ type: "text", text: JSON.stringify({ screenshot: winPath, command_result: result, ...artifact }, null, 2) }, { type: "image", data: imageRead.stdout.trim(), mimeType: "image/png" }] };
}

async function handle_electron_test(args, ctx) {
  const { context, runWindowsJobForContext } = ctx;
  const project = String(args.project_path);
  const timeout = clampTimeout(args.timeout || 1800, 3600);
  if (args.action === "launch") {
    const command = args.command ? String(args.command) : "npm start";
    return asText(await runWindowsJobForContext({ action: "spawn", command, cwd: project, timeout: 60 }, context, args.client_id, args.approval_id));
  }
  if (args.command) return asText(await runWindowsJobForContext({ action: "run", command: String(args.command), cwd: project, timeout }, context, args.client_id, args.approval_id));
  const script = `$ErrorActionPreference='Continue'; $pkg=Get-Content -Raw package.json | ConvertFrom-Json; function Has([string]$n){return $null -ne $pkg.scripts.$n}; function RunStep([string]$n,[scriptblock]$b){Write-Output ('===== '+$n+' ====='); & $b; Write-Output ('EXIT='+$LASTEXITCODE)}; switch(${psq(args.action)}) { 'analyze' { [pscustomobject]@{name=$pkg.name;version=$pkg.version;main=$pkg.main;scripts=$pkg.scripts;dependencies=$pkg.dependencies;devDependencies=$pkg.devDependencies;node=(node --version);npm=(npm --version);git=(git status --short)} | ConvertTo-Json -Depth 8 } 'install' { if(Test-Path package-lock.json){npm ci}else{npm install} } 'audit' { npm audit --audit-level=moderate } 'lint' { if(Has 'lint'){npm run lint}else{Write-Output 'NO_LINT_SCRIPT'} } 'typecheck' { if(Has 'typecheck'){npm run typecheck}elseif(Has 'check'){npm run check}else{npx tsc --noEmit} } 'unit' { if(Has 'test:unit'){npm run test:unit}elseif(Has 'test'){npm test}else{Write-Output 'NO_UNIT_TEST_SCRIPT'} } 'e2e' { if(Has 'test:e2e'){npm run test:e2e}elseif(Has 'e2e'){npm run e2e}else{npx playwright test} } 'build' { if(Has 'build'){npm run build}elseif(Has 'compile'){npm run compile}else{Write-Output 'NO_BUILD_SCRIPT'} } 'package' { if(Has 'make'){npm run make}elseif(Has 'package'){npm run package}elseif(Has 'dist'){npm run dist}else{Write-Output 'NO_PACKAGE_SCRIPT'} } 'full' { if(Test-Path package-lock.json){RunStep 'INSTALL' {npm ci}}else{RunStep 'INSTALL' {npm install}}; RunStep 'AUDIT' {npm audit --audit-level=moderate}; if(Has 'lint'){RunStep 'LINT' {npm run lint}}; if(Has 'typecheck'){RunStep 'TYPECHECK' {npm run typecheck}}elseif(Has 'check'){RunStep 'CHECK' {npm run check}}; if(Has 'test:unit'){RunStep 'UNIT' {npm run test:unit}}elseif(Has 'test'){RunStep 'UNIT' {npm test}}; if(Has 'test:e2e'){RunStep 'E2E' {npm run test:e2e}}elseif(Has 'e2e'){RunStep 'E2E' {npm run e2e}}; if(Has 'build'){RunStep 'BUILD' {npm run build}}; if(Has 'make'){RunStep 'PACKAGE' {npm run make}}elseif(Has 'package'){RunStep 'PACKAGE' {npm run package}}elseif(Has 'dist'){RunStep 'PACKAGE' {npm run dist}} } }`;
  return asText(await runWindowsJobForContext({ action: "run", command: ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], cwd: project, timeout }, context, args.client_id, args.approval_id));
}

async function handle_windows_desktop_job(args, ctx) {
  const { context, runWindowsJobForContext } = ctx;
  return asText(await runWindowsJobForContext({ action: args.action || "run", command: args.command, cwd: args.cwd || HOSTS.pc?.home, timeout: clampTimeout(args.timeout || 600, 3600), env: args.env || {} }, context, args.client_id, args.approval_id));
}

export const windowsToolsHandlers = {
  windows_ui: handle_windows_ui,
  windows_screenshot: handle_windows_screenshot,
  electron_test: handle_electron_test,
  windows_desktop_job: handle_windows_desktop_job,
};
