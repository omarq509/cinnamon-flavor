import {readFile, readdir, writeFile} from "node:fs/promises";
import {gzipSync} from "node:zlib";
import {prepareShell} from "./worker.mjs";

const root = new URL("../", import.meta.url);
const browserFiles = async (directory = "") => (await readdir(new URL(directory || ".", root)))
  .filter(path => /\.(?:css|html|js)$/.test(path) && path !== "config.js")
  .map(path => directory + path);
const paths = [...await browserFiles(), ...await browserFiles("admin/"), ...await browserFiles("vendor/"),
  "assets/favicon.svg", "assets/saudi-riyal.svg",
  "assets/fonts/NotoSansArabic-Regular.woff", "assets/fonts/NotoSansArabic-Bold.woff"];
const entry = await readFile(new URL("worker.mjs", import.meta.url), "utf8");
const files = Object.fromEntries(await Promise.all(paths.map(async path => {
  const url = new URL(path, root);
  if (path.endsWith(".woff")) return ["/" + path, {base64: (await readFile(url)).toString("base64")}];
  let content = path === "menu-data.js" ? "window.MENU_DATA = [];" : await readFile(url, "utf8");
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
    worker ??= loadOverrides().then(files => createWorker({files}));
    return (await worker).fetch(request, env);
  }
};
async function loadOverrides() {
  const bytes = Uint8Array.from(atob(bundle), character => character.charCodeAt(0));
  const decompressed = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(decompressed).json();
}
`);
