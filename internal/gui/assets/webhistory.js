// The address, and in a browser (magpie web) the browser's own history: each
// page gone to is an entry of that history, so the browser's Back shows the
// page before and its Forward the one left, the address standing on the entry
// it shows. A tab, an editor open in a page or a redraw rewrites the entry it
// is on. The window keeps none: backforward.js is its Back, through the
// pages' own back controls. app.js imports this for the window, a browser page
// included, not the panel; it is no part of the core's scripts
// (core_budget_test.go), being fetched once the page is up.
(() => {
  // the page this entry shows: the address as it stands, since a page gone
  // to before this was fetched is an entry of its own (gateway mode's first
  // page is Providers, whatever the address asked)
  let at = history.state?.magpie?.at || 0; // this entry's place
  let shown = gatewayMode ? "providers" : pageInURL().view;
  let step = false; // the reader moved through the entries, not the page
  // The page's own first show (`show(firstView)`, start.js) may run before
  // this is fetched or after. Until it has, nothing has gone anywhere: the
  // entry stands as the address asked, and the show to run replaces it.
  let fresh = view === "agents" && shown !== "agents";
  let go = Promise.resolve(), moves = 0;

  // The tab, and the provider open in it, are kept in the address so a
  // reload comes back to them. In a browser the address is also an entry of
  // the browser's own: a page gone to is a new one, a tab, an editor or the
  // same page drawn again rewrites this one.
  function syncURL() {
    if (mode !== "window") return;
    const q = new URLSearchParams(location.search);
    if (view === "agents") q.delete("view"); else q.set("view", view);
    if (view === "providers" && typeof editing === "string") q.set("edit", editing); else q.delete("edit");
    if (view === "settings") q.set("tab", setShown); else q.delete("tab");
    q.delete("q"); // Plugins' q is looked for once (start.js)
    const s = q.size ? "?" + q : location.pathname;
    if (!web) { if (s !== location.search) history.replaceState(null, "", s); return; }
    const push = !fresh && !step && shown !== view;
    if (push) at += 1;
    history[push ? "pushState" : "replaceState"]({ magpie: { view,
      tab: view === "settings" ? setShown : null,
      edit: view === "providers" && typeof editing === "string" ? editing : null, at } }, "", s);
    shown = view;
    fresh = false;
  }

  // The page an address names, as syncURL writes it: an entry magpie didn't
  // make, such as one from before this or one a plugin's own replaceState
  // took the state from
  function pageInURL() {
    const q = new URLSearchParams(location.search);
    const v = q.get("view") || "agents";
    return { view: v, tab: v === "settings" ? q.get("tab") : null,
      edit: v === "providers" ? q.get("edit") : null, at: null };
  }

  // The browser's Back and Forward: the page the entry names, with the tab
  // it was on and the provider open in it, through the same guards a click
  // goes through (show asks before unsaved work goes). One asked and kept
  // stays on its page, and goes back to the entry it asked from, so Back to
  // it asks again.
  function goEntry(t) {
    const from = at;
    if (t.at !== null) at = t.at;
    step = true;
    moves += 1;
    return go = go.then(async () => {
      let went = true;
      try {
        // the page it names is the one it left (a kept Back put it back):
        // nothing to open, and nothing to ask again
        if (view === t.view && (t.edit === null || editing === t.edit)) { if (t.tab) setSetTab(t.tab, true); return; }
        if (t.edit && t.view === "providers") { await openProvider(t.edit); went = editing === t.edit; }
        else went = await show(t.view) !== false;
        if (went && t.tab) setSetTab(t.tab, true);
      } finally {
        // a page that asked and was kept: the history stays where it was
        if (!went && t.at !== null && from !== t.at) history.go(from - t.at);
      }
    }).catch((err) => console.warn("magpie: back/forward", err)).then(() => { if (!--moves) step = false; });
  }

  window.urlSync = syncURL;
  // The entry the page opened on. The page kept from last time opened before
  // this was fetched, and show's own syncURL found nothing here to take it:
  // the address is written for it now. A show still to run takes the entry
  // as the address has it, and writes its own address then.
  if (!fresh) { step = true; syncURL(); step = false; }
  addEventListener("popstate", (e) => { const t = e.state?.magpie || pageInURL(); if (t) goEntry(t); });
})();
