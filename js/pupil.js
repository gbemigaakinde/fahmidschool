/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Pupil Portal JavaScript
 * @version 4.4.0
 * @date 2026-01-10
 */

'use strict';

let currentPupilId = null;
let currentPupilData = null;
let currentClassInfo = null;

let pupilListener = null;
let classListener = null;

// ── Skeleton loading states ──────────────────────────────────────────────
// Each one is drawn with the same markup as the real content, so nothing moves
// when the data arrives. Sizes come from what this device saw last time.
const PP_SK_KEY = 'fahmid_pp_sk';

function ppSkMemory() {
    try { return JSON.parse(localStorage.getItem(PP_SK_KEY) || '{}') || {}; } catch (e) { return {}; }
}
function ppSkRemember(patch) {
    try { localStorage.setItem(PP_SK_KEY, JSON.stringify(Object.assign(ppSkMemory(), patch))); } catch (e) { /* optional */ }
}
function ppSk(w) {
    return `<span class="tp-sk" style="width:${w}em" aria-hidden="true">&nbsp;</span>`;
}
window.ppSkMemory = ppSkMemory;
window.ppSkRemember = ppSkRemember;
window.ppSk = ppSk;

/** The results card: the open term panel with its table, plus any collapsed terms. */
function ppResultsSkeleton() {
    const mem = ppSkMemory();
    const rows = Math.min(Math.max(mem.subjects || 8, 1), 20);
    const terms = Math.min(Math.max(mem.terms || 1, 1), 3);
    const widths = [6.5, 5, 7.5, 4.5, 6, 5.5, 7, 4];
    const bodyRows = Array.from({ length: rows }, (_, i) => `
        <tr>
            <td><strong>${ppSk(widths[i % widths.length])}</strong></td>
            <td style="text-align:center;">${ppSk(1.6)}</td>
            <td style="text-align:center;">${ppSk(1.6)}</td>
            <td style="text-align:center;font-weight:bold;">${ppSk(2)}</td>
            <td style="text-align:center;">${ppSk(1.8)}</td>
        </tr>`).join('');
    const panel = (i, open) => `
        <section class="term-panel${open ? ' is-open' : ''}" style="pointer-events:none;">
            <h3 class="term-panel__heading">
                <button type="button" class="term-panel__toggle" tabindex="-1" aria-expanded="${open}">
                    <span class="term-panel__title">
                        <span class="term-panel__name">${ppSk(7)}</span>
                        <span class="term-panel__meta">${ppSk(5)}</span>
                    </span>
                    <span class="term-panel__score">
                        <span class="term-panel__average">${ppSk(3.5)}</span>
                        <span class="term-panel__grade">${ppSk(4.5)}</span>
                    </span>
                    <i data-lucide="chevron-down" class="term-panel__chevron" aria-hidden="true"></i>
                </button>
            </h3>
            <div class="term-panel__body"><div class="term-panel__inner">
                ${open ? `
                <table class="results-table">
                    <thead><tr>
                        <th scope="col">SUBJECT</th><th scope="col">CA (40)</th><th scope="col">EXAM (60)</th>
                        <th scope="col">TOTAL (100)</th><th scope="col">GRADE</th>
                    </tr></thead>
                    <tbody>${bodyRows}
                        <tr class="summary-row"><td colspan="3"><strong>TOTAL SCORE</strong></td><td colspan="2"><strong>${ppSk(6)}</strong></td></tr>
                        <tr class="summary-row"><td colspan="3"><strong>AVERAGE</strong></td><td colspan="2"><strong>${ppSk(6.5)}</strong></td></tr>
                    </tbody>
                </table>` : ''}
            </div></div>
        </section>`;
    return `<div aria-busy="true" aria-label="Loading results">${Array.from({ length: terms }, (_, i) => panel(i, i === terms - 1)).join('')}</div>`;
}

/** Loading placeholder for the payment list, shaped like the real rows. */
function ppHistorySkeleton() {
    const row = `<div class="pf-tx"><div class="pf-what"><span class="pf-amt">${ppSk(5)}</span><span>${ppSk(16)}</span></div></div>`;
    return row + row;
}

/** Loading placeholder for the whole fees card. */
function ppFeeSkeleton() {
    return pfCard({ label: ppSk(6), figure: ppSk(6), say: ppSk(20) }) + pfHistoryPanel();
}

/* ── Fee statement ─────────────────────────────────────────── */
const pfMoney = n => `₦${Number(n || 0).toLocaleString('en-NG')}`;
const pfEsc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function pfHistoryPanel() {
    return `
        <section class="pf-history">
            <h3>Payment History</h3>
            <p class="pp-card__subtitle">Every payment and its receipt, newest first</p>
            <div id="payment-history-list" class="tp-loading" aria-busy="true">${ppHistorySkeleton()}</div>
        </section>`;
}

/** Section header (same parts as the other portal sections), the status, then the breakdown. */
function pfCard({ tone = 'idle', icon = 'info', label, figure, say, progress = '', who = '', body = '' }) {
    return `
        <div class="pp-card__header">
            <div class="pp-card__header-icon pp-icon-chip pp-icon-chip--indigo" aria-hidden="true"><i data-lucide="wallet"></i></div>
            <div>
                <h2 class="pp-card__title" id="fees-heading">School Fees</h2>
                <p class="pp-card__subtitle">${who || 'What you owe, what you have paid and your receipts'}</p>
            </div>
        </div>
        <div class="pf-overview">
            <div class="pf-state pf-${tone}" role="status">
                <span class="pf-state-icon" aria-hidden="true"><i data-lucide="${icon}"></i></span>
                <p class="pf-label">${label}</p>
                ${figure ? `<p class="pf-figure">${figure}</p>` : ''}
                <p class="pf-say">${say}</p>
                ${progress}
            </div>
            ${body}
        </div>`;
}

