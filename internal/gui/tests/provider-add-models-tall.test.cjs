// Run with Node's test runner and Playwright on the module path; see README.md.
// bao on X (12-06): a relay whose model list is long, and names image,
// video, text and embedding models together, showed no text model at all in
// the add form's Fetch models, and "Show the other n" brought none. The list
// is a column of them, and the chips box in it scrolls on its own: a
// scrolling flex item has a min-height of 0, so past the 260px it was
// squeezed to nothing, 2px under 45 ids (the embedding rows below it took
// the room). Every row keeps its own height now and the list scrolls as one.
// A chip's right-click tries that model alone, nothing saved, as a saved
// provider's does — the add form had no way to try one model at all, so a
// relay's model could only be tested after the provider was added and its
// editor opened again. English and Chinese, Chromium and WebKit.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { chromium, webkit } = require("playwright");

const assets = path.resolve(__dirname, "../assets");
const { I18N } = require("./strings.cjs").strings();
const say = (lang, k, v = {}) => (lang === "en" ? k : I18N[lang][k]).replace(/\{(\w+)\}/g, (_, n) => v[n]);
// the reporter's shape: DeepSeek's id namespaced, 44 text models, and the
// embedding and rerank kinds under them
const chat = [{ id: "deepseek/deepseek-flash", name: "DeepSeek Flash" },
  ...Array.from({ length: 44 }, (_, i) => ({ id: `text/v-${i}/model-${i}`, name: `Text ${i}` }))];
const retrieval = { embedIds: ["voyage-4-large", "voyage-4"], rerankIds: ["rerank-2.5"], apiModels: true };

