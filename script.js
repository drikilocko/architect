// ===================== HOMEPAGE START POSITION =====================
// - New visit / reload / "../#hero" link: always start at scroll 0.
// - RETURN to the homepage ("← Accueil" button or browser back): land exactly
//   where the visitor was before leaving (position saved in sessionStorage).
const HOME_SCROLL_KEY = 'artech_home_scroll';
const HOME_RETURN_KEY = 'artech_return_home';
if (document.body.classList.contains('home')) {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

    // Remember where the visitor is when leaving the homepage
    window.addEventListener('pagehide', () => {
        try { sessionStorage.setItem(HOME_SCROLL_KEY, String(Math.round(window.scrollY))); } catch (e) { }
    });

    let isReturn = false;
    let savedY = 0;
    try {
        const nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
        isReturn = sessionStorage.getItem(HOME_RETURN_KEY) === '1' || (nav && nav.type === 'back_forward');
        savedY = parseInt(sessionStorage.getItem(HOME_SCROLL_KEY) || '0', 10) || 0;
        sessionStorage.removeItem(HOME_RETURN_KEY);
    } catch (e) { }
    if (!isReturn) savedY = 0;

    if (location.hash === '#hero' || location.hash === '') {
        if (location.hash) history.replaceState(null, '', location.pathname + location.search);
        // Never yank the page once the visitor has started scrolling
        let userScrolled = false;
        const markScrolled = () => { userScrolled = true; };
        ['wheel', 'touchstart', 'keydown'].forEach(ev => window.addEventListener(ev, markScrolled, { passive: true, once: true }));
        // Re-applied as the page grows (fonts, images, sections) so a deep
        // position is reached exactly
        const applyStart = () => {
            if (userScrolled) return;
            const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
            window.scrollTo(0, Math.min(savedY, maxY));
        };
        applyStart();
        document.addEventListener('DOMContentLoaded', applyStart);
        window.addEventListener('load', () => { applyStart(); setTimeout(applyStart, 250); });
        // Restored from the back/forward cache: the page is already exactly as
        // it was (scroll included), so leave it alone.
    }

    // "Accueil" (#hero) link on the homepage: glide to the very top, no hash jump
    document.addEventListener('click', (e) => {
        const link = e.target.closest && e.target.closest('a[href="#hero"]');
        if (!link) return;
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });
}

// ===================== CUSTOM SMOOTH MOMENTUM SCROLL ENGINE =====================
let targetY = window.scrollY;
let currentY = window.scrollY;
let isScrollActive = false;
let cachedMaxScroll = 0; // Cached to avoid forced reflow in mousemove/wheel
let _horizontalDragActive = false; // True while user drags a horizontal section on mobile

const getMaxScroll = () => {
    return Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
};

const checkIsServicesPage = () => {
    return !document.body.classList.contains('home');
};

const isModalActive = () => {
    // Single combined query (runs every frame)
    return !!document.querySelector(
        '.project-modal.active, .premium-modal.active, .marble-modal.active, .modal.active, #pm-lightbox.active, #mm-viewer.active'
    );
};

// Keep virtual scroll targets in sync when native scrolling occurs (anchor clicks, scrollbar drag)
window.addEventListener('scroll', () => {
    if (!isScrollActive || isModalActive()) {
        targetY = window.scrollY;
        currentY = window.scrollY;
    }
    if (typeof wakeRenderLoop === 'function') wakeRenderLoop();
}, { passive: true });

// Scrolling model:
//  - Touch devices (mobile/tablet): 100% NATIVE scroll, untouched.
//  - Desktop mouse / trackpad: Lenis-style smooth wheel — one uniform speed on
//    every section, frame-rate independent exponential easing (lerp 0.1 @60fps).
//  - Drag on horizontal sections: direct 1:1 + inertia glide (same easing loop).
const SMOOTH_LERP = 0.1;          // Lenis default feel
const WHEEL_MULTIPLIER = 1;       // uniform speed everywhere
const LINE_HEIGHT_PX = 100 / 6;   // deltaMode 1 normalisation (same as Lenis)

// Smooth wheel only where a real mouse/trackpad drives the page
const smoothWheelMQ = window.matchMedia('(hover: hover) and (pointer: fine)');
// Safari (macOS): its own trackpad / mouse scrolling is already smooth. On the
// secondary pages the wheel is left 100% native there, so scrolling can never
// depend on our loop. The homepage keeps the smooth wheel (its scenes use it).
const isDesktopSafari = /^((?!chrome|chromium|crios|fxios|edg|opr|android).)*safari/i.test(navigator.userAgent);
let smoothWheelBroken = false;    // set by the watchdog below: native scroll from then on
const isSmoothWheelEnabled = () => smoothWheelMQ.matches && !smoothWheelBroken
    && !(isDesktopSafari && !document.body.classList.contains('home'));

// Touch / keyboard input cancels any running glide so native scroll takes over
// Easing of the current glide: wheel = SMOOTH_LERP, slide buttons = faster
let glideLerp = SMOOTH_LERP;

const cancelGlide = () => {
    if (!isScrollActive) return;
    isScrollActive = false;
    currentY = targetY = window.scrollY;
};

const clampScroll = (y) => Math.max(0, Math.min(cachedMaxScroll || getMaxScroll(), y));

// True when the wheel happens over an inner scrollable box (dropdown, modal
// panel, table...) that can still scroll in that direction: let it scroll natively
const canScrollInside = (el, dy) => {
    while (el && el !== document.body && el !== document.documentElement) {
        if (el.scrollHeight > el.clientHeight + 1) {
            const oy = getComputedStyle(el).overflowY;
            if (oy === 'auto' || oy === 'scroll') {
                if (dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true;
            }
        }
        el = el.parentElement;
    }
    return false;
};

// Same smooth wheel on every page of the site (desktop mouse / trackpad only)
// A page that locked scrolling (lightbox / popup open) must not move underneath
const isScrollLocked = () =>
    document.body.style.overflow === 'hidden' || document.documentElement.style.overflow === 'hidden';

const wheelWatch = { y: 0, t: 0 };

window.addEventListener('wheel', (e) => {
    if (isModalActive() || isScrollLocked()) return;
    if (e.ctrlKey) return; // pinch-zoom on trackpad: leave to the browser

    const unit = e.deltaMode === 1 ? LINE_HEIGHT_PX : e.deltaMode === 2 ? window.innerHeight : 1;
    let delta;

    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        // Trackpad left/right swipe over a horizontal section: drive that track
        const hSection = e.target.closest
            ? e.target.closest('.process-section, .horizontal-gallery-section')
            : null;
        if (!hSection) return; // let the browser handle other horizontal gestures
        const trackEl = hSection.classList.contains('process-section')
            ? document.getElementById('process-container')
            : document.getElementById('gallery-track');
        delta = e.deltaX * unit * getHorizontalScrollRatio(trackEl);
    } else {
        if (!isSmoothWheelEnabled()) return; // native vertical scroll
        if (canScrollInside(e.target, e.deltaY)) return;
        delta = e.deltaY * unit * WHEEL_MULTIPLIER;
        // Watchdog: we have been swallowing wheel events but the page has not
        // moved for a while (loop stalled, browser refused scrollTo…): give the
        // wheel back to the browser for good, so scrolling can never freeze.
        const now = performance.now();
        if (isScrollActive && Math.abs(targetY - window.scrollY) > 2) {
            if (window.scrollY !== wheelWatch.y) { wheelWatch.y = window.scrollY; wheelWatch.t = now; }
            else if (now - wheelWatch.t > 400) { smoothWheelBroken = true; cancelGlide(); return; }
        } else {
            wheelWatch.y = window.scrollY; wheelWatch.t = now;
        }
    }

    e.preventDefault();
    if (!isScrollActive) currentY = targetY = window.scrollY;
    targetY = clampScroll(targetY + delta);
    glideLerp = SMOOTH_LERP;
    isScrollActive = true;
    wakeRenderLoop();
}, { passive: false });

window.addEventListener('touchstart', (e) => {
    _horizontalDragActive = false;
    // Taps on the slide / continue / popup buttons keep the current glide, so
    // fast repeated taps chain card after card instead of cancelling each other
    if (e.target.closest && e.target.closest('.hnav, .mm-nav, .testi-arrow')) return;
    cancelGlide();
}, { passive: true });

window.addEventListener('keydown', cancelGlide, { passive: true });

window.addEventListener('touchend', () => {
    _horizontalDragActive = false;
}, { passive: true });

// Vertical scroll px needed to move a horizontal track by 1 px on screen
const getHorizontalScrollRatio = (el) => {
    const m = el && el.id === 'gallery-track' ? cachedMetrics.gallery : cachedMetrics.process;
    const travelY = (m.height || 0) - (cachedMetrics.windowHeight || window.innerHeight);
    const travelX = (m.scrollWidth || 0) - (cachedMetrics.windowWidth || window.innerWidth);
    if (travelY <= 0 || travelX <= 0) return 1;
    return travelY / travelX;
};

const isServicesPage = checkIsServicesPage();

const isIndexPage = document.body.classList.contains('home') || document.getElementById('video-wrapper') !== null;

// Max scroll only changes when the document resizes: observe it instead of
// reading scrollHeight every frame (that read forced a style/layout flush per frame)
{
    cachedMaxScroll = getMaxScroll();
    const refreshMaxScroll = () => { cachedMaxScroll = getMaxScroll(); };
    window.addEventListener('resize', refreshMaxScroll, { passive: true });
    window.addEventListener('load', refreshMaxScroll);
    if ('ResizeObserver' in window) new ResizeObserver(refreshMaxScroll).observe(document.body);
}

let _lastFrameTime = performance.now();
// Homepage scenes need every frame; other pages only need frames while a
// smooth-wheel glide runs, so the loop sleeps when idle (frees the main thread
// -> clicks respond faster, better INP) and wakes on wheel / scroll.
let _loopRunning = false;
const wakeRenderLoop = () => {
    if (_loopRunning) return;
    _loopRunning = true;
    _lastFrameTime = performance.now();
    requestAnimationFrame(renderLoop);
};

const renderLoop = (now = performance.now()) => {
    // Frame-rate independent easing: same feel on 60Hz, 120Hz (ProMotion) and 144Hz screens
    const dt = Math.min(64, now - _lastFrameTime);
    _lastFrameTime = now;

    if (isModalActive()) {
        isScrollActive = false;
        targetY = window.scrollY;
        currentY = window.scrollY;
    } else if (isScrollActive) {
        const diff = targetY - currentY;
        if (Math.abs(diff) > 0.5) {
            const ease = 1 - Math.pow(1 - glideLerp, dt / (1000 / 60));
            currentY += diff * ease;
            window.scrollTo(0, currentY);
        } else {
            currentY = targetY;
            window.scrollTo(0, currentY);
            isScrollActive = false;
        }
    } else {
        currentY = window.scrollY;
        targetY = window.scrollY;
    }

    // A failing scene must never stop the loop (that would freeze the smooth wheel)
    try {
        handleLogoTransition(currentY);

        if (isIndexPage) {
            handleSequencedScroll(currentY);
            handleProcessScroll(currentY);
            handleImageGrayscale(currentY);
            handleGalleryScroll(currentY);
        }

        if (currentY > 50) {
            mainHeader?.classList.add('scrolled');
        } else {
            mainHeader?.classList.remove('scrolled');
        }
    } catch (err) {
        if (!renderLoop.warned) { renderLoop.warned = true; console.error('[scroll] scene error', err); }
    }

    if (isIndexPage || isScrollActive) {
        requestAnimationFrame(renderLoop);
    } else {
        _loopRunning = false;
    }
};

// Runs on every page: smooth wheel easing + header state (+ homepage scenes)
wakeRenderLoop();

// DOM Elements
const mainHeader = document.querySelector('#main-header');
const videoWrapper = document.getElementById('video-wrapper');
const topTitle = document.querySelector('.top-title');
const navMinimalLogo = document.querySelector('.nav-minimal-logo');

// Caching elements for performance
let architectTextSpans = null;
let maskLayer = null;
let heroVideo = null;
let videoBlur = null;
let gallerySection = null;
let galleryTrack = null;
let marbreHeader = null;
let faqItems = null;
let processContainer = null;
let processSteps = null;
let cachedImageSection = null; // Cached to avoid querySelector in RAF loop
let cachedImageEl = null;      // Cached to avoid querySelector in RAF loop

// Initial Load / Reveal Logic
window.addEventListener('load', () => {
    // Cache elements once
    architectTextSpans = document.querySelectorAll('#architect-bg-text span');
    maskLayer = document.getElementById('image-mask-layer');
    heroVideo = document.getElementById('hero-video');
    videoBlur = document.getElementById('video-white-blur');
    gallerySection = document.querySelector('.horizontal-gallery-section');
    galleryTrack = document.getElementById('gallery-track');
    marbreHeader = document.getElementById('marbre-gallery-header');
    faqItems = document.querySelectorAll('.faq-item');
    processContainer = document.getElementById('process-container');
    processSteps = document.querySelectorAll('.process-step');

    // Cache image section elements to avoid DOM queries inside the RAF loop
    cachedImageSection = document.querySelector('.simple-image-section');
    cachedImageEl = cachedImageSection ? cachedImageSection.querySelector('img') : null;

    // Promote GPU-animated layers to composite layer to avoid expensive repaints
    if (processContainer) processContainer.style.willChange = 'transform';
    if (galleryTrack) galleryTrack.style.willChange = 'transform';
    if (maskLayer) maskLayer.style.willChange = 'transform';

    updateCachedMetrics();
    cachedMaxScroll = getMaxScroll();

    targetScrollY = window.scrollY;
    currentScrollY = window.scrollY;

    initFaq();

    // GSAP ScrollTrigger Text Reveal - Synchronized 1:1 with scroll to complete before next section
    if (typeof gsap !== 'undefined' && typeof ScrollTrigger !== 'undefined') {
        gsap.registerPlugin(ScrollTrigger);
        // Re-created when the language changes (i18n.js rebuilds the words)
        let revealTween = null;
        const initRevealText = () => {
            if (revealTween) {
                if (revealTween.scrollTrigger) revealTween.scrollTrigger.kill();
                revealTween.kill();
                revealTween = null;
            }
            const revealTextSpans = document.querySelectorAll('.reveal-text span');
            if (!revealTextSpans.length) return;
            revealTween = gsap.to(revealTextSpans, {
                opacity: 1,
                stagger: 0.1,
                scrollTrigger: {
                    trigger: '.text-reveal-section',
                    start: "top 75%",
                    end: "bottom 60%",
                    scrub: 1, // 1:1 scroll synchronization
                }
            });
        };
        initRevealText();
        document.addEventListener('artech:langchange', () => {
            initRevealText();
            requestAnimationFrame(() => ScrollTrigger.refresh());
        });

        // Section 05 (FAQ) Reveal Animation
        const faqHeader = document.querySelector('.faq-section .section-title-wrapper');
        if (faqHeader) {
            gsap.fromTo(faqHeader,
                { opacity: 0, y: 40 },
                {
                    opacity: 1,
                    y: 0,
                    duration: 0.9,
                    ease: "power2.out",
                    scrollTrigger: {
                        trigger: '.faq-section',
                        start: "top 80%",
                        toggleActions: "play none none reverse"
                    }
                }
            );
        }

        const faqItems = document.querySelectorAll('.faq-item');
        if (faqItems.length > 0) {
            gsap.fromTo(faqItems,
                { opacity: 0, y: 30 },
                {
                    opacity: 1,
                    y: 0,
                    duration: 0.8,
                    stagger: 0.15,
                    ease: "power2.out",
                    scrollTrigger: {
                        trigger: '.faq-container-wrapper',
                        start: "top 85%",
                        toggleActions: "play none none reverse"
                    }
                }
            );
        }

        // Section 06 (Contact "VOTRE PROJET") - scroll-linked entrance: the title,
        // then the info and form, fade up with the scroll (scrubbed: follows the
        // finger / wheel, so nothing pops in or snaps, in both directions).
        const contactSection = document.querySelector('.contact-section');
        const contactHeader = document.querySelector('.contact-section .section-title-wrapper');
        const contactInfo = document.querySelector('.contact-info-minimal');
        const contactForm = document.querySelector('.contact-form-container');
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        if (contactHeader && !reduceMotion) {
            gsap.fromTo(contactHeader,
                { opacity: 0, y: 50 },
                {
                    opacity: 1,
                    y: 0,
                    ease: 'power1.out',
                    scrollTrigger: {
                        trigger: contactSection || contactHeader,
                        start: 'top 92%',
                        end: 'top 45%',
                        scrub: 0.6
                    }
                }
            );
        }

        if (contactInfo && contactForm && !reduceMotion) {
            gsap.fromTo([contactInfo, contactForm],
                { opacity: 0, y: 60 },
                {
                    opacity: 1,
                    y: 0,
                    ease: 'power1.out',
                    stagger: 0.15,
                    scrollTrigger: {
                        trigger: '.contact-centered-wrapper',
                        start: 'top 98%',
                        end: 'top 55%',
                        scrub: 0.6
                    }
                }
            );
        }
    }
});

