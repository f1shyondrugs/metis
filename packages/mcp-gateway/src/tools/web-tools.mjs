// Web search/fetch and Context7 documentation tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { localWebSearch } from "./research/local-search.mjs";
import { localWebFetch } from "./research/local-scraper.mjs";
import { asText } from "../dispatch/result-helpers.mjs";
import { returnChildResult, callChild } from "../registry/child-registry.mjs";

async function handle_web_search(args, ctx) {
  const toolArgs = { query: args.query, numResults: Number(args.num_results || 10) };
  try {
    return asText(await localWebSearch({ query: args.query, numResults: toolArgs.numResults }));
  } catch (localError) {
    try {
      return returnChildResult(await callChild("exa", "web_search_exa", toolArgs));
    } catch (remoteError) {
      return asText({
        ok: false,
        query: args.query,
        source: "none",
        errors: [
          { source: "local-searxng", error: localError.message },
          { source: "exa", error: remoteError.message },
        ],
      });
    }
  }
}

async function handle_web_fetch(args, ctx) {
  const toolArgs = { urls: args.urls || [args.url] };
  try {
    const local = await localWebFetch({ urls: toolArgs.urls, ...(args.maxChars ? { maxChars: args.maxChars } : {}) });
    const successful = local.results?.filter((item) => item.ok) || [];
    const browserRequired = local.results?.filter((item) => item.requiresBrowser) || [];
    // A protected/login result is not an excuse to try stealth bypasses.
    // Surface the routing hint so the agent moves to the owner's persistent
    // Metis browser, where real authenticated state and user-visible actions live.
    if (browserRequired.length) return asText(local);
    if (successful.length === toolArgs.urls.length) return asText(local);
    // Partial static extraction: keep successful local pages and ask Exa only
    // as a public-content fallback for failures. This avoids throwing away
    // the fast local result while keeping web_fetch resilient.
    try {
      const remote = await callChild("exa", "web_fetch_exa", {
        urls: local.results.filter((item) => !item.ok).map((item) => item.url),
      });
      return asText({ ...local, fallback: "exa", exa: remote });
    } catch (remoteError) {
      return asText({ ...local, fallback: "none", fallbackError: remoteError.message });
    }
  } catch (localError) {
    try {
      return returnChildResult(await callChild("exa", "web_fetch_exa", toolArgs));
    } catch (remoteError) {
      return asText({
        ok: false,
        source: "none",
        errors: [
          { source: "local-scrapling-static", error: localError.message },
          { source: "exa", error: remoteError.message },
        ],
      });
    }
  }
}

async function handle_context7_resolve(args, ctx) {
  return returnChildResult(await callChild("context7", "resolve-library-id", { libraryName: args.library_name, query: args.query }));
}

async function handle_context7_query(args, ctx) {
  return returnChildResult(await callChild("context7", "query-docs", { libraryId: args.library_id, query: args.query }));
}

export const webToolsHandlers = {
  web_search: handle_web_search,
  web_fetch: handle_web_fetch,
  context7_resolve: handle_context7_resolve,
  context7_query: handle_context7_query,
};
