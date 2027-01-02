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
// ── Read saving ───────────────────────────────────────────────────────────
// Every document downloaded from Firestore is a billed read. What was just downloaded is kept in
// memory for a short time, so moving between CBT screens does not download it again.
// A page reload, or the Refresh button, always fetches new data.
const CBT_TTL = { tests: 5 * 60000, counts: 60000, results: 2 * 60000, live: 60000, review: 3 * 60000 };
const _cbtStore = new Map();

function cbtCached(key, ttl, load) {
    const full = (window.currentUser?.uid || '') + '|' + key;
    const hit = _cbtStore.get(full);
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    const value = load();
    _cbtStore.set(full, { at: Date.now(), value });
    value.catch(() => _cbtStore.delete(full));       // never remember a failure
    return value;
}
function cbtForget(prefix) {
    const start = (window.currentUser?.uid || '') + '|' + prefix;
    [..._cbtStore.keys()].forEach(k => { if (k.startsWith(start)) _cbtStore.delete(k); });
}

// Asks Firestore "how many?" without downloading the documents: one read per 1,000 counted.
async function cbtCount(collection, filters) {
    const fieldFilter = ([field, value]) => ({ fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } });
    try {
        const project = firebase.app().options.projectId;
        const token = await firebase.auth().currentUser.getIdToken();
        const res = await fetch(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents:runAggregationQuery`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ structuredAggregationQuery: {
                structuredQuery: {
                    from: [{ collectionId: collection }],
                    where: filters.length === 1 ? fieldFilter(filters[0]) : { compositeFilter: { op: 'AND', filters: filters.map(fieldFilter) } }
                },
                aggregations: [{ alias: 'n', count: {} }]
            } })
        });
        if (!res.ok) throw new Error('Count failed: ' + res.status);
        const n = Number((await res.json())[0]?.result?.aggregateFields?.n?.integerValue);
        if (!Number.isFinite(n)) throw new Error('Count missing');
        return n;
    } catch (e) {
        console.warn('Counting by download instead:', e.message);
        let q = db.collection(collection);
        filters.forEach(([field, value]) => { q = q.where(field, '==', value); });
        return (await q.get()).size;
    }
}

function cbtRefreshList() { cbtForget('tests'); cbtForget('count:'); loadCbtSection(); }
function cbtRefreshResults() {
    cbtForget('results:' + _cbtViewed.id); cbtForget('live:' + _cbtViewed.id); cbtForget('review:');
    viewCbtResults(_cbtViewed.id, _cbtViewed.title);
}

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
            <button type="button" class="res-back" data-on-click="cbtRefreshList"><i data-lucide="refresh-cw"></i> Refresh</button>
            <button class="btn tp-btn-primary" data-on-click="showCbtCreateForm">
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
                ${btn('edit', 'pencil', 'Edit')}${btn('results', 'bar-chart-2', 'Results')}${btn('publish', 'eye-off', 'Unpublish')}${btn('delete', 'trash-2', 'Delete')}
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

// The results page. Uses the same classes and labels as renderCbtResultsTable and
// cbtReviewQuestion, so only the values change when the data arrives.
function cbtResultsSkeleton(testId) {
    const sk = w => TeacherKit.sk(w);
    const n = Math.min(_cbtTestMap.get(testId)?.attemptCount || 5, 15);
    const cols = ['Pupil', 'Score', 'Percentage', 'Grade', 'Flagged', 'Tab Switches', 'Submitted', 'Retake', 'To Results'];
    const rows = Array.from({ length: n }, (_, i) => `
        <tr>
            <td data-label="Pupil">${sk([8.5, 9, 7, 6][i % 4])}</td>
            <td data-label="Score"><span class="cbt-score-link res-open">${sk(2.6)} <span>Review</span></span></td>
            <td data-label="Percentage">${sk(2.2)}</td>
            <td data-label="Grade">${sk(1.3)}</td>
            <td data-label="Flagged">${sk(.6)}</td>
            <td data-label="Tab Switches">${sk(.6)}</td>
            <td data-label="Submitted">${sk(5.8)}</td>
            <td data-label="Retake"><button type="button" class="cbt-mgr-btn" tabindex="-1" disabled>Allow retake</button></td>
            <td data-label="To Results"><button type="button" class="cbt-mgr-btn" tabindex="-1" disabled>Send</button></td>
        </tr>`).join('');
    return `
        <div class="tp-loading" aria-busy="true" aria-label="Loading results">
            <dl class="res-stats">${['Submitted', 'Average', 'Highest', 'Lowest', 'To mark', 'With flags']
                .map((label, i) => `<div><dt>${label}</dt><dd>${sk(i && i < 4 ? 2 : .8)}</dd></div>`).join('')}</dl>
            <div class="res-tools">
                <button type="button" class="res-primary" tabindex="-1" disabled>Send scores to Results</button>
                <label>Sort by <select tabindex="-1" disabled><option>Latest first</option></select></label>
            </div>
            <div class="table-container">
                <table class="responsive-table">
                    <thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
        </div>`;
}

// The attempt review: the same question cards, while the answers are fetched
function cbtAttemptSkeleton(testId) {
    const sk = w => TeacherKit.sk(w);
    const n = Math.min(_cbtTestMap.get(testId)?.qCount || 3, 4);
    const card = i => `
        <article class="rvw-q">
            <header><span>Question ${i + 1}</span><i class="rvw-tag is-skip">${sk(3.5)}</i></header>
            <p class="rvw-text">${sk([14, 17, 12, 15][i % 4])}</p>
            <ul class="rvw-opts">${['A', 'B', 'C', 'D'].map((l, k) => `<li><b>${l}</b><span>${sk([4, 6, 5, 3][k])}</span></li>`).join('')}</ul>
        </article>`;
    return `<div class="tp-loading" aria-busy="true" aria-label="Loading attempt">${Array.from({ length: n }, (_, i) => card(i)).join('')}</div>`;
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

    // The question total is saved on the test itself; tests saved before this change are counted once
    const [qCount, attemptCount] = await Promise.all([
        typeof t.questionCount === 'number' ? t.questionCount
            : cbtCached('count:q:' + tid, CBT_TTL.tests, () => cbtCount('cbt_questions', [['testId', tid]])),
        cbtCached('count:a:' + tid, CBT_TTL.counts, () => cbtCount('cbt_attempts', [['testId', tid], ['status', 'completed']]))
    ]);
    const mapped = _cbtTestMap.get(tid);
    if (mapped) { mapped.qCount = qCount; mapped.attemptCount = attemptCount; }   // sizes the skeletons later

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
                <span class="cbt-mgr-status-pill is-${status}">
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
            <button class="cbt-mgr-btn cbt-mgr-btn--publish" data-tid="${tid}" data-action="publish">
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
            cbtCached('tests', CBT_TTL.tests, () => db.collection('cbt_tests').where('teacherId', '==', window.currentUser.uid).get()
                .then(sn => sn.docs.map(doc => ({ id: doc.id, data: doc.data() })))),
            window.getCurrentSettings()
        ]);

        if (!snap.length) {
            listEl.innerHTML = TeacherKit.empty({ art: 'notes', title: 'No tests yet', desc: 'Set your first online test for your class.',
                action: { label: 'Create New Test', act: 'showCbtCreateForm' } });
            return;
        }

        const curSession = cbtSessionName(settings.session);
        const curTerm    = settings.term;

        // Newest first inside every group
        const items = [...snap]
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
        if (listEl) listEl.innerHTML = TeacherKit.empty({ art: 'alert', tone: 'error', title: 'Could not load tests', desc: 'Check your connection and try again.', action: { label: 'Try again', act: 'loadCbtSection' } });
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
        overlay.className = 'dlg';

        const box = document.createElement('div');
        box.className = 'dlg__box' + (confirmColor === '#dc2626' ? ' is-danger' : '');

        box.innerHTML = `
            <div class="dlg__icon">
                <i data-lucide="${icon}"></i>
            </div>
            <h3>${escHtml(title)}</h3>
            <p>
                ${escHtml(message)}
            </p>
            <div>
                <button id="cbt-confirm-cancel">
                    ${escHtml(cancelLabel)}
                </button>
                <button id="cbt-confirm-ok" class="dlg__ok">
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
            <button type="button" class="cb-btn cb-btn--ghost" data-on-click="loadCbtSection"><i data-lucide="arrow-left"></i> Back</button>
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
                    <div class="cb-dt"><input type="datetime-local" id="cbt-schedule" value="${scheduleValue}"><span class="cb-dt__hint" aria-hidden="true">Open straight away</span><i data-lucide="calendar" aria-hidden="true"></i></div></div>
                <div class="cb-field"><label for="cbt-expiry">Closes (optional)</label>
                    <div class="cb-dt"><input type="datetime-local" id="cbt-expiry" value="${expiryValue}"><span class="cb-dt__hint" aria-hidden="true">No closing date</span><i data-lucide="calendar" aria-hidden="true"></i></div></div>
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
                <button type="button" class="cb-btn cb-btn--soft" data-on-click="addCbtPassage"><i data-lucide="plus"></i> Add material</button>
            </div>
            <div id="cbt-passages-container" class="cb-list"></div>
        </div>

        <div class="cb-questions-head">
            <h4>Questions</h4>
            <button type="button" class="cb-btn cb-btn--ghost" data-on-click="cbtClearAllQuestions" id="cbt-clear-q-btn" style="display:none;">Clear all</button>
        </div>
        ${sectionHtml('a', 'cbt-questions-container', '<span class="cb-only-theory">Section A: </span>Objective questions', 'Multiple choice. Tap a letter to mark the correct answer.', 'Add question')}
        ${sectionHtml('b', 'cbt-theory-container', 'Section B: Theory questions', 'Written answers. Adding one splits the test into Section A and Section B.', 'Add theory question')}
        <p id="cbt-no-q-msg" hidden></p>

        <footer class="cb-actions">
            <span class="cb-summary" id="cb-summary"></span>
            <button type="button" class="cb-btn cb-btn--ghost" data-on-click="loadCbtSection">Cancel</button>
            <button type="button" class="cb-btn cb-btn--outline" data-on-click="saveCbtTest" data-args='[false]'><i data-lucide="save"></i> Save draft</button>
            <button type="button" class="cb-btn cb-btn--primary" data-on-click="saveCbtTest" data-args='[true]'><i data-lucide="send"></i> Save and publish</button>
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
    const look = (field, value) => cbtCached(`reuse:${field}:${value}:${term}`, CBT_TTL.tests,
        () => db.collection('cbt_tests').where(field, '==', value).where('term', '==', term).get());
    const queries = [look('classId', classId)];
    if (className) queries.push(look('className', className));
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
        // Teacher records are private, so the name comes from the class that teacher is in charge of.
        try { const s = await cbtCached('teacherClass:' + id, CBT_TTL.tests, () => db.collection('classes').where('teacherId', '==', id).limit(1).get()); names[id] = (!s.empty && s.docs[0].data().teacherName) || ''; }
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

    box.style.display = 'none';
    box.innerHTML = '';
    let list;
    try { list = await cbtFindReusableTests({ classId, className, subject, term }); }
    catch (e) { console.warn('Could not look for earlier tests:', e); return; }
    if (my !== _cbtReuseToken || !list.length) return;      // stays hidden unless there is an earlier test
    box.style.display = 'block';

    const head = `<h4 class="cb-card__title">Reuse questions from an earlier session</h4>`;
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
        ${groups.slice(1).map(g => `<details style="margin-top:8px;"><summary class="fold">${escHtml(g.key)} (${g.items.length}) <i data-lucide="chevron-down" aria-hidden="true"></i></summary>${g.items.map(row).join('')}</details>`).join('')}`;
    if (typeof lucide !== 'undefined') lucide.createIcons();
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

// Example title and example content for each kind of material
const CBT_PASSAGE_EXAMPLES = {
    text:     ['e.g. A Visit to the Market', 'Type or paste the story here, e.g. Early on Saturday, Amina went to the market with her mother…'],
    cloze:    ['e.g. Fill in the missing words', 'e.g. Every morning Tunde (1) ____ up early and (2) ____ his teeth.'],
    poem:     ['e.g. The Rain', 'Type one line of the poem on each row'],
    dialogue: ['e.g. At the Library', 'e.g.\nLibrarian: How may I help you?\nBola: I need a book about animals.'],
    table:    ['e.g. Fruits sold in one week', 'e.g.\nDay | Mangoes | Oranges\nMonday | 12 | 20\nTuesday | 18 | 15'],
    image:    ['e.g. Parts of a plant', 'e.g. Study the diagram and answer questions 1 to 3.']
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
            <button type="button" class="cb-icon" title="Remove material" aria-label="Remove material" data-on-click="removeCbtPassage" data-args="${actArgs(id)}"><i data-lucide="trash-2"></i></button>
        </div>
        <div class="cb-grid">
            <div class="cb-field"><label>Kind</label>
                <select class="cbt-p-type" data-on-change="cbtPassageTypeChanged" data-args='["$this"]'>${cbtOptsHtml(CBT_PASSAGE_TYPES, type)}</select></div>
            <div class="cb-field"><label>Title</label>
                <input type="text" class="cbt-p-title" placeholder="${escHtml(CBT_PASSAGE_EXAMPLES[type]?.[0] || '')}" value="${escHtml(existing?.title || '')}"></div>
            <div class="cb-field cb-wide cbt-p-imgrow" style="${type === 'image' ? '' : 'display:none;'}">
                <label class="cb-drop">
                    <input type="file" accept="image/jpeg,image/png,image/webp" data-on-change="cbtUploadImage" data-args='["$this"]'>
                    <img alt="Selected picture" hidden>
                    <span class="cb-drop__text"><i data-lucide="image-up"></i><strong>Upload picture</strong><em>Tap to choose, or drop it here</em></span>
                </label>
                <details class="cb-link"><summary class="fold">Use a web link instead <i data-lucide="chevron-down" aria-hidden="true"></i></summary>
                    <input type="url" class="cbt-p-img" placeholder="https://…" value="${escHtml(existing?.imageUrl || '')}" data-on-input="cbtPreviewFrom"></details>
            </div>
            <div class="cb-field cb-wide"><label class="cbt-p-textlabel">${type === 'image' ? 'Caption or note (optional)' : 'Text'}</label>
                <textarea class="cbt-p-text" rows="${type === 'image' ? 2 : 6}" placeholder="${escHtml(CBT_PASSAGE_EXAMPLES[type]?.[1] || '')}">${escHtml(existing?.text || '')}</textarea>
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
    block.querySelector('.cbt-p-title').placeholder = CBT_PASSAGE_EXAMPLES[type]?.[0] || '';
    block.querySelector('.cbt-p-text').placeholder = CBT_PASSAGE_EXAMPLES[type]?.[1] || '';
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
             <select id="cbt-q${n}-type" data-on-change="cbtSwitchQType" data-args="${actArgs(n)}">${cbtOptsHtml(CBT_QUESTION_TYPES.filter(t => t[0] !== 'mcq'), qType)}</select></div>`;

    div.innerHTML = `
        <div class="cb-item__head">
            <button type="button" class="cb-toggle" data-cb="toggle" aria-label="Open or close this question"><i data-lucide="chevron-down"></i></button>
            <span class="cbt-question-builder__num cb-item__num">Question ${n}</span>
            <span class="cb-preview"></span><span class="cb-spacer"></span>
            <span class="cb-done">Complete</span>
            <button type="button" class="cb-icon" data-on-click="removeCbtQuestion" data-args="${actArgs(n)}" title="Remove question" aria-label="Remove question"><i data-lucide="trash-2"></i></button>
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
                    <textarea id="cbt-q${n}-gap" rows="3" data-on-input="cbtUpdateGapCount" data-args="${actArgs(n)}" placeholder="The [[cat]] sat on the [[mat|rug]].">${escHtml(m.gapSource || '')}</textarea>
                    <span class="cb-hint" id="cbt-q${n}-gapcount"></span>
                    <label for="cbt-q${n}-bank">Word bank (optional, separate with commas)</label>
                    <input type="text" id="cbt-q${n}-bank" placeholder="cat, mat, dog, rug" value="${escHtml(m.wordBank || '')}"></div>

                <div class="cbt-qpanel cb-wide" data-for="parts">
                    <div id="cbt-q${n}-parts"></div>
                    <button type="button" class="cb-btn cb-btn--soft" data-on-click="cbtAddPart" data-args="${actArgs(n)}"><i data-lucide="plus"></i> Add part</button></div>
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

function cbtSyncDates() {
    document.querySelectorAll('#cbt-builder .cb-dt').forEach(box => box.classList.toggle('has-value', !!box.querySelector('input').value));
}

function cbtUpdateProgress() {
    cbtSyncDates();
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
    root.querySelectorAll('.cb-dt input').forEach(input => input.addEventListener('click', () => {
        try { input.showPicker(); } catch (e) { /* the phone opens its own picker */ }
    }));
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
        <button type="button" class="cbt-part-del" title="Remove part" data-on-click="cbtRemovePart" data-args="${actArgs(n)}"><i data-lucide="x" aria-hidden="true"></i></button>`;
    host.appendChild(row);
    cbtRelabelParts(n);
    if (!silent) cbtScheduleAutosave();
    if (typeof lucide !== 'undefined') lucide.createIcons();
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
        questionCount: questions.length,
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
        // A brand new test has no saved questions to look for
        const existingQIds = !cbtEditingTestId ? [] : (await db.collection('cbt_questions')
            .where('testId', '==', testDocId)
            .get()).docs.map(d => d.id);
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
        cbtForget('tests'); cbtForget('count:q:' + testDocId); cbtForget('reuse:');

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
        const list = await cbtCached('tests', CBT_TTL.tests, async () => []);
        const item = list.find(x => x.id === testId);
        if (item) item.data.published = !currentlyPublished; else cbtForget('tests');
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
    overlay.className = 'dlg';

    const box = document.createElement('div');
    box.className = 'dlg__box is-danger';

    box.innerHTML = `
        <div class="dlg__icon">
            <i data-lucide="trash-2"></i>
        </div>
        <h3>Delete Test?</h3>
        <p>
            You are about to permanently delete:
        </p>
        <p>
            ${escHtml(title)}
        </p>
        <p>
            This will delete all questions, all pupil scores, and all submission records.
            This <strong>cannot be undone</strong>.
        </p>
        <div>
            <button id="cbt-del-cancel">
                Cancel
            </button>
            <button id="cbt-del-confirm" class="dlg__ok">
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
        cbtForget('tests');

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
        <div class="res-head">
            <button type="button" data-on-click="loadCbtSection" class="res-back res-head__back">
                <i data-lucide="arrow-left"></i> Back
            </button>
            <div class="res-head__title">
                <h3>${escHtml(testTitle)}</h3>
                <p>Open a pupil to read and mark their answers.</p>
            </div>
            <button type="button" class="res-back res-head__refresh" data-on-click="cbtRefreshResults"><i data-lucide="refresh-cw"></i> Refresh</button>
        </div>
        <div id="cbt-results-content">${cbtResultsSkeleton(testId)}</div>
        <div id="cbt-resit-panel"></div>
    `;
    if (typeof lucide !== 'undefined') lucide.createIcons();
    {
        const skTable = container.querySelector('#cbt-results-content .table-container');
        if (skTable) TeacherKit.paginate([...skTable.querySelectorAll('tbody tr')], { key: 'cbt-results', pageSize: 15, into: skTable, label: 'submissions' });
    }

    _cbtViewed = { id: testId, title: testTitle };

    try {
        const results = await cbtCached('results:' + testId, CBT_TTL.results, async () => {
            const sn = await db.collection('cbt_results').where('testId', '==', testId).orderBy('submittedAt', 'desc').get();
            const list = sn.docs.map(d => ({ id: d.id, ...d.data() }));
            // Names come from the class list the portal already has; only unknown pupils are looked up
            await Promise.all(list.map(async r => { r.pupilName = await cbtPupilName(r.pupilId); }));
            return list;
        });

        // Retake permissions and unfinished attempts. A problem here never stops the results from showing.
        await cbtRefreshResitData(testId);

        const content = document.getElementById('cbt-results-content');

        if (!results.length) {
            _cbtResultsCache = { testId, results: [], sortBy: 'latest' };
            content.innerHTML = TeacherKit.empty({ art: 'inbox', title: 'No submissions yet', desc: 'Scores appear here as pupils hand in this test.' });
            if (typeof lucide !== 'undefined') lucide.createIcons();
            await cbtRenderResitPanel();
            return;
        }

        results.forEach(r => _cbtResultMap.set(r.id, r));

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
            ? `<button class="cbt-mgr-btn" data-action="view-flags" data-result-id="${r.id}">
                   <i data-lucide="flag" aria-hidden="true"></i> ${flaggedCount}
               </button>`
            : `<span>0</span>`;

        tableRows += `
            <tr>
                <td data-label="Pupil">${escHtml(r.pupilName)}</td>
                <td data-label="Score">
                    <button class="cbt-score-link res-open" data-action="view-attempt" data-result-id="${r.id}">
                        ${r.score}/${r.total} <span>Review</span>
                    </button>
                    ${r.pendingReview ? '<span class="res-wait">Needs marking</span>' : ''}
                </td>
                <td data-label="Percentage" class="${r.percentage >= 50 ? 'res-pass' : 'res-fail'}">${r.percentage}%</td>
                <td data-label="Grade" class="grade-${r.grade}">${r.grade}</td>
                <td data-label="Flagged">${flaggedCell}</td>
                <td data-label="Tab Switches">${r.tabSwitches || 0}</td>
                <td data-label="Submitted">${submittedDate}</td>
                <td data-label="Retake">${cbtRetakeCellHtml(r)}</td>
                <td data-label="To Results">
                    <button class="cbt-mgr-btn" data-action="send-one" data-pupil-id="${escHtml(r.pupilId)}"
                        title="Send this pupil's score to your Results page">Send</button>
                </td>
            </tr>`;
    }

    const waiting = results.filter(r => r.pendingReview).length;
    content.innerHTML = `
        <dl class="res-stats">
            <div><dt>Submitted</dt><dd>${results.length}</dd></div>
            <div><dt>Average</dt><dd>${avgPct}%</dd></div>
            <div><dt>Highest</dt><dd>${highest}%</dd></div>
            <div><dt>Lowest</dt><dd>${lowest}%</dd></div>
            <div><dt>To mark</dt><dd>${waiting}</dd></div>
            <div><dt>With flags</dt><dd>${flaggedSubmissions}</dd></div>
        </dl>
        <div class="res-tools">
            <button type="button" class="res-primary" data-action="send-all">Send scores to Results</button>
            <label for="cbt-results-sort">Sort by
                <select id="cbt-results-sort">${sortOptions.map(o => `<option value="${o.value}" ${o.value === sortBy ? 'selected' : ''}>${o.label}</option>`).join('')}</select>
            </label>
        </div>
        <div class="table-container">
            <table class="responsive-table">
                <thead>
                    <tr>
                        <th>Pupil</th>
                        <th>Score</th>
                        <th>Percentage</th>
                        <th>Grade</th>
                        <th>Flagged</th>
                        <th>Tab Switches</th>
                        <th>Submitted</th>
                        <th>Retake</th>
                        <th>To Results</th>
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
            <div class="pr pr--ok">
                <i data-lucide="shield-check"></i>
                <span>No tab-switch or focus-loss events were recorded during this attempt.</span>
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
            <div class="pr__row">
                <span>
                    <i data-lucide="${meta.icon}"></i>
                </span>
                <span>${escHtml(meta.label)}</span>
                <span>${time}</span>
                <span></span>
            </div>`;
    }).join('');

    return `
        <details class="pr">
            <summary class="fold">
                <span class="pr__title"><i data-lucide="shield-alert" aria-hidden="true"></i>Left the test page ${events.length} time${events.length !== 1 ? 's' : ''}</span>
                <i data-lucide="chevron-down" aria-hidden="true"></i>
            </summary>
            <div>${rows}</div>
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

// ── Review and mark one pupil's attempt (full screen) ──────────────────────
const cbtReviewState = it => it.type === 'theory'
    ? (it.pending ? 'wait' : it.earned >= it.marks ? 'ok' : it.earned > 0 ? 'part' : 'bad')
    : (it.isCorrect ? 'ok' : it.pupilAnswer ? 'bad' : 'skip');
const CBT_STATE_LABEL = { ok: 'Correct', bad: 'Wrong', part: 'Part marks', wait: 'Needs marking', skip: 'Not answered' };

function cbtReviewQuestion(item, num, material) {
    const state = cbtReviewState(item);
    const label = item.type === 'theory' && state !== 'wait' ? `${item.earned} of ${item.marks}` : CBT_STATE_LABEL[state];
    let body = '';
    if (item.type === 'theory') {
        if (item.gapTemplate) body += `<p class="rvw-sentence">${escHtml(String(item.gapTemplate).replace(/\{\{(\d+)\}\}/g, (m, g) => '(' + (Number(g) + 1) + ') ______'))}</p>`;
        body += (item.items || []).map((it, ii) => `
            <div class="rvw-written">
                ${it.label ? `<div class="rvw-label">${escHtml(it.label)}</div>` : ''}
                <div class="rvw-ans">${it.answer ? escHtml(it.answer) : '<em>No answer</em>'}</div>
                ${(it.accepted || []).length ? `<div class="rvw-key">Accepted: ${escHtml(it.accepted.join(' / '))}</div>` : ''}
                <div class="rvw-mark">
                    <input type="number" class="cbt-mark-input" aria-label="Marks" data-qi="${item.index}" data-ii="${ii}" min="0" max="${it.max}" step="0.5" value="${it.pending ? '' : it.earned}" placeholder="–">
                    <span>/ ${it.max}</span>
                    <button type="button" data-give="0">Zero</button>
                    <button type="button" data-give="${it.max / 2}">Half</button>
                    <button type="button" data-give="${it.max}">Full</button>
                    ${it.auto && !it.pending ? '<small>Marked automatically</small>' : ''}
                </div>
            </div>`).join('');
        if (item.modelAnswer) body += `<div class="rvw-guide"><strong>Marking guide</strong>${escHtml(item.modelAnswer)}</div>`;
    } else {
        body = '<ul class="rvw-opts">' + ['A', 'B', 'C', 'D'].map(l => {
            const text = item['option' + l];
            if (!text) return '';
            const mine = item.pupilAnswer === l, right = item.correctAnswer === l;
            const note = mine && right ? 'Pupil chose this, correct' : mine ? 'Pupil’s answer' : right ? 'Correct answer' : '';
            return `<li class="${right ? 'is-right' : mine ? 'is-wrong' : ''}"><b>${l}</b><span>${escHtml(text)}</span>${note ? `<em>${note}</em>` : ''}</li>`;
        }).join('') + '</ul>';
    }
    return `<article class="rvw-q" id="rvw-q-${item.index}" data-state="${state}" data-flag="${item.flagged ? 1 : 0}">
        <header><span>Question ${num}</span>${item.flagged ? '<i class="rvw-tag is-wait">Flagged</i>' : ''}<i class="rvw-tag is-${state}">${label}</i></header>
        ${material}<p class="rvw-text">${escHtml(item.questionText)}</p>${body}</article>`;
}

function cbtMaterialHtml(p) {
    if (!p) return '';
    const image = /^https?:\/\//i.test(p.imageUrl || '') ? `<img src="${escHtml(p.imageUrl)}" alt="">` : '';
    return `<details class="rvw-material"><summary class="fold">${escHtml(p.title || 'Material')} <i data-lucide="chevron-down" aria-hidden="true"></i></summary>${image}<div>${escHtml(p.text || '')}</div></details>`;
}

async function viewPupilAttempt(resultId, scrollToFlagged) {
    const meta = _cbtResultMap.get(resultId);
    if (!meta) return;
    const order = cbtSortResults(_cbtResultsCache.results, _cbtResultsCache.sortBy).map(r => r.id);
    const at = order.indexOf(resultId);
    const fmtDate = meta.submittedAt?.toDate?.().toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) || '—';
    const time = meta.timeTakenSec != null ? `${Math.floor(meta.timeTakenSec / 60)}m ${meta.timeTakenSec % 60}s` : 'Not timed';

    const root = document.createElement('div');
    root.className = 'rvw';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Review attempt');
    root.innerHTML = `
        <header class="rvw-top">
            <button type="button" class="rvw-btn" data-r="close">Close</button>
            <div class="rvw-who"><strong>${escHtml(meta.pupilName || 'Pupil')}</strong><span>Pupil ${at + 1} of ${order.length}</span></div>
            <button type="button" class="rvw-btn" data-r="prev" aria-label="Previous pupil" ${at <= 0 ? 'disabled' : ''}><i data-lucide="chevron-left" aria-hidden="true"></i></button>
            <button type="button" class="rvw-btn" data-r="next" aria-label="Next pupil" ${at >= order.length - 1 ? 'disabled' : ''}><i data-lucide="chevron-right" aria-hidden="true"></i></button>
        </header>
        <div class="rvw-scroll"><div class="rvw-grid">
            <aside class="rvw-side">
                <div class="rvw-score"><b>${meta.percentage}%</b><span>${meta.score} of ${meta.total} marks · Grade ${escHtml(meta.grade || '')}</span></div>
                <dl>
                    <div><dt>Submitted</dt><dd>${fmtDate}</dd></div>
                    <div><dt>Time taken</dt><dd>${time}</dd></div>
                    <div><dt>Left the page</dt><dd>${meta.tabSwitches || 0}</dd></div>
                    ${meta.resitNo > 0 ? `<div><dt>Retake</dt><dd>${Number(meta.resitNo)}</dd></div>` : ''}
                </dl>
                <nav class="rvw-map" aria-label="Questions">${Array.from({ length: _cbtTestMap.get(meta.testId)?.qCount || 0 }, (_, i) => `<button type="button" disabled>${i + 1}</button>`).join('')}</nav>
                <div class="rvw-log"></div>
                ${cbtPreviousAttemptsHtml(meta.previousAttempts)}
            </aside>
            <main>
                <div class="glide rvw-filter">${['All', 'To mark', 'Missed', 'Flagged'].map(t => `<button type="button" disabled>${t}</button>`).join('')}</div>
                <div class="rvw-list">${cbtAttemptSkeleton(meta.testId)}</div>
            </main>
        </div></div>
        <footer class="rvw-foot" hidden>
            <span class="rvw-status"></span>
            <button type="button" id="cbt-save-marks" class="rvw-btn">Save marks</button>
            ${at < order.length - 1 ? '<button type="button" class="rvw-btn is-primary" data-r="savenext">Save and next pupil</button>' : ''}
        </footer>`;
    document.body.appendChild(root);
    if (typeof lucide !== 'undefined') lucide.createIcons();
    document.body.style.overflow = 'hidden';

    let dirty = false;
    const close = () => { root.remove(); document.body.style.overflow = ''; document.removeEventListener('keydown', onKey); };
    const leave = async then => {
        if (dirty && !await cbtShowConfirmDialog({ title: 'Leave without saving?', message: 'The marks you typed for this pupil have not been saved.', confirmLabel: 'Leave', cancelLabel: 'Stay', confirmColor: '#dc2626' })) return;
        close();
        if (then) then();
    };
    const onKey = e => { if (e.key === 'Escape' && !document.querySelector('.dlg')) leave(); };
    document.addEventListener('keydown', onKey);

    const list = root.querySelector('.rvw-list');
    let reviewDoc = null;
    const save = async nextId => {
        const ok = await cbtSaveTheoryMarks(reviewDoc, resultId, meta, root, close);
        if (ok && nextId) viewPupilAttempt(nextId);
    };
    root.addEventListener('click', e => {
        const give = e.target.closest('[data-give]');
        if (give) {
            const input = give.parentElement.querySelector('input');
            input.value = give.dataset.give;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return;
        }
        const jump = e.target.closest('[data-jump]');
        if (jump) {
            const el = root.querySelector('#rvw-q-' + jump.dataset.jump);
            if (el.hidden) root.querySelector('.rvw-filter button').click();
            el.scrollIntoView({ behavior: 'smooth', block: 'start' });
            return;
        }
        const act = e.target.closest('[data-r]')?.dataset.r;
        if (act === 'close') leave();
        if (act === 'prev') leave(() => viewPupilAttempt(order[at - 1]));
        if (act === 'next') leave(() => viewPupilAttempt(order[at + 1]));
        if (act === 'savenext') save(order[at + 1]);
        if (e.target.id === 'cbt-save-marks') save();
    });
    root.addEventListener('input', e => {
        if (!e.target.classList.contains('cbt-mark-input')) return;
        dirty = true;
        root.querySelector('.rvw-status').textContent = 'Unsaved marks';
    });

    // No page switches recorded on the result means there is nothing to download
    (meta.tabSwitches > 0
        ? cbtCached('review:log:' + resultId, CBT_TTL.review, () => cbtFetchProctoringEvents(meta.testId, meta.pupilId))
        : Promise.resolve([])).then(ev => {
        root.querySelector('.rvw-log').innerHTML = cbtRenderProctoringTimeline(ev);
        if (typeof lucide !== 'undefined') lucide.createIcons();
    });

    try {
        const snap = await cbtCached('review:' + resultId, CBT_TTL.review,
            () => db.collection('cbt_reviews').where('resultId', '==', resultId).limit(1).get());
        if (snap.empty) { list.innerHTML = '<p class="rvw-empty">No answers were saved for this submission.</p>'; return; }
        reviewDoc = snap.docs[0];
        const { list: items, asSeen } = cbtPupilOrder(reviewDoc.data().answers || [], meta);
        const passages = _cbtTestMap.get(meta.testId)?.passages || [];
        const split = items.some(i => i.type === 'theory') && items.some(i => i.type !== 'theory');
        let html = '', map = '', section = '', num = 0;
        items.forEach(item => {
            const sec = !split ? '' : item.type === 'theory' ? 'B: Theory' : 'A: Objective';
            if (sec !== section) {
                section = sec; num = 0;
                html += `<h4>Section ${sec}</h4>`;
                map += `<h5>Section ${sec}</h5>`;
            }
            num++;
            html += cbtReviewQuestion(item, num, cbtMaterialHtml(passages.find(p => p.id === item.passageId)));
            map += `<button type="button" data-jump="${item.index}" class="is-${cbtReviewState(item)}${item.flagged ? ' is-flag' : ''}" title="${CBT_STATE_LABEL[cbtReviewState(item)]}${item.flagged ? ', flagged' : ''}">${num}</button>`;
        });
        list.innerHTML = (asSeen ? '' : '<p class="rvw-note">This older submission is shown in the test’s original order.</p>') + html + '<p class="rvw-empty" hidden>Nothing to show here.</p>';
        root.querySelector('.rvw-map').innerHTML = map;
        if (typeof lucide !== 'undefined') lucide.createIcons();

        const count = fn => items.filter(fn).length;
        const filters = [
            ['All', items.length, () => true],
            ['To mark', count(i => i.pending), q => q.dataset.state === 'wait'],
            ['Missed', count(i => ['bad', 'skip', 'part'].includes(cbtReviewState(i))), q => ['bad', 'skip', 'part'].includes(q.dataset.state)],
            ['Flagged', count(i => i.flagged), q => q.dataset.flag === '1']
        ];
        const bar = root.querySelector('.rvw-filter');
        bar.innerHTML = '<i class="glide__thumb" aria-hidden="true"></i>' + filters.map((f, i) => `<button type="button" data-f="${i}">${f[0]} <small>${f[1]}</small></button>`).join('');
        const apply = n => {
            bar.style.setProperty('--n', filters.length);
            bar.style.setProperty('--i', n);
            bar.querySelectorAll('button').forEach((b, i) => { b.classList.toggle('is-active', i === n); b.setAttribute('aria-pressed', String(i === n)); });
            list.querySelectorAll('.rvw-q').forEach(q => { q.hidden = !filters[n][2](q); });
            list.querySelector('.rvw-empty').hidden = !!list.querySelector('.rvw-q:not([hidden])');
            list.querySelectorAll('h4').forEach(h => {
                let el = h.nextElementSibling, any = false;
                for (; el && el.classList.contains('rvw-q'); el = el.nextElementSibling) any = any || !el.hidden;
                h.hidden = !any;
            });
        };
        bar.addEventListener('click', e => { const b = e.target.closest('button'); if (b) apply(Number(b.dataset.f)); });
        apply(0);
        root.querySelector('.rvw-foot').hidden = !items.some(i => i.type === 'theory');
        if (scrollToFlagged) list.querySelector('.rvw-q[data-flag="1"]')?.scrollIntoView({ block: 'start' });
    } catch (err) {
        console.error('Error loading pupil attempt:', err);
        list.innerHTML = '<p class="rvw-empty">This attempt could not be loaded. Close it and try again.</p>';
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
        cbtForget('review:' + resultId);
        Object.assign(resultMeta, { score, total, percentage: pct, grade, pendingReview: pendingMarks > 0, pendingMarks });
        closeFn();
        await viewCbtResults(resultMeta.testId, _cbtViewed.title);
        return true;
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
        const res = await cbtCached('live:' + testId + ':resits', CBT_TTL.live, () => cbtResitApi({ testId, action: 'list' }));
        (res.resits || []).forEach(r => _cbtResitMap.set(r.pupilId, r));
    } catch (e) {
        console.warn('Could not load retake information:', e);
        _cbtResitError = e.message || 'Could not reach the school server.';
    }
    try {
        const snap = await cbtCached('live:' + testId + ':open', CBT_TTL.live, () => db.collection('cbt_attempts')
            .where('testId', '==', testId).where('status', '==', 'in_progress').get());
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
        <button class="cbt-mgr-btn" data-action="${action}" data-pupil-id="${escHtml(r.pupilId)}">${label}</button>`;
    if (g && g.status === 'open') {
        return `<div>Waiting for pupil</div>`
            + (g.canCancel ? btn('cancel-resit', 'Cancel', '#dc2626') : '');
    }
    if (g && g.status === 'started') {
        return `<div>Retaking now</div>`;
    }
    const tag = (Number(r.resitNo) > 0)
        ? `<div>Retaken ${escHtml(String(r.resitNo))}x</div>` : '';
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
    return `<div class="pr">
        <strong>Earlier attempts (replaced by this one)</strong>
        <ul>${rows}</ul></div>`;
}