// ===================== PRELOADER (split intro) =====================
// Same intro as before (two photo panels, % counter, progress bar, panels split
// open), rebuilt so it never fights the page underneath:
//  - only transform / opacity animate (GPU): no filter blur on the page, no
//    animated brightness on the photos, the bar is scaleX instead of width;
//  - the hero video stays paused while it is hidden, and starts on the reveal;
//  - one short rAF loop for the counter, stopped as soon as the intro ends.
const initPreloader = () => {
    const preloader = document.getElementById('new-preloader');
    if (!preloader) return;
    const barEl = document.getElementById('preloader-bar');
    const percentEl = document.getElementById('preloader-percent');
    const heroVideo = document.getElementById('hero-video');

    const PRELOADER_KEY = 'artech_marbrerie_afrique_preloader_last_shown';
    const PRELOADER_COOLDOWN = 24 * 60 * 60 * 1000;
    const DURATION_MS = 500;       // count to 100% in 0.5s
    const SPLIT_MS = 1500;         // panels opening

    const shouldShow = () => {
        try {
            const last = localStorage.getItem(PRELOADER_KEY);
            return !last || (Date.now() - parseInt(last, 10)) >= PRELOADER_COOLDOWN;
        } catch (e) { return true; }
    };

    if (!shouldShow() || document.documentElement.classList.contains('no-intro')) {
        preloader.remove();
        document.body.classList.remove('is-loading');
        document.body.classList.add('loaded');
        return;
    }

    document.body.classList.add('is-loading');
    document.body.classList.remove('loaded');

    // Keep the hidden hero video from decoding frames under the intro
    const holdVideo = () => { if (document.body.classList.contains('is-loading')) heroVideo.pause(); };
    if (heroVideo) {
        heroVideo.pause();
        heroVideo.addEventListener('play', holdVideo);
    }

    // Same progress curve as the original intro (slow start, fast middle, settle)
    const curve = (t) => {
        if (t <= 0) return 0;
        if (t >= 1) return 100;
        if (t < 0.5) return (t / 0.5) * 10;
        if (t < 0.8) return 10 + ((t - 0.5) / 0.3) * 60;
        return 70 + ((t - 0.8) / 0.2) * 30;
    };

    let t0 = 0;
    let shown = -1;
    let done = false;
    const setProgress = (p) => {
        const v = Math.floor(p);
        if (barEl) barEl.style.transform = `scaleX(${(p / 100).toFixed(4)})`;
        if (percentEl && v !== shown) { shown = v; percentEl.textContent = v + '%'; }
    };

    const finish = () => {
        if (done) return;
        done = true;
        setProgress(100);
        try { localStorage.setItem(PRELOADER_KEY, String(Date.now())); } catch (e) { }
        preloader.classList.add('active');           // panels split open (transform)
        // Hero reveals right behind the opening panels (no extra 2.5s wait)
        document.documentElement.classList.add('intro-seen');
        document.body.classList.remove('is-loading');
        document.body.classList.add('loaded');       // hero reveals (same timings)
        if (heroVideo) {
            heroVideo.removeEventListener('play', holdVideo);
            heroVideo.play().catch(() => { });
        }
        setTimeout(() => preloader.remove(), SPLIT_MS + 100);
    };

    const tick = (now) => {
        if (done) return;
        if (!t0) t0 = now;
        const t = (now - t0) / DURATION_MS;
        setProgress(curve(Math.min(t, 1)));
        if (t >= 1) finish();
        else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    // Safety net: a background tab pauses rAF; never keep the site hidden
    setTimeout(finish, DURATION_MS + 1500);
};

// Start preloader IMMEDIATELY without waiting for window load event!
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPreloader);
} else {
    initPreloader();
}

// ===================== SERVICES SECTION BLUR ON "VOIR PLUS" REVEAL =====================
const initServicesBlur = () => {
    const servicesSection = document.querySelector('.services-section');
    const voirPlusWrapper = document.querySelector('.services-voir-plus-wrapper');

    if (!servicesSection || !voirPlusWrapper) return;

    const observer = new IntersectionObserver(
        (entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    servicesSection.classList.add('is-blurred');
                } else {
                    servicesSection.classList.remove('is-blurred');
                }
            });
        },
        {
            root: null,
            threshold: 0.15,
            rootMargin: '0px 0px -10% 0px'
        }
    );

    observer.observe(voirPlusWrapper);
};

const initVoirPlusSplitText = () => {
    const topEl = document.querySelector('.voir-plus-text-top');
    const bottomEl = document.querySelector('.voir-plus-text-bottom');
    if (!topEl || !bottomEl) return;

    const splitLetters = (el, stagger = false) => {
        const text = el.textContent || '';
        el.innerHTML = '';
        // i18n.js rebuilds the letters when the language changes
        el.setAttribute('data-split-text', text.replace(/\s+/g, ' ').trim());
        el.setAttribute('data-split-stagger', stagger ? '35' : '0');
        text.split('').forEach((char, i) => {
            const span = document.createElement('span');
            span.className = 'letter';
            span.textContent = char === ' ' ? '\u00A0' : char;
            if (stagger) {
                span.style.transitionDelay = `${i * 35}ms`;
            }
            el.appendChild(span);
        });
    };

    splitLetters(topEl, false);
    splitLetters(bottomEl, true);
};

const initNavSplitText = () => {
    const navLinks = document.querySelectorAll('.nav-links a[data-nav-text]');
    navLinks.forEach((link) => {
        const text = link.getAttribute('data-nav-text') || '';
        link.innerHTML = `
            <span class="nav-text-wrap" aria-label="${text}">
                <span class="nav-text-top" aria-hidden="true">${text}</span>
                <span class="nav-text-bottom" aria-hidden="true">${text}</span>
            </span>
        `;

        const topEl = link.querySelector('.nav-text-top');
        const bottomEl = link.querySelector('.nav-text-bottom');
        if (!topEl || !bottomEl) return;

        const splitLetters = (el, stagger = false) => {
            const txt = el.textContent || '';
            el.innerHTML = '';
            // i18n.js rebuilds the letters when the language changes
            el.setAttribute('data-split-text', txt.replace(/\s+/g, ' ').trim());
            el.setAttribute('data-split-stagger', stagger ? '30' : '0');
            txt.split('').forEach((char, i) => {
                const span = document.createElement('span');
                span.className = 'letter';
                span.textContent = char === ' ' ? '\u00A0' : char;
                if (stagger) {
                    span.style.transitionDelay = `${i * 30}ms`;
                }
                el.appendChild(span);
            });
        };

        splitLetters(topEl, false);
        splitLetters(bottomEl, true);
    });
};

const initStartBtnSplitText = () => {
    const startBtn = document.getElementById('start-btn');
    if (!startBtn) return;

    const topEl = startBtn.querySelector('.start-text-top');
    const bottomEl = startBtn.querySelector('.start-text-bottom');
    if (!topEl || !bottomEl) return;

    const splitLetters = (el, stagger = false) => {
        const txt = el.textContent || '';
        el.innerHTML = '';
        // i18n.js rebuilds the letters when the language changes
        el.setAttribute('data-split-text', txt.replace(/\s+/g, ' ').trim());
        el.setAttribute('data-split-stagger', stagger ? '30' : '0');
        txt.split('').forEach((char, i) => {
            const span = document.createElement('span');
            span.className = 'letter';
            span.textContent = char === ' ' ? '\u00A0' : char;
            if (stagger) {
                span.style.transitionDelay = `${i * 30}ms`;
            }
            el.appendChild(span);
        });
    };

    splitLetters(topEl, false);
    splitLetters(bottomEl, true);
};

const initStatsSplitText = () => {
    const statNums = document.querySelectorAll('.stat-num');
    if (!statNums.length) return;

    const splitLetters = (el, stagger = false) => {
        const txt = el.textContent || '';
        el.innerHTML = '';
        // i18n.js rebuilds the letters when the language changes
        el.setAttribute('data-split-text', txt.replace(/\s+/g, ' ').trim());
        el.setAttribute('data-split-stagger', stagger ? '40' : '0');
        txt.split('').forEach((char, i) => {
            const span = document.createElement('span');
            span.className = 'letter';
            span.textContent = char === ' ' ? '\u00A0' : char;
            if (stagger) {
                span.style.transitionDelay = `${i * 40}ms`;
            }
            el.appendChild(span);
        });
    };

    statNums.forEach((numEl) => {
        const topEl = numEl.querySelector('.stat-text-top');
        const bottomEl = numEl.querySelector('.stat-text-bottom');
        if (!topEl || !bottomEl) return;

        splitLetters(topEl, false);
        splitLetters(bottomEl, true);
    });

    const introStat = document.querySelector('.intro-stat');
    if (!introStat) return;

    const observer = new IntersectionObserver(
        (entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    introStat.classList.add('is-animated');
                } else {
                    introStat.classList.remove('is-animated');
                }
            });
        },
        {
            root: null,
            threshold: 0.4,
            rootMargin: '0px 0px -10% 0px'
        }
    );

    observer.observe(introStat);
};

window.addEventListener('load', () => {
    initServicesBlur();
    initVoirPlusSplitText();
    initNavSplitText();
    initStartBtnSplitText();
    initStatsSplitText();
});

// Helper to compute absolute document top offset regardless of parent positioning
const getElementDocTop = (el) => {
    let top = 0;
    while (el) {
        top += el.offsetTop;
        el = el.offsetParent;
    }
    return top;
};

// ===================== PERFORMANCE OPTIMIZATION (CACHE METRICS) =====================
const cachedMetrics = {
    windowHeight: 0,
    windowWidth: 0,
    process: { top: 0, height: 0, scrollWidth: 0 },
    image: { top: 0, height: 0 },
    gallery: { top: 0, height: 0, scrollWidth: 0 },
    docHeight: 0
};

const updateCachedMetrics = () => {
    cachedMetrics.windowHeight = window.innerHeight;
    cachedMetrics.windowWidth = window.innerWidth;
    cachedMetrics.docHeight = document.documentElement.scrollHeight;

    const processTrack = document.getElementById('process-track');
    const processContainer = document.getElementById('process-container');
    if (processTrack && processContainer) {
        cachedMetrics.process.top = getElementDocTop(processTrack);
        cachedMetrics.process.height = processTrack.offsetHeight;
        cachedMetrics.process.scrollWidth = processContainer.scrollWidth;
    }

    const imageSection = document.querySelector('.simple-image-section');
    if (imageSection) {
        cachedMetrics.image.top = getElementDocTop(imageSection);
        cachedMetrics.image.height = imageSection.offsetHeight;
    }

    if (gallerySection && galleryTrack) {
        cachedMetrics.gallery.top = getElementDocTop(gallerySection);
        cachedMetrics.gallery.height = gallerySection.offsetHeight;
        cachedMetrics.gallery.scrollWidth = galleryTrack.scrollWidth;
    }
};

let resizeTimer;
window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        updateCachedMetrics();
    }, 150);
});

// Recalculate metrics on full page load and as images load
window.addEventListener('load', () => {
    updateCachedMetrics();
});

document.querySelectorAll('img').forEach(img => {
    if (img.complete) return;
    img.addEventListener('load', () => {
        updateCachedMetrics();
    });
});



// ===================== LOGIC FUNCTIONS =====================

// Logo Transition Logic
const handleLogoTransition = (scrollPos) => {
    const stage1End = 150;
    let stage1Progress = scrollPos / stage1End;
    stage1Progress = Math.max(0, Math.min(1, stage1Progress));

    if (topTitle && navMinimalLogo) {
        const travelDistance = -120 * stage1Progress;
        const scaleValue = 1 - (stage1Progress * 0.7);
        const opacityValueBig = 1 - Math.pow(stage1Progress, 2);

        topTitle.style.transform = `translateY(${travelDistance}px) scale(${scaleValue})`;
        topTitle.style.opacity = opacityValueBig;

        navMinimalLogo.style.opacity = 1;
        navMinimalLogo.style.transform = 'translateY(0)';
    }
};

const burgerMQ = window.matchMedia('(max-width: 991px)');

const _heroEls = { ui: null, uiHidden: null, dot: undefined, lastExp: -1, lastBurger: null };

// Orchestrated Scroll Logic (Hero sequence)
const handleSequencedScroll = (scrollPos) => {
    const vh = cachedMetrics.windowHeight; // Use cached value — avoids forced reflow

    // Fade out UI layer on scroll (cached element, writes only on change)
    const heroUiLayer = _heroEls.ui || (_heroEls.ui = document.getElementById('hero-ui-layer'));
    if (heroUiLayer && (scrollPos > 10) !== _heroEls.uiHidden) {
        _heroEls.uiHidden = scrollPos > 10;
        if (scrollPos > 10) {
            heroUiLayer.style.opacity = '0';
            heroUiLayer.style.pointerEvents = 'none';
        } else {
            heroUiLayer.style.opacity = '1';
            heroUiLayer.style.pointerEvents = 'none';
        }
    }

    // Update custom scrollbar dot position
    if (_heroEls.dot === undefined) _heroEls.dot = document.getElementById('scroll-dot');
    const scrollDot = _heroEls.dot;
    if (scrollDot) {
        const maxScroll = cachedMetrics.docHeight - cachedMetrics.windowHeight;
        const pct = maxScroll > 0 ? Math.min(scrollPos / maxScroll, 1) * 100 : 0;
        scrollDot.style.transform = `translate(-50%, ${pct.toFixed(2)}vh)`; // GPU, no layout (track is 100vh)
    }

    // PHASE 1: Video Expansion
    const expansionStart = 0.1 * vh;
    const expansionEnd = 0.6 * vh;
    let expansionProgress = (scrollPos - expansionStart) / (expansionEnd - expansionStart);
    expansionProgress = Math.max(0, Math.min(1, expansionProgress));

    // Layout-affecting writes only while the expansion actually changes
    // (they used to run on every frame, for the whole page)
    if (videoWrapper && mainHeader && (expansionProgress !== _heroEls.lastExp || burgerMQ.matches !== _heroEls.lastBurger)) {
        _heroEls.lastExp = expansionProgress;
        _heroEls.lastBurger = burgerMQ.matches;
        videoWrapper.style.width = `${90 + (expansionProgress * 10)}vw`;
        videoWrapper.style.height = `calc(100vh - ${1 * (1 - expansionProgress)}cm)`;
        videoWrapper.style.borderRadius = `${40 * (1 - expansionProgress)}px ${40 * (1 - expansionProgress)}px 0 0`;
        // Desktop: header slides away as the video expands.
        // Mobile/tablet (burger menu): header stays put so the burger is always reachable.
        mainHeader.style.transform = burgerMQ.matches ? 'none' : `translateY(-${expansionProgress * 100}%)`;
    }

    // Phase 2: Overflight & Text
    const overflightStart = 0.6 * cachedMetrics.windowHeight;
    const overflightEnd = 1.7 * cachedMetrics.windowHeight;
    const textStart = 0.1 * cachedMetrics.windowHeight;
    const textEnd = 0.6 * cachedMetrics.windowHeight; // 100% complete at image start

    // Architect Text Animation (Optimized with cached spans)
    if (architectTextSpans && architectTextSpans.length > 0) {
        let textProgress = (scrollPos - textStart) / (textEnd - textStart);
        textProgress = Math.max(0, Math.min(1, textProgress));

        architectProgress += (textProgress - architectProgress) * 0.08; // Slightly faster lerp for snappiness

        architectTextSpans.forEach((span, index) => {
            const delay = index * 0.03; // Reduced delay for smoother feel
            const localProgress = Math.max(0, Math.min(1, (architectProgress - delay) * 1.5));
            const yPos = 100 * (1 - localProgress);
            span.style.transform = `translate3d(0, ${yPos}%, 0)`; // translate3d is faster
            span.style.opacity = localProgress;
        });
    }

    if (maskLayer) {
        let overflightProgress = (scrollPos - overflightStart) / (overflightEnd - overflightStart);
        overflightProgress = Math.max(0, Math.min(1, overflightProgress));

        const yOffset = 100 * (1 - overflightProgress);
        maskLayer.style.transform = `translate3d(0, ${yOffset}vh, 0)`;

        if (videoBlur) {
            videoBlur.style.opacity = overflightProgress;
        }

        if (heroVideo) {
            if (overflightProgress > 0 && !heroVideo.paused) {
                heroVideo.pause();
            } else if (overflightProgress === 0 && heroVideo.paused) {
                heroVideo.play().catch(e => { });
            }
            const videoScale = 1 + (overflightProgress * 0.15);
            heroVideo.style.transform = `scale(${videoScale})`;
        }
    }
};

let architectProgress = 0; // For smoothing the text reveal animation

// Horizontal Process Scroll Logic
let lastProcessProgress = -1;
const handleProcessScroll = (scrollPos) => {
    if (!processContainer || cachedMetrics.process.height === 0) return;

    const start = cachedMetrics.process.top;
    const end = start + cachedMetrics.process.height - cachedMetrics.windowHeight;

    let progress = (scrollPos - start) / (end - start);
    progress = Math.max(0, Math.min(1, progress));

    // Skip if progress hasn't changed meaningfully (saves GPU writes)
    if (Math.abs(progress - lastProcessProgress) < 0.0001) return;
    lastProcessProgress = progress;

    const maxTranslate = cachedMetrics.process.scrollWidth - cachedMetrics.windowWidth;

    if (progress > 0 && progress < 1) {
        processContainer.style.transform = `translate3d(-${progress * maxTranslate}px, 0, 0)`;
    } else if (progress >= 1) {
        processContainer.style.transform = `translate3d(-${maxTranslate}px, 0, 0)`;
    } else {
        processContainer.style.transform = `translate3d(0, 0, 0)`;
    }
    // Skew effect removed — writing transform on 6+ elements per frame compounds GPU workload
};

let lastScrollPos = 0;

let imageColorProgress = 0; // For smoothing the final image transition

