/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * CBT Teacher Module — Create and manage tests
 * @version 1.7.0 - Teachers can allow a retake, and send CBT scores into the Results draft
 */

'use strict';

// ── Module state ──────────────────────────────────────────────────────────
let cbtQuestionCount  = 0;
let cbtEditingTestId  = null;
let cbtCurrentSection = 'list'; // 'list' | 'create' | 'manage'

// ── Entry point — called by teacher section loader ─────────────────────────
async function loadCbtSection() {
    const container = document.getElementById('cbt-section-content');
    if (!container) return;

    renderCbtListView(container);
    await loadCbtTests(container);
}

// ── Render the list view shell ─────────────────────────────────────────────
function renderCbtListView(container) {
    container.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;flex-wrap:wrap;gap:12px;">
            <div>
                <h3 style="font-family:'Plus Jakarta Sans',sans-serif;font-size:1.1rem;font-weight:800;color:#0f172a;margin:0 0 2px;">My Tests &amp; Exams</h3>
                <p style="font-size:13px;color:#64748b;margin:0;">Create and manage online objective tests for your class.</p>
            </div>
            <button class="btn tp-btn-primary" onclick="showCbtCreateForm()">
                <i data-lucide="plus" style="width:16px;height:16px;"></i>
                Create New Test
            </button>
        </div>
        <div id="cbt-tests-list">${cbtListSkeleton()}</div>
    `;
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

// ── Skeleton loading states ────────────────────────────────────────────
// Drawn with the real classes, so nothing moves when the data arrives.
const CBT_COUNT_KEY = 'fahmid_cbt_count';

function cbtLastCount() {
    let n = 0;
    try { n = parseInt(localStorage.getItem(CBT_COUNT_KEY), 10) || 0; } catch (e) { /* optional */ }
    return Math.min(n || 3, 8);
}

function cbtSkeletonCards(n) {
    const sk = w => TeacherKit.sk(w);
    const btn = (variant, icon, label) => `
        <button class="cbt-mgr-btn cbt-mgr-btn--${variant}" tabindex="-1" disabled>
            <i data-lucide="${icon}" style="width:13px;height:13px;" aria-hidden="true"></i>
            ${label}
        </button>`;
    return Array.from({ length: n }, () => `
        <div class="cbt-mgr-card">
            <div class="cbt-mgr-card__top">
                <div class="cbt-mgr-card__title-row">
                    <span class="cbt-mgr-card__title">${sk(16)}</span>
                    <span class="cbt-mgr-status-pill tp-sk tp-sk--pill" style="display:inline-flex;"><span class="cbt-status-dot" aria-hidden="true"></span>Upcoming</span>
                </div>
                <div class="cbt-mgr-card__meta">
                    <span>${sk(6)}</span><span>${sk(5)}</span><span>${sk(6)}</span><span>${sk(4.5)}</span><span>${sk(5.5)}</span>
                </div>
            </div>
            <div class="cbt-mgr-card__actions">
                ${btn('edit', 'pencil', 'Edit')}${btn('results', 'bar-chart-2', 'Results')}${btn('publish', 'send', 'Publish')}${btn('delete', 'trash-2', 'Delete')}
            </div>
        </div>`).join('');
}

// Puts skeleton cards into `body` and marks it as loading
function cbtShowCardsSkeleton(body, n) {
    body.classList.add('tp-loading');
    body.setAttribute('aria-busy', 'true');
    body.innerHTML = cbtSkeletonCards(n);
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

function cbtHideCardsSkeleton(body) {
    body.classList.remove('tp-loading');
    body.setAttribute('aria-busy', 'false');
}

// The whole list: the current-term block with skeleton cards
function cbtListSkeleton() {
    return `
        <div class="cbt-current tp-loading" aria-busy="true">
            <div class="cbt-current__head">
                <h4 class="cbt-current__title">${TeacherKit.sk(14)}</h4>
                <span class="cbt-current__tag">Current term</span>
            </div>
            <p class="cbt-current__sub">${TeacherKit.sk(9)}</p>
            <div class="cbt-current__body">${cbtSkeletonCards(cbtLastCount())}</div>
        </div>`;
}

// The results page: stat cards, toolbar and table, one row per submission
function cbtResultsSkeleton(testId) {
    const sk = w => TeacherKit.sk(w);
    const n = Math.min(_cbtTestMap.get(testId)?.attemptCount || 5, 60);
    const stat = (cls, label, w) => `<div class="stat-card ${cls}"><h3>${label}</h3><div class="stat-number">${sk(w)}</div></div>`;
    const rows = Array.from({ length: n }, (_, i) => `
        <tr>
            <td data-label="Pupil">${sk([10, 8.5, 11, 9.5][i % 4])}</td>
            <td data-label="Score" style="text-align:center;">${sk(3)}</td>
            <td data-label="Percentage" style="text-align:center;">${sk(3)}</td>
            <td data-label="Grade" style="text-align:center;">${sk(1.6)}</td>
            <td data-label="Flagged" style="text-align:center;">${sk(1)}</td>
            <td data-label="Tab Switches" style="text-align:center;">${sk(1)}</td>
            <td data-label="Submitted">${sk(6.5)}</td>
            <td data-label="Retake" style="text-align:center;">${sk(4.5)}</td>
            <td data-label="To Results" style="text-align:center;">
                <button class="cbt-mgr-btn" tabindex="-1" disabled style="padding:4px 10px;font-size:11.5px;">Send</button>
            </td>
        </tr>`).join('');
    return `
        <div class="tp-loading" aria-busy="true" aria-label="Loading results">
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin-bottom:20px;">
                ${stat('', 'Submissions', 1.6)}${stat('stat-card-primary', 'Average', 2.4)}${stat('stat-card-primary', 'Highest', 2.4)}${stat('stat-card-orange', 'Lowest', 2.4)}${stat('', 'Flagged', 1.2)}
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap;">
                <button type="button" class="btn tp-btn-primary" tabindex="-1" disabled style="padding:9px 16px;font-size:13px;">
                    <i data-lucide="arrow-right-circle" style="width:15px;height:15px;"></i>
                    Send scores to Results
                </button>
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <label style="font-size:12.5px;font-weight:600;color:#64748b;">Sort by:</label>
                    <select tabindex="-1" disabled style="padding:6px 12px;border-radius:8px;border:1.5px solid #e2e8f0;background:#ffffff;color:#0f172a;font-size:13px;font-weight:600;">
                        <option>Pupil name (A–Z)</option>
                    </select>
                </div>
            </div>
            <div class="table-container">
                <table class="responsive-table">
                    <thead>
                        <tr>
                            <th>Pupil</th>
                            <th style="text-align:center;">Score</th>
                            <th style="text-align:center;">Percentage</th>
                            <th style="text-align:center;">Grade</th>
                            <th style="text-align:center;">Flagged</th>
                            <th style="text-align:center;">Tab Switches</th>
                            <th>Submitted</th>
                            <th style="text-align:center;">Retake</th>
                            <th style="text-align:center;">To Results</th>
                        </tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
        </div>`;
}

// The attempt review: question cards with their four options, while the answers are fetched
function cbtAttemptSkeleton(testId) {
    const sk = w => TeacherKit.sk(w);
    const n = Math.min(_cbtTestMap.get(testId)?.qCount || 3, 6);
    const option = (letter, w) => `
        <div style="display:flex;align-items:center;gap:10px;padding:9px 12px;border-radius:9px;border:1.5px solid #e2e8f0;margin-bottom:6px;font-size:13px;">
            <span style="width:22px;height:22px;min-width:22px;border-radius:50%;background:#f1f5f9;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;">${letter}</span>
            <span>${sk(w)}</span>
        </div>`;
    const card = i => `
        <div style="border:1px solid #e2e8f0;background:#ffffff;border-radius:12px;padding:16px;margin-bottom:14px;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
                <span style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;">Question ${i + 1}</span>
                <span class="tp-sk tp-sk--pill" style="font-size:10.5px;font-weight:700;padding:2px 9px;border-radius:9999px;">Incorrect</span>
            </div>
            <div style="font-size:14px;font-weight:600;color:#0f172a;margin-bottom:12px;line-height:1.5;">${sk(28)}</div>
            ${option('A', 9)}${option('B', 12)}${option('C', 7)}${option('D', 10)}
        </div>`;
    return `<div aria-busy="true" aria-label="Loading attempt">
        <p style="font-size:11.5px;color:#64748b;margin:0 0 10px;">Question numbers and option letters match what the pupil saw.</p>
        ${Array.from({ length: n }, (_, i) => card(i)).join('')}
    </div>`;
}

// Store test metadata keyed by doc ID so buttons can look it up safely
const _cbtTestMap = new Map();

// Store per-result data keyed by result doc ID — pupil name plus the score
// summary fields — so the attempt-review modal can render its header
// instantly without a second round trip to Firestore.
const _cbtResultMap = new Map();

// Holds the full fetched (and pupil-name-resolved) results array for the
// test currently being viewed, plus which sort is active — so switching
// sort order is a pure client-side re-render with zero extra Firestore reads.
let _cbtResultsCache = {
    testId: null,
    results: [],   // [{ id, ...resultData, pupilName }]
    sortBy: 'latest'
};

// Retakes: what the school server says about the test on screen.
const _cbtResitMap = new Map();     // pupilId -> permission record from the server
let _cbtUnfinished = [];            // attempts that were started but never handed in
let _cbtResitError = '';            // set when the server could not be asked
let _cbtViewed = { id: null, title: '' };
const _cbtPupilNames = new Map();   // pupilId -> name, so names are only fetched once

// ── Test list grouping: session → term → tests ─────────────────────────────
// Only the current term is laid out in full. Everything else is folded away.
const CBT_TERMS = ['First Term', 'Second Term', 'Third Term'];
const _cbtOpenGroups = new Set();   // folded groups the teacher has opened (kept across reloads)

const cbtSessionName = s => String(s || '').trim().replace(/-/g, '/');
const cbtTermKey     = (session, term) => `${cbtSessionName(session)}|${term || ''}`;
const cbtCountText   = n => `${n} test${n === 1 ? '' : 's'}`;

// Splits [{ id, data }] into { termName: [items] }
function cbtByTerm(items) {
    const map = new Map();
    items.forEach(item => {
        const term = item.data.term || 'Term not recorded';
        if (!map.has(term)) map.set(term, []);
        map.get(term).push(item);
    });
    return map;
}

// Third Term first, so the most recent term is always at the top
function cbtSortedTerms(map) {
    return [...map.keys()].sort((a, b) => CBT_TERMS.indexOf(b) - CBT_TERMS.indexOf(a));
}

// One test card. Question and submission counts are fetched here, so folded
// groups cost nothing until they are opened.
async function cbtBuildTestCard({ id: tid, data: t }, isCurrent) {
    const now = new Date();

    let status = 'open';
    let statusLabel = 'Open';
    if (!t.published) { status = 'draft'; statusLabel = 'Draft'; }
    // Pupils only see the current term, so older published tests are not really "Open"
    else if (!isCurrent) { status = 'draft'; statusLabel = 'Published'; }
    else if (t.expiryDate && t.expiryDate.toDate() < now) { status = 'expired'; statusLabel = 'Expired'; }
    else if (t.scheduledDate && t.scheduledDate.toDate() > now) { status = 'upcoming'; statusLabel = 'Scheduled'; }

    const [qSnap, aSnap] = await Promise.all([
        db.collection('cbt_questions').where('testId', '==', tid).get(),
        db.collection('cbt_attempts').where('testId', '==', tid).where('status', '==', 'completed').get()
    ]);
    const qCount = qSnap.size;
    const attemptCount = aSnap.size;
    const mapped = _cbtTestMap.get(tid);
    if (mapped) { mapped.qCount = qCount; mapped.attemptCount = attemptCount; }   // sizes the skeletons later

    const statusColors = {
        open:     { bg: '#dbeafe', color: '#1e40af' },
        draft:    { bg: '#f1f5f9', color: '#475569' },
        upcoming: { bg: '#fef3c7', color: '#92400e' },
        expired:  { bg: '#fee2e2', color: '#991b1b' }
    };
    const sc = statusColors[status] || statusColors.open;

    const publishBtnStyle = t.published
        ? 'background:#fef3c7;border:1px solid #f59e0b;color:#92400e;'
        : 'background:#dcfce7;border:1px solid #16a34a;color:#14532d;';

    const scheduleHTML = t.scheduledDate
        ? `<div class="cbt-card-date">Opens: ${t.scheduledDate.toDate().toLocaleString('en-GB', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })}</div>`
        : '';
    const expiryHTML = t.expiryDate
        ? `<div class="cbt-card-date">Closes: ${t.expiryDate.toDate().toLocaleString('en-GB', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })}</div>`
        : '';

    const card = document.createElement('div');
    card.className = 'cbt-mgr-card';

    // Title is set via textContent after creation — never via innerHTML
    // so no character in the title can ever break the HTML structure
    card.innerHTML = `
        <div class="cbt-mgr-card__top">
            <div class="cbt-mgr-card__title-row">
                <span class="cbt-mgr-card__title" data-title-slot></span>
                <span class="cbt-mgr-status-pill" style="background:${sc.bg};color:${sc.color};">
                    <span class="cbt-status-dot" aria-hidden="true"></span>${statusLabel}
                </span>
            </div>
            <div class="cbt-mgr-card__meta">
                <span><span data-subject-slot></span></span>
                <span><span data-class-slot></span></span>
                <span>${qCount} question${qCount !== 1 ? 's' : ''}</span>
                <span>${t.timerMinutes ? t.timerMinutes + ' min' : 'No timer'}</span>
                <span>${attemptCount} submitted</span>
            </div>
            ${scheduleHTML}${expiryHTML}
        </div>
        <div class="cbt-mgr-card__actions">
            <button class="cbt-mgr-btn cbt-mgr-btn--edit" data-tid="${tid}" data-action="edit">
                <i data-lucide="pencil" style="width:13px;height:13px;" aria-hidden="true"></i>
                Edit
            </button>
            <button class="cbt-mgr-btn cbt-mgr-btn--results" data-tid="${tid}" data-action="results">
                <i data-lucide="bar-chart-2" style="width:13px;height:13px;" aria-hidden="true"></i>
                Results
            </button>
            <button class="cbt-mgr-btn cbt-mgr-btn--publish" data-tid="${tid}" data-action="publish" style="${publishBtnStyle}">
                <i data-lucide="${t.published ? 'eye-off' : 'send'}" style="width:13px;height:13px;" aria-hidden="true"></i>
                ${t.published ? 'Unpublish' : 'Publish'}
            </button>
            <button class="cbt-mgr-btn cbt-mgr-btn--delete" data-tid="${tid}" data-action="delete">
                <i data-lucide="trash-2" style="width:13px;height:13px;" aria-hidden="true"></i>
                Delete
            </button>
        </div>
    `;

    // Set text content safely — no HTML injection possible
    card.querySelector('[data-title-slot]').textContent   = t.title   || '(Untitled)';
    card.querySelector('[data-subject-slot]').textContent = t.subject || '—';
    card.querySelector('[data-class-slot]').textContent   = t.className || '—';

    // Attach events — title is read from the Map, never from the DOM
    card.querySelectorAll('[data-action]').forEach(btn => {
        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            const action    = this.dataset.action;
            const id        = this.dataset.tid;
            const testEntry = _cbtTestMap.get(id);
            const title     = testEntry?.title || '(Untitled)';
            const published = testEntry?.published || false;

            if (action === 'edit')    editCbtTest(id);
            if (action === 'results') viewCbtResults(id, title);
            if (action === 'publish') togglePublish(id, published);
            if (action === 'delete')  deleteCbtTest(id, title);
        });
    });

    return card;
}

// Builds the cards for a group into `body`
let _cbtPagerSeq = 0;
async function cbtFillGroup(body, items, isCurrent) {
    if (body.nextElementSibling?.classList.contains('pg')) body.nextElementSibling.remove();
    cbtShowCardsSkeleton(body, Math.min(items.length, 8));
    try {
        const cards = await Promise.all(items.map(item => cbtBuildTestCard(item, isCurrent)));
        cbtHideCardsSkeleton(body);
        body.replaceChildren(...cards);
        TeacherKit.paginate(cards, { key: 'cbt-' + (++_cbtPagerSeq), pageSize: 8, after: body, label: 'tests' });
        if (typeof lucide !== 'undefined') lucide.createIcons();
        return true;
    } catch (err) {
        console.error('Error loading CBT tests:', err);
        cbtHideCardsSkeleton(body);
        body.innerHTML = '<p class="cbt-group__note cbt-group__note--error">Could not load these tests. Close this group and open it again.</p>';
        return false;
    }
}

// A fold-away group. `fill(body)` runs the first time it is opened.
function cbtFoldGroup({ key, title, count, level, fill }) {
    const group = document.createElement('div');
    group.className = `cbt-group cbt-group--${level}`;
    group.innerHTML = `
        <button type="button" class="cbt-group__toggle" aria-expanded="false">
            <i data-lucide="chevron-right" class="cbt-group__chevron" aria-hidden="true"></i>
            <span class="cbt-group__name"></span>
            <span class="cbt-group__count"></span>
        </button>
        <div class="cbt-group__body" hidden></div>`;
    group.querySelector('.cbt-group__name').textContent  = title;
    group.querySelector('.cbt-group__count').textContent = count;

    const toggle = group.querySelector('.cbt-group__toggle');
    const body   = group.querySelector('.cbt-group__body');
    let filled = false;

    const setOpen = async open => {
        toggle.setAttribute('aria-expanded', String(open));
        body.hidden = !open;
        if (open) _cbtOpenGroups.add(key); else _cbtOpenGroups.delete(key);
        if (open && !filled) {
            filled = true;
            if (await fill(body) === false) filled = false;
        }
    };
    toggle.addEventListener('click', () => setOpen(body.hidden));
    if (_cbtOpenGroups.has(key)) setOpen(true);
    return group;
}

function cbtSectionLabel(text) {
    const h = document.createElement('h4');
    h.className = 'cbt-section-label';
    h.textContent = text;
    return h;
}

async function loadCbtTests(container) {
    if (!window.currentUser) return;
    const listEl = document.getElementById('cbt-tests-list');
    if (!listEl) return;

    _cbtTestMap.clear();

    try {
        const [snap, settings] = await Promise.all([
            db.collection('cbt_tests').where('teacherId', '==', window.currentUser.uid).get(),
            window.getCurrentSettings()
        ]);

        if (snap.empty) {
            listEl.innerHTML = TeacherKit.empty({ art: 'notes', title: 'No tests yet', desc: 'Set your first online test for your class.',
                action: { label: 'Create New Test', onclick: 'showCbtCreateForm()' } });
            return;
        }

        const curSession = cbtSessionName(settings.session);
        const curTerm    = settings.term;

        // Newest first inside every group
        const items = snap.docs
            .map(doc => ({ id: doc.id, data: doc.data() }))
            .sort((a, b) => (b.data.createdAt?.toMillis?.() || 0) - (a.data.createdAt?.toMillis?.() || 0));
        items.forEach(({ id, data }) => _cbtTestMap.set(id, { ...data, id }));

        const sessions = new Map();
        items.forEach(item => {
            const name = cbtSessionName(item.data.session) || 'Session not recorded';
            if (!sessions.has(name)) sessions.set(name, []);
            sessions.get(name).push(item);
        });

        const thisSession  = cbtByTerm(sessions.get(curSession) || []);
        const currentItems = thisSession.get(curTerm) || [];
        thisSession.delete(curTerm);
        sessions.delete(curSession);

        try { localStorage.setItem(CBT_COUNT_KEY, String(currentItems.length)); } catch (e) { /* optional */ }

        listEl.innerHTML = '';

        // 1. Current term, laid out in full
        const current = document.createElement('div');
        current.className = 'cbt-current';
        current.innerHTML = `
            <div class="cbt-current__head">
                <h4 class="cbt-current__title"></h4>
                <span class="cbt-current__tag">Current term</span>
            </div>
            <p class="cbt-current__sub"></p>
            <div class="cbt-current__body"></div>`;
        current.querySelector('.cbt-current__title').textContent = `${curTerm}, ${curSession}`;
        const drafts = currentItems.filter(i => !i.data.published).length;
        current.querySelector('.cbt-current__sub').textContent = currentItems.length
            ? `${cbtCountText(currentItems.length)}${drafts ? `, ${drafts} still in draft` : ''}`
            : '';
        listEl.appendChild(current);

        // 2. Other terms of the current session
        const termGroup = (session, term, list, level) => cbtFoldGroup({
            key: cbtTermKey(session, term),
            title: term,
            count: cbtCountText(list.length),
            level,
            fill: body => cbtFillGroup(body, list, false)
        });

        if (thisSession.size) {
            listEl.appendChild(cbtSectionLabel(`Other terms in ${curSession}`));
            cbtSortedTerms(thisSession).forEach(term =>
                listEl.appendChild(termGroup(curSession, term, thisSession.get(term), 'term')));
        }

        // 3. Every other session, newest first, at the bottom
        if (sessions.size) {
            listEl.appendChild(cbtSectionLabel('Other sessions'));
            [...sessions.keys()]
                .sort((a, b) => cbtSessionYear(b) - cbtSessionYear(a))
                .forEach(name => {
                    const terms = cbtByTerm(sessions.get(name));
                    listEl.appendChild(cbtFoldGroup({
                        key: name,
                        title: name,
                        count: cbtCountText(sessions.get(name).length),
                        level: 'session',
                        fill: body => {
                            body.replaceChildren(...cbtSortedTerms(terms).map(term =>
                                termGroup(name, term, terms.get(term), 'nested')));
                            if (typeof lucide !== 'undefined') lucide.createIcons();
                        }
                    }));
                });
        }

        if (thisSession.size || sessions.size) {
            const note = document.createElement('p');
            note.className = 'cbt-group__note';
            note.textContent = 'Pupils only see tests from the current term.';
            listEl.appendChild(note);
        }

        if (typeof lucide !== 'undefined') lucide.createIcons();

        const body = current.querySelector('.cbt-current__body');
        if (currentItems.length) await cbtFillGroup(body, currentItems, true);
        else body.innerHTML = TeacherKit.empty({ art: 'notes', compact: true, title: 'No tests this term', desc: 'Tests you create for this term appear here.' });

    } catch (err) {
        console.error('Error loading CBT tests:', err);
        if (listEl) listEl.innerHTML = TeacherKit.empty({ art: 'alert', tone: 'error', title: 'Could not load tests', desc: 'Check your connection and try again.', action: { label: 'Try again', onclick: 'loadCbtSection()' } });
    }
}

// ── Autosave (localStorage) ─────────────────────────────────────────────
// Persists the in-progress Create/Edit Test form to localStorage so a
// refresh, closed tab, or crash never wipes out a teacher's typing.
const CBT_AUTOSAVE_PREFIX = 'fahmid_cbt_draft_';
let _cbtAutosaveTimer = null;

function cbtAutosaveKey() {
    const uid = window.currentUser?.uid || 'anon';
    return `${CBT_AUTOSAVE_PREFIX}${uid}_${cbtEditingTestId || 'new'}`;
}

// Reads every field currently in the form (details + all question blocks)
function cbtCollectFormState() {
    const classEl   = document.getElementById('cbt-class');
    const className = classEl?.options[classEl.selectedIndex]?.dataset.name || '';

    const questions = [];
    document.querySelectorAll('.cbt-question-builder').forEach(block => {
        questions.push(cbtReadQuestionBlock(block));
    });
    const passages = cbtReadPassages();

    return {
        savedAt:       Date.now(),
        title:         document.getElementById('cbt-title')?.value || '',
        subject:       document.getElementById('cbt-subject')?.value || '',
        classId:       classEl?.value || '',
        className,
        term:          document.getElementById('cbt-term')?.value || '',
        type:          document.getElementById('cbt-type')?.value || '',
        timerMinutes:  document.getElementById('cbt-timer')?.value || '',
        scheduledDate: document.getElementById('cbt-schedule')?.value || '',
        expiryDate:    document.getElementById('cbt-expiry')?.value || '',
        instructions:  document.getElementById('cbt-instructions')?.value || '',
        passages,
        questions
    };
}

function cbtStateHasContent(state) {
    if (!state) return false;
    return !!(
        state.title || state.subject || state.instructions ||
        (state.questions && state.questions.some(q =>
            q.questionText || q.optionA || q.optionB || q.optionC || q.optionD))
    );
}

function cbtSaveDraftToLocalStorage() {
    try {
        // Only save while the Create/Edit form is actually on screen
        if (!document.getElementById('cbt-title')) return;

        const state = cbtCollectFormState();

        if (!cbtStateHasContent(state)) {
            localStorage.removeItem(cbtAutosaveKey());
            return;
        }

        localStorage.setItem(cbtAutosaveKey(), JSON.stringify(state));
    } catch (e) {
        console.warn('CBT autosave failed (localStorage unavailable or full):', e);
    }
}

function cbtScheduleAutosave() {
    clearTimeout(_cbtAutosaveTimer);
    _cbtAutosaveTimer = setTimeout(cbtSaveDraftToLocalStorage, 600);
}

function cbtClearAutosave() {
    try { localStorage.removeItem(cbtAutosaveKey()); } catch (e) { /* ignore */ }
    clearTimeout(_cbtAutosaveTimer);
}

// Delegated listeners on the container catch typing/selecting in every
// question block, including ones added later — no need to re-bind per field.
function cbtAttachAutosaveListeners() {
    const container = document.getElementById('cbt-section-content');
    if (!container) return;
    // addEventListener silently ignores duplicate (same fn ref) registrations,
    // so calling this again on re-render is safe and won't double-fire.
    container.addEventListener('input', cbtScheduleAutosave);
    container.addEventListener('change', cbtScheduleAutosave);
}

// Small reusable confirm dialog (same visual language as the delete dialog)
function cbtShowConfirmDialog({ icon = 'help-circle', title, message, confirmLabel = 'Yes', cancelLabel = 'Cancel', confirmColor = '#1a56db' }) {
    return new Promise(resolve => {
        const overlay = document.createElement('div');
        overlay.style.cssText = `
            position: fixed; top: 0; right: 0; bottom: 0; left: 0; inset: 0; z-index: 99999;
            background: rgba(15,23,42,0.7);
            display: flex; align-items: center; justify-content: center;
            padding: 20px; backdrop-filter: blur(3px);
        `;

        const box = document.createElement('div');
        box.style.cssText = `
            background: #ffffff; border-radius: 18px;
            padding: 32px 28px; max-width: 420px; width: 100%;
            box-shadow: 0 20px 60px rgba(0,0,0,0.25);
            text-align: center; font-family: 'DM Sans', sans-serif;
        `;

        box.innerHTML = `
            <div style="width:56px;height:56px;border-radius:50%;background:#eff6ff;color:${confirmColor};
                        display:flex;align-items:center;justify-content:center;margin:0 auto 14px;">
                <i data-lucide="${icon}" style="width:26px;height:26px;"></i>
            </div>
            <h3 style="font-family:'Plus Jakarta Sans',sans-serif; font-size:1.1rem; font-weight:800;
                       color:#0f172a; margin:0 0 8px;">${escHtml(title)}</h3>
            <p style="font-size:13.5px; color:#64748b; margin:0 0 24px; line-height:1.5;">
                ${escHtml(message)}
            </p>
            <div style="display:flex; gap:10px; justify-content:center;">
                <button id="cbt-confirm-cancel" style="
                    flex:1; max-width:170px; padding:11px;
                    border-radius:9999px; border:1.5px solid #e2e8f0;
                    background:#ffffff; color:#475569;
                    font-size:14px; font-weight:600; cursor:pointer;">
                    ${escHtml(cancelLabel)}
                </button>
                <button id="cbt-confirm-ok" style="
                    flex:1; max-width:170px; padding:11px;
                    border-radius:9999px; border:none;
                    background:${confirmColor}; color:#ffffff;
                    font-size:14px; font-weight:700; cursor:pointer;">
                    ${escHtml(confirmLabel)}
                </button>
            </div>
        `;

        overlay.appendChild(box);
        document.body.appendChild(overlay);
        if (typeof lucide !== 'undefined') lucide.createIcons();

        function cleanup(result) {
            document.body.removeChild(overlay);
            resolve(result);
        }

        document.getElementById('cbt-confirm-cancel').addEventListener('click', () => cleanup(false));
        document.getElementById('cbt-confirm-ok').addEventListener('click', () => cleanup(true));
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) cleanup(false);
        });
    });
}

// Checks localStorage for a leftover draft for this exact test (or "new"),
// and if found, asks the teacher whether to restore it. Returns the
// (possibly replaced) { existingData, existingQs } to render the form with.
async function cbtCheckForAutosave(existingData, existingQs) {
    let saved = null;
    try {
        const raw = localStorage.getItem(cbtAutosaveKey());
        if (raw) saved = JSON.parse(raw);
    } catch (e) {
        saved = null;
    }

    if (!saved || !cbtStateHasContent(saved)) {
        cbtClearAutosave();
        return { existingData, existingQs };
    }

    const savedTime = saved.savedAt
        ? new Date(saved.savedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
        : 'earlier';

    const wantsRestore = await cbtShowConfirmDialog({
        icon: 'history',
        title: 'Restore Unsaved Test?',
        message: `We found changes from ${savedTime} that were never saved (probably from a refresh or closed tab). Would you like to restore them and continue where you left off?`,
        confirmLabel: 'Restore',
        cancelLabel: 'Discard',
        confirmColor: '#1a56db'
    });

    if (!wantsRestore) {
        cbtClearAutosave();
        return { existingData, existingQs };
    }

    const restoredData = {
        title:         saved.title || '',
        subject:       saved.subject || '',
        classId:       saved.classId || '',
        className:     saved.className || '',
        term:          saved.term || '',
        type:          saved.type || 'Test',
        timerMinutes:  saved.timerMinutes ? parseInt(saved.timerMinutes) : 0,
        instructions:  saved.instructions || '',
        scheduledDate: saved.scheduledDate || '',
        expiryDate:    saved.expiryDate || ''
    };

    restoredData.passages = saved.passages || [];
    const restoredQs = (saved.questions || []).map(q => Object.assign({}, q, {
        id:            q.existingId || '',
        qType:         q.qType || 'mcq'
    }));

    window.showToast?.('Restored your unsaved changes.', 'success', 4000);

    return { existingData: restoredData, existingQs: restoredQs };
}

// Fills the Subject dropdown with the subjects that actually belong to the
// selected class — the same source of truth the religion filter reads from,
// so a saved test's subject can never drift into an unrecognised variant
// like "C.R.S" or "Christian R.S" again.
function populateCbtSubjectsForClass(classId, preselectSubject = '') {
    const subjectSelect = document.getElementById('cbt-subject');
    if (!subjectSelect) return;

    if (!classId) {
        subjectSelect.innerHTML = '<option value="">-- Select Class First --</option>';
        return;
    }

    const classes = window.assignedClasses || [];
    const cls = classes.find(c => c.id === classId);
    const subjects = (cls && Array.isArray(cls.subjects)) ? cls.subjects.slice() : [];

    // If editing an existing test whose saved subject isn't in the class's
    // current subject list (e.g. it was free-typed before this dropdown
    // existed, or the class's subjects changed since), keep it as a
    // selectable option so editing the test never silently discards it.
    if (preselectSubject && !subjects.some(s => s.toLowerCase() === preselectSubject.toLowerCase())) {
        subjects.push(preselectSubject);
    }

    if (subjects.length === 0) {
        subjectSelect.innerHTML = '<option value="">-- No subjects set for this class --</option>';
        return;
    }

    subjectSelect.innerHTML = '<option value="">-- Select Subject --</option>' +
        subjects
            .map(s => `<option value="${escHtml(s)}" ${s === preselectSubject ? 'selected' : ''}>${escHtml(s)}</option>`)
            .join('');
}

// ── Automatic test title ───────────────────────────────────────────────────
// e.g. "Third Term English Language Examination". Empty until a subject is chosen.
function cbtSuggestedTitle() {
    const value   = id => document.getElementById(id)?.value || '';
    const subject = value('cbt-subject');
    if (!subject) return '';
    const kinds = { Exam: 'Examination', Practice: 'Practice Test' };
    const type  = value('cbt-type');
    return [value('cbt-term'), subject, kinds[type] || type].filter(Boolean).join(' ');
}

// Keeps the title in step with the dropdowns until the teacher types their own.
// Clearing the box hands control back to the automatic title.
function cbtSetupAutoTitle() {
    const input = document.getElementById('cbt-title');
    if (!input) return;

    // A saved title that differs from the suggestion was typed by the teacher: leave it alone
    let isAuto = !input.value.trim() || input.value === cbtSuggestedTitle();
    const refresh = () => { if (isAuto) input.value = cbtSuggestedTitle(); };

    input.addEventListener('input', () => { isAuto = !input.value.trim(); });
    // Registered after the class listener, so the subject list is already up to date here
    ['cbt-class', 'cbt-subject', 'cbt-type', 'cbt-term'].forEach(id =>
        document.getElementById(id)?.addEventListener('change', refresh));
    refresh();
}

// ── Show Create/Edit Form ──────────────────────────────────────────────────
async function showCbtCreateForm(testId = null) {
    cbtEditingTestId = testId;
    cbtQuestionCount  = 0;

    const container = document.getElementById('cbt-section-content');
    if (!container) return;

    let existingData  = null;
    let existingQs    = [];

    if (testId) {
        const testDoc = await db.collection('cbt_tests').doc(testId).get();
        if (testDoc.exists) {
            const raw = testDoc.data();
            // Normalise Firestore Timestamps to plain datetime-local strings
            // up front so the rest of this function only ever deals with
            // strings — the same shape a restored localStorage draft has.
            existingData = {
                ...raw,
                scheduledDate: raw.scheduledDate ? toDatetimeLocalString(raw.scheduledDate.toDate()) : '',
                expiryDate:    raw.expiryDate    ? toDatetimeLocalString(raw.expiryDate.toDate())    : ''
            };
        }

        const qSnap = await db.collection('cbt_questions')
            .where('testId', '==', testId)
            .orderBy('order', 'asc')
            .get();
        existingQs = qSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    }

    // Check for an unsaved draft left over from a previous session and
    // offer to restore it (this may replace existingData/existingQs).
    const restored = await cbtCheckForAutosave(existingData, existingQs);
    existingData = restored.existingData;
    existingQs   = restored.existingQs;

    const classes  = window.assignedClasses || [];
    const settings = await window.getCurrentSettings();

    const scheduleValue = existingData?.scheduledDate || '';
    const expiryValue   = existingData?.expiryDate || '';

    const opt = (list, val) => list.map(v => `<option value="${v}" ${v === val ? 'selected' : ''}>${v}</option>`).join('');
    const sectionHtml = (key, hostId, title, hint, addLabel) => `
        <section class="cb-section cb-section--${key}" data-section="${key}">
            <header class="cb-section__head">
                <div>
                    <h4 class="cb-section__title">${title}</h4>
                    <p class="cb-hint">${hint}</p>
                </div>
                <div class="cb-planner">
                    <label for="cb-target-${key}">How many questions?</label>
                    <input type="number" id="cb-target-${key}" min="1" max="100" inputmode="numeric" placeholder="e.g. ${key === 'a' ? 20 : 4}">
                    <button type="button" class="cb-btn cb-btn--soft" data-cb="start" data-section="${key}">Set and start</button>
                </div>
            </header>
            <div class="cb-progress"><span class="cb-progress__text"></span><span class="cb-progress__bar"><i></i></span></div>
            <div id="${hostId}" class="cb-list"></div>
            <button type="button" class="cb-add" data-cb="add" data-section="${key}" ${key === 'a' ? 'id="cbt-add-q-btn"' : ''}>
                <i data-lucide="plus"></i> ${addLabel}
            </button>
        </section>`;

    container.innerHTML = `
    <div id="cbt-builder" class="cb">
        <header class="cb-top">
            <button type="button" class="cb-btn cb-btn--ghost" onclick="loadCbtSection()"><i data-lucide="arrow-left"></i> Back</button>
            <h3>${testId ? 'Edit test' : 'Create new test'}</h3>
        </header>

        <div class="cb-card">
            <h4 class="cb-card__title">Test details</h4>
            <div class="cb-grid">
                <div class="cb-field"><label for="cbt-class">Class <b>*</b></label>
                    <select id="cbt-class"><option value="">Select class</option>
                    ${classes.map(c => `<option value="${c.id}" data-name="${escHtml(c.name)}" ${existingData?.classId === c.id || classes.length === 1 ? 'selected' : ''}>${escHtml(c.name)}</option>`).join('')}
                    </select></div>
                <div class="cb-field"><label for="cbt-subject">Subject <b>*</b></label>
                    <select id="cbt-subject"><option value="">Select class first</option></select></div>
                <div class="cb-field"><label for="cbt-type">Type</label>
                    <select id="cbt-type">${opt(['Test', 'Exam', 'Quiz', 'Practice'], existingData?.type || 'Test')}</select></div>
                <div class="cb-field"><label for="cbt-term">Term</label>
                    <select id="cbt-term">${opt(CBT_TERMS, existingData?.term || settings.term)}</select></div>
                <div class="cb-field cb-wide"><label for="cbt-title">Title <b>*</b></label>
                    <input type="text" id="cbt-title" placeholder="Fills in when you choose a subject" value="${escHtml(existingData?.title || '')}"></div>
            </div>
        </div>

        <div class="cb-card">
            <h4 class="cb-card__title">Timing and instructions</h4>
            <div class="cb-grid cb-grid--3">
                <div class="cb-field"><label for="cbt-timer">Time limit (minutes)</label>
                    <input type="number" id="cbt-timer" min="0" max="300" value="${existingData?.timerMinutes || 0}"><span class="cb-hint">0 means no limit</span></div>
                <div class="cb-field"><label for="cbt-schedule">Opens (optional)</label>
                    <input type="datetime-local" id="cbt-schedule" value="${scheduleValue}"></div>
                <div class="cb-field"><label for="cbt-expiry">Closes (optional)</label>
                    <input type="datetime-local" id="cbt-expiry" value="${expiryValue}"></div>
                <div class="cb-field cb-wide"><label for="cbt-instructions">Instructions for pupils (optional)</label>
                    <textarea id="cbt-instructions" rows="2" placeholder="Anything pupils should read before they start">${escHtml(existingData?.instructions || '')}</textarea></div>
            </div>
        </div>

        ${testId ? '' : '<div id="cbt-reuse-box" class="cb-card" style="display:none;"></div>'}

        <div class="cb-card">
            <div class="cb-card__row">
                <div>
                    <h4 class="cb-card__title">Materials <span class="cb-hint">optional</span></h4>
                    <p class="cb-hint">A passage, poem, dialogue, table, picture or diagram. Add it once, then attach it to any question.</p>
                </div>
                <button type="button" class="cb-btn cb-btn--soft" onclick="addCbtPassage()"><i data-lucide="plus"></i> Add material</button>
            </div>
            <div id="cbt-passages-container" class="cb-list"></div>
        </div>

        <div class="cb-questions-head">
            <h4>Questions</h4>
            <button type="button" class="cb-btn cb-btn--ghost" onclick="cbtClearAllQuestions()" id="cbt-clear-q-btn" style="display:none;">Clear all</button>
        </div>
        ${sectionHtml('a', 'cbt-questions-container', '<span class="cb-only-theory">Section A: </span>Objective questions', 'Multiple choice. Tap a letter to mark the correct answer.', 'Add question')}
        ${sectionHtml('b', 'cbt-theory-container', 'Section B: Theory questions', 'Written answers. Adding one splits the test into Section A and Section B.', 'Add theory question')}
        <p id="cbt-no-q-msg" hidden></p>

        <footer class="cb-actions">
            <span class="cb-summary" id="cb-summary"></span>
            <button type="button" class="cb-btn cb-btn--ghost" onclick="loadCbtSection()">Cancel</button>
            <button type="button" class="cb-btn cb-btn--outline" onclick="saveCbtTest(false)"><i data-lucide="save"></i> Save draft</button>
            <button type="button" class="cb-btn cb-btn--primary" onclick="saveCbtTest(true)"><i data-lucide="send"></i> Save and publish</button>
        </footer>
    </div>
    `;
    cbtSetupBuilder();

    if (typeof lucide !== 'undefined') lucide.createIcons();

    // ── Subject dropdown: populate from the selected class's own subject
    // list, and keep it in sync whenever the teacher changes the class.
    // This guarantees the saved subject string always exactly matches what
    // the religion filter expects — no more free-typed variants like
    // "C.R.S" slipping through and breaking the Muslim/Christian filter.
    const cbtClassSelectEl = document.getElementById('cbt-class');
    populateCbtSubjectsForClass(cbtClassSelectEl?.value || '', existingData?.subject || '');

    cbtClassSelectEl?.addEventListener('change', function () {
        populateCbtSubjectsForClass(this.value, '');
    });

    cbtSetupAutoTitle();

    // Reuse box: follows the class, subject and term chosen above (new tests only)
    _cbtReused.clear();
    if (!testId) {
        ['cbt-class', 'cbt-subject', 'cbt-term'].forEach(id =>
            document.getElementById(id)?.addEventListener('change', cbtRefreshReuseBox));
    }

    // Pre-load passages, then questions (from Firestore or a restored draft)
    cbtPassageCounter = 0;
    (existingData?.passages || []).forEach(pp => addCbtPassage(pp));

    if (existingQs.length > 0) {
        existingQs.forEach(q => addCbtQuestion(q));
    }

    cbtUpdateClearButton();
    ['cbt-questions-container', 'cbt-theory-container', 'cbt-passages-container'].forEach(id => {
        const el = document.getElementById(id);
        if (el) new MutationObserver(cbtUpdateClearButton).observe(el, { childList: true });
    });
    if (!testId) cbtRefreshReuseBox();

    // Start watching the form for changes so we can autosave to localStorage
    cbtAttachAutosaveListeners();
}


// ═══════════════════════════════════════════════════════════════════════════
//  REUSE QUESTIONS FROM AN EARLIER SESSION (same class, subject and term)
// ═══════════════════════════════════════════════════════════════════════════
let _cbtReuseToken = 0;
const _cbtReused = new Set();          // earlier tests already copied into the form that is open now
const _cbtReuseCache = new Map();      // testId -> test details shown in the box

const cbtSessionYear = s => { const m = String(s || '').match(/\d{4}/); return m ? Number(m[0]) : 0; };

// Tests from EARLIER sessions for this class, subject and term, newest session first.
// This includes tests set by a previous teacher of the class. Another teacher's unpublished drafts are left out.
async function cbtFindReusableTests({ classId, className, subject, term }) {
    const settings = await window.getCurrentSettings();
    const current = settings.session || '';
    const curYear = cbtSessionYear(current) || Number(settings.currentSession?.startYear) || 0;
    // Two simple lookups (by class, and by class name in case the class was recreated), joined together
    const queries = [db.collection('cbt_tests').where('classId', '==', classId).where('term', '==', term).get()];
    if (className) queries.push(db.collection('cbt_tests').where('className', '==', className).where('term', '==', term).get());
    const settled = await Promise.allSettled(queries);
    if (settled.every(r => r.status === 'rejected')) throw settled[0].reason;
    const seenIds = new Set();
    const docs = [];
    settled.forEach(r => { if (r.status === 'fulfilled') r.value.docs.forEach(d => { if (!seenIds.has(d.id)) { seenIds.add(d.id); docs.push(d); } }); });

    const me = window.currentUser.uid;
    const lc = v => String(v || '').trim().toLowerCase();
    const list = [];
    docs.forEach(d => {
        const t = { id: d.id, ...d.data() };
        t._mine = t.teacherId === me;
        if (!t._mine && !t.published) return;                                   // someone else's unfinished draft
        if (t.id === cbtEditingTestId) return;
        if (t.term !== term) return;
        if (lc(t.subject) !== lc(subject)) return;
        if (!(t.classId === classId || (className && lc(t.className) === lc(className)))) return;
        if (t.session && current && t.session === current) return;               // this session is not "earlier"
        const y = cbtSessionYear(t.session);
        if (curYear && y && y >= curYear) return;                               // never a later session
        t._year = y;
        list.push(t);
    });
    list.sort((a, b) => (b._year - a._year) || ((b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)));

    // Names of the other teachers, so the teacher can see whose test it was
    const names = {};
    await Promise.all([...new Set(list.filter(t => !t._mine && t.teacherId).map(t => t.teacherId))].map(async id => {
        try { const d = await db.collection('teachers').doc(id).get(); names[id] = (d.exists && d.data().name) || ''; }
        catch (e) { names[id] = ''; }
    }));
    list.forEach(t => { t._by = t._mine ? '' : (names[t.teacherId] || 'another teacher'); });
    return list;
}

async function cbtRefreshReuseBox() {
    const box = document.getElementById('cbt-reuse-box');
    if (!box) return;
    const my = ++_cbtReuseToken;
    const classEl = document.getElementById('cbt-class');
    const classId = classEl?.value || '';
    const className = classEl?.options[classEl.selectedIndex]?.dataset.name || '';
    const subject = document.getElementById('cbt-subject')?.value || '';
    const term = document.getElementById('cbt-term')?.value || '';
    if (!classId || !subject || !term) { box.style.display = 'none'; box.innerHTML = ''; return; }

    box.style.display = 'block';
    box.innerHTML = '<div style="color:#94a3b8;font-size:13px;">Looking for earlier ' + escHtml(term) + ' tests…</div>';
    let list;
    try { list = await cbtFindReusableTests({ classId, className, subject, term }); }
    catch (e) {
        if (my !== _cbtReuseToken) return;
        box.innerHTML = '<div style="color:#94a3b8;font-size:13px;">Could not look for earlier tests right now. You can still add questions by hand.</div>';
        return;
    }
    if (my !== _cbtReuseToken) return;

    const head = `<h3 style="margin:0 0 4px;">Reuse questions from an earlier session</h3>`;
    if (!list.length) {
        box.innerHTML = head + `<p style="font-size:12.5px;color:#64748b;margin:0;">No earlier-session ${escHtml(term)} test found for ${escHtml(className || 'this class')}, ${escHtml(subject)}.</p>`;
        return;
    }
    list.forEach(t => _cbtReuseCache.set(t.id, t));

    const groups = [];
    list.forEach(t => {
        const key = t.session || 'Session not recorded';
        let g = groups.find(x => x.key === key);
        if (!g) { g = { key, items: [] }; groups.push(g); }
        g.items.push(t);
    });
    const row = t => {
        const used = _cbtReused.has(t.id);
        return `<div style="display:flex;align-items:center;gap:10px;justify-content:space-between;padding:9px 0;border-top:1px solid #f1f5f9;flex-wrap:wrap;">
            <div style="min-width:0;flex:1;">
              <div style="font-weight:700;font-size:13.5px;color:#0f172a;">${escHtml(t.title || 'Untitled test')}</div>
              <div style="font-size:12px;color:#64748b;">${escHtml(t.type || 'Test')}${t.totalMarks ? ' · ' + escHtml(String(t.totalMarks)) + ' marks' : ''}${t.published ? '' : ' · Draft'}${t._by ? ' · set by ' + escHtml(t._by) : ' · yours'}</div>
            </div>
            <button type="button" class="btn btn-secondary cbt-reuse-btn" data-id="${escHtml(t.id)}" ${used ? 'disabled' : ''}
              style="padding:7px 14px;font-size:12.5px;">${used ? 'Added' : 'Use these questions'}</button>
          </div>`;
    };
    const first = groups[0];
    box.innerHTML = head + `
        <p style="font-size:12.5px;color:#64748b;margin:0 0 6px;line-height:1.5;">These are ${escHtml(term)} tests for ${escHtml(className || 'this class')}, ${escHtml(subject)}, from earlier sessions, including any set by a previous teacher of the class. Questions are copied into this new test, so editing them here never changes the earlier test.</p>
        <div style="font-size:12px;font-weight:800;color:#1a56db;margin:8px 0 0;">${escHtml(first.key)}</div>
        ${first.items.map(row).join('')}
        ${groups.slice(1).map(g => `<details style="margin-top:8px;"><summary style="cursor:pointer;font-size:12.5px;font-weight:700;color:#475569;">${escHtml(g.key)} (${g.items.length})</summary>${g.items.map(row).join('')}</details>`).join('')}`;
    box.querySelectorAll('.cbt-reuse-btn').forEach(btn => btn.addEventListener('click', () => cbtImportQuestionsFrom(btn.dataset.id)));
}

function cbtUpdateClearButton() {
    const btn = document.getElementById('cbt-clear-q-btn');
    if (btn) btn.style.display = (!cbtEditingTestId && (document.querySelectorAll('.cbt-question-builder').length || document.querySelectorAll('.cbt-passage-builder').length)) ? 'inline-flex' : 'none';
}

async function cbtClearAllQuestions() {
    const n = document.querySelectorAll('.cbt-question-builder').length;
    const ok = await cbtShowConfirmDialog({
        icon: 'trash-2', title: 'Clear all questions?',
        message: `This removes all ${n} question${n === 1 ? '' : 's'} and every material from this form. The test details above stay as they are.`,
        confirmLabel: 'Clear all', confirmColor: '#dc2626'
    });
    if (!ok) return;
    document.querySelectorAll('.cbt-question-builder, .cbt-passage-builder').forEach(el => el.remove());
    const noMsg = document.getElementById('cbt-no-q-msg');
    if (noMsg) noMsg.style.display = 'block';
    _cbtReused.clear();
    ['a', 'b'].forEach(k => { const t = document.getElementById('cb-target-' + k); if (t) t.value = ''; });
    cbtUpdateProgress();
    cbtUpdateClearButton();
    cbtScheduleAutosave();
    cbtRefreshReuseBox();
}

async function cbtImportQuestionsFrom(testId) {
    const listed = _cbtReuseCache.get(testId);
    if (!listed || _cbtReused.has(testId)) return;
    let test = listed;
    _cbtReused.add(testId);                              // blocks a double tap while we work
    const btn = document.querySelector(`.cbt-reuse-btn[data-id="${testId}"]`);
    if (btn) { btn.disabled = true; btn.textContent = 'Adding…'; }
    const undo = () => { _cbtReused.delete(testId); cbtRefreshReuseBox(); };

    let docs;
    try {
        // Read the earlier test again right now, so passages and details are never out of date
        const fresh = await db.collection('cbt_tests').doc(testId).get();
        if (!fresh.exists) {
            window.showToast?.('That earlier test no longer exists.', 'info', 5000);
            _cbtReuseCache.delete(testId); undo(); return;
        }
        test = { ...listed, ...fresh.data() };
        const qSnap = await db.collection('cbt_questions').where('testId', '==', testId).orderBy('order', 'asc').get();
        docs = qSnap.docs.map(d => d.data());
    } catch (e) {
        window.showToast?.('Could not read the questions of that test. Please try again.', 'error', 6000);
        undo(); return;
    }
    if (!docs.length) {
        window.showToast?.('That test has no questions to reuse.', 'info', 5000);
        undo(); return;
    }

    const have = document.querySelectorAll('.cbt-question-builder').length;
    if (have) {
        const ok = await cbtShowConfirmDialog({
            icon: 'copy', title: 'Add to the questions already here?',
            message: `This form already has ${have} question${have === 1 ? '' : 's'}. The ${docs.length} question${docs.length === 1 ? '' : 's'} from "${test.title || 'that test'}" will be added after them.`,
            confirmLabel: 'Add them'
        });
        if (!ok) { undo(); return; }
    }
    if (!document.getElementById('cbt-questions-container')) { return; }     // form was closed meanwhile

    // Passages get fresh numbers so they can never clash with ones already on the form
    const idMap = {};
    (test.passages || []).forEach(pp => {
        cbtPassageCounter++;
        const nid = 'p' + cbtPassageCounter;
        idMap[pp.id] = nid;
        addCbtPassage({ ...pp, id: nid });
    });
    // Copies: no id, so saving creates brand new questions and never touches the earlier test
    docs.forEach(q => addCbtQuestion({ ...q, id: '', existingId: null, passageId: q.passageId ? (idMap[q.passageId] || '') : '' }));
    cbtRefreshPassageSelects();

    // Fill in blank details from the earlier test, never overwrite what the teacher already typed
    const setIfEmpty = (id, val, isEmpty) => { const el = document.getElementById(id); if (el && val && isEmpty(el.value)) el.value = val; };
    setIfEmpty('cbt-title', test.title, v => !v.trim());
    setIfEmpty('cbt-instructions', test.instructions, v => !v.trim());
    setIfEmpty('cbt-timer', test.timerMinutes, v => !Number(v));

    cbtRenumberQuestions();
    cbtUpdateClearButton();
    cbtScheduleAutosave();
    cbtRefreshReuseBox();
    window.showToast?.(`${docs.length} question${docs.length === 1 ? '' : 's'} copied from "${test.title || 'the earlier test'}" (${test.session || 'earlier session'}). Check them, then save.`, 'success', 7000);
}

// ── Add question block ─────────────────────────────────────────────────────
// ── Passages & theory question builder ─────────────────────────────────────
let cbtPassageCounter = 0;

const CBT_PASSAGE_TYPES = [
    ['text',     'Reading passage (comprehension)'],
    ['cloze',    'Cloze passage (numbered blanks)'],
    ['poem',     'Poem'],
    ['dialogue', 'Dialogue / play script'],
    ['table',    'Data table'],
    ['image',    'Picture or diagram']
];

const CBT_QUESTION_TYPES = [
    ['mcq',   'Multiple choice'],
    ['short', 'Short answer (type a word or phrase)'],
    ['essay', 'Essay / long answer'],
    ['gap',   'Fill in the gap'],
    ['parts', 'Multi-part question (a, b, c)']
];

const CBT_PASSAGE_HINTS = {
    text:     'Paste the passage. Line breaks are kept.',
    cloze:    'Write the passage and number the blanks, for example: The boy (1) ____ to school every day. Then attach it to the questions for blanks 1, 2, 3.',
    poem:     'Type the poem, one line per row.',
    dialogue: 'One line per speaker, like  Ada: Good morning!  Speaker names are shown in bold.',
    table:    'One row per line, columns separated by | . The first line is the header. Example:  Item | Price | Qty',
    image:    'Upload a photo or diagram. Pupils can tap it to see it full screen.'
};

function cbtOptsHtml(list, val) {
    return list.map(([v, l]) => `<option value="${v}" ${v === val ? 'selected' : ''}>${escHtml(l)}</option>`).join('');
}

function addCbtPassage(existing = null) {
    const container = document.getElementById('cbt-passages-container');
    if (!container) return;
    let id = existing?.id;
    if (!id) { cbtPassageCounter++; id = 'p' + cbtPassageCounter; }
    else { const num = parseInt(String(id).replace(/\D/g, ''), 10); if (num > cbtPassageCounter) cbtPassageCounter = num; }
    const type = existing?.type || 'text';

    const div = document.createElement('div');
    div.className = 'cbt-passage-builder cb-item';
    div.dataset.pid = id;
    div.innerHTML = `
        <div class="cb-item__head">
            <span class="cbt-p-num cb-item__num">Material</span><span class="cb-spacer"></span>
            <button type="button" class="cb-icon" title="Remove material" aria-label="Remove material" onclick="removeCbtPassage('${id}')"><i data-lucide="trash-2"></i></button>
        </div>
        <div class="cb-grid">
            <div class="cb-field"><label>Kind</label>
                <select class="cbt-p-type" onchange="cbtPassageTypeChanged(this)">${cbtOptsHtml(CBT_PASSAGE_TYPES, type)}</select></div>
            <div class="cb-field"><label>Title</label>
                <input type="text" class="cbt-p-title" placeholder="e.g. Study the diagram below" value="${escHtml(existing?.title || '')}"></div>
            <div class="cb-field cb-wide cbt-p-imgrow" style="${type === 'image' ? '' : 'display:none;'}">
                <label class="cb-drop">
                    <input type="file" accept="image/jpeg,image/png,image/webp" onchange="cbtUploadImage(this)">
                    <img alt="Selected picture" hidden>
                    <span class="cb-drop__text"><i data-lucide="image-up"></i><strong>Upload picture</strong><em>Tap to choose, or drop it here</em></span>
                </label>
                <details class="cb-link"><summary>Use a web link instead</summary>
                    <input type="url" class="cbt-p-img" placeholder="https://…" value="${escHtml(existing?.imageUrl || '')}" oninput="cbtShowPreview(this.closest('.cbt-passage-builder'))"></details>
            </div>
            <div class="cb-field cb-wide"><label class="cbt-p-textlabel">${type === 'image' ? 'Caption or note (optional)' : 'Text'}</label>
                <textarea class="cbt-p-text" rows="${type === 'image' ? 2 : 6}">${escHtml(existing?.text || '')}</textarea>
                <span class="cb-hint cbt-p-hint">${escHtml(CBT_PASSAGE_HINTS[type])}</span></div>
        </div>`;
    container.appendChild(div);
    cbtShowPreview(div);
    const drop = div.querySelector('.cb-drop');
    ['dragover', 'drop'].forEach(ev => drop.addEventListener(ev, e => {
        e.preventDefault();
        if (ev === 'drop' && e.dataTransfer.files[0]) cbtUploadImage(drop.querySelector('input'), e.dataTransfer.files[0]);
    }));
    if (typeof lucide !== 'undefined') lucide.createIcons();
    cbtRefreshPassageSelects();
    if (existing === null) cbtScheduleAutosave();
}

function cbtShowPreview(block) {
    const url = block.querySelector('.cbt-p-img').value.trim();
    const img = block.querySelector('.cb-drop img');
    const has = /^https?:\/\//i.test(url);
    img.hidden = !has;
    if (has) img.src = url; else img.removeAttribute('src');
    block.querySelector('.cb-drop strong').textContent = has ? 'Change picture' : 'Upload picture';
}

// Shrinks large phone photos before upload, so pupils on slow networks can load them.
async function cbtShrinkImage(file) {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 600 * 1024) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    return new Promise(res => c.toBlob(res, 'image/jpeg', 0.86));
}

let _cbtUploading = 0;
async function cbtUploadImage(input, dropped) {
    const file = dropped || input.files[0];
    if (!file) return;
    const block = input.closest('.cbt-passage-builder');
    const text = block.querySelector('.cb-drop strong');
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
        window.showToast?.('Please choose a JPG, PNG or WEBP picture.', 'warning'); return;
    }
    _cbtUploading++;
    text.textContent = 'Uploading…';
    try {
        const res = await window.FahmidAPI.upload('/storage/cbt/upload', await cbtShrinkImage(file));
        block.querySelector('.cbt-p-img').value = res.url;
        cbtShowPreview(block);
        cbtScheduleAutosave();
        window.showToast?.('Picture uploaded.', 'success');
    } catch (e) {
        cbtShowPreview(block);
        window.showToast?.(e.message || 'The picture could not be uploaded.', 'danger', 6000);
    } finally {
        _cbtUploading--;
        input.value = '';
    }
}

function cbtPassageTypeChanged(sel) {
    const block = sel.closest('.cbt-passage-builder');
    const type = sel.value;
    block.querySelector('.cbt-p-imgrow').style.display = type === 'image' ? '' : 'none';
    block.querySelector('.cbt-p-textlabel').textContent = type === 'image' ? 'Caption or note (optional)' : 'Text';
    block.querySelector('.cbt-p-text').rows = type === 'image' ? 2 : 6;
    block.querySelector('.cbt-p-hint').textContent = CBT_PASSAGE_HINTS[type] || '';
    cbtRefreshPassageSelects();
}

function removeCbtPassage(id) {
    const el = document.querySelector(`.cbt-passage-builder[data-pid="${id}"]`);
    if (!el) return;
    const used = Array.from(document.querySelectorAll('.cbt-q-passage')).filter(sel => sel.value === id).length;
    if (used && !confirm(`This material is attached to ${used} question(s). They will be detached (nothing else is deleted). Remove it?`)) return;
    el.remove();
    cbtRefreshPassageSelects();
    cbtScheduleAutosave();
}

function cbtReadPassages() {
    return Array.from(document.querySelectorAll('.cbt-passage-builder')).map(b => ({
        id:       b.dataset.pid,
        type:     b.querySelector('.cbt-p-type')?.value || 'text',
        title:    b.querySelector('.cbt-p-title')?.value.trim() || '',
        text:     b.querySelector('.cbt-p-text')?.value || '',
        imageUrl: b.querySelector('.cbt-p-img')?.value.trim() || ''
    }));
}

// Keeps every question's "Attach passage" dropdown in step with the passages above.
function cbtRefreshPassageSelects() {
    const passages = cbtReadPassages();
    document.querySelectorAll('#cbt-passages-container .cbt-passage-builder').forEach((b, i) => {
        const lbl = b.querySelector('.cbt-p-num');
        if (lbl) lbl.textContent = `Material ${i + 1}`;
    });
    document.querySelectorAll('.cbt-q-passage').forEach(sel => {
        const keep = sel.value || sel.dataset.want || '';
        sel.innerHTML = '<option value="">No material</option>' + passages.map((p, i) => {
            const typeLabel = (CBT_PASSAGE_TYPES.find(t => t[0] === p.type) || [,''])[1].split(' (')[0];
            const label = `Material ${i + 1}: ${p.title || typeLabel}`;
            return `<option value="${escHtml(p.id)}">${escHtml(label.length > 70 ? label.slice(0, 67) + '…' : label)}</option>`;
        }).join('');
        sel.value = passages.some(p => p.id === keep) ? keep : '';
        sel.dataset.want = '';
    });
}

// Gap helpers: the teacher writes [[answer]] or [[answer|other accepted answer]].
function cbtParseGapSource(src) {
    const answers = [];
    const template = String(src || '').replace(/\[\[([^\]]*?)\]\]/g, (m, inner) => {
        const list = inner.split('|').map(x => x.trim()).filter(Boolean);
        answers.push({ answers: list });
        return `{{${answers.length - 1}}}`;
    });
    return { template, answers };
}
function cbtGapSourceFromDoc(template, gapAnswers) {
    return String(template || '').replace(/\{\{(\d+)\}\}/g, (m, i) => `[[${((gapAnswers || [])[Number(i)]?.answers || []).join('|')}]]`);
}

// Converts a Firestore question document into the flat model the form uses.
function cbtDocToModel(d) {
    if (!d) return { qType: 'mcq' };
    if (d.qType) return d;
    const type = d.type === 'theory' ? (d.theoryType || 'short') : 'mcq';
    return {
        id: d.id || '',
        qType: type,
        questionText: d.questionText || '',
        passageId: d.passageId || '',
        marks: d.marks || 1,
        optionA: d.optionA || '', optionB: d.optionB || '', optionC: d.optionC || '', optionD: d.optionD || '',
        correctAnswer: d.correctAnswer || '',
        acceptedText: (d.acceptedAnswers || []).join('\n'),
        guide: d.modelAnswer || '',
        gapSource: cbtGapSourceFromDoc(d.gapTemplate, d.gapAnswers),
        gapMarks: d.gapMarks || 1,
        wordBank: d.wordBank || '',
        parts: (d.parts || []).map(pt => ({ prompt: pt.prompt || '', marks: pt.marks || 1, accepted: (pt.accepted || []).join(', ') }))
    };
}

function addCbtQuestion(existing = null) {
    const m = cbtDocToModel(existing);
    const qType = m.qType || 'mcq';
    const isMcq = qType === 'mcq';
    const container = document.getElementById(isMcq ? 'cbt-questions-container' : 'cbt-theory-container');
    if (!container) return null;

    cbtQuestionCount++;
    const n = cbtQuestionCount;

    const div = document.createElement('div');
    div.className   = 'cbt-question-builder cb-item';
    div.id          = `cbt-q-${n}`;
    div.dataset.qid = m.id || existing?.id || '';

    const optionsHTML = ['A', 'B', 'C', 'D'].map(letter => `
        <div class="cb-option">
            <input type="radio" name="cbt-q${n}-correct" value="${letter}" id="cbt-q${n}-correct${letter}" ${m.correctAnswer === letter ? 'checked' : ''}>
            <label for="cbt-q${n}-correct${letter}" title="Mark ${letter} as correct">${letter}</label>
            <input type="text" id="cbt-q${n}-opt${letter}" aria-label="Option ${letter}" placeholder="Option ${letter}${letter > 'B' ? ' (optional)' : ''}" value="${escHtml(m['option' + letter] || '')}">
        </div>`).join('');

    const typeControl = isMcq
        ? `<input type="hidden" id="cbt-q${n}-type" value="mcq">`
        : `<div class="cb-field"><label for="cbt-q${n}-type">Answer style</label>
             <select id="cbt-q${n}-type" onchange="cbtSwitchQType(${n})">${cbtOptsHtml(CBT_QUESTION_TYPES.filter(t => t[0] !== 'mcq'), qType)}</select></div>`;

    div.innerHTML = `
        <div class="cb-item__head">
            <button type="button" class="cb-toggle" data-cb="toggle" aria-label="Open or close this question"><i data-lucide="chevron-down"></i></button>
            <span class="cbt-question-builder__num cb-item__num">Question ${n}</span>
            <span class="cb-preview"></span><span class="cb-spacer"></span>
            <span class="cb-done">Complete</span>
            <button type="button" class="cb-icon" onclick="removeCbtQuestion(${n})" title="Remove question" aria-label="Remove question"><i data-lucide="trash-2"></i></button>
        </div>
        <div class="cb-item__body">
            <div class="cb-grid">
                ${typeControl}
                <div class="cb-field ${isMcq ? 'cb-wide' : ''}"><label for="cbt-q${n}-passage">Attach material</label>
                    <select id="cbt-q${n}-passage" class="cbt-q-passage" data-want="${escHtml(m.passageId || '')}"><option value="">No material</option></select></div>
                <div class="cb-field cb-wide"><label for="cbt-q${n}-text" id="cbt-q${n}-textlabel">Question</label>
                    <textarea id="cbt-q${n}-text" class="cb-qtext" rows="2" placeholder="Type the question">${escHtml(m.questionText || '')}</textarea></div>

                <div class="cbt-qpanel cb-wide cb-options" data-for="mcq">${optionsHTML}</div>

                <div class="cbt-qpanel cb-field cb-wide" data-for="short">
                    <label for="cbt-q${n}-accepted">Accepted answers (optional, one per line)</label>
                    <textarea id="cbt-q${n}-accepted" rows="2" placeholder="Leave empty to mark by hand">${escHtml(m.acceptedText || '')}</textarea></div>

                <div class="cbt-qpanel cb-field cb-wide" data-for="essay">
                    <label for="cbt-q${n}-guide">Marking guide (optional)</label>
                    <textarea id="cbt-q${n}-guide" rows="3" placeholder="Shown to you when marking, and to the pupil after they submit">${escHtml(m.guide || '')}</textarea></div>

                <div class="cbt-qpanel cb-field cb-wide" data-for="gap">
                    <label for="cbt-q${n}-gap">Sentence with gaps</label>
                    <textarea id="cbt-q${n}-gap" rows="3" oninput="cbtUpdateGapCount(${n})" placeholder="The [[cat]] sat on the [[mat|rug]].">${escHtml(m.gapSource || '')}</textarea>
                    <span class="cb-hint" id="cbt-q${n}-gapcount"></span>
                    <label for="cbt-q${n}-bank">Word bank (optional, separate with commas)</label>
                    <input type="text" id="cbt-q${n}-bank" placeholder="cat, mat, dog, rug" value="${escHtml(m.wordBank || '')}"></div>

                <div class="cbt-qpanel cb-wide" data-for="parts">
                    <div id="cbt-q${n}-parts"></div>
                    <button type="button" class="cb-btn cb-btn--soft" onclick="cbtAddPart(${n})"><i data-lucide="plus"></i> Add part</button></div>
            </div>
            <div class="cb-item__foot">
                <div class="cbt-marks-row cb-marks" id="cbt-q${n}-marksrow">
                    <label for="cbt-q${n}-marks" id="cbt-q${n}-markslabel">Marks</label>
                    <input type="number" id="cbt-q${n}-marks" min="1" max="100" value="${Number(m.marks) || 1}"></div>
                <span class="cb-spacer"></span>
                <button type="button" class="cb-btn cb-btn--primary" data-cb="next">Next question <i data-lucide="arrow-right"></i></button>
            </div>
        </div>`;

    container.appendChild(div);

    if (qType === 'gap') div.querySelector(`#cbt-q${n}-marks`).value = Number(m.gapMarks) || 1;
    (m.parts && m.parts.length ? m.parts : (qType === 'parts' ? [{}, {}] : [])).forEach(pt => cbtAddPart(n, pt, true));

    cbtRefreshPassageSelects();
    cbtSwitchQType(n, true);
    cbtUpdateGapCount(n);
    if (typeof lucide !== 'undefined') lucide.createIcons();

    cbtRenumberQuestions();
    cbtScheduleAutosave();
    return div;
}