/** Turns a calculated result into the card. Works for current and former pupils. */
function pfStatement(result, session, term, who = '') {
    const { baseFee = 0, amountDue = 0, arrears = 0, creditIn = 0, credit = 0, totalPaid = 0, totalDue = 0, balance = 0 } = result;
    const departed = result.departed === true;
    const feeMissing = result.feeMissing === true;
    const arrearsOpen = arrears > 0 && totalPaid < arrears;
    const notBilled = !departed && result.enrolled === false;        // left, or not yet joined

    let state;
    if (balance > 0) {
        const serious = departed || arrearsOpen || totalPaid === 0;
        state = {
            tone: serious ? 'owing' : 'part', icon: 'triangle-alert', figure: pfMoney(balance),
            label: departed ? 'You have an unpaid debt' : arrearsOpen ? 'You owe fees from earlier terms' : totalPaid > 0 ? 'You still owe' : 'You owe school fees',
            say: departed ? 'Please visit the school office to settle it.'
                : arrearsOpen ? `${pfMoney(arrears - totalPaid)} of this is overdue. Please pay at the school office.`
                : totalPaid > 0 ? 'Please pay the rest at the school office.' : 'Nothing has been paid yet. Please pay at the school office.'
        };
        if (totalPaid > 0) {
            const percent = Math.min(100, Math.round(totalPaid / totalDue * 100));
            state.progress = `<div class="pf-meter" aria-hidden="true"><span style="width:${percent}%"></span></div>
                <p class="pf-meter-note">${pfMoney(totalPaid)} paid of ${pfMoney(totalDue)}</p>`;
        }
    } else if (credit > 0) {
        state = { tone: 'credit', icon: 'piggy-bank', label: 'Paid in full, with extra', figure: pfMoney(credit),
            say: departed ? 'This is owed back to you. Please contact the school office.' : 'This extra money will come off your next term’s fee.' };
    } else if (feeMissing) {
        state = { icon: 'hourglass', label: 'This term’s fee is not ready yet', say: 'You owe nothing from earlier terms. Check back later.' };
    } else {
        const nothing = totalDue === 0 && totalPaid === 0;
        state = { tone: 'clear', icon: 'check', label: nothing ? 'Nothing to pay' : 'Fees paid in full',
            say: !notBilled && amountDue === 0 && baseFee > 0 ? 'Free education covers your fee this term.'
                : nothing ? 'You do not owe any school fees.' : 'You do not owe anything. Thank you.' };
    }

    const line = (name, value, cls = '') => `<div class="${cls}"><dt>${name}</dt><dd>${value}</dd></div>`;
    const lines = [];
    if (!(departed && amountDue === 0)) {
        const fee = departed ? 'Last fee billed' : 'This term’s fee';
        if (notBilled) {
            lines.push(line(fee, 'Not billed'));
        } else if (!departed && !feeMissing && amountDue > baseFee) {
            lines.push(line(fee, pfMoney(baseFee)));
            lines.push(line('Extra charge', `+ ${pfMoney(amountDue - baseFee)}`));
        } else if (!departed && !feeMissing && amountDue < baseFee) {
            lines.push(line(fee, pfMoney(baseFee)));
            lines.push(line(amountDue === 0 ? 'Free education' : 'Discount', `− ${pfMoney(baseFee - amountDue)}`, 'is-good'));
        } else lines.push(line(fee, feeMissing ? 'Not set' : pfMoney(amountDue)));
    }
    if (arrears > 0) lines.push(line('Unpaid from earlier terms', pfMoney(arrears), arrearsOpen ? 'is-owed' : ''));
    if (creditIn > 0) lines.push(line('Extra you paid before', `− ${pfMoney(creditIn)}`, 'is-good'));
    if (totalPaid > 0) lines.push(line('You have paid', `− ${pfMoney(totalPaid)}`, 'is-good'));
    if (credit > 0) lines.push(line('Extra kept as credit', `+ ${pfMoney(credit)}`));
    lines.push(line('Left to pay', pfMoney(balance), 'is-total'));

    return pfCard({
        ...state, who,
        body: totalDue > 0 || baseFee > 0 || feeMissing ? `
            <div class="pf-breakdown">
                <h3><i data-lucide="calculator" aria-hidden="true"></i>Fee Breakdown</h3>
                <dl>${lines.join('')}</dl>
            </div>` : ''
    });
}

/** Card for when there are no figures to show (not enrolled, no fee set, class problem). */
function pfNotice(label, say, tone = 'idle', icon = 'info', who = '') {
    return pfCard({ tone, icon, label, say, who });
}

/** Former pupils get this in place of the section description. The portal header already names them. */
function pfAlumni(pupil) {
    return `Alumni, graduated from ${pfEsc(pupil.finalClass || 'the school')}`;
}

/** A shimmering block that wraps like a text of `len` characters would. */
function ppSkText(len) {
    // Plain letters are wider than the mix of letters, commas and spaces in real text, so use fewer of them
    const text = 'abcde fghij klmno pqrst uvwxy '.repeat(Math.ceil(len / 30) + 1).slice(0, Math.round(len * 0.85));
    return `<span class="tp-sk" style="display:block;width:fit-content;max-width:100%;" aria-hidden="true">${text}</span>`;
}

// Long profile values (address, subjects) wrap over several lines, so their placeholders wrap too
(function paintProfileSkeletonNow() {
    const mem = ppSkMemory();
    const fill = (id, len) => {
        const el = document.getElementById(id);
        if (el && len && el.querySelector('.tp-sk')) el.innerHTML = ppSkText(len);
    };
    fill('pupil-address-display', mem.addressLen);
    fill('pupil-subjects-display', mem.subjectsLen);
})();

// Show the results skeleton at once, before the pupil's data has even started to load
(function paintResultsSkeletonNow() {
    const c = document.getElementById('results-container');
    if (c && !c.firstElementChild) {
        c.innerHTML = ppResultsSkeleton();
        if (typeof lucide !== 'undefined') lucide.createIcons();
    }
})();


/**
 * One shared copy of everything the portal reads more than once. Each record is
 * fetched by a single listener: later callers reuse it, and only changes are sent
 * again. With the offline cache, a reload soon after is mostly free too.
 */
window.PupilData = (function () {
    const live = new Map();

    function listen(key, makeRef) {
        let entry = live.get(key);
        if (entry) return entry;

        const watchers = new Set();
        entry = { latest: null, watchers };
        live.set(key, entry);

        entry.ready = new Promise((resolve, reject) => {
            let cached = null, timer = null;
            const accept = snap => { clearTimeout(timer); entry.latest = snap; resolve(snap); };
            entry.stop = makeRef().onSnapshot({ includeMetadataChanges: true }, snap => {
                // Prefer the server's answer. Offline or very slow, use the saved copy.
                if (!entry.latest && snap.metadata?.fromCache) {
                    cached = snap;
                    if (!navigator.onLine) return accept(snap);
                    if (!timer) timer = setTimeout(() => accept(cached), 8000);
                    return;
                }
                if (!entry.latest) return accept(snap);
                if (snap.docChanges && !snap.docChanges().length) return;
                entry.latest = snap;
                watchers.forEach(fn => fn(snap));
            }, error => {
                clearTimeout(timer);
                live.delete(key);
                reject(error);
            });
        });
        return entry;
    }

    const doc = (collection, id) => listen(`${collection}/${id}`, () => db.collection(collection).doc(id));
    const results = pupilId => listen(`results/${pupilId}`, () => db.collection('results')
        .where('pupilId', '==', pupilId)
        .where('status', '==', 'approved'));

    /** Calls fn with what is held now, then on every change. Returns the stop function. */
    function watch(entry, fn) {
        entry.watchers.add(fn);
        if (entry.latest) fn(entry.latest);
        return () => entry.watchers.delete(fn);
    }

    /** Remembers the answer of a call for a while. A failed call is not remembered. */
    function memo(fn, ms) {
        const saved = new Map();
        return function (key) {
            let hit = saved.get(key);
            if (!hit || Date.now() - hit.at > ms) {
                hit = { at: Date.now(), value: fn(key) };
                saved.set(key, hit);
                Promise.resolve(hit.value).catch(() => saved.delete(key));
            }
            return hit.value;
        };
    }

    return { doc, results, watch, memo, pupil: id => doc('pupils', id).ready };
})();