// Transition Grayscale to Color for final image
// Uses cachedImageSection / cachedImageEl (set once at load) — no DOM query per frame
const handleImageGrayscale = (scrollPos) => {
    if (!cachedImageSection || !cachedImageEl || cachedMetrics.image.height === 0) return;

    // Start effect when the section starts sticking
    const start = cachedMetrics.image.top;
    const end = start + cachedMetrics.image.height - cachedMetrics.windowHeight;

    let targetProgress = (scrollPos - start) / (end - start);
    targetProgress = Math.max(0, Math.min(1, targetProgress));

    // Internal smoothing for the image specifically
    imageColorProgress += (targetProgress - imageColorProgress) * 0.15;

    cachedImageEl.style.filter = `grayscale(${1 - imageColorProgress})`;

    // Internal Parallax to reveal the bottom
    const translateMove = imageColorProgress * 40;
    cachedImageEl.style.transform = `translate3d(0, -${translateMove}%, 0)`;
};
// Horizontal Gallery Scroll Logic
const galleryHud = { fill: null, current: null, total: 1, lastP: -1, lastIdx: -1 };
const handleGalleryScroll = (scrollPos) => {
    if (!gallerySection || !galleryTrack || cachedMetrics.gallery.height === 0) return;

    const start = cachedMetrics.gallery.top;
    const end = start + cachedMetrics.gallery.height - cachedMetrics.windowHeight;

    let progress = (scrollPos - start) / (end - start);
    progress = Math.max(0, Math.min(1, progress));

    const maxTranslate = cachedMetrics.gallery.scrollWidth - cachedMetrics.windowWidth;

    if (progress > 0 && progress < 1) {
        galleryTrack.style.transform = `translate3d(-${progress * maxTranslate}px, 0, 0)`;
    } else if (progress >= 1) {
        galleryTrack.style.transform = `translate3d(-${maxTranslate}px, 0, 0)`;
    } else {
        galleryTrack.style.transform = `translate3d(0, 0, 0)`;
    }

    // HUD progress bar + "01 / 06" counter (writes only when values change)
    if (!galleryHud.fill) {
        galleryHud.fill = document.getElementById('mgh-bar-fill');
        galleryHud.current = document.getElementById('mgh-current');
        galleryHud.total = galleryTrack.querySelectorAll('.gallery-item').length || 1;
    }
    if (galleryHud.fill) {
        const p = Math.round(progress * 1000) / 1000;
        if (p !== galleryHud.lastP) {
            galleryHud.lastP = p;
            galleryHud.fill.style.transform = `scaleX(${p})`;
        }
        const idx = Math.min(galleryHud.total, Math.floor(progress * galleryHud.total) + 1);
        if (idx !== galleryHud.lastIdx && galleryHud.current) {
            galleryHud.lastIdx = idx;
            galleryHud.current.textContent = String(idx).padStart(2, '0');
        }
    }

    if (marbreHeader) {
        if (progress <= 0) {
            marbreHeader.classList.add('is-visible');
        } else {
            marbreHeader.classList.remove('is-visible');
        }
    }
};

// ===================== FAQ LOGIC (Accordion + Pagination) =====================
const initFaq = () => {
    const faqGrid = document.getElementById('faq-grid');
    const faqPages = document.querySelectorAll('.faq-page');
    const faqDots = document.querySelectorAll('.faq-dot');
    const prevBtn = document.getElementById('faq-prev');
    const nextBtn = document.getElementById('faq-next');

    if (!faqGrid || !faqPages.length) return;

    let currentPage = 1;
    const totalPages = faqPages.length;

    // Accordion Logic (Global)
    const faqItems = document.querySelectorAll('.faq-item');
    // Links inside a closed answer must not be reachable with Tab
    const syncFaqLinks = () => faqItems.forEach(i => {
        i.querySelectorAll('.faq-answer a').forEach(a => { a.tabIndex = i.classList.contains('active') ? 0 : -1; });
    });
    faqItems.forEach(item => {
        const question = item.querySelector('.faq-question');
        question.setAttribute('role', 'button');
        question.tabIndex = 0;
        const toggle = () => {
            const isActive = item.classList.contains('active');
            faqItems.forEach(i => { i.classList.remove('active'); i.querySelector('.faq-question')?.setAttribute('aria-expanded', 'false'); });
            if (!isActive) {
                item.classList.add('active');
                question.setAttribute('aria-expanded', 'true');
            }
            syncFaqLinks();
        };
        question.setAttribute('aria-expanded', 'false');
        question.addEventListener('click', toggle);
        question.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
        });
    });
    syncFaqLinks();

    // Pagination Function
    const goToPage = (pageNumber) => {
        if (pageNumber < 1 || pageNumber > totalPages) return;

        currentPage = pageNumber;

        // Update Pages
        faqPages.forEach(page => {
            page.classList.remove('active');
            if (parseInt(page.dataset.page) === currentPage) {
                page.classList.add('active');
            }
        });

        // Update Dots
        faqDots.forEach(dot => {
            dot.classList.remove('active');
            if (parseInt(dot.dataset.page) === currentPage) {
                dot.classList.add('active');
            }
        });

        // Update Buttons
        if (prevBtn) prevBtn.disabled = currentPage === 1;
        if (nextBtn) nextBtn.disabled = currentPage === totalPages;
    };

    // Event Listeners
    if (prevBtn) prevBtn.addEventListener('click', () => goToPage(currentPage - 1));
    if (nextBtn) nextBtn.addEventListener('click', () => goToPage(currentPage + 1));

    faqDots.forEach(dot => {
        dot.addEventListener('click', () => goToPage(parseInt(dot.dataset.page)));
    });
};

// ===================== MODAL LOGIC =====================
const initModals = () => {
    const modal = document.getElementById('legal-modal');
    const openLegal = document.getElementById('open-legal');
    const openPrivacy = document.getElementById('open-privacy');
    const closeBtn = document.querySelector('.modal-close');
    const overlay = document.querySelector('.modal-overlay');
    const contentLegal = document.getElementById('modal-content-legal');
    const contentPrivacy = document.getElementById('modal-content-privacy');

    if (!modal) return;

    const openModal = (type) => {
        if (type === 'legal') {
            contentLegal.style.display = 'block';
            contentPrivacy.style.display = 'none';
        } else {
            contentLegal.style.display = 'none';
            contentPrivacy.style.display = 'block';
        }
        modal.classList.add('active');
        document.body.style.overflow = 'hidden'; // Block scroll
    };

    const closeModal = () => {
        modal.classList.remove('active');
        document.body.style.overflow = ''; // Restore scroll
    };

    if (openLegal) openLegal.addEventListener('click', () => openModal('legal'));
    if (openPrivacy) openPrivacy.addEventListener('click', () => openModal('privacy'));
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    if (overlay) overlay.addEventListener('click', closeModal);

    // Escape key to close
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeModal();
    });
};

// Update load event to include modals and hover background
window.addEventListener('load', () => {
    initModals();
});

// ===================== HOMEPAGE MARBLE HOVER BACKGROUND MOTION =====================
// NOTE: hover background effect on marble cards is intentionally disabled on home page
// Homepage "Nos Marbres": hovering a marble shows it full-bleed in the background
// (reduced opacity, cross-faded between two layers) and fills the info HUD.
const initMarbleHoverBackground = () => {
    const track = document.getElementById('gallery-track');
    const bgA = document.getElementById('gallery-hover-bg');
    if (!track || !bgA || !window.productData) return;

    // Header / HUD counts
    const countEl = document.getElementById('marbre-count');
    if (countEl) countEl.textContent = window.productData.length;
    const totalEl = document.getElementById('mgh-total');
    if (totalEl) totalEl.textContent = String(track.querySelectorAll('.gallery-item').length).padStart(2, '0');

    const hud = {
        tag: document.getElementById('mgh-tag'),
        name: document.getElementById('mgh-name'),
        origin: document.getElementById('mgh-origin')
    };
    const hudDefault = {
        tag: hud.tag ? hud.tag.textContent : '',
        name: hud.name ? hud.name.textContent : '',
        origin: hud.origin ? hud.origin.textContent : ''
    };
    const setHud = (d) => {
        if (hud.tag) hud.tag.textContent = d.tag;
        if (hud.name) hud.name.textContent = d.name;
        if (hud.origin) hud.origin.textContent = d.origin;
    };

    // Only real pointer devices get the hover background (mobile untouched)
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

    const bgB = bgA.cloneNode(false);
    bgB.removeAttribute('id');
    bgA.parentNode.insertBefore(bgB, bgA.nextSibling);
    const layers = [bgA, bgB];
    let front = 0;
    let currentId = null;
    let hideTimer = null;

    const show = (product) => {
        clearTimeout(hideTimer);
        if (currentId === product.id) return;
        currentId = product.id;
        const next = layers[1 - front];
        const prev = layers[front];
        next.style.backgroundImage = `url("${encodeURI(product.image_path)}")`;
        next.classList.add('active');
        prev.classList.remove('active');
        front = 1 - front;
        setHud({
            tag: product.tag || product.category || '',
            name: product.name || '',
            origin: product.origin || ''
        });
    };

    const hide = () => {
        hideTimer = setTimeout(() => {
            currentId = null;
            layers.forEach(l => l.classList.remove('active'));
            setHud(hudDefault);
        }, 120);
    };

    track.addEventListener('mouseover', (e) => {
        const item = e.target.closest('.gallery-item');
        if (!item || !track.contains(item)) return;
        const product = window.productData.find(p => String(p.id) === item.dataset.id);
        if (product) show(product);
    });

    track.addEventListener('mouseout', (e) => {
        const from = e.target.closest('.gallery-item');
        const to = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.gallery-item') : null;
        if (from && from !== to) hide();
    });
};

// ===================== FLIP "GHOST" (image grows from its card to the full view) =====================
// One fixed layer (the ghost) is placed ONCE at the final (big) size and crops with
// overflow:hidden. The trip animates ONLY transform (outer non-uniform scale + inner
// counter-scale), so it runs on the compositor and keeps gliding even while the main
// thread is busy building the view / decoding photos (clip-path could not: it froze
// for 150-200 ms frames). The curve is sampled into keyframes so the inner photo is
// never stretched: at every step it is exactly "object-fit: cover" of the box.
const FLIP_EASE = 'cubic-bezier(.22, 1, .36, 1)';   // decisive landing, no long crawl
const flipReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const flipMakeGhost = (parent) => {
    const ghost = document.createElement('div');
    ghost.className = 'flip-ghost';
    ghost.innerHTML = '<div class="flip-ghost-image"></div>';
    parent.appendChild(ghost);
    return { ghost, image: ghost.firstChild };
};

// cubic-bezier(x1, y1, x2, y2) → function t → eased progress
const flipBezier = (css) => {
    const m = /cubic-bezier\(([^)]+)\)/.exec(css || '');
    const [x1, y1, x2, y2] = m ? m[1].split(',').map(Number) : [0.16, 1, 0.3, 1];
    const bz = (a, b, t) => 3 * a * (1 - t) * (1 - t) * t + 3 * b * (1 - t) * t * t + t * t * t;
    return (x) => {
        if (x <= 0) return 0;
        if (x >= 1) return 1;
        let lo = 0, hi = 1, t = x;
        for (let i = 0; i < 24; i++) { t = (lo + hi) / 2; if (bz(x1, x2, t) < x) lo = t; else hi = t; }
        return bz(y1, y2, t);
    };
};

// big / small: rects. natW / natH: natural photo size (0 = unknown → plain cover).
const flipPlace = (g, url, big, small, smallRadius, bigRadius, natW, natH) => {
    const { ghost, image } = g;
    image.style.backgroundImage = `url("${String(url).replace(/"/g, '%22')}")`;
    Object.assign(ghost.style, { left: `${big.left}px`, top: `${big.top}px`, width: `${big.width}px`, height: `${big.height}px`, borderRadius: '0px' });
    let bigCover = 0;
    if (natW && natH) {
        bigCover = Math.max(big.width / natW, big.height / natH);
        const w = natW * bigCover, h = natH * bigCover;
        Object.assign(image.style, { left: `${(big.width - w) / 2}px`, top: `${(big.height - h) / 2}px`, width: `${w}px`, height: `${h}px`, right: 'auto', bottom: 'auto', backgroundSize: '100% 100%' });
    } else {
        Object.assign(image.style, { left: '0px', top: '0px', width: '100%', height: '100%', backgroundSize: 'cover' });
    }
    return { big, small, natW, natH, bigCover, imageSmall: {}, imageBig: {} };
};

// Ghost + photo transforms at progress p (0 = on the card, 1 = in the view)
const flipFrameAt = (f, p) => {
    const { big, small, natW, natH, bigCover } = f;
    const W = small.width + (big.width - small.width) * p;
    const H = small.height + (big.height - small.height) * p;
    const cx = (small.left + small.width / 2) + ((big.left + big.width / 2) - (small.left + small.width / 2)) * p;
    const cy = (small.top + small.height / 2) + ((big.top + big.height / 2) - (small.top + small.height / 2)) * p;
    const sx = W / big.width, sy = H / big.height;
    const dx = cx - (big.left + big.width / 2), dy = cy - (big.top + big.height / 2);
    const k = bigCover ? Math.max(W / natW, H / natH) / bigCover : Math.max(sx, sy);
    return {
        ghost: { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
        image: { transform: `scale(${k / sx}, ${k / sy})` },
    };
};

// Runs the trip; resolves when the ghost has arrived. dir: 'in' (card → view) or 'out'.
const flipRun = (g, f, dir, duration, easing = FLIP_EASE) => {
    const ease = flipBezier(easing);
    const steps = 24;
    const a = [], b = [];
    for (let i = 0; i <= steps; i++) {
        const e = ease(i / steps);
        const fr = flipFrameAt(f, dir === 'in' ? e : 1 - e);
        a.push(fr.ghost);
        b.push(fr.image);
    }
    g.image.style.filter = f.imageBig.filter || '';
    const timing = { duration, easing: 'linear', fill: 'both' };
    g.image.animate(b, timing);
    return g.ghost.animate(a, timing).finished.catch(() => { });
};

const flipReset = (g) => {
    g.ghost.getAnimations().concat(g.image.getAnimations()).forEach(a => a.cancel());
};

// ===================== PHONE / BROWSER "BACK" CLOSES THE OPEN VIEW =====================
// Each full-screen view (project, lightbox, marble sheet, marble full screen) pushes
// one history entry when it opens. The Back button pops it and closes the view on top
// instead of leaving the page. Closing a view with its own button / Esc / swipe
// removes its entry again (history.go), so the history never piles up.
const viewHistory = (() => {
    const stack = [];
    let ignorePops = 0;
    let pendingBack = 0;
    window.addEventListener('popstate', () => {
        if (ignorePops > 0) { ignorePops--; return; }
        const top = stack.pop();
        if (top) top.close();
    });
    return {
        open(name, close) {
            if (stack.length && stack[stack.length - 1].name === name) return;
            stack.push({ name, close });
            try { history.pushState({ ...(history.state || {}), artechView: name, artechDepth: stack.length }, ''); } catch (e) { }
        },
        // Navigation is about to happen (menu link): drop the view without going back
        forget(name) {
            for (let k = stack.length - 1; k >= 0; k--) if (stack[k].name === name) { stack.splice(k); return; }
        },
        // The view closed by itself: drop its entry (and any entry above it)
        release(name) {
            let i = -1;
            for (let k = stack.length - 1; k >= 0; k--) if (stack[k].name === name) { i = k; break; }
            if (i < 0) return;
            const n = stack.length - i;
            stack.splice(i);
            pendingBack += n;
            if (pendingBack === n) {
                queueMicrotask(() => {
                    const k = pendingBack;
                    pendingBack = 0;
                    if (k) { ignorePops++; history.go(-k); }
                });
            }
        },
    };
})();

// Same crop as object-fit: contain inside a padded box (img with max-width/height:100%)
const flipContainRect = (box, natW, natH) => {
    const r = box.getBoundingClientRect();
    const cs = getComputedStyle(box);
    const pl = parseFloat(cs.paddingLeft) || 0, pr = parseFloat(cs.paddingRight) || 0;
    const pt = parseFloat(cs.paddingTop) || 0, pb = parseFloat(cs.paddingBottom) || 0;
    const cw = r.width - pl - pr, ch = r.height - pt - pb;
    const k = Math.min(1, cw / natW, ch / natH);
    const w = natW * k, h = natH * k;
    return { left: r.left + pl + (cw - w) / 2, top: r.top + pt + (ch - h) / 2, width: w, height: h };
};

// Light WebP version of a project gallery photo (make_project_thumbs.py).
// The lightbox keeps the full-size original.
window.projectThumb = (path) => (!path || /^https?:/.test(path)) ? path
    : 'assets/projet-thumbs/' + path.replace(/^assets\//, '').replace(/\.[^./]+$/, '') + '.webp';

// ===================== PROJECT MODAL LOGIC =====================
// Click: the dark backdrop starts fading in and the photo is lifted RIGHT AWAY
// (compositor animations); the heavy view (≈60 cards) is built on the next frame,
// so the click never "freezes" before anything moves.
window.openProjectModal = (id) => {
    const data = window.projectData && window.projectData[id] ? window.projectData[id] : null;
    if (!data) {
        console.error('Project not found:', id);
        return;
    }

    if (data.available === false) {
        showPremiumPopup(data.name);
        return;
    }
    if (pmFlip.busy) return;

    const source = pmFlipMeasure(id);
    if (source && pmFlipPrime(source)) {
        requestAnimationFrame(() => setTimeout(() => openProjectModalNow(id, source), 0));
    } else {
        openProjectModalNow(id, null);
    }
    viewHistory.open('project', () => closeProjectModal());
};

const openProjectModalNow = (id, pmFlipSource) => {
    const data = window.projectData[id];

    const row = document.getElementById('modal-media-row');
    const nameEl = document.getElementById('modal-project-name');
    const descEl = document.getElementById('modal-project-desc');
    const subtitleEl = document.getElementById('modal-project-subtitle');
    const detailsEl = document.getElementById('modal-project-details-text');
    const numberEl = document.getElementById('modal-project-number');
    const categoryEl = document.getElementById('modal-project-category');

    // Resolve asset paths relative to the current page location.
    // When the modal is opened from a subfolder page like projet/index.html,
    // data.js paths like assets/... need to be prefixed with ../ to reach the site root.
    const path = window.location.pathname;
    const isInProjectSubfolder = /\/projet\/|\/services\/|\/marbres\/|\/contact\//.test(path);
    const assetPrefix = isInProjectSubfolder ? '../' : '';

    const cardList = data.gallery.map((item, index) => {
        const src = item.file_path.startsWith('http') ? item.file_path : assetPrefix + item.file_path;
        const fallback = assetPrefix + 'projet/1.jpg';
        if (item.type === 'video') {
            // Videos load lazily (defer src until scrolled into view)
            return `<div class="pm-media-card" onclick="openProjectLightbox(${id}, ${index})"><video data-src="${src}" muted autoplay loop playsinline preload="none"></video></div>`;
        }
        // Light WebP thumbnail in the row (full image only in the lightbox);
        // the first visible cards load at once, the rest lazily as the row scrolls.
        const thumb = item.file_path.startsWith('http') ? src : assetPrefix + window.projectThumb(item.file_path);
        const eager = index < 3;
        return `<div class="pm-media-card" onclick="openProjectLightbox(${id}, ${index})"><img src="${thumb}" data-full="${src}" alt="Média Projet ARTECH MARBRERIE AFRIQUE" ${eager ? (index === 0 ? 'fetchpriority="high"' : '') : 'loading="lazy"'} decoding="async" onerror="if(this.src.indexOf('projet-thumbs')>-1){this.src=this.dataset.full}else{this.onerror=null;this.src='${fallback}'}"></div>`;
    });
    const cardsHtml = cardList.join('');
    // Only the cards visible on screen are built at the click, so the main
    // thread stays free and the opening animation starts on the very next
    // frame. The rest of the gallery and the endless-loop clones are added once
    // the opening is over (finishBuild below).
    const FIRST_CARDS = 6;
    const deferRest = cardList.length > FIRST_CARDS;
    const buildToken = String(Date.now()) + Math.random();
    row.dataset.buildToken = buildToken;
    row.innerHTML = deferRest ? cardList.slice(0, FIRST_CARDS).join('') : cardsHtml;

    nameEl.textContent = data.name || 'Projet sans nom';
    descEl.textContent = data.desc;
    subtitleEl.textContent = (data.subtitle && data.subtitle !== data.name) ? data.subtitle : '';
    // The long "En savoir plus" text is folded away at first; laying it out the
    // first time costs a few hundred ms on phones, so it is filled once the
    // opening animation is over (afterLanding below).
    detailsEl.innerHTML = '';

    const totalProjects = Object.keys(window.projectData || {}).length;
    const currentIndex = String(id).padStart(2, '0');
    const totalIndex = String(totalProjects).padStart(2, '0');
    numberEl.textContent = `${currentIndex} / ${totalIndex}`;
    categoryEl.textContent = data.category || '';

    const projectModalEl = document.getElementById('project-modal');
    // Flip: the view is see-through from its very first frame (no default fade)
    if (pmFlipSource) projectModalEl.classList.add('pm-flip-opening', 'pm-flip-entering');
    projectModalEl.classList.add('active');
    projectModalEl.scrollTop = 0;
    document.body.style.overflow = 'hidden';

    initModalSlider(row);
    // Always start on image 1, and loop endlessly (end -> start -> end...)
    if (deferRest) {
        row.dataset.loopWidth = '';
        row.style.scrollSnapType = 'none';
        row.scrollLeft = 0;
        requestAnimationFrame(() => { row.style.scrollSnapType = ''; });
    } else {
        setupModalInfiniteLoop(row, cardsHtml);
    }
    const finishBuild = () => {
        if (row.dataset.buildToken !== buildToken || !projectModalEl.classList.contains('active')) return;
        const keep = row.scrollLeft;
        row.insertAdjacentHTML('beforeend', cardList.slice(FIRST_CARDS).join(''));
        setupModalInfiniteLoop(row, cardsHtml);
        if (keep > 0.5) {
            row.style.scrollSnapType = 'none';
            row.scrollLeft += keep;
            requestAnimationFrame(() => { row.style.scrollSnapType = ''; });
        }
        startVideos();
    };
    const afterLanding = () => {
        if (row.dataset.buildToken !== buildToken || !projectModalEl.classList.contains('active')) return;
        if (deferRest) finishBuild();
        // Separate task: the long folded text never adds to the gallery build
        setTimeout(() => {
            if (row.dataset.buildToken === buildToken && projectModalEl.classList.contains('active')) detailsEl.innerHTML = data.details || '';
        }, 120);
    };
    if (pmFlipSource) pmFlipOpen(pmFlipSource, projectModalEl, row, afterLanding);
    else setTimeout(afterLanding, 450); // after the view's own 0.4s fade-in

    const arrowLeft = row.parentElement.querySelector('.pm-arrow-left');
    const arrowRight = row.parentElement.querySelector('.pm-arrow-right');

    const scrollByCard = (direction) => {
        const card = row.querySelector('.pm-media-card');
        const cardWidth = card ? card.getBoundingClientRect().width + 16 : 400;
        row.scrollBy({ left: cardWidth * direction, behavior: 'smooth' });
    };

    if (arrowLeft) {
        arrowLeft.onclick = (e) => { e.stopPropagation(); scrollByCard(-1); };
    }
    if (arrowRight) {
        arrowRight.onclick = (e) => { e.stopPropagation(); scrollByCard(1); };
    }

    // Lazy-load videos as user scrolls the row (after the opening trip, so the
    // video download / decode never competes with the photo animation)
    const startVideos = () => {
    if ('IntersectionObserver' in window) {
        const videoObserver = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    const video = entry.target.querySelector('video[data-src]');
                    if (video && video.dataset.src) {
                        video.src = video.dataset.src;
                        video.removeAttribute('data-src');
                    }
                    videoObserver.unobserve(entry.target);
                }
            });
        }, { root: row, rootMargin: '300px', threshold: 0 });

        row.querySelectorAll('.pm-media-card:has(video[data-src])').forEach(card => {
            videoObserver.observe(card);
        });
    } else {
        row.querySelectorAll('video[data-src]').forEach(video => {
            video.src = video.dataset.src;
            video.removeAttribute('data-src');
        });
    }
    };
    if (deferRest) return; // started by finishBuild, once the whole gallery exists
    if (pmFlip.busy) setTimeout(startVideos, 800); else startVideos();
};


