"use client";

import { RunStatus } from "@/features/chat/run/run-status";
import { loadToolPayload } from "@/shared/references/tool-result-client";
import { MessageHistoryControl } from "@/features/chat/transcript/message-history-control";

import { ArrowLeft, ArrowUp, CircleStop, LoaderCircle, MessageSquare } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Chat, ToolPart, ChatMessage } from "@/server/db/store";
import { subagentContinuationId } from "@/shared/contracts/subagent-tool";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { createClientId } from "@/shared/contracts/client-id";
import { cn } from "@/shared/ui/utils";
import { Markdown } from "@/shared/editor/markdown";
import { ToolCallGroup } from "@/features/chat/transcript/tool-call-chip";
import { ThinkingBlock } from "@/shared/editor/thinking-block";
import { stripTranscriptDump, transcriptFromToolPart } from "@/shared/contracts/agent-transcript";

type Props = {
  tool: ToolPart;
  onBack: () => void;
  viewerId?: string;
  parentChatId?: string;
  onOpenChat?: (chatId: string) => void;
  onCancel?: () => void;
  cancelling?: boolean;
  sidebarWidth?: number;
};

const EXIT_MS = 200;

function promptText(tool: ToolPart): string {
  const raw = tool.subagent?.prompt || tool.input || "";
  return stripTranscriptDump(typeof raw === "string" ? raw : "");
}

