"use client";

import { memo, useCallback, useId, useMemo, useState, type CSSProperties } from "react";
import { brainPageHref, type BrainIndex } from "@/shared/contracts/note-brain";
import { useInfiniteViewport } from "@/shared/ui/use-infinite-viewport";
import { cn } from "@/shared/ui/utils";
import { layoutBrainGraph, type BrainPoint } from "./note-brain-graph-layout";
import styles from "./note-brain-graph.module.css";

type NodeLabel = BrainPoint & { title: string };
type GraphProps = { index: BrainIndex; openPage: (id: string) => void; selectBranch: (id: string | null) => void };

const panKeys: Record<string, BrainPoint> = {
  ArrowLeft: { x: 48, y: 0 }, ArrowRight: { x: -48, y: 0 },
  ArrowUp: { x: 0, y: 48 }, ArrowDown: { x: 0, y: -48 },
};
const nodeStyle = (tone: string, delay: number) => ({ "--tone": "var(--" + tone + ")", "--delay": delay + "ms" }) as CSSProperties;
const compact = (label: string, max: number) => label.length > max ? label.slice(0, max - 1).trimEnd() + "…" : label;

const GraphNodes = memo(function GraphNodes({ graph, openPage, selectBranch, onHover, onFocus }: {
  graph: ReturnType<typeof layoutBrainGraph>;
  openPage: GraphProps["openPage"];
  selectBranch: GraphProps["selectBranch"];
  onHover: (node: NodeLabel | null) => void;
  onFocus: (node: NodeLabel | null) => void;
}) {
  return <>
    <g className={styles.wires} aria-hidden="true" fill="none" pointerEvents="none">
      {graph.links.map(({a,b}) => <line key={a.id + ":" + b.id} className={styles.reference} x1={a.x} y1={a.y} x2={b.x} y2={b.y} vectorEffect="non-scaling-stroke" />)}
      {graph.branches.map(branch => <g key={branch.projectId ?? "global"} style={nodeStyle(branch.tone, 0)} className={styles.node}>
        <line x2={branch.x} y2={branch.y} className={styles.spoke} vectorEffect="non-scaling-stroke" />
        {branch.pages.map(page => <line key={page.id} x1={branch.x} y1={branch.y} x2={page.x} y2={page.y} className={styles.twig} vectorEffect="non-scaling-stroke" />)}
      </g>)}
    </g>
    <g className={styles.pop} aria-hidden="true">
      <circle r="13" className={styles.ring} strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <circle r="6" fill="currentColor" />
    </g>
    {graph.branches.map((branch, i) => <g key={branch.projectId ?? "global"} style={nodeStyle(branch.tone, 0)}>
      <a href="#note-brain-tree" aria-label={branch.name + " pages"} className={cn(styles.node, "cursor-pointer")} onClick={event => {
        event.preventDefault();
        selectBranch(branch.projectId);
      }} onFocus={event => { if (event.currentTarget.matches(":focus-visible")) onFocus({ ...branch, title: branch.name }); }}
        onBlur={() => onFocus(null)}>
        <g transform={`translate(${branch.x} ${branch.y})`}>
          <circle r="20" fill="transparent" />
          <circle r="13" className={styles.halo} vectorEffect="non-scaling-stroke" />
          <g className={styles.pop} style={nodeStyle(branch.tone, 45 + Math.min(i, 7) * 14)}>
            <circle r="8" className={styles.ring} vectorEffect="non-scaling-stroke" />
            <circle r="4" fill="currentColor" />
          </g>
          <text aria-hidden="true" y={branch.below ? 16 : -16} dy={branch.below ? ".75em" : "0"}
            style={{ fontSize: "var(--graph-label-size)", opacity: "var(--graph-label-opacity)" }}
            className={cn(styles.branchLink, "font-medium")} textAnchor="middle">{compact(branch.name, 20)}</text>
        </g>
      </a>
      {branch.pages.map((page, j) => <a key={page.id} href={brainPageHref(page.id)} aria-label={page.title}
        className={cn(styles.node, "cursor-pointer")}
        onPointerEnter={event => { if (event.pointerType !== "touch") onHover(page); }} onPointerLeave={() => onHover(null)}
        onFocus={event => { if (event.currentTarget.matches(":focus-visible")) onFocus(page); }} onBlur={() => onFocus(null)}
        onClick={event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          openPage(page.id);
        }}>
        <g transform={`translate(${page.x} ${page.y})`}>
          <circle r="14" fill="transparent" />
          <circle r="9" className={styles.halo} vectorEffect="non-scaling-stroke" />
          <circle r="4.25" fill="currentColor" className={styles.pop} style={nodeStyle(branch.tone, 108 + (Math.min(i, 7) + Math.min(j, 5)) * 10)} />
        </g>
      </a>)}
    </g>)}
  </>;
});

