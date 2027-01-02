/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Admin Portal — Lesson Notes Management
 *
 * @file    lesson-notes-admin.js
 * @version 1.0.0
 *
 * FEATURES:
 * - View all lesson notes (all teachers, all classes)
 * - Filter by status / term / class / teacher
 * - Approve with optional feedback
 * - Reject with mandatory reason
 * - Print any note from admin side
 * - Audit trail written to audit_log collection
 *
 * DEPENDENCIES (all already present in admin portal):
 *   window.db                  (firebase-init.js)
 *   window.getCurrentSettings  (firebase-init.js)
 *   window.showToast           (firebase-init.js)
 *   window.auth                (admin.js — firebase auth handle)
 *   firebase.firestore.FieldValue
 *
 * PATTERNS:
 *   Follows loadResultApprovals() / approveResultSubmission() structure exactly.
 *   Client-side filtering (no composite index required).
 *   Pagination via window.paginateTable().
 */

'use strict';

/* The latest 200 notes, read once. After that only changed notes are sent. */
let _lnLive = null;
function _lnNotesList() {
  // liveList lives in admin.js
  return _lnLive || (_lnLive = liveList(
    () => window.db.collection('lesson_notes').orderBy('updatedAt', 'desc').limit(200),
    () => {
      _lnAdminSetNotes();
      if (document.getElementById('ln-admin-tbody')) {
        _lnAdminFillFilters();
        window.lnAdminApplyFilters(true);
      }
    }));
}

function _lnAdminSetNotes() {
  window._lnAdminAllNotes = _lnLive.docs()
    .map(doc => ({ id: doc.id, ...doc.data({ serverTimestamps: 'estimate' }) }));
}

/** Term, class and teacher options from the notes held, keeping the current choice. */
function _lnAdminFillFilters() {
  const notes = window._lnAdminAllNotes || [];
  const fill = (id, allLabel, entries) => {
    const select = document.getElementById(id);
    if (!select) return;
    const chosen = select.value;
    const sorted = [...new Map(entries)].sort((a, b) => a[1].localeCompare(b[1]));
    select.replaceChildren(new Option(allLabel, ''), ...sorted.map(([value, text]) => new Option(text, value)));
    select.value = sorted.some(([value]) => value === chosen) ? chosen : '';
  };
  fill('ln-filter-term', 'All Terms', notes.filter(n => n.term).map(n => [n.term, n.term]));
  fill('ln-filter-class', 'All Classes', notes.filter(n => n.classId && n.className).map(n => [n.classId, n.className]));
  fill('ln-filter-teacher', 'All Teachers', notes.filter(n => n.teacherId && n.teacherName).map(n => [n.teacherId, n.teacherName]));
}

/** A note from memory, or from the database if it is not held. */
async function _lnGetNote(docId) {
  const held = (window._lnAdminAllNotes || []).find(n => n.id === docId);
  if (held) return held;
  const doc = await window.db.collection('lesson_notes').doc(docId).get();
  return doc.exists ? doc.data() : null;
}

/* ============================================================
   SECTION LOADER — called by loadSectionData('lesson-notes')
   ============================================================ */

/**
 * Entry point. Renders filter bar + notes table.
 * Called automatically when admin navigates to the lesson-notes section.
 */
