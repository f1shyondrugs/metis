// Copies the skills shipped in the read-only package into the writable skill root.
// Skills the user edited or deleted are left alone.
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const PARENTS = [".agents/skills", "skills/manual", "skills/bundled"];

function log(code, detail) {
  console.log(`${new Date().toISOString()} [metis-seed-skills] ${code} ${detail}`);
}

function hashTree(root) {
  const hash = createHash("sha256");
  const walk = (relative) => {
    const absolute = path.join(root, relative);
    const info = lstatSync(absolute);
    if (info.isDirectory()) {
      for (const name of readdirSync(absolute).sort()) walk(path.join(relative, name));
      return;
    }
    hash.update(`${relative}\0`);
    hash.update(info.isSymbolicLink() ? readlinkSync(absolute) : readFileSync(absolute));
    hash.update("\0");
  };
  walk("");
  return hash.digest("hex");
}

function readJson(file, fallback) {
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : fallback;
}

function writeJson(file, value) {
  writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

function copySkill(source, target) {
  const temporary = `${target}.seed-tmp`;
  rmSync(temporary, { recursive: true, force: true });
  cpSync(source, temporary, { recursive: true, verbatimSymlinks: true });
  rmSync(target, { recursive: true, force: true });
  renameSync(temporary, target);
}

function seed(packageRoot, skillRoot) {
  mkdirSync(skillRoot, { recursive: true, mode: 0o700 });
  const stateFile = path.join(skillRoot, ".seed-state.json");
  const state = readJson(stateFile, { skills: {}, lockIds: [] });
  const counts = { added: 0, updated: 0, kept: 0 };

  for (const parent of PARENTS) {
    const sourceParent = path.join(packageRoot, parent);
    if (!existsSync(sourceParent)) continue;
    mkdirSync(path.join(skillRoot, parent), { recursive: true, mode: 0o700 });
    for (const entry of readdirSync(sourceParent, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const key = `${parent}/${entry.name}`;
      const source = path.join(sourceParent, entry.name);
      const target = path.join(skillRoot, key);
      const shipped = hashTree(source);
      const seeded = state.skills[key];
      if (!existsSync(target)) {
        if (seeded) continue; // deleted by the user
        copySkill(source, target);
        counts.added += 1;
      } else {
        const current = hashTree(target);
        if (current !== shipped) {
          if (current !== seeded) {
            counts.kept += 1; // edited by the user
            continue;
          }
          copySkill(source, target);
          counts.updated += 1;
        }
      }
      state.skills[key] = shipped;
    }
  }

  const shippedLock = readJson(path.join(packageRoot, "skills-lock.json"), { version: 1, skills: {} });
  const lockFile = path.join(skillRoot, "skills-lock.json");
  const lock = readJson(lockFile, { version: shippedLock.version || 1, skills: {} });
  lock.skills ||= {};
  const known = new Set(state.lockIds);
  for (const [id, record] of Object.entries(shippedLock.skills || {})) {
    if (!known.has(id) && !lock.skills[id]) lock.skills[id] = record;
    known.add(id);
  }
  writeJson(lockFile, lock);
  state.lockIds = [...known].sort();
  writeJson(stateFile, state);
  log("SEED_DONE", `added=${counts.added} updated=${counts.updated} kept=${counts.kept}`);
}

const [packageRoot, skillRoot] = process.argv.slice(2);
try {
  if (!packageRoot || !skillRoot) throw new Error("usage: seed-skills.mjs <package-root> <skill-root>");
  seed(path.resolve(packageRoot), path.resolve(skillRoot));
} catch (error) {
  log("SEED_FAILED", `code=${error.code || error.name} cause=${JSON.stringify(error.message)}`);
  process.exit(1);
}
