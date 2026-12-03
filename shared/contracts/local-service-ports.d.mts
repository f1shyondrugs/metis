type Env = Readonly<Record<string, string | undefined>>;
export function configuredTcpPort(name: string, fallback: number, env?: Env): number;
export function configuredScraperNetwork(env?: Env): { host: string; port: number };
export function localServiceUrl(kind: "search" | "fetch" | "scraperSearch" | "context", env?: Env): string;
