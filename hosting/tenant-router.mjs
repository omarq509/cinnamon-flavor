const adminOrigin = "https://admin.menulak.site";
const suffix = ".menulak.site";
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const reserved = new Set(["admin", "www", "cinnamon-flavor"]);

function slugFromHost(hostname) {
  if (!hostname.endsWith(suffix)) return null;
  const slug = hostname.slice(0, -suffix.length);
  return slug.length <= 63 && slugPattern.test(slug) && !reserved.has(slug) ? slug : null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const slug = slugFromHost(url.hostname);
    if (!slug) return new Response("الرابط غير متاح.", {status:404});

    if (url.pathname === "/.well-known/menulak-routing") {
      if (request.method !== "GET" || request.headers.get("Origin") !== adminOrigin) {
        return new Response("الرابط غير متاح.", {status:404});
      }
      return Response.json({slug,hostname:url.hostname}, {
        headers:{"Access-Control-Allow-Origin":adminOrigin, "Cache-Control":"no-store",Vary:"Origin"}
      });
    }

    return env.MENULAK_STOREFRONT.fetch(request);
  }
};
