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
    // The clipboard promise can hang (unfocused page, sandboxed iframe): fall back after 1.5 s.
    if (navigator.clipboard && window.isSecureContext) {
      var settled = false;
      var t = setTimeout(function () { if (!settled) { settled = true; fallback(); } }, 1500);
      try {
        navigator.clipboard.writeText(text).then(function () { if (!settled) { settled = true; clearTimeout(t); done(); } },
          function () { if (!settled) { settled = true; clearTimeout(t); fallback(); } });
      } catch (e) { settled = true; clearTimeout(t); fallback(); }
    } else fallback();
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
  var NO_BASE_NOTE = "No site address set: this text has no link. Add it under Settings at the top.";

  /* ---------- localStorage (wrapped: may be blocked in a sandbox) ---------- */
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* ignore */ } }

  /* ---------- change rows (shared by Today's texts and Phone line) ---------- */
  var CHANGE_ICON = { removed: ["\u2212", "Removed"], reduced: ["\u2193", "Fewer"], "short": ["\u2193", "Fewer"], added: ["+", "Added"], placeholder: ["?", "Check"] };
  function changeRows(o, compact) {
    var ul = el("ul", "chg-list" + (compact ? " compact" : ""));
    (o.changes || []).forEach(function (c) {
      var ic = CHANGE_ICON[c.result_key] || ["\u2022", "Changed"];
      var li = el("li", "chg chg-" + (c.result_key || "x"));
      var icon = el("span", "chg-ico", ic[0]);
      icon.setAttribute("aria-hidden", "true");
      li.appendChild(icon);
      li.appendChild(el("span", "chg-kind", ic[1] + ":"));
      li.appendChild(el("strong", "chg-item", " " + itemName("en", c.code, c.desc_raw)));
      var amt = c.to == null ? "cases not in export, check Primarius" : c.from == null ? "+" + c.to + " cases" : c.from + " \u2192 " + c.to + " cases";
      li.appendChild(el("span", "chg-amt", " " + amt));
      var why = (c.result_key === "short" ? "short at packing" : "") + (c.reason_key ? (c.result_key === "short" ? ", " : "") + tl("en", "reason." + c.reason_key) : "");
      if (why) li.appendChild(el("span", "chg-why", " (" + why + ")"));
      if (!compact) li.appendChild(el("span", "code", " " + c.code));
      ul.appendChild(li);
    });
    return ul;
  }
  function windowText(o) {
    if (!(o.window && o.window.window)) return "";
    return o.window.window.replace("-", " to ") + (o.window.date && o.window.date !== o.requested_date ? " on " + fmtDate(o.window.date, "en") : "");
  }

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

  /* Remembered text language per partner. */
  function partnerLang(p) { var l = p && lsGet("lang:" + p.partner_id); return LANG_NAMES[l] ? l : "en"; }
  function setPartnerLang(p, l) { if (p) lsSet("lang:" + p.partner_id, l); }

  /* Phone line order groups: 0 = has changes, 1 = upcoming, 2 = past. */
  function orderGroup(o) { return o.changes && o.changes.length ? 0 : (o.requested_date || "") >= D.as_of ? 1 : 2; }
  function sortPhoneOrders(list) {
    return list.slice().sort(function (a, b) {
      var ga = orderGroup(a), gb = orderGroup(b);
      if (ga !== gb) return ga - gb;
      var da = a.requested_date || "", db = b.requested_date || "";
      if (ga === 2) return da < db ? 1 : da > db ? -1 : 0; // past: newest first
      var ua = da >= D.as_of, ub = db >= D.as_of;           // changed: upcoming before past
      if (ua !== ub) return ua ? -1 : 1;
      return ua ? (da < db ? -1 : da > db ? 1 : 0) : (da < db ? 1 : da > db ? -1 : 0);
    });
  }
  function openLookup(q) {
    $("who").value = q;
    var hit = findQuery(q);
    if (hit) hit.fresh = true;
    renderResult(hit, String(q || "").trim());
  }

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

  function buildDraft() { return buildDraftFor(draftState.partner, draftState.orderNo, draftState.lang); }
  /* One draft builder for the phone line and Today's texts, so both send the same words. */
  function buildDraftFor(p, orderNo, lang) {
    missingKeys = [];
    if (!p) return "";
    var o = (p.orders || []).filter(function (x) { return x.order_no === orderNo; })[0];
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
    if (draftState.partner !== p) draftState.lang = partnerLang(p);
    draftState.partner = p;
    var orders = sortPhoneOrders(p.orders || []);
    if (!draftState.orderNo || !orders.some(function (o) { return o.order_no === draftState.orderNo; }) || hit.fresh) {
      draftState.orderNo = hit.o ? hit.o.order_no : (orders[0] || {}).order_no || null;
      hit.fresh = false;
    }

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
    if (p.link && !link) {
      var nb = el("span", "inline-note", "Set the site address in ");
      var sl = el("a", null, "Settings");
      sl.href = "#settings";
      sl.addEventListener("click", function (e) { e.preventDefault(); openSettings(); });
      nb.appendChild(sl);
      nb.appendChild(document.createTextNode(" to copy the link."));
      lb.appendChild(nb);
    }
    sum.appendChild(lb);
    r.appendChild(sum);

    // orders
    var op = el("div", "panel");
    op.appendChild(el("h2", null, "Orders: changed first, then upcoming, then past"));
    if (!orders.length) op.appendChild(el("p", "muted", "No recent orders."));
    orders.forEach(function (o) {
      var box = el("div", "order-mini");
      var h = el("h3", null, o.order_no + ", " + fmtDate(o.requested_date, "en"));
      var grp = orderGroup(o);
      h.appendChild(el("span", "badge grp-" + grp, grp === 0 ? "Changed" : grp === 1 ? "Upcoming" : "Past"));
      if (hit.o && hit.o.order_no === o.order_no) h.appendChild(el("span", "badge limit", "searched"));
      box.appendChild(h);
      box.appendChild(el("p", "muted", o.delivery_or_pickup + " at " + (o.time_chosen || "?") + " (partner's choice)." + (statusText(o) ? " Status: " + statusText(o) + "." : "")));
      if (o.window && o.window.window) {
        box.appendChild(el("p", null, "Truck window: " + windowText(o) + (o.window.note ? ". Driver note: " + o.window.note : "")));
      } else if (/deliver/i.test(o.delivery_or_pickup)) {
        box.appendChild(el("p", "muted", "No truck window on the delivery sheets yet."));
      }
      if (o.changes && o.changes.length) {
        var ch = el("div", "changed");
        ch.appendChild(el("h3", null, "What changed (" + o.changes.length + ")"));
        ch.appendChild(changeRows(o, false));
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
      rb.addEventListener("change", function () { draftState.lang = l; setPartnerLang(draftState.partner, l); refreshDraft(); renderTexts(); });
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
    if (p && p.link && !fullLink(p)) dw.appendChild(el("p", "note", NO_BASE_NOTE));
    if (missingKeys && missingKeys.length) {
      var w = el("p", "warn", "Some text is in English — check before sending. (Missing " + LANG_NAMES[draftState.lang] + " text: " + missingKeys.join(", ") + ")");
      dw.appendChild(w);
    }
  }

  $("lookup").addEventListener("submit", function (e) {
    e.preventDefault();
    var q = $("who").value;
    openLookup(q);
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
  var PAGE = 40, shownMax = PAGE, pageIdx = [];
  function suggDate(s) { var h = byOrder[String(s.order_no || "").toUpperCase()]; return h && h.o.requested_date || ""; }
  var SORTED = S.map(function (s, i) { return i; }).sort(function (a, b) {
    var da = suggDate(S[a]), db = suggDate(S[b]);
    if (!da !== !db) return da ? -1 : 1; // unknown dates last
    if (da !== db) return da < db ? -1 : 1;
    return a - b;
  });

  function approvedCount() { return Object.keys(approved).filter(function (k) { return approved[k]; }).length; }
  function updateCount(n) {
    var a = approvedCount();
    $("c-count").textContent = n + " of " + S.length + " comments match.";
    $("c-approved").textContent = a + " line" + (a === 1 ? "" : "s") + " approved";
  }

  function filtered() {
    var kind = $("c-kind").value, conf = $("c-conf").value, q = $("c-q").value.trim().toLowerCase();
    var out = [];
    SORTED.forEach(function (i) {
      var s = S[i];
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
    pageIdx = idx.slice(0, shownMax);
    pageIdx.forEach(function (i) {
      var s = S[i];
      var card = el("article", "sugg");
      var head = el("div", "sugg-head");
      var sd = suggDate(s);
      head.appendChild(el("span", "sugg-date", sd ? fmtDate(sd, "en") : "Date unknown"));
      head.appendChild(el("strong", null, s.order_no));
      head.appendChild(el("span", null, s.partner_id));
      head.appendChild(el("span", "kind", s.kind.replace(/_/g, " ")));
      head.appendChild(el("span", "conf " + s.confidence, s.confidence + " confidence"));
      if (s.source === "claude") head.appendChild(el("span", "badge claude", "Claude suggestion — check carefully"));
      else head.appendChild(el("span", "muted", "suggested by rules"));
      var look = el("button", "btn secondary", "Open in phone helper");
      look.type = "button";
      look.addEventListener("click", function () { showTab("phone", true); openLookup(s.order_no); });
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
    rows = rows.concat(crApprovedRows(now)); // approved change requests (source_comment starts "change_request")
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
  $("c-tickall").addEventListener("click", function () {
    var n = 0;
    pageIdx.forEach(function (i) {
      (S[i].lines || []).forEach(function (l, j) {
        if (preTick(S[i], l) && !approved[i + ":" + j]) { approved[i + ":" + j] = true; n++; }
      });
    });
    renderComments();
    $("c-count").textContent = "Ticked " + n + " more high-confidence line" + (n === 1 ? "" : "s") + " on this page.";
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

  /* ---------- Today's texts (default tab) ---------- */
  function sentKey(o) { return "sent:" + D.as_of + ":" + o.order_no; }
  function isSent(o) { return lsGet(sentKey(o)) === "1"; }
  var QUEUE = [];
  D.partners.forEach(function (p) {
    (p.orders || []).forEach(function (o) {
      if (o.changes && o.changes.length && (o.requested_date || "") >= D.as_of) QUEUE.push({ p: p, o: o });
    });
  });
  QUEUE.sort(function (a, b) {
    var da = a.o.requested_date, db = b.o.requested_date;
    if (da !== db) return da < db ? -1 : 1;
    return a.p.partner_id < b.p.partner_id ? -1 : a.p.partner_id > b.p.partner_id ? 1 : 0;
  });
  $("t-hide").checked = lsGet("hideSent") === "1";
  $("t-hide").addEventListener("change", function () { lsSet("hideSent", $("t-hide").checked ? "1" : null); renderTexts(); });

  function renderProgress() {
    var n = QUEUE.filter(function (x) { return isSent(x.o); }).length;
    $("t-progress").textContent = QUEUE.length ? n + " of " + QUEUE.length + " sent" : "No texts to send";
    $("t-bar").max = Math.max(QUEUE.length, 1);
    $("t-bar").value = n;
  }
  function renderTexts() {
    var list = $("t-list");
    var hide = $("t-hide").checked;
    list.innerHTML = "";
    renderProgress();
    $("t-nobase").hidden = !!siteBase();
    if (!QUEUE.length) { list.appendChild(el("p", "state", "No orders with changes for today or later.")); return; }
    var shown = 0, lastDate = null;
    QUEUE.forEach(function (x) {
      var p = x.p, o = x.o, sent = isSent(o);
      if (hide && sent) return;
      shown++;
      if (o.requested_date !== lastDate) {
        lastDate = o.requested_date;
        list.appendChild(el("h2", "q-date", "Delivery " + fmtDate(o.requested_date, "en")));
      }
      var card = el("article", "qcard" + (sent ? " is-sent" : ""));
      var head = el("div", "q-head");
      var h = el("h3", null, p.partner_id + " ");
      h.appendChild(el("span", "q-who", p.type + ", " + p.town));
      head.appendChild(h);
      head.appendChild(el("span", "badge " + (sent ? "st-sent" : "st-todo"), sent ? "\u2713 Sent" : "To send"));
      card.appendChild(head);
      var facts = el("p", "q-facts");
      facts.appendChild(el("span", null, o.order_no + " \u00b7 " + (o.delivery_or_pickup || "") + " " + fmtDate(o.requested_date, "en")));
      var wt = windowText(o);
      if (/pick/i.test(o.delivery_or_pickup || "") && !wt) facts.appendChild(el("span", "muted", " \u00b7 Partner picks up (no truck)"));
      else facts.appendChild(el("span", wt ? null : "muted", " \u00b7 Truck window: " + (wt || "not set")));
      card.appendChild(facts);
      card.appendChild(el("p", "q-count", o.changes.length + " change" + (o.changes.length === 1 ? "" : "s")));
      card.appendChild(changeRows(o, true));

      var act = el("div", "q-actions");
      var fs = el("fieldset", "langpick small");
      fs.appendChild(el("legend", "vh", "Text language for " + p.partner_id));
      var cur = partnerLang(p);
      ["en", "es", "vi"].forEach(function (l) {
        var lab = el("label");
        var rb = el("input");
        rb.type = "radio"; rb.name = "lang-" + o.order_no; rb.value = l; rb.checked = cur === l;
        rb.addEventListener("change", function () { setPartnerLang(p, l); });
        lab.appendChild(rb);
        lab.appendChild(document.createTextNode(l.toUpperCase()));
        lab.title = LANG_NAMES[l];
        fs.appendChild(lab);
      });
      act.appendChild(fs);
      var cpy = el("button", "btn", "Copy text");
      cpy.type = "button";
      cpy.setAttribute("aria-label", "Copy text for " + p.partner_id + ", order " + o.order_no);
      cpy.addEventListener("click", function () {
        var lang = partnerLang(p);
        var txt = buildDraftFor(p, o.order_no, lang);
        copyText(txt, cpy);
      });
      act.appendChild(cpy);
      var sl = el("label", "toggle sent-toggle");
      var sc = el("input");
      sc.type = "checkbox"; sc.checked = sent;
      sc.addEventListener("change", function () {
        lsSet(sentKey(o), sc.checked ? "1" : null);
        if (hide && sc.checked) { renderTexts(); return; }
        card.classList.toggle("is-sent", sc.checked);
        var b = head.querySelector(".badge");
        b.className = "badge " + (sc.checked ? "st-sent" : "st-todo");
        b.textContent = sc.checked ? "\u2713 Sent" : "To send";
        renderProgress();
      });
      sl.appendChild(sc);
      sl.appendChild(document.createTextNode(" Sent"));
      act.appendChild(sl);
      var open = el("button", "btn secondary", "Open in phone line");
      open.type = "button";
      open.addEventListener("click", function () { showTab("phone", true); openLookup(o.order_no); });
      act.appendChild(open);
      card.appendChild(act);
      list.appendChild(card);
    });
    if (!shown) list.appendChild(el("p", "state", "All texts are sent. Untick \"Hide sent\" to see them."));
  }

  /* ---------- Settings (public site address) ---------- */
  var sb = $("site-base");
  sb.value = siteBase();
  sb.addEventListener("change", function () {
    lsSet("siteBase", sb.value.trim() || null);
    renderTexts();
    if (draftState.partner) renderResult({ p: draftState.partner, o: null }, $("who").value);
  });
  function openSettings() { $("settings").open = true; sb.focus(); }
  $("t-open-settings").addEventListener("click", function (e) { e.preventDefault(); openSettings(); });

  /* ---------- Change requests (default tab). Read from localStorage "poh_change_requests" (same browser /
     same origin as the partner page) or decoded from a pasted partner text (#CR line). Approve/Decline only
     change status here and draft a reply; nothing is sent and nothing writes into Primarius. ---------- */
  var CR_KEY = "poh_change_requests";
  var CR_REASONS = [["out_of_stock", "Out of stock"], ["past_cutoff", "Past cutoff"], ["over_limit", "Over limit"], ["other", "Other"]];
  var crLast = null;
  function crLoad() {
    var raw = lsGet(CR_KEY);
    try { var a = JSON.parse(raw || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function crStore(list) { lsSet(CR_KEY, JSON.stringify(list)); crLast = lsGet(CR_KEY); }
  function crLineNow(l) { var n = l.cases_released != null ? l.cases_released : l.cases_ordered; return n == null ? 0 : n; }
  function crDays(a, b) { // whole days from a to b (ISO dates)
    var x = /^(\d{4})-(\d{2})-(\d{2})/.exec(a || ""), y = /^(\d{4})-(\d{2})-(\d{2})/.exec(b || "");
    if (!x || !y) return null;
    return Math.round((Date.UTC(+y[1], +y[2] - 1, +y[3]) - Date.UTC(+x[1], +x[2] - 1, +x[3])) / 864e5);
  }

  /* Pasted text -> request object. Returns {req} or {error}. */
  function crDecode(text) {
    var m = /#CR\s+([^\s]+)\s+([^\s]+)([^\n\r]*)/i.exec(text || "");
    if (!m) return { error: "No #CR line found. The partner's text must include the line that starts with #CR." };
    var pid = m[1].toUpperCase(), no = m[2].toUpperCase();
    var ref = null, lang = null, toks = [], bad = [];
    m[3].trim().split(/\s+/).filter(Boolean).forEach(function (t) {
      var mm;
      if (/^CR-/i.test(t)) ref = t.toUpperCase();
      else if ((mm = /^L:(en|es|vi)$/i.exec(t))) lang = mm[1].toLowerCase();
      else if ((mm = /^([A-Za-z0-9]+):([+-]\d+|x)$/i.exec(t))) toks.push([mm[1].toUpperCase(), mm[2].toLowerCase()]);
      else bad.push(t);
    });
    if (!toks.length) return { error: "The #CR line has no item changes (expected CODE:+N, CODE:-N or CODE:x)." };
    if (!lang) lang = /\b(hola|despensa|pedido)\b/i.test(text) ? "es" : /(xin|đơn hàng|thùng)/i.test(text) ? "vi" : "en";
    var hit = byOrder[no];
    var order = hit && hit.o;
    var lines = toks.map(function (t) {
      var ol = order && (order.lines || []).filter(function (l) { return l.code === t[0]; })[0];
      var from = ol ? crLineNow(ol) : 0;
      var to = t[1] === "x" ? 0 : Math.max(0, from + parseInt(t[1], 10));
      return { code: t[0], name: (food[t[0]] || {}).desc_raw || (ol && ol.desc_raw) || null, from: from, to: to };
    });
    var p = hit ? hit.p : null;
    var noteM = /^(?:Note|Nota|Ghi chú):\s*(.+)$/im.exec(text);
    return { req: {
      ref: ref || ("CR-" + no + "-T" + Date.now().toString(36).slice(-4).toUpperCase()),
      partner_id: pid, partner_name: p ? [p.type, p.town].filter(Boolean).join(", ") : null,
      order_no: no, delivery_date: order ? order.requested_date : null,
      lines: lines, note: noteM ? noteM[1].trim() : "", lang: lang, created: new Date().toISOString(),
      status: "new", source: "pasted_text", text: String(text).trim(), unread_tokens: bad
    } };
  }

  function crChecks(r) {
    var out = [], hit = byOrder[String(r.order_no || "").toUpperCase()];
    if (!hit) out.push({ w: "Order " + r.order_no + " is not in the export data.", why: "other" });
    else {
      if (hit.p.partner_id !== r.partner_id) out.push({ w: "Order belongs to " + hit.p.partner_id + ", not " + r.partner_id + ". Check before acting.", why: "other" });
      var sk = hit.o.status_key;
      if (sk === "packed" || sk === "delivered") out.push({ w: "Order is already " + sk + ": too late to change.", why: "past_cutoff" });
      var d = crDays(D.as_of, hit.o.requested_date);
      if (d != null && d < 0) out.push({ w: "Delivery date has passed.", why: "past_cutoff" });
      else if (d != null && d <= 1) out.push({ w: "Delivery is " + (d === 0 ? "today" : "tomorrow") + ": within the cutoff.", why: "past_cutoff" });
    }
    (r.lines || []).forEach(function (l) {
      var f = food[l.code];
      var nm = l.code;
      if (!f) { out.push({ w: nm + ": not in this week's food list.", why: "out_of_stock" }); return; }
      var cur = crCurrent(r, l);
      var more = l.to - cur;
      if (more > 0 && f.cases_available != null && f.cases_available <= 0) out.push({ w: nm + ": out of stock.", why: "out_of_stock" });
      else if (more > 0 && f.cases_available != null && more > f.cases_available) out.push({ w: nm + ": only " + f.cases_available + " cases available.", why: "out_of_stock" });
      if (f.limit != null && l.to > f.limit) out.push({ w: nm + ": " + l.to + " cases is over the agency limit of " + f.limit + ".", why: "over_limit" });
      if (cur !== l.from) out.push({ w: nm + ": partner saw " + l.from + " cases, data now shows " + cur + ".", why: "other" });
    });
    return out;
  }
  function crCurrent(r, l) {
    var hit = byOrder[String(r.order_no || "").toUpperCase()];
    var ol = hit && (hit.o.lines || []).filter(function (x) { return x.code === l.code; })[0];
    return ol ? crLineNow(ol) : (hit ? 0 : l.from);
  }

  function crReply(r) {
    var lang = LANG_NAMES[r.lang] ? r.lang : "en";
    var date = fmtDate(r.delivery_date, lang);
    if (r.status === "approved") {
      var ch = (r.lines || []).map(function (l) {
        return tl(lang, "msg.change_item", { item: itemName(lang, l.code, l.name), from: l.from, to: l.to });
      }).join("; ");
      return tl(lang, "msg.cr_reply_ok", { ref: r.ref, order: r.order_no, date: date, changes: ch });
    }
    return tl(lang, "msg.cr_reply_no", { ref: r.ref, order: r.order_no, date: date,
      reason: tl(lang, "msg.cr_reason_" + (r.decline_reason || "other")) });
  }

  /* Approved change-request lines for the approved-lines CSV (same columns; cases = change, negative = take off). */
  function crApprovedRows(now) {
    var rows = [];
    crLoad().forEach(function (r) {
      if (r.status !== "approved") return;
      (r.lines || []).forEach(function (l) {
        var delta = l.to - l.from;
        if (!delta) return;
        rows.push([r.order_no, r.partner_id, l.code, (food[l.code] || {}).desc_raw || l.name || "", delta,
          "change_request " + r.ref + (r.note ? ": " + r.note : ""), r.decided_at || now]);
      });
    });
    return rows;
  }

  function crSetStatus(ref, status, reason) {
    var list = crLoad();
    list.forEach(function (r) {
      if (r.ref !== ref) return;
      r.status = status;
      r.decline_reason = status === "declined" ? (reason || "other") : null;
      r.decided_at = status === "new" ? null : new Date().toISOString().replace(/\.\d+Z$/, "Z");
    });
    crStore(list);
    renderRequests();
  }

  function crCard(r) {
    var card = el("article", "qcard cr-card cr-" + r.status);
    var head = el("div", "q-head");
    var h = el("h2", "q-who", r.ref);
    card.setAttribute("aria-label", "Change request " + r.ref);
    head.appendChild(h);
    head.appendChild(el("span", "badge cr-badge", r.status === "new" ? "New" : r.status === "approved" ? "Approved" : "Declined"));
    card.appendChild(head);
    var hit = byOrder[String(r.order_no || "").toUpperCase()];
    var who = r.partner_id + (r.partner_name ? " · " + r.partner_name : hit ? " · " + [hit.p.type, hit.p.town].filter(Boolean).join(", ") : "");
    var facts = el("p", "q-facts");
    facts.textContent = who + " · Order " + r.order_no + " · Delivery " + (r.delivery_date ? fmtDate(r.delivery_date, "en") : "unknown") +
      (hit ? " · Status now: " + (hit.o.status || "?") : "") + " · " + (LANG_NAMES[r.lang] || r.lang) +
      " · " + (r.source === "pasted_text" ? "pasted text" : "partner page");
    card.appendChild(facts);
    var tbl = el("table", "line-table");
    var tr = el("tr");
    ["Item", "Now", "Requested", "Change"].forEach(function (c, i) { var th = el("th", i ? "num" : null, c); th.setAttribute("scope", "col"); tr.appendChild(th); });
    var th0 = el("thead"); th0.appendChild(tr); tbl.appendChild(th0);
    var tb = el("tbody");
    (r.lines || []).forEach(function (l) {
      var row = el("tr");
      var nm = el("td");
      nm.appendChild(el("span", null, (food[l.code] || {}).desc_raw || l.name || "Unknown item"));
      nm.appendChild(el("span", "muted", " " + l.code));
      row.appendChild(nm);
      row.appendChild(el("td", "num", String(crCurrent(r, l))));
      row.appendChild(el("td", "num", String(l.to)));
      var d = l.to - l.from;
      row.appendChild(el("td", "num", l.to === 0 && l.from > 0 ? "remove" : (d > 0 ? "+" : "") + d));
      tb.appendChild(row);
    });
    tbl.appendChild(tb);
    card.appendChild(tbl);
    if (r.note) card.appendChild(el("p", null, "Partner note: " + r.note));
    var checks = crChecks(r);
    var cl = el("ul", checks.length ? "warnings" : "cr-okcheck");
    if (!checks.length) cl.appendChild(el("li", null, "Checks passed: items exist, within stock and limits, before the cutoff."));
    checks.forEach(function (c) { cl.appendChild(el("li", "warn", c.w)); });
    card.appendChild(cl);

    var act = el("div", "row q-actions");
    if (r.status === "new") {
      var ap = el("button", "btn", "Approve");
      ap.type = "button";
      ap.addEventListener("click", function () { crSetStatus(r.ref, "approved"); });
      act.appendChild(ap);
      var wrap = el("div");
      var sid = "crr-" + r.ref.replace(/[^A-Za-z0-9]/g, "");
      var lab = el("label", "field", "Decline reason");
      lab.setAttribute("for", sid);
      wrap.appendChild(lab);
      var sel = el("select");
      sel.id = sid;
      CR_REASONS.forEach(function (x) { var o = el("option", null, x[1]); o.value = x[0]; sel.appendChild(o); });
      var sug = checks.filter(function (c) { return c.why !== "other"; })[0];
      if (sug) sel.value = sug.why;
      wrap.appendChild(sel);
      act.appendChild(wrap);
      var dc = el("button", "btn secondary", "Decline");
      dc.type = "button";
      dc.addEventListener("click", function () { crSetStatus(r.ref, "declined", sel.value); });
      act.appendChild(dc);
      card.appendChild(act);
    } else {
      var info = r.status === "approved"
        ? "Approved. Enter the lines in Primarius yourself; they are also in Copy CSV on the Comment box tab."
        : "Declined (" + ((CR_REASONS.filter(function (x) { return x[0] === r.decline_reason; })[0] || [0, "Other"])[1]) + ").";
      card.appendChild(el("p", "note", info));
      var did = "crd-" + r.ref.replace(/[^A-Za-z0-9]/g, "");
      var dl = el("label", "field", "Draft reply (" + (LANG_NAMES[r.lang] || "English") + ") - read before sending");
      dl.setAttribute("for", did);
      card.appendChild(dl);
      var ta = el("textarea", "draft");
      ta.id = did; ta.rows = 4; ta.value = crReply(r);
      card.appendChild(ta);
      var cp = el("button", "btn", "Copy reply");
      cp.type = "button";
      cp.addEventListener("click", function () { copyText(ta.value, cp); });
      act.appendChild(cp);
      var un = el("button", "btn secondary", "Undo decision");
      un.type = "button";
      un.addEventListener("click", function () { crSetStatus(r.ref, "new"); });
      act.appendChild(un);
      card.appendChild(act);
    }
    return card;
  }

  function renderRequests() {
    var list = crLoad();
    crLast = lsGet(CR_KEY);
    var nNew = list.filter(function (r) { return r.status === "new"; }).length;
    var badge = $("cr-tabcount");
    if (badge) { badge.textContent = nNew ? String(nNew) : ""; badge.hidden = !nNew; }
    var tab = $("tab-requests");
    if (tab) tab.setAttribute("aria-label", "Change requests" + (nNew ? ", " + nNew + " new" : ""));
    var f = $("cr-filter").value;
    var shown = list.filter(function (r) { return !f || r.status === f; })
      .sort(function (a, b) { return String(b.created || "").localeCompare(String(a.created || "")); });
    $("cr-count").textContent = shown.length + " of " + list.length + " request" + (list.length === 1 ? "" : "s") + " shown · " + nNew + " new";
    var host = $("cr-list");
    host.innerHTML = "";
    if (!shown.length) {
      host.appendChild(el("p", "muted", list.length ? "No requests with this status." :
        "No change requests yet. They appear here when a partner taps “Ask for a change” on their order page in this browser, or when you paste a partner's text above."));
    }
    shown.forEach(function (r) { host.appendChild(crCard(r)); });
  }

  $("cr-filter").addEventListener("change", renderRequests);
  $("cr-decode").addEventListener("click", function () {
    var out = crDecode($("cr-paste").value);
    var st = $("cr-decode-status");
    if (out.error) { st.textContent = out.error; return; }
    var list = crLoad();
    if (list.some(function (r) { return r.ref === out.req.ref; })) { st.textContent = out.req.ref + " is already in the inbox."; return; }
    list.push(out.req);
    crStore(list);
    st.textContent = "Decoded " + out.req.ref + " (" + out.req.lines.length + " line" + (out.req.lines.length === 1 ? "" : "s") + ")" +
      (out.req.unread_tokens.length ? ". Could not read: " + out.req.unread_tokens.join(" ") : "") + ". Check it below.";
    $("cr-paste").value = "";
    $("cr-filter").value = "";
    renderRequests();
  });
  // Live inbox: storage event from other tabs/frames, plus a 2 s poll (iframes and file:// do not always fire it).
  window.addEventListener("storage", function (e) { if (!e.key || e.key === CR_KEY) renderRequests(); });
  setInterval(function () { if (lsGet(CR_KEY) !== crLast) renderRequests(); }, 2000);
  renderRequests();

  /* ---------- impact counter (illustrative call log) ---------- */
  (function () {
    var cs = D.call_stats, host = $("impact");
    if (!cs || !cs.total || !host) return;
    host.textContent = "Of " + cs.total + " sample calls, " + cs.answerable_by_page + " are answered by the partner page and " +
      cs.change_requests + " become a change request — illustrative data.";
    host.hidden = false;
  })();

  /* ---------- tabs (buttons + #requests #texts #phone #comments #calls) ---------- */
  var TABS = ["requests", "texts", "phone", "comments", "calls"];
  var HASH_ALIAS = { reasons: "calls" };
  function showTab(name, setHash) {
    if (TABS.indexOf(name) < 0) name = "requests";
    TABS.forEach(function (t) {
      var b = $("tab-" + t), on = t === name;
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
      $("panel-" + t).hidden = !on;
    });
    if (setHash && location.hash !== "#" + name) {
      try { history.replaceState(null, "", "#" + name); } catch (e) { /* sandboxed: ignore */ }
    }
  }
  TABS.forEach(function (t, i) {
    var b = $("tab-" + t);
    b.addEventListener("click", function () { showTab(t, true); });
    b.addEventListener("keydown", function (e) {
      var j = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : null;
      if (j == null) return;
      e.preventDefault();
      j = (j + TABS.length) % TABS.length;
      showTab(TABS[j], true);
      $("tab-" + TABS[j]).focus();
    });
  });
  function tabFromHash() { var h = location.hash.replace(/^#/, ""); return HASH_ALIAS[h] || h; }
  window.addEventListener("hashchange", function () { var h = tabFromHash(); if (TABS.indexOf(h) >= 0) showTab(h); });

  renderTexts();
  // deep link: index.html?q=P-035 opens the phone line
  var q0 = new URLSearchParams(location.search).get("q");
  if (q0) { showTab("phone", true); openLookup(q0); }
  else showTab(TABS.indexOf(tabFromHash()) >= 0 ? tabFromHash() : "requests");
})();
