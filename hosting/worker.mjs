const suffix = ".menulak.site";
const reservedHosts = new Set(["admin", "cinnamon-flavor", "www"]);
const storePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const shellPaths = new Map([["/", "/index.html"], ["/index.html", "/index.html"],
  ["/admin/", "/admin/index.html"], ["/admin/index.html", "/admin/index.html"], ["/track.html", "/track.html"]]);
const contentTypes = {
  html: "text/html; charset=utf-8", js: "application/javascript; charset=utf-8",
  css: "text/css; charset=utf-8", svg: "image/svg+xml", webp: "image/webp",
  png: "image/png", woff: "font/woff", woff2: "font/woff2", jpg: "image/jpeg", jpeg: "image/jpeg"
};
const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=15552000",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "X-Frame-Options": "DENY"
};

function htmlHeaders(env) {
  const backend = new URL(env.SUPABASE_URL).origin;
  return {
    ...securityHeaders, "Content-Type": contentTypes.html, "Cache-Control": "no-store",
    "Content-Security-Policy": [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: " + backend, "connect-src 'self' " + backend + " " + backend.replace(/^https:/, "wss:"),
      "object-src 'none'", "frame-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'"
    ].join("; ")
  };
}

export function storeFromHost(hostname) {
  if (!hostname.endsWith(suffix)) return null;
  const slug = hostname.slice(0, -suffix.length);
  return slug.length <= 63 && storePattern.test(slug) && !reservedHosts.has(slug) ? slug : null;
}