// ===================== PROJECT VIEW PRE-WARM =====================
// The very first opening of the project view paid a one-time cost on phones
// (first layout of its fonts and texts: up to ~150 ms of frozen photo). Once the
// page is idle after loading, the view is filled and laid out once, invisibly,
// then emptied again: the first real click is then as fluid as the next ones.
(function prewarmProjectModal() {
    const modal = document.getElementById('project-modal');
    if (!modal) return;
    const run = () => {
        if (modal.classList.contains('active') || !window.projectData) return;
        const key = Object.keys(window.projectData)[0];
        const data = key && window.projectData[key];
        if (!data) return;
        const row = document.getElementById('modal-media-row');
        const ids = ['modal-project-name', 'modal-project-desc', 'modal-project-subtitle', 'modal-project-details-text', 'modal-project-number', 'modal-project-category'];
        const els = ids.map(i => document.getElementById(i));
        if (!row || els.some(e => !e)) return;
        modal.classList.add('pm-prewarm');
        row.innerHTML = (data.gallery || []).slice(0, 6).map(() => '<div class="pm-media-card"><img alt=""></div>').join('');
        els[0].textContent = data.name || '';
        els[1].textContent = data.desc || '';
        els[2].textContent = data.subtitle || '';
        els[3].innerHTML = data.details || '';
        els[4].textContent = '01 / 01';
        els[5].textContent = data.category || '';
        modal.classList.add('active');
        void modal.offsetHeight;
        modal.getBoundingClientRect();
        modal.classList.remove('active');
        row.innerHTML = '';
        els.forEach(e => { e.textContent = ''; });
        void modal.offsetHeight;
        modal.classList.remove('pm-prewarm');
    };
    const schedule = () => {
        if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 2500 });
        else setTimeout(run, 1200);
    };
    if (document.readyState === 'complete') schedule();
    else window.addEventListener('load', schedule, { once: true });
})();

// ===================== PROJECT PAGE: IMMERSIVE OPEN / CLOSE (FLIP ghost) =====================
// Projects page only: the card photo grows into the first photo of the project
// view, the rest of the view rises in cascade; on close, the photo shown flies
// back onto its card (the page is first brought, instantly, to show the card).
const pmFlip = { busy: false, id: null };

function pmFlipEnabled() {
    return /\/projet\//.test(window.location.pathname) && !flipReduced();
}

function pmFlipSourceEl(id) {
    const row = document.querySelector(`.zigzag-row[onclick="openProjectModal(${id})"]`);
    const box = row && row.querySelector('.zigzag-image');
    const img = box && box.querySelector('img');
    return box && img ? { box, img } : null;
}

function pmFlipMeasure(id) {
    pmFlip.id = id;
    if (!pmFlipEnabled() || pmFlip.busy) return null;
    const src = pmFlipSourceEl(id);
    if (!src || !src.img.naturalWidth) return null;
    const rect = src.box.getBoundingClientRect();
    if (rect.width < 2 || rect.bottom < 0 || rect.top > window.innerHeight) return null;
    return { ...src, rect, filter: getComputedStyle(src.img).filter };
}

// First media card fully in view inside the modal row (images only)
function pmFlipTargetCard(row) {
    const rr = row.getBoundingClientRect();
    let best = null, bestLeft = Infinity;
    row.querySelectorAll('.pm-media-card').forEach(c => {
        const r = c.getBoundingClientRect();
        if (r.right <= rr.left + 4 || r.left >= rr.right - 4) return;
        if (r.left >= rr.left - 4 && r.left < bestLeft) { best = c; bestLeft = r.left; }
    });
    return best && best.querySelector('img') ? best : null;
}

function pmFlipBackdrop() {
    let el = document.getElementById('pm-flip-backdrop');
    if (!el) {
        el = document.createElement('div');
        el.id = 'pm-flip-backdrop';
        document.body.appendChild(el);
    }
    return el;
}

function pmFlipGhost() {
    if (!pmFlip.ghost) {
        const layer = document.createElement('div');
        layer.id = 'pm-flip-layer';
        document.body.appendChild(layer);
        pmFlip.ghost = flipMakeGhost(layer);
    }
    return pmFlip.ghost;
}

// Click-time: the ghost sits exactly on the card. The backdrop does NOT start
// here: it fades in together with the photo's trip (pmFlipOpen), same clock.
function pmFlipPrime(source) {
    pmFlip.busy = true;
    pmFlip.phase = 'opening';
    pmFlip.pendingClose = false;
    const g = pmFlipGhost();
    flipReset(g);
    g.ghost.style.opacity = '';
    flipPlace(g, source.img.currentSrc || source.img.src, source.rect, source.rect, 0, 0, source.img.naturalWidth, source.img.naturalHeight);
    g.image.style.filter = source.filter;
    document.documentElement.classList.add('pm-flip-run');
    source.img.style.visibility = 'hidden';
    const backdrop = pmFlipBackdrop();
    backdrop.getAnimations().forEach(a => a.cancel());
    pmFlip.bd = null;
    return true;
}

function pmFlipUnprime(source, modal) {
    if (pmFlip.bd) pmFlip.bd.cancel();
    pmFlip.bd = null;
    document.documentElement.classList.remove('pm-flip-run');
    modal.classList.remove('pm-flip-opening', 'pm-flip-entering');
    source.img.style.visibility = '';
    pmFlip.busy = false;
    pmFlip.phase = null;
}

// Opening trip: smooth at both ends (gentle start, long soft landing), and the
// backdrop darkens on the same clock as the photo grows.
const PM_OPEN_MS = 680;
const PM_OPEN_EASE = 'cubic-bezier(.45, 0, .15, 1)';

function pmFlipOpen(source, modal, row, onLanded) {
    const landed = () => { if (onLanded) setTimeout(onLanded, 0); };
    const card = pmFlipTargetCard(row);
    if (!card) { pmFlipUnprime(source, modal); landed(); return; }
    const cardImg = card.querySelector('img');
    pmFlip.busy = true;
    pmFlip.phase = 'opening';
    modal.classList.add('pm-flip-opening', 'pm-flip-entering');
    card.classList.add('is-flip-target', 'flip-landed');
    // Put the row exactly on its snap point NOW: otherwise scroll-snap re-aligns it
    // a few frames later and the photo jumps when the ghost hands over.
    const rr = row.getBoundingClientRect();
    const snapPad = parseFloat(getComputedStyle(row).scrollPaddingLeft) || 0;
    const delta = card.getBoundingClientRect().left - (rr.left + snapPad);
    if (Math.abs(delta) > 0.5) {
        row.style.scrollSnapType = 'none';
        row.scrollLeft += delta;
        requestAnimationFrame(() => requestAnimationFrame(() => { row.style.scrollSnapType = ''; }));
    }
    const big = card.getBoundingClientRect();
    const g = pmFlipGhost();
    const f = flipPlace(g, source.img.currentSrc || source.img.src, big, source.rect, 0, 0, source.img.naturalWidth, source.img.naturalHeight);
    f.imageSmall.filter = source.filter;
    f.imageBig.filter = getComputedStyle(cardImg).filter;
    source.img.style.visibility = 'hidden';
    document.documentElement.classList.add('pm-flip-run');
    // Only the cards actually on screen take part in the cascade (not the ~60 loop clones)
    const rowBox = row.getBoundingClientRect();
    row.querySelectorAll('.pm-media-card').forEach(c => {
        if (c === card) return;
        const r = c.getBoundingClientRect();
        if (r.right > rowBox.left && r.left < rowBox.right) c.classList.add('flip-rise');
    });
    const bdEl = pmFlipBackdrop();
    bdEl.getAnimations().forEach(a => a.cancel());
    const bd = bdEl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: Math.round(PM_OPEN_MS * 0.85), easing: PM_OPEN_EASE, fill: 'both' });
    pmFlip.bd = bd;
    flipRun(g, f, 'in', PM_OPEN_MS, PM_OPEN_EASE).then(() => {
        // Hand-over: the real photo appears UNDER the ghost, then the ghost fades away.
        // The backdrop stays until its fade is complete, so the black never "pops".
        modal.classList.remove('pm-flip-opening');
        card.classList.remove('is-flip-target');
        source.img.style.visibility = '';
        bd.finished.then(() => bd.cancel()).catch(() => { });
        pmFlip.bd = null;
        return g.ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: 'linear', fill: 'forwards' }).finished;
    }).catch(() => { }).then(() => {
        document.documentElement.classList.remove('pm-flip-run');
        flipReset(g);
        g.ghost.getAnimations().forEach(a => a.cancel());
        pmFlip.busy = false;
        pmFlip.phase = null;
        if (pmFlip.pendingClose) { pmFlip.pendingClose = false; closeProjectModal(); return; }
        // The rest of the gallery is built now that nothing is moving
        landed();
    });
    setTimeout(() => modal.classList.remove('pm-flip-entering'), 1450);
}

// Returns true when the animated close took over
function pmFlipClose() {
    const modal = document.getElementById('project-modal');
    const row = document.getElementById('modal-media-row');
    if (!modal || !row || !modal.classList.contains('active')) return false;
    if (pmFlip.busy) {                                  // still travelling
        if (pmFlip.phase === 'opening') pmFlip.pendingClose = true;
        return true;
    }
    if (!pmFlipEnabled() || modal.classList.contains('read-more-active')) return false;
    const src = pmFlipSourceEl(pmFlip.id);
    const card = pmFlipTargetCard(row);
    if (!src || !card) return false;
    const cardImg = card.querySelector('img');
    const big = card.getBoundingClientRect();
    if (!cardImg.naturalWidth || big.bottom < 0 || big.top > window.innerHeight) return false;

    // Bring the project card on screen at once, while the dark view still hides the page
    const nav = document.querySelector('.navbar');
    const topOffset = nav ? Math.max(0, nav.getBoundingClientRect().bottom) : 0;
    const margin = 16;
    let r = src.box.getBoundingClientRect();
    const room = window.innerHeight - topOffset - margin * 2;
    let shift = 0;
    if (r.height > room || r.top < topOffset + margin) shift = r.top - topOffset - margin;
    else if (r.bottom > window.innerHeight - margin) shift = r.bottom - window.innerHeight + margin;
    if (shift) window.scrollTo({ top: window.scrollY + shift, behavior: 'instant' });
    const small = src.box.getBoundingClientRect();     // measured AFTER placing

    pmFlip.busy = true;
    pmFlip.phase = 'closing';
    modal.querySelectorAll('video').forEach(v => v.pause());
    const g = pmFlipGhost();
    const f = flipPlace(g, cardImg.currentSrc || cardImg.src, big, small, 0, 0, cardImg.naturalWidth, cardImg.naturalHeight);
    f.imageBig.filter = getComputedStyle(cardImg).filter;
    f.imageSmall.filter = getComputedStyle(src.img).filter;
    src.img.style.visibility = 'hidden';
    card.classList.add('is-flip-target');
    // Only the cards on screen fade out (not the ~60 off-screen loop clones)
    const rowBox = row.getBoundingClientRect();
    row.querySelectorAll('.pm-media-card').forEach(c => {
        if (c === card) return;
        const rc = c.getBoundingClientRect();
        if (rc.right > rowBox.left && rc.left < rowBox.right) c.classList.add('flip-out');
    });
    modal.classList.remove('pm-flip-entering');
    modal.classList.add('pm-flip-closing');
    document.documentElement.classList.add('pm-flip-run');
    const backdrop = pmFlipBackdrop();
    backdrop.getAnimations().forEach(a => a.cancel());
    backdrop.style.opacity = '1';

    requestAnimationFrame(() => {
        backdrop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 440, delay: 180, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'both' });
        flipRun(g, f, 'out', 620, PM_OPEN_EASE).then(() => {
            src.img.style.visibility = '';
            return g.ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'forwards' }).finished;
        }).catch(() => { }).then(() => {
            modal.classList.add('pm-flip-instant');
            closeProjectModalNow();
            modal.classList.remove('pm-flip-closing');
            card.classList.remove('is-flip-target');
            row.querySelectorAll('.pm-media-card.flip-out').forEach(c => c.classList.remove('flip-out'));
            void modal.offsetWidth;
            modal.classList.remove('pm-flip-instant');
            flipReset(g);
            g.ghost.getAnimations().forEach(a => a.cancel());
            backdrop.getAnimations().forEach(a => a.cancel());
            backdrop.style.opacity = '';
            document.documentElement.classList.remove('pm-flip-run');
            pmFlip.busy = false;
            pmFlip.phase = null;
            const focusRow = src.box.closest('.zigzag-row');
            if (focusRow && focusRow.focus) focusRow.focus({ preventScroll: true });
        });
    });
    return true;
}

