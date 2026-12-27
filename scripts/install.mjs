#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getUsageText, parseCliArgs } from "./lib/install-core.mjs";
import { runInstall } from "./lib/install-runner.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

try {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    console.log(getUsageText());
    process.exit(0);
  }
  runInstall({ projectRoot, options });
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`\n[install error] ${message}`);
  process.exit(1);
}
