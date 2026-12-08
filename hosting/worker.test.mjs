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
