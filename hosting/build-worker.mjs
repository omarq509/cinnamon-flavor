import {readFile, writeFile} from "node:fs/promises";
import {prepareShell} from "./worker.mjs";

const origin = "https://raw.githubusercontent.com/omarq509/cinnamon-flavor/026f0bf64ed8d6189ae5a2ef846324505869f5d3";
const overrides = ["index.html", "admin/index.html", "track.html", "shared.js", "branding.js",
  "menu.js", "loyalty.js", "loyalty-balance.js", "orders-api.js", "admin/admin.js", "admin/branding-admin.js"];
const entry = await readFile(new URL("worker.mjs", import.meta.url), "utf8");
const files = Object.fromEntries(await Promise.all(overrides.map(async path => {
  let content = await readFile(new URL("../" + path, import.meta.url), "utf8");
  if (path.endsWith(".html")) content = prepareShell(content);
  return ["/" + path, content];
})));

if (!process.argv[2]) throw Error("Pass the output module path.");
await writeFile(process.argv[2], entry + "\nexport default createWorker(" +
  JSON.stringify({files, assetOrigin: origin}) + ");\n");