function reply(message, status) {
  return new Response(message, {status, headers: {...securityHeaders, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store"}});
}

export function prepareShell(content) {
  return content.replace(/\s+src="(?:\.\.\/)?assets\/images\/(?:logo\.png|hero\.webp)"/g, "")
    .replace(/(?:CINNAMON\s*FLAVOR|سينامون فليفر)/g, "منيو لك");
}

const branchIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const branchSourcePattern = /^(?:seat-[1-9][0-9]{0,2}-[0-9a-f]{16}|branch-[0-9a-f]{32})$/;

async function lookupTenant(routine, details, slug, env, fetchImpl) {
  const result = await fetchImpl(env.SUPABASE_URL + "/rest/v1/rpc/" + routine, {
    method: "POST",
    headers: {apikey: env.SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json",
      ...(/^eyJ/.test(env.SUPABASE_PUBLISHABLE_KEY) ? {Authorization: "Bearer " + env.SUPABASE_PUBLISHABLE_KEY} : {})},
    body: JSON.stringify(details)
  });
  if (!result.ok) throw Error("The menu registry could not be reached");
  const tenant = await result.json();
  if (!tenant || tenant.slug !== slug || !/^(?:ml_menu_[0-9]+|mlm_[a-f0-9]{32})$/.test(tenant.schema)) return null;
  if (tenant.imageBucket !== tenant.schema + "-images" || typeof tenant.name !== "string") return null;
  return tenant;
}

function getTenant(slug, env, fetchImpl) {
  return lookupTenant("ml_menu_runtime", {p_slug: slug}, slug, env, fetchImpl);
}

async function getBranch(url, slug, env, fetchImpl) {
  const branch = url.searchParams.get("branch");
  const source = url.searchParams.get("src");
  if (branch !== null && !branchIdPattern.test(branch)) return null;
  if (!branch && !branchSourcePattern.test(source || "")) return undefined;
  const tenant = await lookupTenant("ml_branch_runtime",
    {p_slug: slug, p_branch: branch, p_source: source}, slug, env, fetchImpl);
  if (tenant && branchIdPattern.test(tenant.branchId) && (!branch || tenant.branchId === branch.toLowerCase())) return tenant;
  return branch ? null : undefined;
}

function branchShell(body, tenant) {
  if (!tenant.branchId) return body;
  return body.replace(/(src="(?:\.\.\/)?config\.js)"/, '$1?branch=' + tenant.branchId + '"');
}

const runtimeFallbackSeconds = 90;

function cacheExpiry(now) {
  const day = 86400000, riyadhOffset = 10800000;
  return Math.min(now + runtimeFallbackSeconds * 1000, Math.floor((now + riyadhOffset) / day + 1) * day - riyadhOffset);
}

async function runtimeForRequest(url, slug, env, fetchImpl, cache, now, allowFallback) {
  const key = new Request(new URL("/.well-known/menulak-runtime-cache", url.origin));
  let tenant;
  try {
    tenant = await getTenant(slug, env, fetchImpl);
  } catch (error) {
    if (allowFallback && cache) {
      try {
        const cached = await cache.match(key);
        const fallback = cached && await cached.json();
        if (fallback?.expiresAt > now && fallback.tenant?.slug === slug) return fallback.tenant;
      } catch {}
    }
    throw error;
  }
  if (cache) {
    try {
      if (tenant?.published && !tenant.closed) {
        const expiresAt = cacheExpiry(now);
        await cache.put(key, new Response(JSON.stringify({tenant, expiresAt}),
          {headers: {"Cache-Control": "public, max-age=" + Math.max(1, Math.ceil((expiresAt - now) / 1000))}}));
      } else {
        await cache.delete(key);
      }
    } catch {}
  }
  return tenant;
}

export function createWorker({files, releases = {}, releaseShells = releases, assetOrigin, fetchImpl = fetch,
  runtimeCache = globalThis.caches?.default, clock = Date.now}) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const slug = storeFromHost(url.hostname);
      if (!slug || !["GET", "HEAD"].includes(request.method)) return reply("الرابط غير متاح.", 404);
      if (url.protocol === "http:") {
        url.protocol = "https:";
        return Response.redirect(url, 308);
      }
      const path = url.pathname;
      if (path === "/admin") return Response.redirect(new URL("/admin/", url), 308);
      const shell = shellPaths.get(path);
      if (path === "/config.js" || shell) {
        let tenant;
        const allowFallback = (shell === "/index.html" || path === "/config.js") && !url.searchParams.has("preview");
        try {
          tenant = await getBranch(url, slug, env, fetchImpl);
          if (tenant === undefined) tenant = await runtimeForRequest(url, slug, env, fetchImpl, runtimeCache, clock(), allowFallback);
        }
        catch { return reply("تعذّر تحميل إعدادات المنيو.", 503); }
        if (!tenant) return reply("المنيو غير متاح.", 404);
        if (tenant.branchId && shell === "/index.html" &&
            (!url.searchParams.has("branch") || (url.searchParams.get("src") || "").startsWith("branch-"))) {
          url.searchParams.set("branch", tenant.branchId);
          if (url.searchParams.get("src")?.startsWith("branch-")) url.searchParams.delete("src");
          return Response.redirect(url, 307);
        }
        if (path === "/config.js") {
          const config = {supabaseUrl: env.SUPABASE_URL, supabaseKey: env.SUPABASE_PUBLISHABLE_KEY, tenant};
          return new Response(request.method === "HEAD" ? null : "window.CF_CONFIG = " + JSON.stringify(config) + ";",
            {headers: {...securityHeaders, "Content-Type": contentTypes.js, "Cache-Control": "no-store"}});
        }
        if (shell === "/index.html" && tenant.closed && url.searchParams.get("preview") !== "1") {
          const closedPage = '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>المنيو مغلق</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f4ed;color:#184437;font:16px Tahoma,Arial,sans-serif}main{width:min(480px,calc(100% - 42px));text-align:center}h1{font-size:clamp(1.7rem,6vw,2.4rem)}</style><main><h1>المنيو مغلق حاليًا</h1></main></html>';
          return new Response(request.method === "HEAD" ? null : closedPage, {
            status: 410, headers: htmlHeaders(env)
          });
        }
        if (shell !== "/admin/index.html" && !tenant.published && url.searchParams.get("preview") !== "1") {
          return reply("هذا المنيو مسودة.", 404);
        }
        const headers = htmlHeaders(env);
        if (request.method === "HEAD") return new Response(null, {headers});
        if (tenant.templateRelease) {
          const release = Object.hasOwn(releaseShells, tenant.templateRelease) && releaseShells[tenant.templateRelease];
          if (!release || !Object.hasOwn(release, shell)) return reply("تعذّر تحميل نسخة القالب.", 503);
          headers["X-Menu-Template"] = tenant.templateRelease;
          return new Response(branchShell(release[shell], tenant), {headers});
        }
        if (Object.hasOwn(files, shell)) return new Response(branchShell(files[shell], tenant), {headers});
        if (!assetOrigin) return reply("تعذّر تحميل واجهة المنيو.", 502);
        try {
          const source = await fetchImpl(assetOrigin + shell, {redirect: "error"});
          if (!source.ok) return reply("تعذّر تحميل واجهة المنيو.", 502);
          return new Response(branchShell(prepareShell(await source.text()), tenant), {headers});
        } catch { return reply("تعذّر تحميل واجهة المنيو.", 502); }
      }
      const extension = path.split(".").at(-1);
      const permitted = /^\/(?:assets\/[a-z0-9/_.-]+|vendor\/[a-z0-9_.-]+|(?:admin\/)?[a-z0-9_-]+\.(?:js|css))$/i;
      if (!permitted.test(path) || !contentTypes[extension] || path.split("/").some(part => part === "." || part === "..")) {
        return reply("الملف غير متاح.", 404);
      }
      const headers = {...securityHeaders, "Content-Type": contentTypes[extension], "Cache-Control": "public, max-age=300"};
      const requestedRelease = url.searchParams.get("template");
      let sourceFiles = files;
      if (requestedRelease) {
        if (!Object.hasOwn(releases, requestedRelease)) return reply("نسخة القالب غير متاحة.", 404);
        sourceFiles = releases[requestedRelease];
        headers["Cache-Control"] = "public, max-age=31536000, immutable";
      }
      if (Object.hasOwn(sourceFiles, path)) {
        const value = sourceFiles[path];
        const body = typeof value === "string" ? value : Uint8Array.from(atob(value.base64), c => c.charCodeAt(0));
        return new Response(request.method === "HEAD" ? null : body, {headers});
      }
      if (requestedRelease || !assetOrigin) return reply("الملف غير متاح.", 404);
      try {
        const asset = await fetchImpl(assetOrigin + path, {method: request.method, redirect: "error"});
        if (!asset.ok) return reply("الملف غير متاح.", asset.status === 404 ? 404 : 502);
        return new Response(asset.body, {headers});
      } catch { return reply("تعذّر تحميل ملفات المنيو.", 502); }
    }
  };
}