export function SubagentChatView({ tool, onBack, viewerId, parentChatId, onOpenChat, onCancel, cancelling = false, sidebarWidth = 0 }: Props) {
  const [liveTool, setLiveTool] = useState<ToolPart | null>(null);
  const [continuation, setContinuation] = useState<{ id: string; ownerId: string; archived: boolean } | null>(null);
  const [openingChat, setOpeningChat] = useState(false);
  const [continueError, setContinueError] = useState("");
  const continueRequest = useRef<AbortController | null>(null);
  const [sendableId, setSendableId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [sendStatus, setSendStatus] = useState("");
  const sendRequest = useRef<AbortController | null>(null);
  const lastSubmission = useRef<{ text: string; id: string } | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);
  const followTail = useRef(true);
  const [historyLimit,setHistoryLimit]=useState(24);
  const [childHistory,setChildHistory]=useState<ChatMessage[]>([]);
  const [childBefore,setChildBefore]=useState<number|null>(null);
  const childCursorInitialized=useRef(false);
  const [detailError,setDetailError]=useState(false);
  useEffect(()=>{
    if(toolRef.current.subagent?.chatId || !(toolRef.current.inputUrl || toolRef.current.resultUrl))return;
    const controller=new AbortController();setReady(false);setDetailError(false);
    void loadToolPayload((toolRef.current.inputUrl || toolRef.current.resultUrl)!,controller.signal).then(payload=>{
      if(!controller.signal.aborted){setLiveTool({...toolRef.current,...payload});setReady(true);}
    }).catch(()=>{if(!controller.signal.aborted){setDetailError(true);setReady(true);}});
    return()=>controller.abort();
  },[tool.id,tool.inputUrl,tool.resultUrl,tool.subagent?.chatId]);
  const [leaving, setLeaving] = useState(false);
  const [ready, setReady] = useState(!tool.subagent?.chatId);
  const onBackRef = useRef(onBack);
  const toolRef = useRef(tool);
  onBackRef.current = onBack;
  toolRef.current = tool;

  const requestClose = () => {
    if (leaving) return;
    continueRequest.current?.abort();
    sendRequest.current?.abort();
    setLeaving(true);
  };

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => onBackRef.current(), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  useEffect(() => {
    const childChatId = tool.subagent?.chatId;
    setContinuation(null);
    setSendableId(null);
    setDraft("");
    setSending(false);
    setSendError("");
    setSendStatus("");
    lastSubmission.current = null;
    followTail.current = true;
    setContinueError("");
    setOpeningChat(false);
    if (!childChatId) {
      if(!(toolRef.current.inputUrl || toolRef.current.resultUrl)){setLiveTool(null);setReady(true);}
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    let etag="";
    const controller=new AbortController();
    setChildHistory([]);setChildBefore(null);childCursorInitialized.current=false;
    setReady(false);
    const poll = async () => {
      try {
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          timer = window.setTimeout(() => void poll(), 1600);
          return;
        }
        const response = await fetch(`/api/chats/${encodeURIComponent(childChatId)}?messageLimit=10`, { cache: "no-store", signal:controller.signal, headers:etag?{"If-None-Match":etag}:undefined });
        if(cancelled)return;
        if(response.status===304){timer=window.setTimeout(()=>void poll(),4000);return;}
        if(!response.ok)throw new Error("Child history unavailable");
        etag=response.headers.get("etag") || "";
        const data = await response.json() as {
          chat?: Pick<Chat, "id" | "ownerId" | "runStatus" | "incognito" | "archived" | "projectId"> & { messages?: ChatMessage[] };
          hasEarlierMessages?:boolean; nextMessageBefore?:number;
        };
        const chat = data.chat;
        if (!chat || cancelled) return;
        setSendableId(chat.id === childChatId && viewerId && chat.ownerId === viewerId && !chat.projectId && !chat.incognito ? chat.id : null);
        const verifiedId = subagentContinuationId(childChatId, viewerId, chat, { allowArchived: true });
        setContinuation(verifiedId && viewerId ? { id: verifiedId, ownerId: viewerId, archived: Boolean(chat.archived) } : null);
        setReady(true);
        setDetailError(false);
        setChildHistory(previous=>[...new Map([...previous,...(chat.messages || [])].map(message=>[message.id,message])).values()].sort((a,b)=>(a.historyPosition ?? 0)-(b.historyPosition ?? 0)));
        if(!childCursorInitialized.current){childCursorInitialized.current=true;setChildBefore(data.hasEarlierMessages?data.nextMessageBefore ?? null:null);}
        const active = ["running", "paused", "waiting_for_user", "waiting_input"].includes(chat.runStatus || "");
        const childMessages = (chat.messages || []).flatMap((message, index) => {
          const role = message.role || "assistant";
          const text = message.content || "";
          if (!text || (index === 0 && role === "user")) return [];
          return [{ role, text, ...(message.createdAt ? { timestamp: message.createdAt } : {}) }];
        });
        const childTools = (chat.messages || []).flatMap((message) => message.tools || []);
        const currentTool = toolRef.current;
        setLiveTool({
          ...currentTool,
          status: active ? "running" : chat.runStatus || currentTool.status,
          subagent: {
            ...currentTool.subagent,
            ...(childMessages.length ? { messages: childMessages } : {}),
            ...(childTools.length ? { tools: childTools } : {}),
          },
        });
        timer = window.setTimeout(() => void poll(), active ? 800 : 4_000);
      } catch {
        if (!cancelled) {
          setContinuation(null);
          setSendableId(null);
          setReady(true);
          setDetailError(true);
          timer = window.setTimeout(() => void poll(), 1600);
        }
      }
    };
    void poll();
    return () => {
      cancelled = true;
      controller.abort();
      continueRequest.current?.abort();
      sendRequest.current?.abort();
      sendRequest.current = null;
      if (timer) window.clearTimeout(timer);
    };
  }, [tool.subagent?.chatId, viewerId, parentChatId]);

  useEffect(() => {
    const node = scroller.current;
    if (node && followTail.current && childHistory.length) node.scrollTop = node.scrollHeight;
  }, [childHistory]);

  const canSend = Boolean(viewerId && parentChatId && sendableId && sendableId === tool.subagent?.chatId);
  async function sendMessage() {
    const message = draft.trim();
    if (!canSend || !sendableId || !parentChatId || !message || sendRequest.current || leaving) return;
    const controller = new AbortController();
    sendRequest.current = controller;
    setSending(true);
    setSendError("");
    setSendStatus("");
    const requestId = lastSubmission.current?.text === message ? lastSubmission.current.id : createClientId();
    lastSubmission.current = { text: message, id: requestId };
    try {
      const response = await fetch(`/api/chats/${encodeURIComponent(sendableId)}/subchat-message`, {
        method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentChatId, message, requestId }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !["sent", "queued", "removed"].includes(result.delivery))
        throw new Error(result.error || "Could not send this message.");
      if (controller.signal.aborted) return;
      lastSubmission.current = null;
      if (result.delivery === "removed") {
        setSendError("The queued message was removed. Send again to create a new message.");
        return;
      }
      followTail.current = true;
      setDraft(current => current.trim() === message ? "" : current);
      setSendStatus(result.delivery === "queued" ? "Queued. The agent will receive it after the current turn." : "Message sent.");
    } catch (error) {
      if (!controller.signal.aborted) setSendError(error instanceof Error ? error.message : "Could not send this message.");
    } finally {
      if (sendRequest.current === controller) {
        sendRequest.current = null;
        if (!controller.signal.aborted) setSending(false);
      }
    }
  }

  const continuationId = continuation && continuation.ownerId === viewerId && continuation.id === tool.subagent?.chatId ? continuation.id : null;
  async function continueInChat() {
    if (!continuationId || !onOpenChat || openingChat) return;
    if (!continuation?.archived) { onOpenChat(continuationId); return; }
    const controller = new AbortController();
    continueRequest.current?.abort();
    continueRequest.current = controller;
    setOpeningChat(true); setContinueError("");
    try {
      const result = await fetch(`/api/chats/${encodeURIComponent(continuationId)}/continue-subchat`, { method: "POST", signal: controller.signal });
      const data = await result.json().catch(() => ({}));
      if (!result.ok || data.chatId !== continuationId) throw new Error(data.error || "Could not continue this chat.");
      if (!controller.signal.aborted && toolRef.current.subagent?.chatId === continuationId) onOpenChat(continuationId);
    } catch (error) {
      if (!controller.signal.aborted) setContinueError(error instanceof Error ? error.message : "Could not continue this chat.");
    } finally {
      if (continueRequest.current === controller) {
        continueRequest.current = null;
        if (!controller.signal.aborted) setOpeningChat(false);
      }
    }
  }
  const baseTool=liveTool || tool;
  const displayedTool = childHistory.length ? {...baseTool,subagent:{...baseTool.subagent,messages:childHistory.filter(message=>message.content).map(message=>({role:message.role,text:message.content,timestamp:message.createdAt})),tools:childHistory.flatMap(message=>message.tools || [])}} : baseTool;
  const isSubchat = Boolean(displayedTool.subagent?.chatId);
  const title = displayedTool.subagent?.title || displayedTool.subagent?.prompt || (isSubchat ? "Sub-chat" : "Subagent");
  const transcript = transcriptFromToolPart(displayedTool as Parameters<typeof transcriptFromToolPart>[0]);
  const prompt = childHistory.length ? "" : promptText(displayedTool);
  const status = displayedTool.status === "running" ? "Running" : displayedTool.status;

  const viewBlocks: Array<
    | { type: "thinking"; text: string }
    | { type: "message"; role: string; text: string }
    | { type: "tools"; tools: NonNullable<ToolPart["subagent"]>["tools"] }
  > = [];
  for (const part of transcript.parts.slice(-historyLimit)) {
    if (part.type === "thinking") {
      viewBlocks.push({ type: "thinking", text: part.text });
      continue;
    }
    if (part.type === "message") {
      viewBlocks.push({ type: "message", role: part.role, text: stripTranscriptDump(part.text) });
      continue;
    }
    const last = viewBlocks.at(-1);
    if (last?.type === "tools") last.tools = [...(last.tools || []), part.tool];
    else viewBlocks.push({ type: "tools", tools: [part.tool] });
  }

  return (
    <section
      className={cn(
        "fixed inset-y-0 right-0 z-50 flex min-h-0 w-full flex-col bg-background duration-200 md:w-[calc(100%-var(--subagent-sidebar-width))]",
        leaving
          ? "pointer-events-none animate-out fade-out slide-out-to-right-2 fill-mode-forwards"
          : "animate-in fade-in slide-in-from-right-2",
      )}
      style={{ "--subagent-sidebar-width": `${sidebarWidth}px` } as CSSProperties}
      aria-label={isSubchat ? "Sub-chat" : "Subagent"}
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border/55 bg-background px-3 md:px-4">
        <Button type="button" variant="ghost" size="icon" className="size-8 max-md:min-h-11 max-md:min-w-11" onClick={requestClose} aria-label="Back to chat" title="Back to chat">
          <ArrowLeft className="size-4" />
        </Button>
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-foreground" title={title}>{title}</p>
        <RunStatus status={displayedTool.status} label={status} className="shrink-0 text-xs text-muted-foreground" />
        {continuationId && onOpenChat ? (
          <Button type="button" variant="outline" size="sm" className="shrink-0" disabled={leaving || openingChat}
            onClick={() => void continueInChat()}>
            <MessageSquare aria-hidden="true" className="size-3.5" />
            {openingChat ? "Opening…" : "Open full chat"}
          </Button>
        ) : null}
        {displayedTool.status === "running" && onCancel ? (
          <Button type="button" variant="destructive" size="sm" onClick={onCancel} disabled={cancelling}>
            <CircleStop className="mr-1.5 size-3.5" />
            {cancelling ? "Stopping…" : "Stop"}
          </Button>
        ) : null}
      </header>
      {continueError && <p role="alert" className="px-4 py-2 text-sm text-destructive">{continueError}</p>}

      <div ref={scroller} onScroll={event => {
        const node = event.currentTarget;
        followTail.current = node.scrollHeight - node.clientHeight - node.scrollTop < 80;
      }} className="min-h-0 flex-1 overflow-y-auto">
        {!ready ? (
          <div className="flex h-full min-h-[420px] items-center justify-center" role="status" aria-label="Loading chat">
            <div className="flex items-center gap-3 text-sm text-muted-foreground">
              <LoaderCircle className="size-5 animate-spin" />
              <span>Loading chat…</span>
            </div>
          </div>
        ) : null}
        {ready ? <div className="mx-auto w-full max-w-2xl space-y-6 px-4 pt-6 sm:px-6" style={{ paddingBottom: 32 }}>
          {prompt ? (
            <div className="flex flex-col items-end gap-1">
              <div className="max-w-[85%] space-y-2 rounded-xl bg-secondary/70 px-4 py-2.5 text-[15px] leading-relaxed">
                <p className="whitespace-pre-wrap break-words">{prompt}</p>
              </div>
            </div>
          ) : null}
          <MessageHistoryControl<{chat:{messages:ChatMessage[]};hasEarlierMessages?:boolean;nextMessageBefore?:number}> url={childBefore!==null && tool.subagent?.chatId ? `/api/chats/${encodeURIComponent(tool.subagent.chatId)}?messageLimit=10&messageBefore=${childBefore}` : undefined} label="Load older messages" onLoad={page=>{followTail.current=false;setChildHistory(previous=>[...page.chat.messages,...previous].filter((message,index,all)=>all.findIndex(item=>item.id===message.id)===index));setChildBefore(page.hasEarlierMessages?page.nextMessageBefore ?? null:null);setHistoryLimit(value=>value+24);}}/>
          {detailError ? <p role="alert" className="text-sm text-destructive">Could not load history.</p> : null}
          {transcript.parts.length>historyLimit ? <button type="button" className="text-xs text-muted-foreground underline" onClick={()=>setHistoryLimit(value=>value+24)}>Load earlier activity</button> : null}
          {viewBlocks.map((block, index) => {
            if (block.type === "thinking") {
              return (
                <ThinkingBlock
                  key={`thinking-${index}`}
                  text={block.text}
                  done={displayedTool.status !== "running" || index < viewBlocks.length - 1}
                />
              );
            }
            if (block.type === "tools") {
              return (
                <ToolCallGroup
                  key={`tools-${block.tools?.[0]?.id ?? index}`}
                  tools={block.tools || []}
                  autoExpand={false}
                />
              );
            }
            if (!block.text) return null;
            return (
              <div
                key={`message-${index}`}
                className={cn(
                  "w-full",
                  block.role === "user"
                    ? "flex flex-col items-end gap-1"
                    : "text-[15px] leading-relaxed text-foreground/95",
                )}
              >
                {String(block.role ?? "").toLowerCase().includes("assistant") ? (
                  <div className="block w-full">
                    <Markdown content={block.text} />
                  </div>
                ) : (
                  <div className="max-w-[85%] space-y-2 rounded-xl bg-secondary/70 px-4 py-2.5 text-[15px] leading-relaxed">
                    <p className="whitespace-pre-wrap break-words">{block.text}</p>
                  </div>
                )}
              </div>
            );
          })}
          {!viewBlocks.length ? (
            <p className="text-sm text-muted-foreground">{tool.detail || (isSubchat && displayedTool.status !== "running" ? "No messages yet." : "Waiting for a response…")}</p>
          ) : null}
        </div> : null}
      </div>
      {canSend ? (
        <form className="mx-auto w-full max-w-2xl shrink-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 sm:px-6"
          onSubmit={event => { event.preventDefault(); void sendMessage(); }}>
          {sendStatus && <p role="status" className="mb-1 text-xs text-muted-foreground">{sendStatus}</p>}
          {sendError && <p role="alert" className="mb-1 text-sm text-destructive">{sendError}</p>}
          <div className="flex items-end gap-2 rounded-xl border bg-card p-2">
            <Textarea value={draft} onChange={event => setDraft(event.target.value)} rows={2} maxLength={100_000}
              className="max-h-36 min-h-12 flex-1 resize-none border-0 shadow-none"
              placeholder="Message this Sub-chat…" aria-label="Message this Sub-chat"
              onKeyDown={event => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
                  event.preventDefault(); void sendMessage();
                }
              }} />
            <Button type="submit" size="icon" className="size-11" disabled={sending || !draft.trim() || leaving} aria-label="Send message" title="Send message">
              {sending ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
            </Button>
          </div>
        </form>
      ) : ready && <p className="mx-auto w-full max-w-2xl px-4 pb-4 text-xs text-muted-foreground sm:px-6">Read-only preview.</p>}
    </section>
  );
}