// ── Sections, progress and "next question" ─────────────────────────────────
function cbtIsBlank(m) {
    return ![m.questionText, m.optionA, m.optionB, m.optionC, m.optionD, m.acceptedText, m.guide, m.gapSource,
             ...(m.parts || []).map(p => p.prompt)].some(v => String(v || '').trim());
}
const cbtBlocks = key => Array.from(document.querySelectorAll(`#cbt-builder .cb-section--${key} .cbt-question-builder`));
const cbtTarget = key => parseInt(document.getElementById('cb-target-' + key)?.value, 10) || 0;
const cbtComplete = block => !cbtValidateQuestion(cbtReadQuestionBlock(block));

function cbtAddToSection(key) {
    return addCbtQuestion({ qType: key === 'a' ? 'mcq' : 'short' });
}

function cbtUpdateProgress() {
    const root = document.getElementById('cbt-builder');
    if (!root) return;
    const totals = {};
    ['a', 'b'].forEach(key => {
        const blocks = cbtBlocks(key);
        const done = blocks.filter(b => { const ok = cbtComplete(b); b.classList.toggle('is-complete', ok); return ok; }).length;
        const goal = Math.max(cbtTarget(key), blocks.length);
        totals[key] = blocks.length;
        const sec = root.querySelector('.cb-section--' + key);
        sec.querySelector('.cb-progress').hidden = !goal;
        sec.querySelector('.cb-progress__text').textContent = `${done} of ${goal} complete`;
        sec.querySelector('.cb-progress__bar i').style.width = (goal ? done / goal * 100 : 0) + '%';
        blocks.forEach((b, i) => {
            const text = b.querySelector('.cb-qtext').value.trim();
            b.querySelector('.cb-preview').textContent = text;
            const next = b.querySelector('[data-cb="next"]');
            const last = i === blocks.length - 1 && cbtTarget(key) && blocks.length >= cbtTarget(key);
            next.innerHTML = last ? 'Done' : 'Next question';
        });
    });
    root.classList.toggle('has-theory', totals.b > 0);
    document.getElementById('cb-summary').textContent = totals.b
        ? `Section A: ${totals.a} objective · Section B: ${totals.b} theory`
        : `${totals.a} question${totals.a === 1 ? '' : 's'}`;
}