// Settings, the pupil's record and the archive list are each asked for several times per page
(function shareRepeatedReads() {
    const fetchSettings = window.getCurrentSettings;
    window.getCurrentSettings = window.PupilData.memo(() => fetchSettings(), 60000).bind(null, 'current');

    if (window.finance) {
        const readPupil = window.finance._pupil.bind(window.finance);
        window.finance._pupil = async id => {
            if (id !== currentPupilId) return readPupil(id);
            const snap = await window.PupilData.pupil(id);
            const latest = window.PupilData.doc('pupils', id).latest || snap;
            return latest.exists ? latest.data() : null;
        };
    }

    // The fee calculation looks up one record per past term. One query fetches them all.
    if (window.finance) {
        const readRecord = window.finance._read.bind(window.finance);
        const ownPayments = window.PupilData.memo(pupilId => db.collection('payments')
            .where('pupilId', '==', pupilId).get()
            .then(snap => new Map(snap.docs.map(d => [d.id, d.data()]))), 60000);
        window.finance._read = async (collection, id) => {
            if (collection !== 'payments' || !currentPupilId) return readRecord(collection, id);
            return (await ownPayments(currentPupilId)).get(id) || null;
        };
        window.finance._paymentsOf = async pupilId =>
            pupilId === currentPupilId ? [...(await ownPayments(pupilId)).values()] : [];
    }

    if (window.FahmidArchive) {
        window.FahmidArchive.sessionsFor = window.PupilData.memo(window.FahmidArchive.sessionsFor, 300000);
    }
})();

checkRole('pupil')
    .then(async user => await loadPupilProfile(user))
    .catch(() => window.location.href = 'login');

window.addEventListener('beforeunload', () => {
    if (pupilListener) {
        pupilListener();
        pupilListener = null;
    }
    if (classListener) {
        classListener();
        classListener = null;
    }
});

function getClassIdFromPupilData(classData) {
  if (!classData) return null;
  if (typeof classData === 'object' && classData.id) {
    return classData.id;
  }
  return null;
}

function getClassNameFromPupilData(classData) {
  if (!classData) return 'Unknown';
  if (typeof classData === 'object' && classData.name) {
    return classData.name;
  }
  if (typeof classData === 'string') {
    return classData;
  }
  return 'Unknown';
}

function filterSubjectsByReligion(subjects, religion) {
  if (!Array.isArray(subjects) || subjects.length === 0) return subjects || [];

  const normalizedReligion = (religion || '').trim().toLowerCase();

  const isChristianRS = (name) => {
    const n = (name || '').toLowerCase();
    return (
      n.includes('christian religious') ||
      n === 'crs' ||
      n === 'crk' ||
      n.includes('bible knowledge')
    );
  };

  const isIslamicRS = (name) => {
    const n = (name || '').toLowerCase();
    return (
      n.includes('islamic religious') ||
      n === 'irs' ||
      n === 'irk' ||
      n.includes('islamic studies')
    );
  };

  if (normalizedReligion === 'muslim' || normalizedReligion === 'islam') {
    return subjects.filter(s => !isChristianRS(s));
  }

  if (normalizedReligion === 'christian' || normalizedReligion === 'christianity') {
    return subjects.filter(s => !isIslamicRS(s));
  }

  return subjects;
}

window.filterSubjectsByReligion = filterSubjectsByReligion;

function getFirstNameOnly(fullName) {
  if (!fullName || typeof fullName !== 'string') return '-';
  return fullName.trim().split(/\s+/)[0];
}

window.getFirstNameOnly = getFirstNameOnly;

