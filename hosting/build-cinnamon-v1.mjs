import {readFile, writeFile} from "node:fs/promises";
import {gzipSync} from "node:zlib";
import {prepareShell} from "./worker.mjs";

// Only files that differ from the frozen tenant bundle need a second copy.
const paths = [
  "index.html", "admin/index.html", "track.html", "style.css", "branding.js",
  "loyalty-balance.js", "checkout.js", "orders-api.js", "admin/admin.js", "admin/branding-admin.js",
  "admin/growth-admin.js", "menu-growth.js", "orders-core.js", "admin/orders-admin.js",
  "site-settings.js", "admin/premium-admin.js", "admin/dashboard.css"
];

function withRelease(url) {
  const path = url.split("?")[0];
  return path + "?template=cinnamon-v1-ui1";
}

const overlay = Object.fromEntries(await Promise.all(paths.map(async path => {
  let content = await readFile(new URL("../" + path, import.meta.url), "utf8");
  if (path.endsWith(".html")) {
    content = prepareShell(content).replace(
      /((?:src|href)=")((?:\.\.\/)?[\w/-][\w/.-]*\.(?:js|css))(?:\?[^"]*)?"/g,
      (match, prefix, asset) => asset.endsWith("config.js") ? match : prefix + withRelease(asset) + '"'
    );
  }
  return ["/" + path, content];
})));

if (!process.argv[2]) throw Error("Pass the output bundle path.");
await writeFile(process.argv[2], gzipSync(JSON.stringify(overlay)).toString("base64"));
