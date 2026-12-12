/* "My orders" page: order.html?k=TOKEN reads data/p/<TOKEN>.json. */
(function () {
  "use strict";
  var T = function (k, v) { return I18N.t(k, v); };
  // Translate a raw export value via key "<prefix>.<slug>"; fall back to the raw text if no translation.
  function tData(prefix, raw) {
    if (!raw) return "";
    var key = prefix + "." + String(raw).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    var out = T(key);
    return out === key ? raw : out;
  }
  var STEPS = ["received", "reviewed", "released", "packed", "delivered"];
  var DAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  var data = null, problem = null; // problem: "missing" | "bad"

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function dayName(d) {
    var i = DAY_INDEX[d];
    if (i == null) return d;
    // 2026-11-29 is a Sunday; add i days.
    try { return new Intl.DateTimeFormat(I18N.locale(), { weekday: "long" }).format(new Date(2026, 10, 29 + i)); }
    catch (e) { return d; }
  }

  function stateBox(titleKey, bodyKey) {
    var box = el("div", "state");
    box.setAttribute("role", "alert");
    box.appendChild(el("h2", null, T(titleKey)));
    box.appendChild(el("p", null, T(bodyKey)));
    box.appendChild(el("p", null, T("ui.call_us")));
    var a = el("a", "btn secondary", T("ui.see_food"));
    a.href = "index.html";
    box.appendChild(a);
    return box;
  }

  function timeline(statusKey) {
    var idx = STEPS.indexOf(statusKey);
    var wrap = el("div", "progress");
    // Phones: one line "Step 2 of 5: <label>" + thin bar. Wide screens (>=600px): full 5-step timeline.
    var compact = el("div", "steps-compact");
    compact.appendChild(el("p", "step-text", T("ui.step_of", { n: idx + 1, total: STEPS.length, label: T("status." + statusKey) })));
    var bar = el("div", "bar");
    bar.setAttribute("aria-hidden", "true");
    var fill = el("span");
    fill.style.width = Math.round(((idx + 1) / STEPS.length) * 100) + "%";
    bar.appendChild(fill);
    compact.appendChild(bar);
    wrap.appendChild(compact);
    var ol = el("ol", "timeline");
    ol.setAttribute("aria-label", T("ui.progress"));
    STEPS.forEach(function (s, i) {
      var li = el("li", null, T("status." + s));
      if (idx >= 0 && i <= idx) {
        li.classList.add("done");
        li.appendChild(el("span", "sr-only", " " + T("ui.step_done")));
      }
      if (i === idx) { li.classList.add("current"); li.setAttribute("aria-current", "step"); }
      ol.appendChild(li);
    });
    wrap.appendChild(ol);
    return wrap;
  }

  var KIND = {
    removed: ["removed", "\u2212", "ui.tag_removed"],
    reduced: ["less", "\u2193", "ui.tag_less"],
    "short": ["less", "\u2193", "ui.tag_less"],
    added: ["added", "+", "ui.tag_added"],
    placeholder: ["check", "?", "ui.tag_check"]
  };

  function changesBox(changes) {
    var box = el("section", "changed");
    box.appendChild(el("h3", null, T("ui.what_changed")));
    var ul = el("ul");
    changes.forEach(function (c) {
      var k = KIND[c.result_key] || ["check", "?", "ui.tag_check"];
      var li = el("li", "chg chg-" + k[0]);
      var tag = el("span", "tag");
      var g = el("span", "glyph", k[1]);
      g.setAttribute("aria-hidden", "true");
      tag.appendChild(g);
      tag.appendChild(el("span", "tag-word", T(k[2])));
      li.appendChild(tag);
      var body = el("div", "chg-body");
      body.appendChild(el("strong", "what", I18N.itemName(c.code, c.desc_raw)));
      var amount = c.to == null
        ? T("ui.cases_changed_unknown")
        : (c.result_key === "added" || c.from == null
          ? T("ui.cases_added", { n: c.to })
          : T("ui.cases_from_to", { from: c.from, to: c.to }));
      body.appendChild(el("span", "fromto", amount));
      body.appendChild(el("span", "why", T("result." + c.result_key) + (c.reason_key ? ": " + T("reason." + c.reason_key) : "")));
      li.appendChild(body);
      ul.appendChild(li);
    });
    box.appendChild(ul);
    return box;
  }

  function truckBox(o) {
    var box = el("div", "truck");
    var w = o.window;
    var isDelivery = /deliver/i.test(o.delivery_or_pickup || "");
    if (w && w.window) {
      var parts = String(w.window).split("-");
      box.appendChild(el("p", "big", T("ui.truck_window", { start: I18N.fmtTime(parts[0]), end: I18N.fmtTime(parts[1] || "") })));
      if (w.date && w.date !== o.requested_date) box.appendChild(el("p", null, I18N.fmtDate(w.date)));
      box.appendChild(el("p", null, T("ui.truck_note")));
      if (o.time_chosen) box.appendChild(el("p", null, T("ui.time_you_picked", { time: I18N.fmtTime(o.time_chosen) })));
      if (w.note) box.appendChild(el("p", null, T("ui.driver_note", { note: w.note })));
    } else if (isDelivery) {
      box.appendChild(el("p", "big", T("ui.no_window")));
      if (o.time_chosen) box.appendChild(el("p", null, T("ui.time_you_picked", { time: I18N.fmtTime(o.time_chosen) })));
    } else {
      box.appendChild(el("p", "big", T("ui.pickup_time", { time: I18N.fmtTime(o.time_chosen) })));
    }
    return box;
  }

  function linesTable(lines) {
    var d = el("details", "lines");
    d.appendChild(el("summary", null, T("ui.all_items", { n: lines.length })));
    var tbl = el("table", "line-table");
    var thead = el("thead"), tr = el("tr");
    tr.appendChild(el("th", null, T("ui.col_item")));
    tr.appendChild(el("th", "num", T("ui.col_ordered")));
    tr.appendChild(el("th", "num", T("ui.col_getting")));
    tr.appendChild(el("th", null, T("ui.col_result")));
    [].forEach.call(tr.children, function (th) { th.setAttribute("scope", "col"); });
    thead.appendChild(tr); tbl.appendChild(thead);
    var tb = el("tbody");
    lines.forEach(function (l) {
      var r = el("tr");
      r.appendChild(el("td", null, I18N.itemName(l.code, l.desc_raw)));
      r.appendChild(el("td", "num", l.cases_ordered == null ? "–" : String(l.cases_ordered)));
      var got = l.cases_picked != null ? l.cases_picked : l.cases_released;
      r.appendChild(el("td", "num", got == null ? "–" : String(got)));
      r.appendChild(el("td", null, T("result." + (l.result_key || "pending"))));
      tb.appendChild(r);
    });
    tbl.appendChild(tb);
    d.appendChild(tbl);
    return d;
  }

  function isDelivery(o) { return /deliver/i.test(o.delivery_or_pickup || ""); }
  function statusLabel(o) {
    return STEPS.indexOf(o.status_key) >= 0 ? T("status." + o.status_key) : (o.status || "");
  }
  function windowText(o) {
    var w = o.window;
    if (w && w.window) {
      var parts = String(w.window).split("-");
      return I18N.fmtTimeRange(parts[0], parts[1] || "");
    }
    return null;
  }

  function cardBody(art, o) {
    var known = STEPS.indexOf(o.status_key) >= 0;
    if (known) art.appendChild(timeline(o.status_key));
    else if (o.status) art.appendChild(el("p", "order-meta", o.status));
    if (o.changes && o.changes.length) art.appendChild(changesBox(o.changes));
    else art.appendChild(el("p", "nochange", T("ui.no_changes")));
    art.appendChild(truckBox(o));
    if (o.comment) art.appendChild(el("p", "order-meta", T("ui.your_note", { note: o.comment })));
    if (o.lines && o.lines.length) art.appendChild(linesTable(o.lines));
  }

  function orderCard(o) {
    var art = el("article", "order");
    var head = el("div", "order-head");
    head.appendChild(el("h3", null, I18N.fmtDate(o.requested_date)));
    head.appendChild(el("span", "code", T("ui.order_no", { no: o.order_no })));
    art.appendChild(head);
    var how = isDelivery(o) ? T("ui.delivery") : T("ui.pickup");
    var st = statusLabel(o);
    art.appendChild(el("p", "order-meta", how + "." + (st ? " " + st + "." : "")));
    cardBody(art, o);
    return art;
  }

  // No changes and no truck window: one compact row that expands.
  function compactRow(o) {
    var d = el("details", "order compact");
    var sum = el("summary");
    sum.appendChild(el("strong", null, I18N.fmtDate(o.requested_date, { weekday: "short", month: "short", day: "numeric" })));
    sum.appendChild(el("span", "dot", " · "));
    sum.appendChild(el("span", null, statusLabel(o)));
    sum.appendChild(el("span", "dot", " · "));
    sum.appendChild(el("span", "muted", T("ui.no_changes_yet")));
    d.appendChild(sum);
    var inner = el("div", "compact-body");
    inner.appendChild(el("p", "code", T("ui.order_no", { no: o.order_no })));
    inner.appendChild(el("p", "order-meta", isDelivery(o) ? T("ui.delivery") : T("ui.pickup")));
    cardBody(inner, o);
    d.appendChild(inner);
    return d;
  }

  function heroCard(o) {
    var art = el("section", "order hero");
    art.setAttribute("aria-labelledby", "hero-h");
    var h = el("h2", "hero-label", T("ui.next_order"));
    h.id = "hero-h";
    art.appendChild(h);
    art.appendChild(el("p", "hero-date", I18N.fmtDate(o.requested_date, { weekday: "long", month: "long", day: "numeric" })));
    var wt = windowText(o);
    if (wt) art.appendChild(el("p", "hero-window", wt));
    else if (!isDelivery(o) && o.time_chosen) art.appendChild(el("p", "hero-window", I18N.fmtTime(o.time_chosen)));
    else art.appendChild(el("p", "hero-window unset", T("ui.time_not_set")));
    var row = el("p", "hero-row");
    row.appendChild(el("span", "pill", isDelivery(o) ? T("ui.delivery") : T("ui.pickup")));
    var st = statusLabel(o);
    if (st) row.appendChild(el("span", "pill status s-" + (o.status_key || "x"), st));
    art.appendChild(row);
    var n = (o.changes || []).length;
    if (n) art.appendChild(el("p", "hero-changed", T("ui.n_changed", { n: n })));
    art.appendChild(el("p", "code", T("ui.order_no", { no: o.order_no })));
    cardBody(art, o);
    return art;
  }

  function section(titleKey, orders) {
    if (!orders.length) return null;
    var sec = el("section", "group");
    sec.appendChild(el("h2", null, T(titleKey)));
    orders.forEach(function (o) {
      var plain = !(o.changes && o.changes.length) && !(o.window && o.window.window);
      sec.appendChild(plain ? compactRow(o) : orderCard(o));
    });
    return sec;
  }

  function partnerBox() {
    var p = el("section", "partner");
    p.setAttribute("aria-label", T("ui.your_pantry"));
    p.appendChild(el("h2", null, T("ui.your_pantry")));
    p.appendChild(el("p", null, tData("ptype", data.type) + (data.town ? ", " + data.town : "")));
    if (data.gets_food_by) p.appendChild(el("p", null, tData("getsfood", data.gets_food_by)));
    if (data.distribution_days && data.distribution_days.length)
      p.appendChild(el("p", null, T("ui.distribution_days", { days: data.distribution_days.map(dayName).join(", ") })));
    if (data.as_of) p.appendChild(el("p", null, T("ui.as_of", { date: I18N.fmtDate(data.as_of) })));
    return p;
  }

  function byDate(dir) {
    return function (a, b) {
      var x = String(a.requested_date || ""), y = String(b.requested_date || "");
      if (x === y) return String(a.order_no || "").localeCompare(String(b.order_no || ""));
      return (x < y ? -1 : 1) * dir;
    };
  }

  function render() {
    var c = document.getElementById("content");
    c.innerHTML = "";
    if (problem === "missing") { c.appendChild(stateBox("ui.no_link_title", "ui.no_link")); return; }
    if (problem === "bad") { c.appendChild(stateBox("ui.bad_link_title", "ui.bad_link")); return; }
    if (!data) return;
    if (!data.orders || !data.orders.length) {
      var e = el("div", "state");
      e.appendChild(el("p", null, T("ui.no_orders")));
      var a = el("a", "btn", T("ui.see_food"));
      a.href = "index.html";
      e.appendChild(a);
      c.appendChild(e);
      c.appendChild(partnerBox());
      return;
    }
    var asOf = String(data.as_of || "");
    var isUp = function (o) { return String(o.requested_date || "") >= asOf; };
    var up = data.orders.filter(isUp).sort(byDate(1));
    var past = data.orders.filter(function (o) { return !isUp(o); }).sort(byDate(-1));
    var hero = up[0] || null;
    var restUp = up.slice(1);
    var has = function (o) { return o.changes && o.changes.length; };
    if (hero) c.appendChild(heroCard(hero));
    var changed = restUp.filter(has).concat(past.filter(has));
    [section("ui.changed_orders", changed),
     section("ui.other_upcoming", restUp.filter(function (o) { return !has(o); })),
     section("ui.past_orders", past.filter(function (o) { return !has(o); }))
    ].forEach(function (s) { if (s) c.appendChild(s); });
    c.appendChild(partnerBox());
  }

  var cfg = {};
  function renderAll() { render(); I18N.renderCall(document.getElementById("call"), cfg); }

  document.getElementById("print").addEventListener("click", function () {
    [].forEach.call(document.querySelectorAll("details"), function (d) { d.open = true; });
    window.print();
  });
  I18N.onChange(renderAll);

  var k = (I18N.params().get("k") || "").trim().toLowerCase();
  var load;
  if (!k) { problem = "missing"; load = Promise.resolve(); }
  else if (!/^[a-f0-9]{16}$/.test(k)) { problem = "bad"; load = Promise.resolve(); }
  else {
    load = fetch("data/p/" + k + ".json", { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { if (!d || !Array.isArray(d.orders)) throw new Error("bad"); data = d; I18N.rememberToken(k); })
      .catch(function () { problem = "bad"; });
  }
  Promise.all([I18N.init(), load, I18N.config().then(function (x) { cfg = x; })]).then(renderAll);
})();