async function loadPupilProfile(user) {
    if (window.isLoadingProfile) {
        return;
    }

    window.isLoadingProfile = true;

    try {
        if (pupilListener) {
            pupilListener();
            pupilListener = null;
        }
        if (classListener) {
            classListener();
            classListener = null;
        }

        const pupilDoc = await window.PupilData.pupil(user.uid);

        if (!pupilDoc.exists) {
            window.showToast?.('No pupil profile found. Contact admin.', 'danger');
            setTimeout(() => window.location.href = 'login', 3000);
            window.isLoadingProfile = false;
            return;
        }

        const data = pupilDoc.data();
        currentPupilId = pupilDoc.id;
        currentPupilData = data;

        const isAlumni = data.status === 'alumni' || data.isActive === false;

        if (isAlumni) {
            renderProfile({
                name: data.name || '-',
                dob: data.dob || '-',
                admissionNo: data.admissionNo || '-',
                gender: data.gender || '-',
                contact: data.contact || '-',
                address: data.address || '-',
                email: data.email || '-',
                class: data.finalClass || 'Graduated',
                teacher: '-',
                subjects: [],
                isAlumni: true,
                graduationSession: data.graduationSession || '-'
            });

            const welcomeEl = document.getElementById('pupil-welcome');
            const classEl = document.getElementById('student-class');
            const sessionEl = document.getElementById('student-session');

            if (welcomeEl) {
                welcomeEl.innerHTML = `Hello, <strong>${getFirstNameOnly(data.name)}</strong>!`;
            }
            if (classEl) {
                classEl.innerHTML = '<span style="background: linear-gradient(135deg, #4CAF50 0%, #388E3C 100%); color: white; padding: 4px 12px; border-radius: 20px; font-weight: 600;"><i data-lucide="graduation-cap" class="pp-inline-icon" aria-hidden="true"></i> Alumni (Graduated!)</span>';
                if (typeof lucide !== 'undefined') lucide.createIcons();
            }
            if (sessionEl) {
                sessionEl.textContent = data.graduationSession || 'Graduated';
            }

            await loadResults();
            await loadFeeBalance();

            window.isLoadingProfile = false;
            return;
        }
        const classId = getClassIdFromPupilData(data.class);
        const className = getClassNameFromPupilData(data.class);
        window.mountPupilTimetable?.(classId, className);

        currentClassInfo = {
          name: className,
          teacher: data.assignedTeacher?.name || '-',
          subjects: window.filterSubjectsByReligion(
            Array.isArray(data.subjects) ? data.subjects : [],
            data.religion
          )
        };

        if (classId) {
            try {
                const classDoc = await window.PupilData.doc('classes', classId).ready;
                if (classDoc.exists) {
                    const classData = classDoc.data();
                    currentClassInfo.name = classData.name || className;
                    currentClassInfo.subjects = window.filterSubjectsByReligion(
                        Array.isArray(classData.subjects) ? classData.subjects : [],
                        data.religion
                    );

                    if (classData.teacherName) {
                        currentClassInfo.teacher = classData.teacherName;
                    } else if (classData.teacherId) {
                        try {
                            const teacherDoc = await db.collection('teachers').doc(classData.teacherId).get();
                            currentClassInfo.teacher = teacherDoc.exists ? teacherDoc.data().name : '-';
                        } catch (teacherError) {
                            currentClassInfo.teacher = '-';
                        }
                    } else {
                        currentClassInfo.teacher = '-';
                    }
                }
            } catch (error) {
            }
        } else {
            if (typeof data.class === 'string') {
                try {
                    const classesSnapshot = await db.collection('classes')
                        .where('name', '==', data.class)
                        .limit(1)
                        .get();

                    if (!classesSnapshot.empty) {
                        const matchedClassDoc = classesSnapshot.docs[0];
                        const matchedClassData = matchedClassDoc.data();

                        currentClassInfo.subjects = window.filterSubjectsByReligion(
                            Array.isArray(matchedClassData.subjects) ? matchedClassData.subjects : [],
                            data.religion
                        );

                        if (matchedClassData.teacherName) {
                            currentClassInfo.teacher = matchedClassData.teacherName;
                        } else if (matchedClassData.teacherId) {
                            try {
                                const teacherDoc = await db.collection('teachers').doc(matchedClassData.teacherId).get();
                                currentClassInfo.teacher = teacherDoc.exists ? teacherDoc.data().name : '-';
                            } catch (teacherError) {
                                currentClassInfo.teacher = '-';
                            }
                        }
                    }
                } catch (error) {
                }
            }
        }

        renderProfile({
            name: data.name || '-',
            dob: data.dob || '-',
            admissionNo: data.admissionNo || '-',
            gender: data.gender || '-',
            contact: data.contact || '-',
            address: data.address || '-',
            email: data.email || '-',
            class: currentClassInfo.name,
            teacher: currentClassInfo.teacher,
            subjects: currentClassInfo.subjects
        });

        const settings = await getCurrentSettings();
        const welcomeEl = document.getElementById('pupil-welcome');
        const classEl = document.getElementById('student-class');
        const sessionEl = document.getElementById('student-session');

        if (welcomeEl) {
            welcomeEl.innerHTML = `Hello, <strong>${getFirstNameOnly(data.name)}</strong>!`;
        }
        if (classEl) {
            classEl.textContent = currentClassInfo.name;
        }
        if (sessionEl) {
            sessionEl.textContent = settings.session;
        }

        await loadResults();
        await loadFeeBalance();

        if (typeof window.loadAnnouncementsForUser === 'function' && currentPupilId) {
          const annClassId = getClassIdFromPupilData(data.class);
          window.loadAnnouncementsForUser(
            'pupil',
            currentPupilId,
            annClassId,
            'announcements-banner-container'
          );
        }

        let pupilUpdateTimeout = null;
        let classUpdateTimeout = null;

        pupilListener = window.PupilData.watch(window.PupilData.doc('pupils', currentPupilId),
            async snap => {
              if (pupilUpdateTimeout) {
                clearTimeout(pupilUpdateTimeout);
              }

              pupilUpdateTimeout = setTimeout(async () => {
                try {
                  if (!snap.exists) return;

                  const updatedData = snap.data();

                  const currentDataCopy = { ...currentPupilData };
                  const updatedDataCopy = { ...updatedData };

                  delete currentDataCopy.updatedAt;
                  delete currentDataCopy.createdAt;
                  delete updatedDataCopy.updatedAt;
                  delete updatedDataCopy.createdAt;

                  const hasChanges = JSON.stringify(currentDataCopy) !== JSON.stringify(updatedDataCopy);

                  if (!hasChanges) {
                    return;
                  }

                  currentPupilData = updatedData;

                  const updatedClassId = getClassIdFromPupilData(updatedData.class);
                  const updatedClassName = getClassNameFromPupilData(updatedData.class);

                  currentClassInfo.name = updatedClassName;
                  currentClassInfo.teacher = updatedData.assignedTeacher?.name || '-';
                  currentClassInfo.subjects = window.filterSubjectsByReligion(
                    Array.isArray(updatedData.subjects) ? updatedData.subjects : [],
                    updatedData.religion
                  );

                  renderProfile({
                    name: updatedData.name || '-',
                    dob: updatedData.dob || '-',
                    admissionNo: updatedData.admissionNo || '-',
                    gender: updatedData.gender || '-',
                    contact: updatedData.contact || '-',
                    address: updatedData.address || '-',
                    email: updatedData.email || '-',
                    class: currentClassInfo.name,
                    teacher: currentClassInfo.teacher,
                    subjects: currentClassInfo.subjects
                  });

                  const settings = await getCurrentSettings();
                  const welcomeEl = document.getElementById('pupil-welcome');
                  const classEl = document.getElementById('student-class');
                  const sessionEl = document.getElementById('student-session');

                  if (welcomeEl) welcomeEl.innerHTML = `Hello, <strong>${getFirstNameOnly(updatedData.name)}</strong>!`;
                  if (classEl) classEl.textContent = currentClassInfo.name;
                  if (sessionEl) sessionEl.textContent = settings.session;

                  await loadResults();

                } catch (error) {
                } finally {
                  pupilUpdateTimeout = null;
                }
              }, 500);
            });

        if (classId) {
          classListener = window.PupilData.watch(window.PupilData.doc('classes', classId),
              async snap => {
                if (classUpdateTimeout) {
                  clearTimeout(classUpdateTimeout);
                }

                classUpdateTimeout = setTimeout(async () => {
                  try {
                    if (!snap.exists) return;

                    const classData = snap.data();

                    const filteredIncoming = window.filterSubjectsByReligion(
                      Array.isArray(classData.subjects) ? classData.subjects : [],
                      currentPupilData?.religion
                    );

                    const hasChanges =
                      currentClassInfo.name !== classData.name ||
                      JSON.stringify(currentClassInfo.subjects) !== JSON.stringify(filteredIncoming);

                    if (!hasChanges) {
                      return;
                    }

                    currentClassInfo.name = classData.name || currentClassInfo.name;
                    currentClassInfo.subjects = filteredIncoming;

                    if (classData.teacherName) {
                      currentClassInfo.teacher = classData.teacherName;
                    } else if (classData.teacherId) {
                      try {
                        const teacherDoc = await db.collection('teachers').doc(classData.teacherId).get();
                        currentClassInfo.teacher = teacherDoc.exists ? teacherDoc.data().name : '-';
                      } catch (err) {
                      }
                    }

                    renderProfile({
                      name: currentPupilData.name || '-',
                      dob: currentPupilData.dob || '-',
                      admissionNo: currentPupilData.admissionNo || '-',
                      gender: currentPupilData.gender || '-',
                      contact: currentPupilData.contact || '-',
                      address: currentPupilData.address || '-',
                      email: currentPupilData.email || '-',
                      class: currentClassInfo.name,
                      teacher: currentClassInfo.teacher,
                      subjects: currentClassInfo.subjects
                    });

                    renderSubjects(currentClassInfo.subjects, currentClassInfo.teacher);

                  } catch (error) {
                  } finally {
                    classUpdateTimeout = null;
                  }
                }, 500);
              });
        }

    } catch (error) {
        window.handleError?.(error, 'Failed to load pupil profile');
    } finally {
        window.isLoadingProfile = false;
    }
}

