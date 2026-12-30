/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Teacher Portal JavaScript - DEBUGGED & FIXED
 * 
 * @version 8.1.0 - RACE CONDITIONS FIXED
 * @date 2026-01-08
 *
 * FIXES:
 * - Race condition in data loading resolved
 * - Initialization order corrected
 * - Defensive checks added for all data access
 * - Proper loading state management
 */
'use strict';

const db = window.db;
const auth = window.auth;

/* ========================================
   TOAST FALLBACK
   teacher.html does not load script.js, so window.showToast was undefined and
   every `window.showToast?.()` call (save success, errors, submit feedback)
   silently did nothing. Define a self-contained version here.
======================================== */
if (typeof window.showToast !== 'function') {
  window.showToast = function (message, type = 'info', duration = 4000) {
    const render = () => {
      let container = document.getElementById('toast-container');
      if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        container.setAttribute('aria-live', 'polite');
        document.body.appendChild(container);
      }
      // Always position inline so it works regardless of which stylesheet loaded
      container.style.cssText = 'position:fixed;top:16px;right:16px;z-index:99999;display:flex;flex-direction:column;gap:10px;max-width:min(420px,calc(100vw - 32px));pointer-events:none;';

      const colors = {
        success: ['#f1f8f4', '#4caf50', '#2e7d32', 'circle-check'],
        danger:  ['#fef2f2', '#f44336', '#c62828', 'circle-x'],
        warning: ['#fff9f0', '#ff9800', '#e65100', 'triangle-alert'],
        info:    ['#f0f8ff', '#2196F3', '#1565c0', 'info']
      };
      const [bg, border, fg, iconName] = colors[type] || colors.info;

      // The same message already on screen is not added again: its timer just starts over.
      const key = `${type}|${message}`;
      const same = Array.from(container.children).find(t => t.dataset.key === key);
      if (same) { same.restartTimer(duration); return; }

      const toast = document.createElement('div');
      toast.dataset.key = key;
      toast.className = `toast toast-${type} show`;
      toast.setAttribute('role', 'alert');
      toast.style.cssText = `display:flex;gap:10px;align-items:flex-start;background:${bg};color:${fg};` +
        `border-left:4px solid ${border};border-radius:8px;padding:12px 16px;font-size:14px;line-height:1.4;` +
        'box-shadow:0 6px 20px rgba(0,0,0,.15);pointer-events:auto;white-space:pre-line;opacity:1;transform:none;';

      const ic = document.createElement('span');
      ic.style.cssText = 'flex-shrink:0;display:inline-flex;align-items:center;height:1.4em;';
      ic.innerHTML = `<i data-lucide="${iconName}" style="width:18px;height:18px;" aria-hidden="true"></i>`;
      const msg = document.createElement('span');
      msg.textContent = message;
      toast.appendChild(ic);
      toast.appendChild(msg);
      toast.addEventListener('click', () => toast.remove());
      container.appendChild(toast);
      try { if (window.lucide) window.lucide.createIcons({ nodes: Array.from(ic.querySelectorAll('[data-lucide]')) }); } catch (_) { /* icon is decoration only */ }

      let fadeTimer, removeTimer;
      toast.restartTimer = (ms) => {
        clearTimeout(fadeTimer);
        clearTimeout(removeTimer);
        toast.style.opacity = '1';
        fadeTimer = setTimeout(() => { toast.style.transition = 'opacity .3s'; toast.style.opacity = '0'; }, Math.max(500, ms - 300));
        removeTimer = setTimeout(() => toast.remove(), Math.max(800, ms));
      };
      toast.restartTimer(duration);
    };
    if (document.body) render();
    else document.addEventListener('DOMContentLoaded', render, { once: true });
  };
}

let currentUser = null;
let teacherName = null;
let assignedClasses = [];
let allPupils = [];
let allSubjects = [];

// FIXED: Add initialization state flags
let dataLoaded = false;
let isLoadingData = false;

/* ======================================== 
   INITIALIZATION WITH PROPER ORDER
======================================== */

/**
 * FIXED: Teacher Portal Initialization with Guaranteed Data Load
 * Replace the initialization block at the top of teacher.js (lines 15-32)
 */

window.checkRole('teacher')
  .then(async user => {
    currentUser = user;
    window.currentUser = user;
    const info = document.getElementById('teacher-info');
    if (info) {
      try {
        const teacherDoc = await db.collection('teachers').doc(user.uid).get();
        teacherName = teacherDoc.exists ? (teacherDoc.data().name || user.email) : user.email;
        info.innerHTML = `Logged in as:<br><strong>${teacherName}</strong>`;
      } catch (e) {
        teacherName = user.email;
        info.innerHTML = `Logged in as:<br><strong>${user.email}</strong>`;
      }
    }
    
    try {
      console.log('Starting teacher data load...');
      isLoadingData = true;
      await loadAssignedClasses();
      console.log('✓ Classes loaded:', assignedClasses.length);
      await loadSubjects();
      console.log('✓ Subjects loaded:', allSubjects.length);
      dataLoaded = true;
      isLoadingData = false;
      console.log('✓ All teacher data loaded successfully');
      initTeacherPortal();
    } catch (error) {
      console.error('❌ Failed to load teacher data:', error);
      isLoadingData = false;
      dataLoaded = false;
      window.showToast?.(
        'Failed to load your teaching data. Please refresh the page.',
        'danger',
        10000
      );
      showSection('dashboard');
    }
  })
  .catch(err => {
    console.error('Authentication check failed:', err);
  });
  
document.getElementById('teacher-logout')?.addEventListener('click', e => {
  e.preventDefault();
  window.logout();
});

/* ======================================== 
   DATA LOADING WITH STATE MANAGEMENT
======================================== */

async function loadAssignedClasses() {
  if (!currentUser) {
    console.warn('loadAssignedClasses called before user is set');
    return;
  }
  
  try {
    const snap = await db.collection('classes')
      .where('teacherId', '==', currentUser.uid)
      .get();
    
    assignedClasses = snap.docs.map(doc => ({
      id: doc.id,
      name: doc.data().name || 'Unnamed Class',
      subjects: Array.isArray(doc.data().subjects) ? doc.data().subjects : []
    }));
    
    assignedClasses.sort((a, b) => a.name.localeCompare(b.name));
    
    if (assignedClasses.length === 0) {
      window.showToast?.('No classes assigned yet. Contact admin.', 'warning', 8000);
      allPupils = [];
      allSubjects = [];
      return;
    }
    
    // Collect all unique subjects from assigned classes
    const subjectSet = new Set();
    assignedClasses.forEach(cls => {
      if (Array.isArray(cls.subjects)) {
        cls.subjects.forEach(subject => subjectSet.add(subject));
      }
    });
    allSubjects = Array.from(subjectSet).sort();
    
    // Load pupils with explicit alumni exclusion
    const classIds = assignedClasses.map(c => c.id);
    allPupils = [];

    for (let i = 0; i < classIds.length; i += 10) {
      const batch = classIds.slice(i, i + 10);

      const pupilsSnap = await db.collection('pupils')
        .where('class.id', 'in', batch)
        .get();

      const batchPupils = pupilsSnap.docs
        .map(doc => ({ id: doc.id, ...doc.data() }))
        .filter(p => p.status !== 'alumni'); // safely excludes alumni

      allPupils = allPupils.concat(batchPupils);
    }
    
    allPupils.sort((a, b) => (a.name || '').localeCompare(b.name || ''));

// EXPOSE TO WINDOW so attendance-teacher-ui.js and other modules can access
window.assignedClasses = assignedClasses;
window.allPupils = allPupils;
window.allSubjects = allSubjects;

console.log(`✓ Loaded ${assignedClasses.length} class(es), ${allPupils.length} pupil(s), ${allSubjects.length} subject(s)`);
    
  } catch (err) {
    console.error('Error loading assigned classes:', err);
    window.handleError?.(err, 'Failed to load your classes');
    assignedClasses = [];
    allPupils = [];
    allSubjects = [];
    window.assignedClasses = [];
    window.allPupils = [];
    window.allSubjects = [];
    throw err;
  }
}

async function loadSubjects() {
  // Subjects are loaded from assigned classes in loadAssignedClasses()
  console.log('✓ Subjects loaded from assigned classes:', allSubjects.length);
}

/* ======================================== 
   DEFENSIVE DATA ACCESS HELPERS
======================================== */

function ensureDataLoaded(functionName) {
  if (isLoadingData) {
    console.log(`${functionName} called while data is loading - please wait`);
    window.showToast?.('Loading data, please wait...', 'info', 2000);
    return false;
  }
  
  if (!dataLoaded) {
    console.warn(`${functionName} called before data is loaded`);
    window.showToast?.('Data not loaded yet. Please refresh the page.', 'warning');
    return false;
  }
  
  return true;
}

function getValidPupils() {
  if (!ensureDataLoaded('getValidPupils')) return [];
  return Array.isArray(allPupils) ? allPupils : [];
}

function getValidClasses() {
  if (!ensureDataLoaded('getValidClasses')) return [];
  return Array.isArray(assignedClasses) ? assignedClasses : [];
}

function getValidSubjects() {
  if (!ensureDataLoaded('getValidSubjects')) return [];
  return Array.isArray(allSubjects) ? allSubjects : [];
}

/**
 * ✅ NEW: Religion-based subject applicability check.
 * Returns false only when the subject is the Religious Studies variant
 * that conflicts with the pupil's religion — true for everything else,
 * including when religion is unset (fail-open, so nothing breaks for
 * pupils whose religion hasn't been set yet).
 */
function isSubjectApplicableToPupil(subject, pupilReligion) {
  const s = (subject || '').toLowerCase();
  const religion = (pupilReligion || '').trim().toLowerCase();

  const isChristianRS = s.includes('christian religious') || s === 'crs' || s === 'crk' || s.includes('bible knowledge');
  const isIslamicRS   = s.includes('islamic religious')   || s === 'irs' || s === 'irk' || s.includes('islamic studies');

  if (!isChristianRS && !isIslamicRS) return true; // not a religion subject at all

  if (religion === 'muslim' || religion === 'islam') {
    return !isChristianRS; // Muslim pupils excluded from Christian RS
  }
  if (religion === 'christian' || religion === 'christianity') {
    return !isIslamicRS; // Christian pupils excluded from Islamic RS
  }

  // Religion unset — don't hide either subject, admin/teacher hasn't specified
  return true;
}

window.isSubjectApplicableToPupil = isSubjectApplicableToPupil;

/* ======================================== 
   PAGINATION WITH DEFENSIVE CHECKS
======================================== */

function paginateTable(data, tbodyId, itemsPerPage = 20, renderRowCallback) {
  const table = document.getElementById(tbodyId);
  const tbody = table ? table.querySelector('tbody') : null;

  if (!tbody) {
    console.error(`paginateTable: no tbody found inside #${tbodyId}`);
    return;
  }

  if (!Array.isArray(data)) {
    console.error('paginateTable: data must be an array');
    tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; color: var(--color-danger);">Invalid data format</td></tr>';
    return;
  }

  // Sanitize ID so hyphens don't break the JS function name
  const safeFuncKey = tbodyId.replace(/[^a-zA-Z0-9_]/g, '_');
  const paginationFuncName = `changePage_${safeFuncKey}`;

  // Clean up old pagination function to prevent memory leaks
  if (window[paginationFuncName]) {
    delete window[paginationFuncName];
  }

  let currentPage = 1;
  const totalPages = Math.ceil(data.length / itemsPerPage) || 1;

  function renderPage(page) {
    tbody.innerHTML = '';

    if (page < 1) page = 1;
    if (page > totalPages) page = totalPages;

    const start = (page - 1) * itemsPerPage;
    const pageData = data.slice(start, start + itemsPerPage);

    if (pageData.length === 0) {
      tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; padding: var(--space-xl); color: var(--color-gray-600);">No data available</td></tr>';
      updatePaginationControls(1, 1);
      return;
    }

    pageData.forEach(item => {
      try {
        renderRowCallback(item, tbody);
      } catch (error) {
        console.error('Error rendering row:', error);
      }
    });

    updatePaginationControls(page, totalPages);
  }

  function updatePaginationControls(page, total) {
    const tableEl = tbody.parentElement;
    if (!tableEl || !tableEl.parentElement) return;

    const container = tableEl.parentElement;
    let paginationContainer = container.querySelector(`#pagination-${safeFuncKey}`);

    if (!paginationContainer) {
      paginationContainer = document.createElement('div');
      paginationContainer.className = 'pagination';
      paginationContainer.id = `pagination-${safeFuncKey}`;
      container.appendChild(paginationContainer);
    }

    paginationContainer.style.cssText = `
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 12px;
      padding: 16px 0;
      flex-wrap: wrap;
    `;

    if (total <= 1) {
      paginationContainer.innerHTML = '';
      paginationContainer.style.display = 'none';
      return;
    }

    paginationContainer.style.display = 'flex';

    // Use data attributes + addEventListener — avoids hyphen identifier crash
    paginationContainer.innerHTML = `
      <button
        class="pagination-prev"
        ${page === 1 ? 'disabled' : ''}
        aria-label="Previous page"
        style="padding:6px 16px; border:1.5px solid #e2e8f0; background:${page === 1 ? '#f8fafc' : 'white'}; border-radius:8px; cursor:${page === 1 ? 'not-allowed' : 'pointer'}; color:${page === 1 ? '#94a3b8' : '#0f172a'}; font-weight:600; font-size:0.875rem;">
        ← Prev
      </button>
      <span
        class="page-info"
        role="status"
        aria-live="polite"
        style="font-size:0.875rem; color:#64748b; font-weight:500; white-space:nowrap;">
        Page ${page} of ${total}
      </span>
      <button
        class="pagination-next"
        ${page === total ? 'disabled' : ''}
        aria-label="Next page"
        style="padding:6px 16px; border:1.5px solid #e2e8f0; background:${page === total ? '#f8fafc' : 'white'}; border-radius:8px; cursor:${page === total ? 'not-allowed' : 'pointer'}; color:${page === total ? '#94a3b8' : '#0f172a'}; font-weight:600; font-size:0.875rem;">
        Next →
      </button>
    `;

    const prevBtn = paginationContainer.querySelector('.pagination-prev');
    const nextBtn = paginationContainer.querySelector('.pagination-next');

    if (prevBtn && page > 1) {
      prevBtn.addEventListener('click', function () {
        window[paginationFuncName](currentPage - 1);
      });
    }

    if (nextBtn && page < total) {
      nextBtn.addEventListener('click', function () {
        window[paginationFuncName](currentPage + 1);
      });
    }
  }

  window[paginationFuncName] = function (newPage) {
    if (newPage < 1 || newPage > totalPages) return;
    currentPage = newPage;
    renderPage(currentPage);
  };

  renderPage(1);
  console.log(`✓ Pagination initialized for ${tbodyId} (${data.length} items, ${totalPages} pages)`);
}

/* ======================================== 
   SECTION NAVIGATION WITH SAFETY CHECKS
======================================== */

const sectionLoaders = window.sectionLoaders = {
  dashboard:       loadTeacherDashboard,
  'my-classes':    loadMyClassesSection,
  'enter-results': loadResultsSection,
  attendance:      loadAttendanceSection,
  'traits-skills': loadTraitsSection,
  remarks:         loadRemarksSection,
  promotions:      loadPromotionSection,
  timetable:       () => window.loadTeacherTimetable?.(),
  'lesson-notes':  () => window.loadLessonNotesSection?.()   // ← NEW
};

function showSection(sectionId) {
  if (!sectionId) {
    console.error('showSection called with no sectionId');
    return;
  }
  
  // FIXED: Check if data is loaded before showing sections
  if (!dataLoaded && sectionId !== 'dashboard') {
    window.showToast?.('Please wait for data to finish loading...', 'info', 3000);
    return;
  }
  
  document.querySelectorAll('.admin-card').forEach(card => card.style.display = 'none');

  // Reset result banners whenever navigating away from enter-results
  if (sectionId !== 'enter-results') {
    const bannersToReset = [
      'result-submission-controls',
      'result-locked-banner',
      'result-submission-status'
    ];
    bannersToReset.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
  }

  const section = document.getElementById(sectionId);
  if (section) {
    section.style.display = 'block';
  } else {
    console.warn(`Section ${sectionId} not found`);
  }
  
  document.querySelectorAll('.admin-sidebar a[data-section]').forEach(link => {
    link.classList.toggle('active', link.dataset.section === sectionId);
  });
  
  // FIXED: Safe loader execution
  if (typeof sectionLoaders[sectionId] === 'function') {
    try {
      sectionLoaders[sectionId]();
    } catch (error) {
      console.error(`Error loading section ${sectionId}:`, error);
      window.showToast?.(`Failed to load ${sectionId}`, 'danger');
    }
  }
  
  // Close mobile sidebar
  const sidebar = document.getElementById('teacher-sidebar');
  const hamburger = document.getElementById('hamburger');
  if (sidebar?.classList.contains('active')) {
    sidebar.classList.remove('active');
    hamburger?.classList.remove('active');
    hamburger?.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
  }
}