// Opens the next blank question as soon as the last one is finished, until the set number is reached.
function cbtAutoNext(block) {
    const key = block.closest('.cb-section').dataset.section;
    const blocks = cbtBlocks(key);
    if (blocks[blocks.length - 1] !== block || blocks.length >= cbtTarget(key) || !cbtComplete(block)) return;
    cbtAddToSection(key);
    cbtUpdateProgress();
}

function cbtFocusQuestion(block) {
    block.classList.remove('is-closed');
    block.scrollIntoView({ behavior: 'smooth', block: 'center' });
    block.querySelector('.cb-qtext').focus({ preventScroll: true });
}

function cbtSetupBuilder() {
    const root = document.getElementById('cbt-builder');
    root.addEventListener('input', cbtUpdateProgress);
    root.addEventListener('change', e => {
        cbtUpdateProgress();
        const block = e.target.closest('.cbt-question-builder');
        if (block && e.target.type === 'radio') cbtAutoNext(block);
    });
    root.addEventListener('focusout', e => {
        const block = e.target.closest('.cbt-question-builder');
        // Only when the teacher moves out of the whole question, never between its own boxes
        if (block && e.relatedTarget && !block.contains(e.relatedTarget)) cbtAutoNext(block);
    });
    root.addEventListener('keydown', e => {
        const block = e.target.closest('.cbt-question-builder');
        if (block && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) block.querySelector('[data-cb="next"]').click();
        else if (e.key === 'Enter' && e.target.id.startsWith('cb-target-')) { e.preventDefault(); e.target.nextElementSibling.click(); }
    });
    root.addEventListener('click', e => {
        const btn = e.target.closest('[data-cb]');
        if (!btn) return;
        const act = btn.dataset.cb;
        const block = btn.closest('.cbt-question-builder');
        const key = btn.closest('.cb-section').dataset.section;
        if (act === 'toggle') block.classList.toggle('is-closed');
        if (act === 'add') cbtFocusQuestion(cbtAddToSection(key));
        if (act === 'start') {
            if (cbtTarget(key) < 1 || cbtTarget(key) > 100) { window.showToast?.('Enter a number from 1 to 100.', 'warning'); return; }
            const blocks = cbtBlocks(key);
            let open = blocks.find(b => !cbtComplete(b));
            if (!open && blocks.length < cbtTarget(key)) open = cbtAddToSection(key);
            if (open) cbtFocusQuestion(open);
        }
        if (act === 'next') {
            const problem = cbtValidateQuestion(cbtReadQuestionBlock(block));
            if (problem) { window.showToast?.(problem, 'warning'); return; }
            const blocks = cbtBlocks(key);
            let next = blocks[blocks.indexOf(block) + 1];
            const target = cbtTarget(key);
            if (!next && (!target || blocks.length < target)) next = cbtAddToSection(key);
            block.classList.add('is-closed');
            if (next) cbtFocusQuestion(next);
            else window.showToast?.('All the questions you set are written.', 'success');
        }
        cbtUpdateProgress();
    });
    cbtUpdateProgress();
}