window.loadLessonNotesAdminSection = async function () {
  console.log('📋 Loading admin lesson notes section...');

  const container = document.getElementById('lesson-notes-admin-container');
  if (!container) {
    console.error('❌ lesson-notes-admin-container not found');
    return;
  }

  const list = _lnNotesList();
  if (!list.docs()) {
    container.innerHTML = `
      <div style="text-align:center; padding:var(--space-2xl);">
        <div class="spinner" style="margin:0 auto var(--space-md);"></div>
        <p style="color:var(--color-gray-600);">Loading lesson notes...</p>
      </div>
    `;
  }

  try {
    await list.load();
    _lnAdminSetNotes();
    const allNotes = window._lnAdminAllNotes;

    /* ── Render shell ── */
    container.innerHTML = `

      <!-- ── Filter bar ───────────────────────────────────── -->
      <div id="ln-admin-filter-bar" style="
        display:flex; flex-wrap:wrap; gap:var(--space-md);
        padding:var(--space-lg);
        background:#f8fafc;
        border:1px solid #e2e8f0;
        border-radius:var(--radius-md);
        margin-bottom:var(--space-lg);">

        <div style="flex:1; min-width:160px;">
          <label style="display:block; font-size:var(--text-sm); font-weight:600; margin-bottom:4px;">Status</label>
          <select id="ln-filter-status" data-on-change="lnAdminApplyFilters"
            style="width:100%; padding:var(--space-sm); border:1px solid var(--color-gray-300); border-radius:var(--radius-sm);">
            <option value="">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="draft">Draft</option>
          </select>
        </div>

        <div style="flex:1; min-width:160px;">
          <label style="display:block; font-size:var(--text-sm); font-weight:600; margin-bottom:4px;">Term</label>
          <select id="ln-filter-term" data-on-change="lnAdminApplyFilters"
            style="width:100%; padding:var(--space-sm); border:1px solid var(--color-gray-300); border-radius:var(--radius-sm);">
            <option value="">All Terms</option>
          </select>
        </div>

        <div style="flex:1; min-width:160px;">
          <label style="display:block; font-size:var(--text-sm); font-weight:600; margin-bottom:4px;">Class</label>
          <select id="ln-filter-class" data-on-change="lnAdminApplyFilters"
            style="width:100%; padding:var(--space-sm); border:1px solid var(--color-gray-300); border-radius:var(--radius-sm);">
            <option value="">All Classes</option>
          </select>
        </div>

        <div style="flex:1; min-width:160px;">
          <label style="display:block; font-size:var(--text-sm); font-weight:600; margin-bottom:4px;">Teacher</label>
          <select id="ln-filter-teacher" data-on-change="lnAdminApplyFilters"
            style="width:100%; padding:var(--space-sm); border:1px solid var(--color-gray-300); border-radius:var(--radius-sm);">
            <option value="">All Teachers</option>
          </select>
        </div>

        <div style="display:flex; align-items:flex-end;">
          <button class="btn btn-secondary" data-on-click="lnAdminClearFilters"
            style="font-size:var(--text-sm); white-space:nowrap;">
            ✕ Clear Filters
          </button>
        </div>
      </div>

      <!-- ── Result count ─────────────────────────────────── -->
      <p id="ln-admin-count"
        style="font-size:var(--text-sm); color:var(--color-gray-600); margin-bottom:var(--space-md);">
        ${allNotes.length} note(s) found
      </p>

      <!-- ── Table ────────────────────────────────────────── -->
      <div class="table-container">
        <table class="responsive-table">
          <thead>
            <tr>
              <th>Teacher</th>
              <th>Class</th>
              <th>Subject</th>
              <th>Topic</th>
              <th>Term</th>
              <th style="text-align:center;">Week</th>
              <th>Status</th>
              <th>Updated</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody id="ln-admin-tbody"></tbody>
        </table>
      </div>
    `;

    _lnAdminFillFilters();

    /* ── Initial render with all notes ── */
    _lnAdminRenderTable(allNotes);

    console.log(`✓ Loaded ${allNotes.length} lesson notes`);

  } catch (error) {
    console.error('❌ Error loading lesson notes (admin):', error);
    container.innerHTML = AdminUI.emptyState({
      tone: 'error', art: 'alert',
      title: 'Could not load lesson notes',
      desc: AdminUI.esc(error.message || 'Please check your connection and try again.'),
      action: { label: 'Try again', act: 'loadLessonNotesAdminSection' }
    });
    window.showToast?.('Failed to load lesson notes', 'danger');
  }
};

/* ============================================================
   FILTER HELPERS
   ============================================================ */

