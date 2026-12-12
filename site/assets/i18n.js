/* i18n for partner pages. Loads i18n/<lang>.json (same origin, no network beyond the site).
   Language order: ?lang= > localStorage "lang" > navigator.language > en. */
(function () {
  "use strict";
  var LANGS = ["en", "es", "vi"];
  var LABELS = { en: "EN", es: "ES", vi: "Tiếng Việt" };
  var NAMES = { en: "English", es: "Español", vi: "Tiếng Việt" };
  var LOCALES = { en: "en-US", es: "es-US", vi: "vi-VN" };
  var dicts = {};
  var listeners = [];
  var current = "en";

  function params() { return new URLSearchParams(window.location.search); }

  function pickLang() {
    var q = (params().get("lang") || "").toLowerCase();
    if (LANGS.indexOf(q) >= 0) return q;
    try {
      var s = localStorage.getItem("lang");
      if (LANGS.indexOf(s) >= 0) return s;
    } catch (e) { /* storage blocked */ }
    var navs = navigator.languages || [navigator.language || "en"];
    for (var i = 0; i < navs.length; i++) {
      var n = String(navs[i] || "").slice(0, 2).toLowerCase();
      if (LANGS.indexOf(n) >= 0) return n;
    }
    return "en";
  }

  function load(lang) {
    if (dicts[lang]) return Promise.resolve(dicts[lang]);
    return fetch("i18n/" + lang + ".json", { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error("i18n " + r.status); return r.json(); })
      .then(function (d) { dicts[lang] = d; return d; })
      .catch(function () { dicts[lang] = {}; return dicts[lang]; });
  }

  function has(key) {
    return (dicts[current] && dicts[current][key] != null) || (dicts.en && dicts.en[key] != null);
  }

  function t(key, vars) {
    var s = (dicts[current] && dicts[current][key]);
    if (s == null) s = dicts.en && dicts.en[key];
    if (s == null) s = key;
    // Never show raw braces: an unfilled {placeholder} becomes "" (and is logged for us).
    return String(s).replace(/\{(\w+)\}/g, function (m, name) {
      if (vars && vars[name] != null) return String(vars[name]);
      console.warn("i18n: no value for {" + name + "} in " + key);
      return "";
    });
  }

  function locale() { return LOCALES[current] || "en-US"; }

  /* "2026-12-07" -> localized date, parsed as a local calendar date (no timezone shift). */
  function fmtDate(iso, opts) {
    if (!iso) return "";
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    if (!m) return iso;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    try {
      return new Intl.DateTimeFormat(locale(), opts || { weekday: "long", month: "long", day: "numeric" }).format(d);
    } catch (e) { return iso; }
  }

  /* "07:00" -> localized clock time ("7:00 AM" in en, "07:00" in vi). */
  function fmtTime(hhmm) {
    var m = /^(\d{1,2}):(\d{2})/.exec(hhmm || "");
    if (!m) return hhmm || "";
    var d = new Date(2000, 0, 1, +m[1], +m[2]);
    try { return new Intl.DateTimeFormat(locale(), { hour: "numeric", minute: "2-digit" }).format(d); }
    catch (e) { return hhmm; }
  }

  function fmtMoney(n) {
    try { return new Intl.NumberFormat(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n); }
    catch (e) { return Number(n).toFixed(2); }
  }

  function apply() {
    document.documentElement.lang = current;
    var nodes = document.querySelectorAll("[data-i18n]");
    for (var i = 0; i < nodes.length; i++) nodes[i].textContent = t(nodes[i].getAttribute("data-i18n"));
    var ph = document.querySelectorAll("[data-i18n-placeholder]");
    for (var j = 0; j < ph.length; j++) ph[j].setAttribute("placeholder", t(ph[j].getAttribute("data-i18n-placeholder")));
    var titleKey = document.documentElement.getAttribute("data-title-key");
    if (titleKey) document.title = t(titleKey) + " | " + t("ui.app_name");
    var btns = document.querySelectorAll(".lang button[data-lang]");
    for (var k = 0; k < btns.length; k++) btns[k].setAttribute("aria-pressed", String(btns[k].getAttribute("data-lang") === current));
    var leg = document.querySelector(".lang legend");
    if (leg) leg.textContent = t("ui.language");
  }

  function setLang(lang) {
    if (LANGS.indexOf(lang) < 0) lang = "en";
    return Promise.all([load("en"), load(lang)]).then(function () {
      current = lang;
      try { localStorage.setItem("lang", lang); } catch (e) { /* ignore */ }
      apply();
      listeners.forEach(function (fn) { try { fn(lang); } catch (e) { console.error(e); } });
    });
  }

  function buildToggle() {
    var host = document.getElementById("lang");
    if (!host) return;
    host.innerHTML = "";
    var fs = document.createElement("fieldset");
    fs.className = "lang";
    var lg = document.createElement("legend");
    lg.textContent = "Language";
    fs.appendChild(lg);
    LANGS.forEach(function (l) {
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("data-lang", l);
      b.setAttribute("lang", l);
      b.setAttribute("aria-label", NAMES[l]);
      b.setAttribute("aria-pressed", "false");
      b.textContent = LABELS[l];
      b.addEventListener("click", function () { setLang(l); });
      fs.appendChild(b);
    });
    host.appendChild(fs);
  }

  /* Plain-language item name: item.<CODE>, else a tidied desc_raw ("MILK 1 GAL ASST" -> "Milk 1 gal asst"). */
  function itemName(code, raw) {
    var k = "item." + code;
    if (has(k)) return t(k);
    var s = String(raw || code || "").toLowerCase().replace(/(\d)#/g, "$1 lb").replace(/\s+/g, " ").trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  var UNITS = { GAL: "gal", OZ: "oz", LB: "lb", LBS: "lb", CT: "ct", PT: "pt", DZ: "doz", PK: "pk", CS: "case", ASST: "asst" };
  function tidyUnits(s) {
    return String(s).replace(/(\d)#/g, "$1 LB").replace(/~\s*/g, "≈").replace(/[A-Z]+/g, function (w) {
      return UNITS[w] || w.toLowerCase();
    }).replace(/\s+/g, " ").trim();
  }
  /* "4/1 GAL" -> "4 × 1 gal in each case"; "1/50 LB" -> "50 lb in each case"; other -> "Each case: 1 box ≈30 lb". */
  function packing(p) {
    if (!p) return "";
    var m = /^\s*(\d+)\s*\/\s*(.+)$/.exec(p);
    if (m) {
      var size = tidyUnits(m[2]);
      if (m[1] === "1") return t("ui.packing_one", { size: size });
      return t("ui.packing_n", { n: m[1], size: size });
    }
    var raw = tidyUnits(p).replace(/^1 case\s*/, "");
    if (!raw) return "";
    return t("ui.packing_raw", { packing: raw });
  }

  /* "07:00","09:00" -> "7:00 – 9:00 AM" (localized range; falls back to "start–end"). */
  function fmtTimeRange(a, b) {
    var ma = /^(\d{1,2}):(\d{2})/.exec(a || ""), mb = /^(\d{1,2}):(\d{2})/.exec(b || "");
    if (!ma) return a || "";
    if (!mb) return fmtTime(a);
    try {
      var f = new Intl.DateTimeFormat(locale(), { hour: "numeric", minute: "2-digit" });
      if (f.formatRange) return f.formatRange(new Date(2000, 0, 1, +ma[1], +ma[2]), new Date(2000, 0, 1, +mb[1], +mb[2]));
    } catch (e) { /* fall through */ }
    return fmtTime(a) + "–" + fmtTime(b);
  }

  /* Optional site config (partner line phone). Fails silently to {}. */
  var configP = null;
  function config() {
    if (!configP) {
      configP = fetch("config.json", { cache: "no-cache" })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (c) { return c && typeof c === "object" ? c : {}; })
        .catch(function () { return {}; });
    }
    return configP;
  }

  /* Fill a host element with the "call us" block: big tel: button when a phone is configured, else plain text. */
  function renderCall(host, cfg) {
    if (!host) return;
    host.innerHTML = "";
    var phone = String((cfg && cfg.partner_line_phone) || "").trim();
    var dial = phone.replace(/[^0-9+]/g, "");
    if (dial.length >= 3) {
      var a = document.createElement("a");
      a.className = "btn call";
      a.href = "tel:" + dial;
      var s1 = document.createElement("span");
      s1.textContent = t("ui.call_button");
      var s2 = document.createElement("span");
      s2.className = "call-num";
      s2.textContent = phone;
      a.appendChild(s1); a.appendChild(s2);
      host.appendChild(a);
      var label = String((cfg && cfg.partner_line_label) || "").trim();
      if (label) { var p = document.createElement("p"); p.className = "call-label"; p.textContent = label; host.appendChild(p); }
    } else {
      var q = document.createElement("p");
      q.textContent = t("ui.call_us");
      host.appendChild(q);
    }
  }

  /* Last opened order token (kept only in this browser's localStorage). */
  var TOKEN_RE = /^[a-f0-9]{16}$/;
  function rememberToken(k) {
    if (!TOKEN_RE.test(k || "")) return;
    try { localStorage.setItem("last_k", k); } catch (e) { /* ignore */ }
  }
  function rememberedToken() {
    try { var k = localStorage.getItem("last_k"); return TOKEN_RE.test(k || "") ? k : null; }
    catch (e) { return null; }
  }

  function init() {
    buildToggle();
    return setLang(pickLang());
  }

  window.I18N = {
    fmtTimeRange: fmtTimeRange, config: config, renderCall: renderCall, rememberToken: rememberToken, rememberedToken: rememberedToken,
    init: init, t: t, has: has, itemName: itemName, packing: packing, setLang: setLang, fmtDate: fmtDate, fmtTime: fmtTime, fmtMoney: fmtMoney,
    onChange: function (fn) { listeners.push(fn); },
    lang: function () { return current; }, locale: locale, params: params
  };
})();
