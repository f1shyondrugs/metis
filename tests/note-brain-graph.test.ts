import assert from "node:assert/strict";
import test from "node:test";
import { layoutBrainGraph } from "../features/notebooks/note-brain-graph-layout";
import { viewAfterWheel } from "../shared/ui/infinite-viewport";
import type { BrainBranch } from "../shared/contracts/note-brain";

const branch = (id: string | null, count = 0): BrainBranch => ({
  projectId: id, name: id ?? "Global",
  pages: Array.from({ length: count }, (_, n) => ({ id: (id ?? "global") + n, title: "Test note " + n, projectId: id })),
});

test("Global is directly above the hub, independently of project order", () => {
  const { branches } = layoutBrainGraph({ branches: [branch("alpha", 1), branch(null, 2), branch("beta", 3)], edges: [] });
  assert.equal(branches[0].projectId, null);
  assert.ok(Math.abs(branches[0].x) < 1e-8 && branches[0].y < 0);
  assert.ok(branches[1].x > 0 && branches[2].x < 0);
  assert.ok(branches[0].pages.every(page => page.y < branches[0].y));
});

test("dense graphs keep all authorized nodes in distinct positions inside fit bounds", () => {
  const branches = [branch(null, 18), ...Array.from({ length: 14 }, (_, i) => branch("project-" + i + "-", 23))];
  const layout = layoutBrainGraph({ branches, edges: [{ from: "global0", to: "project-13-22" }, { from: "global0", to: "unknown" }] });
  const points = layout.branches.flatMap(item => [item, ...item.pages]);
  assert.equal(points.length, 15 + 18 + 14 * 23);
  assert.equal(new Set(points.map(item => item.x.toFixed(5) + ":" + item.y.toFixed(5))).size, points.length);
  for (const point of points) {
    assert.ok(Math.abs(point.x) < layout.halfWidth && Math.abs(point.y) < layout.halfHeight);
  }
  assert.deepEqual(layout.links.map(({a,b}) => [a.id,b.id]), [["global0","project-13-22"]]);
});

test("page constellations do not snap to six-column rows or reshuffle on reload", () => {
  const b=branch(null,48);
  const a=layoutBrainGraph({branches:[b],edges:[]}).branches[0];
  const reordered=layoutBrainGraph({branches:[{...b,pages:[...b.pages].reverse()}],edges:[]}).branches[0];
  assert.deepEqual(a.pages,reordered.pages);
  assert(new Set(a.pages.map(p=>Math.round(p.y))).size>25);
  for (let i=0;i<a.pages.length;i++)for(let j=0;j<i;j++)
    assert(Math.hypot(a.pages[i].x-a.pages[j].x,a.pages[i].y-a.pages[j].y)>12);
});

test("empty graph has finite fit bounds", () => {
  const { branches, links, halfWidth, halfHeight } = layoutBrainGraph({ branches: [], edges: [] });
  assert.deepEqual([branches, links], [[], []]);
  assert.ok(halfWidth > 0 && halfHeight > 0 && Number.isFinite(halfWidth + halfHeight));
});

test("graph wheel zoom preserves the point under the pointer and keeps horizontal pan", () => {
  const initial = { x: 27, y: -280, zoom: 1.15 };
  const anchor = { x: 139, y: 223 };
  const wheel = { deltaX: 0, deltaY: 72, deltaMode: 0, ctrlKey: false, metaKey: false };
  const next = viewAfterWheel(initial, wheel, anchor, 600, 0.045, true);
  assert.ok(next.zoom < initial.zoom);
  assert.ok(Math.abs((anchor.x - next.x) / next.zoom - (anchor.x - initial.x) / initial.zoom) < 1e-9);
  assert.ok(Math.abs((anchor.y - next.y) / next.zoom - (anchor.y - initial.y) / initial.zoom) < 1e-9);
  assert.deepEqual(viewAfterWheel(initial, { ...wheel, deltaX: 90 }, anchor, 600, 0.045, true), { x: -63, y: -352, zoom: initial.zoom });
  assert.deepEqual(viewAfterWheel(initial, { ...wheel, shiftKey: true }, anchor, 600, 0.045, true), { x: 27, y: -352, zoom: initial.zoom });
  assert.deepEqual(viewAfterWheel(initial, wheel, anchor, 600), { x: 27, y: -352, zoom: initial.zoom });
});
