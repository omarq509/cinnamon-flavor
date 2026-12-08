import {readFile, writeFile} from "node:fs/promises";
import {gzipSync} from "node:zlib";
import {prepareShell} from "./worker.mjs";

const origin = "https://cinnamon-flavor.menulak.site";
const overrides = ["index.html", "admin/index.html", "track.html", "shared.js", "branding.js",
  "menu.js", "loyalty.js", "loyalty-balance.js", "orders-api.js", "admin/admin.js", "admin/branding-admin.js"];
const entry = await readFile(new URL("worker.mjs", import.meta.url), "utf8");
const files = Object.fromEntries(await Promise.all(overrides.map(async path => {
  let content = await readFile(new URL("../" + path, import.meta.url), "utf8");
  if (path.endsWith(".html")) content = prepareShell(content);
  return ["/" + path, content];
})));

if (!process.argv[2]) throw Error("Pass the output module path.");
const packed = gzipSync(JSON.stringify(files)).toString("base64");
await writeFile(process.argv[2], entry + `
const bundle = ${JSON.stringify(packed)};
let worker;
export default {
  async fetch(request, env) {
    worker ??= loadOverrides().then(files => createWorker({files, assetOrigin: ${JSON.stringify(origin)}}));
    return (await worker).fetch(request, env);
  }
};
async function loadOverrides() {
  const bytes = Uint8Array.from(atob(bundle), character => character.charCodeAt(0));
  const decompressed = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(decompressed).json();
}
`);
