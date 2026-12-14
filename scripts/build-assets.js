// Build the production frontend bundles: many small source files in,
// one minified, content-hashed CSS file and one JS file out. The
// bundles are committed and served with immutable caching, so Render
// never needs devDependencies at runtime. Run after changing anything
// in assets/css or assets/js:  npm run build:assets
// `npm run check` verifies the committed bundles are fresh.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const checkOnly = process.argv.includes("--check");

// Load order matters (cascade for CSS, globals for JS) — keep in sync
// with the original <link>/<script> order in index.html.
const CSS = [
  "fonts", "base", "generic", "login", "settings", "layout", "messages",
  "composer", "action-sheet", "call", "device-linking", "app-lock",
  "toast", "attach-preview", "skeleton", "responsive",
].map((n) => `assets/css/${n}.css`);
const JS = [
  "icons", "helpers", "state", "peer-config", "notifications", "storage",
  "crypto", "auth", "connection", "settings", "p2p", "files", "sidebar",
  "conversation", "message-actions", "video-viewer", "reactions",
  "composer", "emoji", "attachments", "device-linking", "backup",
  "delete-account", "app-lock", "calls", "call-quality", "accounts", "boot",
].map((n) => `assets/js/${n}.js`);

async function bundle(files, loader) {
  const parts = [];
  for (const f of files) parts.push(await readFile(path.join(root, f), "utf8"));
  const joined = parts.join(loader === "js" ? "\n;\n" : "\n");
  const { code } = await transform(joined, {
    loader, minify: true, target: "es2020", legalComments: "none",
  });
  const hash = createHash("sha256").update(code).digest("hex").slice(0, 10);
  return { code, hash, raw: Buffer.byteLength(joined) };
}

const css = await bundle(CSS, "css");
const js = await bundle(JS, "js");
const cssName = `assets/dist/app.${css.hash}.css`;
const jsName = `assets/dist/app.${js.hash}.js`;
const version = `v4-${createHash("sha256").update(css.hash + js.hash).digest("hex").slice(0, 8)}`;

function replaceBetween(text, start, end, inner, file) {
  const re = new RegExp(`(${start})[\\s\\S]*?(${end})`);
  if (!re.test(text)) throw new Error(`${file}: markers ${start} .. ${end} not found`);
  return text.replace(re, `$1\n${inner}\n$2`);
}

const indexPath = path.join(root, "index.html");
let index = await readFile(indexPath, "utf8");
index = replaceBetween(index, "<!-- app-css:start -->", "<!-- app-css:end -->",
  `<link rel="stylesheet" href="${cssName}">`, "index.html");
index = replaceBetween(index, "<!-- app-js:start -->", "<!-- app-js:end -->",
  `<script defer src="${jsName}"></script>`, "index.html");

const swPath = path.join(root, "sw.js");
let sw = await readFile(swPath, "utf8");
sw = sw.replace(/const VERSION="[^"]*";/, `const VERSION="${version}";`);
const core = [
  cssName,
  "assets/vendor/peerjs.min.js",
  "assets/js/api.js",
  jsName,
  "assets/fonts/inter/inter-latin-wght-normal.woff2",
  "assets/fonts/noto-sans-bengali/noto-sans-bengali-bengali-wght-normal.woff2",
  "assets/icon.svg",
  "assets/icon-192.png",
  "assets/icon-512.png",
  "assets/manifest.webmanifest",
].map((u) => `  "${u}",`).join("\n");
sw = replaceBetween(sw, "// app-assets:start", "// app-assets:end", core, "sw.js");

if (checkOnly) {
  const problems = [];
  for (const [name, out] of [[cssName, css], [jsName, js]]) {
    const existing = await readFile(path.join(root, name), "utf8").catch(() => null);
    if (existing !== out.code) problems.push(`${name} is missing or stale`);
  }
  if ((await readFile(indexPath, "utf8")) !== index) problems.push("index.html bundle references are stale");
  if ((await readFile(swPath, "utf8")) !== sw) problems.push("sw.js bundle references are stale");
  if (problems.length) {
    console.error("Frontend bundles out of date:\n- " + problems.join("\n- ") + "\nRun: npm run build:assets");
    process.exit(1);
  }
  console.log(`Frontend bundles fresh: ${cssName} + ${jsName}`);
} else {
  const dist = path.join(root, "assets/dist");
  await mkdir(dist, { recursive: true });
  for (const f of await readdir(dist)) {
    if (/^app\.[a-f0-9]+\.(css|js)$/.test(f)) await rm(path.join(dist, f));
  }
  await writeFile(path.join(root, cssName), css.code);
  await writeFile(path.join(root, jsName), js.code);
  await writeFile(indexPath, index);
  await writeFile(swPath, sw);
  const kb = (n) => (n / 1024).toFixed(1) + " KB";
  console.log(`CSS ${CSS.length} files ${kb(css.raw)} -> ${cssName} ${kb(Buffer.byteLength(css.code))}`);
  console.log(`JS  ${JS.length} files ${kb(js.raw)} -> ${jsName} ${kb(Buffer.byteLength(js.code))}`);
  console.log(`Service worker cache ${version}`);
}
