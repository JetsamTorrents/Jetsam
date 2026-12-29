/* SPDX-License-Identifier: GPL-3.0-or-later */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const roots = ["src", "test", "scripts", "vendor"];
const files = [];

function collect(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) collect(file);
    else if (/\.c?js$/.test(entry.name)) files.push(file);
  }
}

for (const root of roots) {
  if (fs.existsSync(root)) collect(root);
}

const packageJson = JSON.parse(fs.readFileSync("package.json", "utf8"));
if (packageJson.type !== "module") {
  throw new Error("The server package must remain native ESM (package.json type=module).");
}

const commonJsPatterns = [
  [new RegExp("\\b" + "require" + "\\s*\\("), "require call"],
  [new RegExp("\\bmodule\\." + "exports" + "\\b"), "module export"],
  [new RegExp("\\b" + "exports" + "(?:\\.[A-Za-z_$][\\w$]*|\\s*\\[)"), "exports assignment"],
  [new RegExp("\\b" + "create" + "Require" + "\\b"), "CommonJS loader helper"],
  [new RegExp("\\b__" + "dirname" + "\\b"), "CommonJS directory global"],
  [new RegExp("\\b__" + "filename" + "\\b"), "CommonJS filename global"],
];
for (const file of files.sort()) {
  if (file.endsWith(".cjs")) throw new Error("CommonJS file is not permitted in server source: " + file);
  const source = fs.readFileSync(file, "utf8");
  for (const [pattern, label] of commonJsPatterns) {
    if (pattern.test(source)) throw new Error("CommonJS " + label + " found in " + file);
  }
  const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status || 1);
}

console.log("Checked " + files.length + " JavaScript files (native ESM).");