function renderProfile(profile) {
    const nameDisplay = document.getElementById('pupil-name-display');
    const dobDisplay = document.getElementById('pupil-dob-display');
    const admissionDisplay = document.getElementById('pupil-admission-display');
    const genderDisplay = document.getElementById('pupil-gender-display');
    const contactDisplay = document.getElementById('pupil-contact-display');
    const addressDisplay = document.getElementById('pupil-address-display');
    const classDisplay = document.getElementById('pupil-class-display');
    const teacherDisplay = document.getElementById('pupil-teacher-display');
    const subjectsDisplay = document.getElementById('pupil-subjects-display');

    if (nameDisplay) nameDisplay.textContent = profile.name;
    if (dobDisplay) dobDisplay.textContent = profile.dob;
    if (admissionDisplay) admissionDisplay.textContent = profile.admissionNo || '-';
    if (genderDisplay) genderDisplay.textContent = profile.gender;
    if (contactDisplay) contactDisplay.textContent = profile.contact;
    if (addressDisplay) addressDisplay.textContent = profile.address;

    if (profile.isAlumni) {
        if (classDisplay) {
            classDisplay.innerHTML = `
                <div style="display: flex; align-items: center; gap: 8px;">
                    <span>${profile.class}</span>
                    <span style="background: #4CAF50; color: white; padding: 2px 8px; border-radius: 12px; font-size: 11px; font-weight: 600;">GRADUATED</span>
                </div>
            `;
        }

        if (teacherDisplay) {
            teacherDisplay.textContent = '-';
            teacherDisplay.style.color = '#94a3b8';
        }

        if (subjectsDisplay) {
            subjectsDisplay.textContent = '-';
            subjectsDisplay.style.color = '#94a3b8';
        }
    } else {
        ppSkRemember({ addressLen: String(profile.address || '').length });
        if (classDisplay) classDisplay.textContent = profile.class;
        if (teacherDisplay) {
            teacherDisplay.textContent = profile.teacher;
            teacherDisplay.style.color = '';
        }
        if (subjectsDisplay) {
            const subjectList = profile.subjects && profile.subjects.length > 0
                ? profile.subjects.map(abbreviateSubject).join(', ')
                : '-';
            subjectsDisplay.textContent = subjectList;
            subjectsDisplay.style.color = '';
            ppSkRemember({ subjectsLen: subjectList.length });
        }
    }
}

function renderSubjects(subjects, teacher) {
    const subjectsDisplay = document.getElementById('pupil-subjects-display');
    if (subjectsDisplay) {
        const subjectList = subjects && subjects.length > 0
            ? subjects.map(abbreviateSubject).join(', ')
            : '-';
        subjectsDisplay.textContent = subjectList;
    }
}

let resultsWatched = false;

async function loadResults() {
    if (!currentPupilId) return;

    const container = document.getElementById('results-container');
    if (!container) return;

    container.innerHTML = ppResultsSkeleton();
    if (typeof lucide !== 'undefined') lucide.createIcons();

    try {
        await populateSessionSelector();

        await new Promise(resolve => requestAnimationFrame(resolve));

        const sessionSelect = document.getElementById('pupil-session-select');
        if (sessionSelect) {
            const newSessionSelect = sessionSelect.cloneNode(true);
            sessionSelect.parentNode.replaceChild(newSessionSelect, sessionSelect);

            newSessionSelect.addEventListener('change', async function() {
                const selectedValue = this.value;

                container.innerHTML = ppResultsSkeleton();
                if (typeof lucide !== 'undefined') lucide.createIcons();

                await loadSessionResults();
            });
        }

        await loadSessionResults();

        if (!resultsWatched) {
            resultsWatched = true;
            const entry = window.PupilData.results(currentPupilId);
            entry.watchers.add(async () => {
                const chosen = document.getElementById('pupil-session-select')?.value;
                await populateSessionSelector();
                const select = document.getElementById('pupil-session-select');
                if (select && [...select.options].some(o => o.value === chosen)) select.value = chosen;
                await loadSessionResults();
            });
        }

    } catch (error) {
        container.innerHTML = `<p style="text-align:center;color:var(--color-danger); padding:var(--space-2xl);">
            <i data-lucide="triangle-alert" class="pp-inline-icon" aria-hidden="true"></i> Unable to load results. Try again later.
        </p>`;
    }
}

function getClassIdSafely(pupilData) {
  if (!pupilData || !pupilData.class) {
    return null;
  }

  if (typeof pupilData.class === 'object' && pupilData.class.id) {
    return pupilData.class.id;
  }

  if (typeof pupilData.class === 'string') {
    return null;
  }

  return null;
}

window.getClassIdSafely = getClassIdSafely;