async function cbtRenderResitPanel() {
    const box = document.getElementById('cbt-resit-panel');
    if (!box) return;
    const waiting = [];
    _cbtResitMap.forEach((g, pid) => { if (g.status === 'open' || g.status === 'started') waiting.push(g); });

    let html = `<h3>Retakes</h3>
        <p>
        Use <strong>Allow retake</strong> in the table above after a pupil submitted by mistake. If a pupil's device switched off and they never handed in, use <strong>Allow fresh start</strong> below.
        The new score replaces the old one, and the old attempt is kept on record.</p>`;

    if (_cbtResitError) {
        html += `<div>
            Retake information could not be loaded: ${escHtml(_cbtResitError)}</div>`;
    }

    const now = Date.now();
    const timerMin = Number(_cbtTestMap.get(_cbtViewed.id)?.timerMinutes) || 0;
    const row = (name, note, btnHtml) => `
        <div>
            <div><div>${escHtml(name)}</div>
            <div>${note}</div></div>${btnHtml}</div>`;

    html += `<div>Started but not handed in</div>`;
    if (!_cbtUnfinished.length) {
        html += `<div>None.</div>`;
    } else {
        html += _cbtUnfinished.map(a => {
            const started = a.startedAt && a.startedAt.toDate ? a.startedAt.toDate() : null;
            const over = started && timerMin > 0 && (now - started.getTime()) > timerMin * 60000;
            const note = `${started ? 'Started ' + escHtml(started.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) : 'Started'}`
                + `, ${escHtml(String(a.answers ? Object.keys(a.answers).length : 0))} answered`
                + (over ? ', time has run out' : '');
            return row(a.pupilName || 'Pupil', note,
                `<button class="cbt-mgr-btn" data-fresh-start="${escHtml(a.pupilId)}">Allow fresh start</button>`);
        }).join('');
    }

    html += `<div>Retakes allowed, not yet finished</div>`;
    if (!waiting.length) {
        html += `<div>None.</div>`;
    } else {
        html += waiting.map(g => row(_cbtPupilNames.get(g.pupilId) || 'Pupil',
            g.status === 'started' ? 'Retake in progress' : 'Waiting for the pupil to open it',
            g.canCancel ? `<button class="cbt-mgr-btn" data-cancel-panel="${escHtml(g.pupilId)}">Cancel</button>` : '')).join('');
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
    cbtForget('live:' + testId); cbtForget('count:a:' + testId);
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
    overlay.className = 'dlg send';
    const option = (v, label, selected) => `<option value="${escHtml(v)}" ${selected ? 'selected' : ''}>${escHtml(label)}</option>`;
    overlay.innerHTML = `
      <div class="dlg__box" role="dialog" aria-modal="true" aria-labelledby="cbt-send-title">
        <header class="send__head">
          <div>
            <h3 id="cbt-send-title">Send scores to Results</h3>
            <p>${escHtml(test.title || 'Test')}, ${escHtml(cls.name)}</p>
          </div>
          <button type="button" class="send__x" data-close aria-label="Close"><i data-lucide="x" aria-hidden="true"></i></button>
        </header>
        <div class="send__body">
          <section class="send__sec">
            <h4>Destination</h4>
            <div class="send__fields">
              <label class="send__field send__field--wide">Subject
                <select id="cbt-send-subject">
                  ${matchSubject ? '' : option('', 'Choose subject')}
                  ${subjects.map(x => option(x, x, x === matchSubject)).join('')}</select></label>
              <label class="send__field">Count it as
                <select id="cbt-send-field">
                  ${CBT_COMPONENTS.map(c => option(c.key, `${c.label} /${c.max}`)).join('')}</select></label>
              <label class="send__field">Term
                <select id="cbt-send-term">
                  ${terms.map(t => option(t, t, t === (test.term || settings.term))).join('')}</select></label>
            </div>
          </section>

          <section class="send__sec">
            <h4>Marks</h4>
            <div>
              <div id="cbt-scale-row" class="send__group" role="radiogroup" aria-label="How to count the score">
                <label class="send__choice"><input type="radio" name="cbt-scale" value="asis" checked>
                  <span><b>Keep the score as it is</b><small id="cbt-eg-asis"></small></span></label>
                <label class="send__choice"><input type="radio" name="cbt-scale" value="scale">
                  <span><b>Scale to the full mark</b><small id="cbt-eg-scale"></small></span></label>
              </div>
              ${others.length ? `
              <details class="send__group send__combine">
                <summary class="fold"><span><b>Combine with other tests</b><small id="cbt-combine-count">Optional, for example objective plus theory</small></span><i data-lucide="chevron-down" aria-hidden="true"></i></summary>
                <div id="cbt-combine-list">
                  ${others.map(t => `<label class="send__choice"><input type="checkbox" class="cbt-combine-cb" value="${escHtml(t.id)}">
                    <span><b>${escHtml(t.title || 'Test')}</b><small>${escHtml(t.subject || 'No subject')}</small></span></label>`).join('')}
                </div>
              </details>
              <div id="cbt-shares"></div>
              <label id="cbt-zero-row" class="send__check" style="display:none"><input type="checkbox" id="cbt-send-zero">
                <span>Count a missed test as 0. Otherwise that pupil is skipped.</span></label>` : ''}
            </div>
          </section>

          <section class="send__sec">
            <h4>Scores</h4>
            <div>
              <div id="cbt-send-preview" aria-live="polite"></div>
              <label class="send__check"><input type="checkbox" id="cbt-send-overwrite">
                <span>Replace scores already entered for these pupils</span></label>
            </div>
          </section>
        </div>
        <footer class="send__foot">
          <p>Saved as a draft. Nothing goes to the admin until you submit it.</p>
          <button type="button" id="cbt-send-cancel">Cancel</button>
          <button type="button" id="cbt-send-ok" class="dlg__ok" disabled>Send</button>
        </footer>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#cbt-send-field').value = cbtDefaultComponent(test.type);
    overlay.querySelector('[data-close]').addEventListener('click', () => overlay.querySelector('#cbt-send-cancel').click());
    // The two examples under "Marks" follow the part being filled
    const examples = () => {
        const max = CBT_COMPONENTS.find(c => c.key === overlay.querySelector('#cbt-send-field').value).max;
        overlay.querySelector('#cbt-eg-asis').textContent = '16 out of 20 is saved as 16';
        overlay.querySelector('#cbt-eg-scale').textContent = `16 out of 20 is saved as ${cbtRound5(16 / 20 * max)} out of ${max}`;
    };
    examples();
    if (typeof lucide !== 'undefined') lucide.createIcons();

    const $ = id => overlay.querySelector(id);
    const chosen = new Set();            // other tests ticked for combining
    const shares = {};                   // testId -> marks it counts for
    const read = () => ({
        field: $('#cbt-send-field').value, subject: $('#cbt-send-subject').value,
        term: $('#cbt-send-term').value, overwrite: $('#cbt-send-overwrite').checked,
        combine: chosen.size ? [testId, ...chosen].map(id => ({ testId: id, share: shares[id] })) : null,
        missingAsZero: !!(overlay.querySelector('#cbt-send-zero') && overlay.querySelector('#cbt-send-zero').checked),
        onlyPupilId: onlyPupilId || '',
        scale: overlay.querySelector('input[name="cbt-scale"]:checked')?.value === 'scale'
    });
    let current = null, busy = false, token = 0, shareToken = 0;

    // Shows the "counts for" boxes, with suggested marks
    async function resetShares() {
        const mine = ++shareToken;
        const count = overlay.querySelector('#cbt-combine-count');
        if (count) count.textContent = chosen.size ? `${chosen.size} other test${chosen.size === 1 ? '' : 's'} added` : 'Optional, for example objective plus theory';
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
        box.innerHTML = `<div class="send__group"><p class="send__cap">Marks each test counts for, up to ${max} in total</p>` +
            idList.map((id, k) => {
                const t = _cbtTestMap.get(id);
                return `<label class="send__share"><span>${escHtml((t && t.title) || 'Test')}</span>
                  <input type="number" class="cbt-share-in" data-id="${escHtml(id)}" min="0.5" step="0.5" value="${sug[k]}"></label>`;
            }).join('') + '</div>';
        box.querySelectorAll('.cbt-share-in').forEach(inp => inp.addEventListener('input', () => {
            shares[inp.dataset.id] = inp.value === '' ? NaN : Number(inp.value);
            refresh();
        }));
    }

    async function refresh() {
        const my = ++token;
        const v = read();
        const okBtn = $('#cbt-send-ok');
        okBtn.disabled = true;
        okBtn.textContent = 'Send';
        $('#cbt-send-preview').innerHTML = `<div class="send__list tp-loading" aria-busy="true">
            <div class="send__listhead"><span>Pupil</span><span>CBT score</span><span>Saved as</span></div>
            ${rows.slice(0, 8).map(() => `<div class="send__row"><span>${TeacherKit.sk(8)}</span><span>${TeacherKit.sk(2.5)}</span><b>${TeacherKit.sk(1.5)}</b></div>`).join('')}</div>`;
        let plan;
        try { plan = await cbtBuildSendPlan({ test, testId, cls, ...v, rows }); }
        catch (e) { plan = { blocked: e.message || 'Could not check the scores.', items: [] }; }
        if (my !== token) return;          // a newer choice replaced this one
        current = plan;
        const toSend = plan.items.filter(i => i.action === 'send');
        if (plan.blocked) {
            $('#cbt-send-preview').innerHTML = `<p class="send__blocked">${escHtml(plan.blocked)}</p>`;
            return;
        }
        const missing = Math.max(0, (window.allPupils || []).filter(p => p.class && p.class.id === cls.id).length - plan.items.length);
        $('#cbt-send-preview').innerHTML = `
          <div class="send__list">
            <div class="send__listhead"><span>Pupil</span><span>CBT score${plan.combined ? 's' : ''}</span><span>Saved as /${plan.comp.max}</span></div>
            ${plan.items.map(i => `
              <div class="send__row${i.action === 'send' ? '' : ' is-off'}">
                <span>${escHtml(i.name)}${i.reason ? `<small>${escHtml(i.reason)}</small>` : ''}</span>
                <span>${escHtml(i.display || '')}</span>
                <b>${i.action === 'send' ? escHtml(String(i.value)) : 'Not sent'}</b></div>`).join('')}
          </div>
          ${plan.info ? `<p class="send__note">${escHtml(plan.info)}</p>` : ''}
          ${missing > 0 && !onlyPupilId ? `<p class="send__note">${missing} pupil(s) in this class have no result for ${plan.combined ? 'any of these tests' : 'this test'}, so nothing is sent for them.</p>` : ''}`;
        okBtn.textContent = toSend.length ? `Send ${toSend.length} score${toSend.length === 1 ? '' : 's'}` : 'Nothing to send';
        okBtn.disabled = !toSend.length; 
    }

    overlay.querySelectorAll('input[name="cbt-scale"]').forEach(r => r.addEventListener('change', refresh));
    ['#cbt-send-subject', '#cbt-send-term', '#cbt-send-overwrite']
        .forEach(id => $(id).addEventListener('change', refresh));
    $('#cbt-send-field').addEventListener('change', async () => {
        examples();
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
window.cbtRefreshList      = cbtRefreshList;
window.cbtRefreshResults   = cbtRefreshResults;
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