function cbtSwitchQType(n, silent) {
    const block = document.getElementById(`cbt-q-${n}`);
    if (!block) return;
    const type = document.getElementById(`cbt-q${n}-type`).value;
    block.querySelectorAll('.cbt-qpanel').forEach(p => { p.style.display = p.dataset.for === type ? '' : 'none'; });
    const marksRow = document.getElementById(`cbt-q${n}-marksrow`);
    marksRow.style.display = (type === 'mcq' || type === 'parts') ? 'none' : '';
    document.getElementById(`cbt-q${n}-markslabel`).textContent = type === 'gap' ? 'Marks per gap' : 'Marks';
    const tl = document.getElementById(`cbt-q${n}-textlabel`);
    tl.textContent = type === 'gap' ? 'Instruction (for example: Fill in the gaps)' : type === 'parts' ? 'Main question' : 'Question';
    if (type === 'parts' && !block.querySelector('.cbt-part-row')) { cbtAddPart(n, {}, true); cbtAddPart(n, {}, true); }
    if (!silent) cbtScheduleAutosave();
}

function cbtUpdateGapCount(n) {
    const el = document.getElementById(`cbt-q${n}-gapcount`);
    const src = document.getElementById(`cbt-q${n}-gap`)?.value || '';
    if (!el) return;
    const count = cbtParseGapSource(src).answers.length;
    el.textContent = count ? `${count} gap${count === 1 ? '' : 's'} found. Pupils will see an empty box for each one.` : 'No gaps yet. Wrap each correct answer in [[double brackets]].';
}

function cbtAddPart(n, pt = {}, silent) {
    const host = document.getElementById(`cbt-q${n}-parts`);
    if (!host) return;
    const row = document.createElement('div');
    row.className = 'cbt-part-row';
    row.innerHTML = `
        <span class="cbt-part-letter"></span>
        <div class="cbt-part-fields">
            <input type="text" class="cbt-part-prompt" placeholder="Part question" value="${escHtml(pt.prompt || '')}">
            <div class="cbt-part-sub">
                <input type="number" class="cbt-part-marks" min="1" max="100" value="${Number(pt.marks) || 1}" title="Marks" aria-label="Marks">
                <input type="text" class="cbt-part-acc" placeholder="Accepted answers, comma separated (optional)" value="${escHtml(pt.accepted || '')}">
            </div>
        </div>
        <button type="button" class="cbt-part-del" title="Remove part" onclick="this.closest('.cbt-part-row').remove();cbtRelabelParts(${n});cbtScheduleAutosave();">&times;</button>`;
    host.appendChild(row);
    cbtRelabelParts(n);
    if (!silent) cbtScheduleAutosave();
}
function cbtRelabelParts(n) {
    document.querySelectorAll(`#cbt-q${n}-parts .cbt-part-row`).forEach((r, i) => {
        r.querySelector('.cbt-part-letter').textContent = `(${String.fromCharCode(97 + i)})`;
    });
}

// Reads one question block into the flat model (used for autosave AND for saving).
function cbtReadQuestionBlock(block) {
    const n = block.id.replace('cbt-q-', '');
    const g = id => document.getElementById(`cbt-q${n}-${id}`);
    const qType = g('type')?.value || 'mcq';
    return {
        existingId:    block.dataset.qid || null,
        qType,
        questionText:  g('text')?.value || '',
        passageId:     g('passage')?.value || '',
        optionA:       g('optA')?.value || '',
        optionB:       g('optB')?.value || '',
        optionC:       g('optC')?.value || '',
        optionD:       g('optD')?.value || '',
        correctAnswer: document.querySelector(`input[name="cbt-q${n}-correct"]:checked`)?.value || '',
        acceptedText:  g('accepted')?.value || '',
        guide:         g('guide')?.value || '',
        gapSource:     g('gap')?.value || '',
        wordBank:      g('bank')?.value || '',
        marks:         parseInt(g('marks')?.value, 10) || 1,
        gapMarks:      qType === 'gap' ? (parseInt(g('marks')?.value, 10) || 1) : 1,
        parts:         Array.from(block.querySelectorAll('.cbt-part-row')).map(r => ({
            prompt:   r.querySelector('.cbt-part-prompt')?.value || '',
            marks:    parseInt(r.querySelector('.cbt-part-marks')?.value, 10) || 1,
            accepted: r.querySelector('.cbt-part-acc')?.value || ''
        }))
    };
}

function cbtValidateQuestion(m) {
    const text = (m.questionText || '').trim();
    if (!text) return 'Please enter the question text.';
    if (m.qType === 'mcq') {
        if (!m.optionA.trim() || !m.optionB.trim()) return 'Options A and B are required.';
        if (!m.correctAnswer) return 'Please select the correct answer.';
        if (!m['option' + m.correctAnswer].trim()) return 'The option marked correct is empty.';
    }
    if (m.qType === 'gap') {
        if (!cbtParseGapSource(m.gapSource).answers.length) return 'Add at least one gap by wrapping the answer in [[double brackets]].';
        if (cbtParseGapSource(m.gapSource).answers.some(a => !a.answers.length)) return 'One of the gaps has no answer inside its [[ ]].';
    }
    if (m.qType === 'parts') {
        const filled = (m.parts || []).filter(p => p.prompt.trim());
        if (!filled.length) return 'Add at least one part with a question.';
    }
    return null;
}

// Flat model -> the Firestore question document (every field always present).
function cbtModelToDoc(m, order, passageIds) {
    const isMcq = m.qType === 'mcq';
    const doc = {
        existingId: m.existingId || null,
        questionText: (m.questionText || '').trim(),
        type: isMcq ? 'mcq' : 'theory',
        theoryType: isMcq ? null : m.qType,
        passageId: m.passageId && passageIds.has(m.passageId) ? m.passageId : null,
        order,
        optionA: isMcq ? (m.optionA.trim() || null) : null,
        optionB: isMcq ? (m.optionB.trim() || null) : null,
        optionC: isMcq ? (m.optionC.trim() || null) : null,
        optionD: isMcq ? (m.optionD.trim() || null) : null,
        correctAnswer: isMcq ? (m.correctAnswer || null) : null,
        marks: 1,
        acceptedAnswers: null,
        modelAnswer: null,
        gapTemplate: null,
        gapAnswers: null,
        gapMarks: null,
        wordBank: null,
        parts: null
    };
    if (m.qType === 'short') {
        doc.marks = Math.max(1, m.marks || 1);
        doc.acceptedAnswers = (m.acceptedText || '').split('\n').map(x => x.trim()).filter(Boolean);
    } else if (m.qType === 'essay') {
        doc.marks = Math.max(1, m.marks || 1);
        doc.modelAnswer = (m.guide || '').trim() || null;
    } else if (m.qType === 'gap') {
        const parsed = cbtParseGapSource(m.gapSource);
        doc.gapTemplate = parsed.template;
        doc.gapAnswers  = parsed.answers;
        doc.gapMarks    = Math.max(1, m.gapMarks || 1);
        doc.marks       = parsed.answers.length * doc.gapMarks;
        doc.wordBank    = (m.wordBank || '').trim() || null;
    } else if (m.qType === 'parts') {
        doc.parts = (m.parts || []).filter(p => p.prompt.trim()).map(p => ({
            prompt: p.prompt.trim(),
            marks: Math.max(1, p.marks || 1),
            accepted: (p.accepted || '').split(',').map(x => x.trim()).filter(Boolean)
        }));
        doc.marks = doc.parts.reduce((t, p) => t + p.marks, 0) || 1;
    }
    return doc;
}

// ── Remove question ────────────────────────────────────────────────────────
function removeCbtQuestion(n) {
    document.getElementById(`cbt-q-${n}`)?.remove();
    cbtRenumberQuestions();
    cbtScheduleAutosave();
}

// Numbers restart in each section, the same way pupils see them.
function cbtRenumberQuestions() {
    ['cbt-questions-container', 'cbt-theory-container'].forEach(id => {
        document.querySelectorAll(`#${id} .cbt-question-builder__num`).forEach((label, i) => { label.textContent = `Question ${i + 1}`; });
    });
    cbtUpdateProgress();
}