window.lnAdminApplyFilters = function (keepPage) {
  const status  = document.getElementById('ln-filter-status')?.value  || '';
  const term    = document.getElementById('ln-filter-term')?.value    || '';
  const classId = document.getElementById('ln-filter-class')?.value   || '';
  const teacher = document.getElementById('ln-filter-teacher')?.value || '';

  const all = window._lnAdminAllNotes || [];

  const filtered = all.filter(note => {
    if (status  && note.status    !== status)  return false;
    if (term    && note.term      !== term)    return false;
    if (classId && note.classId   !== classId) return false;
    if (teacher && note.teacherId !== teacher) return false;
    return true;
  });

  _lnAdminRenderTable(filtered, keepPage === true);

  const countEl = document.getElementById('ln-admin-count');
  if (countEl) {
    const total = all.length;
    countEl.textContent = filtered.length === total
      ? `${total} note(s) found`
      : `Showing ${filtered.length} of ${total} note(s)`;
  }
};

window.lnAdminClearFilters = function () {
  ['ln-filter-status', 'ln-filter-term', 'ln-filter-class', 'ln-filter-teacher']
    .forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
  window.lnAdminApplyFilters();
};

/* ============================================================
   TABLE RENDERER
   ============================================================ */

function _lnAdminRenderTable(notes, keepPage) {
  const tbody = document.getElementById('ln-admin-tbody');
  if (!tbody) return;

  tbody.innerHTML = '';

  if (notes.length === 0) {
    const hasAnyNotes = (window._lnAdminAllNotes || []).length > 0;
    AdminUI.showEmpty(tbody, hasAnyNotes
      ? {
          art: 'search',
          title: 'No notes match these filters',
          desc: 'Try a different status, term, class or teacher, or reset the filters.'
        }
      : {
          art: 'notes',
          title: 'No lesson notes yet',
          desc: 'Notes your teachers write will appear here for review and approval.'
        });
    return;
  }

  /* Use the global paginator from admin.js */
  if (typeof window.paginateTable === 'function') {
    window.paginateTable(notes, 'ln-admin-tbody', 20, (note, tbodyEl) => {
      tbodyEl.appendChild(_lnAdminBuildRow(note));
    }, { keepPage });
  } else {
    /* Fallback: render up to 50 without pagination */
    notes.slice(0, 50).forEach(note => {
      tbody.appendChild(_lnAdminBuildRow(note));
    });
  }
}

function _lnAdminBuildRow(note) {
  const statusBadge = _lnStatusBadge(note.status);
  const updatedAt   = note.updatedAt
    ? note.updatedAt.toDate().toLocaleDateString('en-GB')
    : '-';

  const isPending = note.status === 'pending';

  const tr = document.createElement('tr');
  if (!/^[\w-]+$/.test(note.id)) return tr;   // never build buttons from an unsafe record ID
  tr.innerHTML = `
    <td data-label="Teacher">${_esc(note.teacherName  || 'Unknown')}</td>
    <td data-label="Class">${_esc(note.className    || '-')}</td>
    <td data-label="Subject">${_esc(note.subject      || '-')}</td>
    <td data-label="Topic">${_esc(note.topic        || '-')}</td>
    <td data-label="Term">${_esc(note.term         || '-')}</td>
    <td data-label="Week" class="cell-center">${_esc(note.weekNumber || '-')}</td>
    <td data-label="Status">${statusBadge}</td>
    <td data-label="Updated">${updatedAt}</td>
    <td data-label="Actions">
      <button class="btn-small btn-secondary"
        data-on-click="lnAdminViewNote" data-args="${actArgs(note.id)}">
        View
      </button>
      <button class="btn-small btn-secondary"
        data-on-click="lnAdminPrintNote" data-args="${actArgs(note.id)}">
        Print
      </button>
      ${isPending ? `
        <button class="btn-small btn-success"
          data-on-click="lnAdminApproveNote" data-args="${actArgs(note.id)}">
          Approve
        </button>
        <button class="btn-small btn-danger"
          data-on-click="lnAdminRejectNote" data-args="${actArgs(note.id)}">
          Reject
        </button>
      ` : ''}
    </td>
  `;
  return tr;
}

/* ============================================================
   STATUS BADGE
   ============================================================ */

function _lnStatusBadge(status) {
  const map = {
    draft:    { cls: '',                label: 'Draft' },
    pending:  { cls: 'status-pending',  label: 'Pending' },
    approved: { cls: 'status-approved', label: 'Approved' },
    rejected: { cls: 'status-rejected', label: 'Rejected' },
  };
  const cfg = map[status] || { cls: '', label: status || 'Unknown' };
  return `<span class="status-badge ${cfg.cls}">${_esc(cfg.label)}</span>`;
}

