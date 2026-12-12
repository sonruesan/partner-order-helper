/* Staff helper (local only, opened from disk via file://). No fetch: data comes from
   window.STAFF_DATA (data.js) and message templates from window.STAFF_I18N (i18n.js, generated). */
(function () {
  "use strict";
  var D = window.STAFF_DATA;
  var I = window.STAFF_I18N || { en: {} };
  var LOCALES = { en: "en-US", es: "es-US", vi: "vi-VN" };
  var LANG_NAMES = { en: "English", es: "Español", vi: "Tiếng Việt" };

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  if (!D || !Array.isArray(D.partners)) { $("nodata").hidden = false; return; }
  $("asof").textContent = "Data as of " + fmtDate(D.as_of, "en", true) + ". Read-only copy of the Primarius exports.";

  /* ---------- i18n for drafts ---------- */
  var missingKeys = null; // set by buildDraft: keys that fell back to English for a non-English draft
  function tl(lang, key, vars) {
    var s = (I[lang] && I[lang][key]);
    if (s == null && lang !== "en" && missingKeys && missingKeys.indexOf(key) < 0) missingKeys.push(key);
    if (s == null) s = I.en && I.en[key];
    if (s == null) s = EN_FALLBACK[key];
    if (s == null) s = key;
    // Never leave a raw {placeholder} in text staff might send.
    return String(s).replace(/\{(\w+)\}/g, function (m, n) {
      if (vars && vars[n] != null) return String(vars[n]);
      console.warn("staff i18n: no value for {" + n + "} in " + key);
      return "";
    });
  }
  /* Used only if i18n.js lacks a key (new keys before the orchestrator regenerates it). */
  var EN_FALLBACK = {
    "msg.change_item": "{item}: {from} → {to} cases",
    "msg.change_added": "{item}: {n} cases added",
    "msg.change_reason": "{change} ({reason})",
    "msg.window_day": "On {day}, your driver plans to arrive between {start} and {end}.",
    "ui.cases_changed_unknown": "Number of cases changed — ask us"
  };
  function itemName(lang, code, raw) {
    var k = "item." + code;
    if (I[lang] && I[lang][k]) return I[lang][k];
    if (I.en && I.en[k]) return I.en[k];
    return raw || code;
  }
  function fmtDate(iso, lang, withYear) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
    if (!m) return iso || "";
    var opts = { weekday: "long", month: "long", day: "numeric" };
    if (withYear) opts.year = "numeric";
    try { return new Intl.DateTimeFormat(LOCALES[lang] || "en-US", opts).format(new Date(+m[1], +m[2] - 1, +m[3])); }
    catch (e) { return iso; }
  }
  function fmtTime(hhmm, lang) {
    var m = /^(\d{1,2}):(\d{2})/.exec(hhmm || "");
    if (!m) return hhmm || "";
    try { return new Intl.DateTimeFormat(LOCALES[lang] || "en-US", { hour: "numeric", minute: "2-digit" }).format(new Date(2000, 0, 1, +m[1], +m[2])); }
    catch (e) { return hhmm; }
  }

  /* ---------- copy helper (clipboard API, falls back to execCommand for file://) ---------- */
  function copyText(text, btn) {
    function done() {
      var s = btn.parentNode.querySelector(".copied") || el("span", "copied");
      s.setAttribute("role", "status");
      s.textContent = "Copied";
      btn.after(s);
      setTimeout(function () { s.textContent = ""; }, 2500);
    }
    function fallback() {
      var ta = el("textarea");
      ta.value = text;
      ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); done(); } catch (e) { var m = btn.parentNode.querySelector(".copied") || el("span", "copied"); m.textContent = "Copy failed - select the text and press Ctrl+C"; btn.after(m); }
      ta.remove();
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  }

  /* ---------- public site address (for full partner links) ---------- */
  function siteBase() {
    var b = "";
    try { b = localStorage.getItem("siteBase") || ""; } catch (e) { /* ignore */ }
    if (!b && D.site_base_url) b = D.site_base_url;
    return String(b || "").trim();
  }
  /* Full link only. With no public address set we return "" (a relative link is useless on a phone). */
  function fullLink(p) {
    var b = siteBase();
    if (!p.link || !b) return "";
    return b.replace(/\/+$/, "") + "/" + p.link.replace(/^\/+/, "");
  }
  var NO_BASE_WARN = "Set the public site address first (box below). Until then the draft has no link to the partner's page.";

  /* ---------- phone line lookup ---------- */
  var byId = {}, byOrder = {};
  D.partners.forEach(function (p) {
    byId[p.partner_id.toUpperCase()] = p;
    (p.orders || []).forEach(function (o) { byOrder[o.order_no.toUpperCase()] = { p: p, o: o }; });
  });
  var dl = $("partner-ids");
  D.partners.forEach(function (p) { var o = el("option"); o.value = p.partner_id; o.label = p.type + ", " + p.town; dl.appendChild(o); });

  function findQuery(q) {
    q = String(q || "").trim().toUpperCase().replace(/\s+/g, "");
    if (!q) return null;
    if (byOrder[q]) return byOrder[q];
    if (/^\d{6}$/.test(q) && byOrder["SO" + q]) return byOrder["SO" + q];
    var m = /^P?-?(\d{1,3})$/.exec(q);
    if (m) { var id = "P-" + ("000" + m[1]).slice(-3); if (byId[id]) return { p: byId[id], o: null }; }
    if (byId[q]) return { p: byId[q], o: null };
    return null;
  }

  var draftState = { lang: "en", orderNo: null, partner: null };

  function changeText(c, lang) {
    var name = itemName(lang, c.code, c.desc_raw);
    var ch = c.to == null
      ? name + ": " + tl(lang, "ui.cases_changed_unknown")
      : (c.result_key === "added" || c.from == null)
        ? tl(lang, "msg.change_added", { item: name, n: c.to })
        : tl(lang, "msg.change_item", { item: name, from: c.from, to: c.to });
    if (c.reason_key) ch = tl(lang, "msg.change_reason", { change: ch, reason: tl(lang, "reason." + c.reason_key) });
    return ch;
  }

  function buildDraft() {
    var p = draftState.partner, lang = draftState.lang;
    missingKeys = [];
    if (!p) return "";
    var o = (p.orders || []).filter(function (x) { return x.order_no === draftState.orderNo; })[0];
    var out = [tl(lang, "msg.greeting")];
    if (o) {
      var date = fmtDate(o.requested_date, lang);
      if (o.changes && o.changes.length) {
        out.push(tl(lang, "msg.changes", { order: o.order_no, date: date, changes: o.changes.map(function (c) { return changeText(c, lang); }).join("; ") }));
      } else {
        out.push(tl(lang, "msg.no_changes", { order: o.order_no, date: date }));
      }
      if (o.window && o.window.window) {
        var w = String(o.window.window).split("-");
        // Always name the day: the truck day can differ from the requested date.
        out.push(tl(lang, "msg.window_day", { day: fmtDate(o.window.date || o.requested_date, lang), start: fmtTime(w[0], lang), end: fmtTime(w[1] || "", lang) }));
      }
    }
    var link = fullLink(p);
    if (link) out.push(tl(lang, "msg.link", { link: link }));
    out.push(tl(lang, "msg.signoff"));
    return out.join("\n\n");
  }

  var STATUS_KEYS = ["received", "reviewed", "released", "packed", "delivered"];
  /* Translated status if known; else the raw export text; else "". Never "status.null". */
  function statusText(o) {
    var raw = o.status ? String(o.status) : "";
    if (STATUS_KEYS.indexOf(o.status_key) < 0) return raw;
    var lab = tl("en", "status." + o.status_key);
    return raw && raw !== lab ? lab + " (" + raw + ")" : lab;
  }

  function renderResult(hit, q) {
    var r = $("result");
    r.innerHTML = "";
    if (!hit) {
      var nf = el("div", "state");
      nf.setAttribute("role", "alert");
      nf.appendChild(el("p", null, q ? "No partner or order found for \"" + q + "\". Check the number and try again (example: P-035 or SO900143)." : "Type a partner ID or order number."));
      r.appendChild(nf);
      return;
    }
    var p = hit.p;
    draftState.partner = p;
    var orders = p.orders || [];
    var firstChanged = orders.filter(function (o) { return o.changes && o.changes.length; })[0];
    draftState.orderNo = hit.o ? hit.o.order_no : (firstChanged || orders[0] || {}).order_no || null;

    // summary
    var sum = el("div", "panel");
    sum.appendChild(el("h2", null, p.partner_id + ": " + p.type + ", " + p.town));
    var kv = el("dl", "kv");
    [["Gets food by", p.gets_food_by], ["Distribution days", (p.distribution_days || []).join(", ") || "not listed"],
     ["Recent orders", String(orders.length)]].forEach(function (pair) {
      kv.appendChild(el("dt", null, pair[0])); kv.appendChild(el("dd", null, pair[1] || ""));
    });
    sum.appendChild(kv);
    // link
    var lb = el("div", "linkbox");
    lb.appendChild(el("span", null, "Private link:"));
    var link = fullLink(p);
    lb.appendChild(el("code", null, link || (p.link ? "(set the public site address first)" : "(no link)")));
    var cb = el("button", "btn secondary", "Copy link");
    cb.type = "button";
    cb.disabled = !link;
    cb.addEventListener("click", function () { var l = fullLink(p); if (l) copyText(l, cb); });
    lb.appendChild(cb);
    sum.appendChild(lb);
    if (p.link && !link) {
      var nb = el("p", "warn", NO_BASE_WARN);
      nb.setAttribute("role", "alert");
      sum.appendChild(nb);
    }
    var baseRow = el("div", "row");
    var bwrap = el("div", "grow");
    var bl = el("label", "field", "Public site address (start of the link)");
    bl.htmlFor = "site-base";
    var bi = el("input");
    bi.type = "text"; bi.id = "site-base"; bi.value = siteBase(); bi.placeholder = "https://example.github.io/partner-order-helper/site";
    bi.addEventListener("change", function () {
      try { localStorage.setItem("siteBase", bi.value.trim()); } catch (e) { /* ignore */ }
      renderResult(hit, q);
    });
    bwrap.appendChild(bl); bwrap.appendChild(bi); baseRow.appendChild(bwrap);
    sum.appendChild(baseRow);
    r.appendChild(sum);

    // orders
    var op = el("div", "panel");
    op.appendChild(el("h2", null, "Orders (last 7 days and upcoming)"));
    if (!orders.length) op.appendChild(el("p", "muted", "No recent orders."));
    orders.forEach(function (o) {
      var box = el("div", "order-mini");
      var h = el("h3", null, o.order_no + ", " + fmtDate(o.requested_date, "en"));
      if (hit.o && hit.o.order_no === o.order_no) h.appendChild(el("span", "badge limit", "searched"));
      box.appendChild(h);
      box.appendChild(el("p", "muted", o.delivery_or_pickup + " at " + (o.time_chosen || "?") + " (partner's choice)." + (statusText(o) ? " Status: " + statusText(o) + "." : "")));
      if (o.window && o.window.window) {
        box.appendChild(el("p", null, "Truck window: " + o.window.window.replace("-", " to ") + (o.window.date && o.window.date !== o.requested_date ? " on " + fmtDate(o.window.date, "en") : "") + (o.window.note ? ". Driver note: " + o.window.note : "")));
      } else if (/deliver/i.test(o.delivery_or_pickup)) {
        box.appendChild(el("p", "muted", "No truck window on the delivery sheets yet."));
      }
      if (o.changes && o.changes.length) {
        var ch = el("div", "changed");
        ch.appendChild(el("h3", null, "What changed (" + o.changes.length + ")"));
        var ul = el("ul");
        o.changes.forEach(function (c) {
          var li = el("li");
          li.appendChild(el("span", "what", itemName("en", c.code, c.desc_raw) + " "));
          li.appendChild(el("span", "code", c.code + " "));
          li.appendChild(el("span", "fromto", c.to == null ? "Number of cases changed (not in export) — check Primarius" : c.from == null ? "+" + c.to + " cases" : c.from + " → " + c.to + " cases"));
          li.appendChild(el("span", "why", tl("en", "result." + c.result_key) + (c.reason_key ? ": " + tl("en", "reason." + c.reason_key) : "")));
          ul.appendChild(li);
        });
        ch.appendChild(ul);
        box.appendChild(ch);
      } else {
        box.appendChild(el("p", "muted", "No changes."));
      }
      if (o.comment) box.appendChild(el("p", null, "Comment box: “" + o.comment + "”"));
      var pick = el("button", "btn secondary pick-order", draftState.orderNo === o.order_no ? "In the draft" : "Use in draft");
      pick.type = "button";
      pick.setAttribute("aria-pressed", String(draftState.orderNo === o.order_no));
      pick.addEventListener("click", function () { draftState.orderNo = o.order_no; renderResult(hit, q); $("draft-text").focus(); });
      box.appendChild(pick);
      op.appendChild(box);
    });
    r.appendChild(op);

    // draft
    var dp = el("div", "panel draft");
    dp.appendChild(el("h2", null, "Draft text to partner"));
    dp.appendChild(el("p", "draft-note", "Draft — read before sending. You can edit it. Nothing is sent from here."));
    var fs = el("fieldset", "langpick");
    fs.appendChild(el("legend", null, "Language"));
    ["en", "es", "vi"].forEach(function (l) {
      var lab = el("label");
      var rb = el("input");
      rb.type = "radio"; rb.name = "draft-lang"; rb.value = l; rb.checked = draftState.lang === l;
      rb.addEventListener("change", function () { draftState.lang = l; refreshDraft(); });
      lab.appendChild(rb);
      lab.appendChild(document.createTextNode(LANG_NAMES[l]));
      lab.lang = l;
      fs.appendChild(lab);
    });
    dp.appendChild(fs);
    var tlab = el("label", "field", "Message" + (draftState.orderNo ? " about order " + draftState.orderNo : ""));
    tlab.htmlFor = "draft-text";
    dp.appendChild(tlab);
    var dw = el("div", "draft-warnings");
    dw.id = "draft-warn";
    dw.setAttribute("role", "status");
    dp.appendChild(dw);
    var ta = el("textarea");
    ta.id = "draft-text";
    dp.appendChild(ta);
    var row = el("p");
    var cpy = el("button", "btn", "Copy draft");
    cpy.type = "button";
    cpy.addEventListener("click", function () { copyText(ta.value, cpy); });
    row.appendChild(cpy);
    dp.appendChild(row);
    r.appendChild(dp);
    refreshDraft();
  }

  /* Rebuild the draft text and its warnings (missing site address, English fallback text). */
  function refreshDraft() {
    var ta = $("draft-text"), dw = $("draft-warn");
    if (!ta || !dw) return;
    ta.value = buildDraft();
    ta.lang = draftState.lang;
    dw.innerHTML = "";
    var p = draftState.partner;
    if (p && p.link && !fullLink(p)) dw.appendChild(el("p", "warn", NO_BASE_WARN));
    if (missingKeys && missingKeys.length) {
      var w = el("p", "warn", "Some text is in English — check before sending. (Missing " + LANG_NAMES[draftState.lang] + " text: " + missingKeys.join(", ") + ")");
      dw.appendChild(w);
    }
  }

  $("lookup").addEventListener("submit", function (e) {
    e.preventDefault();
    var q = $("who").value;
    renderResult(findQuery(q), q.trim());
  });

  /* ---------- comment box review ---------- */
  var S = D.comment_suggestions || [];
  var food = D.food || {};
  var approved = {}; // "i:j" -> bool
  /* Pre-tick ONLY high-confidence rule lines with a real quantity. Medium/low/Claude: staff tick by hand.
     cases === 0 is a question, never a line (no checkbox, never in the CSV). */
  function preTick(s, l) { return s.confidence === "high" && s.source === "rules" && l.cases !== 0; }
  S.forEach(function (s, i) {
    (s.lines || []).forEach(function (l, j) { if (l.cases !== 0) approved[i + ":" + j] = preTick(s, l); });
  });
  var kinds = {};
  S.forEach(function (s) { kinds[s.kind] = (kinds[s.kind] || 0) + 1; });
  Object.keys(kinds).sort().forEach(function (k) {
    var o = el("option", null, k.replace(/_/g, " ") + " (" + kinds[k] + ")"); o.value = k; $("c-kind").appendChild(o);
  });
  var PAGE = 40, shownMax = PAGE;

  function approvedCount() { return Object.keys(approved).filter(function (k) { return approved[k]; }).length; }
  function updateCount(n) {
    $("c-count").textContent = n + " of " + S.length + " comments shown. " + approvedCount() + " lines ticked for approval.";
  }

  function filtered() {
    var kind = $("c-kind").value, conf = $("c-conf").value, q = $("c-q").value.trim().toLowerCase();
    var out = [];
    S.forEach(function (s, i) {
      if (kind && s.kind !== kind) return;
      if (conf && s.confidence !== conf) return;
      if (q && (s.order_no + " " + s.partner_id + " " + s.comment).toLowerCase().indexOf(q) < 0) return;
      out.push(i);
    });
    return out;
  }

  function renderComments() {
    var list = $("c-list");
    list.innerHTML = "";
    var idx = filtered();
    updateCount(idx.length);
    if (!idx.length) { list.appendChild(el("p", "state", "No comments match these filters.")); return; }
    idx.slice(0, shownMax).forEach(function (i) {
      var s = S[i];
      var card = el("article", "sugg");
      var head = el("div", "sugg-head");
      head.appendChild(el("strong", null, s.order_no));
      head.appendChild(el("span", null, s.partner_id));
      head.appendChild(el("span", "kind", s.kind.replace(/_/g, " ")));
      head.appendChild(el("span", "conf " + s.confidence, s.confidence + " confidence"));
      if (s.source === "claude") head.appendChild(el("span", "badge claude", "Claude suggestion — check carefully"));
      else head.appendChild(el("span", "muted", "suggested by rules"));
      var look = el("button", "btn secondary", "Open in phone helper");
      look.type = "button";
      look.addEventListener("click", function () { $("who").value = s.order_no; renderResult(findQuery(s.order_no), s.order_no); location.hash = "#phone"; $("phone-h").scrollIntoView(); });
      head.appendChild(look);
      card.appendChild(head);
      card.appendChild(el("blockquote", null, s.comment));
      if (s.lines && s.lines.length) {
        var ul = el("ul", "sugg-lines");
        s.lines.forEach(function (l, j) {
          var li = el("li");
          if (l.cases === 0) {
            var qf = food[l.item_code] || {};
            li.className = "question-line";
            li.appendChild(el("strong", null, "Question — answer by text: "));
            li.appendChild(document.createTextNode(itemName("en", l.item_code, qf.desc_raw) + " "));
            li.appendChild(el("span", "code", l.item_code));
            if (l.why) li.appendChild(el("span", "muted", " — " + l.why));
            ul.appendChild(li);
            return;
          }
          var lab = el("label");
          var cb = el("input");
          cb.type = "checkbox";
          cb.checked = !!approved[i + ":" + j];
          cb.addEventListener("change", function () { approved[i + ":" + j] = cb.checked; updateCount(idx.length); });
          lab.appendChild(cb);
          var txt = el("span");
          var f = food[l.item_code] || {};
          var name = itemName("en", l.item_code, f.desc_raw);
          var amount = l.cases < 0 ? el("span", "take-off", "Take off " + (-l.cases) + " case" + (l.cases === -1 ? "" : "s")) : el("strong", null, l.cases + " case" + (l.cases === 1 ? "" : "s"));
          txt.appendChild(amount);
          txt.appendChild(document.createTextNode(" " + name + " "));
          txt.appendChild(el("span", "code", l.item_code));
          var meta = [];
          if (l.why) meta.push("Why: " + l.why);
          if (f.cases_available != null) meta.push(f.cases_available + " available");
          if (f.limit != null) meta.push("limit " + f.limit);
          txt.appendChild(el("span", "muted", " — " + meta.join("; ")));
          lab.appendChild(txt);
          li.appendChild(lab);
          ul.appendChild(li);
        });
        card.appendChild(ul);
      } else {
        card.appendChild(el("p", "muted", "No order lines to add. " + (s.kind === "question" || s.kind === "call_back" ? "Reply to or call the partner." : s.kind === "delivery_note" ? "Pass this note to Transportation." : "Read and decide.")));
      }
      if (s.warnings && s.warnings.length) {
        var wl = el("ul", "warnings");
        wl.setAttribute("aria-label", "Warnings");
        s.warnings.forEach(function (w) { wl.appendChild(el("li", null, w)); });
        card.appendChild(wl);
      }
      list.appendChild(card);
    });
    if (idx.length > shownMax) {
      var more = el("button", "btn secondary more", "Show " + Math.min(PAGE, idx.length - shownMax) + " more (" + (idx.length - shownMax) + " hidden)");
      more.type = "button";
      more.addEventListener("click", function () { shownMax += PAGE; renderComments(); });
      list.appendChild(more);
    }
  }
  ["c-kind", "c-conf"].forEach(function (id) { $(id).addEventListener("change", function () { shownMax = PAGE; renderComments(); }); });
  var ct = null;
  $("c-q").addEventListener("input", function () { clearTimeout(ct); ct = setTimeout(function () { shownMax = PAGE; renderComments(); }, 150); });

  function csvCell(v) {
    var s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; // spreadsheet formula guard
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function approvedCsv() {
    var now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    var rows = [["order_no", "partner_id", "item_code", "description", "cases", "source_comment", "approved_at"]];
    S.forEach(function (s, i) {
      (s.lines || []).forEach(function (l, j) {
        if (l.cases === 0 || !approved[i + ":" + j]) return;
        rows.push([s.order_no, s.partner_id, l.item_code, (food[l.item_code] || {}).desc_raw || "", l.cases, s.comment, now]);
      });
    });
    return { n: rows.length - 1, csv: rows.map(function (r) { return r.map(csvCell).join(","); }).join("\r\n") + "\r\n" };
  }
  $("c-download").addEventListener("click", function () {
    var out = approvedCsv();
    if (!out.n) { $("c-count").textContent = "No lines are ticked. Tick the lines you approve first."; return; }
    try {
      var blob = new Blob(["\ufeff" + out.csv], { type: "text/csv;charset=utf-8" });
      var a = el("a");
      a.href = URL.createObjectURL(blob);
      a.download = "approved_lines.csv";
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      $("c-count").textContent = "Downloaded approved_lines.csv with " + out.n + " lines. If no file appeared, use Copy CSV and paste into Excel.";
    } catch (e) {
      $("c-count").textContent = "Download is blocked here. Use Copy CSV and paste into Excel.";
    }
  });
  var cCopy = $("c-copy");
  if (cCopy) cCopy.addEventListener("click", function () {
    var out = approvedCsv();
    if (!out.n) { $("c-count").textContent = "No lines are ticked. Tick the lines you approve first."; return; }
    copyText(out.csv, cCopy);
    $("c-count").textContent = out.n + " approved lines copied. Paste into Excel or an email to the warehouse.";
  });
  renderComments();

  /* ---------- call reasons ---------- */
  var ANSWERS = [
    [/disappeared|removed/i, "yes", "Partner page and phone helper show each removed item and why."],
    [/where is the truck/i, "yes", "Shows the driver's arrival window, not the time picked at checkout."],
    [/what is this item/i, "yes", "Food list uses plain names in English, Spanish and Vietnamese."],
    [/short/i, "yes", "“What changed” lists items short at packing, from → to cases."],
    [/change an order/i, "part", "Staff find the order in seconds; comment-box lines become a CSV to enter."],
    [/protein|milk/i, "part", "Food list shows what is in stock and per-agency limits."],
    [/timed out|lost my cart/i, "no", "Portal issue; not covered."],
    [/announcement/i, "part", "The private link is a place to read updates; send drafts in the partner's language."]
  ];
  function answerFor(reason) {
    for (var i = 0; i < ANSWERS.length; i++) if (ANSWERS[i][0].test(reason)) return ANSWERS[i];
    return [null, "no", "Not covered."];
  }
  var reasons = D.call_reasons || [];
  var max = reasons.reduce(function (m, r) { return Math.max(m, r[1]); }, 1);
  var total = reasons.reduce(function (m, r) { return m + r[1]; }, 0);
  var answered = 0;
  var rl = $("r-list");
  reasons.forEach(function (r) {
    var a = answerFor(r[0]);
    if (a[1] === "yes") answered += r[1];
    var row = el("div", "reason " + a[1]);
    var top = el("div", "reason-top");
    top.appendChild(el("strong", null, r[0]));
    top.appendChild(el("span", null, r[1] + " calls · " + (a[1] === "yes" ? "Answered here" : a[1] === "part" ? "Partly" : "Not covered")));
    row.appendChild(top);
    var bar = el("div", "bar");
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", r[1] + " of " + total + " calls");
    var fill = el("span");
    fill.style.width = Math.round(r[1] / max * 100) + "%";
    bar.appendChild(fill);
    row.appendChild(bar);
    row.appendChild(el("p", "how", a[2]));
    rl.appendChild(row);
  });
  if (total) rl.insertBefore(el("p", null, answered + " of " + total + " logged calls (" + Math.round(answered / total * 100) + "%) are questions this tool answers directly."), rl.firstChild);

  // deep link: index.html?q=P-035
  var q0 = new URLSearchParams(location.search).get("q");
  if (q0) { $("who").value = q0; renderResult(findQuery(q0), q0); }
})();
