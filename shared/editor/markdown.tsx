"use client";

import {
  memo,
  createContext,
  createElement,
  Children,
  isValidElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type HTMLAttributes,
  type InputHTMLAttributes,
} from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import { StickyActions } from "@/shared/ui/sticky-actions";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import hljs from "highlight.js/lib/common";
import "katex/dist/katex.min.css";
import "highlight.js/styles/github-dark.css";
import { parseWorkspaceFileLink } from "@/shared/attachments/workspace-file-link";
import {CalendarEventCard} from "@/shared/references/calendar-event-card";
import {calendarEventEmbedId} from "@/shared/references/calendar-event-link";
import { internalLinkNavigation, parseInternalLink } from "@/shared/references/internal-link";
import { parseReferenceLink } from "@/shared/references/reference-link";
import { MarkdownSpan } from "@/shared/editor/markdown-span";
import { remarkChatIcons } from "@/shared/editor/markdown-icons";
import { markdownSourceTitle } from "@/shared/editor/markdown-source-title";
import { FileEmbed } from "@/shared/attachments/file-embed";
import { ImageViewer } from "@/shared/attachments/image-viewer";
import { NotesRichBlockPreview } from "@/shared/editor/rich-block-preview";
import { collectNotesMarkdownHeadings, type NotesHeading } from "@/shared/editor/notes-editor-headings";
import { FileLink } from "@/shared/attachments/file-link";
import { PublicMarkdownLink } from "@/shared/sharing/public-markdown-link";
import { usePublicMarkdownShare } from "@/shared/sharing/public-markdown-context";
import { publicMarkdownAssetUrl, publicMarkdownImageUrl, publicMarkdownLinkTarget, type PublicMarkdownShare } from "@/shared/sharing/public-markdown";
import { parseFileEmbed, isFileUrl, mimeTypeFromFileName } from "@/shared/attachments/file-types";
import { normalizeMath, splitStreamingMath } from "@/shared/visualization/math";
import { protectMathTablePipes, remarkMathTablePipes } from "@/shared/editor/markdown-math-tables";
import { LinkIcon } from "@/shared/references/link-icon";
import { LinkPreview } from "@/shared/references/link-preview";
import { useNotebookLink } from "@/shared/references/use-notebook-link";
import { ThinkingBlock } from "@/shared/editor/thinking-block";
import { GraphBoard } from "@/shared/visualization/graph-board";
import rehypeStreamingText from "@/shared/editor/rehype-streaming-text";
import { StreamingText } from "@/shared/editor/streaming-text-view";
import { appendStreamingArrival, initialStreamingArrival } from "@/shared/editor/streaming-text";
import type { PluggableList } from "unified";
import { ChartBoard } from "@/shared/visualization/chart-board";
import { HtmlEmbed } from "@/shared/forms/html-embed-view";
import { isHtmlEmbedLanguage } from "@/shared/forms/html-embed";
import { MermaidDiagram } from "@/shared/visualization/mermaid-diagram";
import { isChartSource } from "@/shared/visualization/chart-spec";
import { isGraphSource } from "@/shared/visualization/graph-spec";
import { isMermaidSource, wrapBareMermaid } from "@/shared/visualization/mermaid";
import { ExternalLink, Link2 } from "lucide-react";
import { decodeNotesSection, findNotesSection, scrollNotesSection } from "@/shared/editor/notes-section-navigation";
import { cn } from "@/shared/ui/utils";
import { STREAMING_RENDER_INTERVAL_MS, shouldFlushStreamingRender } from "@/shared/editor/streaming-render";

export { normalizeMath, splitStreamingMath } from "@/shared/visualization/math";

