import { Agent, request as httpsRequest } from "node:https";
import { resolvePublicBrowserAddress } from "./public-proxy";

const zohoMailOrigin = "https://mail.zoho.eu";
const zohoStaticOrigin = "https://static.zohocdn.com";
const maxAssetBytes = 4 * 1024 * 1024;
const agent = new Agent({ maxSockets: 6, keepAlive: false });

type AssetKind = "script" | "stylesheet";
type Asset = { url: URL; kind: AssetKind };

// This does not add a credential, navigation or SSO origin. The only eligible
// requests are public JS/CSS used to bootstrap the observed Zoho EU mail page.
export function protectedBootstrapAsset(input: {
  frameUrl: string;
  url: string;
  method: string;
  resourceType: string;
  mainFrame: boolean;
  hasBody: boolean;
}): Asset | null {
  if (!input.mainFrame || input.hasBody || input.method !== "GET" || input.url.length > 512) return null;
  if (input.resourceType !== "script" && input.resourceType !== "stylesheet") return null;
  try {
    const frame = new URL(input.frameUrl);
    const url = new URL(input.url);
    if (frame.origin !== zohoMailOrigin || !frame.pathname.startsWith("/zm/") ||
        url.origin !== zohoStaticOrigin || url.href !== input.url ||
        url.username || url.password || url.search || url.hash ||
        !/^\/zmail\/(?:[A-Za-z0-9._-]+\/){0,12}[A-Za-z0-9._-]+$/.test(url.pathname)) return null;
    const validExtension = input.resourceType === "script" ? /\.(?:js|mjs)$/ : /\.css$/;
    return validExtension.test(url.pathname) ? { url, kind: input.resourceType } : null;
  } catch {
    return null;
  }
}

export function protectedBootstrapResponseHeaders(kind: AssetKind, incoming: Record<string, string | string[] | undefined>) {
  const type = incoming["content-type"];
  const encoding = incoming["content-encoding"];
  if (typeof type !== "string" || (encoding !== undefined && encoding !== "identity")) return null;
  const mime = type.split(";")[0].trim().toLowerCase();
  if (kind === "script" ? !/^(?:text|application)\/(?:x-)?javascript$/.test(mime) : mime !== "text/css") return null;
  const headers: Record<string, string> = { "content-type": type, "x-content-type-options": "nosniff" };
  const allowedOrigin = incoming["access-control-allow-origin"];
  if (allowedOrigin === "*" || allowedOrigin === zohoMailOrigin) headers["access-control-allow-origin"] = allowedOrigin;
  return headers;
}

export async function fetchProtectedBootstrapAsset(asset: Asset): Promise<{ body: Buffer; headers: Record<string, string> } | null> {
  const signal = AbortSignal.timeout(6_000);
  try {
    const address = await resolvePublicBrowserAddress(asset.url.hostname);
    signal.throwIfAborted();
    // Fresh HTTPS request with fixed headers, no browser cookies, auth, Referer,
    // tenant or user identifiers, request body, or redirect following.
    return await new Promise((resolve, reject) => {
      const request = httpsRequest(asset.url, {
        method: "GET",
        signal,
        agent,
        family: 4,
        lookup: (_host, _options, callback) => callback(null, address, 4),
        headers: { "Accept-Encoding": "identity", Origin: zohoMailOrigin },
      }, response => {
        void (async () => {
          const headers = protectedBootstrapResponseHeaders(asset.kind, response.headers);
          if (response.statusCode !== 200 || !headers ||
              Number(response.headers["content-length"] ?? 0) > maxAssetBytes) {
            response.destroy();
            return resolve(null);
          }
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of response) {
            if (!Buffer.isBuffer(chunk) || (size += chunk.length) > maxAssetBytes) {
              response.destroy();
              return resolve(null);
            }
            chunks.push(chunk);
          }
          resolve({ body: Buffer.concat(chunks, size), headers });
        })().catch(reject);
      });
      request.once("error", reject);
      request.end();
    });
  } catch {
    return null;
  }
}