// ── Save Test ──────────────────────────────────────────────────────────────
async function saveCbtTest(publish = false) {
    // Validate — these basic details are always required, draft or not
    const title    = document.getElementById('cbt-title')?.value.trim();
    const subject  = document.getElementById('cbt-subject')?.value.trim();
    const classEl  = document.getElementById('cbt-class');
    const classId  = classEl?.value;
    const className = classEl?.options[classEl.selectedIndex]?.dataset.name || '';
    const term     = document.getElementById('cbt-term')?.value;
    const type     = document.getElementById('cbt-type')?.value;
    const timer    = parseInt(document.getElementById('cbt-timer')?.value) || 0;
    const schedule = document.getElementById('cbt-schedule')?.value;
    const expiry   = document.getElementById('cbt-expiry')?.value;
    const instructions = document.getElementById('cbt-instructions')?.value.trim();

    if (!title)   { window.showToast?.('Please enter a test title.', 'warning'); return; }
    if (!subject) { window.showToast?.('Please enter the subject.', 'warning'); return; }
    if (!classId) { window.showToast?.('Please select a class.', 'warning'); return; }

    // Collect questions
    if (_cbtUploading) { window.showToast?.('A picture is still uploading. Please wait a moment.', 'warning'); return; }
    const questionBlocks = Array.from(document.querySelectorAll('.cbt-question-builder'))
        .filter(b => !cbtIsBlank(cbtReadQuestionBlock(b)));

    // Only require at least one question when actually PUBLISHING.
    // A draft can be saved with zero questions — that's the point of a draft.
    if (publish && questionBlocks.length === 0) {
        window.showToast?.('Please add at least one question before publishing.', 'warning'); return;
    }

    const passages = cbtReadPassages();
    if (publish) {
        for (let i = 0; i < passages.length; i++) {
            const pp = passages[i];
            if (!pp.text.trim() && !(pp.type === 'image' && pp.imageUrl)) {
                window.showToast?.(`Material ${i + 1} is empty. Add its text (or picture) or remove it.`, 'warning'); return;
            }
            if (pp.type === 'image' && pp.imageUrl && !/^https?:\/\//i.test(pp.imageUrl)) {
                window.showToast?.(`Material ${i + 1}: the picture link must start with http:// or https://`, 'warning'); return;
            }
        }
    }
    const passageIds = new Set(passages.map(x => x.id));

    const questions = [];
    let hasError = false;

    questionBlocks.forEach((block, idx) => {
        if (hasError) return;
        const m = cbtReadQuestionBlock(block);
        const err = publish ? cbtValidateQuestion(m) : null;
        if (err) { const where = block.querySelector('.cbt-question-builder__num').textContent;
            const sec = document.querySelector('#cbt-theory-container .cbt-question-builder') ? (block.closest('.cb-section--b') ? 'Section B, ' : 'Section A, ') : '';
            window.showToast?.(`${sec}${where}: ${err}`, 'warning'); block.classList.remove('is-closed'); block.scrollIntoView({ block: 'center' }); hasError = true; return; }
        questions.push(cbtModelToDoc(m, idx, passageIds));
    });

    if (hasError) return;

    const settings = await window.getCurrentSettings();

    // Build test data object
    const testDocData = {
        title,
        subject,
        classId,
        className,
        term,
        type,
        timerMinutes: timer,
        instructions,
        published:   publish,
        passages,
        totalMarks:  questions.reduce((t, q) => t + (Number(q.marks) || 1), 0),
        hasTheory:   questions.some(q => q.type === 'theory'),
        teacherId:   window.currentUser.uid,
        // An existing test keeps the session it was created in
        session:     (cbtEditingTestId && _cbtTestMap.get(cbtEditingTestId)?.session) || settings.session,
        updatedAt:   firebase.firestore.FieldValue.serverTimestamp()
    };

    if (schedule) testDocData.scheduledDate = new Date(schedule);
    if (expiry)   testDocData.expiryDate    = new Date(expiry);

    try {
        window.showToast?.('Saving test…', 'info', 3000);

        let testDocId = cbtEditingTestId;

        // Make sure the group holding this test is open when the list comes back
        _cbtOpenGroups.add(cbtSessionName(testDocData.session));
        _cbtOpenGroups.add(cbtTermKey(testDocData.session, term));

        if (testDocId) {
            // Update existing test
            await db.collection('cbt_tests').doc(testDocId).update(testDocData);
        } else {
            // Create new test
            testDocData.createdAt = firebase.firestore.FieldValue.serverTimestamp();
            const ref = await db.collection('cbt_tests').add(testDocData);
            testDocId = ref.id;
        }

        // Upsert questions (delete removed, add/update kept)
        const existingQSnap = await db.collection('cbt_questions')
            .where('testId', '==', testDocId)
            .get();
        const existingQIds = existingQSnap.docs.map(d => d.id);
        const keptIds       = questions.map(q => q.existingId).filter(Boolean);
        const toDelete      = existingQIds.filter(id => !keptIds.includes(id));

        const batch = db.batch();

        // Delete removed questions
        toDelete.forEach(id => {
            batch.delete(db.collection('cbt_questions').doc(id));
        });

        // Add/update questions
        questions.forEach(q => {
            const ref = q.existingId
                ? db.collection('cbt_questions').doc(q.existingId)
                : db.collection('cbt_questions').doc();

            const { existingId, ...fields } = q;
            batch.set(ref, Object.assign({ testId: testDocId }, fields), { merge: true });
        });

        await batch.commit();

        // Test successfully saved — the autosaved draft is no longer needed
        cbtClearAutosave();

        window.showToast?.(`Test ${publish ? 'published' : 'saved as draft'} successfully.`, 'success', 5000);
        await loadCbtSection();

    } catch (err) {
        console.error('Error saving test:', err);
        window.showToast?.('Failed to save test: ' + err.message, 'danger', 8000);
    }
}

// ── Toggle publish ─────────────────────────────────────────────────────────
async function togglePublish(testId, currentlyPublished) {
    try {
        await db.collection('cbt_tests').doc(testId).update({
            published: !currentlyPublished,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        window.showToast?.(`Test ${!currentlyPublished ? 'published' : 'unpublished'}.`, 'success');
        await loadCbtSection();
    } catch(err) {
        window.showToast?.('Failed to update: ' + err.message, 'danger');
    }
}

// ── Delete test ────────────────────────────────────────────────────────────
async function deleteCbtTest(testId, title) {
    // Build a custom confirmation overlay — never rely on browser confirm()
    // which is blocked silently in many mobile and cross-origin contexts
    const overlay = document.createElement('div');
    overlay.style.cssText = `
        position: fixed; top: 0; right: 0; bottom: 0; left: 0; inset: 0; z-index: 99999;
        background: rgba(15,23,42,0.7);
        display: flex; align-items: center; justify-content: center;
        padding: 20px; backdrop-filter: blur(3px);
    `;

    const box = document.createElement('div');
    box.style.cssText = `
        background: #ffffff; border-radius: 18px;
        padding: 32px 28px; max-width: 400px; width: 100%;
        box-shadow: 0 20px 60px rgba(0,0,0,0.25);
        text-align: center; font-family: 'DM Sans', sans-serif;
    `;

    box.innerHTML = `
        <div style="width:56px;height:56px;border-radius:50%;background:#fef2f2;color:#dc2626;
                    display:flex;align-items:center;justify-content:center;margin:0 auto 14px;">
            <i data-lucide="trash-2" style="width:26px;height:26px;"></i>
        </div>
        <h3 style="font-family:'Plus Jakarta Sans',sans-serif; font-size:1.1rem; font-weight:800;
                   color:#0f172a; margin:0 0 8px;">Delete Test?</h3>
        <p style="font-size:13.5px; color:#64748b; margin:0 0 6px; line-height:1.5;">
            You are about to permanently delete:
        </p>
        <p style="font-size:14px; font-weight:700; color:#0f172a; margin:0 0 16px;
                  background:#f1f5f9; border-radius:8px; padding:10px 14px;">
            ${escHtml(title)}
        </p>
        <p style="font-size:12.5px; color:#dc2626; margin:0 0 24px; line-height:1.5;">
            This will delete all questions, all pupil scores, and all submission records.
            This <strong>cannot be undone</strong>.
        </p>
        <div style="display:flex; gap:10px; justify-content:center;">
            <button id="cbt-del-cancel" style="
                flex:1; max-width:150px; padding:11px;
                border-radius:9999px; border:1.5px solid #e2e8f0;
                background:#ffffff; color:#475569;
                font-size:14px; font-weight:600; cursor:pointer;">
                Cancel
            </button>
            <button id="cbt-del-confirm" style="
                flex:1; max-width:150px; padding:11px;
                border-radius:9999px; border:none;
                background:#dc2626; color:#ffffff;
                font-size:14px; font-weight:700; cursor:pointer;">
                Yes, Delete
            </button>
        </div>
    `;

    overlay.appendChild(box);
    document.body.appendChild(overlay);
    if (typeof lucide !== 'undefined') lucide.createIcons();

    // Return a promise that resolves when the user makes a choice
    const confirmed = await new Promise(resolve => {
        document.getElementById('cbt-del-cancel').addEventListener('click', () => {
            document.body.removeChild(overlay);
            resolve(false);
        });
        document.getElementById('cbt-del-confirm').addEventListener('click', () => {
            document.body.removeChild(overlay);
            resolve(true);
        });
        // Also close on backdrop click
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) {
                document.body.removeChild(overlay);
                resolve(false);
            }
        });
    });

    if (!confirmed) return;

    // Show deleting state
    window.showToast?.('Deleting test…', 'info', 3000);

    try {
        // Retake permissions live on the school server. Clear them first (this never blocks the delete).
        try { await cbtResitApi({ testId, action: 'purge' }); } catch (e) { console.warn('Could not clear retake records:', e); }

        const batch = db.batch();

        const qSnap = await db.collection('cbt_questions').where('testId', '==', testId).get();
        qSnap.forEach(d => batch.delete(d.ref));

        const aSnap = await db.collection('cbt_attempts').where('testId', '==', testId).get();
        aSnap.forEach(d => batch.delete(d.ref));

        const rSnap = await db.collection('cbt_results').where('testId', '==', testId).get();
        rSnap.forEach(d => batch.delete(d.ref));

        const revSnap = await db.collection('cbt_reviews').where('testId', '==', testId).get();
        revSnap.forEach(d => batch.delete(d.ref));

        const pSnap = await db.collection('cbt_proctoring').where('testId', '==', testId).get();
        pSnap.forEach(d => batch.delete(d.ref));

        batch.delete(db.collection('cbt_tests').doc(testId));

        await batch.commit();

        // Remove from local map
        _cbtTestMap.delete(testId);

        window.showToast?.('Test deleted successfully.', 'success', 4000);
        await loadCbtSection();

    } catch (err) {
        console.error('Delete failed:', err);
        window.showToast?.('Delete failed: ' + (err.message || 'Unknown error'), 'danger', 6000);
    }
}

// ── Edit test ──────────────────────────────────────────────────────────────
async function editCbtTest(testId) {
    await showCbtCreateForm(testId);
}

// ── View Results for a test ────────────────────────────────────────────────
async function viewCbtResults(testId, testTitle) {
    const container = document.getElementById('cbt-section-content');
    if (!container) return;

    container.innerHTML = `
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:24px;">
            <button onclick="loadCbtSection()" class="btn-small btn-secondary">
                <i data-lucide="arrow-left" style="width:13px;height:13px;"></i> Back
            </button>
            <div>
                <h3 style="font-family:'Plus Jakarta Sans',sans-serif;font-size:1.1rem;font-weight:800;color:#0f172a;margin:0 0 2px;">${escHtml(testTitle)} — Results</h3>
                <p style="font-size:12px;color:#64748b;margin:0;">All submissions for this test. Click a pupil's score to review their full attempt.</p>
            </div>
        </div>
        <div id="cbt-results-content">${cbtResultsSkeleton(testId)}</div>
        <div id="cbt-resit-panel" style="margin-top:28px;"></div>
    `;
    if (typeof lucide !== 'undefined') lucide.createIcons();
    {
        const skTable = container.querySelector('#cbt-results-content .table-container');
        if (skTable) TeacherKit.paginate([...skTable.querySelectorAll('tbody tr')], { key: 'cbt-results', pageSize: 15, into: skTable, label: 'submissions' });
    }

    _cbtViewed = { id: testId, title: testTitle };

    try {
        const resultsSnap = await db.collection('cbt_results')
            .where('testId', '==', testId)
            .orderBy('submittedAt', 'desc')
            .get();

        // Retake permissions and unfinished attempts. A problem here never stops the results from showing.
        await cbtRefreshResitData(testId);

        const content = document.getElementById('cbt-results-content');

        if (resultsSnap.empty) {
            _cbtResultsCache = { testId, results: [], sortBy: 'latest' };
            content.innerHTML = TeacherKit.empty({ art: 'inbox', title: 'No submissions yet', desc: 'Scores appear here as pupils hand in this test.' });
            if (typeof lucide !== 'undefined') lucide.createIcons();
            await cbtRenderResitPanel();
            return;
        }

        // Resolve pupil names once, up front, and cache the full results
        // array (in the order Firestore gave us — latest first). All
        // subsequent sort changes are pure client-side re-renders of this
        // cached array, so switching sort order costs zero Firestore reads.
        const results = resultsSnap.docs.map(d => ({ id: d.id, ...d.data() }));

        await Promise.all(results.map(async r => {
            let pupilName = r.pupilId;
            try {
                const pDoc = await db.collection('pupils').doc(r.pupilId).get();
                if (pDoc.exists) pupilName = pDoc.data().name;
            } catch(e) {}
            r.pupilName = pupilName;
            _cbtResultMap.set(r.id, r);
        }));

        _cbtResultsCache = { testId, results, sortBy: 'latest' };

        renderCbtResultsTable(content);
        await cbtRenderResitPanel();

    } catch (err) {
        console.error('Error loading results:', err);
        document.getElementById('cbt-results-content').innerHTML = TeacherKit.empty({ art: 'alert', tone: 'error', title: 'Could not load results', desc: 'Go back and open this test again.' });
    }
}

// Sorts _cbtResultsCache.results according to the given key. Returns a NEW
// array — the cache's original (Firestore) order is left untouched so
// switching back to "Latest first" never needs a re-fetch.
function cbtSortResults(results, sortBy) {
    const arr = results.slice();
    switch (sortBy) {
        case 'oldest':
            return arr.sort((a, b) => (a.submittedAt?.toMillis?.() || 0) - (b.submittedAt?.toMillis?.() || 0));
        case 'score-high':
            return arr.sort((a, b) => b.percentage - a.percentage);
        case 'score-low':
            return arr.sort((a, b) => a.percentage - b.percentage);
        case 'name':
            return arr.sort((a, b) => (a.pupilName || '').localeCompare(b.pupilName || ''));
        case 'latest':
        default:
            return arr.sort((a, b) => (b.submittedAt?.toMillis?.() || 0) - (a.submittedAt?.toMillis?.() || 0));
    }
}