/* ======================================== 
   HAMBURGER MENU FOR MOBILE - FIXED VERSION
======================================== */

// Named handlers stored at module scope so they can be removed on re-init
let _teacherOutsideClickHandler = null;
let _teacherKeydownHandler = null;
let _teacherResizeHandler = null;
let _teacherResizeTimer = null;

function initTeacherHamburger() {
  // HARD GUARD: Prevent any chance of double-setup
  if (window.teacherSidebarInitialized === true) {
    console.log('✓ Teacher hamburger already initialized, skipping');
    return;
  }

  const hamburger = document.getElementById('hamburger');
  const sidebar = document.getElementById('teacher-sidebar');

  if (!hamburger || !sidebar) {
    console.warn('⚠️ Teacher hamburger or sidebar not found');
    console.log('Hamburger element:', hamburger);
    console.log('Sidebar element:', sidebar);
    return;
  }

  console.log('🔧 Initializing teacher hamburger menu...');

  // ── STEP 1: Remove ALL prior listeners on hamburger by cloning ──────────
  const freshHamburger = hamburger.cloneNode(true);
  hamburger.parentNode.replaceChild(freshHamburger, hamburger);

  // ── STEP 2: Remove any previously attached document-level handlers ───────
  if (_teacherOutsideClickHandler) {
    document.removeEventListener('click', _teacherOutsideClickHandler);
    _teacherOutsideClickHandler = null;
  }
  if (_teacherKeydownHandler) {
    document.removeEventListener('keydown', _teacherKeydownHandler);
    _teacherKeydownHandler = null;
  }
  if (_teacherResizeHandler) {
    window.removeEventListener('resize', _teacherResizeHandler);
    _teacherResizeHandler = null;
  }
  clearTimeout(_teacherResizeTimer);

  // ── STEP 3: Helper functions using fresh lookups (no stale closures) ─────
  function closeSidebar() {
    const sb = document.getElementById('teacher-sidebar');
    const hb = document.getElementById('hamburger');
    if (!sb || !hb) return;
    sb.classList.remove('active');
    hb.classList.remove('active');
    hb.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
  }

  // ── STEP 4: Attach hamburger click listener to the CLONED element ────────
  freshHamburger.addEventListener('click', function (e) {
    e.stopPropagation();
    const sb = document.getElementById('teacher-sidebar');
    const hb = document.getElementById('hamburger');
    if (!sb || !hb) return;

    const isActive = sb.classList.toggle('active');
    hb.classList.toggle('active', isActive);
    hb.setAttribute('aria-expanded', String(isActive));
    document.body.style.overflow = isActive ? 'hidden' : '';

    console.log('📱 Teacher sidebar toggled:', isActive ? 'OPEN' : 'CLOSED');
  });
  console.log('✓ Click listener attached to hamburger');

  // ── STEP 5: Outside-click handler (named so it can be removed later) ─────
  _teacherOutsideClickHandler = function (e) {
    const sb = document.getElementById('teacher-sidebar');
    const hb = document.getElementById('hamburger');
    if (!sb || !hb) return;
    if (
      sb.classList.contains('active') &&
      !sb.contains(e.target) &&
      !hb.contains(e.target)
    ) {
      closeSidebar();
    }
  };
  document.addEventListener('click', _teacherOutsideClickHandler);

  // ── STEP 6: Navigation links close sidebar on mobile ─────────────────────
  sidebar.querySelectorAll('a[data-section]').forEach(link => {
    link.addEventListener('click', () => {
      if (window.innerWidth <= 1024) closeSidebar();
    });
  });

  // ── STEP 7: Escape key ────────────────────────────────────────────────────
  _teacherKeydownHandler = function (e) {
    if (e.key === 'Escape') {
      const sb = document.getElementById('teacher-sidebar');
      if (sb?.classList.contains('active')) {
        closeSidebar();
        document.getElementById('hamburger')?.focus();
      }
    }
  };
  document.addEventListener('keydown', _teacherKeydownHandler);

  // ── STEP 8: Resize handler ────────────────────────────────────────────────
  _teacherResizeHandler = function () {
    clearTimeout(_teacherResizeTimer);
    _teacherResizeTimer = setTimeout(() => {
      const sb = document.getElementById('teacher-sidebar');
      if (window.innerWidth > 1024 && sb?.classList.contains('active')) {
        closeSidebar();
      }
    }, 250);
  };
  window.addEventListener('resize', _teacherResizeHandler);

  // ── STEP 9: Set flag LAST ────────────────────────────────────────────────
  window.teacherSidebarInitialized = true;
  console.log('✅ Teacher hamburger menu initialized successfully');
}

// DON'T call initTeacherHamburger() here!
// It is called from initTeacherPortal() after data is fully loaded.
console.log('✓ Teacher hamburger function defined');

/* ======================================== 
   PORTAL INITIALIZATION
======================================== */

function initTeacherPortal() {
  if (!dataLoaded) {
    console.error('initTeacherPortal called before data loaded');
    return;
  }
  
  setupAllEventListeners();
  
  // CRITICAL FIX: Initialize hamburger HERE after DOM is fully loaded
  initTeacherHamburger();
  
  window.getCurrentSettings().then(settings => {
    // Set default term in all selects
    ['result-term', 'attendance-term', 'traits-term', 'remarks-term'].forEach(id => {
      const select = document.getElementById(id);
      if (select) select.value = settings.term;
    });
    
    showSection('dashboard');
    console.log('✓ Teacher portal ready (v8.1.0) - Current term:', settings.term);

    // Load targeted announcements for this teacher
    if (typeof window.loadAnnouncementsForUser === 'function' && currentUser) {
      window.loadAnnouncementsForUser(
        'teacher',
        currentUser.uid,
        null,
        'announcements-banner-container'
      );
    }
    
    // Setup sidebar navigation
    document.querySelectorAll('.admin-sidebar a[data-section]').forEach(link => {
      link.addEventListener('click', e => {
        e.preventDefault();
        const section = link.dataset.section;
        if (section) showSection(section);
      });
    });
  }).catch(error => {
    console.error('Failed to load settings:', error);
    showSection('dashboard');
  });
}

function setupAllEventListeners() {
  const saveResultsBtn   = document.getElementById('save-results-btn');
  const saveAttendanceBtn = document.getElementById('save-attendance-btn');
  const saveTraitsBtn    = document.getElementById('save-traits-btn');
  const saveRemarksBtn   = document.getElementById('save-remarks-btn');

  if (saveResultsBtn)    saveResultsBtn.addEventListener('click', saveAllResults);
  if (saveAttendanceBtn) saveAttendanceBtn.addEventListener('click', saveAllAttendance);
  if (saveTraitsBtn)     saveTraitsBtn.addEventListener('click', saveBulkTraitsAndSkills); // ✅ FIXED name
  if (saveRemarksBtn)    saveRemarksBtn.addEventListener('click', saveRemarks);

  const resultTerm    = document.getElementById('result-term');
  const resultSubject = document.getElementById('result-subject');
  if (resultTerm)    resultTerm.addEventListener('change', loadResultsTable);
  if (resultSubject) resultSubject.addEventListener('change', loadResultsTable);

  const traitsTerm = document.getElementById('traits-term');
  if (traitsTerm) traitsTerm.addEventListener('change', loadBulkTraitsTable);

  const traitsPupil = document.getElementById('traits-pupil');
  if (traitsPupil) traitsPupil.closest('.form-group')?.remove();

  initRemarksControls(); // Remarks pupil/term wiring lives in one place now

  const attendanceTerm = document.getElementById('attendance-term');
  if (attendanceTerm) attendanceTerm.addEventListener('change', () => {
    const loader = window.sectionLoaders?.['attendance'];
    if (typeof loader === 'function') loader();
    else loadAttendanceSection();
  });

  console.log('✓ All event listeners connected');
}

/* ======================================== 
   DASHBOARD WITH VALIDATION
======================================== */

function getTimeBasedGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function renderDashboardGreeting() {
  const greetingEl = document.getElementById('dashboard-greeting');
  if (!greetingEl) return;

  const greeting = getTimeBasedGreeting();
  const displayName = teacherName || 'Teacher';

  greetingEl.textContent = `${greeting}, ${displayName}`;
}

window.renderDashboardGreeting = renderDashboardGreeting;

async function loadTeacherDashboard() {
  renderDashboardGreeting();

  const classCountEl = document.getElementById('my-class-count');
  const pupilCountEl = document.getElementById('my-pupil-count');
  const headerClassCount = document.getElementById('header-class-count');
  const headerPupilCount = document.getElementById('header-pupil-count');
  
  const classes = getValidClasses();
  const pupils = getValidPupils();
  
  if (classCountEl) classCountEl.textContent = classes.length;
  if (pupilCountEl) pupilCountEl.textContent = pupils.length;
  if (headerClassCount) headerClassCount.textContent = classes.length;
  if (headerPupilCount) headerPupilCount.textContent = pupils.length;

  const emptyBox = document.getElementById('dashboard-empty');
  if (emptyBox) {
    emptyBox.hidden = classes.length > 0;
    emptyBox.innerHTML = classes.length ? '' : TeacherKit.empty({
      art: 'classes', compact: true, title: 'No class assigned yet',
      desc: 'Ask the school admin to assign you to a class. Your pupils and tasks will appear here.'
    });
    emptyBox.style.marginBottom = '1.5rem';
  }
}

/* ======================================== 
   MY CLASSES WITH VALIDATION
======================================== */

function loadMyClassesSection() {
  const table = document.getElementById('pupils-in-class-table');
  if (!table) {
    console.warn('pupils-in-class-table not found');
    return;
  }
  
  const tbody = table.querySelector('tbody');
  if (!tbody) {
    console.warn('tbody not found in pupils-in-class-table');
    return;
  }
  
  const classes = getValidClasses();
  const pupils = getValidPupils();
  
  AdminUI.paginate({
    target: tbody, items: classes.length ? pupils : [], pageSize: 20, label: 'pupils',
    empty: classes.length
      ? { art: 'people', title: 'No pupils yet', desc: 'Pupils will appear here once the admin adds them to your class.' }
      : { art: 'classes', title: 'No class assigned yet', desc: 'Ask the school admin to assign you to a class.' },
    render: pupil => `<tr>
      <td data-label="Pupil Name">${AdminUI.esc(pupil.name || 'Unknown')}</td>
      <td data-label="Gender">${AdminUI.esc(pupil.gender || '-')}</td>
      <td data-label="Admission No">${AdminUI.esc(pupil.admissionNo || '-')}</td>
    </tr>`
  });
}

/* ======================================== 
   RESULTS 
======================================== */

/* ======================================== 
   RESULTS AUTOSAVE (prevents lost work on
   pagination or page refresh)
======================================== */

// Holds every pupil's typed-but-not-yet-saved scores for the class/term/
// subject currently on screen. Rebuilt each time loadResultsTable() runs.
let resultsEditBuffer = {};

// Identifies which browser-storage slot belongs to the current
// class + term + subject combination
let currentResultsStorageKey = null;

// True while the table on screen is locked (pending, approved or admin-locked).
// New pages of pupils must respect it, otherwise "Next" gives editable boxes.
let resultsInputsLocked = false;

// Incremented on every table load so a slow, older load can never overwrite a newer one
let resultsLoadSeq = 0;

