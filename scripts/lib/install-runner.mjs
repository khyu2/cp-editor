import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildEnvWithCargo,
  buildWindowsInstallInvocation,
  findMacAppBundle,
  findWindowsInstaller,
  getPlatformStrategy,
  loadAppMeta,
  resolveMacInstallDir,
  resolveWindowsExpectedExe,
} from "./install-core.mjs";

function isWritableDir(dirPath) {
  try {
    fs.accessSync(dirPath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function commandExists(command, args, env, platform) {
  const result = spawnSync(command, args, {
    env,
    stdio: "ignore",
    shell: platform === "win32",
  });
  return result.status === 0;
}

function runStepCommand(command, args, { cwd, env, shell = false, windowsVerbatimArguments = false }) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: "inherit",
    shell,
    windowsVerbatimArguments,
  });

  if (result.error) {
    throw new Error(`Failed to execute '${command}': ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`Command '${command} ${args.join(" ")}' exited with code ${result.status}.`);
  }
}

function assertNodeVersion() {
  const major = Number.parseInt(process.versions.node.split(".")[0], 10);
  if (Number.isNaN(major) || major < 18) {
    throw new Error(`Node.js >= 18 is required (current: v${process.versions.node}).`);
  }
}

function verifyPrerequisites({ platform, env }) {
  assertNodeVersion();

  const missing = [];
  if (!commandExists("pnpm", ["--version"], env, platform)) {
    missing.push("pnpm (install via `corepack enable` or `npm install -g pnpm`)");
  }
  if (!commandExists("cargo", ["--version"], env, platform)) {
    missing.push("Rust / Cargo (install from https://rustup.rs)");
  }
  if (platform === "darwin" && !commandExists("xcode-select", ["-p"], env, platform)) {
    missing.push("Xcode Command Line Tools (install via `xcode-select --install`)");
  }

  if (missing.length > 0) {
    throw new Error(
      `Missing required build toolchains:\n  - ${missing.join("\n  - ")}`,
    );
  }
}

function ensureDependenciesAndIcons({ projectRoot, env, platform, meta, strategy, dryRun }) {
  const tauriBin = path.join(
    projectRoot,
    "node_modules",
    ".bin",
    platform === "win32" ? "tauri.cmd" : "tauri",
  );
  if (!fs.existsSync(tauriBin)) {
    console.log("  -> node_modules not ready; running `pnpm install`...");
    if (!dryRun) {
      runStepCommand("pnpm", ["install"], {
        cwd: projectRoot,
        env,
        shell: platform === "win32",
      });
    }
  }

  const iconsDir = path.join(projectRoot, "src-tauri", "icons");
  const expectedIcon = path.join(iconsDir, `icon${strategy.requiredIconExt}`);
  const sourcePng = path.join(iconsDir, "icon.png");

  if (!fs.existsSync(expectedIcon) && fs.existsSync(sourcePng)) {
    console.log(`  -> Generating platform icon (${strategy.requiredIconExt}) via Tauri CLI...`);
    if (!dryRun) {
      runStepCommand("pnpm", ["tauri", "icon", "src-tauri/icons/icon.png"], {
        cwd: projectRoot,
        env,
        shell: platform === "win32",
      });
    }
  }
}

function stopRunningMacApp(destApp, identifier) {
  if (!fs.existsSync(destApp)) {
    return;
  }
  const binaryPrefix = path.join(destApp, "Contents", "MacOS");
  const running = spawnSync("pgrep", ["-f", binaryPrefix], { stdio: "ignore" });
  if (running.status !== 0) {
    return;
  }

  console.log("  -> Closing running app instance before replacing bundle...");
  spawnSync("osascript", ["-e", `tell application id "${identifier}" to quit`], {
    stdio: "ignore",
  });

  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const stillRunning = spawnSync("pgrep", ["-f", binaryPrefix], { stdio: "ignore" });
    if (stillRunning.status !== 0) {
      return;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
  }
  spawnSync("pkill", ["-TERM", "-f", binaryPrefix], { stdio: "ignore" });
}

function installOnMac({ projectRoot, meta, customDir, openAfter, dryRun }) {
  const targetDir = resolveMacInstallDir({
    customDir,
    homeDir: os.homedir(),
    isWritable: isWritableDir,
  });
  const destApp = path.join(targetDir, `${meta.productName}.app`);

  if (dryRun) {
    const plannedSrc = path.join(
      projectRoot,
      "src-tauri",
      "target",
      "release",
      "bundle",
      "macos",
      `${meta.productName}.app`,
    );
    console.log(`  [dry-run] Would copy '${plannedSrc}' -> '${destApp}' via ditto`);
    if (openAfter) {
      console.log(`  [dry-run] Would launch '${destApp}' via open`);
    }
    return destApp;
  }

  const srcApp = findMacAppBundle(projectRoot, meta.productName);
  if (!srcApp) {
    throw new Error(
      `Built macOS app bundle not found under src-tauri/target/release/bundle/macos. Run without --skip-build first.`,
    );
  }

  fs.mkdirSync(targetDir, { recursive: true });
  stopRunningMacApp(destApp, meta.identifier);

  if (fs.existsSync(destApp)) {
    fs.rmSync(destApp, { recursive: true, force: true });
  }

  runStepCommand("ditto", [srcApp, destApp], { cwd: projectRoot, env: process.env });
  spawnSync("xattr", ["-dr", "com.apple.quarantine", destApp], { stdio: "ignore" });

  if (openAfter) {
    spawnSync("open", [destApp], { stdio: "inherit" });
  }
  return destApp;
}

function installOnWindows({ projectRoot, meta, customDir, openAfter, env, dryRun }) {
  const expectedExe = resolveWindowsExpectedExe({
    customDir: customDir ? path.resolve(customDir) : null,
    localAppData: env.LOCALAPPDATA,
    productName: meta.productName,
    binaryName: meta.binaryName,
  });

  if (dryRun) {
    console.log(
      `  [dry-run] Would execute NSIS installer silently (/S${customDir ? ` /D=${path.resolve(customDir)}` : ""})`,
    );
    if (expectedExe) {
      console.log(`  [dry-run] Expected installed executable: ${expectedExe}`);
    }
    return expectedExe || `${meta.productName} (installed via Windows installer)`;
  }

  const artifact = findWindowsInstaller(projectRoot, meta.version);
  if (!artifact) {
    throw new Error(
      "Built Windows installer (.exe / .msi) not found under src-tauri/target/release/bundle. Run without --skip-build first.",
    );
  }

  spawnSync("taskkill.exe", ["/IM", `${meta.binaryName}.exe`, "/F"], { stdio: "ignore" });

  const resolvedCustomDir = customDir ? path.resolve(customDir) : null;
  const invocation = buildWindowsInstallInvocation(artifact, resolvedCustomDir);
  console.log(`  -> Running ${artifact.kind.toUpperCase()} installer: ${path.basename(artifact.installerPath)}`);
  runStepCommand(invocation.command, invocation.args, {
    cwd: projectRoot,
    env,
    shell: false,
    windowsVerbatimArguments: invocation.windowsVerbatimArguments,
  });

  if (openAfter && expectedExe && fs.existsSync(expectedExe)) {
    const child = spawn(expectedExe, [], {
      detached: true,
      stdio: "ignore",
      shell: false,
    });
    child.unref();
  }

  return expectedExe && fs.existsSync(expectedExe)
    ? expectedExe
    : `${meta.productName} (Start Menu / Apps & Features)`;
}

export function runInstall({ projectRoot, options, platform = process.platform }) {
  const strategy = getPlatformStrategy(platform);
  const meta = loadAppMeta(projectRoot);
  const env = buildEnvWithCargo(process.env, platform, os.homedir());

  console.log(`==> ${meta.productName} v${meta.version} native installer (${strategy.osLabel})`);

  console.log("[1/4] Checking environment prerequisites...");
  if (!options.dryRun) {
    verifyPrerequisites({ platform, env });
  } else {
    console.log("  [dry-run] Skipping live toolchain check.");
  }

  console.log("[2/4] Ensuring dependencies and platform icons...");
  ensureDependenciesAndIcons({
    projectRoot,
    env,
    platform,
    meta,
    strategy,
    dryRun: options.dryRun,
  });

  console.log(`[3/4] Building native ${strategy.osLabel} bundle (${strategy.bundleTarget})...`);
  if (options.skipBuild) {
    console.log("  -> Skipped (--skip-build).");
  } else if (options.dryRun) {
    console.log(`  [dry-run] Would run: pnpm tauri build --bundles ${strategy.bundleTarget}`);
  } else {
    runStepCommand("pnpm", ["tauri", "build", "--bundles", strategy.bundleTarget], {
      cwd: projectRoot,
      env,
      shell: platform === "win32",
    });
  }

  console.log(`[4/4] Installing native app on ${strategy.osLabel}...`);
  const installedTarget =
    platform === "darwin"
      ? installOnMac({
          projectRoot,
          meta,
          customDir: options.customDir,
          openAfter: options.openAfter,
          dryRun: options.dryRun,
        })
      : installOnWindows({
          projectRoot,
          meta,
          customDir: options.customDir,
          openAfter: options.openAfter,
          env,
          dryRun: options.dryRun,
        });

  console.log(`\nDone! ${meta.productName} installed to: ${installedTarget}`);
  if (platform === "darwin" && !options.openAfter) {
    console.log(`Launch via Spotlight/Launchpad or: open "${installedTarget}"`);
  }
}
