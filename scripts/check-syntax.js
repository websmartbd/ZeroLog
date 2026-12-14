// Syntax-check every own JS file (vendor excluded).
import { readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";

const root = new URL("..", import.meta.url).pathname;
async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (["node_modules", "vendor", ".git"].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p));
    else if (e.name.endsWith(".js")) out.push(p);
  }
  return out;
}
let bad = 0;
for (const f of await walk(root)) {
  try { execFileSync(process.execPath, ["--check", f], { stdio: "pipe" }); }
  catch (e) { bad++; console.error("SYNTAX FAIL", path.relative(root, f), String(e.stderr || e)); }
}
console.log(bad ? `${bad} file(s) failed` : "JS syntax: all OK");
process.exit(bad ? 1 : 0);
