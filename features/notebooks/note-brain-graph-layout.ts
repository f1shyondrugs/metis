import type { BrainIndex, BrainPage } from "@/shared/contracts/note-brain";

export type BrainPoint = { x: number; y: number };

const projectTones = ["slate", "amber", "mauve", "sage"] as const;

export function layoutBrainGraph(index: BrainIndex) {
  const personal = index.branches.find(branch => branch.projectId === null);
  const projects = index.branches.filter(branch => branch.projectId !== null);
  const projectInset = projects.length < 3 ? Math.PI * 0.63 : Math.PI / 3;
  const step = (2 * Math.PI - 2 * projectInset) / Math.max(1, projects.length - 1);
  const radius = Math.max(132, 108 / Math.sin(step / 2));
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
    return {
      ...point(radius), projectId: branch.projectId, name: branch.name, tone, below: sin < 0,
      pages: branch.pages.map((page, i) => {
        const row = Math.floor(i / 6), count = Math.min(6, branch.pages.length - row * 6);
        const tangent = (i % 6 - (count - 1) / 2) * 32;
        const node = { ...page, ...point(radius + 62 + 38 * row, tangent) };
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