async function loadFeeBalance() {
    if (!currentPupilId) return;

    const feeSection = document.getElementById('fee-balance-section');
    if (!feeSection) return;

    const icons = () => { if (typeof lucide !== 'undefined') lucide.createIcons(); };
    feeSection.style.display = 'block';
    feeSection.innerHTML = ppFeeSkeleton();
    icons();

    try {
        const pupilDoc = await window.PupilData.pupil(currentPupilId).then(
            first => window.PupilData.doc('pupils', currentPupilId).latest || first);
        if (!pupilDoc.exists) throw new Error('Pupil profile not found');

        const pupilData = pupilDoc.data();
        const isAlumni = pupilData.status === 'alumni' || pupilData.isActive === false;
        const settings = await window.getCurrentSettings();
        const session = settings.session;
        const term = settings.term;
        
        if (!isAlumni) {
            const cls = pupilData.class;
            let classId = cls && typeof cls === 'object' ? cls.id : null;
            if (typeof cls === 'string' && cls) {
                const snap = await db.collection('classes').where('name', '==', cls).limit(1).get();
                if (!snap.empty) classId = snap.docs[0].id;
            }
            if (!classId || classId === 'undefined' || classId === 'null') {
                feeSection.innerHTML = pfNotice('Your class record needs updating',
                    'Please ask the school office to update your class so your fees can be shown.', 'owing', 'triangle-alert');
                icons();
                return;
            }
        }

        let result = null;
        try {
            result = await window.calculateCurrentOutstanding(currentPupilId, session, term);
        } catch (error) {
            if (!isAlumni) throw error;
            console.warn('Could not work out the balance:', error.message);
        }

        let top;
        const who = isAlumni ? pfAlumni(pupilData) : '';
        if (isAlumni && !result) {
            top = pfNotice('Balance could not be worked out',
                'Your payments are still listed. Please contact the school office to confirm your balance.', 'idle', 'info', who);
        } else if (isAlumni && result.reason) {
            top = pfNotice('No unpaid fees on record',
                'For a transcript or proof of payment, ask at the school office.', 'clear', 'circle-check', who);
        } else if (result.reason) {
            const unset = result.feeMissing === true;
            top = /invalid class/i.test(result.reason)
                ? pfNotice('Your class record needs updating', 'Please contact the school office.', 'owing', 'triangle-alert')
                : pfNotice(unset ? 'This term’s fee is not ready yet' : 'No bill for this term',
                    unset ? 'The school has not published the fee for your class. Check back later.' : pfEsc(result.reason) + '.',
                    'idle', unset ? 'hourglass' : 'info');
        } else {
            top = pfStatement(result, session, term, who);
        }

        // Always show the history: earlier payments still matter when there is no bill this term
        feeSection.innerHTML = top + pfHistoryPanel();
        icons();
        await loadAllPaymentHistory(currentPupilId);

    } catch (error) {
        console.error('Unable to load fee information:', error);
        feeSection.innerHTML = `
            <div class="pf-card pf-error" role="alert">
                <h2 id="fees-heading">Your fees could not be loaded</h2>
                <p>Check your internet connection, then try again.</p>
                <button type="button" class="pf-btn" onclick="loadFeeBalance()">Try again</button>
            </div>`;
        icons();
    }
}

window.loadFeeBalance = loadFeeBalance;

async function loadAllPaymentHistory(pupilId) {
    if (!pupilId) return;
    const container = document.getElementById('payment-history-list');
    if (!container) return;
    const done = html => {
        container.classList.remove('tp-loading');
        container.setAttribute('aria-busy', 'false');
        container.innerHTML = html;
        if (typeof lucide !== 'undefined') lucide.createIcons();
    };

    try {
        const [snapshot, cancelled] = await Promise.all([
            db.collection('payment_transactions')
                .where('pupilId', '==', pupilId)
                .orderBy('paymentDate', 'desc')
                .get(),
            window.finance.cancelledReceipts({ pupilId })
        ]);

        if (snapshot.empty) {
            done(`<div class="pf-empty"><i data-lucide="receipt-text" aria-hidden="true"></i><p><b>No payments yet</b>Your receipts will be listed here.</p></div>`);
            return;
        }

        const settings = await window.getCurrentSettings();
        const year = k => parseInt(k, 10) || 0;
        const order = { 'First Term': 1, 'Second Term': 2, 'Third Term': 3 };
        const when = t => t.paymentDate ? t.paymentDate.toDate().getTime() : 0;

        // session -> term -> receipts, newest first
        const sessions = new Map();
        const group = (session, term) => {
            if (!sessions.has(session)) sessions.set(session, new Map());
            if (!sessions.get(session).has(term)) sessions.get(session).set(term, []);
            return sessions.get(session).get(term);
        };
        const all = [];
        snapshot.forEach(doc => {
            const t = doc.data();
            all.push(cancelled.has(t.receiptNo) ? { ...t, reversed: true } : t);
        });
        all.sort((a, b) => when(b) - when(a))
            .forEach(t => group(t.session || 'Unknown session', t.term || 'Term not recorded').push(t));

        const pupil = await window.PupilData.pupil(pupilId);
        const data = pupil.exists ? pupil.data() : {};
        const current = data.status !== 'alumni' && data.isActive !== false;
        if (current) group(settings.session, settings.term);   // shown even before its first payment

        const methods = { cash: 'Cash', bank: 'Bank Transfer', pos: 'POS / Card', online: 'Online Payment', cheque: 'Cheque' };
        const row = txn => {
            const date = txn.paymentDate
                ? txn.paymentDate.toDate().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
                : 'Date not recorded';
            const no = txn.receiptNo ? pfEsc(txn.receiptNo) : '';
            const after = txn.reversed ? '<span class="pf-after is-void">This payment was cancelled</span>'
                : typeof txn.balanceAfter !== 'number' ? ''
                : txn.balanceAfter <= 0 ? '<span class="pf-after is-paid">Fees fully paid with this payment</span>'
                : `<span class="pf-after">Balance after this payment: <b>${pfMoney(txn.balanceAfter)}</b></span>`;
            return `
                <li class="pf-tx ${txn.reversed ? 'is-cancelled' : ''}">
                    <span class="pf-tile" aria-hidden="true"><i data-lucide="${txn.reversed ? 'x' : 'receipt-text'}"></i></span>
                    <div class="pf-what">
                        <span class="pf-amt">${pfMoney(txn.amountPaid)}</span>
                        <span>${pfEsc(txn.term || 'Term not recorded')}, ${date}, ${pfEsc(methods[txn.paymentMethod] || txn.paymentMethod || 'Cash')}</span>
                        ${no ? `<span class="pf-no">Receipt ${no}</span>` : ''}
                        ${after}
                    </div>
                    ${no ? `<button type="button" class="pf-btn" data-receipt="${no}" aria-label="View receipt ${no}"><i data-lucide="eye" aria-hidden="true"></i>View receipt</button>` : ''}
                </li>`;
        };

        const termBlock = (name, list, open, isCurrent) => {
            const good = list.filter(t => !t.reversed);
            const paid = good.reduce((sum, t) => sum + (Number(t.amountPaid) || 0), 0);
            const older = list.slice(3);
            const more = `Show ${older.length} earlier payment${older.length > 1 ? 's' : ''}`;
            return `
                <details class="pf-term ${isCurrent ? 'is-current' : ''}" ${open ? 'open' : ''}>
                    <summary>
                        <span><span class="pf-term-name">${pfEsc(name)}${isCurrent ? '<em>Current term</em>' : ''}</span>
                        <span class="pf-term-sum">${good.length ? `${pfMoney(paid)} paid in ${good.length} payment${good.length > 1 ? 's' : ''}` : 'No payments yet'}</span></span>
                        <i data-lucide="chevron-down" aria-hidden="true"></i>
                    </summary>
                    ${list.length ? `<ul>${list.slice(0, 3).map(row).join('')}</ul>` : '<p class="pf-none">Receipts for this term will appear here.</p>'}
                    ${older.length ? `<ul hidden>${older.map(row).join('')}</ul>
                    <button type="button" class="pf-more" aria-expanded="false" data-label="${more}">${more}</button>` : ''}
                </details>`;
        };

        let first = true;
        done([...sessions.keys()].sort((a, b) => year(b) - year(a)).map(session => `
            <section>
                <h4>${pfEsc(session)} Session</h4>
                ${[...sessions.get(session).keys()].sort((a, b) => (order[b] || 0) - (order[a] || 0)).map(term => {
                    const isCurrent = current && session === settings.session && term === settings.term;
                    const open = isCurrent || (!current && first);
                    first = false;
                    return termBlock(term, sessions.get(session).get(term), open, isCurrent);
                }).join('')}
            </section>`).join(''));

        container.onclick = event => {
            const receipt = event.target.closest('[data-receipt]');
            if (receipt) return viewReceipt(receipt.dataset.receipt);
            const more = event.target.closest('.pf-more');
            if (!more) return;
            const open = more.getAttribute('aria-expanded') !== 'true';
            more.setAttribute('aria-expanded', open);
            more.previousElementSibling.hidden = !open;
            more.textContent = open ? 'Hide earlier payments' : more.dataset.label;
        };

    } catch (error) {
        console.error('Unable to load payment history:', error);
        done(`<div class="pf-empty" role="alert"><p><strong>Payment history could not be loaded</strong>Check your connection.</p><button type="button" class="pf-btn" onclick="loadFeeBalance()">Try again</button></div>`);
    }
}