const closeProjectModal = () => {
    viewHistory.release('project');
    if (pmFlipClose()) return;
    closeProjectModalNow();
};

function closeProjectModalNow() {
    const modal = document.getElementById('project-modal');
    modal.classList.remove('active');
    document.body.style.overflow = '';
    document.querySelectorAll('#project-modal video').forEach(v => v.pause());
    closeLightbox();
}

let currentProjectLightboxGallery = [];
let currentProjectLightboxIndex = 0;

window.openProjectLightbox = (projectId, index) => {
    const data = window.projectData && window.projectData[projectId] ? window.projectData[projectId] : null;
    if (!data || !data.gallery || !data.gallery.length) return;

    const path = window.location.pathname;
    const isInProjectSubfolder = /\/projet\/|\/services\/|\/marbres\/|\/contact\//.test(path);
    const assetPrefix = isInProjectSubfolder ? '../' : '';

    currentProjectLightboxGallery = data.gallery.map(item => {
        const src = item.file_path.startsWith('http') ? item.file_path : assetPrefix + item.file_path;
        return { src: src, type: item.type };
    });
    currentProjectLightboxIndex = index;

    showProjectLightboxItem(currentProjectLightboxIndex);

    const lightbox = document.getElementById('pm-lightbox');
    if (lightbox) {
        lightbox.classList.add('active');
        document.body.style.overflow = 'hidden';
        viewHistory.open('lightbox', () => closeLightbox());
    }
};

const showProjectLightboxItem = (idx) => {
    if (!currentProjectLightboxGallery.length) return;

    if (idx < 0) idx = currentProjectLightboxGallery.length - 1;
    if (idx >= currentProjectLightboxGallery.length) idx = 0;
    currentProjectLightboxIndex = idx;

    const item = currentProjectLightboxGallery[idx];
    const img = document.getElementById('pm-lightbox-img');
    const video = document.getElementById('pm-lightbox-video');

    if (img && video) {
        if (item.type === 'video') {
            img.style.display = 'none';
            video.src = item.src;
            video.style.display = 'block';
            video.play();
        } else {
            video.pause();
            video.style.display = 'none';
            video.src = '';
            img.src = item.src;
            img.style.display = 'block';
        }
    }
};

window.navigateProjectLightbox = (direction) => {
    showProjectLightboxItem(currentProjectLightboxIndex + direction);
};

const openLightbox = (src, type) => {
    const lightbox = document.getElementById('pm-lightbox');
    const img = document.getElementById('pm-lightbox-img');
    const video = document.getElementById('pm-lightbox-video');
    if (!lightbox) return;

    img.style.display = 'none';
    video.style.display = 'none';

    if (type === 'video') {
        video.src = src;
        video.style.display = 'block';
        video.play();
    } else {
        img.src = src;
        img.style.display = 'block';
    }

    lightbox.classList.add('active');
    document.body.style.overflow = 'hidden';
    viewHistory.open('lightbox', () => closeLightbox());
};

const closeLightbox = () => {
    const lightbox = document.getElementById('pm-lightbox');
    const video = document.getElementById('pm-lightbox-video');
    if (!lightbox) return;
    if (lightbox.classList.contains('active')) viewHistory.release('lightbox');
    lightbox.classList.remove('active');
    if (video) {
        video.pause();
        video.src = '';
    }
    // The project view underneath still needs the page locked
    const pm = document.getElementById('project-modal');
    document.body.style.overflow = pm && pm.classList.contains('active') ? 'hidden' : '';
};

const showPremiumPopup = (projectName) => {
    const modal = document.getElementById('premium-modal');
    if (!modal) return;
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
};

const closePremiumPopup = () => {
    const modal = document.getElementById('premium-modal');
    if (!modal) return;
    modal.classList.remove('active');
    document.body.style.overflow = '';
};

// ===== Project popup gallery: infinite loop =====
// Layout: [copy of all images] [original images] [copy of all images].
// The row opens on the first ORIGINAL image; whenever the visitor drifts into
// one of the copies, the position is shifted by exactly one set width while
// the row is idle, which is invisible (same images at the same place).
const setupModalInfiniteLoop = (row, cardsHtml) => {
    row.dataset.loopWidth = '';
    const resetToFirst = () => {
        row.style.scrollSnapType = 'none';
        row.scrollLeft = 0;
        requestAnimationFrame(() => { row.style.scrollSnapType = ''; });
    };

    const originals = row.querySelectorAll('.pm-media-card');
    if (originals.length < 2) { resetToFirst(); return; }

    const first = originals[0];
    const last = originals[originals.length - 1];
    const gap = parseFloat(getComputedStyle(row).columnGap) || 16;
    const setWidth = (last.offsetLeft + last.offsetWidth + gap) - first.offsetLeft;
    // Everything already fits on screen: nothing to loop
    if (setWidth <= row.clientWidth + 1) { resetToFirst(); return; }

    const cloneSet = () => {
        const tpl = document.createElement('div');
        tpl.innerHTML = cardsHtml;
        tpl.querySelectorAll('.pm-media-card').forEach(c => {
            c.dataset.clone = '1';
            c.setAttribute('aria-hidden', 'true');
        });
        return Array.from(tpl.children);
    };
    row.prepend(...cloneSet());
    row.append(...cloneSet());

    row.dataset.loopWidth = String(setWidth);
    // Open exactly on image 1 (first original card), no animation
    row.style.scrollSnapType = 'none';
    row.scrollLeft = first.offsetLeft - row.querySelector('.pm-media-card').offsetLeft;
    requestAnimationFrame(() => { row.style.scrollSnapType = ''; });
};

const normalizeModalLoop = (row) => {
    const w = parseFloat(row.dataset.loopWidth);
    if (!w) return;
    let x = row.scrollLeft;
    if (x < w * 0.5) x += w;
    else if (x >= w * 1.5) x -= w;
    else return;
    row.style.scrollSnapType = 'none';
    row.scrollLeft = x;
    requestAnimationFrame(() => { row.style.scrollSnapType = ''; });
};

const initModalSlider = (row) => {
    if (row.dataset.sliderInitialized) return;
    row.dataset.sliderInitialized = 'true';

    // Re-centre on the original set once scrolling settles (smooth arrows,
    // trackpad / touch momentum and snapping are all finished by then)
    let loopTimer = null;
    row.addEventListener('scroll', () => {
        clearTimeout(loopTimer);
        loopTimer = setTimeout(() => normalizeModalLoop(row), 140);
    }, { passive: true });
    if ('onscrollend' in window) {
        row.addEventListener('scrollend', () => {
            clearTimeout(loopTimer);
            normalizeModalLoop(row);
        });
    }

    row.addEventListener('click', (e) => {
        const card = e.target.closest('.pm-media-card');
        if (!card) return;
        const img = card.querySelector('img');
        const video = card.querySelector('video');
        if (img) openLightbox(img.dataset.full || img.src, 'image');
        else if (video) openLightbox(video.src, 'video');
    });
};

// Removed duplicated initGalleryScroll logic to avoid fighting with smooth scroll

