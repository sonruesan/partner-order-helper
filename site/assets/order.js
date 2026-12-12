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
    return ol;
  }

  function changesBox(changes) {
    var box = el("section", "changed");
    var h = el("h3", null, T("ui.what_changed"));
    box.appendChild(h);
    var ul = el("ul");
    changes.forEach(function (c) {
      var li = el("li");
      li.appendChild(el("span", "what", I18N.itemName(c.code, c.desc_raw)));
      li.appendChild(document.createTextNode(" "));
      var amount = c.to == null
        ? T("ui.cases_changed_unknown")
        : (c.result_key === "added" || c.from == null
          ? T("ui.cases_added", { n: c.to })
          : T("ui.cases_from_to", { from: c.from, to: c.to }));
      li.appendChild(el("span", "fromto", amount));
      li.appendChild(el("span", "why", T("result." + c.result_key) + (c.reason_key ? ": " + T("reason." + c.reason_key) : "")));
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

  function orderCard(o) {
    var art = el("article", "order");
    var head = el("div", "order-head");
    var h = el("h2", null, I18N.fmtDate(o.requested_date));
    head.appendChild(h);
    head.appendChild(el("span", "code", T("ui.order_no", { no: o.order_no })));
    art.appendChild(head);
    var how = /deliver/i.test(o.delivery_or_pickup || "") ? T("ui.delivery") : T("ui.pickup");
    // Known status: translated label + timeline. Unknown/missing: show the raw export text (if any), no timeline.
    var known = STEPS.indexOf(o.status_key) >= 0;
    var statusText = known ? T("status." + o.status_key) : (o.status || "");
    art.appendChild(el("p", "order-meta", how + "." + (statusText ? " " + statusText + "." : "")));
    if (known) art.appendChild(timeline(o.status_key));
    if (o.changes && o.changes.length) art.appendChild(changesBox(o.changes));
    else art.appendChild(el("p", "nochange", T("ui.no_changes")));
    art.appendChild(truckBox(o));
    if (o.comment) art.appendChild(el("p", "order-meta", T("ui.your_note", { note: o.comment })));
    if (o.lines && o.lines.length) art.appendChild(linesTable(o.lines));
    return art;
  }

  function render() {
    var c = document.getElementById("content");
    c.innerHTML = "";
    if (problem === "missing") { c.appendChild(stateBox("ui.no_link_title", "ui.no_link")); return; }
    if (problem === "bad") { c.appendChild(stateBox("ui.bad_link_title", "ui.bad_link")); return; }
    if (!data) return;
    var p = el("section", "partner");
    p.setAttribute("aria-label", T("ui.your_pantry"));
    p.appendChild(el("p", null, tData("ptype", data.type) + (data.town ? ", " + data.town : "")));
    if (data.gets_food_by) p.appendChild(el("p", "order-meta", tData("getsfood", data.gets_food_by)));
    if (data.distribution_days && data.distribution_days.length)
      p.appendChild(el("p", "order-meta", T("ui.distribution_days", { days: data.distribution_days.map(dayName).join(", ") })));
    if (data.as_of) p.appendChild(el("p", "order-meta", T("ui.as_of", { date: I18N.fmtDate(data.as_of) })));
    c.appendChild(p);
    if (!data.orders || !data.orders.length) {
      var e = el("div", "state");
      e.appendChild(el("p", null, T("ui.no_orders")));
      var a = el("a", "btn", T("ui.see_food"));
      a.href = "index.html";
      e.appendChild(a);
      c.appendChild(e);
      return;
    }
    data.orders.forEach(function (o) { c.appendChild(orderCard(o)); });
  }

  document.getElementById("print").addEventListener("click", function () {
    [].forEach.call(document.querySelectorAll("details.lines"), function (d) { d.open = true; });
    window.print();
  });
  I18N.onChange(render);

  var k = (I18N.params().get("k") || "").trim().toLowerCase();
  var load;
  if (!k) { problem = "missing"; load = Promise.resolve(); }
  else if (!/^[a-f0-9]{16}$/.test(k)) { problem = "bad"; load = Promise.resolve(); }
  else {
    load = fetch("data/p/" + k + ".json", { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { if (!d || !Array.isArray(d.orders)) throw new Error("bad"); data = d; })
      .catch(function () { problem = "bad"; });
  }
  Promise.all([I18N.init(), load]).then(render);
})();