// Renders (or re-renders) the stat cards + sort control + table body from
// _cbtResultsCache. Called on first load and every time the sort dropdown
// changes — never touches Firestore.
function renderCbtResultsTable(content) {
    const { results, sortBy } = _cbtResultsCache;

    const avgPct  = Math.round(results.reduce((sum, r) => sum + r.percentage, 0) / results.length);
    const highest = Math.max(...results.map(r => r.percentage));
    const lowest  = Math.min(...results.map(r => r.percentage));
    const flaggedSubmissions = results.filter(r => (r.flaggedCount || 0) > 0).length;

    const sortOptions = [
        { value: 'latest',     label: 'Latest first' },
        { value: 'oldest',     label: 'Oldest first' },
        { value: 'score-high', label: 'Highest score' },
        { value: 'score-low',  label: 'Lowest score' },
        { value: 'name',       label: 'Pupil name (A–Z)' }
    ];

    const sortedResults = cbtSortResults(results, sortBy);

    let tableRows = '';
    for (const r of sortedResults) {
        const submittedDate = r.submittedAt?.toDate().toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' }) || '—';
        const flaggedCount  = r.flaggedCount || 0;
        const flaggedCell   = flaggedCount > 0
            ? `<button class="cbt-mgr-btn" data-action="view-flags" data-result-id="${r.id}"
                   style="padding:4px 10px;font-size:11.5px;background:#fef3c7;border-color:#f59e0b;color:#92400e;">
                   <i data-lucide="flag" style="width:12px;height:12px;" aria-hidden="true"></i> ${flaggedCount}
               </button>`
            : `<span style="color:#94a3b8;">0</span>`;

        tableRows += `
            <tr>
                <td data-label="Pupil">${escHtml(r.pupilName)}</td>
                <td data-label="Score" style="text-align:center;">
                    <button class="cbt-score-link" data-action="view-attempt" data-result-id="${r.id}"
                        style="background:none;border:none;padding:0;cursor:pointer;font-weight:700;
                               font-size:13.5px;color:#1a56db;text-decoration:underline;text-underline-offset:2px;">
                        ${r.score}/${r.total}
                    </button>
                    ${r.pendingReview ? '<div style="font-size:10.5px;font-weight:700;color:#b45309;background:#fef3c7;border-radius:9999px;padding:2px 8px;margin-top:4px;display:inline-block;">Awaiting marking</div>' : ''}
                </td>
                <td data-label="Percentage" style="text-align:center;font-weight:700;color:${r.percentage >= 50 ? '#16a34a' : '#dc2626'};">${r.percentage}%</td>
                <td data-label="Grade" style="text-align:center;" class="grade-${r.grade}">${r.grade}</td>
                <td data-label="Flagged" style="text-align:center;">${flaggedCell}</td>
                <td data-label="Tab Switches" style="text-align:center;color:${(r.tabSwitches || 0) > 3 ? '#dc2626' : '#64748b'};">${r.tabSwitches || 0}</td>
                <td data-label="Submitted">${submittedDate}</td>
                <td data-label="Retake" style="text-align:center;">${cbtRetakeCellHtml(r)}</td>
                <td data-label="To Results" style="text-align:center;">
                    <button class="cbt-mgr-btn" data-action="send-one" data-pupil-id="${escHtml(r.pupilId)}"
                        title="Send this pupil's score to your Results page"
                        style="padding:4px 10px;font-size:11.5px;">Send</button>
                </td>
            </tr>`;
    }

    content.innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin-bottom:20px;">
            <div class="stat-card"><h3>Submissions</h3><div class="stat-number">${results.length}</div></div>
            <div class="stat-card stat-card-primary"><h3>Average</h3><div class="stat-number" style="color:#1a56db!important;-webkit-text-fill-color:#1a56db!important;">${avgPct}%</div></div>
            <div class="stat-card stat-card-primary"><h3>Highest</h3><div class="stat-number" style="color:#16a34a!important;-webkit-text-fill-color:#16a34a!important;">${highest}%</div></div>
            <div class="stat-card stat-card-orange"><h3>Lowest</h3><div class="stat-number">${lowest}%</div></div>
            <div class="stat-card"><h3>Flagged</h3><div class="stat-number" style="color:#f59e0b!important;-webkit-text-fill-color:#f59e0b!important;">${flaggedSubmissions}</div></div>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap;">
            <button type="button" class="btn tp-btn-primary" data-action="send-all" style="padding:9px 16px;font-size:13px;">
                <i data-lucide="arrow-right-circle" style="width:15px;height:15px;"></i>
                Send scores to Results
            </button>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <label for="cbt-results-sort" style="font-size:12.5px;font-weight:600;color:#64748b;">Sort by:</label>
                <select id="cbt-results-sort" style="
                    padding:6px 12px;border-radius:8px;border:1.5px solid #e2e8f0;
                    background:#ffffff;color:#0f172a;font-size:13px;font-weight:600;cursor:pointer;">
                    ${sortOptions.map(o => `<option value="${o.value}" ${o.value === sortBy ? 'selected' : ''}>${o.label}</option>`).join('')}
                </select>
            </div>
        </div>
        <div class="table-container">
            <table class="responsive-table">
                <thead>
                    <tr>
                        <th>Pupil</th>
                        <th style="text-align:center;">Score</th>
                        <th style="text-align:center;">Percentage</th>
                        <th style="text-align:center;">Grade</th>
                        <th style="text-align:center;">Flagged</th>
                        <th style="text-align:center;">Tab Switches</th>
                        <th>Submitted</th>
                        <th style="text-align:center;">Retake</th>
                        <th style="text-align:center;">To Results</th>
                    </tr>
                </thead>
                <tbody>${tableRows}</tbody>
            </table>
        </div>
    `;

    const table = content.querySelector('.table-container');
    TeacherKit.paginate([...table.querySelectorAll('tbody tr')], { key: 'cbt-results', pageSize: 15, into: table, label: 'submissions' });

    // Wire up sort dropdown — just re-renders from the cache, no re-fetch
    const sortSelect = document.getElementById('cbt-results-sort');
    if (sortSelect) {
        sortSelect.addEventListener('change', function() {
            _cbtResultsCache.sortBy = this.value;
            renderCbtResultsTable(content);
        });
    }

    // Wire up the "View Attempt" (score) and "View Flags" buttons
    content.querySelectorAll('[data-action="view-attempt"]').forEach(btn => {
        btn.addEventListener('click', () => viewPupilAttempt(btn.dataset.resultId, false));
    });
    content.querySelectorAll('[data-action="view-flags"]').forEach(btn => {
        btn.addEventListener('click', () => viewPupilAttempt(btn.dataset.resultId, true));
    });

    // Retakes and sending scores to the Results page
    const shownTestId = _cbtResultsCache.testId;
    content.querySelectorAll('[data-action="grant-resit"]').forEach(btn => {
        btn.addEventListener('click', () => cbtDoGrant(shownTestId, btn.dataset.pupilId));
    });
    content.querySelectorAll('[data-action="cancel-resit"]').forEach(btn => {
        btn.addEventListener('click', () => cbtDoCancel(shownTestId, btn.dataset.pupilId));
    });
    content.querySelectorAll('[data-action="send-all"]').forEach(btn => {
        btn.addEventListener('click', () => cbtOpenSendToResults(shownTestId));
    });
    content.querySelectorAll('[data-action="send-one"]').forEach(btn => {
        btn.addEventListener('click', () => cbtOpenSendToResults(shownTestId, btn.dataset.pupilId));
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
}

// ── Proctoring timeline ──────────────────────────────────────────────────
// Fetches every cbt_proctoring event for this specific pupil + test. Query
// uses two equality filters only (no orderBy) so no composite Firestore
// index is required — the small result set is sorted client-side instead.
async function cbtFetchProctoringEvents(testId, pupilId) {
    try {
        const snap = await db.collection('cbt_proctoring')
            .where('testId', '==', testId)
            .where('pupilId', '==', pupilId)
            .get();

        const events = snap.docs.map(d => d.data());
        events.sort((a, b) => (a.timestamp?.toMillis?.() || 0) - (b.timestamp?.toMillis?.() || 0));
        return events;
    } catch (err) {
        console.error('Error loading proctoring events:', err);
        return [];
    }
}

// Builds the HTML for the proctoring timeline block. Returns an empty-state
// message if there were no incidents — that's the common case and should
// read as reassuring, not like something failed to load.
function cbtRenderProctoringTimeline(events) {
    if (!events || events.length === 0) {
        return `
            <div style="display:flex;align-items:center;gap:8px;padding:12px 14px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;margin-bottom:18px;">
                <i data-lucide="shield-check" style="width:16px;height:16px;color:#16a34a;flex-shrink:0;"></i>
                <span style="font-size:12.5px;color:#14532d;font-weight:600;">No tab-switch or focus-loss events were recorded during this attempt.</span>
            </div>
        `;
    }

    const eventLabels = {
        tab_hidden:   { label: 'Switched away from the test tab', icon: 'eye-off' },
        window_blur:  { label: 'Left the browser window',         icon: 'external-link' }
    };

    const rows = events.map((ev, idx) => {
        const meta = eventLabels[ev.eventType] || { label: ev.eventType || 'Unknown event', icon: 'alert-triangle' };
        const time = ev.timestamp?.toDate
            ? ev.timestamp.toDate().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
            : '—';
        return `
            <div style="display:flex;align-items:center;gap:10px;padding:8px 0;${idx < events.length - 1 ? 'border-bottom:1px dashed #fde68a;' : ''}">
                <span style="width:26px;height:26px;min-width:26px;border-radius:50%;background:#fef3c7;color:#92400e;display:flex;align-items:center;justify-content:center;">
                    <i data-lucide="${meta.icon}" style="width:13px;height:13px;"></i>
                </span>
                <span style="font-size:12.5px;color:#78350f;font-weight:600;flex:1;">${escHtml(meta.label)}</span>
                <span style="font-size:11.5px;color:#92400e;font-weight:700;font-family:monospace;">${time}</span>
                <span style="font-size:10.5px;color:#a16207;">#${ev.switchCount || (idx + 1)}</span>
            </div>`;
    }).join('');

    return `
        <details style="margin-bottom:18px;background:#fffbeb;border:1px solid #fde68a;border-radius:12px;padding:14px 16px;" open>
            <summary style="cursor:pointer;font-size:12.5px;font-weight:700;color:#92400e;display:flex;align-items:center;gap:6px;list-style:none;">
                <i data-lucide="shield-alert" style="width:14px;height:14px;"></i>
                Proctoring Timeline &nbsp;·&nbsp; ${events.length} event${events.length !== 1 ? 's' : ''}
            </summary>
            <div style="margin-top:10px;">${rows}</div>
        </details>
    `;
}

// Rebuilds the question and option order this pupil saw (see js/cbt-order.js).
// `index` stays the position in the saved review, which is what mark saving uses.
function cbtPupilOrder(reviewData, resultMeta) {
    const list = reviewData.map((item, index) => ({ ...item, index }));
    if (!resultMeta || list.some(it => !it.qid)) return { list, asSeen: false };

    const tail = resultMeta.resitNo > 0 ? '_r' + resultMeta.resitNo : '';
    const base = resultMeta.pupilId + '_' + resultMeta.testId;

    const shown = groupedSeededShuffle(list.map(it => ({ ...it, id: it.qid })), base + '_qorder' + tail)
        .map(item => {
            if (item.type === 'theory') return item;
            const q = shuffleQuestionOptions(item, base + '_' + item.qid + tail);
            const shownLetter = original => Object.keys(q._map).find(l => q._map[l] === original) || null;
            return { ...q, pupilAnswer: shownLetter(item.pupilAnswer), correctAnswer: shownLetter(item.correctAnswer) };
        });
    return { list: resultMeta.sectioned ? cbtSectionOrder(shown) : shown, asSeen: true };
}

// ── View a pupil's full attempt ──────────────────────────────────────────
// Opens a modal showing every question from that submission — the pupil's
// answer vs. the correct one, in the order they appeared on the pupil's
// screen — plus a summary header (score, time taken, tab switches) and,
// now, the full chronological proctoring timeline (every tab-switch /
// focus-loss event, not just the running count). Any question the pupil
// flagged is marked and, if scrollToFlagged is true (i.e. opened via the
// Flagged badge rather than the score), the view jumps straight to it.
async function viewPupilAttempt(resultId, scrollToFlagged) {
    const resultMeta = _cbtResultMap.get(resultId);
    const pupilName  = resultMeta?.pupilName || 'Pupil';

    const overlay = document.createElement('div');
    overlay.style.cssText = `
        position: fixed; top: 0; right: 0; bottom: 0; left: 0; inset: 0; z-index: 99999;
        background: rgba(15,23,42,0.7);
        display: flex; align-items: center; justify-content: center;
        padding: 20px; backdrop-filter: blur(3px);
    `;

    const box = document.createElement('div');
    box.style.cssText = `
        background: #ffffff; border-radius: 18px;
        padding: 28px; max-width: 700px; width: 100%;
        max-height: 86vh; overflow-y: auto;
        box-shadow: 0 20px 60px rgba(0,0,0,0.25);
        font-family: 'DM Sans', sans-serif;
    `;

    // ── Header: pupil name + summary stats (already have this data in
    //    _cbtResultMap — no Firestore round trip needed for it) ──────────
    let headerStatsHTML = '';
    if (resultMeta) {
        const mins = resultMeta.timeTakenSec != null ? Math.floor(resultMeta.timeTakenSec / 60) : null;
        const secs = resultMeta.timeTakenSec != null ? resultMeta.timeTakenSec % 60 : null;
        const timeStr = resultMeta.timeTakenSec != null
            ? `${mins}m ${secs}s`
            : 'No timer';
        const submittedStr = resultMeta.submittedAt?.toDate
            ? resultMeta.submittedAt.toDate().toLocaleString('en-GB', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })
            : '—';

        headerStatsHTML = `
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(100px,1fr));gap:10px;margin-bottom:18px;">
                <div style="background:#f8fafc;border-radius:10px;padding:10px 12px;text-align:center;">
                    <div style="font-size:10.5px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">Score</div>
                    <div style="font-size:15px;font-weight:800;color:#0f172a;">${resultMeta.score}/${resultMeta.total}</div>
                </div>
                <div style="background:#f8fafc;border-radius:10px;padding:10px 12px;text-align:center;">
                    <div style="font-size:10.5px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">Percentage</div>
                    <div style="font-size:15px;font-weight:800;color:${resultMeta.percentage >= 50 ? '#16a34a' : '#dc2626'};">${resultMeta.percentage}%</div>
                </div>
                <div style="background:#f8fafc;border-radius:10px;padding:10px 12px;text-align:center;">
                    <div style="font-size:10.5px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">Grade</div>
                    <div style="font-size:15px;font-weight:800;color:#0f172a;">${resultMeta.grade}</div>
                </div>
                <div style="background:#f8fafc;border-radius:10px;padding:10px 12px;text-align:center;">
                    <div style="font-size:10.5px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">Time Taken</div>
                    <div style="font-size:13px;font-weight:700;color:#0f172a;">${timeStr}</div>
                </div>
                <div style="background:#f8fafc;border-radius:10px;padding:10px 12px;text-align:center;">
                    <div style="font-size:10.5px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">Tab Switches</div>
                    <div style="font-size:13px;font-weight:700;color:${(resultMeta.tabSwitches || 0) > 3 ? '#dc2626' : '#0f172a'};">${resultMeta.tabSwitches || 0}</div>
                </div>
            </div>
            <div style="font-size:11.5px;color:#94a3b8;margin-bottom:18px;">Submitted ${submittedStr}${resultMeta.resitNo > 0 ? ' · Retake ' + resultMeta.resitNo : ''}</div>
            ${cbtPreviousAttemptsHtml(resultMeta.previousAttempts)}
        `;
    }

    box.innerHTML = `
        <div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:6px;gap:12px;">
            <div style="min-width:0;">
                <h3 style="font-family:'Plus Jakarta Sans',sans-serif;font-size:1.1rem;font-weight:800;color:#0f172a;margin:0 0 2px;">
                    <i data-lucide="file-text" style="width:16px;height:16px;vertical-align:-3px;color:#1a56db;"></i>
                    Full Attempt Review
                </h3>
                <p style="font-size:12.5px;color:#64748b;margin:0;">${escHtml(pupilName)}</p>
            </div>
            <button id="cbt-attempt-close" style="
                width:30px;height:30px;border-radius:50%;border:none;
                background:#eef2f7;color:#475569;display:flex;align-items:center;
                justify-content:center;cursor:pointer;flex-shrink:0;">
                <i data-lucide="x" style="width:15px;height:15px;"></i>
            </button>
        </div>
        ${headerStatsHTML}
        <div id="cbt-proctoring-timeline">
            <div style="text-align:center;padding:10px;color:#94a3b8;font-size:12px;">Loading proctoring log…</div>
        </div>
        <div id="cbt-attempt-body">${cbtAttemptSkeleton(resultMeta ? resultMeta.testId : null)}</div>
    `;

    overlay.appendChild(box);
    document.body.appendChild(overlay);
    if (typeof lucide !== 'undefined') lucide.createIcons();

    function close() { document.body.removeChild(overlay); }
    document.getElementById('cbt-attempt-close').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

    const timelineEl = document.getElementById('cbt-proctoring-timeline');
    const bodyEl     = document.getElementById('cbt-attempt-body');

    // Fetch the proctoring timeline and the question-by-question review in
    // parallel — they're independent queries against different collections.
    const [proctoringEvents] = await Promise.all([
        resultMeta ? cbtFetchProctoringEvents(resultMeta.testId, resultMeta.pupilId) : Promise.resolve([]),
        (async () => {
            try {
                const reviewSnap = await db.collection('cbt_reviews')
                    .where('resultId', '==', resultId)
                    .limit(1)
                    .get();

                if (reviewSnap.empty) {
                    bodyEl.innerHTML = `<p style="text-align:center;color:#94a3b8;padding:20px;">No review data found for this submission.</p>`;
                    return;
                }

                const reviewDoc  = reviewSnap.docs[0];
                const reviewData = reviewDoc.data().answers || [];
                const letters = ['A','B','C','D'];
                const keys    = ['optionA','optionB','optionC','optionD'];
                const hasTheory = reviewData.some(it => it.type === 'theory');

                const { list, asSeen } = cbtPupilOrder(reviewData, resultMeta);
                const split = list.some(it => it.type === 'theory') && list.some(it => it.type !== 'theory');
                const secOf = it => it.type === 'theory' ? 'B' : 'A';
                const numbers = list.map((it, i) => split ? list.slice(0, i + 1).filter(x => secOf(x) === secOf(it)).length : i + 1);
                const flaggedNos = list.map((it, i) => it.flagged ? (split ? secOf(it) : '') + numbers[i] : 0).filter(Boolean);
                const flagNote = flaggedNos.length
                    ? `<div style="font-size:12.5px;font-weight:700;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:10px 12px;margin-bottom:14px;">Flagged by pupil: Question${flaggedNos.length > 1 ? 's' : ''} ${flaggedNos.join(', ')}</div>`
                    : '';
                const orderNote = `<p style="font-size:11.5px;color:#64748b;margin:0 0 10px;">${asSeen
                    ? 'Question numbers and option letters match what the pupil saw.'
                    : 'This older submission is shown in the test’s original order.'}</p>`;

                bodyEl.innerHTML = orderNote + flagNote + list.map((item, i) => {
                    const isFlagged = !!item.flagged;
                    const heading = split && numbers[i] === 1
                        ? `<h4 style="margin:18px 0 10px;font-size:14px;color:#0f172a;">Section ${secOf(item)}: ${secOf(item) === 'A' ? 'Objective' : 'Theory'}</h4>` : '';
                    const wrapStart = `${heading}
                        <div class="${isFlagged ? 'cbt-attempt-flagged' : ''}"
                             style="border:1px solid ${isFlagged ? '#fde68a' : '#e2e8f0'};background:${isFlagged ? '#fffbeb' : '#ffffff'};border-radius:12px;padding:16px;margin-bottom:14px;">`;
                    const flagBadge = isFlagged ? '<span style="font-size:10.5px;font-weight:700;padding:2px 9px;border-radius:9999px;background:#fef3c7;color:#92400e;"><i data-lucide="flag" style="width:10px;height:10px;vertical-align:-1px;"></i> Flagged</span>' : '';

                    if (item.type === 'theory') {
                        const itemsHtml = (item.items || []).map((it, ii) => `
                            <div style="border:1.5px solid #e2e8f0;border-radius:10px;padding:10px 12px;margin-bottom:8px;background:#f8fafc;">
                                ${it.label ? `<div style="font-size:12px;font-weight:700;color:#475569;margin-bottom:4px;">${escHtml(it.label)}</div>` : ''}
                                <div style="font-size:13.5px;color:#0f172a;white-space:pre-wrap;word-break:break-word;">${it.answer ? escHtml(it.answer) : '<em style="color:#94a3b8;">No answer</em>'}</div>
                                ${(it.accepted || []).length ? `<div style="font-size:11.5px;color:#16a34a;margin-top:4px;">Accepted: ${escHtml(it.accepted.join(' / '))}</div>` : ''}
                                <div style="display:flex;align-items:center;gap:8px;margin-top:8px;flex-wrap:wrap;">
                                    <label style="font-size:12px;font-weight:700;color:#475569;">Marks</label>
                                    <input type="number" class="cbt-mark-input" data-qi="${item.index}" data-ii="${ii}" min="0" max="${it.max}" step="0.5"
                                           value="${it.pending ? '' : it.earned}" placeholder="–"
                                           style="width:70px;padding:6px 8px;border:1.5px solid ${it.pending ? '#f59e0b' : '#cbd5e1'};border-radius:8px;font-size:13px;">
                                    <span style="font-size:12px;color:#64748b;">out of ${it.max}</span>
                                    <span style="font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:9999px;${it.pending ? 'background:#fef3c7;color:#92400e;' : it.auto ? 'background:#dbeafe;color:#1e40af;' : 'background:#dcfce7;color:#14532d;'}">${it.pending ? 'Needs marking' : it.auto ? 'Auto-marked' : 'Marked'}</span>
                                </div>
                            </div>`).join('');
                        return `${wrapStart}
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
                                <span style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;">Question ${numbers[i]}</span>
                                <span style="font-size:10.5px;font-weight:700;padding:2px 9px;border-radius:9999px;background:#ede9fe;color:#5b21b6;">Written · ${item.marks} mark${item.marks === 1 ? '' : 's'}</span>
                                ${flagBadge}
                            </div>
                            <div style="font-size:14px;font-weight:600;color:#0f172a;margin-bottom:10px;line-height:1.5;">${escHtml(item.questionText)}</div>
                            ${item.gapTemplate ? `<div style="font-size:12.5px;color:#475569;margin-bottom:10px;">${escHtml(String(item.gapTemplate).replace(/\{\{(\d+)\}\}/g, (m, g) => '(' + (Number(g) + 1) + ') ____'))}</div>` : ''}
                            ${itemsHtml}
                            ${item.modelAnswer ? `<div style="font-size:12.5px;color:#0f766e;background:#f0fdfa;border-radius:8px;padding:8px 10px;margin-top:4px;"><strong>Marking guide:</strong> ${escHtml(item.modelAnswer)}</div>` : ''}
                        </div>`;
                    }

                    let optionsHTML = '';
                    keys.forEach((key, ki) => {
                        if (!item[key]) return;
                        const letter     = letters[ki];
                        const isPupil    = item.pupilAnswer === letter;
                        const isCorrect  = item.correctAnswer === letter;
                        let extraStyle = '';
                        if (isCorrect)                    extraStyle = 'border-color:#16a34a;background:#f0fdf4;color:#14532d;';
                        else if (isPupil && !isCorrect)   extraStyle = 'border-color:#dc2626;background:#fef2f2;color:#7f1d1d;';
                        optionsHTML += `
                            <div style="display:flex;align-items:center;gap:10px;padding:9px 12px;border-radius:9px;border:1.5px solid #e2e8f0;margin-bottom:6px;font-size:13px;${extraStyle}">
                                <span style="width:22px;height:22px;min-width:22px;border-radius:50%;background:#f1f5f9;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;">${letter}</span>
                                <span>${escHtml(item[key])}</span>
                                ${isCorrect ? '<span style="margin-left:auto;font-size:10.5px;font-weight:700;color:#16a34a;">Correct</span>' : ''}
                                ${isPupil && !isCorrect ? '<span style="margin-left:auto;font-size:10.5px;font-weight:700;color:#dc2626;">Pupil&rsquo;s answer</span>' : ''}
                            </div>`;
                    });

                    const statusLabel = item.isCorrect ? 'Correct' : item.pupilAnswer ? 'Incorrect' : 'Skipped';
                    const statusColor = item.isCorrect ? '#16a34a' : item.pupilAnswer ? '#dc2626' : '#94a3b8';

                    return `${wrapStart}
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
                                <span style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;">Question ${numbers[i]}</span>
                                <span style="font-size:10.5px;font-weight:700;padding:2px 9px;border-radius:9999px;background:${statusColor}1a;color:${statusColor};">${statusLabel}</span>
                                ${flagBadge}
                            </div>
                            <div style="font-size:14px;font-weight:600;color:#0f172a;margin-bottom:12px;line-height:1.5;">${escHtml(item.questionText)}</div>
                            ${optionsHTML}
                        </div>`;
                }).join('');

                if (hasTheory) {
                    const bar = document.createElement('div');
                    bar.style.cssText = 'position:sticky;bottom:-28px;background:#fff;padding:12px 0 4px;border-top:1px solid #e2e8f0;display:flex;gap:10px;align-items:center;flex-wrap:wrap;';
                    bar.innerHTML = `<button type="button" id="cbt-save-marks" class="btn tp-btn-primary" style="padding:9px 18px;font-size:13px;">Save marks</button>
                                     <span style="font-size:12px;color:#64748b;">Leave a box empty to keep that answer waiting. Auto-marked boxes can be overridden.</span>`;
                    bodyEl.appendChild(bar);
                    bar.querySelector('#cbt-save-marks').addEventListener('click', () => cbtSaveTheoryMarks(reviewDoc, resultId, resultMeta, bodyEl, close));
                }
            } catch (err) {
                console.error('Error loading pupil attempt:', err);
                bodyEl.innerHTML = `<p style="text-align:center;color:#dc2626;padding:20px;">Failed to load this attempt.</p>`;
            }
        })()
    ]);

    timelineEl.innerHTML = cbtRenderProctoringTimeline(proctoringEvents);

    if (typeof lucide !== 'undefined') lucide.createIcons();

    if (scrollToFlagged) {
        const firstFlagged = bodyEl.querySelector('.cbt-attempt-flagged');
        if (firstFlagged) firstFlagged.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
}

// ── Theory marking ─────────────────────────────────────────────────────────
function cbtGradeFromPct(pct) {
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

async function cbtSaveTheoryMarks(reviewDoc, resultId, resultMeta, bodyEl, closeFn) {
    const btn = bodyEl.querySelector('#cbt-save-marks');
    const answers = JSON.parse(JSON.stringify(reviewDoc.data().answers || []));
    let invalid = false;

    bodyEl.querySelectorAll('.cbt-mark-input').forEach(inp => {
        const it  = answers[Number(inp.dataset.qi)]?.items?.[Number(inp.dataset.ii)];
        const raw = inp.value.trim();
        if (!it || raw === '') return;
        const v = Number(raw);
        if (!isFinite(v) || v < 0 || v > it.max) { invalid = true; inp.style.borderColor = '#dc2626'; return; }
        it.earned  = v;
        it.pending = false;
    });
    if (invalid) { window.showToast?.('Some marks are outside the allowed range.', 'warning'); return; }

    let score = 0, total = 0, pendingMarks = 0;
    answers.forEach(q => {
        if (q.type === 'theory') {
            const items = q.items || [];
            q.earned  = items.reduce((t, it) => t + (it.pending ? 0 : it.earned), 0);
            q.pending = items.some(it => it.pending);
            q.isCorrect = q.pending ? null : q.earned === q.marks;
            score += q.earned;
            total += q.marks;
            items.forEach(it => { if (it.pending) pendingMarks += it.max; });
        } else {
            total += q.marks ?? 1;
            score += q.earned ?? (q.isCorrect ? 1 : 0);
        }
    });
    const pct = total ? Math.round((score / total) * 100) : 0;
    const grade = cbtGradeFromPct(pct);

    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    try {
        await reviewDoc.ref.update({ answers });
        await db.collection('cbt_results').doc(resultId).update({
            score, total, percentage: pct, grade,
            pendingReview: pendingMarks > 0,
            pendingMarks,
            markedBy: window.currentUser.uid,
            markedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        try {
            const at = await db.collection('cbt_attempts')
                .where('testId', '==', resultMeta.testId)
                .where('pupilId', '==', resultMeta.pupilId)
                .where('status', '==', 'completed').limit(1).get();
            if (!at.empty) await at.docs[0].ref.update({ score, total, percentage: pct });
        } catch (e) { console.warn('Attempt mirror not updated:', e); }

        window.showToast?.(pendingMarks > 0 ? 'Marks saved. Some answers are still waiting.' : 'Marks saved. Result is final.', 'success', 5000);
        closeFn();
        await viewCbtResults(resultMeta.testId, resultMeta.testTitle);
    } catch (err) {
        console.error('Error saving marks:', err);
        window.showToast?.('Failed to save marks: ' + err.message, 'danger', 8000);
        if (btn) { btn.disabled = false; btn.textContent = 'Save marks'; }
    }
}

// ═══════════════════════════════════════════════════════════════════════════
//  RETAKES  (teacher lets one pupil take one test again)
// ═══════════════════════════════════════════════════════════════════════════

// Retake permissions are kept by the school server, so a pupil can never give themselves a second go.
function cbtResitApi(payload) {
    if (!window.FahmidAPI) return Promise.reject(new Error('The school server connection is not loaded. Please refresh the page.'));
    return window.FahmidAPI.post('/cbt/resit', payload);
}

async function cbtPupilName(pupilId) {
    if (_cbtPupilNames.has(pupilId)) return _cbtPupilNames.get(pupilId);
    let name = (window.allPupils || []).find(p => p.id === pupilId)?.name || '';
    if (!name) {
        try {
            const d = await db.collection('pupils').doc(pupilId).get();
            name = d.exists ? (d.data().name || '') : '';
        } catch (e) { /* the name is only for display */ }
    }
    name = name || 'Unknown pupil';
    _cbtPupilNames.set(pupilId, name);
    return name;
}

// Asks the server about retake permissions, and the database about attempts that were never handed in.
async function cbtRefreshResitData(testId) {
    _cbtResitMap.clear();
    _cbtUnfinished = [];
    _cbtResitError = '';
    try {
        const res = await cbtResitApi({ testId, action: 'list' });
        (res.resits || []).forEach(r => _cbtResitMap.set(r.pupilId, r));
    } catch (e) {
        console.warn('Could not load retake information:', e);
        _cbtResitError = e.message || 'Could not reach the school server.';
    }
    try {
        const snap = await db.collection('cbt_attempts')
            .where('testId', '==', testId).where('status', '==', 'in_progress').get();
        _cbtUnfinished = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        await Promise.all(_cbtUnfinished.map(async a => { a.pupilName = await cbtPupilName(a.pupilId); }));
    } catch (e) {
        console.warn('Could not load unfinished attempts:', e);
    }
    const ids = new Set();
    _cbtResitMap.forEach((r, pid) => ids.add(pid));
    await Promise.all([...ids].map(cbtPupilName));
}

function cbtRetakeCellHtml(r) {
    const g = _cbtResitMap.get(r.pupilId);
    const btn = (action, label, colour) => `
        <button class="cbt-mgr-btn" data-action="${action}" data-pupil-id="${escHtml(r.pupilId)}"
            style="padding:4px 10px;font-size:11.5px;${colour ? 'color:' + colour + ';' : ''}">${label}</button>`;
    if (g && g.status === 'open') {
        return `<div style="font-size:11px;font-weight:700;color:#b45309;margin-bottom:4px;">Waiting for pupil</div>`
            + (g.canCancel ? btn('cancel-resit', 'Cancel', '#dc2626') : '');
    }
    if (g && g.status === 'started') {
        return `<div style="font-size:11px;font-weight:700;color:#1d4ed8;">Retaking now</div>`;
    }
    const tag = (Number(r.resitNo) > 0)
        ? `<div style="font-size:10.5px;color:#64748b;margin-bottom:4px;">Retaken ${escHtml(String(r.resitNo))}x</div>` : '';
    return tag + btn('grant-resit', 'Allow retake');
}

function cbtPreviousAttemptsHtml(list) {
    if (!Array.isArray(list) || !list.length) return '';
    const fmt = v => {
        const d = v && typeof v.toDate === 'function' ? v.toDate() : (v ? new Date(v) : null);
        return d && !isNaN(d) ? d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    };
    const rows = list.map((a, i) => {
        if (a.kind === 'unfinished') {
            return `<li>Attempt ${i + 1}: not handed in (${escHtml(String(a.answered || 0))} answered), ${escHtml(fmt(a.startedAt))}</li>`;
        }
        return `<li>Attempt ${i + 1}: ${escHtml(String(a.score))}/${escHtml(String(a.total))} (${escHtml(String(a.percentage))}%) ${escHtml(a.grade || '')}, ${escHtml(fmt(a.submittedAt))}</li>`;
    }).join('');
    return `<div style="margin:0 0 16px;padding:10px 14px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:12px;color:#475569;">
        <strong style="color:#0f172a;">Earlier attempts (replaced by this one)</strong>
        <ul style="margin:6px 0 0 18px;padding:0;">${rows}</ul></div>`;
}

async function cbtRenderResitPanel() {
    const box = document.getElementById('cbt-resit-panel');
    if (!box) return;
    const waiting = [];
    _cbtResitMap.forEach((g, pid) => { if (g.status === 'open' || g.status === 'started') waiting.push(g); });

    let html = `<h3 style="font-family:'Plus Jakarta Sans',sans-serif;font-size:1rem;font-weight:800;color:#0f172a;margin:0 0 4px;">Retakes</h3>
        <p style="font-size:12.5px;color:#64748b;margin:0 0 14px;line-height:1.5;">
        Use <strong>Allow retake</strong> in the table above after a pupil submitted by mistake. If a pupil's device switched off and they never handed in, use <strong>Allow fresh start</strong> below.
        The new score replaces the old one, and the old attempt is kept on record.</p>`;

    if (_cbtResitError) {
        html += `<div style="padding:10px 14px;border-radius:10px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-size:12.5px;margin-bottom:12px;">
            Retake information could not be loaded: ${escHtml(_cbtResitError)}</div>`;
    }

    const now = Date.now();
    const timerMin = Number(_cbtTestMap.get(_cbtViewed.id)?.timerMinutes) || 0;
    const row = (name, note, btnHtml) => `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 0;border-bottom:1px solid #f1f5f9;flex-wrap:wrap;">
            <div><div style="font-weight:700;font-size:13.5px;color:#0f172a;">${escHtml(name)}</div>
            <div style="font-size:11.5px;color:#64748b;">${note}</div></div>${btnHtml}</div>`;

    html += `<div style="font-size:12px;font-weight:700;color:#475569;margin:10px 0 2px;">Started but not handed in</div>`;
    if (!_cbtUnfinished.length) {
        html += `<div style="font-size:12.5px;color:#94a3b8;padding:6px 0;">None.</div>`;
    } else {
        html += _cbtUnfinished.map(a => {
            const started = a.startedAt && a.startedAt.toDate ? a.startedAt.toDate() : null;
            const over = started && timerMin > 0 && (now - started.getTime()) > timerMin * 60000;
            const note = `${started ? 'Started ' + escHtml(started.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) : 'Started'}`
                + `, ${escHtml(String(a.answers ? Object.keys(a.answers).length : 0))} answered`
                + (over ? ', time has run out' : '');
            return row(a.pupilName || 'Pupil', note,
                `<button class="cbt-mgr-btn" data-fresh-start="${escHtml(a.pupilId)}" style="padding:5px 12px;font-size:12px;">Allow fresh start</button>`);
        }).join('');
    }

    html += `<div style="font-size:12px;font-weight:700;color:#475569;margin:16px 0 2px;">Retakes allowed, not yet finished</div>`;
    if (!waiting.length) {
        html += `<div style="font-size:12.5px;color:#94a3b8;padding:6px 0;">None.</div>`;
    } else {
        html += waiting.map(g => row(_cbtPupilNames.get(g.pupilId) || 'Pupil',
            g.status === 'started' ? 'Retake in progress' : 'Waiting for the pupil to open it',
            g.canCancel ? `<button class="cbt-mgr-btn" data-cancel-panel="${escHtml(g.pupilId)}" style="padding:5px 12px;font-size:12px;color:#dc2626;">Cancel</button>` : '')).join('');
    }
    box.innerHTML = html;

    ['data-fresh-start', 'data-cancel-panel'].forEach(attr => {
        const rows = [...box.querySelectorAll(`[${attr}]`)].map(b => b.parentElement);
        if (rows.length) TeacherKit.paginate(rows, { key: 'resit-' + attr, pageSize: 5, after: rows[rows.length - 1], label: 'pupils' });
    });

    const testId = _cbtViewed.id;
    box.querySelectorAll('[data-fresh-start]').forEach(b => b.addEventListener('click', () => cbtDoGrant(testId, b.dataset.freshStart)));
    box.querySelectorAll('[data-cancel-panel]').forEach(b => b.addEventListener('click', () => cbtDoCancel(testId, b.dataset.cancelPanel)));
}

async function cbtAfterResitChange(testId) {
    if (_cbtViewed.id !== testId) return;
    await cbtRefreshResitData(testId);
    const content = document.getElementById('cbt-results-content');
    if (content && _cbtResultsCache.testId === testId && _cbtResultsCache.results.length) renderCbtResultsTable(content);
    await cbtRenderResitPanel();
}

async function cbtDoGrant(testId, pupilId) {
    const result = _cbtResultsCache.results.find(r => r.pupilId === pupilId);
    const unfinished = _cbtUnfinished.find(a => a.pupilId === pupilId);
    const name = result?.pupilName || unfinished?.pupilName || await cbtPupilName(pupilId);

    const message = unfinished
        ? `${name}'s unfinished attempt will be cleared. The next time they open the test, they start fresh with a new timer.`
        : `${name}'s current score (${result ? result.score + '/' + result.total : ''}) stays on record, and is replaced when they finish the retake. They will see a Retake button on their portal, even if the closing date has passed. The timer starts fresh when they press Begin.`;
    const ok = await cbtShowConfirmDialog({
        icon: 'rotate-ccw', title: `Allow ${name} to retake?`, message,
        confirmLabel: 'Allow retake', confirmColor: '#1a56db'
    });
    if (!ok) return;
    try {
        const res = await cbtResitApi({ testId, pupilId, action: 'grant' });
        window.showToast?.(res.already ? `${name} already has a retake waiting.` : `${name} can now retake this test.`, 'success', 5000);
    } catch (e) {
        window.showToast?.(e.message || 'Could not allow the retake.', 'error', 7000);
    }
    await cbtAfterResitChange(testId);
}