window.addEventListener('load', () => {
    document.querySelector('.pm-close-btn')?.addEventListener('click', closeProjectModal);
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const projectModal = document.getElementById('project-modal');
            if (projectModal.classList.contains('active')) {
                closeProjectModal();
            }
            const premiumModal = document.getElementById('premium-modal');
            if (premiumModal.classList.contains('active')) {
                closePremiumPopup();
            }
        }
    });

    document.querySelector('.premium-modal-close')?.addEventListener('click', closePremiumPopup);
    document.querySelector('.premium-modal-overlay')?.addEventListener('click', closePremiumPopup);

    document.querySelector('.pm-read-more')?.addEventListener('click', function () {
        const details = document.getElementById('modal-project-details');
        const modal = document.getElementById('project-modal');
        const isActive = details.classList.contains('active');
        if (isActive) {
            details.classList.remove('active');
            modal.classList.remove('read-more-active');
            this.textContent = 'En savoir plus';
        } else {
            details.classList.add('active');
            modal.classList.add('read-more-active');
            this.textContent = 'Réduire';
        }
    });

    document.querySelector('.pm-details-back')?.addEventListener('click', function () {
        const details = document.getElementById('modal-project-details');
        const modal = document.getElementById('project-modal');
        if (details) details.classList.remove('active');
        if (modal) modal.classList.remove('read-more-active');
        const readMoreBtn = document.querySelector('.pm-read-more');
        if (readMoreBtn) readMoreBtn.textContent = 'En savoir plus';
    });

    document.querySelector('.pm-lightbox-close')?.addEventListener('click', closeLightbox);
    document.getElementById('pm-lightbox-prev')?.addEventListener('click', function (e) {
        e.stopPropagation();
        window.navigateProjectLightbox(-1);
    });
    document.getElementById('pm-lightbox-next')?.addEventListener('click', function (e) {
        e.stopPropagation();
        window.navigateProjectLightbox(1);
    });
    document.getElementById('pm-lightbox')?.addEventListener('click', function (e) {
        if (e.target === this) closeLightbox();
    });

    // Marble modal logic (fiche produit) — with previous / next navigation:
    // lateral buttons, trackpad horizontal swipe, mouse drag, touch swipe, ← → keys.
    const mmPrefix = /\/projet\/|\/services\/|\/marbres\/|\/contact\//.test(window.location.pathname) ? '../' : '';
    let mmCurrentId = null;
    let mmBusy = false;
    let mmViewerSync = null;   // set by mmSetupViewer (full-screen photo)
    let mmViewerClose = null;

    // Products the visitor can browse = the cards visible on the page, in order
    // (respects the search / Marbres / Granites filters); falls back to all products.
    const mmGetList = () => {
        const ids = [];
        document.querySelectorAll('[onclick*="openMarbleModal("]').forEach(el => {
            if (el.closest('#marble-detail-modal') || el.offsetParent === null) return;
            const m = /openMarbleModal\((\d+)\)/.exec(el.getAttribute('onclick'));
            if (m && !ids.includes(+m[1])) ids.push(+m[1]);
        });
        return ids.length ? ids : (window.productData || []).map(p => +p.id);
    };

    const mmFill = (product) => {
        const src = product.image_path.startsWith('http') ? product.image_path : (mmPrefix + product.image_path);
        const set = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
        set('modal-marble-title', product.name || '');
        set('modal-marble-tag', product.tag || 'Premium');
        set('modal-marble-origin', product.origin || '');
        set('modal-marble-desc', product.description || '');
        const imgEl = document.getElementById('modal-marble-img');
        if (imgEl) {
            imgEl.src = src;
            imgEl.alt = product.name || '';
        }
        mmCurrentId = +product.id;
        // "Request a quote for this marble" → contact form, message pre-filled
        const quote = document.getElementById('modal-marble-quote');
        if (quote) quote.href = mmPrefix + 'contact/?marbre=' + encodeURIComponent(product.name || '') + '#contact-page-form';

        const list = mmGetList();
        const idx = list.indexOf(mmCurrentId);
        const counter = document.getElementById('mm-counter');
        if (counter) counter.textContent = idx >= 0 ? `${String(idx + 1).padStart(2, '0')} / ${String(list.length).padStart(2, '0')}` : '';
        const single = list.length < 2;
        document.querySelectorAll('.mm-nav').forEach(btn => { btn.hidden = single; });

        // Warm the neighbours' images so the next slide is instant
        if (!single && idx >= 0) {
            [list[(idx + 1) % list.length], list[(idx - 1 + list.length) % list.length]].forEach(id => {
                const p = (window.productData || []).find(x => +x.id === id);
                if (p) new Image().src = p.image_path.startsWith('http') ? p.image_path : mmPrefix + p.image_path;
            });
        }
        if (mmViewerSync) mmViewerSync();
    };

    window.openMarbleModal = function (productId) {
        const modalEl = document.getElementById('marble-detail-modal');
        const product = (window.productData || []).find(p => parseInt(p.id) === parseInt(productId));
        if (!product || !modalEl) return;
        mmEnsureNav(modalEl);
        mmFill(product);
        modalEl.classList.add('active');
        document.body.style.overflow = 'hidden';
        viewHistory.open('marble', () => window.closeMarbleModal());
    };

    // dir: 1 = next, -1 = previous (loops around)
    window.navigateMarbleModal = function (dir) {
        const modalEl = document.getElementById('marble-detail-modal');
        if (!modalEl || !modalEl.classList.contains('active') || mmBusy) return;
        const list = mmGetList();
        if (list.length < 2) return;
        let idx = list.indexOf(mmCurrentId);
        if (idx < 0) idx = 0;
        const nextId = list[(idx + dir + list.length) % list.length];
        const product = (window.productData || []).find(p => +p.id === nextId);
        if (!product) return;

        const wrapper = modalEl.querySelector('.modal-wrapper');
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (!wrapper || reduce) { mmFill(product); return; }

        mmBusy = true;
        wrapper.style.removeProperty('--mm-drag');
        wrapper.classList.remove('mm-in-next', 'mm-in-prev', 'mm-dragging');
        wrapper.classList.add(dir > 0 ? 'mm-out-next' : 'mm-out-prev');
        setTimeout(() => {
            mmFill(product);
            const info = modalEl.querySelector('.modal-info-side');
            if (info) info.scrollTop = 0;
            wrapper.classList.remove('mm-out-next', 'mm-out-prev');
            void wrapper.offsetWidth;
            wrapper.classList.add(dir > 0 ? 'mm-in-next' : 'mm-in-prev');
            setTimeout(() => {
                wrapper.classList.remove('mm-in-next', 'mm-in-prev');
                mmBusy = false;
            }, 420);
        }, 200);
    };

    // Build the lateral buttons + counter once, and wire every input method
    function mmEnsureNav(modalEl) {
        if (modalEl.dataset.mmNav) return;
        modalEl.dataset.mmNav = '1';

        const arrow = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="${d}"/></svg>`;
        const prev = document.createElement('button');
        prev.type = 'button';
        prev.className = 'mm-nav mm-prev';
        prev.setAttribute('aria-label', 'Produit précédent');
        prev.innerHTML = arrow('M19 12H5M12 19l-7-7 7-7');
        const next = document.createElement('button');
        next.type = 'button';
        next.className = 'mm-nav mm-next';
        next.setAttribute('aria-label', 'Produit suivant');
        next.innerHTML = arrow('M5 12h14M12 5l7 7-7 7');
        prev.addEventListener('click', (e) => { e.stopPropagation(); window.navigateMarbleModal(-1); });
        next.addEventListener('click', (e) => { e.stopPropagation(); window.navigateMarbleModal(1); });
        modalEl.appendChild(prev);
        modalEl.appendChild(next);

        const imageSide = modalEl.querySelector('.modal-image-side');
        if (imageSide && !document.getElementById('mm-counter')) {
            const counter = document.createElement('span');
            counter.id = 'mm-counter';
            counter.className = 'mm-counter';
            imageSide.appendChild(counter);
        }

        mmSetupViewer(modalEl);

        const isOpen = () => modalEl.classList.contains('active');
        const wrapper = modalEl.querySelector('.modal-wrapper');

        // Keyboard: ← → to browse, Esc to close
        window.addEventListener('keydown', (e) => {
            if (!isOpen()) return;
            const t = e.target;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
            if (e.key === 'ArrowRight') { e.preventDefault(); window.navigateMarbleModal(1); }
            else if (e.key === 'ArrowLeft') { e.preventDefault(); window.navigateMarbleModal(-1); }
            else if (e.key === 'Escape') window.closeMarbleModal();
        });

        // Trackpad: two-finger horizontal swipe (one product per gesture)
        let wheelAcc = 0;
        let wheelLockUntil = 0;
        let wheelResetTimer = null;
        modalEl.addEventListener('wheel', (e) => {
            if (!isOpen() || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
            e.preventDefault(); // also blocks the browser "swipe back" gesture
            const now = performance.now();
            clearTimeout(wheelResetTimer);
            wheelResetTimer = setTimeout(() => { wheelAcc = 0; }, 180);
            if (now < wheelLockUntil) return; // ignore the inertia tail of the same swipe
            wheelAcc += e.deltaX;
            if (Math.abs(wheelAcc) > 70) {
                window.navigateMarbleModal(wheelAcc > 0 ? 1 : -1);
                wheelAcc = 0;
                wheelLockUntil = now + 650;
            }
        }, { passive: false });

        // Mouse drag + touch swipe on the sheet (the card follows the pointer)
        if (wrapper) {
            wrapper.style.touchAction = 'pan-y';
            let startX = 0, startY = 0, dx = 0, axis = null, active = false, pid = null;
            const interactive = 'a, button, input, textarea, select, label, .order-form';

            wrapper.addEventListener('pointerdown', (e) => {
                if (!isOpen() || mmBusy || (e.pointerType === 'mouse' && e.button !== 0)) return;
                if (e.target.closest(interactive)) return;
                active = true; axis = null; dx = 0; pid = e.pointerId;
                startX = e.clientX; startY = e.clientY;
            });

            wrapper.addEventListener('pointermove', (e) => {
                if (!active || e.pointerId !== pid) return;
                const mx = e.clientX - startX;
                const my = e.clientY - startY;
                if (axis === null) {
                    if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
                    axis = Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
                    if (axis === 'x') {
                        wrapper.classList.add('mm-dragging');
                        try { wrapper.setPointerCapture(pid); } catch (err) { }
                    }
                }
                if (axis !== 'x') return;
                dx = mx;
                // Rubber-band feel: follows the pointer, slightly damped
                wrapper.style.setProperty('--mm-drag', `${dx * 0.45}px`);
            });

            const end = () => {
                if (!active) return;
                active = false;
                wrapper.classList.remove('mm-dragging');
                if (axis === 'x' && Math.abs(dx) > 70) {
                    window.navigateMarbleModal(dx < 0 ? 1 : -1);
                } else {
                    wrapper.style.removeProperty('--mm-drag');
                }
                axis = null;
            };
            wrapper.addEventListener('pointerup', end);
            wrapper.addEventListener('pointercancel', end);
            wrapper.addEventListener('lostpointercapture', end);

            // A drag must not also count as a click on the sheet
            wrapper.addEventListener('click', (e) => {
                if (Math.abs(dx) > 8) { e.stopPropagation(); e.preventDefault(); dx = 0; }
            }, true);
            wrapper.addEventListener('dragstart', (e) => e.preventDefault());
        }
    }

    // Full-screen image viewer: tap the product photo in the sheet.
    // Tap / click = zoom in on that spot (tap again to zoom out), drag = pan when
    // zoomed, swipe or arrow keys = previous / next product,
    // Esc / close button / tap outside the photo / swipe down = close.
    function mmSetupViewer(modalEl) {
        const imageSide = modalEl.querySelector('.modal-image-side');
        const srcImg = document.getElementById('modal-marble-img');
        if (!imageSide || !srcImg || document.getElementById('mm-viewer')) return;

        const icon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="${d}"/></svg>`;

        const expandBtn = document.createElement('button');
        expandBtn.type = 'button';
        expandBtn.className = 'mm-expand';
        expandBtn.setAttribute('aria-label', 'Voir l’image en plein écran');
        expandBtn.innerHTML = icon('M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7');
        imageSide.appendChild(expandBtn);
        imageSide.classList.add('mm-zoomable');

        const viewer = document.createElement('div');
        viewer.id = 'mm-viewer';
        viewer.className = 'mm-viewer';
        viewer.setAttribute('role', 'dialog');
        viewer.setAttribute('aria-modal', 'true');
        viewer.setAttribute('aria-label', 'Image en plein écran');
        viewer.innerHTML = `
            <div class="mm-viewer-backdrop"></div>
            <div class="mm-viewer-stage"><img class="mm-viewer-img" alt="" draggable="false"></div>
            <div class="mm-viewer-caption"></div>
            <button type="button" class="mm-viewer-close" aria-label="Fermer">${icon('M6 6l12 12M18 6L6 18')}</button>
            <button type="button" class="mm-viewer-nav mm-viewer-prev" aria-label="Produit précédent">${icon('M19 12H5M12 19l-7-7 7-7')}</button>
            <button type="button" class="mm-viewer-nav mm-viewer-next" aria-label="Produit suivant">${icon('M5 12h14M12 5l7 7-7 7')}</button>`;
        document.body.appendChild(viewer);

        const stage = viewer.querySelector('.mm-viewer-stage');
        const img = viewer.querySelector('.mm-viewer-img');
        const caption = viewer.querySelector('.mm-viewer-caption');
        const backdrop = viewer.querySelector('.mm-viewer-backdrop');
        const ghost = flipMakeGhost(viewer);
        viewer.appendChild(viewer.querySelector('.mm-viewer-close')); // keep controls above the ghost
        viewer.querySelectorAll('.mm-viewer-nav').forEach(b => viewer.appendChild(b));
        const isActive = () => viewer.classList.contains('active');
        let closing = false;
        let openToken = 0;
        const ZOOM = 2.5;
        let zoomed = false, tx = 0, ty = 0;

        const apply = (animate) => {
            img.style.transition = animate ? 'transform 0.35s cubic-bezier(0.165, 0.84, 0.44, 1)' : 'none';
            img.style.transform = zoomed ? `translate(${tx}px, ${ty}px) scale(${ZOOM})` : '';
            viewer.classList.toggle('is-zoomed', zoomed);
        };
        // Keep the zoomed photo inside its bounds while panning
        const clamp = () => {
            const mx = Math.max(0, (img.offsetWidth * ZOOM - stage.clientWidth) / 2);
            const my = Math.max(0, (img.offsetHeight * ZOOM - stage.clientHeight) / 2);
            tx = Math.max(-mx, Math.min(mx, tx));
            ty = Math.max(-my, Math.min(my, ty));
        };
        const resetZoom = (animate) => { zoomed = false; tx = ty = 0; apply(animate); };
        const zoomAt = (cx, cy) => {
            const r = stage.getBoundingClientRect();
            zoomed = true;
            tx = -(cx - (r.left + r.width / 2)) * (ZOOM - 1);
            ty = -(cy - (r.top + r.height / 2)) * (ZOOM - 1);
            clamp();
            apply(true);
        };

        mmViewerSync = () => {
            if (!isActive()) return;
            img.src = srcImg.currentSrc || srcImg.src;
            img.alt = srcImg.alt || '';
            const title = document.getElementById('modal-marble-title');
            const counter = document.getElementById('mm-counter');
            caption.textContent = [title && title.textContent.trim(), counter && counter.textContent]
                .filter(Boolean).join('  ·  ');
            const single = mmGetList().length < 2;
            viewer.querySelectorAll('.mm-viewer-nav').forEach(b => { b.hidden = single; });
            resetZoom(false);
        };

        const srcRadius = () => parseFloat(getComputedStyle(imageSide).borderTopLeftRadius) || 0;
        const stopBackdrop = () => backdrop.getAnimations().forEach(a => a.cancel());

        // IN: the sheet photo grows into the full-screen photo, controls rise in cascade
        const open = () => {
            if (!modalEl.classList.contains('active') || isActive() || closing) return;
            const natW = srcImg.naturalWidth, natH = srcImg.naturalHeight;
            const small = imageSide.getBoundingClientRect();   // measure BEFORE anything moves
            viewer.classList.add('active', 'is-entering');
            viewHistory.open('viewer', () => close(false));
            const token = ++openToken;
            setTimeout(() => { if (token === openToken) viewer.classList.remove('is-entering'); }, 1400);
            mmViewerSync();
            viewer.querySelector('.mm-viewer-close').focus({ preventScroll: true });
            stopBackdrop();
            if (flipReduced() || !natW || small.width < 2) {
                backdrop.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease' });
                return;
            }
            const big = flipContainRect(stage, natW, natH);
            const f = flipPlace(ghost, srcImg.currentSrc || srcImg.src, big, small, srcRadius(), 0, natW, natH);
            viewer.classList.add('is-opening');
            srcImg.style.visibility = 'hidden';
            const bd = backdrop.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 520, easing: 'ease', fill: 'both' });
            bd.finished.then(() => bd.cancel()).catch(() => { });
            flipRun(ghost, f, 'in', 720).then(() => {
                viewer.classList.remove('is-opening');
                srcImg.style.visibility = '';
                flipReset(ghost);
            });
        };

        const finishClose = () => {
            viewer.classList.add('no-fade');
            viewer.classList.remove('active', 'is-opening', 'is-closing', 'is-entering');
            stopBackdrop();
            flipReset(ghost);
            ghost.ghost.style.opacity = '';
            srcImg.style.visibility = '';
            backdrop.style.opacity = '';
            stage.style.transition = 'none';
            stage.style.transform = '';
            resetZoom(false);
            closing = false;
            sliding = false;
            void viewer.offsetWidth;
            viewer.classList.remove('no-fade');
            if (modalEl.classList.contains('active')) expandBtn.focus({ preventScroll: true });
        };

        // OUT: the photo shown (zoomed, dragged…) flies back onto the sheet photo
        const close = (instant) => {
            if (!isActive() || closing) return;
            viewHistory.release('viewer');
            const natW = img.naturalWidth, natH = img.naturalHeight;
            const big = img.getBoundingClientRect();
            const small = imageSide.getBoundingClientRect();
            const sheetVisible = modalEl.classList.contains('active') && small.width > 2;
            if (instant === true || flipReduced() || !natW || big.width < 2 || !sheetVisible) {
                if (instant === true) { finishClose(); return; }
                closing = true;
                viewer.classList.remove('active');
                setTimeout(finishClose, 300);
                return;
            }
            closing = true;
            const fromDim = parseFloat(getComputedStyle(backdrop).opacity);
            const f = flipPlace(ghost, img.currentSrc || img.src, big, small, 0, srcRadius(), natW, natH);
            srcImg.style.visibility = 'hidden';
            viewer.classList.remove('is-entering');
            viewer.classList.add('is-closing');                // layout settles before the first frame
            requestAnimationFrame(() => {
                backdrop.animate([{ opacity: fromDim }, { opacity: 0 }], { duration: 440, delay: 180, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'both' });
                flipRun(ghost, f, 'out', 620).then(() => {
                    srcImg.style.visibility = '';
                    return ghost.ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'forwards' }).finished;
                }).catch(() => { }).then(finishClose);
            });
        };
        // The whole stage slides: it follows the finger / mouse while dragging,
        // then glides out and the next photo glides in from the other side.
        const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const stageMove = (x, y, ms) => {
            stage.style.transition = ms ? `transform ${ms}ms cubic-bezier(0.2, 0.8, 0.2, 1)` : 'none';
            stage.style.transform = (x || y) ? `translate3d(${x}px, ${y}px, 0)` : '';
        };
        const setDim = (k) => { backdrop.style.opacity = k == null ? '' : String(k); };
        let sliding = false;

        const go = (dir) => {
            if (sliding || mmBusy || closing) return;
            if (mmGetList().length < 2) { stageMove(0, 0, 250); return; }
            resetZoom(true);
            if (reduceMotion()) { window.navigateMarbleModal(dir); return; }
            sliding = true;
            const W = stage.clientWidth;
            stageMove(-dir * W, 0, 230);               // current photo leaves
            window.navigateMarbleModal(dir);           // sheet + mmFill (≈200 ms) → mmViewerSync
            setTimeout(() => {
                stageMove(dir * W, 0, 0);              // park the new photo on the other side
                const ready = img.decode ? img.decode().catch(() => { }) : Promise.resolve();
                Promise.race([ready, new Promise(r => setTimeout(r, 450))]).then(() => {
                    void stage.offsetWidth;
                    stageMove(0, 0, 320);              // …and glide it in
                    setTimeout(() => { sliding = false; }, 330);
                });
            }, 240);
        };

        const closeViewer = () => close(false);
        mmViewerClose = () => close(true);   // the sheet itself is closing: no trip

        // Open on a tap on the photo. A horizontal swipe on the sheet never gets
        // here: the sheet's capture-phase click guard swallows post-drag clicks.
        imageSide.addEventListener('click', (e) => {
            if (e.target.closest('.mm-nav')) return;
            stageMove(0, 0, 0); setDim(null);
            open();
        });

        viewer.querySelector('.mm-viewer-close').addEventListener('click', (e) => { e.stopPropagation(); closeViewer(); });
        viewer.querySelector('.mm-viewer-prev').addEventListener('click', (e) => { e.stopPropagation(); go(-1); });
        viewer.querySelector('.mm-viewer-next').addEventListener('click', (e) => { e.stopPropagation(); go(1); });

        // Keys (capture phase, so Esc closes only the viewer and not the sheet)
        window.addEventListener('keydown', (e) => {
            if (!isActive()) return;
            if (e.key === 'Escape') {
                e.preventDefault(); e.stopImmediatePropagation(); closeViewer();
            } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                e.preventDefault(); e.stopImmediatePropagation();
                go(e.key === 'ArrowRight' ? 1 : -1);
            }
        }, true);

        // Pointer (finger or mouse):
        //  tap = zoom in on that spot / zoom out (tap outside the photo = close)
        //  drag when zoomed = pan · drag sideways = slide to prev / next
        //  drag down = pull the photo away to close
        let down = false, pid = null, sx = 0, sy = 0, lx = 0, ly = 0, t0 = 0;
        let moved = false, onImg = false, axis = null;
        viewer.addEventListener('pointerdown', (e) => {
            if (e.target.closest('button') || (e.pointerType === 'mouse' && e.button !== 0) || sliding || closing) return;
            down = true; moved = false; axis = null; pid = e.pointerId;
            onImg = e.target === img; // pointer capture retargets pointerup to the viewer
            sx = lx = e.clientX; sy = ly = e.clientY; t0 = performance.now();
            try { viewer.setPointerCapture(pid); } catch (err) { }
        });
        viewer.addEventListener('pointermove', (e) => {
            if (!down || e.pointerId !== pid) return;
            const mx = e.clientX - sx, my = e.clientY - sy;
            if (!moved) {
                if (Math.hypot(mx, my) <= 8) return;
                moved = true;
                axis = zoomed ? 'pan' : (Math.abs(mx) > Math.abs(my) ? 'x' : 'y');
                viewer.classList.add('is-dragging');
            }
            if (axis === 'pan') {
                tx += e.clientX - lx;
                ty += e.clientY - ly;
                clamp();
                apply(false);
            } else if (axis === 'x') {
                const single = mmGetList().length < 2;
                stageMove(single ? mx * 0.25 : mx, 0, 0);
            } else if (axis === 'y') {
                if (my > 0) {
                    stageMove(0, my, 0);
                    setDim(1 - Math.min(my / 500, 0.6));
                } else {
                    stageMove(0, my * 0.2, 0);
                }
            }
            lx = e.clientX; ly = e.clientY;
        });
        const release = (e, cancelled) => {
            if (!down || e.pointerId !== pid) return;
            down = false;
            viewer.classList.remove('is-dragging');
            const dx = e.clientX - sx, dy = e.clientY - sy;
            const fast = performance.now() - t0 < 250;
            if (cancelled) {
                if (axis === 'x' || axis === 'y') { stageMove(0, 0, 250); setDim(null); }
                return;
            }
            if (!moved) {
                if (zoomed) resetZoom(true);
                else if (onImg) zoomAt(e.clientX, e.clientY);
                else closeViewer();
            } else if (axis === 'x') {
                if (Math.abs(dx) > 70 || (fast && Math.abs(dx) > 25)) go(dx < 0 ? 1 : -1);
                else stageMove(0, 0, 250);
            } else if (axis === 'y') {
                if (dy > 110 || (fast && dy > 40)) closeViewer();
                else { stageMove(0, 0, 250); setDim(null); }
            }
        };
        viewer.addEventListener('pointerup', (e) => release(e, false));
        viewer.addEventListener('pointercancel', (e) => release(e, true));
        viewer.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
        window.addEventListener('resize', () => { if (zoomed) { clamp(); apply(false); } }, { passive: true });
    }

    window.closeMarbleModal = function () {
        const modalEl = document.getElementById('marble-detail-modal');
        if (!modalEl) return;
        if (mmViewerClose) mmViewerClose();
        if (modalEl.classList.contains('active')) viewHistory.release('marble');
        modalEl.classList.remove('active');
        document.body.style.overflow = '';
    };

    // Populate home marble gallery track
    const galleryTrack = document.getElementById('gallery-track');
    if (galleryTrack && window.productData && window.productData.length) {
        const itemsHtml = window.productData.slice(0, 6).map(product => `
            <div class="gallery-item" data-id="${product.id}" onclick="openMarbleModal(${product.id})">
                <img src="${product.image_path}" alt="${product.name}" loading="lazy">
                <div class="gallery-item-label"><span>${product.name}</span>${product.origin ? `<em>${product.origin}</em>` : ''}</div>
            </div>
        `).join('');
        galleryTrack.innerHTML = itemsHtml + `
            <div class="gallery-more-item">
                <a href="marbres/" class="btn-explore-more">
                    <div class="explore-arrow">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M5 12h14M12 5l7 7-7 7" />
                        </svg>
                    </div>
                    <span class="explore-label-mini">VOIR PLUS</span>
                </a>
            </div>
        `;
    }

    initMarbleHoverBackground();

    // Horizontal Drag & Touch Scroll for Horizontal Sections (Projets & Nos Marbres)
    // 1:1 direct manipulation: the track follows the finger / cursor exactly,
    // then glides with inertia on release (velocity-based momentum).
    const DRAG_CLICK_THRESHOLD = 6;   // px before a press counts as a drag (keeps clicks working)
    const MOMENTUM_MS = 320;          // how far the glide carries (velocity * ms)
    const MAX_MOMENTUM_PX = 1600;     // cap glide distance in horizontal px
    const DRAG_GAIN = 1.25;           // track moves slightly faster than the pointer = snappier feel

    let _dragActiveContainer = null;
    let _dragHasMoved = false;
    let _dragTotal = 0;
    let _dragSamples = [];

    const clampY = (y) => Math.max(0, Math.min(cachedMaxScroll, y));

    const pushDragSample = (x) => {
        const t = performance.now();
        _dragSamples.push({ x, t });
        while (_dragSamples.length > 2 && t - _dragSamples[0].t > 100) _dragSamples.shift();
    };

    const startDrag = (containerEl, x) => {
        _dragActiveContainer = containerEl;
        _dragHasMoved = false;
        _dragTotal = 0;
        _dragSamples = [];
        pushDragSample(x);
        // Freeze any running glide so the track sticks to the pointer immediately
        isScrollActive = false;
        currentY = targetY = window.scrollY;
    };

    // Horizontal px -> vertical scroll px, so the drag maps 1:1 on screen
    const moveDrag = (containerEl, dx, x) => {
        if (!dx) return;
        _dragTotal += Math.abs(dx);
        if (_dragTotal > DRAG_CLICK_THRESHOLD) _dragHasMoved = true;
        pushDragSample(x);
        const y = clampY(currentY - dx * DRAG_GAIN * getHorizontalScrollRatio(containerEl));
        currentY = targetY = y;
        isScrollActive = false;
        window.scrollTo(0, y);
    };

    const endDrag = (containerEl) => {
        const s = _dragSamples;
        _dragSamples = [];
        if (s.length < 2) return;
        const first = s[0], last = s[s.length - 1];
        const dt = last.t - first.t;
        // Pointer stopped before release -> no glide
        if (dt <= 0 || performance.now() - last.t > 80) return;
        const velocity = (last.x - first.x) / dt; // px per ms
        const glide = Math.max(-MAX_MOMENTUM_PX, Math.min(MAX_MOMENTUM_PX, velocity * MOMENTUM_MS));
        targetY = clampY(currentY - glide * DRAG_GAIN * getHorizontalScrollRatio(containerEl));
        glideLerp = SMOOTH_LERP;
        isScrollActive = true; // render loop eases toward targetY (inertia)
    };

    let _lastMouseX = 0;
    window.addEventListener('mousemove', (e) => {
        if (!_dragActiveContainer || _horizontalDragActive) return;
        const dx = e.clientX - _lastMouseX;
        _lastMouseX = e.clientX;
        moveDrag(_dragActiveContainer, dx, e.clientX);
    });

    window.addEventListener('mouseup', () => {
        if (!_dragActiveContainer) return;
        const el = _dragActiveContainer;
        el.style.cursor = 'grab';
        document.body.style.userSelect = '';
        _dragActiveContainer = null;
        endDrag(el);
    });

    const initHorizontalDragScroll = (containerEl) => {
        if (!containerEl) return;

        containerEl.style.cursor = 'grab';
        // Browser keeps native vertical panning; JS owns horizontal panning
        containerEl.style.touchAction = 'pan-y';

        // Stop native image ghost-drag from hijacking the gesture
        containerEl.addEventListener('dragstart', (e) => e.preventDefault());

        containerEl.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            _lastMouseX = e.clientX;
            startDrag(containerEl, e.clientX);
            containerEl.style.cursor = 'grabbing';
            document.body.style.userSelect = 'none';
        });

        let touchLastX = 0;
        let touchStartX = 0;
        let touchStartY = 0;
        let touchDir = null;

        containerEl.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) return;
            touchStartX = touchLastX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
            touchDir = null;
            _dragHasMoved = false;
        }, { passive: true });

        // passive:false so we can preventDefault() during horizontal drag
        containerEl.addEventListener('touchmove', (e) => {
            if (e.touches.length !== 1) return;
            const touchX = e.touches[0].clientX;
            const touchY = e.touches[0].clientY;

            if (touchDir === null) {
                const dx0 = touchX - touchStartX;
                const dy0 = touchY - touchStartY;
                if (Math.abs(dx0) < 4 && Math.abs(dy0) < 4) return;
                touchDir = Math.abs(dx0) > Math.abs(dy0) ? 'h' : 'v';
                if (touchDir === 'h') {
                    _horizontalDragActive = true;
                    startDrag(containerEl, touchStartX);
                    touchLastX = touchStartX;
                }
            }

            if (touchDir === 'h') {
                e.preventDefault();
                const dx = touchX - touchLastX;
                touchLastX = touchX;
                moveDrag(containerEl, dx, touchX);
            }
        }, { passive: false });

        const onTouchEnd = () => {
            if (touchDir === 'h') {
                _dragActiveContainer = null;
                endDrag(containerEl);
            }
            touchDir = null;
        };
        containerEl.addEventListener('touchend', onTouchEnd, { passive: true });
        containerEl.addEventListener('touchcancel', onTouchEnd, { passive: true });

        // Prevent opening modal if card was dragged
        containerEl.addEventListener('click', (e) => {
            if (_dragHasMoved) {
                e.preventDefault();
                e.stopPropagation();
                _dragHasMoved = false;
            }
        }, true);
    };

    initHorizontalDragScroll(processContainer);
    initHorizontalDragScroll(galleryTrack);

    // Crucial: Update cached metrics AFTER populating the HTML so width is correct!
    updateCachedMetrics();
});