// ── Draft score documents ─────────────────────────────────────────────────
// Drafts used to be stored as  pupilId_term_subject  with no session, so a new
// session's draft reused (and overwrote) the previous session's document.
// New drafts are stored as  pupilId_session_term_subject.  A draft saved the old
// way for the CURRENT session keeps using its existing document (so we never end
// up with two drafts for one pupil, which the admin approval would both pick up),
// and drafts from older sessions are left completely untouched.
const resultsDraft = {
  _seg(v) { return String(v ?? '').replace(/\//g, '-'); },
  newId(pupilId, session, term, subject) {
    return `${pupilId}_${this._seg(session)}_${this._seg(term)}_${this._seg(subject)}`;
  },
  legacyId(pupilId, term, subject) {
    return `${pupilId}_${this._seg(term)}_${this._seg(subject)}`;
  },
  // screen = true is for drawing a table and may reuse a saved copy; sending and saving read live
  async find(pupilId, session, term, subject, screen) {
    const read = id => screen
      ? window.TeacherData.doc('results_draft', id, window.TeacherData.TTL.entry)
      : db.collection('results_draft').doc(id).get();
    const nid = this.newId(pupilId, session, term, subject);
    const fresh = await read(nid);
    if (fresh.exists) return { id: nid, data: fresh.data() };
    const lid = this.legacyId(pupilId, term, subject);
    const old = await read(lid);
    if (old.exists && old.data().session === session) return { id: lid, data: old.data() };
    return { id: nid, data: null };
  }
};
window.resultsDraft = resultsDraft;

// pupilId -> id of the draft document to write to, for the table on screen
let resultsDraftIds = {};

// Formats a Firestore Timestamp, Date, number or ISO string. Never throws, so a
// strange or still-pending timestamp can no longer break the lock/banners check
// (which used to fall back to "editable").
function _fmtResultsDate(ts, withTime) {
  try {
    const d = ts && typeof ts.toDate === 'function' ? ts.toDate()
            : ts instanceof Date ? ts
            : (typeof ts === 'number' || (typeof ts === 'string' && ts)) ? new Date(ts)
            : null;
    if (!d || isNaN(d.getTime())) return 'Unknown';
    const opts = { year: 'numeric', month: 'long', day: 'numeric' };
    if (withTime) { opts.hour = '2-digit'; opts.minute = '2-digit'; }
    return d.toLocaleDateString('en-GB', opts);
  } catch (e) {
    return 'Unknown';
  }
}

function _escResultsHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function getResultsStorageKey(classId, term, subject) {
  return `fahmid_results_draft_${currentUser?.uid || 'anon'}_${classId}_${term}_${subject}`;
}

function saveResultsBufferToStorage() {
  if (!currentResultsStorageKey) return;
  try {
    localStorage.setItem(currentResultsStorageKey, JSON.stringify(resultsEditBuffer));
  } catch (e) {
    console.warn('Could not save results draft to local storage:', e);
  }
}

function loadResultsBufferFromStorage(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    console.warn('Could not read results draft from local storage:', e);
    return {};
  }
}

function clearResultsBufferStorage() {
  if (!currentResultsStorageKey) return;
  try {
    localStorage.removeItem(currentResultsStorageKey);
  } catch (e) {}
}

function loadResultsSection() {
  if (!ensureDataLoaded('loadResultsSection')) return;

  const classSelect = document.getElementById('result-class');
  const classGroupEl = document.getElementById('result-class-group');

  if (!classSelect) return;

  const classes = getValidClasses();

  if (!classes.length) {
    if (classGroupEl) classGroupEl.style.display = 'none';
    loadResultsTable();
    return;
  }

  // Rebuild options
  classSelect.innerHTML = '<option value="">-- Select Class --</option>';
  classes.forEach(cls => {
    const opt = document.createElement('option');
    opt.value = cls.id;
    opt.textContent = cls.name;
    classSelect.appendChild(opt);
  });

  // Auto-select single class OR show selector for multi-class
  if (classes.length === 1) {
    classSelect.value = classes[0].id;
    if (classGroupEl) classGroupEl.style.display = 'none';
} else {
    classSelect.value = classes[0].id;  // ← auto-select first class
    if (classGroupEl) classGroupEl.style.display = '';
}

const currentValue = classSelect.value;  // will be classes[0].id in both cases
const freshClassSelect = classSelect.cloneNode(true);
classSelect.parentNode.replaceChild(freshClassSelect, classSelect);
freshClassSelect.value = currentValue;   // restore on clone

freshClassSelect.addEventListener('change', function () {
    populateSubjectsForClass(this.value);
    checkResultLockStatus();
    loadResultsTable();
});

populateSubjectsForClass(freshClassSelect.value);  // now always has a valid value
loadResultsTable();
}

function populateSubjectsForClass(classId) {
    const subjectSelect = document.getElementById('result-subject');
    if (!subjectSelect) return;

    subjectSelect.innerHTML = '<option value="">-- Select Subject --</option>';

    if (!classId) return;

    const cls = assignedClasses.find(c => c.id === classId);

    if (!cls) {
        console.warn('populateSubjectsForClass: class not found for id:', classId);
        return;
    }

    const subjects = Array.isArray(cls.subjects) ? cls.subjects : [];

    if (subjects.length === 0) {
        console.warn('populateSubjectsForClass: class has no subjects:', cls.name);
        window.showToast?.(`No subjects assigned to ${cls.name}. Contact admin.`, 'warning', 5000);
        return;
    }

    subjects.forEach(subject => {
        const opt = document.createElement('option');
        opt.value = subject;
        opt.textContent = subject;
        subjectSelect.appendChild(opt);
    });

    console.log(`✓ Populated ${subjects.length} subject(s) for ${cls.name}`);
}

async function loadResultsTable() {
  const container = document.getElementById('results-entry-table-container');
  const saveBtn = document.getElementById('save-results-btn');
  const term = document.getElementById('result-term')?.value;
  const subject = document.getElementById('result-subject')?.value;
  const classSelect = document.getElementById('result-class');
  const selectedClassId = classSelect?.value;
  
  if (!container || !term || !subject || !selectedClassId) {
    if (container) {
      const cls = assignedClasses.find(c => c.id === selectedClassId);
      container.innerHTML = TeacherKit.empty(
        !assignedClasses.length ? { art: 'classes', title: 'No class assigned yet', desc: 'You can enter results once the admin assigns you to a class.' }
        : cls && !(cls.subjects || []).length ? { art: 'book', title: 'No subjects for this class', desc: 'Ask the school admin to add subjects to this class.' }
        : { art: 'notes', title: 'Choose a subject', desc: 'Pick a term and subject above to start entering scores.' });
    }
    if (saveBtn) saveBtn.hidden = true;
    currentResultsStorageKey = null;
    return;
  }

  // Every autosave is tied to this exact class + term + subject
  currentResultsStorageKey = getResultsStorageKey(selectedClassId, term, subject);
  const loadSeq = ++resultsLoadSeq;
  resultsInputsLocked = false;

  const classFilteredPupils = allPupils.filter(p => {
    if (p.class?.id !== selectedClassId) return false;
    return window.isSubjectApplicableToPupil
      ? window.isSubjectApplicableToPupil(subject, p.religion)
      : true;
  });

  if (classFilteredPupils.length === 0) {
    container.innerHTML = TeacherKit.empty({ art: 'people', title: 'No pupils for this subject', desc: 'No pupil in this class takes this subject yet.' });
    if (saveBtn) saveBtn.hidden = true;
    return;
  }
  
  // ── SKELETON LOADER ──────────────────────────────────────────────────────
  // Same cards, same info bar: only the scores shimmer until they arrive.
  const skField = (label, max, extra) => `
    <div class="tp-result-card__field">
      <label class="tp-result-card__label">${label} <span class="tp-result-card__max">(max ${max})</span></label>
      <input type="number" class="tp-result-card__input${extra || ''}" disabled tabindex="-1">
    </div>`;
  container.innerHTML = `
    <div class="tp-ca-info-bar">
      <strong>CA Breakdown:</strong> Assignment (max 10) + Mid-term (max 20) + Project (max 10) = CA Total (40).
      The system auto-calculates the CA Total as you type. Exam is entered separately (max 60).
    </div>
    <div id="results-cards-container" class="tp-result-cards tp-loading" aria-busy="true" aria-label="Loading results">
      ${classFilteredPupils.map(pupil => `
        <div class="tp-result-card">
          <div class="tp-result-card__name">${_escResultsHtml(pupil.name)}</div>
          <div class="tp-result-card__ca-grid">
            ${skField('ASSIGNMENT', 10)}${skField('MID-TERM', 20)}${skField('PROJECT', 10)}
          </div>
          <div class="tp-result-card__totals">
            <div class="tp-result-card__ca-total">
              <span class="tp-result-card__total-label">CA TOTAL (AUTO)</span>
              <span class="tp-result-card__total-value tp-result-card__total-value--ca">${TeacherKit.sk(1.5)}</span>
            </div>
            <div class="tp-result-card__exam-field">
              <label class="tp-result-card__label">EXAM SCORE <span class="tp-result-card__max">(max 60)</span></label>
              <input type="number" class="tp-result-card__input tp-result-card__input--exam" disabled tabindex="-1">
            </div>
            <div class="tp-result-card__grand-total">
              <span class="tp-result-card__total-label">TOTAL SCORE</span>
              <span class="tp-result-card__total-value tp-result-card__total-value--grand">${TeacherKit.sk(1.5)}</span>
            </div>
          </div>
        </div>`).join('')}
    </div>`;
  {
    const skCards = document.getElementById('results-cards-container');
    TeacherKit.paginate([...skCards.children], { key: 'results', pageSize: 12, after: skCards, label: 'pupils' });
  }
  if (saveBtn) saveBtn.hidden = true;
  // ────────────────────────────────────────────────────────────────────────

  try {
    const settings = await window.getCurrentSettings();
    const currentSession = settings.session;
    
    const resultsMap = {};
    
    const found = await Promise.all(classFilteredPupils.map(pupil =>
      resultsDraft.find(pupil.id, currentSession, term, subject, true).then(f => ({ pupil, f }))
    ));

    // A newer load started while we were waiting: drop this one
    if (loadSeq !== resultsLoadSeq) return;

    resultsDraftIds = {};
    found.forEach(({ pupil, f }) => {
      resultsDraftIds[pupil.id] = f.id;
      const data = f.data;
      if (!data) return;
      resultsMap[pupil.id] = {
        ca:         data.caScore   || 0,
        exam:       data.examScore || 0,
        assignment: data.assignment !== undefined ? data.assignment : '',
        midterm:    data.midterm    !== undefined ? data.midterm    : '',
        project:    data.project    !== undefined ? data.project    : '',
      };
    });

    // Rebuild the working copy for this class/term/subject. Anything the
    // teacher typed but never saved (recovered from local storage) takes
    // priority over the last saved draft, so nothing typed gets lost.
    const storedBuffer = loadResultsBufferFromStorage(currentResultsStorageKey);
    resultsEditBuffer = {};
    let hasRestoredEdits = false;

    classFilteredPupils.forEach(pupil => {
      if (storedBuffer[pupil.id]) {
        resultsEditBuffer[pupil.id] = { ...storedBuffer[pupil.id] };
        hasRestoredEdits = true;
      } else if (resultsMap[pupil.id]) {
        resultsEditBuffer[pupil.id] = {
          assignment: parseFloat(resultsMap[pupil.id].assignment) || 0,
          midterm:    parseFloat(resultsMap[pupil.id].midterm)    || 0,
          project:    parseFloat(resultsMap[pupil.id].project)    || 0,
          exam:       parseFloat(resultsMap[pupil.id].exam)       || 0,
        };
      }
    });

    if (hasRestoredEdits) {
      window.showToast?.('Restored your unsaved scores from before.', 'info', 4000);
    }
    
    // Rejection banner check
    let rejectionBanner = '';
    const encodedSession = currentSession.replace(/\//g, '-');
    const submissionId = `${selectedClassId}_${encodedSession}_${term}_${subject}`;
      
    try {
      const submissionDoc = await window.TeacherData.doc('result_submissions', submissionId, window.TeacherData.TTL.status);
      if (submissionDoc.exists) {
        const submissionData = submissionDoc.data();
        if (submissionData.status === 'rejected' && submissionData.rejectionReason) {
          rejectionBanner = `
            <div class="tp-rejection-banner" style="margin-bottom: var(--tp-space-5);">
              <div style="display:flex;gap:var(--tp-space-3);align-items:flex-start;">
                <div style="color:#991b1b;display:flex;"><i data-lucide="triangle-alert" style="width:22px;height:22px;" aria-hidden="true"></i></div>
                <div>
                  <strong style="color:#991b1b;">Results Rejected by Admin</strong>
                  <p style="margin:6px 0 0;font-size:.875rem;color:#7f1d1d;">${_escResultsHtml(submissionData.rejectionReason)}</p>
                  <p style="margin:8px 0 0;font-size:.8125rem;color:#b91c1c;">Your results are now editable. Please correct and resubmit.</p>
                </div>
              </div>
            </div>
          `;
        }
      }
    } catch (submissionError) {
      console.log('No submission found or error checking submission:', submissionError.code);
    }
    
    if (loadSeq !== resultsLoadSeq) return;

    // ── BUILD CARD-BASED LAYOUT (works on both mobile and desktop) ──────────
    container.innerHTML = `
      ${rejectionBanner}
      <div class="tp-ca-info-bar">
        <strong>CA Breakdown:</strong> Assignment (max 10) + Mid-term (max 20) + Project (max 10) = CA Total (40).
        The system auto-calculates the CA Total as you type. Exam is entered separately (max 60).
      </div>
      <div id="results-cards-container" class="tp-result-cards"></div>
    `;
    remarkIcons(container);

    // ── RENDER CARDS ────────────────────────────────────────────────────────
    // Every card is rendered once; pagination only hides the other pages.
    function renderResultCards() {
      const cardsContainer = document.getElementById('results-cards-container');
      if (!cardsContainer) return;

      cardsContainer.innerHTML = classFilteredPupils.map(pupil => {
        // Reads from the working copy (unsaved edits + restored drafts),
        // not the raw Firestore draft, so values survive page switches
        const existing = resultsEditBuffer[pupil.id] || { assignment: '', midterm: '', project: '', exam: '' };
        const caTotal = (parseFloat(existing.assignment) || 0) + (parseFloat(existing.midterm) || 0) + (parseFloat(existing.project) || 0);
        const grandTotal = caTotal + (parseFloat(existing.exam) || 0);

        return `
          <div class="tp-result-card" data-pupil-id="${_escResultsHtml(pupil.id)}">
            <div class="tp-result-card__name">${_escResultsHtml(pupil.name)}</div>

            <div class="tp-result-card__ca-grid">
              <div class="tp-result-card__field">
                <label class="tp-result-card__label">ASSIGNMENT <span class="tp-result-card__max">(max 10)</span></label>
                <input type="number" min="0" max="10" step="0.5"
                       class="tp-result-card__input"
                       value="${existing.assignment !== '' && existing.assignment !== undefined ? existing.assignment : ''}"
                       data-pupil="${pupil.id}" data-field="assignment"
                       placeholder="0–10">
              </div>
              <div class="tp-result-card__field">
                <label class="tp-result-card__label">MID-TERM <span class="tp-result-card__max">(max 20)</span></label>
                <input type="number" min="0" max="20" step="0.5"
                       class="tp-result-card__input"
                       value="${existing.midterm !== '' && existing.midterm !== undefined ? existing.midterm : ''}"
                       data-pupil="${pupil.id}" data-field="midterm"
                       placeholder="0–20">
              </div>
              <div class="tp-result-card__field">
                <label class="tp-result-card__label">PROJECT <span class="tp-result-card__max">(max 10)</span></label>
                <input type="number" min="0" max="10" step="0.5"
                       class="tp-result-card__input"
                       value="${existing.project !== '' && existing.project !== undefined ? existing.project : ''}"
                       data-pupil="${pupil.id}" data-field="project"
                       placeholder="0–10">
              </div>
            </div>

            <div class="tp-result-card__totals">
              <div class="tp-result-card__ca-total">
                <span class="tp-result-card__total-label">CA TOTAL (AUTO)</span>
                <span class="tp-result-card__total-value tp-result-card__total-value--ca"
                      id="ca-total-${pupil.id}">${caTotal > 0 ? caTotal : '–'}</span>
              </div>
              <div class="tp-result-card__exam-field">
                <label class="tp-result-card__label">EXAM SCORE <span class="tp-result-card__max">(max 60)</span></label>
                <input type="number" min="0" max="60" step="0.5"
                       class="tp-result-card__input tp-result-card__input--exam"
                       value="${existing.exam !== '' && existing.exam !== undefined ? existing.exam : ''}"
                       data-pupil="${pupil.id}" data-field="exam"
                       placeholder="0–60">
              </div>
              <div class="tp-result-card__grand-total">
                <span class="tp-result-card__total-label">TOTAL SCORE</span>
                <span class="tp-result-card__total-value tp-result-card__total-value--grand"
                      id="grand-total-${pupil.id}"
                      data-score="${grandTotal}">${grandTotal > 0 ? grandTotal : '–'}</span>
              </div>
            </div>
          </div>
        `;
      }).join('');

      // Apply colour coding to already-saved totals
      cardsContainer.querySelectorAll('.tp-result-card__total-value--grand').forEach(el => {
        applyTotalColour(el, parseFloat(el.dataset.score) || 0);
      });

      TeacherKit.paginate([...cardsContainer.children], { key: 'results', pageSize: 12, after: cardsContainer, label: 'pupils' });

      attachResultInputListeners();
      if (resultsInputsLocked) disableResultInputs();
    }

    renderResultCards();
    // ────────────────────────────────────────────────────────────────────────

    if (saveBtn) saveBtn.hidden = false;
    
  } catch (err) {
    console.error('Error loading results table:', err);
    window.handleError?.(err, 'Failed to load results');
    container.innerHTML = TeacherKit.empty({ art: 'alert', tone: 'error', title: 'Could not load results', desc: 'Check your connection and try again.', action: { label: 'Try again', onclick: 'loadResultsTable()' } });
    if (saveBtn) saveBtn.hidden = true;
  }
  
  if (loadSeq === resultsLoadSeq) await checkResultLockStatus();
}

function applyTotalColour(el, score) {
  if (score >= 75)      el.style.color = '#16a34a';
  else if (score >= 50) el.style.color = '#2563eb';
  else if (score >= 40) el.style.color = '#d97706';
  else if (score > 0)   el.style.color = '#dc2626';
  else                  el.style.color = '';
}

function attachResultInputListeners() {
  const container = document.getElementById('results-entry-table-container');
  if (!container) return;

  container.querySelectorAll('input[type="number"]').forEach(input => {
    input.addEventListener('input', (e) => {
      const field   = e.target.dataset.field;
      const pupilId = e.target.dataset.pupil;
      let value     = parseFloat(e.target.value);

      const maxMap = { assignment: 10, midterm: 20, project: 10, exam: 60 };
      const max    = maxMap[field];

      if (!isNaN(value) && max !== undefined) {
        if (value > max) { e.target.value = max; value = max; window.showToast?.(`Maximum for ${field} is ${max}`, 'warning', 2500); }
        if (value < 0)   { e.target.value = 0;   value = 0; }
      }

      // Keep the working copy (and its local storage backup) up to date on
      // every keystroke, for every pupil, on every page. This is what
      // stops "Next"/"Prev" and a page refresh from wiping unsaved scores.
      if (!resultsEditBuffer[pupilId]) {
        resultsEditBuffer[pupilId] = { assignment: '', midterm: '', project: '', exam: '' };
      }
      resultsEditBuffer[pupilId][field] = isNaN(value) ? '' : value;
      saveResultsBufferToStorage();

      const card = e.target.closest('.tp-result-card');
      if (!card) return;

      const get = (f) => parseFloat(card.querySelector(`[data-field="${f}"]`)?.value) || 0;
      const caTotal    = get('assignment') + get('midterm') + get('project');
      const grandTotal = caTotal + get('exam');

      const caTotalEl    = document.getElementById(`ca-total-${pupilId}`);
      const grandTotalEl = document.getElementById(`grand-total-${pupilId}`);

      if (caTotalEl)    caTotalEl.textContent    = caTotal    > 0 ? caTotal.toFixed(caTotal % 1 !== 0 ? 1 : 0)       : '–';
      if (grandTotalEl) {
        grandTotalEl.textContent = grandTotal > 0 ? grandTotal.toFixed(grandTotal % 1 !== 0 ? 1 : 0) : '–';
        applyTotalColour(grandTotalEl, grandTotal);
      }
    });
  });
}

/**
 * ✅ FIXED: Check result lock status with clarified error logging
 * Prevents misleading console errors and handles all permission scenarios
 */
async function checkResultLockStatus() {
    const term = document.getElementById('result-term')?.value;
    const subject = document.getElementById('result-subject')?.value;
    
    if (!term || !subject || assignedClasses.length === 0) {
        hideAllResultBanners();
        return;
    }
    
    const classSelect = document.getElementById('result-class');
    const classId = classSelect?.value || assignedClasses[0]?.id;
    const selectedClassObj = assignedClasses.find(c => c.id === classId);
    const className = selectedClassObj?.name || assignedClasses[0]?.name || 'your class';
    
    try {
        const settings = await window.getCurrentSettings();
        const session = settings.session;
        
        // Encode session to avoid Firestore path issues (e.g., "2025/2026" → "2025-2026")
        const encodedSession = session.replace(/\//g, '-');
        
        // ✅ FIX 1: Check lock status with clarified error handling
        let lockStatus = { locked: false };
        
        try {
            lockStatus = await window.TeacherData.memo(['result_locks'], `lock/${classId}/${encodedSession}/${term}/${subject}`,
                window.TeacherData.TTL.status, () => window.resultLocking.isLocked(classId, term, subject, encodedSession));
            
            // Note: If lock check returned 'note' field, it means permission denied or doesn't exist
            // This is SAFE - we assume unlocked and allow editing
            if (lockStatus.note) {
                console.log('✓ No lock found, allowing edits');
            }
        } catch (lockError) {
            // This catch should rarely trigger since isLocked() handles its own errors
            console.log('✓ Lock check failed, assuming no lock exists (safe to edit)');
            lockStatus = { locked: false };
        }
        
        // If results are locked, disable editing
        if (lockStatus.locked) {
            showLockedBanner(lockStatus);
            hideSubmissionControls();
            disableResultInputs();
            return;
        }
        
        // ✅ FIX 2: Check submission status with clarified permission handling
        let submissionExists = false;
        let submissionData = null;
        
        try {
            const submissionId = `${classId}_${encodedSession}_${term}_${subject}`;
            const submissionDoc = await window.TeacherData.doc('result_submissions', submissionId, window.TeacherData.TTL.status);
            
            if (submissionDoc.exists) {
                submissionExists = true;
                submissionData = submissionDoc.data();
            } else {
                console.log('✓ No submission found for these results');
            }
        } catch (submissionError) {
            // ✅ CRITICAL CLARIFICATION: Permission denied usually means document doesn't exist
            if (submissionError.code === 'permission-denied') {
                console.log('✓ No submission document found (permission denied to non-existent doc)');
                // Safe to assume no submission exists
            } else if (submissionError.code === 'unavailable') {
                console.warn('⚠️ Firestore temporarily unavailable, proceeding with caution');
                window.showToast?.(
                    'Connection issue detected. Changes may not save properly.',
                    'warning',
                    4000
                );
            } else {
                console.error('❌ Unexpected error checking submission status:', submissionError);
            }
            // Continue execution - assume no submission
        }
        
        // Handle submission status
        if (submissionExists && submissionData) {
            if (submissionData.status === 'pending') {
                showSubmissionStatusBanner(submissionData);
                hideSubmissionControls();
                disableResultInputs();
                return;
            } else if (submissionData.status === 'rejected') {
                // Rejected - teacher can edit and resubmit
                if (window.showToast) {
                    window.showToast(
                        'Your previous submission was sent back by the admin.' +
                        (submissionData.rejectionReason ? '\n\nReason: ' + submissionData.rejectionReason : '') +
                        '\n\nYou can now edit and submit again.',
                        'warning',
                        12000
                    );
                }
                showSubmissionControls(term, subject, className);
                hideAllResultBanners();
                enableResultInputs();
                return;
            } else if (submissionData.status === 'approved') {
                // Approved - results are finalized, no editing
                showApprovedBanner(submissionData);
                hideSubmissionControls();
                disableResultInputs();
                return;
            }
        }
        
        // Default state: Not locked, not submitted - allow editing
        console.log('✓ Results are editable');
        showSubmissionControls(term, subject, className);
        hideAllResultBanners();
        enableResultInputs();
        
    } catch (error) {
        // ✅ FIX 3: Final catch-all with better diagnostics
        console.error('❌ Critical error in checkResultLockStatus:', error.code || error.message);
        
        // Show user-friendly message
        if (window.showToast) {
            if (error.code === 'unavailable') {
                window.showToast(
                    'Connection issue. Your work may not save. Check your internet.',
                    'danger',
                    8000
                );
            } else {
                window.showToast(
                    'Could not verify result status. Proceeding with caution.',
                    'warning',
                    5000
                );
            }
        }
        
        // Default to safe state: allow editing but warn user
        hideAllResultBanners();
        showSubmissionControls(term, subject, className);
        enableResultInputs();
    }
}

/**
 * ✅ NEW: Show approved banner
 */
function showApprovedBanner(submissionData) {
    const banner = document.getElementById('result-locked-banner');
    const detailsDiv = document.getElementById('lock-details');
    
    if (!banner || !detailsDiv) return;
    
    const approvedDate = _fmtResultsDate(submissionData.approvedAt);
    
    detailsDiv.innerHTML = `
        <div style="font-size: var(--text-sm); color: var(--color-gray-600);">
            <strong>Status:</strong> Approved and locked<br>
            <strong>Approved on:</strong> ${approvedDate}<br>
            <strong>Note:</strong> These results are finalized and cannot be edited.
        </div>
    `;
    
    banner.style.display = 'block';
}

// Make globally available
window.showApprovedBanner = showApprovedBanner;

/**
 * Show locked banner
 */
function showLockedBanner(lockStatus) {
    const banner = document.getElementById('result-locked-banner');
    const detailsDiv = document.getElementById('lock-details');
    
    if (!banner || !detailsDiv) return;
    
    const lockedDate = _fmtResultsDate(lockStatus.lockedAt, true);
    
    detailsDiv.innerHTML = `
        <div style="font-size: var(--text-sm); color: var(--color-gray-600);">
            <strong>Locked on:</strong> ${lockedDate}<br>
            <strong>Reason:</strong> ${_escResultsHtml(lockStatus.reason || 'Approved by admin')}
        </div>
    `;
    
    banner.style.display = 'block';
}

/**
 * Show submission status banner
 */
function showSubmissionStatusBanner(submissionData) {
    const banner = document.getElementById('result-submission-status');
    const dateEl = document.getElementById('submitted-date');
    
    if (!banner || !dateEl) return;
    
    const submittedDate = _fmtResultsDate(submissionData.submittedAt);
    
    dateEl.textContent = submittedDate;
    banner.style.display = 'block';
}

/**
 * Show submission controls
 */
function showSubmissionControls(term, subject, className) {
    const controls = document.getElementById('result-submission-controls');
    
    if (!controls) return;
    
    document.getElementById('submission-class-name').textContent = className;
    document.getElementById('submission-term').textContent = term;
    document.getElementById('submission-subject').textContent = subject;
    
    // Count pupils with results across ALL pages (not just the one on screen)
    const pupilIds = new Set();
    Object.entries(resultsEditBuffer || {}).forEach(([pupilId, sc]) => {
        if (sc && (Number(sc.assignment) || Number(sc.midterm) || Number(sc.project) || Number(sc.exam))) {
            pupilIds.add(pupilId);
        }
    });
    document.querySelectorAll('#results-entry-table-container input[type="number"]').forEach(input => {
        if ((parseFloat(input.value) || 0) > 0 && input.dataset.pupil) pupilIds.add(input.dataset.pupil);
    });

    document.getElementById('submission-pupil-count').textContent = pupilIds.size;
    
    controls.style.display = 'block';
}

/**
 * Hide submission controls
 */
function hideSubmissionControls() {
    const controls = document.getElementById('result-submission-controls');
    if (controls) controls.style.display = 'none';
}

/**
 * Hide all banners
 */
function hideAllResultBanners() {
    const lockedBanner = document.getElementById('result-locked-banner');
    const statusBanner = document.getElementById('result-submission-status');
    
    if (lockedBanner) lockedBanner.style.display = 'none';
    if (statusBanner) statusBanner.style.display = 'none';
}

/**
 * Disable result inputs
 */
function disableResultInputs() {
    resultsInputsLocked = true;
    const inputs = document.querySelectorAll('#results-entry-table-container input[type="number"]');
    inputs.forEach(input => {
        input.disabled = true;
        input.style.background = '#f3f4f6';
        input.style.cursor = 'not-allowed';
    });
    
    const saveBtn = document.getElementById('save-results-btn');
    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.style.opacity = '0.5';
        saveBtn.style.cursor = 'not-allowed';
    }
}

/**
 * Enable result inputs
 */
function enableResultInputs() {
    resultsInputsLocked = false;
    const inputs = document.querySelectorAll('#results-entry-table-container input[type="number"]');
    inputs.forEach(input => {
        input.disabled = false;
        input.style.background = '';
        input.style.cursor = '';
    });
    
    const saveBtn = document.getElementById('save-results-btn');
    if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.style.opacity = '';
        saveBtn.style.cursor = '';
    }
}

/**
 * ✅ FIXED: Encode session for document ID, use original for data
 */
let isSubmittingResults = false;

async function submitResultsForApproval() {
    const term = document.getElementById('result-term')?.value;
    const subject = document.getElementById('result-subject')?.value;

    if (!term || !subject || assignedClasses.length === 0) {
        window.showToast?.('Please choose a term and a subject first.', 'warning');
        return;
    }

    const selectedClassId = document.getElementById('result-class')?.value;
    if (!selectedClassId) {
        window.showToast?.('Please select a class before submitting.', 'warning');
        return;
    }

    const selectedClass = assignedClasses.find(c => c.id === selectedClassId);
    if (!selectedClass) {
        window.showToast?.('Selected class not found. Please refresh the page and try again.', 'danger');
        return;
    }

    const classId = selectedClass.id;
    const className = selectedClass.name;

    const submitBtn = document.getElementById('submit-results-btn');
    const originalBtnText = submitBtn?.innerHTML || 'Submit for Approval';
    const resetBtn = () => {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = originalBtnText; }
    };

    // NOTE: do NOT test submitBtn.disabled here. button-loader.js disables the
    // button *before* calling this function, which made it return immediately
    // ("nothing happens"). Use our own in-flight flag instead.
    if (isSubmittingResults) return;
    isSubmittingResults = true;

    try {
        const currentUser = firebase.auth().currentUser;
        if (!currentUser) {
            window.showToast?.('You are signed out. Please log in again and retry.', 'danger', 7000);
            return;
        }

        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Checking...';
        }

        // Teacher profile (if it cannot be read, carry on with normal approval)
        let teacherData = null;
        try {
            const teacherDoc = await db.collection('teachers').doc(currentUser.uid).get();
            if (teacherDoc.exists) teacherData = teacherDoc.data();
        } catch (e) {
            console.warn('Could not read teacher profile, using normal approval path:', e);
        }
        const canDirectPublish = teacherData?.canDirectPublish === true;
        const teacherName = teacherData?.fullName || teacherData?.name || currentUser.displayName || 'Unknown Teacher';

        const settings = await window.getCurrentSettings();
        const session = settings.session;
        if (!session) {
            window.showToast?.('The school session has not been set up by the admin yet, so results cannot be submitted.', 'warning', 8000);
            return;
        }
        const encodedSession = session.replace(/\//g, '-');

        // ── 1. Save anything typed but not yet saved (this was the main bug:
        //       teachers submitted without saving, so the admin saw "no draft") ──
        const hasUnsaved = Object.values(resultsEditBuffer || {}).some(
            s => s && (Number(s.assignment) || Number(s.midterm) || Number(s.project) || Number(s.exam))
        );
        if (hasUnsaved) {
            if (submitBtn) submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving scores...';
            const saved = await saveAllResults({ silent: true });
            if (!saved) {
                window.showToast?.('Your scores could not be saved, so nothing was submitted. Please click "Save" and fix any message you see, then submit again.', 'warning', 8000);
                return;
            }
        }

        // ── 2. Find saved scores that actually have marks in them ──
        const draftsSnap = await db.collection('results_draft')
            .where('classId', '==', classId)
            .where('term', '==', term)
            .where('subject', '==', subject)
            .get();

        const validDrafts = [];
        draftsSnap.forEach(doc => {
            const d = doc.data();
            if (d.session !== session || !d.pupilId) return;
            if ((Number(d.caScore) || 0) > 0 || (Number(d.examScore) || 0) > 0) validDrafts.push(doc);
        });

        if (validDrafts.length === 0) {
            window.showToast?.(
                'Nothing to submit yet.\n\nNo scores have been saved for ' + subject + ' (' + term + ', ' + className + ').\n' +
                'Enter the scores, click "Save", then submit.',
                'warning',
                9000
            );
            return;
        }

        const makeDirectRecord = (pupilDoc) => ({
            ...pupilDoc.data(),
            status: 'approved',
            approvedAt: firebase.firestore.FieldValue.serverTimestamp(),
            approvedBy: currentUser.uid,
            approvedByName: teacherName,
            publishedAt: firebase.firestore.FieldValue.serverTimestamp(),
            directPublish: true
        });

        const submissionId = `${classId}_${encodedSession}_${term}_${subject}`;
        const baseSubmission = {
            classId, className, term, subject, session, encodedSession,
            teacherUid: currentUser.uid, teacherName,
            pupilCount: validDrafts.length
        };

        let useDirect = canDirectPublish;

        // ════════ DIRECT PUBLISH ════════
        if (useDirect) {
            const ok = confirm(
                `Publish results directly to pupils?\n\n` +
                `Class: ${className}\nSubject: ${subject}\nTerm: ${term}\n` +
                `Pupils with scores: ${validDrafts.length}\n\n` +
                `Results will be visible to pupils IMMEDIATELY.`
            );
            if (!ok) return;

            if (submitBtn) submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Publishing...';

            try {
                const CHUNK = 400;
                for (let i = 0; i < validDrafts.length; i += CHUNK) {
                    const batch = db.batch();
                    validDrafts.slice(i, i + CHUNK).forEach(draftDoc => {
                        const pupilId = draftDoc.data().pupilId;
                        batch.set(
                            db.collection('results').doc(`${pupilId}_${encodedSession}_${term}_${subject}`),
                            makeDirectRecord(draftDoc)
                        );
                    });
                    await batch.commit();
                }

                await db.collection('result_submissions').doc(submissionId).set({
                    ...baseSubmission,
                    status: 'approved',
                    directPublish: true,
                    submittedAt: firebase.firestore.FieldValue.serverTimestamp(),
                    approvedAt: firebase.firestore.FieldValue.serverTimestamp(),
                    approvedBy: currentUser.uid,
                    resultsPublished: validDrafts.length,
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                }, { merge: true });

                window.showToast?.(
                    `Results published!\n\n${validDrafts.length} pupil result(s) are now visible to pupils.`,
                    'success', 7000
                );
                await checkResultLockStatus();
                await loadResultsTable();
                return;

            } catch (directErr) {
                if (directErr.code === 'permission-denied') {
                    // Not the teacher's fault — send for admin approval instead
                    console.warn('Direct publish blocked by permissions, falling back to approval:', directErr);
                    window.showToast?.(
                        'Your account is not allowed to publish directly right now, so your results are being sent to the admin for approval instead.',
                        'info', 8000
                    );
                    useDirect = false;
                } else {
                    throw directErr;
                }
            }
        }

        // ════════ SUBMIT FOR ADMIN APPROVAL ════════
        if (!useDirect) {
            if (!canDirectPublish) {
                const ok = confirm(
                    `Submit results for approval?\n\n` +
                    `Class: ${className}\nSubject: ${subject}\nTerm: ${term}\n` +
                    `Pupils with scores: ${validDrafts.length}\n\n` +
                    `Once submitted, you cannot edit until the admin reviews.`
                );
                if (!ok) return;
            }

            if (submitBtn) submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Submitting...';

            await db.collection('result_submissions').doc(submissionId).set({
                ...baseSubmission,
                status: 'pending',
                submittedAt: firebase.firestore.FieldValue.serverTimestamp(),
                updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
                rejectionReason: firebase.firestore.FieldValue.delete()
            }, { merge: true });

            window.showToast?.(
                `Results submitted for admin approval.\n\n${validDrafts.length} pupil(s) included. Pupils will see them once the admin approves.`,
                'success', 7000
            );
            await checkResultLockStatus();
            await loadResultsTable();
        }

    } catch (error) {
        console.error('Error in submitResultsForApproval:', error);
        let msg;
        if (error.code === 'permission-denied') {
            msg = 'The system did not allow this action for your account. Your saved scores are safe. Please tell the school admin: "My teacher account cannot submit results" so they can fix your permissions.';
        } else if (error.code === 'unavailable' || /network|offline/i.test(error.message || '')) {
            msg = 'No internet connection. Your scores are safe on this device. Please check your connection and try again.';
        } else {
            msg = 'Something went wrong while submitting: ' + (error.message || 'unknown error') + '. Your saved scores are safe — please try again.';
        }
        window.showToast?.(msg, 'danger', 10000);
    } finally {
        isSubmittingResults = false;
        resetBtn();
    }
}