function MarkdownLink({
  href,
  children,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement>) {
  const fileLocation = parseWorkspaceFileLink(href);
  const isWebUrl = Boolean(href && /^https?:\/\//i.test(href));
  const notebook=useNotebookLink(href);
  const [hovered, setHovered] = useState(false);
  const [modifierHeld, setModifierHeld] = useState(false);
  useEffect(() => {
    if (!hovered) return;
    const updateModifier = (event: KeyboardEvent) => {
      if (event.key === "Control" || event.key === "Meta") setModifierHeld(true);
    };
    const clearModifier = (event: KeyboardEvent) => {
      if (event.key === "Control" || event.key === "Meta") setModifierHeld(false);
    };
    window.addEventListener("keydown", updateModifier);
    window.addEventListener("keyup", clearModifier);
    return () => {
      window.removeEventListener("keydown", updateModifier);
      window.removeEventListener("keyup", clearModifier);
    };
  }, [hovered]);
  if (fileLocation || (href && isFileUrl(href))) return <FileLink {...props} href={href}>{children}</FileLink>;
  const isSubagentUrl = Boolean(href && /^subagent:\/\//i.test(href));
  const internalTarget = parseInternalLink(href) || (notebook?.type==="note"?{kind:"note" as const,id:notebook.id,blockId:notebook.blockId}:null);
  const navigation = internalTarget ? internalLinkNavigation(internalTarget) : null;
  const sourceTitle = markdownSourceTitle(children);
  const link = (
    <a
      {...props}
      href={notebook ? href : navigation?.href || href}
      target={notebook?.type==="share"?"_blank":props.target}
      rel={notebook?.type==="share"?"noopener noreferrer":props.rel}
      data-source-citation={sourceTitle ? "" : undefined}
      className={cn(
        props.className,
        sourceTitle && "inline-flex items-center gap-1 rounded-full border border-border/60 bg-secondary/60 px-1.5 py-0.5 text-[11px] font-medium no-underline hover:bg-secondary",
      )}
      title={props.title}
      onClick={(event) => {
        if(internalTarget?.kind==="calendar-event"&&(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey))return;
        if(notebook&&(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey))return;
        if(notebook?.type==="share")return;
        if(href?.startsWith("#")){const id=decodeNotesSection(href);if(!id){event.preventDefault();return;}const target=findNotesSection(event.currentTarget.closest(".markdown-body") || event.currentTarget.closest("article") || document,id);if(target){event.preventDefault();scrollNotesSection(target);return;}}
        const reference=parseReferenceLink(href);
        if(reference){event.preventDefault();event.stopPropagation();window.dispatchEvent(new CustomEvent("ai-chat:open-reference",{detail:reference}));return;}
        if (navigation) {
          event.preventDefault();
          event.stopPropagation();
          window.dispatchEvent(new CustomEvent(navigation.event, { detail: navigation.detail }));
          return;
        }
        if (isSubagentUrl && href) {
          event.preventDefault();
          window.dispatchEvent(
            new CustomEvent("ai-chat:open-subagent", {
              detail: href.slice("subagent://".length),
            }),
          );
          return;
        }
        if (!isWebUrl || !href) return;
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          window.open(href, "_blank", "noopener,noreferrer");
          return;
        }
        event.preventDefault();
        window.dispatchEvent(new CustomEvent("ai-chat:open-browser", { detail: href }));
      }}
      onMouseEnter={(event) => {
        setHovered(true);
        setModifierHeld(event.ctrlKey || event.metaKey);
        props.onMouseEnter?.(event);
      }}
      onMouseLeave={(event) => {
        setHovered(false);
        setModifierHeld(false);
        props.onMouseLeave?.(event);
      }}
    >
      {!sourceTitle && <LinkIcon href={href} />}
      {sourceTitle ? (
        <>
          <LinkIcon href={href} className="!mr-0 !size-3" fallback={<Link2 className="size-full" />} />
          {sourceTitle}
        </>
      ) : children}
      {isWebUrl && hovered && modifierHeld ? (
        <ExternalLink className="ml-1 inline size-3.5 animate-in fade-in text-muted-foreground" aria-label="Ctrl-click opens in a new tab" />
      ) : null}
    </a>
  );
  return (isWebUrl || internalTarget || parseReferenceLink(href)) && href ? <LinkPreview href={href}>{link}</LinkPreview> : link;
}

const LinkedAssistantImage = createContext(false);

function InlineAssistantImage({ src, alt, title }: { src: string; alt?: string; title?: string }) {
  const linked = useContext(LinkedAssistantImage);
  const [open, setOpen] = useState(false);
  const label = alt || "Image";
  const image = <img src={src} alt={alt ?? "Image"} title={title} loading="lazy"
    referrerPolicy="no-referrer" className="inline-block h-auto max-h-[70dvh] max-w-full rounded-md object-contain" />;
  // An authored image link keeps its original destination; never nest a button in that link.
  if (linked) return image;
  return <ImageViewer image={open ? { src, alt: label } : null} onOpenChange={setOpen}
    trigger={<button type="button" aria-label={`Enlarge ${label}`}
      className="inline-block max-w-full cursor-zoom-in rounded-md text-left focus-visible:outline-2 focus-visible:outline-ring">{image}</button>}/>;
}

const markdownComponents = {
  a: MarkdownLink,
  span: MarkdownSpan,
};

export interface ThinkingSegment {
  kind: "text" | "thinking";
  text: string;
  complete?: boolean;
}

export function splitThinkingBlocks(content: string): ThinkingSegment[] {
  const tagPattern = /<\/?thinking\s*>/gi;
  const segments: ThinkingSegment[] = [];
  let cursor = 0;
  let mode: ThinkingSegment["kind"] = "text";
  let thinkingStart = -1;

  for (const match of content.matchAll(tagPattern)) {
    const index = match.index ?? 0;
    const tag = match[0];
    const isClosing = tag.startsWith("</");

    if (mode === "text" && !isClosing) {
      if (index > cursor) segments.push({ kind: "text", text: content.slice(cursor, index) });
      mode = "thinking";
      thinkingStart = index + tag.length;
      cursor = thinkingStart;
    } else if (mode === "thinking" && isClosing) {
      if (index > thinkingStart) {
        segments.push({ kind: "thinking", text: content.slice(thinkingStart, index), complete: true });
      }
      mode = "text";
      cursor = index + tag.length;
    }
  }

  if (mode === "thinking") {
    segments.push({ kind: "thinking", text: content.slice(thinkingStart), complete: false });
  } else if (cursor < content.length || segments.length === 0) {
    segments.push({ kind: "text", text: content.slice(cursor) });
  }

  return segments.filter((segment) => segment.text.length > 0 || segment.kind === "thinking");
}

function transformMarkdownUrl(url: string) {
  if (parseWorkspaceFileLink(url)) return url;
  if (parseReferenceLink(url) || parseInternalLink(url) || /^subagent:\/\//i.test(url)) return url;
  return defaultUrlTransform(url);
}

function CodeBlock({
  className,
  children,
  inline,
  editableFiles,
  streaming,
  notesHeadings,
  publicShare,
  node,
  ...props
}: HTMLAttributes<HTMLElement> & { inline?: boolean; editableFiles?: boolean; streaming?: boolean; notesHeadings?:NotesHeading[]; publicShare?: PublicMarkdownShare; node?:{position?:{start?:{offset?:number}}} }) {
  const code = String(children).replace(/\n$/, "");
  const isInline = inline ?? (!className && !code.includes("\n"));
  const fileRoot = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  if (isInline) {
    return (
      <code className={className} {...props}>
        {children}
      </code>
    );
  }
  const declaredLanguage = className?.match(/language-([\w-]+)/)?.[1];
  if(declaredLanguage==="calendar-event"&&!streaming){const id=calendarEventEmbedId(code);if(id)return <CalendarEventCard id={id}/>;}
  if (isHtmlEmbedLanguage(declaredLanguage)) return <HtmlEmbed source={code} streaming={streaming} />;
  if (declaredLanguage === "metis-block") return <NotesRichBlockPreview source={code} headings={notesHeadings} sourceOffset={node?.position?.start?.offset} publicShare={publicShare} />;
  const file = declaredLanguage === "file" ? parseFileEmbed(code) : null;
  if (file && publicShare) {
    const url = publicMarkdownAssetUrl(file.url, publicShare);
    return url ? <FileEmbed file={{...file, url}} resizable={false} className="my-2 min-h-40 rounded border border-border/40" /> : <span>{file.name} (file unavailable)</span>;
  }
  if (file && !editableFiles) return <FileLink href={file.url} file={file}>{file.name}</FileLink>;
  if (file) return <div ref={fileRoot} data-editor-control="file" onPointerDown={e=>e.stopPropagation()}>
    <FileEmbed file={file} className="my-2 min-h-40 rounded border border-border/40"
      onChange={editableFiles ? next => { fileRoot.current?.dispatchEvent(new CustomEvent("metis:markdown-embed-change", {bubbles:true,detail:{kind:"file",source:JSON.stringify(next)}})); } : undefined}
      onRemove={editableFiles ? () => { fileRoot.current?.dispatchEvent(new CustomEvent("metis:markdown-embed-change",{bubbles:true,detail:{kind:"file",source:""}})); } : undefined}/>
  </div>;
  if (isChartSource(declaredLanguage, code)) {
    return <ChartBoard code={code} language={declaredLanguage} readOnly={Boolean(publicShare)} />;
  }
  if (isGraphSource(declaredLanguage, code)) {
    return <GraphBoard code={code} language={declaredLanguage} readOnly={Boolean(publicShare)} />;
  }
  if (isMermaidSource(declaredLanguage, code)) {
    return <MermaidDiagram code={code} language={declaredLanguage} publicShare={Boolean(publicShare)} readOnly={!editableFiles} />;
  }
  const detectedLanguage =
    declaredLanguage && hljs.getLanguage(declaredLanguage)
      ? declaredLanguage
      : hljs.highlightAuto(code).language;
  const highlighted = detectedLanguage
    ? hljs.highlight(code, { language: detectedLanguage }).value
    : hljs.highlightAuto(code).value;
  return (
    <div className="markdown-code-container group">
      <pre className="markdown-code-block" {...props}>
        <div className="mb-1.5 flex min-h-8 items-center justify-between [@media(pointer:coarse)]:min-h-11 text-[10px] font-sans uppercase tracking-wide text-muted-foreground/70">
          <span>{detectedLanguage || "text"}</span>
        </div>
        <code
          className={className}
          dangerouslySetInnerHTML={{ __html: highlighted }}
        />
      </pre>
      <StickyActions className="markdown-code-toolbar">
        <button
          type="button"
          aria-label={copied ? "Code copied" : "Copy code"}
          className="pointer-events-auto min-h-8 min-w-11 rounded border border-border/50 bg-background/95 px-2 py-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11"
          onClick={() => {
            void navigator.clipboard.writeText(code).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1200);
            });
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </StickyActions>
    </div>
  );
}

function TaskCheckbox({
  interactive,
  checked,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { interactive?: boolean }) {
  const [value, setValue] = useState(Boolean(checked));
  useEffect(() => {
    setValue(Boolean(checked));
  }, [checked]);
  return (
    <input
      {...props}
      type="checkbox"
      checked={value}
      disabled={!interactive}
      contentEditable={false}
      onPointerDown={(event) => {
        event.stopPropagation();
        props.onPointerDown?.(event);
      }}
      onChange={(event) => {
        setValue(event.currentTarget.checked);

      }}
    />
  );
}

const EMPTY_NOTE_HEADINGS: NotesHeading[] = [];

function MarkdownHeading({ level, headings, node, children, ...props }: HTMLAttributes<HTMLHeadingElement> & {level:number;headings:NotesHeading[];node?:{position?:{start?:{offset?:number}}}}) {
  const heading = headings.find((heading) => heading.path === undefined && heading.sourceOffset === node?.position?.start?.offset);
  return createElement("h" + level,{...props,id:heading?.id,"data-section-slug":heading?.slug},heading?.slug ? createElement("span",{id:heading.slug,"aria-hidden":true}) : null,children);
}

export const Markdown = memo(function Markdown({
  content,
  streaming = false,
  interactiveTasks = false,
  thinkingDurationMs,
  editableFiles = false,
  publicShare: suppliedShare,
  inlineAssistantImages = false,
  animateText = streaming,
  initialBornAt,
}: {
  content: string;
  streaming?: boolean;
  interactiveTasks?: boolean;
  thinkingDurationMs?: number;
  editableFiles?: boolean;
  publicShare?: PublicMarkdownShare;
  inlineAssistantImages?: boolean;
  animateText?: boolean;
  initialBornAt?: number;
}) {
  const inheritedShare = usePublicMarkdownShare();
  const publicShare = inheritedShare || suppliedShare;
  const { ready, pending } = streaming ? splitStreamingMath(content) : { ready: normalizeMath(content), pending: "" };
  const protectedMath = useMemo(() => protectMathTablePipes(wrapBareMermaid(ready)), [ready]);
  const source = protectedMath.source;
  const noteHeadings = useMemo(() => { const headings = collectNotesMarkdownHeadings(source); return headings.length ? headings : EMPTY_NOTE_HEADINGS; }, [source]);
  const markdownComponentsWithCode = useMemo(() => ({
    ...markdownComponents,
    ...(publicShare ? { a: ({href, children, title, className}: AnchorHTMLAttributes<HTMLAnchorElement>) => <PublicMarkdownLink href={href || ""} share={publicShare} title={title} className={className}>{children}</PublicMarkdownLink> }
      : inlineAssistantImages ? { a: (props: AnchorHTMLAttributes<HTMLAnchorElement>) =>
        <LinkedAssistantImage.Provider value={true}><MarkdownLink {...props}/></LinkedAssistantImage.Provider> } : {}),
    pre: ({ children }: HTMLAttributes<HTMLPreElement>) => <>{children}</>,
    code: (props: HTMLAttributes<HTMLElement>) => <CodeBlock {...props} editableFiles={editableFiles && !publicShare} streaming={streaming} notesHeadings={noteHeadings} publicShare={publicShare}/>,
    h1: (props: HTMLAttributes<HTMLHeadingElement>) => <MarkdownHeading {...props} level={1} headings={noteHeadings}/>,
    h2: (props: HTMLAttributes<HTMLHeadingElement>) => <MarkdownHeading {...props} level={2} headings={noteHeadings}/>,
    h3: (props: HTMLAttributes<HTMLHeadingElement>) => <MarkdownHeading {...props} level={3} headings={noteHeadings}/>,
    h4: (props: HTMLAttributes<HTMLHeadingElement>) => <MarkdownHeading {...props} level={4} headings={noteHeadings}/>,
    h5: (props: HTMLAttributes<HTMLHeadingElement>) => <MarkdownHeading {...props} level={5} headings={noteHeadings}/>,
    h6: (props: HTMLAttributes<HTMLHeadingElement>) => <MarkdownHeading {...props} level={6} headings={noteHeadings}/>,
    img: (props: React.ImgHTMLAttributes<HTMLImageElement>) => {
      if (publicShare) {
        const src = typeof props.src === "string" ? publicMarkdownImageUrl(props.src, publicShare) : undefined;
        return src ? <img src={src} alt={props.alt || "Image"} title={props.title} loading="lazy" referrerPolicy="no-referrer" /> : <span>{props.alt || "Image unavailable"}</span>;
      }
      if (inlineAssistantImages) {
        return typeof props.src === "string" && props.src
          ? <InlineAssistantImage src={props.src} alt={props.alt} title={props.title} />
          : <span>{props.alt || "Image unavailable"}</span>;
      }
      return typeof props.src === "string" && isFileUrl(props.src) ? <FileEmbed file={{url:props.src,name:props.alt || "Image",mimeType:mimeTypeFromFileName(props.alt || "image.png")}} className="my-2 max-h-96"/> : <img {...props} alt={props.alt || "Image"}/>;
    },
    p: ({children}: HTMLAttributes<HTMLParagraphElement>) => !inlineAssistantImages && Children.toArray(children).some(child => isValidElement<{href?:string;src?:string}>(child) && isFileUrl(child.props.src || "")) ? <div className="my-2">{children}</div> : <p>{children}</p>,
    table: (props: HTMLAttributes<HTMLTableElement>) => <div className="max-w-full overflow-x-auto"><table {...props}/></div>,
    input: (props: InputHTMLAttributes<HTMLInputElement>) => (
      <TaskCheckbox {...props} interactive={interactiveTasks && !publicShare} />
    ),
  }), [editableFiles, inlineAssistantImages, interactiveTasks, noteHeadings, publicShare, streaming]);
  const [arrivalState, setArrivalState] = useState(() => initialStreamingArrival(source, Date.now(), initialBornAt));
  const arrival = appendStreamingArrival(arrivalState, source, Date.now());
  if (arrival !== arrivalState) setArrivalState(arrival);
  const [pendingState, setPendingState] = useState(() => initialStreamingArrival(pending, Date.now(), initialBornAt));
  const pendingArrival = appendStreamingArrival(pendingState, pending, Date.now());
  if (pendingArrival !== pendingState) setPendingState(pendingArrival);
  const rehypePlugins: PluggableList = [[rehypeKatex, { throwOnError: false, strict: "ignore" }]];
  if (animateText) rehypePlugins.push([rehypeStreamingText, { from: arrival.from, born: arrival.born, source }]);
  const thinkingSegments = splitThinkingBlocks(content);
  if (thinkingSegments.some((segment) => segment.kind === "thinking")) {
    return (
      <div className="markdown-body">
        {thinkingSegments.map((segment, index) =>
          segment.kind === "thinking" ? (
            <ThinkingBlock
              key={`thinking-${index}`}
              text={segment.text}
              done={Boolean(segment.complete)}
              durationMs={thinkingDurationMs}
            />
          ) : segment.text ? (
            <Markdown
              key={`text-${index}`}
              content={segment.text}
              streaming={streaming}
              animateText={animateText}
              initialBornAt={initialBornAt}
              interactiveTasks={interactiveTasks}
              editableFiles={editableFiles}
              publicShare={publicShare}
              inlineAssistantImages={inlineAssistantImages}
              thinkingDurationMs={thinkingDurationMs}
            />
          ) : null,
        )}
      </div>
    );
  }

  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath, [remarkMathTablePipes, {marker:protectedMath.marker}], remarkChatIcons]}
        rehypePlugins={rehypePlugins}
        urlTransform={publicShare ? (url, key) => (key === "src" ? publicMarkdownImageUrl(url, publicShare) : publicMarkdownLinkTarget(url, publicShare) ? url : undefined) || "" : (url, key) => inlineAssistantImages && key === "src" ? defaultUrlTransform(url) : transformMarkdownUrl(url)}
        components={markdownComponentsWithCode}
      >
        {source}
      </ReactMarkdown>
      {pending ? <span className="whitespace-pre-wrap text-muted-foreground/80">
        <StreamingText text={pending} initialFrom={pendingArrival.from} born={pendingArrival.born}/>
      </span> : null}
    </div>
  );
});