const initMobileMenu = () => {
    const toggle = document.getElementById('mobile-menu');
    const navLinks = document.querySelector('.nav-links');
    if (!toggle || !navLinks) return;

    // Menu = a view: Back closes it; the hero video pauses behind it (nothing to decode)
    const heroVideo = document.getElementById('hero-video');
    let videoWasPlaying = false;
    const setMenu = (open, viaLink) => {
        if (open === document.body.classList.contains('nav-open')) return;
        document.body.classList.toggle('nav-open', open);
        if (open) {
            viewHistory.open('menu', () => setMenu(false, true));
            if (heroVideo && !heroVideo.paused) { videoWasPlaying = true; heroVideo.pause(); }
        } else {
            if (viaLink) viewHistory.forget('menu'); else viewHistory.release('menu');
            if (heroVideo && videoWasPlaying) { videoWasPlaying = false; heroVideo.play().catch(() => { }); }
        }
    };
    const closeMenu = () => setMenu(false);

    toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        setMenu(!document.body.classList.contains('nav-open'));
    });

    navLinks.querySelectorAll('a').forEach(link => {
        link.addEventListener('click', () => setMenu(false, true));
    });

    document.addEventListener('click', (e) => {
        if (!toggle.contains(e.target) && !navLinks.contains(e.target)) {
            closeMenu();
        }
    });
};

const initContactForm = () => {
    const forms = document.querySelectorAll('form.contact-form, #home-contact-form');
    if (!forms.length) return;

    // EmailJS Configuration (100% Client-Side JavaScript)
    const cfg = window.CONFIG || {};
    const EMAILJS_PUBLIC_KEY = cfg.EMAILJS_PUBLIC_KEY || 'YOUR_PUBLIC_KEY';
    const EMAILJS_SERVICE_ID = cfg.EMAILJS_SERVICE_ID || 'service_artech_marbrerie_afrique';
    const EMAILJS_TEMPLATE_ID = cfg.EMAILJS_TEMPLATE_ID || 'template_artech_marbrerie_afrique';

    // EmailJS SDK is loaded on demand (pages that don't include it in <head>):
    // warmed up when the visitor focuses the form, awaited on submit.
    const EMAILJS_SDK = 'https://cdn.jsdelivr.net/npm/@emailjs/browser@3/dist/email.min.js';
    let emailJsPromise = null;
    const ensureEmailJs = () => {
        if (EMAILJS_PUBLIC_KEY === 'YOUR_PUBLIC_KEY') return Promise.resolve(false);
        if (!emailJsPromise) {
            emailJsPromise = new Promise((resolve) => {
                if (window.emailjs) return resolve(true);
                const sc = document.createElement('script');
                sc.src = EMAILJS_SDK;
                sc.async = true;
                sc.onload = () => resolve(!!window.emailjs);
                sc.onerror = () => { emailJsPromise = null; resolve(false); };
                document.head.appendChild(sc);
            }).then((ok) => {
                if (ok) { try { emailjs.init(EMAILJS_PUBLIC_KEY); } catch (e) { } }
                return ok;
            });
        }
        return emailJsPromise;
    };
    if (window.emailjs) ensureEmailJs();

    forms.forEach(form => {
        const responseBox = form.querySelector('#contact-form-response') || form.parentElement.querySelector('#contact-form-response');

        form.addEventListener('focusin', () => { ensureEmailJs(); }, { once: true });

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = form.querySelector('.submit-btn-premium') || form.querySelector('button[type="submit"]');
            const originalText = submitBtn ? submitBtn.innerHTML : 'ENVOYER LE MESSAGE';

            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.style.opacity = '0.7';
                submitBtn.innerHTML = '<span>ENVOI EN COURS...</span>';
            }

            if (responseBox) {
                responseBox.style.display = 'none';
            }

            try {
                if (EMAILJS_PUBLIC_KEY !== 'YOUR_PUBLIC_KEY' && !(await ensureEmailJs())) {
                    throw new Error('EmailJS SDK could not be loaded');
                }
                if (window.emailjs && EMAILJS_PUBLIC_KEY !== 'YOUR_PUBLIC_KEY') {
                    // 100% JS delivery via EmailJS
                    await emailjs.sendForm(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, form);
                } else {
                    // Fallback simulation / Mailto trigger if EmailJS keys not configured yet
                    await new Promise(resolve => setTimeout(resolve, 800));
                }

                if (responseBox) {
                    responseBox.style.display = 'block';
                    responseBox.style.background = 'rgba(46, 204, 113, 0.15)';
                    responseBox.style.border = '1px solid rgba(46, 204, 113, 0.4)';
                    responseBox.style.color = '#2ecc71';
                    responseBox.textContent = 'Votre message a été transmis avec succès ! Notre équipe vous recontactera rapidement.';
                    form.reset();
                }
            } catch (err) {
                console.error('Email error:', err);
                if (responseBox) {
                    responseBox.style.display = 'block';
                    responseBox.style.background = 'rgba(231, 76, 60, 0.15)';
                    responseBox.style.border = '1px solid rgba(231, 76, 60, 0.4)';
                    responseBox.style.color = '#e74c3c';
                    responseBox.textContent = 'Erreur d\'envoi. Veuillez réessayer ou contacter directement Artech.marbrerie@gmail.com.';
                }
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.style.opacity = '1';
                    submitBtn.innerHTML = originalText;
                }
            }
        });
    });
};

window.addEventListener('load', () => {
    initMobileMenu();
    initContactForm();
    initGlobalScrollIndicator();
});

// ===================== GLOBAL CUSTOM SCROLLBAR INDICATOR =====================
const initGlobalScrollIndicator = () => {
    if (!document.getElementById('scroll-indicator')) {
        const indicator = document.createElement('div');
        indicator.className = 'scroll-indicator';
        indicator.id = 'scroll-indicator';
        indicator.innerHTML = `
            <div class="scroll-indicator__line"></div>
            <div class="scroll-indicator__dot" id="scroll-dot"></div>
        `;
        document.body.appendChild(indicator);
    }
    updateGlobalScrollDot();
};

const updateGlobalScrollDot = () => {
    const scrollDot = document.getElementById('scroll-dot');
    if (!scrollDot) return;
    // cachedMaxScroll is kept up to date by a ResizeObserver: no layout read here
    const maxScroll = cachedMaxScroll || getMaxScroll();
    const scrollY = window.scrollY || window.pageYOffset || 0;
    const pct = maxScroll > 0 ? Math.min(Math.max(0, scrollY / maxScroll), 1) * 100 : 0;
    scrollDot.style.transform = `translate(-50%, ${pct.toFixed(2)}vh)`; // GPU, no layout (track is 100vh)
};

window.addEventListener('scroll', updateGlobalScrollDot, { passive: true });
window.addEventListener('resize', updateGlobalScrollDot, { passive: true });
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initGlobalScrollIndicator);
} else {
    initGlobalScrollIndicator();
}

// Touch Swipe Drag Support for Lightbox Modals
(function initLightboxTouchSwipe() {
    let touchStartX = 0;
    let touchStartY = 0;

    document.addEventListener('touchstart', (e) => {
        const activeLightbox = document.querySelector('.lightbox.active, .pm-lightbox.active');
        if (!activeLightbox) return;
        touchStartX = e.changedTouches[0].screenX;
        touchStartY = e.changedTouches[0].screenY;
    }, { passive: true });

    document.addEventListener('touchend', (e) => {
        const activeLightbox = document.querySelector('.lightbox.active, .pm-lightbox.active');
        if (!activeLightbox) return;

        const touchEndX = e.changedTouches[0].screenX;
        const touchEndY = e.changedTouches[0].screenY;
        const deltaX = touchEndX - touchStartX;
        const deltaY = touchEndY - touchStartY;

        // Trigger swipe if horizontal movement is > 40px and dominant
        if (Math.abs(deltaX) > 40 && Math.abs(deltaX) > Math.abs(deltaY)) {
            if (deltaX < 0) {
                // Swiped Left -> Next
                const nextBtn = activeLightbox.querySelector('.lightbox-next, #lightbox-next, .pm-lightbox-next');
                nextBtn?.click();
            } else {
                // Swiped Right -> Prev
                const prevBtn = activeLightbox.querySelector('.lightbox-prev, #lightbox-prev, .pm-lightbox-prev');
                prevBtn?.click();
            }
        }
    }, { passive: true });
})();


// ===================== TESTIMONIALS (homepage) =====================
// One testimonial per homepage project. Entries flagged `draft` (placeholder
// copy awaiting the client's real words) are never rendered.
(function initTestimonials() {
    const section = document.getElementById('testimonials');
    if (!section || !Array.isArray(window.testimonialsData)) return;

    const items = window.testimonialsData.filter(t => t && t.quote && !t.draft);
    if (!items.length) return; // nothing publishable: section stays hidden
    section.hidden = false;

    const tabsEl = document.getElementById('testi-tabs');
    const mediaEl = document.getElementById('testi-media');
    const cardEl = document.getElementById('testi-card');
    const quoteEl = document.getElementById('testi-quote');
    const authorEl = document.getElementById('testi-author');
    const roleEl = document.getElementById('testi-role');
    const linkEl = document.getElementById('testi-link');
    const fallbackImg = (window.productData && window.productData[0] && window.productData[0].image_path) || '';

    const esc = (str) => String(str || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    tabsEl.innerHTML = items.map((t, i) => `
        <button type="button" class="testi-tab" role="tab" id="testi-tab-${i}" aria-selected="false" data-i="${i}">
            <span class="testi-tab-bg" aria-hidden="true" style="background-image:url('assets/testi-thumbs/${esc(t.projectId)}.webp')"></span>
            <span class="testi-tab-index">${esc(t.index || String(i + 1).padStart(2, '0'))}</span>
            <span class="testi-tab-text">
                <span class="testi-tab-name">${esc(t.project)}</span>
                <span class="testi-tab-cat">${esc(t.category)}</span>
            </span>
            <span class="testi-tab-progress" aria-hidden="true"></span>
        </button>`).join('');
    const tabs = Array.from(tabsEl.querySelectorAll('.testi-tab'));

    // Two stacked image layers for a clean cross-fade
    mediaEl.innerHTML = '<div class="testi-media-layer"></div><div class="testi-media-layer"></div>';
    const layers = Array.from(mediaEl.children);
    let front = 0;

    const AUTO_MS = 8000;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let current = -1;
    let timer = null;
    let paused = false;
    let inView = false;

    const show = (i) => {
        i = (i + items.length) % items.length;
        if (i === current) return;
        current = i;
        const t = items[i];

        tabs.forEach((b, k) => {
            const on = k === i;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
            b.tabIndex = on ? 0 : -1;
        });

        // Section background: light 1600x1000 WebP version of the project photo
        const img = t.image ? `assets/testi-thumbs/${t.projectId}-bg.webp` : fallbackImg;
        const next = layers[1 - front];
        next.style.backgroundImage = img ? `url("${encodeURI(img)}")` : 'none';
        // Warm the next testimonial's background so the cross-fade never waits
        const upcoming = items[(i + 1) % items.length];
        if (upcoming && upcoming.image) new Image().src = `assets/testi-thumbs/${upcoming.projectId}-bg.webp`;
        next.classList.add('is-visible');
        layers[front].classList.remove('is-visible');
        front = 1 - front;

        cardEl.classList.remove('is-in');
        void cardEl.offsetWidth; // restart the entrance animation
        quoteEl.textContent = t.quote;
        authorEl.textContent = t.author || t.project;
        roleEl.textContent = [t.role, t.author ? t.project : t.category].filter(Boolean).join(' · ');
        linkEl.onclick = (e) => {
            e.preventDefault();
            if (typeof window.openProjectModal === 'function') window.openProjectModal(t.projectId);
        };
        cardEl.classList.add('is-in');

        restart();
    };

    const restart = () => {
        clearTimeout(timer);
        tabsEl.classList.remove('is-running');
        if (reduceMotion || paused || !inView || items.length < 2) return;
        void tabsEl.offsetWidth; // restart the CSS progress bar
        tabsEl.classList.add('is-running');
        timer = setTimeout(() => show(current + 1), AUTO_MS);
    };

    tabsEl.style.setProperty('--testi-auto', `${AUTO_MS}ms`);

    tabs.forEach((b, i) => b.addEventListener('click', () => show(i)));
    tabsEl.addEventListener('keydown', (e) => {
        if (!['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(e.key)) return;
        e.preventDefault();
        show(current + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1));
        tabs[current].focus();
    });
    document.getElementById('testi-prev').addEventListener('click', () => show(current - 1));
    document.getElementById('testi-next').addEventListener('click', () => show(current + 1));

    // Pause while the visitor reads / interacts
    section.addEventListener('mouseenter', () => { paused = true; restart(); });
    section.addEventListener('mouseleave', () => { paused = false; restart(); });
    section.addEventListener('focusin', () => { paused = true; restart(); });
    section.addEventListener('focusout', () => { paused = false; restart(); });

    // Swipe on the quote card (mobile)
    let sx = 0, sy = 0;
    cardEl.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    cardEl.addEventListener('touchend', (e) => {
        const dx = e.changedTouches[0].clientX - sx;
        const dy = e.changedTouches[0].clientY - sy;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) show(current + (dx < 0 ? 1 : -1));
    }, { passive: true });

    // Only auto-rotate while the section is on screen
    if ('IntersectionObserver' in window) {
        new IntersectionObserver((entries) => {
            inView = entries[0].isIntersecting;
            restart();
        }, { threshold: 0.35 }).observe(section);
    } else {
        inView = true;
    }

    show(0);
})();

// ===================== HERO MARBLE SLIDER (square under the socials) =====================
// Cycles through every marble & granite of "Nos Marbres" (window.productData),
// alternating the two families, using light 240px WebP thumbnails.
// ===================== HERO: SQUARE ALIGNED ON THE BUTTONS / BUTTONS AS WIDE AS "MONUMENT" =====================
// Large screens: the marble square spans exactly the two CTA buttons (same top,
// same bottom), whatever the screen height. Phones: both buttons take the width
// of the word "MONUMENT". Measured with offsets, so the intro transforms never
// skew the result.
(function initHeroAlign() {
    const stack = document.querySelector('.hero-left-stack');
    const consult = document.querySelector('.hero-left-stack .btn-consult');
    const marbres = document.querySelector('.hero-left-stack .btn-marbres');
    const widget = document.querySelector('.hero-right-widget');
    const square = widget && widget.querySelector('.slider-square');
    if (!stack || !consult || !marbres) return;
    const word = Array.from(stack.querySelectorAll('.hero-left-list > span')).pop();
    const docTop = (el) => { let y = 0; for (let e = el; e; e = e.offsetParent) y += e.offsetTop; return y; };
    const mobile = window.matchMedia('(max-width: 768px)');
    const run = () => {
        if (mobile.matches) {
            if (square) { square.style.width = square.style.height = ''; }
            if (widget) widget.style.bottom = '';
            if (word && word.offsetWidth) stack.style.setProperty('--hero-btn-w', word.offsetWidth + 'px');
            return;
        }
        stack.style.removeProperty('--hero-btn-w');
        if (!square || !widget) return;
        const top = docTop(consult);
        const bottom = docTop(marbres) + marbres.offsetHeight;
        const h = Math.round(bottom - top);
        if (h < 40) return;
        square.style.width = square.style.height = h + 'px';
        const delta = (docTop(square) + square.offsetHeight) - bottom;
        if (Math.abs(delta) > 0.5) {
            const cur = parseFloat(getComputedStyle(widget).bottom) || 0;
            widget.style.bottom = (cur + delta) + 'px';
        }
    };
    run();
    window.addEventListener('load', run);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(run);
    let t;
    window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(run, 120); }, { passive: true });
    document.addEventListener('artech:langchange', () => requestAnimationFrame(run));
})();

