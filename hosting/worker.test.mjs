import assert from "node:assert/strict";
import test from "node:test";
import {createWorker, storeFromHost} from "./worker.mjs";

const stores = new Map([
  ["menu-01", {slug: "menu-01", name: "مقهى الأول", schema: "ml_menu_01", imageBucket: "ml_menu_01-images", published: true}],
  ["menu-02", {slug: "menu-02", name: "مقهى الثاني", schema: "ml_menu_02", imageBucket: "ml_menu_02-images", published: true}],
  ["draft-menu", {slug: "draft-menu", name: "مسودة", schema: "ml_menu_03", imageBucket: "ml_menu_03-images", published: false}]
]);
const env = {SUPABASE_URL: "https://example.supabase.co", SUPABASE_PUBLISHABLE_KEY: "test-key"};
const worker = createWorker({
  files: {"/index.html": "<main>same design</main>", "/admin/index.html": "<main>owner sign-in</main>"},
  assetOrigin: "https://example.org/asset",
  async fetchImpl(url, options) {
    if (url.endsWith("/rpc/ml_menu_runtime")) {
      return Response.json(stores.get(JSON.parse(options.body).p_slug) ?? null);
    }
    return new Response("asset");
  }
});
const get = (host, path = "/") => worker.fetch(new Request("https://" + host + ".menulak.site" + path), env);
async function config(host, path = "/config.js") {
  const response = await get(host, path);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const body = await response.text();
  return JSON.parse(body.slice("window.CF_CONFIG = ".length, -1));
}

test("two concurrent requests get the same interface and distinct database profiles", async () => {
  const [firstShell, secondShell, first, second] = await Promise.all([
    get("menu-01"), get("menu-02"), config("menu-01", "/config.js?store=menu-02"), config("menu-02")
  ]);
  assert.equal(await firstShell.text(), await secondShell.text());
  assert.equal(first.tenant.schema, "ml_menu_01");
  assert.equal(second.tenant.schema, "ml_menu_02");
  assert.notEqual(first.tenant.imageBucket, second.tenant.imageBucket);
});

test("reserved and unknown domains never fall back to a different menu", async () => {
  assert.equal(storeFromHost("cinnamon-flavor.menulak.site"), null);
  assert.equal(storeFromHost("menu-01.menulak.site.example.org"), null);
  assert.equal(storeFromHost("extra.menu-01.menulak.site"), null);
  const unknown = await get("unknown");
  assert.equal(unknown.status, 404);
  assert.equal((await get("unknown", "/config.js")).status, 404);
});

test("draft storefront is closed while its admin sign-in remains available", async () => {
  assert.equal((await get("draft-menu")).status, 404);
  assert.equal((await get("draft-menu", "/admin/")).status, 200);
  assert.equal((await config("draft-menu")).tenant.published, false);
  assert.equal((await get("draft-menu", "/?preview=1")).status, 200);
});

test("menu documents require HTTPS and block frame embedding and external scripts", async () => {
  const legacyLink = new Request("http://menu-01.menulak.site/admin/");
  const redirected = await worker.fetch(legacyLink, env);
  assert.equal(redirected.status, 308);
  assert.equal(redirected.headers.get("location"), "https://menu-01.menulak.site/admin/");

  const page = await get("menu-01", "/admin/");
  const policy = page.headers.get("content-security-policy");
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /script-src 'self';/);
  assert.match(policy, /connect-src 'self' https:\/\/example\.supabase\.co wss:\/\/example\.supabase\.co;/);
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  assert.equal(page.headers.get("x-frame-options"), "DENY");
});

test("assigned cafes use v1 while older cafes retain their current bundle", async () => {
  const versionedStores = new Map([
    ...stores,
    ["cafe-v1", {...stores.get("menu-01"), slug: "cafe-v1", templateRelease: "cinnamon-v1"}],
    ["no-bundle", {...stores.get("menu-02"), slug: "no-bundle", templateRelease: "future"}]
  ]);
  const frozenWorker = createWorker({
    files: {"/index.html": "legacy", "/style.css": "legacy CSS"},
    releases: {"cinnamon-v1": {"/index.html": "v1", "/admin/index.html": "owner v1", "/style.css": "v1 CSS"}},
    async fetchImpl(_, options) { return Response.json(versionedStores.get(JSON.parse(options.body).p_slug)); }
  });
  const request = (host, path = "/") => frozenWorker.fetch(new Request(`https://${host}.menulak.site${path}`), env);
  assert.equal(await (await request("menu-01")).text(), "legacy");
  const current = await request("cafe-v1");
  assert.equal(current.headers.get("X-Menu-Template"), "cinnamon-v1");
  assert.equal(await current.text(), "v1");
  assert.equal(await (await request("cafe-v1", "/admin/")).text(), "owner v1");
  const css = await request("cafe-v1", "/style.css?template=cinnamon-v1");
  assert.equal(await css.text(), "v1 CSS");
  assert.match(css.headers.get("Cache-Control"), /immutable/);
  assert.equal(await (await request("cafe-v1", "/style.css")).text(), "legacy CSS");
  assert.equal((await request("no-bundle")).status, 503);
  assert.equal((await request("cafe-v1", "/style.css?template=future")).status, 404);
});

