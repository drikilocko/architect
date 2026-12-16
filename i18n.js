/* =====================================================================
   ARTECH — FR / EN language switch (live, no page reload)
   French is the source language of every page.
   - Visitor already in EN: the dictionary (i18n-en.js: French → English)
     is loaded right here in <head> and every node is translated WHILE the
     page is parsed (no flash of French, script.js animates English text).
   - Switching with the FR / EN button: the whole page is translated (or
     put back in French) instantly, in place, without reloading. Every
     translated text / attribute remembers its French original, so going
     back to French restores the exact original text.
   - Text cut into letters (menu labels, "Voir plus"…) is rebuilt letter by
     letter; the word-by-word scroll sentence is rebuilt and re-animated.
   - Content added later (popups, testimonials, form messages…) is
     translated as soon as it is inserted while EN is active.
   The choice is remembered in localStorage.
   ===================================================================== */
(function () {
    'use strict';
    if (location.hostname === 'artechmarbrerieafrica.com' || location.hostname === 'www.artechmarbrerieafrica.com') {
        document.documentElement.classList.add('repair-mode');
        var repairStyle = document.createElement('style');
        repairStyle.textContent = 'html.repair-mode,html.repair-mode body{width:100%;height:100%;margin:0;background:#fff!important;overflow:hidden!important}html.repair-mode body>*{display:none!important}';
        document.head.appendChild(repairStyle);
    }

    var KEY = 'artech_lang';
    var DICT_VERSION = '5';
    var lang = 'fr';
    try { lang = localStorage.getItem(KEY) === 'en' ? 'en' : 'fr'; } catch (e) { }

    var here = document.currentScript && document.currentScript.src;
    var base = here ? here.replace(/i18n\.js(\?.*)?$/, '') : '';
    var root = document.documentElement;
    root.setAttribute('lang', lang);
    root.classList.add('lang-' + lang);

    // ------------------------------------------------------------ dictionary
    var T = null, lower = null, rev = null, ready = false;
    var norm = function (s) { return s.replace(/\s+/g, ' ').trim(); };

    // Text built at runtime around a variable part
    var PATTERNS = [
        [/^Découvrir nos marbres et granits — (.+)$/, 'Discover our marbles and granites — $1'],
        [/^Projet sans nom$/, 'Untitled project'],
        [/^Réalisation (\d+)$/, 'Project $1'],
        [/^Média Projet (.+)$/, 'Project media — $1']
    ];

    function caseLike(src, tr) {
        return (src === src.toUpperCase() && /[A-ZÀ-Ý]/.test(src)) ? tr.toUpperCase() : tr;
    }

    function lookup(raw) {
        var key = norm(raw);
        if (!key || !/[A-Za-zÀ-ÿ]/.test(key)) return null;
        var tr = T[key];
        if (tr === undefined) {
            var lk = lower[key.toLowerCase()];
            if (lk !== undefined) tr = caseLike(key, lk);
        }
        if (tr === undefined) {
            for (var i = 0; i < PATTERNS.length; i++) {
                if (PATTERNS[i][0].test(key)) { tr = key.replace(PATTERNS[i][0], PATTERNS[i][1]); break; }
            }
        }
        // Labels assembled from known parts: "Italie · Carrare · Sublimé"
        if (tr === undefined && key.indexOf(' · ') > 0) {
            var parts = key.split(' · '), changed = false;
            for (var p = 0; p < parts.length; p++) {
                var pt = T[parts[p]] !== undefined ? T[parts[p]] : lower[parts[p].toLowerCase()];
                if (pt !== undefined) { parts[p] = pt; changed = true; }
            }
            if (changed) tr = parts.join(' · ');
        }
        if (tr === undefined || tr === key) return null;
        return raw.match(/^\s*/)[0] + tr + raw.match(/\s*$/)[0];
    }

    // English → French, only needed for text that was cut into letters
    function reverse(en) {
        var k = norm(en);
        var fr = rev[k];
        if (fr === undefined) {
            var lk = rev[k.toLowerCase()];
            if (lk !== undefined) fr = caseLike(k, lk);
        }
        return fr === undefined ? null : fr;
    }

    function buildIndex() {
        if (ready) return;
        T = window.I18N_EN || {};
        lower = {};
        rev = {};
        for (var k in T) {
            if (!Object.prototype.hasOwnProperty.call(T, k)) continue;
            lower[k.toLowerCase()] = T[k];
            if (rev[T[k]] === undefined) rev[T[k]] = k;
            if (rev[T[k].toLowerCase()] === undefined) rev[T[k].toLowerCase()] = k;
        }
        ready = true;
    }

    var dictQueue = [], dictLoading = false;
    function loadDict(cb) {
        if (window.I18N_EN) { buildIndex(); if (cb) cb(); return; }
        if (cb) dictQueue.push(cb);
        if (dictLoading) return;
        dictLoading = true;
        var s = document.createElement('script');
        s.src = base + 'i18n-en.js?v=' + DICT_VERSION;
        s.onload = function () {
            buildIndex();
            var q = dictQueue.splice(0);
            for (var i = 0; i < q.length; i++) q[i]();
        };
        s.onerror = function () { dictLoading = false; };
        document.head.appendChild(s);
    }

    // ------------------------------------------------------------ memory of the French originals
    var origText = new WeakMap();   // text node → { fr, en }
    var origAttr = new WeakMap();   // element → { attr: { fr, en } }
    var frHead = null;              // { title, desc }

    // data-nav-text: script.js rebuilds the menu labels (letter animation) from it
    var ATTRS = ['placeholder', 'alt', 'title', 'aria-label', 'data-nav-text'];
    var SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|CODE|PRE)$/;
    function skipEl(el) {
        return !el || SKIP.test(el.tagName) || !!(el.closest && el.closest('[data-i18n-skip], svg'));
    }

    function doText(n) {
        var p = n.parentElement;
        if (skipEl(p) || p.closest('.reveal-text, [data-split-text]')) return;
        var rec = origText.get(n);
        if (rec && n.nodeValue === rec.en) return;          // already ours
        var tr = lookup(n.nodeValue);
        if (tr === null) return;
        origText.set(n, { fr: n.nodeValue, en: tr });
        n.nodeValue = tr;
    }

    function setAttrTr(el, a, val, write) {
        var rec = origAttr.get(el);
        if (rec && rec[a] && val === rec[a].en) return;
        var tr = lookup(val);
        if (tr === null) return;
        if (!rec) { rec = {}; origAttr.set(el, rec); }
        rec[a] = { fr: val, en: tr };
        write(tr);
    }

    function doAttrs(el) {
        for (var i = 0; i < ATTRS.length; i++) {
            (function (a) {
                if (el.hasAttribute(a)) setAttrTr(el, a, el.getAttribute(a), function (tr) { el.setAttribute(a, tr); });
            })(ATTRS[i]);
        }
        if (el.tagName === 'INPUT' && (el.type === 'submit' || el.type === 'button') && el.value) {
            setAttrTr(el, '#value', el.value, function (tr) { el.value = tr; });
        }
    }

    // A sentence animated word by word (<span>word</span> …): translated as a
    // whole once complete, then re-split into one <span> per English word.
    function doRevealText(el) {
        if (el.hasAttribute('data-i18n-done')) return;
        var tr = T[norm(el.textContent)];
        if (!tr) return;
        el.__i18nFrHTML = el.innerHTML;
        el.setAttribute('data-i18n-done', '');
        var words = tr.split(/\s+/);
        while (el.firstChild) el.removeChild(el.firstChild);
        words.forEach(function (w, i) {
            if (i) el.appendChild(document.createTextNode(' '));
            var s = document.createElement('span');
            s.textContent = w;
            el.appendChild(s);
        });
    }

    function undoRevealText(el) {
        if (el.__i18nFrHTML === undefined) return;
        el.innerHTML = el.__i18nFrHTML;
        el.removeAttribute('data-i18n-done');
    }

    // Text cut into one <span class="letter"> per character by script.js
    function resplit(el, text) {
        var st = +el.getAttribute('data-split-stagger') || 0;
        el.setAttribute('data-split-text', text);
        while (el.firstChild) el.removeChild(el.firstChild);
        for (var i = 0; i < text.length; i++) {
            var s = document.createElement('span');
            s.className = 'letter';
            s.textContent = text[i] === ' ' ? ' ' : text[i];
            if (st) s.style.transitionDelay = (i * st) + 'ms';
            el.appendChild(s);
        }
    }

    function splitTexts(toLang) {
        var list = document.querySelectorAll('[data-split-text]');
        for (var i = 0; i < list.length; i++) {
            var el = list[i], cur = el.getAttribute('data-split-text');
            if (skipEl(el)) continue;
            var next = toLang === 'en' ? lookup(cur) : reverse(cur);
            if (next !== null && norm(next) !== cur) resplit(el, norm(next));
        }
    }

    function walk(node) {
        if (node.nodeType === 3) { doText(node); return; }
        if (node.nodeType === 1 && node.tagName === 'TEXTAREA') { doAttrs(node); return; } // placeholder only
        if (node.nodeType !== 1 || skipEl(node)) return;
        doAttrs(node);
        var tw = document.createTreeWalker(node, 5 /* ELEMENT | TEXT */, null);
        var n;
        while ((n = tw.nextNode())) {
            if (n.nodeType === 3) doText(n);
            else if (n.tagName === 'TEXTAREA' || !skipEl(n)) doAttrs(n);
        }
    }

    // Put every remembered French original back
    function restore(node) {
        var tw = document.createTreeWalker(node, 5, null);
        var n = node;
        do {
            if (n.nodeType === 3) {
                var r = origText.get(n);
                if (r && n.nodeValue === r.en) n.nodeValue = r.fr;
            } else if (n.nodeType === 1) {
                var ra = origAttr.get(n);
                if (ra) {
                    for (var a in ra) {
                        if (a === '#value') { if (n.value === ra[a].en) n.value = ra[a].fr; }
                        else if (n.getAttribute(a) === ra[a].en) n.setAttribute(a, ra[a].fr);
                    }
                }
            }
        } while ((n = tw.nextNode()));
    }

    function revealTexts() {
        var list = document.querySelectorAll('.reveal-text:not([data-i18n-done])');
        for (var i = 0; i < list.length; i++) doRevealText(list[i]);
    }

    function translateHead() {
        var md = document.querySelector('meta[name="description"]');
        if (!frHead) {
            // <title> may already have been translated as a text node: take its French original
            var tn = document.querySelector('title'), rec = tn && tn.firstChild && origText.get(tn.firstChild);
            frHead = { title: rec ? rec.fr : document.title, desc: md ? md.getAttribute('content') || '' : '' };
        }
        var t = lookup(frHead.title);
        if (t !== null) document.title = t;
        if (md) { var d = lookup(frHead.desc); if (d !== null) md.setAttribute('content', d); }
    }

    function restoreHead() {
        if (!frHead) return;
        document.title = frHead.title;
        var md = document.querySelector('meta[name="description"]');
        if (md) md.setAttribute('content', frHead.desc);
    }

    // ------------------------------------------------------------ live observer (active in EN only)
    var observer = null;
    function observe() {
        if (observer) return;
        observer = new MutationObserver(function (muts) {
            if (lang !== 'en') return;
            for (var i = 0; i < muts.length; i++) {
                var m = muts[i];
                if (m.type === 'childList') {
                    for (var j = 0; j < m.addedNodes.length; j++) walk(m.addedNodes[j]);
                } else if (m.type === 'characterData') {
                    doText(m.target);
                } else if (m.type === 'attributes' && (m.target.tagName === 'TEXTAREA' || !skipEl(m.target))) {
                    (function (el, a) {
                        setAttrTr(el, a, el.getAttribute(a) || '', function (tr) { el.setAttribute(a, tr); });
                    })(m.target, m.attributeName);
                }
            }
            revealTexts();
            splitTexts('en');
        });
        observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    }

    // ------------------------------------------------------------ switching
    function updateSwitches() {
        var groups = document.querySelectorAll('.lang-switch');
        for (var g = 0; g < groups.length; g++) {
            groups[g].setAttribute('aria-label', lang === 'en' ? 'Language' : 'Langue');
            var bs = groups[g].querySelectorAll('button');
            for (var i = 0; i < bs.length; i++) {
                var on = bs[i].getAttribute('lang') === lang;
                bs[i].classList.toggle('is-active', on);
                bs[i].setAttribute('aria-pressed', String(on));
            }
        }
    }

    function applyLangAttr() {
        root.setAttribute('lang', lang);
        root.classList.remove('lang-fr', 'lang-en');
        root.classList.add('lang-' + lang);
        updateSwitches();
    }

    function announce() {
        try { document.dispatchEvent(new CustomEvent('artech:langchange', { detail: { lang: lang } })); } catch (e) { }
        // Text lengths changed: let scroll / layout code re-measure
        try { window.dispatchEvent(new Event('resize')); } catch (e) { }
    }

    function setLang(l) {
        if (l === lang) return;
        try { localStorage.setItem(KEY, l); } catch (err) { }
        if (l === 'en') {
            loadDict(function () {
                if (lang === 'en') return;
                lang = 'en';
                applyLangAttr();
                observe();
                walk(root);
                revealTexts();
                splitTexts('en');
                translateHead();
                announce();
            });
        } else {
            lang = 'fr';
            applyLangAttr();
            if (ready) {
                restore(root);
                var rv = document.querySelectorAll('.reveal-text[data-i18n-done]');
                for (var i = 0; i < rv.length; i++) undoRevealText(rv[i]);
                splitTexts('fr');
                restoreHead();
            }
            announce();
        }
    }

    // ------------------------------------------------------------ FR / EN switch
    function buildSwitch() {
        var wrap = document.createElement('div');
        wrap.className = 'lang-switch';
        wrap.setAttribute('role', 'group');
        wrap.setAttribute('data-i18n-skip', '');
        ['fr', 'en'].forEach(function (l, i) {
            if (i) {
                var sep = document.createElement('span');
                sep.className = 'lang-sep';
                sep.textContent = '/';
                sep.setAttribute('aria-hidden', 'true');
                wrap.appendChild(sep);
            }
            var b = document.createElement('button');
            b.type = 'button';
            b.textContent = l.toUpperCase();
            b.setAttribute('lang', l);
            b.setAttribute('aria-label', l === 'fr' ? 'Français' : 'English');
            b.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                setLang(l);
            });
            // Start fetching the dictionary as soon as the finger / mouse gets close
            if (l === 'en') {
                var warm = function () { loadDict(); };
                b.addEventListener('pointerenter', warm, { passive: true });
                b.addEventListener('touchstart', warm, { passive: true });
                b.addEventListener('focus', warm);
            }
            wrap.appendChild(b);
        });
        return wrap;
    }

    function mountSwitch() {
        var nav = document.querySelector('#main-header .navbar') || document.querySelector('.navbar');
        if (!nav || nav.querySelector('.lang-switch')) return;
        var toggle = nav.querySelector('.menu-toggle');
        var sw = buildSwitch();
        if (toggle && toggle.parentNode === nav) nav.insertBefore(sw, toggle);
        else nav.appendChild(sw);
        updateSwitches();
    }

    function onReady(fn) {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
        else fn();
    }

    onReady(mountSwitch);
    window.artechSetLang = setLang;
    if (lang === 'fr') return;

    // ------------------------------------------------------------ EN from the first byte
    function start() {
        buildIndex();
        // Translate everything already parsed, then every node the parser / scripts add
        walk(root);
        observe();
        // Final pass when parsing ends (text split across network chunks, <title>, meta)
        onReady(function () { translateHead(); walk(document.body); revealTexts(); splitTexts('en'); });
        window.addEventListener('load', function () { translateHead(); splitTexts('en'); });
    }

    window.__artechI18nStart = start;
    // Blocking load of the dictionary right after this script (same origin,
    // EN visitors only), so translation is ready before the body is parsed.
    document.write('<script src="' + base + 'i18n-en.js?v=' + DICT_VERSION + '" onload="window.__artechI18nStart&&window.__artechI18nStart()"><\/script>');
})();
