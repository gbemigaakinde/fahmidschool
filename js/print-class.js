/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Bulk class print: every report card of one class, in ONE print job.
 *
 * Version: 1.2.0 (a class lists the pupils who were in it DURING the selected session; Alumni option = graduated that session)
 *
 * HOW IT WORKS
 *  1. The admin portal (View Results -> "Print Class Results") opens
 *       print-class.html?classId=...&session=...&term=...
 *  2. This page borrows the report-card design from print-results.html (its CSS and its
 *     two sheet templates), so a bulk card can never drift from the single-pupil card.
 *     js/print-results.js (loaded with FAHMID_BULK_PRINT set) exposes ReportCardRender,
 *     which fills the template for one pupil. We then COPY the filled sheet into #sheets
 *     and move on to the next pupil.
 *  3. #sheets ends up holding one A4-landscape sheet per pupil (two for a third-term pupil:
 *     the termly report and the cumulative report), each starting a new page. One
 *     window.print() therefore sends the whole class to the printer (or to one PDF).
 *
 * DATA RULES (identical to the single-pupil page)
 *  - The current term is read live; any earlier term is read from its locked snapshot, and
 *    a past term that was never locked is locked the first time an admin opens it.
 *  - Only APPROVED results are printed.
 *  - Class average / position come from ONE query of the class (same arithmetic as the
 *    school server) instead of one server call per pupil, because the server allows only
 *    60 such calls a minute. If that query cannot be used for a pupil, the server is asked.
 */
'use strict';