window.loadFeeBalance = loadFeeBalance;
window.loadAllPaymentHistory = loadAllPaymentHistory;

function viewReceipt(receiptNo) {
    const receiptWindow = window.open(
        `receipt.html?receipt=${receiptNo}`,
        '_blank',
        'width=800,height=600'
    );

    if (!receiptWindow) {
        window.showToast?.('Please allow popups to view receipts', 'warning');
    }
}

window.viewReceipt = viewReceipt;

async function populateSessionSelector() {
    const selector = document.getElementById('pupil-session-select');
    if (!selector) {
        return;
    }

    try {
        const pupilDoc = await window.PupilData.pupil(currentPupilId).then(
            first => window.PupilData.doc('pupils', currentPupilId).latest || first);
        const isAlumni = pupilDoc.exists &&
            (pupilDoc.data().status === 'alumni' || pupilDoc.data().isActive === false);

        const settings = await window.getCurrentSettings();
        const currentSession = settings.session || 'Current Session';

        selector.innerHTML = '';

        if (!isAlumni) {
            const currentOpt = document.createElement('option');
            currentOpt.value = 'current';
            currentOpt.textContent = `Current Session (${currentSession})`;
            selector.appendChild(currentOpt);
        }

        const results = window.PupilData.results(currentPupilId);
        await results.ready;
        const resultsSnap = results.latest;

        const sessions = new Set();
        let approvedCount = 0;

        resultsSnap.forEach(doc => {
            const data = doc.data();

            if (data.session && data.status === 'approved') {
                if (isAlumni || data.session !== currentSession) {
                    sessions.add(data.session);
                    approvedCount++;
                }
            }
        });

        // Sessions older than 10 years are kept in the Backblaze archive: list them too.
        if (window.FahmidArchive) {
            try {
                (await window.FahmidArchive.sessionsFor(currentPupilId)).forEach(a => {
                    if (a.session && !sessions.has(a.session)) { sessions.add(a.session); approvedCount++; }
                });
            } catch (e) { /* the list just stays as it was */ }
        }

        const sortedSessions = Array.from(sessions).sort((a, b) => {
            const yearA = parseInt(a.split('/')[0]) || 0;
            const yearB = parseInt(b.split('/')[0]) || 0;
            return yearB - yearA;
        });

        sortedSessions.forEach(session => {
            const opt = document.createElement('option');
            opt.value = session;
            opt.textContent = `${session} Session`;
            selector.appendChild(opt);
        });

        if (sortedSessions.length === 0 && isAlumni) {
            selector.innerHTML = '<option value="">No results available</option>';
        }

    } catch (error) {
        selector.innerHTML = '<option value="current">Current Session (Error loading)</option>';
    } finally {
        selector.closest('.pp-select-wrap')?.classList.remove('tp-loading');
    }
}

