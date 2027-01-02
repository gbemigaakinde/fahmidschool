/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * CBT Engine — Pupil Test-Taking Logic
 * @version 1.5.0 (supports teacher-approved retakes)
 */

'use strict';

let testData          = null;   
let testMeta          = {};
let questions         = [];    
let answers           = {};   
let flagged           = new Set();
let currentQ          = 0;
let timerInterval     = null;
let secondsLeft       = 0;
let tabSwitchCount    = 0;
let testId            = null;
let currentUser       = null;
let attemptStarted    = false;
let submitted         = false;
let currentAttemptRef = null;
let progressSaveTimer = null;
let resitCount        = 0;      // how many times the teacher has reset this test for this pupil

document.addEventListener('DOMContentLoaded', async () => {
    const params = new URLSearchParams(window.location.search);
    testId = params.get('testId');

    if (!testId) {
        showError('No test specified. Please go back to the portal.');
        return;
    }

    firebase.auth().onAuthStateChanged(async user => {
        if (!user) { window.location.href = 'login.html'; return; }

        const userDoc = await db.collection('users').doc(user.uid).get();
        if (!userDoc.exists || userDoc.data().role !== 'pupil') {
            window.location.href = 'login.html';
            return;
        }

        currentUser = user;
        await loadTestData();
    });
});

function hasAnswer(i) {
    const v = answers[i];
    if (v === undefined || v === null) return false;
    if (typeof v === 'object') return Object.keys(v).length > 0;
    return String(v).trim() !== '';
}
function answeredCount() {
    let n = 0;
    for (let i = 0; i < questions.length; i++) if (hasAnswer(i)) n++;
    return n;
}

async function loadTestData() {
    try {
        const testDoc = await db.collection('cbt_tests').doc(testId).get();
        if (!testDoc.exists) { showError('Test not found.'); return; }

        testData = { id: testDoc.id, ...testDoc.data() };

        if (!testData.published) { showError('This test is not yet available.'); return; }

        const now = new Date();
        if (testData.scheduledDate) {
            const open = testData.scheduledDate.toDate();
            if (now < open) {
                showError('This test has not started yet. Check back at: ' + open.toLocaleString('en-GB'));
                return;
            }
        }
        // The closing time is checked after the server replies, because a teacher can allow a retake after it.
        const closed = !!(testData.expiryDate && now > testData.expiryDate.toDate());

        // Questions now come from the school server WITHOUT the answers.
        let qRes;
        try {
            qRes = await FahmidAPI.post('/cbt/questions', { testId });
        } catch (e) {
            showError(e.message || 'Failed to load the questions. Please try again.');
            return;
        }

        questions = qRes.questions || [];
        testMeta = qRes;
        resitCount = Number(qRes.resitCount) || 0;

        if (closed && !qRes.resitGranted) { showError('This test has expired and is no longer available.'); return; }
        if (!(qRes.questionCount || questions.length)) { showError('This test has no questions yet.'); return; }

        arrangeQuestions();

        const completedSnap = await db.collection('cbt_attempts')
            .where('testId', '==', testId)
            .where('pupilId', '==', currentUser.uid)
            .where('status', '==', 'completed')
            .limit(1)
            .get();

        // A pupil whose teacher allowed a retake is not "finished", even though an old result exists.
        const finished = !qRes.resitGranted && (qRes.alreadySubmitted || !completedSnap.empty);
        if (finished) {
            populateStartScreen(true);
            document.getElementById('loading-screen').style.display = 'none';
            document.getElementById('start-screen').style.display = 'flex';
            lucide.createIcons();
            return;
        }

        const inProgressSnap = await db.collection('cbt_attempts')
            .where('testId', '==', testId)
            .where('pupilId', '==', currentUser.uid)
            .where('status', '==', 'in_progress')
            .limit(1)
            .get();

        if (!inProgressSnap.empty) {
            if (!questions.length) {
                questions = (await FahmidAPI.post('/cbt/questions', { testId })).questions || [];
                if (!questions.length) { showError('The questions did not load. Please refresh the page.'); return; }
                arrangeQuestions();
            }
            const attemptDoc = inProgressSnap.docs[0];
            await resumeTest(attemptDoc.id, attemptDoc.data());
            return;
        }

        populateStartScreen(false, !!qRes.resitGranted);
        document.getElementById('loading-screen').style.display = 'none';
        document.getElementById('start-screen').style.display = 'flex';
        lucide.createIcons();

    } catch (err) {
        showError('Failed to load test. Please try again.');
    }
}

function arrangeQuestions() {
    // A retake gets a fresh question order, so the pupil cannot just replay the same order from memory.
    // (Number 0 adds nothing, so a first attempt keeps exactly the order it always had.)
    const seedTail = resitCount > 0 ? '_r' + resitCount : '';
    questions = cbtSectionOrder(groupedSeededShuffle(questions, currentUser.uid + '_' + testId + '_qorder' + seedTail));

    questions = questions.map(q =>
        shuffleQuestionOptions(q, currentUser.uid + '_' + testId + '_' + q.id + seedTail)
    );
}

function populateStartScreen(alreadyDone, resitGranted) {
    document.getElementById('sc-title').textContent   = testData.title;
    document.getElementById('sc-subject').textContent = testData.subject + ' — ' + testData.type;
    document.querySelector('#start-screen .start-btn').textContent = beginLabel();
    document.getElementById('sc-qcount').textContent  = testMeta.questionCount || questions.length;
    document.getElementById('sc-time').textContent    = testData.timerMinutes ? testData.timerMinutes + ' min' : 'No limit';
    document.getElementById('sc-class').textContent   = testData.className || '—';
    document.getElementById('sc-term').textContent    = testData.term || '—';

    const counts = testMeta.sectionCounts || { A: secIndexes('A').length, B: secIndexes('B').length };
    if (counts.A && counts.B && !document.getElementById('sc-sections')) {
        const box = document.createElement('p');
        box.id = 'sc-sections';
        box.className = 'cbt-start-sections';
        box.innerHTML = ['A', 'B'].map(s => `<span><strong>Section ${s}</strong>${counts[s]} ${SECTION_NAME[s].toLowerCase()} question${counts[s] === 1 ? '' : 's'}</span>`).join('') +
            '<em>Start with Section A. You can switch sections at any time.</em>';
        document.querySelector('.start-card__info').after(box);
    }

    if (resitGranted && !document.getElementById('sc-resit-note')) {
        const note = document.createElement('p');
        note.id = 'sc-resit-note';
        note.style.cssText = 'margin:0 0 14px;padding:10px 14px;border-radius:10px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;font-size:13px;font-weight:600;line-height:1.5;';
        note.textContent = 'Your teacher has allowed you to take this test again. Your new score will replace the old one. The timer starts when you press Begin Test.';
        const btn = document.querySelector('.start-btn');
        btn.parentNode.insertBefore(note, btn);
    }

    if (alreadyDone) {
        document.querySelector('.start-btn').disabled = true;
        document.querySelector('.start-btn').style.opacity = '0.5';
        document.querySelector('.start-btn').style.cursor = 'not-allowed';
        document.getElementById('sc-already-done').style.display = 'block';
    }
}

