// Called only after the platform installer has verified the published archive.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { atomicJson, packageAssetName, validatePackage, waitForPackageHealth } from "./package-update-core.mjs";

export const bootstrapNodePath = process.platform === "win32" ? ".runtime/node.exe" : ".runtime/bin/node";

export function installInitialPackage(payload, destination, tag) {
  packageAssetName(tag);
  const manifest = validatePackage(payload, { tag });
  const build = JSON.parse(fs.readFileSync(path.join(payload, ".next/release-manifest.json"), "utf8"));
  if (!/^[a-f0-9]{40}$/i.test(manifest.commit) || build.tag !== tag || build.commit !== manifest.commit) {
    throw Error("Native package has inconsistent release metadata");
  }
  if (Number(process.versions.node.split(".")[0]) !== manifest.nodeMajor) throw Error("Wrong bootstrap Node version");
  // Let the preflight process exit before moving the payload: Windows keeps
  // a loaded native addon open for as long as its process is alive.
  execFileSync(process.execPath, ["-e", "require('node:sqlite'); require('node-pty'); require.resolve('tsx')"], {
    cwd: payload, timeout: 30_000, windowsHide: true,
  });

  destination = path.resolve(destination);
  const stage = fs.mkdtempSync(path.join(path.dirname(destination), ".metis-bootstrap-"));
  const slot = tag + "-" + process.platform + "-" + process.arch + "-initial";
  try {
    const target = path.join(stage, ".metis-releases", slot);
    const bootstrapNode = path.join(stage, bootstrapNodePath);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 });
    fs.mkdirSync(path.dirname(bootstrapNode), { recursive: true });
    fs.mkdirSync(path.join(stage, "scripts"));
    fs.mkdirSync(path.join(stage, "install"));
    const uninstall = { linux: "uninstall.sh", darwin: "uninstall-macos.sh", win32: "uninstall.ps1" }[process.platform];
    for (const file of ["scripts/run-installed-service.cjs", "install/" + uninstall]) {
      fs.copyFileSync(path.join(payload, file), path.join(stage, file));
    }
    const bundledNode = path.join(payload, ".runtime", process.platform === "win32" ? "node.exe" : "node");
    // On the same filesystem a hard link costs no extra disk and stays valid
    // even after the initial release is pruned. Fall back to an independent copy.
    try { fs.linkSync(bundledNode, bootstrapNode); }
    catch { fs.copyFileSync(bundledNode, bootstrapNode); }
    fs.chmodSync(payload, 0o755);
    fs.renameSync(payload, target);
    atomicJson(path.join(stage, ".metis-release.json"), { schemaVersion: 1, active: slot, previous: null });
    fs.chmodSync(stage, 0o755);
    if (fs.existsSync(destination)) {
      if (!fs.lstatSync(destination).isDirectory()) throw Error("Installation directory must not be a symlink or file");
      fs.rmdirSync(destination); // Fails without modifying any nonempty installation.
    }
    fs.renameSync(stage, destination);
    return path.join(destination, ".metis-releases", slot);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

// Node resolves an ES module's real path; argv can still contain an alias
// (for example macOS's /var → /private/var).
if (process.argv[1] && fs.existsSync(process.argv[1]) &&
    fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [destination, tag] = process.argv.slice(2);
  const payload = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  if (destination === "--health") {
    const manifest = JSON.parse(fs.readFileSync(path.join(payload, "package-manifest.json"), "utf8"));
    if (!await waitForPackageHealth(tag, manifest)) {
      throw Error("Metis did not serve the expected release, worker, gateway and browser asset");
    }
    console.log("NATIVE_INSTALL_SERVING " + manifest.tag + " " + manifest.commit);
  } else {
    if (!destination || !tag) throw Error("Expected installation directory and published tag");
    console.log(installInitialPackage(payload, destination, tag));
  }
}
