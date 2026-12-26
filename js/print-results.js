/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Print Results JavaScript
 *
 * Version: 9.1.0
 * Date: 2026-12-11
 * (8.4.0: A4-landscape report-card layout — row markup now uses classes
 *  and grade chips; subject-name limit raised; names HTML-escaped.)
 * (8.5.0: third-term cumulative performance sheet.)
 * (8.6.0: signatures are trimmed, enlarged, thickened and darkened so they
 *  print clearly; they are no longer cleared on every term reload.)
 * (9.0.0: LOCKED RECORDS. Only the current term is live; every earlier term
 *  is read from a frozen snapshot (scores, class, teacher, remarks, next-term
 *  date, signatures) made by js/report-freeze.js when the term changed.
 *  Alumni keep their last class, teacher and signature.)
 * (9.1.0: exposes window.ReportCardRender for the bulk class print; signature loaders
 *  return promises. The single-pupil page behaves exactly as before.)
 */
'use strict';

let currentPupilId = null;
let pupilProfile   = null;

let currentSettings = {
    term:           'First Term',
    session:        '',
    resumptionDate: '-'
};

let isInitialized = false;

function getSessionFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const s = params.get('session');
    return (s && s !== 'current') ? s : null;
}

function formatResumptionDate(date) {
    return window.ReportFreeze ? window.ReportFreeze.formatResumption(date) : '-';
}