async function cbtDoCancel(testId, pupilId) {
    const name = await cbtPupilName(pupilId);
    const ok = await cbtShowConfirmDialog({
        icon: 'x-circle', title: 'Cancel this retake?',
        message: `${name} will keep the score they already have, and will no longer see the Retake button.`,
        confirmLabel: 'Cancel retake', confirmColor: '#dc2626'
    });
    if (!ok) return;
    try {
        await cbtResitApi({ testId, pupilId, action: 'cancel' });
        window.showToast?.('Retake cancelled.', 'success', 4000);
    } catch (e) {
        window.showToast?.(e.message || 'Could not cancel the retake.', 'error', 7000);
    }
    await cbtAfterResitChange(testId);
}

// ═══════════════════════════════════════════════════════════════════════════
//  SEND CBT SCORES TO THE RESULTS DRAFT
// ═══════════════════════════════════════════════════════════════════════════

const CBT_COMPONENTS = [
    { key: 'assignment', label: 'Assignment', max: 10 },
    { key: 'midterm',    label: 'Mid-term',   max: 20 },
    { key: 'project',    label: 'Project',    max: 10 },
    { key: 'exam',       label: 'Exam',       max: 60 }
];

const cbtNum = v => { const n = Number(v); return isFinite(n) ? n : 0; };
const cbtRound5 = n => Math.round(n * 2) / 2;    // to the nearest half mark

function cbtDefaultComponent(type) {
    const t = String(type || '').toLowerCase();
    if (t.includes('exam')) return 'exam';
    if (t.includes('project')) return 'project';
    if (t.includes('test') || t.includes('mid')) return 'midterm';
    return 'assignment';
}

// Fresh copy of one test's results and retake permissions, used when several tests are combined.
const _cbtPartCache = new Map();
async function cbtLoadPart(tid, force) {
    if (!force && _cbtPartCache.has(tid)) return _cbtPartCache.get(tid);
    const t = _cbtTestMap.get(tid);
    if (!t) throw new Error('One of the chosen tests could not be found. Please reopen the test list and try again.');
    const label = t.title || 'a test';
    let snap;
    try { snap = await db.collection('cbt_results').where('testId', '==', tid).get(); }
    catch (e) { throw new Error(`Could not read the results of "${label}". Please try again.`); }
    const results = new Map();
    snap.docs.forEach(d => { const r = { id: d.id, ...d.data() }; results.set(r.pupilId, r); });
    const resits = new Map();
    try {
        const res = await cbtResitApi({ testId: tid, action: 'list' });
        (res.resits || []).forEach(r => resits.set(r.pupilId, r));
    } catch (e) {
        throw new Error(`Could not check retakes for "${label}": ${e.message || 'the school server did not answer.'}`);
    }
    const first = [...results.values()].find(r => cbtNum(r.total) > 0);
    const part = { testId: tid, test: t, results, resits, total: first ? cbtNum(first.total) : 0 };
    _cbtPartCache.set(tid, part);
    return part;
}

// Suggested marks for each test when several are combined: each test counts for its own marks when they fit
// inside the limit, otherwise the limit is shared out in proportion to the test sizes.
function cbtDefaultShares(totals, max) {
    const n = totals.length;
    const sum = totals.reduce((a, b) => a + b, 0);
    let shares;
    if (totals.every(t => t > 0) && sum <= max) shares = totals.slice();
    else if (totals.every(t => t > 0)) shares = totals.map(t => Math.max(0.5, cbtRound5(max * t / sum)));
    else shares = totals.map(() => Math.max(0.5, cbtRound5(max / n)));
    let diff = cbtRound5(max - shares.reduce((a, b) => a + b, 0));
    if (diff !== 0 && !(totals.every(t => t > 0) && sum <= max)) {
        let big = 0; shares.forEach((v, i) => { if (v > shares[big]) big = i; });
        shares[big] = Math.max(0.5, cbtRound5(shares[big] + diff));
    }
    return shares;
}