test("registry outages only reuse recent published runtime for the same storefront", async () => {
  const entries = new Map();
  const runtimeCache = {
    match: request => entries.get(request.url)?.clone(),
    put: (request, response) => entries.set(request.url, response),
    delete: request => entries.delete(request.url)
  };
  let available = true;
  let published = true;
  let now = Date.parse("2026-12-14T14:00:00Z");
  const fixture = createWorker({
    files: {"/index.html": "<main>المنيو</main>", "/admin/index.html": "<main>الإدارة</main>"},
    clock: () => now, runtimeCache,
    fetchImpl: async () => available && published
      ? Response.json({slug: "menu-01", name: "مقهى", schema: "ml_menu_01", imageBucket: "ml_menu_01-images", published})
      : available ? Response.json(null) : new Response(null, {status: 503})
  });
  const request = (path, host = "menu-01") => fixture.fetch(new Request("https://" + host + ".menulak.site" + path), env);
  assert.equal((await request("/")).status, 200);
  available = false;
  assert.equal((await request("/")).status, 200);
  assert.equal((await request("/config.js")).status, 200);
  assert.equal((await request("/admin/")).status, 503);
  assert.equal((await request("/?preview=1")).status, 503);
  assert.equal((await request("/", "menu-02")).status, 503);
  now += 91000;
  assert.equal((await request("/")).status, 503);
  available = true;
  assert.equal((await request("/")).status, 200);
  published = false;
  assert.equal((await request("/")).status, 404);
  available = false;
  assert.equal((await request("/")).status, 503);
});

test("branch links use separate config while old QR routes to the same branch", async () => {
  const branch = "c5ce5a0e-3ff7-4a0b-8aeb-71ab02a6da01";
  const fixture = createWorker({
    files:{"/index.html":'<script src="config.js"></script>',"/admin/index.html":'<script src="../config.js"></script>'},
    fetchImpl:async (endpoint,{body}) => {
      const args=JSON.parse(body);
      if(endpoint.endsWith("/ml_branch_runtime") && (args.p_branch===branch || (args.p_source==="seat-7-1234567812345678" || args.p_source==="branch-14d8e2cc71a24a8a8a6454cd5a9e2680"))){
        return Response.json({slug:"menu-01",name:"الفرع الثاني",branchId:branch,schema:"ml_menu_02",imageBucket:"ml_menu_02-images",published:true});
      }
      if(endpoint.endsWith("/ml_menu_runtime")){
        return Response.json({slug:"menu-01",name:"الفرع الأول",schema:"ml_menu_01",imageBucket:"ml_menu_01-images",published:true});
      }
      return Response.json(null);
    }
  });
  const req=path=>fixture.fetch(new Request("https://menu-01.menulak.site"+path),env);
  const oldQr=await req("/?src=seat-7-1234567812345678");
  assert.equal(oldQr.status,307);
  assert.equal(new URL(oldQr.headers.get("location")).searchParams.get("branch"),branch);
  assert.equal(new URL(oldQr.headers.get("location")).searchParams.get("src"),"seat-7-1234567812345678");
  const branchQr=await req("/?src=branch-14d8e2cc71a24a8a8a6454cd5a9e2680");
  assert.equal(new URL(branchQr.headers.get("location")).searchParams.has("src"),false);
  assert((await (await req("/admin/?branch="+branch)).text()).includes("../config.js?branch="+branch));
  assert((await (await req("/config.js?branch="+branch)).text()).includes("ml_menu_02"));
  assert((await (await req("/config.js")).text()).includes("ml_menu_01"));
  assert.equal((await req("/?branch=bad")).status,404);
});