window.checkResultLockStatus = checkResultLockStatus;
window.submitResultsForApproval = submitResultsForApproval;

/**
 * Bridge used by the CBT page ("Send scores to Results").
 *
 * The Results page keeps a working copy of every score (including scores typed but not saved yet,
 * which are also backed up on this device). If the CBT page wrote to the database and ignored that
 * working copy, a stale typed value could later overwrite the score that was just sent.
 * These two helpers let the CBT page read that working copy and keep it in step.
 */
window.cbtResultsBridge = {
  // Scores the Results page would show right now for this class, term and subject.
  // Returns { pupilId: { assignment, midterm, project, exam } }. Empty when nothing is loaded or backed up.
  getWorkingScores(classId, term, subject) {
    const key = getResultsStorageKey(classId, term, subject);
    if (key === currentResultsStorageKey && resultsEditBuffer) {
      return JSON.parse(JSON.stringify(resultsEditBuffer));
    }
    return loadResultsBufferFromStorage(key) || {};
  },

  // Puts one score component (assignment, midterm, project or exam) for several pupils into the working copy.
  // "values" is { pupilId: number }. "full" is { pupilId: { assignment, midterm, project, exam } }
  // and is only used to create an entry for a pupil that has none yet.
  applyScores(classId, term, subject, field, values, full) {
    const blank = () => ({ assignment: 0, midterm: 0, project: 0, exam: 0 });
    const key = getResultsStorageKey(classId, term, subject);

    // 1. The copy in memory, if that exact class, term and subject is the one the Results page holds
    if (key === currentResultsStorageKey && resultsEditBuffer) {
      Object.keys(values).forEach(pid => {
        if (!resultsEditBuffer[pid]) resultsEditBuffer[pid] = Object.assign(blank(), (full && full[pid]) || {});
        resultsEditBuffer[pid][field] = values[pid];
      });
    }

    // 2. The backup on this device, but only if one already exists (never create a new one here)
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const stored = JSON.parse(raw) || {};
        Object.keys(values).forEach(pid => {
          if (!stored[pid]) stored[pid] = Object.assign(blank(), (full && full[pid]) || {});
          stored[pid][field] = values[pid];
        });
        localStorage.setItem(key, JSON.stringify(stored));
      }
    } catch (e) {
      console.warn('Could not update the results backup on this device:', e);
    }
  }
};

