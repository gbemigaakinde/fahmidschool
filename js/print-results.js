/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Print Results JavaScript
 *
 * Version: 8.6.0
 * Date: 2026-12-11
 * (8.4.0: A4-landscape report-card layout — row markup now uses classes
 *  and grade chips; subject-name limit raised; names HTML-escaped.)
 * (8.5.0: third-term cumulative performance sheet.)
 * (8.6.0: signatures are trimmed, enlarged, thickened and darkened so they
 *  print clearly; they are no longer cleared on every term reload.)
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
    if (!date || !(date instanceof Date) || isNaN(date)) return '-';
    const day   = date.getDate();
    const year  = date.getFullYear();
    const monthNames = [
        'January','February','March','April','May','June',
        'July','August','September','October','November','December'
    ];
    const month = monthNames[date.getMonth()];
    const suffix =
        day === 1 || day === 21 || day === 31 ? 'st' :
        day === 2 || day === 22               ? 'nd' :
        day === 3 || day === 23               ? 'rd' : 'th';
    return `${day}${suffix} ${month}, ${year}`;
}

function abbreviateSubject(name) {
    if (!name) return '-';

    const cleanName = name.trim().toLowerCase().replace(/\s+/g, ' ');

    const abbr = {
        'christian religious knowledge': 'C.R.K',
        'christian religious studies':   'C.R.S',
        'islamic religious knowledge':   'I.R.K',
        'islamic religious studies':     'I.R.S',
        'social studies':                'Social Studies',
        'physical and health education': 'P.H.E',
        'physical education':            'Phys. Edu.',
        'health education':              'Health Edu.',
        'cultural and creative arts':    'C.C.A',
        'creative arts':                 'Creative Arts',
        'basic science and technology':  'Basic Sci. & Tech.',
        'basic science':                 'Basic Science',
        'basic technology':              'Basic Tech.',
        'agricultural science':          'Agric. Science',
        'computer studies':              'Computer Stud.',
        'information technology':        'ICT',
        'civic education':               'Civic Edu.',
        'home economics':                'Home Econ.',
        'vocational aptitude':           'Vocational Apt.',
        'quantitative reasoning':        'Quant. Reasoning',
        'verbal reasoning':              'Verbal Reasoning',
        'english language':              'English Lang.',
        'literature in english':         'Literature',
        'business studies':              'Business Stud.'
    };

    if (abbr[cleanName]) return abbr[cleanName];

    // The subject column is wider in the landscape layout.
    if (name.length > 26) {
        return name.substring(0, 23) + '...';
    }

    return name;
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

function loadSignatureImage(imgId, src) {
    const el = document.getElementById(imgId);
    if (!el) return;
    el.classList.add('sig-img--hidden');
    el.src = '';

    const show = url => {
        el.src = url;
        el.classList.remove('sig-img--hidden');
    };

    enhanceSignature(src).then(show).catch(() => {
        // Fallback: show the original file untouched (if it exists at all).
        const probe = new Image();
        probe.onload  = () => show(src);
        probe.onerror = () => { el.src = ''; el.classList.add('sig-img--hidden'); };
        probe.src = src;
    });
}

function loadSignatures(className) {
    const slug = classNameToSlug(className);
    if (slug) {
        ['teacher-sig-img', 'cum-teacher-sig-img'].forEach(id =>
            loadSignatureImage(id, `images/teacher-signature/${slug}.png`));
    }
    ['headteacher-sig-img', 'cum-headteacher-sig-img'].forEach(id =>
        loadSignatureImage(id, 'images/headteacher-signature/signature.png'));
}

function clearSignatures() {
    ['teacher-sig-img', 'headteacher-sig-img', 'cum-teacher-sig-img', 'cum-headteacher-sig-img'].forEach(id => {
        const el = document.getElementById(id);
        if (el) { el.src = ''; el.classList.add('sig-img--hidden'); }
    });
}

async function initPrintResultsWrapper() {
    firebase.auth().onAuthStateChanged(async user => {
        if (!user) { window.location.href = 'index.html'; return; }

        try {
            const userDoc = await db.collection('users').doc(user.uid).get();
            if (!userDoc.exists) { window.location.href = 'index.html'; return; }

            const userRole = userDoc.data().role;
            if (userRole !== 'admin' && userRole !== 'pupil') {
                window.location.href = 'index.html';
                return;
            }

            const isAdmin   = userRole === 'admin';
            const urlParams = new URLSearchParams(window.location.search);
            let   resolvedPupilId = null;

            if (isAdmin) {
                const urlAdmissionNo = urlParams.get('admissionNo');
                const urlPupilId     = urlParams.get('pupilId');

                if (urlAdmissionNo) {
                    try {
                        const snap = await db.collection('pupils')
                            .where('admissionNo', '==', urlAdmissionNo)
                            .limit(1).get();
                        if (!snap.empty) resolvedPupilId = snap.docs[0].id;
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
                    <div style="display:flex;flex-direction:column;align-items:center;
                                justify-content:center;min-height:80vh;font-family:sans-serif;
                                color:#374151;text-align:center;padding:2rem;">
                      <div style="font-size:3rem;margin-bottom:1rem;">🔍</div>
                      <h2 style="margin:0 0 .5rem;">No Pupil Selected</h2>
                      <p style="color:#6b7280;margin-bottom:1.5rem;">
                        Use the <strong>View Results</strong> section in the admin portal
                        and click <em>Open Full Report / Print</em>.
                      </p>
                      <a href="admin.html"
                         style="background:#00B2FF;color:white;padding:.6rem 1.4rem;
                                border-radius:6px;text-decoration:none;font-weight:600;">
                        ← Back to Admin Portal
                      </a>
                    </div>`;
                return;
            }

            if (isAdmin) {
                const bar = document.createElement('div');
                bar.id = 'admin-view-bar';
                bar.style.cssText =
                    'position:fixed;top:0;left:0;right:0;z-index:9999;' +
                    'background:#1e40af;color:white;padding:10px 20px;' +
                    'display:flex;align-items:center;justify-content:space-between;' +
                    'font-family:sans-serif;font-size:14px;font-weight:600;' +
                    'box-shadow:0 2px 8px rgba(0,0,0,.25);';
                bar.innerHTML = `
                    <span>🔐 Admin View</span>
                    <div style="display:flex;gap:12px;align-items:center;">
                        <button onclick="window.print()"
                            style="background:rgba(255,255,255,.2);border:none;color:white;
                                   padding:6px 14px;border-radius:4px;cursor:pointer;
                                   font-weight:600;font-size:13px;">🖨️ Print</button>
                        <a href="admin.html"
                            style="background:rgba(255,255,255,.2);color:white;
                                   padding:6px 14px;border-radius:4px;text-decoration:none;
                                   font-weight:600;font-size:13px;">← Back to Admin</a>
                    </div>`;
                document.body.insertBefore(bar, document.body.firstChild);
                document.body.style.paddingTop = '48px';
                const ps = document.createElement('style');
                ps.textContent = '@media print{#admin-view-bar{display:none!important}body{padding-top:0!important}}';
                document.head.appendChild(ps);
            }

            await fetchSchoolSettings();

            const sessionOverride = getSessionFromUrl();
            if (sessionOverride) currentSettings.session = sessionOverride;

            await fetchPupilProfile(currentPupilId);
            await setupTermSelector();
            updateReportHeader();
            isInitialized = true;
            await loadReportData();

        } catch (err) {
            window.location.href = 'index.html';
        }
    });
}

initPrintResultsWrapper();

async function fetchSchoolSettings() {
    try {
        const doc = await db.collection('settings').doc('current').get();
        if (!doc.exists) { return; }
        const data = doc.data();
        currentSettings.term           = data.term           || currentSettings.term;
        currentSettings.session        = data.session        || '';
        currentSettings.resumptionDate = data.resumptionDate || '-';
    } catch (error) {
        throw error;
    }
}

async function fetchPupilProfile(uid) {
    try {
        const doc = await db.collection('pupils').doc(uid).get();
        if (!doc.exists) throw new Error('Pupil record not found');

        pupilProfile   = doc.data();
        currentPupilId = doc.id;

        setText('student-name',   pupilProfile.name        || '-');
        setText('student-gender', pupilProfile.gender      || '-');
        setText('admission-no',   pupilProfile.admissionNo || '-');

        let classId   = null;
        let className = '-';

        if (pupilProfile.class) {
            if (typeof pupilProfile.class === 'object') {
                classId   = pupilProfile.class.id   || null;
                className = pupilProfile.class.name || '-';
            } else if (typeof pupilProfile.class === 'string') {
                className = pupilProfile.class;
                try {
                    const classSnap = await db.collection('classes')
                        .where('name', '==', className).limit(1).get();
                    if (!classSnap.empty) {
                        classId   = classSnap.docs[0].id;
                        className = classSnap.docs[0].data().name || className;
                    }
                } catch (e) {
                }
            }
        }

        pupilProfile._resolvedClassId   = classId;
        pupilProfile._resolvedClassName = className;

        setText('student-class', className);

        let teacherName = '-';
        if (classId) {
            try {
                const classDoc = await db.collection('classes').doc(classId).get();
                if (classDoc.exists) {
                    const cd = classDoc.data();
                    if (cd.teacherName) {
                        teacherName = cd.teacherName;
                    } else if (cd.teacherId) {
                        const td = await db.collection('teachers').doc(cd.teacherId).get();
                        if (td.exists) teacherName = td.data().name || '-';
                    }
                }
            } catch (e) {
            }
        }

        setText('class-teacher', teacherName);
        loadSignatures(className);

    } catch (error) {
        throw error;
    }
}

async function setupTermSelector() {
    const select = document.getElementById('print-term');
    if (!select) { return; }

    const urlSession = getSessionFromUrl();
    const isHistoricalSession = !!urlSession;

    let termToSelect = currentSettings.term;

    if (isHistoricalSession) {
        try {
            const snap = await db.collection('results')
                .where('pupilId', '==', currentPupilId)
                .where('session', '==', urlSession)
                .where('status',  '==', 'approved')
                .get();

            const termsWithResults = new Set();
            snap.forEach(doc => {
                const t = doc.data().term;
                if (t) termsWithResults.add(t);
            });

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

    const urlSession = getSessionFromUrl();
    if (urlSession) {
        setText('resumption-date', '-');
    } else if (currentSettings.resumptionDate?.toDate) {
        setText('resumption-date',
            formatResumptionDate(currentSettings.resumptionDate.toDate()));
    } else if (currentSettings.resumptionDate instanceof Date) {
        setText('resumption-date',
            formatResumptionDate(currentSettings.resumptionDate));
    } else {
        setText('resumption-date', currentSettings.resumptionDate || '-');
    }
}

async function loadReportData() {
    resetTraitsAndRemarks();
    try {
        await Promise.all([
            loadAcademicResults(),
            loadAttendance(),
            loadBehavioralTraits(),
            loadPsychomotorSkills(),
            loadRemarks()
        ]);
        // Third term only: whole-session summary (second sheet).
        await loadCumulativeReport();
    } catch (error) {
    }
}

async function loadAcademicResults() {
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
        if (tries >= 100) {
            tbody.innerHTML = errorRow('Unable to load results. Reload page.');
            clearPerformanceSummary();
            return;
        }
    }

    tbody.innerHTML = loadingRow();
    clearPerformanceSummary();

    try {
        const TARGET_TERM    = currentSettings.term;
        const TARGET_SESSION = currentSettings.session;

        const mySnap = await db.collection('results')
            .where('pupilId', '==', currentPupilId)
            .where('term',    '==', TARGET_TERM)
            .where('session', '==', TARGET_SESSION)
            .where('status',  '==', 'approved')
            .get();

        if (mySnap.empty) {
            tbody.innerHTML = emptyRow(
                `No approved results for ${TARGET_TERM}, ${TARGET_SESSION} session`
            );
            clearPerformanceSummary();
            return;
        }

        const myResults = [];
        mySnap.forEach(doc => {
            const d = doc.data();
            myResults.push({
                subject:    d.subject    || 'Unknown Subject',
                assignment: typeof d.assignment === 'number' ? d.assignment : null,
                midterm:    typeof d.midterm    === 'number' ? d.midterm    : null,
                project:    typeof d.project    === 'number' ? d.project    : null,
                caScore:    typeof d.caScore    === 'number' ? d.caScore    : 0,
                examScore:  typeof d.examScore  === 'number' ? d.examScore  : 0,
                _classId:   d.classId || null,
            });
        });

        // Class average and position are worked out on the school server,
        // so no pupil's browser ever downloads classmates' scores.
        let classStats = {};
        try {
            const res = await window.FahmidAPI.post('/results/class-stats', {
                pupilId: currentPupilId,
                session: TARGET_SESSION,
                term:    TARGET_TERM
            });
            classStats = res.stats || {};
        } catch (statsError) {
            classStats = {};
        }

        const enrichedResults = myResults.map(r => {
            const st = classStats[normaliseSubject(r.subject)];
            return st
                ? { ...r, classAverage: st.classAverage, position: st.position, classSize: st.classSize }
                : { ...r, classAverage: null, position: null, classSize: null };
        });

        renderResults(enrichedResults, tbody);

    } catch (err) {
        tbody.innerHTML = errorRow('Error loading results. Reload page.');
        clearPerformanceSummary();
    }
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
            const suffix = position === 1 ? 'st'
                         : position === 2 ? 'nd'
                         : position === 3 ? 'rd' : 'th';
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

async function loadAttendance() {
    if (!currentPupilId || !currentSettings.term || !currentSettings.session) return;
    const encodedSession = currentSettings.session.replace(/\//g, '-');
    const docId = `${currentPupilId}_${encodedSession}_${currentSettings.term}`;
    try {
        const doc = await db.collection('attendance').doc(docId).get();
        const d   = doc.exists ? doc.data() : {};
        setText('times-opened',  typeof d.timesOpened  === 'number' ? d.timesOpened  : '-');
        setText('times-present', typeof d.timesPresent === 'number' ? d.timesPresent : '-');
        setText('times-absent',  typeof d.timesAbsent  === 'number' ? d.timesAbsent  : '-');
    } catch (e) {
    }
}

async function loadBehavioralTraits()  { await loadKeyedCollection('behavioral_traits',  'trait-'); }
async function loadPsychomotorSkills() { await loadKeyedCollection('psychomotor_skills', 'skill-'); }

async function loadKeyedCollection(collection, prefix) {
    if (!currentPupilId || !currentSettings.term || !currentSettings.session) return;
    const encodedSession = currentSettings.session.replace(/\//g, '-');
    const docId = `${currentPupilId}_${encodedSession}_${currentSettings.term}`;
    try {
        const doc = await db.collection(collection).doc(docId).get();
        if (!doc.exists) return;
        const data = doc.data();
        const skip = new Set(['pupilId','term','teacherId','updatedAt','session',
                              'sessionStartYear','sessionEndYear','sessionTerm']);
        Object.entries(data).forEach(([k, v]) => {
            if (skip.has(k)) return;
            setText(prefix + k.toLowerCase(), v !== null && v !== undefined ? v : '-');
        });
    } catch (e) {
    }
}

async function loadRemarks() {
    if (!currentPupilId || !currentSettings.term || !currentSettings.session) return;
    const encodedSession = currentSettings.session.replace(/\//g, '-');
    const docId = `${currentPupilId}_${encodedSession}_${currentSettings.term}`;
    try {
        const doc  = await db.collection('remarks').doc(docId).get();
        const data = doc.exists ? doc.data() : {};
        setText('teacher-remark', typeof data.teacherRemark === 'string' ? data.teacherRemark : '-');
        setText('head-remark',    typeof data.headRemark    === 'string' ? data.headRemark    : '-');
    } catch (e) {
    }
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
    document.querySelectorAll('.trait-value').forEach(el => el.textContent = '-');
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
    return `<tr><td colspan="11" style="text-align:center;padding:12px;color:#dc2626;">⚠️ ${text}</td></tr>`;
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

async function loadCumulativeReport() {
    const wrap = document.getElementById('cum-page-fit');
    if (!wrap) return;

    const token = ++cumToken;

    if (currentSettings.term !== 'Third Term' || !currentPupilId || !currentSettings.session) {
        wrap.hidden = true;
        return;
    }

    try {
        const snap = await db.collection('results')
            .where('pupilId', '==', currentPupilId)
            .where('session', '==', currentSettings.session)
            .where('status',  '==', 'approved')
            .get();

        const encodedSession = currentSettings.session.replace(/\//g, '-');
        const attDocs = await Promise.all(TERM_LIST.map(t =>
            db.collection('attendance')
                .doc(`${currentPupilId}_${encodedSession}_${t}`)
                .get()
                .catch(() => null)
        ));

        // A newer request (term switched meanwhile) supersedes this one.
        if (token !== cumToken) return;

        const byTerm = { 'First Term': [], 'Second Term': [], 'Third Term': [] };
        snap.forEach(doc => {
            const d = doc.data();
            if (!byTerm[d.term]) return;
            const ca   = typeof d.caScore   === 'number' ? d.caScore   : 0;
            const exam = typeof d.examScore === 'number' ? d.examScore : 0;
            byTerm[d.term].push({ subject: d.subject || 'Unknown Subject', total: ca + exam });
        });

        // Third-term results must exist, otherwise there is nothing to sum up.
        const model = byTerm['Third Term'].length ? buildCumulativeModel(byTerm, attDocs) : null;
        if (!model) { wrap.hidden = true; return; }

        renderCumulative(model);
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
    attDocs.forEach(doc => {
        if (!doc || !doc.exists) return;
        const d = doc.data() || {};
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
    copy('cum-gender',     'student-gender');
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
