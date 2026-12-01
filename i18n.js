/* =====================================================================
   ARTECH — FR / EN language switch
   French is the source language of every page: in FR this file only adds
   the FR / EN switch. In EN, the dictionary (i18n-en.js: French text →
   English text) is loaded right here in <head>, and every node is
   translated WHILE the page is being parsed (MutationObserver records are
   delivered before each page script runs, and before the first paint), so:
     - no flash of French text;
     - script.js splits / animates the English text, never the French one;
     - content added later (project / marble popups, testimonials, form
       messages…) is translated as soon as it is inserted.
   The choice is remembered in localStorage.
   ===================================================================== */
(function () {
    'use strict';
    var KEY = 'artech_lang';
    var lang = 'fr';
    try { lang = localStorage.getItem(KEY) === 'en' ? 'en' : 'fr'; } catch (e) { }

    var here = document.currentScript && document.currentScript.src;
    var base = here ? here.replace(/i18n\.js(\?.*)?$/, '') : '';
    var root = document.documentElement;
    root.setAttribute('lang', lang);
    root.classList.add('lang-' + lang);

    // ------------------------------------------------------------ FR / EN switch
    function buildSwitch() {
        var wrap = document.createElement('div');
        wrap.className = 'lang-switch';
        wrap.setAttribute('role', 'group');
        wrap.setAttribute('aria-label', lang === 'en' ? 'Language' : 'Langue');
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
            b.setAttribute('aria-pressed', String(l === lang));
            if (l === lang) b.className = 'is-active';
            b.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                if (l === lang) return;
                try { localStorage.setItem(KEY, l); } catch (err) { }
                location.reload();
            });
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
    }

    function onReady(fn) {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
        else fn();
    }

    onReady(mountSwitch);
    if (lang === 'fr') return;

    // ------------------------------------------------------------ EN translation
    var T = null, lower = null;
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

    // data-nav-text: script.js rebuilds the menu labels (letter animation) from it
    var ATTRS = ['placeholder', 'alt', 'title', 'aria-label', 'data-nav-text'];
    var SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|CODE|PRE)$/;
    function skipEl(el) {
        return !el || SKIP.test(el.tagName) || !!(el.closest && el.closest('[data-i18n-skip], svg'));
    }

    function doText(n) {
        if (skipEl(n.parentElement) || n.parentElement.closest('.reveal-text')) return;
        var tr = lookup(n.nodeValue);
        if (tr !== null) n.nodeValue = tr;
    }

    function doAttrs(el) {
        for (var i = 0; i < ATTRS.length; i++) {
            var a = ATTRS[i];
            if (el.hasAttribute(a)) {
                var tr = lookup(el.getAttribute(a));
                if (tr !== null) el.setAttribute(a, tr);
            }
        }
        if (el.tagName === 'INPUT' && (el.type === 'submit' || el.type === 'button') && el.value) {
            var tv = lookup(el.value);
            if (tv !== null) el.value = tv;
        }
    }

    // A sentence animated word by word (<span>word</span> …): translated as a
    // whole once complete, then re-split into one <span> per English word.
    function doRevealText(el) {
        if (el.hasAttribute('data-i18n-done')) return;
        var tr = T[norm(el.textContent)];
        if (!tr) return;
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

    function revealTexts() {
        var list = document.querySelectorAll('.reveal-text:not([data-i18n-done])');
        for (var i = 0; i < list.length; i++) doRevealText(list[i]);
    }

    function translateHead() {
        var t = lookup(document.title);
        if (t !== null) document.title = t;
        var md = document.querySelector('meta[name="description"]');
        if (md) { var d = lookup(md.getAttribute('content') || ''); if (d !== null) md.setAttribute('content', d); }
    }

    function start() {
        T = window.I18N_EN || {};
        lower = {};
        for (var k in T) if (Object.prototype.hasOwnProperty.call(T, k)) lower[k.toLowerCase()] = T[k];

        // Translate everything already parsed, then every node the parser / scripts add
        walk(root);
        new MutationObserver(function (muts) {
            for (var i = 0; i < muts.length; i++) {
                var m = muts[i];
                if (m.type === 'childList') {
                    for (var j = 0; j < m.addedNodes.length; j++) walk(m.addedNodes[j]);
                } else if (m.type === 'characterData') {
                    doText(m.target);
                } else if (m.type === 'attributes' && (m.target.tagName === 'TEXTAREA' || !skipEl(m.target))) {
                    var tr = lookup(m.target.getAttribute(m.attributeName) || '');
                    if (tr !== null) m.target.setAttribute(m.attributeName, tr);
                }
            }
            revealTexts();
        }).observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });

        // Final pass when parsing ends (text split across network chunks, <title>, meta)
        onReady(function () { translateHead(); walk(document.body); revealTexts(); });
        window.addEventListener('load', translateHead);
    }

    window.__artechI18nStart = start;
    // Blocking load of the dictionary right after this script (same origin,
    // EN visitors only), so translation is ready before the body is parsed.
    document.write('<script src="' + base + 'i18n-en.js?v=2" onload="window.__artechI18nStart&&window.__artechI18nStart()"><\/script>');
})();