// Works out, pupil by pupil, what would happen. Writes nothing.
// "combine" is null for one test, or a list of { testId, share } (this test first) to add several tests together.
async function cbtBuildSendPlan({ test, testId, cls, term, subject, field, overwrite, rows, combine, missingAsZero, onlyPupilId, fresh, scale }) {
    const comp = CBT_COMPONENTS.find(c => c.key === field);
    const settings = await window.getCurrentSettings();
    const session = settings.session || '';
    const encoded = session.replace(/\//g, '-');
    const combined = !!(combine && combine.length > 1);

    const plan = { blocked: '', info: '', items: [], session, settings, comp, combined };

    if (test.session && session && test.session !== session) {
        plan.blocked = `This test belongs to ${test.session}, but the current session is ${session}. Scores can only be sent to the current session's Results.`;
        return plan;
    }
    if (!term || !subject) { plan.blocked = 'Choose the term and subject first.'; return plan; }

    // Which tests, and how many marks each one counts for
    let parts;
    if (combined) {
        const seen = new Set();
        for (const c of combine) {
            const t = _cbtTestMap.get(c.testId);
            if (!t) { plan.blocked = 'One of the chosen tests could not be found. Please reopen the test list and try again.'; return plan; }
            if (seen.has(c.testId)) { plan.blocked = 'The same test was chosen twice.'; return plan; }
            seen.add(c.testId);
            if (t.classId !== cls.id) { plan.blocked = `"${t.title || 'A test'}" was set for a different class, so it cannot be combined here.`; return plan; }
            if (t.session && session && t.session !== session) {
                plan.blocked = `"${t.title || 'A test'}" belongs to ${t.session}, but the current session is ${session}.`; return plan;
            }
            const share = Number(c.share);
            if (!isFinite(share) || share <= 0) { plan.blocked = `Enter how many marks "${t.title || 'each test'}" counts for. It must be more than 0.`; return plan; }
        }
        const sumShare = combine.reduce((a, c) => a + Number(c.share), 0);
        if (sumShare > comp.max + 1e-9) {
            plan.blocked = `These marks add up to ${cbtRound5(sumShare)}, which is more than the ${comp.label} limit of ${comp.max}. Lower one of them.`;
            return plan;
        }
        plan.info = sumShare < comp.max - 1e-9
            ? `Full marks on every test gives ${cbtRound5(sumShare)} out of ${comp.max}.`
            : '';
    }

    // Results already sent to the admin cannot be changed
    try {
        const sub = await db.collection('result_submissions').doc(`${cls.id}_${encoded}_${term}_${subject}`).get();
        if (sub.exists && ['pending', 'approved'].includes(sub.data().status)) {
            plan.blocked = `${subject} results for ${term} were already ${sub.data().status === 'approved' ? 'approved' : 'submitted for approval'}, so they cannot be changed.`;
            return plan;
        }
    } catch (e) { /* no permission or none exists: same as the Results page */ }
    try {
        const lock = await window.resultLocking?.isLocked?.(cls.id, term, subject, encoded);
        if (lock && lock.locked) { plan.blocked = `${subject} results for ${term} are locked.`; return plan; }
    } catch (e) { /* same as the Results page */ }

    // Gather each test's scores (one test: what is already on screen)
    if (combined) {
        parts = [];
        try {
            for (const c of combine) {
                const p = await cbtLoadPart(c.testId, fresh);
                if (!p.results.size) { plan.blocked = `Nobody has submitted "${p.test.title || 'a test'}" yet, so it cannot be combined.`; return plan; }
                parts.push({ ...p, share: Number(c.share) });
            }
        } catch (e) { plan.blocked = e.message || 'Could not check the other tests.'; return plan; }
    } else {
        // Same checks as when tests are combined: the retake permissions must be readable, and the final
        // check (fresh) reads the scores again instead of trusting the list that was on screen.
        try {
            const p = await cbtLoadPart(testId, fresh);
            const m = new Map();
            p.results.forEach((r, pid) => { if (!onlyPupilId || pid === onlyPupilId) m.set(pid, r); });
            parts = [{ ...p, results: m, share: comp.max }];
        } catch (e) { plan.blocked = e.message || 'Could not check the scores.'; return plan; }
    }
    if (!combined && !scale) {
        const biggest = Math.max(0, ...[...parts[0].results.values()].map(r => cbtNum(r.total)));
        if (biggest > comp.max) {
            plan.blocked = `This test is out of ${biggest}, which is more than the ${comp.label} limit of ${comp.max}, so the scores cannot be used as they are. Choose "Scale to the limit", or count it as a different part.`;
            return plan;
        }
    }
    const selectedIds = parts.map(p => p.testId);
    const titleOf = p => p.test.title || 'Test';

    const ids = [];
    parts.forEach(p => p.results.forEach((r, pid) => { if (!ids.includes(pid) && (!onlyPupilId || pid === onlyPupilId)) ids.push(pid); }));

    const working = window.cbtResultsBridge?.getWorkingScores(cls.id, term, subject) || {};
    const pupils = window.allPupils || [];

    for (const pid of ids) {
        const firstRow = parts.map(p => p.results.get(pid)).find(Boolean);
        const name = (firstRow && firstRow.pupilName) || await cbtPupilName(pid);
        const item = { pupilId: pid, name, display: '', action: 'skip', reason: '', value: 0, existing: 0, draft: null, source: null };
        plan.items.push(item);

        const pupil = pupils.find(p => p.id === pid);
        if (!pupil || (pupil.class && pupil.class.id && pupil.class.id !== cls.id)) { item.reason = 'No longer in this class'; continue; }
        if (typeof window.isSubjectApplicableToPupil === 'function' && !window.isSubjectApplicableToPupil(subject, pupil.religion)) { item.reason = 'Subject does not apply to this pupil'; continue; }

        // Every test must be ready for this pupil
        let raw = 0, problem = '';
        const shown = [], src = [];
        for (const p of parts) {
            const tag = combined ? `${titleOf(p)}: ` : '';
            const g = p.resits.get(pid);
            if (g && (g.status === 'open' || g.status === 'started')) { problem = combined ? `Retake in progress for ${titleOf(p)}, send after it` : 'Retake in progress, send after it'; break; }
            const r = p.results.get(pid);
            if (!r) {
                if (missingAsZero && p.total > 0) { shown.push(`0/${p.total}`); src.push({ testId: p.testId, testTitle: titleOf(p), resultId: '', score: 0, total: p.total, share: p.share }); continue; }
                problem = `No score for ${titleOf(p)}`; break;
            }
            if (r.pendingReview) { problem = combined ? `${titleOf(p)}: written answers not marked yet` : 'Written answers not marked yet'; break; }
            const total = cbtNum(r.total);
            if (total <= 0) { problem = combined ? `${tag}test has no marks` : 'Test has no marks'; break; }
            const useShare = (!combined && !scale) ? total : p.share;     // as it is: 16/20 stays 16
            raw += cbtNum(r.score) / total * useShare;
            shown.push(`${cbtNum(r.score)}/${total}`);
            src.push({ testId: p.testId, testTitle: titleOf(p), resultId: r.id || '', score: cbtNum(r.score), total, share: p.share });
        }
        item.display = shown.join(' + ');
        if (problem) { item.reason = problem; continue; }

        let draft = null;
        try {
            const f = await window.resultsDraft.find(pid, session, term, subject);
            item.draftId = f.id;
            draft = f.data;
        } catch (e) { /* treated as no draft */ }
        item.draft = draft;

        const fresher = draft && draft.session === session;    // a draft from an older session counts as empty
        const w = working[pid];
        const read = key => w ? cbtNum(w[key]) : (fresher ? cbtNum(key === 'exam' ? draft.examScore : draft[key]) : 0);
        item.existing = read(field);

        item.value = Math.min(comp.max, Math.max(0, cbtRound5(raw)));
        item.source = combined
            ? { testId, testIds: selectedIds, combined: true, testTitle: parts.map(titleOf).join(' + '), parts: src }
            : { testId, testTitle: test.title || '', resultId: src[0].resultId, score: src[0].score, total: src[0].total };

        // A score that an earlier send put there, from tests that are all part of this send, can be updated safely
        const oldRaw = fresher && draft.cbtSources ? draft.cbtSources[field] : null;
        const old = oldRaw && (!oldRaw.session || oldRaw.session === session) ? oldRaw : null;    // a note from an older session does not count
        const oldIds = old ? (Array.isArray(old.testIds) && old.testIds.length ? old.testIds : [old.testId]) : [];
        const fromThese = !!old && oldIds.length > 0 && oldIds.every(id => selectedIds.includes(id)) && cbtNum(old.value) === item.existing;
        if (item.existing > 0 && item.existing !== item.value && !fromThese && !overwrite) {
            item.reason = `Already has ${item.existing}`;
            continue;
        }
        item.action = 'send';
        item.reason = item.existing > 0 && item.existing !== item.value ? `Replaces ${item.existing}` : (item.existing === item.value && item.existing > 0 ? 'Already up to date' : '');
    }
    return plan;
}

async function cbtOpenSendToResults(testId, onlyPupilId) {
    const test = _cbtTestMap.get(testId);
    if (!test) { window.showToast?.('Please reopen the test list and try again.', 'error', 5000); return; }

    const cls = (window.assignedClasses || []).find(c => c.id === test.classId);
    if (!cls) {
        window.showToast?.('This test was set for a class that is not on your list, so its scores cannot go to your Results page.', 'error', 8000);
        return;
    }
    const allRows = _cbtResultsCache.testId === testId ? _cbtResultsCache.results : [];
    const rows = onlyPupilId ? allRows.filter(r => r.pupilId === onlyPupilId) : allRows;
    if (!rows.length) { window.showToast?.('There are no submitted scores to send.', 'info', 4000); return; }

    const settings = await window.getCurrentSettings();
    const terms = ['First Term', 'Second Term', 'Third Term'];
    const subjects = cls.subjects || [];
    const matchSubject = subjects.find(s => String(s).toLowerCase() === String(test.subject || '').toLowerCase()) || '';
    _cbtPartCache.clear();
    const others = [..._cbtTestMap.values()]
        .filter(t => t.id !== testId && t.classId === test.classId && (!t.session || !test.session || t.session === test.session))
        .sort((a, b) => (String(b.subject) === String(test.subject)) - (String(a.subject) === String(test.subject)));

    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,0.7);display:flex;align-items:center;justify-content:center;padding:16px;backdrop-filter:blur(3px);';
    const sel = 'padding:8px 10px;border-radius:8px;border:1.5px solid #e2e8f0;font-size:13px;width:100%;background:#fff;color:#0f172a;';
    const lab = 'font-size:11.5px;font-weight:700;color:#475569;display:block;margin-bottom:4px;';
    overlay.innerHTML = `
      <div style="background:#fff;border-radius:18px;max-width:760px;width:100%;max-height:92vh;overflow:auto;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,.25);font-family:'DM Sans',sans-serif;">
        <h3 style="font-family:'Plus Jakarta Sans',sans-serif;font-size:1.1rem;font-weight:800;color:#0f172a;margin:0 0 4px;">Send scores to Results</h3>
        <p style="font-size:12.5px;color:#64748b;margin:0 0 16px;line-height:1.5;">
          ${escHtml(test.title || 'Test')} for ${escHtml(cls.name)}. Scores are saved in your Results draft exactly as the pupils scored them, unless you choose to scale them. Nothing is submitted to the admin until you do that yourself.</p>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:12px;">
          <div><label style="${lab}">Count it as</label>
            <select id="cbt-send-field" style="${sel}">
              ${CBT_COMPONENTS.map(c => `<option value="${c.key}">${c.label} (out of ${c.max})</option>`).join('')}</select></div>
          <div><label style="${lab}">Subject</label>
            <select id="cbt-send-subject" style="${sel}">
              ${matchSubject ? '' : '<option value="">Choose subject</option>'}
              ${subjects.map(s => `<option value="${escHtml(s)}" ${s === matchSubject ? 'selected' : ''}>${escHtml(s)}</option>`).join('')}</select></div>
          <div><label style="${lab}">Term</label>
            <select id="cbt-send-term" style="${sel}">
              ${terms.map(t => `<option value="${t}" ${t === (test.term || settings.term) ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        </div>
        <div id="cbt-scale-row" style="margin-bottom:12px;">
          <label style="${lab}">How to count the score</label>
          <select id="cbt-send-scale" style="${sel}">
            <option value="asis">Use the score as it is (16 out of 20 becomes 16)</option>
            <option value="scale">Scale to the limit of the part (16 out of 20 becomes 48 out of 60)</option>
          </select></div>
        ${others.length ? `
        <div style="border:1.5px solid #e2e8f0;border-radius:12px;padding:12px 14px;margin-bottom:12px;">
          <div style="font-size:12.5px;font-weight:700;color:#0f172a;margin-bottom:2px;">Combine with other tests (optional)</div>
          <div style="font-size:12px;color:#64748b;margin-bottom:8px;line-height:1.5;">Tick another test to add its marks to this one, for example an objective paper plus a theory paper that together make one Exam score.</div>
          <div id="cbt-combine-list" style="display:grid;gap:4px;max-height:130px;overflow:auto;">
            ${others.map(t => `<label style="display:flex;gap:8px;align-items:center;font-size:12.5px;color:#334155;cursor:pointer;">
              <input type="checkbox" class="cbt-combine-cb" value="${escHtml(t.id)}">
              <span>${escHtml(t.title || 'Test')} <span style="color:#94a3b8;">(${escHtml(t.subject || 'No subject')})</span></span></label>`).join('')}
          </div>
          <div id="cbt-shares" style="margin-top:10px;"></div>
          <label id="cbt-zero-row" style="display:none;gap:8px;align-items:flex-start;font-size:12.5px;color:#475569;margin-top:8px;cursor:pointer;">
            <input type="checkbox" id="cbt-send-zero" style="margin-top:2px;">
            <span>If a pupil did not take one of these tests, count it as 0 (otherwise that pupil is skipped)</span></label>
        </div>` : ''}
        <label style="display:flex;gap:8px;align-items:flex-start;font-size:12.5px;color:#475569;margin-bottom:14px;cursor:pointer;">
          <input type="checkbox" id="cbt-send-overwrite" style="margin-top:2px;">
          <span>Replace scores that are already entered for pupils (typed by you, or from another test)</span></label>
        <div id="cbt-send-preview" style="min-height:60px;"></div>
        <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:18px;flex-wrap:wrap;">
          <button id="cbt-send-cancel" style="padding:10px 20px;border-radius:9999px;border:1.5px solid #e2e8f0;background:#fff;color:#475569;font-size:14px;font-weight:600;cursor:pointer;">Cancel</button>
          <button id="cbt-send-ok" disabled style="padding:10px 20px;border-radius:9999px;border:none;background:#1a56db;color:#fff;font-size:14px;font-weight:700;cursor:pointer;opacity:.5;">Send</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#cbt-send-field').value = cbtDefaultComponent(test.type);

    const $ = id => overlay.querySelector(id);
    const chosen = new Set();            // other tests ticked for combining
    const shares = {};                   // testId -> marks it counts for
    const read = () => ({
        field: $('#cbt-send-field').value, subject: $('#cbt-send-subject').value,
        term: $('#cbt-send-term').value, overwrite: $('#cbt-send-overwrite').checked,
        combine: chosen.size ? [testId, ...chosen].map(id => ({ testId: id, share: shares[id] })) : null,
        missingAsZero: !!(overlay.querySelector('#cbt-send-zero') && overlay.querySelector('#cbt-send-zero').checked),
        onlyPupilId: onlyPupilId || '',
        scale: !!(overlay.querySelector('#cbt-send-scale') && overlay.querySelector('#cbt-send-scale').value === 'scale')
    });
    let current = null, busy = false, token = 0, shareToken = 0;

    // Shows the "counts for" boxes, with suggested marks
    async function resetShares() {
        const mine = ++shareToken;
        const box = overlay.querySelector('#cbt-shares');
        if (!box) return;
        const zero = overlay.querySelector('#cbt-zero-row');
        const scaleRow = overlay.querySelector('#cbt-scale-row');
        if (scaleRow) scaleRow.style.display = chosen.size ? 'none' : '';
        if (!chosen.size) { box.innerHTML = ''; if (zero) zero.style.display = 'none'; return; }
        const max = CBT_COMPONENTS.find(c => c.key === $('#cbt-send-field').value).max;
        const idList = [testId, ...chosen];
        const totals = [];
        for (const id of idList) {
            if (id === testId) totals.push(cbtNum((allRows.find(r => cbtNum(r.total) > 0) || {}).total));
            else totals.push((await cbtLoadPart(id)).total);
        }
        if (mine !== shareToken) return;       // another tick or change came in while the totals were loading
        const sug = cbtDefaultShares(totals, max);
        idList.forEach((id, i) => { shares[id] = sug[i]; });
        if (zero) zero.style.display = 'flex';
        box.innerHTML = `<div style="font-size:12px;font-weight:700;color:#475569;margin-bottom:4px;">Marks each test counts for (the total cannot go above ${max})</div>` +
            idList.map(id => {
                const t = _cbtTestMap.get(id);
                return `<div style="display:flex;align-items:center;gap:8px;font-size:12.5px;margin-bottom:4px;">
                  <span style="flex:1;min-width:0;">${escHtml((t && t.title) || 'Test')}</span>
                  <input type="number" class="cbt-share-in" data-id="${escHtml(id)}" min="0.5" step="0.5" value="${sug[idList.indexOf(id)]}"
                    style="width:80px;padding:6px 8px;border-radius:8px;border:1.5px solid #e2e8f0;font-size:13px;"></div>`;
            }).join('');
        box.querySelectorAll('.cbt-share-in').forEach(inp => inp.addEventListener('input', () => {
            shares[inp.dataset.id] = inp.value === '' ? NaN : Number(inp.value);
            refresh();
        }));
    }

    async function refresh() {
        const my = ++token;
        const v = read();
        const okBtn = $('#cbt-send-ok');
        okBtn.disabled = true; okBtn.style.opacity = '.5';
        $('#cbt-send-preview').innerHTML = '<div style="color:#94a3b8;font-size:13px;">Checking…</div>';
        let plan;
        try { plan = await cbtBuildSendPlan({ test, testId, cls, ...v, rows }); }
        catch (e) { plan = { blocked: e.message || 'Could not check the scores.', items: [] }; }
        if (my !== token) return;          // a newer choice replaced this one
        current = plan;
        const toSend = plan.items.filter(i => i.action === 'send');
        if (plan.blocked) {
            $('#cbt-send-preview').innerHTML = `<div style="padding:12px 14px;border-radius:10px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-size:13px;">${escHtml(plan.blocked)}</div>`;
            return;
        }
        const missing = Math.max(0, (window.allPupils || []).filter(p => p.class && p.class.id === cls.id).length - plan.items.length);
        $('#cbt-send-preview').innerHTML = `
          <div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:12.5px;">
            <thead><tr style="text-align:left;color:#64748b;">
              <th style="padding:6px 8px;">Pupil</th><th style="padding:6px 8px;">CBT score${plan.combined ? 's' : ''}</th>
              <th style="padding:6px 8px;">Becomes (/${plan.comp.max})</th><th style="padding:6px 8px;">Note</th></tr></thead>
            <tbody>${plan.items.map(i => `
              <tr style="border-top:1px solid #f1f5f9;${i.action === 'skip' ? 'opacity:.55;' : ''}">
                <td style="padding:7px 8px;font-weight:600;">${escHtml(i.name)}</td>
                <td style="padding:7px 8px;">${escHtml(i.display || '')}</td>
                <td style="padding:7px 8px;font-weight:700;">${i.action === 'send' ? escHtml(String(i.value)) : 'Not sent'}</td>
                <td style="padding:7px 8px;color:#64748b;">${escHtml(i.reason)}</td></tr>`).join('')}
            </tbody></table></div>
          ${plan.info ? `<p style="font-size:12px;color:#475569;margin:10px 0 0;">${escHtml(plan.info)}</p>` : ''}
          ${missing > 0 && !onlyPupilId ? `<p style="font-size:12px;color:#b45309;margin:10px 0 0;">${missing} pupil(s) in this class have no result for ${plan.combined ? 'any of these tests' : 'this test'}, so nothing is sent for them.</p>` : ''}`;
        okBtn.textContent = toSend.length ? `Send ${toSend.length} score${toSend.length === 1 ? '' : 's'}` : 'Nothing to send';
        okBtn.disabled = !toSend.length; okBtn.style.opacity = toSend.length ? '1' : '.5';
    }

    ['#cbt-send-subject', '#cbt-send-term', '#cbt-send-overwrite', '#cbt-send-scale']
        .forEach(id => $(id).addEventListener('change', refresh));
    $('#cbt-send-field').addEventListener('change', async () => {
        if (chosen.size) { try { await resetShares(); } catch (e) { window.showToast?.(e.message, 'error', 6000); } }
        refresh();
    });
    overlay.querySelectorAll('.cbt-combine-cb').forEach(cb => cb.addEventListener('change', async () => {
        cb.disabled = true;
        if (cb.checked) chosen.add(cb.value); else chosen.delete(cb.value);
        try { await resetShares(); }
        catch (e) {
            chosen.delete(cb.value); cb.checked = false;
            window.showToast?.(e.message || 'Could not load that test.', 'error', 7000);
            try { await resetShares(); } catch (e2) { /* nothing more to do */ }
        }
        cb.disabled = false;
        refresh();
    }));
    const zeroBox = overlay.querySelector('#cbt-send-zero');
    if (zeroBox) zeroBox.addEventListener('change', refresh);
    const close = () => { if (!busy) overlay.remove(); };
    $('#cbt-send-cancel').addEventListener('click', close);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });

    $('#cbt-send-ok').addEventListener('click', async () => {
        if (busy) return;
        busy = true;
        const okBtn = $('#cbt-send-ok');
        okBtn.disabled = true; okBtn.textContent = 'Sending…';
        try {
            // Check again right now, in case something changed while this window was open
            const v = read();
            const plan = await cbtBuildSendPlan({ test, testId, cls, ...v, rows, fresh: true });
            if (plan.blocked) throw new Error(plan.blocked);
            const items = plan.items.filter(i => i.action === 'send');
            if (!items.length) throw new Error('There is nothing to send now.');
            await cbtWriteScoresToDraft({ test, testId, cls, plan, items, ...v });
            const label = plan.comp.label;
            window.showToast?.(`${items.length} score${items.length === 1 ? '' : 's'} saved as ${label} in your ${v.subject} draft (${v.term}). Open Enter Results to review them.`, 'success', 9000);
            busy = false; overlay.remove();
        } catch (e) {
            console.error('Send to results failed:', e);
            window.showToast?.(e.message || 'Could not send the scores.', 'error', 8000);
            busy = false; okBtn.disabled = false; okBtn.textContent = 'Try again';
        }
    });

    refresh();
}

async function cbtWriteScoresToDraft({ test, testId, cls, plan, items, field, term, subject }) {
    const { session, settings } = plan;
    const user = firebase.auth().currentUser;
    const now = new Date();
    const values = {}, full = {};

    for (let i = 0; i < items.length; i += 400) {
        const batch = db.batch();
        items.slice(i, i + 400).forEach(it => {
            const fresh = it.draft && it.draft.session === session;
            const base = fresh ? it.draft : {};
            const parts = {
                assignment: cbtNum(base.assignment), midterm: cbtNum(base.midterm),
                project: cbtNum(base.project), exam: cbtNum(base.examScore)
            };
            parts[field] = it.value;
            values[it.pupilId] = it.value;
            full[it.pupilId] = { ...parts };

            const pupil = (window.allPupils || []).find(p => p.id === it.pupilId);
            batch.set(db.collection('results_draft').doc(it.draftId || window.resultsDraft.newId(it.pupilId, session, term, subject)), {
                pupilId: it.pupilId, pupilName: pupil?.name || it.name || 'Unknown',
                classId: cls.id, className: cls.name, term, subject, session,
                sessionStartYear: settings.currentSession?.startYear,
                sessionEndYear: settings.currentSession?.endYear,
                sessionTerm: `${session}_${term}`,
                assignment: parts.assignment, midterm: parts.midterm, project: parts.project,
                caScore: parts.assignment + parts.midterm + parts.project,
                examScore: parts.exam,
                teacherId: user.uid, status: 'draft',
                updatedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedBy: user.uid,
                // A note of where this score came from, so sending the same test again can update it safely
                cbtSources: {
                    [field]: { ...it.source, value: it.value, sentAt: now, session }
                }
            }, { merge: true });
        });
        await batch.commit();
    }

    // Keep the Results page's own working copy in step, so a stale typed value cannot overwrite these later
    window.cbtResultsBridge?.applyScores(cls.id, term, subject, field, values, full);
}

// ── Utility ────────────────────────────────────────────────────────────────
function escHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g,'&amp;')
        .replace(/</g,'&lt;')
        .replace(/>/g,'&gt;')
        .replace(/"/g,'&quot;');
}

function toDatetimeLocalString(date) {
    const pad = n => String(n).padStart(2,'0');
    return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// ── Expose ─────────────────────────────────────────────────────────────────
window.loadCbtSection      = loadCbtSection;
window.showCbtCreateForm   = showCbtCreateForm;
window.addCbtQuestion      = addCbtQuestion;
window.cbtUploadImage      = cbtUploadImage;
window.cbtShowPreview      = cbtShowPreview;
window.removeCbtQuestion   = removeCbtQuestion;
window.saveCbtTest         = saveCbtTest;
window.editCbtTest         = editCbtTest;
window.deleteCbtTest       = deleteCbtTest;
window.togglePublish       = togglePublish;
window.viewCbtResults      = viewCbtResults;
window.viewPupilAttempt    = viewPupilAttempt;

console.log('✓ CBT Teacher module v1.7.0 loaded (retakes and send-to-results)');