/**
 * ✅ FIXED: Save results with click guard to prevent double execution
 */

// Add flag to prevent simultaneous saves
let isSavingResults = false;

async function saveAllResults(opts) {
  const silent = !!(opts && opts.silent === true);
  if (isSavingResults) {
    console.log('Save already in progress, ignoring click');
    return false;
  }

  if (resultsInputsLocked) {
    window.showToast?.('These results are locked or awaiting approval and cannot be changed.', 'warning');
    return false;
  }

  const term       = document.getElementById('result-term')?.value;
  const subject    = document.getElementById('result-subject')?.value;
  const classSelect = document.getElementById('result-class');
  const selectedClassId = classSelect?.value;

  if (!term || !subject) {
    window.showToast?.('Select term and subject first', 'warning');
    return false;
  }
  if (!selectedClassId) {
    window.showToast?.('Please select a class first', 'warning');
    return false;
  }

  const selectedClass = assignedClasses.find(c => c.id === selectedClassId);
  if (!selectedClass) {
    window.showToast?.('Selected class not found. Please refresh.', 'danger');
    return false;
  }

  // Saves come from the working copy now, which covers every page the
  // teacher has touched, not just whichever page happens to be on screen
  const bufferEntries = Object.entries(resultsEditBuffer);

  if (bufferEntries.length === 0) {
    window.showToast?.('No scores have been entered', 'warning');
    return false;
  }

  const maxMap = { assignment: 10, midterm: 20, project: 10, exam: 60 };
  let hasInvalidScores = false;
  const pupilResults = {};

  bufferEntries.forEach(([pupilId, scores]) => {
    const cleaned = { assignment: 0, midterm: 0, project: 0, exam: 0 };
    Object.keys(maxMap).forEach(field => {
      let value = parseFloat(scores[field]);
      if (isNaN(value)) value = 0;
      const max = maxMap[field];
      if (value > max) { value = max; hasInvalidScores = true; }
      if (value < 0)   { value = 0;   hasInvalidScores = true; }
      cleaned[field] = value;
    });
    pupilResults[pupilId] = cleaned;
  });

  if (hasInvalidScores) {
    Object.entries(pupilResults).forEach(([pupilId, scores]) => {
      resultsEditBuffer[pupilId] = scores;
    });
    saveResultsBufferToStorage();
    window.showToast?.('Some scores were out of range and have been corrected. Please review and save again.', 'warning', 5000);
    return false;
  }

  let hasChanges = false;
  Object.values(pupilResults).forEach(scores => {
    if (scores.assignment || scores.midterm || scores.project || scores.exam) hasChanges = true;
  });
  if (!hasChanges) { window.showToast?.('No scores have been entered', 'warning'); return false; }

  isSavingResults = true;

  const saveBtn = document.getElementById('save-results-btn');
  const originalHTML     = saveBtn?.innerHTML;
  const originalDisabled = saveBtn?.disabled;

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.innerHTML = `<span style="display:inline-flex;align-items:center;gap:.5rem;">
      <span style="width:14px;height:14px;border:2px solid transparent;border-top-color:currentColor;border-radius:50%;display:inline-block;animation:spin .8s linear infinite;"></span>
      Saving...</span>`;
  }

  try {
    const settings         = await window.getCurrentSettings();
    const currentSession   = settings.session || 'Unknown';
    const sessionStartYear = settings.currentSession?.startYear;
    const sessionEndYear   = settings.currentSession?.endYear;

    const batch = db.batch();

    for (const [pupilId, scores] of Object.entries(pupilResults)) {
      const pupil     = allPupils.find(p => p.id === pupilId);
      const pupilName = pupil?.name || 'Unknown';
      const classId   = selectedClass.id;
      const className = selectedClass.name;

      const caScore   = (scores.assignment || 0) + (scores.midterm || 0) + (scores.project || 0);
      const examScore = scores.exam || 0;

      const docId = resultsDraftIds[pupilId] || resultsDraft.newId(pupilId, currentSession, term, subject);
      const ref   = db.collection('results_draft').doc(docId);

      batch.set(ref, {
        pupilId,
        pupilName,
        classId,
        className,
        term,
        subject,
        session:     currentSession,
        sessionStartYear,
        sessionEndYear,
        sessionTerm: `${currentSession}_${term}`,
        assignment:  scores.assignment || 0,
        midterm:     scores.midterm    || 0,
        project:     scores.project    || 0,
        caScore,
        examScore,
        teacherId:   currentUser.uid,
        status:      'draft',
        updatedAt:   firebase.firestore.FieldValue.serverTimestamp(),
        updatedBy:   currentUser.uid
      }, { merge: true });
    }

    await batch.commit();

    // Everything is now safely in Firestore, so the local autosave is no
    // longer needed for this class/term/subject
    clearResultsBufferStorage();

    if (!silent) {
      window.showToast?.(
        'Results saved to your workspace.\n\nNot visible to pupils yet — submit for approval when ready.',
        'success', 6000
      );
    }
    return true;

  } catch (err) {
    console.error('Error saving results:', err);
    const why = err.code === 'permission-denied'
      ? 'Your account is not allowed to save results right now. Please tell the school admin.'
      : (err.message || 'Unknown error');
    window.showToast?.(`Failed to save results: ${why}`, 'danger', 8000);
    return false;
  } finally {
    const finalSaveBtn = document.getElementById('save-results-btn');
    if (finalSaveBtn) {
      finalSaveBtn.disabled  = originalDisabled;
      finalSaveBtn.innerHTML = originalHTML;
      finalSaveBtn.style.opacity = '';
      finalSaveBtn.style.cursor  = '';
    }
    isSavingResults = false;
  }
}


/* ======================================== 
   ATTENDANCE 
======================================== */