/* ============================================================
   MODAL HELPERS (shared look with the rest of the admin portal)
   ============================================================ */

function _lnOpenModal(innerHTML, opts = {}) {
  const returnFocus = document.activeElement;
  const modal = document.createElement('div');
  modal.className = 'modal ln-modal';
  modal.style.display = 'block';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.innerHTML = `
    <div class="modal-content${opts.small ? ' modal-content--sm' : ''}">
      <button type="button" class="modal-close" aria-label="Close">&times;</button>
      ${innerHTML}
    </div>`;

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    modal.remove();
    if (typeof opts.onClose === 'function') opts.onClose();
    if (returnFocus && typeof returnFocus.focus === 'function') { try { returnFocus.focus(); } catch (e) {} }
  };
  modal.querySelector('.modal-close').addEventListener('click', close);
  modal.addEventListener('mousedown', e => { if (e.target === modal) close(); });
  document.body.appendChild(modal);

  const box = modal.querySelector('.modal-content');
  box.setAttribute('tabindex', '-1');
  const first = modal.querySelector('textarea, input, select') || box;
  first.focus({ preventScroll: true });
  return { modal, close };
}

/** In-app replacement for window.prompt(): resolves to the text, or null if dismissed. */
function _lnAsk({ title, label, placeholder, required, confirmText, danger }) {
  return new Promise(resolve => {
    let answered = false;
    const { modal, close } = _lnOpenModal(`
      <h2>${title}</h2>
      <form class="ln-ask" novalidate>
        <div class="form-group">
          <label for="ln-ask-input">${label}${required ? ' <span class="required">*</span>' : ''}</label>
          <textarea id="ln-ask-input" rows="4" placeholder="${placeholder || ''}"></textarea>
          <small class="form-warning" id="ln-ask-error" hidden>A reason is required.</small>
        </div>
        <div class="modal-actions">
          <button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-success'}">${confirmText}</button>
          <button type="button" class="btn btn-secondary" data-cancel>Cancel</button>
        </div>
      </form>`, { small: true, onClose: () => { if (!answered) resolve(null); } });

    const input = modal.querySelector('#ln-ask-input');
    modal.querySelector('[data-cancel]').addEventListener('click', close);
    modal.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      const value = input.value;
      if (required && !value.trim()) {
        modal.querySelector('#ln-ask-error').hidden = false;
        input.focus();
        return;
      }
      answered = true;
      resolve(value);
      close();
    });
  });
}

/* ============================================================
   VIEW NOTE MODAL
   ============================================================ */

window.lnAdminViewNote = async function (docId) {
  try {
    const d = await _lnGetNote(docId);
    if (!d) { window.showToast?.('Note not found', 'danger'); return; }

    const fields = [
      ['Subject',               d.subject],
      ['Topic',                 d.topic],
      ['Sub-topic',             d.subtopic],
      ['Learning Objectives',   d.learningObjectives],
      ['Resources',             d.resources],
      ['Introduction',          d.introduction],
      ['Development',           d.development],
      ['Conclusion',            d.conclusion],
      ['Assessment',            d.assessment],
      ['Assignment',            d.assignment],
    ];

    const fieldRows = fields
      .filter(([, val]) => val && val.trim())
      .map(([label, val]) => `
        <div class="ln-field">
          <dt>${label}</dt>
          <dd>${_esc(val)}</dd>
        </div>
      `).join('');

    const rejectionBanner = d.status === 'rejected' && d.adminFeedback ? `
      <div class="alert alert-danger">
        <strong>Rejection reason</strong>
        <p>${_esc(d.adminFeedback)}</p>
      </div>
    ` : '';


    const { modal } = _lnOpenModal(`
      <div class="ln-head">
        <div>
          <h2>Lesson note</h2>
          <p class="ln-sub">
            ${_esc(d.teacherName || 'Unknown')} &middot;
            ${_esc(d.className  || '-')} &middot;
            ${_esc(d.term       || '-')}, Week ${_esc(d.weekNumber || '-')} &middot;
            ${_esc(d.session    || '-')}
          </p>
        </div>
        ${_lnStatusBadge(d.status)}
      </div>

      ${rejectionBanner}

      ${fieldRows ? `<dl class="ln-fields">${fieldRows}</dl>` : '<p class="form-note">No content recorded.</p>'}

      <p class="ln-version">
        Version ${_esc(d.version || 1)} &middot;
        Last updated ${d.updatedAt ? d.updatedAt.toDate().toLocaleString('en-GB') : '-'}
      </p>

      <div class="modal-actions">
        <button class="btn btn-secondary" data-on-click="lnAdminPrintNote" data-args="${actArgs(docId)}">Print</button>
        ${d.status === 'pending' ? `
          <button class="btn btn-success"
            data-on-click="lnAdminApproveFromModal" data-args="${actArgs(docId)}">Approve</button>
          <button class="btn btn-danger"
            data-on-click="lnAdminRejectFromModal" data-args="${actArgs(docId)}">Reject</button>
        ` : ''}
        <button class="btn btn-secondary" data-on-click="closeModal">Close</button>
      </div>
    `);
    modal.setAttribute('aria-label', 'Lesson note details');

  } catch (error) {
    console.error('❌ lnAdminViewNote error:', error);
    window.showToast?.('Failed to load note details', 'danger');
  }
};