export function NoteBrainGraph({ index, openPage, selectBranch }: GraphProps) {
  const graph = useMemo(() => layoutBrainGraph(index), [index]);
  const { viewport, view, size, updateView, fit, zoom, panning, pointerHandlers } =
    useInfiniteViewport(graph.halfWidth * 2, graph.halfHeight * 2, true,
      { minimumZoom: 0.045, fitPadding: 20, maxFitZoom: 1.15, wheelZoom: true, refitOnResize: true });
  const [hovered, setHovered] = useState<NodeLabel | null>(null);
  const [focused, setFocused] = useState<NodeLabel | null>(null);
  const descriptionId = useId();
  // Keyboard focus follows the node if the user previously moved it outside the viewport.
  const focusNode = useCallback((node: NodeLabel | null) => {
    setFocused(node);
    if (!node) return;
    updateView(camera => {
      const x = camera.x + (graph.halfWidth + node.x) * camera.zoom;
      const y = camera.y + (graph.halfHeight + node.y) * camera.zoom;
      if (x >= 55 && x <= size.width - 55 && y >= 55 && y <= size.height - 70) return camera;
      return { ...camera, x: camera.x + size.width / 2 - x, y: camera.y + size.height / 2 - y };
    });
  }, [graph.halfWidth, graph.halfHeight, size.width, size.height, updateView]);
  const active = panning ? null : focused ?? hovered;
  const labelX = active ? view.x + (graph.halfWidth + active.x) * view.zoom : 0;
  const labelY = active ? view.y + (graph.halfHeight + active.y) * view.zoom : 0;
  const dotStep = Math.max(18, 30 * view.zoom);

  return <div className="relative min-h-0 flex-1">
    <p id={descriptionId} className="sr-only">Drag to move. Scroll or pinch to zoom. Arrow keys move; plus and minus zoom; Home fits the graph.</p>
    <div ref={viewport} role="region" aria-label="Note Brain connection graph" aria-describedby={descriptionId}
      tabIndex={0} {...pointerHandlers} onPointerDown={event => {
        if ((event.target as Element).closest("a")) return;
        setHovered(null);
        pointerHandlers.onPointerDown(event);
      }}
      onKeyDown={event => {
        if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return;
        const delta = panKeys[event.key];
        if (delta) updateView(previous => ({ ...previous, x: previous.x + delta.x, y: previous.y + delta.y }));
        else if (event.key === "=" || event.key === "+") zoom(1.25);
        else if (event.key === "-") zoom(1 / 1.25);
        else if (event.key === "Home" || event.key === "0") fit();
        else return;
        event.preventDefault();
      }}
      className={cn(styles.viewport, "absolute inset-0 touch-none select-none overflow-clip text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", panning ? "cursor-grabbing" : "cursor-grab")}
      style={{
        backgroundSize: `${dotStep}px ${dotStep}px`, backgroundPosition: `${view.x % dotStep}px ${view.y % dotStep}px`,
        "--graph-label-size": `${13 / view.zoom}px`,
        "--graph-label-opacity": Math.max(0, Math.min(1, (view.zoom - 0.49) * 10)),
      } as CSSProperties}>
      <svg className="block size-full" role="group" aria-label="Knowledge nodes" style={{ visibility: size.width ? "visible" : "hidden" }}>
        <g transform={`translate(${view.x + graph.halfWidth * view.zoom} ${view.y + graph.halfHeight * view.zoom}) scale(${view.zoom})`}>
          <GraphNodes graph={graph} openPage={openPage} selectBranch={selectBranch} onHover={setHovered} onFocus={focusNode} />
        </g>
      </svg>
      {active && labelX >= 0 && labelX <= size.width && labelY >= 0 && labelY <= size.height &&
        <span aria-hidden="true" className="pointer-events-none absolute z-10 max-w-[min(14rem,48%)] truncate rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm"
          style={{ top: Math.min(size.height - 31, labelY + 13), ...(labelX <= size.width / 2 ? { left: Math.max(8, labelX) } : { right: Math.max(8, size.width - labelX) }) }}>
          {active.title}
        </span>}
    </div>
    <div role="group" aria-label="Graph zoom controls" className="absolute right-3 bottom-3 flex items-center rounded-lg border border-border bg-background text-foreground sm:right-4 sm:bottom-4">
      <button type="button" className="grid size-11 cursor-pointer place-items-center rounded-l-lg text-base hover:bg-muted focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" aria-label="Zoom out" onClick={() => zoom(1 / 1.25)}>−</button>
      <button type="button" className="grid size-11 cursor-pointer place-items-center text-base hover:bg-muted focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" aria-label="Zoom in" onClick={() => zoom(1.25)}>+</button>
      <button type="button" className="h-11 cursor-pointer rounded-r-lg border-l border-border px-3 text-xs hover:bg-muted focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" aria-label="Fit graph" onClick={fit}>Fit</button>
    </div>
  </div>;
}