async function loadSessionResults() {
    if (!currentPupilId) return;

    const container = document.getElementById('results-container');
    if (!container) return;

    const sessionSelect = document.getElementById('pupil-session-select');
    const sessionInfo = document.getElementById('session-info');
    const selectedSessionNameEl = document.getElementById('selected-session-name');

    container.innerHTML = ppResultsSkeleton();
    if (typeof lucide !== 'undefined') lucide.createIcons();

    try {
        const selectedSession = sessionSelect?.value || 'current';
        let resultsSnap;
        let displaySessionName;

        let sessionName = selectedSession;
        if (selectedSession === 'current') {
            sessionName = (await window.getCurrentSettings()).session;
            displaySessionName = `Current Session (${sessionName})`;
        } else {
            displaySessionName = `${selectedSession} Session`;
        }

        const results = window.PupilData.results(currentPupilId);
        await results.ready;
        const docs = results.latest.docs.filter(doc => doc.data().session === sessionName);
        resultsSnap = { empty: !docs.length, size: docs.length, docs, forEach: cb => docs.forEach(cb) };

        // Nothing in the database for an old session? It may be in the Backblaze archive.
        if (selectedSession !== 'current' && resultsSnap.empty && window.FahmidArchive &&
            window.FahmidArchive.mayBeArchived(selectedSession)) {
            try {
                const archived = await window.FahmidArchive.resultDocs(currentPupilId, selectedSession);
                if (archived.length) {
                    resultsSnap = { empty: false, size: archived.length, forEach: cb => archived.forEach(cb), docs: archived };
                }
            } catch (e) { console.warn('Could not read archived results:', e && e.message); }
        }

        if (selectedSessionNameEl) {
            selectedSessionNameEl.textContent = displaySessionName;
        }

        if (sessionInfo) {
            sessionInfo.style.display = 'block';
        }

        const pupilResults = [];

        resultsSnap.forEach(doc => {
            const data = doc.data();
            pupilResults.push({
                term: data.term || 'Unknown Term',
                subject: data.subject || 'Unknown Subject',
                caScore: data.caScore || 0,
                examScore: data.examScore || 0,
                total: (data.caScore || 0) + (data.examScore || 0)
            });
        });

        container.innerHTML = '';

        if (pupilResults.length === 0) {
            container.innerHTML = `
                <div style="text-align:center; padding:40px 24px;">
                    <i data-lucide="inbox" style="width:36px;height:36px;margin:0 auto 12px;opacity:0.35;display:block;color:#64748b;"></i>
                    <p style="margin:0 0 4px; font-size:14px; font-weight:600; color:#475569;">
                        No approved results found for this session
                    </p>
                    <p style="margin:0; font-size:12.5px; color:#94a3b8;">
                        ${selectedSession === 'current'
                            ? 'Your teacher will upload your scores soon.'
                            : 'No approved results available for this historical session.'}
                    </p>
                </div>`;
            if (typeof lucide !== 'undefined') lucide.createIcons();
            return;
        }

        const terms = {};
        pupilResults.forEach(r => {
            if (!terms[r.term]) terms[r.term] = [];
            terms[r.term].push(r);
        });

        // Only the latest term that has results starts open.
        const termsShown = ['First Term', 'Second Term', 'Third Term'].filter(t => terms[t]);
        const latestTerm = termsShown[termsShown.length - 1];

        termsShown.forEach((termName, index) => {

            const table = document.createElement('table');
table.className = 'results-table';
const caption = document.createElement('caption');
caption.className = 'visually-hidden';
caption.textContent = `${termName} results`;
table.appendChild(caption);
table.innerHTML += `
    <thead>
        <tr>
            <th scope="col">SUBJECT</th>
            <th scope="col">CA (40)</th>
            <th scope="col">EXAM (60)</th>
            <th scope="col">TOTAL (100)</th>
            <th scope="col">GRADE</th>
        </tr>
    </thead>
    <tbody></tbody>
`;
            const tbody = table.querySelector('tbody');

            let termTotal = 0;
            let subjectCount = 0;

            terms[termName]
                .sort((a, b) => a.subject.localeCompare(b.subject))
                .forEach(r => {
                    const grade = getGrade(r.total);
                    tbody.innerHTML += `
                        <tr>
                            <td title="${r.subject}"><strong>${abbreviateSubject(r.subject)}</strong></td>
                            <td style="text-align:center;">${r.caScore}</td>
                            <td style="text-align:center;">${r.examScore}</td>
                            <td style="text-align:center;font-weight:bold;">${r.total}</td>
                            <td style="text-align:center;" class="grade-${grade}">${grade}</td>
                        </tr>`;
                    termTotal += r.total;
                    subjectCount++;
                });

            if (subjectCount > 0) {
                const average = (termTotal / subjectCount).toFixed(1);
                const avgGrade = getGrade(parseFloat(average));

                tbody.innerHTML += `
                    <tr class="summary-row">
                        <td colspan="3"><strong>TOTAL SCORE</strong></td>
                        <td colspan="2"><strong>${termTotal} / ${subjectCount * 100}</strong></td>
                    </tr>
                    <tr class="summary-row">
                        <td colspan="3"><strong>AVERAGE</strong></td>
                        <td colspan="2"><strong>${average}% (${avgGrade})</strong></td>
                    </tr>`;
            }

            const average = termTotal / subjectCount;
            container.appendChild(buildTermPanel({
                id: `term-panel-${index}`,
                termName,
                table,
                subjectCount,
                average: average.toFixed(1),
                grade: getGrade(parseFloat(average.toFixed(1))),
                open: termName === latestTerm
            }));
        });

        if (selectedSession === 'current') {
            ppSkRemember({ terms: termsShown.length, subjects: Math.max(...termsShown.map(t => terms[t].length)) });
        }
        if (typeof lucide !== 'undefined') lucide.createIcons();

    } catch (error) {
        container.innerHTML = `
            <p style="text-align:center; color:var(--color-danger); padding:var(--space-2xl);">
                <i data-lucide="triangle-alert" class="pp-inline-icon" aria-hidden="true"></i> Unable to load results. Please try again.
            </p>`;
    }
}

window.loadSessionResults = loadSessionResults;

/* One collapsible term: a header that is always visible, and the score table. */
function buildTermPanel({ id, termName, table, subjectCount, average, grade, open }) {
    const panel = document.createElement('section');
    panel.className = 'term-panel' + (open ? ' is-open' : '');
    panel.innerHTML = `
        <h3 class="term-panel__heading">
            <button type="button" class="term-panel__toggle" aria-expanded="${open}" aria-controls="${id}">
                <span class="term-panel__title">
                    <span class="term-panel__name">${termName}</span>
                    <span class="term-panel__meta">${subjectCount} subject${subjectCount === 1 ? '' : 's'}</span>
                </span>
                <span class="term-panel__score">
                    <span class="term-panel__average">${average}%</span>
                    <span class="term-panel__grade">Grade ${grade}</span>
                </span>
                <i data-lucide="chevron-down" class="term-panel__chevron" aria-hidden="true"></i>
            </button>
        </h3>
        <div class="term-panel__body" id="${id}"><div class="term-panel__inner"></div></div>`;

    panel.querySelector('.term-panel__inner').appendChild(table);

    const toggle = panel.querySelector('.term-panel__toggle');
    toggle.addEventListener('click', () => {
        const isOpen = panel.classList.toggle('is-open');
        toggle.setAttribute('aria-expanded', String(isOpen));
    });
    return panel;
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

const style = document.createElement('style');
style.textContent = `
@keyframes spin {
    0% { transform: rotate(0deg); }
    100% { transform: rotate(360deg); }
}
`;
document.head.appendChild(style);

function scrollToFees() {
  const feeSection = document.getElementById('fee-balance-section');
  if (feeSection) {
    feeSection.style.display = 'block';
    feeSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.showToast?.('Viewing fee balance', 'info', 2000);
  }
}

window.scrollToFees = scrollToFees;
