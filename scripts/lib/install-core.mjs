import fs from "node:fs";
import path from "node:path";

const SUPPORTED_PLATFORMS = {
  darwin: {
    osLabel: "macOS",
    bundleTarget: "app",
    requiredIconExt: ".icns",
  },
  win32: {
    osLabel: "Windows",
    bundleTarget: "nsis",
    requiredIconExt: ".ico",
  },
};

export function getUsageText() {
  return [
    "Usage: node scripts/install.mjs [options]",
    "",
    "Automatically builds and installs CP Editor as a native app for the current OS (macOS / Windows).",
    "",
    "Options:",
    "  --dir <path>   Custom install directory",
    "                 macOS default: /Applications (falls back to ~/Applications)",
    "                 Windows default: NSIS per-user folder (%LOCALAPPDATA%\\<ProductName>)",
    "  --skip-build   Skip `pnpm tauri build` and install from existing build artifacts",
    "  --open         Launch the native app right after installation",
    "  --dry-run      Print the installation plan without executing build or install steps",
    "  -h, --help     Show this help message",
  ].join("\n");
}

export function parseCliArgs(argv) {
  const options = {
    customDir: null,
    skipBuild: false,
    openAfter: false,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "-h":
      case "--help":
        options.help = true;
        break;
      case "--skip-build":
        options.skipBuild = true;
        break;
      case "--open":
        options.openAfter = true;
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "--dir": {
        const next = argv[i + 1];
        if (!next || next.startsWith("-")) {
          throw new Error("Missing directory path after --dir.");
        }
        options.customDir = next;
        i += 1;
        break;
      }
      default:
        throw new Error(`Unknown option: ${arg}\n\n${getUsageText()}`);
    }
  }

  return options;
}

export function getPlatformStrategy(platform) {
  const strategy = SUPPORTED_PLATFORMS[platform];
  if (!strategy) {
    throw new Error(
      `Unsupported OS '${platform}'. Automatic native installation supports macOS (darwin) and Windows (win32).`,
    );
  }
  return strategy;
}

export function loadAppMeta(projectRoot, fsApi = fs) {
  const tauriConfPath = path.join(projectRoot, "src-tauri", "tauri.conf.json");
  const cargoTomlPath = path.join(projectRoot, "src-tauri", "Cargo.toml");

  const conf = JSON.parse(fsApi.readFileSync(tauriConfPath, "utf8"));
  const cargoToml = fsApi.readFileSync(cargoTomlPath, "utf8");
  const pkgNameMatch = cargoToml.match(/^\s*name\s*=\s*"([^"]+)"/m);

  return {
    productName: conf.productName || "CP Editor",
    version: conf.version || "0.1.0",
    identifier: conf.identifier || "dev.cpeditor.app",
    binaryName: pkgNameMatch ? pkgNameMatch[1] : "cp-editor",
    bundleIcons: Array.isArray(conf.bundle?.icon) ? conf.bundle.icon : [],
  };
}

export function buildEnvWithCargo(baseEnv, platform, homeDir, fsApi = fs) {
  const env = { ...baseEnv };
  const pathKey =
    platform === "win32"
      ? Object.keys(env).find((k) => k.toLowerCase() === "path") || "Path"
      : "PATH";
  const sep = platform === "win32" ? ";" : ":";
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  const cargoBin = pathMod.join(homeDir, ".cargo", "bin");

  if (!fsApi.existsSync(cargoBin)) {
    return env;
  }

  const existing = (env[pathKey] || "").split(sep).filter(Boolean);
  const normalize = (p) => (platform === "win32" ? p.toLowerCase() : p);
  if (!existing.some((entry) => normalize(entry) === normalize(cargoBin))) {
    env[pathKey] = [cargoBin, ...existing].join(sep);
  }
  return env;
}

export function resolveMacInstallDir({ customDir, homeDir, isWritable }) {
  if (customDir) {
    return path.resolve(customDir);
  }
  const systemApps = "/Applications";
  if (isWritable(systemApps)) {
    return systemApps;
  }
  return path.posix.join(homeDir, "Applications");
}

export function findMacAppBundle(projectRoot, productName, fsApi = fs) {
  const macosDir = path.join(projectRoot, "src-tauri", "target", "release", "bundle", "macos");
  const expected = path.join(macosDir, `${productName}.app`);
  if (fsApi.existsSync(expected)) {
    return expected;
  }
  if (!fsApi.existsSync(macosDir)) {
    return null;
  }
  const candidate = fsApi
    .readdirSync(macosDir)
    .find((entry) => entry.toLowerCase().endsWith(".app"));
  return candidate ? path.join(macosDir, candidate) : null;
}

function pickNewestMatchingFile(dir, predicate, version, fsApi) {
  if (!fsApi.existsSync(dir)) {
    return null;
  }
  const entries = fsApi
    .readdirSync(dir)
    .filter(predicate)
    .map((name) => {
      const fullPath = path.join(dir, name);
      const stat = fsApi.statSync(fullPath);
      return {
        name,
        fullPath,
        versionMatch: version ? name.includes(`_${version}_`) : false,
        mtimeMs: stat.mtimeMs,
      };
    });

  if (entries.length === 0) {
    return null;
  }

  entries.sort((a, b) => {
    if (a.versionMatch !== b.versionMatch) {
      return a.versionMatch ? -1 : 1;
    }
    return b.mtimeMs - a.mtimeMs;
  });

  return entries[0].fullPath;
}

export function findWindowsInstaller(projectRoot, version, fsApi = fs) {
  const bundleRoot = path.join(projectRoot, "src-tauri", "target", "release", "bundle");
  const nsisDir = path.join(bundleRoot, "nsis");
  const nsisExe = pickNewestMatchingFile(
    nsisDir,
    (name) => name.toLowerCase().endsWith("-setup.exe") || name.toLowerCase().endsWith(".exe"),
    version,
    fsApi,
  );
  if (nsisExe) {
    return { kind: "nsis", installerPath: nsisExe };
  }

  const msiDir = path.join(bundleRoot, "msi");
  const msiFile = pickNewestMatchingFile(
    msiDir,
    (name) => name.toLowerCase().endsWith(".msi"),
    version,
    fsApi,
  );
  if (msiFile) {
    return { kind: "msi", installerPath: msiFile };
  }

  return null;
}

export function resolveWindowsExpectedExe({ customDir, localAppData, productName, binaryName }) {
  const exeName = `${binaryName}.exe`;
  if (customDir) {
    return path.win32.join(customDir, exeName);
  }
  if (!localAppData) {
    return null;
  }
  return path.win32.join(localAppData, productName, exeName);
}

export function buildWindowsInstallInvocation(artifact, resolvedCustomDir) {
  if (artifact.kind === "nsis") {
    if (resolvedCustomDir) {
      return {
        command: artifact.installerPath,
        args: ["/S", `/D=${resolvedCustomDir}`],
        windowsVerbatimArguments: true,
      };
    }
    return {
      command: artifact.installerPath,
      args: ["/S"],
      windowsVerbatimArguments: false,
    };
  }

  return {
    command: "msiexec.exe",
    args: ["/i", artifact.installerPath, "/passive", "/norestart"],
    windowsVerbatimArguments: false,
  };
}