// "Begin Exam", "Begin Quiz" and so on, from the type the teacher chose
const beginLabel = () => 'Begin ' + (testData?.type || 'Test');

async function startTest() {
    if (submitted || attemptStarted) return;
    attemptStarted = true;

    // Show a loading state on the button while we set up fullscreen + save the attempt
    const startBtn = document.querySelector('.start-btn');
    if (startBtn) {
        startBtn.disabled = true;
        startBtn.style.opacity = '0.6';
        startBtn.style.cursor = 'not-allowed';
        startBtn.textContent = 'Starting test…';
    }

    try {
        await document.documentElement.requestFullscreen();
    } catch(e) {}

    // The school server opens the attempt and keeps the clock, so the timer cannot be restarted from the browser.
    let startInfo = null;
    try {
        startInfo = await window.FahmidAPI.post('/cbt/start', { testId });
        currentAttemptRef = db.collection('cbt_attempts').doc(startInfo.attemptId);
        // The timer is running now, so the server will hand over the questions.
        if (!questions.length) {
            const qRes = await window.FahmidAPI.post('/cbt/questions', { testId });
            if (!qRes.questions?.length) throw new Error('The questions did not load. Please try again.');
            questions = qRes.questions;
            arrangeQuestions();
        }
        if (startInfo.resumed) {
            const existing = await currentAttemptRef.get();
            restoreProgress(existing.data() || {});
        }
    } catch (err) {
        attemptStarted = false;
        if (startBtn) {
            startBtn.disabled = false;
            startBtn.style.opacity = '';
            startBtn.style.cursor = '';
            startBtn.textContent = beginLabel();
        }
        window.showToast?.(err.message || 'Could not start the test. Please check your internet and try again.', 'danger', 6000);
        return;
    }

    document.getElementById('start-screen').style.display   = 'none';
    document.getElementById('test-screen').style.display    = 'block';

    document.getElementById('ts-title').textContent = testData.title;
    document.getElementById('ts-meta').textContent  = testData.subject + ' · ' + questions.length + ' questions';

    renderQuestion(currentQ);
    buildPalette();

    if (testData.timerMinutes && testData.timerMinutes > 0) {
        secondsLeft = Math.max(1, testData.timerMinutes * 60 - ((startInfo && startInfo.elapsedSeconds) || 0));
        startTimer();
    } else {
        document.getElementById('cbt-timer-display').style.display = 'none';
    }

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);

    document.addEventListener('keydown', onNavDrawerKeydown);

    lucide.createIcons();
}

async function resumeTest(attemptId, attemptData) {
    attemptStarted = true;
    currentAttemptRef = db.collection('cbt_attempts').doc(attemptId);

    restoreProgress(attemptData);

    document.getElementById('loading-screen').style.display = 'none';

    let expiredWhileAway = false;
    if (testData.timerMinutes && testData.timerMinutes > 0) {
        const startedAt = attemptData.startedAt?.toDate ? attemptData.startedAt.toDate() : new Date();
        const elapsedSeconds = Math.floor((Date.now() - startedAt.getTime()) / 1000);
        secondsLeft = (testData.timerMinutes * 60) - elapsedSeconds;
        if (secondsLeft <= 0) {
            secondsLeft = 0;
            expiredWhileAway = true;
        }
    }

    if (expiredWhileAway) {
        window.showToast?.('Time ran out while you were away. Submitting your answers.', 'warning', 5000);
        // Draw the test first, so there is still a Submit button if sending fails.
        document.getElementById('test-screen').style.display = 'block';
        document.getElementById('ts-title').textContent = testData.title;
        renderQuestion(currentQ);
        buildPalette();
        updateTimerDisplay();
        await submitTest();
        return;
    }

    try { await document.documentElement.requestFullscreen(); } catch(e) {}

    document.getElementById('test-screen').style.display = 'block';
    document.getElementById('ts-title').textContent = testData.title;
    document.getElementById('ts-meta').textContent  = testData.subject + ' · ' + questions.length + ' questions';

    renderQuestion(currentQ);
    buildPalette();

    if (testData.timerMinutes && testData.timerMinutes > 0) {
        startTimer();
    } else {
        document.getElementById('cbt-timer-display').style.display = 'none';
    }

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('keydown', onNavDrawerKeydown);

    window.showToast?.('Welcome back. Your progress has been restored.', 'info', 4000);

    lucide.createIcons();
}

// A copy of unsent progress is kept on this device, in case the page closes while offline.
let progressSeq = 0;
const backupKey = () => 'cbt-progress-' + currentAttemptRef.id;

function writeBackup() {
    if (!currentAttemptRef || submitted) return;
    try {
        localStorage.setItem(backupKey(), JSON.stringify({
            seq: ++progressSeq, at: Date.now(),
            answers, flaggedIndexes: Array.from(flagged), currentQ, tabSwitchCount
        }));
    } catch (e) {}
}

function clearBackup(seq) {
    try {
        const saved = JSON.parse(localStorage.getItem(backupKey()));
        if (saved && (seq === undefined || saved.seq === seq)) localStorage.removeItem(backupKey());
    } catch (e) {}
}

// Puts saved answers and flags back. The device copy wins unless the server's is clearly newer.
function restoreProgress(data) {
    let src = data;
    try {
        const local = JSON.parse(localStorage.getItem(backupKey()));
        const serverAt = data.lastSavedAt?.toMillis ? data.lastSavedAt.toMillis() : 0;
        if (local && serverAt <= local.at + 60000) {
            src = local;
            progressSeq = local.seq || 0;
        }
    } catch (e) {}

    answers        = src.answers || {};
    flagged        = new Set((src.flaggedIndexes || []).map(Number)
                        .filter(i => Number.isInteger(i) && i >= 0 && i < questions.length));
    tabSwitchCount = Math.max(src.tabSwitchCount || 0, data.tabSwitchCount || 0);
    const savedQ   = typeof src.currentQ === 'number' ? src.currentQ : 0;
    currentQ       = Math.min(Math.max(savedQ, 0), questions.length - 1);
}

function scheduleProgressSave() {
    writeBackup();
    clearTimeout(progressSaveTimer);
    progressSaveTimer = setTimeout(saveProgressNow, 800);
}

// Answers keyed by question, with the original option letters: the form the server marks.
function answersById() {
    const out = {};
    questions.forEach((q, i) => {
        if (!hasAnswer(i)) return;
        const a = answers[i];
        out[q.id] = q.type === 'theory' ? a : ((q._map && q._map[a]) || a);
    });
    return out;
}