export const StreamingMarkdown = memo(function StreamingMarkdown({
  content,
  thinkingDurationMs,
  streaming = true,
  initialBornAt,
  inlineAssistantImages,
}: {
  content: string;
  thinkingDurationMs?: number;
  streaming?: boolean;
  initialBornAt?: number;
  inlineAssistantImages?: boolean;
}) {
  const [shown, setShown] = useState(content);
  const latestRef = useRef(content);
  const shownRef = useRef(shown);
  const timerRef = useRef<number | null>(null);
  latestRef.current = content;
  shownRef.current = shown;

  useEffect(() => {
    const next = latestRef.current;
    const current = shownRef.current;
    if (next === current) return;
    if (!streaming || shouldFlushStreamingRender(current, next)) {
      if (timerRef.current != null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      setShown(next);
      return;
    }
    if (timerRef.current != null) return;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setShown(latestRef.current);
    }, STREAMING_RENDER_INTERVAL_MS);
  }, [content, streaming]);

  useEffect(() => () => {
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
  }, []);

  return <Markdown content={streaming ? shown : content} streaming={streaming} animateText initialBornAt={initialBornAt} thinkingDurationMs={thinkingDurationMs} inlineAssistantImages={inlineAssistantImages} />;
}, (previous, next) =>
  // initialBornAt only seeds the arrival state on mount. Ignoring later values
  // keeps finished text blocks from re-parsing whenever their message grows.
  previous.content === next.content && previous.streaming === next.streaming
  && previous.thinkingDurationMs === next.thinkingDurationMs && previous.inlineAssistantImages === next.inlineAssistantImages);
