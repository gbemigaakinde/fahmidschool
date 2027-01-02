/* ════════════════════════════════════════════════════════════════════
   ONE-PAGE FIT + ON-SCREEN ZOOM  (applied to every sheet on the page)

   Each sheet is a fixed-size A4-landscape box. Whatever the number of
   subjects, it is made to fit its single page in two steps:
     1. Tune the table row height (4.2 mm – 11 mm) to use the page.
     2. Only if even the tightest rows overflow, lay the sheet out on a
        proportionally larger virtual page and scale it back down (--fit).
   Everything is synchronous and driven by CSS variables, so it is
   already in place when the browser opens the print dialog.
   ════════════════════════════════════════════════════════════════════ */
(function () {
    'use strict';

    var MM         = 96 / 25.4;
    var PAGE_W_MM  = 284;
    var PAGE_H_MM  = 196;      // keep in sync with --page-h
    var ROW_MIN_MM = 4.2;
    var ROW_MAX_MM = 11;

    var pages = [['page-fit', 'report-doc'], ['cum-page-fit', 'cum-doc']]
        .map(function (ids) {
            var wrap = document.getElementById(ids[0]);
            var doc  = document.getElementById(ids[1]);
            return wrap && doc ? { wrap: wrap, doc: doc } : null;
        })
        .filter(Boolean);
    if (!pages.length) return;

    var scheduled = false;

    function naturalHeightPx(doc) {
        var prev = doc.style.height;
        doc.style.height = 'auto';
        var h = doc.offsetHeight;
        doc.style.height = prev;
        return h;
    }
    function setRow(doc, mm)  { doc.style.setProperty('--row-h', mm.toFixed(2) + 'mm'); }
    function setScale(doc, s) { doc.style.setProperty('--fit', s.toFixed(4)); }

    function fitContent(pg) {
        if (pg.wrap.hidden) return;
        var doc = pg.doc, H = PAGE_H_MM * MM;
        setScale(doc, 1);

        setRow(doc, ROW_MIN_MM);
        var minH = naturalHeightPx(doc);

        if (minH <= H) {
            var lo = ROW_MIN_MM, hi = ROW_MAX_MM;
            setRow(doc, hi);
            if (naturalHeightPx(doc) <= H) {
                lo = hi;
            } else {
                for (var i = 0; i < 14; i++) {
                    var mid = (lo + hi) / 2;
                    setRow(doc, mid);
                    if (naturalHeightPx(doc) <= H) lo = mid; else hi = mid;
                }
            }
            setRow(doc, lo - 0.05 > ROW_MIN_MM ? lo - 0.05 : lo);
            return;
        }

        setRow(doc, ROW_MIN_MM);
        var s = Math.min(0.99, (H / minH) * 0.99);
        for (var k = 0; k < 40 && s > 0.25; k++) {
            setScale(doc, s);
            if (naturalHeightPx(doc) <= H / s) break;
            s *= 0.985;
        }
    }

    function fitScreen() {
        var avail = document.documentElement.clientWidth - 16;
        var view  = Math.min(1, avail / (PAGE_W_MM * MM));
        if (view < 0.2) view = 0.2;
        pages.forEach(function (pg) {
            pg.doc.style.setProperty('--view', view.toFixed(4));
            pg.wrap.style.width  = (PAGE_W_MM * MM * view) + 'px';
            pg.wrap.style.height = (PAGE_H_MM * MM * view) + 'px';
        });
        var ctrl = document.querySelector('.ctrl');
        if (ctrl) ctrl.style.width = (PAGE_W_MM * MM * view) + 'px';
    }

    function refit() {
        scheduled = false;
        pages.forEach(fitContent);
        fitScreen();
    }
    function schedule() {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(refit);
    }

    var mo = new MutationObserver(schedule);
    pages.forEach(function (pg) {
        mo.observe(pg.doc, { childList: true, subtree: true, characterData: true });
        mo.observe(pg.wrap, { attributes: true, attributeFilter: ['hidden'] });
    });

    window.addEventListener('resize', fitScreen);
    window.addEventListener('load', schedule);
    window.addEventListener('beforeprint', function () { pages.forEach(fitContent); });
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(schedule);
        if (document.fonts.addEventListener) {
            document.fonts.addEventListener('loadingdone', schedule);
        }
    }
    schedule();

    window.fitReportCard = refit;
})();