async function saveProgressNow() {
    if (!currentAttemptRef || submitted) return;
    writeBackup();
    const seq = progressSeq;
    try {
        await currentAttemptRef.update({
            answers,
            byId: answersById(),
            flaggedIndexes: Array.from(flagged),
            currentQ,
            tabSwitchCount,
            lastSavedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        clearBackup(seq);
    } catch (e) {}
}

function toggleNavDrawer(forceState) {
    const sidebar  = document.getElementById('cbt-sidebar');
    const backdrop = document.getElementById('nav-backdrop');
    if (!sidebar || !backdrop) return;

    const shouldOpen = typeof forceState === 'boolean'
        ? forceState
        : !sidebar.classList.contains('active');

    sidebar.classList.toggle('active', shouldOpen);
    backdrop.classList.toggle('active', shouldOpen);
    document.body.style.overflow = shouldOpen ? 'hidden' : '';
}

function closeNavDrawer() {
    toggleNavDrawer(false);
}

function onNavDrawerKeydown(e) {
    if (e.key !== 'Escape') return;
    closeNavDrawer();
    document.getElementById('confirm-overlay').style.display = 'none';
}

window.toggleNavDrawer = toggleNavDrawer;

function startTimer() {
    updateTimerDisplay();
    timerInterval = setInterval(() => {
        secondsLeft--;
        updateTimerDisplay();
        if (secondsLeft <= 0) {
            clearInterval(timerInterval);
            autoSubmit();
        }
    }, 1000);
}

function updateTimerDisplay() {
    const mins = Math.floor(secondsLeft / 60).toString().padStart(2, '0');
    const secs = (secondsLeft % 60).toString().padStart(2, '0');
    document.getElementById('cbt-timer-text').textContent = mins + ':' + secs;

    const timerEl = document.getElementById('cbt-timer-display');
    timerEl.classList.remove('cbt-timer--warning', 'cbt-timer--danger');
    if (secondsLeft <= 60) timerEl.classList.add('cbt-timer--danger');
    else if (secondsLeft <= 5 * 60) timerEl.classList.add('cbt-timer--warning');
}

// ── Sections: A = objective, B = theory (only when a test has both) ─────────
const hasSections = () => questions.some(q => q.type === 'theory') && questions.some(q => q.type !== 'theory');
const secOf = i => questions[i].type === 'theory' ? 'B' : 'A';
const secIndexes = s => questions.map((_, i) => i).filter(i => secOf(i) === s);
const qNum = i => hasSections() ? secIndexes(secOf(i)).indexOf(i) + 1 : i + 1;
const qRef = i => hasSections() ? secOf(i) + qNum(i) : String(i + 1);
const SECTION_NAME = { A: 'Objective', B: 'Theory' };
const lastSeen = {};

// A segmented switch whose highlight slides to the chosen button.
function setGlide(bar, index) {
    bar.style.setProperty('--n', bar.querySelectorAll('button').length);
    bar.style.setProperty('--i', index);
    bar.querySelectorAll('button').forEach((b, i) => {
        b.classList.toggle('is-active', i === index);
        b.setAttribute('aria-pressed', String(i === index));
    });
}
const calmMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function slideIn(el, direction) {
    if (!el || !el.animate || calmMotion()) return;
    el.animate([{ opacity: 0, transform: `translateX(${direction * 36}px)` }, { opacity: 1, transform: 'translateX(0)' }],
        { duration: 420, easing: 'cubic-bezier(.22,.8,.24,1)' });
}

function goToSection(s) {
    if (secOf(currentQ) === s) return;
    const list = secIndexes(s);
    const target = list.includes(lastSeen[s]) ? lastSeen[s] : (list.find(i => !hasAnswer(i)) ?? list[0]);
    renderQuestion(target);
    window.scrollTo(0, 0);
}


function updateSectionTabs() {
    let bar = document.getElementById('cbt-sections');
    if (!hasSections()) { bar?.remove(); return; }
    if (!bar) {
        bar = document.createElement('nav');
        bar.id = 'cbt-sections';
        bar.className = 'cbt-sections glide';
        bar.setAttribute('aria-label', 'Test sections');
        bar.innerHTML = '<i class="glide__thumb" aria-hidden="true"></i>' + ['A', 'B'].map(s => `<button type="button" data-sec="${s}"><strong>Section ${s}</strong><span></span></button>`).join('');
        bar.addEventListener('click', e => { const b = e.target.closest('button'); if (b) goToSection(b.dataset.sec); });
        const shell = document.querySelector('.cbt-shell');
        shell.parentNode.insertBefore(bar, shell);
    }
    bar.querySelectorAll('button').forEach(b => {
        const s = b.dataset.sec, list = secIndexes(s);
        b.querySelector('span').textContent = `${SECTION_NAME[s]} · ${list.filter(hasAnswer).length}/${list.length}`;
    });
    const index = secOf(currentQ) === 'A' ? 0 : 1;
    const changed = bar.dataset.at !== undefined && bar.dataset.at !== String(index);
    bar.dataset.at = index;
    setGlide(bar, index);
    // The question slides in from the side of the section being opened
    if (changed) slideIn(document.querySelector('.cbt-question-card'), index ? 1 : -1);
}

function renderQuestion(index) {
    currentQ = index;
    const q  = questions[index];

    const isTheory = q.type === 'theory';
    lastSeen[secOf(index)] = index;
    document.getElementById('q-number').textContent = (hasSections() ? 'Section ' + secOf(index) + ' · ' : '') +
        'Question ' + qNum(index) + ' of ' + (hasSections() ? secIndexes(secOf(index)).length : questions.length) +
        (isTheory ? ' · ' + (q.marks || 1) + (Number(q.marks || 1) === 1 ? ' mark' : ' marks') : '');
    document.getElementById('q-text').textContent   = q.questionText;
    renderPassageFor(q, index);

    updateFlagButton();

    const optionsEl = document.getElementById('q-options');
    optionsEl.innerHTML = '';
    optionsEl.style.display = isTheory ? 'none' : '';
    renderTheoryFor(q, index);
    const optionLetters = ['A', 'B', 'C', 'D'];
    const optionKeys    = ['optionA', 'optionB', 'optionC', 'optionD'];

    optionKeys.forEach((key, i) => {
        if (isTheory || !q[key]) return;
        const letter = optionLetters[i];
        const btn    = document.createElement('button');
        btn.className = 'cbt-option' + (answers[index] === letter ? ' cbt-option--selected' : '');
        btn.innerHTML = `
            <span class="cbt-option-letter">${letter}</span>
            <span>${q[key]}</span>
        `;
        btn.addEventListener('click', () => selectAnswer(index, letter));
        optionsEl.appendChild(btn);
    });

    document.querySelector('.cbt-nav-btn--prev').disabled = (index === 0);

    const nextBtn = document.getElementById('next-btn');
    const isLast = index === questions.length - 1;
    const endOfA = hasSections() && secOf(index) === 'A' && index === secIndexes('A').length - 1;
    if (isLast) {
        nextBtn.innerHTML = 'Submit test <i data-lucide="send" style="width:14px;height:14px;"></i>';
        nextBtn.className = 'cbt-nav-btn cbt-nav-btn--submit';
        nextBtn.onclick   = confirmSubmit;
    } else {
        nextBtn.innerHTML = (endOfA ? 'Go to Section B' : 'Next') + ' <i data-lucide="arrow-right" style="width:14px;height:14px;"></i>';
        nextBtn.className = 'cbt-nav-btn cbt-nav-btn--next';
        nextBtn.onclick   = () => { nextQuestion(); if (endOfA) window.scrollTo(0, 0); };
    }
    // Only one Submit button on screen at a time
    const topSubmit = document.querySelector('.cbt-topbar__actions .cbt-nav-btn--submit');
    if (topSubmit) topSubmit.style.setProperty('visibility', isLast ? 'hidden' : 'visible', 'important');

    refreshProgress();
    lucide.createIcons();

    scheduleProgressSave();
}

function refreshProgress() {
    document.getElementById('q-progress').textContent = answeredCount() + ' of ' + questions.length + ' answered';
    updatePalette();
    updateProgressStats();
    updateNavToggleCount();
    updateProgressBar();
    updateSectionTabs();
}

// ── Passages (several question types share one passage) ─────────────────────
const PASSAGE_META = {
    text:     { label: 'Reading passage', icon: 'book-open' },
    cloze:    { label: 'Cloze passage',   icon: 'type' },
    poem:     { label: 'Poem',            icon: 'feather' },
    dialogue: { label: 'Dialogue',        icon: 'messages-square' },
    table:    { label: 'Data table',      icon: 'table' },
    image:    { label: 'Picture',         icon: 'image' }
};

function cbtEsc(str) {
    return String(str == null ? '' : str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function getPassage(id) {
    return (testData && Array.isArray(testData.passages) ? testData.passages : []).find(p => p.id === id) || null;
}

function passageBodyHtml(p) {
    const text = p.text || '';
    if (p.type === 'table') {
        const rows = text.split('\n').map(r => r.trim()).filter(Boolean).map(r => r.split('|').map(c => c.trim()));
        if (rows.length) {
            const head = rows[0].map(c => '<th>' + cbtEsc(c) + '</th>').join('');
            const body = rows.slice(1).map(r => '<tr>' + r.map(c => '<td>' + cbtEsc(c) + '</td>').join('') + '</tr>').join('');
            return '<div class="cbt-passage__tablewrap"><table class="cbt-passage__table"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>';
        }
    }
    if (p.type === 'image') {
        const url = /^https?:\/\//i.test(p.imageUrl || '') ? p.imageUrl : '';
        return (url ? '<button type="button" class="cbt-zoom" aria-label="View picture full screen"><img class="cbt-passage__img" src="' + cbtEsc(url) + '" alt="' + cbtEsc(p.title || 'Picture') + '"><span>Tap to enlarge</span></button>' : '') +
               (text ? '<div class="cbt-passage__text">' + cbtEsc(text) + '</div>' : '');
    }
    if (p.type === 'dialogue') {
        return '<div class="cbt-passage__text cbt-passage__text--dialogue">' + text.split('\n').filter(l => l.trim()).map(line => {
            const m = line.match(/^([^:]{1,30}):\s*(.*)$/);
            return m ? '<p><strong>' + cbtEsc(m[1]) + ':</strong> ' + cbtEsc(m[2]) + '</p>' : '<p>' + cbtEsc(line) + '</p>';
        }).join('') + '</div>';
    }
    return '<div class="cbt-passage__text cbt-passage__text--' + cbtEsc(p.type || 'text') + '">' + cbtEsc(text) + '</div>';
}

function syncPassageMore(body) {
    const wrap = body.parentNode;
    const more = body.scrollHeight - body.clientHeight - body.scrollTop > 12;
    wrap.classList.toggle('has-more', more);
}

function renderPassageFor(q, index) {
    let host = document.getElementById('q-passage');
    if (!host) {
        host = document.createElement('div');
        host.id = 'q-passage';
        const qt = document.getElementById('q-text');
        qt.parentNode.insertBefore(host, qt);
    }
    const p = q.passageId ? getPassage(q.passageId) : null;
    if (!p) { host.innerHTML = ''; host.dataset.pid = ''; return; }

    let pos = 0, tot = 0;
    questions.forEach((x, i) => { if (x.passageId === q.passageId && x.type === q.type) { tot++; if (i <= index) pos++; } });

    if (host.dataset.pid === p.id) {
        // Same passage as the previous question: keep it (and the reader's scroll position) as is.
        const c = host.querySelector('.cbt-passage__count');
        if (c) { c.textContent = 'Q ' + pos + ' of ' + tot; c.style.display = tot > 1 ? '' : 'none'; }
        return;
    }
    host.dataset.pid = p.id;
    const meta = PASSAGE_META[p.type] || PASSAGE_META.text;
    host.innerHTML =
        '<section class="cbt-passage cbt-passage--' + cbtEsc(p.type || 'text') + '">' +
          '<div class="cbt-passage__head">' +
            '<span class="cbt-passage__icon"><i data-lucide="' + meta.icon + '" style="width:14px;height:14px;"></i></span>' +
            '<span class="cbt-passage__title">' + cbtEsc(p.title || meta.label) + '</span>' +
            '<span class="cbt-passage__count" style="' + (tot > 1 ? '' : 'display:none;') + '">Q ' + pos + ' of ' + tot + '</span>' +
          '</div>' +
          '<div class="cbt-passage__wrap">' +
            '<div class="cbt-passage__body" tabindex="0">' + passageBodyHtml(p) + '</div>' +
            '<div class="cbt-passage__more" aria-hidden="true"><span>Scroll to read more</span></div>' +
          '</div>' +
        '</section>';
    const body = host.querySelector('.cbt-passage__body');
    body.addEventListener('scroll', () => syncPassageMore(body), { passive: true });
    requestAnimationFrame(() => syncPassageMore(body));
    setTimeout(() => syncPassageMore(body), 300);
}

// ── Full-screen picture viewer ──────────────────────────────────────────────
function openPictureViewer(img) {
    const opener = img.closest('button');
    const view = document.createElement('div');
    view.className = 'cbt-viewer';
    view.setAttribute('role', 'dialog');
    view.setAttribute('aria-modal', 'true');
    view.setAttribute('aria-label', 'Picture');
    view.innerHTML = '<div class="cbt-viewer__bar"><button type="button" data-v="zoom">Zoom in</button><button type="button" data-v="close">Close</button></div>' +
        '<div class="cbt-viewer__stage"><img alt=""></div>';
    const big = view.querySelector('img');
    big.src = img.src;
    big.alt = img.alt;
    const close = () => { view.remove(); document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; opener?.focus(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    view.addEventListener('click', e => {
        if (e.target.dataset.v === 'zoom') {
            const on = view.classList.toggle('is-zoomed');
            e.target.textContent = on ? 'Fit to screen' : 'Zoom in';
        } else close();       // tapping the picture or the dark area goes back
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(view);
    document.body.style.overflow = 'hidden';
    view.querySelector('[data-v="close"]').focus();
}
document.addEventListener('click', e => {
    const zoom = e.target.closest && e.target.closest('.cbt-zoom');
    if (zoom) openPictureViewer(zoom.querySelector('img'));
});

// ── Theory questions ────────────────────────────────────────────────────────
function normAns(s) {
    return String(s == null ? '' : s).toLowerCase()
        .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
        .replace(/\s+/g, ' ').trim().replace(/[.,;:!?]+$/, '').trim();
}
function matchesAccepted(value, accepted) {
    const v = normAns(value);
    if (!v) return false;
    return (accepted || []).some(a => normAns(a) === v);
}

function renderTheoryFor(q, index) {
    let host = document.getElementById('q-theory');
    if (!host) {
        host = document.createElement('div');
        host.id = 'q-theory';
        const opts = document.getElementById('q-options');
        opts.parentNode.insertBefore(host, opts.nextSibling);
        host.addEventListener('input', onTheoryInput);
        host.addEventListener('click', onTheoryClick);
    }
    if (q.type !== 'theory') { host.innerHTML = ''; return; }

    const a = answers[index];
    let html = '';

    if (q.theoryType === 'short') {
        html = '<input type="text" class="cbt-theory-input" data-sub="" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Type your answer here" value="' + cbtEsc(typeof a === 'string' ? a : '') + '">';
    } else if (q.theoryType === 'essay') {
        const val = typeof a === 'string' ? a : '';
        html = '<textarea class="cbt-theory-input cbt-theory-input--essay" data-sub="" rows="9" placeholder="Write your answer here…">' + cbtEsc(val) + '</textarea>' +
               '<div class="cbt-theory-wc" id="q-wordcount">' + countWords(val) + ' words</div>';
    } else if (q.theoryType === 'gap') {
        const vals = (a && typeof a === 'object') ? a : {};
        const answersList = q.gapAnswers || [];
        const parts = String(q.gapTemplate || '').split(/\{\{(\d+)\}\}/);
        let body = '';
        parts.forEach((seg, i) => {
            if (i % 2 === 0) { body += cbtEsc(seg); return; }
            const gi = Number(seg);
            const longest = Math.max(4, ...((answersList[gi] && answersList[gi].answers) || ['abcd']).map(x => String(x).length));
            body += '<input type="text" class="cbt-gap-input" data-sub="' + gi + '" aria-label="Gap ' + (gi + 1) + '" autocomplete="off" autocapitalize="off" spellcheck="false" ' +
                    'style="width:' + Math.min(Math.max(longest + 3, 7), 28) + 'ch;" placeholder="(' + (gi + 1) + ')" value="' + cbtEsc(vals[gi] || '') + '">';
        });
        const bank = String(q.wordBank || '').split(',').map(x => x.trim()).filter(Boolean);
        html = (bank.length ? '<div class="cbt-wordbank"><span class="cbt-wordbank__label">Word bank</span>' +
                    bank.map(w => '<button type="button" class="cbt-wordbank__chip" data-word="' + cbtEsc(w) + '">' + cbtEsc(w) + '</button>').join('') + '</div>' : '') +
               '<div class="cbt-gap-text">' + body + '</div>';
    } else if (q.theoryType === 'parts') {
        const vals = (a && typeof a === 'object') ? a : {};
        html = (q.parts || []).map((pt, i) =>
            '<div class="cbt-part">' +
              '<div class="cbt-part__head"><span class="cbt-part__label">(' + String.fromCharCode(97 + i) + ')</span>' +
              '<span class="cbt-part__prompt">' + cbtEsc(pt.prompt) + '</span>' +
              '<span class="cbt-part__marks">' + (pt.marks || 1) + (Number(pt.marks || 1) === 1 ? ' mark' : ' marks') + '</span></div>' +
              '<textarea class="cbt-theory-input" data-sub="' + i + '" rows="3" placeholder="Your answer to part (' + String.fromCharCode(97 + i) + ')">' + cbtEsc(vals[i] || '') + '</textarea>' +
            '</div>').join('');
    }
    host.innerHTML = '<div class="cbt-theory cbt-theory--' + cbtEsc(q.theoryType || 'short') + '">' + html + '</div>';
}

function countWords(t) { const m = String(t || '').trim().match(/\S+/g); return m ? m.length : 0; }

function setTheoryAnswer(index, sub, value) {
    if (sub === '' || sub === null) {
        if (String(value).trim() === '') delete answers[index]; else answers[index] = value;
    } else {
        const o = (answers[index] && typeof answers[index] === 'object') ? answers[index] : {};
        if (String(value).trim() === '') delete o[sub]; else o[sub] = value;
        if (Object.keys(o).length) answers[index] = o; else delete answers[index];
    }
    refreshProgress();
    scheduleProgressSave();
}

function onTheoryInput(e) {
    const el = e.target;
    if (!el.matches || !el.matches('[data-sub]')) return;
    setTheoryAnswer(currentQ, el.getAttribute('data-sub'), el.value);
    const wc = document.getElementById('q-wordcount');
    if (wc && el.classList.contains('cbt-theory-input--essay')) wc.textContent = countWords(el.value) + ' words';
}

let _lastGapInput = null;
document.addEventListener('focusin', e => {
    if (e.target && e.target.classList && e.target.classList.contains('cbt-gap-input')) _lastGapInput = e.target;
});

function onTheoryClick(e) {
    const chip = e.target.closest && e.target.closest('.cbt-wordbank__chip');
    if (!chip) return;
    const host = document.getElementById('q-theory');
    const inputs = Array.from(host.querySelectorAll('.cbt-gap-input'));
    let target = (_lastGapInput && host.contains(_lastGapInput) && !_lastGapInput.value) ? _lastGapInput : inputs.find(i => !i.value);
    if (!target) target = _lastGapInput && host.contains(_lastGapInput) ? _lastGapInput : inputs[0];
    if (!target) return;
    target.value = chip.getAttribute('data-word');
    setTheoryAnswer(currentQ, target.getAttribute('data-sub'), target.value);
    const next = inputs.find(i => !i.value);
    (next || target).focus();
}

// Marks one question. Auto-markable parts are marked here; the rest wait for the teacher.
function gradeTheory(q, a) {
    const items = [];
    const marks = Number(q.marks) || 1;
    if (q.theoryType === 'short') {
        const accepted = (q.acceptedAnswers || []).filter(x => String(x).trim());
        const ans = typeof a === 'string' ? a : '';
        const auto = accepted.length > 0;
        items.push({ label: '', answer: ans, accepted, max: marks, auto, pending: !auto,
                     earned: auto && matchesAccepted(ans, accepted) ? marks : 0 });
    } else if (q.theoryType === 'essay') {
        items.push({ label: '', answer: typeof a === 'string' ? a : '', accepted: [], max: marks, auto: false, pending: true, earned: 0 });
    } else if (q.theoryType === 'gap') {
        const per = Number(q.gapMarks) || 1;
        (q.gapAnswers || []).forEach((g, i) => {
            const ans = a && typeof a === 'object' ? (a[i] || '') : '';
            const accepted = (g && g.answers) || [];
            items.push({ label: 'Gap ' + (i + 1), answer: ans, accepted, max: per, auto: true, pending: false,
                         earned: matchesAccepted(ans, accepted) ? per : 0 });
        });
    } else if (q.theoryType === 'parts') {
        (q.parts || []).forEach((pt, i) => {
            const ans = a && typeof a === 'object' ? (a[i] || '') : '';
            const accepted = (pt.accepted || []).filter(x => String(x).trim());
            const pm = Number(pt.marks) || 1;
            const auto = accepted.length > 0;
            items.push({ label: '(' + String.fromCharCode(97 + i) + ') ' + (pt.prompt || ''), answer: ans, accepted, max: pm, auto, pending: !auto,
                         earned: auto && matchesAccepted(ans, accepted) ? pm : 0 });
        });
    }
    const max = items.reduce((t, it) => t + it.max, 0);
    const earned = items.reduce((t, it) => t + (it.pending ? 0 : it.earned), 0);
    const pending = items.some(it => it.pending);
    return { items, max, earned, pending };
}

function selectAnswer(qIndex, letter) {
    if (submitted) return;
    answers[qIndex] = letter;
    renderQuestion(qIndex);
}

function updateFlagButton() {
    const btn  = document.getElementById('flag-btn');
    const isOn = flagged.has(currentQ);
    btn.classList.toggle('cbt-flag-btn--flagged', isOn);
    btn.setAttribute('aria-pressed', String(isOn));
    btn.innerHTML = '<i data-lucide="flag" style="width:13px;height:13px;" aria-hidden="true"></i> ' +
        (isOn ? 'Flagged' : 'Flag for review');
}

// Only the flag display is updated, so a typed answer keeps its cursor and scroll position.
function toggleFlag() {
    if (submitted) return;
    if (flagged.has(currentQ)) flagged.delete(currentQ);
    else flagged.add(currentQ);
    updateFlagButton();
    refreshProgress();
    lucide.createIcons();

    // Save straight away, so a flag is not lost if the page is closed or reloaded.
    clearTimeout(progressSaveTimer);
    saveProgressNow();
}

function nextQuestion() {
    if (currentQ < questions.length - 1) renderQuestion(currentQ + 1);
}

function prevQuestion() {
    if (currentQ > 0) renderQuestion(currentQ - 1);
}

function buildPalette() {
    const grid = document.getElementById('palette-grid');
    grid.innerHTML = '';
    questions.forEach((_, i) => {
        if (hasSections() && qNum(i) === 1) {
            const head = document.createElement('div');
            head.className = 'cbt-palette-section';
            head.textContent = 'Section ' + secOf(i) + ': ' + SECTION_NAME[secOf(i)];
            grid.appendChild(head);
        }
        const btn = document.createElement('button');
        btn.className    = 'cbt-palette-btn';
        btn.textContent  = qNum(i);
        btn.addEventListener('click', () => {
            renderQuestion(i);
            closeNavDrawer();
        });
        grid.appendChild(btn);
    });
    updatePalette();
}

function updatePalette() {
    const btns = document.querySelectorAll('.cbt-palette-btn');
    btns.forEach((btn, i) => {
        btn.classList.remove('cbt-palette-btn--answered', 'cbt-palette-btn--flagged', 'cbt-palette-btn--current');
        if (i === currentQ)         btn.classList.add('cbt-palette-btn--current');
        else if (hasAnswer(i))      btn.classList.add('cbt-palette-btn--answered');

        // The flag is a corner marker on top of the current / answered colour.
        const isFlagged = flagged.has(i);
        btn.classList.toggle('cbt-palette-btn--flagged', isFlagged);
        btn.setAttribute('aria-label', 'Go to question ' + qRef(i) +
            (hasAnswer(i) ? ', answered' : ', not answered') + (isFlagged ? ', flagged' : ''));
    });
}

function updateProgressStats() {
    const total    = questions.length;
    const answered = answeredCount();
    const fl       = flagged.size;
    const unanswered = total - answered;
    document.getElementById('progress-stats').innerHTML = `
        <span style="color:#1a56db;font-weight:700;">${answered}</span> answered<br>
        <span style="color:#f59e0b;font-weight:700;">${fl}</span> flagged<br>
        <span style="color:#94a3b8;font-weight:700;">${unanswered}</span> not answered
    `;
}

function updateNavToggleCount() {
    const el = document.getElementById('nav-toggle-count');
    if (!el) return;
    el.textContent = answeredCount() + '/' + questions.length;
}

function updateProgressBar() {
    const fill = document.getElementById('progress-bar-fill');
    if (!fill || !questions.length) return;
    const pct = Math.round((answeredCount() / questions.length) * 100);
    fill.style.width = pct + '%';
}

function onVisibilityChange() {
    if (document.hidden && !submitted) recordTabSwitch('tab_hidden');
}
function onWindowBlur() {
    if (!submitted) recordTabSwitch('window_blur');
}

async function recordTabSwitch(type) {
    tabSwitchCount++;
    const banner  = document.getElementById('tab-warn-banner');
    const warnTxt = document.getElementById('tab-warn-text');
    banner.style.display = 'flex';
    warnTxt.textContent  = 'You left this page (' + tabSwitchCount + ' time' + (tabSwitchCount > 1 ? 's' : '') + '). This has been recorded.';

    try {
        await db.collection('cbt_proctoring').add({
            testId,
            pupilId:   currentUser.uid,
            eventType: type,
            timestamp: firebase.firestore.FieldValue.serverTimestamp(),
            switchCount: tabSwitchCount
        });
    } catch(e) {}

    scheduleProgressSave();

    lucide.createIcons();
}

function confirmSubmit() {
    const unanswered = questions.length - answeredCount();
    let desc = 'Are you sure you want to submit your answers?';
    if (unanswered > 0) {
        const per = hasSections() ? ' (' + ['A', 'B'].map(s => `Section ${s}: ${secIndexes(s).filter(i => !hasAnswer(i)).length}`).join(', ') + ')' : '';
        desc = `You have ${unanswered} unanswered question${unanswered > 1 ? 's' : ''}${per}. Are you sure you want to submit?`;
    }
    document.getElementById('confirm-desc').textContent = desc;
    renderConfirmFlags();
    closeNavDrawer();
    document.getElementById('confirm-overlay').style.display = 'flex';
}

// Reminds the pupil about flagged questions before submitting, with one tap to go back to each.
function renderConfirmFlags() {
    const box  = document.getElementById('confirm-flags');
    const list = document.getElementById('confirm-flags-list');
    if (!box || !list) return;

    const items = Array.from(flagged).filter(i => questions[i]).sort((a, b) => a - b);
    box.hidden = items.length === 0;
    list.innerHTML = '';
    if (!items.length) return;

    document.getElementById('confirm-flags-text').textContent =
        'You flagged ' + items.length + ' question' + (items.length > 1 ? 's' : '') +
        ' for review. Tap a number to go back to it.';

    items.forEach(i => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cbt-confirm-flags__btn';
        btn.textContent = qRef(i);
        btn.setAttribute('aria-label', 'Review flagged question ' + qRef(i));
        btn.addEventListener('click', () => {
            document.getElementById('confirm-overlay').style.display = 'none';
            renderQuestion(i);
            document.getElementById('q-number').scrollIntoView({ block: 'center' });
        });
        list.appendChild(btn);
    });
}

function autoSubmit() {
    window.showToast?.('Time is up! Submitting automatically.', 'warning', 4000);
    submitTest();
}

function showSubmittingOverlay() {
    if (document.getElementById('cbt-submitting-overlay')) return;
    const overlay = document.createElement('div');
    overlay.id = 'cbt-submitting-overlay';
    overlay.className = 'cbt-submitting-overlay';
    overlay.innerHTML = `
        <div class="cbt-submitting-card">
            <div class="cbt-submitting-text">Submitting your answers…</div>
        </div>
    `;
    document.body.appendChild(overlay);
}

function hideSubmittingOverlay() {
    const overlay = document.getElementById('cbt-submitting-overlay');
    if (overlay) overlay.remove();
}

async function submitTest() {
    if (submitted) return;
    submitted = true;

    clearTimeout(progressSaveTimer);
    document.getElementById('confirm-overlay').style.display = 'none';
    clearInterval(timerInterval);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('blur', onWindowBlur);
    document.removeEventListener('keydown', onNavDrawerKeydown);
    closeNavDrawer();

    try { document.exitFullscreen(); } catch(e) {}

    showSubmittingOverlay();

    // Answers go to the school server, which marks them. MCQ letters are translated back
    // to the original letters first (the pupil saw a shuffled order).
    const payloadAnswers = answersById();
    const flaggedIds = Array.from(flagged).map(i => questions[i] && questions[i].id).filter(Boolean);

    let res = null;
    let lastErr = null;
    for (let attempt = 0; attempt < 4 && !res; attempt++) {
        try {
            res = await FahmidAPI.post('/cbt/submit', {
                testId, answers: payloadAnswers, flaggedIds, sectioned: true, tabSwitchCount, resitCount
            });
        } catch (e) {
            lastErr = e;
            // A clear "no" from the server (already submitted, not allowed) will not change on retry
            if (e.status >= 400 && e.status < 500 && e.status !== 429) break;
            await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
        }
    }

    hideSubmittingOverlay();

    if (!res) {
        if (lastErr && lastErr.status === 409) {
            window.showToast?.((lastErr.message || 'This test was already submitted.') + ' Taking you back to the portal.', 'warning', 8000);
            setTimeout(() => { window.location.href = 'pupil.html'; }, 4000);
            return;
        }
        submitted = false;
        window.showToast?.((lastErr && lastErr.message ? lastErr.message + ' ' : '') +
            'Your answers are safe. Press Submit again.', 'danger', 9000);
        return;
    }

    clearBackup();

    // Build the review the way the pupil saw the questions (shuffled option order).
    const byId = {};
    (res.review || []).forEach(r => { byId[r.qid] = r; });
    const reviewData = questions.map((q, i) => {
        const r = byId[q.id] || {};
        if (q.type === 'theory') return Object.assign({}, r, { flagged: flagged.has(i) });
        let correctShown = null;
        Object.keys(q._map || {}).forEach(letter => { if (q._map[letter] === r.correctAnswer) correctShown = letter; });
        return {
            type: 'mcq', marks: 1, earned: r.earned || 0, passageId: q.passageId || null,
            questionText: q.questionText,
            optionA: q.optionA ?? null, optionB: q.optionB ?? null,
            optionC: q.optionC ?? null, optionD: q.optionD ?? null,
            correctAnswer: correctShown,
            // A late hand-in is marked from the server's saved copy, so show what was actually marked
            pupilAnswer: res.late ? (Object.keys(q._map || {}).find(l => q._map[l] === r.pupilAnswer) || null) : (answers[i] || null),
            isCorrect: !!r.isCorrect, flagged: flagged.has(i)
        };
    });

    if (res.late) window.showToast?.('Time was up, so only the answers saved before the deadline were marked.', 'warning', 8000);

    showResultScreen({
        correct: res.correct, wrong: res.wrong, skipped: res.skipped,
        total: res.total, pct: res.pct, grade: res.grade,
        reviewData, earnedMarks: res.earnedMarks, pendingMarks: res.pendingMarks
    });
}

function showResultScreen({ correct, wrong, skipped, total, pct, grade, reviewData, earnedMarks, pendingMarks }) {
    document.getElementById('test-screen').style.display   = 'none';
    document.getElementById('result-screen').style.display = 'block';

    document.getElementById('score-pct').textContent   = pct + '%';

    const waiting = (reviewData || []).filter(r => r.pending).length;
    document.getElementById('result-title').textContent =
        pendingMarks > 0 ? 'Test submitted' : pct >= 50 ? 'Well done' : 'Test complete';
    document.getElementById('result-subtitle').textContent = pendingMarks > 0
        ? `${earnedMarks} of ${total} marks so far. Your teacher still has ${pendingMarks} mark${pendingMarks === 1 ? '' : 's'} to award, so your score may go up.`
        : `You scored ${earnedMarks} out of ${total}. Grade ${grade}.`;
    document.getElementById('r-correct').textContent  = correct;
    document.getElementById('r-wrong').textContent    = wrong;
    document.getElementById('r-skipped').textContent  = skipped;
    document.getElementById('r-waiting').textContent  = waiting;
    document.getElementById('r-waiting-row').hidden   = !waiting;

    const ring = document.getElementById('score-ring');
    ring.classList.remove('cbt-score-ring--pass', 'cbt-score-ring--fail');
    if (!(pendingMarks > 0)) ring.classList.add(pct >= 50 ? 'cbt-score-ring--pass' : 'cbt-score-ring--fail');

    window._cbtReviewData = reviewData;
    showReview();
    lucide.createIcons();
    window.scrollTo(0, 0);
}

// What happened with one answer: used for the label and for the filter.
function reviewState(item) {
    if (item.pending) return ['wait', 'Waiting for teacher'];
    if (item.type === 'theory') {
        if (item.earned >= item.marks) return ['ok', `${item.earned} of ${item.marks} mark${item.marks === 1 ? '' : 's'}`];
        if (!item.pupilAnswer) return ['bad', 'Not answered'];
        return [item.earned > 0 ? 'part' : 'bad', `${item.earned} of ${item.marks} mark${item.marks === 1 ? '' : 's'}`];
    }
    if (item.isCorrect) return ['ok', 'Correct'];
    return ['bad', item.pupilAnswer ? 'Wrong' : 'Not answered'];
}

function reviewOptions(item) {
    return ['A', 'B', 'C', 'D'].map(letter => {
        const text = item['option' + letter];
        if (!text) return '';
        const mine = item.pupilAnswer === letter, right = item.correctAnswer === letter;
        const note = mine && right ? 'Your answer, correct' : mine ? 'Your answer' : right ? 'Correct answer' : '';
        return `<li class="${right ? 'is-right' : mine ? 'is-wrong' : ''}"><b>${letter}</b><span>${cbtEsc(text)}</span>${note ? `<em>${note}</em>` : ''}</li>`;
    }).join('');
}

function reviewWritten(item) {
    let html = '';
    if (item.gapTemplate) {
        html += '<p class="rv__sentence">' + String(item.gapTemplate).split(/\{\{(\d+)\}\}/).map((seg, i) => {
            if (i % 2 === 0) return cbtEsc(seg);
            const gap = (item.items || [])[Number(seg)] || {};
            return `<u class="${gap.earned ? 'is-right' : 'is-wrong'}">(${Number(seg) + 1}) ${cbtEsc(gap.answer || 'blank')}</u>`;
        }).join('') + '</p>';
    }
    // A gap already shows in the sentence; list it again only to give the correct word
    const rows = (item.items || []).filter(it => !item.gapTemplate || it.earned < it.max);
    html += rows.map(it =>
        '<div class="rv__written">' +
            (it.label ? `<div class="rv__label">${cbtEsc(it.label)}</div>` : '') +
            `<div class="rv__ans">${it.answer ? cbtEsc(it.answer) : '<em>No answer</em>'}</div>` +
            (it.auto && it.earned < it.max && (it.accepted || []).length ? `<div class="rv__key">Correct answer: ${cbtEsc(it.accepted[0])}</div>` : '') +
            (it.label ? `<div class="rv__marks">${it.pending ? 'Waiting for teacher' : it.earned + ' of ' + it.max}</div>` : '') +
        '</div>').join('');
    if (item.modelAnswer) html += `<div class="rv__guide"><strong>Marking guide</strong>${cbtEsc(item.modelAnswer)}</div>`;
    return html;
}

function showReview() {
    const list = document.getElementById('review-list');
    const data = window._cbtReviewData || [];
    let html = '', section = '';
    const shownMaterial = new Set();

    data.forEach((item, i) => {
        if (hasSections() && secOf(i) !== section) {
            if (section) html += '</section>';
            section = secOf(i);
            html += `<section class="rv-group"><h4>Section ${section}: ${SECTION_NAME[section]}</h4>`;
        }
        const [state, label] = reviewState(item);
        const passage = item.passageId ? getPassage(item.passageId) : null;
        let material = '';
        if (passage) {
            const name = passage.title || PASSAGE_META[passage.type]?.label || 'Material';
            material = `<details class="rv__material" ${shownMaterial.has(passage.id) ? '' : 'open'}><summary class="fold">${cbtEsc(name)} <i data-lucide="chevron-down" aria-hidden="true"></i></summary><div>${passageBodyHtml(passage)}</div></details>`;
            shownMaterial.add(passage.id);
        }
        html += `<article class="rv" data-state="${state}" data-flag="${item.flagged ? 1 : 0}">
            <header><span class="rv__num">Question ${qNum(i)}</span>${item.flagged ? '<span class="rv__tag">Flagged</span>' : ''}<span class="rv__tag rv__tag--${state}">${label}</span></header>
            ${material}
            <p class="rv__q">${cbtEsc(item.questionText)}</p>
            ${item.type === 'theory' ? reviewWritten(item) : `<ul class="rv__opts">${reviewOptions(item)}</ul>`}
        </article>`;
    });
    if (section) html += '</section>';
    list.innerHTML = html + '<p class="rv-empty" hidden></p>';

    const filters = [
        ['all', 'All', () => true, ''],
        ['missed', 'Missed', el => el.dataset.state === 'bad' || el.dataset.state === 'part', 'You did not miss any marked question.'],
        ['flagged', 'Flagged', el => el.dataset.flag === '1', 'You did not flag any question.']
    ];
    const bar = document.getElementById('review-filter');
    bar.innerHTML = '<i class="glide__thumb" aria-hidden="true"></i>' +
        filters.map(f => `<button type="button" data-f="${f[0]}">${f[1]}</button>`).join('');
    setGlide(bar, 0);
    bar.onclick = e => {
        const btn = e.target.closest('button');
        if (!btn) return;
        const index = filters.findIndex(f => f[0] === btn.dataset.f);
        const [, , keep, emptyText] = filters[index];
        setGlide(bar, index);
        list.querySelectorAll('.rv').forEach(el => { el.hidden = !keep(el); });
        list.querySelectorAll('.rv-group').forEach(g => { g.hidden = !g.querySelector('.rv:not([hidden])'); });
        const empty = list.querySelector('.rv-empty');
        empty.hidden = !!list.querySelector('.rv:not([hidden])');
        empty.textContent = emptyText;
        slideIn(list, 1);
    };
    document.getElementById('review-container').style.display = 'block';
}

function getGradeFromPct(pct) {
    if (pct >= 75) return 'A1';
    if (pct >= 70) return 'B2';
    if (pct >= 65) return 'B3';
    if (pct >= 60) return 'C4';
    if (pct >= 55) return 'C5';
    if (pct >= 50) return 'C6';
    if (pct >= 45) return 'D7';
    if (pct >= 40) return 'D8';
    return 'F9';
}

function showError(msg) {
    document.getElementById('loading-screen').style.display = 'none';
    document.body.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px;">
            <div style="background:#ffffff;border-radius:20px;padding:40px;max-width:460px;text-align:center;box-shadow:0 8px 40px rgba(0,0,0,0.1);">
                <div style="width:56px;height:56px;border-radius:50%;background:#fef2f2;color:#dc2626;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;">
                    <i data-lucide="alert-triangle" style="width:26px;height:26px;"></i>
                </div>
                <h2 style="font-family:'Plus Jakarta Sans',sans-serif;font-size:1.3rem;font-weight:800;color:#0f172a;margin-bottom:10px;">Cannot Load Test</h2>
                <p style="font-size:14px;color:#64748b;margin-bottom:24px;">${msg}</p>
                <a href="pupil.html" style="display:inline-block;padding:12px 28px;background:#1a56db;color:white;border-radius:9999px;font-weight:700;text-decoration:none;font-size:14px;">Back to Portal</a>
            </div>
        </div>
    `;
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

window.startTest      = startTest;
window.goToSection    = goToSection;
window.nextQuestion   = nextQuestion;
window.prevQuestion   = prevQuestion;
window.toggleFlag     = toggleFlag;
window.confirmSubmit  = confirmSubmit;
window.submitTest     = submitTest;
window.showReview     = showReview;
