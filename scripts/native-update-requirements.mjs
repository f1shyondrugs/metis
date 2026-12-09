import fs from "node:fs";
import path from "node:path";

const supported = ["bubblewrap", "claude-code"];

// Only IDs understood by this installed updater are accepted. The package
// never supplies a shell command, package name, path, or source to execute.
export function nativeLinuxRequirements(root, { legacy = true } = {}) {
  const file = path.join(root, "server-requirements.json");
  let stat;
  try { stat = fs.lstatSync(file); }
  catch (error) {
    if (error.code === "ENOENT" && legacy) return new Set(supported);
    throw error;
  }
  if (!stat.isFile() || stat.size > 4096) throw Error("Invalid native server requirements file");
  const input = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!input || input.schemaVersion !== 1 || !Array.isArray(input.linux) ||
      Object.keys(input).some(key => !["schemaVersion", "linux"].includes(key)) ||
      input.linux.some(id => !supported.includes(id)) ||
      new Set(input.linux).size !== input.linux.length ||
      (input.linux.includes("claude-code") && !input.linux.includes("bubblewrap"))) {
    throw Error("Unsupported native server requirements. No services were stopped.");
  }
  return new Set(input.linux);
}