/* ============================================================
   APPROVE
   ============================================================ */

window.lnAdminApproveNote = async function (docId) {
  const optionalFeedback = await _lnAsk({
    title: 'Approve lesson note',
    label: 'Message to teacher (optional)',
    placeholder: 'Leave blank to approve without a message',
    confirmText: 'Approve note'
  });

  /* Dismissed dialog returns null: the admin backed out */
  if (optionalFeedback === null) return;

  try {
    const ref = window.db.collection('lesson_notes').doc(docId);
    const snap = await ref.get();
    if (!snap.exists) { window.showToast?.('Note not found', 'danger'); return; }
    if (snap.data().status !== 'pending') {
      window.showToast?.('Note is no longer pending', 'warning');
      return;
    }

    await ref.update({
      status:          'approved',
      approvedAt:      firebase.firestore.FieldValue.serverTimestamp(),
      approvedBy:      window.auth.currentUser.uid,
      reviewedBy:      window.auth.currentUser.uid,
      reviewedByName:  window.auth.currentUser.email,
      adminFeedback:   optionalFeedback.trim() || null,
      updatedAt:       firebase.firestore.FieldValue.serverTimestamp(),
    });

    /* Audit trail */
    await _lnWriteAudit('approve_lesson_note', docId, snap.data());

    window.showToast?.('Lesson note approved', 'success');

    /* Update cache + re-render */
    _lnAdminUpdateCache(docId, { status: 'approved' });
    window.lnAdminApplyFilters();

  } catch (error) {
    console.error('❌ lnAdminApproveNote error:', error);
    window.showToast?.(`Failed to approve note: ${error.message}`, 'danger');
  }
};

/* ============================================================
   REJECT
   ============================================================ */

window.lnAdminRejectNote = async function (docId) {
  const reason = await _lnAsk({
    title: 'Reject lesson note',
    label: 'Reason for rejection (the teacher will see this)',
    placeholder: 'Explain what needs to change',
    required: true,
    danger: true,
    confirmText: 'Reject note'
  });

  if (!reason || !reason.trim()) {
    window.showToast?.('Rejection cancelled — a reason is required', 'info');
    return;
  }

  try {
    const ref  = window.db.collection('lesson_notes').doc(docId);
    const snap = await ref.get();
    if (!snap.exists) { window.showToast?.('Note not found', 'danger'); return; }
    if (snap.data().status !== 'pending') {
      window.showToast?.('Note is no longer pending', 'warning');
      return;
    }

    await ref.update({
      status:          'rejected',
      rejectedAt:      firebase.firestore.FieldValue.serverTimestamp(),
      rejectedBy:      window.auth.currentUser.uid,
      reviewedBy:      window.auth.currentUser.uid,
      reviewedByName:  window.auth.currentUser.email,
      adminFeedback:   reason.trim(),
      updatedAt:       firebase.firestore.FieldValue.serverTimestamp(),
    });

    /* Audit trail */
    await _lnWriteAudit('reject_lesson_note', docId, snap.data());

    window.showToast?.('Lesson note rejected. Teacher can now edit and resubmit.', 'success', 6000);

    /* Update cache + re-render */
    _lnAdminUpdateCache(docId, { status: 'rejected', adminFeedback: reason.trim() });
    window.lnAdminApplyFilters();

  } catch (error) {
    console.error('❌ lnAdminRejectNote error:', error);
    window.showToast?.(`Failed to reject note: ${error.message}`, 'danger');
  }
};

