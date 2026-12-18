/* Vin-Real2Scenario — VI / EN language switch.
 *
 * Vietnamese is the source language of the Studio. In English mode this script translates the
 * page as it is rendered: text nodes, title / placeholder / aria-label / alt attributes, canvas
 * labels (through I18N.t) and confirm() / alert() messages. The dictionary lives in i18n-en.js:
 *   exact    — whole strings, reviewed by hand (UI copy, LLM texts in the reports)
 *   patterns — strings with numbers built by code (events, HUD, measurement reports)
 *   phrases  — short terms used inside composed labels (class names, manoeuvres)
 * Strings that still contain Vietnamese after that are collected in I18N.missing for review.
 *
 * Language: ?lang=en|vi, then the saved choice, then the browser language (vi → VI, else EN).
 * Vietnamese mode changes nothing on the page apart from the switch itself.
 */
(function () {
  "use strict";
  const KEY = "vr2s.lang";
  const VI_CHARS = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

  function pickLang() {
    try {
      const q = new URLSearchParams(location.search).get("lang");
      if (q === "en" || q === "vi") {
        localStorage.setItem(KEY, q);
        return q;
      }
      const saved = localStorage.getItem(KEY);
      if (saved === "en" || saved === "vi") return saved;
    } catch (e) {
      /* storage blocked: fall through to the browser language */
    }
    return /^vi\b/i.test(navigator.language || "") ? "vi" : "en";
  }

  const lang = pickLang();
  const D = window.I18N_EN || { exact: {}, patterns: [], phrases: [] };
  const exact = D.exact || {};
  const patterns = D.patterns || [];
  const missing = new Set();
  const cache = new Map();

  // Exact keys without Vietnamese diacritics (", theo", "Xem 3D") still need a lookup.
  const plainKeys = new Set(Object.keys(exact).filter((k) => !VI_CHARS.test(k)));

  const phraseList = (D.phrases || []).slice().sort((a, b) => b[0].length - a[0].length);
  const phraseMap = new Map(phraseList.map(([vi, en]) => [vi, en]));
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const phraseRe = phraseList.length
    ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${phraseList.map(([vi]) => escapeRe(vi)).join("|")})(?![\\p{L}\\p{N}])`, "gu")
    : null;

  const squash = (s) => s.replace(/\s+/g, " ");

  function one(s) {
    if (Object.prototype.hasOwnProperty.call(exact, s)) return exact[s];
    for (const [re, rep] of patterns) {
      const m = s.match(re);
      if (m) return typeof rep === "function" ? rep(m, part) : s.replace(re, rep);
    }
    return null;
  }

  // Short terms inside a label built by code. All or nothing: a half-translated sentence reads
  // worse than the original, so it is left as it is and reported in I18N.missing.
  function phrase(s) {
    const out = phraseRe ? s.replace(phraseRe, (m) => phraseMap.get(m) ?? m) : s;
    return VI_CHARS.test(out) ? null : out;
  }

  function known(p) {
    const x = find(p);
    return x != null ? x : VI_CHARS.test(p) || plainKeys.has(p) ? null : p;
  }

  // Exact entry, pattern, then pieces: "Hà Nội · Đô thị", "· lệch t (s)" (text between <b> tags),
  // ": <sentence>" (text after a bold name), then label terms.
  function find(s) {
    const r = one(s);
    if (r != null) return r;
    const affix = s.match(/^([·:→,(]\s*)?([\s\S]*?)(\s*[·:,)])?$/);
    if (affix && affix[2] && (affix[1] || affix[3])) {
      const inner = find(affix[2]);
      if (inner != null) return (affix[1] || "") + inner + (affix[3] || "");
    }
    // "00:14.6 · <event detail>" (event list with its timestamp)
    const stamp = s.match(/^(\d{1,2}:\d{2}(?:\.\d+)?) · ([\s\S]+)$/);
    if (stamp) {
      const rest = find(stamp[2]);
      if (rest != null) return `${stamp[1]} · ${rest}`;
    }
    // "label | seed … | params {…} | …" (.xosc FileHeader description)
    if (s.includes(" | ")) {
      const segs = s.split(" | ").map(known);
      if (segs.every((x) => x != null)) return segs.join(" | ");
    }
    // "check A, check B" (list of reviewed labels): only when every item is a whole entry
    if (s.includes(", ")) {
      const items = s.split(", ").map(one);
      if (items.every((x) => x != null)) return items.join(", ");
    }
    if (s.includes(" · ")) {
      const segs = s.split(" · ").map(known);
      if (segs.every((x) => x != null)) return segs.join(" · ");
    }
    return phrase(s);
  }

  // Translate a fragment captured by a pattern (class name, location, …).
  function part(s) {
    if (s == null) return s;
    const v = squash(String(s)).trim();
    const r = find(v);
    if (r != null) return r;
    if (VI_CHARS.test(v)) missing.add(v);
    return v;
  }

  function translateLine(core) {
    const s = squash(core);
    const r = find(s);
    if (r != null) return r;
    if (VI_CHARS.test(s)) missing.add(s);
    return core;
  }

  function translateCore(core) {
    if (core.includes("\n")) {
      return core
        .split("\n")
        .map((line) => {
          const lead = line.match(/^\s*/)[0];
          const body = line.trim();
          return body ? lead + translateLine(body) : line;
        })
        .join("\n");
    }
    return translateLine(core);
  }

  function t(input) {
    if (lang !== "en" || input == null) return input;
    const s = String(input);
    if (!s.trim()) return s;
    const hit = cache.get(s);
    if (hit !== undefined) return hit;
    const lead = s.match(/^\s*/)[0];
    const trail = s.match(/\s*$/)[0];
    const core = s.slice(lead.length, s.length - trail.length);
    const res = lead + translateCore(core) + trail;
    if (cache.size > 5000) cache.clear();
    cache.set(s, res);
    return res;
  }

  function needs(v) {
    return !!v && (VI_CHARS.test(v) || plainKeys.has(squash(v).trim()));
  }

  window.I18N = {
    lang,
    t,
    missing,
    set(next) {
      try {
        localStorage.setItem(KEY, next);
      } catch (e) {
        /* ignore */
      }
      const url = new URL(location.href);
      if (url.searchParams.has("lang")) {
        url.searchParams.delete("lang");
        location.replace(url.href); // the query changes, so this is a full reload
      } else {
        location.reload();
      }
    },
  };

  /* ---------- language switch (both languages) ---------- */
  const STYLE = `
.lang-switch{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid #e1e4ea;border-radius:9px;background:#fff;flex:none}
.lang-switch button{border:0;background:transparent;color:#4d5466;font:600 11.5px/1 "Plus Jakarta Sans",Inter,system-ui,sans-serif;letter-spacing:.04em;padding:7px 9px;border-radius:7px;cursor:pointer}
.lang-switch button:hover{color:#1f2433;background:#f0f2f6}
.lang-switch button.on{background:#103ca2;color:#fff}
.lang-switch.floating{position:fixed;top:14px;right:16px;z-index:50;box-shadow:0 4px 14px rgba(16,32,74,.08)}`;

  function mountSwitch() {
    if (document.querySelector(".lang-switch")) return;
    const style = document.createElement("style");
    style.textContent = STYLE;
    document.head.appendChild(style);
    const box = document.createElement("div");
    box.className = "lang-switch";
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", lang === "en" ? "Language" : "Ngôn ngữ");
    box.setAttribute("data-i18n-skip", "");
    for (const [code, label, title] of [
      ["vi", "VI", "Tiếng Việt"],
      ["en", "EN", "English"],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.title = title;
      b.setAttribute("aria-pressed", String(code === lang));
      if (code === lang) b.className = "on";
      b.addEventListener("click", () => code !== lang && window.I18N.set(code));
      box.appendChild(b);
    }
    const bar = document.querySelector(".top-actions");
    if (bar) bar.insertBefore(box, bar.firstChild);
    else {
      box.classList.add("floating");
      document.body.appendChild(box);
    }
  }

  if (lang !== "en") {
    document.addEventListener("DOMContentLoaded", mountSwitch);
    return;
  }

  /* ---------- English mode: translate the rendered page ---------- */
  document.documentElement.lang = "en";
  // Code, XML and raw LLM JSON stay as they are; the feedback sent to the LLM (.osc-fb pre) is prose.
  const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE", "NOSCRIPT"]);
  const ATTRS = ["title", "placeholder", "aria-label", "alt"];

  function skipped(el) {
    for (let e = el; e; e = e.parentElement) {
      if (SKIP.has(e.tagName) || e.hasAttribute("data-i18n-skip")) return true;
      if (e.tagName === "PRE" && !e.closest(".osc-fb")) return true;
    }
    return false;
  }

  function textNode(node) {
    const v = node.data;
    const host = node.parentElement;
    if (host && host.hasAttribute("data-i18n-en")) return element(host);
    if (!needs(v) || !host || skipped(host)) return;
    const out = t(v);
    if (out !== v) node.data = out;
  }

  function element(el) {
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (needs(v)) {
        const out = t(v);
        if (out !== v) el.setAttribute(a, out);
      }
    }
    // data-i18n-en overrides a label whose wording depends on where it is shown.
    const fixed = el.getAttribute("data-i18n-en");
    if (fixed != null) {
      for (const n of el.childNodes) {
        if (n.nodeType === 3 && n.data.trim()) {
          if (n.data !== fixed) n.data = fixed;
          break;
        }
      }
    }
  }

  function walk(root) {
    if (root.nodeType === 3) return textNode(root);
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) {
      if (skipped(root)) return;
      element(root);
    }
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (n.nodeType === 3) textNode(n);
      else element(n);
    }
  }

  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "characterData") textNode(m.target);
      else if (m.type === "attributes") element(m.target);
      else m.addedNodes.forEach(walk);
    }
  }).observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRS.concat("data-i18n-en"),
  });

  const nativeConfirm = window.confirm.bind(window);
  const nativeAlert = window.alert.bind(window);
  window.confirm = (msg) => nativeConfirm(t(msg));
  window.alert = (msg) => nativeAlert(t(msg));

  document.addEventListener("DOMContentLoaded", () => {
    walk(document.documentElement);
    mountSwitch();
  });
})();
