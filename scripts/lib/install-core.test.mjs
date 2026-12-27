import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildEnvWithCargo,
  buildWindowsInstallInvocation,
  findMacAppBundle,
  findWindowsInstaller,
  getPlatformStrategy,
  loadAppMeta,
  parseCliArgs,
  resolveMacInstallDir,
  resolveWindowsExpectedExe,
} from "./install-core.mjs";

const tempDirs = [];

function createTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cp-editor-install-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe("parseCliArgs", () => {
  it("parses supported options", () => {
    expect(parseCliArgs(["--skip-build", "--open", "--dry-run", "--dir", "/tmp/apps"])).toEqual({
      customDir: "/tmp/apps",
      skipBuild: true,
      openAfter: true,
      dryRun: true,
      help: false,
    });
  });

  it("throws on missing --dir argument or unknown flag", () => {
    expect(() => parseCliArgs(["--dir"])).toThrow(/Missing directory path/);
    expect(() => parseCliArgs(["--dir", "--open"])).toThrow(/Missing directory path/);
    expect(() => parseCliArgs(["--bogus"])).toThrow(/Unknown option/);
  });
});

describe("getPlatformStrategy", () => {
  it("returns native bundle targets for macOS and Windows", () => {
    expect(getPlatformStrategy("darwin")).toEqual({
      osLabel: "macOS",
      bundleTarget: "app",
      requiredIconExt: ".icns",
    });
    expect(getPlatformStrategy("win32")).toEqual({
      osLabel: "Windows",
      bundleTarget: "nsis",
      requiredIconExt: ".ico",
    });
    expect(() => getPlatformStrategy("linux")).toThrow(/Unsupported OS/);
  });
});

describe("loadAppMeta", () => {
  it("reads productName, version, identifier, and binaryName from repository config", () => {
    const repoRoot = path.resolve(import.meta.dirname, "..", "..");
    const meta = loadAppMeta(repoRoot);
    expect(meta.productName).toBe("CP Editor");
    expect(meta.identifier).toBe("dev.cpeditor.app");
    expect(meta.binaryName).toBe("cp-editor");
    expect(meta.version).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe("buildEnvWithCargo", () => {
  it("prepends ~/.cargo/bin on macOS when present and missing from PATH", () => {
    const env = buildEnvWithCargo(
      { PATH: "/usr/bin:/bin" },
      "darwin",
      "/Users/dev",
      { existsSync: (p) => p === "/Users/dev/.cargo/bin" },
    );
    expect(env.PATH).toBe("/Users/dev/.cargo/bin:/usr/bin:/bin");
  });

  it("deduplicates cargo bin case-insensitively on Windows", () => {
    const env = buildEnvWithCargo(
      { Path: "C:\\USERS\\DEV\\.CARGO\\BIN;C:\\Windows\\System32" },
      "win32",
      "C:\\Users\\dev",
      { existsSync: (p) => p === "C:\\Users\\dev\\.cargo\\bin" },
    );
    expect(env.Path).toBe("C:\\USERS\\DEV\\.CARGO\\BIN;C:\\Windows\\System32");
  });
});

describe("macOS installation helpers", () => {
  it("uses /Applications when writable, otherwise falls back to ~/Applications", () => {
    expect(
      resolveMacInstallDir({ customDir: null, homeDir: "/Users/dev", isWritable: () => true }),
    ).toBe("/Applications");
    expect(
      resolveMacInstallDir({ customDir: null, homeDir: "/Users/dev", isWritable: () => false }),
    ).toBe("/Users/dev/Applications");
    expect(
      resolveMacInstallDir({
        customDir: "/tmp/custom-apps",
        homeDir: "/Users/dev",
        isWritable: () => false,
      }),
    ).toBe(path.resolve("/tmp/custom-apps"));
  });

  it("locates built .app bundle", () => {
    const root = createTempDir();
    const appDir = path.join(root, "src-tauri", "target", "release", "bundle", "macos", "CP Editor.app");
    fs.mkdirSync(appDir, { recursive: true });
    expect(findMacAppBundle(root, "CP Editor")).toBe(appDir);
  });
});

describe("Windows installation helpers", () => {
  it("prefers version-matched NSIS setup exe over older builds and MSI", () => {
    const root = createTempDir();
    const nsisDir = path.join(root, "src-tauri", "target", "release", "bundle", "nsis");
    const msiDir = path.join(root, "src-tauri", "target", "release", "bundle", "msi");
    fs.mkdirSync(nsisDir, { recursive: true });
    fs.mkdirSync(msiDir, { recursive: true });

    const oldExe = path.join(nsisDir, "CP Editor_0.0.9_x64-setup.exe");
    const targetExe = path.join(nsisDir, "CP Editor_0.1.0_x64-setup.exe");
    const msiFile = path.join(msiDir, "CP Editor_0.1.0_x64_en-US.msi");
    fs.writeFileSync(oldExe, "old");
    fs.writeFileSync(targetExe, "new");
    fs.writeFileSync(msiFile, "msi");

    expect(findWindowsInstaller(root, "0.1.0")).toEqual({
      kind: "nsis",
      installerPath: targetExe,
    });
  });

  it("falls back to MSI when no NSIS installer exists", () => {
    const root = createTempDir();
    const msiDir = path.join(root, "src-tauri", "target", "release", "bundle", "msi");
    fs.mkdirSync(msiDir, { recursive: true });
    const msiFile = path.join(msiDir, "CP Editor_0.1.0_x64_en-US.msi");
    fs.writeFileSync(msiFile, "msi");

    expect(findWindowsInstaller(root, "0.1.0")).toEqual({
      kind: "msi",
      installerPath: msiFile,
    });
  });

  it("builds silent NSIS invocation with unquoted /D= when customDir is set", () => {
    const artifact = { kind: "nsis", installerPath: "C:\\build\\CP Editor_0.1.0_x64-setup.exe" };
    expect(buildWindowsInstallInvocation(artifact, null)).toEqual({
      command: artifact.installerPath,
      args: ["/S"],
      windowsVerbatimArguments: false,
    });
    expect(buildWindowsInstallInvocation(artifact, "D:\\Apps\\CP Editor")).toEqual({
      command: artifact.installerPath,
      args: ["/S", "/D=D:\\Apps\\CP Editor"],
      windowsVerbatimArguments: true,
    });
  });

  it("resolves expected Windows executable path", () => {
    expect(
      resolveWindowsExpectedExe({
        customDir: null,
        localAppData: "C:\\Users\\dev\\AppData\\Local",
        productName: "CP Editor",
        binaryName: "cp-editor",
      }),
    ).toBe("C:\\Users\\dev\\AppData\\Local\\CP Editor\\cp-editor.exe");
  });
});
