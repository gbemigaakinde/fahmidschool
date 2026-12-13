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

/* ── School stamp ───────────────────────────────────────────────────
   The stamp file is a photographed rubber stamp with its background removed,
   so it can arrive in many shapes: a huge canvas with a small stamp in the
   middle, faint or grey ink, black ink, white paper left inside the circles,
   no transparency at all, stray dust or a finger-edge fragment far from the
   stamp, or a very big photo. So before showing it we:
     1. measure "ink" per pixel from transparency AND darkness (white paper = no ink),
     2. keep only the main stamp (drop specks and stray fragments),
     3. trim the empty margins, 4. shrink it smoothly to a print-sized image,
     5. recolour it to a solid stamp-blue with a soft, slightly translucent ink.
   If the browser blocks pixel access the original file is shown instead. */
const _stampCache = new Map();

function enhanceStamp(src) {
    if (_stampCache.has(src)) return _stampCache.get(src);

    const job = new Promise((resolve, reject) => {
        const img = new Image();
        img.onerror = () => reject(new Error('stamp not found'));
        img.onload = function () {
            try {
                const w0 = img.naturalWidth, h0 = img.naturalHeight;
                if (!w0 || !h0) { reject(new Error('blank stamp')); return; }

                // work on a copy of at most 1800 px (a phone photo can be 4000+)
                const pre = Math.min(1, 1800 / Math.max(w0, h0));
                const w = Math.max(1, Math.round(w0 * pre)), h = Math.max(1, Math.round(h0 * pre));
                const probe = document.createElement('canvas');
                probe.width = w; probe.height = h;
                const pctx = probe.getContext('2d', { willReadFrequently: true });
                pctx.imageSmoothingQuality = 'high';
                pctx.drawImage(img, 0, 0, w, h);
                const d = pctx.getImageData(0, 0, w, h).data;

                // 1 — ink strength 0..1 (transparent or light pixels carry no ink)
                const ink = new Float32Array(w * h);
                for (let p = 0, i = 0; p < ink.length; p++, i += 4) {
                    const a = d[i + 3] / 255;
                    if (a < 0.03) continue;
                    const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
                    const dark = Math.min(1, Math.max(0, (0.90 - lum) / 0.55));
                    const s = Math.min(1, Math.max(0, (a * dark - 0.10) / 0.5));
                    ink[p] = s;
                }

                // 2 — find the main stamp on a coarse grid; ignore specks and far-off fragments
                const G = Math.max(1, Math.ceil(Math.max(w, h) / 220));
                const gw = Math.ceil(w / G), gh = Math.ceil(h / G);
                const cell = new Uint8Array(gw * gh);
                for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
                    if (ink[y * w + x] > 0.25) cell[((y / G) | 0) * gw + ((x / G) | 0)] = 1;
                }
                // join neighbouring cells (letters, rings) with a 2-cell dilation
                const join = new Uint8Array(gw * gh);
                for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
                    if (!cell[y * gw + x]) continue;
                    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
                        const yy = y + dy, xx = x + dx;
                        if (yy >= 0 && yy < gh && xx >= 0 && xx < gw) join[yy * gw + xx] = 1;
                    }
                }
                const label = new Int32Array(gw * gh), sizes = [0], boxes = [null];
                for (let s0 = 0; s0 < join.length; s0++) {
                    if (!join[s0] || label[s0]) continue;
                    const id = sizes.length; let n = 0; const stack = [s0]; label[s0] = id;
                    const bx = { x0: gw, y0: gh, x1: -1, y1: -1 };
                    while (stack.length) {
                        const c = stack.pop(); n++;
                        const cx = c % gw, cy = (c / gw) | 0;
                        if (cx < bx.x0) bx.x0 = cx; if (cx > bx.x1) bx.x1 = cx;
                        if (cy < bx.y0) bx.y0 = cy; if (cy > bx.y1) bx.y1 = cy;
                        [[1,0],[-1,0],[0,1],[0,-1]].forEach(([ax, ay]) => {
                            const nx = cx + ax, ny = cy + ay;
                            if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) return;
                            const k = ny * gw + nx;
                            if (join[k] && !label[k]) { label[k] = id; stack.push(k); }
                        });
                    }
                    sizes.push(n); boxes.push(bx);
                }
                const biggest = Math.max.apply(null, sizes);
                if (!(biggest > 0)) { reject(new Error('blank stamp')); return; }
                // keep the main stamp plus anything sitting inside its outline (a lone "&", a star, a date);
                // drop pieces that lie outside it (dust, a finger edge, the corner of the paper)
                const mb = boxes[sizes.indexOf(biggest)], slack = Math.ceil(Math.max(gw, gh) * 0.02);
                const keep = sizes.map((n, id) => {
                    if (!id) return false;
                    const b = boxes[id];
                    const mx = (b.x0 + b.x1) / 2, my = (b.y0 + b.y1) / 2;
                    return mx >= mb.x0 - slack && mx <= mb.x1 + slack && my >= mb.y0 - slack && my <= mb.y1 + slack;
                });

                let minX = w, minY = h, maxX = -1, maxY = -1;
                for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
                    const p = y * w + x;
                    if (ink[p] <= 0.05) continue;
                    const l = label[((y / G) | 0) * gw + ((x / G) | 0)];
                    if (!l || !keep[l]) { ink[p] = 0; continue; }
                    if (x < minX) minX = x; if (x > maxX) maxX = x;
                    if (y < minY) minY = y; if (y > maxY) maxY = y;
                }
                if (maxX < 0) { reject(new Error('blank stamp')); return; }

                // 3 — trim, with a little breathing room so edges are never clipped
                const pad = Math.round(Math.max(maxX - minX, maxY - minY) * 0.02) + 2;
                const cx0 = Math.max(0, minX - pad), cy0 = Math.max(0, minY - pad);
                const cw = Math.min(w, maxX + pad + 1) - cx0, ch = Math.min(h, maxY + pad + 1) - cy0;

                // 5 — solid stamp-blue ink at full resolution (alpha only carries the shape)
                const full = document.createElement('canvas');
                full.width = cw; full.height = ch;
                const fctx = full.getContext('2d');
                const out = fctx.createImageData(cw, ch), o = out.data;
                for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
                    const s = ink[(y + cy0) * w + (x + cx0)];
                    const k = (y * cw + x) * 4;
                    o[k] = 24; o[k + 1] = 54; o[k + 2] = 160;
                    o[k + 3] = s <= 0 ? 0 : Math.round(Math.pow(s, 0.8) * 238);
                }
                fctx.putImageData(out, 0, 0);

                // 4 — smooth shrink in halving steps (no jagged lines), max 640 px
                const target = 640;
                let cur = full;
                while (Math.max(cur.width, cur.height) > target * 1.5) {
                    const n = document.createElement('canvas');
                    n.width = Math.max(1, Math.round(cur.width / 2));
                    n.height = Math.max(1, Math.round(cur.height / 2));
                    const nctx = n.getContext('2d');
                    nctx.imageSmoothingQuality = 'high';
                    nctx.drawImage(cur, 0, 0, n.width, n.height);
                    cur = n;
                }
                const k = Math.min(target / Math.max(cur.width, cur.height), 2);
                const fin = document.createElement('canvas');
                fin.width = Math.max(1, Math.round(cur.width * k));
                fin.height = Math.max(1, Math.round(cur.height * k));
                const ictx = fin.getContext('2d');
                ictx.imageSmoothingQuality = 'high';
                ictx.drawImage(cur, 0, 0, fin.width, fin.height);

                resolve(fin.toDataURL('image/png'));
            } catch (e) {
                reject(e);
            }
        };
        img.src = src;
    });

    _stampCache.set(src, job);
    return job;
}


/* The stamp is sent once per page (window.reportStamp) and shown on every sheet. */
document.querySelectorAll('img.stamp-img').forEach(el => {
    const src = window.reportStamp;
    if (!src) return;
    const show = url => { el.src = url; el.classList.remove('stamp-img--hidden'); };
    enhanceStamp(src).then(show).catch(err => { if (!err || err.message !== 'blank stamp') show(src); });
});

document.querySelectorAll('img[data-sig]').forEach(el => {
    const src = el.getAttribute('data-sig');
    const show = url => { el.src = url; el.classList.remove('sig-img--hidden'); };
    enhanceSignature(src).then(show).catch(() => show(src));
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
