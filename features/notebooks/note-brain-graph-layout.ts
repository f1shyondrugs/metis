import type { BrainIndex, BrainPage } from "@/shared/contracts/note-brain";

export type BrainPoint = { x: number; y: number };

const projectTones = ["slate", "amber", "mauve", "sage"] as const;

// A stable seed keeps the constellation still across refreshes and unrelated text edits.
function phase(key: string) {
  let hash = 2166136261;
  for (const c of key) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return ((hash >>> 0) / 4294967296) * 2 * Math.PI;
}
const goldenAngle = Math.PI * (3 - Math.sqrt(5));
export function layoutBrainGraph(index: BrainIndex) {
  const personal = index.branches.find(branch => branch.projectId === null);
  const projects = index.branches.filter(branch => branch.projectId !== null);
  const projectInset = projects.length < 3 ? Math.PI * 0.63 : Math.PI / 3;
  const step = (2 * Math.PI - 2 * projectInset) / Math.max(1, projects.length - 1);
  const widest = index.branches.reduce((w,b)=>Math.max(w,18*Math.sqrt(b.pages.length)),0);
  const radius = Math.max(132, (widest + 28) / Math.max(0.01, Math.sin(step / 2)));
  const sectors = [
    ...(personal ? [{ branch: personal, angle: -Math.PI / 2, tone: "global" as const }] : []),
    ...projects.map((branch, i) => ({
      branch,
      angle: projects.length === 1 ? Math.PI / 2 : -Math.PI / 2 + projectInset + step * i,
      tone: projectTones[i % projectTones.length],
    })),
  ];
  let halfWidth = 202, halfHeight = 210;
  const points = new Map<string, BrainPage & BrainPoint>();
  const branches = sectors.map(({ branch, angle, tone }) => {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const point = (r: number, tangent = 0) => {
      const x = r * cos - tangent * sin, y = r * sin + tangent * cos;
      halfWidth = Math.max(halfWidth, Math.abs(x) + 52);
      halfHeight = Math.max(halfHeight, Math.abs(y) + 36);
      return { x, y };
    };
    const cloud = 18 * Math.sqrt(branch.pages.length);
    const rotation = phase(branch.projectId ?? "global");
    return {
      ...point(radius), projectId: branch.projectId, name: branch.name, tone, below: sin < 0,
      pages: [...branch.pages].sort((a,b)=>a.id.localeCompare(b.id,"en")).map((page, i) => {
        const angle = rotation + i * goldenAngle;
        const distance = 18 * Math.sqrt(i + 0.4);
        const jitter = phase(page.id);
        const tangent = distance * Math.sin(angle) + 2.5 * Math.sin(jitter);
        const outward = 34 + 0.82 * (cloud + distance * Math.cos(angle)) + 2.5 * Math.cos(jitter);
        const node = { ...page, ...point(radius + outward, tangent) };
        points.set(page.id, node);
        return node;
      }),
    };
  });
  const links = index.edges.flatMap(({ from, to }) => {
    const a = points.get(from), b = points.get(to);
    return a && b ? [{ a, b }] : [];
  });
  return { branches, links, halfWidth, halfHeight };
}
