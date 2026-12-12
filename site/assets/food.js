/* "Food available this week" list. Reads data/food.json. */
(function () {
  "use strict";
  var T = function (k, v) { return I18N.t(k, v); };
  var CAT_ORDER = ["produce", "dairy", "protein", "bakery", "deli", "frozen", "dry", "drinks", "nonfood", "unsorted"];
  var EMOJI = { produce: "🥕", dairy: "🥛", protein: "🍗", bakery: "🍞", deli: "🥪", frozen: "🧊", dry: "🥫", drinks: "🧃", nonfood: "🧻", unsorted: "📦" };
  var STORAGE = ["dry", "cold", "frozen"];
  var data = null, err = false;
  var state = { q: "", cat: "all", stor: "all", free: false, low: false };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function norm(s) {
    return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d");
  }

  function chip(label, pressed, onClick, emoji, cls) {
    var b = el("button", "chip" + (cls ? " " + cls : ""));
    b.type = "button";
    b.setAttribute("aria-pressed", String(pressed));
    if (emoji) { var s = el("span", null, emoji + " "); s.setAttribute("aria-hidden", "true"); b.appendChild(s); }
    b.appendChild(document.createTextNode(label));
    b.addEventListener("click", onClick);
    return b;
  }

  function renderFilters() {
    var cats = document.getElementById("cats"), stor = document.getElementById("stor"), quick = document.getElementById("quick");
    var keepScroll = cats.scrollLeft;
    cats.innerHTML = ""; stor.innerHTML = ""; quick.innerHTML = "";
    quick.appendChild(chip(T("ui.only_free"), state.free, function () { state.free = !state.free; render(); }, null, "quick"));
    quick.appendChild(chip(T("ui.only_low"), state.low, function () { state.low = !state.low; render(); }, null, "quick"));
    var present = {};
    data.items.forEach(function (i) { present[i.cat_key] = true; });
    cats.appendChild(chip(T("ui.all"), state.cat === "all", function () { state.cat = "all"; render(); }));
    CAT_ORDER.filter(function (c) { return present[c]; }).forEach(function (c) {
      cats.appendChild(chip(T("cat." + c), state.cat === c, function () { state.cat = c; render(); }, EMOJI[c]));
    });
    stor.appendChild(chip(T("ui.all"), state.stor === "all", function () { state.stor = "all"; render(); }));
    STORAGE.forEach(function (s) {
      stor.appendChild(chip(T("storage." + s), state.stor === s, function () { state.stor = s; render(); }));
    });
    cats.scrollLeft = keepScroll;
  }

  function isFree(i) { return !!(i.no_cost || !i.price_per_case); }

  function itemCard(i) {
    var li = el("li", "item");
    var head = el("div", "item-head");
    var name = el("h3", "item-name", I18N.itemName(i.code, i.desc_raw) + " ");
    var code = el("span", "code", i.code);
    code.setAttribute("aria-label", T("ui.item_code", { code: i.code }));
    name.appendChild(code);
    head.appendChild(name);
    // Second line on phones (same line as the name on wide screens): price, cases left, storage.
    var sub = el("div", "item-sub");
    var free = isFree(i);
    sub.appendChild(el("span", "price" + (free ? " free" : ""), free ? T("ui.free") : T("ui.price_per_case", { price: I18N.fmtMoney(i.price_per_case) })));
    sub.appendChild(el("span", "left" + (i.low_stock ? " low" : ""), T("ui.cases_left", { n: i.cases_available })));
    if (i.storage_key) sub.appendChild(el("span", "badge " + i.storage_key, T("storage." + i.storage_key)));
    head.appendChild(sub);
    li.appendChild(head);

    if (i.packing) li.appendChild(el("p", "facts", I18N.packing(i.packing)));

    var badges = el("div", "badges");
    if (i.low_stock) badges.appendChild(el("span", "badge low", T("ui.low_stock")));
    if (i.limit != null) badges.appendChild(el("span", "badge limit", T("ui.limit", { n: i.limit })));
    if (badges.childNodes.length) li.appendChild(badges);
    return li;
  }

  function render() {
    var list = document.getElementById("list");
    var asof = document.getElementById("asof");
    var count = document.getElementById("count");
    if (err) {
      list.innerHTML = "";
      var box = el("div", "state");
      box.setAttribute("role", "alert");
      box.appendChild(el("h2", null, T("ui.error_title")));
      box.appendChild(el("p", null, T("ui.error_food")));
      var b = el("button", "btn", T("ui.retry"));
      b.type = "button";
      b.addEventListener("click", function () { window.location.reload(); });
      box.appendChild(b);
      list.appendChild(box);
      count.textContent = "";
      return;
    }
    if (!data) return;
    asof.textContent = T("ui.as_of", { date: I18N.fmtDate(data.as_of, { weekday: "long", year: "numeric", month: "long", day: "numeric" }) });
    renderFilters();

    var q = norm(state.q.trim());
    var shown = data.items.filter(function (i) {
      if (state.cat !== "all" && i.cat_key !== state.cat) return false;
      if (state.stor !== "all" && i.storage_key !== state.stor) return false;
      if (state.free && !isFree(i)) return false;
      if (state.low && !i.low_stock) return false;
      if (!q) return true;
      var hay = norm([I18N.itemName(i.code, i.desc_raw), i.desc_raw, i.code, T("cat." + i.cat_key)].join(" "));
      return q.split(/\s+/).every(function (w) { return hay.indexOf(w) >= 0; });
    });
    count.textContent = T("ui.showing", { n: shown.length, total: data.items.length });

    list.innerHTML = "";
    if (!shown.length) {
      var empty = el("div", "state");
      empty.appendChild(el("p", null, T("ui.no_results")));
      var clr = el("button", "btn secondary", T("ui.clear"));
      clr.type = "button";
      clr.addEventListener("click", function () { state = { q: "", cat: "all", stor: "all", free: false, low: false }; document.getElementById("q").value = ""; render(); });
      empty.appendChild(clr);
      list.appendChild(empty);
      return;
    }
    var groups = {};
    shown.forEach(function (i) { (groups[i.cat_key] = groups[i.cat_key] || []).push(i); });
    var keys = CAT_ORDER.filter(function (c) { return groups[c]; });
    Object.keys(groups).forEach(function (c) { if (keys.indexOf(c) < 0) keys.push(c); });
    keys.forEach(function (c) {
      var sec = el("section", "cat");
      var id = "cat-" + c;
      sec.setAttribute("aria-labelledby", id);
      var h = el("h2");
      h.id = id;
      var em = el("span", "emoji", EMOJI[c] || "📦");
      em.setAttribute("aria-hidden", "true");
      h.appendChild(em);
      h.appendChild(document.createTextNode(T("cat." + c)));
      sec.appendChild(h);
      var ul = el("ul", "items");
      groups[c].sort(function (a, b) { return I18N.itemName(a.code, a.desc_raw).localeCompare(I18N.itemName(b.code, b.desc_raw), I18N.locale()); })
        .forEach(function (i) { ul.appendChild(itemCard(i)); });
      sec.appendChild(ul);
      list.appendChild(sec);
    });
  }

  var timer = null;
  document.getElementById("q").addEventListener("input", function (e) {
    clearTimeout(timer);
    var v = e.target.value;
    timer = setTimeout(function () { state.q = v; render(); }, 120);
  });

  var cfg = {};
  function renderAll() { render(); I18N.renderCall(document.getElementById("call"), cfg); }
  I18N.onChange(renderAll);
  // "My orders" link only if this browser opened an order page before.
  var tok = I18N.rememberedToken();
  if (tok) {
    document.getElementById("nav-orders").href = "order.html?k=" + tok;
    document.getElementById("nav").hidden = false;
  }
  var url = "data/food.json";
  Promise.all([
    I18N.init(),
    fetch(url, { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { if (!d || !Array.isArray(d.items)) throw new Error("bad food.json"); data = d; })
      .catch(function () { err = true; }),
    I18N.config().then(function (x) { cfg = x; })
  ]).then(renderAll);
})();
