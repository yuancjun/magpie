// Run with Node's test runner and Playwright on the module path; see README.md.
// magpie web in a browser: every page the reader goes to is an entry of the
// browser's own history, so the browser's Back shows the page before, with
// the Settings tab it was on, and Forward the page left. Clicking pages used
// to only replace the address, so Back left magpie or took nothing while the
// address stood on the page before. A tab is the same page: it rewrites the
// entry it is on. A page that asks before unsaved work goes stays where it
// was, and on its entry, so Back to it asks again. Every language; no
// backend, the API is faked. MAGPIE_ASSETS runs it on another tree's assets
// (the code before the change, to see it fail).
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { chromium, webkit } = require("playwright");

const assets = path.resolve(process.env.MAGPIE_ASSETS || path.join(__dirname, "../assets"));
const LANGS = process.env.LANGS ? process.env.LANGS.split(",") : ["en", "zh", "zh-TW", "ja", "de"];

function fixture(lang, hold) {
  const settings = { theme: "light", lang, tray: "panel", currency: "usd", textSize: 100,
    version: "0.1.700", dir: "~/.config/magpie", gateway: "http://127.0.0.1:3999",
    proxy: "", proxyNow: "none", proxySource: "none", redactWords: [], visionModels: [], imageGenModels: [],
    workbuddyCheckins: [], lanURLs: [], otel: {}, fx: { rate: 7.2, at: new Date().toISOString(), stale: false } };
  const relay = { id: "relay", name: "Relay", icon: "generic", host: "relay.test", chat: "https://relay.test/v1",
    responses: "", anthropic: "", models: [{ id: "fixture-model", name: "Fixture model", on: true }], agents: [], fallback: [], headers: {},
    key: { set: true, masked: "sk-…1234" }, keyList: [], ready: true };
  const providers = { providers: [relay], presets: [], excluded: [], gateway: { running: true, window: true } };
  return async (route) => {
    const url = new URL(route.request().url());
    const json = (data) => route.fulfill({ json: data });
    if (url.pathname === "/webhistory.js" && hold) await new Promise((r) => setTimeout(r, hold)); // fetched late, after the first show ran
    if (url.pathname === "/boot.js") return route.fulfill({ contentType: "text/javascript", body: `window.bootPrefs = ${JSON.stringify({ lang, theme: "light", web: true })};` });
    if (url.pathname === "/wails/runtime.js") return route.fulfill({ contentType: "text/javascript", body: "export const Window = {};" });
    if (url.pathname === "/api/state") return json({ agents: [], profiles: [], settings });
    if (url.pathname === "/api/settings") return json(settings);
    if (url.pathname === "/api/providers") return json(providers);
    if (url.pathname === "/api/groups") return json({ groups: [], models: [], pools: [], deciders: [], found: true });
    if (url.pathname === "/api/usage/quotas") return json([]);
    if (url.pathname === "/api/plugins") return json({ plugins: [] });
    if (url.pathname === "/api/plugins/market") return json({ listings: [], state: { bun: true, bunVersion: "1.3.0", plugins: [], picker: false } });
    if (url.pathname.startsWith("/api/")) return json({});
    const file = path.join(assets, url.pathname === "/" ? "index.html" : url.pathname);
    try { await route.fulfill({ body: await fs.readFile(file), contentType: { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" }[path.extname(file)] }); }
    catch { await route.fulfill({ status: 404, body: "" }); }
  };
}

async function open(browser, lang, url, hold) {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 720 }, reducedMotion: "reduce" });
  const p = await ctx.newPage();
  p.setDefaultTimeout(5000);
  p.setDefaultNavigationTimeout(60000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route("**/*", fixture(lang, hold));
  await p.goto(url);
  return { p, ctx, errors };
}

const here = (p) => p.evaluate(() => ({ len: history.length, search: location.search, state: history.state?.magpie || null }));
const back = (p) => p.evaluate(() => history.back());
const forward = (p) => p.evaluate(() => history.forward());
const seen = (p, v) => p.waitForFunction((v) => !!document.querySelector("#view-" + v) && !document.querySelector("#view-" + v).hidden, v);

for (const engine of (process.env.BROWSER ? [process.env.BROWSER] : ["chromium", "webkit"])) {
  test(engine + ": a page gone to is an entry of the browser's history", async (t) => {
    const browser = await (engine === "webkit" ? webkit.launch() : chromium.launch({ channel: "chromium" }));
    t.after(() => browser.close());
    for (const lang of LANGS) {
      await t.test(lang, async () => {
        const { p, ctx, errors } = await open(browser, lang, "http://magpie.test/?view=settings&tab=privacy");
        await seen(p, "settings");
        const start = await here(p);
        assert.equal(start.search, "?view=settings&tab=privacy");

        // each page clicked is an entry of its own, the address on it
        await p.locator('#nav button[data-view="providers"]').click();
        await seen(p, "providers");
        const providers = await here(p);
        assert.equal(providers.len, start.len + 1, "Providers is an entry of its own");
        assert.equal(providers.search, "?view=providers");
        assert.equal(providers.state?.view, "providers", "the entry it stands on says which page");
        await p.locator('#nav button[data-view="plugins"]').click();
        await seen(p, "plugins");
        const plugins = await here(p);
        assert.equal(plugins.len, providers.len + 1, "Plugins is an entry of its own");
        assert.equal(plugins.search, "?view=plugins");

        // the browser's Back: the page before, and Forward the one left
        await back(p);
        await seen(p, "providers");
        assert.equal((await here(p)).state?.view, "providers", "Back is the page before");
        await back(p);
        await seen(p, "settings");
        assert.equal(await p.evaluate(() => setShown), "privacy", "the tab the entry was on");
        assert.equal((await here(p)).search, "?view=settings&tab=privacy");
        await forward(p);
        await seen(p, "providers");
        assert.equal((await here(p)).search, "?view=providers");
        await forward(p);
        await seen(p, "plugins");
        assert.equal((await here(p)).state?.view, "plugins", "Forward is the page left");

        // a tab is the same page: it rewrites the entry, not a new one,
        // and Back goes to the page before it, never the tab before
        await p.locator("#prefs").click();
        await seen(p, "settings");
        const settings = await here(p);
        await p.locator('#setTab-general:visible, .nav-sub .nav-s[data-of="setTab-general"]:visible').first().click();
        await p.waitForFunction(() => setShown === "general");
        const tabbed = await here(p);
        assert.equal(tabbed.len, settings.len, "a tab is no entry of its own");
        assert.equal(tabbed.search, "?view=settings&tab=general");
        assert.equal(tabbed.state?.tab, "general");
        await back(p);
        await seen(p, "plugins");
        assert.equal((await here(p)).state?.view, "plugins", "Back goes to the page before, not the tab before");

        // an entry a plugin's own replaceState took the state from (or one
        // from before this) is read from its address
        await p.evaluate(() => history.replaceState(null, "", location.search));
        await forward(p);
        await seen(p, "settings");
        assert.equal(await p.evaluate(() => setShown), "general", "its address says the tab");

        assert.deepEqual(errors, []);
        await ctx.close();
      });
    }
  });

  test(engine + ": Back with unsaved work asks, keeps the page and its entry", async (t) => {
    const browser = await (engine === "webkit" ? webkit.launch() : chromium.launch({ channel: "chromium" }));
    t.after(() => browser.close());
    for (const lang of LANGS) {
      await t.test(lang, async () => {
        const { p, ctx, errors } = await open(browser, lang, "http://magpie.test/?view=settings&tab=privacy");
        await seen(p, "settings");
        await p.locator('#nav button[data-view="providers"]').click();
        await seen(p, "providers");
        await p.locator('#providers .row.provider[data-id="relay"]').click();
        const modal = p.locator("#modal");
        const url = modal.locator('input[type="url"]').first();
        await url.waitFor();
        await url.fill("https://changed.test/v1");
        const asked = await here(p);

        // Back out of a changed editor asks; Cancel keeps the page as it was
        await back(p);
        const ask = p.getByRole("alertdialog");
        await ask.waitFor();
        await ask.locator("button").first().click();
        await ask.waitFor({ state: "detached" });
        await p.waitForFunction(() => history.state?.magpie?.view === "providers", null, { timeout: 5000 });
        assert.equal(await modal.isVisible(), true, "the editor is still the page");
        assert.equal(await url.inputValue(), "https://changed.test/v1", "the change is kept");
        const kept = await here(p);
        assert.equal(kept.state.view, "providers", "and so is its entry");
        assert.equal(kept.len, asked.len, "the entry Back went to was not lost");
        assert.equal(kept.state.edit, "relay", "the provider open in it too");

        // the same Back asks again, and Discard leaves it
        await back(p);
        await ask.waitFor();
        await ask.locator("button").last().click();
        await ask.waitFor({ state: "detached" });
        await seen(p, "settings");
        assert.equal((await here(p)).state.view, "settings");
        assert.deepEqual(errors, []);
        await ctx.close();
      });
    }
  });

  test(engine + ": the page opened on is an entry too, from the bare address", async (t) => {
    const browser = await (engine === "webkit" ? webkit.launch() : chromium.launch({ channel: "chromium" }));
    t.after(() => browser.close());
    for (const lang of LANGS) {
      await t.test(lang, async () => {
        // Agents is the page at "/", whose address says no view at all
        const { p, ctx, errors } = await open(browser, lang, "http://magpie.test/");
        await seen(p, "agents");
        const start = await here(p);
        assert.equal(start.len, 2, "the page opened on keeps the one entry it had");
        assert.equal(start.state?.view, "agents");
        await p.locator('#nav button[data-view="providers"]').click();
        await seen(p, "providers");
        assert.equal((await here(p)).len, start.len + 1, "Providers is an entry of its own");
        await back(p);
        await seen(p, "agents");
        assert.equal((await here(p)).search, "", "Back is the bare address it opened on");
        assert.deepEqual(errors, []);
        await ctx.close();

        // the same, with webhistory.js fetched only after the first show
        // ran (a slow link): the page kept from last time was opened before
        // anything was here to make its entry, and must not become a page
        // of its own to go back to
        const late = await open(browser, lang, "http://magpie.test/", 1500);
        await seen(late.p, "agents");
        await late.p.evaluate(() => { localStorage.setItem("magpie.lastView", "providers"); location.reload(); });
        await seen(late.p, "providers");
        // the state of the page before the reload stands while the module is
        // not here yet: wait for the entry written for the page kept
        await late.p.waitForFunction(() => history.state?.magpie?.view === "providers", null, { timeout: 5000 });
        const slow = await here(late.p);
        assert.equal(slow.search, "?view=providers", "the page kept is the address, once the module is here");
        assert.equal(slow.state?.view, "providers");
        await late.p.locator('#nav button[data-view="plugins"]').click();
        await seen(late.p, "plugins");
        assert.equal((await here(late.p)).len, slow.len + 1, "the next page is an entry, and only that one");
        await back(late.p);
        await seen(late.p, "providers");
        assert.deepEqual(late.errors, []);
        await late.ctx.close();
      });
    }
  });
}
