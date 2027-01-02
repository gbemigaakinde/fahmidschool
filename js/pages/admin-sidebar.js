(function () {
    'use strict';

    var $ = function (id) { return document.getElementById(id); };
    var sidebar = $('admin-sidebar');

    /* 1. Sidebar groups: an accordion, so opening one folds whichever was open.
          The group holding the active page is opened by admin.js / syncChrome below. */
    function applyGroup(toggle, open) {
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        var content = toggle.nextElementSibling;
        if (content) content.classList.toggle('active', open);
    }
    function setGroup(toggle, open) {
        if (open) document.querySelectorAll('.sidebar-group-toggle-modern').forEach(function (other) {
            if (other !== toggle) applyGroup(other, false);
        });
        applyGroup(toggle, open);
    }
    document.querySelectorAll('.sidebar-group-toggle-modern').forEach(function (toggle) {
        if (toggle.dataset.groupToggleBound === 'true') return;
        toggle.dataset.groupToggleBound = 'true';
        toggle.addEventListener('click', function (e) {
            e.preventDefault();
            setGroup(toggle, toggle.getAttribute('aria-expanded') !== 'true');
        });
    });

    /* 2. Topbar breadcrumb + active link, driven by whichever section is visible */
    function visibleSectionId() {
        var cards = document.querySelectorAll('main > .content-wrapper > .admin-card');
        for (var i = 0; i < cards.length; i++) {
            if (cards[i].style.display !== 'none') return cards[i].id;
        }
        return 'dashboard';
    }
    var lastSection = null;
    function syncChrome() {
        var id = visibleSectionId();
        if (id === lastSection) return;
        lastSection = id;
        var link = document.querySelector('.sidebar-link[data-section="' + id + '"]');
        document.querySelectorAll('.sidebar-link[data-section]').forEach(function (l) {
            l.classList.toggle('active', l === link);
            if (l === link) l.setAttribute('aria-current', 'page'); else l.removeAttribute('aria-current');
        });
        var groupName = '';
        var activeContent = link ? link.closest('.sidebar-group-content-modern') : null;
        /* Moving to a new page folds the other groups so the list never outgrows the sidebar */
        document.querySelectorAll('.sidebar-group-toggle-modern').forEach(function (tg) {
            if (tg.nextElementSibling !== activeContent) setGroup(tg, false);
        });
        if (link) {
            var content = activeContent;
            if (content) {
                var toggle = content.previousElementSibling;
                if (toggle) {
                    setGroup(toggle, true);
                    var s = toggle.querySelector('.group-header-content span');
                    groupName = s ? s.textContent.trim() : '';
                }
            }
        }
        var pageEl = $('crumb-page'), groupEl = $('crumb-group');
        if (pageEl) pageEl.textContent = link ? link.textContent.trim() : 'Dashboard';
        if (groupEl) groupEl.textContent = groupName;
        window.scrollTo(0, 0);
        if (link) setTimeout(function () { try { link.scrollIntoView({ block: 'nearest' }); } catch (e) {} }, 280);
        if (id === 'dashboard') loadSessionInfo();
    }
    if (window.MutationObserver) {
        var mo = new MutationObserver(syncChrome);
        document.querySelectorAll('main > .content-wrapper > .admin-card').forEach(function (c) {
            mo.observe(c, { attributes: true, attributeFilter: ['style'] });
        });
    }
    var brand = document.querySelector('.sidebar-brand');
    if (brand) brand.addEventListener('click', function (e) {
        e.preventDefault();
        if (typeof window.showSection === 'function') window.showSection('dashboard');
    });

    /* 3. Mobile drawer: scrim follows the sidebar state, Escape closes it */
    var scrim = $('nav-scrim');
    function syncScrim() {
        if (scrim && sidebar) scrim.classList.toggle('show', sidebar.classList.contains('active'));
    }
    if (window.MutationObserver && sidebar) {
        new MutationObserver(syncScrim).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
    }
    if (scrim) scrim.addEventListener('click', function () {
        var hb = $('hamburger');
        if (sidebar.classList.contains('active') && hb) hb.click();
    });
    window.addEventListener('resize', function () {
        if (window.innerWidth > 1024 && sidebar && sidebar.classList.contains('active')) {
            var hb = $('hamburger'); if (hb) hb.click();
        }
    });

    /* 4. Date and clock. The colon beats once a second, phase-locked to the real
          second boundary by CSS (no per-second JS); the digits only change on the
          minute, scheduled for the exact boundary instead of polled. */
    function updateDate() {
        var el = $('dashboard-date-text');
        if (el) el.textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    }
    var clockTimer = null;
    function syncColonPhase() {
        var c = $('dashboard-clock-colon');
        if (!c) return;
        /* Negative delay = start mid-cycle, so the beat lands on the system second */
        c.style.animation = 'none'; void c.offsetWidth;
        c.style.animation = '';
        c.style.animationDelay = '-' + (Date.now() % 1000) + 'ms';
    }
    function updateClock() {
        var h = $('dashboard-clock-h'), m = $('dashboard-clock-m'), ap = $('dashboard-clock-ampm');
        if (!h || !m || !ap) return;
        var n = new Date(), hr = n.getHours(), mi = n.getMinutes();
        /* Always two digits, each in its own fixed box, so nothing shifts as time passes */
        var cells = function (n) { return String(n).padStart(2, '0').replace(/\d/g, '<i class="dx-digit">$&</i>'); };
        h.innerHTML = cells((hr % 12) || 12);
        m.innerHTML = cells(mi);
        ap.textContent = hr >= 12 ? 'PM' : 'AM';
        clearTimeout(clockTimer);
        clockTimer = setTimeout(function () { updateDate(); updateClock(); },
            60000 - (n.getSeconds() * 1000 + n.getMilliseconds()) + 20);
    }
    updateDate(); updateClock(); syncColonPhase();
    /* Timers are throttled in background tabs and after sleep; realign on return */
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden) { updateDate(); updateClock(); syncColonPhase(); }
    });

    /* 4b. Identity capsule: peeks open shortly after load, holds, then tucks away.
          Hover, focus and tap keep it open; Escape or an outside tap closes it. */
    var capsule = (function () {
        var btn = $('identity-capsule');
        var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)');
        /* Every time it opens: term and session, then next resumption, then it closes */
        var INTRO_DELAY = 1800, TERM_MS = 4000, RESUME_MS = 3000, RETURN_AFTER = 120000;
        var swap = null, openedAt = 0;
        var covers = false, topbar = document.querySelector('.admin-topbar'), timer = null, info = '', who = '', hasInfo = false, hasUser = false, started = false, hiddenAt = 0;

        function label() {
            if (!btn) return;
            btn.setAttribute('aria-label', (info ? info + '. ' : '') + (who ? 'Signed in as ' + who + '. ' : '') + 'Show or hide session details');
            if (who) btn.title = who;
        }
        function phase(second) {
            var text = $('topbar-session');
            if (!text) return;
            text.classList.toggle('is-second', second);
            measure();
        }
        function set(open) {
            if (!btn || !hasInfo) return;
            clearTimeout(timer); clearTimeout(swap);
            if (open) { openedAt = Date.now(); phase(false); }
            btn.dataset.open = open ? 'true' : 'false';
            btn.setAttribute('aria-expanded', open ? 'true' : 'false');
            if (topbar) topbar.classList.toggle('capsule-covers', !!(open && covers));
            if (!open) return;
            swap = setTimeout(function () {
                phase(true);
                if (topbar) topbar.classList.toggle('capsule-covers', !!covers);
            }, TERM_MS);
            timer = setTimeout(function () { set(false); }, TERM_MS + RESUME_MS);
        }
        /* Width is measured, not guessed: the reveal animates 0 -> measured px, which behaves
           the same in every browser. Capped on small screens so it never swallows the breadcrumb. */
        function measure() {
            var text = $('topbar-session');
            if (!btn || !text) return;
            var face = text.querySelector(text.classList.contains('is-second') ? '.cap-b' : '.cap-a');
            if (!face) return;
            var inner = text.parentNode;
            inner.style.width = 'max-content';
            face.style.maxWidth = 'none';
            var natural = Math.ceil(face.scrollWidth) + 1;
            face.style.maxWidth = '';
            inner.style.width = '';
            /* Small screens: may grow left as far as the hamburger. If that reaches the
               breadcrumb, the breadcrumb fades out while the capsule is open. */
            var slot = btn.parentNode.getBoundingClientRect();
            var cap = window.innerWidth <= 1024 ? Math.max(0, slot.right - 38 - 56) : 9999;
            var w = Math.min(natural, cap);
            btn.style.setProperty('--reveal-w', w + 'px');
            var crumb = document.querySelector('.crumbs-page');
            var cr = crumb ? crumb.getBoundingClientRect().right : 0;
            covers = (slot.right - 38 - w) < cr + 10;
        }
        function isOpen() { return btn && btn.dataset.open === 'true'; }
        function later(fn, ms) { clearTimeout(timer); timer = setTimeout(fn, ms); }
        function peek() { if (hasInfo && hasUser) set(true); }
        function maybeStart() {
            if (started || !hasInfo || !hasUser || document.hidden) return;
            started = true;
            btn.disabled = false;
            later(function () { peek(); }, INTRO_DELAY);
        }

        if (btn) {
            btn.addEventListener('click', function () {
                if (!hasInfo) return;
                if (!isOpen()) set(true);
                else if (Date.now() - openedAt > 600) set(false);   /* hover may have just opened it */
            });
            /* Hover only on devices that really hover, so touch taps do not double-fire */
            if (window.matchMedia && matchMedia('(hover: hover)').matches) {
                btn.addEventListener('mouseenter', function () { if (hasInfo && !isOpen()) set(true); });
            }
            btn.addEventListener('focus', function () {
                if (hasInfo && !isOpen() && btn.matches(':focus-visible')) set(true);
            });
            document.addEventListener('pointerdown', function (e) {
                if (isOpen() && !btn.contains(e.target)) set(false);
            });
            document.addEventListener('keydown', function (e) {
                if (e.key === 'Escape' && isOpen() && document.activeElement === btn) set(false);
            });
            /* Come back after a long absence and it greets you again; never while the tab is hidden */
            document.addEventListener('visibilitychange', function () {
                if (document.hidden) { hiddenAt = Date.now(); clearTimeout(timer); set(false); return; }
                if (!started) { maybeStart(); return; }
                if (hiddenAt && Date.now() - hiddenAt > RETURN_AFTER) peek();
            });
        }
        window.addEventListener('resize', function () { measure(); });
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
        return {
            setInfo: function (text) { info = text; hasInfo = !!text; measure(); if (!hasInfo && btn) { set(false); btn.disabled = true; } label(); maybeStart(); },
            setUser: function (text) { who = text; label(); },
            ready: function () { hasUser = true; if (btn) btn.hidden = false; maybeStart(); }
        };
    })();

    /* 5. Session chip, dashboard session panel and signed-in user */
    function loadSessionInfo() {
        if (typeof window.getCurrentSettings !== 'function') return;
        window.getCurrentSettings().then(function (s) {
            if (!s) return;
            var session = s.session || (s.currentSession && s.currentSession.name) || '';
            var term = s.term || '';
            var chip = $('topbar-session');
            if (chip) {
                var r = s.resumptionDate, d = null;
                if (r) d = typeof r.toDate === 'function' ? r.toDate() : new Date(r);
                var today = new Date(); today.setHours(0, 0, 0, 0);
                /* a date already gone by is last term's, so it is not "next" any more */
                var when = d && !isNaN(d) && d >= today ? d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
                var make = function (tag, cls, text) { var el = document.createElement(tag); if (cls) el.className = cls; if (text) el.textContent = text; return el; };
                var a = make('span', 'cap-face cap-a'), b = make('span', 'cap-face cap-b');
                if (term) a.appendChild(make('strong', '', term));
                if (term && session) a.appendChild(make('i', 'capsule-dot'));
                if (session) a.appendChild(make('span', '', session));
                if (when) { b.appendChild(make('span', '', 'Resumes')); b.appendChild(make('strong', '', when)); }
                else b.appendChild(make('span', '', 'Resumption not set'));
                chip.textContent = ''; chip.appendChild(a); chip.appendChild(b);
                var main = [term, session].filter(Boolean).join(', ');
                capsule.setInfo(main ? main + '. ' + (when ? 'Next resumption ' + when : 'Next resumption not set') : '');
            }
            reinitIcons();
        }).catch(function () {});
    }
    function loadUser(user) {
        var box = $('topbar-user');
        if (!user || !box) return;
        var label = user.displayName || user.email || 'Admin';
        $('topbar-who').textContent = user.email || label;
        capsule.setUser(user.email || label);
        $('topbar-avatar').textContent = label.trim().charAt(0).toUpperCase() || 'A';
        box.hidden = false;
        capsule.ready();
    }
    if (window.firebase && firebase.auth) {
        try { firebase.auth().onAuthStateChanged(function (u) { loadUser(u); if (u) loadSessionInfo(); }); } catch (e) {}
    }

    /* 6. Icons, modal Escape */
    function reinitIcons() {
        if (typeof lucide !== 'undefined') { try { lucide.createIcons(); } catch (e) {} }
    }
    window.reinitAdminIcons = reinitIcons;

    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        var openModal = document.querySelector('.modal[style*="block"]');
        if (openModal) {
            var closeBtn = openModal.querySelector('.modal-close');
            if (closeBtn) closeBtn.click();
            return;
        }
        if (sidebar && sidebar.classList.contains('active')) {
            var hb = $('hamburger'); if (hb) { hb.click(); hb.focus(); }
        }
    });

    /* Init */
    reinitIcons();
    syncChrome();
    var hash = window.location.hash.replace('#', '');
    if (hash) {
        var hl = document.querySelector('.sidebar-link[data-section="' + hash + '"]');
        if (hl) { var c = hl.closest('.sidebar-group-content-modern'); if (c && c.previousElementSibling) setGroup(c.previousElementSibling, true); }
    }
}());
