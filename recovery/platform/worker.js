import file0 from "./file-0.js";
import file1 from "./file-1.js";
import file2 from "./file-2.js";
import file3 from "./file-3.js";
import file4 from "./file-4.js";
import file5 from "./file-5.js";
const html = "text/html; charset=utf-8";
const js = "text/javascript; charset=utf-8";
const css = "text/css; charset=utf-8";
const paths = new Map([
  ["/", [file0, html]], ["/platform/", [file0, html]], ["/platform/index.html", [file0, html]],
  ["/platform.js", [file1, js]], ["/platform/platform.js", [file1, js]],
  ["/platform.css", [file2, css]], ["/platform/platform.css", [file2, css]],
  ["/config.js", [file3, js]], ["/vendor/supabase.js", [file4, js]], ["/vendor/qrcode-generator.js", [file5, js]]
]);
export default {
  fetch(request) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", {status: 405, headers: {Allow: "GET, HEAD"}});
    }
    const url = new URL(request.url);
    if (url.protocol === "http:") { url.protocol = "https:"; return Response.redirect(url, 308); }
    if (url.pathname === "/platform") {
      url.pathname = "/";
      return Response.redirect(url, 308);
    }
    const file = paths.get(url.pathname);
    if (!file) return new Response("Not found", {status: 404});
    const [body, type] = file;
    return new Response(request.method === "HEAD" ? null : body, {headers: {
      "Content-Type": type,
      "Cache-Control": type === html || url.pathname === "/config.js" ? "no-store" : "public, max-age=300",
      "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", "Content-Security-Policy": "frame-ancestors 'none'", "Strict-Transport-Security": "max-age=15552000", "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      "X-Content-Type-Options": "nosniff"
    }});
  }
};