function server(lang, posts) {
  const providers = { providers: [{ id: "anthropic", name: "Anthropic", icon: "anthropic", preset: "anthropic", models: [], agents: [], key: { set: true, masked: "sk-…ab12" } }], presets: [], excluded: [], gateway: { running: true, window: true } };
  return async (route) => {
    const url = new URL(route.request().url());
    const json = (data, status = 200) => route.fulfill({ json: data, status });
    if (url.pathname === "/boot.js") return route.fulfill({ contentType: "text/javascript", body: `window.bootPrefs = {lang:${JSON.stringify(lang)},theme:"light",web:false};` });
    if (url.pathname === "/wails/runtime.js") return route.fulfill({ contentType: "text/javascript", body: "export const Window = {};" });
    if (url.pathname === "/api/state") return json({ agents: [], profiles: [], settings: { lang, theme: "light" } });
    if (url.pathname === "/api/providers") return json(providers);
    if (url.pathname === "/api/groups") return json({ groups: [], pools: [] });
    if (url.pathname === "/api/provider/list") return json({ models: chat, ...retrieval });
    if (url.pathname === "/api/provider/test") {
      posts.push(route.request().postDataJSON());
      return json({ results: [{ model: "deepseek/deepseek-flash", ok: true, protocol: "chat", ms: 123 }] });
    }
    if (url.pathname.startsWith("/api/")) return json({});
    const file = path.join(assets, url.pathname === "/" ? "index.html" : url.pathname);
    try { await route.fulfill({ body: await fs.readFile(file), contentType: { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" }[path.extname(file)] }); } catch { await route.fulfill({ status: 404, body: "" }); }
  };
}

for (const engine of (process.env.BROWSER ? [process.env.BROWSER] : ["chromium", "webkit"])) {
  for (const lang of ["en", "zh"]) {
    test(`${engine} ${lang}: a long mixed list keeps its text models in sight, and a chip is tested alone`, async (t) => {
      const browser = await (engine === "webkit" ? webkit.launch() : chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || "chromium" }));
      const page = await (await browser.newContext({ viewport: { width: 1000, height: 800 }, reducedMotion: "reduce" })).newPage();
      t.after(async () => {
        if (process.env.ARTIFACT_DIR) {
          await fs.mkdir(process.env.ARTIFACT_DIR, { recursive: true });
          await page.locator(".add-models").screenshot({ path: path.join(process.env.ARTIFACT_DIR, `${engine}-${lang}-provider-add-models-tall.png`) }).catch(() => {});
        }
        await browser.close();
      });
      page.setDefaultTimeout(5000);
      page.setDefaultNavigationTimeout(60000);
      const errors = [], posts = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.route("**/*", server(lang, posts));
      await page.goto("http://magpie.test/?view=providers");
      const W = {
        fetch: say(lang, "Fetch models"), test: say(lang, "Test this model"),
        copy: say(lang, "Copy model ID"), all: say(lang, "Pick all"), none: say(lang, "Pick none"),
      };
      for (const [k, v] of Object.entries(W)) assert.ok(v, `"${k}" is said in ${lang}`);

      await page.locator("#addProvider").click();
      await page.locator("#addSheet .row-head .custom").click();
      const ed = page.locator(".editor.new");
      await ed.locator(".add-models").waitFor();
      await ed.locator('input[type="url"][placeholder="https://…/v1"]').first().fill("https://relay.example.com/v1");
      await ed.locator('input[type="password"]').first().fill("sk-typed");
      await ed.getByRole("button", { name: W.fetch, exact: true }).click();
      const box = ed.locator(".add-models-list");
      const chips = box.locator(":scope > .mchips");
      await chips.locator(".mchip").first().waitFor();

      // the ids are in sight: the box holding them is taller than one row of
      // its own padding, and its text models are not hidden behind the
      // embedding rows under it (they were 2px tall, an invisible sliver)
      const tall = await chips.evaluate((e) => e.getBoundingClientRect().height);
      assert.ok(tall > 100, `${lang}: the chips box is ${tall}px tall`);
      const seen = await chips.locator(".mchip").evaluateAll((cs) => cs.map((c) => c.dataset.model));
      assert.equal(seen.length, 45, `${lang}: every chat model is drawn`);
      assert.ok(seen.includes("deepseek/deepseek-flash"), `${lang}: the namespaced id is drawn`);
      // and the list scrolls as one, the embedding rows under the chips
      const list = await box.evaluate((e) => e.scrollHeight > e.clientHeight);
      assert.ok(list, `${lang}: a list taller than its box scrolls in it`);

      // a chip's right-click tries that model alone, with the form as it is
      await chips.locator('.mchip[data-model="deepseek/deepseek-flash"]').click({ button: "right" });
      const menu = page.locator(".pop.row-menu .rm-item");
      await menu.first().waitFor();
      const items = await menu.allTextContents();
      assert.ok(items.some((x) => x.trim() === W.test), `${lang}: the menu tests this model: ${items}`);
      assert.ok(items.some((x) => x.trim() === W.copy), `${lang}: the menu copies its id: ${items}`);
      await page.locator(".pop.row-menu .rm-item", { hasText: W.test }).click();
      for (let i = 0; i < 40 && !posts.length; i++) await page.waitForTimeout(50);
      assert.equal(posts.length, 1, `${lang}: the test was posted`);
      assert.deepEqual(posts[0].test, ["deepseek/deepseek-flash"]);
      assert.equal(posts[0].key, "sk-typed", "asked with the key typed");
      assert.equal(posts[0].chat, "https://relay.example.com/v1");
      assert.equal(posts[0].typed, true);
      assert.equal(posts[0].new, true, "the provider isn't saved to be tested");
      assert.equal(posts[0].id, undefined, "no id: nothing saved is asked");
      // its dot says how it answered, as a saved provider's chip's does
      const chip = chips.locator('.mchip[data-model="deepseek/deepseek-flash"]');
      for (let i = 0; i < 40 && !/\bok\b/.test(await chip.locator(".tdot").getAttribute("class").catch(() => "")); i++) await page.waitForTimeout(50);
      assert.match(await chip.locator(".tdot").getAttribute("class"), /\bok\b/, `${lang}: the chip says it answered`);
      assert.match(await chip.getAttribute("title"), /123/, `${lang}: and in how long`);

      // picking still works, and nothing was saved by the test
      await chips.locator('.mchip[data-model="text/v-0/model-0"]').click();
      assert.equal(await ed.locator('.add-models-list .mchip.on').count(), 1, `${lang}: a click picks`);
      assert.deepEqual(errors, []);
    });
  }
}