async function loadAttendanceSection() {
  const container = document.getElementById('attendance-form-container');
  const saveBtn = document.getElementById('save-attendance-btn');
  const term = document.getElementById('attendance-term')?.value || 'First Term';

  if (!container || !saveBtn) return;

  if (assignedClasses.length === 0 || allPupils.length === 0) {
    container.innerHTML = '<p style="text-align:center; color:var(--color-gray-600);">No pupils in assigned classes</p>';
    saveBtn.hidden = true;
    return;
  }

  try {
    const settings = await window.getCurrentSettings();
    const encodedSession = settings.session.replace(/\//g, '-');

    const attendanceMap = {};

    for (const pupil of allPupils) {
      const docId = `${pupil.id}_${encodedSession}_${term}`;
      const attendDoc = await db.collection('attendance').doc(docId).get();

      if (attendDoc.exists) {
        const data = attendDoc.data();
        attendanceMap[pupil.id] = {
          timesOpened: data.timesOpened || 0,
          timesPresent: data.timesPresent || 0,
          timesAbsent: data.timesAbsent || 0
        };
      }
    }

    container.innerHTML = `
      <div class="table-container">
        <table class="responsive-table" id="attendance-table">
          <thead>
            <tr>
              <th>Pupil Name</th>
              <th>Times School Opened</th>
              <th>Times Present</th>
              <th>Times Absent</th>
            </tr>
          </thead>
          <tbody></tbody>
        </table>
      </div>
    `;

    paginateTable(allPupils, 'attendance-table', 25, (pupil, tbody) => {
      const existing = attendanceMap[pupil.id] || { timesOpened: 0, timesPresent: 0, timesAbsent: 0 };

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td data-label="Pupil Name">${pupil.name}</td>
        <td data-label="Times School Opened">
          <input type="number" min="0" value="${existing.timesOpened || ''}"
                 data-pupil="${pupil.id}" data-field="timesOpened"
                 style="width:100%; max-width:100px;"
                 placeholder="0">
        </td>
        <td data-label="Times Present">
          <input type="number" min="0" value="${existing.timesPresent || ''}"
                 data-pupil="${pupil.id}" data-field="timesPresent"
                 style="width:100%; max-width:100px;"
                 placeholder="0">
        </td>
        <td data-label="Times Absent">
          <input type="number" min="0" value="${existing.timesAbsent || ''}"
                 data-pupil="${pupil.id}" data-field="timesAbsent"
                 style="width:100%; max-width:100px;"
                 placeholder="0">
        </td>
      `;
      tbody.appendChild(tr);
    });

    saveBtn.hidden = false;
  } catch (err) {
    console.error('Error loading attendance:', err);
    window.handleError?.(err, 'Failed to load attendance');
    container.innerHTML = '<p style="text-align:center; color:var(--color-danger);">Error loading attendance</p>';
    saveBtn.hidden = true;
  }
}

/* ======================================== 
   FIXED: Save Attendance with Session Context
======================================== */
/**
 * FIXED: Save Attendance with Validation
 * Ensures attendance data is logically valid before saving
 */
async function saveAllAttendance() {
  const inputs = document.querySelectorAll('#attendance-form-container input[type="number"]');
  const term = document.getElementById('attendance-term')?.value;

  if (!inputs.length || !term) {
    window.showToast?.('No data to save', 'warning');
    return;
  }

  // VALIDATION STEP 1: Collect and validate data
  const pupilData = {};
  const validationErrors = [];

  inputs.forEach(input => {
    const pupilId = input.dataset.pupil;
    const field = input.dataset.field;
    const value = parseInt(input.value) || 0;

    if (value < 0) {
      const pupilName = input.closest('tr')?.querySelector('td:first-child')?.textContent || 'Unknown';
      validationErrors.push(`${pupilName}: ${field} cannot be negative`);
      input.style.borderColor = '#dc3545';
      return;
    }

    if (!pupilData[pupilId]) pupilData[pupilId] = {};
    pupilData[pupilId][field] = value;
  });

  // VALIDATION STEP 2: Check logical consistency
  for (const [pupilId, data] of Object.entries(pupilData)) {
    const timesOpened = data.timesOpened || 0;
    const timesPresent = data.timesPresent || 0;
    const timesAbsent = data.timesAbsent || 0;

    const pupilRow = document.querySelector(`input[data-pupil="${pupilId}"]`)?.closest('tr');
    const pupilName = pupilRow?.querySelector('td:first-child')?.textContent || 'Unknown';

    if (timesPresent > timesOpened) {
      validationErrors.push(
        `${pupilName}: Times present (${timesPresent}) cannot exceed times school opened (${timesOpened})`
      );
      const presentInput = document.querySelector(`input[data-pupil="${pupilId}"][data-field="timesPresent"]`);
      if (presentInput) presentInput.style.borderColor = '#dc3545';
    }

    if (timesAbsent > timesOpened) {
      validationErrors.push(
        `${pupilName}: Times absent (${timesAbsent}) cannot exceed times school opened (${timesOpened})`
      );
      const absentInput = document.querySelector(`input[data-pupil="${pupilId}"][data-field="timesAbsent"]`);
      if (absentInput) absentInput.style.borderColor = '#dc3545';
    }

    if (timesPresent + timesAbsent > timesOpened) {
      validationErrors.push(
        `${pupilName}: Total attendance (${timesPresent} present + ${timesAbsent} absent = ${timesPresent + timesAbsent}) ` +
        `cannot exceed times school opened (${timesOpened})`
      );
    }
  }

  if (validationErrors.length > 0) {
    const errorMessage =
      `ATTENDANCE VALIDATION ERRORS (${validationErrors.length}):\n\n` +
      validationErrors.slice(0, 5).join('\n') +
      (validationErrors.length > 5 ? `\n... and ${validationErrors.length - 5} more errors` : '');

    alert(errorMessage);
    window.showToast?.(
      `Cannot save: ${validationErrors.length} validation error(s) found. Please fix highlighted fields.`,
      'danger',
      8000
    );
    return;
  }

  // Clear any previous error highlighting
  inputs.forEach(input => { input.style.borderColor = ''; });

  // SAVE: Get current session — encode it for the document ID
  const settings = await window.getCurrentSettings();
  const currentSession = settings.session || 'Unknown';
  const encodedSession = currentSession.replace(/\//g, '-');
  const sessionStartYear = settings.currentSession?.startYear;
  const sessionEndYear = settings.currentSession?.endYear;
  const sessionTerm = `${currentSession}_${term}`;

  const batch = db.batch();

  for (const [pupilId, data] of Object.entries(pupilData)) {
    // FIX: Document ID now includes encodedSession so each year is a separate record
    const ref = db.collection('attendance').doc(`${pupilId}_${encodedSession}_${term}`);
    batch.set(ref, {
      pupilId,
      term,
      teacherId: currentUser.uid,
      session: currentSession,
      sessionStartYear: sessionStartYear,
      sessionEndYear: sessionEndYear,
      sessionTerm: sessionTerm,
      ...data,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
  }

  try {
    await batch.commit();
    window.showToast?.('Attendance saved successfully', 'success');
  } catch (err) {
    console.error('Error saving attendance:', err);
    window.handleError?.(err, 'Failed to save attendance');
  }
}

/* ======================================== 
   TRAITS & SKILLS 
======================================== */

/**
 * Load traits section - now with bulk entry
 */
function loadTraitsSection() {
    const termSelect = document.getElementById('traits-term');
    
    if (!termSelect) return;
    
    // Auto-load bulk table
    loadBulkTraitsTable();
}

/**
 * REPLACEMENT for loadBulkTraitsTable() in teacher.js
 *
 * Changes vs original:
 * - Generates sibling .tp-traits-mobile-cards divs alongside each table
 * - Mobile sees the card layout; desktop sees the table (toggled via CSS)
 * - All selects share the same data-pupil / data-field / data-type attributes
 *   so saveBulkTraitsAndSkills() still works unchanged.
 */
let traitsLoadSeq = 0;
async function loadBulkTraitsTable() {
  const container = document.getElementById('traits-form-container');
  const term = document.getElementById('traits-term')?.value;

  if (!container || !term) return;

  if (allPupils.length === 0) {
    container.innerHTML = TeacherKit.empty({ art: 'people', title: 'No pupils to rate yet', desc: 'Traits and skills can be rated once pupils are in your class.' });
    return;
  }

  /** Draws the whole form. With loading = true every rating is an empty, shimmering select. */
  function renderForm(traitsData, skillsData, loading) {
    // ── Helpers ─────────────────────────────────────────────────────────────

    const traitsFields = [
      { key: 'punctuality',    label: 'Punctuality' },
      { key: 'neatness',       label: 'Neatness' },
      { key: 'politeness',     label: 'Politeness' },
      { key: 'honesty',        label: 'Honesty' },
      { key: 'obedience',      label: 'Obedience' },
      { key: 'cooperation',    label: 'Cooperation' },
      { key: 'attentiveness',  label: 'Attentiveness' },
      { key: 'leadership',     label: 'Leadership' },
      { key: 'selfcontrol',    label: 'Self Control' },
      { key: 'creativity',     label: 'Creativity' },
    ];

    const skillsFields = [
      { key: 'handwriting', label: 'Handwriting' },
      { key: 'drawing',     label: 'Drawing' },
      { key: 'sports',      label: 'Sports' },
      { key: 'craft',       label: 'Craft' },
      { key: 'verbal',      label: 'Verbal' },
      { key: 'coordination',label: 'Coordination' },
    ];

    /** Build <select> HTML — shared between table cells and mobile cards */
    function selectHTML(pupilId, field, type, existingData) {
      const value = existingData[field] || '';
      return `
        <select data-pupil="${pupilId}" data-field="${field}" data-type="${type}"${loading ? ' disabled tabindex="-1"' : ''}>
          <option value="">-</option>
          ${[1,2,3,4,5].map(n => `<option value="${n}" ${value == n ? 'selected' : ''}>${n}</option>`).join('')}
        </select>`;
    }

    /** Build a mobile card block for one group (traits OR skills) */
    function buildMobileCards(fields, dataMap, type) {
      return allPupils.map(pupil => {
        const existing = dataMap[pupil.id] || {};
        const fieldCells = fields.map(f => `
          <div class="tp-traits-field">
            <span class="tp-traits-field-label">${f.label}</span>
            ${selectHTML(pupil.id, f.key, type, existing)}
          </div>`).join('');

        return `
          <div class="tp-traits-pupil-card">
            <div class="tp-traits-pupil-name">${pupil.name}</div>
            <div class="tp-traits-fields">${fieldCells}</div>
          </div>`;
      }).join('');
    }

    /** Build a desktop <table> for one group */
    function buildDesktopTable(id, fields, dataMap, type) {
      const headerCells = fields.map(f => `<th>${f.label}</th>`).join('');
      const bodyRows = allPupils.map(pupil => {
        const existing = dataMap[pupil.id] || {};
        const cells = fields.map(f => `
          <td data-label="${f.label}" style="text-align:center;">
            ${selectHTML(pupil.id, f.key, type, existing)}
          </td>`).join('');
        return `
          <tr>
            <td data-label="Name"><strong>${pupil.name}</strong></td>
            ${cells}
          </tr>`;
      }).join('');

      return `
        <div class="table-container">
          <table class="responsive-table" id="${id}">
            <thead>
              <tr>
                <th style="min-width:130px;">Pupil Name</th>
                ${headerCells}
              </tr>
            </thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </div>`;
    }

    // ── Render ───────────────────────────────────────────────────────────────

    container.innerHTML = `
      <div style="margin-bottom: var(--tp-space-5); padding: var(--tp-space-4) var(--tp-space-5);
                  background: #e0f2fe; border: 1px solid #0284c7;
                  border-radius: var(--tp-radius-md);">
        <strong style="color:#0c4a6e;display:inline-flex;align-items:center;gap:.4rem;"><i data-lucide="bar-chart-2" style="width:18px;height:18px;" aria-hidden="true"></i> Bulk Entry Mode</strong>
        <p style="margin:.5rem 0 0; color:#075985; font-size:var(--text-sm);">
          Rate each trait/skill from 1 (Poor) to 5 (Excellent). Leave blank if not assessed.
        </p>
      </div>

      <!-- ── BEHAVIORAL TRAITS ── -->
      <div style="margin-bottom: var(--tp-space-8);">
        <h3 style="margin-bottom: var(--tp-space-4);">Behavioral Traits</h3>

        <!-- Desktop table (hidden on mobile via CSS) -->
        ${buildDesktopTable('bulk-traits-table', traitsFields, traitsData, 'trait')}

        <!-- Mobile cards (hidden on desktop via CSS) -->
        <div class="tp-traits-mobile-cards" id="mobile-traits-cards">
          ${buildMobileCards(traitsFields, traitsData, 'trait')}
        </div>
      </div>

      <!-- ── PSYCHOMOTOR SKILLS ── -->
      <div style="margin-bottom: var(--tp-space-6);">
        <h3 style="margin-bottom: var(--tp-space-4);">Psychomotor Skills</h3>

        <!-- Desktop table (hidden on mobile via CSS) -->
        ${buildDesktopTable('bulk-skills-table', skillsFields, skillsData, 'skill')}

        <!-- Mobile cards (hidden on desktop via CSS) -->
        <div class="tp-traits-mobile-cards" id="mobile-skills-cards">
          ${buildMobileCards(skillsFields, skillsData, 'skill')}
        </div>
      </div>

      <button class="btn btn-primary" onclick="saveBulkTraitsAndSkills()"
              style="width:100%; margin-top: var(--tp-space-4);"${loading ? ' disabled tabindex="-1"' : ''}>
        <i data-lucide="save" aria-hidden="true"></i> Save All Traits &amp; Skills
      </button>
    `;

    // Hide mobile cards on desktop, hide tables on mobile — done via CSS.
    // But we also do it with JS as a fallback for browsers that don't
    // support the CSS selectors cleanly.
    function applyVisibility() {
      const isMobile = window.innerWidth <= 640;
      ['bulk-traits-table', 'bulk-skills-table'].forEach(id => {
        const el = document.getElementById(id)?.closest('.table-container');
        if (el) el.style.display = isMobile ? 'none' : '';
      });
      ['mobile-traits-cards', 'mobile-skills-cards'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = isMobile ? 'flex' : 'none';
      });
    }

    container.classList.toggle('tp-loading', loading);
    container.setAttribute('aria-busy', loading ? 'true' : 'false');
    remarkIcons(container);
    applyVisibility();
    if (window.__tpTraitsVisibility) window.removeEventListener('resize', window.__tpTraitsVisibility);
    window.__tpTraitsVisibility = applyVisibility;
    window.addEventListener('resize', applyVisibility);

    // The table and the phone cards hold the same ratings: keep them in step
    container.onchange = e => {
      const s = e.target;
      if (!s.matches('select[data-pupil]')) return;
      container.querySelectorAll(`select[data-type="${s.dataset.type}"][data-field="${s.dataset.field}"]`)
        .forEach(o => { if (o.dataset.pupil === s.dataset.pupil) o.value = s.value; });
    };

    [['traits', 'bulk-traits-table', 'mobile-traits-cards'], ['skills', 'bulk-skills-table', 'mobile-skills-cards']]
      .forEach(([key, tableId, cardsId]) => {
        const rows = [...document.querySelectorAll(`#${tableId} tbody tr`)];
        const cards = document.getElementById(cardsId);
        TeacherKit.paginate(rows.map((r, i) => [r, cards.children[i]]), { key, pageSize: 10, after: cards, label: 'pupils' });
      });

  }

  const loadSeq = ++traitsLoadSeq;
  try {
    // Draw the real tables straight away; the ratings shimmer until they arrive
    renderForm({}, {}, true);

    const settings = await window.getCurrentSettings();
    const encodedSession = settings.session.replace(/\//g, '-');

    const traitsData = {};
    const skillsData = {};

    await Promise.all(allPupils.map(async pupil => {
      const traitsDocId = `${pupil.id}_${encodedSession}_${term}`;
      const [traitsDoc, skillsDoc] = await Promise.all([
        window.TeacherData.doc('behavioral_traits', traitsDocId, window.TeacherData.TTL.entry),
        window.TeacherData.doc('psychomotor_skills', traitsDocId, window.TeacherData.TTL.entry)
      ]);
      if (traitsDoc.exists) traitsData[pupil.id] = traitsDoc.data();
      if (skillsDoc.exists) skillsData[pupil.id] = skillsDoc.data();
    }));

    // The teacher changed term while this was loading: drop this one
    if (loadSeq !== traitsLoadSeq) return;

    renderForm(traitsData, skillsData, false);

    console.log(`✓ Bulk traits table loaded for ${allPupils.length} pupils`);

  } catch (error) {
    console.error('Error loading bulk traits table:', error);
    container.innerHTML = TeacherKit.empty({ art: 'alert', tone: 'error', title: 'Could not load traits and skills', desc: 'Check your connection and try again.', action: { label: 'Try again', onclick: 'loadBulkTraitsTable()' } });
  }
}

/*
 * Firestore security rules allow only 20 document look-ups per batched write.
 * Every pupil in a batch costs one look-up (their pupil record), plus one for
 * the user record and one per class. 8 pupils per batch is at most
 * 1 + 8 + 8 = 17 look-ups, so a batch can never hit the limit, however many
 * pupils the class has.
 */
const BULK_SAVE_PUPILS_PER_CHUNK = 8;
let bulkTraitsSaving = false;

/**
 * Save all traits and skills in bulk
 *
 * - Reads only the layout the teacher can see (the table on desktop, the
 *   cards on mobile). Both layouts hold a select for every pupil/field, and
 *   only one is edited, so reading both let the unseen, unchanged copy
 *   overwrite the teacher's edit.
 * - Saves in small chunks so no single write exceeds the rules' look-up limit.
 * - If a chunk is refused, it retries each pupil on their own, so one pupil
 *   the teacher has no right to edit cannot block everyone else, and the
 *   teacher is told exactly who was not saved.
 */
async function saveBulkTraitsAndSkills() {
  if (bulkTraitsSaving) return; // ignore double-taps while a save is running

  const term = document.getElementById('traits-term')?.value;

  if (!term) {
    window.showToast?.('Select a term first', 'warning');
    return;
  }

  const allSelects = Array.from(document.querySelectorAll('#traits-form-container select'));

  if (allSelects.length === 0) {
    window.showToast?.('No data to save', 'warning');
    return;
  }

  // Only the selects the teacher can actually see (offsetParent is null for
  // anything inside a hidden table or hidden card list).
  // Rows on other pages are hidden, so test the table / card list, not the select.
  const selects = allSelects.filter(s => s.closest('table, .tp-traits-mobile-cards')?.offsetParent != null);

  const traitsByPupil = {};
  const skillsByPupil = {};

  selects.forEach(select => {
    const pupilId = select.dataset.pupil;
    const field = select.dataset.field;
    const type = select.dataset.type;
    const value = select.value;

    // Skip blank values entirely, so a saved score is never overwritten with ""
    if (value === '') return;

    if (type === 'trait') {
      if (!traitsByPupil[pupilId]) {
        traitsByPupil[pupilId] = { pupilId, term, teacherId: currentUser.uid };
      }
      traitsByPupil[pupilId][field] = value;
    } else if (type === 'skill') {
      if (!skillsByPupil[pupilId]) {
        skillsByPupil[pupilId] = { pupilId, term, teacherId: currentUser.uid };
      }
      skillsByPupil[pupilId][field] = value;
    }
  });

  const pupilIds = Array.from(new Set([
    ...Object.keys(traitsByPupil),
    ...Object.keys(skillsByPupil)
  ]));

  if (pupilIds.length === 0) {
    window.showToast?.('No changes to save', 'info');
    return;
  }

  bulkTraitsSaving = true;

  try {
    // Session context
    const settings = await window.getCurrentSettings();
    const session = settings.session;
    // The session contains "/", which is not allowed in a document ID
    const encodedSession = session.replace(/\//g, '-');
    const sessionStartYear = settings.currentSession?.startYear;
    const sessionEndYear = settings.currentSession?.endYear;
    const sessionTerm = `${session}_${term}`;

    const stamp = () => ({
      session,
      sessionStartYear,
      sessionEndYear,
      sessionTerm,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    // Writes the traits and skills of the given pupils in ONE batch
    async function commitPupils(ids) {
      const batch = db.batch();
      ids.forEach(pupilId => {
        const docId = `${pupilId}_${encodedSession}_${term}`;

        if (traitsByPupil[pupilId]) {
          batch.set(
            db.collection('behavioral_traits').doc(docId),
            { ...traitsByPupil[pupilId], ...stamp() },
            { merge: true }
          );
        }
        if (skillsByPupil[pupilId]) {
          batch.set(
            db.collection('psychomotor_skills').doc(docId),
            { ...skillsByPupil[pupilId], ...stamp() },
            { merge: true }
          );
        }
      });
      await batch.commit();
    }

    const savedIds = [];
    const failed = []; // { pupilId, error }

    for (let i = 0; i < pupilIds.length; i += BULK_SAVE_PUPILS_PER_CHUNK) {
      const chunk = pupilIds.slice(i, i + BULK_SAVE_PUPILS_PER_CHUNK);

      try {
        await commitPupils(chunk);
        savedIds.push(...chunk);
      } catch (chunkError) {
        console.warn('Chunk save failed, retrying pupil by pupil:', chunkError);

        // A batch is all-or-nothing. Retry one pupil at a time so only the
        // pupil(s) that are really refused are left out.
        for (const pupilId of chunk) {
          try {
            await commitPupils([pupilId]);
            savedIds.push(pupilId);
          } catch (pupilError) {
            console.error(`Could not save traits/skills for pupil ${pupilId}:`, pupilError);
            failed.push({ pupilId, error: pupilError });
          }
        }
      }
    }

    const nameOf = id => allPupils.find(p => p.id === id)?.name || 'Unknown pupil';

    if (failed.length === 0) {
      window.showToast?.(
        `Saved traits & skills for ${savedIds.length} pupil(s)`,
        'success'
      );
    } else if (savedIds.length === 0) {
      window.handleError(failed[0].error, 'Failed to save traits & skills');
    } else {
      const names = failed.map(f => nameOf(f.pupilId));
      const shown = names.slice(0, 5).join(', ') + (names.length > 5 ? `, +${names.length - 5} more` : '');
      window.showToast?.(
        `Saved ${savedIds.length} pupil(s). NOT saved (${failed.length}): ${shown}. ` +
        `Check that you are the class teacher, then try again.`,
        'warning',
        12000
      );
    }
  } catch (error) {
    console.error('Error saving bulk traits:', error);
    window.handleError(error, 'Failed to save traits & skills');
  } finally {
    bulkTraitsSaving = false;
  }
}

// Make functions globally available
window.loadBulkTraitsTable = loadBulkTraitsTable;
window.saveBulkTraitsAndSkills = saveBulkTraitsAndSkills;

/* ======================================== 
   REMARKS 
   One document per pupil, per session, per term:
   remarks/{pupilId}_{session with "/" as "-"}_{term}
======================================== */

const REMARK_CATEGORY_LABELS = {
  excellent: 'Excellent',
  veryGood:  'Very good',
  good:      'Good',
  average:   'Average',
  poor:      'Needs improvement'
};

const REMARK_PANELS = {
  teacher: { panel: 'remark-suggestions',      info: 'suggestion-info',      chips: 'suggestion-buttons',      field: 'teacher-remark' },
  head:    { panel: 'head-remark-suggestions', info: 'head-suggestion-info', chips: 'head-suggestion-buttons', field: 'head-remark' }
};

const remarksState = {
  wired: false,
  token: 0,            // bumped on every pupil/term change so late replies are ignored
  statusToken: 0,
  statusReady: false,
  statuses: new Map(), // pupilId -> true (a remark is saved) / false (none yet)
  picker: null
};

/** The one place that decides which session a remark belongs to. */
async function getRemarkContext() {
  const settings = await window.getCurrentSettings();
  const session  = String(settings?.session || '').trim();
  if (!session) throw new Error('The current session is not set. Please ask the admin to set it.');
  return { settings, session, encodedSession: session.replace(/\//g, '-') };
}

function remarkDocId(pupilId, encodedSession, term) {
  return `${pupilId}_${encodedSession}_${term}`;
}

function remarkHasText(data) {
  return !!(String(data?.teacherRemark || '').trim() || String(data?.headRemark || '').trim());
}

function remarkIcons(root) {
  try {
    const nodes = Array.from(root.querySelectorAll('[data-lucide]'));
    if (nodes.length && window.lucide) window.lucide.createIcons({ nodes });
  } catch (_) { /* icons are decoration only */ }
}

function remarkEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function remarkIconEl(name) {
  const i = document.createElement('i');
  i.setAttribute('data-lucide', name);
  return i;
}

/* ---------- Saved-remark status (drives the pupil dropdown) ---------- */

async function loadRemarkStatuses() {
  const term = document.getElementById('remarks-term')?.value;
  const myToken = ++remarksState.statusToken;
  remarksState.statusReady = false;
  remarksState.statuses = new Map();
  remarksState.picker?.render();
  if (!term || !allPupils.length) { remarksState.statusReady = true; remarksState.picker?.render(); return; }

  let ctx;
  try { ctx = await getRemarkContext(); } catch (_) { return; }

  const rows = await Promise.all(allPupils.map(p =>
    window.TeacherData.doc('remarks', remarkDocId(p.id, ctx.encodedSession, term), window.TeacherData.TTL.entry)
      .then(snap => [p.id, snap])
      .catch(() => [p.id, null])
  ));
  if (myToken !== remarksState.statusToken) return;

  rows.forEach(([id, snap]) => {
    if (snap) remarksState.statuses.set(id, snap.exists && remarkHasText(snap.data()));
  });
  remarksState.statusReady = true;
  remarksState.picker?.render();
}

/* ---------- Pupil picker (searchable list with a "Saved" marker) ---------- */

function initRemarksPicker() {
  const native  = document.getElementById('remarks-pupil');
  const trigger = document.getElementById('remarks-pupil-trigger');
  const valueEl = document.getElementById('remarks-pupil-value');
  const tagEl   = document.getElementById('remarks-pupil-tag');
  const panel   = document.getElementById('remarks-pupil-panel');
  const search  = document.getElementById('remarks-pupil-search');
  const summary = document.getElementById('remarks-pupil-summary');
  const list    = document.getElementById('remarks-pupil-list');
  if (!native || !trigger || !panel || !search || !list) return null;

  let isOpen = false;
  let active = -1;
  let visible = [];

  function paintTrigger() {
    const id = native.value;
    const pupil = allPupils.find(p => p.id === id);
    valueEl.textContent = pupil ? (pupil.name || 'Unnamed pupil') : 'Select a pupil';
    trigger.classList.toggle('is-placeholder', !pupil);
    tagEl.hidden = !(pupil && remarksState.statuses.get(id) === true);
  }

  function render() {
    const q = search.value.trim().toLowerCase();
    visible = allPupils.filter(p => (p.name || '').toLowerCase().includes(q));
    list.replaceChildren();

    visible.forEach((p, i) => {
      const li = remarkEl('li', 'tp-picker__option');
      li.id = `remarks-opt-${i}`;
      li.setAttribute('role', 'option');
      li.dataset.id = p.id;
      li.setAttribute('aria-selected', String(p.id === native.value));
      li.appendChild(remarkEl('span', 'tp-picker__name', p.name || 'Unnamed pupil'));
      if (remarksState.statuses.get(p.id) === true) {
        const tag = remarkEl('span', 'tp-picker__tag');
        tag.appendChild(remarkIconEl('circle-check'));
        tag.appendChild(document.createTextNode('Saved'));
        li.appendChild(tag);
      }
      list.appendChild(li);
    });

    if (!visible.length) {
      const empty = remarkEl('li', 'tp-picker__empty', allPupils.length ? 'No pupil matches that search.' : 'No pupils in your classes yet.');
      empty.setAttribute('role', 'presentation');
      list.appendChild(empty);
    }

    const term = document.getElementById('remarks-term')?.value || 'this term';
    if (!allPupils.length) summary.textContent = '';
    else if (!remarksState.statusReady) summary.textContent = 'Checking saved remarks…';
    else {
      const saved = allPupils.filter(p => remarksState.statuses.get(p.id) === true).length;
      summary.textContent = `${saved} of ${allPupils.length} pupils have remarks saved for ${term}`;
    }

    remarkIcons(list);
    paintTrigger();
    setActive(Math.min(active, visible.length - 1), false);
  }

  function setActive(i, scroll = true) {
    active = i;
    const opts = list.querySelectorAll('.tp-picker__option');
    opts.forEach((el, idx) => el.classList.toggle('is-active', idx === i));
    if (i >= 0 && opts[i]) {
      search.setAttribute('aria-activedescendant', opts[i].id);
      if (scroll) opts[i].scrollIntoView({ block: 'nearest' });
    } else {
      search.removeAttribute('aria-activedescendant');
    }
  }

  function openPanel() {
    if (isOpen) return;
    isOpen = true;
    search.value = '';
    render();
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    const selectedIdx = visible.findIndex(p => p.id === native.value);
    setActive(selectedIdx >= 0 ? selectedIdx : 0);
    // Don't pop the on-screen keyboard over the list on touch devices
    if (!window.matchMedia('(pointer: coarse)').matches) search.focus();
  }

  function closePanel(returnFocus) {
    if (!isOpen) return;
    isOpen = false;
    panel.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (returnFocus) trigger.focus();
  }

  function choose(id) {
    if (!id) return;
    native.value = id;
    closePanel(true);
    paintTrigger();
    native.dispatchEvent(new Event('change', { bubbles: true }));
  }

  native.addEventListener('change', paintTrigger);
  trigger.addEventListener('click', () => (isOpen ? closePanel(false) : openPanel()));
  trigger.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openPanel(); }
  });

  search.addEventListener('input', () => { render(); setActive(visible.length ? 0 : -1); });
  search.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (visible.length) setActive((active + 1) % visible.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (visible.length) setActive((active - 1 + visible.length) % visible.length); }
    else if (e.key === 'Enter') { e.preventDefault(); if (visible[active]) choose(visible[active].id); }
    else if (e.key === 'Escape') { e.preventDefault(); closePanel(true); }
    else if (e.key === 'Tab') { closePanel(false); }
  });

  // Keep focus in the search box while pointing at the list
  list.addEventListener('mousedown', e => e.preventDefault());
  list.addEventListener('click', e => {
    const li = e.target.closest('.tp-picker__option');
    if (li) choose(li.dataset.id);
  });
  document.addEventListener('click', e => {
    if (isOpen && !e.target.closest('#remarks-pupil-picker')) closePanel(false);
  });

  return {
    render,
    close: () => closePanel(false),
    reset() { native.value = ''; search.value = ''; closePanel(false); render(); }
  };
}

function initRemarksControls() {
  if (remarksState.wired) return;
  const pupilSelect = document.getElementById('remarks-pupil');
  const termSelect  = document.getElementById('remarks-term');
  if (!pupilSelect || !termSelect) return;
  remarksState.wired  = true;
  remarksState.picker = initRemarksPicker();

  // Wired once, here only. (The HTML no longer has inline onchange handlers.)
  pupilSelect.addEventListener('change', loadRemarksData);
  termSelect.addEventListener('change', () => {
    loadRemarkStatuses();
    if (pupilSelect.value) loadRemarksData();
  });
}

function loadRemarksSection() {
  initRemarksControls();

  const pupilSelect = document.getElementById('remarks-pupil');
  const container   = document.getElementById('remarks-form-container');
  const sessionEl   = document.getElementById('remarks-session');
  if (!pupilSelect || !container) return;

  remarksState.token++; // drop any load still in flight
  pupilSelect.innerHTML = '<option value="">Select a pupil</option>';
  allPupils.forEach(pupil => {
    const opt = document.createElement('option');
    opt.value = pupil.id;
    opt.textContent = pupil.name;
    pupilSelect.appendChild(opt);
  });

  container.hidden = true;
  remarksState.picker?.reset();

  const emptyBox = document.getElementById('remarks-empty');
  if (emptyBox) {
    emptyBox.hidden = allPupils.length > 0;
    emptyBox.innerHTML = allPupils.length ? '' : TeacherKit.empty({ art: 'people', title: 'No pupils yet', desc: 'Remarks can be written once pupils are in your class.' });
  }

  if (sessionEl) {
    getRemarkContext()
      .then(ctx => { sessionEl.textContent = ctx.session; })
      .catch(() => { sessionEl.textContent = 'Not set'; });
  }
  loadRemarkStatuses();
}

/* ---------- Loading state: the real form, with the content shimmering ---------- */

function setSuggestionsLoading(key) {
  const cfg   = REMARK_PANELS[key];
  const panel = document.getElementById(cfg.panel);
  const info  = document.getElementById(cfg.info);
  const chips = document.getElementById(cfg.chips);
  if (!panel || !info || !chips) return;

  panel.hidden = false;
  panel.dataset.state = 'loading';
  info.replaceChildren(remarkEl('span', 'tp-skeleton tp-skeleton--meta'));
  chips.replaceChildren();
  [92, 100, 84, 96].forEach(w => {
    const bar = remarkEl('span', 'tp-skeleton tp-skeleton--chip');
    bar.style.width = w + '%';
    chips.appendChild(bar);
  });
}

function setRemarksLoading(on) {
  const container = document.getElementById('remarks-form-container');
  const saveBtn   = document.getElementById('remarks-save-btn');
  if (!container) return;

  container.hidden = false;
  container.classList.toggle('is-loading', on);
  container.setAttribute('aria-busy', String(on));
  if (saveBtn) saveBtn.disabled = on;

  Object.values(REMARK_PANELS).forEach(cfg => {
    const field = document.getElementById(cfg.field);
    if (!field) return;
    field.readOnly = on;
    if (on) field.value = '';
  });
  if (on) { setSuggestionsLoading('teacher'); setSuggestionsLoading('head'); }
}

/* ---------- Suggestions ---------- */

function renderSuggestions(key, result, templates, note) {
  const cfg   = REMARK_PANELS[key];
  const panel = document.getElementById(cfg.panel);
  const info  = document.getElementById(cfg.info);
  const chips = document.getElementById(cfg.chips);
  if (!panel || !info || !chips) return;

  panel.hidden = false;
  info.replaceChildren();
  chips.replaceChildren();

  if (!result.success) {
    panel.dataset.state = result.failed ? 'error' : 'empty';
    info.appendChild(remarkIconEl('triangle-alert'));
    info.appendChild(remarkEl('span', '', result.message || 'No suggestions available.'));
    remarkIcons(info);
    return;
  }

  panel.dataset.state = 'ready';
  const stat = remarkEl('span', 'tp-suggestions-stat');
  stat.appendChild(document.createTextNode('Average '));
  stat.appendChild(remarkEl('strong', '', `${result.average}%`));
  info.appendChild(stat);
  info.appendChild(remarkEl('span', `tp-suggestions-category tp-suggestions-category--${result.category}`,
    REMARK_CATEGORY_LABELS[result.category] || result.category));
  if (note) info.appendChild(remarkEl('span', 'tp-suggestions-note', note));

  if (!templates.length) {
    chips.appendChild(remarkEl('p', 'tp-suggestions-none', 'No templates available.'));
    return;
  }
  templates.forEach(template => {
    const btn = remarkEl('button', 'tp-chip', template);
    btn.type = 'button';
    btn.addEventListener('click', () => (key === 'head' ? useHeadRemarkTemplate : useRemarkTemplate)(template));
    chips.appendChild(btn);
  });
}

async function fetchRemarkSuggestions(pupilId, term) {
  try {
    const result = await window.TeacherData.memo(['custom_remark_templates'], `suggest/${pupilId}/${term}`,
      window.TeacherData.TTL.entry, () => window.remarkTemplates.getAllSuggestions(pupilId, term));
    if (!result.success) window.TeacherData.changed('custom_remark_templates');   // try again next time
    return result;
  } catch (err) {
    console.error('Error loading suggestions:', err);
    return { success: false, failed: true, message: 'Suggestions could not be loaded. Try refreshing.' };
  }
}

function applyRemarkSuggestions(result) {
  const headField = document.getElementById('head-remark');
  let filled = false;
  if (result.success && headField && !headField.value.trim() && result.autoSelectedHead) {
    headField.value = result.autoSelectedHead;
    filled = true;
  }
  renderSuggestions('teacher', result, result.teacher || []);
  renderSuggestions('head', result, result.head || [],
    filled ? 'Pre-filled below' : '');
}

async function loadRemarksData() {
  const pupilId   = document.getElementById('remarks-pupil')?.value;
  const term      = document.getElementById('remarks-term')?.value;
  const container = document.getElementById('remarks-form-container');
  if (!container) return;

  const token = ++remarksState.token;

  if (!pupilId || !term) { container.hidden = true; return; }

  setRemarksLoading(true);

  try {
    const ctx = await getRemarkContext();
    const [docSnap, suggestions] = await Promise.all([
      window.TeacherData.doc('remarks', remarkDocId(pupilId, ctx.encodedSession, term), window.TeacherData.TTL.entry),
      fetchRemarkSuggestions(pupilId, term)
    ]);
    if (token !== remarksState.token) return; // pupil or term changed meanwhile

    const data = docSnap.exists ? docSnap.data() : {};
    document.getElementById('teacher-remark').value = data.teacherRemark || '';
    document.getElementById('head-remark').value    = data.headRemark    || '';
    setRemarksLoading(false);
    applyRemarkSuggestions(suggestions);
  } catch (err) {
    if (token !== remarksState.token) return;
    window.handleError?.(err, 'Failed to load remarks');
    setRemarksLoading(false);
    container.hidden = true;
  }
}

async function refreshRemarkSuggestions() {
  const pupilId = document.getElementById('remarks-pupil')?.value;
  const term    = document.getElementById('remarks-term')?.value;
  if (!pupilId || !term) return;

  const token = remarksState.token;
  setSuggestionsLoading('teacher');
  setSuggestionsLoading('head');
  const result = await fetchRemarkSuggestions(pupilId, term);
  if (token !== remarksState.token) return;
  applyRemarkSuggestions(result);
}

// Kept so anything still calling the old names keeps working
async function loadRemarkSuggestions()     { return refreshRemarkSuggestions(); }
async function loadHeadRemarkSuggestions() { return refreshRemarkSuggestions(); }

function useRemarkTemplate(template) {
  const remarkTextarea = document.getElementById('teacher-remark');
  if (!remarkTextarea) return;
  remarkTextarea.value = template;
  remarkTextarea.focus();
  window.showToast?.('Template applied. You can edit it before saving.', 'success', 3000);
}

function useHeadRemarkTemplate(template) {
  const headRemarkTextarea = document.getElementById('head-remark');
  if (!headRemarkTextarea) return;
  headRemarkTextarea.value = template;
  headRemarkTextarea.focus();
  window.showToast?.('Headteacher template applied. You can edit it before saving.', 'success', 3000);
}

// Make functions globally available
window.loadRemarkSuggestions     = loadRemarkSuggestions;
window.loadHeadRemarkSuggestions = loadHeadRemarkSuggestions;
window.useRemarkTemplate         = useRemarkTemplate;
window.useHeadRemarkTemplate     = useHeadRemarkTemplate;
window.refreshRemarkSuggestions  = refreshRemarkSuggestions;

async function saveRemarks() {
  const pupilId = document.getElementById('remarks-pupil')?.value;
  const term = document.getElementById('remarks-term')?.value;
  const teacherRemark = document.getElementById('teacher-remark')?.value.trim();
  const headRemark = document.getElementById('head-remark')?.value.trim();

  if (!pupilId || !term) {
    window.showToast?.('Select pupil and term', 'warning');
    return;
  }

  if (!teacherRemark && !headRemark) {
    window.showToast?.('Enter at least one remark', 'warning');
    return;
  }

  let ctx;
  try {
    ctx = await getRemarkContext();
  } catch (err) {
    window.handleError?.(err, 'Failed to save remarks');
    return;
  }

  const data = {
    pupilId,
    term,
    teacherId: currentUser.uid,
    teacherRemark,
    headRemark,
    session: ctx.session,
    sessionStartYear: ctx.settings.currentSession?.startYear,
    sessionEndYear: ctx.settings.currentSession?.endYear,
    sessionTerm: `${ctx.session}_${term}`,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
  };

  try {
    await db.collection('remarks').doc(remarkDocId(pupilId, ctx.encodedSession, term)).set(data, { merge: true });
    remarksState.statuses.set(pupilId, true);
    remarksState.picker?.render();
    window.showToast?.('Remarks saved', 'success');
  } catch (err) {
    console.error('Error saving remarks:', err);
    window.handleError?.(err, 'Failed to save remarks');
  }
}

/* ======================================== 
   CLASS PROMOTION
======================================== */

let promotionData = {
  currentClassName: null,
  nextClassName: null,
  isTerminalClass: false,
  promotionPeriodActive: false
};

async function loadPromotionSection() {
  try {
    // Check if promotion period is active
    const settings = await window.getCurrentSettings();
    promotionData.promotionPeriodActive = settings.promotionPeriodActive || false;
    
    const statusBanner = document.getElementById('promotion-status-banner');
    const disabledBanner = document.getElementById('promotion-disabled-banner');
    const controls = document.getElementById('promotion-controls');
    const tableContainer = document.getElementById('promotion-table-container');

    // Shows an empty state in place of the class cards, controls and table
    const cards = document.querySelector('#promotions .promotion-info-cards');
    const emptyBox = document.getElementById('promotion-empty');
    const showNothing = opts => {
      cards.style.display = opts ? 'none' : '';
      emptyBox.hidden = !opts;
      emptyBox.innerHTML = opts ? TeacherKit.empty(opts) : '';
      if (opts) {
        if (controls) controls.style.display = 'none';
        if (tableContainer) tableContainer.style.display = 'none';
      }
    };
    showNothing(null);
    
    if (promotionData.promotionPeriodActive) {
      if (statusBanner) statusBanner.style.display = 'flex';
      if (disabledBanner) disabledBanner.style.display = 'none';
    } else {
      if (statusBanner) statusBanner.style.display = 'none';
      if (disabledBanner) disabledBanner.style.display = 'flex';
      showNothing({ art: 'promote', title: 'Nothing to promote yet', desc: 'Your pupil list will appear here when the promotion window opens.' });
      return;
    }
    
    // Check if teacher has assigned classes
    if (assignedClasses.length === 0) {
      document.getElementById('no-class-message').style.display = 'none';
      showNothing({ art: 'classes', title: 'No class assigned yet', desc: 'Ask the school admin to assign you to a class.' });
      return;
    } else {
      document.getElementById('no-class-message').style.display = 'none';
    }
    
    // Get first assigned class (teacher should only have one for promotion)
    const currentClass = assignedClasses[0];
    promotionData.currentClassName = currentClass.name;
    
    // Display current class
    document.getElementById('promotion-current-class').textContent = currentClass.name;
    document.getElementById('promotion-next-class').innerHTML = TeacherKit.sk(6);

    // Draw the real controls and table straight away; the figures shimmer until they arrive
    if (allPupils.length) {
      if (controls) controls.style.display = 'flex';
      if (tableContainer) tableContainer.style.display = 'block';
      paintPromotionSkeleton();
    }
    
    // Get next class in hierarchy
    const nextClass = await window.TeacherData.memo(['classes', 'settings'], `hierarchy/getNextClass/${currentClass.name}`,
      window.TeacherData.TTL.slow, () => window.classHierarchy.getNextClass(currentClass.name));
    promotionData.nextClassName = nextClass;
    
    // Check if terminal class
    promotionData.isTerminalClass = await window.TeacherData.memo(['classes', 'settings'], `hierarchy/isTerminalClass/${currentClass.name}`,
      window.TeacherData.TTL.slow, () => window.classHierarchy.isTerminalClass(currentClass.name));
    
    if (promotionData.isTerminalClass) {
      document.getElementById('promotion-next-class').textContent = 'Graduation (Alumni)';
      document.getElementById('terminal-class-message').style.display = 'block';
    } else if (nextClass) {
      document.getElementById('promotion-next-class').textContent = nextClass;
      document.getElementById('terminal-class-message').style.display = 'none';
    } else {
      document.getElementById('promotion-next-class').textContent = 'Not defined';
      window.showToast?.('Next class not found in hierarchy. Contact admin.', 'warning', 6000);
      if (controls) controls.style.display = 'none';
      if (tableContainer) tableContainer.style.display = 'none';
      setPromotionLoading(false);
      return;
    }
    
    if (!allPupils.length) {
      showNothing({ art: 'people', title: 'No pupils in your class', desc: 'There is nobody to promote yet.' });
      cards.style.display = '';
      return;
    }

    // Load pupils with performance data
    await loadPromotionPupils();
    
    // Show controls and table
    if (controls) controls.style.display = 'flex';
    if (tableContainer) tableContainer.style.display = 'block';
    
  } catch (error) {
    console.error('Error loading promotion section:', error);
    window.showToast?.('Failed to load promotion section', 'danger');
  }
}

async function loadPromotionPupils() {
  const tbody = document.getElementById('promotion-pupils-table');
  if (!tbody) return;
  paintPromotionSkeleton();

  try {
    const settings = await window.getCurrentSettings();
    const currentTerm = settings.term;
    // BUG 4 FIX: Also capture the current session to pass to calculatePupilAverage
    const currentSession = settings.session;

    const pupilsWithScores = await Promise.all(
      allPupils.map(async pupil => {
        // BUG 4 FIX: Pass currentSession so only this year's results are used
        const average = await calculatePupilAverage(pupil.id, currentTerm, currentSession);
        return {
          ...pupil,
          average: average.average,
          grade: average.grade
        };
      })
    );

    pupilsWithScores.sort((a, b) => b.average - a.average);

    tbody.innerHTML = '';

    pupilsWithScores.forEach(pupil => {
      const tr = document.createElement('tr');
      const avgDisplay = pupil.average > 0 ? `${pupil.average.toFixed(1)}%` : 'No results';
      const gradeClass = pupil.grade ? `grade-${pupil.grade}` : '';

      tr.innerHTML = `
        <td class="tp-roll-tick">
          <input type="checkbox"
                 class="pupil-promote-checkbox"
                 data-pupil-id="${pupil.id}"
                 data-pupil-name="${pupil.name}"
                 aria-label="Promote ${pupil.name}"
                 ${pupil.average >= 40 ? 'checked' : ''}>
        </td>
        <td class="tp-roll-name">${pupil.name}</td>
        <td class="tp-roll-avg">${avgDisplay}</td>
        <td class="tp-roll-grade">${pupil.grade || '-'}</td>
        <td class="tp-roll-status"><span class="tp-yes">Promote</span><span class="tp-no">Hold back</span></td>
      `;
      tbody.appendChild(tr);
    });

    setPromotionLoading(false);
    updateSelectAllCheckbox();
    TeacherKit.paginate([...tbody.rows], { key: 'promotion', pageSize: 20, into: tbody.closest('.table-container'), label: 'pupils' });

  } catch (error) {
    console.error('Error loading promotion pupils:', error);
    setPromotionLoading(false);
    TeacherKit.paginate([], { key: 'promotion' });
    AdminUI.showError(tbody, { title: 'Could not load pupils' });
  }
}

/** Marks the promotion controls and table as loading (or not). */
function setPromotionLoading(on) {
  ['promotion-controls', 'promotion-table-container'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('tp-loading', on);
    el.setAttribute('aria-busy', on ? 'true' : 'false');
  });
}

/** Same rows as the real table (one per pupil, paged the same way); every figure shimmers. */
function paintPromotionSkeleton() {
  const tbody = document.getElementById('promotion-pupils-table');
  if (!tbody) return;
  const widths = [10, 8.5, 11.5, 9, 10.5, 8];
  tbody.innerHTML = allPupils.map((_, i) => `
    <tr>
      <td class="tp-roll-tick"><input type="checkbox" class="pupil-promote-checkbox" disabled tabindex="-1"></td>
      <td class="tp-roll-name">${TeacherKit.sk(widths[i % widths.length])}</td>
      <td class="tp-roll-avg">${TeacherKit.sk(3.5)}</td>
      <td class="tp-roll-grade">${TeacherKit.sk(1.5)}</td>
      <td class="tp-roll-status">${TeacherKit.sk(4)}</td>
    </tr>`).join('');
  document.getElementById('promotion-count').textContent = '';
  setPromotionLoading(true);
  TeacherKit.paginate([...tbody.rows], { key: 'promotion', pageSize: 20, into: tbody.closest('.table-container'), label: 'pupils' });
}

// BUG 4 FIX: Added `session` parameter — only returns results from the current school year
async function calculatePupilAverage(pupilId, term, session) {
  try {
    const resultsSnap = await window.TeacherData.memo(['results'], `results/${pupilId}/${term}/${session || ''}`,
      window.TeacherData.TTL.entry, () => {
        // With session: only this year's approved results for this term
        let query = db.collection('results').where('pupilId', '==', pupilId).where('term', '==', term);
        if (session) query = query.where('session', '==', session);
        return query.get();
      });

    if (resultsSnap.empty) {
      return { average: 0, grade: null };
    }

    let totalScore = 0;
    let subjectCount = 0;

    resultsSnap.forEach(doc => {
      const data = doc.data();
      const ca = parseFloat(data.caScore) || 0;
      const exam = parseFloat(data.examScore) || 0;
      const score = ca + exam;

      totalScore += score;
      subjectCount++;
    });

    const average = subjectCount > 0 ? Math.round((totalScore / subjectCount) * 10) / 10 : 0;
    const grade = getGradeFromScore(average);

    return { average, grade };

  } catch (error) {
    console.error('Error calculating average for pupil:', pupilId, error);
    return { average: 0, grade: null };
  }
}

function getGradeFromScore(score) {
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

function selectAllForPromotion() {
  document.querySelectorAll('.pupil-promote-checkbox').forEach(checkbox => {
    checkbox.checked = true;
  });
  updateSelectAllCheckbox();
}

function deselectAllForPromotion() {
  document.querySelectorAll('.pupil-promote-checkbox').forEach(checkbox => {
    checkbox.checked = false;
  });
  updateSelectAllCheckbox();
}

function toggleAllPupilsPromotion(masterCheckbox) {
  const isChecked = masterCheckbox.checked;
  document.querySelectorAll('.pupil-promote-checkbox').forEach(checkbox => {
    checkbox.checked = isChecked;
  });
  updateSelectAllCheckbox();
}

function updateSelectAllCheckbox() {
  const allCheckboxes = document.querySelectorAll('.pupil-promote-checkbox');
  const checkedBoxes = document.querySelectorAll('.pupil-promote-checkbox:checked');
  const selectAllCheckbox = document.getElementById('select-all-pupils-promo');
  
  const count = document.getElementById('promotion-count');
  if (count) count.textContent = `${checkedBoxes.length} of ${allCheckboxes.length} to be promoted`;

  if (selectAllCheckbox && allCheckboxes.length > 0) {
    selectAllCheckbox.checked = allCheckboxes.length === checkedBoxes.length;
    selectAllCheckbox.indeterminate = checkedBoxes.length > 0 && checkedBoxes.length < allCheckboxes.length;
  }
}

// Tapping anywhere on a pupil's row ticks or unticks them
document.addEventListener('click', (e) => {
  if (e.target.closest('input')) return;
  const box = e.target.closest('#promotion-pupils-table tr')?.querySelector('.pupil-promote-checkbox');
  if (box && !box.disabled) box.click();
});

// Listen to individual checkbox changes
document.addEventListener('change', (e) => {
  if (e.target.classList.contains('pupil-promote-checkbox')) {
    updateSelectAllCheckbox();
  }
});

async function submitPromotionRequest() {
  if (!promotionData.currentClassName) {
    window.showToast?.('Promotion data not loaded. Please refresh the page.', 'danger');
    return;
  }

  if (!promotionData.isTerminalClass && !promotionData.nextClassName) {
    window.showToast?.('Next class not found in hierarchy. Contact admin.', 'danger');
    return;
  }

  const checkboxes = document.querySelectorAll('.pupil-promote-checkbox:checked');
  const promotedPupils = Array.from(checkboxes).map(cb => ({
    id: cb.dataset.pupilId,
    name: cb.dataset.pupilName
  }));

  const allCheckboxes = document.querySelectorAll('.pupil-promote-checkbox');
  const heldBackPupils = Array.from(allCheckboxes)
    .filter(cb => !cb.checked)
    .map(cb => ({
      id: cb.dataset.pupilId,
      name: cb.dataset.pupilName
    }));

  if (promotedPupils.length === 0) {
    if (!confirm('No pupils selected for promotion. This means all pupils will be held back. Continue?')) {
      return;
    }
  }

  const destinationText = promotionData.isTerminalClass
    ? 'Alumni (Graduation)'
    : promotionData.nextClassName;

  const confirmation = confirm(
    `Submit Promotion Request?\n\n` +
    `Promote: ${promotedPupils.length} pupil(s) to ${destinationText}\n` +
    `Hold back: ${heldBackPupils.length} pupil(s) in ${promotionData.currentClassName}\n\n` +
    `This request will be sent to the admin for approval.`
  );

  if (!confirmation) return;

  const submitBtn = document.getElementById('submit-promotion-btn');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="btn-loading">Submitting...</span>';
  }

  try {
    const settings = await window.getCurrentSettings();
    const currentSession = settings.session;

    let toClassId = null;
    if (!promotionData.isTerminalClass) {
      const classesSnap = await db.collection('classes')
        .where('name', '==', promotionData.nextClassName)
        .limit(1)
        .get();

      if (!classesSnap.empty) {
        toClassId = classesSnap.docs[0].id;
      } else {
        window.showToast?.('Next class not found in database. Contact admin.', 'danger');
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = '<i data-lucide="send" aria-hidden="true"></i> Submit Promotion List'; remarkIcons(submitBtn);
        }
        return;
      }
    }

    const promotionRequest = {
      fromSession: currentSession,
      fromClass: {
        id: assignedClasses[0].id,
        name: promotionData.currentClassName
      },
      toClass: promotionData.isTerminalClass
        ? { id: 'alumni', name: 'Alumni' }
        : { id: toClassId, name: promotionData.nextClassName },
      isTerminalClass: promotionData.isTerminalClass,
      promotedPupils: promotedPupils.map(p => p.id),
      promotedPupilsDetails: promotedPupils,
      heldBackPupils: heldBackPupils.map(p => p.id),
      heldBackPupilsDetails: heldBackPupils,
      initiatedBy: currentUser.uid,
      status: 'pending',
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };

    // BUG 6 FIX: Check if a promotion request already exists for this class and session.
    // If one exists, update it. If not, create a new one.
    const existingSnap = await db.collection('promotions')
      .where('fromClass.id', '==', assignedClasses[0].id)
      .where('fromSession', '==', currentSession)
      .where('status', '==', 'pending')
      .limit(1)
      .get();

    if (!existingSnap.empty) {
      // Update the existing pending request instead of creating a duplicate
      await db.collection('promotions').doc(existingSnap.docs[0].id).set(promotionRequest, { merge: true });
      console.log('✅ Existing promotion request updated:', existingSnap.docs[0].id);
    } else {
      // No existing request — create a new one
      promotionRequest.createdAt = firebase.firestore.FieldValue.serverTimestamp();
      await db.collection('promotions').add(promotionRequest);
      console.log('✅ New promotion request created');
    }

    console.log('✅ Promotion request submitted:', {
      type: promotionData.isTerminalClass ? 'Terminal → Alumni' : 'Regular',
      from: promotionData.currentClassName,
      to: destinationText,
      promoted: promotedPupils.length,
      heldBack: heldBackPupils.length
    });

    window.showToast?.(
      'Promotion request submitted successfully!\nAdmin will review and approve your recommendations.',
      'success',
      8000
    );

    await loadPromotionSection();

  } catch (error) {
    console.error('Error submitting promotion request:', error);
    window.handleError(error, 'Failed to submit promotion request');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = '<i data-lucide="send" aria-hidden="true"></i> Submit Promotion List'; remarkIcons(submitBtn);
    }
  }
}