function escapeHtml(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(s) {
    return escapeHtml(s).replace(/"/g, '&quot;');
}

function classNameToSlug(name) {
    return (name || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/* Signature images are scanned/drawn on a large transparent canvas, so the
   actual handwriting is a small, thin, semi-transparent smudge inside lots of
   empty margin — which is why it printed tiny and faint. Before showing one we:
     1. trim the transparent margins,
     2. upscale it,
     3. thicken the strokes slightly,
     4. recolour it to a solid deep ink-blue and boost its opacity.
   The result is a crisp, dark signature that fills its slot. If anything goes
   wrong (e.g. the browser blocks pixel access) we fall back to the raw image. */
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


function loadSignatureImage(imgId, src) {
    const el = document.getElementById(imgId);
    if (!el) return Promise.resolve();
    el.classList.add('sig-img--hidden');
    el.src = '';

    const show = url => {
        el.src = url;
        el.classList.remove('sig-img--hidden');
    };

    return (imgId.indexOf('headteacher') !== -1 ? enhanceHeadSignature : enhanceSignature)(src).then(show).catch(() => {
        // Fallback: show the original file untouched (if it exists at all).
        return new Promise(resolve => {
            const probe = new Image();
            probe.onload  = () => { show(src); resolve(); };
            probe.onerror = () => { el.src = ''; el.classList.add('sig-img--hidden'); resolve(); };
            probe.src = src;
        });
    });
}


const SIG_IDS = {
    teacher: ['teacher-sig-img', 'cum-teacher-sig-img'],
    head:    ['headteacher-sig-img', 'cum-headteacher-sig-img']
};

function clearSignatures() {
    SIG_IDS.teacher.concat(SIG_IDS.head).forEach(id => {
        const el = document.getElementById(id);
        if (el) { el.src = ''; el.classList.add('sig-img--hidden'); }
    });
}

/* A LOCKED report shows exactly the signature images archived when it was
   locked (report_signatures/{hash}); it never looks at today's signature files.
   Only a LIVE report reads the current files. */
async function showSignatures(model, frozen, token) {
    let teacherSrc = null, headSrc = null;
    if (frozen) {
        const h = model.sigHash || {};
        [teacherSrc, headSrc] = await Promise.all([
            ReportFreeze.loadSignatureByHash(h.teacher),
            ReportFreeze.loadSignatureByHash(h.head)
        ]);
    } else {
        const urls = ReportFreeze.signatureUrls(model.student && model.student.className);
        const [t, h] = await Promise.all([
            urls.teacher ? ReportFreeze.fetchSignatureAsset(urls.teacher) : null,
            ReportFreeze.fetchSignatureAsset(urls.head)
        ]);
        teacherSrc = t ? t.dataUrl : null;
        headSrc    = h ? h.dataUrl : null;
    }
    if (token !== reportToken) return;
    const jobs = [];
    SIG_IDS.teacher.forEach(id => teacherSrc ? jobs.push(loadSignatureImage(id, teacherSrc)) : hideSig(id));
    SIG_IDS.head.forEach(id => headSrc ? jobs.push(loadSignatureImage(id, headSrc)) : hideSig(id));
    await Promise.all(jobs);        // the bulk class print waits here before it copies the sheet
}
function hideSig(id) {
    const el = document.getElementById(id);
    if (el) { el.src = ''; el.classList.add('sig-img--hidden'); }
}


let schoolNow = { term: '', session: '', resumptionDate: '-' };   // what the school is on TODAY
let reportToken = 0;          // newest load wins when the term is switched quickly
let activeModel = null;       // the report currently on screen
let activeFrozen = false;
let isAdminUser = false;

async function initPrintResultsWrapper() {
    firebase.auth().onAuthStateChanged(async user => {
        if (!user) { window.location.href = 'index.html'; return; }

        try {
            // Who is signed in and what the school is on today, asked for together
            const settingsRead = fetchSchoolSettings();
            settingsRead.catch(() => {});   // handled where it is awaited
            const userDoc = await db.collection('users').doc(user.uid).get();
            if (!userDoc.exists) { window.location.href = 'index.html'; return; }

            const userRole = userDoc.data().role;
            if (userRole !== 'admin' && userRole !== 'pupil') {
                window.location.href = 'index.html';
                return;
            }

            const isAdmin   = userRole === 'admin';
            isAdminUser     = isAdmin;
            const urlParams = new URLSearchParams(window.location.search);
            let   resolvedPupilId = null;
            let   foundPupilDoc   = null;

            if (isAdmin) {
                const urlAdmissionNo = urlParams.get('admissionNo');
                const urlPupilId     = urlParams.get('pupilId');

                if (urlAdmissionNo) {
                    try {
                        const snap = await db.collection('pupils')
                            .where('admissionNo', '==', urlAdmissionNo)
                            .limit(1).get();
                        if (!snap.empty) { foundPupilDoc = snap.docs[0]; resolvedPupilId = foundPupilDoc.id; }
                    } catch (e) {
                    }
                } else if (urlPupilId) {
                    resolvedPupilId = urlPupilId;
                }
            } else {
                resolvedPupilId = user.uid;
            }

            currentPupilId = resolvedPupilId;

            if (isAdmin && !currentPupilId) {
                document.body.innerHTML = `
                     <div class="empty-report">
                       <h2>No pupil selected</h2>
                       <p>
                         Use the <strong>View Results</strong> section in the admin portal
                         and click <em>Open Full Report / Print</em>.
                       </p>
                       <a href="admin.html" class="abar-btn abar-btn--solid">Back to admin portal</a>
                     </div>`;
                return;
            }

            if (isAdmin) {
                const bar = document.createElement('div');
                bar.id = 'admin-view-bar';
                bar.className = 'admin-view-bar';
                bar.innerHTML = `
                    <span class="abar-title">Admin view</span>
                    <div class="abar-actions">
                        <span id="admin-lock-tools" class="abar-lock-tools">
                            <button type="button" id="btn-edit-resume" class="abar-btn" title="Correct the 'Next Term Resumes' date on this locked report">Edit next-term date</button>
                            <button type="button" id="btn-relock" class="abar-btn" title="Rebuild this locked report from today's data">Re-lock report</button>
                        </span>
                        <a href="admin.html" class="abar-btn abar-btn--link">Back to admin</a>
                    </div>`;
                document.body.insertBefore(bar, document.body.firstChild);
                const fitBar = () => { document.body.style.paddingTop = bar.offsetHeight + 'px'; };
                fitBar();
                window.addEventListener('resize', fitBar);
                document.getElementById('btn-relock').addEventListener('click', adminRelock);
                document.getElementById('btn-edit-resume').addEventListener('click', adminEditResumption);
            }

            const pupilRead = verifyPupil(currentPupilId, foundPupilDoc);
            pupilRead.catch(() => {});
            await settingsRead;

            const sessionOverride = getSessionFromUrl();
            if (sessionOverride) currentSettings.session = sessionOverride;

            await pupilRead;
            await setupTermSelector();
            updateReportHeader();
            isInitialized = true;
            await loadReportData();

        } catch (err) {
            console.error('Print results could not start:', err);
            window.location.href = 'index.html';
        }
    });
}

// The bulk class print page (print-class.html) loads this file only for its report-card
// renderer (see window.ReportCardRender at the bottom) and runs its own sign-in check.
if (!window.FAHMID_BULK_PRINT) initPrintResultsWrapper();

async function fetchSchoolSettings() {
    try {
        const doc = await db.collection('settings').doc('current').get();
        if (!doc.exists) { return; }
        const data = doc.data();
        currentSettings.term           = data.term           || currentSettings.term;
        currentSettings.session        = data.session        || '';
        currentSettings.resumptionDate = data.resumptionDate || '-';
        schoolNow = {
            term:           currentSettings.term,
            session:        currentSettings.session,
            resumptionDate: currentSettings.resumptionDate
        };
    } catch (error) {
        throw error;
    }
}

async function verifyPupil(uid, known) {
    const doc = known || await db.collection('pupils').doc(uid).get();
    if (!doc.exists) throw new Error('Pupil record not found');
    pupilProfile   = doc.data();
    currentPupilId = doc.id;
}

async function setupTermSelector() {
    const select = document.getElementById('print-term');
    if (!select) { return; }

    // Default term: the school's current term when viewing the current session,
    // otherwise the first term of that session that has approved results.
    let termToSelect = schoolNow.term || currentSettings.term;

    if (currentSettings.session && currentSettings.session !== schoolNow.session) {
        try {
            const snap = await db.collection('results')
                .where('pupilId', '==', currentPupilId)
                .where('session', '==', currentSettings.session)
                .where('status',  '==', 'approved')
                .get();

            const termsWithResults = new Set();
            snap.forEach(doc => {
                const t = doc.data().term;
                if (t) termsWithResults.add(t);
            });
            // Reports older than 10 years are in the Backblaze archive, not in the database.
            if (!termsWithResults.size && window.FahmidArchive && window.FahmidArchive.mayBeArchived(currentSettings.session)) {
                try {
                    const arc = await window.FahmidArchive.getReport(currentPupilId, currentSettings.session);
                    if (arc && arc.terms) Object.keys(arc.terms).forEach(t => termsWithResults.add(t));
                } catch (e) { /* the term list just stays as it was */ }
            }

            const termOrder = ['First Term', 'Second Term', 'Third Term'];
            const firstAvailable = termOrder.find(t => termsWithResults.has(t));
            if (firstAvailable) termToSelect = firstAvailable;
        } catch (e) {
        }
    }

    const newSelect = select.cloneNode(true);
    Array.from(newSelect.options).forEach(o => { o.selected = o.value === termToSelect; });
    select.parentNode.replaceChild(newSelect, select);

    newSelect.addEventListener('change', async e => {
        currentSettings.term = e.target.value;
        updateReportHeader();
        await loadReportData();
    });

    if (newSelect.value !== termToSelect) newSelect.value = termToSelect;

    currentSettings.term = termToSelect;
}

function updateReportHeader() {
    const term    = currentSettings.term    || '';
    const session = currentSettings.session || '';

    setText('header-term-badge', term    || 'Termly Report');
    setText('header-session',    session ? `Session: ${session}` : 'Session –');
}

/* ══════════════════════════════════════════════════════════════════
   LOADING A REPORT — live for the current term, locked for any other
   ══════════════════════════════════════════════════════════════════ */
function lockedOn(model) {
    const t = model && model.frozenAt;
    const d = t && typeof t.toDate === 'function' ? t.toDate() : null;
    return d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

function setLockNote(kind, model) {
    const el = document.getElementById('lock-note');
    const tools = document.getElementById('admin-lock-tools');
    if (tools) tools.style.display = (kind === 'locked' && isAdminUser) ? 'inline-flex' : 'none';
    if (!el) return;
    let text = '', cls = '';
    if (kind === 'locked' && isAdminUser) {
        const when = lockedOn(model);
        text = 'Locked record' + (when ? ' · saved ' + when : '') +
               ' — this report can no longer change, whatever happens to the class, teacher or signatures.';
        cls = 'is-locked';
    } else if (kind === 'live' && isAdminUser) {
        text = "Live report — it follows teachers' edits and locks automatically when the term changes.";
        cls = 'is-live';
    } else if (kind === 'lockfail' && isAdminUser) {
        text = 'This past report could not be locked (check the Firestore rules for report_snapshots). Showing current data.';
        cls = 'is-warn';
    }
    el.hidden = !text;
    el.textContent = text;
    el.className = 'lock-note no-print ' + cls;
}

async function loadReportData() {
    const token = ++reportToken;
    resetTraitsAndRemarks();
    clearSignatures();
    setLockNote('none');
    activeModel = null; activeFrozen = false;

    const tbody = document.getElementById('academic-tbody');
    if (!tbody) return;

    if (!isInitialized || !currentPupilId || !currentSettings.session || !currentSettings.term) {
        tbody.innerHTML = loadingRow();
        let tries = 0;
        while (tries < 100) {
            await sleep(100);
            if (isInitialized && currentPupilId && currentSettings.session && currentSettings.term) break;
            tries++;
        }
        if (token !== reportToken) return;
        if (tries >= 100) {
            tbody.innerHTML = errorRow('Unable to load results. Reload page.');
            return;
        }
    }
    tbody.innerHTML = loadingRow();

    const session = currentSettings.session;
    const term    = currentSettings.term;
    const isCurrent = session === schoolNow.session && term === schoolNow.term;

    let model = null, frozen = false, note = 'none';
    try {
        // 1. A past term is read from its locked snapshot.
        if (!isCurrent) {
            try {
                const snap = await ReportFreeze.getSnapshot(currentPupilId, session, term);
                if (snap) {
                    model = await ReportFreeze.fillAge(snap, currentPupilId, session, term, isAdminUser);
                    frozen = true; note = 'locked';
                }
            } catch (e) {
                console.warn('Could not read locked report:', e && e.message);
            }
        }

        // 2. Past term that was never locked (older data): the first time an
        //    admin opens it, lock it so it can never drift again. Locking builds
        //    the report itself, so it is not built twice.
        if (!model && !isCurrent && isAdminUser) {
            try {
                await ReportFreeze.freezePupil(currentPupilId, session, term, { force: false, source: 'first-view' });
                const snap = await ReportFreeze.getSnapshot(currentPupilId, session, term);
                if (snap) { model = snap; frozen = true; note = 'locked'; }
            } catch (e) {
                console.warn('Could not lock past report:', e && e.message);
                note = 'lockfail';
            }
        }

        // 3. Otherwise build it from live data.
        if (!model) {
            model = await ReportFreeze.buildModel(currentPupilId, session, term);
            if (isCurrent) note = 'live';
        }
    } catch (err) {
        if (token !== reportToken) return;
        tbody.innerHTML = errorRow('Error loading results. Reload page.');
        clearPerformanceSummary();
        return;
    }
    if (token !== reportToken) return;

    activeModel = model; activeFrozen = frozen;
    renderModel(model, frozen, isCurrent);
    setLockNote(note, model);
    showSignatures(model, frozen, token);
}

function renderModel(model, frozen, isCurrent) {
    const st = model.student || {};
    setText('student-name',   st.name        || '-');
    setText('student-age',    ReportFreeze.ageText(st.age));
    setText('admission-no',   st.admissionNo || '-');
    setText('student-class',  st.className   || '-');
    setText('class-teacher',  st.teacherName || '-');

    // "Next Term Resumes": the live date belongs to the current term only.
    // A past term shows the date that was in force when it ended (or "-" if unknown).
    setText('resumption-date', isCurrent
        ? ReportFreeze.formatResumption(schoolNow.resumptionDate)
        : (model.resumption || '-'));

    const tbody = document.getElementById('academic-tbody');
    if (!model.rows || !model.rows.length) {
        tbody.innerHTML = emptyRow(`No approved results for ${model.term}, ${model.session} session`);
        clearPerformanceSummary();
    } else {
        renderResults(model.rows.map(r => ({ ...r })), tbody);
    }

    const a = model.attendance || {};
    setText('times-opened',  typeof a.timesOpened  === 'number' ? a.timesOpened  : '-');
    setText('times-present', typeof a.timesPresent === 'number' ? a.timesPresent : '-');
    setText('times-absent',  typeof a.timesAbsent  === 'number' ? a.timesAbsent  : '-');

    Object.entries(model.traits || {}).forEach(([k, v]) =>
        setText('trait-' + k.toLowerCase(), v !== null && v !== undefined ? v : '-'));
    Object.entries(model.skills || {}).forEach(([k, v]) =>
        setText('skill-' + k.toLowerCase(), v !== null && v !== undefined ? v : '-'));

    const rm = model.remarks || {};
    setText('teacher-remark', rm.teacher || '-');
    setText('head-remark',    rm.head    || '-');

    renderCumulativeFromModel(model);
}

/* ── Admin tools for locked reports ─────────────────────────────── */
async function adminAudit(action, extra) {
    try {
        await db.collection('audit_log').add({
            action, collection: 'report_snapshots',
            documentId: ReportFreeze.snapshotId(currentPupilId, currentSettings.session, currentSettings.term),
            changes: extra || {},
            timestamp: firebase.firestore.FieldValue.serverTimestamp(),
            userId: firebase.auth().currentUser ? firebase.auth().currentUser.uid : null
        });
    } catch (e) { /* bonus */ }
}

async function adminRelock() {
    if (!activeFrozen) return;
    if (!confirm('Re-lock this report from TODAY\'s data?\n\n' +
                 'Use this only to correct a mistake in a past report. Scores, remarks, attendance and the class ' +
                 'will be re-read now (the recorded signatures and next-term date are kept).')) return;
    try {
        await ReportFreeze.refreeze(currentPupilId, currentSettings.session, currentSettings.term);
        await adminAudit('relock_report', { reason: 'admin re-lock' });
        await loadReportData();
    } catch (e) { alert('Could not re-lock: ' + (e && e.message ? e.message : e)); }
}

async function adminEditResumption() {
    if (!activeFrozen) return;
    const cur = (activeModel && activeModel.resumption) || '';
    const v = prompt('"Next Term Resumes" as it should print on this locked report\n(e.g. 8th January, 2027):', cur === '-' ? '' : cur);
    if (v === null) return;
    try {
        await ReportFreeze.setResumption(currentPupilId, currentSettings.session, currentSettings.term, v);
        await adminAudit('edit_locked_resumption', { from: cur, to: v });
        await loadReportData();
    } catch (e) { alert('Could not save: ' + (e && e.message ? e.message : e)); }
}


function normaliseSubject(name) {
    return (name || '').trim().toLowerCase();
}

function renderResults(results, tbody) {
    tbody.innerHTML = '';
    results.sort((a, b) => a.subject.localeCompare(b.subject));

    let totalScore = 0;

    results.forEach(r => {
        const ca    = r.caScore;
        const exam  = r.examScore;
        const score = ca + exam;
        totalScore += score;

        const assignment = r.assignment !== null && r.assignment !== undefined ? r.assignment : null;
        const midterm    = r.midterm    !== null && r.midterm    !== undefined ? r.midterm    : null;
        const project    = r.project    !== null && r.project    !== undefined ? r.project    : null;

        const classAvg  = r.classAverage !== null && r.classAverage !== undefined
            ? Number(r.classAverage).toFixed(1) : null;
        const position  = r.position  !== null && r.position  !== undefined ? r.position  : null;
        const classSize = r.classSize !== null && r.classSize !== undefined ? r.classSize : null;

        let posDisplay = '–';
        if (position !== null && classSize !== null) {
            const t100 = position % 100, t10 = position % 10;
            const suffix = (t100 >= 11 && t100 <= 13) ? 'th'
                         : t10 === 1 ? 'st'
                         : t10 === 2 ? 'nd'
                         : t10 === 3 ? 'rd' : 'th';
            posDisplay = `${position}${suffix}/${classSize}`;
        }

        const grade = getGrade(score);
        const subjectLabel = abbreviateSubject(r.subject);

        tbody.insertAdjacentHTML('beforeend', `
            <tr>
                <td title="${escapeAttr(r.subject)}">${escapeHtml(subjectLabel)}</td>
                <td>${assignment !== null ? assignment : '–'}</td>
                <td>${midterm    !== null ? midterm    : '–'}</td>
                <td>${project    !== null ? project    : '–'}</td>
                <td class="col-ca">${ca}</td>
                <td>${exam}</td>
                <td class="col-total">${score}</td>
                <td>${classAvg  !== null ? classAvg  : '–'}</td>
                <td class="col-pos">${posDisplay}</td>
                <td><span class="gchip grade-${grade}">${grade}</span></td>
                <td class="col-rmk">${getRemark(score)}</td>
            </tr>
        `);
    });

    const subjectCount = results.length;
    const average      = subjectCount > 0 ? (totalScore / subjectCount).toFixed(1) : '0.0';
    const avgGrade     = getGrade(parseFloat(average));
    const classSizeVal = getModalClassSize(results);

    setText('perf-total',      `${totalScore} / ${subjectCount * 100}`);
    setText('perf-subjects',   String(subjectCount));
    setText('perf-avg',        `${average}%`);
    setText('perf-class-size', classSizeVal !== null ? String(classSizeVal) : '–');

    const gradeEl = document.getElementById('perf-grade');
    if (gradeEl) {
        gradeEl.textContent = avgGrade;
        gradeEl.className   = `perf-row__val grade-${avgGrade}`;
        gradeEl.id          = 'perf-grade';
    }
}

function getModalClassSize(results) {
    const freq = {};
    results.forEach(r => {
        if (r.classSize != null) {
            freq[r.classSize] = (freq[r.classSize] || 0) + 1;
        }
    });
    const entries = Object.entries(freq);
    if (entries.length === 0) return null;
    entries.sort((a, b) => b[1] - a[1]);
    return Number(entries[0][0]);
}

function clearPerformanceSummary() {
    setText('perf-total',      '–');
    setText('perf-subjects',   '–');
    setText('perf-avg',        '–');
    setText('perf-class-size', '–');
    const gradeEl = document.getElementById('perf-grade');
    if (gradeEl) {
        gradeEl.textContent = '–';
        gradeEl.className   = 'perf-row__val';
        gradeEl.id          = 'perf-grade';
    }
}

function resetTraitsAndRemarks() {
    // Only the template sheet: the bulk class print keeps finished copies of other pupils' sheets
    // on the same page, and those must not be wiped.
    document.querySelectorAll('#report-doc .trait-value').forEach(el => el.textContent = '-');
    setText('teacher-remark', '-');
    setText('head-remark',    '-');
    setText('times-opened',   '-');
    setText('times-present',  '-');
    setText('times-absent',   '-');
    clearPerformanceSummary();
}

function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function loadingRow() {
    return `<tr><td colspan="11" style="text-align:center;padding:12px;color:var(--ink-3);">
        <div style="width:24px;height:24px;margin:0 auto 6px;border:3px solid #f3f3f3;
             border-top:3px solid var(--blue-deep);border-radius:50%;
             animation:spin 1s linear infinite;"></div>
        Loading results…
    </td></tr>`;
}

function emptyRow(text) {
    return `<tr><td colspan="11" style="text-align:center;padding:12px;color:var(--ink-3);">${text}</td></tr>`;
}

function errorRow(text) {
    return `<tr><td colspan="11" style="text-align:center;padding:12px;color:#dc2626;">${text}</td></tr>`;
}

function getGrade(score) {
    if (score >= 75) return 'A1';
    if (score >= 70) return 'B2';
    if (score >= 65) return 'B3';
    if (score >= 60) return 'C4';
    if (score >= 55) return 'C5';
    if (score >= 50) return 'C6';
    if (score >= 45) return 'D7';
    if (score >= 40) return 'D8';
    return 'F9';
}

function getRemark(score) {
    if (score >= 75) return 'Excellent';
    if (score >= 70) return 'Very Good';
    if (score >= 65) return 'Good';
    if (score >= 60) return 'Credit';
    if (score >= 50) return 'Credit';
    if (score >= 45) return 'Pass';
    if (score >= 40) return 'Pass';
    return 'Fail';
}


/* ══════════════════════════════════════════════════════════════════
   CUMULATIVE PERFORMANCE REPORT — third term only
   A second A4 sheet summarising the pupil's whole session:
   each subject across the three terms, session averages and grades,
   strongest / weakest term, best / weakest / most-improved subject,
   overall progress and session attendance.
   ══════════════════════════════════════════════════════════════════ */
const TERM_LIST  = ['First Term', 'Second Term', 'Third Term'];
const TERM_SHORT = { 'First Term': '1st Term', 'Second Term': '2nd Term', 'Third Term': '3rd Term' };
let cumToken = 0;

function round1(n) { return Math.round(n * 10) / 10; }
function fmt1(n)   { return (Math.round(n * 10) / 10).toFixed(1); }
function signed(n) {
    const v = Math.round(n);
    if (v > 0) return `+${v}`;
    if (v < 0) return `−${Math.abs(v)}`;
    return '0';
}


function renderCumulativeFromModel(model) {
    const wrap = document.getElementById('cum-page-fit');
    if (!wrap) return;
    cumToken++;
    const c = model.cumulative;
    if (model.term !== 'Third Term' || !c || !c.byTerm || !(c.byTerm['Third Term'] || []).length) {
        wrap.hidden = true;
        return;
    }
    try {
        const m = buildCumulativeModel(c.byTerm, c.attendance || []);
        if (!m) { wrap.hidden = true; return; }
        renderCumulative(m);
        wrap.hidden = false;
    } catch (err) {
        wrap.hidden = true;
    }
}

function buildCumulativeModel(byTerm, attDocs) {
    // --- per-term averages ---------------------------------------
    const termAvg = {};
    const termsWithData = [];
    TERM_LIST.forEach(t => {
        const rows = byTerm[t];
        if (rows.length) {
            termAvg[t] = rows.reduce((a, r) => a + r.total, 0) / rows.length;
            termsWithData.push(t);
        } else {
            termAvg[t] = null;
        }
    });

    // --- per-subject across the terms ----------------------------
    const map = new Map();
    TERM_LIST.forEach(t => {
        byTerm[t].forEach(r => {
            const key = normaliseSubject(r.subject);
            if (!map.has(key)) map.set(key, { name: r.subject, scores: {} });
            map.get(key).scores[t] = r.total;
        });
    });

    const subjects = Array.from(map.values()).map(sub => {
        const got = TERM_LIST.filter(t => typeof sub.scores[t] === 'number');
        const avg = got.reduce((a, t) => a + sub.scores[t], 0) / got.length;
        const first = sub.scores['First Term'];
        const third = sub.scores['Third Term'];
        const change = (typeof first === 'number' && typeof third === 'number') ? third - first : null;
        return {
            name:   sub.name,
            label:  abbreviateSubject(sub.name),
            t1: first, t2: sub.scores['Second Term'], t3: third,
            avg, grade: getGrade(avg), remark: getRemark(avg), change
        };
    }).sort((a, b) => a.label.localeCompare(b.label));

    // --- session-level figures -----------------------------------
    const sessionAvg = termsWithData.reduce((a, t) => a + termAvg[t], 0) / termsWithData.length;

    let strongest = null, weakest = null;
    termsWithData.forEach(t => {
        if (strongest === null || termAvg[t] > termAvg[strongest]) strongest = t;
        if (weakest   === null || termAvg[t] < termAvg[weakest])   weakest   = t;
    });
    const allEqual = termsWithData.length < 2 ||
        round1(termAvg[strongest]) === round1(termAvg[weakest]);

    let progress = null;
    if (termAvg['First Term'] !== null && termAvg['Third Term'] !== null) {
        progress = termAvg['Third Term'] - termAvg['First Term'];
    }

    let best = null, worst = null, improved = null;
    subjects.forEach(s => {
        if (best === null  || s.avg > best.avg)  best = s;
        if (worst === null || s.avg < worst.avg) worst = s;
        if (s.change !== null && s.change > 0 && (improved === null || s.change > improved.change)) improved = s;
    });

    // --- session attendance --------------------------------------
    let opened = 0, present = 0, absent = 0, attSeen = false;
    attDocs.forEach(d => {
        if (!d) return;
        if (typeof d.timesOpened  === 'number') { opened  += d.timesOpened;  attSeen = true; }
        if (typeof d.timesPresent === 'number') { present += d.timesPresent; attSeen = true; }
        if (typeof d.timesAbsent  === 'number') { absent  += d.timesAbsent;  attSeen = true; }
    });

    return {
        termAvg, termsWithData, subjects, sessionAvg,
        strongest, weakest, allEqual, progress, best, worst, improved,
        attendance: attSeen ? { opened, present, absent } : null
    };
}

function renderCumulative(m) {
    // Pupil identity, copied from the main sheet.
    const copy = (to, from) => {
        const src = document.getElementById(from);
        setText(to, src ? src.textContent : '-');
    };
    copy('cum-name',       'student-name');
    copy('cum-adm',        'admission-no');
    copy('cum-class',      'student-class');
    copy('cum-age',        'student-age');
    copy('cum-session',    'header-session');
    copy('cum-resumption', 'resumption-date');

    setText('cum-basis', m.termsWithData.length === 3
        ? 'Based on all 3 terms'
        : `Based on ${m.termsWithData.length} of 3 terms`);

    // Table.
    const tbody = document.getElementById('cum-tbody');
    tbody.innerHTML = '';
    m.subjects.forEach(s => {
        const cell = v => (typeof v === 'number' ? v : '–');
        const chg  = s.change === null ? '–' : signed(s.change);
        tbody.insertAdjacentHTML('beforeend', `
            <tr>
                <td title="${escapeAttr(s.name)}">${escapeHtml(s.label)}</td>
                <td>${cell(s.t1)}</td>
                <td>${cell(s.t2)}</td>
                <td>${cell(s.t3)}</td>
                <td class="col-total">${fmt1(s.avg)}</td>
                <td><span class="gchip grade-${s.grade}">${s.grade}</span></td>
                <td class="col-rmk">${s.remark}</td>
                <td class="col-chg">${chg}</td>
            </tr>
        `);
    });

    // Summary tiles.
    const sessGrade = getGrade(m.sessionAvg);
    setText('cum-avg',      `${fmt1(m.sessionAvg)}%`);
    setText('cum-subjects', String(m.subjects.length));
    const g = document.getElementById('cum-grade');
    if (g) { g.textContent = sessGrade; g.className = `perf-row__val grade-${sessGrade}`; }

    const a = m.attendance;
    if (a) {
        setText('cum-opened',  a.opened);
        setText('cum-present', a.present);
        setText('cum-absent',  a.absent);
        setText('cum-att-pct', a.opened > 0 ? `${fmt1((a.present / a.opened) * 100)}%` : '–');
    } else {
        ['cum-opened', 'cum-present', 'cum-absent', 'cum-att-pct'].forEach(id => setText(id, '–'));
    }

    // Term bars.
    const bars = document.getElementById('cum-bars');
    bars.innerHTML = TERM_LIST.map(t => {
        const v = m.termAvg[t];
        const isBest = !m.allEqual && t === m.strongest;
        const h = v === null ? 0 : Math.max(2, Math.min(100, v));
        return `
            <div class="bar${isBest ? ' is-best' : ''}">
                <div class="bar__val">${v === null ? '–' : fmt1(v) + '%'}</div>
                <div class="bar__track"><div class="bar__fill" style="height:${h}%"></div></div>
                <div class="bar__lbl">${TERM_SHORT[t]}</div>
                <div class="bar__tag">${isBest ? 'Strongest' : '&nbsp;'}</div>
            </div>`;
    }).join('');

    // Highlights (one line each: bold value, grey detail).
    const two = (main, detail) => `${escapeHtml(main)}<span class="hl-row__sub">${escapeHtml(detail)}</span>`;
    const setHtml = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };

    if (m.allEqual) {
        setHtml('cum-strongest', m.termsWithData.length < 2
            ? two(TERM_SHORT[m.strongest], `${fmt1(m.termAvg[m.strongest])}% (only term on record)`)
            : two('Consistent', 'same average every term'));
        setHtml('cum-weakest', '\u2013');
    } else {
        setHtml('cum-strongest', two(TERM_SHORT[m.strongest], `${fmt1(m.termAvg[m.strongest])}%`));
        setHtml('cum-weakest',   two(TERM_SHORT[m.weakest],   `${fmt1(m.termAvg[m.weakest])}%`));
    }

    if (m.progress === null) {
        setHtml('cum-progress', '\u2013');
    } else if (Math.abs(m.progress) < 0.5) {
        setHtml('cum-progress', two('Steady', 'same as 1st term'));
    } else {
        setHtml('cum-progress', two(m.progress > 0 ? 'Improved' : 'Declined',
            `${m.progress > 0 ? '+' : '\u2212'}${fmt1(Math.abs(m.progress))} pts vs 1st term`));
    }

    if (m.subjects.length > 1) {
        setHtml('cum-best', two(m.best.label,  `${fmt1(m.best.avg)}% \u00b7 ${m.best.grade}`));
        setHtml('cum-weak', two(m.worst.label, `${fmt1(m.worst.avg)}% \u00b7 ${m.worst.grade}`));
    } else {
        setHtml('cum-best', m.best ? two(m.best.label, `${fmt1(m.best.avg)}% \u00b7 ${m.best.grade}`) : '\u2013');
        setHtml('cum-weak', '\u2013');
    }
    setHtml('cum-improved', m.improved
        ? two(m.improved.label, `${signed(m.improved.change)} marks`)
        : '\u2013');
}

const _spinStyle = document.createElement('style');
_spinStyle.textContent = '@keyframes spin{0%{transform:rotate(0)}100%{transform:rotate(360deg)}}';
document.head.appendChild(_spinStyle);


/* ══════════════════════════════════════════════════════════════════
   RENDERER FOR THE BULK CLASS PRINT (print-class.html)
   Fills the ONE report-card template on the page with a report model,
   exactly as the single-pupil page does, so a bulk-printed card is
   identical to the card an admin sees for that pupil. The bulk page
   copies the filled template once per pupil.
   ══════════════════════════════════════════════════════════════════ */
window.ReportCardRender = {
    /* what the school is on TODAY: { term, session, resumptionDate } */
    configure(now, session, term) {
        schoolNow = {
            term:           now.term || '',
            session:        now.session || '',
            resumptionDate: now.resumptionDate || '-'
        };
        currentSettings.term           = term;
        currentSettings.session        = session;
        currentSettings.resumptionDate = schoolNow.resumptionDate;
        isAdminUser = true;
        updateReportHeader();
    },
    reset() {
        reportToken++;
        resetTraitsAndRemarks();
        clearSignatures();
    },
    render(model, frozen, isCurrent) {
        renderModel(model, frozen, isCurrent);
    },
    signatures(model, frozen) {
        return showSignatures(model, frozen, reportToken);
    }
};