/* ============================================================
   PRINT
   ============================================================ */

window.lnAdminPrintNote = async function (docId) {
  try {
    const d = await _lnGetNote(docId);
    if (!d) { window.showToast?.('Note not found', 'danger'); return; }

    const fields = [
      ['Subject',             d.subject],
      ['Topic',               d.topic],
      ['Sub-topic',           d.subtopic],
      ['Learning Objectives', d.learningObjectives],
      ['Resources',           d.resources],
      ['Introduction',        d.introduction],
      ['Development',         d.development],
      ['Conclusion',          d.conclusion],
      ['Assessment',          d.assessment],
      ['Assignment',          d.assignment],
    ];

    const fieldBlocks = fields
      .filter(([, v]) => v && v.trim())
      .map(([label, val]) => `
        <section class="field">
          <h3>${label}</h3>
          <p>${_esc(val).replace(/\n/g, '<br>')}</p>
        </section>
      `).join('');

    const statusLabel = (d.status || 'unknown');
    const statusText = statusLabel.charAt(0).toUpperCase() + statusLabel.slice(1);
    const origin = window.location.origin;

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Lesson note - ${_esc(d.teacherName || '')} - Week ${d.weekNumber || ''}</title>
  <style>

    @page { size: A4; margin: 16mm 15mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font-family: Arial, sans-serif; font-size: 10.5pt; line-height: 1.45; color: #171a3b; }

    .masthead { display: flex; align-items: center; gap: 12pt; padding-bottom: 10pt; border-bottom: 2pt solid #15173a; }
    .masthead img { width: 17mm; height: 17mm; object-fit: contain; }
    .masthead h1 { font-family: Arial, sans-serif; font-size: 17pt; font-weight: 650; letter-spacing: -.01em; line-height: 1.15; }
    .masthead p { font-size: 10pt; color: #474b6b; margin-top: 1pt; }
    .doc-title { display: flex; align-items: baseline; justify-content: space-between; gap: 12pt; margin: 11pt 0 8pt; }
    .doc-title h2 { font-family: Arial, sans-serif; font-size: 15pt; font-weight: 650; letter-spacing: -.01em; }
    .chip { display: inline-block; padding: 1pt 9pt; border: 1pt solid currentColor; border-radius: 99pt; font-size: 9.5pt; font-weight: 700; }
    .chip.approved { color: #12795a; background: #e4f4ec; }
    .chip.pending  { color: #8f5600; background: #fcf1d9; }
    .chip.rejected { color: #c0262f; background: #fcebed; }
    .chip.draft, .chip.unknown { color: #474b6b; background: #eef0f6; }

    .meta { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5pt 16pt; margin-bottom: 11pt; padding: 9pt 11pt; background: #f3f4f9; border: .75pt solid #cdd0e0; border-radius: 5pt; }
    .meta div span { display: block; font-size: 8.5pt; color: #666a88; }
    .meta div strong { font-size: 10.5pt; font-weight: 650; overflow-wrap: anywhere; }

    .alert { margin-bottom: 12pt; padding: 8pt 11pt; background: #fcebed; border: .75pt solid #f3c4c8; border-radius: 5pt; font-size: 10pt; color: #7a1a21; }
    .alert strong { color: #c0262f; }

    .field { padding: 5.5pt 0; border-bottom: .75pt solid #e3e5ee; break-inside: avoid; }
    .field:last-of-type { border-bottom: 0; }
    .field h3 { font-size: 8.5pt; font-weight: 700; letter-spacing: .03em; text-transform: uppercase; color: #3a3da0; margin-bottom: 2pt; }
    .field p { font-size: 10.5pt; overflow-wrap: anywhere; }

    .foot { display: flex; justify-content: space-between; margin-top: 16pt; padding-top: 7pt; border-top: .75pt solid #cdd0e0; font-size: 8.5pt; color: #666a88; }
  </style>
</head>
<body>

  <header class="masthead">
    <img src="${origin}/icons/crest-144.png" alt="">
    <div>
      <h1>Fahmid Nursery &amp; Primary School</h1>
      <p>Academic Excellence; Our Duty, Our Right</p>
    </div>
  </header>

  <div class="doc-title">
    <h2>Weekly lesson note</h2>
    <span class="chip ${_esc(statusLabel)}">${_esc(statusText)}</span>
  </div>

  <div class="meta">
    <div><span>Teacher</span><strong>${_esc(d.teacherName || '-')}</strong></div>
    <div><span>Class</span><strong>${_esc(d.className || '-')}</strong></div>
    <div><span>Session</span><strong>${_esc(d.session || '-')}</strong></div>
    <div><span>Term</span><strong>${_esc(d.term || '-')}</strong></div>
    <div><span>Week</span><strong>${_esc(d.weekNumber || '-')}</strong></div>
    <div><span>Version</span><strong>${_esc(d.version || 1)}</strong></div>
  </div>

  ${d.status === 'rejected' && d.adminFeedback ? `
    <div class="alert"><strong>Rejection reason:</strong> ${_esc(d.adminFeedback)}</div>
  ` : ''}

  ${fieldBlocks || '<p>No content recorded.</p>'}

  <div class="foot">
    <span>Printed ${new Date().toLocaleString('en-GB')}</span>
    <span>Fahmid Nursery &amp; Primary School</span>
  </div>

</body>
</html>`;

    const win = window.open('', '_blank', 'width=900,height=720,scrollbars=yes');
    if (!win) { window.showToast?.('Please allow popups to print notes', 'warning'); return; }

    win.document.write(html);
    win.document.close();

    /* Wait for the crest image before printing */
    const doPrint = () => {
      try { win.focus(); win.print(); }
      catch (e) { console.warn('Auto-print skipped:', e); }
    };
    const ready = (win.document.fonts && win.document.fonts.ready) ? win.document.fonts.ready : Promise.resolve();
    Promise.race([ready, new Promise(r => setTimeout(r, 2500))]).then(() => setTimeout(doPrint, 250));

  } catch (error) {
    console.error('❌ lnAdminPrintNote error:', error);
    window.showToast?.('Failed to load note for printing', 'danger');
  }
};

/* ============================================================
   PRIVATE HELPERS
   ============================================================ */

/** Update the in-memory cache after an approve/reject */
function _lnAdminUpdateCache(docId, patch) {
  if (!window._lnAdminAllNotes) return;
  const idx = window._lnAdminAllNotes.findIndex(n => n.id === docId);
  if (idx !== -1) {
    window._lnAdminAllNotes[idx] = { ...window._lnAdminAllNotes[idx], ...patch };
  }
}

/** Write an entry to admin audit_log (mirrors deleteItem pattern) */
async function _lnWriteAudit(action, docId, noteData) {
  try {
    await window.db.collection('audit_log').add({
      action,
      collection: 'lesson_notes',
      documentId:        docId,
      performedBy:       window.auth.currentUser.uid,
      performedByEmail:  window.auth.currentUser.email,
      timestamp:         firebase.firestore.FieldValue.serverTimestamp(),
      userAgent:         navigator.userAgent,
      changes: {
        teacherName: noteData.teacherName || 'Unknown',
        className:   noteData.className   || 'Unknown',
        subject:     noteData.subject     || '-',
        term:        noteData.term        || '-',
        weekNumber:  noteData.weekNumber  || '-',
        session:     noteData.session     || '-',
      }
    });
  } catch (e) {
    /* Audit failure must never block the main action */
    console.warn('⚠️ Audit log write failed:', e.message);
  }
}

/** Safe HTML escaping */
function _esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

console.log('✅ lesson-notes-admin.js loaded');
