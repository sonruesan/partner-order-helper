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
    if (canChange(o)) art.appendChild(changeBlock(o));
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

  /* ---------- Change requests by structured text (no backend; a person at the food bank approves) ---------- */
  var CR_KEY = "poh_change_requests";
  var CR_OPEN = ["received", "reviewed", "released"]; // not yet packed/delivered
  var foodP = null;
  function canChange(o) { return CR_OPEN.indexOf(o.status_key) >= 0; }
  function crAll() {
    try { var a = JSON.parse(localStorage.getItem(CR_KEY) || "[]"); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function crSave(list) { try { localStorage.setItem(CR_KEY, JSON.stringify(list)); return true; } catch (e) { return false; } }
  function lineNow(l) { var n = l.cases_released != null ? l.cases_released : l.cases_ordered; return n == null ? 0 : n; }
  function loadFood() {
    if (!foodP) {
      foodP = fetch("data/food.json", { cache: "no-cache" })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (d) { return (d && d.items) || []; })
        .catch(function () { return []; });
    }
    return foodP;
  }

  function changeBlock(o) {
    var box = el("div", "cr-block");
    var mine = crAll().filter(function (r) { return r.order_no === o.order_no && r.partner_id === data.partner_id; });
    if (mine.length) {
      var last = mine[mine.length - 1];
      box.appendChild(el("p", "cr-pending", T("ui.cr_pending", { ref: last.ref })));
    }
    var b = el("button", "btn secondary cr-ask", T("ui.cr_ask"));
    b.type = "button";
    b.setAttribute("data-cr-order", o.order_no);
    b.addEventListener("click", function () { openSheet(o, b); });
    box.appendChild(b);
    return box;
  }

  function crCopy(text, status) {
    function ok() { status.textContent = T("ui.cr_copied"); }
    function fallback() {
      var ta = el("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed"; ta.style.opacity = "0";
      (document.querySelector("dialog[open]") || document.body).appendChild(ta);
      ta.select();
      var done = false;
      try { done = document.execCommand("copy"); } catch (e) { done = false; }
      ta.remove();
      status.textContent = done ? T("ui.cr_copied") : T("ui.cr_copy_failed");
    }
    // The clipboard promise can hang in a sandboxed or unfocused frame (MISTAKES #11): fall back after 1.5 s.
    if (navigator.clipboard && window.isSecureContext) {
      var settled = false;
      var t = setTimeout(function () { if (!settled) { settled = true; fallback(); } }, 1500);
      try {
        navigator.clipboard.writeText(text).then(function () { if (!settled) { settled = true; clearTimeout(t); ok(); } },
          function () { if (!settled) { settled = true; clearTimeout(t); fallback(); } });
      } catch (e) { settled = true; clearTimeout(t); fallback(); }
    } else fallback();
  }

  function buildRequest(o, rows, note) {
    var lang = I18N.lang();
    var prev = crAll().filter(function (r) { return r.order_no === o.order_no; }).length;
    var ref = "CR-" + o.order_no + "-" + (prev + 1);
    var changed = rows.filter(function (r) { return r.to !== r.from; });
    var tokens = [], human = [];
    changed.forEach(function (r) {
      var name = I18N.itemName(r.code, r.desc_raw);
      if (r.to === 0 && r.from > 0) {
        tokens.push(r.code + ":x");
        human.push(T("msg.cr_line_remove", { item: name, from: r.from }));
      } else {
        var d = r.to - r.from;
        tokens.push(r.code + ":" + (d > 0 ? "+" : "-") + Math.abs(d));
        if (r.from === 0) human.push(T("msg.cr_line_add", { item: name, n: r.to }));
        else human.push(T(d > 0 ? "msg.cr_line_more" : "msg.cr_line_fewer", { item: name, from: r.from, to: r.to }));
      }
    });
    var msg = [T("msg.cr_request", { partner: data.partner_id, order: o.order_no, date: I18N.fmtDate(o.requested_date) })];
    human.forEach(function (h) { msg.push("- " + h); });
    if (note) msg.push(T("msg.cr_note", { note: note }));
    msg.push(T("msg.cr_ref", { ref: ref }));
    // Machine line for staff: #CR <partner> <order> <ref> L:<lang> CODE:+N | CODE:-N | CODE:x
    msg.push("#CR " + data.partner_id + " " + o.order_no + " " + ref + " L:" + lang + " " + tokens.join(" "));
    return {
      ref: ref, partner_id: data.partner_id,
      partner_name: [data.type, data.town].filter(Boolean).join(", ") || null,
      order_no: o.order_no, delivery_date: o.requested_date, status_at_request: o.status_key,
      lines: changed.map(function (r) { return { code: r.code, name: r.desc_raw || null, from: r.from, to: r.to }; }),
      note: note || "", lang: lang, created: new Date().toISOString(), status: "new", source: "partner_page",
      text: msg.join("\n")
    };
  }

  function openSheet(o, opener) {
    var rows = (o.lines || []).map(function (l) {
      var n = lineNow(l);
      return { code: l.code, desc_raw: l.desc_raw, from: n, to: n };
    });
    var dlg = el("dialog", "cr-sheet");
    dlg.setAttribute("aria-labelledby", "cr-h");
    var form = el("form", "cr-form");
    form.method = "dialog";
    var head = el("div", "cr-head");
    var h = el("h2", null, T("ui.cr_ask")); h.id = "cr-h";
    head.appendChild(h);
    var x = el("button", "cr-x", "×");
    x.type = "button"; x.setAttribute("aria-label", T("ui.cr_close"));
    head.appendChild(x);
    form.appendChild(head);
    form.appendChild(el("p", "order-meta", T("ui.cr_order_line", { no: o.order_no, date: I18N.fmtDate(o.requested_date) })));
    form.appendChild(el("p", "cr-intro", T("ui.cr_intro")));
    var list = el("ul", "cr-lines");
    form.appendChild(list);

    function drawLines() {
      list.innerHTML = "";
      rows.forEach(function (r, i) {
        var name = I18N.itemName(r.code, r.desc_raw);
        var li = el("li", "cr-line" + (r.to === 0 && r.from > 0 ? " cr-gone" : ""));
        var info = el("div", "cr-info");
        info.appendChild(el("strong", null, name));
        var sub = r.from > 0 ? T("ui.cr_was", { n: r.from }) : T("ui.tag_added");
        info.appendChild(el("span", "code", r.code + " · " + sub));
        li.appendChild(info);
        if (r.to === 0 && r.from > 0) {
          li.appendChild(el("span", "cr-count", T("ui.cr_will_remove")));
          var u = el("button", "btn secondary cr-small", T("ui.cr_undo"));
          u.type = "button";
          u.addEventListener("click", function () { r.to = r.from; drawLines(); focusLine(i, ".cr-minus"); });
          li.appendChild(u);
        } else {
          var step = el("div", "cr-step");
          var minus = el("button", "cr-btn cr-minus", "−");
          minus.type = "button"; minus.setAttribute("aria-label", T("ui.cr_fewer", { item: name }));
          minus.disabled = r.to <= 0;
          var count = el("output", "cr-count", T(r.to === 1 ? "ui.cr_case_one" : "ui.cr_cases", { n: r.to }));
          count.setAttribute("aria-live", "polite");
          var plus = el("button", "cr-btn cr-plus", "+");
          plus.type = "button"; plus.setAttribute("aria-label", T("ui.cr_more", { item: name }));
          if (r.limit != null && r.to >= r.limit) plus.disabled = true;
          minus.addEventListener("click", function () {
            r.to = Math.max(0, r.to - 1);
            if (r.to === 0 && r.from === 0) { rows.splice(i, 1); drawLines(); var a = form.querySelector(".cr-search"); if (a) a.focus(); return; }
            drawLines(); focusLine(i, r.to === 0 ? ".cr-small" : ".cr-minus");
          });
          plus.addEventListener("click", function () { r.to += 1; drawLines(); focusLine(i, ".cr-plus"); });
          step.appendChild(minus); step.appendChild(count); step.appendChild(plus);
          li.appendChild(step);
          if (r.from > 0) {
            var rm = el("button", "btn secondary cr-small", T("ui.cr_remove"));
            rm.type = "button";
            rm.addEventListener("click", function () { r.to = 0; drawLines(); focusLine(i, ".cr-small"); });
            li.appendChild(rm);
          }
        }
        list.appendChild(li);
      });
    }
    function focusLine(i, sel) {
      var li = list.children[i];
      var b = li && (li.querySelector(sel + ":not([disabled])") || li.querySelector("button:not([disabled])"));
      if (b) b.focus();
    }

    // Add an item: search over the food list
    var addBox = el("div", "cr-add");
    var lab = el("label", "field", T("ui.cr_add"));
    lab.setAttribute("for", "cr-q");
    addBox.appendChild(lab);
    var q = el("input", "cr-search");
    q.type = "search"; q.id = "cr-q"; q.autocomplete = "off";
    q.setAttribute("placeholder", T("ui.cr_search"));
    addBox.appendChild(q);
    var res = el("ul", "cr-results");
    res.setAttribute("aria-live", "polite");
    addBox.appendChild(res);
    form.appendChild(addBox);
    var food = [];
    loadFood().then(function (f) { food = f; });
    function search() {
      res.innerHTML = "";
      var s = q.value.trim().toLowerCase();
      if (s.length < 2) return;
      var have = {};
      rows.forEach(function (r) { have[r.code] = 1; });
      var hits = food.filter(function (it) {
        if (have[it.code]) return false;
        var n = (I18N.itemName(it.code, it.desc_raw) + " " + (it.desc_raw || "") + " " + it.code).toLowerCase();
        return n.indexOf(s) >= 0;
      }).slice(0, 6);
      if (!hits.length) { res.appendChild(el("li", "muted", T("ui.cr_no_match"))); return; }
      hits.forEach(function (it) {
        var li = el("li", "cr-hit");
        var name = I18N.itemName(it.code, it.desc_raw);
        var info = el("div", "cr-info");
        info.appendChild(el("strong", null, name));
        var bits = [];
        var out = it.cases_available != null && it.cases_available <= 0;
        bits.push(out ? T("ui.cr_out") : it.cases_available != null ? T("ui.cr_avail", { n: it.cases_available }) : "");
        if (it.limit != null) bits.push(T("ui.cr_limit", { n: it.limit }));
        info.appendChild(el("span", "code", bits.filter(Boolean).join(" · ")));
        li.appendChild(info);
        var add = el("button", "btn secondary cr-small", "+");
        add.type = "button";
        add.setAttribute("aria-label", T("ui.cr_add_item", { item: name }));
        add.disabled = out;
        add.addEventListener("click", function () {
          var lim = it.limit;
          if (it.cases_available != null) lim = lim == null ? it.cases_available : Math.min(lim, it.cases_available);
          rows.push({ code: it.code, desc_raw: it.desc_raw, from: 0, to: 1, limit: lim });
          q.value = ""; res.innerHTML = "";
          drawLines(); focusLine(rows.length - 1, ".cr-plus");
        });
        li.appendChild(add);
        res.appendChild(li);
      });
    }
    q.addEventListener("input", search);
    q.addEventListener("keydown", function (e) { if (e.key === "Enter") e.preventDefault(); });

    var nl = el("label", "field", T("ui.cr_note"));
    nl.setAttribute("for", "cr-note");
    form.appendChild(nl);
    var note = el("textarea", "cr-note");
    note.id = "cr-note"; note.rows = 2; note.maxLength = 200;
    form.appendChild(note);
    var err = el("p", "cr-err");
    err.setAttribute("role", "alert");
    form.appendChild(err);
    var send = el("button", "btn cr-send", T("ui.cr_send"));
    send.type = "button";
    form.appendChild(send);
    dlg.appendChild(form);

    function close() { if (dlg.open) dlg.close(); }
    x.addEventListener("click", close);
    dlg.addEventListener("click", function (e) { if (e.target === dlg) close(); }); // tap the backdrop
    dlg.addEventListener("close", function () {
      dlg.remove();
      document.removeEventListener("keydown", trap, true);
      if (sent) renderAll();
      var again = document.querySelector('[data-cr-order="' + o.order_no + '"]') || opener;
      if (again && again.focus) again.focus();
    });
    // Focus trap (showModal already makes the page behind inert; this keeps Tab cycling inside).
    function trap(e) {
      if (e.key !== "Tab" || !dlg.open) return;
      var f = [].filter.call(dlg.querySelectorAll("button,input,textarea,a[href],select"), function (n) { return !n.disabled && n.offsetParent !== null; });
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
    document.addEventListener("keydown", trap, true);

    var sent = false;
    send.addEventListener("click", function () {
      if (!rows.some(function (r) { return r.to !== r.from; })) { err.textContent = T("ui.cr_nothing"); return; }
      var req = buildRequest(o, rows, note.value.trim().slice(0, 200));
      var all = crAll(); all.push(req); crSave(all);
      sent = true;
      showSent(form, req, close);
    });

    drawLines();
    document.body.appendChild(dlg);
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
    var first = form.querySelector(".cr-btn,.cr-small");
    if (first) first.focus();
  }

  function showSent(form, req, close) {
    form.innerHTML = "";
    var h = el("h2", "cr-ok", T("ui.cr_sent_title"));
    h.id = "cr-h"; h.tabIndex = -1;
    form.appendChild(h);
    form.appendChild(el("p", "cr-ref", T("ui.cr_ref", { ref: req.ref })));
    var lab = el("label", "field", T("ui.cr_message"));
    lab.setAttribute("for", "cr-msg");
    form.appendChild(lab);
    var ta = el("textarea", "cr-msg");
    ta.id = "cr-msg"; ta.readOnly = true; ta.rows = 7; ta.value = req.text;
    form.appendChild(ta);
    var phone = String((cfg && cfg.partner_line_phone) || "").replace(/[^0-9+]/g, "");
    var actions = el("div", "cr-actions");
    if (phone.length >= 3) {
      var a = el("a", "btn", T("ui.cr_text_us"));
      a.href = "sms:" + phone + "?&body=" + encodeURIComponent(req.text);
      actions.appendChild(a);
    } else {
      form.appendChild(el("p", "muted", T("ui.cr_no_phone")));
    }
    var cp = el("button", "btn secondary", T("ui.cr_copy"));
    cp.type = "button";
    actions.appendChild(cp);
    var done = el("button", "btn secondary", T("ui.cr_done"));
    done.type = "button";
    done.addEventListener("click", close);
    actions.appendChild(done);
    form.appendChild(actions);
    var st = el("p", "cr-status");
    st.setAttribute("role", "status");
    form.appendChild(st);
    cp.addEventListener("click", function () { crCopy(req.text, st); });
    h.focus();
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
