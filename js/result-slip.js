/**
 * Report card shown by the public result checker.
 * The signature clean-up, one-page fit and watermark code below are copied unchanged
 * from js/print-results.js and print-results.html.
 */
'use strict';

/* Signatures (from js/print-results.js) */
const _sigCache = new Map();

function enhanceSignature(src) {
    if (_sigCache.has(src)) return _sigCache.get(src);

    const job = new Promise((resolve, reject) => {
        const img = new Image();
        img.onerror = () => reject(new Error('signature not found'));
        img.onload = function () {
            try {
                const w = img.naturalWidth, h = img.naturalHeight;
                const probe = document.createElement('canvas');
                probe.width = w; probe.height = h;
                const pctx = probe.getContext('2d', { willReadFrequently: true });
                pctx.drawImage(img, 0, 0);
                const d = pctx.getImageData(0, 0, w, h).data;

                // 1 — bounding box of the visible ink
                let minX = w, minY = h, maxX = -1, maxY = -1;
                for (let y = 0; y < h; y++) {
                    for (let x = 0; x < w; x++) {
                        if (d[(y * w + x) * 4 + 3] > 16) {
                            if (x < minX) minX = x;
                            if (x > maxX) maxX = x;
                            if (y < minY) minY = y;
                            if (y > maxY) maxY = y;
                        }
                    }
                }
                if (maxX < 0) { reject(new Error('blank signature')); return; }

                const cw = maxX - minX + 1, ch = maxY - minY + 1;

                // 2 — upscale (crisper when printed), capped for memory
                const scale = Math.max(1, Math.min(3, 360 / Math.max(ch, 1), 900 / Math.max(cw, 1)));
                const pad = 6;
                const ow = Math.round(cw * scale) + pad * 2;
                const oh = Math.round(ch * scale) + pad * 2;

                const thick = document.createElement('canvas');
                thick.width = ow; thick.height = oh;
                const tctx = thick.getContext('2d');
                tctx.imageSmoothingQuality = 'high';

                // 3 — thicken: stamp the ink at small offsets around its position
                const r = Math.max(0.8, scale * 0.45);
                const offs = [[0,0],[r,0],[-r,0],[0,r],[0,-r],[r*.7,r*.7],[-r*.7,r*.7],[r*.7,-r*.7],[-r*.7,-r*.7]];
                offs.forEach(([dx, dy]) => {
                    tctx.drawImage(img, minX, minY, cw, ch,
                        pad + dx, pad + dy, Math.round(cw * scale), Math.round(ch * scale));
                });

                // 4 — solid deep ink-blue, boosted opacity
                const id = tctx.getImageData(0, 0, ow, oh);
                const px = id.data;
                for (let i = 0; i < px.length; i += 4) {
                    const a = px[i + 3];
                    if (a < 26) { px[i + 3] = 0; continue; }   // drop scanner noise / specks
                    px[i]     = 18;
                    px[i + 1] = 30;
                    px[i + 2] = 112;
                    px[i + 3] = Math.min(255, Math.round(a * 2.4 + 24));
                }
                tctx.putImageData(id, 0, 0);

                resolve(thick.toDataURL('image/png'));
            } catch (e) {
                reject(e);
            }
        };
        img.src = src;
    });

    _sigCache.set(src, job);
    return job;
}

/* Head teacher's signature: the file is a signed school stamp, so it keeps its own
   stamp ink colour. It is only trimmed of empty margins, cleaned of scanner specks and
   given slightly deeper ink. No thickening and no recolouring, which would turn the
   stamp lettering into blobs. */
const _headSigCache = new Map();
function enhanceHeadSignature(src) {
    if (_headSigCache.has(src)) return _headSigCache.get(src);
    const job = new Promise((resolve, reject) => {
        const img = new Image();
        img.onerror = () => reject(new Error('signature not found'));
        img.onload = function () {
            try {
                const w = img.naturalWidth, h = img.naturalHeight;
                const probe = document.createElement('canvas');
                probe.width = w; probe.height = h;
                const pctx = probe.getContext('2d', { willReadFrequently: true });
                pctx.drawImage(img, 0, 0);
                const d = pctx.getImageData(0, 0, w, h).data;
                let minX = w, minY = h, maxX = -1, maxY = -1;
                for (let y = 0; y < h; y++) {
                    for (let x = 0; x < w; x++) {
                        if (d[(y * w + x) * 4 + 3] > 40) {
                            if (x < minX) minX = x;
                            if (x > maxX) maxX = x;
                            if (y < minY) minY = y;
                            if (y > maxY) maxY = y;
                        }
                    }
                }
                if (maxX < 0) { reject(new Error('blank signature')); return; }
                const cw = maxX - minX + 1, ch = maxY - minY + 1;
                const scale = Math.min(1, 1100 / cw);
                const ow = Math.max(1, Math.round(cw * scale)), oh = Math.max(1, Math.round(ch * scale));
                const out = document.createElement('canvas');
                out.width = ow; out.height = oh;
                const octx = out.getContext('2d', { willReadFrequently: true });
                octx.imageSmoothingQuality = 'high';
                octx.drawImage(img, minX, minY, cw, ch, 0, 0, ow, oh);
                const id = octx.getImageData(0, 0, ow, oh);
                const px = id.data;
                for (let i = 0; i < px.length; i += 4) {
                    const a = px[i + 3];
                    if (a < 20) { px[i + 3] = 0; continue; }
                    px[i]     = Math.round(px[i] * 0.78);
                    px[i + 1] = Math.round(px[i + 1] * 0.78);
                    px[i + 2] = Math.round(px[i + 2] * 0.92);
                    px[i + 3] = Math.min(255, Math.round(a * 1.2));
                }
                octx.putImageData(id, 0, 0);
                resolve(out.toDataURL('image/png'));
            } catch (e) { reject(e); }
        };
        img.src = src;
    });
    _headSigCache.set(src, job);
    return job;
}



document.querySelectorAll('img[data-sig]').forEach(el => {
    const src = el.getAttribute('data-sig');
    const show = url => { el.src = url; el.classList.remove('sig-img--hidden'); };
    (el.id.indexOf('headteacher') !== -1 ? enhanceHeadSignature : enhanceSignature)(src).then(show).catch(() => show(src));
});

/* One-page fit and on-screen zoom (from print-results.html) */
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

/* Watermark (from print-results.html) */
/* Bake the faint crest watermark into a pre-faded image once, so it
   prints identically in every browser (some ignore CSS opacity in print).
   Applies to every sheet; always centred on the page. */
(function () {
    var marks = document.querySelectorAll('.watermark');
    if (!marks.length) return;
    Array.prototype.forEach.call(marks, function (m) { m.style.opacity = '0.07'; }); // fallback
    var img = new Image();
    img.onload = function () {
        try {
            var c = document.createElement('canvas');
            c.width = 600; c.height = 600;
            var ctx = c.getContext('2d');
            ctx.globalAlpha = 0.075;
            ctx.drawImage(img, 0, 0, 600, 600);
            var url = c.toDataURL('image/png');
            Array.prototype.forEach.call(marks, function (m) { m.src = url; m.style.opacity = '1'; });
        } catch (e) { /* keep CSS-opacity fallback */ }
    };
    img.src = window.reportCrest || '';   // embedded by the server, so the canvas may read it
})();

/* Toolbar */
(function () {
    const btn = document.getElementById('print-btn');
    btn.hidden = false;
    btn.addEventListener('click', () => {
        if (window.fitReportCard) window.fitReportCard();
        window.print();
    });
    const select = document.getElementById('print-term');
    if (select) select.addEventListener('change', () => select.form.submit());
})();