(function () {
    const RF = window.ReportFreeze;
    const R  = window.ReportCardRender;

    const TERMS        = ['First Term', 'Second Term', 'Third Term'];
    const ALUMNI       = '__alumni__';
    const CONCURRENCY  = 8;          // pupils loaded at the same time
    const MM           = 96 / 25.4;
    const PAGE_W_MM    = 284;        // keep in sync with --page-w / --page-h in print-results.html
    const PAGE_H_MM    = 196;
    const ROW_MIN_MM   = 4.2;
    const ROW_MAX_MM   = 11;

    const $ = id => document.getElementById(id);
    const el = {
        title: $('bp-title'), meta: $('bp-meta'), print: $('bp-print'),
        progress: $('bp-progress-panel'), fill: $('bp-fill'), status: $('bp-status'),
        notes: $('bp-notes'), roster: $('bp-roster'), rosterList: $('bp-roster-list'),
        rosterCount: $('bp-roster-count'), tip: $('bp-tip'),
        sheets: $('sheets'), empty: $('bp-empty'), stage: $('bp-stage')
    };

    const params  = new URLSearchParams(window.location.search);
    const S = {
        classId:   (params.get('classId') || '').trim(),
        session:   (params.get('session') || '').trim(),
        term:      (params.get('term') || '').trim(),
        className: '',
        now:       { term: '', session: '', resumptionDate: '-' },
        isCurrent: false,
        pupils:    [],            // { id, name, order, included, status, sheets[], error }
        skipped:   [],            // pupils of the class with no approved results this term
        orphans:   0,             // result records whose pupil is no longer on file
        tables:    new Map(),     // classId -> Promise<table> (class totals per subject)
        pupilClass: new Map(),    // pupilId -> classId their results were saved under
        classCache: new Map(),    // classId -> class name and teacher, read once
        newlyLocked: 0,
        lockFailed:  0,
        busy:      true
    };

    /* ── small helpers ─────────────────────────────────────────────── */
    const esc = s => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const norm = v => String(v || '').trim().toLowerCase();
    // setTimeout, not requestAnimationFrame: rAF stops while the tab is in the background,
    // which would freeze preparation if the admin switches tabs.
    const tick = () => new Promise(r => setTimeout(r, 0));
    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));

    async function pool(items, size, fn) {
        let i = 0;
        async function worker() { while (i < items.length) { const n = i++; await fn(items[n], n); } }
        await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
    }

    function setStatus(text, pct) {
        if (el.status) el.status.textContent = text;
        if (typeof pct === 'number' && el.fill) el.fill.style.width = Math.max(0, Math.min(100, pct)) + '%';
    }

    function fail(title, message) {
        S.busy = false;
        el.progress.hidden = true;
        el.empty.hidden = false;
        el.empty.innerHTML = `<h2>${esc(title)}</h2><p>${esc(message)}</p>
            <a class="bp-btn bp-btn--primary" href="admin.html">Back to admin portal</a>`;
        el.print.disabled = true;
    }

    /* ══════════════════════════════════════════════════════════════
       1. Sign-in (admins only) and school settings
       ══════════════════════════════════════════════════════════════ */
    async function requireAdmin() {
        const user = await window.authReadyPromise;
        if (!user) { window.location.href = 'index.html'; return false; }
        const doc = await window.db.collection('users').doc(user.uid).get();
        if (!doc.exists || doc.data().role !== 'admin') { window.location.href = 'index.html'; return false; }
        return true;
    }

    async function readSchoolNow() {
        const d = await window.db.collection('settings').doc('current').get();
        const s = d.exists ? d.data() : {};
        S.now = {
            term: s.term || '',
            session: s.session || (s.currentSession && s.currentSession.name) || '',
            resumptionDate: s.resumptionDate || '-'
        };
    }

    /* ══════════════════════════════════════════════════════════════
       2. The report-card design, borrowed from print-results.html
       ══════════════════════════════════════════════════════════════ */
    async function loadTemplate() {
        const res = await fetch('print-results.html', { cache: 'no-cache' });
        if (!res.ok) throw new Error('Could not load the report-card layout (' + res.status + ').');
        const doc  = new DOMParser().parseFromString(await res.text(), 'text/html');
        const css  = doc.querySelector('style');
        const main = doc.getElementById('page-fit');
        const cum  = doc.getElementById('cum-page-fit');
        if (!css || !main || !cum) throw new Error('The report-card layout could not be read. Please tell the developer.');

        // Every id in the template becomes data-id on the COPIES (an id may appear only once per page).
        // A CSS rule that targets such an id (#perf-grade) is rewritten to match the data-id instead.
        S.ids = new Set();
        [main, cum].forEach(n => { if (n.id) S.ids.add(n.id); n.querySelectorAll('[id]').forEach(x => S.ids.add(x.id)); });
        let cssText = css.textContent;
        S.ids.forEach(id => {
            const re = new RegExp('#' + id.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + '(?![\\w-])', 'g');
            cssText = cssText.replace(re, '[data-id="' + id + '"]');
        });
        const style = document.createElement('style');
        style.id = 'report-card-css';
        style.textContent = cssText;
        document.head.insertBefore(style, document.getElementById('bp-ui-css'));

        el.stage.appendChild(document.importNode(main, true));
        el.stage.appendChild(document.importNode(cum, true));
    }

    /* The faint crest watermark is baked once into a pre-faded image so it prints the same in
       every browser; every copied sheet then carries that image. */
    function bakeWatermark() {
        return new Promise(resolve => {
            const marks = el.stage.querySelectorAll('.watermark');
            marks.forEach(m => { m.style.opacity = '0.07'; });
            const img = new Image();
            img.onload = () => {
                try {
                    const c = document.createElement('canvas');
                    c.width = 600; c.height = 600;
                    const ctx = c.getContext('2d');
                    ctx.globalAlpha = 0.075;
                    ctx.drawImage(img, 0, 0, 600, 600);
                    const url = c.toDataURL('image/png');
                    marks.forEach(m => { m.src = url; m.style.opacity = '1'; });
                } catch (e) { /* keep the CSS-opacity fallback */ }
                resolve();
            };
            img.onerror = () => resolve();
            img.src = 'IMG_4629.png';
        });
    }

    /* ══════════════════════════════════════════════════════════════
       3. Who is in the class, and class totals for averages / positions
       ══════════════════════════════════════════════════════════════ */
    function approvedResults(filters) {
        let q = window.db.collection('results');
        Object.keys(filters).forEach(k => { q = q.where(k, '==', filters[k]); });
        return q.where('session', '==', S.session).where('term', '==', S.term).where('status', '==', 'approved');
    }

    async function hasApprovedResults(pupilId) {
        const snap = await approvedResults({ pupilId }).limit(1).get();
        return !snap.empty;
    }

    async function pupilsByIds(ids) {
        const out = [];
        const FP = window.firebase.firestore.FieldPath;
        const chunks = [];
        for (let i = 0; i < ids.length; i += 10) chunks.push(ids.slice(i, i + 10));
        await pool(chunks, 4, async chunk => {
            const snap = await window.db.collection('pupils').where(FP.documentId(), 'in', chunk).get();
            snap.forEach(d => out.push({ id: d.id, data: d.data() }));
        });
        return out;
    }

    /* subject -> [[pupilId, total], ...]  (a pupil counts once per subject, like the server) */
    function buildTable(docs) {
        const table = {}, seen = new Set();
        docs.forEach(d => {
            const r = d.data ? d.data() : d;
            const k = norm(r.subject), pid = r.pupilId || '';
            if (!k || !pid || seen.has(k + '|' + pid)) return;
            seen.add(k + '|' + pid);
            (table[k] = table[k] || []).push([pid, (Number(r.caScore) || 0) + (Number(r.examScore) || 0)]);
        });
        return table;
    }

    function tableFor(classId) {
        if (!S.tables.has(classId)) {
            S.tables.set(classId, approvedResults({ classId }).get().then(snap => buildTable(snap.docs)).catch(() => null));
        }
        return S.tables.get(classId);
    }

    /* Same numbers the school server returns from /results/class-stats. */
    async function statsFor(pupilId) {
        let cid = S.pupilClass.get(pupilId);
        if (cid === undefined) {
            cid = null;
            try {
                const snap = await approvedResults({ pupilId }).get();
                snap.forEach(d => { if (!cid && d.data().classId) cid = d.data().classId; });
            } catch (e) { /* the server will answer instead */ }
            S.pupilClass.set(pupilId, cid);
        }
        if (!cid) return null;
        const table = await tableFor(cid);
        if (!table) return null;
        const out = {};
        let found = false;
        Object.keys(table).forEach(key => {
            const list = table[key];
            const me = list.find(x => x[0] === pupilId);
            if (!me) return;
            found = true;
            const sum = list.reduce((a, x) => a + x[1], 0);
            out[key] = {
                classAverage: (sum / list.length).toFixed(1),
                position: 1 + list.filter(x => x[1] > me[1]).length,   // equal scores share a position
                classSize: list.length
            };
        });
        return found ? out : null;
    }

    /* Which session a graduate left at the end of. Same rule as the admin View Results screen:
       the recorded graduationSession; for older records without it, the LAST session the pupil
       has results in (a pupil graduates right after their final session). */
    const graduationCache = new Map();
    async function graduationSessionOf(pupilId, data) {
        const recorded = String((data && data.graduationSession) || '').trim();
        if (recorded) return recorded;
        if (graduationCache.has(pupilId)) return graduationCache.get(pupilId);
        let last = '';
        try {
            const snap = await window.db.collection('results').where('pupilId', '==', pupilId).get();
            snap.forEach(d => { const x = String(d.data().session || '').trim(); if (x > last) last = x; });   // "2025/2026" sorts correctly as text
        } catch (e) { console.warn('Could not infer graduation session for', pupilId, e && e.message); }
        graduationCache.set(pupilId, last);
        return last;
    }
    const graduatedThisSession = async d => (await graduationSessionOf(d.id, d.data())) === S.session.trim();

    function addPupil(map, id, data, suffix) {
        if (map.has(id)) return;
        map.set(id, { id, name: (data.name || 'Unknown') + (suffix || ''), data });
    }

    async function loadRoster() {
        const found = new Map();

        if (S.classId === ALUMNI) {
            // Only pupils who graduated at the END of the selected session
            S.className = 'Alumni (Graduated ' + S.session + ')';
            const alumni = await window.db.collection('pupils').where('status', '==', 'alumni').get();
            await pool(alumni.docs, 12, async d => {
                if (!(await graduatedThisSession(d))) return;
                if (await hasApprovedResults(d.id)) addPupil(found, d.id, d.data());
            });
        } else {
            const cdoc = await window.db.collection('classes').doc(S.classId).get();
            if (!cdoc.exists) throw new Error('This class no longer exists.');
            S.className = cdoc.data().name || '';

            // (a) everyone whose approved results for this term were saved in this class.
            //     The same query gives the class totals, so averages/positions cost nothing extra.
            // All four lookups are sent together
            const [snap, byName, active, alum] = await Promise.all([
                approvedResults({ classId: S.classId }).get(),
                S.className ? approvedResults({ className: S.className }).get() : null,
                window.db.collection('pupils').where('class.id', '==', S.classId).get(),
                S.className
                    ? window.db.collection('pupils').where('status', '==', 'alumni').where('finalClass', '==', S.className).get()
                    : Promise.resolve({ docs: [] })
            ]);
            S.tables.set(S.classId, Promise.resolve(buildTable(snap.docs)));
            const ids = new Set();
            snap.forEach(d => { const pid = d.data().pupilId; if (pid) { ids.add(pid); S.pupilClass.set(pid, S.classId); } });
            // (a2) older results that stored only the class NAME (no class id)
            if (byName) {
                byName.forEach(d => { const x = d.data(); if (!x.classId && x.pupilId) ids.add(x.pupilId); });
            }

            // Current session only: today's pupils of the class with nothing to print are listed in a note.
            // (b) results that name no class at all (oldest data): use the pupil's current class,
            //     or, for a graduate, the final class of the session they left in.
            const cand = active.docs.concat(alum.docs).filter(d => !ids.has(d.id));
            await pool(cand, 6, async d => {
                if (d.data().status === 'alumni' && !(await graduatedThisSession(d))) return;
                const all = await window.db.collection('results').where('pupilId', '==', d.id).where('session', '==', S.session).get();
                const rs = all.docs.map(x => x.data());
                const unplaced = rs.length > 0 && rs.every(x => !x.classId && !x.className);
                const approved = rs.some(x => x.term === S.term && x.status === 'approved');
                if (unplaced && approved) { ids.add(d.id); }
                else if (d.data().status !== 'alumni' && S.session.trim() === String(S.now.session || '').trim()) S.skipped.push(d.data().name || 'Unknown');
            });

            // Everyone who was in this class that session. "(Alumni)" only in the session they graduated.
            const docs = await pupilsByIds(Array.from(ids));
            await pool(docs, 6, async p => {
                const tag = p.data.status === 'alumni' && (await graduatedThisSession({ id: p.id, data: () => p.data })) ? ' (Alumni)' : '';
                addPupil(found, p.id, p.data, tag);
            });
            S.orphans = ids.size - docs.length;
        }

        const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
        S.skipped.sort(collator.compare);
        S.pupils = Array.from(found.values())
            .sort((a, b) => collator.compare(a.name, b.name))
            .map((p, i) => ({ id: p.id, data: p.data, name: p.name, order: i, included: true, status: 'pending', sheets: [], error: '' }));
    }

    /* ══════════════════════════════════════════════════════════════
       4. One pupil's report model (same rules as print-results.js loadReportData)
       ══════════════════════════════════════════════════════════════ */
    async function loadModel(p) {
        let model = null, frozen = false;
        if (!S.isCurrent) {
            try {                                   // a past term is read from its locked snapshot
                const snap = await RF.getSnapshot(p.id, S.session, S.term);
                if (snap) { model = await RF.fillAge(snap, p.id, S.session, S.term, true); frozen = true; }
            } catch (e) { console.warn('Could not read locked report:', e && e.message); }
        }
        if (!model && !S.isCurrent) {
            // Never locked before: lock it now (as the single page does on first view), then read
            // the locked copy back. Locking builds the report itself, so we do not build it twice.
            try {
                const r = await RF.freezePupil(p.id, S.session, S.term,
                    { force: false, source: 'bulk-print', statsFor, pupil: p.data, classCache: S.classCache });
                const snap = await RF.getSnapshot(p.id, S.session, S.term);
                if (snap) { model = snap; frozen = true; if (r.status === 'frozen') S.newlyLocked++; }
            } catch (e) {
                console.warn('Could not lock past report:', e && e.message);
                S.lockFailed++;
            }
        }
        if (!model) model = await RF.buildModel(p.id, S.session, S.term, { statsFor, pupil: p.data, classCache: S.classCache });   // live term, or locking not possible
        return { model, frozen };
    }

    /* ══════════════════════════════════════════════════════════════
       5. Filling the template and copying it into #sheets
       ══════════════════════════════════════════════════════════════ */
    function copyOf(node, p, kind) {
        const c = node.cloneNode(true);
        [c].concat(Array.from(c.querySelectorAll('[id]'))).forEach(n => {
            if (n.id) { n.setAttribute('data-id', n.id); n.removeAttribute('id'); }
        });
        c.hidden = false;
        c.removeAttribute('hidden');
        c.dataset.pupil = p.id;
        c.dataset.order = String(p.order);
        c.dataset.kind  = kind;
        c.dataset.name  = p.name;
        return c;
    }

    /* Rendering uses the ONE template on the page, so it is strictly one pupil at a time. */
    let renderChain = Promise.resolve();
    function renderSheets(p, model, frozen) {
        const job = renderChain.then(async () => {
            R.reset();
            R.render(model, frozen, S.isCurrent);
            await R.signatures(model, frozen);
            const out = [copyOf(el.stage.querySelector('#page-fit'), p, 'report')];
            const cum = el.stage.querySelector('#cum-page-fit');
            if (cum && !cum.hidden) out.push(copyOf(cum, p, 'cumulative'));
            return out;
        });
        renderChain = job.catch(() => {});
        return job;
    }

    function insertSheets(p, nodes) {
        // keep the printed order = the roster order, even when pupils finish loading out of order
        const all = Array.from(el.sheets.children);
        const next = all.find(n => Number(n.dataset.order) > p.order);
        nodes.forEach(n => el.sheets.insertBefore(n, next || null));
        p.sheets = nodes;
        applyView(nodes);
        nodes.forEach(fitContent);
    }

    async function commit(p, res) {
        if (res.error) {
            p.status = 'failed';
            p.error = (res.error && res.error.message) || 'Could not be loaded';
            return;
        }
        if (!res.model.rows || !res.model.rows.length) { p.status = 'empty'; return; }
        try {
            insertSheets(p, await renderSheets(p, res.model, res.frozen));
            p.status = 'ready';
            applyIncluded(p);
        } catch (e) {
            console.error('Could not build the report card for', p.name, e);
            p.status = 'failed';
            p.error = (e && e.message) || 'Could not be built';
        }
    }

    /* ══════════════════════════════════════════════════════════════
       6. Fitting every sheet on its page (same method as the single-pupil page)
       ══════════════════════════════════════════════════════════════ */
    function naturalHeightPx(doc) {
        const prev = doc.style.height;
        doc.style.height = 'auto';
        const h = doc.offsetHeight;
        doc.style.height = prev;
        return h;
    }
    const setRow   = (doc, mm) => doc.style.setProperty('--row-h', mm.toFixed(2) + 'mm');
    const setScale = (doc, s)  => doc.style.setProperty('--fit', s.toFixed(4));

    function fitContent(wrap) {
        const doc = wrap.querySelector('.doc');
        if (!doc || wrap.classList.contains('bp-excluded')) return;
        const H = PAGE_H_MM * MM;
        setScale(doc, 1);

        setRow(doc, ROW_MIN_MM);
        const minH = naturalHeightPx(doc);

        if (minH <= H) {
            let lo = ROW_MIN_MM, hi = ROW_MAX_MM;
            setRow(doc, hi);
            if (naturalHeightPx(doc) <= H) {
                lo = hi;
            } else {
                for (let i = 0; i < 14; i++) {
                    const mid = (lo + hi) / 2;
                    setRow(doc, mid);
                    if (naturalHeightPx(doc) <= H) lo = mid; else hi = mid;
                }
            }
            setRow(doc, lo - 0.05 > ROW_MIN_MM ? lo - 0.05 : lo);
            return;
        }

        setRow(doc, ROW_MIN_MM);
        let s = Math.min(0.99, (H / minH) * 0.99);
        for (let k = 0; k < 40 && s > 0.25; k++) {
            setScale(doc, s);
            if (naturalHeightPx(doc) <= H / s) break;
            s *= 0.985;
        }
    }

    function applyView(list) {
        const avail = Math.max(280, el.sheets.clientWidth || document.documentElement.clientWidth - 16);
        const view  = Math.max(0.2, Math.min(1, avail / (PAGE_W_MM * MM)));
        (list || Array.from(el.sheets.children)).forEach(wrap => {
            const doc = wrap.querySelector('.doc');
            if (!doc) return;
            doc.style.setProperty('--view', view.toFixed(4));
            wrap.style.width  = (PAGE_W_MM * MM * view) + 'px';
            wrap.style.height = (PAGE_H_MM * MM * view) + 'px';
        });
    }

    async function fitAll() {
        if (document.fonts && document.fonts.ready) { try { await document.fonts.ready; } catch (e) {} }
        Array.from(el.sheets.children).forEach(fitContent);
        applyView();
    }

    /* ══════════════════════════════════════════════════════════════
       7. Roster (who to include), notes and the print button
       ══════════════════════════════════════════════════════════════ */
    function applyIncluded(p) {
        const show = p.included && p.status === 'ready';
        p.sheets.forEach(s => {
            const wasHidden = s.classList.contains('bp-excluded');
            s.classList.toggle('bp-excluded', !show);
            if (show && wasHidden) { fitContent(s); applyView([s]); }
        });
    }

    function counts() {
        const ready = S.pupils.filter(p => p.status === 'ready' && p.included);
        const pages = ready.reduce((n, p) => n + p.sheets.length, 0);
        return { cards: ready.length, pages };
    }

    function refreshPrintButton() {
        const c = counts();
        const total = S.pupils.filter(p => p.status === 'ready').length;
        el.rosterCount.textContent = c.cards === total
            ? `All ${total} pupils included`
            : `${c.cards} of ${total} pupils included`;
        if (S.busy) { el.print.disabled = true; return; }
        el.print.disabled = c.cards === 0;
        el.print.textContent = c.cards === 0
            ? 'Nothing to print'
            : `Print ${plural(c.cards, 'report card')} (${plural(c.pages, 'page')})`;
    }

    function renderRoster() {
        const rows = S.pupils.filter(p => p.status === 'ready');
        el.roster.hidden = rows.length === 0;
        el.rosterList.innerHTML = rows.map(p => `
            <label class="bp-pick">
                <input type="checkbox" data-pupil="${esc(p.id)}" ${p.included ? 'checked' : ''}>
                <span class="bp-pick__name">${esc(p.name)}</span>
                <a class="bp-pick__go" href="#" data-go="${esc(p.id)}" title="Show this report card">view</a>
            </label>`).join('');
        refreshPrintButton();
    }

    function renderNotes() {
        const lines = [];
        const failed = S.pupils.filter(p => p.status === 'failed');
        const empty  = S.pupils.filter(p => p.status === 'empty');

        if (failed.length) {
            lines.push(`<div class="bp-note bp-note--bad"><strong>${plural(failed.length, 'report card')} could not be prepared:</strong>
                ${failed.map(p => esc(p.name)).join(', ')}.
                <button type="button" class="bp-link" id="bp-retry">Try again</button></div>`);
        }
        if (S.skipped.length || empty.length) {
            const names = S.skipped.concat(empty.map(p => p.name));
            lines.push(`<div class="bp-note bp-note--warn"><strong>${plural(names.length, 'pupil')} in this class
                ${names.length === 1 ? 'has' : 'have'} no approved results for ${esc(S.term)} and
                ${names.length === 1 ? 'is' : 'are'} not included:</strong> ${names.map(esc).join(', ')}.</div>`);
        }
        if (S.orphans) {
            lines.push(`<div class="bp-note bp-note--warn">${plural(S.orphans, 'pupil')} with results in this class
                ${S.orphans === 1 ? 'is' : 'are'} no longer on file and ${S.orphans === 1 ? 'was' : 'were'} skipped.</div>`);
        }
        if (S.newlyLocked) {
            lines.push(`<div class="bp-note bp-note--info">${plural(S.newlyLocked, 'past report')} ${S.newlyLocked === 1 ? 'was' : 'were'}
                locked while preparing, exactly as happens when each is opened one by one.</div>`);
        }
        if (S.lockFailed) {
            lines.push(`<div class="bp-note bp-note--warn">${plural(S.lockFailed, 'past report')} could not be locked
                (check the Firestore rules for report_snapshots); current data was used for ${S.lockFailed === 1 ? 'it' : 'them'}.</div>`);
        }
        el.notes.innerHTML = lines.join('');
        const retry = $('bp-retry');
        if (retry) retry.addEventListener('click', retryFailed);
    }

    /* ══════════════════════════════════════════════════════════════
       8. Running everything
       ══════════════════════════════════════════════════════════════ */
    async function processPupils(list, label) {
        const results = new Array(list.length);
        let done = 0, next = 0;
        let flushing = Promise.resolve();

        const flush = () => {
            flushing = flushing.then(async () => {
                while (next < list.length && results[next]) {
                    const p = list[next], r = results[next];
                    next++;
                    await commit(p, r);
                    await tick();                       // let the page paint between pupils
                }
            });
            return flushing;
        };

        await pool(list, CONCURRENCY, async (p, i) => {
            try { results[i] = await loadModel(p); }
            catch (e) { results[i] = { error: e }; }
            done++;
            setStatus(`${label} ${done} of ${list.length}…`, 100 * done / list.length);
            await flush();
        });
        await flush();
    }

    async function retryFailed() {
        const list = S.pupils.filter(p => p.status === 'failed');
        if (!list.length) return;
        S.busy = true; el.progress.hidden = false;
        list.forEach(p => { p.status = 'pending'; p.error = ''; });
        refreshPrintButton();
        await processPupils(list, 'Retrying');
        finish();
    }

    function finish() {
        S.busy = false;
        el.progress.hidden = true;
        renderNotes();
        renderRoster();
        const c = counts();
        el.meta.textContent = [
            S.className, S.term, S.session
        ].filter(Boolean).join(' · ') + ` · ${plural(c.cards, 'report card')}, ${plural(c.pages, 'page')}`;
        el.tip.hidden = c.cards === 0;
        if (c.cards === 0) {
            el.empty.hidden = false;
            el.empty.innerHTML = `<h2>Nothing to print</h2>
                <p>No approved results were found for ${esc(S.className || 'this class')} in ${esc(S.term)}, ${esc(S.session)}.
                Results must be approved before they can be printed.</p>
                <a class="bp-btn bp-btn--primary" href="admin.html">Back to admin portal</a>`;
        } else {
            el.empty.hidden = true;
        }
        fitAll();
    }

    async function run() {
        const label = [S.className, S.term, S.session].filter(Boolean).join(' · ');
        el.meta.textContent = label || 'Preparing…';

        if (!S.classId || !S.session || TERMS.indexOf(S.term) < 0) {
            return fail('This link is incomplete',
                'Open this page from the admin portal: View Results, choose a session and class, pick a term, then press "Print Class Results".');
        }

        setStatus('Checking your sign-in…', 3);
        if (!(await requireAdmin())) return;

        setStatus('Loading the report-card layout…', 8);
        // The layout and the class list are fetched side by side
        const layout = loadTemplate().then(bakeWatermark);
        const roster = readSchoolNow().then(() => {
            S.isCurrent = S.session === S.now.session && S.term === S.now.term;
            return loadRoster();
        });
        roster.catch(() => {});   // handled when awaited below
        await layout;

        setStatus('Finding the pupils in this class…', 15);
        await roster;
        R.configure(S.now, S.session, S.term);

        const safe = s => String(s || '').replace(/[\\/:*?"<>|]+/g, '-');
        document.title = `${safe(S.className)} ${safe(S.term)} ${safe(S.session)} Report Cards`;
        el.title.textContent = (S.className || 'Class') + ' — report cards';
        el.meta.textContent = [S.className, S.term, S.session].filter(Boolean).join(' · ');

        if (!S.pupils.length) { finish(); return; }

        if (document.fonts && document.fonts.ready) { try { await document.fonts.ready; } catch (e) {} }
        setStatus(`Preparing 0 of ${S.pupils.length}…`, 18);
        await processPupils(S.pupils, 'Preparing');
        finish();
    }

    /* ══════════════════════════════════════════════════════════════
       9. Screen controls and printing
       ══════════════════════════════════════════════════════════════ */
    el.rosterList.addEventListener('change', e => {
        const box = e.target.closest('input[type="checkbox"][data-pupil]');
        if (!box) return;
        const p = S.pupils.find(x => x.id === box.dataset.pupil);
        if (!p) return;
        p.included = box.checked;
        applyIncluded(p);
        refreshPrintButton();
    });
    el.rosterList.addEventListener('click', e => {
        const go = e.target.closest('[data-go]');
        if (!go) return;
        e.preventDefault();
        const p = S.pupils.find(x => x.id === go.dataset.go);
        if (!p || !p.sheets.length) return;
        if (!p.included) {
            p.included = true;
            const box = el.rosterList.querySelector(`input[data-pupil="${CSS.escape(p.id)}"]`);
            if (box) box.checked = true;
            applyIncluded(p); refreshPrintButton();
        }
        p.sheets[0].scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    function setAll(value) {
        S.pupils.forEach(p => { p.included = value; applyIncluded(p); });
        el.rosterList.querySelectorAll('input[type="checkbox"]').forEach(b => { b.checked = value; });
        refreshPrintButton();
    }
    $('bp-select-all').addEventListener('click', () => setAll(true));
    $('bp-select-none').addEventListener('click', () => setAll(false));

    function imagesReady() {
        const pending = Array.from(el.sheets.querySelectorAll('img')).filter(i => !i.complete);
        if (!pending.length) return Promise.resolve();
        return Promise.race([
            Promise.all(pending.map(i => new Promise(r => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }))),
            new Promise(r => setTimeout(r, 8000))
        ]);
    }

    let printing = false;
    async function doPrint() {
        if (printing || S.busy || el.print.disabled) return;
        printing = true;
        el.print.disabled = true;
        el.print.textContent = 'Preparing…';
        try {
            await fitAll();
            await imagesReady();
            await tick();
            window.print();
        } finally {
            printing = false;
            refreshPrintButton();
        }
    }
    el.print.addEventListener('click', doPrint);

    window.addEventListener('beforeprint', () => { Array.from(el.sheets.children).forEach(fitContent); });
    let resizeTimer = null;
    window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => applyView(), 120); });
    if (document.fonts && document.fonts.addEventListener) {
        document.fonts.addEventListener('loadingdone', () => { if (!S.busy) fitAll(); });
    }

    // Handy for checking the page from the browser console / automated tests.
    window.BulkPrint = { state: S, refit: fitAll };

    run().catch(err => {
        console.error('Bulk print failed:', err);
        fail('The report cards could not be prepared',
            (err && err.message ? err.message : 'Something went wrong.') + ' Please go back and try again.');
    });
})();