(function initHeroMarbleSlider() {
    const box = document.getElementById('hero-marble-slider');
    if (!box || !Array.isArray(window.productData) || !window.productData.length) return;

    const isGranite = (p) => /granit/i.test(p.category || '');
    const marbles = window.productData.filter(p => !isGranite(p));
    const granites = window.productData.filter(isGranite);
    // Interleave so both families show up regularly: M, M, G, M, M, G...
    const list = [];
    let g = 0;
    marbles.forEach((m, i) => {
        list.push(m);
        if (i % 2 === 1 && g < granites.length) list.push(granites[g++]);
    });
    while (g < granites.length) list.push(granites[g++]);

    const thumb = (p) => `assets/marbres-thumbs/${p.id}.webp`;
    const caption = box.querySelector('.hs-caption');
    const first = box.querySelector('.hs-layer');
    const second = first.cloneNode(false);
    second.classList.remove('is-on');
    second.removeAttribute('src');
    box.insertBefore(second, caption);
    const layers = [first, second];
    let front = 0;
    let index = 0;

    const setCaption = (p) => {
        if (caption) caption.textContent = p.name + (isGranite(p) ? ' · Granit' : ' · Marbre');
        box.setAttribute('aria-label', `Découvrir nos marbres et granits — ${p.name}`);
    };
    setCaption(list[0]);

    const INTERVAL_MS = 2600;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const next = () => {
        const nextIndex = (index + 1) % list.length;
        const p = list[nextIndex];
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => {
            const back = layers[1 - front];
            back.src = img.src;
            back.alt = p.name;
            back.classList.add('is-on');
            layers[front].classList.remove('is-on');
            front = 1 - front;
            index = nextIndex;
            setCaption(p);
            // Warm the following thumbnail so the next fade is instant
            new Image().src = thumb(list[(index + 1) % list.length]);
        };
        img.onerror = () => { index = nextIndex; };
        img.src = thumb(p);
    };

    // Only run while the hero is on screen and the tab is visible
    let timer = null;
    let heroVisible = true;
    const start = () => {
        if (timer || reduceMotion || document.hidden || !heroVisible) return;
        timer = setInterval(next, INTERVAL_MS);
    };
    const stop = () => { clearInterval(timer); timer = null; };

    document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
    if ('IntersectionObserver' in window) {
        new IntersectionObserver((entries) => {
            heroVisible = entries[0].isIntersecting;
            heroVisible ? start() : stop();
        }).observe(box);
    }
    start();
})();

// ===================== PREV / NEXT BUTTONS ON HORIZONTAL SECTIONS =====================
// Projets & Nos Marbres: each click glides the page so the track lands exactly
// on the previous / next card (same easing as the smooth scroll engine).
(function initHorizontalNavButtons() {
    const navs = document.querySelectorAll('.hnav[data-hnav]');
    if (!navs.length) return;

    const getSetup = (kind) => {
        const track = document.getElementById(kind === 'process' ? 'process-container' : 'gallery-track');
        const m = kind === 'process' ? cachedMetrics.process : cachedMetrics.gallery;
        if (!track || !m || !m.height) return null;
        const vh = cachedMetrics.windowHeight || window.innerHeight;
        const travelY = m.height - vh;
        const maxX = m.scrollWidth - (cachedMetrics.windowWidth || window.innerWidth);
        if (travelY <= 0 || maxX <= 0) return null;
        return { track, m, travelY, maxX };
    };

    const currentX = (st, y) => Math.max(0, Math.min(1, (y - st.m.top) / st.travelY)) * st.maxX;

    // Horizontal positions where each card is aligned like the first one
    const getStops = (st) => {
        const items = Array.from(st.track.children);
        if (!items.length) return [0, st.maxX];
        const first = items[0].offsetLeft;
        const stops = items.map(el => Math.min(st.maxX, Math.max(0, el.offsetLeft - first)));
        stops.push(st.maxX);
        return Array.from(new Set(stops.map(x => Math.round(x)))).sort((a, b) => a - b);
    };

    const go = (kind, dir) => {
        const st = getSetup(kind);
        if (!st) return;
        const baseY = isScrollActive ? targetY : window.scrollY;
        const x = currentX(st, baseY);
        const stops = getStops(st);
        const maxY = cachedMaxScroll || getMaxScroll();
        if (!isScrollActive) currentY = window.scrollY;

        // End of the track (or "Continuer"): glide to the top of the NEXT section,
        // measured live (cached metrics can be stale after images/sections load)
        const goDown = () => {
            const section = st.track.closest('section');
            let next = section ? section.nextElementSibling : null;
            while (next && (next.hidden || next.offsetHeight === 0 || !/^(SECTION|FOOTER|DIV)$/.test(next.tagName))) {
                next = next.nextElementSibling;
            }
            const y = next
                ? next.getBoundingClientRect().top + window.scrollY
                : st.m.top + st.m.height;
            targetY = Math.max(0, Math.min(maxY, y));
            glideLerp = 0.14;
            isScrollActive = true;
        };
        if (dir === 'down') return goDown();

        let tx;
        if (dir > 0) {
            tx = stops.find(s => s > x + 8);
            if (tx === undefined) return goDown();
        } else {
            tx = [...stops].reverse().find(s => s < x - 8);
            if (tx === undefined) tx = 0;
        }
        targetY = Math.max(0, Math.min(maxY, st.m.top + (tx / st.maxX) * st.travelY));
        glideLerp = 0.2; // snappy: each press lands on its card quickly
        isScrollActive = true;
    };

    const updateStates = () => {
        navs.forEach(nav => {
            const st = getSetup(nav.dataset.hnav);
            if (!st) return;
            const x = currentX(st, window.scrollY);
            const [prev, next] = nav.querySelectorAll('.hnav-btn');
            const cont = nav.querySelector('.hnav-continue');
            const atStart = x <= 2;
            // "End" cue only while the track is still pinned at its last card:
            // as soon as the visitor scrolls on by himself, the cue fades out.
            const pastEnd = window.scrollY - (st.m.top + st.travelY);
            const atEnd = x >= st.maxX - 2 && pastEnd < 24;
            if (prev.disabled !== atStart) prev.disabled = atStart;
            // At the end the "next" button turns into a down arrow (page continues below)
            if (nav.classList.contains('is-end') !== atEnd) {
                nav.classList.toggle('is-end', atEnd);
                next.setAttribute('aria-label', atEnd ? 'Continuer vers la section suivante' : 'Suivant');
                if (cont) {
                    cont.tabIndex = atEnd ? 0 : -1;
                    cont.setAttribute('aria-hidden', atEnd ? 'false' : 'true');
                }
            }
        });
    };

    navs.forEach(nav => {
        nav.addEventListener('click', (e) => {
            const btn = e.target.closest('.hnav-btn, .hnav-continue');
            if (!btn || btn.disabled) return;
            go(nav.dataset.hnav, btn.dataset.dir === 'down' ? 'down' : Number(btn.dataset.dir));
        });
    });

    window.addEventListener('scroll', updateStates, { passive: true });
    window.addEventListener('resize', updateStates, { passive: true });
    window.addEventListener('load', updateStates);
    updateStates();
})();


// ===================== INSTANT NAVIGATION (all pages) =====================
// 1. Prefetch the next page as soon as the visitor shows intent (hover / touch),
//    so it is often already downloaded when the click happens.
// 2. Immediate visual feedback on click (progress bar + slight fade) so the
//    site never looks frozen while the next page loads.
(function initInstantNavigation() {
    const isInternalPage = (a) => {
        if (!a || !a.href || a.hasAttribute('download')) return false;
        if (a.target && a.target !== '_self') return false;
        if (a.origin !== location.origin) return false;
        if (!/^https?:$/.test(a.protocol)) return false;
        // same page (anchor jump) -> not a navigation
        if (a.pathname === location.pathname && a.search === location.search) return false;
        return !/\.(jpe?g|png|webp|avif|gif|mp4|pdf|zip)$/i.test(a.pathname);
    };

    // Chromium: Speculation Rules, prefetch on hover / pointerdown ("moderate")
    let speculation = false;
    try {
        if (HTMLScriptElement.supports && HTMLScriptElement.supports('speculationrules')) {
            const rules = document.createElement('script');
            rules.type = 'speculationrules';
            rules.textContent = JSON.stringify({
                prefetch: [{
                    source: 'document',
                    where: {
                        and: [
                            { href_matches: '/*' },
                            { not: { selector_matches: '[target="_blank"], [download], [href^="mailto:"], [href^="tel:"], [href^="#"]' } }
                        ]
                    },
                    eagerness: 'moderate'
                }]
            });
            document.head.appendChild(rules);
            speculation = true;
        }
    } catch (e) { }

    // Other browsers: <link rel="prefetch"> on hover (after a short delay) or touch
    if (!speculation) {
        const done = new Set();
        const prefetch = (a) => {
            if (!isInternalPage(a)) return;
            const url = a.href.split('#')[0];
            if (done.has(url)) return;
            done.add(url);
            const link = document.createElement('link');
            link.rel = 'prefetch';
            link.href = url;
            document.head.appendChild(link);
        };
        let hoverTimer = null;
        document.addEventListener('mouseover', (e) => {
            const a = e.target.closest && e.target.closest('a[href]');
            if (!a) return;
            clearTimeout(hoverTimer);
            hoverTimer = setTimeout(() => prefetch(a), 80);
        }, { passive: true });
        document.addEventListener('mouseout', () => clearTimeout(hoverTimer), { passive: true });
        document.addEventListener('touchstart', (e) => {
            const a = e.target.closest && e.target.closest('a[href]');
            if (a) prefetch(a);
        }, { passive: true });
    }

    // Instant feedback on click
    document.addEventListener('click', (e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const a = e.target.closest && e.target.closest('a[href]');
        if (!isInternalPage(a)) return;
        document.documentElement.classList.add('is-navigating');
    });
    // Coming back with the browser's back button (bfcache): clear the state
    window.addEventListener('pageshow', () => document.documentElement.classList.remove('is-navigating'));
})();

// ===================== "← RETOUR" BUTTON (every page except the homepage) =====================
// Shown top-left on every secondary page, with the snake border. Click = go
// back to the previous page; with no previous page on this site (link opened
// directly), it falls back to the homepage.
(function initBackHomeButton() {
    if (document.body.classList.contains('home')) return;
    const logo = document.querySelector('.nav-logo, .logo a');
    const homeUrl = new URL(logo ? logo.getAttribute('href') || '../' : '../', location.href);
    const norm = (p) => p.replace(/index\.html$/, '');
    let fromSite = false, fromHome = false;
    try {
        if (document.referrer) {
            const ref = new URL(document.referrer);
            fromSite = ref.origin === location.origin;
            fromHome = fromSite && norm(ref.pathname) === norm(homeUrl.pathname);
        }
    } catch (e) { }

    const btn = document.createElement('a');
    btn.className = 'back-home';
    btn.href = homeUrl.pathname;
    btn.setAttribute('aria-label', 'Retour');
    btn.innerHTML = '<span class="back-home-pill">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>' +
        '<span>Retour</span></span>';
    document.body.appendChild(btn);

    // history.back() restores the previous page as it was (bfcache when
    // available); when that page is the homepage, the flag also tells it to
    // restore its saved scroll position.
    btn.addEventListener('click', (e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if (fromHome) { try { sessionStorage.setItem(HOME_RETURN_KEY, '1'); } catch (err) { } }
        if (fromSite && window.history.length > 1) {
            e.preventDefault();
            document.documentElement.classList.add('is-navigating');
            history.back();
        }
    });

    // Sit just under the fixed navbar
    const nav = document.querySelector('.navbar');
    const place = () => {
        const h = nav ? Math.round(nav.getBoundingClientRect().bottom) : 80;
        btn.style.top = Math.max(12, h + 6) + 'px';
    };
    place();
    window.addEventListener('resize', place, { passive: true });
    requestAnimationFrame(() => btn.classList.add('is-visible'));
})();

// ===================== FLOATING WHATSAPP BUTTON (every page) =====================
(() => {
    if (document.querySelector('.wa-float')) return;
    const en = document.documentElement.lang === 'en';
    const msg = en ? 'Hello ARTECH, I would like some information about a project.' : 'Bonjour ARTECH, je souhaite un renseignement pour un projet.';
    const a = document.createElement('a');
    a.className = 'wa-float';
    a.href = 'https://wa.me/22870457341?text=' + encodeURIComponent(msg);
    a.target = '_blank';
    a.rel = 'noopener';
    a.setAttribute('aria-label', en ? 'Chat on WhatsApp' : 'Écrire sur WhatsApp');
    a.setAttribute('data-i18n-skip', '');
    a.innerHTML = '<span class="wa-float-dot" aria-hidden="true"></span>' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H9l-5 4V5.5z"/></svg>' +
        '<span>WhatsApp</span>';
    document.body.appendChild(a);
    // Hidden on the first section of the page (the hero already has its
    // contact icons); shown once the visitor has scrolled past most of it.
    // The homepage hero stays pinned while the page scrolls, so its own height
    // is no guide: the button appears when the NEXT section reaches mid-screen.
    const sections = Array.from(document.querySelectorAll('section')).filter(el => !el.parentElement.closest('section') && el.offsetParent !== null);
    const next = sections[1] || null;
    const update = () => {
        const shown = next ? next.getBoundingClientRect().top < window.innerHeight * 0.5 : window.scrollY > 200;
        a.classList.toggle('is-shown', shown);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update, { passive: true });
    document.addEventListener('artech:langchange', (e) => {
        const isEn = !!(e.detail && e.detail.lang === 'en');
        const m = isEn ? 'Hello ARTECH, I would like some information about a project.' : 'Bonjour ARTECH, je souhaite un renseignement pour un projet.';
        a.href = 'https://wa.me/22870457341?text=' + encodeURIComponent(m);
        a.setAttribute('aria-label', isEn ? 'Chat on WhatsApp' : 'Écrire sur WhatsApp');
    });
})();

// ===================== CONTACT FORM PRE-FILLED FROM A MARBLE SHEET =====================
// contact/?marbre=Blanc%20Carrare → "I would like a quote for the marble Blanc Carrare…"
(() => {
    const form = document.getElementById('contact-page-form');
    if (!form) return;
    let name = '';
    try { name = new URLSearchParams(location.search).get('marbre') || ''; } catch (e) { }
    name = name.trim().slice(0, 80);
    if (!name) return;
    const en = document.documentElement.lang === 'en';
    const shown = (en && window.I18N_EN && window.I18N_EN[name]) || name;
    const ta = form.querySelector('textarea[name="message"]');
    if (ta && !ta.value) {
        ta.value = en
            ? `Hello, I would like a quote for the marble "${shown}".\nSurface / dimensions: \nProject type (kitchen, floor, stairs…): \nCity: `
            : `Bonjour, je souhaite un devis pour le marbre « ${shown} ».\nSurface / dimensions : \nType de projet (cuisine, sol, escalier…) : \nVille : `;
    }
    const go = () => {
        form.scrollIntoView({ behavior: 'auto', block: 'center' });
        const first = form.querySelector('input[name="name"]');
        if (first) try { first.focus({ preventScroll: true }); } catch (e) { }
    };
    if (document.readyState === 'complete') setTimeout(go, 300);
    else window.addEventListener('load', () => setTimeout(go, 300));
})();

// ===================== PROJECT CARDS: WARM THE PHOTOS EARLY =====================
// The horizontal project track (Palais des Congrès first) used lazy images: the
// photo was only requested when the card arrived on screen, so the ARTECH
// placeholder showed for a moment. Once the page has loaded (LCP done), fetch
// and decode them in the background so they are ready before the visitor gets there.
(() => {
    const imgs = document.querySelectorAll('.process-step img[loading="lazy"]');
    if (!imgs.length) return;
    const warm = () => imgs.forEach((img) => {
        img.loading = 'eager';
        if (img.decode) img.decode().catch(() => { });
    });
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 600));
    if (document.readyState === 'complete') idle(warm);
    else window.addEventListener('load', () => idle(warm), { once: true });
})();