// Make functions globally available
window.selectAllForPromotion = selectAllForPromotion;
window.deselectAllForPromotion = deselectAllForPromotion;
window.toggleAllPupilsPromotion = toggleAllPupilsPromotion;
window.submitPromotionRequest = submitPromotionRequest;

// Export all functions used by HTML
window.loadResultsTable = loadResultsTable;
window.saveAllResults = saveAllResults;
window.saveAllAttendance = saveAllAttendance;
window.loadRemarksData = loadRemarksData;
window.saveRemarks = saveRemarks;
window.loadAttendanceSection = loadAttendanceSection;
window.paginateTable = paginateTable; // ← EXPOSE FOR ATTENDANCE UI

// Helper for manual attendance save (used by attendance-teacher-ui.js)
window._saveAttendanceFromInputs = async function(inputs, term) {
  if (!inputs.length || !term) {
    window.showToast?.('No data to save', 'warning');
    return;
  }

  const pupilData = {};
  const validationErrors = [];

  inputs.forEach(input => {
    const pupilId = input.dataset.pupil;
    const field   = input.dataset.field;
    const value   = parseInt(input.value) || 0;
    if (value < 0) { validationErrors.push(`Negative value for ${field}`); return; }
    if (!pupilData[pupilId]) pupilData[pupilId] = {};
    pupilData[pupilId][field] = value;
  });

  for (const [pupilId, data] of Object.entries(pupilData)) {
    const { timesOpened = 0, timesPresent = 0, timesAbsent = 0 } = data;
    if (timesPresent > timesOpened) validationErrors.push(`Pupil ${pupilId}: Present > Opened`);
    if (timesAbsent  > timesOpened) validationErrors.push(`Pupil ${pupilId}: Absent > Opened`);
    if (timesPresent + timesAbsent > timesOpened) validationErrors.push(`Pupil ${pupilId}: Present+Absent > Opened`);
  }

  if (validationErrors.length > 0) {
    window.showToast?.(`Validation errors: ${validationErrors[0]}`, 'danger', 6000);
    return;
  }

  const settings = await window.getCurrentSettings();
  const currentSession = settings.session || 'Unknown';
  const encodedSession = currentSession.replace(/\//g, '-'); // ✅ FIXED: was missing this
  const batch = db.batch();

  for (const [pupilId, data] of Object.entries(pupilData)) {
    // ✅ FIX: doc ID now includes encodedSession (consistent with saveAllAttendance)
    const ref = db.collection('attendance').doc(`${pupilId}_${encodedSession}_${term}`);
    batch.set(ref, {
      pupilId, term,
      teacherId: currentUser.uid,
      session: currentSession,
      sessionTerm: `${currentSession}_${term}`,
      ...data,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
  }

  try {
    await batch.commit();
    window.showToast?.('Manual attendance totals saved', 'success');
  } catch (err) {
    window.handleError?.(err, 'Failed to save attendance');
  }
};

console.log('✓ Teacher portal v8.1.0 loaded - RACE CONDITIONS FIXED');
