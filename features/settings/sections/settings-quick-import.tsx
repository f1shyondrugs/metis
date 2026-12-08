"use client";

import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { projectMcpConfig, quickImportSchema, QUICK_IMPORT_MAX_BYTES, type QuickImport, type ImportResult } from "@/shared/contracts/quick-import";

const fileStyle = "block w-full min-w-0 rounded-lg border border-border px-3 py-2 file:mr-3 file:border-0 file:bg-transparent file:text-sm file:font-medium";
const readText = async (file: File) => new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
type Mcp = QuickImport["mcp"];
type Skills = QuickImport["skills"];

export function SettingsQuickImport({ admin, renderTrigger }: { admin: boolean; renderTrigger: (open: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mcp, setMcp] = useState<Mcp>([]);
  const [skills, setSkills] = useState<Skills>([]);
  const [omitted, setOmitted] = useState(0);
  const [status, setStatus] = useState<ImportResult[] | null>(null);
  const [error, setError] = useState("");
  const requests = useRef({ mcp: 0, skill: 0, posting: false });

  function toggle(value: boolean) {
    if (requests.current.posting) return;
    requests.current.mcp++; requests.current.skill++;
    setMcp([]); setSkills([]); setStatus(null); setError(""); setOmitted(0); setOpen(value);
  }

  async function loadMcp(file: File | undefined) {
    const id = ++requests.current.mcp;
    setMcp([]); setOmitted(0); setStatus(null); setError("");
    if (!file) return;
    try {
      if (!admin || file.size > QUICK_IMPORT_MAX_BYTES) throw new Error();
      const parsed = projectMcpConfig(JSON.parse(await readText(file)));
      if (!parsed) throw new Error();
      if (id === requests.current.mcp) { setMcp(parsed.mcp); setOmitted(parsed.skipped); }
    } catch { if (id === requests.current.mcp) setError("Choose a supported MCP JSON file under 3 MB."); }
  }

  async function loadSkill(list: FileList | null) {
    const id = ++requests.current.skill;
    setSkills([]); setStatus(null); setError("");
    const files = Array.from(list ?? []);
    if (!files.length) return;
    try {
      if (files.length > 100 || files.reduce((total, file) => total + file.size, 0) > 2_000_000) throw new Error();
      const [folder] = files[0].webkitRelativePath.split("/");
      if (!folder || !files.some(file => file.webkitRelativePath === folder + "/SKILL.md")) throw new Error();
      const pack = await Promise.all(files.map(async file => {
        const path = file.webkitRelativePath.slice(folder.length + 1);
        if (!/^[a-zA-Z0-9_./ -]+$/.test(path) || path.split("/").some(part => !part || part.startsWith("."))) throw new Error();
        const bytes = new Uint8Array(await file.arrayBuffer());
        try { return { path, content: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf8" as const }; }
        catch {
          let binary = "";
          for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          return { path, content: btoa(binary), encoding: "base64" as const };
        }
      }));
      const name = folder.toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(name)) throw new Error();
      if (id === requests.current.skill) setSkills([{ id: name, files: pack }]);
    } catch { if (id === requests.current.skill) setError("Select one valid skill folder with SKILL.md, up to 100 files and 2 MB. Hidden files are not allowed."); }
  }

  async function save() {
    if (requests.current.posting) return;
    const parsed = quickImportSchema.safeParse({ format: "metis-quick-import-v1", mcp, skills });
    if (!parsed.success) return;
    const body = JSON.stringify(parsed.data);
    if (new TextEncoder().encode(body).byteLength > QUICK_IMPORT_MAX_BYTES) { setError("The selection is too large. Import fewer items at a time."); return; }
    requests.current.posting = true; setBusy(true); setError(""); setStatus(null);
    try {
      const response = await fetch("/api/settings/quick-import", { method: "POST", headers: { "Content-Type": "application/json" }, body });
      if (!response.ok) throw new Error();
      const { result } = await response.json() as { result: ImportResult[] };
      if (!Array.isArray(result)) throw new Error();
      setStatus(result); setMcp([]); setSkills([]); setOmitted(0);
    } catch { setError("Could not confirm the import. Check MCP and Skills before retrying."); }
    finally { requests.current.posting = false; setBusy(false); }
  }

  return <>
    {renderTrigger(() => toggle(true))}
    <Dialog open={open} onOpenChange={toggle}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Quick import</DialogTitle>
          <DialogDescription>Review a local skill package or MCP configuration before sending it to Metis. Only import files and commands you trust. Use Import transcript for chat history.</DialogDescription>
        </DialogHeader>
        {admin ? <label className="grid gap-2 text-sm">MCP configuration (.json)
          <input type="file" accept=".json,application/json" disabled={busy} className={fileStyle}
            onChange={event => { void loadMcp(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
          <span className="text-muted-foreground">New connections are disabled. Configuration headers and environment variables are not copied. Remove secrets from URLs and command arguments before importing.</span>
        </label> : null}
        <label className="grid gap-2 text-sm">Skill folder
          <input type="file" multiple {...{ webkitdirectory: "" }} disabled={busy} className={fileStyle}
            onChange={event => { void loadSkill(event.currentTarget.files); event.currentTarget.value = ""; }} />
          <span className="text-muted-foreground">Include SKILL.md. Review the files for secrets before importing. Skills use normal match-based activation.</span>
        </label>
        {omitted > 0 ? <p role="status" className="text-sm">{omitted} unsupported MCP entries skipped.</p> : null}
        {mcp.length || skills.length ? <div className="max-h-64 space-y-3 overflow-y-auto text-sm">
          {mcp.map(item => <label key={item.name} className="flex items-start gap-2 break-all">
            <input type="checkbox" checked disabled={busy} onChange={() => setMcp(list => list.filter(entry => entry !== item))} />
            <span>{item.name}<br /><span className="text-muted-foreground">{item.kind === "remote" ? item.url : [item.command, ...item.args].join(" ")}</span></span>
          </label>)}
          {skills.map(item => <details key={item.id}>
            <summary>{item.id} · {item.files.length} files</summary>
            <ul className="ml-4 list-disc">{item.files.map(file => <li key={file.path} className="break-all">{file.path}</li>)}</ul>
          </details>)}
        </div> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {status ? <ul role="status" className="space-y-1 text-sm">{status.map(item => <li key={item.kind + ":" + item.name}>
          {item.name}: {item.status === "saved" ? "Imported" : item.status === "exists" ? "Already exists; unchanged" : "Not imported"}
        </li>)}</ul> : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => toggle(false)}>{status ? "Close" : "Cancel"}</Button>
          <Button type="button" disabled={busy || (!mcp.length && !skills.length)} onClick={() => void save()}>{busy ? "Importing…" : "Import selected items"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
