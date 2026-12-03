#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import { configuredScraperNetwork } from "../shared/contracts/local-service-ports.mjs";

export function renderScraperNetworkEnv(dotenv) {
  const { host, port } = configuredScraperNetwork(parseEnv(dotenv));
  return `METIS_SCRAPER_HOST=${host}\nMETIS_SCRAPER_PORT=${port}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error("Usage: node scripts/render-scraper-network-env.mjs /path/to/.env");
    process.stdout.write(renderScraperNetworkEnv(readFileSync(process.argv[2], "utf8")));
  } catch {
    // Never print .env contents or parser errors that could contain a credential.
    process.stderr.write("Invalid or unreadable scraper network configuration.\n");
    process.exitCode = 1;
  }
}
