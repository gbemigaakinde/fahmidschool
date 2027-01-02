/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Admin Portal JavaScript
 * 
 * @version 8.0.0
 * @date 2026-01-27
 * 
 */

'use strict';

/**
 * FINANCE: all fee, arrears and balance maths now lives in js/finance.js
 * (one copy, shared with the pupil portal and the receipt page).
 * The small functions below only hand over to it, because other parts of
 * this file still call them by these names.
 */
function getPreviousSessionName(currentSession) {
  return window.finance.getPreviousSessionName(currentSession);
}

/**
 * FIXED: Delete Item with Payment Protection
 * Prevents deletion of any financial records
 */
window.deleteItem = async function(collection, docId) {
  // CRITICAL: Block deletion of financial records
  if (collection === 'payments' || 
      collection === 'payment_transactions' || 
      collection === 'fee_structures' || 
      collection === 'arrears_log') {
    window.showToast?.(
      'Financial records cannot be deleted.\n\n' +
      'This is a security measure to maintain accurate financial history.\n\n' +
      'If you need to correct an error, contact your system administrator.',
      'danger',
      8000
    );
    return;
  }
  
  if (!confirm('Are you sure you want to delete this item? This action cannot be undone.')) {
    return;
  }
  
  try {
    const itemDoc = await db.collection(collection).doc(docId).get();
    const itemData = itemDoc.exists ? itemDoc.data() : {};
    
    if (collection !== 'teachers' && collection !== 'pupils') {
    await db.collection('audit_log').add({
      action: 'delete_item',
      collection: collection,
      documentId: docId,
      deletedData: {
        name: itemData.name || 'Unknown',
        email: itemData.email || 'Unknown',
      },
      performedBy: auth.currentUser.uid,
      performedByEmail: auth.currentUser.email,
      timestamp: firebase.firestore.FieldValue.serverTimestamp(),
      userAgent: navigator.userAgent
    });

    }

    if (collection === 'pupils') {
      await window.FahmidAPI.post('/admin/delete-user', { uid: docId, kind: 'pupil' });
      window.showToast?.('Pupil deleted successfully', 'success');
      loadPupils();
    } else if (collection === 'teachers') {
      await window.FahmidAPI.post('/admin/delete-user', { uid: docId, kind: 'teacher' });
      try {
        await syncTeacherCopies(docId);
        window.showToast?.('Teacher deleted successfully', 'success');
      } catch (syncError) {
        console.warn('Teacher deleted, but classes were not updated:', syncError.message);
        window.showToast?.('Teacher deleted. Please assign a new teacher to their class.', 'warning', 8000);
      }
      loadTeachers();
      loadTeacherAssignments();
    } else {
      await db.collection(collection).doc(docId).delete();
      window.showToast?.('Item deleted successfully', 'success');
      
      switch(collection) {
        case 'classes':
          loadClasses();
          loadTeacherAssignments();
          break;
        case 'subjects':
          loadSubjects();
          break;
        case 'announcements':
          _annForget(docId);            // no need to read the list again
          loadAdminAnnouncements();
          break;
      }
    }
    
    loadDashboardStats();

  } catch (error) {
    console.error('Error deleting document:', error);
    window.handleError?.(error, 'Failed to delete item');
  }
};

const db = window.db;
const auth = window.auth;

console.log('🔧 Admin.js v7.0.0 loading...');

/* =====================================================
   ACCOUNT CREATION (done on the school server)
   The server creates the sign-in account and the "users" record.
   The browser then sends the password-reset email.
===================================================== */

window.createSecondaryUser = async function (email, password, role) {
  if (!auth.currentUser) throw new Error('Not authenticated');
  if (!window.FahmidAPI) throw new Error('School server connection not loaded. Please refresh the page.');

  const result = await window.FahmidAPI.post('/admin/create-user', { email, password, role });
  if (!result || !result.uid) throw new Error('User creation returned no UID');

  // Non-fatal: if this fails, the admin can resend the reset email later.
  try {
    try {
      await window.FahmidAPI.post('/email/password-reset', { email }, { anonymous: true });
    } catch (mailError) {
      if (mailError.status === 429) throw mailError;
      await auth.sendPasswordResetEmail(email);
    }
  } catch (emailError) {
    console.warn('Password reset email failed (non-fatal):', emailError.message);
  }
  return result.uid;
};

// If saving the profile fails after the account was made, remove the account again.
window.rollbackNewUser = async function (uid, kind) {
  try { await window.FahmidAPI.post('/admin/delete-user', { uid, kind }); }
  catch (e) { console.warn('Could not clean up the new account:', e.message); }
};

/* =====================================================
   WAIT FOR AUTHENTICATION
===================================================== */

console.log('🔐 Waiting for authentication...');

let authUser = null;
let domReady = false;

function tryInitialize() {
  if (authUser && domReady) {
    console.log('✅ Both auth and DOM ready - initializing portal');
    initializeAdminPortal();
  } else {
    console.log(`⏳ Waiting... (auth: ${!!authUser}, dom: ${domReady})`);
  }
}

// Wait for authentication
window.checkRole('admin')
  .then(async user => {
    console.log('✓ Admin authenticated:', user.email);
    authUser = user;
    tryInitialize();
  })
  .catch(err => {
    console.error('❌ Authentication failed:', err);
  });

// Wait for DOM
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    console.log('✓ DOM ready');
    domReady = true;
    tryInitialize();
  });
} else {
  console.log('✓ DOM already ready');
  domReady = true;
  tryInitialize();
}

// Logout handler
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('admin-logout')?.addEventListener('click', (e) => {
    e.preventDefault();
    window.logout();
  });
});

// ============================================
// INITIALIZATION WITH DATA LOADING
// ============================================

/**
 * Initialize admin portal with proper loading sequence
 */
async function initializeAdminPortal() {
  console.log('🚀 Initializing admin portal...');

  const sidebar    = document.getElementById('admin-sidebar');
  const hamburger  = document.getElementById('hamburger');
  const dashboard  = document.getElementById('dashboard');

  if (!sidebar || !hamburger || !dashboard) {
    console.error('❌ Critical elements missing, retrying in 200ms...');
    setTimeout(initializeAdminPortal, 200);
    return;
  }

  // Only set up sidebar if not already done.
  if (!window.adminSidebarInitialized) {
    setupSidebarNavigation();
  }

  isLoadingAdminData = true;

  try {
    await loadDashboardStats();
    adminDataLoaded = true;
    isLoadingAdminData = false;
  } catch (error) {
    console.error('❌ Failed to load admin data:', error);
    isLoadingAdminData = false;
    adminDataLoaded = false;
    window.showToast?.('Some data failed to load.', 'warning', 6000);
  }

  showSection('dashboard');

  try {
    await window.classHierarchy.initializeClassHierarchy();
  } catch (error) {
    console.error('⚠️ Class hierarchy init failed:', error);
  }

  console.log('✅ Admin portal initialized');
}

// ============================================
// LOADING STATE FLAGS
// ============================================
let adminDataLoaded = false;
let isLoadingAdminData = false;

// ============================================
// SIDEBAR NAVIGATION SETUP
// ============================================

function setupSidebarNavigation() {
  // Hard guard: one-time initialization only
  if (window.adminSidebarInitialized === true) {
    console.log('⚠️ Sidebar already initialized, skipping');
    return;
  }

  const hamburger = document.getElementById('hamburger');
  const sidebar   = document.getElementById('admin-sidebar');

  if (!hamburger || !sidebar) {
    console.error('❌ Hamburger or sidebar not found!');
    return;
  }

  console.log('✓ Setting up sidebar navigation...');

  // ── Hamburger toggle ───────────────────────────────────────────────────────
  // Clone to remove any stale listeners baked in from HTML or previous runs
  const newHamburger = hamburger.cloneNode(true);
  hamburger.parentNode.replaceChild(newHamburger, hamburger);
  const freshHamburger = document.getElementById('hamburger');

  freshHamburger.addEventListener('click', function (e) {
    e.preventDefault();
    e.stopPropagation();

    const isNowOpen = sidebar.classList.toggle('active');
    freshHamburger.classList.toggle('active', isNowOpen);
    freshHamburger.setAttribute('aria-expanded', String(isNowOpen));
    document.body.style.overflow = isNowOpen ? 'hidden' : '';

    console.log('🔘 Hamburger toggled. Sidebar open:', isNowOpen);
  });

  // ── Outside-click closes sidebar
  if (!window._adminSidebarOutsideClickHandler) {
    window._adminSidebarOutsideClickHandler = function (e) {
      const sb = document.getElementById('admin-sidebar');
      const hb = document.getElementById('hamburger');

      if (!sb || !sb.classList.contains('active')) return;
      if (sb.contains(e.target)) return;
      if (hb && hb.contains(e.target)) return;

      sb.classList.remove('active');
      if (hb) {
        hb.classList.remove('active');
        hb.setAttribute('aria-expanded', 'false');
      }
      document.body.style.overflow = '';
      console.log('📍 Sidebar closed (outside click)');
    };

    document.addEventListener('click', window._adminSidebarOutsideClickHandler);
  }

  // ── Escape key ─────────────────────────────────────────────────────────────
  if (!window._adminSidebarEscHandler) {
    window._adminSidebarEscHandler = function (e) {
      const sb = document.getElementById('admin-sidebar');
      const hb = document.getElementById('hamburger');

      if (e.key === 'Escape' && sb && sb.classList.contains('active')) {
        sb.classList.remove('active');
        if (hb) {
          hb.classList.remove('active');
          hb.setAttribute('aria-expanded', 'false');
        }
        document.body.style.overflow = '';
        console.log('⌨️ Sidebar closed (Escape)');
      }
    };

    document.addEventListener('keydown', window._adminSidebarEscHandler);
  }

  // ── Sidebar nav links ──────────────────────────────────────────────────────
  sidebar.querySelectorAll('a[data-section]').forEach(link => {
    link.addEventListener('click', function (e) {
      e.preventDefault();
      const sectionId = this.dataset.section;
      if (!sectionId) return;

      document.querySelectorAll('.sidebar-link').forEach(l => l.classList.remove('active'));
      this.classList.add('active');

      showSection(sectionId);

      // Close sidebar on mobile
      if (window.innerWidth <= 1024) {
        const sb = document.getElementById('admin-sidebar');
        const hb = document.getElementById('hamburger');
        if (sb) sb.classList.remove('active');
        if (hb) {
          hb.classList.remove('active');
          hb.setAttribute('aria-expanded', 'false');
        }
        document.body.style.overflow = '';
      }
    });
  });

  // ── Resize handler ─────────────────────────────────────────────────────────
  if (!window._adminSidebarResizeHandler) {
    let resizeTimer;
    window._adminSidebarResizeHandler = function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        const sb = document.getElementById('admin-sidebar');
        const hb = document.getElementById('hamburger');

        if (window.innerWidth > 1024 && sb && sb.classList.contains('active')) {
          sb.classList.remove('active');
          if (hb) {
            hb.classList.remove('active');
            hb.setAttribute('aria-expanded', 'false');
          }
          document.body.style.overflow = '';
        }
      }, 250);
    };

    window.addEventListener('resize', window._adminSidebarResizeHandler);
  }

  // ✅ Set flag LAST — only after everything is fully wired up
  window.adminSidebarInitialized = true;
  console.log('✅ Sidebar navigation initialized');
}

// ============================================
// SHOW SECTION
// ============================================
function showSection(sectionId) {
  if (!sectionId) {
    console.error('❌ showSection called with no sectionId');
    return;
  }

  console.log(`📄 Showing section: ${sectionId}`);

  // Check if data is loaded (except dashboard)
  if (!adminDataLoaded && sectionId !== 'dashboard' && !isLoadingAdminData) {
    window.showToast?.('Loading data, please wait...', 'info', 3000);
    console.warn('⚠️ Data not loaded yet, showing dashboard instead');
    sectionId = 'dashboard'; // Fallback to dashboard
  }

  // Hide only TOP-LEVEL sections, not nested .admin-card elements
  document
    .querySelectorAll('main > .content-wrapper > .admin-card')
    .forEach(card => {
      card.style.display = 'none';
    });

  // Show target section
  const section = document.getElementById(sectionId);
  if (!section) {
    console.error(`❌ Section not found: ${sectionId}`);
    return;
  }

  section.style.display = 'block';

  // Update active link
  document.querySelectorAll('.sidebar-link').forEach(link => {
    link.classList.remove('active');
  });

  const activeLink = document.querySelector(
    `.sidebar-link[data-section="${sectionId}"]`
  );

  if (activeLink) {
    activeLink.classList.add('active');

    // Expand parent group if nested
    const parentGroup = activeLink.closest(
      '.sidebar-group-content-modern'
    );

    if (parentGroup) {
      parentGroup.classList.add('active');
      const toggle = parentGroup.previousElementSibling;

      if (toggle?.classList.contains('sidebar-group-toggle-modern')) {
        toggle.setAttribute('aria-expanded', 'true');
        const icon = toggle.querySelector('.toggle-icon');
        if (icon) icon.style.transform = '';
      }
    }
  }

  // Load section data
  loadSectionData(sectionId);

  // Close mobile sidebar
  const sidebar = document.getElementById('admin-sidebar');
  const hamburger = document.getElementById('hamburger');

  if (sidebar?.classList.contains('active')) {
    sidebar.classList.remove('active');
    hamburger?.classList.remove('active');
    hamburger?.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
  }
}

/**
 * Load Settings Form
 */
document.addEventListener('DOMContentLoaded', () => {
  console.log('📝 Setting up settings form handler...');

  const settingsForm = document.getElementById('settings-form');

  if (!settingsForm) {
    console.warn('⚠️ Settings form not found');
    return;
  }

  // Remove old handlers by cloning
  const newSettingsForm = settingsForm.cloneNode(true);
  settingsForm.parentNode.replaceChild(newSettingsForm, settingsForm);

  const freshForm = document.getElementById('settings-form');

  freshForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    e.stopPropagation();

    console.log('🎯 Settings form submitted');

    const startYear      = parseInt(document.getElementById('session-start-year').value);
    const endYear        = parseInt(document.getElementById('session-end-year').value);
    const startDate      = document.getElementById('session-start-date').value;
    const endDate        = document.getElementById('session-end-date').value;
    const newTerm        = document.getElementById('current-term').value;
    const resumptionDate = document.getElementById('resumption-date').value;

    if (!startYear || !endYear || !startDate || !endDate || !newTerm || !resumptionDate) {
      window.showToast?.('Please fill all required fields', 'warning');
      return;
    }

    if (endYear <= startYear) {
      window.showToast?.('End year must be after start year', 'warning');
      return;
    }

    const submitBtn = freshForm.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span class="btn-loading">Saving...</span>';
    }

    try {
      // Get OLD settings to detect term changes
      const oldSettings  = await window.getCurrentSettings();
      const oldTerm      = oldSettings.term;
      const oldSession   = oldSettings.session;
      const session      = `${startYear}/${endYear}`;
      // A new session is a new term for fees, even if the term name is the same.
      const periodChanged = !!oldTerm && (oldTerm !== newTerm || oldSession !== session);

      if (periodChanged) {
        const missing = await classesMissingFee(newTerm);
        if (missing.length && !confirm(
          `${missingFeeText(missing, newTerm)}\n\n` +
          'Those pupils cannot pay the new term fee until you set it in Fee Management.\n\nChange the term anyway?'
        )) return;
      }

      // Lock the outgoing term's report cards BEFORE the term/session changes,
      // while their data and "next term begins" date are still in place.
      if (window.ReportFreeze) {
        const frz = await window.ReportFreeze.freezeBeforeTransition(session, newTerm);
        if (!frz.ok) {
          window.showToast?.('Settings were not saved because the report cards could not be locked.', 'warning', 8000);
          return;
        }
      }

      // Save new settings
      await db.collection('settings').doc('current').set({
        currentSession: {
          name:      session,
          startYear: startYear,
          endYear:   endYear,
          startDate: firebase.firestore.Timestamp.fromDate(new Date(startDate)),
          endDate:   firebase.firestore.Timestamp.fromDate(new Date(endDate))
        },
        term:          newTerm,
        session:       session,
        resumptionDate: firebase.firestore.Timestamp.fromDate(new Date(resumptionDate)),
        updatedAt:     firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
      window.SessionCache?.clearCache('settings');

      window.finance?.clearFeeCache?.();

      // A session moved on by hand gets the calendar too
      if (oldSession !== session) await window.restoreCalendarForNewSession?.(oldSession, session);

      // Carry arrears forward whenever the term or session changes
      if (periodChanged) {
        console.log(`⚠️ Term changed: ${oldTerm} → ${newTerm}`);
        console.log('🔄 Automatically migrating arrears...');

        window.showToast?.('Migrating outstanding balances to new term...', 'info', 3000);

        const result = await migrateArrearsOnTermChange(oldTerm, newTerm, session);

        if (result.success && result.arrearsCount > 0) {
          window.showToast?.(
            `✓ Settings saved & arrears migrated!\n\n` +
            `${result.arrearsCount} pupil(s) with outstanding balances moved to ${newTerm}\n` +
            `Total arrears: ₦${result.totalArrears.toLocaleString()}`,
            'success',
            10000
          );
        } else {
          window.showToast?.('Settings saved! No outstanding arrears to migrate.', 'success');
        }

      } else {
        window.showToast?.('Settings saved successfully!', 'success');
      }

      await loadCurrentSettings();
      await loadSessionHistory();

    } catch (error) {
      console.error('❌ Error saving settings:', error);
      window.handleError?.(error, 'Failed to save settings');
    } finally {
      if (submitBtn) {
        submitBtn.disabled  = false;
        submitBtn.innerHTML = 'Save Settings';
      }
    }
  });

  console.log('✅ Settings form handler registered');
});

/**
 * Load Audit Log Section
 */
// Global variable to store all audit log data
let allAuditLogsData = [];

async function loadAuditLog() {
  console.log('📋 Loading audit log...');
  
  const container = document.getElementById('audit-log-container');
  if (!container) {
    console.error('❌ audit-log-container element not found');
    return;
  }
  
  container.innerHTML = `
    <div style="text-align:center; padding:var(--space-2xl);">
      <div class="spinner"></div>
      <p>Loading audit log...</p>
    </div>
  `;
  
  try {
    // Get latest 100 audit entries
    const logsSnap = await db.collection('audit_log')
      .orderBy('timestamp', 'desc')
      .limit(100)
      .get();
    
    if (logsSnap.empty) {
      container.innerHTML = AdminUI.emptyState({
        art: 'log',
        title: 'No audit entries yet',
        desc: 'Every administrative action, such as adding a pupil or approving results, is recorded here for compliance and security.'
      });
      allAuditLogsData = [];
      return;
    }
    
    const logs = [];
    logsSnap.forEach(doc => {
      logs.push({ id: doc.id, ...doc.data() });
    });
    
    // Store globally for search
    allAuditLogsData = logs;
    
    // Render audit log table with search
    container.innerHTML = `
      <div style="margin-bottom:var(--space-lg);">
        <input 
          type="text" 
          id="audit-search" 
          placeholder="Search by email, action, or collection..." 
          style="width:100%; padding:var(--space-sm); border:1px solid var(--color-gray-300); border-radius:var(--radius-sm);"
          data-on-input="filterAuditLog">
        <p id="audit-search-count" style="margin-top: var(--space-xs); font-size: var(--text-sm); color: var(--color-gray-600);"></p>
      </div>
      
      <div class="table-container">
        <table class="responsive-table" id="audit-log-table">
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Action</th>
              <th>Collection</th>
              <th>Performed By</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody id="audit-log-tbody"></tbody>
        </table>
      </div>
      
      <button 
        class="btn btn-secondary" 
        data-on-click="downloadAuditLog" 
        style="margin-top:var(--space-lg);">
        Download Full Audit Log (CSV)
      </button>
    `;
    
    // Render with pagination
    renderAuditLogTable(allAuditLogsData);
    
    console.log(`✓ Loaded ${logs.length} audit log entries`);
    
  } catch (error) {
    console.error('❌ Error loading audit log:', error);
    container.innerHTML = AdminUI.emptyState({
      tone: 'error', art: 'alert',
      title: 'Could not load the audit log',
      desc: AdminUI.esc(error.message || 'Please check your connection and try again.'),
      action: { label: 'Try again', act: 'loadAuditLog' }
    });
    window.showToast?.('Failed to load audit log', 'danger');
  }
}

/**
 * Render audit log table with pagination
 */
function renderAuditLogTable(logsData) {
  const tbody = document.getElementById('audit-log-tbody');
  if (!tbody) return;
  
  tbody.innerHTML = '';
  
  if (logsData.length === 0) {
    AdminUI.showEmpty(tbody, {
      art: 'search',
      title: 'No entries match your search',
      desc: 'Try a different email, action or collection name.'
    });
    return;
  }
  
  paginateTable(logsData, 'audit-log-tbody', 25, (log, tbody) => {
    const timestamp = log.timestamp 
      ? log.timestamp.toDate().toLocaleString('en-GB')
      : 'Unknown';
    
    const actionBadge = getActionBadge(log.action);
    
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td data-label="Timestamp">${timestamp}</td>
      <td data-label="Action">${actionBadge}</td>
      <td data-label="Collection">${log.collection || '-'}</td>
      <td data-label="Performed By">${log.performedByEmail || 'Unknown'}</td>
      <td data-label="Details">
        <button class="btn-small btn-secondary" data-on-click="viewAuditDetails" data-args="${actArgs(log.id)}">
          View Details
        </button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

/**
 * Filter audit log by search term
 */
function filterAuditLog() {
  const searchInput = document.getElementById('audit-search');
  if (!searchInput) return;
  
  const searchTerm = searchInput.value.toLowerCase().trim();
  
  if (!searchTerm) {
    renderAuditLogTable(allAuditLogsData);
    return;
  }
  
  // Filter across all fields
  const filtered = allAuditLogsData.filter(log => {
    const email = (log.performedByEmail || '').toLowerCase();
    const action = (log.action || '').toLowerCase();
    const collection = (log.collection || '').toLowerCase();
    
    return email.includes(searchTerm) || 
           action.includes(searchTerm) || 
           collection.includes(searchTerm);
  });
  
  console.log(`Audit log search: "${searchTerm}" → ${filtered.length} of ${allAuditLogsData.length} matches`);
  
  renderAuditLogTable(filtered);
  
  const countDisplay = document.getElementById('audit-search-count');
  if (countDisplay) {
    countDisplay.textContent = filtered.length === allAuditLogsData.length 
      ? '' 
      : `Showing ${filtered.length} of ${allAuditLogsData.length}`;
  }
}

// Make functions globally available
window.filterAuditLog = filterAuditLog;
window.renderAuditLogTable = renderAuditLogTable;

// Make functions globally available
window.loadAuditLog = loadAuditLog;
window.viewAuditDetails = viewAuditDetails;
window.downloadAuditLog = downloadAuditLog;

/**
 * Helper: Get action badge with color coding
 */
function getActionBadge(action) {
  const name = String(action || 'unknown');
  const colours = {
    delete_user: '#c62f3e', delete_item: '#b35300', create_user: '#1e7e34',
    update_settings: '#1565c0', promotion_approved: '#2e7d32', promotion_rejected: '#c62828'
  };
  // Any other action is coloured by what it does, so new ones get a badge too.
  const byVerb = [
    [/delete|remove|purge|reject/, '#c62f3e'],
    [/disable|revoke|unlock|cancel/, '#b35300'],
    [/create|add|enable|approve|grant|restore/, '#1e7e34'],
    [/freeze|lock/, '#5b3fa8'],
    [/update|edit|set|change/, '#1565c0']
  ];
  const colour = colours[name] || (byVerb.find(([verb]) => verb.test(name)) || [null, '#4f5570'])[1];
  const mark = name === 'promotion_approved' ? '✓ ' : name === 'promotion_rejected' ? '✗ ' : '';
  return `<span style="display:inline-block; max-width:100%; overflow-wrap:anywhere; background:${colour}; color:#fff; padding:4px 8px; border-radius:4px; font-size:12px; font-weight:600;">${mark}${alumEsc(name.replace(/[_-]+/g, ' ').toUpperCase())}</span>`;
}

/**
 * View detailed audit log entry
 */
async function viewAuditDetails(logId) {
  try {
    const logDoc = await db.collection('audit_log').doc(logId).get();
    
    if (!logDoc.exists) {
      window.showToast?.('Audit log entry not found', 'danger');
      return;
    }
    
    const log = logDoc.data();
    
    // Create modal
    const modal = document.createElement('div');
    modal.style.cssText = 'position:fixed; top:0; left:0; right:0; bottom:0; background:rgba(0,0,0,0.5); display:flex; align-items:center; justify-content:center; z-index:10000; overflow-y:auto; padding:var(--space-lg);';
    modal.innerHTML = `
      <div style="background:white; padding:var(--space-2xl); border-radius:var(--radius-lg); max-width:700px; width:90%; max-height:80vh; overflow-y:auto;">
        <h3 style="margin-top:0;">Audit Log Details</h3>
        
        <div style="margin-bottom:var(--space-md);">
          <strong>Action:</strong> ${getActionBadge(log.action)}
        </div>
        
        <div style="margin-bottom:var(--space-md);">
          <strong>Timestamp:</strong> ${log.timestamp ? log.timestamp.toDate().toLocaleString('en-GB') : 'Unknown'}
        </div>
        
        <div style="margin-bottom:var(--space-md);">
          <strong>Performed By:</strong> ${log.performedByEmail || 'Unknown'} 
          <span style="color:var(--color-gray-600); font-size:var(--text-sm);">(${log.performedBy || 'Unknown ID'})</span>
        </div>
        
        <div style="margin-bottom:var(--space-md);">
          <strong>Collection:</strong> ${log.collection || 'N/A'}
        </div>
        
        <div style="margin-bottom:var(--space-md);">
          <strong>Document ID:</strong> 
          <code style="background:#f5f5f5; padding:2px 6px; border-radius:4px;">${log.documentId || 'N/A'}</code>
        </div>
        
        ${log.deletedData ? `
          <div style="margin-bottom:var(--space-md);">
            <strong>Deleted Data:</strong>
            <pre style="background:#f5f5f5; padding:var(--space-md); border-radius:var(--radius-sm); overflow-x:auto; font-size:12px; max-height:300px;">${JSON.stringify(log.deletedData, null, 2)}</pre>
          </div>
        ` : ''}
        
        ${log.changes ? `
          <div style="margin-bottom:var(--space-md);">
            <strong>Changes Made:</strong>
            <pre style="background:#f5f5f5; padding:var(--space-md); border-radius:var(--radius-sm); overflow-x:auto; font-size:12px; max-height:300px;">${JSON.stringify(log.changes, null, 2)}</pre>
          </div>
        ` : ''}
        
        <div style="margin-bottom:var(--space-md);">
          <strong>User Agent:</strong>
          <div style="font-size:12px; color:var(--color-gray-600); word-break:break-all;">${log.userAgent || 'Unknown'}</div>
        </div>
        
        <button class="btn btn-primary" data-on-click="removeFixedOverlay">Close</button>
      </div>
    `;
    
    document.body.appendChild(modal);
    
    // Close on Escape key
    const escapeHandler = (e) => {
      if (e.key === 'Escape') {
        modal.remove();
        document.removeEventListener('keydown', escapeHandler);
      }
    };
    document.addEventListener('keydown', escapeHandler);
    
  } catch (error) {
    console.error('Error loading audit details:', error);
    window.showToast?.('Failed to load audit details', 'danger');
  }
}

/**
 * Download full audit log as CSV
 */
async function downloadAuditLog() {
  try {
    window.showToast?.('Preparing audit log export...', 'info', 2000);
    
    const EXPORT_LIMIT = 5000;

    const logsSnap = await db.collection('audit_log')
      .orderBy('timestamp', 'desc')
      .limit(EXPORT_LIMIT)
      .get();
    
    if (logsSnap.empty) {
      window.showToast?.('No audit logs to download', 'info');
      return;
    }
    
    let csv = 'Timestamp,Action,Collection,Document ID,Performed By,Email,User Agent\n';
    
    logsSnap.forEach(doc => {
      const log = doc.data();
      const timestamp = log.timestamp ? log.timestamp.toDate().toISOString() : '';
      const action = (log.action || '').replace(/"/g, '""');
      const collection = (log.collection || '').replace(/"/g, '""');
      const docId = (log.documentId || '').replace(/"/g, '""');
      const userId = (log.performedBy || '').replace(/"/g, '""');
      const email = (log.performedByEmail || '').replace(/"/g, '""');
      const userAgent = (log.userAgent || '').replace(/"/g, '""');
      
      csv += `"${timestamp}","${action}","${collection}","${docId}","${userId}","${email}","${userAgent}"\n`;
    });
    
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `audit_log_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
    
    if (logsSnap.size >= EXPORT_LIMIT) {
      window.showToast?.(
        `✓ Exported the most recent ${logsSnap.size} audit log entries. ` +
        `There are older entries beyond this that were not included.`,
        'warning',
        8000
      );
    } else {
      window.showToast?.(`Exported ${logsSnap.size} audit log entries`, 'success');
    }
    
  } catch (error) {
    console.error('Error downloading audit log:', error);
    window.showToast?.('Failed to download audit log', 'danger');
  }
}

// ============================================
// LOAD SECTION DATA (Defensive loading)
// ============================================

/**
 * Load section data with validation
 */
function loadSectionData(sectionId) {
  console.log(`📊 Loading data for: ${sectionId}`);
  
  // Show loading indicator for data-heavy sections
  const showLoadingForSection = (id) => {
    const section = document.getElementById(id);
    if (!section) return;
    
    const container = section.querySelector('.table-container tbody') || 
                      section.querySelector('.stats-grid') ||
                      section;
    
    if (container) {
      const loadingDiv = document.createElement('div');
      loadingDiv.className = 'section-loading';
      loadingDiv.style.cssText = 'text-align:center; padding:var(--space-2xl); color:var(--color-gray-600);';
      loadingDiv.innerHTML = `
        <div class="spinner" style="margin: 0 auto var(--space-md);"></div>
        <p>Loading ${id.replace(/-/g, ' ')}...</p>
      `;
      container.innerHTML = '';
      container.appendChild(loadingDiv);
    }
  };
  
  try {
    // Show loading state for sections that take time
    const loadingSections = ['teachers', 'pupils', 'classes', 'subjects'];
    if (loadingSections.includes(sectionId)) {
      showLoadingForSection(sectionId);
    }
    
    switch(sectionId) {
      case 'dashboard':
        loadDashboardStats();
        break;
      case 'teachers':
        loadTeachers();
        break;
      case 'pupils':
        loadPupils();
        break;
      case 'classes':
        loadClasses();
        break;
      case 'subjects':
        loadSubjects();
        break;
      case 'assign-teachers':
        loadTeacherAssignments();
        break;
      case 'promotion-requests':
        loadPromotionRequests();
        break;
      case 'result-approvals':
        loadResultApprovals();
        break;
      case 'announcements':
        loadAdminAnnouncements();
        break;
      case 'alumni':
        loadAlumni();
        break;
      case 'audit-log':
        loadAuditLog();
        break;
      case 'view-results':
        loadViewResultsSection();
        break;
      case 'settings':
        loadCurrentSettings();
        loadSessionHistory();
        break;
      case 'fee-management':
        loadFeeManagementSection();
        break;
      case 'record-payment':
        loadPaymentRecordingSection();
        break;
      case 'outstanding-fees':
        loadOutstandingFeesReport();
        break;
      case 'financial-reports':
        loadFinancialReports();
        break;
      case 'school-calendar':
         loadSchoolCalendarSection();
         break;
      case 'timetable':
        window.loadTimetableSection?.();
        break;
      case 'lesson-notes':
        loadLessonNotesAdminSection();
        break;
      case 'documents':
        window.loadDocumentsSection?.();
        break;
      case 'report-archive':
        window.loadReportArchiveSection?.();
        break;
      default:
        console.log(`ℹ️ No data loader for: ${sectionId}`);
    }
  } catch (error) {
    console.error(`❌ Error loading ${sectionId}:`, error);
    window.showToast?.(`Failed to load ${sectionId}`, 'danger');
  }
}

let _pupilEditToken = 0;
let _teacherEditToken = 0;

/* ======================================== 
   PROMOTION REQUESTS MANAGEMENT
======================================== */

let currentPromotionId = null;
let currentPromotionData = null;

const PROMOTION_PAGE = 25;
let _promotions = [];          // { id, data }, newest first
let _promotionCursor = null;   // last record of the newest-first query, for "Load older"
let _promotionRequest = 0;
const _teacherNames = new Map();

const promotionTime = r => r.data.createdAt?.toMillis?.() || 0;

/** Adds any teacher names not yet known, 30 to a query. */
async function loadTeacherNames(ids) {
  const wanted = [...new Set(ids)].filter(id => id && !_teacherNames.has(id));
  const chunks = [];
  for (let i = 0; i < wanted.length; i += 30) chunks.push(wanted.slice(i, i + 30));
  await Promise.all(chunks.map(async chunk => {
    const snap = await db.collection('teachers')
      .where(firebase.firestore.FieldPath.documentId(), 'in', chunk).get();
    snap.forEach(doc => _teacherNames.set(doc.id, doc.data().name));
  }));
}

/**
 * The newest requests, plus every request still open however old it is.
 * Older finished ones are read only when asked for.
 */
async function loadPromotionRequests() {
  const tbody = document.getElementById('promotion-requests-table');
  if (!tbody) return;
  const request = ++_promotionRequest;

  // On a return visit the rows stay on screen while fresh ones are fetched.
  // Every action checks the request's status again before changing anything.
  const refreshing = !!tbody.querySelector('[data-promotion-id]');
  if (refreshing) {
    tbody.setAttribute('aria-busy', 'true');
  } else {
    AdminUI.clearPagination(tbody);
    tbody.innerHTML = '<tr><td colspan="7" class="table-loading">Loading promotion requests...</td></tr>';
  }

  loadPromotionPeriodStatus();   // shows its own errors; the list does not wait for it

  try {
    const list = db.collection('promotions');
    const [recent, open] = await Promise.all([
      window.finance._fromServer(list.orderBy('createdAt', 'desc').limit(PROMOTION_PAGE)),
      window.finance._fromServer(list.where('status', 'in', ['pending', 'processing']))
    ]);
    const byId = new Map();
    [...recent.docs, ...open.docs].forEach(doc => byId.set(doc.id, { id: doc.id, data: doc.data() }));
    await loadTeacherNames([...byId.values()].map(r => r.data.initiatedBy));
    if (request !== _promotionRequest) return;

    _promotions = [...byId.values()].sort((a, b) => promotionTime(b) - promotionTime(a));
    _promotionCursor = recent.docs.length === PROMOTION_PAGE ? recent.docs[recent.docs.length - 1] : null;
    tbody.removeAttribute('aria-busy');
    renderPromotionRequests(refreshing);

  } catch (error) {
    if (request !== _promotionRequest) return;
    console.error('Error loading promotion requests:', error);
    window.showToast?.('Failed to load promotion requests', 'danger');
    tbody.removeAttribute('aria-busy');
    AdminUI.showError(tbody, {
      title: 'Could not load promotion requests',
      action: { label: 'Try again', act: 'loadPromotionRequests', secondary: true }
    });
  }
}

async function loadOlderPromotions(button) {
  if (!_promotionCursor) return;
  const request = _promotionRequest;
  button.disabled = true;
  button.textContent = 'Loading...';
  try {
    const snap = await window.finance._fromServer(db.collection('promotions')
      .orderBy('createdAt', 'desc').startAfter(_promotionCursor).limit(PROMOTION_PAGE));
    await loadTeacherNames(snap.docs.map(d => d.data().initiatedBy));
    if (request !== _promotionRequest) return;
    const known = new Set(_promotions.map(r => r.id));
    snap.docs.forEach(doc => { if (!known.has(doc.id)) _promotions.push({ id: doc.id, data: doc.data() }); });
    _promotions.sort((a, b) => promotionTime(b) - promotionTime(a));
    _promotionCursor = snap.docs.length === PROMOTION_PAGE ? snap.docs[snap.docs.length - 1] : null;
    renderPromotionRequests(true);
  } catch (error) {
    console.error('Error loading older requests:', error);
    window.showToast?.('Could not load older requests', 'danger');
    button.disabled = false;
    button.textContent = 'Load older requests';
  }
}

/** After an action, shows the new status of one request without reading the list again. */
function markPromotion(promotionId, status) {
  const entry = _promotions.find(r => r.id === promotionId);
  if (!entry) return loadPromotionRequests();
  entry.data = { ...entry.data, status };
  renderPromotionRequests(true);
}

function renderPromotionRequests(keepPage) {
  const tbody = document.getElementById('promotion-requests-table');
  const bulkActions = document.getElementById('bulk-actions');
  if (bulkActions) bulkActions.style.display = _promotions.some(r => r.data.status === 'pending') ? 'flex' : 'none';

  let older = document.getElementById('promotion-load-older');
  if (!older) {
    older = document.createElement('div');
    older.id = 'promotion-load-older';
    older.style.cssText = 'text-align:center;margin-top:12px;';
    older.innerHTML = '<button type="button" class="btn-small btn-secondary">Load older requests</button>';
    older.firstElementChild.addEventListener('click', e => loadOlderPromotions(e.currentTarget));
    (tbody.closest('.table-container') || tbody.closest('table')).after(older);
  }
  older.hidden = !_promotionCursor;
  older.firstElementChild.disabled = false;
  older.firstElementChild.textContent = 'Load older requests';

  if (!_promotions.length) {
    AdminUI.showEmpty(tbody, {
      art: 'promote',
      title: 'No promotion requests yet',
      desc: 'Teachers send promotion recommendations here while the promotion period is open.'
    });
    return;
  }

  const esc = v => window.AdminUI.esc(v);
  const badges = { pending: 'Pending', processing: 'Processing', approved: 'Approved', rejected: 'Rejected', completed: 'Completed' };
  paginateTable(_promotions.filter(r => /^[\w-]+$/.test(r.id)), 'promotion-requests-table', 10, ({ id: docId, data }, body) => {
    const badgeClass = data.status === 'processing' ? 'pending' : data.status;
    const tr = document.createElement('tr');
    tr.dataset.promotionId = docId;
    tr.innerHTML = `
      <td data-label="Teacher">${esc(_teacherNames.get(data.initiatedBy) || 'Unknown')}</td>
      <td data-label="From Class">${esc(data.fromClass?.name || '-')}</td>
      <td data-label="To Class">${esc(data.toClass?.name || '-')}</td>
      <td data-label="Promote" class="cell-center">${data.promotedPupils?.length || 0}</td>
      <td data-label="Hold" class="cell-center">${data.heldBackPupils?.length || 0}</td>
      <td data-label="Status">${badges[data.status] ? `<span class="status-${badgeClass}">${badges[data.status]}</span>` : ''}</td>
      <td data-label="Actions">
        <button class="btn-small btn-secondary" data-on-click="viewPromotionDetails" data-args="${actArgs(docId)}">
          View Details
        </button>
        ${data.status === 'pending' ? `
          <button class="btn-small btn-success" data-on-click="quickApprovePromotion" data-args="${actArgs(docId)}">
            Approve
          </button>
          <button class="btn-small btn-danger" data-on-click="quickRejectPromotion" data-args="${actArgs(docId)}">
            Reject
          </button>
        ` : ''}
      </td>
    `;
    body.appendChild(tr);
  }, { label: 'requests', keepPage });
}

/**
 * Changes a record only if it is still pending, so a screen that is out of date
 * can never reject something that has since been approved or carried out.
 */
async function updateIfPending(ref, changes) {
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const status = snap.exists ? snap.data().status : 'deleted';
    if (status !== 'pending') {
      const error = new Error(`This item is no longer pending (it is now "${status}"). Nothing was changed.`);
      error.notPending = true;
      throw error;
    }
    tx.update(ref, changes);
  });
}

async function togglePromotionPeriod() {
  try {
    const settingsDoc = await db.collection('settings').doc('current').get();
    const currentStatus = settingsDoc.exists && settingsDoc.data().promotionPeriodActive === true;
    const newStatus = !currentStatus;
    
    const action = newStatus ? 'open' : 'close';
    const confirmation = confirm(
      `${action.toUpperCase()} Promotion Period?\n\n` +
      (newStatus 
        ? 'Teachers will be able to submit promotion requests.'
        : 'Teachers will no longer be able to submit promotion requests.\nExisting pending requests will remain.')
    );
    
    if (!confirmation) return;
    
    await db.collection('settings').doc('current').set({
      promotionPeriodActive: newStatus,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
    window.SessionCache?.clearCache('settings');
    
    window.showToast?.(
      `✓ Promotion period ${newStatus ? 'opened' : 'closed'} successfully`,
      'success'
    );
    
    await loadPromotionPeriodStatus();
    
  } catch (error) {
    console.error('Error toggling promotion period:', error);
    window.handleError(error, 'Failed to toggle promotion period');
  }
}

async function viewPromotionDetails(promotionId) {
  try {
    const doc = await db.collection('promotions').doc(promotionId).get();
    
    if (!doc.exists) {
      window.showToast?.('Promotion request not found', 'danger');
      return;
    }
    
    currentPromotionId = promotionId;
    currentPromotionData = doc.data();
    
    // Get teacher name
    let teacherName = 'Unknown';
    if (currentPromotionData.initiatedBy) {
      await loadTeacherNames([currentPromotionData.initiatedBy]);
      teacherName = _teacherNames.get(currentPromotionData.initiatedBy) || 'Unknown';
    }
    
    const modal = document.getElementById('promotion-details-modal');
    const content = document.getElementById('promotion-details-content');
    const approveBtn = document.getElementById('approve-promotion-btn');
    const rejectBtn = document.getElementById('reject-promotion-btn');
    
    if (!modal || !content) return;
    
    // Build details HTML
    const esc = v => window.AdminUI.esc(v);   // everything below was typed on a teacher's device
    const statusKey = String(currentPromotionData.status || '').toLowerCase().replace(/[^a-z]/g, '');
    const statusChip = `<span class="status-${statusKey || 'pending'}">${statusKey ? statusKey.charAt(0).toUpperCase() + statusKey.slice(1) : 'Unknown'}</span>`;
    const promoteCount = currentPromotionData.promotedPupils?.length || 0;
    const holdCount = currentPromotionData.heldBackPupils?.length || 0;

    const pupilRows = (list, cls, checked) => list.map(pupil => `
          <label class="pupil-list-item">
            <input type="checkbox"
                   class="${cls}"
                   data-pupil-id="${esc(pupil.id)}"
                   ${checked ? 'checked' : ''}
                   data-on-change="handlePromotionOverride">
            <span>${esc(pupil.name)}</span>
          </label>
        `).join('');

    const promoted = currentPromotionData.promotedPupilsDetails || [];
    const held = currentPromotionData.heldBackPupilsDetails || [];

    let html = `
      <div class="promotion-details-section">
        <h3>Request information</h3>
        <dl class="kv kv--cols">
          <div class="kv-row"><dt>Submitted by</dt><dd>${esc(teacherName)}</dd></div>
          <div class="kv-row"><dt>Status</dt><dd>${statusChip}</dd></div>
          <div class="kv-row"><dt>From class</dt><dd>${esc(currentPromotionData.fromClass?.name || '-')}</dd></div>
          <div class="kv-row"><dt>To class</dt><dd>${esc(currentPromotionData.toClass?.name || '-')}</dd></div>
          <div class="kv-row"><dt>Session</dt><dd>${esc(currentPromotionData.fromSession || '-')}</dd></div>
        </dl>
        ${currentPromotionData.isTerminalClass ? '<div class="alert alert-info promotion-terminal-note"><strong>Terminal class.</strong> Promoted pupils will be moved to Alumni.</div>' : ''}
      </div>

      <div class="promotion-details-section">
        <h3>Pupils to promote <span class="count-chip">${promoteCount}</span></h3>
        <div class="pupil-list">
          ${promoted.length ? pupilRows(promoted, 'override-promote-checkbox', true) : '<p class="form-note">No pupils selected for promotion.</p>'}
        </div>
      </div>

      <div class="promotion-details-section">
        <h3>Pupils to hold back <span class="count-chip">${holdCount}</span></h3>
        <div class="pupil-list">
          ${held.length ? pupilRows(held, 'override-hold-checkbox', false) : '<p class="form-note">No pupils held back.</p>'}
        </div>
      </div>

      <div class="override-section">
        <h3>Manual overrides</h3>
        <p class="form-note">Tick or untick pupils above to change the teacher's recommendation, or move an individual pupil to a different class below.</p>
        <div class="override-controls">
          <div class="form-group">
            <label for="override-pupil-select">Move pupil</label>
            <select id="override-pupil-select">
              <option value="">-- Select Pupil --</option>
            </select>
          </div>
          <div class="form-group">
            <label for="override-class-select">To class</label>
            <select id="override-class-select">
              <option value="">-- Select Class --</option>
            </select>
          </div>
          <button class="btn btn-secondary override-add" data-on-click="addManualOverride">Add override</button>
        </div>
        <div id="manual-overrides-list"></div>
      </div>
    `;

    content.innerHTML = html;
    
    // Populate override dropdowns
    await populateOverrideDropdowns();
    
    // Show/hide buttons based on status
    if (currentPromotionData.status === 'pending') {
      approveBtn.style.display = 'inline-flex';
      rejectBtn.style.display = 'inline-flex';
    } else {
      approveBtn.style.display = 'none';
      rejectBtn.style.display = 'none';
    }
    
    modal.style.display = 'block';
    
  } catch (error) {
    console.error('Error loading promotion details:', error);
    window.showToast?.('Failed to load promotion details', 'danger');
  }
}

function closePromotionDetailsModal() {
    const modal = document.getElementById('promotion-details-modal');
    if (modal) modal.style.display = 'none';
    currentPromotionId = null;
    currentPromotionData = null;
    manualOverrides = [];
}

async function populateOverrideDropdowns() {
  try {
    // Populate pupil dropdown
    const pupilSelect = document.getElementById('override-pupil-select');
    if (pupilSelect && currentPromotionData) {
      const allPupils = [
        ...(currentPromotionData.promotedPupilsDetails || []),
        ...(currentPromotionData.heldBackPupilsDetails || [])
      ];
      
      allPupils.forEach(pupil => {
        const opt = document.createElement('option');
        opt.value = pupil.id;
        opt.textContent = pupil.name;
        pupilSelect.appendChild(opt);
      });
    }
    
    // Populate class dropdown
    const classSelect = document.getElementById('override-class-select');
    if (classSelect) {
      const classesSnap = await db.collection('classes').orderBy('name').get();
      classesSnap.forEach(doc => {
        const opt = document.createElement('option');
        opt.value = doc.id;
        opt.textContent = doc.data().name;
        classSelect.appendChild(opt);
      });
      
      // Add Alumni option
      const alumniOpt = document.createElement('option');
      alumniOpt.value = 'alumni';
      alumniOpt.textContent = 'Alumni (Graduate)';
      classSelect.appendChild(alumniOpt);
    }
  } catch (error) {
    console.error('Error populating override dropdowns:', error);
  }
}

let manualOverrides = [];

function handlePromotionOverride() {
  console.log('Promotion overrides changed');
}

function addManualOverride() {
  const pupilSelect = document.getElementById('override-pupil-select');
  const classSelect = document.getElementById('override-class-select');
  
  if (!pupilSelect || !classSelect) return;
  
  const pupilId = pupilSelect.value;
  const classId = classSelect.value;
  
  if (!pupilId || !classId) {
    window.showToast?.('Please select both pupil and class', 'warning');
    return;
  }
  
  const pupilName = pupilSelect.options[pupilSelect.selectedIndex].text;
  const className = classSelect.options[classSelect.selectedIndex].text;
  
  // Check if already exists
  const exists = manualOverrides.find(o => o.pupilId === pupilId);
  if (exists) {
    window.showToast?.('Override for this pupil already exists', 'warning');
    return;
  }
  
  manualOverrides.push({ pupilId, classId, pupilName, className });
  
  renderManualOverrides();
  
  // Reset selects
  pupilSelect.value = '';
  classSelect.value = '';
}

function renderManualOverrides() {
  const container = document.getElementById('manual-overrides-list');
  if (!container) return;
  
  if (manualOverrides.length === 0) {
    container.innerHTML = '';
    return;
  }
  
  container.innerHTML = '<p class="override-list-title">Pending overrides</p>';
  
  manualOverrides.forEach((override, index) => {
    const div = document.createElement('div');
    div.className = 'override-item';
    div.innerHTML = `
      <span>${window.AdminUI.esc(override.pupilName)} <span class="override-arrow" aria-hidden="true">→</span> ${window.AdminUI.esc(override.className)}</span>
      <button class="btn-small btn-danger" data-on-click="removeManualOverride" data-args="${actArgs(index)}">Remove</button>
    `;
    container.appendChild(div);
  });
}

function removeManualOverride(index) {
  manualOverrides.splice(index, 1);
  renderManualOverrides();
}

async function approvePromotion() {
  if (!currentPromotionId || !currentPromotionData) {
    window.showToast?.('No promotion selected', 'danger');
    return;
  }

  const confirmation = confirm(
    'Approve and Execute Promotion?\n\n' +
    'This will:\n' +
    '✓ Move pupils to their new classes\n' +
    '✓ Update all pupil records\n' +
    '✓ Move terminal class pupils to alumni (if applicable)\n\n' +
    'This action cannot be undone. Continue?'
  );

  if (!confirmation) return;

  const approveBtn = document.getElementById('approve-promotion-btn');
  if (approveBtn) {
    approveBtn.disabled = true;
    approveBtn.innerHTML = '<span class="btn-loading">Processing...</span>';
  }

  try {
    const pupilAssignment = new Map();

    // Process promote-list checkboxes first
    document.querySelectorAll('.override-promote-checkbox').forEach(checkbox => {
      const pupilId = checkbox.dataset.pupilId;
      if (!pupilId) return;
      pupilAssignment.set(pupilId, checkbox.checked ? 'promote' : 'hold');
    });

    // Process hold-list checkboxes
    document.querySelectorAll('.override-hold-checkbox').forEach(checkbox => {
      const pupilId = checkbox.dataset.pupilId;
      if (!pupilId) return;
      if (checkbox.checked) {
        pupilAssignment.set(pupilId, 'promote');
      } else {
        if (!pupilAssignment.has(pupilId)) {
          pupilAssignment.set(pupilId, 'hold');
        }
      }
    });

    const finalPromotedPupils = [];
    const finalHeldBackPupils = [];

    for (const [pupilId, decision] of pupilAssignment.entries()) {
      if (decision === 'promote') finalPromotedPupils.push(pupilId);
      else finalHeldBackPupils.push(pupilId);
    }

    // Defensive assertion — must never overlap
    const promotedSet = new Set(finalPromotedPupils);
    const overlap = finalHeldBackPupils.filter(id => promotedSet.has(id));
    if (overlap.length > 0) {
      throw new Error(
        `Promotion cannot proceed — same pupil(s) found in both lists: ${overlap.join(', ')}`
      );
    }

    console.log(`Promotion: ${finalPromotedPupils.length} promote, ${finalHeldBackPupils.length} hold`);

    await executePromotion(
      currentPromotionId,
      finalPromotedPupils,
      finalHeldBackPupils,
      manualOverrides
    );

    window.showToast?.('Promotion approved and executed successfully!', 'success', 6000);

    const approvedId = currentPromotionId;
    closePromotionDetailsModal();
    manualOverrides = [];
    await markPromotion(approvedId, 'completed');

  } catch (error) {
    console.error('Error approving promotion:', error);
    window.handleError(error, 'Failed to approve promotion');
  } finally {
    if (approveBtn) {
      approveBtn.disabled = false;
      approveBtn.innerHTML = '✓ Approve & Execute';
    }
  }
}

// How many fee-preparation calls (4 pupils each) run at the same time during a promotion.
const PROMOTION_FEE_LANES = 3;

async function executePromotion(promotionId, promotedPupils, heldBackPupils, manualOverrides) {
  const promotionRef = db.collection('promotions').doc(promotionId);
  const CLAIM_STALE_MS = 10 * 60 * 1000;
  const claimId = `${auth.currentUser.uid}_${Date.now()}`;
  let data = null;

  // Step 1: atomically claim the request so two admins (or two clicks) cannot run it at once.
  await db.runTransaction(async tx => {
    const snap = await tx.get(promotionRef);
    if (!snap.exists) throw new Error('Promotion request not found');
    const d = snap.data();
    const claimAge = Date.now() - (d.processingStartedAtMs || 0);
    const staleClaim = d.status === 'processing' && claimAge > CLAIM_STALE_MS;

    if (d.status === 'processing' && !staleClaim) {
      throw new Error('This promotion request is already being processed. Please wait a moment and refresh.');
    }
    if (d.status !== 'pending' && !staleClaim) {
      throw new Error(`Promotion request is already ${d.status || 'processed'} and cannot be executed again`);
    }
    tx.update(promotionRef, {
      status: 'processing',
      processingClaim: claimId,
      processingStartedAtMs: Date.now()
    });
    data = d;
  });

  let completed = false;

  try {
    if (!data.toClass || !data.toClass.id) {
      throw new Error('Invalid promotion data: missing target class');
    }

    // Step 2: validate everything BEFORE writing anything.
    let toClassDetails = null;
    if (!data.isTerminalClass) {
      const toClassDoc = await db.collection('classes').doc(data.toClass.id).get();
      if (!toClassDoc.exists) {
        throw new Error(`Target class "${data.toClass.name || data.toClass.id}" no longer exists. Nothing was changed.`);
      }
      toClassDetails = toClassDoc.data();
    }

    // Normalise lists: unique ids, manual override wins, promote wins over hold.
    const overrideMap = new Map();
    (manualOverrides || []).forEach(o => {
      if (o && o.pupilId && o.classId) overrideMap.set(o.pupilId, o);
    });
    const promotedList = [...new Set(promotedPupils || [])].filter(id => id && !overrideMap.has(id));
    const promotedSet = new Set(promotedList);
    const heldList = [...new Set(heldBackPupils || [])]
      .filter(id => id && !promotedSet.has(id) && !overrideMap.has(id));

    const overrideClassCache = new Map();
    const overrideClassIds = [...new Set([...overrideMap.values()].map(o => o.classId))].filter(id => id !== 'alumni');
    const overrideClassDocs = await Promise.all(overrideClassIds.map(id => db.collection('classes').doc(id).get()));
    overrideClassDocs.forEach((cd, i) => {
      if (!cd.exists) {
        throw new Error(`Manual override class "${overrideClassIds[i]}" no longer exists. Nothing was changed.`);
      }
      overrideClassCache.set(overrideClassIds[i], cd.data());
    });

    // A request may only move pupils who belong to the class it was sent for (or who were
    // already moved by an earlier, interrupted run of this same approval).
    const expected = new Set([data.fromClass?.id, data.toClass.id, ...overrideClassIds]);
    const movingDocs = await Promise.all(
      [...new Set([...promotedList, ...heldList, ...overrideMap.keys()])].map(id => db.collection('pupils').doc(id).get()));
    const strangers = movingDocs.filter(d => d.exists && d.data().class?.id && !expected.has(d.data().class.id));
    if (strangers.length) {
      throw new Error(`This request lists ${strangers.length} pupil(s) who are not in ${data.fromClass?.name || 'that class'}. Nothing was changed. Please reject it and ask the teacher to submit again.`);
    }

    // Resolve the class teacher for a class so promoted pupils follow their new teacher.
    // A class with no teacher clears the old one, so nobody keeps their previous teacher.
    const teacherCache = new Map();
    async function teacherFieldsFor(classData) {
      if (!classData) return {};
      const key = classData.teacherId || '';
      if (!teacherCache.has(key)) {
        const t = key ? await db.collection('teachers').doc(key).get() : null;
        teacherCache.set(key, t && t.exists
          ? { id: key, name: t.data().name || '' }
          : { id: '', name: '' });
      }
      const teacher = teacherCache.get(key);
      return { 'assignedTeacher.id': teacher.id, 'assignedTeacher.name': teacher.name };
    }
    const toClassTeacherFields = await teacherFieldsFor(toClassDetails);

    // Fees: the bill being left behind must exist. Checked first, so a missing fee stops at once.
    // Promoting before the school year is over keeps the running term billed at the class they are leaving.
    const feeIds = promotedList.concat(Array.from(overrideMap.keys()));
    const [feeSettings, fromFee] = await Promise.all([
      window.getCurrentSettings(true),   // fresh, not the 5-minute cache
      db.collection('fee_structures').doc(`fee_${data.fromClass.id}`).get()
    ]);
    const stillSameSession = data.fromSession === feeSettings.session;
    const billedTerm = stillSameSession ? feeSettings.term : 'Third Term';
    if (fromFee.exists && window.finance.feeForTerm(fromFee.data(), billedTerm, stillSameSession ? feeSettings.session : data.fromSession) === null) {
      throw new Error(`Set the ${billedTerm} fee for ${data.fromClass.name} in Fee Management before promoting, or that term would not be billed.`);
    }

    // Safety net: before pupils change class or become alumni, make sure every report card
    // of the session they are leaving is locked (covers data older than the locking feature).
    // It runs alongside the fee preparation; both finish BEFORE any pupil is moved.
    const locking = (async () => {
      if (!window.ReportFreeze) return;
      try {
        const lock = await window.ReportFreeze.ensureSessionFrozen(feeIds, data.fromSession);
        if (lock.failed > 0) {
          window.showToast?.(`${lock.failed} old report card(s) could not be locked before promotion. They will still show the right class.`, 'warning', 8000);
        }
      } catch (lockErr) {
        console.warn('Report lock before promotion failed:', lockErr);
      }
    })();

    // Fees: write down each moving pupil's bill BEFORE their class changes.
    try {
      if (feeIds.length) {
        // Pupils who are graduating are not billed for a term they will not attend.
        const leavingIds = (data.isTerminalClass ? promotedList : [])
          .concat(Array.from(overrideMap.values()).filter(o => o.classId === 'alumni').map(o => o.pupilId));
        const prepared = await syncPupils(feeIds, 'promotion',
          { fromSession: data.fromSession, leavingIds }, PROMOTION_FEE_LANES);
        if (prepared.errors > 0) {
          throw new Error('Fee records could not be saved before promotion. Nothing was moved; please try again.');
        }
      }
    } finally {
      await locking;
    }

    // Step 3: write in safe batches. Each pupil is stamped with lastPromotionId, so if a run
    // dies half way, a retry skips pupils that were already handled instead of duplicating them.
    const BATCH_SIZE = 400;
    const historyDate = firebase.firestore.Timestamp.now();
    let currentBatch = db.batch();
    let operationCount = 0;
    let batchNumber = 1;
    let totalOperations = 0;
    let skipped = 0;

    async function commitCurrentBatch() {
      if (operationCount === 0) return;
      try {
        await currentBatch.commit();
      } catch (error) {
        console.error(`Batch ${batchNumber} failed:`, error);
        throw new Error(`Promotion failed at batch ${batchNumber}. You can safely retry; pupils already updated will be skipped. Error: ${error.message}`);
      }
      batchNumber++;
      currentBatch = db.batch();
      operationCount = 0;
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    // All the pupil records are read from the server together, 30 to a query.
    const allIds = promotedList.concat(heldList, Array.from(overrideMap.keys()));
    const idChunks = [];
    for (let i = 0; i < allIds.length; i += 30) idChunks.push(allIds.slice(i, i + 30));
    const pupilDocs = new Map();
    (await Promise.all(idChunks.map(chunk => window.finance._fromServer(
      db.collection('pupils').where(firebase.firestore.FieldPath.documentId(), 'in', chunk)
    )))).forEach(snap => snap.docs.forEach(doc => pupilDocs.set(doc.id, doc.data())));

    function loadPupil(pupilId) {
      const pupilData = pupilDocs.get(pupilId);
      if (!pupilData) {
        console.warn(`Pupil ${pupilId} not found, skipping`);
        return null;
      }
      if (pupilData.lastPromotionId === promotionId) {
        skipped++;
        return null;
      }
      return { pupilRef: db.collection('pupils').doc(pupilId), pupilData };
    }

    // Placeholders such as '-' and 'Unknown' are not names.
    const teacherNameOnly = name => ['-', 'Unknown'].includes(String(name || '').trim()) ? '' : String(name || '').trim();

    // The teacher of each graduating pupil's class, read from the class itself.
    const finalTeachers = new Map();
    const leavers = (data.isTerminalClass ? promotedList : [])
      .concat([...overrideMap.values()].filter(o => o.classId === 'alumni').map(o => o.pupilId));
    for (const id of leavers) {
      const classId = pupilDocs.get(id)?.class?.id || data.fromClass.id;
      if (!finalTeachers.has(classId)) {
        const classDoc = await db.collection('classes').doc(classId).get();
        const fields = await teacherFieldsFor(classDoc.exists ? classDoc.data() : null);
        finalTeachers.set(classId, teacherNameOnly(fields['assignedTeacher.name']));
      }
    }

    function toAlumni(pupilId, pupilRef, pupilData, extra) {
      const finalClassName = pupilData.class?.name || data.fromClass?.name || 'Unknown';
      const finalTeacherName = finalTeachers.get(pupilData.class?.id || data.fromClass.id) || 'Unknown';
      currentBatch.update(pupilRef, {
        status: 'alumni',
        isActive: false,
        'class.id': null,
        'class.name': null,
        subjects: [],
        'assignedTeacher.id': null,
        'assignedTeacher.name': null,
        finalClass: finalClassName,
        finalTeacher: finalTeacherName,
        graduationSession: data.fromSession,
        graduationDate: firebase.firestore.FieldValue.serverTimestamp(),
        promotionDate: firebase.firestore.FieldValue.serverTimestamp(),
        lastPromotionId: promotionId,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      currentBatch.set(db.collection('alumni').doc(pupilId), Object.assign({
        pupilId: pupilId,
        name: pupilData.name || 'Unknown',
        finalClass: finalClassName,
        finalTeacher: finalTeacherName,
        graduationSession: data.fromSession,
        graduationDate: firebase.firestore.FieldValue.serverTimestamp(),
        gender: pupilData.gender || null,
        admissionNo: pupilData.admissionNo || null
      }, extra || {}), { merge: true });
      operationCount += 2;
      totalOperations += 2;
    }

    // Promoted pupils
    for (const pupilId of promotedList) {
      const p = loadPupil(pupilId);
      if (!p) continue;
      if (data.isTerminalClass) {
        toAlumni(pupilId, p.pupilRef, p.pupilData);
      } else {
        currentBatch.update(p.pupilRef, Object.assign({
          'class.id': data.toClass.id,
          'class.name': data.toClass.name,
          subjects: toClassDetails.subjects || [],
          promotionHistory: firebase.firestore.FieldValue.arrayUnion({
            promotionId: promotionId,
            session: data.fromSession,
            fromClass: data.fromClass.name,
            toClass: data.toClass.name,
            promoted: true,
            date: historyDate
          }),
          lastPromotionId: promotionId,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, toClassTeacherFields));
        operationCount++;
        totalOperations++;
      }
      if (operationCount >= BATCH_SIZE) await commitCurrentBatch();
    }

    // Held back pupils (class unchanged, history only)
    for (const pupilId of heldList) {
      const p = loadPupil(pupilId);
      if (!p) continue;
      currentBatch.update(p.pupilRef, {
        promotionHistory: firebase.firestore.FieldValue.arrayUnion({
          promotionId: promotionId,
          session: data.fromSession,
          fromClass: data.fromClass.name,
          toClass: data.fromClass.name,
          promoted: false,
          reason: 'Held back by admin/teacher decision',
          date: historyDate
        }),
        lastPromotionId: promotionId,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      operationCount++;
      totalOperations++;
      if (operationCount >= BATCH_SIZE) await commitCurrentBatch();
    }

    // Manual overrides
    for (const override of overrideMap.values()) {
      const p = loadPupil(override.pupilId);
      if (!p) continue;
      if (override.classId === 'alumni') {
        toAlumni(override.pupilId, p.pupilRef, p.pupilData, { manualOverride: true });
      } else {
        const overrideClassData = overrideClassCache.get(override.classId);
        currentBatch.update(p.pupilRef, Object.assign({
          'class.id': override.classId,
          'class.name': overrideClassData.name,
          subjects: overrideClassData.subjects || [],
          promotionHistory: firebase.firestore.FieldValue.arrayUnion({
            promotionId: promotionId,
            session: data.fromSession,
            fromClass: data.fromClass.name,
            toClass: overrideClassData.name,
            promoted: true,
            manualOverride: true,
            date: historyDate
          }),
          lastPromotionId: promotionId,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, await teacherFieldsFor(overrideClassData)));
        operationCount++;
        totalOperations++;
      }
      if (operationCount >= BATCH_SIZE) await commitCurrentBatch();
    }

    // Mark the request completed in the final batch
    currentBatch.update(promotionRef, {
      status: 'completed',
      approvedBy: auth.currentUser.uid,
      approvedAt: firebase.firestore.FieldValue.serverTimestamp(),
      executedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    operationCount++;
    totalOperations++;
    await commitCurrentBatch();
    completed = true;

    // Promoted after the new session began: this term's bill now follows the new class.
    if (!stillSameSession && feeIds.length) {
      try {
        window.finance.clearFeeCache();
        await syncPupils(feeIds, 'rollover', undefined, PROMOTION_FEE_LANES);   // the server skips anyone who has just graduated
      } catch (e) {
        console.warn('Could not refresh fee records after promotion:', e.message);
        window.showToast?.('Promotion done, but fee records need refreshing: use "Migrate Arrears" in Fee Management.', 'warning', 9000);
      }
    }

    console.log(`Promotion completed: ${promotedList.length} promoted, ${heldList.length} held, ${overrideMap.size} overrides, ${skipped} already done, ${totalOperations} operations`);
    return { promoted: promotedList.length, held: heldList.length, overrides: overrideMap.size, skipped };

  } finally {
    // If anything failed, hand the request back to "pending" so it can be retried. No data is removed.
    if (!completed) {
      try {
        await db.runTransaction(async tx => {
          const snap = await tx.get(promotionRef);
          if (snap.exists && snap.data().status === 'processing' && snap.data().processingClaim === claimId) {
            tx.update(promotionRef, { status: 'pending' });
          }
        });
      } catch (releaseError) {
        console.error('Could not release promotion claim:', releaseError);
      }
    }
  }
}

async function rejectPromotion() {
  if (!currentPromotionId) {
    window.showToast?.('No promotion selected', 'danger');
    return;
  }

  const promotionId = currentPromotionId;
  const reason = prompt('Reason for rejection (optional):');

  try {
    await updateIfPending(db.collection('promotions').doc(promotionId), {
      status: 'rejected',
      rejectedBy: auth.currentUser.uid,
      rejectedAt: firebase.firestore.FieldValue.serverTimestamp(),
      rejectionReason: reason || 'No reason provided'
    });

    window.showToast?.('Promotion request rejected', 'success');

    closePromotionDetailsModal();
    await markPromotion(promotionId, 'rejected');
  } catch (error) {
    console.error('Error rejecting promotion:', error);
    if (error.notPending) {
      window.showToast?.(error.message, 'warning', 8000);
      closePromotionDetailsModal();
      await loadPromotionRequests();
      return;
    }
    window.handleError(error, 'Failed to reject promotion');
  }
}

async function quickApprovePromotion(promotionId) {
  const confirmation = confirm('Approve this promotion request without modifications?');
  if (!confirmation) return;

  try {
    const doc = await db.collection('promotions').doc(promotionId).get();
    const data = doc.data();

    await executePromotion(
      promotionId,
      data.promotedPupils || [],
      data.heldBackPupils || [],
      []
    );

    window.showToast?.('Promotion approved and executed', 'success');
    await markPromotion(promotionId, 'completed');
  } catch (error) {
    console.error('Error quick approving:', error);
    window.handleError(error, 'Failed to approve promotion');
    await loadPromotionRequests();   // show what the request really is now
  }
}

async function quickRejectPromotion(promotionId) {
  const confirmation = confirm('Reject this promotion request?');
  if (!confirmation) return;

  try {
    await updateIfPending(db.collection('promotions').doc(promotionId), {
      status: 'rejected',
      rejectedBy: auth.currentUser.uid,
      rejectedAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    window.showToast?.('Promotion request rejected', 'success');
    await markPromotion(promotionId, 'rejected');
  } catch (error) {
    console.error('Error quick rejecting:', error);
    if (error.notPending) {
      window.showToast?.(error.message, 'warning', 8000);
      await loadPromotionRequests();
      return;
    }
    window.handleError(error, 'Failed to reject promotion');
  }
}

async function approveAllPendingPromotions() {
  const confirmation = confirm(
    'Approve ALL pending promotion requests?\n\n' +
      'This will execute all promotions without modifications.\n' +
      'Continue?'
  );
  if (!confirmation) return;

  try {
    const snapshot = await db
      .collection('promotions')
      .where('status', '==', 'pending')
      .get();

    if (snapshot.empty) {
      window.showToast?.('No pending requests to approve', 'info');
      return;
    }

    let succeeded = 0;
    const failures = [];

    for (const doc of snapshot.docs) {
      const data = doc.data();
      try {
        await executePromotion(
          doc.id,
          data.promotedPupils || [],
          data.heldBackPupils || [],
          []
        );
        succeeded++;
      } catch (err) {
        console.error(`Promotion ${doc.id} failed:`, err);
        const label = data.fromClass?.name ? `${data.fromClass.name}` : doc.id;
        failures.push(`${label}: ${err.message}`);
      }
    }

    if (failures.length === 0) {
      window.showToast?.(
        `✓ Approved and executed ${succeeded} promotion request(s)`,
        'success',
        6000
      );
    } else {
      window.showToast?.(
        `${succeeded} approved, ${failures.length} failed. ${failures.join(' | ')}`,
        'danger',
        12000
      );
    }

    await loadPromotionRequests();
  } catch (error) {
    console.error('Error approving all promotions:', error);
    window.handleError(error, 'Failed to approve all promotions');
  }
}

async function rejectAllPendingPromotions() {
  const confirmation = confirm(
    'Reject ALL pending promotion requests?\n\n' +
      'This action cannot be undone.\n' +
      'Continue?'
  );
  if (!confirmation) return;

  try {
    const snapshot = await db
      .collection('promotions')
      .where('status', '==', 'pending')
      .get();

    if (snapshot.empty) {
      window.showToast?.('No pending requests to reject', 'info');
      return;
    }

    // One transaction each: a request approved meanwhile is left alone.
    const results = [];
    for (let i = 0; i < snapshot.docs.length; i += 5) {
      results.push(...await Promise.allSettled(snapshot.docs.slice(i, i + 5).map(doc =>
        updateIfPending(doc.ref, {
          status: 'rejected',
          rejectedBy: auth.currentUser.uid,
          rejectedAt: firebase.firestore.FieldValue.serverTimestamp(),
          rejectionReason: 'Bulk rejection by admin'
        }))));
    }
    const failed = results.filter(r => r.status === 'rejected').length;

    window.showToast?.(
      failed
        ? `${results.length - failed} rejected. ${failed} could not be rejected; check the list.`
        : `✓ Rejected ${results.length} promotion request(s)`,
      failed ? 'warning' : 'success', 6000
    );

    await loadPromotionRequests();
  } catch (error) {
    console.error('Error rejecting all promotions:', error);
    window.handleError(error, 'Failed to reject all promotions');
  }
}

// Make functions globally available
window.togglePromotionPeriod = togglePromotionPeriod;
window.viewPromotionDetails = viewPromotionDetails;
window.closePromotionDetailsModal = closePromotionDetailsModal;
window.handlePromotionOverride = handlePromotionOverride;
window.addManualOverride = addManualOverride;
window.removeManualOverride = removeManualOverride;
window.approvePromotion = approvePromotion;
window.rejectPromotion = rejectPromotion;
window.quickApprovePromotion = quickApprovePromotion;
window.quickRejectPromotion = quickRejectPromotion;
window.approveAllPendingPromotions = approveAllPendingPromotions;
window.rejectAllPendingPromotions = rejectAllPendingPromotions;

/**
 * Load promotion period status
 */
async function loadPromotionPeriodStatus() {
  const statusEl = document.getElementById('promotion-period-status');
  const toggleBtn = document.getElementById('toggle-promotion-period-btn');
  
  if (!statusEl || !toggleBtn) return;
  
  try {
    const settingsDoc = await db.collection('settings').doc('current').get();
    const isActive = settingsDoc.exists && settingsDoc.data().promotionPeriodActive === true;
    
    if (isActive) {
      statusEl.textContent = '✓ Promotion period is currently ACTIVE. Teachers can submit promotion requests.';
      statusEl.className = 'status-active';
      toggleBtn.textContent = 'Close Promotion Period';
      toggleBtn.className = 'btn btn-danger';
    } else {
      statusEl.textContent = '✗ Promotion period is currently CLOSED. Teachers cannot submit requests.';
      statusEl.className = 'status-inactive';
      toggleBtn.textContent = 'Open Promotion Period';
      toggleBtn.className = 'btn btn-success';
    }
  } catch (error) {
    console.error('Error loading promotion period status:', error);
    statusEl.textContent = 'Error loading status';
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
   STATE
───────────────────────────────────────────────────────────────────────────── */

let _resultApprovalsTab = 'pending';

// Which pending submissions are ticked. Kept here (not read from the page)
// because the list is paginated and ticked rows can sit on other pages.
const _resultSelection = new Set();
let _pendingSubmissionIds = [];

/* ─────────────────────────────────────────────────────────────────────────────
   MAIN LOADER
───────────────────────────────────────────────────────────────────────────── */

/**
 * Entry point — renders tab bar then delegates to the correct sub-loader.
 */
async function loadResultApprovals() {
  console.log('📋 Loading result approvals...');

  // ── Ensure tab bar exists ──────────────────────────────────────────────────
  _ensureTabBar();

  const progress = document.getElementById('ra-progress');
  if (progress && !progress.hidden) _loadTermProgress(progress);

  // ── Delegate ──────────────────────────────────────────────────────────────
  if (_resultApprovalsTab === 'approved') {
    await _loadApprovedResults();
  } else {
    await _loadPendingResults();
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
   TAB BAR
───────────────────────────────────────────────────────────────────────────── */

function _ensureTabBar() {
  // Look for an existing controls container or create one before the table
  let controls = document.getElementById('result-approvals-tab-bar');

  if (controls) return;

  // Find the section root — try the section element first, then fall back
  const section = document.getElementById('result-approvals');
  if (!section) return;

  controls = document.createElement('div');
  controls.id = 'result-approvals-tab-bar';
  controls.className = 'tab-bar';
  controls.setAttribute('role', 'tablist');

  controls.innerHTML = `
    <button type="button" role="tab" id="tab-btn-pending" class="tab-btn is-active"
      aria-selected="true" data-on-click="switchResultApprovalsTab" data-args='["pending"]'>
      Pending approvals
    </button>
    <button type="button" role="tab" id="tab-btn-approved" class="tab-btn"
      aria-selected="false" data-on-click="switchResultApprovalsTab" data-args='["approved"]'>
      Approved results
    </button>
  `;

  // Place the tabs directly under the page header
  const header = section.querySelector('.section-top-bar');
  section.insertBefore(controls, header ? header.nextSibling : section.firstChild);
}

/**
 * Called by tab buttons.
 */
async function switchResultApprovalsTab(tab) {
  _resultApprovalsTab = tab;

  // Update button styles
  const pendingBtn  = document.getElementById('tab-btn-pending');
  const approvedBtn = document.getElementById('tab-btn-approved');
  [[pendingBtn, 'pending'], [approvedBtn, 'approved']].forEach(([btn, name]) => {
    if (!btn) return;
    btn.classList.toggle('is-active', tab === name);
    btn.setAttribute('aria-selected', String(tab === name));
  });

  await loadResultApprovals();
}

/* ─────────────────────────────────────────────────────────────────────────────
   SHARED: search, dates, preview button
───────────────────────────────────────────────────────────────────────────── */

let _pendingEntries = [];
let _approvedEntries = [];
let _currentPeriod = { session: '', term: '' };
// Approved groups the admin opened or closed, so a reload does not undo it
const _approvedOpen = new Map();

const RA_TERM_ORDER = { 'First Term': 1, 'Second Term': 2, 'Third Term': 3 };
const raEsc = v => window.AdminUI.esc(v);
const raQuery = () => (document.getElementById('ra-search')?.value || '').trim().toLowerCase();

function raMatches(data, query) {
  const text = [data.teacherName, data.className, data.subject, data.term, data.session]
    .join(' ').toLowerCase();
  return query.split(/\s+/).every(word => text.includes(word));
}

function raDateTime(stamp) {
  if (!stamp || !stamp.toDate) return '-';
  const d = stamp.toDate();
  const date = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const time = d.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });
  return `<span><span class="ra-date">${date}</span> <span class="ra-time">${time}</span></span>`;
}

function raBindPreview(row, id, d) {
  row.querySelector('[data-preview]').addEventListener('click', () =>
    toggleResultPreview(id, d.classId, d.term, d.subject, d.session, d.className));
}

let _raSearchTimer = null;
function onResultSearch() {
  if (_resultApprovalsTab === 'approved') {
    // A search covers every session, so the earlier ones are fetched first
    if (raQuery() && !_approvedHasAll) {
      clearTimeout(_raSearchTimer);
      _raSearchTimer = setTimeout(() => _loadApprovedResults(true), 300);
    }
    _renderApproved();
  } else {
    // Ticks are cleared so nothing hidden by the search can be approved by accident
    _resultSelection.clear();
    _renderPending();
  }
}
window.onResultSearch = onResultSearch;

function raShowView(tab) {
  document.getElementById('ra-pending').hidden = tab !== 'pending';
  document.getElementById('ra-approved').hidden = tab !== 'approved';
}

/* ─────────────────────────────────────────────────────────────────────────────
   PENDING TAB
───────────────────────────────────────────────────────────────────────────── */

// Each load takes a number; an older one that finishes late is ignored.
let _pendingRequest = 0;
let _approvedRequest = 0;

/** The saved scores behind one submission, for its own session only. */
function raDraftQuery({ classId, term, subject, session }) {
  return db.collection('results_draft')
    .where('classId', '==', classId)
    .where('term',    '==', term)
    .where('subject', '==', subject)
    .where('session', '==', session);
}

async function _loadPendingResults() {
  const tbody = document.getElementById('result-approvals-table');
  if (!tbody) return;
  const request = ++_pendingRequest;

  raShowView('pending');
  _resultSelection.clear();
  // Rows already on screen stay while fresh ones are fetched. Approve and Reject
  // both check the submission again before changing anything.
  const refreshing = !!tbody.querySelector('tr[data-submission-id]');
  if (refreshing) {
    tbody.querySelectorAll('.result-submission-checkbox').forEach(cb => { cb.checked = false; });
    updateResultsBulkButtons();
    tbody.setAttribute('aria-busy', 'true');
  } else {
    _pendingSubmissionIds = [];
    AdminUI.clearPagination(tbody);
    tbody.innerHTML = '<tr><td colspan="8" class="table-loading">Loading approvals...</td></tr>';
  }

  try {
    const submissionsSnap = await window.finance._fromServer(db.collection('result_submissions')
      .where('status', '==', 'pending')
      .orderBy('submittedAt', 'desc'));

    // The teacher portal saves the pupil count on each submission. Only an old
    // record without one needs its scores read to count them.
    const docs = submissionsSnap.docs;
    const entries = [];
    for (let i = 0; i < docs.length; i += 8) {
      const part = await Promise.all(docs.slice(i, i + 8).map(async (submissionDoc) => {
        const data = submissionDoc.data();
        let pupilCount = Number(data.pupilCount) || 0;
        if (!pupilCount) {
          try {
            const draftsSnap = await raDraftQuery(data).get();
            pupilCount = new Set(draftsSnap.docs.map(d => d.data().pupilId).filter(Boolean)).size;
          } catch (e) {
            console.warn('Could not count pupils:', e.message);
          }
        }
        return { id: submissionDoc.id, data, pupilCount };
      }));
      entries.push(...part);
    }
    if (request !== _pendingRequest) return;

    tbody.removeAttribute('aria-busy');
    _pendingEntries = entries;
    _resultSelection.clear();
    _renderPending(refreshing);

  } catch (error) {
    if (request !== _pendingRequest) return;
    console.error('Error loading pending approvals:', error);
    tbody.removeAttribute('aria-busy');
    AdminUI.showError(tbody, {
      title: 'Could not load approvals',
      action: { label: 'Try again', act: 'loadResultApprovals', secondary: true }
    });
    window.showToast?.('Failed to load result approvals', 'danger');
  }
}

/** Takes one finished submission off the list without reading the list again. */
function raDropPending(submissionId) {
  _pendingRequest++;   // a load that started earlier must not bring the row back
  _pendingEntries = _pendingEntries.filter(e => e.id !== submissionId);
  _resultSelection.delete(submissionId);
  document.getElementById('result-approvals-table').removeAttribute('aria-busy');
  _renderPending(true);
  raMarkProgressOld();
}

/** The progress panel reads every pupil, so it is only re-read when asked for. */
function raMarkProgressOld() {
  const panel = document.getElementById('ra-progress');
  if (!panel || panel.hidden || panel.querySelector('[data-progress-old]')) return;
  panel.insertAdjacentHTML('afterbegin',
    '<p class="ra-none" data-progress-old>Approvals have changed. ' +
    '<button type="button" class="btn-small btn-secondary">Refresh progress</button></p>');
  panel.querySelector('[data-progress-old] button').addEventListener('click', () => _loadTermProgress(panel));
}

function _ensureBulkBar() {
  let bulkBar = document.getElementById('results-bulk-action-bar');
  if (bulkBar) return bulkBar;

  const table = document.getElementById('result-approvals-table').closest('table');
  bulkBar = document.createElement('div');
  bulkBar.id = 'results-bulk-action-bar';
  bulkBar.className = 'ra-bulk';
  bulkBar.innerHTML = `
    <label class="ra-bulk-all">
      <input type="checkbox" id="select-all-results" data-on-change="toggleAllResultsSelection" data-args='["$this"]'>
      <span id="select-all-results-label">Select All</span>
    </label>
    <button type="button" id="approve-selected-results-btn" class="btn btn-success" disabled
      data-on-click="approveAllPendingResults">✓ Approve Selected</button>
    <button type="button" id="approve-all-results-btn" class="btn btn-primary"
      data-on-click="approveAllPendingResults" data-args='[true]'>✓ Approve All Pending</button>
  `;
  table.parentElement.insertBefore(bulkBar, table);
  return bulkBar;
}

function _renderPending(keepPage = false) {
  const tbody = document.getElementById('result-approvals-table');
  const query = raQuery();
  const entries = query ? _pendingEntries.filter(e => raMatches(e.data, query)) : _pendingEntries;
  _pendingSubmissionIds = entries.map(e => e.id);

  const bulkBar = _ensureBulkBar();
  bulkBar.style.display = entries.length ? '' : 'none';
  // "All pending" would include rows the search is hiding
  document.getElementById('approve-all-results-btn').hidden = !!query;

  if (!entries.length) {
    AdminUI.showEmpty(tbody, query
      ? { art: 'search', title: 'No match', desc: 'No pending result matches your search.' }
      : { art: 'inbox', title: 'No pending approvals', desc: 'When teachers submit results, they will appear here for your review.' });
    return;
  }

  paginateTable(entries, 'result-approvals-table', 10, (entry, tb) => {
    tb.appendChild(_buildPendingResultRow(entry));
  }, { label: 'submissions', keepPage, afterRender: () => updateResultsBulkButtons() });
  updateResultsBulkButtons();
}

/** One row of the Pending tab. */
function _buildPendingResultRow({ id, data, pupilCount }) {
  const tr = document.createElement('tr');
  tr.dataset.submissionId = id;
  tr.innerHTML = `
    <td data-label="Select" style="text-align:center;">
      <input type="checkbox" class="result-submission-checkbox" aria-label="Select"
             data-submission-id="${raEsc(id)}" ${_resultSelection.has(id) ? 'checked' : ''}
             data-on-change="onResultCheckboxChange" data-args='["$this"]'>
    </td>
    <td data-label="Teacher">${raEsc(data.teacherName || 'Unknown')}</td>
    <td data-label="Class">${raEsc(data.className || '-')}</td>
    <td data-label="Subject">${raEsc(data.subject || '-')}</td>
    <td data-label="Term"><span>${raEsc(data.term || '-')}<span class="ra-time ra-block">${raEsc(data.session || '')}</span></span></td>
    <td data-label="Pupils" style="text-align:center;">${pupilCount > 0 ? pupilCount : '<span class="ra-zero">0</span>'}</td>
    <td data-label="Submitted">${raDateTime(data.submittedAt)}</td>
    <td data-label="Actions">
      <div class="ra-actions">
        <button type="button" id="preview-btn-${raEsc(id)}" class="btn-small btn-secondary" data-preview>Preview</button>
        ${pupilCount > 0 ? '<button type="button" class="btn-small btn-success" data-approve>Approve</button>' : ''}
        <button type="button" class="btn-small btn-danger" data-reject>Reject</button>
      </div>
      ${pupilCount > 0 ? '' : '<span class="ra-note">No saved scores. Reject to send it back.</span>'}
    </td>
  `;
  raBindPreview(tr, id, data);
  tr.querySelector('[data-approve]')?.addEventListener('click', () => approveResultSubmission(id));
  tr.querySelector('[data-reject]').addEventListener('click', () => rejectResultSubmission(id));
  return tr;
}

/* ─────────────────────────────────────────────────────────────────────────────
   APPROVED TAB  (grouped by session, then term)
───────────────────────────────────────────────────────────────────────────── */

// Only the current session is read until earlier ones are asked for, or searched.
let _approvedHasAll = false;

async function _loadApprovedResults(everything = !!raQuery()) {
  const host = document.getElementById('ra-approved');
  if (!host) return;
  const request = ++_approvedRequest;

  raShowView('approved');
  if (!host.children.length) host.innerHTML = '<p class="section-loading">Loading approved results...</p>';

  try {
    const settings = await window.getCurrentSettings();
    const approved = db.collection('result_submissions').where('status', '==', 'approved');
    const all = everything || !settings.session;
    const submissionsSnap = await window.finance._fromServer(
      all ? approved : approved.where('session', '==', settings.session));
    if (request !== _approvedRequest) return;

    _currentPeriod = { session: settings.session || '', term: settings.term || '' };
    _approvedHasAll = all;
    _approvedEntries = submissionsSnap.docs.map(d => ({ id: d.id, d: d.data() }))
      .sort((a, b) => (b.d.approvedAt?.toMillis?.() || 0) - (a.d.approvedAt?.toMillis?.() || 0));
    _renderApproved();

  } catch (error) {
    if (request !== _approvedRequest) return;
    console.error('Error loading approved results:', error);
    host.innerHTML = '<p class="section-loading">Could not load approved results. ' +
      '<button type="button" class="btn-small btn-secondary" data-on-click="loadResultApprovals">Try again</button></p>';
    window.showToast?.('Failed to load approved results', 'danger');
  }
}

/** The button under the current session's results. */
function raEarlierButton(host) {
  if (_approvedHasAll) return;
  host.insertAdjacentHTML('beforeend',
    '<p class="ra-none" style="text-align:center;"><button type="button" class="btn-small btn-secondary">Show earlier sessions</button></p>');
  host.lastElementChild.querySelector('button').addEventListener('click', e => {
    e.target.disabled = true;
    e.target.textContent = 'Loading...';
    _loadApprovedResults(true);
  });
}

function _renderApproved() {
  const host = document.getElementById('ra-approved');
  const query = raQuery();
  const current = _currentPeriod;
  const entries = query ? _approvedEntries.filter(e => raMatches(e.d, query)) : _approvedEntries;

  const sessions = new Map();
  const termList = (session, term) => {
    if (!sessions.has(session)) sessions.set(session, new Map());
    const terms = sessions.get(session);
    if (!terms.has(term)) terms.set(term, []);
    return terms.get(term);
  };
  // The current term is always listed, even before anything is approved in it
  if (!query && current.session && current.term) termList(current.session, current.term);
  entries.forEach(e => termList(e.d.session || 'No session', e.d.term || 'No term').push(e));

  host.innerHTML = '';
  if (!sessions.size) {
    host.innerHTML = `<p class="section-loading">${query ? 'No approved result matches your search.' : 'No approved results yet.'}</p>`;
    raEarlierButton(host);
    return;
  }

  const count = n => `<span class="ra-count">${n} result${n === 1 ? '' : 's'}</span>`;
  const group = (className, key, openByDefault, title) => {
    const el = document.createElement('details');
    el.className = className;
    el.open = query ? true : (_approvedOpen.get(key) ?? openByDefault);
    el.innerHTML = `<summary>${title}</summary>`;
    el.querySelector('summary').addEventListener('click', () => {
      if (!raQuery()) _approvedOpen.set(key, !el.open);
    });
    return el;
  };

  [...sessions.keys()].sort().reverse().forEach(session => {
    const terms = sessions.get(session);
    const isCurrentSession = session === current.session;
    const total = [...terms.values()].reduce((a, list) => a + list.length, 0);
    const sessionEl = group('ra-session', session, isCurrentSession,
      `<span>${raEsc(session)} session</span>${count(total)}`);
    host.appendChild(sessionEl);

    [...terms.keys()]
      .sort((a, b) => (RA_TERM_ORDER[b] || 0) - (RA_TERM_ORDER[a] || 0))
      .forEach(term => {
        const list = terms.get(term);
        const isCurrent = isCurrentSession && term === current.term;
        const termEl = group('ra-term', `${session}|${term}`, isCurrent,
          `<span>${raEsc(term)}${isCurrent ? ' <em class="ra-now">Current</em>' : ''}</span>${count(list.length)}`);
        sessionEl.appendChild(termEl);

        if (!list.length) {
          termEl.insertAdjacentHTML('beforeend', '<p class="ra-none">Nothing approved yet for this term.</p>');
          return;
        }

        // Each term has its own table and its own page numbers
        const bodyId = `ra-rows-${`${session}-${term}`.replace(/\W+/g, '-')}`;
        termEl.insertAdjacentHTML('beforeend', `
          <div class="table-container">
            <table class="responsive-table">
              <thead><tr><th>Teacher</th><th>Class</th><th>Subject</th><th>Pupils</th><th>Submitted</th><th>Approved</th><th>Actions</th></tr></thead>
              <tbody id="${bodyId}"></tbody>
            </table>
          </div>`);
        paginateTable(list, bodyId, 10, (entry, tb) => {
          tb.appendChild(_buildApprovedResultRow(entry));
        }, { label: 'results', keepPage: !query });
      });
  });
  raEarlierButton(host);
}

/** One row of the Approved tab. */
function _buildApprovedResultRow({ id, d }) {
  const tr = document.createElement('tr');
  tr.dataset.submissionId = id;
  tr.innerHTML = `
    <td data-label="Teacher">${raEsc(d.teacherName || 'Unknown')}</td>
    <td data-label="Class">${raEsc(d.className || '-')}</td>
    <td data-label="Subject">${raEsc(d.subject || '-')}</td>
    <td data-label="Pupils">${raEsc(d.resultsPublished ?? '-')}</td>
    <td data-label="Submitted">${raDateTime(d.submittedAt)}</td>
    <td data-label="Approved">${raDateTime(d.approvedAt)}</td>
    <td data-label="Actions">
      <div class="ra-actions">
        <button type="button" id="preview-btn-${raEsc(id)}" class="btn-small btn-secondary" data-preview>Preview</button>
        <button type="button" class="btn-small btn-warning" data-unlock>Unlock</button>
      </div>
    </td>
  `;
  raBindPreview(tr, id, d);
  tr.querySelector('[data-unlock]').addEventListener('click', () => unlockApprovedResult(id));
  return tr;
}

/* ─────────────────────────────────────────────────────────────────────────────
   TERM PROGRESS (current term only)
───────────────────────────────────────────────────────────────────────────── */

async function toggleTermProgress() {
  const button = document.getElementById('ra-progress-btn');
  const panel = document.getElementById('ra-progress');
  if (!button || !panel) return;

  const open = panel.hidden;
  panel.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  if (open) await _loadTermProgress(panel);
}
window.toggleTermProgress = toggleTermProgress;

// The same fields the teacher portal asks for. Keep the two lists together.
const RA_TRAITS = ['punctuality', 'neatness', 'politeness', 'honesty', 'obedience',
  'cooperation', 'attentiveness', 'leadership', 'selfcontrol', 'creativity'];
const RA_SKILLS = ['handwriting', 'drawing', 'sports', 'craft', 'verbal', 'coordination'];

// What each pupil needs on the report card, besides subject scores.
// state: 2 = filled, 1 = partly filled, 0 = not filled
const raRated = (record, fields) => {
  const n = fields.filter(f => String(record?.[f] ?? '').trim()).length;
  return n === fields.length ? 2 : n ? 1 : 0;
};
const RA_ITEMS = [
  { label: 'Attendance', source: 'attendance', state: r => Number(r?.timesOpened) > 0 ? 2 : 0 },
  { label: 'Traits', source: 'behavioral_traits', state: r => raRated(r, RA_TRAITS) },
  { label: 'Skills', source: 'psychomotor_skills', state: r => raRated(r, RA_SKILLS) },
  { label: 'Teacher remark', source: 'remarks', state: r => String(r?.teacherRemark || '').trim() ? 2 : 0 },
  { label: 'Head remark', source: 'remarks', state: r => String(r?.headRemark || '').trim() ? 2 : 0 }
];

function raNames(list) {
  const shown = list.slice(0, 8).map(raEsc).join(', ');
  return list.length > 8 ? `${shown} and ${list.length - 8} more` : shown;
}

/** A count that reads at a glance: Done, part way, or nothing yet. */
function raCell(label, done, total) {
  const state = !total ? 'none' : done === total ? 'done' : done ? 'part' : 'empty';
  const text = !total ? '-' : done === total ? 'Done' : `${done}/${total}`;
  return `<span class="ra-cell ra-${state}"><span class="ra-cell-label">${label}</span><span>${text}</span></span>`;
}

async function _loadTermProgress(panel) {
  panel.innerHTML = '<p class="ra-none">Loading...</p>';
  try {
    const { session, term } = await window.getCurrentSettings();
    if (!session || !term) {
      panel.innerHTML = '<p class="ra-none">Set the current session and term in School Settings first.</p>';
      return;
    }
    const thisTerm = name => db.collection(name).where('session', '==', session).where('term', '==', term).get();
    const sources = ['attendance', 'behavioral_traits', 'psychomotor_skills', 'remarks'];
    const [classSnap, teacherSnap, pupilSnap, submissionSnap, ...recordSnaps] = await Promise.all([
      db.collection('classes').get(),
      db.collection('teachers').get(),
      db.collection('pupils').where('class.id', '>', '').get(),   // alumni have no class
      thisTerm('result_submissions'),
      ...sources.map(thisTerm)
    ]);

    const teacherNames = new Map(teacherSnap.docs.map(d => [d.id, d.data().name || d.data().fullName]));
    const submissions = new Map(submissionSnap.docs.map(d => [`${d.data().classId}|${d.data().subject}`, d.data()]));
    const records = {};
    sources.forEach((name, i) => {
      records[name] = new Map(recordSnaps[i].docs.map(d => [d.data().pupilId, d.data()]));
    });

    const pupilsByClass = new Map();
    pupilSnap.docs.forEach(d => {
      const p = d.data();
      if (p.status === 'alumni' || !p.class?.id) return;
      if (!pupilsByClass.has(p.class.id)) pupilsByClass.set(p.class.id, []);
      pupilsByClass.get(p.class.id).push({ id: d.id, name: p.name || 'Unnamed pupil' });
    });

    const rows = classSnap.docs.map(d => ({ id: d.id, ...d.data() })).map(cls => {
      const subjects = Array.isArray(cls.subjects) ? cls.subjects : [];
      const pupils = (pupilsByClass.get(cls.id) || []).sort((a, b) => a.name.localeCompare(b.name));
      if (!subjects.length && !pupils.length) return null;

      const details = [];
      const missing = [];
      let sent = 0, waiting = 0, last = null;
      subjects.forEach(subject => {
        const s = submissions.get(`${cls.id}|${subject}`);
        if (!s || s.status === 'rejected') {
          missing.push(s ? `${subject} (sent back)` : subject);
          return;
        }
        sent++;
        if (s.status !== 'approved') waiting++;
        if (s.submittedAt && (!last || s.submittedAt.toMillis() > last.toMillis())) last = s.submittedAt;
      });
      if (missing.length) details.push(['Subjects', missing.map(raEsc).join(', ')]);

      const counts = RA_ITEMS.map(item => {
        const open = [];
        pupils.forEach(p => {
          const state = item.state(records[item.source].get(p.id));
          if (state < 2) open.push(state === 1 ? `${p.name} (partly)` : p.name);
        });
        if (open.length) {
          details.push([item.label, open.length === pupils.length && !open.some(n => n.endsWith('(partly)'))
            ? 'No pupil yet' : raNames(open)]);
        }
        return { label: item.label, done: pupils.length - open.length };
      });

      const parts = [{ done: sent, total: subjects.length }, ...counts.map(c => ({ done: c.done, total: pupils.length }))];
      const filled = parts.reduce((a, p) => a + (p.total ? p.done / p.total : 1), 0) / parts.length;

      return {
        className: cls.name || 'Class',
        teacher: cls.teacherId ? (teacherNames.get(cls.teacherId) || cls.teacherName || 'Unknown teacher') : 'No class teacher',
        pupils: pupils.length, sent, subjects: subjects.length, counts, details, waiting, last, filled,
        complete: pupils.length > 0 && !details.length
      };
    }).filter(Boolean)
      // Least finished first, since those are the ones to follow up
      .sort((a, b) => a.filled - b.filled || a.className.localeCompare(b.className, undefined, { numeric: true }));

    const headings = ['Subjects', ...RA_ITEMS.map(i => i.label)];
    panel.innerHTML = `
      <div class="ra-progress-head">
        <strong>${raEsc(term)}, ${raEsc(session)}</strong>
        <span>${rows.filter(r => r.complete).length} of ${rows.length} classes complete</span>
      </div>
      ${rows.length ? `
      <div class="ra-row ra-columns" aria-hidden="true"><span>Class teacher</span>${headings.map(h => `<span>${h}</span>`).join('')}<span></span></div>
      <ul>${rows.map((r, i) => `
        <li>
          <button type="button" class="ra-row" aria-expanded="false" aria-controls="ra-detail-${i}">
            <span class="ra-who"><strong>${raEsc(r.teacher)}</strong><span class="ra-time">${raEsc(r.className)} · ${r.pupils} pupil${r.pupils === 1 ? '' : 's'}</span></span>
            ${raCell('Subjects', r.sent, r.subjects)}
            ${r.counts.map(c => raCell(c.label, c.done, r.pupils)).join('')}
            <span class="ra-expand" aria-hidden="true"><span class="ra-chevron"></span></span>
          </button>
          <div class="ra-detail" id="ra-detail-${i}" hidden>
            ${r.details.map(([label, text]) => `<div><strong>${label}:</strong> ${text}</div>`).join('')
              || `<div>${r.pupils ? 'Everything is filled in.' : 'No pupils in this class.'}</div>`}
            ${r.sent ? `<div class="ra-time">${r.waiting ? `${r.waiting} subject${r.waiting === 1 ? '' : 's'} awaiting approval · ` : ''}Last sent ${raDateTime(r.last)}</div>` : ''}
          </div>
        </li>`).join('')}
      </ul>` : '<p class="ra-none">No classes to show yet.</p>'}`;

    panel.querySelectorAll('button.ra-row').forEach(button => button.addEventListener('click', () => {
      const detail = button.nextElementSibling;
      detail.hidden = !detail.hidden;
      button.setAttribute('aria-expanded', String(!detail.hidden));
    }));
  } catch (error) {
    console.error('Error loading term progress:', error);
    panel.innerHTML = '<p class="ra-none">Could not load. Close and open again to retry.</p>';
  }
}

/**
 * Unlock an approved submission so the teacher can re-edit and resubmit.
 */
async function unlockApprovedResult(submissionId) {
  if (!confirm(
    'UNLOCK APPROVED RESULTS?\n\n' +
    'This will:\n' +
    '• Hide these results from pupils immediately\n' +
    '• Allow the teacher to edit and resubmit\n' +
    '• Require you to re-approve after resubmission\n\n' +
    'Continue?'
  )) return;

  const reason = prompt(
    'Optional: Enter a reason for the teacher\n(e.g. "Scores need correction for pupil X"):'
  ) ?? 'Results unlocked by admin for correction';

  const unlockBtn = document.querySelector(
    `tr[data-submission-id="${submissionId}"] .btn-warning`
  );

  if (unlockBtn) {
    unlockBtn.disabled   = true;
    unlockBtn.innerHTML  = '<span class="btn-loading">Unlocking…</span>';
  }

  try {
    // ── 1. Read submission to get classId / term / subject / session ────────
    const submissionRef = db.collection('result_submissions').doc(submissionId);
    const submissionDoc = await submissionRef.get();

    if (!submissionDoc.exists) {
      window.showToast?.('Submission not found', 'danger');
      return;
    }

    const { classId, term, subject, session, className, teacherName, status } = submissionDoc.data();
    if (status !== 'approved') {
      window.showToast?.(`These results are no longer approved (now "${status}"). Nothing was changed.`, 'warning', 8000);
      await loadResultApprovals();
      return;
    }

    // ── 2. Build encoded session for result doc ID pattern ─────────────────
    const encodedSession = (session || '').replace(/\//g, '-');

    // ── 3. Find all approved results for this submission ───────────────────
    //    Results are stored as: {pupilId}_{encodedSession}_{term}_{subject}
    //    Only this session's records are read.
    const approvedResultsSnap = await db.collection('results')
      .where('classId', '==', classId)
      .where('term',    '==', term)
      .where('subject', '==', subject)
      .where('session', '==', session)
      .get();

    const matchingResults = [];
    approvedResultsSnap.forEach(doc => {
      if (doc.data().session === session) {
        matchingResults.push(doc);
      }
    });

    console.log(`🔓 Unlocking ${matchingResults.length} results for ${subject} / ${term} / ${session}`);

    // ── 4. Batch: revert results to 'draft', revert submission to 'rejected' 
    const BATCH_LIMIT = 400;
    let   batch       = db.batch();
    let   batchCount  = 0;

    for (const resultDoc of matchingResults) {
      batch.update(resultDoc.ref, {
        status:        'draft',
        unlockedAt:    firebase.firestore.FieldValue.serverTimestamp(),
        unlockedBy:    auth.currentUser.uid,
        unlockReason:  reason.trim() || 'Unlocked by admin',
      });

      batchCount++;

      if (batchCount >= BATCH_LIMIT) {
        await batch.commit();
        batch      = db.batch();
        batchCount = 0;
      }
    }

    // Revert the submission doc
    batch.update(submissionRef, {
      status:          'rejected',
      rejectedBy:      auth.currentUser.uid,
      rejectedAt:      firebase.firestore.FieldValue.serverTimestamp(),
      rejectionReason: reason.trim() || 'Results unlocked by admin for correction',
      // Store unlock metadata separately so teacher portal can show it clearly
      unlockedByAdmin: true,
      unlockReason:    reason.trim() || 'Results unlocked by admin for correction',
      unlockedAt:      firebase.firestore.FieldValue.serverTimestamp(),
    });
    batchCount++;

    // Commit remaining operations
    if (batchCount > 0) {
      await batch.commit();
    }

    // ── 5. Audit log ────────────────────────────────────────────────────────
    await db.collection('audit_log').add({
      action:           'unlock_results',
      collection:       'result_submissions',
      documentId:       submissionId,
      changes: {
        subject,
        term,
        session,
        className,
        teacherName,
        resultsReverted: matchingResults.length,
        reason:          reason.trim() || 'No reason given',
      },
      performedBy:      auth.currentUser.uid,
      performedByEmail: auth.currentUser.email,
      timestamp:        firebase.firestore.FieldValue.serverTimestamp(),
      userAgent:        navigator.userAgent,
    });

    window.showToast?.(
      `Results unlocked!\n\n` +
      `• ${matchingResults.length} result(s) hidden from pupils\n` +
      `• Teacher can now re-edit and resubmit\n` +
      `• Reason sent to teacher: "${reason.trim() || 'Results unlocked by admin for correction'}"`,
      'success',
      8000
    );

    // It is no longer approved, so take it off the list
    _approvedRequest++;
    _approvedEntries = _approvedEntries.filter(e => e.id !== submissionId);
    _renderApproved();
    raMarkProgressOld();

  } catch (error) {
    console.error('❌ Error unlocking results:', error);
    window.showToast?.(`Failed to unlock results: ${error.message}`, 'danger', 8000);

    if (unlockBtn) {
      unlockBtn.disabled  = false;
      unlockBtn.innerHTML = 'Unlock';
    }
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
   GLOBAL EXPORTS
───────────────────────────────────────────────────────────────────────────── */

window.loadResultApprovals      = loadResultApprovals;
window.switchResultApprovalsTab = switchResultApprovalsTab;
window.unlockApprovedResult     = unlockApprovedResult;

// Keep existing exports that the rest of admin.js references
window.approveResultSubmission  = approveResultSubmission;
window.rejectResultSubmission   = rejectResultSubmission;

console.log('✅ admin-results-unlock-patch.js loaded');
console.log('   • Pending tab: unchanged approval/rejection flow');
console.log('   • Approved tab: view all approved results + 🔓 Unlock button');
console.log('   • unlockApprovedResult(): reverts results to draft, submission to rejected');

/**
 * If a teacher submitted with no saved scores, send it back to them with a
 * plain-English reason (instead of leaving it stuck as "pending" forever).
 */
async function _sendBackEmptySubmission(submissionRef, whatHappened) {
    const reason = whatHappened + ' Please enter your scores, click "Save", then submit again.';
    await submissionRef.update({
        status: 'rejected',
        rejectedBy: auth.currentUser.uid,
        rejectedAt: firebase.firestore.FieldValue.serverTimestamp(),
        rejectionReason: reason,
        approvingBy: firebase.firestore.FieldValue.delete(),
        approvingStartedAt: firebase.firestore.FieldValue.delete()
    });
    window.showToast?.(
        'This submission had no saved scores, so it was sent back to the teacher with an explanation.',
        'warning',
        8000
    );
}

/**
 * Approve results 
 */
async function approveResultSubmission(submissionId) {
    if (!confirm(
        'Approve these results?\n\n' +
        'This will:\n' +
        '✓ Lock the results (teacher cannot edit)\n' +
        '✓ Make results VISIBLE to pupils\n' +
        '✓ Publish to final results collection\n\n' +
        'Continue?'
    )) {
        return;
    }

    try {
        // IDEMPOTENCY GUARD: Atomically check status and mark as 'approving'
        const submissionRef = db.collection('result_submissions').doc(submissionId);
        let submissionData;

        try {
            await db.runTransaction(async (transaction) => {
                const submissionDoc = await transaction.get(submissionRef);

                if (!submissionDoc.exists) {
                    throw new Error('SUBMISSION_NOT_FOUND');
                }

                const data = submissionDoc.data();

                if (data.status === 'approved') {
                    throw new Error('ALREADY_APPROVED');
                }

                const stuckApproving = data.status === 'approving' &&
                    data.approvingStartedAt && data.approvingStartedAt.toMillis &&
                    (Date.now() - data.approvingStartedAt.toMillis()) > 120000;
                if (data.status !== 'pending' && !stuckApproving) {
                    throw new Error(`INVALID_STATUS:${data.status}`);
                }

                // Atomically mark as 'approving' — any concurrent click will
                // hit the INVALID_STATUS branch above and be rejected
                transaction.update(submissionRef, {
                    status: 'approving',
                    approvingBy: auth.currentUser.uid,
                    approvingStartedAt: firebase.firestore.FieldValue.serverTimestamp()
                });

                submissionData = data;
            });
        } catch (txError) {
            if (txError.message === 'ALREADY_APPROVED') {
                window.showToast?.('This submission has already been approved.', 'info', 5000);
                await loadResultApprovals();
                return;
            }
            if (txError.message === 'SUBMISSION_NOT_FOUND') {
                window.showToast?.('Submission not found.', 'danger');
                return;
            }
            if (txError.message?.startsWith('INVALID_STATUS')) {
                const currentStatus = txError.message.split(':')[1];
                window.showToast?.(
                    `Cannot approve — submission status is "${currentStatus}". It may already be processing.`,
                    'warning',
                    6000
                );
                return;
            }
            throw txError;
        }

        const { classId, term, subject, session } = submissionData;

        console.log('📋 Approving submission:', { classId, term, subject, session });

        const draftsSnap = await raDraftQuery(submissionData).get();

        if (draftsSnap.empty) {
            await _sendBackEmptySubmission(submissionRef, 'No saved scores were found for this subject in session ' + session + '.');
            await loadResultApprovals();
            return;
        }

        console.log(`✓ Found ${draftsSnap.size} draft results to publish`);

        // Verify session matches (client-side filter for safety)
        const validDrafts = [];
        draftsSnap.forEach(draftDoc => {
            const data = draftDoc.data();
            if (data.session === session) {
                validDrafts.push(draftDoc);
            }
        });

        if (validDrafts.length === 0) {
            await _sendBackEmptySubmission(submissionRef, 'The saved scores belong to a different school session (' + session + ' scores were not found).');
            await loadResultApprovals();
            return;
        }

        console.log(`✓ Validated ${validDrafts.length} drafts for session ${session}`);

        // Copy results from draft to FINAL collection
        const batch = db.batch();
        let copiedCount = 0;

        validDrafts.forEach(draftDoc => {
            const draftData = draftDoc.data();
            const pupilId = draftData.pupilId;

            const encodedSession = session.replace(/\//g, '-');
            const finalDocId = `${pupilId}_${encodedSession}_${term}_${subject}`;
            const finalRef = db.collection('results').doc(finalDocId);

            // Copy ALL data from draft, mark as approved
            batch.set(finalRef, {
                ...draftData,
                status: 'approved',
                approvedAt: firebase.firestore.FieldValue.serverTimestamp(),
                approvedBy: auth.currentUser.uid,
                publishedAt: firebase.firestore.FieldValue.serverTimestamp()
            });

            copiedCount++;
        });

        // Update submission status to fully approved
        batch.update(submissionRef, {
            status: 'approved',
            approvedBy: auth.currentUser.uid,
            approvedAt: firebase.firestore.FieldValue.serverTimestamp(),
            resultsPublished: copiedCount
        });

        // Commit all changes atomically
        await batch.commit();

        console.log(`✅ Published ${copiedCount} results to final collection`);

        window.showToast?.(
            `✓ Results approved and published!\n\n` +
            `${copiedCount} pupil result(s) are now VISIBLE to pupils.`,
            'success',
            8000
        );

        raDropPending(submissionId);

    } catch (error) {
        console.error('❌ Error approving results:', error);

        // Roll back 'approving' status so the submission doesn't get stuck
        try {
            const currentDoc = await db.collection('result_submissions').doc(submissionId).get();
            if (currentDoc.exists && currentDoc.data().status === 'approving') {
                await db.collection('result_submissions').doc(submissionId).update({
                    status: 'pending',
                    approvingBy: firebase.firestore.FieldValue.delete(),
                    approvingStartedAt: firebase.firestore.FieldValue.delete()
                });
                console.log('↩️ Rolled back approving → pending after error');
            }
        } catch (rollbackError) {
            console.error('❌ Rollback failed:', rollbackError.message);
        }

        window.showToast?.(
            `Failed to approve results: ${error.message}`,
            'danger',
            8000
        );
    }
}

/**
 * Reject results - keeps them in draft, allows teacher to edit
 */
async function rejectResultSubmission(submissionId) {
    const reason = prompt(
        'Reason for rejection?\n\n' +
        'Teacher will see this message and be able to edit and resubmit.'
    );
    
    if (!reason || reason.trim() === '') {
        window.showToast?.('Rejection cancelled - reason required', 'info');
        return;
    }
    
    try {
        // STEP 1: Update submission status to rejected
        await updateIfPending(db.collection('result_submissions').doc(submissionId), {
            status: 'rejected',
            rejectedBy: auth.currentUser.uid,
            rejectedAt: firebase.firestore.FieldValue.serverTimestamp(),
            rejectionReason: reason.trim()
        });
        
        // STEP 2: Results stay in results_draft collection
        // Teacher can now edit them and resubmit
        
        console.log('✓ Submission rejected, results remain in draft');
        
        window.showToast?.(
            `✓ Results rejected\n\n` +
            `Teacher can now edit and resubmit.\n\n` +
            `Reason: ${reason}`,
            'success',
            6000
        );
        
        raDropPending(submissionId);
        
    } catch (error) {
        console.error('❌ Error rejecting results:', error);
        if (error.notPending) {
            window.showToast?.(error.message, 'warning', 8000);
            await loadResultApprovals();
            return;
        }
        window.showToast?.(
            `Failed to reject results: ${error.message}`,
            'danger',
            6000
        );
    }
}

// Make functions globally available
window.loadResultApprovals = loadResultApprovals;
window.approveResultSubmission = approveResultSubmission;
window.rejectResultSubmission = rejectResultSubmission;

/* ========================================
   VIEW PUPIL RESULTS BY SESSION
======================================== */

let currentResultsPupilId = null;
let currentResultsSession = null;
let currentResultsData = null;

/* Things already fetched for the filters, so later steps do not ask for them again.
   Cleared whenever a session is chosen, so the lists are always built from fresh data. */
const _vrClassData = new Map();      // classId -> class record
let _vrSchoolNow = null;             // { session, term } read when the section opened
const _legacyMembersCache = new Map();
const _alumniCache = new Map();

/* ── Loading states ──────────────────────────────────────────────────────────
   The field being filled shows a moving line and says what is happening. The
   results area shows the shape of the sheet that is on its way. */

// Each new choice gets a number, so a slow earlier request cannot overwrite a newer one
let _vrRun = 0;

function vrField(selectId, state, message, progress) {
  const select = document.getElementById(selectId);
  if (!select) return;
  let box = select.parentElement;
  if (!box.classList.contains('vr-field')) {
    box = document.createElement('div');
    box.className = 'vr-field';
    select.replaceWith(box);
    box.appendChild(select);
    box.insertAdjacentHTML('beforeend', '<span class="vr-track" aria-hidden="true"><span></span></span>');
  }
  const note = box.parentElement.querySelector('small');
  if (note) {
    note.dataset.idle = note.dataset.idle || note.textContent;
    note.setAttribute('aria-live', 'polite');
    note.textContent = message || note.dataset.idle;
  }
  box.dataset.state = state;
  select.setAttribute('aria-busy', String(state === 'busy'));
  // With a known number of steps the line fills; otherwise it glides
  box.classList.toggle('vr-measured', progress !== undefined);
  box.style.setProperty('--vr-done', progress || 0);
}

/* A placeholder is the real layout, built by the same code, with the values greyed out.
   Text marked data-keep is already known, so it stays readable. */
function vrGhost(node) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) {
    const text = walker.currentNode;
    if (text.textContent.trim() && !text.parentElement.closest('thead, [data-keep]')) texts.push(text);
  }
  texts.forEach(text => {
    const bone = document.createElement('span');
    bone.className = 'vr-bone';
    text.replaceWith(bone);
    bone.appendChild(text);
  });
  node.querySelectorAll('a, button').forEach(el => { el.tabIndex = -1; el.classList.add('vr-bone-btn'); });
  node.classList.add('vr-skeleton');
  node.setAttribute('inert', '');
  return node;
}

// Stand-in scores shaped like the sheet on its way: this class's subjects, for the terms so far
async function vrResultsGhost(classId, pupilData, session) {
  let subjects = [];
  let terms = 3;
  try {
    const settings = _vrSchoolNow || await window.getCurrentSettings();
    subjects = _vrClassData.get(classId)?.subjects || [];
    if (window.filterSubjectsByReligion) subjects = window.filterSubjectsByReligion(subjects, pupilData.religion || '');
    if (session === settings.session) terms = Math.max(1, ['First Term', 'Second Term', 'Third Term'].indexOf(settings.term) + 1);
  } catch (e) { /* the placeholder is only a guide, so fall back to a typical sheet */ }
  if (!subjects.length) subjects = Array(8).fill('Mathematics');

  const rows = ['First Term', 'Second Term', 'Third Term'].slice(0, terms).flatMap(term =>
    subjects.map(subject => ({ term, subject, caScore: 30, examScore: 40 })));
  const sheet = document.createElement('div');
  await renderResultsDisplay(rows, sheet, true);
  sheet.setAttribute('aria-label', 'Fetching results');
  return vrGhost(sheet);
}

// Stops anything still in flight and puts the fields back to rest
function vrCancel(fromStep) {
  _vrRun++;
  ['filter-session', 'filter-class', 'filter-pupil'].slice(fromStep).forEach(id => vrField(id, 'idle'));
  const container = document.getElementById('results-display-container');
  if (container?.querySelector('.vr-skeleton')) {
    container.innerHTML = AdminUI.emptyState({ art: 'chart', title: 'Select filters to view results', desc: 'Choose a session, class and pupil from the filters above.' });
  }
  return _vrRun;
}

async function loadViewResultsSection() {
  console.log('📊 Loading View Results section...');
  
  try {
    // Populate session dropdown
    await populateSessionFilter();
    
    // Reset filters
    const classSelect = document.getElementById('filter-class');
    const pupilSelect = document.getElementById('filter-pupil');
    const viewBtn = document.getElementById('view-results-btn');
    const sessionSelect = document.getElementById('filter-session');
    
    if (classSelect) classSelect.disabled = true;
    if (pupilSelect) pupilSelect.disabled = true;
    if (viewBtn) viewBtn.disabled = true;
    
    console.log('✓ View Results section ready');
  } catch (error) {
    console.error('Error loading View Results section:', error);
    window.showToast?.('Failed to load results section', 'danger');
  }
}

async function populateSessionFilter() {
  const sessionSelect = document.getElementById('filter-session');
  if (!sessionSelect) return;
  
  try {
    vrField('filter-session', 'busy', 'Fetching sessions');
    // Current session and archived sessions, fetched together
    const [settings, sessionsSnap] = await Promise.all([
      window.getCurrentSettings(),
      db.collection('sessions').orderBy('startYear', 'desc').get()
    ]);
    _vrSchoolNow = settings;
    const currentSession = settings.session || 'Current Session';
    
    // Clear and rebuild
    sessionSelect.innerHTML = '<option value="">-- Select Session --</option>';
    
    // Add current session
    const currentOpt = document.createElement('option');
    currentOpt.value = 'current';
    currentOpt.textContent = `Current Session (${currentSession})`;
    sessionSelect.appendChild(currentOpt);
    
    sessionsSnap.forEach(doc => {
      const data = doc.data();
      const opt = document.createElement('option');
      opt.value = data.name;
      opt.textContent = `${data.name} Session`;
      sessionSelect.appendChild(opt);
    });
    
    vrField('filter-session', 'idle');
    console.log(`✓ Session filter populated: Current + ${sessionsSnap.size} archived`);
    
  } catch (error) {
    console.error('Error populating session filter:', error);
    vrField('filter-session', 'error', 'Could not fetch sessions. Open this page again.');
    sessionSelect.innerHTML = '<option value="">Error loading sessions</option>';
  }
}

/* ── Alumni by graduation session ────────────────────────────────────────────
   A pupil "graduated at the end of session S" when their record says so:
   graduationSession === S (written by the promotion run, which stores the session
   being closed). Older alumni records may not have that field; for those the
   graduation session is taken to be the LAST session they have results in, since a
   pupil graduates right after their final session. Current status alone ("is alumni
   today") is NOT used to decide which session an alumnus belongs to. */
const _gradSessionCache = new Map();
const _normSession = v => String(v == null ? '' : v).trim();

async function getGraduationSession(pupilId, data) {
  const recorded = _normSession(data && data.graduationSession);
  if (recorded) return recorded;
  if (_gradSessionCache.has(pupilId)) return _gradSessionCache.get(pupilId);
  // The request itself is remembered, so classes checked at the same time share it
  const job = (async () => {
    let last = '';
    try {
      const snap = await db.collection('results').where('pupilId', '==', pupilId).get();
      snap.forEach(d => { const x = _normSession(d.data().session); if (x > last) last = x; });   // "2025/2026" sorts correctly as text
    } catch (e) {
      console.warn('Could not infer graduation session for', pupilId, e && e.message);
      _gradSessionCache.delete(pupilId);   // try again next time
    }
    return last;
  })();
  _gradSessionCache.set(pupilId, job);
  return job;
}

/* Runs a request once per key and hands the same answer to everyone who asks */
function vrOnce(cache, key, run) {
  if (!cache.has(key)) {
    const job = run();
    cache.set(key, job);
    job.catch(() => cache.delete(key));
  }
  return cache.get(key);
}

async function pupilHasResultsIn(pupilId, session) {
  const snap = await db.collection('results')
    .where('pupilId', '==', pupilId)
    .where('session', '==', session)
    .limit(1)
    .get();
  return !snap.empty;
}

/* Alumni who graduated at the end of `session` AND have results in it: [{ id, data }] */
function getAlumniGraduatedIn(session) {
  return vrOnce(_alumniCache, _normSession(session), () => fetchAlumniGraduatedIn(session));
}

async function fetchAlumniGraduatedIn(session) {
  const wanted = _normSession(session);
  const snap = await db.collection('pupils').where('status', '==', 'alumni').get();
  const flags = await Promise.all(snap.docs.map(async d => {
    if (await getGraduationSession(d.id, d.data()) !== wanted) return false;
    return pupilHasResultsIn(d.id, session);
  }));
  return snap.docs.filter((d, i) => flags[i]).map(d => ({ id: d.id, data: d.data() }));
}

/* ── Which class was a pupil in, in a given session? ──────────────────────────
   A pupil belongs to a class for a session when their results in THAT session were saved
   under that class (result.classId; older records may only carry result.className).
   Where the pupil is today, or whether they are alumni now, does not matter: a pupil who
   is in Primary 4 now and graduates from Primary 6 later is listed under Primary 3 for the
   session they were in Primary 3.
   Only results that say nothing at all about a class (no classId, no className - the very
   oldest data) fall back to the pupil's current class, or, for a graduate, their final class
   in the session they graduated in. */
const _hasClassInfo = r => !!(r && (r.classId || r.className));
let _classMembersCache = new Map();

async function resultsForPupils(ids, session) {          // Map pupilId -> [result data] for that session
  const out = new Map();
  const chunks = [];
  for (let i = 0; i < ids.length; i += 10) chunks.push(ids.slice(i, i + 10));      // Firestore "in" takes 10 values
  await Promise.all(chunks.map(async chunk => {
    const snap = await db.collection('results').where('pupilId', 'in', chunk).where('session', '==', session).get();
    snap.forEach(d => {
      const x = d.data();
      if (!out.has(x.pupilId)) out.set(x.pupilId, []);
      out.get(x.pupilId).push(x);
    });
  }));
  return out;
}

/* Pupils placed in this class only by the fallback: their results this session name no class at all. */
function legacyClassMembers(classId, className, session) {
  return vrOnce(_legacyMembersCache, classId + '|' + session, () => fetchLegacyClassMembers(classId, className, session));
}

async function fetchLegacyClassMembers(classId, className, session) {
  const wanted = _normSession(session);
  const [active, alum] = await Promise.all([
    db.collection('pupils').where('class.id', '==', classId).get(),
    className
      ? db.collection('pupils').where('status', '==', 'alumni').where('finalClass', '==', className).get()
      : Promise.resolve({ docs: [] })
  ]);
  const candidates = new Map();
  active.docs.forEach(d => candidates.set(d.id, d));
  await Promise.all(alum.docs.map(async d => {
    if (await getGraduationSession(d.id, d.data()) === wanted) candidates.set(d.id, d);    // a graduate's final class counts only for the session they left in
  }));
  const byPupil = await resultsForPupils(Array.from(candidates.keys()), session);
  return Array.from(candidates.values())
    .filter(d => { const rs = byPupil.get(d.id) || []; return rs.length > 0 && rs.every(r => !_hasClassInfo(r)); })
    .map(d => ({ id: d.id, data: d.data() }));
}

/* Everyone who was in this class during this session: [{ id, data }] */
async function getClassMembersForSession(classId, className, session) {
  const key = classId + '|' + session;
  if (_classMembersCache.has(key)) return _classMembersCache.get(key);
  const job = (async () => {
    const members = new Map();
    const ids = new Set();

    const [direct, byName, legacy] = await Promise.all([
      // 1. results saved under this class this session
      db.collection('results').where('classId', '==', classId).where('session', '==', session).get(),
      // 2. older results that stored only the class NAME
      className ? db.collection('results').where('className', '==', className).where('session', '==', session).get() : null,
      // 3. results that name no class at all: fall back to the current / final class
      legacyClassMembers(classId, className, session)
    ]);
    direct.forEach(d => { const id = d.data().pupilId; if (id) ids.add(id); });
    byName?.forEach(d => { const x = d.data(); if (!x.classId && x.pupilId) ids.add(x.pupilId); });
    legacy.forEach(m => members.set(m.id, m));

    const missing = Array.from(ids).filter(id => !members.has(id));
    const docs = await Promise.all(missing.map(id => db.collection('pupils').doc(id).get()));
    docs.forEach(d => { if (d.exists) members.set(d.id, { id: d.id, data: d.data() }); });   // pupil records that no longer exist are skipped
    return Array.from(members.values());
  })();
  _classMembersCache.set(key, job);
  job.catch(() => _classMembersCache.delete(key));
  return job;
}

/* "(Alumni)" marks the session a pupil graduated in. In their earlier sessions they were ordinary pupils. */
async function pupilLabelForSession(id, data, session) {
  const base = data.name || 'Unknown';
  if (data.status !== 'alumni') return base;
  return (await getGraduationSession(id, data)) === _normSession(session) ? `${base} (Alumni)` : base;
}

/**
 * Load classes for result viewing - includes alumni option
 */
async function loadFilteredClasses() {
  const sessionSelect = document.getElementById('filter-session');
  let classSelect = document.getElementById('filter-class');
  let pupilSelect = document.getElementById('filter-pupil');
  
  if (!sessionSelect || !classSelect || !pupilSelect) return;
  
  const selectedSession = sessionSelect.value;
  
  classSelect.innerHTML = '<option value="">-- Select Class --</option>';
  classSelect.disabled = true;
  pupilSelect.innerHTML = '<option value="">-- Select Pupil --</option>';
  pupilSelect.disabled = true;
  
  const viewBtn = document.getElementById('view-results-btn');
  if (viewBtn) viewBtn.disabled = true;
  
  const run = vrCancel(1);
  if (!selectedSession) return;

  [_gradSessionCache, _classMembersCache, _legacyMembersCache, _alumniCache].forEach(c => c.clear());
  
  try {
    vrField('filter-class', 'busy', 'Finding classes with results', 0);
    let actualSession;
    if (selectedSession === 'current') {
      const settings = _vrSchoolNow || await window.getCurrentSettings();
      actualSession = settings.session;
    } else {
      actualSession = selectedSession;
    }
    
    currentResultsSession = actualSession;
    
    // Get all classes
    const classesSnap = await db.collection('classes').orderBy('name').get();
    if (run !== _vrRun) return;
    _vrClassData.clear();
    classesSnap.forEach(d => _vrClassData.set(d.id, d.data()));

    // Every class is checked at the same time, and the graduates along with them
    const totalChecks = classesSnap.size + 1;
    let checksDone = 0;
    let checkFailed = false;
    const counted = job => job.then(value => {
      checksDone++;
      if (run === _vrRun && !checkFailed) {
        vrField('filter-class', 'busy', `Checking classes (${checksDone} of ${totalChecks})`, checksDone / totalChecks);
      }
      return value;
    }, error => { checkFailed = true; throw error; });

    const classHasResults = async classDoc => {
      const className = classDoc.data().name;
      const classId = classDoc.id;

      // Check if any results exist for this class in this session
      const resultsSnap = await db.collection('results')
        .where('classId', '==', classId)
        .where('session', '==', actualSession)
        .limit(1)
        .get();
      if (!resultsSnap.empty) return true;

      if (className) {
        // older results that stored only the class name
        const byName = await db.collection('results')
          .where('className', '==', className)
          .where('session', '==', actualSession)
          .limit(25)
          .get();
        if (byName.docs.some(d => !d.data().classId)) return true;
      }

      // results that name no class at all: use the pupils' current / final class
      return (await legacyClassMembers(classId, className, actualSession)).length > 0;
    };

    // Alumni option: only pupils who graduated at the END of this session (and have results in it)
    const [flags, graduates] = await Promise.all([
      Promise.all(classesSnap.docs.map(d => counted(classHasResults(d)))),
      counted(getAlumniGraduatedIn(actualSession))
    ]);

    const classOptions = classesSnap.docs
      .filter((d, i) => flags[i])
      .map(d => ({ id: d.id, name: d.data().name }));

    if (graduates.length > 0) {
      classOptions.push({ id: '__alumni__', name: `Alumni (Graduated ${actualSession})` });
    }
    
    if (run !== _vrRun) return;
    if (classOptions.length === 0) {
      vrField('filter-class', 'idle', 'No class has results in this session');
      classSelect.innerHTML = '<option value="">No classes with results in this session</option>';
      window.showToast?.('No results found for this session', 'warning', 4000);
      return;
    }
    
    // Sort: regular classes alphabetically, alumni at end
    classOptions.sort((a, b) => {
      if (a.id === '__alumni__') return 1;
      if (b.id === '__alumni__') return -1;
      return a.name.localeCompare(b.name);
    });
    
    classOptions.forEach(cls => {
      const opt = document.createElement('option');
      opt.value = cls.id;
      opt.textContent = cls.name;
      classSelect.appendChild(opt);
    });
    
    classSelect.disabled = false;
    vrField('filter-class', 'ready', `${classOptions.length} class${classOptions.length === 1 ? '' : 'es'} with results`);
    
  } catch (error) {
    console.error('Error loading classes:', error);
    if (run !== _vrRun) return;
    vrField('filter-class', 'error', 'Could not fetch classes. Choose the session again.');
    sessionSelect.value = '';
    window.showToast?.('Failed to load classes', 'danger');
  }
}

/**
 * Load pupils for result viewing - includes alumni
 */
async function loadFilteredPupils() {
  let classSelect = document.getElementById('filter-class');
  let pupilSelect = document.getElementById('filter-pupil');
  
  if (!classSelect || !pupilSelect) return;
  
  const selectedClass = classSelect.value;
  
  pupilSelect.innerHTML = '<option value="">-- Select Pupil --</option>';
  pupilSelect.disabled = true;
  
  const viewBtn = document.getElementById('view-results-btn');
  if (viewBtn) viewBtn.disabled = true;
  
  const run = vrCancel(2);
  if (!selectedClass || !currentResultsSession) return;
  
  try {
    vrField('filter-pupil', 'busy', 'Finding pupils with results');
    let pupilsWithResults = [];
    
    if (selectedClass === '__alumni__') {
      // Only pupils who graduated at the end of THIS session
      const graduates = await getAlumniGraduatedIn(currentResultsSession);
      graduates.forEach(g => pupilsWithResults.push({ id: g.id, name: g.data.name || 'Unknown', data: g.data }));
    } else {
      // Regular class: the pupils who were in it DURING this session (see getClassMembersForSession)
      let classData = _vrClassData.get(selectedClass);
      if (!classData) classData = (await db.collection('classes').doc(selectedClass).get()).data();
      const className = classData?.name || null;
      const members = await getClassMembersForSession(selectedClass, className, currentResultsSession);
      pupilsWithResults = await Promise.all(members.map(async m => (
        { id: m.id, name: await pupilLabelForSession(m.id, m.data, currentResultsSession), data: m.data }
      )));
    }
    
    if (run !== _vrRun) return;
    if (pupilsWithResults.length === 0) {
      vrField('filter-pupil', 'idle', 'No pupil in this class has results');
      pupilSelect.innerHTML = '<option value="">No results found for pupils in this selection</option>';
      window.showToast?.('No results found for this selection in the chosen session', 'warning', 4000);
      return;
    }
    
    // Sort by name
    pupilsWithResults.sort((a, b) => a.name.localeCompare(b.name));
    
    pupilsWithResults.forEach(pupil => {
      const opt = document.createElement('option');
      opt.value = pupil.id;
      opt.textContent = pupil.name;
      opt.dataset.pupilData = JSON.stringify(pupil.data);
      pupilSelect.appendChild(opt);
    });
    
    pupilSelect.disabled = false;
    vrField('filter-pupil', 'ready', `${pupilsWithResults.length} pupil${pupilsWithResults.length === 1 ? '' : 's'} with results`);
    pupilSelect.onchange = function () {
      vrCancel(3);
      const viewBtn = document.getElementById('view-results-btn');
      if (viewBtn) viewBtn.disabled = !this.value;
    };
    
  } catch (error) {
    console.error('Error loading pupils:', error);
    if (run !== _vrRun) return;
    vrField('filter-pupil', 'error', 'Could not fetch pupils. Choose the class again.');
    classSelect.value = '';
    window.showToast?.('Failed to load pupils', 'danger');
  }
}

// Re-expose globally
window.loadFilteredClasses = loadFilteredClasses;
window.loadFilteredPupils = loadFilteredPupils;

function vrFillInfoCard(pupilData) {
    const cls = pupilData.class;
    document.getElementById('pupil-info-name').textContent = pupilData.name || 'Unknown';
    document.getElementById('pupil-info-class').textContent = (typeof cls === 'string' ? cls : cls?.name) || 'Unknown';
    document.getElementById('pupil-info-session').textContent = currentResultsSession;
    document.getElementById('pupil-info-gender').textContent = pupilData.gender || '-';
    setResultsActions(null);   // shown again once there are results to act on
    document.getElementById('pupil-info-card').style.display = 'block';
}

async function loadPupilResults() {
    const pupilSelect = document.getElementById('filter-pupil');
    const container = document.getElementById('results-display-container');
    const infoCard = document.getElementById('pupil-info-card');
    
    if (!pupilSelect || !container) {
        console.error('Required elements not found');
        return;
    }
    
    const selectedPupil = pupilSelect.value;
    
    // Validate all required data before proceeding
    if (!selectedPupil) {
        infoCard.style.display = 'none';
        container.innerHTML = `
            <div style="text-align: center; padding: var(--space-2xl); color: var(--color-gray-600);">
                <p>Select a pupil to view results</p>
            </div>
        `;
        return;
    }
    
    if (!currentResultsSession) {
        console.error('Session not selected');
        infoCard.style.display = 'none';
        container.innerHTML = `
            <div style="text-align: center; padding: var(--space-2xl); color: var(--color-warning);">
                <p style="font-weight: 600;">Session not selected</p>
                <p>Please select a session from the filter above</p>
            </div>
        `;
        return;
    }
    
    currentResultsPupilId = selectedPupil;
    
    const run = ++_vrRun;
    const viewBtn = document.getElementById('view-results-btn');
    if (viewBtn) viewBtn.disabled = true;
    currentResultsData = null;
    document.getElementById('session-comparison-section').style.display = 'none';
    let known = {};
    try { known = JSON.parse(pupilSelect.selectedOptions[0].dataset.pupilData || '{}'); } catch (e) { /* filled in below */ }
    vrFillInfoCard(known);
    // Asked for now, so it is already on its way while the placeholder is drawn
    const request = Promise.all([
        db.collection('pupils').doc(selectedPupil).get(),
        fetchPupilSessionResults(selectedPupil, currentResultsSession)
    ]);
    request.catch(() => {});   // handled below
    const ghost = await vrResultsGhost(document.getElementById('filter-class').value, known, currentResultsSession);
    if (run !== _vrRun) return;
    container.replaceChildren(ghost);
    // The sheet sits below the print panel, so bring it into view
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    container.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
    
    try {
        const [pupilDoc, results] = await request;
        
        if (!pupilDoc.exists) {
            throw new Error('Pupil not found');
        }
        
        const pupilData = pupilDoc.data();
        if (run !== _vrRun) return;
        vrFillInfoCard(pupilData);

        // Check if we found any results
        if (results.length === 0) {
            container.innerHTML = AdminUI.emptyState({
                art: 'chart',
                title: 'No results found',
                desc: `This pupil has no recorded results for the <strong>${AdminUI.esc(currentResultsSession)}</strong> session. Results appear here once the class teacher enters them.`
            });
            return;
        }
        
        // Success! Render results
        console.log(`✅ Successfully loaded ${results.length} results`);
        currentResultsData = results;
        // Built out of sight, then shown in one go
        const sheet = document.createElement('div');
        await renderResultsDisplay(results, sheet, false, pupilData.admissionNo || null);
        if (run !== _vrRun) return;
        container.replaceChildren(...sheet.childNodes);
        window.lucide?.createIcons();

    } catch (error) {
        console.error('❌ Error loading pupil results:', error);
        if (run !== _vrRun) return;
        
        // Detailed error handling
        let errorMessage = 'Error loading results';
        let errorDetails = error.message || 'Unknown error';
        let showRetry = true;
        
        if (error.code === 'permission-denied') {
            errorMessage = 'Permission denied';
            errorDetails = 'You do not have permission to view this data';
            showRetry = false;
        } else if (error.code === 'unavailable') {
            errorMessage = 'Service unavailable';
            errorDetails = 'Cannot connect to server. Check your internet connection.';
        } else if (error.code === 'failed-precondition') {
            errorMessage = 'Database Configuration Issue';
            errorDetails = 'A required database index is missing. Please contact your system administrator.';
            showRetry = false;
        }
        
        container.innerHTML = `
            <div style="text-align: center; padding: var(--space-2xl); color: var(--color-danger);">
                <p style="font-size: var(--text-lg); font-weight: 600;">${errorMessage}</p>
                <p style="margin-bottom: var(--space-lg);">${errorDetails}</p>
                ${showRetry ? `
                    <button class="btn btn-primary" data-on-click="loadPupilResults" style="margin-top: var(--space-lg);">
                        Retry
                    </button>
                ` : ''}
            </div>
        `;
        
        window.showToast?.(errorMessage, 'danger', 5000);
    } finally {
        if (run === _vrRun && viewBtn) viewBtn.disabled = false;
    }
}

// One query for the pupil's results in one session
async function fetchPupilSessionResults(pupilId, session) {
    const toRow = data => ({
        term: data.term || 'Unknown',
        subject: data.subject || 'Unknown',
        caScore: typeof data.caScore === 'number' ? data.caScore : 0,
        examScore: typeof data.examScore === 'number' ? data.examScore : 0,
        total: (data.caScore || 0) + (data.examScore || 0)
    });

    try {
        const snap = await db.collection('results')
            .where('pupilId', '==', pupilId)
            .where('session', '==', session)
            .get();
        return snap.docs.map(d => toRow(d.data()));
    } catch (error) {
        // Only if that query cannot run (for example a missing index): filter here instead
        console.warn('⚠️ Results query failed, filtering manually:', error.code);
        const all = await db.collection('results').where('pupilId', '==', pupilId).get();
        return all.docs.map(d => d.data()).filter(d => d.session === session).map(toRow);
    }
}

/* View Results: everything drawn on screen (results, session overview, session comparison).
   Wrapped in its own scope so its short helper names cannot clash with the rest of this file.
   The printed report (print-results.html) is separate. */
(function () {
  'use strict';

  const TERMS = ['First Term', 'Second Term', 'Third Term'];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
  const icons = () => window.lucide?.createIcons();
  const one = n => (Math.round(n * 10) / 10).toFixed(1);
  const sum = list => list.reduce((a, r) => a + r.total, 0);
  const avg = list => (list.length ? sum(list) / list.length : 0);
  const gradeOf = score => getGrade(parseFloat(one(score)));
  const tone = grade => (grade === 'F9' ? ' is-low' : grade[0] === 'D' ? ' is-mid' : '');
  const chip = grade => `<span class="vr-grade${tone(grade)}">${grade}</span>`;

  function groupBy(list, key) {
    const out = new Map();
    list.forEach(item => {
      const k = key(item);
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(item);
    });
    return out;
  }

  /* ── Header actions ───────────────────────────────────────────────────── */
  function setActions(href) {
    const bar = document.getElementById('vr-actions');
    const link = document.getElementById('vr-print-link');
    if (!bar || !link) return;
    bar.hidden = !href;
    if (href) link.href = href; else link.removeAttribute('href');
  }

  /* ── Results for one session ──────────────────────────────────────────── */
  function overviewHtml(results, terms) {
    const overall = avg(results);
    const subjects = Array.from(groupBy(results, r => r.subject), ([name, list]) => ({ name, value: avg(list) }))
      .sort((a, b) => b.value - a.value);
    const best = subjects[0];
    const weak = subjects[subjects.length - 1];

    const termBars = TERMS.map(name => {
      const list = terms.get(name);
      const value = list ? avg(list) : 0;
      return `
        <li class="${list ? '' : 'is-empty'}">
          <span class="vr-termbar-name" data-keep>${name}</span>
          <span class="vr-meter"><span style="width:${value}%"></span></span>
          <span class="vr-termbar-value">${list ? one(value) + '%' : '<span data-keep>No results yet</span>'}</span>
        </li>`;
    }).join('');

    return `
      <section class="vr-panel vr-overview" aria-label="Session summary">
        <div class="vr-score">
          <p class="vr-label" data-keep>Session average</p>
          <p class="vr-score-value">${one(overall)}<small>%</small> ${chip(gradeOf(overall))}</p>
          <p class="vr-sub">${sum(results)} of ${results.length * 100} marks</p>
        </div>
        <ul class="vr-termbars">${termBars}</ul>
        ${subjects.length > 1 ? `
        <dl class="vr-extremes">
          <div><dt data-keep>${icon('trending-up')}Strongest subject</dt><dd><span>${esc(best.name)}</span><b>${one(best.value)}%</b></dd></div>
          <div><dt data-keep>${icon('target')}Lowest subject</dt><dd><span>${esc(weak.name)}</span><b>${one(weak.value)}%</b></dd></div>
        </dl>` : ''}
      </section>`;
  }

  function termHtml(name, list) {
    const average = avg(list);
    const rows = list.slice().sort((a, b) => a.subject.localeCompare(b.subject)).map(r => {
      const grade = getGrade(r.total);
      return `
        <tr>
          <th scope="row"><span class="vr-subject">${esc(r.subject)}</span><span class="vr-remark-inline">${getRemark(r.total)}</span></th>
          <td>${r.caScore}</td>
          <td>${r.examScore}</td>
          <td class="vr-total"><b>${r.total}</b><span class="vr-meter"><span style="width:${Math.min(100, r.total)}%"></span></span></td>
          <td>${chip(grade)}</td>
          <td class="vr-remark">${getRemark(r.total)}</td>
        </tr>`;
    }).join('');

    return `
      <dl class="vr-termstats">
        <div><dt data-keep>Subjects</dt><dd>${list.length}</dd></div>
        <div><dt data-keep>Term total</dt><dd>${sum(list)}<small> / ${list.length * 100}</small></dd></div>
        <div><dt data-keep>Term average</dt><dd>${one(average)}<small>%</small> ${chip(gradeOf(average))}</dd></div>
      </dl>
      <table class="vr-table">
        <caption class="vr-hidden">${name} results</caption>
        <thead>
          <tr>
            <th scope="col">Subject</th>
            <th scope="col">CA<small>/40</small></th>
            <th scope="col">Exam<small>/60</small></th>
            <th scope="col">Total<small>/100</small></th>
            <th scope="col">Grade</th>
            <th scope="col" class="vr-remark">Remark</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  async function renderResultsDisplay(results, container, placeholder = false, admissionNo = null) {
    const terms = groupBy(results, r => r.term);
    const present = TERMS.filter(t => terms.has(t));
    const open = present[present.length - 1];   // the most recent term is the one people look for

    container.innerHTML = `
      ${overviewHtml(results, terms)}
      <section class="vr-panel vr-terms" aria-label="Term results">
        <div class="vr-panel-head">
          <h3 data-keep>Subject scores</h3>
          <div class="vr-tabs" role="tablist" aria-label="Term">
            ${present.map((t, i) => `<button type="button" role="tab" id="vr-tab-${i}" aria-controls="vr-term-${i}" data-term="${i}" aria-selected="${t === open}" data-keep>${t}</button>`).join('')}
          </div>
        </div>
        <div class="vr-stage">${present.map((t, i) => `<div class="vr-term" role="tabpanel" id="vr-term-${i}" aria-labelledby="vr-tab-${i}" data-term="${i}" ${t === open ? '' : 'hidden'}>${termHtml(t, terms.get(t))}</div>`).join('')}</div>
      </section>`;

    const card = container.querySelector('.vr-terms');
    const stage = card.querySelector('.vr-stage');
    let resize = null;
    card.addEventListener('click', e => {
      const tab = e.target.closest('[role="tab"]');
      if (!tab || tab.getAttribute('aria-selected') === 'true') return;
      const from = stage.offsetHeight;
      resize?.cancel();
      card.querySelectorAll('[role="tab"]').forEach(b => b.setAttribute('aria-selected', String(b === tab)));
      card.querySelectorAll('.vr-term').forEach(p => { p.hidden = p.dataset.term !== tab.dataset.term; });
      // Terms can have different numbers of subjects: ease the height so the page below never jumps
      const to = stage.offsetHeight;
      if (from !== to && stage.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        resize = stage.animate([{ height: from + 'px' }, { height: to + 'px' }],
          { duration: 420, easing: 'cubic-bezier(.22,.8,.24,1)' });
      }
    });

    if (!placeholder) {
      const id = admissionNo
        ? `admissionNo=${encodeURIComponent(admissionNo)}`
        : `pupilId=${encodeURIComponent(currentResultsPupilId)}`;
      setActions(`print-results.html?${id}&session=${encodeURIComponent(currentResultsSession)}`);
    }
  }

  /* ── Comparison across sessions ───────────────────────────────────────── */
  function summarise(rows) {
    return Array.from(groupBy(rows, r => r.session), ([name, list]) => {
      const terms = groupBy(list, r => r.term);
      return {
        name,
        list,
        average: avg(list),
        total: sum(list),
        terms: TERMS.filter(t => terms.has(t)).map(t => ({ name: t, short: 'T' + (TERMS.indexOf(t) + 1), average: avg(terms.get(t)) })),
        subjects: new Map(Array.from(groupBy(list, r => r.subject), ([s, l]) => [s, avg(l)]))
      };
    }).sort((a, b) => a.name.localeCompare(b.name));   // oldest first; "2025/2026" sorts correctly as text
  }

  const delta = (value, unit = '') => {
    const v = Math.round(value * 10) / 10;
    const kind = v > 0 ? 'up' : v < 0 ? 'down' : 'same';
    const mark = v > 0 ? icon('arrow-up') : v < 0 ? icon('arrow-down') : icon('minus');
    return `<span class="vr-delta is-${kind}">${mark}${v > 0 ? '+' : ''}${v.toFixed(1)}${unit}</span>`;
  };

  // A round lower bound, so differences are visible without hiding how low a score is
  const floorFor = values => Math.max(0, Math.floor((Math.min(...values) - 8) / 10) * 10);

  /* Line of term averages in date order. Drawn at the real width so text never shrinks. */
  function drawTrend(box, sessions) {
    const width = Math.round(box.clientWidth);
    if (!width) return;
    const height = width < 520 ? 210 : 260;
    const left = 30, right = 8, top = 24, bottom = 44;
    const points = sessions.flatMap((s, si) => s.terms.map(t => ({ si, ...t })));
    const low = floorFor(points.map(p => p.average));
    const step = (width - left - right) / points.length;
    const x = i => left + step * i + step / 2;
    const y = v => top + (height - top - bottom) * (1 - (v - low) / (100 - low));

    const ticks = [];
    const gap = (100 - low) > 50 ? 20 : 10;
    for (let v = 100; v >= low; v -= gap) ticks.push(v);

    let start = 0;
    const groups = sessions.map((s, si) => {
      const from = left + step * start;
      const span = step * s.terms.length;
      start += s.terms.length;
      const label = span < 62 ? s.name.replace(/20(\d\d)\/20(\d\d)/, '$1/$2') : s.name;
      return `${si ? `<line class="vr-split" x1="${from}" x2="${from}" y1="${top - 10}" y2="${height - 4}"/>` : ''}
        <text class="vr-axis-session" x="${from + span / 2}" y="${height - 8}">${esc(label)}</text>`;
    }).join('');

    box.innerHTML = `
      <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img"
           aria-label="${esc(sessions.map(s => `${s.name}: ${s.terms.map(t => `${t.name} ${one(t.average)}%`).join(', ')}`).join('. '))}">
        ${ticks.map(v => `<line class="vr-grid" x1="${left}" x2="${width - right}" y1="${y(v)}" y2="${y(v)}"/><text class="vr-axis-y" x="${left - 8}" y="${y(v) + 4}">${v}</text>`).join('')}
        ${groups}
        <polyline class="vr-line" points="${points.map((p, i) => `${x(i)},${y(p.average)}`).join(' ')}"/>
        ${points.map((p, i) => `
          <circle class="vr-point" cx="${x(i)}" cy="${y(p.average)}" r="4.5"><title>${p.name}: ${one(p.average)}%</title></circle>
          <text class="vr-point-value" x="${x(i)}" y="${y(p.average) - 11}">${step < 34 ? Math.round(p.average) : one(p.average)}</text>
          <text class="vr-axis-term" x="${x(i)}" y="${height - 26}">${p.short}</text>`).join('')}
      </svg>`;
  }

  /* One row per subject: where it was (hollow dot), where it is now (solid dot) */
  function subjectsHtml(latest, other) {
    const shared = Array.from(latest.subjects.keys()).filter(s => other.subjects.has(s))
      .map(s => ({ name: s, was: other.subjects.get(s), now: latest.subjects.get(s) }))
      .sort((a, b) => (b.now - b.was) - (a.now - a.was));
    const newOnly = Array.from(latest.subjects.keys()).filter(s => !other.subjects.has(s));
    const oldOnly = Array.from(other.subjects.keys()).filter(s => !latest.subjects.has(s));
    const note = (title, list) => (list.length ? `<p class="vr-note">${title}: ${list.sort().map(esc).join(', ')}.</p>` : '');

    if (!shared.length) return `<p class="vr-note">These two sessions have no subject in common.</p>${note('Only in ' + esc(latest.name), newOnly)}${note('Only in ' + esc(other.name), oldOnly)}`;

    const up = shared.filter(s => s.now - s.was >= 0.05).length;
    const down = shared.filter(s => s.was - s.now >= 0.05).length;
    const low = floorFor(shared.flatMap(s => [s.was, s.now]));
    const at = v => ((v - low) / (100 - low)) * 100;

    return `
      <p class="vr-note"><b>${up}</b> up, <b>${down}</b> down, <b>${shared.length - up - down}</b> unchanged.</p>
      <div class="vr-legend">
        <span><i class="vr-dot is-was"></i>${esc(other.name)}</span>
        <span><i class="vr-dot is-now"></i>${esc(latest.name)}</span>
        <span class="vr-scale">Scale ${low} to 100</span>
      </div>
      <ul class="vr-dumbbells">
        ${shared.map(s => `
          <li>
            <span class="vr-db-name">${esc(s.name)}</span>
            <span class="vr-db-values">${one(s.was)} ${icon('arrow-right')} <b>${one(s.now)}</b></span>
            <span class="vr-db-track" aria-hidden="true">
              <span class="vr-db-link" style="left:${Math.min(at(s.was), at(s.now))}%;width:${Math.abs(at(s.now) - at(s.was))}%"></span>
              <span class="vr-dot is-was" style="left:${at(s.was)}%"></span>
              <span class="vr-dot is-now" style="left:${at(s.now)}%"></span>
            </span>
            ${delta(s.now - s.was)}
          </li>`).join('')}
      </ul>
      ${note('Only in ' + esc(latest.name), newOnly)}
      ${note('Only in ' + esc(other.name), oldOnly)}`;
  }

  let trendWatcher = null;

  function renderSessionComparison(sessions, content) {
    const latest = sessions[sessions.length - 1];
    const previous = sessions[sessions.length - 2];
    const change = latest.average - previous.average;
    const best = sessions.reduce((a, b) => (b.average > a.average ? b : a));
    const moved = Math.abs(change) < 0.05 ? 'the same as' : `${one(Math.abs(change))} points ${change > 0 ? 'higher' : 'lower'} than`;
    const termCount = n => `${n} term${n === 1 ? '' : 's'}`;

    content.innerHTML = `
      <section class="vr-panel vr-verdict">
        <div class="vr-score">
          <p class="vr-label">${esc(latest.name)} average</p>
          <p class="vr-score-value">${one(latest.average)}<small>%</small> ${chip(gradeOf(latest.average))}</p>
        </div>
        <div class="vr-verdict-text">
          <p>That is <strong>${moved}</strong> ${esc(previous.name)} (${one(previous.average)}%). The best session so far is <strong>${esc(best.name)}</strong> at ${one(best.average)}%.</p>
          ${latest.terms.length < previous.terms.length ? `<p class="vr-note">${esc(latest.name)} has ${termCount(latest.terms.length)} recorded and ${esc(previous.name)} has ${termCount(previous.terms.length)}, so this may still change.</p>` : ''}
        </div>
      </section>

      <section class="vr-panel">
        <div class="vr-panel-head"><h3>Average by term</h3></div>
        <div class="vr-trend"></div>
      </section>

      <div class="vr-columns">
        <section class="vr-panel">
          <div class="vr-panel-head"><h3>By session</h3></div>
          <table class="vr-table vr-sessions">
            <thead><tr><th scope="col">Session</th><th scope="col">Average</th><th scope="col">Grade</th><th scope="col">Change</th></tr></thead>
            <tbody>
              ${sessions.map((s, i) => ({ s, before: sessions[i - 1] })).reverse().map(({ s, before }) => `
                <tr>
                  <th scope="row"><span class="vr-subject">${esc(s.name)}</span><span class="vr-sub">${termCount(s.terms.length)}, ${s.total} of ${s.list.length * 100}</span></th>
                  <td><b>${one(s.average)}%</b></td>
                  <td>${chip(gradeOf(s.average))}</td>
                  <td>${before ? delta(s.average - before.average) : '<span class="vr-sub">First</span>'}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </section>

        <section class="vr-panel">
          <div class="vr-panel-head">
            <h3>Subject by subject</h3>
            ${sessions.length > 2 ? `
              <label class="vr-against">Against
                <select>${sessions.slice(0, -1).reverse().map(s => `<option>${esc(s.name)}</option>`).join('')}</select>
              </label>` : ''}
          </div>
          <div class="vr-subjects">${subjectsHtml(latest, previous)}</div>
        </section>
      </div>`;

    content.querySelector('.vr-against select')?.addEventListener('change', e => {
      const other = sessions.find(s => s.name === e.target.value);
      content.querySelector('.vr-subjects').innerHTML = subjectsHtml(latest, other);
      icons();
    });

    const box = content.querySelector('.vr-trend');
    trendWatcher?.disconnect();
    let drawn = 0;
    trendWatcher = new ResizeObserver(() => {
      if (box.clientWidth === drawn) return;
      drawn = box.clientWidth;
      drawTrend(box, sessions);
    });
    trendWatcher.observe(box);
    icons();
  }

  let compareRun = 0;

  async function loadSessionComparison() {
    if (!currentResultsPupilId) {
      window.showToast?.('No pupil selected', 'warning');
      return;
    }
    const section = document.getElementById('session-comparison-section');
    const content = document.getElementById('session-comparison-content');
    if (!section || !content) return;

    const run = ++compareRun;
    const pupilId = currentResultsPupilId;
    const stale = () => run !== compareRun || pupilId !== currentResultsPupilId;

    section.style.display = 'block';
    content.innerHTML = '<div class="vr-loading" role="status" aria-label="Fetching comparison"><span></span><span></span><span></span></div>';
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    section.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });

    try {
      const snap = await db.collection('results').where('pupilId', '==', pupilId).get();
      if (stale()) return;
      const rows = snap.docs.map(d => {
        const r = d.data();
        return {
          session: r.session || 'Unknown',
          term: r.term || 'Unknown',
          subject: r.subject || 'Unknown',
          total: (r.caScore || 0) + (r.examScore || 0)
        };
      }).filter(r => TERMS.includes(r.term));

      const sessions = summarise(rows);
      if (sessions.length < 2) {
        content.innerHTML = AdminUI.emptyState({
          art: 'chart',
          title: 'Nothing to compare yet',
          desc: sessions.length
            ? `This pupil only has results in <strong>${esc(sessions[0].name)}</strong>. A comparison needs at least two sessions.`
            : 'This pupil has no results in any session.',
          compact: true
        });
        return;
      }
      renderSessionComparison(sessions, content);
    } catch (error) {
      console.error('Error loading session comparison:', error);
      if (stale()) return;
      content.innerHTML = `
        <div class="vr-panel vr-error">
          <p><strong>Could not load the comparison.</strong> ${esc(error.message)}</p>
          <button type="button" class="btn btn-secondary" data-on-click="loadSessionComparison">Try again</button>
        </div>`;
    }
  }

  function toggleSessionComparison() {
    const section = document.getElementById('session-comparison-section');
    if (section) section.style.display = 'none';
  }

  Object.assign(window, { renderResultsDisplay, loadSessionComparison, toggleSessionComparison, setResultsActions: setActions });
})();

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
    return 'Fail';
}

function clearResultsFilter() {
  vrCancel(0);
  document.getElementById('filter-session').value = '';
  document.getElementById('filter-class').innerHTML = '<option value="">-- Select Class --</option>';
  document.getElementById('filter-class').disabled = true;
  document.getElementById('filter-pupil').innerHTML = '<option value="">-- Select Pupil --</option>';
  document.getElementById('filter-pupil').disabled = true;
  document.getElementById('view-results-btn').disabled = true;
  
  document.getElementById('pupil-info-card').style.display = 'none';
  document.getElementById('results-display-container').innerHTML = AdminUI.emptyState({ art: 'chart', title: 'Select filters to view results', desc: 'Choose a session, class and pupil from the filters above.' });
  
  currentResultsPupilId = null;
  currentResultsSession = null;
  currentResultsData = null;
  
  document.getElementById('session-comparison-section').style.display = 'none';
  const bt = document.getElementById('bulk-print-term'); if (bt) bt.value = '';
  updateBulkPrintControls();
}

/* ── Bulk print: all report cards of the class chosen in View Results ───────── */
function updateBulkPrintControls() {
  const btn = document.getElementById('bulk-print-btn');
  if (!btn) return;
  const cls  = (document.getElementById('filter-class')  || {}).value;
  const term = (document.getElementById('bulk-print-term') || {}).value;
  btn.disabled = !(cls && term && currentResultsSession);
}

async function openBulkPrint() {
  const cls  = document.getElementById('filter-class').value;
  const term = document.getElementById('bulk-print-term').value;
  if (!cls || !term || !currentResultsSession) {
    window.showToast?.('Choose a session, a class and a term first.', 'warning');
    return;
  }
  window.open(
    'print-class.html?classId=' + encodeURIComponent(cls) +
    '&session=' + encodeURIComponent(currentResultsSession) +
    '&term=' + encodeURIComponent(term),
    '_blank'
  );
}

['filter-session', 'filter-class', 'bulk-print-term'].forEach(function (id) {
  document.addEventListener('change', function (e) {
    if (e.target && e.target.id === id) updateBulkPrintControls();
  });
});

async function exportPupilResults() {
  if (!currentResultsPupilId || !currentResultsSession || !currentResultsData) {
    window.showToast?.('No results to export', 'warning');
    return;
  }
  
  try {
    // Get pupil data
    const pupilDoc = await db.collection('pupils').doc(currentResultsPupilId).get();
    const pupilData = pupilDoc.data();
    
    // Create CSV content
    let csv = 'Session,Term,Subject,CA Score,Exam Score,Total,Grade\n';
    
    currentResultsData.forEach(result => {
      const grade = getGrade(result.total);
      csv += `${currentResultsSession},${result.term},${result.subject},${result.caScore},${result.examScore},${result.total},${grade}\n`;
    });
    
    // Download CSV
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pupilData.name}_${currentResultsSession}_Results.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
    
    window.showToast?.('Results exported successfully', 'success');
    
  } catch (error) {
    console.error('Error exporting results:', error);
    window.showToast?.('Failed to export results', 'danger');
  }
}

// Make functions globally available
window.loadViewResultsSection = loadViewResultsSection;
window.loadPupilResults = loadPupilResults;
window.clearResultsFilter = clearResultsFilter;
window.exportPupilResults = exportPupilResults;

/* ========================================
   SESSION COMPARISON & PROGRESS TRACKING
======================================== */

// Make functions globally available
window.loadPromotionRequests = loadPromotionRequests;
window.loadPromotionPeriodStatus = loadPromotionPeriodStatus;
window.populateSessionFilter = populateSessionFilter;

console.log('✓ Missing section loaders restored');

/* ========================================
   FINANCIAL MANAGEMENT SECTION LOADERS
======================================== */

/** Fills a <select> with the classes, keeping the one already chosen. */
function fillClassSelect(select, snapshot, extra = []) {
  const chosen = select.value;
  select.innerHTML = '';
  select.add(new Option('-- Select Class --', ''));
  snapshot.forEach(doc => {
    const opt = new Option(doc.data().name, doc.id);
    opt.dataset.className = doc.data().name;
    select.add(opt);
  });
  extra.forEach(([value, label]) => select.add(new Option(label, value)));
  select.value = [...select.options].some(o => o.value === chosen) ? chosen : '';
}

/**
 * Load Fee Management Section
 */
async function loadFeeManagementSection() {
  try {
    const feeSection = document.getElementById('fee-management');
    if (feeSection) feeSection.style.display = 'block';

    // Classes, fees and settings are asked for together, and each is read only once.
    const classes = db.collection('classes').orderBy('name').get();
    const settings = window.getCurrentSettings().then(current => {
      const sessionDisplay = document.getElementById('fee-session-display');
      const termDisplay = document.getElementById('fee-term-display');
      if (sessionDisplay) sessionDisplay.textContent = current.session;
      if (termDisplay) termDisplay.textContent = current.term;
      return current;
    });

    Promise.all([classes, settings])
      .then(([list, current]) => window.feePrint?.setup(list, current.term))
      .catch(() => {});          // the list below reports its own errors

    await Promise.all([
      window.feeItems?.load(),
      populateFeeClassSelector(classes),
      loadFeeStructures({ classes, settings })
    ]);

  } catch (error) {
    console.error('❌ Error loading fee management:', error);
    window.showToast?.('Failed to load fee management section', 'danger');
  }
}

/**
 * Populate class selector for fee configuration
 */
async function populateFeeClassSelector(classes) {
  const select = document.getElementById('fee-config-class');
  if (!select) return;

  try {
    fillClassSelect(select, await (classes || db.collection('classes').orderBy('name').get()));
  } catch (error) {
    console.error('Error populating class selector:', error);
    window.showToast?.('Failed to load classes', 'danger');
  }
}

/* Fees are kept per class AND per term, with no session: a term's fee is reused every
   year until it is changed. A record saved before this has one total for all terms. */
const FEE_TERMS = ['First Term', 'Second Term', 'Third Term'];
const FEE_FIELDS = [
  ['tuition', 'fee-tuition'], ['exam_fee', 'fee-exam'], ['uniform', 'fee-uniform'],
  ['books', 'fee-books'], ['pta', 'fee-pta'], ['other', 'fee-other']
];
const feeNaira = n => `₦${Number(n || 0).toLocaleString()}`;

/** { 'First Term': {fees, total}, ... } holding only the terms that have a fee. */
function feeTermsOf(data) {
  const out = {};
  FEE_TERMS.forEach(term => {
    const total = window.finance.feeForTerm(data, term);
    if (total === null) return;
    const source = data.terms ? data.terms[term] : data;
    out[term] = { fees: source.fees || {}, total };
  });
  return out;
}

const sameFee = (a, b) => !!a && !!b && a.total === b.total &&
  Object.keys({ ...a.fees, ...b.fees }).every(key => Number(a.fees[key] || 0) === Number(b.fees[key] || 0));

/** Names of the classes that have no fee for this term, from records already read. */
function unpricedClasses(classes, fees, term) {
  const byClass = {};
  fees.forEach(d => { byClass[d.id] = d.data(); });
  return classes.docs
    .filter(c => window.finance.feeForTerm(byClass[`fee_${c.id}`], term) === null)
    .map(c => c.data().name || c.id)
    .sort();
}

/** Names of classes that have no fee for this term. */
async function classesMissingFee(term) {
  const [classes, fees] = await Promise.all([
    window.finance._fromServer(db.collection('classes')), window.finance._fromServer(db.collection('fee_structures'))
  ]);
  return unpricedClasses(classes, fees, term);
}
window.classesMissingFee = classesMissingFee;

function missingFeeText(names, term) {
  const list = names.length > 6 ? `${names.slice(0, 6).join(', ')} and ${names.length - 6} more` : names.join(', ');
  return `No ${term} fee is set for: ${list}.`;
}

function renderFeeMissingNotice(classes, fees, term) {
  const box = document.getElementById('fee-missing-notice');
  if (!box) return;
  const names = unpricedClasses(classes, fees, term);
  box.textContent = names.length
    ? `${missingFeeText(names, term)} Pupils in these classes cannot pay this term's fee until it is set. Old debts are still counted.`
    : '';
  box.hidden = !names.length;
}

/* A card shows this many items per term until "Show all" is pressed. */
const FEE_LINES_SHOWN = 6;

function feeTermBlock(data, term, entry, currentTerm) {
  const lines = entry ? window.feeItems.lines(entry.fees).map((line, i) => `
      <div class="fee-line${i >= FEE_LINES_SHOWN ? ' fee-line--more' : ''}">
        <span>${AdminUI.esc(line.name)}</span>
        <strong>${feeNaira(line.amount)}</strong>
      </div>`).join('') : '';
  return `
    <section class="fee-term${entry ? '' : ' fee-term--empty'}${term === currentTerm ? ' fee-term--current' : ''}">
      <header class="fee-term-head">
        <h4>${term}${term === currentTerm ? ' <span class="fee-term-tag">Now</span>' : ''}</h4>
        <button class="btn btn-small btn-secondary" data-on-click="editFeeStructure" data-args="${actArgs(data.id, term)}"
                aria-label="${entry ? 'Edit' : 'Set'} ${term} fee for ${AdminUI.esc(data.className)}">${entry ? 'Edit' : 'Set fee'}</button>
      </header>
      ${entry
        ? `<div class="fee-term-lines">${lines}</div>
           <div class="fee-total"><span>Total</span><strong>${feeNaira(entry.total)}</strong></div>`
        : '<p class="fee-term-none">Not set</p>'}
    </section>`;
}

/**
 *  Load Fee Structures (one card per class, three terms each)
 */
let feeListRequest = 0;
async function loadFeeStructures(preloaded = {}) {
  const container = document.getElementById('fee-structures-list');
  if (!container) return;
  const request = ++feeListRequest;

  // On a return visit the cards already on screen stay while fresh figures are fetched.
  // Every button on them reads the fee again before changing anything.
  const refreshing = !!container.querySelector('.fee-structure-card');
  if (refreshing) {
    container.setAttribute('aria-busy', 'true');
  } else {
    container.innerHTML = '<div class="loading-container"><div class="spinner"></div><p>Loading fee structures…</p></div>';
  }

  try {
    const classes = preloaded.classes || db.collection('classes').get();
    classes.catch(() => {});          // only the notice needs it, and it is awaited below
    const [snapshot, settings] = await Promise.all([
      // Offline, this fails instead of answering "no fees yet" from an empty cache.
      window.finance._fromServer(db.collection('fee_structures')), preloaded.settings || window.getCurrentSettings(),
      window.feeItems.ready() || window.feeItems.load()
    ]);
    if (request !== feeListRequest) return;   // a newer load has taken over

    classes.then(list => {
      if (request === feeListRequest) renderFeeMissingNotice(list, snapshot, settings.term);
    }).catch(e => console.warn('Could not check for missing fees:', e.message));
    container.removeAttribute('aria-busy');

    if (snapshot.empty) {
      AdminUI.clearPagination(container);
      AdminUI.showEmpty(container, {
        art: 'coins',
        title: 'No fee structures yet',
        desc: 'Set the fees for each class using the form above. They will be listed here once saved.'
      });
      return;
    }

    // Only fee_<classId> is used to work out money, so only those records are shown.
    const inUse = snapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .filter(fee => fee.id === `fee_${fee.classId}`);
    if (!inUse.length) {
      AdminUI.clearPagination(container);
      AdminUI.showEmpty(container, {
        art: 'coins',
        title: 'No fee structures yet',
        desc: 'Set the fees for each class using the form above. They will be listed here once saved.'
      });
      return;
    }

    AdminUI.paginate({
      target: container,
      items: inUse,
      pageSize: 6,
      label: 'classes',
      keepPage: refreshing,
      render: (data) => {
        const terms = feeTermsOf(data);
        const most = Math.max(0, ...Object.values(terms).map(t => window.feeItems.lines(t.fees).length));

        const card = document.createElement('div');
        card.className = 'fee-structure-card';
        card.innerHTML = `
          <div class="fee-card-head">
            <div>
              <h3>${AdminUI.esc(data.className)}</h3>
              <p>Each term's fee repeats every session until you change it</p>
            </div>
            <div class="fee-card-actions">
              <button class="btn btn-small btn-danger" data-on-click="deleteFeeStructure" data-args="${actArgs(data.id, data.className)}">Delete</button>
            </div>
          </div>

          <div class="fee-terms">
            ${FEE_TERMS.map(term => feeTermBlock(data, term, terms[term], settings.term)).join('')}
          </div>
          ${most > FEE_LINES_SHOWN ? `<button type="button" class="fee-text-btn fee-show-all" aria-expanded="false" data-bl-skip="true" data-label="Show all ${most} items">Show all ${most} items</button>` : ''}
        `;
        return card;
      }
    });

  } catch (error) {
    if (request !== feeListRequest) return;
    console.error('❌ Error loading fee structures:', error);
    container.removeAttribute('aria-busy');
    AdminUI.clearPagination(container);
    AdminUI.showError(container, {
      title: 'Could not load fee structures',
      action: { label: 'Try again', act: 'loadFeeStructures', secondary: true }
    });
  }
}

window.loadFeeStructures = loadFeeStructures;

/**
 * Record Payment: while no pupil is open, show a prompt instead of blank space.
 * Reads the page itself, so it is always right whichever step the admin is on.
 */
function refreshPaymentPlaceholder() {
  const form = document.getElementById('payment-form-container');
  if (!form) return;

  let placeholder = document.getElementById('payment-placeholder');
  if (!placeholder) {
    placeholder = document.createElement('div');
    placeholder.id = 'payment-placeholder';
    placeholder.style.marginBottom = 'var(--space-lg)';
    form.parentNode.insertBefore(placeholder, form);
  }

  if (form.style.display !== 'none') {
    placeholder.style.display = 'none';
    placeholder.innerHTML = '';
    return;
  }

  const classId = document.getElementById('payment-class-filter')?.value;
  const pupilSelect = document.getElementById('payment-pupil-select');

  let state;
  if (!classId) {
    state = {
      art: 'receipt',
      title: 'Choose a class to begin',
      desc: 'Pick a class, then a pupil, to see what they owe, record a payment and print receipts.'
    };
  } else if (pupilSelect && pupilSelect.dataset.empty === '1') {
    state = {
      art: 'people',
      title: classId === FORMER_PUPILS ? 'No former pupil owes anything' : 'No pupils in this class',
      desc: classId === FORMER_PUPILS ? 'Graduates with unpaid fees will be listed here.' : 'Add pupils to this class in the Pupils section and they can be selected here.'
    };
  } else {
    state = {
      art: 'receipt',
      title: 'Now choose a pupil',
      desc: 'Select a pupil above to see their balance, record a payment and view their payment history.'
    };
  }

  placeholder.innerHTML = AdminUI.emptyState(state);
  placeholder.style.display = 'block';
}
window.refreshPaymentPlaceholder = refreshPaymentPlaceholder;

/**
 * Load payment recording section
 */
async function loadPaymentRecordingSection() {
  try {
    refreshPaymentPlaceholder();

    const settings = window.getCurrentSettings().then(current => {
      const sessionDisplay = document.getElementById('payment-session-display');
      const termDisplay = document.getElementById('payment-term-display');
      if (sessionDisplay) sessionDisplay.textContent = current.session;
      if (termDisplay) termDisplay.textContent = current.term;
    });

    await Promise.all([populatePaymentClassFilter(), settings]);

    // Coming back with a pupil still open: their figures are read again, never left as they were.
    const open = document.getElementById('payment-form-container')?.style.display !== 'none';
    if (open) await loadPupilPaymentStatus();

  } catch (error) {
    console.error('Error loading payment section:', error);
    window.showToast?.('Failed to load payment section', 'danger');
  }
}

/**
 * Populate class filter for payment recording
 */
async function populatePaymentClassFilter() {
  const select = document.getElementById('payment-class-filter');
  if (!select) return;

  try {
    const snapshot = await db.collection('classes').orderBy('name').get();
    // Graduates and other former pupils have no class, but may still owe fees.
    fillClassSelect(select, snapshot, [[FORMER_PUPILS, 'Former pupils who still owe']]);
  } catch (error) {
    console.error('Error populating class filter:', error);
    window.showToast?.('Failed to load classes', 'danger');
  }
}

const FORMER_PUPILS = '__former__';

// Each new choice gets a number. A slower answer to an earlier choice is thrown away, so one
// pupil's money can never appear under another pupil's name.
let pupilListRequest = 0;
let paymentStatusRequest = 0;
let paymentHistoryRequest = 0;

/** Removes whatever is on screen for the pupil opened before. */
function clearOpenPupil() {
  paymentStatusRequest++;
  paymentHistoryRequest++;
  const inputs = document.getElementById('payment-input-section');
  if (inputs) inputs.style.display = 'none';
  const status = document.getElementById('payment-status-display');
  if (status) status.innerHTML = '';
  const history = document.getElementById('payment-history-list');
  if (history) {
    AdminUI.clearPagination(history);
    history.innerHTML = '';
  }
}

/** Fills the pupil list with graduates / former pupils who have an unpaid balance. */
async function loadFormerPupilsForPayment(pupilSelect, request) {
  pupilSelect.innerHTML = '<option value="">Checking balances…</option>';
  try {
    const settings = await window.getCurrentSettings();
    const { owing, failed } = await window.finance.calculateFormer(settings.session, settings.term);
    if (request !== pupilListRequest) return;
    owing.sort((a, b) => String(a.pupilName).localeCompare(String(b.pupilName)));

    pupilSelect.innerHTML = '';
    pupilSelect.add(new Option(owing.length ? '-- Select Pupil --' : 'No former pupil owes anything', ''));
    pupilSelect.dataset.empty = owing.length ? '' : '1';
    owing.forEach(r => {
      const opt = new Option(`${r.pupilName} (owes ₦${r.balance.toLocaleString()})`, r.pupilId);
      opt.dataset.pupilName = r.pupilName;
      opt.dataset.className = r.className;
      pupilSelect.add(opt);
    });
    if (failed) window.showToast?.(`${failed} former pupil(s) could not be checked. Please try again.`, 'warning', 8000);
    refreshPaymentPlaceholder();
  } catch (error) {
    if (request !== pupilListRequest) return;
    console.error('Error loading former pupils:', error);
    pupilSelect.innerHTML = '<option value="">-- Select Pupil --</option>';
    window.showToast?.('Failed to load former pupils', 'danger');
  }
}

/**
 * Load pupils for payment recording
 */
async function loadPupilsForPayment() {
  const classId = document.getElementById('payment-class-filter')?.value;
  const pupilSelect = document.getElementById('payment-pupil-select');

  if (!pupilSelect) return;
  const request = ++pupilListRequest;

  pupilSelect.innerHTML = '<option value="">-- Select Pupil --</option>';
  pupilSelect.dataset.empty = '';

  // The pupil list was just reset, so close any pupil that was open
  clearOpenPupil();
  document.getElementById('payment-form-container').style.display = 'none';
  refreshPaymentPlaceholder();

  if (!classId) {
    return;
  }

  if (classId === FORMER_PUPILS) {
    await loadFormerPupilsForPayment(pupilSelect, request);
    return;
  }

  try {
    pupilSelect.innerHTML = '<option value="">Loading pupils…</option>';
    const snapshot = await db.collection('pupils')
      .where('class.id', '==', classId)
      .orderBy('name')
      .get();
    if (request !== pupilListRequest) return;

    pupilSelect.innerHTML = '<option value="">-- Select Pupil --</option>';

    if (snapshot.empty) {
      pupilSelect.innerHTML = '<option value="">No pupils in this class</option>';
      pupilSelect.dataset.empty = '1';
      refreshPaymentPlaceholder();
      return;
    }

    snapshot.forEach(doc => {
      const data = doc.data();
      if (data.status === 'alumni' || data.isActive === false) return;
      const opt = document.createElement('option');
      opt.value = doc.id;
      opt.textContent = data.name;
      opt.dataset.pupilName = data.name;
      opt.dataset.className = data.class?.name || 'Unknown';
      pupilSelect.appendChild(opt);
    });

  } catch (error) {
    if (request !== pupilListRequest) return;
    console.error('Error loading pupils:', error);
    pupilSelect.innerHTML = '<option value="">-- Select Pupil --</option>';
    window.showToast?.('Failed to load pupils', 'danger');
  }
}

/* ── Record Payment: the pupil's account for the term ─────────────────────── */
const naira = n => `₦${Number(n || 0).toLocaleString()}`;

function payNote(icon, title, text, tone = '') {
  return `<div class="pay-note ${tone}" role="status"><i data-lucide="${icon}" aria-hidden="true"></i><p><strong>${title}</strong> ${text}</p></div>`;
}

/* One statement instead of separate banners and boxes: what is owed, then how it adds up. */
function paymentStatementHTML({ pupilName, className, session, term, statusBadge, result }) {
  const { baseFee, amountDue, arrears, creditIn, totalPaid, totalDue, balance } = result;
  const departed = result.departed === true;
  const feeMissing = result.feeMissing === true;
  const notBilled = !departed && result.enrolled === false;           // left, or not yet joined
  const percent = totalDue > 0 ? Math.min(100, Math.round((totalPaid / totalDue) * 100)) : 0;
  const extra = result.credit || 0;                                   // paid above what was owed
  const nothingBilled = totalDue === 0 && totalPaid === 0 && !feeMissing;
  const line = (label, value, note = '', cls = '') => `
    <div class="pay-line ${cls}">
      <dt>${label}${note ? `<small>${note}</small>` : ''}</dt>
      <dd>${value}</dd>
    </div>`;

  const lines = [];
  if (arrears > 0) {
    lines.push(line('Arrears from earlier terms', naira(arrears),
      totalPaid >= arrears ? 'Cleared by the payments below' : 'Payments clear this first', totalPaid >= arrears ? '' : 'is-due'));
  }
  if (!(departed && amountDue === 0)) {
    let note = '';
    if (notBilled) {
      note = 'Not a pupil of the school this term';
    } else if (!departed && !feeMissing && baseFee !== amountDue) {
      note = amountDue === 0 ? `Free education: ${naira(baseFee)} waived`
        : amountDue < baseFee ? `Discount of ${naira(baseFee - amountDue)} off ${naira(baseFee)}`
        : `Surcharge of ${naira(amountDue - baseFee)} on ${naira(baseFee)}`;
    }
    lines.push(line(departed ? 'Fee in this balance' : `${term} fee`, notBilled ? 'Not billed' : feeMissing ? 'Not set' : naira(amountDue), note));
  }
  if (creditIn > 0) lines.push(line('Credit from earlier terms', `−${naira(creditIn)}`));
  lines.push(line('Total due', naira(totalDue), '', 'is-total'));
  lines.push(line('Paid', totalPaid > 0 ? `−${naira(totalPaid)}` : naira(0), '', totalPaid > 0 ? 'is-paid' : ''));

  if (extra > 0) lines.push(line('Paid over the amount due', naira(extra), departed ? 'To be refunded' : 'Comes off the next term', 'is-total-after'));

  const headline = balance > 0 ? 'Balance to pay'
    : departed ? 'Nothing owed' : feeMissing ? 'Term fee not set' : nothingBilled ? 'Nothing to pay' : 'Paid in full';

  return `
    <article class="pay-card ${balance > 0 ? 'is-owing' : 'is-clear'}" aria-label="Fee statement">
      <header class="pay-head">
        <div>
          <h3>${AdminUI.esc(pupilName)}</h3>
          <p>${AdminUI.esc(className)}, ${session}, ${term}</p>
        </div>
        ${statusBadge}
      </header>
      <div class="pay-notes"></div>
      <div class="pay-body">
        <div class="pay-balance">
          <p class="pay-label">${headline}</p>
          <p class="pay-figure">${naira(balance)}</p>
          ${totalDue > 0 ? `
          <div class="pay-meter" role="progressbar" aria-label="Share of total due paid" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><span style="width:${percent}%"></span></div>
          <p class="pay-meter-note">${extra > 0 ? `${naira(totalPaid)} paid against ${naira(totalDue)} due` : totalPaid > 0 ? `${naira(totalPaid)} paid, ${percent}% of ${naira(totalDue)}` : `No payments yet against ${naira(totalDue)}`}</p>` : ''}
        </div>
        <dl class="pay-lines">${lines.join('')}</dl>
      </div>
    </article>`;
}

/**
 * Load Pupil Payment Status with safer auto-creation
 */
async function loadPupilPaymentStatus() {
  const pupilSelect = document.getElementById('payment-pupil-select');
  const pupilId = pupilSelect?.value;

  // Hide the last pupil's form and figures at once, so nothing can be recorded against them
  // while the new ones are on the way.
  clearOpenPupil();
  const request = paymentStatusRequest;

  if (!pupilId) {
    document.getElementById('payment-form-container').style.display = 'none';
    refreshPaymentPlaceholder();
    return;
  }

  const pupilName = pupilSelect.selectedOptions[0]?.dataset.pupilName;
  const className = pupilSelect.selectedOptions[0]?.dataset.className;

  const formContainer = document.getElementById('payment-form-container');
  const statusContainer = document.getElementById('payment-status-display');

  formContainer.style.display = 'block';
  refreshPaymentPlaceholder();
  statusContainer.innerHTML = '<div style="text-align:center; padding:var(--space-md);"><div class="spinner"></div></div>';

  try {
    const settings = await window.getCurrentSettings();
    const session = settings.session;
    const term = settings.term;

    // The history does not depend on the calculation, so both are fetched at the same time.
    const history = loadPaymentHistory(pupilId, session, term);

    // One live calculation, shared with the pupil portal (js/finance.js).
    // Nothing is created or saved here, so what you see is always current.
    const { pupil: pupilData, result } = await window.finance.calculatePupil(pupilId, session, term);
    if (request !== paymentStatusRequest) return;

    if (result.reason) {
      statusContainer.innerHTML = `
        <article class="pay-card" aria-label="Fee statement">
          <header class="pay-head">
            <div>
              <h3>${AdminUI.esc(pupilName)}</h3>
              <p>${AdminUI.esc(className)}, ${session}, ${term}</p>
            </div>
          </header>
          <div class="pay-note is-warn" role="status">
            <i data-lucide="triangle-alert" aria-hidden="true"></i>
            <p><strong>${AdminUI.esc(result.reason)}.</strong> No payment can be recorded here. Admitted ${AdminUI.esc(pupilData.admissionTerm || 'First Term')}; leaves ${AdminUI.esc(pupilData.exitTerm || 'Third Term')}.</p>
          </div>
        </article>`;
      window.lucide?.createIcons();
      document.getElementById('payment-input-section').style.display = 'none';
      await history;
      return;
    }

    const baseFee   = result.baseFee;
    const amountDue = result.amountDue;
    const arrears   = result.arrears;
    const totalPaid = result.totalPaid;
    const balance   = result.balance;

    // Render status (existing code continues...)
    const totalDue = result.totalDue;
    
    const feeMissing = result.feeMissing === true;
    const departed = result.departed === true;
    const canPay = balance > 0 && !result.noClass;   // the server refuses a payment when nothing is owed
    const creditHTML = [
      result.creditIn > 0 ? `₦${result.creditIn.toLocaleString()} paid earlier over the fee has been taken off this term.` : '',
      result.credit > 0 && departed ? `This former pupil has no next term, so refund the ₦${result.credit.toLocaleString()} paid over outside the portal.` : ''
    ].filter(Boolean).map(t => payNote('wallet', 'Credit', t)).join('');
    const noClassHTML = result.noClass ? payNote('triangle-alert', 'No class assigned.',
      'Assign this pupil to a class under Pupils before recording a payment.', 'is-warn') : '';
    const departedHTML = departed ? payNote('user-x', 'Former pupil',
      `Last billed: ${AdminUI.esc(result.lastBilled.term)}, ${AdminUI.esc(result.lastBilled.session)}. No new fees are added; only this debt can be paid.`) : '';
    const feeMissingHTML = feeMissing ? payNote('triangle-alert', `No ${term} fee is set for ${AdminUI.esc(className)}.`,
      canPay ? 'Only amounts owed from earlier terms can be paid until you set it in Fee Management.' : 'Set it in Fee Management before recording a payment.', 'is-warn') : '';

    let statusBadge = '';
    if (feeMissing && balance <= 0) {
      statusBadge = '<span class="status-badge">Fee not set</span>';
    } else if (balance <= 0 && result.totalDue === 0 && totalPaid === 0) {
      statusBadge = '<span class="status-badge fee-paid">No fee due</span>';
    } else if (balance <= 0) {
      statusBadge = '<span class="status-badge fee-paid">Paid in Full</span>';
    } else if (totalPaid > 0) {
      statusBadge = '<span class="status-badge fee-partial">Partial Payment</span>';
    } else if (arrears > 0) {
      statusBadge = '<span class="status-badge fee-arrears">Owing (with Arrears)</span>';
    } else {
      statusBadge = '<span class="status-badge fee-owing">Owing</span>';
    }

    statusContainer.innerHTML = paymentStatementHTML({
      pupilName, className, session, term, statusBadge, result
    });
    statusContainer.querySelector('.pay-notes').innerHTML = noClassHTML + departedHTML + creditHTML + feeMissingHTML;

    if (typeof lucide !== 'undefined') lucide.createIcons();

    // Update payment input
    document.getElementById('payment-input-section').style.display = canPay ? 'block' : 'none';
    
    const amountInput = document.getElementById('payment-amount');
    if (amountInput) {
      amountInput.max = balance;
      amountInput.value = '';
      amountInput.placeholder = `Enter amount (max: ₦${balance.toLocaleString()})`;
    }

    await history;

  } catch (error) {
    if (request !== paymentStatusRequest) return;
    console.error('❌ Error loading payment status:', error);
    statusContainer.innerHTML = `
      <div style="padding:var(--space-lg); text-align:center; color:var(--color-danger);">
        <p style="font-weight:600;">Error Loading Payment Status</p>
        <p style="font-size:var(--text-sm);">${error.message}</p>
        <button class="btn btn-secondary" data-on-click="loadPupilPaymentStatus" style="margin-top:var(--space-md);">
          Retry
        </button>
      </div>
    `;
  }
}

window.loadPupilPaymentStatus = loadPupilPaymentStatus;

console.log('✅ Admin payment status fix loaded - now matches pupil portal logic');

/**
 * Load complete payment history with proper query
 */
async function loadPaymentHistory(pupilId, session, term) {
  const container = document.getElementById('payment-history-list');
  if (!container) {
    console.error('payment-history-list container not found');
    return;
  }

  const request = ++paymentHistoryRequest;
  AdminUI.clearPagination(container);
  container.innerHTML = '<div style="text-align:center; padding:var(--space-md);"><div class="spinner"></div></div>';

  try {
    // Query by pupilId and session only (term is already in document ID)
    const [snapshot, cancelled] = await Promise.all([
      db.collection('payment_transactions')
        .where('pupilId', '==', pupilId)
        .where('session', '==', session)
        .orderBy('paymentDate', 'desc')
        .get(),
      window.finance.cancelledReceipts({ pupilId, session })
    ]);
    if (request !== paymentHistoryRequest) return;

    if (snapshot.empty) {
      AdminUI.showEmpty(container, {
        art: 'receipt',
        title: 'No payments yet',
        desc: `Nothing has been recorded for this pupil in the ${AdminUI.esc(session)} session. Each payment you record will appear here with a printable receipt.`
      });
      return;
    }

    const transactions = [];
    snapshot.forEach(doc => {
      const data = doc.data();
      transactions.push({
        id: doc.id,
        receiptNo: data.receiptNo || 'N/A',
        amountPaid: data.amountPaid || 0,
        arrearsPayment: data.arrearsPayment || 0,
        currentTermPayment: data.currentTermPayment || 0,
        paymentDate: data.paymentDate || null,
        paymentMethod: data.paymentMethod || 'Cash',
        term: data.term || 'N/A',
        session: data.session || 'N/A',
        reversed: !!data.reversed || cancelled.has(data.receiptNo),
        reversalReason: cancelled.get(data.receiptNo)?.reason || data.reversalReason || '',
        balanceAfter: data.balanceAfter,
        recordedBy: data.recordedBy || 'Unknown'
      });
    });

    AdminUI.paginate({
      target: container,
      items: transactions,
      pageSize: 6,
      label: 'payments',
      render: (txn) => {
        const date = txn.paymentDate
          ? txn.paymentDate.toDate().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
          : 'Date not recorded';
        const methods = { cash: 'Cash', bank: 'Bank transfer', pos: 'POS / card', online: 'Online', cheque: 'Cheque' };
        const method = methods[txn.paymentMethod] || txn.paymentMethod;
        const after = typeof txn.balanceAfter === 'number' && !txn.reversed ? Math.max(0, txn.balanceAfter) : null;

        return `
          <article class="pay-txn ${txn.reversed ? 'is-void' : ''}">
            <div class="pay-txn-top">
              <p class="pay-txn-amount">${txn.reversed ? `<s>${naira(txn.amountPaid)}</s> <span class="pay-void">Cancelled</span>` : naira(txn.amountPaid)}</p>
              <p class="pay-txn-date">${date}</p>
            </div>
            <dl class="pay-txn-meta">
              <div><dt>Receipt</dt><dd>${AdminUI.esc(txn.receiptNo)}</dd></div>
              <div><dt>Method</dt><dd>${AdminUI.esc(method)}</dd></div>
              <div><dt>Term</dt><dd>${AdminUI.esc(txn.term)}</dd></div>
              ${after !== null ? `<div><dt>Balance after</dt><dd>${after === 0 ? 'Fully paid' : naira(after)}</dd></div>` : ''}
            </dl>
            ${txn.reversed && txn.reversalReason ? `<p class="pay-txn-reason">Reason: ${AdminUI.esc(txn.reversalReason)}</p>` : ''}
            <div class="pay-txn-actions">
              <button class="btn-small btn-secondary" data-on-click="printReceipt" data-args="${actArgs(txn.receiptNo)}"><i data-lucide="printer" aria-hidden="true"></i>Print Receipt</button>
              ${txn.reversed ? '' : `<button class="btn-small pay-cancel" data-on-click="cancelPayment" data-args="${actArgs(txn.receiptNo, "$this")}">Cancel Payment</button>`}
            </div>
          </article>`;
      },
      afterRender: () => window.lucide?.createIcons()
    });

    console.log(`✓ Loaded ${transactions.length} payment transactions for ${session}`);

  } catch (error) {
    if (request !== paymentHistoryRequest) return;
    console.error('❌ Error loading payment history:', error);
    AdminUI.showError(container, {
      title: 'Could not load payment history',
      action: {
        label: 'Try again', secondary: true,
        act: 'loadPaymentHistory', args: [pupilId, session, term]
      }
    });
  }
}

// Make function globally available
window.loadPaymentHistory = loadPaymentHistory;

/* ── Record Payment: find one receipt by its number ───────────────────────── */
// Typed and scanned numbers take the same path: the school server looks the receipt up and
// decides its status. The browser only displays the answer.
let receiptSearchRequest = 0;
let receiptSearchShown = '';

function readReceiptNumber(text) {
  let value = String(text || '').toUpperCase()
    .replace(/^\s*(RECEIPT\s*)?((NO|NUMBER)\b\.?|#)?\s*:?/, '')
    .replace(/[\s#*]/g, '');                      // spaces from copying, * from some scanners
  if (/^\d{8}/.test(value)) value = 'RCT' + value; // typed without the RCT at the front
  return /^[A-Z0-9-]{8,60}$/.test(value) ? value : '';
}

const receiptEl = id => document.getElementById(id);
const stillMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let receiptPress = null;                           // where the Find button was last pressed

/* The result grows out of whatever asked for it, and folds back into it when dismissed. */
function receiptMotion(card, from, leaving) {
  if (!card?.animate || !from) return null;
  const box = card.getBoundingClientRect();
  const x = Math.round(Math.max(0, Math.min(box.width, from.x - box.left)));
  const y = Math.round(from.y - box.top);
  const reach = Math.ceil(Math.hypot(Math.max(x, box.width - x), Math.abs(y) + box.height));
  const frames = stillMotion()
    ? [{ opacity: 0 }, { opacity: 1 }]
    : [{ opacity: 0, transformOrigin: `${x}px ${y}px`, transform: 'scale(.92)', clipPath: `circle(${Math.abs(y)}px at ${x}px ${y}px)` },
       { opacity: 1, transformOrigin: `${x}px ${y}px`, transform: 'scale(1)', clipPath: `circle(${reach}px at ${x}px ${y}px)` }];
  return card.animate(leaving ? frames.reverse() : frames, {
    duration: stillMotion() ? 120 : leaving ? 220 : 380,
    easing: 'cubic-bezier(.2,.8,.2,1)',
    fill: leaving ? 'forwards' : 'none'
  });
}

function centreOf(element) {
  const r = element.getBoundingClientRect();
  return { x: r.left + Math.min(r.width / 2, 90), y: r.top + r.height / 2 };
}

function setReceiptBusy(busy) {
  const button = receiptEl('receipt-search-btn');
  const box = receiptEl('receipt-search-result');
  if (button) {
    button.disabled = busy;
    button.classList.toggle('is-busy', busy);
    button.setAttribute('aria-busy', busy);
  }
  box?.classList.toggle('is-stale', busy);        // an older result is dimmed while the new one loads
  if (box) box.inert = busy;
}

function showReceiptResult(html, from) {
  const box = receiptEl('receipt-search-result');
  box.innerHTML = html;
  window.lucide?.createIcons();
  const card = box.firstElementChild;
  receiptMotion(card, from);
  // On a phone the card can land below the fold, especially with the keyboard up.
  if (from && window.matchMedia('(pointer: coarse)').matches) {
    receiptEl('receipt-search-input').blur();
    setTimeout(() => card.isConnected && card.scrollIntoView({ block: 'nearest', behavior: stillMotion() ? 'auto' : 'smooth' }), 400);
  }
}

const receiptNote = (text, tone = '') =>
  `<div class="rx-note ${tone}"><i data-lucide="${tone ? 'triangle-alert' : 'info'}" aria-hidden="true"></i><p>${text}</p></div>`;

function receiptCardHTML(receiptNo, check, scanned) {
  const esc = AdminUI.esc;
  const data = check.receipt;
  const day = value => value && !isNaN(new Date(value))
    ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' })
    : 'Not recorded';
  const methods = { cash: 'Cash', bank: 'Bank transfer', pos: 'POS / card', online: 'Online', cheque: 'Cheque' };
  const context = [data.className, [data.term, data.session].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const fact = (label, value, cls = '') => `<div class="${cls}"><dt>${label}</dt><dd>${esc(value || 'Not recorded')}</dd></div>`;
  const cancelled = check.status === 'cancelled';
  const [tone, icon, title, detail] = {
    valid: ['ok', 'circle-check', 'Valid payment', 'This receipt is on the school’s records.'],
    cancelled: ['bad', 'circle-x', 'Cancelled', [check.cancelledAt ? `Cancelled on ${day(check.cancelledAt)}.` : 'This payment no longer counts.', check.cancelReason].filter(Boolean).join(' ')]
  }[check.status] || ['warn', 'triangle-alert', 'Needs checking', 'The record is incomplete. Do not accept this receipt until you have checked it.'];
  return `
    <article class="rx ${cancelled ? 'is-void' : ''}" aria-label="Receipt ${esc(receiptNo)}">
      <div class="rx-status is-${tone}">
        <i data-lucide="${icon}" aria-hidden="true"></i>
        <p><strong>${title}</strong><span>${esc(detail)}</span></p>
        <button type="button" class="rx-close" aria-label="Close this result"><i data-lucide="x" aria-hidden="true"></i></button>
      </div>
      <header class="rx-head">
        <h4>${esc(data.pupilName || 'Unknown pupil')}</h4>
        <p>${esc(context)}</p>
      </header>
      <p class="rx-amount"><strong>${naira(data.amountPaid)}</strong></p>
      <dl class="rx-facts">
        ${fact('Receipt number', receiptNo, 'rx-number')}
        ${fact('Paid on', day(data.paymentDate))}
        ${fact('Method', methods[data.paymentMethod] || data.paymentMethod)}
      </dl>
      <footer class="rx-foot">
        ${scanned ? '<p>Check that the name and amount match the paper.</p>' : ''}
        <button type="button" class="rx-open">Open receipt<i data-lucide="arrow-up-right" aria-hidden="true"></i></button>
      </footer>
    </article>`;
}

/* Pass a number to look up a scan or refresh a result; leave it out to search what was typed. */
async function searchReceipt(number, from, scanned = false) {
  const input = receiptEl('receipt-search-input');
  const box = receiptEl('receipt-search-result');
  if (!input || !box) return;

  const request = ++receiptSearchRequest;
  const receiptNo = number || readReceiptNumber(input.value);
  setReceiptBusy(false);
  if (!receiptNo) {
    receiptSearchShown = '';
    showReceiptResult(receiptNote(input.value.trim()
      ? 'That is not a full receipt number. It starts with RCT, followed by the date and more letters and digits.'
      : 'Enter a receipt number first.'), from);
    input.focus();
    return;                                        // nothing is asked for a number that cannot exist
  }
  input.value = receiptNo;
  setReceiptBusy(true);

  try {
    const check = await window.FahmidAPI.post('/finance/verify', { receiptNo });
    if (request !== receiptSearchRequest) return;
    setReceiptBusy(false);
    if (!check.found) {
      receiptSearchShown = '';
      showReceiptResult(receiptNote(`<strong>Not on the school’s records.</strong> No receipt has the number ${AdminUI.esc(receiptNo)}. ${scanned ? 'Do not accept it without checking.' : 'Check each character and try again.'}`, 'is-bad'), from);
      return;
    }
    receiptSearchShown = receiptNo;
    showReceiptResult(receiptCardHTML(receiptNo, check, scanned), from);
    box.querySelector('.rx-open').addEventListener('click', () => printReceipt(receiptNo));
    box.querySelector('.rx-close').addEventListener('click', () => {
      input.value = '';
      dismissReceiptResult();
      input.focus({ preventScroll: true });
    });
  } catch (error) {
    if (request !== receiptSearchRequest) return;
    console.error('Receipt check failed:', error);
    receiptSearchShown = '';
    setReceiptBusy(false);
    // No fallback to reading the database here: without the server there is no verdict.
    showReceiptResult(receiptNote(AdminUI.esc(error.status && error.status !== 404
      ? error.message
      : 'Could not check the receipt. Check your internet connection and try again.'), 'is-bad'), from);
  }
}

function dismissReceiptResult() {
  const request = ++receiptSearchRequest;
  receiptSearchShown = '';
  setReceiptBusy(false);
  const box = receiptEl('receipt-search-result');
  const card = box?.firstElementChild;
  if (!card) return;
  const done = () => { if (request === receiptSearchRequest) box.innerHTML = ''; };
  const motion = receiptMotion(card, centreOf(receiptEl('receipt-search-input')), true);
  if (motion) motion.finished.then(done, done);
  else done();
}

document.addEventListener('pointerdown', event => {
  const button = event.target.closest?.('#receipt-search-btn');
  receiptPress = button ? { x: event.clientX, y: event.clientY } : null;
});
document.addEventListener('submit', event => {
  if (event.target.id !== 'receipt-search-form') return;
  event.preventDefault();
  const input = receiptEl('receipt-search-input');
  const typed = document.activeElement === input;   // Enter key or scanner
  const from = !typed && receiptPress ? receiptPress : centreOf(typed ? input : receiptEl('receipt-search-btn'));
  receiptPress = null;
  searchReceipt(null, from);
});
document.addEventListener('click', event => {
  const button = event.target.closest?.('#receipt-scan-btn');
  if (!button) return;
  window.ReceiptScanner.open(code => searchReceipt(code, centreOf(button), true));
});
// Clearing the box (the × on the field, or deleting the text) puts the result away too.
document.addEventListener('input', event => {
  if (event.target.id === 'receipt-search-input' && !event.target.value) dismissReceiptResult();
});

async function cancelPayment(receiptNo, button) {
  const reason = (prompt(`CANCEL RECEIPT ${receiptNo}\n\nThe amount will be added back to what the pupil owes. The receipt is kept and marked CANCELLED. This cannot be undone.\n\nWhy are you cancelling it?`) || '').trim();
  if (!reason) return;
  if (button) button.disabled = true;
  try {
    const r = await window.finance.reversePayment(receiptNo, reason);
    window.showToast?.(r.warning || `Receipt ${receiptNo} cancelled. ₦${r.amount.toLocaleString()} added back to the balance.`, r.warning ? 'warning' : 'success', 9000);
    if (receiptSearchShown === receiptNo) searchReceipt(receiptNo); // do not leave a stale "good" result on screen
    await loadPupilPaymentStatus();
  } catch (error) {
    window.showToast?.(`Could not cancel: ${error.message}`, 'danger', 8000);
    if (button) button.disabled = false;
  }
}
window.cancelPayment = cancelPayment;

/** Class by class in the school's own order, former pupils last, biggest balance first in each. */
function groupOwingByClass(pupils, former, order) {
  const groups = new Map();
  pupils.forEach(p => {
    const key = p.classId || p.className;
    if (!groups.has(key)) groups.set(key, { key, name: p.className || 'No class', rows: [] });
    groups.get(key).rows.push(p);
  });
  const rank = g => { const i = order.indexOf(g.key); return i < 0 ? order.length : i; };
  const list = [...groups.values()].sort((a, b) =>
    rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (former.length) list.push({ key: 'former', name: 'Former pupils who still owe', former: true, rows: [...former] });
  list.forEach(g => {
    g.rows.sort((a, b) => b.balance - a.balance || String(a.pupilName).localeCompare(String(b.pupilName)));
    g.total = g.rows.reduce((sum, p) => sum + p.balance, 0);
  });
  return list;
}

function outstandingRow(pupil, former) {
  const tr = document.createElement('tr');
  const money = n => `₦${Number(n || 0).toLocaleString()}`;
  const notes = [];
  if (former) {
    notes.push(`Last billed ${pupil.lastBilled.term}, ${pupil.lastBilled.session}`);
  } else {
    if (pupil.enrolled === false) notes.push('Not billed this term');
    else if (pupil.amountDue !== pupil.baseFee) notes.push(`Adjusted fee (standard ${money(pupil.baseFee)})`);
    if (pupil.arrears > 0) notes.push(`Includes ${money(pupil.arrears)} arrears`);
    if (pupil.creditIn > 0) notes.push(`${money(pupil.creditIn)} credit applied`);
  }
  const [tone, label] = pupil.totalPaid > 0 ? ['fee-partial', 'Part-paid']
    : !former && pupil.arrears > 0 ? ['fee-arrears', 'In arrears']
    : ['fee-owing', 'Unpaid'];

  tr.innerHTML = `
    <td class="owe-pupil">
      <span class="owe-name">${AdminUI.esc(pupil.pupilName)}</span>
      ${former && pupil.className ? `<span class="owe-note">${AdminUI.esc(pupil.className)}</span>` : ''}
      ${notes.map(n => `<span class="owe-note">${AdminUI.esc(n)}</span>`).join('')}
    </td>
    <td class="num" data-label="Total bill">${money(pupil.totalDue)}</td>
    <td class="num" data-label="Paid">${money(pupil.totalPaid)}</td>
    <td class="num owe-balance" data-label="Balance">${money(pupil.balance)}</td>
    <td class="owe-status"><span class="status-badge ${tone}">${label}</span></td>
  `;
  return tr;
}

function showOutstandingByClass(tbody, groups) {
  const bar = document.getElementById('outstanding-filter');
  const select = document.getElementById('outstanding-class');
  const note = document.getElementById('outstanding-class-note');
  const chosen = select.value;

  select.innerHTML = '';
  select.add(new Option('All classes', ''));
  groups.forEach(g => select.add(new Option(`${g.name} (${g.rows.length})`, g.key)));
  select.value = groups.some(g => g.key === chosen) ? chosen : '';

  const draw = () => {
    const shown = select.value ? groups.filter(g => g.key === select.value) : groups;
    const items = shown.flatMap(group => group.rows.map((pupil, n) => ({ group, pupil, n })));
    const total = shown.reduce((sum, g) => sum + g.total, 0);
    note.textContent = `${items.length} ${items.length === 1 ? 'pupil owes' : 'pupils owe'} ₦${total.toLocaleString()}`;

    paginateTable(items, tbody.id, 15, ({ group, pupil, n }, tb, index, pageStart) => {
      // A heading starts each class, and is repeated when the class runs on to a new page.
      if (n === 0 || index === pageStart) {
        const head = document.createElement('tr');
        head.className = 'fee-group-row';
        head.innerHTML = `<td class="fee-group-title" colspan="3">
            <span class="fee-group-name">${AdminUI.esc(group.name)}</span>
            <span class="fee-group-meta">${group.rows.length} ${group.rows.length === 1 ? 'pupil' : 'pupils'}${n ? ', continued' : ''}</span>
            ${group.former ? '<p>Record their payments under Record Payment, class “Former pupils who still owe”.</p>' : ''}
          </td><td class="num fee-group-total">₦${group.total.toLocaleString()}</td><td class="fee-group-fill"></td>`;
        tb.appendChild(head);
      }
      tb.appendChild(outstandingRow(pupil, group.former));
    }, { label: 'pupils' });
  };

  select.onchange = draw;
  bar.hidden = false;
  draw();
}

/**
 *  Load Outstanding Fees Report using canonical calculation
 */
async function loadOutstandingFeesReport() {
  const container = document.getElementById('outstanding-fees-table');
  if (!container) return;

  const tbody = container.querySelector('tbody');
  if (!tbody) return;
  if (!tbody.id) tbody.id = 'outstanding-fees-tbody';

  AdminUI.clearPagination(tbody);
  const filterBar = document.getElementById('outstanding-filter');
  if (filterBar) filterBar.hidden = true;
  tbody.innerHTML = '<tr><td colspan="5" class="table-loading">Loading outstanding fees...</td></tr>';

  // Show "working", never a zero that could be mistaken for the real figure
  setFigures(['outstanding-count', 'outstanding-total', 'outstanding-arrears'], '…');

  try {
    const settings    = await window.getCurrentSettings();
    const session     = settings.session;
    const currentTerm = settings.term;
    setFigures(['outstanding-period'], `${currentTerm}, ${session} session`);

    const missing = classesMissingFee(currentTerm);
    missing.catch(() => {});       // awaited below; this only stops an early "unhandled" warning
    const rows = await window.finance.calculateAll(session, currentTerm);

    if (!rows.length) {
      AdminUI.showEmpty(tbody, {
        art: 'people',
        title: 'No pupils enrolled',
        desc: 'Once pupils are added, anyone with an unpaid balance will be listed here.'
      });
      updateSummaryDisplay(0, 0);
      return;
    }

    const outstandingPupils = [];
    const alumniWithBalance = [];
    let totalOutstanding    = 0;
    let errorCount          = 0;

    rows.forEach(({ data, result, error }) => {
      if (error) {
        errorCount++;
        return;
      }

      if (data.status === 'alumni' || data.isActive === false) {
        if (!result.reason && result.balance > 0) {
          alumniWithBalance.push({ ...result, isAlumni: true });
        }
        return;
      }

      if (result.reason) return;

      if (result.balance > 0) {
        outstandingPupils.push(result);
        totalOutstanding += result.balance;
      }
    });

    const unpriced = await missing;
    if (unpriced.length) {
      window.showToast?.(`${missingFeeText(unpriced, currentTerm)} This report does not include that fee.`, 'warning', 9000);
    }

    if (outstandingPupils.length === 0 && alumniWithBalance.length === 0) {
      AdminUI.showEmpty(tbody, unpriced.length ? {
        art: 'coins',
        title: `Some ${currentTerm} fees are not set`,
        desc: AdminUI.esc(missingFeeText(unpriced, currentTerm))
      } : {
        art: 'check',
        tone: 'success',
        title: `All fees collected for ${currentTerm}`,
        desc: 'No pupil has an outstanding balance right now.'
      });
      updateSummaryDisplay(0, 0);
      if (errorCount > 0) {
        window.showToast?.(`Report complete with ${errorCount} error(s). Check console.`, 'warning', 6000);
      }
      return;
    }

    // Former pupils' balances count towards the total shown in the summary cards.
    alumniWithBalance.forEach(pupil => { totalOutstanding += pupil.balance; });

    const order = await db.collection('settings').doc('classHierarchy').get()
      .then(d => (d.exists && d.data().orderedClassIds) || [])
      .catch(() => []);          // without it, classes are simply listed by name

    showOutstandingByClass(tbody, groupOwingByClass(outstandingPupils, alumniWithBalance, order));

    // Payments clear the oldest debt first, so only the unpaid part of the arrears is "from earlier terms".
    const unpaidArrears = p => Math.min(p.balance, Math.max(0, (p.arrears || 0) - (p.totalPaid || 0)));
    const fromEarlierTerms =
      outstandingPupils.reduce((sum, p) => sum + unpaidArrears(p), 0) +
      alumniWithBalance.reduce((sum, p) => sum +
        (p.lastBilled.term === currentTerm && p.lastBilled.session === session ? unpaidArrears(p) : p.balance), 0);

    updateSummaryDisplay(
      outstandingPupils.length + alumniWithBalance.length,
      totalOutstanding,
      fromEarlierTerms
    );

    if (errorCount > 0) {
      window.showToast?.(
        `Report loaded with ${errorCount} error(s). Some pupils may be missing.`,
        'warning', 6000
      );
    }

  } catch (error) {
    console.error('❌ Error loading outstanding fees:', error);
    AdminUI.showError(tbody, {
      title: 'Could not load outstanding fees',
      desc: AdminUI.esc(error.message || 'Please check your connection and try again.'),
      action: { label: 'Try again', act: 'loadOutstandingFeesReport', secondary: true }
    });
    setFigures(['outstanding-count', 'outstanding-total', 'outstanding-arrears'], '—');
  }
}

window.loadOutstandingFeesReport = loadOutstandingFeesReport;
console.log('✅ loadOutstandingFeesReport() loaded');

/**
 * Financial Reports using canonical calculation
 */
const REPORT_FIGURES = [
  'report-total-expected', 'report-total-collected', 'report-total-outstanding',
  'report-collection-rate', 'report-current-term-collection-rate', 'report-cash-term',
  'report-cash-session', 'report-paid-full', 'report-partial', 'report-owing',
  'report-term-fees', 'report-arrears', 'report-credit', 'report-billed-total',
  'report-paid-full-share', 'report-partial-share', 'report-owing-share', 'report-pupil-total'
];

async function loadFinancialReports() {
  setFigures(REPORT_FIGURES, '…');
  updateReportBreakdown();
  try {
    const settings    = await window.getCurrentSettings();
    const session     = settings.session;
    const currentTerm = settings.term;

    console.log(`📊 Generating financial report for ${session} - ${currentTerm}`);

    classesMissingFee(currentTerm).then(names => {
      if (names.length) window.showToast?.(`${missingFeeText(names, currentTerm)} Totals do not include that fee.`, 'warning', 9000);
    }).catch(() => {});

    // Cash totals are fetched at the same time as the balances, not after them
    const cash = Promise.all([
      window.finance.getCashReceived(session, currentTerm),
      window.finance.getCashReceived(session)
    ]);
    cash.catch(() => {});

    const rows = await window.finance.calculateAll(session, currentTerm);
    // Waited for before anything is shown: either every figure appears or none does.
    const [cashTerm, cashSession] = await cash;

    if (!rows.length) {
      updateFinancialDisplays(0, 0, 0, 0, 0, 0, 0, session, currentTerm);
      setFigures(['report-current-term-collection-rate'], '0%');
      setFigures(['report-cash-term', 'report-cash-session'], '₦0');
      updateReportBreakdown();
      return;
    }

    console.log(`✓ Found ${rows.length} pupils for financial report`);

    let totalCurrentFees  = 0;
    let totalArrears      = 0;
    let totalBilled       = 0;
    let totalCollected    = 0;
    let totalCovered      = 0;
    let totalOutstanding  = 0;
    let paidInFull        = 0;
    let partialPayments   = 0;
    let noPayment         = 0;

    let processedCount = 0;
    let skippedCount   = 0;
    let errorCount     = 0;

    // Former pupils are included: their unpaid fees are still money owed to the school.
    rows.forEach(({ data, result, error }) => {
      if (error) {
        console.error(`❌ Error calculating for ${data.name}:`, error.message);
        errorCount++;
        return;
      }

      if (result.reason) {
        if (!result.departed) skippedCount++;
        return;
      }

      totalCurrentFees += result.amountDue;
      totalArrears     += result.arrears;
      totalBilled      += result.totalDue;       // arrears and fee, less any credit carried in
      totalCollected   += window.finance.paidOnBill(result);
      totalCovered     += window.finance.currentFeeCovered(result);
      totalOutstanding += result.balance;

      if (result.balance === 0) {
        paidInFull++;                 // includes free education and fees covered by credit
      } else if (result.totalPaid > 0) {
        partialPayments++;
      } else {
        noPayment++;
      }

      processedCount++;
    });

    console.log(`\n📊 Financial Report Summary:`);
    console.log(`   Processed: ${processedCount} pupils`);
    console.log(`   Skipped: ${skippedCount}`);
    console.log(`   Errors: ${errorCount}`);
    console.log(`   Current term fees: ₦${totalCurrentFees.toLocaleString()}`);
    console.log(`   Arrears: ₦${totalArrears.toLocaleString()}`);
    console.log(`   Collected: ₦${totalCollected.toLocaleString()}`);
    console.log(`   Outstanding: ₦${totalOutstanding.toLocaleString()}`);

    const totalExpected = totalBilled;          // the same figure the CSV and PDF reports use

    const currentTermCollected = totalCovered;
    const currentTermCollectionRate = totalCurrentFees > 0
      ? (Math.floor((currentTermCollected / totalCurrentFees) * 1000) / 10).toFixed(1)
      : 0;

    // Rounded down, so 100% is only ever shown when nothing is owed.
    const overallCollectionRate = totalExpected > 0
      ? (Math.floor((totalCollected / totalExpected) * 1000) / 10).toFixed(1)
      : 0;

    console.log(`   Current-term collection rate: ${currentTermCollectionRate}%`);
    console.log(`   Overall collection rate: ${overallCollectionRate}%`);

    updateFinancialDisplays(
      totalExpected,
      totalCollected,
      totalOutstanding,
      overallCollectionRate,
      paidInFull,
      partialPayments,
      noPayment,
      session,
      currentTerm
    );

    const setCash = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = `₦${v.toLocaleString()}`; };
    setCash('report-cash-term', cashTerm);
    setCash('report-cash-session', cashSession);
    if (errorCount) window.showToast?.(`${errorCount} pupil(s) could not be read, so these totals are incomplete. Please reload.`, 'danger', 10000);

    const currentTermRateEl = document.getElementById('report-current-term-collection-rate');
    if (currentTermRateEl) {
      currentTermRateEl.textContent = `${currentTermCollectionRate}%`;
    }

    const overallRateEl = document.getElementById('report-collection-rate');
    if (overallRateEl) {
      overallRateEl.textContent = `${overallCollectionRate}%`;
    }

    updateReportBreakdown({
      fees: totalCurrentFees,
      arrears: totalArrears,
      billed: totalBilled,
      paidInFull, partialPayments, noPayment,
      overallRate: overallCollectionRate,
      termRate: currentTermCollectionRate
    });

    console.log(`✅ Financial report generated successfully`);

  } catch (error) {
    console.error('❌ Error loading financial reports:', error);
    REPORT_FIGURES.forEach(id => {
      const el = document.getElementById(id);
      if (el && el.textContent === '…') el.textContent = '—';
    });
    window.showToast?.(`Failed to load financial reports. ${error.message || ''}`, 'danger', 8000);
  }
}

window.loadFinancialReports = loadFinancialReports;
console.log('✅ loadFinancialReports() loaded');

/** Billing breakdown, status shares and rate bars. Called with nothing, it clears them. */
function updateReportBreakdown(totals) {
    const t = totals || { fees: 0, arrears: 0, billed: 0, paidInFull: 0, partialPayments: 0, noPayment: 0, overallRate: 0, termRate: 0 };
    const bar = (id, pct) => { const el = document.getElementById(id); if (el) el.style.width = `${pct}%`; };
    bar('report-collection-bar', t.overallRate);
    bar('report-current-term-bar', t.termRate);
    // While loading, the figures keep the "…" that setFigures put there.
    if (!totals && document.getElementById('report-billed-total')?.textContent === '…') return;

    const money = n => `₦${n.toLocaleString()}`;
    const credit = Math.max(0, t.fees + t.arrears - t.billed);
    const pupils = t.paidInFull + t.partialPayments + t.noPayment;
    // Largest remainders get the spare points, so the three shares always add up to 100%.
    const exact = [t.paidInFull, t.partialPayments, t.noPayment].map(n => pupils ? n * 100 / pupils : 0);
    const shares = exact.map(Math.floor);
    exact.map((v, i) => [v - shares[i], i]).sort((a, b) => b[0] - a[0])
      .slice(0, pupils ? 100 - shares.reduce((a, b) => a + b, 0) : 0)
      .forEach(([, i]) => shares[i]++);
    const set = (id, text) => setFigures([id], text);

    set('report-term-fees', money(t.fees));
    set('report-arrears', money(t.arrears));
    set('report-credit', credit ? `−${money(credit)}` : money(0));
    set('report-billed-total', money(t.billed));
    set('report-paid-full-share', `${shares[0]}%`);
    set('report-partial-share', `${shares[1]}%`);
    set('report-owing-share', `${shares[2]}%`);
    set('report-pupil-total', pupils);
}

// Helper function (keep existing one)
function updateFinancialDisplays(
    totalExpected,
    totalCollected,
    totalOutstanding,
    collectionRate,
    paidInFull,
    partialPayments,
    noPayment,
    session,
    term
) {
    const expectedEl = document.getElementById('report-total-expected');
    const collectedEl = document.getElementById('report-total-collected');
    const outstandingEl = document.getElementById('report-total-outstanding');
    const rateEl = document.getElementById('report-collection-rate');
    
    if (expectedEl) expectedEl.textContent = `₦${Number(totalExpected).toLocaleString()}`;
    if (collectedEl) collectedEl.textContent = `₦${Number(totalCollected).toLocaleString()}`;
    if (outstandingEl) outstandingEl.textContent = `₦${Number(totalOutstanding).toLocaleString()}`;
    if (rateEl) rateEl.textContent = `${collectionRate}%`;
    
    const paidFullEl = document.getElementById('report-paid-full');
    if (paidFullEl) paidFullEl.textContent = paidInFull;
    
    const partialEl = document.getElementById('report-partial');
    if (partialEl) partialEl.textContent = partialPayments;
    
    const owingEl = document.getElementById('report-owing');
    if (owingEl) owingEl.textContent = noPayment;
    
    const sessionEl = document.getElementById('report-session-display');
    if (sessionEl) sessionEl.textContent = session || '—';
    
    const termEl = document.getElementById('report-term-display');
    if (termEl) termEl.textContent = term || '—';
}

function setFigures(ids, text) {
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    });
}

function updateSummaryDisplay(count, total, arrears = 0) {
    const countEl = document.getElementById('outstanding-count');
    const totalEl = document.getElementById('outstanding-total');
    
    if (countEl) countEl.textContent = count;
    if (totalEl) totalEl.textContent = `₦${total.toLocaleString()}`;
    setFigures(['outstanding-arrears'], `₦${arrears.toLocaleString()}`);
}

// Make all functions globally available
window.exportFinancialReport = exportFinancialReport;
window.exportFinancialCSV = exportFinancialCSV;
window.exportFinancialPDF = exportFinancialPDF;
window.getPreviousSessionName = getPreviousSessionName;
window.updateFinancialDisplays = updateFinancialDisplays;
window.updateSummaryDisplay = updateSummaryDisplay;

console.log('✅ COMPLETE FINANCIAL SYSTEM FIX LOADED');
console.log('   - Outstanding fees: Pupil-based with class fee matching');
console.log('   - Financial reports: Pupil-based with class fee matching');
console.log('   - CSV export: Pupil-based with class fee matching');
console.log('   - PDF export: Pupil-based with class fee matching');


// Make functions globally available
window.updateFinancialDisplays = updateFinancialDisplays;

/* ---- the fee form ---- */

/* Longest amount one fee box accepts: 9 digits, up to ₦999,999,999. */
const FEE_MAX_DIGITS = 9;
const FEE_MAX = 10 ** FEE_MAX_DIGITS - 1;

// Runs before the total is worked out (capture phase), so an over-long figure never reaches it.
document.addEventListener('input', e => {
  const box = e.target;
  if (FEE_FIELDS.some(([, id]) => box.id === id) && box.value.replace(/\D/g, '').length > FEE_MAX_DIGITS) {
    box.value = box.value.replace(/\D/g, '').slice(0, FEE_MAX_DIGITS);
    window.showToast?.('A fee can be at most ₦999,999,999', 'warning');
  }
}, true);

function readFeeForm() {
  const fees = {};
  for (const [key, id] of FEE_FIELDS) {
    const raw = String(document.getElementById(id)?.value || '').trim();
    const value = raw === '' ? 0 : Math.round(Number(raw));
    if (!Number.isFinite(value) || value < 0 || value > FEE_MAX) return null;
    fees[key] = value;
  }
  return { fees, total: Object.values(fees).reduce((a, b) => a + b, 0) };
}

const feeTermBoxes = () => Array.from(document.querySelectorAll('input[name="fee-term"]'));

function updateFeeFormTotal() {
  const out = document.getElementById('fee-form-total');
  const form = readFeeForm();
  if (out) out.textContent = form ? feeNaira(form.total) : 'Check the amounts';
}

function fillFeeForm(entry) {
  FEE_FIELDS.forEach(([key, id]) => {
    const input = document.getElementById(id);
    if (input) input.value = entry ? (entry.fees[key] || 0) : '';
  });
  updateFeeFormTotal();
}

function resetFeeForm() {
  const select = document.getElementById('fee-config-class');
  if (select) { select.value = ''; select.disabled = false; }
  feeTermBoxes().forEach(box => { box.checked = false; });
  fillFeeForm(null);
  const saveBtn = document.getElementById('save-fee-structure-btn');
  if (saveBtn) { delete saveBtn.dataset.editingId; saveBtn.textContent = 'Save Fee Structure'; saveBtn.disabled = false; }
  const title = document.getElementById('fee-form-title-text');
  if (title) title.textContent = 'Configure Fee Structure';
  window.feeItems?.render([]);
  const cancel = document.getElementById('cancel-fee-edit-btn');
  if (cancel) cancel.hidden = true;
}
window.resetFeeForm = resetFeeForm;

window.updateFeeFormTotal = updateFeeFormTotal;

document.addEventListener('input', e => {
  if (FEE_FIELDS.some(([, id]) => e.target.id === id)) updateFeeFormTotal();
});

/**
 * Saves the amounts on the form for the ticked terms only. Other terms are left as they are.
 */
async function saveFeeStructure() {
  const classSelect = document.getElementById('fee-config-class');
  const classId = classSelect?.value;
  const className = classSelect?.selectedOptions[0]?.dataset.className || classSelect?.selectedOptions[0]?.textContent;
  const chosen = feeTermBoxes().filter(b => b.checked).map(b => b.value);

  if (!classId) return window.showToast?.('Please select a class', 'warning');
  if (!chosen.length) return window.showToast?.('Tick the term or terms these amounts are for', 'warning');

  if (window.feeItems && !window.feeItems.ready()) return window.showToast?.('Your fee items have not loaded yet. Check your internet and press "Try again".', 'warning');
  const entry = readFeeForm();
  if (!entry) return window.showToast?.('Fee amounts must be numbers and cannot be negative', 'warning');
  if (entry.total <= 0) return window.showToast?.('Please enter at least one fee amount', 'warning');

  const saveBtn = document.getElementById('save-fee-structure-btn');
  const label = saveBtn?.textContent;
  if (saveBtn) { saveBtn.disabled = true; saveBtn.innerHTML = '<span class="btn-loading">Saving...</span>'; }

  try {
    const ref = db.collection('fee_structures').doc(`fee_${classId}`);
    const [before, settings] = await Promise.all([ref.get(), window.getCurrentSettings(true)]);
    const beforeTerms = before.exists ? feeTermsOf(before.data()) : {};

    const changes = chosen.map(term =>
      `• ${term}: ${beforeTerms[term] ? feeNaira(beforeTerms[term].total) : 'not set'} → ${feeNaira(entry.total)}`);
    let message = `Save fees for ${className}?\n\n${changes.join('\n')}\n\nTerms you did not tick stay as they are.`;
    if (chosen.includes(settings.term)) {
      message += `\n\n${settings.term} is the term running NOW, so this changes what pupils in ${className} owe today. Earlier terms are not changed.`;
    }
    if (!confirm(message)) return;

    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      const old = snap.exists ? snap.data() : null;
      // Starting from what is in force now also carries an old single fee into all three terms.
      const terms = old ? feeTermsOf(old) : {};
      const now = (await tx.get(db.collection('settings').doc('current'))).data();
      if (!now || !window.finance.sessionStartYear(now.session) || !now.term) {
        throw new Error('Set the school session and term in Settings first.');
      }
      const change = window.finance.feeChange(old, terms, chosen, entry, now);

      if (old) {
        tx.set(db.collection('fee_structure_history').doc(), {
          ...old,
          changedTerms: chosen,
          archivedAt: firebase.firestore.FieldValue.serverTimestamp(),
          archivedBy: auth.currentUser.uid,
          reason: 'Fee structure updated'
        });
      }
      tx.set(ref, {
        ...(old || {}),
        classId,
        className,
        ...change,
        createdAt: old?.createdAt || firebase.firestore.FieldValue.serverTimestamp(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    });

    window.finance?.clearFeeCache?.();
    window.showToast?.(`✓ ${className}: ${chosen.join(' and ')} fee saved (${feeNaira(entry.total)}).`, 'success', 6000);
    resetFeeForm();
    await loadFeeStructures();

    // The running term now has a fee: write the bills that could not be written without one.
    if (chosen.includes(settings.term)) {
      try {
        // 'rollover' also updates records that already exist, keeping what has been paid.
        const snap = await db.collection('pupils').where('class.id', '==', classId).get();
        const ids = snap.docs
          .filter(d => { const p = d.data(); return p.status !== 'alumni' && p.isActive !== false; })
          .map(d => d.id);
        const res = await syncPupils(ids, 'rollover');
        if (res.errors > 0) throw new Error(`${res.errors} pupil(s) not updated`);
      } catch (e) {
        console.warn('Fee saved, but payment records could not be refreshed:', e.message);
        window.showToast?.('Fee saved. Payment records could not be updated just now; use "Migrate Arrears" below.', 'warning', 8000);
      }
    }

  } catch (error) {
    console.error('❌ Error saving fee structure:', error);
    window.showToast?.('Failed to save fee structure: ' + error.message, 'danger');
  } finally {
    if (saveBtn && saveBtn.querySelector('.btn-loading')) {
      saveBtn.disabled = false;
      saveBtn.textContent = label;
    } else if (saveBtn) {
      saveBtn.disabled = false;
    }
  }
}

window.saveFeeStructure = saveFeeStructure;

/**
 * Open one term of a class fee in the form
 */
async function editFeeStructure(feeDocId, term) {
  try {
    const feeDoc = await db.collection('fee_structures').doc(feeDocId).get();
    if (!feeDoc.exists) {
      window.showToast?.('Fee structure not found', 'danger');
      return;
    }

    const data = feeDoc.data();
    const terms = feeTermsOf(data);
    const editTerm = FEE_TERMS.includes(term) ? term : 'First Term';

    if (window.feeItems && !window.feeItems.ready()) await window.feeItems.load();
    resetFeeForm();
    // Items since removed from the form still need a box, or saving would drop their money.
    window.feeItems?.render(Object.keys(terms[editTerm]?.fees || {}).filter(k => Number(terms[editTerm].fees[k]) > 0));
    const classSelect = document.getElementById('fee-config-class');
    if (classSelect) {
      classSelect.value = data.classId;
      classSelect.disabled = true; // Prevent changing class during edit
    }

    // Second and Third Term are usually the same: keep them together when they match.
    const together = editTerm !== 'First Term' && sameFee(terms['Second Term'], terms['Third Term']);
    feeTermBoxes().forEach(box => {
      box.checked = box.value === editTerm || (together && box.value !== 'First Term');
    });
    fillFeeForm(terms[editTerm]);

    const saveBtn = document.getElementById('save-fee-structure-btn');
    if (saveBtn) {
      saveBtn.textContent = 'Update Fee Structure';
      saveBtn.dataset.editingId = feeDocId;
    }
    const title = document.getElementById('fee-form-title-text');
    if (title) title.textContent = `Edit Fee Structure: ${data.className}`;
    const cancel = document.getElementById('cancel-fee-edit-btn');
    if (cancel) cancel.hidden = false;

    document.getElementById('fee-form-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  } catch (error) {
    console.error('❌ Error loading fee for edit:', error);
    window.showToast?.('Failed to load fee structure', 'danger');
  }
}

/**
 * Delete fee structure - Works with permanent (class-based) fee structures
 */
async function deleteFeeStructure(docId, className) {
  try {
    const feeDoc = await db.collection('fee_structures').doc(docId).get();

    if (!feeDoc.exists) {
      window.showToast?.('Fee structure not found', 'danger');
      return;
    }

    const feeData = feeDoc.data();
    const classId = feeData.classId;
    const terms = feeTermsOf(feeData);

    // Check payments AND transactions — both constitute financial history
    const [paymentsSnap, transactionsSnap] = await Promise.all([
      db.collection('payments').where('classId', '==', classId).limit(1).get(),
      db.collection('payment_transactions').where('classId', '==', classId).limit(1).get()
    ]);

    if (!paymentsSnap.empty || !transactionsSnap.empty) {
      window.showToast?.(
        `Cannot delete fee structure for ${className}.\n\n` +
        `Financial records exist for this class. ` +
        `Use Edit to change the fee amount instead.`,
        'danger',
        8000
      );
      return;
    }

    const confirmation = confirm(
      `DELETE FEE STRUCTURE FOR ${className}?\n\n` +
      FEE_TERMS.map(t => `${t}: ${terms[t] ? feeNaira(terms[t].total) : 'not set'}`).join('\n') + '\n\n' +
      `No payment records exist for this class.\n` +
      `A backup will be archived before deletion.\n\n` +
      `This cannot be undone. Continue?`
    );

    if (!confirmation) return;

    // Archive and delete atomically in a single batch
    const batch = db.batch();

    batch.set(db.collection('fee_structure_history').doc(), {
      classId,
      className,
      fees: feeData.fees || {},
      terms: feeData.terms || null,
      total: feeData.total ?? null,
      deletedBy: auth.currentUser.uid,
      deletedByEmail: auth.currentUser.email,
      deletedAt: firebase.firestore.FieldValue.serverTimestamp(),
      reason: 'Admin deleted (no financial history)',
      originalData: feeData
    });

    batch.delete(db.collection('fee_structures').doc(docId));

    await batch.commit();
    window.finance?.clearFeeCache?.();

    window.showToast?.(`Fee structure for ${className} deleted and archived.`, 'success', 5000);

    await loadFeeStructures();

  } catch (error) {
    console.error('❌ Error deleting fee structure:', error);
    window.handleError?.(error, 'Failed to delete fee structure');
  }
}


/**
 * Runs a bulk payment job on the school server, a few pupils at a time.
 * mode: 'ensure'   = create missing records for the current term
 *       'rollover' = close the previous term and refresh the current one (term or session change)
 */
async function runFinanceSync(mode, onProgress) {
  const pupilsSnap = await getOnRollPupils();
  const ids = pupilsSnap.docs
    .filter(d => { const p = d.data(); return p.status !== 'alumni' && p.isActive !== false; })
    .map(d => d.id);
  const size = 4;   // keeps each request inside the server's limits
  const total = { created: 0, updated: 0, skipped: 0, errors: 0, repaired: 0, withArrears: 0, totalArrears: 0, pupils: ids.length, failedIds: [], feeMissing: 0, feeMissingClasses: [] };

  for (let i = 0; i < ids.length; i += size) {
    const chunk = ids.slice(i, i + size);
    let res = null;
    for (let attempt = 0; attempt < 3 && !res; attempt++) {
      try { res = await window.FahmidAPI.post('/finance/sync', { pupilIds: chunk, mode }); }
      catch (e) {
        if (e.status && e.status >= 400 && e.status < 500 && e.status !== 429) throw e;
        await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    if (!res) { total.errors += chunk.length; total.failedIds.push(...chunk); }
    else {
      ['created', 'updated', 'skipped', 'errors', 'repaired', 'withArrears', 'totalArrears', 'feeMissing'].forEach(k => { total[k] += res[k] || 0; });
      (res.feeMissingClasses || []).forEach(c => { if (!total.feeMissingClasses.includes(c)) total.feeMissingClasses.push(c); });
      res.results.filter(r => r.outcome === 'error').forEach(r => total.failedIds.push(r.pupilId));
    }
    if (onProgress) onProgress(Math.min(i + size, ids.length), ids.length);
  }
  if (total.feeMissing > 0) {
    const settings = await window.getCurrentSettings();
    window.showToast?.(
      `${missingFeeText(total.feeMissingClasses, settings.term)} ${total.feeMissing} pupil(s) have no record for this term yet. Set the fee in Fee Management.`,
      'warning', 12000
    );
  }
  return total;
}
window.runFinanceSync = runFinanceSync;

/** Sends a named list of pupils to the server's payment-record job, a few at a time. */
async function syncPupils(ids, mode, extra, lanes = 1) {
  const out = { errors: 0, feeMissing: 0, feeMissingClasses: [], session: null };
  const chunks = [];
  for (let i = 0; i < ids.length; i += 4) chunks.push(ids.slice(i, i + 4));
  let next = 0, failure = null;
  async function lane() {
    while (!failure && next < chunks.length) {
      const chunk = chunks[next++];
      const more = extra && extra.leavingIds
        ? { ...extra, leavingIds: extra.leavingIds.filter(id => chunk.includes(id)) } : extra;
      try {
        const res = await window.FahmidAPI.post('/finance/sync', { pupilIds: chunk, mode, ...more });
        out.session = res.session;
        out.errors += res.errors;
        out.feeMissing += res.feeMissing || 0;
        (res.feeMissingClasses || []).forEach(c => { if (!out.feeMissingClasses.includes(c)) out.feeMissingClasses.push(c); });
      } catch (error) {
        failure = failure || error;   // send nothing new; let the calls already sent finish
      }
    }
  }
  // Only returns or throws once no call is still running, so a retry can never overlap one.
  await Promise.all(Array.from({ length: Math.min(lanes, chunks.length) }, lane));
  if (failure) throw failure;
  return out;
}

/**
 * Record payment with atomic transaction protection
 */
async function recordPayment() {
  // Guard: finance module must be loaded before any payment work begins
  if (!window.finance || typeof window.finance.recordPayment !== 'function') {
    window.showToast?.(
      'Payment module not loaded.\n\nPlease refresh the page and try again.\nIf this persists, contact your system administrator.',
      'danger',
      8000
    );
    console.error('❌ window.finance.recordPayment is not available');
    return;
  }

  const pupilSelect = document.getElementById('payment-pupil-select');
  const pupilId = pupilSelect?.value;
  const pupilName = pupilSelect?.selectedOptions[0]?.dataset.pupilName;
  const className = pupilSelect?.selectedOptions[0]?.dataset.className;
  // The pupil's own class is read from the pupil record inside the payment itself,
  // so a wrong class filter on screen can never charge the wrong fee.
  const classId = document.getElementById('payment-class-filter')?.value || '';

  const amountInput = document.getElementById('payment-amount');
  const amountPaid = amountInput ? window.finance.parseAmount(amountInput.value) : NaN;

  const paymentMethod = document.getElementById('payment-method')?.value;
  const notes = document.getElementById('payment-notes')?.value?.trim() || '';

  if (!pupilId) {
    window.showToast?.('Please select a pupil', 'warning');
    return;
  }

  if (!isFinite(amountPaid) || amountPaid <= 0) {
    window.showToast?.('Please enter a valid payment amount', 'warning');
    return;
  }

  if (!Number.isInteger(amountPaid)) {
    window.showToast?.('Please enter a whole naira amount (no kobo)', 'warning');
    return;
  }

  const recordBtn = document.getElementById('record-payment-btn');
  if (recordBtn) {
    recordBtn.disabled = true;
    recordBtn.innerHTML = '<span class="btn-loading">Recording payment...</span>';
  }

  try {
    const settings = await window.getCurrentSettings();
    const session = settings.session;
    const term = settings.term;

    if (!session || !term) {
      throw new Error('School session or term not configured. Please check School Settings.');
    }

    const result = await window.finance.recordPayment(
      pupilId,
      pupilName,
      classId,
      className,
      session,
      term,
      {
        amountPaid,
        paymentMethod: paymentMethod || 'Cash',
        notes
      }
    );

    let message = `✓ Payment Recorded!\n\nReceipt #${result.receiptNo}\nAmount: ₦${result.amountPaid.toLocaleString()}`;

    if (result.arrearsPayment > 0) {
      message += `\n\nPayment Breakdown:`;
      message += `\n  • Arrears: ₦${result.arrearsPayment.toLocaleString()}`;
      if (result.currentTermPayment > 0) {
        message += `\n  • Current Term: ₦${result.currentTermPayment.toLocaleString()}`;
      }
    }

    message += `\n\nNew Balance: ₦${(result.newBalance || 0).toLocaleString()}`;

    if (result.duplicate) {
      message = `This payment was already saved (receipt #${result.receiptNo}). Nothing new was recorded.\n\nIf the parent has paid this amount a second time, press Record Payment again.`;
    }
    window.showToast?.(message, result.duplicate ? 'warning' : 'success', 10000);

    if (amountInput) amountInput.value = '';
    const notesInput = document.getElementById('payment-notes');
    if (notesInput) notesInput.value = '';

    await loadPupilPaymentStatus();

    if (confirm((result.duplicate ? 'This payment was already saved.' : 'Payment recorded successfully!') + '\n\nWould you like to print the receipt now?')) {
      printReceipt(result.receiptNo);
    }

  } catch (error) {
    console.error('❌ Error recording payment:', error);
    window.showToast?.(`Failed to record payment: ${error.message}`, 'danger', 8000);
  } finally {
    if (recordBtn) {
      recordBtn.disabled = false;
      recordBtn.innerHTML = 'Record Payment';
    }
  }
}

// Make globally available
window.recordPayment = recordPayment;

// Open receipt in new window for printing
function printReceipt(receiptNo) {
    const receiptWindow = window.open(
        `receipt.html?receipt=${receiptNo}`,
        '_blank',
        'width=1000,height=750,scrollbars=yes,resizable=yes'
    );

    if (!receiptWindow) {
        window.showToast?.('Please allow popups to print receipts', 'warning');
    }
}

async function migrateArrearsToNewSession() {
  const btn = document.getElementById('migrate-arrears-btn');

  if (!confirm(
    'ARREARS MIGRATION\n\n' +
    'This will:\n' +
    '• Close the term before the current one\n' +
    '• Carry unpaid balances and credits into the current term\n' +
    '• Create or update this term\'s record for every pupil\n\n' +
    'Money already paid and closed terms are not changed.\n' +
    'It is safe to run again if an earlier run did not finish.\n\n' +
    'Continue?'
  )) {
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="btn-loading">Migrating arrears...</span>';
  }

  try {
    const r = await runFinanceSync('rollover', (done, total) => {
      if (btn) btn.innerHTML = `<span class="btn-loading">Migrating arrears... ${done}/${total}</span>`;
    });

    window.showToast?.(
      `✓ Arrears Migration Complete!\n\n` +
      `• Pupils checked: ${r.pupils}\n` +
      `• Found arrears: ${r.withArrears} pupils\n` +
      `• Total arrears: ₦${r.totalArrears.toLocaleString()}\n` +
      `• Errors: ${r.errors}`,
      r.errors > 0 ? 'warning' : 'success',
      10000
    );

  } catch (error) {
    console.error('Arrears migration error:', error);
    window.showToast?.(`Migration failed: ${error.message}`, 'danger');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = 'Migrate Arrears';
      window.lucide?.createIcons();
    }
  }
}

// Make functions globally available
window.migrateArrearsToNewSession = migrateArrearsToNewSession;

console.log('✓ Cross-session debt tracking system loaded');

/**
 * Export financial report to CSV or PDF - FIXED: based on ALL pupils
 */
async function exportFinancialReport(format) {
    if (format !== 'csv' && format !== 'pdf') {
        window.showToast?.('Invalid export format', 'warning');
        return;
    }

    try {
        const settings = await window.getCurrentSettings();
        const session = settings.session;
        const term = settings.term;

        if (format === 'csv') {
            await exportFinancialCSV(session, term);
        } else {
            await exportFinancialPDF(session, term);
        }

    } catch (error) {
        console.error('❌ Error exporting financial report:', error);
        window.handleError?.(error, 'Failed to export report');
    }
}

/**
 * Export CSV using canonical calculation
 */
async function exportFinancialCSV(session, term) {
    let readFailed = false;
    try {
        window.showToast?.('Preparing CSV export...', 'info', 2000);

        const rows = await window.finance.calculateAll(session, term);
        
        if (!rows.length) {
            window.showToast?.('No pupils found', 'warning');
            return;
        }

        const reportData = [];
        
        let processedCount = 0;
        let skippedCount = 0;

        console.log(`📊 Exporting financial data for ${rows.length} pupils...`);

        rows.forEach(({ result, error }) => {
                if (error) {
                    readFailed = true;
                    skippedCount++;
                    return;
                }

                if (result.reason) {
                    if (!result.departed) skippedCount++;
                    return;
                }

                reportData.push({
                    pupilName: result.pupilName,
                    className: result.departed ? `${result.className} (former pupil)` : result.className,
                    baseFee: result.baseFee,
                    adjustedFee: result.amountDue,
                    arrears: result.arrears,
                    creditIn: result.creditIn || 0,
                    paidOver: result.credit || 0,
                    totalDue: result.totalDue,
                    totalPaid: result.totalPaid,
                    balance: result.balance,
                    status: result.status
                });

                processedCount++;
        });

        if (readFailed) {
            window.showToast?.('Some pupils could not be read, so no report was made. Please try again.', 'danger', 9000);
            return;
        }

        if (reportData.length === 0) {
            window.showToast?.('No financial data to export', 'warning');
            return;
        }

        console.log(`✓ Export data prepared: ${processedCount} pupils`);

        // Create CSV with all relevant fields
        const headers = [
            'Pupil Name', 
            'Class', 
            'Base Fee', 
            'Adjusted Fee', 
            'Arrears', 
            'Credit Brought Forward',
            'Total Due', 
            'Total Paid', 
            'Balance', 
            'Paid Over (Credit)',
            'Status'
        ];
        const csvRows = [headers.join(',')];
        
        reportData.forEach(p => {
            csvRows.push([
                `"${(p.pupilName || '').replace(/"/g, '""')}"`,
                `"${(p.className || '').replace(/"/g, '""')}"`,
                p.baseFee,
                p.adjustedFee,
                p.arrears,
                p.creditIn,
                p.totalDue,
                p.totalPaid,
                p.balance,
                p.paidOver,
                `"${p.status}"`
            ].join(','));
        });

        // Add summary
        const totalExpected = reportData.reduce((sum, p) => sum + p.totalDue, 0);
        const totalCollected = reportData.reduce((sum, p) => sum + window.finance.paidOnBill(p), 0);
        const totalPaidOver = reportData.reduce((sum, p) => sum + p.paidOver, 0);
        const totalOutstanding = reportData.reduce((sum, p) => sum + p.balance, 0);
        const collectionRate = totalExpected > 0 ? (Math.floor((totalCollected / totalExpected) * 1000) / 10).toFixed(1) : 0;

        // Label in the first column, figure under "Total Due", whatever the number of columns.
        const summary = (label, value) => {
            const row = headers.map(() => '');
            row[0] = label; row[headers.indexOf('Total Due')] = value;
            return row;
        };
        csvRows.push([]);
        csvRows.push(summary('SUMMARY', ''));
        csvRows.push(['Pupils Processed', processedCount]);
        csvRows.push(['Pupils Skipped', skippedCount]);
        csvRows.push(summary('Total Expected', totalExpected));
        csvRows.push(summary('Paid On This Term Bills', totalCollected));
        csvRows.push(summary('Total Outstanding', totalOutstanding));
        csvRows.push(summary('Paid Over (Credit Held)', totalPaidOver));
        csvRows.push(summary('Cash Received This Term', await window.finance.getCashReceived(session, term)));
        csvRows.push(summary('Cash Received This Session', await window.finance.getCashReceived(session)));
        csvRows.push(summary('Collection Rate', collectionRate + '%'));

        const csvContent = csvRows.join('\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `Financial_Report_${session.replace(/\//g, '-')}_${term}_${new Date().toISOString().split('T')[0]}.csv`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);

        window.showToast?.(`CSV exported: ${reportData.length} pupils`, 'success');

    } catch (error) {
        console.error('❌ Error exporting CSV:', error);
        window.showToast?.(`Failed to export CSV. ${error.message || ''}`, 'danger', 8000);
    }
}

/** The PDF itself is drawn in js/financial-report-generator.js. */
async function exportFinancialPDF() {
    await window.generateFeeStatement();
}

// Export and reporting
window.exportFinancialReport = exportFinancialReport;
window.printReceipt = printReceipt;

// Fee management
window.deleteFeeStructure = deleteFeeStructure;

// Section and data loaders
window.loadFeeManagementSection = loadFeeManagementSection;
window.loadPaymentRecordingSection = loadPaymentRecordingSection;
window.loadPupilsForPayment = loadPupilsForPayment;

// Initialization logs
console.log('✓ Financial management functions loaded');
console.log('✓ Finance section loaders initialized');

// ============================================
// MAKE FUNCTIONS GLOBALLY AVAILABLE
// ============================================

window.showSection = showSection;
window.setupSidebarNavigation = setupSidebarNavigation;
window.initializeAdminPortal = initializeAdminPortal;
window.loadSectionData = loadSectionData;

console.log('✓ Admin sidebar navigation - Teacher-style logic applied');

/* ======================================== 
   CLASS HIERARCHY MODULE (ADMIN ONLY)
======================================== */

window.classHierarchy = {
  /**
   * Initialize class hierarchy from classes collection
   */
  async initializeClassHierarchy() {
    try {
      console.log('🔧 Initializing class hierarchy...');
      
      // Check if hierarchy already exists
      const hierarchyDoc = await db.collection('settings').doc('classHierarchy').get();
      
      if (hierarchyDoc.exists && hierarchyDoc.data().orderedClassIds) {
        const orderedIds = hierarchyDoc.data().orderedClassIds;
        console.log(`✓ Class hierarchy loaded: ${orderedIds.length} classes`);
        return {
          success: true,
          isEmpty: orderedIds.length === 0,
          message: 'Hierarchy already exists'
        };
      }
      
      // Get all classes from classes collection
      const classesSnapshot = await db.collection('classes').orderBy('name').get();
      
      if (classesSnapshot.empty) {
        console.log('⚠️ No classes found - hierarchy empty');
        
        // Create empty hierarchy document
        await db.collection('settings').doc('classHierarchy').set({
          orderedClassIds: [],
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        
        return {
          success: true,
          isEmpty: true,
          message: 'No classes to initialize'
        };
      }
      
      // Create ordered list (alphabetical by default)
      const orderedClassIds = [];
      classesSnapshot.forEach(doc => {
        orderedClassIds.push(doc.id);
      });
      
      // Save to database
      await db.collection('settings').doc('classHierarchy').set({
        orderedClassIds: orderedClassIds,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      
      console.log(`✓ Class hierarchy initialized with ${orderedClassIds.length} classes`);
      
      return {
        success: true,
        isEmpty: false,
        count: orderedClassIds.length,
        message: 'Hierarchy initialized successfully'
      };
      
    } catch (error) {
      console.error('❌ Error initializing class hierarchy:', error);
      return {
        success: false,
        isEmpty: true,
        error: error.message
      };
    }
  },

  /**
   * Get the next class in progression
   */
  async getNextClass(currentClassName) {
    try {
      const hierarchyDoc = await db.collection('settings').doc('classHierarchy').get();
      
      if (!hierarchyDoc.exists || !hierarchyDoc.data().orderedClassIds) {
        console.warn('Class hierarchy not initialized');
        return null;
      }
      
      const orderedClassIds = hierarchyDoc.data().orderedClassIds;
      
      if (orderedClassIds.length === 0) {
        console.warn('Class hierarchy is empty');
        return null;
      }
      
      // Get all classes to map IDs to names
      const classesSnapshot = await db.collection('classes').get();
      const classesMap = {};
      
      classesSnapshot.forEach(doc => {
        classesMap[doc.id] = doc.data().name;
      });
      
      // Find current class ID by name
      let currentClassId = null;
      for (const [id, name] of Object.entries(classesMap)) {
        if (name === currentClassName) {
          currentClassId = id;
          break;
        }
      }
      
      if (!currentClassId) {
        console.warn(`Class "${currentClassName}" not found in database`);
        return null;
      }
      
      // Find current position in hierarchy
      const currentIndex = orderedClassIds.indexOf(currentClassId);
      
      if (currentIndex === -1) {
        console.warn(`Class "${currentClassName}" not in hierarchy order`);
        return null;
      }
      
      // Check if this is the last class (terminal)
      if (currentIndex === orderedClassIds.length - 1) {
        console.log(`Class "${currentClassName}" is terminal class`);
        return null;
      }
      
      // Get next class name
      const nextClassId = orderedClassIds[currentIndex + 1];
      const nextClassName = classesMap[nextClassId];
      
      console.log(`Next class after "${currentClassName}": "${nextClassName}"`);
      
      return nextClassName || null;
      
    } catch (error) {
      console.error('Error getting next class:', error);
      return null;
    }
  },

  /**
   * Check if a class is the terminal (last) class
   */
  async isTerminalClass(className) {
    try {
      const hierarchyDoc = await db.collection('settings').doc('classHierarchy').get();
      
      if (!hierarchyDoc.exists || !hierarchyDoc.data().orderedClassIds) {
        console.warn('Class hierarchy not initialized');
        return false;
      }
      
      const orderedClassIds = hierarchyDoc.data().orderedClassIds;
      
      if (orderedClassIds.length === 0) {
        return false;
      }
      
      // Get the last class in hierarchy
      const lastClassId = orderedClassIds[orderedClassIds.length - 1];
      
      // Get class name
      const classDoc = await db.collection('classes').doc(lastClassId).get();
      
      if (!classDoc.exists) {
        console.warn(`Terminal class ${lastClassId} not found`);
        return false;
      }
      
      const lastClassName = classDoc.data().name;
      
      const isTerminal = className === lastClassName;
      
      console.log(`Class "${className}" is terminal: ${isTerminal}`);
      
      return isTerminal;
      
    } catch (error) {
      console.error('Error checking terminal class:', error);
      return false;
    }
  },

  /**
   * Save class hierarchy order
   */
  async saveClassHierarchy(orderedClassIds) {
    try {
      if (!Array.isArray(orderedClassIds)) {
        throw new Error('orderedClassIds must be an array');
      }
      
      if (orderedClassIds.length === 0) {
        throw new Error('Cannot save empty class hierarchy');
      }
      
      // Validate all class IDs exist
      const classesSnapshot = await db.collection('classes').get();
      const validClassIds = new Set();
      
      classesSnapshot.forEach(doc => {
        validClassIds.add(doc.id);
      });
      
      const invalidIds = orderedClassIds.filter(id => !validClassIds.has(id));
      
      if (invalidIds.length > 0) {
        throw new Error(`Invalid class IDs: ${invalidIds.join(', ')}`);
      }
      
      // Save to database
      await db.collection('settings').doc('classHierarchy').set({
        orderedClassIds: orderedClassIds,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
      
      console.log(`✓ Class hierarchy saved: ${orderedClassIds.length} classes`);
      
      return {
        success: true,
        count: orderedClassIds.length
      };
      
    } catch (error) {
      console.error('Error saving class hierarchy:', error);
      return {
        success: false,
        error: error.message
      };
    }
  },

  /**
   * Get full hierarchy as ordered list
   */
  async getHierarchy() {
    try {
      const hierarchyDoc = await db.collection('settings').doc('classHierarchy').get();
      
      if (!hierarchyDoc.exists || !hierarchyDoc.data().orderedClassIds) {
        console.warn('Class hierarchy not initialized');
        return [];
      }
      
      const orderedClassIds = hierarchyDoc.data().orderedClassIds;
      
      if (orderedClassIds.length === 0) {
        return [];
      }
      
      // Get all classes
      const classesSnapshot = await db.collection('classes').get();
      
      const classesMap = {};
      classesSnapshot.forEach(doc => {
        classesMap[doc.id] = {
          id: doc.id,
          name: doc.data().name || 'Unnamed Class'
        };
      });
      
      // Build ordered list with names
      const hierarchy = [];
      orderedClassIds.forEach(classId => {
        if (classesMap[classId]) {
          hierarchy.push(classesMap[classId]);
        }
      });
      
      console.log(`✓ Retrieved hierarchy: ${hierarchy.length} classes`);
      
      return hierarchy;
      
    } catch (error) {
      console.error('Error getting hierarchy:', error);
      return [];
    }
  }
};

console.log('✓ Class hierarchy module initialized (admin only)');

/* ======================================== 
   HELPER FUNCTIONS - DECLARED FIRST!
======================================== */

/**
 * Moved to top to avoid hoisting issues
 */
function getClassIdFromPupilData(classData) {
  if (!classData) return null;
  if (typeof classData === 'object' && classData.id) {
    return classData.id;
  }
  return null;
}

/**
 * Splits a full name string into first, middle, and last name parts.
 * Convention: first token = first name, last token = last name,
 * anything in between = middle name. This matches the convention
 * already used elsewhere in the system (e.g. generatePupilCredentialsPDF
 * uses the last token as the surname).
 */
function splitPupilName(fullName) {
  const parts = (fullName || '').trim().split(/\s+/).filter(Boolean);

  if (parts.length === 0) {
    return { firstName: '', middleName: '', lastName: '' };
  }
  if (parts.length === 1) {
    return { firstName: parts[0], middleName: '', lastName: '' };
  }
  if (parts.length === 2) {
    return { firstName: parts[0], middleName: '', lastName: parts[1] };
  }

  return {
    firstName: parts[0],
    middleName: parts.slice(1, -1).join(' '),
    lastName: parts[parts.length - 1]
  };
}

window.splitPupilName = splitPupilName;

/**
 * Combines first, middle, and last name into a single full-name string,
 * in the same "First Middle Last" order the rest of the system expects
 * wherever it reads pupilData.name.
 */
function combinePupilName(firstName, middleName, lastName) {
  return [firstName, middleName, lastName]
    .map(p => (p || '').trim())
    .filter(Boolean)
    .join(' ');
}

window.combinePupilName = combinePupilName;

/**
 * RELIGION-BASED SUBJECT FILTERING
 */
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

  // Unspecified/"Other" — leave subjects untouched
  return subjects;
}

// Expose globally
window.filterSubjectsByReligion = filterSubjectsByReligion;

/**
 * Populate class dropdown with defensive checks
 */
async function populateClassDropdown(selectedClass = '') {
  const classSelect = document.getElementById('pupil-class');
  if (!classSelect) {
    console.warn('Class dropdown element not found');
    return;
  }

  try {
    const snapshot = await db.collection('classes').orderBy('name').get();
    classSelect.innerHTML = '<option value="">-- Select Class --</option>';

    if (snapshot.empty) {
      classSelect.innerHTML = '<option value="">No classes available - Create one first</option>';
      classSelect.disabled = true;
      window.showToast?.('Please create a class first', 'warning');
      return;
    }

    classSelect.disabled = false;
    snapshot.forEach(doc => {
      const data = doc.data();
      const opt = document.createElement('option');
      opt.value = doc.id;
      opt.textContent = data.name || 'Unnamed Class';
      if (selectedClass && doc.id === selectedClass) {
        opt.selected = true;
      }
      classSelect.appendChild(opt);
    });
  } catch (error) {
    console.error('Error populating class dropdown:', error);
    classSelect.innerHTML = '<option value="">Error loading classes</option>';
    classSelect.disabled = true;
    window.showToast?.('Failed to load classes. Please refresh the page.', 'danger');
  }
}

/**
 * Get class details with proper error handling
 */
async function getClassDetails(classId) {
  try {
    if (!classId) {
      console.warn('getClassDetails called with no classId');
      return null;
    }
    
    const doc = await db.collection('classes').doc(classId).get();
    
    if (!doc.exists) {
      console.warn(`Class ${classId} not found`);
      return null;
    }

    const data = doc.data();
    let teacherName = '';
    let teacherId = data.teacherId || '';

    if (teacherId) {
      try {
        const teacherDoc = await db.collection('teachers').doc(teacherId).get();
        if (teacherDoc.exists) {
          teacherName = teacherDoc.data().name || '';
        }
      } catch (teacherError) {
        console.error('Error fetching teacher:', teacherError);
      }
    }

    return {
      classId: doc.id,
      className: data.name || 'Unnamed Class',
      subjects: Array.isArray(data.subjects) ? data.subjects : [],
      teacherId,
      teacherName
    };
  } catch (error) {
    console.error('Error in getClassDetails:', error);
    return null;
  }
}

/**
 * PAGINATION WITH MEMORY LEAK PREVENTION
 */

/**
 * Paginate a <tbody>. Thin wrapper over AdminUI.paginate (js/admin-ui.js), which
 * draws the "Showing 1–20 of 84" footer and the empty state.
 *
 * options (all optional):
 *   label        plural noun for the footer, e.g. 'pupils'
 *   empty        AdminUI.emptyState options, shown when `data` is empty
 *   keepPage     stay on the current page when the same table is redrawn
 *   afterRender  function(pageItems, page) called after each page is drawn
 */
const PAGINATION_LABELS = {
  'teachers-table': 'teachers',
  'pupils-table': 'pupils',
  'alumni-table': 'alumni',
  'classes-table': 'classes',
  'subjects-table': 'subjects',
  'assignments-table': 'classes',
  'promotion-requests-table': 'requests',
  'result-approvals-table': 'submissions',
  'audit-log-tbody': 'log entries',
  'ln-admin-tbody': 'lesson notes'
};

function paginateTable(data, tbodyId, itemsPerPage = 20, renderRowCallback, options = {}) {
  const tbody = document.getElementById(tbodyId);

  if (!tbody || tbody.tagName !== 'TBODY') {
    console.error(`Invalid tbody element with id: ${tbodyId}`);
    return null;
  }

  if (!Array.isArray(data)) {
    console.error('paginateTable: data must be an array');
    AdminUI.showError(tbody, { title: 'Invalid data', desc: 'This list could not be displayed. Please refresh the page.' });
    return null;
  }

  return AdminUI.paginate({
    target: tbody,
    items: data,
    pageSize: itemsPerPage,
    render: renderRowCallback,
    label: options.label || PAGINATION_LABELS[tbodyId],
    empty: options.empty,
    keepPage: options.keepPage,
    afterRender: options.afterRender
  });
}

// Export for use
window.paginateTable = paginateTable;

/**
 * Session history loader
 */
async function loadSessionHistory() {
  const tbody = document.getElementById('session-history-table');
  if (!tbody) {
    console.warn('Session history table not found');
    return;
  }
  
  tbody.innerHTML = '<tr><td colspan="4" class="table-loading">Loading history...</td></tr>';
  
  try {
    const snapshot = await db.collection('sessions')
      .orderBy('startYear', 'desc')
      .limit(10)
      .get();
    
    tbody.innerHTML = '';
    
    if (snapshot.empty) {
      AdminUI.showEmpty(tbody, {
        art: 'calendar',
        title: 'No sessions yet',
        desc: 'Past academic sessions will be listed here after you start a new session.'
      });
      return;
    }
    
    snapshot.forEach(doc => {
      const data = doc.data();
      
      const startDate = data.startDate 
        ? data.startDate.toDate().toLocaleDateString('en-GB')
        : '-';
      
      const endDate = data.endDate 
        ? data.endDate.toDate().toLocaleDateString('en-GB')
        : '-';
      
      const status = data.status === 'archived' 
        ? '<span class="status-badge is-archived">Archived</span>'
        : '<span class="status-badge is-active">Active</span>';
      
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td data-label="Session">${data.name || 'Unnamed Session'}</td>
        <td data-label="Start date">${startDate}</td>
        <td data-label="End date">${endDate}</td>
        <td data-label="Status">${status}</td>
      `;
      tbody.appendChild(tr);
    });
    
  } catch (error) {
    console.error('Error loading session history:', error);
    AdminUI.showError(tbody, {
      title: 'Could not load session history',
      action: { label: 'Try again', act: 'loadSessionHistory', secondary: true }
    });
    window.showToast?.('Failed to load session history', 'danger');
  }
}

/**
 * A list that stays up to date while the portal is open (used by Pupils, Teachers
 * and Alumni). The first visit reads the list once. After that the database sends
 * only the records that change, from this device or any other, so going back to a
 * section costs no new reads and never shows figures from before an edit.
 */
function liveList(buildQuery, onChange) {
  let docs = null, stop = null, waiting = null;

  function reset() {
    if (stop) stop();
    docs = stop = waiting = null;
  }

  function load() {
    if (docs) return Promise.resolve(docs);
    if (waiting) return waiting;
    waiting = new Promise((resolve, reject) => {
      const fail = error => { reset(); reject(error); };
      const timer = setTimeout(() => fail(new Error('Could not reach the database. Check your internet and try again.')), 20000);
      stop = buildQuery().onSnapshot({ includeMetadataChanges: true }, snapshot => {
        // The first answer must come from the server, or a part list could pass for the whole one
        if (!docs && snapshot.metadata.fromCache) return;
        const first = !docs;
        if (!first && !snapshot.docChanges().length) return;
        docs = snapshot.docs;
        if (first) { clearTimeout(timer); resolve(docs); } else { onChange(); }
      }, error => {
        clearTimeout(timer);
        console.error('Live list stopped:', error);
        if (docs) reset(); else fail(error);
      });
    });
    return waiting;
  }

  return { load, reset, docs: () => docs };
}

/**
 * Alumni loader
 */
// Global variable to store all alumni data
let allAlumniData = [];

const alumniLive = liveList(
  () => db.collection('pupils').where('status', '==', 'alumni'),
  () => showAlumni(true));

/** Draws the alumni list held in memory, keeping any search. */
function showAlumni(keepPage) {
  const tbody = document.getElementById('alumni-table');
  if (!tbody || !alumniLive.docs()) return;

  // Sort by graduation date (newest first).
  allAlumniData = alumniLive.docs().map(doc => ({ id: doc.id, ...doc.data() }))
    .sort((a, b) => (b.graduationDate?.toMillis() || 0) - (a.graduationDate?.toMillis() || 0));

  if (!allAlumniData.length) {
    AdminUI.showEmpty(tbody, {
      art: 'cap',
      title: 'No alumni yet',
      desc: 'Pupils who graduate from the final class will appear here.'
    });
    return;
  }
  filterAlumni(keepPage);
}

/**
 * Load Alumni (Client-Side Filtering)
 */
async function loadAlumni() {
  const tbody = document.getElementById('alumni-table');
  if (!tbody) {
    console.warn('Alumni table not found - section may not be visible');
    return;
  }

  if (!alumniLive.docs()) {
    AdminUI.clearPagination(tbody);
    tbody.innerHTML = '<tr><td colspan="5" class="table-loading">Loading alumni...</td></tr>';
  }

  try {
    await alumniLive.load();
    showAlumni(false);
  } catch (error) {
    console.error('Error loading alumni:', error);
    window.showToast?.('Failed to load alumni list', 'danger');
    AdminUI.showError(tbody, {
      title: 'Could not load alumni',
      action: { label: 'Try again', act: 'loadAlumni', secondary: true }
    });
  }
}

/**
 * Render alumni table with pagination
 */
function renderAlumniTable(alumniData, keepPage) {
  const tbody = document.getElementById('alumni-table');
  if (!tbody) return;
  
  tbody.innerHTML = '';
  
  if (alumniData.length === 0) {
    AdminUI.showEmpty(tbody, {
      art: 'search',
      title: 'No alumni match your search',
      desc: 'Try a different name or graduation session.'
    });
    return;
  }
  
  paginateTable(alumniData, 'alumni-table', 20, (alum, tbody) => {
    const tr = document.createElement('tr');
    tr.className = 'alum-row';
    tr.innerHTML = `
      <td data-label="Name">
        <button type="button" class="alum-open" aria-haspopup="dialog" title="View full record">
          <span>${alumEsc(alum.name || 'Unknown')}</span><span class="alum-chevron" aria-hidden="true"></span>
        </button>
      </td>
      <td data-label="Final Class">${alumEsc(alum.finalClass || '-')}</td>
      <td data-label="Graduation Session">${alumEsc(alum.graduationSession || '-')}</td>
      <td data-label="Graduation Date">${alumDate(alum.graduationDate) || '-'}</td>
      <td data-label="Actions">
        <button class="btn-small btn-secondary" data-on-click="deleteAlumni" data-args="${actArgs(alum.id)}">Restore</button>
      </td>
    `;
    // The whole row opens the record; the Restore button keeps doing its own job
    tr.addEventListener('click', e => {
      if (e.target.closest('button') && !e.target.closest('.alum-open')) return;
      openAlumniRecord(alum.id, tr.querySelector('.alum-open'));
    });
    tbody.appendChild(tr);
  }, { keepPage });
}

/* ── Alumni record (read only) ─────────────────────────────────────────── */

let alumniOpener = null;

function alumEsc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Accepts a database timestamp or a plain date string. Empty text if there is none. */
function alumDate(value) {
  if (!value) return '';
  const date = value.toDate ? value.toDate() : new Date(value);
  return isNaN(date.getTime()) ? alumEsc(value) : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Uses the record already on screen, so opening it costs no extra reads. */
function openAlumniRecord(alumniId, opener) {
  const alum = allAlumniData.find(a => a.id === alumniId);
  const modal = document.getElementById('alumni-record-modal');
  if (!alum || !modal) return;

  const phone = String(alum.contact || '').trim();
  const email = String(alum.parentEmail || '').trim();
  const dial = phone.replace(/[^\d+]/g, '');
  const item = (label, html, wide) =>
    `<div${wide ? ' class="is-wide"' : ''}><dt>${label}</dt><dd${html ? '' : ' class="is-empty"'}>${html || 'Not recorded'}</dd></div>`;
  const section = (title, items) => `<section><h3>${title}</h3><dl>${items.join('')}</dl></section>`;

  document.getElementById('alumni-record-name').textContent = alum.name || 'Unknown';
  document.getElementById('alumni-record-sub').textContent =
    ['Graduated', alum.finalClass && 'from ' + alum.finalClass, alum.graduationSession && 'in ' + alum.graduationSession]
      .filter(Boolean).join(' ');

  document.getElementById('alumni-record-body').innerHTML = [
    section('Parent or guardian', [
      item('Name', alumEsc(alum.parentName)),
      item('Phone', phone && (dial ? `<a href="tel:${dial}">${alumEsc(phone)}</a>` : alumEsc(phone))),
      item('Email', email && `<a href="mailto:${alumEsc(email)}">${alumEsc(email)}</a>`, true),
      item('Home address', alumEsc(alum.address), true)
    ]),
    section('Pupil', [
      item('Admission number', alumEsc(alum.admissionNo)),
      item('Gender', alumEsc(alum.gender)),
      item('Date of birth', alumDate(alum.dob)),
      item('Sign-in email', alumEsc(alum.email))
    ]),
    section('School record', [
      item('Final class', alumEsc(alum.finalClass)),
      item('Final class teacher', `<span id="alumni-final-teacher">${alumEsc(realTeacherName(alum.finalTeacher)) || 'Not recorded'}</span>`),
      item('Admitted', alumEsc([alum.admissionTerm, alum.admissionSession].filter(Boolean).join(', '))),
      item('Graduation date', alumDate(alum.graduationDate))
    ])
  ].join('');

  alumniOpener = opener || null;
  modal.style.display = 'block';
  modal.scrollTop = 0;
  document.body.style.overflow = 'hidden';
  modal.querySelector('.modal-close').focus({ preventScroll: true });
  if (!realTeacherName(alum.finalTeacher)) recoverFinalTeacher(alum);
}

/** Placeholders such as '-' and 'Unknown' are not names. */
function realTeacherName(name) {
  const text = String(name || '').trim();
  return text === '-' || text === 'Unknown' ? '' : text;
}

/**
 * For pupils who graduated before the teacher was stored: copy the name from their locked
 * report cards of the graduation session. Never guesses from today's class teacher.
 */
async function recoverFinalTeacher(alum) {
  if (!window.ReportFreeze || !alum.graduationSession || !alum.finalClass) return;
  try {
    let teacher = '';
    for (const term of [...window.ReportFreeze.TERMS].reverse()) {
      const snap = await window.ReportFreeze.getSnapshot(alum.id, alum.graduationSession, term);
      if (snap?.student?.className === alum.finalClass) teacher = realTeacherName(snap.student.teacherName);
      if (teacher) break;
    }
    if (!teacher) return;
    const batch = db.batch();
    batch.update(db.collection('pupils').doc(alum.id), { finalTeacher: teacher });
    batch.set(db.collection('alumni').doc(alum.id), { finalTeacher: teacher }, { merge: true });
    await batch.commit();
    alum.finalTeacher = teacher;
    const cell = document.getElementById('alumni-final-teacher');
    if (cell && document.getElementById('alumni-record-name').textContent === (alum.name || 'Unknown')) {
      cell.textContent = teacher;
      cell.closest('dd').classList.remove('is-empty');
    }
  } catch (error) {
    console.warn('Could not recover the final class teacher:', error.message);
  }
}

function closeAlumniRecord() {
  const modal = document.getElementById('alumni-record-modal');
  if (!modal) return;
  modal.style.display = 'none';
  document.body.style.overflow = '';
  if (alumniOpener?.isConnected) alumniOpener.focus({ preventScroll: true });
  alumniOpener = null;
}
window.openAlumniRecord = openAlumniRecord;
window.closeAlumniRecord = closeAlumniRecord;

/**
 * Filter alumni by search term
 */
function filterAlumni(keepPage) {
  const searchInput = document.getElementById('alumni-search');
  if (!searchInput) return;
  
  const searchTerm = searchInput.value.toLowerCase().trim();
  
  if (!searchTerm) {
    renderAlumniTable(allAlumniData, keepPage === true);
    const count = document.getElementById('alumni-search-count');
    if (count) count.textContent = '';
    return;
  }
  
  // Filter by name or graduation session
  const filtered = allAlumniData.filter(alum => {
    const name = (alum.name || '').toLowerCase();
    const session = (alum.graduationSession || '').toLowerCase();
    
    return name.includes(searchTerm) || session.includes(searchTerm);
  });
  
  console.log(`Alumni search: "${searchTerm}" → ${filtered.length} of ${allAlumniData.length} matches`);
  
  renderAlumniTable(filtered, keepPage === true);
  
  const countDisplay = document.getElementById('alumni-search-count');
  if (countDisplay) {
    countDisplay.textContent = filtered.length === allAlumniData.length 
      ? '' 
      : `Showing ${filtered.length} of ${allAlumniData.length}`;
  }
}

// Make functions globally available
window.filterAlumni = filterAlumni;
window.renderAlumniTable = renderAlumniTable;

/**
 * Delete Alumni (Non-Destructive Model)
 * Removes alumni status and restores to active pupil
 */
async function deleteAlumni(alumniId) {
  if (!alumniId) {
    window.showToast?.('Invalid alumni ID', 'warning');
    return;
  }

  if (!confirm(
    'RESTORE PUPIL TO ACTIVE STATUS?\n\n' +
    'This will:\n' +
    '• Remove alumni status and restore to active\n' +
    '• Preserve all historical data\n\n' +
    'The pupil will be restored WITHOUT a class assignment.\n' +
    'You must assign them to a class in the Pupils section\n' +
    'before they appear correctly in reports and fee calculations.\n\n' +
    'Continue?'
  )) return;

  try {
    const pupilDoc = await db.collection('pupils').doc(alumniId).get();
    if (!pupilDoc.exists) {
      window.showToast?.('Pupil record not found', 'danger');
      return;
    }
    if (pupilDoc.data().status !== 'alumni') {
      window.showToast?.('This pupil is no longer in the alumni list. Nothing was changed.', 'warning', 8000);
      return;
    }

    // Graduated some terms ago: ask whether those terms should be left unbilled.
    const was = pupilDoc.data();
    const away = window.finance.awayPeriod(was.graduationSession, 'Third Term', await window.getCurrentSettings(true));
    const skipMissed = away && confirm(
      `This pupil graduated at the end of ${was.graduationSession}.\n\n` +
      `Were they away from ${away.fromTerm} ${away.fromSession} to ${away.toTerm} ${away.toSession}?\n\n` +
      'OK = Yes, they were away. Do not bill those terms.\n' +
      'Cancel = No, they attended (graduation was a mistake). Bill those terms.');

    await db.collection('pupils').doc(alumniId).update({
      status: 'active',
      isActive: true,
      ...(skipMissed ? { awayPeriods: (was.awayPeriods || []).concat(away) } : {}),

      'class.id': null,
      'class.name': 'UNASSIGNED — Please reassign',
      subjects: [],
      'assignedTeacher.id': null,
      'assignedTeacher.name': null,

      requiresClassAssignment: true,
      restoredFromAlumni: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    try {
      await db.collection('alumni').doc(alumniId).delete();
    } catch (indexError) {
      console.warn('Alumni index entry not found (OK):', indexError.message);
    }

    window.showToast?.(
      '✓ Pupil restored to active status.\n\n' +
      'ACTION REQUIRED: Assign this pupil to a class\n' +
      'in the Pupils section before they appear in reports.',
      'warning',
      10000
    );

    loadAlumni();

  } catch (error) {
    console.error('Error restoring pupil:', error);
    window.handleError?.(error, 'Failed to restore pupil from alumni');
  }
}

// Make globally available
window.deleteAlumni = deleteAlumni;


/* ========================================
   SIDEBAR GROUP TOGGLE
======================================== */

/**
 * FIXED: Toggle sidebar group with proper state management
 */
function toggleSidebarGroup(button) {
  if (!button) {
    console.error('toggleSidebarGroup: button is null');
    return;
  }
  
  const content = button.nextElementSibling;
  
  if (!content) {
    console.error('toggleSidebarGroup: no content element found');
    return;
  }
  
  const isCollapsed = button.classList.contains('collapsed');
  
  if (isCollapsed) {
    // Expand the group
    button.classList.remove('collapsed');
    content.classList.add('active');
    button.setAttribute('aria-expanded', 'true');
  } else {
    // Collapse the group
    button.classList.add('collapsed');
    content.classList.remove('active');
    button.setAttribute('aria-expanded', 'false');
  }
}

// Make globally available
window.toggleSidebarGroup = toggleSidebarGroup;

/* ======================================== 
   COUNTING AND READING PUPILS WITHOUT THE ALUMNI
======================================== */

/**
 * Asks the database how many records there are, without downloading them
 * (about 1 read per 1,000 records). Pass a field and value to count only matches.
 */
async function countDocs(collectionId, field, value) {
  const structuredQuery = { from: [{ collectionId }] };
  if (field) {
    structuredQuery.where = { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } };
  }
  const token = await auth.currentUser.getIdToken();
  const url = `https://firestore.googleapis.com/v1/projects/${db.app.options.projectId}` +
    '/databases/(default)/documents:runAggregationQuery';
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredAggregationQuery: { structuredQuery, aggregations: [{ alias: 'total', count: {} }] } }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error(`Count failed (${response.status})`);
  const rows = await response.json();
  return Number(rows[0].result.aggregateFields.total.integerValue);
}

/**
 * Every pupil who is not an alumnus, sorted by name, without downloading the alumni.
 * Returns something that behaves like a database snapshot (docs, size, empty, forEach).
 *
 * Graduates have no class, so it reads pupils who have a class, plus pupils marked
 * "active" (restored from alumni and waiting for a class). The headcount is then
 * checked. If anyone is missing (for example a very old record with neither), it
 * reads the whole collection instead, so no pupil is ever left out.
 */
async function getOnRollPupils() {
  const pupils = db.collection('pupils');
  const found = new Map();
  const keep = snap => snap.docs.forEach(d => { if (d.data().status !== 'alumni') found.set(d.id, d); });
  let complete = false;

  try {
    const [inClass, active, total, alumni] = await Promise.all([
      pupils.where('class.id', '>', '').get(),
      pupils.where('status', '==', 'active').get(),
      countDocs('pupils'),
      countDocs('pupils', 'status', 'alumni')
    ]);
    keep(inClass);
    keep(active);
    complete = found.size >= total - alumni;
  } catch (error) {
    console.warn('Could not use the short pupil read:', error.message);
  }
  if (!complete) {
    const before = new Set(found.keys());
    keep(await pupils.get());
    // Names the records that force the full read, so they can be given a class
    const odd = [...found.values()].filter(d => !before.has(d.id)).map(d => d.data().name || d.id);
    if (odd.length) console.warn('Pupils with no class (give them one to keep exports fast):', odd.join(', '));
  }

  const docs = [...found.values()]
    .sort((a, b) => String(a.data().name || '').localeCompare(String(b.data().name || '')));
  return { docs, size: docs.length, empty: !docs.length, forEach: fn => docs.forEach(fn) };
}
window.getOnRollPupils = getOnRollPupils;

/* ========================================
   CLASS TEACHERS
   The class decides who a pupil's teacher is. The teacher name saved on a
   pupil is only a copy and can be out of date.
======================================== */

/** Today's teacher of one class. Returns { id, name }, both '' when there is none. */
async function resolveClassTeacher(classData) {
  const id = classData?.teacherId || '';
  if (!id) return { id: '', name: '' };
  const teacher = await db.collection('teachers').doc(id).get();
  return teacher.exists ? { id, name: teacher.data().name || '' } : { id: '', name: '' };
}

/** Returns a function that gives any pupil record its current class teacher. */
async function getTeacherResolver() {
  const [classSnap, teacherSnap] = await Promise.all([
    db.collection('classes').get(),
    db.collection('teachers').get()
  ]);
  const names = new Map(teacherSnap.docs.map(d => [d.id, d.data().name || '']));
  const byId = new Map(), byName = new Map();
  classSnap.docs.forEach(d => {
    const cls = d.data();
    const teacher = names.has(cls.teacherId)
      ? { id: cls.teacherId, name: names.get(cls.teacherId) }
      : { id: '', name: '' };
    byId.set(d.id, teacher);
    byName.set(cls.name, teacher);
  });
  return pupil => {
    const cls = pupil.class;
    const teacher = (cls && typeof cls === 'object' ? byId.get(cls.id) : byName.get(cls)) || { id: '', name: '' };
    return { ...pupil, assignedTeacher: { ...teacher } };
  };
}
window.getTeacherResolver = getTeacherResolver;

/**
 * After a teacher is renamed or deleted, update the copies of their name
 * on their classes and on the pupils in those classes.
 */
async function syncTeacherCopies(teacherId) {
  const [teacher, classSnap] = await Promise.all([
    db.collection('teachers').doc(teacherId).get(),
    db.collection('classes').where('teacherId', '==', teacherId).get()
  ]);
  const name = teacher.exists ? (teacher.data().name || '') : '';
  const remove = firebase.firestore.FieldValue.delete();
  const stamp = firebase.firestore.FieldValue.serverTimestamp();
  const writes = [];

  for (const cls of classSnap.docs) {
    const pupils = await db.collection('pupils').where('class.id', '==', cls.id).get();
    pupils.docs.forEach(p => {
      const saved = p.data().assignedTeacher || {};
      const id = teacher.exists ? teacherId : '';
      const shown = teacher.exists ? name : '-';
      if (saved.id === id && saved.name === shown) return;
      writes.push([p.ref, { 'assignedTeacher.id': id, 'assignedTeacher.name': shown, updatedAt: stamp }]);
    });
    if (!teacher.exists) {
      writes.push([cls.ref, { teacherId: remove, teacherName: remove, updatedAt: stamp }]);
    } else if (cls.data().teacherName !== name) {
      writes.push([cls.ref, { teacherName: name, updatedAt: stamp }]);
    }
  }

  for (let i = 0; i < writes.length; i += 400) {
    const batch = db.batch();
    writes.slice(i, i + 400).forEach(([ref, data]) => batch.update(ref, data));
    await batch.commit();
  }
}

/* ======================================== 
   DASHBOARD STATS 
======================================== */
async function loadDashboardStats() {
  console.log('📊 Loading dashboard stats...');

  // Wait a bit for DOM to be ready
  await new Promise(resolve => setTimeout(resolve, 100));

  const teacherCount = document.getElementById('teacher-count');
  const pupilCount = document.getElementById('pupil-count');
  const classCount = document.getElementById('class-count');
  const announceCount = document.getElementById('announce-count');

  if (!teacherCount || !pupilCount || !classCount || !announceCount) {
    console.error('❌ Dashboard stat elements missing!');
    return;
  }

  const CACHE_KEY = 'fahmid_dashboard_stats_cache';
  const CACHE_MAX_AGE_MS = 5 * 60 * 1000; // 5 minutes

  // Show cached numbers immediately (if we have any and they're not too old)
  let cachedStats = null;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      cachedStats = JSON.parse(raw);
      const age = Date.now() - (cachedStats.savedAt || 0);
      if (age < CACHE_MAX_AGE_MS) {
        teacherCount.textContent = cachedStats.teachers;
        pupilCount.textContent = cachedStats.pupils;
        classCount.textContent = cachedStats.classes;
        announceCount.textContent = cachedStats.announcements;
        console.log('✓ Dashboard stats shown from cache while fresh data loads...');
      } else {
        cachedStats = null; // too old — treat as if there's no cache
      }
    }
  } catch (e) {
    console.warn('⚠️ Could not read dashboard stats cache:', e.message);
    cachedStats = null;
  }

  // With nothing cached, the skeleton placeholders already in admin.html stay until the totals arrive.

  try {
    // Ask the database for the totals. Nothing is downloaded unless counting fails.
    const count = (name, field, value) => countDocs(name, field, value).catch(async error => {
      console.warn(`Count unavailable for ${name}, reading records instead:`, error.message);
      const query = field ? db.collection(name).where(field, '==', value) : db.collection(name);
      return (await query.get()).size;
    });

    const [teachers, allPupils, alumni, classes, announcements] = await Promise.all([
      count('teachers'),
      count('pupils'),
      count('pupils', 'status', 'alumni'),
      count('classes'),
      count('announcements')
    ]);

    const freshStats = {
      teachers,
      pupils: allPupils - alumni,
      classes,
      announcements,
      savedAt: Date.now()
    };

    if (!cachedStats || cachedStats.teachers !== freshStats.teachers) {
      teacherCount.textContent = freshStats.teachers;
    }
    if (!cachedStats || cachedStats.pupils !== freshStats.pupils) {
      pupilCount.textContent = freshStats.pupils;
    }
    if (!cachedStats || cachedStats.classes !== freshStats.classes) {
      classCount.textContent = freshStats.classes;
    }
    if (!cachedStats || cachedStats.announcements !== freshStats.announcements) {
      announceCount.textContent = freshStats.announcements;
    }

    // Save the fresh numbers for next time
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(freshStats));
    } catch (e) {
      console.warn('⚠️ Could not save dashboard stats cache:', e.message);
    }

    console.log(`Dashboard stats loaded: ${freshStats.pupils} active pupils (${alumni} alumni)`);

  } catch (error) {
    console.error('❌ Error loading dashboard stats:', error);
    window.showToast?.('Failed to load dashboard statistics', 'danger');

    if (!cachedStats) {
      teacherCount.textContent = '!';
      pupilCount.textContent = '!';
      classCount.textContent = '!';
      announceCount.textContent = '!';
    }
  }
}

/* ======================================== 
   TEACHERS MANAGEMENT 
======================================== */
/**
 * Hides a section's list while its form is open, then returns the admin to the
 * same place in the list when the form closes.
 */
function setFormOpen(sectionId, open) {
  const section = document.getElementById(sectionId);
  if (!section || section.classList.contains('is-form-open') === open) return;
  if (open) section.dataset.listScroll = window.scrollY;
  section.classList.toggle('is-form-open', open);
  window.scrollTo(0, open ? 0 : Number(section.dataset.listScroll) || 0);
}

function showTeacherForm() {
  const form = document.getElementById('teacher-form');
  if (!form) return;

  // Reset form and hidden id
  document.getElementById('add-teacher-form').reset();
  document.getElementById('teacher-id').value = '';
  document.getElementById('teacher-form-title').innerHTML = '<i data-lucide="user-plus" style="width:16px;height:16px;"></i> Add New Teacher';
  document.getElementById('save-teacher-btn').textContent = 'Save Teacher';

  // Set today as default date joined
  const dateJoinedInput = document.getElementById('teacher-date-joined');
  if (dateJoinedInput && !dateJoinedInput.value) {
    dateJoinedInput.value = new Date().toISOString().split('T')[0];
  }

  // Show credentials section (new teacher mode)
  const credentialsSection = document.getElementById('teacher-credentials-section');
  if (credentialsSection) credentialsSection.style.display = 'block';

  // Reset password field to required
  const passwordField = document.getElementById('teacher-password');
  if (passwordField) {
    passwordField.setAttribute('required', '');
    passwordField.value = '';
  }

  // Reset email to editable
  const emailField = document.getElementById('teacher-email');
  if (emailField) {
    emailField.removeAttribute('readonly');
    emailField.style.background = '';
    emailField.style.color = '';
  }

  // Hide the edit-mode note if present
  const editNote = document.getElementById('teacher-credentials-edit-note');
  if (editNote) editNote.style.display = 'none';

  setFormOpen('teachers', true);
  form.style.display = 'block';
  document.getElementById('teacher-name')?.focus();

  if (typeof lucide !== 'undefined') lucide.createIcons();
}

function cancelTeacherForm() {
  document.getElementById('teacher-form').style.display = 'none';
  setFormOpen('teachers', false);
  document.getElementById('add-teacher-form').reset();
  document.getElementById('teacher-id').value = '';
  document.getElementById('teacher-form-title').innerHTML = '<i data-lucide="user-plus" style="width:16px;height:16px;"></i> Add New Teacher';
  document.getElementById('save-teacher-btn').textContent = 'Save Teacher';

  // Reset credentials section to default state
  const credentialsSection = document.getElementById('teacher-credentials-section');
  if (credentialsSection) credentialsSection.style.display = 'block';

  const passwordField = document.getElementById('teacher-password');
  if (passwordField) passwordField.setAttribute('required', '');

  const emailField = document.getElementById('teacher-email');
  if (emailField) {
    emailField.removeAttribute('readonly');
    emailField.style.background = '';
    emailField.style.color = '';
  }

  const editNote = document.getElementById('teacher-credentials-edit-note');
  if (editNote) editNote.style.display = 'none';
}

/* =====================================================
   TEACHER FORM HANDLER
===================================================== */

document.addEventListener('DOMContentLoaded', () => {
  console.log('📝 Setting up teacher form handler...');

  const teacherForm = document.getElementById('add-teacher-form');

  if (!teacherForm) {
    console.warn('⚠️ Teacher form not found');
    return;
  }

  // Remove old handlers by cloning
  const newTeacherForm = teacherForm.cloneNode(true);
  teacherForm.parentNode.replaceChild(newTeacherForm, teacherForm);

  const freshForm = document.getElementById('add-teacher-form');

  freshForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    e.stopPropagation();

    console.log('🎯 Teacher form submitted');

    const teacherId  = document.getElementById('teacher-id')?.value;
    const name       = document.getElementById('teacher-name')?.value.trim();
    const gender     = document.getElementById('teacher-gender')?.value;
    const dob        = document.getElementById('teacher-dob')?.value || '';
    const contact    = document.getElementById('teacher-contact')?.value.trim() || '';
    const address    = document.getElementById('teacher-address')?.value.trim() || '';
    const employeeId = document.getElementById('teacher-employee-id')?.value.trim() || '';
    const dateJoined = document.getElementById('teacher-date-joined')?.value || '';
    const roleTitle  = document.getElementById('teacher-role-title')?.value || 'Class Teacher';
    const status     = document.getElementById('teacher-status')?.value || 'Active';
    const qualification   = document.getElementById('teacher-qualification')?.value || '';
    const specialization  = document.getElementById('teacher-specialization')?.value.trim() || '';
    const notes      = document.getElementById('teacher-notes')?.value.trim() || '';
    const email      = document.getElementById('teacher-email')?.value.trim();
    const tempPassword = document.getElementById('teacher-password')?.value;

    // Validation
    if (!name || !gender || !dateJoined || !email) {
      window.showToast?.('Full Name, Gender, Date Joined, and Email are required.', 'warning');
      return;
    }

    if (!teacherId && !tempPassword) {
      window.showToast?.('Temporary password is required for new teachers.', 'warning');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      window.showToast?.('Please enter a valid email address', 'warning');
      return;
    }

    const submitBtn = freshForm.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span class="btn-loading">Saving...</span>';
    }

    try {
      const teacherData = {
        name,
        gender,
        dob,
        contact,
        address,
        employeeId,
        dateJoined,
        roleTitle,
        status,
        qualification,
        specialization,
        notes,
        email,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      };

      if (teacherId) {
        console.log(`📝 Updating teacher: ${teacherId}`);

        await db.collection('teachers').doc(teacherId).update(teacherData);
        // Suspended and Resigned teachers are shut out by the database rules and the school server.
        await db.collection('users').doc(teacherId).set({ blocked: ['Suspended', 'Resigned'].includes(status) }, { merge: true });

        try {
          await syncTeacherCopies(teacherId);
          window.showToast?.(`Teacher "${name}" updated successfully`, 'success');
        } catch (syncError) {
          console.warn('Teacher saved, but classes were not updated:', syncError.message);
          window.showToast?.('Teacher saved, but their class records were not updated. Save the teacher again.', 'warning', 8000);
        }

      } else {
        // ── CREATE NEW TEACHER ────────────────────────────────────
        console.log(`🚀 Creating new teacher: ${name} (${email})`);

        // Check for duplicate email
        const existingUsers = await db.collection('users').where('email', '==', email).get();
        if (!existingUsers.empty) {
          window.showToast?.('This email is already registered', 'warning');
          return;
        }

        if (typeof window.createSecondaryUser !== 'function') {
          throw new Error('User creation system not ready. Please refresh the page and try again.');
        }

        const uid = await window.createSecondaryUser(email, tempPassword, 'teacher');
        if (!uid) throw new Error('User creation returned no UID');

        console.log(`✓ User account created: ${uid}`);

        // The server already created the "users" record. Save the teacher profile;
        // if that fails, remove the new account so nothing is left half-made.
        try {
          teacherData.createdAt = firebase.firestore.FieldValue.serverTimestamp();
          await db.collection('teachers').doc(uid).set(teacherData);
          if (['Suspended', 'Resigned'].includes(status)) {
            await db.collection('users').doc(uid).set({ blocked: true }, { merge: true });
          }
        } catch (profileError) {
          await window.rollbackNewUser(uid, 'teacher');
          throw profileError;
        }

        console.log('✓ Teacher profile created');

        window.showToast?.(
          `✓ Teacher "${name}" added successfully!\n\nPassword reset email sent to ${email}`,
          'success',
          6000
        );
      }

      freshForm.reset();
      document.getElementById('teacher-id').value = '';
      document.getElementById('teacher-form').style.display = 'none';
      setFormOpen('teachers', false);

      await loadTeachers();
      await loadDashboardStats();

    } catch (error) {
      console.error('❌ TEACHER SAVE FAILED:', error);

      let errorMessage = teacherId ? 'Failed to update teacher' : 'Failed to add teacher';
      if (error.code === 'auth/email-already-in-use') {
        errorMessage = 'This email is already registered';
      } else if (error.code === 'auth/invalid-email') {
        errorMessage = 'Invalid email address';
      } else if (error.code === 'auth/weak-password') {
        errorMessage = 'Password should be at least 6 characters';
      } else if (error.message) {
        errorMessage = error.message;
      }

      window.showToast?.(errorMessage, 'danger', 5000);

    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = teacherId ? 'Update Teacher' : 'Save Teacher';
      }
    }
  });

  console.log('✅ Teacher form handler registered');
});

/* =====================================================
   CRITICAL FIX #4: PUPIL FORM HANDLER
   Same improvements as teacher form
===================================================== */

document.addEventListener('DOMContentLoaded', () => {
  console.log('📝 Setting up pupil form handler...');
  
  const pupilForm = document.getElementById('add-pupil-form');
  
  if (!pupilForm) {
    console.warn('⚠️ Pupil form not found');
    return;
  }
  
  // Remove old handlers by cloning
  const newPupilForm = pupilForm.cloneNode(true);
  pupilForm.parentNode.replaceChild(newPupilForm, pupilForm);
  
  const freshForm = document.getElementById('add-pupil-form');
  
  freshForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    
    console.log('🎯 Pupil form submitted');
    
    // Get form values
    const pupilId = document.getElementById('pupil-id')?.value;

    // Read the three name boxes and combine them into the
    // same "name" field the rest of the system already expects.
    const firstName = document.getElementById('pupil-first-name')?.value.trim() || '';
    const middleName = document.getElementById('pupil-middle-name')?.value.trim() || '';
    const lastName = document.getElementById('pupil-last-name')?.value.trim() || '';
    const name = window.combinePupilName(firstName, middleName, lastName);

    const admissionNo = document.getElementById('pupil-admission-no')?.value.trim();
    const classId = document.getElementById('pupil-class')?.value;
    const email = document.getElementById('pupil-email')?.value.trim();
    const password = document.getElementById('pupil-password')?.value;

    // Religion — used to filter out the mismatched Religious Studies subject
    const religion = document.getElementById('pupil-religion')?.value || '';
    
    // Validation
    if (!firstName || !lastName || !classId) {
      console.warn('⚠️ Form validation failed');
      window.showToast?.('First name, last name, and class are required', 'warning');
      return;
    }
    
    // For new pupils, email and password are required
    if (!pupilId && (!email || !password)) {
      console.warn('⚠️ Email and password required for new pupils');
      window.showToast?.('Email and password required for new pupils', 'warning');
      return;
    }
    
    console.log(`📋 ${pupilId ? 'Updating' : 'Creating'} pupil: ${name}`);
    
    // Validate email format if provided
    if (email) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        console.warn('⚠️ Invalid email format');
        window.showToast?.('Please enter a valid email address', 'warning');
        return;
      }
    }
    
    // Check for duplicate admission number
    if (admissionNo) {
      try {
        const duplicateSnap = await db.collection('pupils')
          .where('admissionNo', '==', admissionNo)
          .limit(1)
          .get();
        
        if (!duplicateSnap.empty) {
          const existingPupilId = duplicateSnap.docs[0].id;
          
          if (!pupilId || pupilId !== existingPupilId) {
            console.warn('⚠️ Duplicate admission number');
            window.showToast?.(
              `Admission number "${admissionNo}" is already assigned`,
              'danger',
              5000
            );
            return;
          }
        }
      } catch (error) {
        console.error('Error checking admission number:', error);
      }
    }
    
    // Get submit button
    const submitBtn = freshForm.querySelector('button[type="submit"]');
    
    // Disable button and show loading
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span class="btn-loading">Saving pupil...</span>';
    }
    
    try {
      // Get current session settings (needed for admissionTerm/admissionSession defaults)
      const settings = await window.getCurrentSettings();

      // Get class details
      const classDoc = await db.collection('classes').doc(classId).get();
      
      if (!classDoc.exists) {
        throw new Error('Selected class not found');
      }
      
      const classData = classDoc.data();
      
      // Get teacher info
      const { id: teacherId, name: teacherName } = await resolveClassTeacher(classData);

      // Filter class subjects by this pupil's religion so they never get
      // assigned the Religious Studies subject that doesn't match their faith.
      const rawClassSubjects = Array.isArray(classData.subjects) ? classData.subjects : [];
      const filteredSubjects = window.filterSubjectsByReligion
        ? window.filterSubjectsByReligion(rawClassSubjects, religion)
        : rawClassSubjects;
      
      // Existing record (when editing) so admission / exit session are preserved correctly
      let existingPupil = null;
      if (pupilId) {
        const existingSnap = await db.collection('pupils').doc(pupilId).get();
        if (existingSnap.exists) existingPupil = existingSnap.data();
      }

      // Build pupil data
      const pupilData = {
          admissionNo,
          name,
          firstName,
          middleName,
          lastName,
          dob: document.getElementById('pupil-dob')?.value || '',
          gender: document.getElementById('pupil-gender')?.value || '',
          religion: religion,
          parentName: document.getElementById('pupil-parent-name')?.value.trim() || '',
          parentEmail: document.getElementById('pupil-parent-email')?.value.trim() || '',
          contact: document.getElementById('pupil-contact')?.value.trim() || '',
          address: document.getElementById('pupil-address')?.value.trim() || '',
          class: {
              id: classId,
              name: classData.name || 'Unknown Class'
          },
          subjects: filteredSubjects,
          assignedTeacher: {
              id: teacherId,
              name: teacherName
          },

          admissionTerm: document.getElementById('pupil-admission-term')?.value || settings.term || 'First Term',
          // Editing a pupil must never move their admission session to today's session,
          // or every earlier fee and arrear would disappear. Only a NEW pupil gets today's session.
          admissionSession: existingPupil ? (existingPupil.admissionSession || null) : (settings.session || null),
          exitTerm: document.getElementById('pupil-exit-term')?.value || 'Third Term',

          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      
      // Exit session: a pupil who leaves before Third Term must carry the session they leave in,
      // otherwise they would look enrolled in Term 1 and 2 of every later session.
      if (pupilData.exitTerm === 'Third Term') {
        pupilData.exitSession = null;
      } else if (existingPupil && existingPupil.exitSession && existingPupil.exitTerm === pupilData.exitTerm) {
        pupilData.exitSession = existingPupil.exitSession;
      } else {
        pupilData.exitSession = settings.session || null;
      }

      // Coming back after leaving: the terms in between must not suddenly be billed.
      if (existingPupil && existingPupil.exitSession &&
          (pupilData.exitSession !== existingPupil.exitSession || pupilData.exitTerm !== (existingPupil.exitTerm || 'Third Term'))) {
        const away = window.finance.awayPeriod(existingPupil.exitSession, existingPupil.exitTerm || 'Third Term',
          (await db.collection('settings').doc('current').get()).data() || {});
        if (away && confirm(
          `${name} was marked as having left after ${existingPupil.exitTerm}, ${existingPupil.exitSession}.\n\n` +
          `Were they away from ${away.fromTerm} ${away.fromSession} to ${away.toTerm} ${away.toSession}?\n\n` +
          'OK = Yes, they were away. Do not bill those terms.\n' +
          'Cancel = No, they attended (the exit was a mistake). Bill those terms.')) {
          pupilData.awayPeriods = (existingPupil.awayPeriods || []).concat(away);
        }
      }

      // A changed adjustment starts from the term running now. Earlier terms keep what they had.
      const percent = parseFloat(document.getElementById('pupil-fee-adjustment-percent')?.value) || 0;
      const amount = parseFloat(document.getElementById('pupil-fee-adjustment-amount')?.value) || 0;
      let adjustmentFrom = null;
      if (existingPupil) {
        const now = (await db.collection('settings').doc('current').get()).data();
        if (!now || !window.finance.sessionStartYear(now.session) || !now.term) {
          throw new Error('Set the school session and term in Settings before editing pupils.');
        }
        const change = window.finance.adjustmentChange(existingPupil, percent, amount, now);
        Object.assign(pupilData, change);
        if (change.feeAdjustmentHistory) adjustmentFrom = `${now.term}, ${now.session}`;
      } else {
        pupilData.feeAdjustmentPercent = percent;
        pupilData.feeAdjustmentAmount = amount;
      }

      if (pupilId) {
        // UPDATE EXISTING PUPIL
        console.log(`📝 Updating pupil: ${pupilId}`);
        
        await db.collection('pupils').doc(pupilId).update(pupilData);
        
        console.log('✓ Pupil updated');
        window.showToast?.(`Pupil "${name}" updated successfully` +
          (adjustmentFrom ? `. The new fee adjustment applies from ${adjustmentFrom}.` : ''), 'success', 6000);

        // Bring this term's bill up to date (a new adjustment, class or exit term).
        try {
          await window.FahmidAPI.post('/finance/sync', { pupilIds: [pupilId], mode: 'rollover' });
        } catch (syncError) {
          console.warn('Pupil saved, but the term record was not refreshed:', syncError.message);
          window.showToast?.('Pupil saved. The fee record could not be updated just now; use "Migrate Arrears" in Fee Management.', 'warning', 8000);
        }
        
      } else {
        // CREATE NEW PUPIL
        console.log('🚀 Creating new pupil...');
        
        // Check for duplicate email
        const existingUsers = await db.collection('users')
          .where('email', '==', email)
          .get();
        
        if (!existingUsers.empty) {
          throw new Error('This email is already registered');
        }
        
        // CRITICAL: Check if createSecondaryUser exists
        if (typeof window.createSecondaryUser !== 'function') {
          throw new Error(
            'User creation system not ready. Please refresh the page and try again.'
          );
        }
        
        // Create user account
        console.log('📝 Calling createSecondaryUser...');
        const uid = await window.createSecondaryUser(email, password, 'pupil');
        
        if (!uid) {
          throw new Error('User creation returned no UID');
        }
        
        console.log(`✓ User account created: ${uid}`);
        
        // The server already created the "users" record. Save the pupil profile;
        // if that fails, remove the new account so nothing is left half-made.
        pupilData.email = email;
        pupilData.createdAt = firebase.firestore.FieldValue.serverTimestamp();

        try {
          await db.collection('pupils').doc(uid).set(pupilData);
        } catch (profileError) {
          await window.rollbackNewUser(uid, 'pupil');
          throw profileError;
        }

        console.log('✓ Pupil profile created');

        // Create this pupil's payment record for the current term (done on the school server)
        try {
          await window.FahmidAPI.post('/finance/sync', { pupilIds: [uid], mode: 'ensure' });
        } catch (paymentError) {
          console.error('⚠️ Failed to auto-create payment record:', paymentError);
          // Do not throw: the pupil was created successfully. "Migrate Arrears" or the first payment will create it.
        }

        window.showToast?.(
          `✓ Pupil "${name}" added successfully!\n\nPassword reset email sent to ${email}`,
          'success',
          6000
        );
      }
      
      // Reset form and hide
      freshForm.reset();
      document.getElementById('pupil-form').style.display = 'none';
      setFormOpen('pupils', false);
      
      // Reload data
      await loadPupils();
      await loadDashboardStats();
      
    } catch (error) {
      console.error('❌ PUPIL SAVE FAILED:', error);
      console.error('Error details:', {
        code: error.code,
        message: error.message,
        stack: error.stack
      });
      
      // Handle specific errors
      let errorMessage = 'Failed to save pupil';
      
      if (error.code === 'auth/email-already-in-use') {
        errorMessage = 'This email is already registered';
      } else if (error.code === 'auth/invalid-email') {
        errorMessage = 'Invalid email address';
      } else if (error.code === 'auth/weak-password') {
        errorMessage = 'Password should be at least 6 characters';
      } else if (error.message) {
        errorMessage = error.message;
      }
      
      window.showToast?.(errorMessage, 'danger', 5000);
      
    } finally {
      // Re-enable button
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = pupilId ? 'Update Pupil' : 'Save Pupil';
      }
    }
  });
  
  console.log('✅ Pupil form handler registered');
});

// Global variable to store all teachers data
let allTeachersData = [];

const teachersLive = liveList(() => db.collection('teachers'), () => {
  showTeachers(true);
  showTeacherAssignments();
});

/** Draws the teacher list held in memory, keeping any search. */
function showTeachers(keepPage) {
  const tbody = document.getElementById('teachers-table');
  if (!tbody || !teachersLive.docs()) return;

  allTeachersData = teachersLive.docs().map(doc => ({ id: doc.id, ...doc.data() }))
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

  if (!allTeachersData.length) {
    AdminUI.showEmpty(tbody, {
      art: 'people',
      title: 'No teachers yet',
      desc: 'Teachers you register will appear here. Tap <strong>Add Teacher</strong> to add your first one.'
    });
    return;
  }
  filterTeachers(keepPage);
}

async function loadTeachers() {
  const tbody = document.getElementById('teachers-table');
  if (!tbody) return;

  if (!teachersLive.docs()) {
    AdminUI.clearPagination(tbody);
    tbody.innerHTML = '<tr><td colspan="5" class="table-loading">Loading teachers...</td></tr>';
  }

  try {
    await teachersLive.load();
    showTeachers(false);
  } catch (error) {
    console.error('Error loading teachers:', error);
    window.showToast?.('Failed to load teachers list. Check connection and try again.', 'danger');
    AdminUI.showError(tbody, {
      title: 'Could not load teachers',
      action: { label: 'Try again', act: 'loadTeachers', secondary: true }
    });
  }
}

/**
 * Render teachers table with pagination
 */
function renderTeachersTable(teachersData, keepPage) {
  const tbody = document.getElementById('teachers-table');
  if (!tbody) return;

  tbody.innerHTML = '';

  if (teachersData.length === 0) {
    AdminUI.showEmpty(tbody, {
      art: 'search',
      title: 'No teachers match your search',
      desc: 'Try a different name, email or status, or clear the search box.'
    });
    return;
  }

  paginateTable(teachersData, 'teachers-table', 20, (teacher, tbody) => {
    const statusColor = {
      'Active':     '#16a34a',
      'On Leave':   '#d97706',
      'Suspended':  '#dc2626',
      'Resigned':   '#64748b'
    }[teacher.status] || '#64748b';

    const statusBadge = teacher.status
      ? `<span style="background:${statusColor};color:white;padding:2px 8px;border-radius:999px;font-size:0.6875rem;font-weight:700;">${teacher.status}</span>`
      : '<span style="color:#94a3b8;">—</span>';

    const canDirectPublish = teacher.canDirectPublish === true;

    const toggleStyle = canDirectPublish
      ? 'background:#16a34a; color:white; border:none; padding:4px 10px; border-radius:999px; font-size:0.6875rem; font-weight:700; cursor:pointer;'
      : 'background:#e2e8f0; color:#64748b; border:none; padding:4px 10px; border-radius:999px; font-size:0.6875rem; font-weight:700; cursor:pointer;';

    const toggleLabel = canDirectPublish ? '✓ Enabled' : 'Disabled';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td data-label="Name"><strong>${teacher.name}</strong></td>
      <td data-label="Email">${teacher.email}</td>
      <td data-label="Role">${teacher.roleTitle || 'Class Teacher'}</td>
      <td data-label="Status">${statusBadge}</td>
      <td data-label="Direct Publish" style="text-align:center;">
        <button
          style="${toggleStyle}"
          data-on-click="toggleDirectPublish" data-args="${actArgs(teacher.id, canDirectPublish)}"
          title="${canDirectPublish ? 'Click to disable direct publishing of results' : 'Click to allow direct publishing of results without approval'}">
          ${toggleLabel}
        </button>
      </td>
      <td data-label="Actions">
        <button class="btn-small btn-primary" data-on-click="editTeacher" data-args="${actArgs(teacher.id)}">Edit</button>
        <button class="btn-small btn-danger" data-on-click="deleteItem" data-args="${actArgs("teachers", teacher.id)}">Delete</button>
      </td>
    `;
    tbody.appendChild(tr);
  }, { keepPage });
}

/**
 * Toggle a teacher's ability to publish results directly without admin approval.
 */
async function toggleDirectPublish(teacherId, currentValue) {
  const newValue = !currentValue;
  const action = newValue ? 'ENABLE' : 'DISABLE';

  const teacher = allTeachersData.find(t => t.id === teacherId);
  const teacherName = teacher ? teacher.name : 'this teacher';

  const confirmed = confirm(
    `${action} Direct Publishing for ${teacherName}?\n\n` +
    (newValue
      ? 'This teacher will be able to publish results DIRECTLY to pupils\nwithout waiting for your approval.\n\nUse this when you trust the teacher or are unavailable.'
      : 'This teacher will go back to the normal approval workflow.\nAll new submissions will require your approval before pupils can see results.')
  );

  if (!confirmed) return;

  try {
    await db.collection('teachers').doc(teacherId).update({
      canDirectPublish: newValue,
      directPublishUpdatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      directPublishUpdatedBy: auth.currentUser.uid
    });

    await db.collection('audit_log').add({
      action: newValue ? 'enable_direct_publish' : 'disable_direct_publish',
      collection: 'teachers',
      documentId: teacherId,
      changes: { teacherName, canDirectPublish: newValue },
      performedBy: auth.currentUser.uid,
      performedByEmail: auth.currentUser.email,
      timestamp: firebase.firestore.FieldValue.serverTimestamp(),
      userAgent: navigator.userAgent
    });

    window.showToast?.(
      `✓ Direct publishing ${newValue ? 'enabled' : 'disabled'} for ${teacherName}`,
      'success',
      5000
    );

    await loadTeachers();

  } catch (error) {
    console.error('Error toggling direct publish:', error);
    window.showToast?.('Failed to update teacher permission', 'danger');
  }
}

window.toggleDirectPublish = toggleDirectPublish;

async function editTeacher(uid) {
  const myToken = ++_teacherEditToken;
  try {
    console.log(`📝 Loading teacher for edit: ${uid}`);

    const doc = await db.collection('teachers').doc(uid).get();
    if (!doc.exists) throw new Error('Teacher not found');
    if (myToken !== _teacherEditToken) return; // a newer edit click superseded this one

    const data = doc.data();

    document.getElementById('teacher-id').value = uid;
    document.getElementById('teacher-name').value        = data.name || '';
    document.getElementById('teacher-gender').value      = data.gender || '';
    document.getElementById('teacher-dob').value         = data.dob || '';
    document.getElementById('teacher-contact').value     = data.contact || '';
    document.getElementById('teacher-address').value     = data.address || '';
    document.getElementById('teacher-employee-id').value = data.employeeId || '';
    document.getElementById('teacher-date-joined').value = data.dateJoined || '';
    document.getElementById('teacher-role-title').value  = data.roleTitle || 'Class Teacher';
    document.getElementById('teacher-status').value      = data.status || 'Active';
    document.getElementById('teacher-qualification').value  = data.qualification || '';
    document.getElementById('teacher-specialization').value = data.specialization || '';
    document.getElementById('teacher-notes').value       = data.notes || '';

    // --- EDIT MODE: handle credentials section ---
    const emailField = document.getElementById('teacher-email');
    if (emailField) {
      emailField.value = data.email || '';
      emailField.setAttribute('readonly', '');
      emailField.style.background = '#f1f5f9';
      emailField.style.color = '#64748b';
    }

    // Hide password field entirely — not needed when editing
    const credentialsSection = document.getElementById('teacher-credentials-section');
    if (credentialsSection) credentialsSection.style.display = 'none';

    // Show an informational note instead
    const editNote = document.getElementById('teacher-credentials-edit-note');
    if (editNote) {
      editNote.style.display = 'block';
      editNote.innerHTML = `
        <div style="padding:0.75rem 1rem; background:#eff6ff; border:1px solid #bfdbfe; border-radius:8px; font-size:0.8125rem; color:#1e40af; margin-bottom:0.5rem;">
          <strong>Login credentials cannot be changed here.</strong><br>
          Email: <strong>${data.email || 'Not set'}</strong><br>
          To reset the teacher's password, ask them to use "Forgot Password" on the login page.
        </div>
      `;
    }

    // Password not required when editing
    const passwordField = document.getElementById('teacher-password');
    if (passwordField) {
      passwordField.removeAttribute('required');
      passwordField.value = '';
    }

    document.getElementById('teacher-form-title').innerHTML = `<i data-lucide="pencil" style="width:16px;height:16px;"></i> Edit Teacher: ${data.name}`;
    document.getElementById('save-teacher-btn').textContent = 'Update Teacher';

    setFormOpen('teachers', true);
    document.getElementById('teacher-form').style.display = 'block';
    document.getElementById('teacher-name')?.focus();

    if (typeof lucide !== 'undefined') lucide.createIcons();

    window.scrollTo({ top: 0, behavior: 'smooth' });

  } catch (error) {
    console.error('❌ Error loading teacher for edit:', error);
    window.showToast?.('Failed to load teacher details for editing', 'danger');
  }
}

window.editTeacher = editTeacher;

/**
 * Export all teachers data to PDF
 */
async function exportTeachersPDF() {
  try {
    if (typeof window.jspdf === 'undefined') {
      window.showToast?.('PDF library not loaded. Please refresh the page.', 'danger');
      return;
    }

    window.showToast?.('Preparing teachers PDF...', 'info', 2000);

    const snapshot = await db.collection('teachers').orderBy('name').get();

    if (snapshot.empty) {
      window.showToast?.('No teachers found to export.', 'warning');
      return;
    }

    // Layout lives in js/pdf-directory.js
    const doc = await window.PdfDirectory.staff(snapshot.docs);
    doc.save(`Staff_Directory_${new Date().toISOString().split('T')[0]}.pdf`);

    window.showToast?.(`PDF exported: ${snapshot.size} teacher(s)`, 'success');

  } catch (error) {
    console.error('❌ Error exporting teachers PDF:', error);
    window.showToast?.('Failed to export PDF. Please try again.', 'danger');
  }
}

window.exportTeachersPDF = exportTeachersPDF;

/**
 * Filter teachers by search term
 */
function filterTeachers(keepPage) {
  const searchInput = document.getElementById('teachers-search');
  if (!searchInput) return;
  
  const searchTerm = searchInput.value.toLowerCase().trim();
  
  if (!searchTerm) {
    renderTeachersTable(allTeachersData, keepPage === true);
    const count = document.getElementById('teachers-search-count');
    if (count) count.textContent = '';
    return;
  }
  
  // Filter by name only
  const filtered = allTeachersData.filter(teacher => {
    const name = (teacher.name || '').toLowerCase();
    return name.includes(searchTerm);
  });
  
  console.log(`Teachers search: "${searchTerm}" → ${filtered.length} of ${allTeachersData.length} matches`);
  
  renderTeachersTable(filtered, keepPage === true);
  
  const countDisplay = document.getElementById('teachers-search-count');
  if (countDisplay) {
    countDisplay.textContent = filtered.length === allTeachersData.length 
      ? '' 
      : `Showing ${filtered.length} of ${allTeachersData.length}`;
  }
}

// Make functions globally available
window.filterTeachers = filterTeachers;
window.renderTeachersTable = renderTeachersTable;

/**
 * Generate a printable PDF of pupil login credentials (admission number + password)
 * Password format: surname + year of birth (e.g. ogunwale2015)
 */
async function generatePupilCredentialsPDF() {
  const btn = document.getElementById('generate-credentials-pdf-btn');

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="btn-loading">Generating PDF...</span>';
  }

  try {
    if (typeof window.jspdf === 'undefined') {
      window.showToast?.('PDF library not loaded. Please refresh the page.', 'danger');
      return;
    }

    window.showToast?.('Preparing pupil credentials PDF...', 'info', 2000);

    const pupilsSnap = await getOnRollPupils();

    if (pupilsSnap.empty) {
      window.showToast?.('No pupils found', 'warning');
      return;
    }

    const pupilsByClass = {};
    let skippedCount = 0;

    pupilsSnap.forEach(doc => {
      const data = doc.data();

      if (data.status === 'alumni' || data.isActive === false) return;

      let className = 'Unassigned';
      if (data.class) {
        if (typeof data.class === 'object' && data.class.name) {
          className = data.class.name;
        } else if (typeof data.class === 'string') {
          className = data.class;
        }
      }

      if (!data.admissionNo) {
        console.warn(`Skipping ${data.name || doc.id}: no admission number on file`);
        skippedCount++;
        return;
      }

      const nameParts = (data.name || '').trim().split(/\s+/).filter(Boolean);
      const surname = nameParts.length > 0 ? nameParts[nameParts.length - 1] : '';

      let birthYear = '';
      if (data.dob) {
        const match = String(data.dob).match(/(\d{4})/);
        if (match) birthYear = match[1];
      }

      if (!surname || !birthYear) {
        console.warn(`Skipping ${data.name || doc.id}: missing name or date of birth needed to build password`);
        skippedCount++;
        return;
      }

      const password = `${surname.toLowerCase().replace(/[^a-z]/g, '')}${birthYear}`;

      if (!pupilsByClass[className]) {
        pupilsByClass[className] = [];
      }

      pupilsByClass[className].push({
        name: data.name || 'Unknown',
        admissionNo: data.admissionNo,
        password
      });
    });

    const classNames = Object.keys(pupilsByClass);

    if (classNames.length === 0) {
      window.showToast?.(
        'No pupils with complete data (admission number, name, date of birth) were found.',
        'warning',
        6000
      );
      return;
    }

    let orderedClassNames = classNames.slice().sort((a, b) => a.localeCompare(b));

    try {
      if (window.classHierarchy && typeof window.classHierarchy.getHierarchy === 'function') {
        const hierarchy = await window.classHierarchy.getHierarchy();
        if (hierarchy && hierarchy.length > 0) {
          const hierarchyOrder = hierarchy.map(c => c.name);
          orderedClassNames = classNames.slice().sort((a, b) => {
            const ia = hierarchyOrder.indexOf(a);
            const ib = hierarchyOrder.indexOf(b);
            if (ia === -1 && ib === -1) return a.localeCompare(b);
            if (ia === -1) return 1;
            if (ib === -1) return -1;
            return ia - ib;
          });
        }
      }
    } catch (e) {
      console.warn('Could not load class hierarchy for sorting, using alphabetical order:', e.message);
    }

    await PdfBrand.load();
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    PdfBrand.apply(doc);

    const pageWidth = 210;
    const pageHeight = 297;
    const margin = 10;

    const cardWidth = 88;
    const cardHeight = 42;
    const gapX = 4;
    const gapY = 4;
    const headerHeight = 14;

    const usableWidth = pageWidth - margin * 2;
    const cols = Math.max(1, Math.floor((usableWidth + gapX) / (cardWidth + gapX)));

    const usableHeightForCards = pageHeight - margin * 2 - headerHeight;
    const rows = Math.max(1, Math.floor((usableHeightForCards + gapY) / (cardHeight + gapY)));

    function drawClassHeader(className, pupilCount) {
      doc.setFillColor(...PdfBrand.INK);
      doc.rect(margin, margin, usableWidth, headerHeight - 4, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(12);
      doc.setFont('helvetica', 'bold');
      doc.text(className, margin + 4, margin + 8);
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.text(`${pupilCount} pupil${pupilCount !== 1 ? 's' : ''}`, pageWidth - margin - 4, margin + 8, { align: 'right' });
      doc.setTextColor(0, 0, 0);
    }

    function drawCard(x, y, pupil) {
      doc.setDrawColor(200, 200, 200);
      doc.setLineWidth(0.3);
      doc.roundedRect(x, y, cardWidth, cardHeight, 2, 2, 'S');

      // School name header
      doc.setFontSize(6.5);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...PdfBrand.BRAND);
      doc.text('FAHMID NURSERY & PRIMARY SCHOOL', x + cardWidth / 2, y + 5, { align: 'center' });

      doc.setDrawColor(230, 230, 230);
      doc.setLineWidth(0.2);
      doc.line(x + 4, y + 7, x + cardWidth - 4, y + 7);

      // Pupil name (wraps up to 2 lines if long)
      doc.setFontSize(10.5);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...PdfBrand.TEXT);
      const nameLines = doc.splitTextToSize(pupil.name, cardWidth - 8);
      doc.text(nameLines, x + cardWidth / 2, y + 13, { align: 'center' });

      const nameBlockHeight = nameLines.length * 4.5;
      let cursorY = y + 13 + nameBlockHeight + 2;

      // Admission number
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...PdfBrand.MUTED);
      doc.text('Admission No:', x + 5, cursorY);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...PdfBrand.TEXT);
      doc.text(pupil.admissionNo, x + cardWidth - 5, cursorY, { align: 'right' });

      cursorY += 6;

      // Password
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...PdfBrand.MUTED);
      doc.text('Password:', x + 5, cursorY);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...PdfBrand.OK);
      doc.text(pupil.password, x + cardWidth - 5, cursorY, { align: 'right' });

      // Footer separator 
      const footerLineY = y + cardHeight - 9;
      const footerTextY = y + cardHeight - 4;

      doc.setDrawColor(230, 230, 230);
      doc.setLineWidth(0.2);
      doc.line(x + 4, footerLineY, x + cardWidth - 4, footerLineY);

      // Website — the call to action for parents
      doc.setFontSize(7);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...PdfBrand.BRAND);
      doc.text('Visit www.fahmidschool.com.ng/login for portal access', x + cardWidth / 2, footerTextY, { align: 'center' });

      doc.setTextColor(0, 0, 0);
    }

    let totalPupilsPrinted = 0;
    let isFirstPageOverall = true;

    orderedClassNames.forEach(className => {
      const pupils = pupilsByClass[className];
      let indexInClass = 0;

      while (indexInClass < pupils.length) {
        if (!isFirstPageOverall) {
          doc.addPage();
        }
        isFirstPageOverall = false;

        drawClassHeader(className, pupils.length);

        const pageStartY = margin + headerHeight;

        for (let r = 0; r < rows && indexInClass < pupils.length; r++) {
          for (let c = 0; c < cols && indexInClass < pupils.length; c++) {
            const x = margin + c * (cardWidth + gapX);
            const y = pageStartY + r * (cardHeight + gapY);
            drawCard(x, y, pupils[indexInClass]);
            indexInClass++;
            totalPupilsPrinted++;
          }
        }
      }
    });

    doc.save(`Pupil_Login_Credentials_${new Date().toISOString().split('T')[0]}.pdf`);

    let message = `Credentials PDF generated for ${totalPupilsPrinted} pupil(s) across ${orderedClassNames.length} class(es).`;
    if (skippedCount > 0) {
      message += ` ${skippedCount} pupil(s) skipped due to missing admission number, name, or date of birth (see console for details).`;
    }

    window.showToast?.(message, skippedCount > 0 ? 'warning' : 'success', 8000);

  } catch (error) {
    console.error('Error generating pupil credentials PDF:', error);
    window.showToast?.('Failed to generate credentials PDF: ' + error.message, 'danger');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="key" style="width:15px;height:15px;"></i> Print Login Credentials';
      if (typeof lucide !== 'undefined') lucide.createIcons();
    }
  }
}

window.generatePupilCredentialsPDF = generatePupilCredentialsPDF;

/* ======================================== 
   PUPILS MANAGEMENT
======================================== */

async function showPupilForm(isEditing = false) {
  const form = document.getElementById('pupil-form');
  if (!form) return;

  // Populate class dropdown first
  await populateClassDropdown();

  if (!isEditing) {
    // New pupil mode: show credentials section
    const credentialsSection = document.getElementById('pupil-credentials-section');
    if (credentialsSection) credentialsSection.style.display = 'block';

    const passwordField = document.getElementById('pupil-password');
    if (passwordField) {
      passwordField.setAttribute('required', '');
      passwordField.value = '';
    }

    const emailField = document.getElementById('pupil-email');
    if (emailField) {
      emailField.removeAttribute('readonly');
      emailField.style.background = '';
      emailField.style.color = '';
      emailField.setAttribute('required', '');
    }

    const editNote = document.getElementById('pupil-credentials-edit-note');
    if (editNote) editNote.style.display = 'none';

    // A new pupil joins in the term the school is in now. Leaving this on First Term would
    // bill someone admitted later in the year for terms before they arrived.
    const admissionTermSelect = document.getElementById('pupil-admission-term');
    if (admissionTermSelect) {
      try {
        const settings = await window.getCurrentSettings(true);
        if (settings?.term) admissionTermSelect.value = settings.term;
      } catch (error) {
        console.warn('Could not read the current term for the new pupil form:', error);
      }
    }
  }
  // If isEditing=true, credentials state is already set by editPupil() before this call

  setFormOpen('pupils', true);
  form.style.display = 'block';
  document.getElementById('pupil-first-name')?.focus();
}

function cancelPupilForm() {
  document.getElementById('pupil-form').style.display = 'none';
  setFormOpen('pupils', false);
  document.getElementById('add-pupil-form').reset();
  document.getElementById('pupil-id').value = '';

  document.getElementById('pupil-form-title').textContent = 'Add / Edit Pupil';
  document.getElementById('save-pupil-btn').textContent = 'Save Pupil';

  // Reset credentials section back to new-pupil state
  const credentialsSection = document.getElementById('pupil-credentials-section');
  if (credentialsSection) credentialsSection.style.display = 'block';

  const passwordField = document.getElementById('pupil-password');
  if (passwordField) {
    passwordField.setAttribute('required', '');
    passwordField.value = '';
  }

  const emailField = document.getElementById('pupil-email');
  if (emailField) {
    emailField.value = '';
    emailField.removeAttribute('readonly');
    emailField.style.background = '';
    emailField.style.color = '';
    emailField.setAttribute('required', '');
  }

  const editNote = document.getElementById('pupil-credentials-edit-note');
  if (editNote) editNote.style.display = 'none';
}

/**
 * Load Pupils with Proper Event Delegation
 */
// Global variable to store all pupils data
let allPupilsData = [];
let pupilsSearchDebounceTimer = null;

/**
 * Load Pupils
 * The list holds everyone on roll and never downloads the alumni.
 */
let pupilsLive = makePupilsList();

/**
 * Live list of pupils on roll, sorted by name. It watches pupils who have a
 * class, plus pupils marked "active" (restored from alumni, waiting for a
 * class). If the headcount shows someone is missing, it watches the whole
 * collection instead, so nobody drops off the list.
 */
function makePupilsList() {
  let lists = [], ready = false, waiting = null;
  const watch = buildQuery => liveList(buildQuery, () => { if (ready) showPupils(true); });

  function docs() {
    if (!ready || lists.some(list => !list.docs())) return null;
    const found = new Map();
    lists.forEach(list => list.docs().forEach(d => { if (d.data().status !== 'alumni') found.set(d.id, d); }));
    return [...found.values()]
      .sort((a, b) => String(a.data().name || '').localeCompare(String(b.data().name || '')));
  }

  function reset() {
    lists.forEach(list => list.reset());
    lists = [];
    ready = false;
    waiting = null;
  }

  async function open() {
    reset();
    lists = [
      watch(() => db.collection('pupils').where('class.id', '>', '')),
      watch(() => db.collection('pupils').where('status', '==', 'active'))
    ];
    const expected = Promise.all([countDocs('pupils'), countDocs('pupils', 'status', 'alumni')])
      .then(([total, alumni]) => total - alumni)
      .catch(() => Infinity);                       // cannot count: read everything to be safe
    await Promise.all(lists.map(list => list.load()));
    ready = true;
    if (docs().length < await expected) {
      reset();
      lists = [watch(() => db.collection('pupils'))];
      await lists[0].load();
      ready = true;
    }
  }

  function load() {
    if (docs()) return Promise.resolve();
    if (!waiting) waiting = open().catch(error => { reset(); throw error; }).finally(() => { waiting = null; });
    return waiting;
  }

  return { load, reset, docs };
}

/** Draws the pupils held in memory. keepPlace keeps the page number and ticked rows. */
function showPupils(keepPlace) {
  const tbody = document.getElementById('pupils-table');
  const docs = pupilsLive.docs();
  if (!tbody || !docs) return;

  const ticked = keepPlace
    ? new Set([...tbody.querySelectorAll('.pupil-checkbox:checked')].map(box => box.dataset.pupilId))
    : new Set();

  allPupilsData = docs.map(doc => ({ id: doc.id, ...doc.data() }));

  const bulkActionsBar = document.getElementById('bulk-actions-bar');
  if (bulkActionsBar) bulkActionsBar.style.display = allPupilsData.length > 0 ? 'flex' : 'none';

  if (!docs.length) {
    AdminUI.showEmpty(tbody, {
      art: 'people',
      title: 'No pupils yet',
      desc: 'Pupils you register will appear here. Tap <strong>Add Pupil</strong> to add your first one.'
    });
  } else {
    const term = (document.getElementById('pupils-search')?.value || '').toLowerCase().trim();
    renderFilteredPupils(term, keepPlace);
    ticked.forEach(id => {
      const box = tbody.querySelector(`.pupil-checkbox[data-pupil-id="${id}"]`);
      if (box) box.checked = true;
    });
  }
  updateBulkActionButtons();
}

async function loadPupils() {
  const tbody = document.getElementById('pupils-table');
  if (!tbody) return;

  if (!pupilsLive.docs()) {
    AdminUI.clearPagination(tbody);
    tbody.innerHTML = '<tr><td colspan="7" class="table-loading">Loading pupils...</td></tr>';
  }
  try {
    await pupilsLive.load();
    showPupils(false);
    setupBulkActionsEventListeners();
    updateBulkActionButtons();
    if (document.getElementById('pupils-search')?.value.trim()) filterPupils();
  } catch (error) {
    console.error('Error loading pupils:', error);
    window.showToast?.('Failed to load pupils list. Check connection and try again.', 'danger');
    AdminUI.showError(tbody, {
      title: 'Could not load pupils',
      action: { label: 'Try again', act: 'loadPupils', secondary: true }
    });
  }
}

/**
 * Render pupils table with pagination
 */
function renderPupilsTable(pupilsData, keepPage) {
  const tbody = document.getElementById('pupils-table');
  if (!tbody) return;
  
  tbody.innerHTML = '';
  
  if (pupilsData.length === 0) {
    AdminUI.showEmpty(tbody, {
      art: 'search',
      title: 'No pupils match your search',
      desc: 'Try a different name, admission number or class, or clear the filters.'
    });
    return;
  }

  paginateTable(pupilsData, 'pupils-table', 20, (pupil, tbody) => {
    let className = '-';
    if (pupil.class) {
      if (typeof pupil.class === 'object' && pupil.class.name) {
        className = pupil.class.name;
      } else if (typeof pupil.class === 'string') {
        className = pupil.class;
      }
    }
    
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td data-label="Select" style="text-align:center;">
        <input type="checkbox" class="pupil-checkbox" data-pupil-id="${pupil.id}">
      </td>
      <td data-label="Name">${pupil.name}</td>
      <td data-label="Class">${className}</td>
      <td data-label="Gender">${pupil.gender || '-'}</td>
      <td data-label="Parent Name">${pupil.parentName || '-'}</td>
      <td data-label="Parent Contact">${pupil.contact || '-'}</td>
      <td data-label="Actions">
        <button class="btn-small btn-primary" data-on-click="editPupil" data-args="${actArgs(pupil.id)}">Edit</button>
        <button class="btn-small btn-danger" data-on-click="deleteItem" data-args="${actArgs("pupils", pupil.id)}">Delete</button>
      </td>
    `;
    tbody.appendChild(tr);
  }, { keepPage });
}

/**
 * Handles typing in the pupils search box. Everyone on roll is already in
 * memory, so searching needs no extra reads.
 */
function filterPupils() {
  const searchInput = document.getElementById('pupils-search');
  if (!searchInput) return;

  clearTimeout(pupilsSearchDebounceTimer);
  pupilsSearchDebounceTimer = setTimeout(() => {
    renderFilteredPupils(searchInput.value.toLowerCase().trim());
  }, 150);
}

/**
 * Filters the pupils currently held in memory (allPupilsData) and renders
 * the result.
 */
function renderFilteredPupils(searchTerm, keepPage) {
  if (!searchTerm) {
    renderPupilsTable(allPupilsData, keepPage);
    const countDisplay = document.getElementById('pupils-search-count');
    if (countDisplay) countDisplay.textContent = '';
    return;
  }

  const filtered = allPupilsData.filter(pupil => {
    const name = (pupil.name || '').toLowerCase();
    const admissionNo = (pupil.admissionNo || '').toLowerCase();
    return name.includes(searchTerm) || admissionNo.includes(searchTerm);
  });

  console.log(`Pupils search: "${searchTerm}" → ${filtered.length} of ${allPupilsData.length} pupils`);

  renderPupilsTable(filtered, keepPage);

  const countDisplay = document.getElementById('pupils-search-count');
  if (countDisplay) {
    countDisplay.textContent = filtered.length === allPupilsData.length
      ? ''
      : `Showing ${filtered.length} of ${allPupilsData.length} pupils`;
  }
}

// Make functions globally available
window.filterPupils = filterPupils;
window.renderPupilsTable = renderPupilsTable;
window.renderFilteredPupils = renderFilteredPupils;

/* =====================================================
   BULK OPERATIONS - COMPLETE IMPLEMENTATION
===================================================== */

/**
 * Setup bulk actions event listeners
 */
function setupBulkActionsEventListeners() {
  console.log('🔧 Setting up bulk actions event listeners...');
  
  // 1. Select All checkbox
  const selectAllCheckbox = document.getElementById('select-all-pupils');
  if (selectAllCheckbox) {
    const newSelectAll = selectAllCheckbox.cloneNode(true);
    selectAllCheckbox.parentNode.replaceChild(newSelectAll, selectAllCheckbox);
    
    newSelectAll.addEventListener('change', function() {
      const checkboxes = document.querySelectorAll('.pupil-checkbox');
      checkboxes.forEach(checkbox => { checkbox.checked = this.checked; });
      updateBulkActionButtons();
    });
  }
  
  // 2. Individual pupil checkboxes
  const tableContainer = document.querySelector('#pupils .table-container') 
    || document.getElementById('pupils-table')?.closest('.table-container')
    || document.getElementById('pupils-table')?.parentElement;
  
  if (tableContainer) {
    if (!tableContainer.dataset.bulkDelegationActive) {
      tableContainer.addEventListener('change', function(e) {
        if (e.target.classList.contains('pupil-checkbox')) {
          updateBulkActionButtons();
        }
      });
      tableContainer.dataset.bulkDelegationActive = 'true';
      console.log('✓ Bulk checkbox delegation attached to table container');
    }
  }
  
  // 3. Apply button
  const applyBtn = document.getElementById('apply-bulk-action-btn');
  if (applyBtn) {
    const newApplyBtn = applyBtn.cloneNode(true);
    applyBtn.parentNode.replaceChild(newApplyBtn, applyBtn);
    document.getElementById('apply-bulk-action-btn').addEventListener('click', applyBulkAction);
  }
  
  console.log('✅ Bulk actions event listeners setup complete');
}

window.setupBulkActionsEventListeners = setupBulkActionsEventListeners;

/**
 * Update bulk action buttons based on selection
 */
function updateBulkActionButtons() {
  const checkboxes = document.querySelectorAll('.pupil-checkbox:checked');
  const count = checkboxes.length;
  
  console.log(`📊 ${count} pupils selected`);
  
  const countDisplay = document.getElementById('selected-count');
  const actionSelect = document.getElementById('bulk-action-select');
  const applyBtn = document.getElementById('apply-bulk-action-btn');
  const selectAllCheckbox = document.getElementById('select-all-pupils');
  
  if (countDisplay) {
    countDisplay.textContent = `${count} selected`;
    countDisplay.style.fontWeight = count > 0 ? '600' : 'normal';
    countDisplay.style.color = count > 0 ? 'var(--color-primary)' : 'var(--color-gray-600)';
  }
  
  if (actionSelect) actionSelect.disabled = count === 0;
  if (applyBtn) applyBtn.disabled = count === 0;
  
  // Update "Select All" checkbox state
  const allCheckboxes = document.querySelectorAll('.pupil-checkbox');
  if (selectAllCheckbox && allCheckboxes.length > 0) {
    selectAllCheckbox.checked = count === allCheckboxes.length;
    selectAllCheckbox.indeterminate = count > 0 && count < allCheckboxes.length;
  }
}

/**
 * Apply bulk action to selected pupils
 */
async function applyBulkAction() {
  const action = document.getElementById('bulk-action-select')?.value;
  const checkboxes = document.querySelectorAll('.pupil-checkbox:checked');
  
  if (!action || checkboxes.length === 0) {
    window.showToast?.('Please select an action and at least one pupil', 'warning');
    return;
  }
  
  const selectedPupilIds = Array.from(checkboxes).map(cb => cb.dataset.pupilId);
  
  console.log(`Applying ${action} to ${selectedPupilIds.length} pupils`);
  
  switch(action) {
    case 'reassign-class':
      await bulkReassignClass(selectedPupilIds);
      break;
    case 'set-religion':
      await bulkSetReligion(selectedPupilIds);
      break;
    case 'delete':
      await bulkDeletePupils(selectedPupilIds);
      break;
    default:
      window.showToast?.('Invalid action selected', 'warning');
  }
}

/**
 * Bulk reassign pupils to a new class
 */
async function bulkReassignClass(pupilIds) {
  console.log(`📝 bulkReassignClass called with ${pupilIds.length} pupils`);
  
  try {
    // Get all classes
    const classesSnap = await db.collection('classes').orderBy('name').get();
    
    if (classesSnap.empty) {
      window.showToast?.('No classes available', 'warning');
      return;
    }
    
    // Build class options
    let classOptions = '<option value="">-- Select New Class --</option>';
    classesSnap.forEach(doc => {
      const data = doc.data();
      classOptions += `<option value="${doc.id}">${data.name}</option>`;
    });
    
    // Create modal with unique ID
    const modalId = 'bulk-reassign-modal-' + Date.now();
    const modal = document.createElement('div');
    modal.id = modalId;
    modal.style.cssText = 'position:fixed; top:0; left:0; right:0; bottom:0; background:rgba(0,0,0,0.5); display:flex; align-items:center; justify-content:center; z-index:10000;';
    modal.innerHTML = `
      <div style="background:white; padding:var(--space-2xl); border-radius:var(--radius-lg); max-width:500px; width:90%;">
        <h3 style="margin-top:0;">Reassign ${pupilIds.length} Pupil(s) to New Class</h3>
        <p style="color:var(--color-gray-600); margin-bottom:var(--space-lg);">
          Select the new class for the selected pupils. Their subjects and teacher will be updated automatically.
        </p>
        <select id="bulk-class-select-${modalId}" style="width:100%; padding:var(--space-sm); margin-bottom:var(--space-lg);">
          ${classOptions}
        </select>
        <div style="display:flex; gap:var(--space-md); justify-content:flex-end;">
          <button class="btn btn-secondary" data-action="cancel">Cancel</button>
          <button class="btn btn-primary" data-action="confirm">
            Reassign All
          </button>
        </div>
      </div>
    `;
    
    document.body.appendChild(modal);
    
    // Cleanup function
    const cleanup = () => {
      modal.remove();
      document.removeEventListener('keydown', escapeHandler);
      console.log('✓ Modal cleaned up');
    };
    
    // Escape key handler
    const escapeHandler = (e) => {
      if (e.key === 'Escape') cleanup();
    };
    document.addEventListener('keydown', escapeHandler);
    
    // Button handlers
    modal.querySelector('[data-action="cancel"]').onclick = cleanup;
    
    modal.querySelector('[data-action="confirm"]').onclick = async function() {
      const selectId = `bulk-class-select-${modalId}`;
      const newClassId = document.getElementById(selectId)?.value;
      
      if (!newClassId) {
        window.showToast?.('Please select a class', 'warning');
        return;
      }
      
      this.disabled = true;
      this.innerHTML = '<span class="btn-loading">Reassigning...</span>';
      
      try {
        // Get new class details
        const classDoc = await db.collection('classes').doc(newClassId).get();
        if (!classDoc.exists) {
          throw new Error('Class not found');
        }
        
        const classData = classDoc.data();
        
        // Get teacher info
        const { id: teacherId, name: teacherName } = await resolveClassTeacher(classData);
        
        // Batch update pupils (with proper chunking)
        const BATCH_SIZE = 450;
        let batch = db.batch();
        let count = 0;
        
        for (const pupilId of pupilIds) {
          const pupilRef = db.collection('pupils').doc(pupilId);

          let pupilReligion = '';
          try {
            const pupilSnap = await pupilRef.get();
            pupilReligion = pupilSnap.exists ? (pupilSnap.data().religion || '') : '';
          } catch (readError) {
            console.warn(`⚠️ Could not read religion for pupil ${pupilId}:`, readError.message);
          }

          const filteredSubjects = window.filterSubjectsByReligion
            ? window.filterSubjectsByReligion(classData.subjects || [], pupilReligion)
            : (classData.subjects || []);
          
          batch.update(pupilRef, {
            'class.id': newClassId,
            'class.name': classData.name,
            subjects: filteredSubjects,
            'assignedTeacher.id': teacherId,
            'assignedTeacher.name': teacherName,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
          });
          
          count++;
          
          if (count >= BATCH_SIZE) {
            await batch.commit();
            batch = db.batch();
            count = 0;
          }
        }
        
        if (count > 0) {
          await batch.commit();
        }
        
        window.showToast?.(
          `✓ Successfully reassigned ${pupilIds.length} pupil(s) to ${classData.name}`,
          'success',
          5000
        );

        // This term's bill follows the new class, as it does when one pupil is edited.
        try {
          window.finance.clearFeeCache();
          const res = await syncPupils(pupilIds, 'rollover');
          if (res.errors > 0) throw new Error(`${res.errors} pupil(s) not updated`);
        } catch (syncError) {
          console.warn('Pupils moved, but fee records were not refreshed:', syncError.message);
          window.showToast?.('Pupils moved. Their fee records could not be updated just now; use "Migrate Arrears" in Fee Management.', 'warning', 9000);
        }
        
        cleanup();
        await loadPupils();
        
      } catch (error) {
        console.error('Bulk reassign error:', error);
        window.showToast?.(`Failed to reassign pupils: ${error.message}`, 'danger');
        this.disabled = false;
        this.innerHTML = 'Reassign All';
      }
    };
    
  } catch (error) {
    console.error('Error in bulkReassignClass:', error);
    window.showToast?.('Failed to load classes', 'danger');
  }
}

/**
 * Bulk-set religion for selected pupils.
 */
async function bulkSetReligion(pupilIds) {
  console.log(`📝 bulkSetReligion called with ${pupilIds.length} pupils`);

  // Create modal
  const modalId = 'bulk-religion-modal-' + Date.now();
  const modal = document.createElement('div');
  modal.id = modalId;
  modal.style.cssText = 'position:fixed; top:0; left:0; right:0; bottom:0; background:rgba(0,0,0,0.5); display:flex; align-items:center; justify-content:center; z-index:10000;';
  modal.innerHTML = `
    <div style="background:white; padding:var(--space-2xl); border-radius:var(--radius-lg); max-width:500px; width:90%;">
      <h3 style="margin-top:0;">Set Religion for ${pupilIds.length} Pupil(s)</h3>
      <p style="color:var(--color-gray-600); margin-bottom:var(--space-lg);">
        This will set the religion for all selected pupils and automatically remove
        the mismatched Religious Studies subject (Christian/Islamic) from their subject list.
      </p>
      <select id="bulk-religion-select-${modalId}" style="width:100%; padding:var(--space-sm); margin-bottom:var(--space-lg);">
        <option value="">-- Select Religion --</option>
        <option value="Christian">Christian</option>
        <option value="Muslim">Muslim</option>
        <option value="Other">Other / Not Specified</option>
      </select>
      <div style="display:flex; gap:var(--space-md); justify-content:flex-end;">
        <button class="btn btn-secondary" data-action="cancel">Cancel</button>
        <button class="btn btn-primary" data-action="confirm">
          Apply to All
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  const cleanup = () => {
    modal.remove();
    document.removeEventListener('keydown', escapeHandler);
    console.log('✓ Modal cleaned up');
  };

  const escapeHandler = (e) => {
    if (e.key === 'Escape') cleanup();
  };
  document.addEventListener('keydown', escapeHandler);

  modal.querySelector('[data-action="cancel"]').onclick = cleanup;

  modal.querySelector('[data-action="confirm"]').onclick = async function() {
    const selectId = `bulk-religion-select-${modalId}`;
    const religion = document.getElementById(selectId)?.value;

    if (!religion) {
      window.showToast?.('Please select a religion', 'warning');
      return;
    }

    this.disabled = true;
    this.innerHTML = '<span class="btn-loading">Applying...</span>';

    try {
      // Cache class subject lists so we don't re-fetch the same class repeatedly
      const classSubjectsCache = {};

      async function getClassSubjects(classId) {
        if (!classId) return [];
        if (classSubjectsCache[classId]) return classSubjectsCache[classId];

        const classDoc = await db.collection('classes').doc(classId).get();
        const subjects = classDoc.exists && Array.isArray(classDoc.data().subjects)
          ? classDoc.data().subjects
          : [];

        classSubjectsCache[classId] = subjects;
        return subjects;
      }

      const BATCH_SIZE = 400;
      let batch = db.batch();
      let count = 0;
      let updatedCount = 0;
      let errorCount = 0;

      for (const pupilId of pupilIds) {
        try {
          const pupilDoc = await db.collection('pupils').doc(pupilId).get();
          if (!pupilDoc.exists) {
            console.warn(`⚠️ Pupil ${pupilId} not found, skipping`);
            errorCount++;
            continue;
          }

          const pupilData = pupilDoc.data();
          const classId = pupilData.class?.id || null;

          // Get the FULL master subject list from the pupil's class
          const masterSubjects = await getClassSubjects(classId);

          const filteredSubjects = window.filterSubjectsByReligion
            ? window.filterSubjectsByReligion(masterSubjects, religion)
            : masterSubjects;

          const pupilRef = db.collection('pupils').doc(pupilId);
          batch.update(pupilRef, {
            religion: religion,
            subjects: filteredSubjects,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
          });

          count++;
          updatedCount++;

          if (count >= BATCH_SIZE) {
            await batch.commit();
            batch = db.batch();
            count = 0;
          }

        } catch (pupilError) {
          console.error(`❌ Error processing pupil ${pupilId}:`, pupilError.message);
          errorCount++;
        }
      }

      if (count > 0) {
        await batch.commit();
      }

      const message = errorCount === 0
        ? `✓ Successfully set religion to "${religion}" for ${updatedCount} pupil(s).\n\nSubjects have been updated accordingly.`
        : `Updated ${updatedCount} pupil(s). ${errorCount} failed — check console.`;

      window.showToast?.(message, errorCount > 0 ? 'warning' : 'success', 6000);

      cleanup();
      await loadPupils();

    } catch (error) {
      console.error('Bulk set religion error:', error);
      window.showToast?.(`Failed to set religion: ${error.message}`, 'danger');
      this.disabled = false;
      this.innerHTML = 'Apply to All';
    }
  };
}

// Make globally available
window.bulkSetReligion = bulkSetReligion;

/**
 * Bulk delete selected pupils
 */
async function bulkDeletePupils(pupilIds) {
  const confirmation = confirm(
    `DELETE ${pupilIds.length} PUPIL(S)?\n\n` +
    `This will permanently delete:\n` +
    `• ${pupilIds.length} pupil record(s) and sign-in account(s)\n` +
    `• All associated results and drafts\n\n` +
    `Payment records and receipts are kept for the school's financial history.\n` +
    `A pupil who owes money from earlier terms, or has part-paid, will NOT be deleted.\n\n` +
    `This action CANNOT be undone!`
  );

  if (!confirmation) return;

  const confirmText = prompt('Type DELETE to confirm:');
  if (confirmText !== 'DELETE') {
    window.showToast?.('Deletion cancelled', 'info');
    return;
  }

  let deletedCount = 0;
  let errorCount = 0;

  try {
    for (const pupilId of pupilIds) {
      // ✅ Per-pupil isolation
      try {
        // The school server removes the sign-in account, the pupil profile and the user record.
        await window.FahmidAPI.post('/admin/delete-user', { uid: pupilId, kind: 'pupil' });

        // Remove their scores and drafts. Payment records and receipts are kept on purpose,
        // so the school's financial history stays complete.
        let batch = db.batch();
        let batchCount = 0;

        const flushIfNeeded = async () => {
          if (batchCount >= 400) {
            await batch.commit();
            batch = db.batch();
            batchCount = 0;
          }
        };

        const resultsSnap = await db.collection('results')
          .where('pupilId', '==', pupilId).get();
        resultsSnap.forEach(doc => { batch.delete(doc.ref); batchCount++; });
        await flushIfNeeded();

        const draftsSnap = await db.collection('results_draft')
          .where('pupilId', '==', pupilId).get();
        draftsSnap.forEach(doc => { batch.delete(doc.ref); batchCount++; });
        await flushIfNeeded();

        if (batchCount > 0) await batch.commit();

        deletedCount++;

      } catch (pupilError) {
        console.error(`❌ Error deleting pupil ${pupilId}:`, pupilError.message);
        errorCount++;
      }
    }

    const message = errorCount === 0
      ? `✓ Successfully deleted ${deletedCount} pupil(s) and all associated records`
      : `Deleted ${deletedCount} pupil(s). ${errorCount} failed — check console.`;

    window.showToast?.(message, errorCount > 0 ? 'warning' : 'success', 6000);

    await loadPupils();
    await loadDashboardStats();

  } catch (error) {
    console.error('Bulk delete error:', error);
    window.showToast?.(`Failed to complete deletion: ${error.message}`, 'danger');
  }
}

// Make ALL functions globally available
window.loadPupils = loadPupils;
window.setupBulkActionsEventListeners = setupBulkActionsEventListeners;
window.updateBulkActionButtons = updateBulkActionButtons;
window.applyBulkAction = applyBulkAction;
window.bulkReassignClass = bulkReassignClass;
window.bulkDeletePupils = bulkDeletePupils;

console.log('✅ Bulk operations module loaded and exposed globally');

async function editPupil(uid) {
  const myToken = ++_pupilEditToken;
  try {
    console.log(`📝 Loading pupil for edit: ${uid}`);

    const doc = await db.collection('pupils').doc(uid).get();
    if (!doc.exists) throw new Error('Pupil not found');
    if (myToken !== _pupilEditToken) return; // a newer edit click superseded this one

    const data = doc.data();

    // Set up credentials section BEFORE showPupilForm so it won't be overwritten
    const credentialsSection = document.getElementById('pupil-credentials-section');
    if (credentialsSection) credentialsSection.style.display = 'none';

    const editNote = document.getElementById('pupil-credentials-edit-note');
    if (editNote) {
      editNote.style.display = 'block';
      editNote.innerHTML = `
        <div style="padding:0.75rem 1rem; background:#eff6ff; border:1px solid #bfdbfe; border-radius:8px; font-size:0.8125rem; color:#1e40af; margin-bottom:0.5rem;">
          <strong>Login credentials cannot be changed here.</strong><br>
          Email: <strong>${data.email || 'Not set'}</strong><br>
          To reset the pupil's password, ask them to use "Forgot Password" on the login page.
        </div>
      `;
    }

    const passwordField = document.getElementById('pupil-password');
    if (passwordField) {
      passwordField.removeAttribute('required');
      passwordField.value = '';
    }

    const emailField = document.getElementById('pupil-email');
    if (emailField) {
      emailField.value = data.email || '';
      emailField.setAttribute('readonly', '');
      emailField.style.background = '#f1f5f9';
      emailField.style.color = '#64748b';
      emailField.removeAttribute('required');
    }

    if (myToken !== _pupilEditToken) return; // check again before touching the shared form

    // Now call showPupilForm with isEditing=true so it won't reset credentials
    await showPupilForm(true);

    if (myToken !== _pupilEditToken) return;

    // Populate all other fields after form is shown
    const classId = getClassIdFromPupilData(data.class);
    await populateClassDropdown(classId);

    if (myToken !== _pupilEditToken) return;

    document.getElementById('pupil-id').value = uid;

    // Populate the three name fields.
    const nameParts = (data.firstName && data.lastName)
      ? { firstName: data.firstName, middleName: data.middleName || '', lastName: data.lastName }
      : window.splitPupilName(data.name || '');

    document.getElementById('pupil-first-name').value = nameParts.firstName || '';
    document.getElementById('pupil-middle-name').value = nameParts.middleName || '';
    document.getElementById('pupil-last-name').value = nameParts.lastName || '';

    document.getElementById('pupil-admission-no').value = data.admissionNo || '';
    document.getElementById('pupil-dob').value = data.dob || '';
    document.getElementById('pupil-gender').value = data.gender || '';

    // Populate religion field (used for Religious Studies subject filtering)
    const religionField = document.getElementById('pupil-religion');
    if (religionField) religionField.value = data.religion || '';

    document.getElementById('pupil-parent-name').value = data.parentName || '';
    document.getElementById('pupil-parent-email').value = data.parentEmail || '';
    document.getElementById('pupil-contact').value = data.contact || '';
    document.getElementById('pupil-address').value = data.address || '';

    const classSelect = document.getElementById('pupil-class');
    if (classSelect && classId) {
      classSelect.value = classId;
      console.log('Class selected in dropdown:', classId);
    }

    const admissionTermSelect = document.getElementById('pupil-admission-term');
    const exitTermSelect = document.getElementById('pupil-exit-term');
    if (admissionTermSelect) admissionTermSelect.value = data.admissionTerm || 'First Term';
    if (exitTermSelect) exitTermSelect.value = data.exitTerm || 'Third Term';

    const percentInput = document.getElementById('pupil-fee-adjustment-percent');
    const amountInput = document.getElementById('pupil-fee-adjustment-amount');
    // Show what applies in the term running now.
    const now = await window.getCurrentSettings();
    const adjustment = window.finance.adjustmentFor(data, now.session, now.term);
    if (percentInput) percentInput.value = adjustment.percent;
    if (amountInput) amountInput.value = adjustment.amount;

    // Handle old-format class data
    if (!classId && data.class && typeof data.class === 'string') {
      const className = data.class;
      console.warn(`⚠️ Old class format detected: "${className}"`);

      const classesSnapshot = await db.collection('classes')
        .where('name', '==', className)
        .get();

      if (myToken !== _pupilEditToken) return;

      if (classesSnapshot.empty) {
        window.showToast?.(
          `Warning: Class "${className}" not found. Please select the correct class manually.`,
          'warning', 6000
        );
      } else if (classesSnapshot.size > 1) {
        window.showToast?.(
          `Multiple classes named "${className}" found. Please select the correct one manually.`,
          'warning', 10000
        );
        const cs = document.getElementById('pupil-class');
        if (cs) {
          cs.value = '';
          cs.style.background = '#fff3cd';
          cs.style.border = '2px solid #ffc107';
          cs.addEventListener('change', function removeHighlight() {
            this.style.background = '';
            this.style.border = '';
            this.removeEventListener('change', removeHighlight);
          });
        }
      } else {
        const matchedClassId = classesSnapshot.docs[0].id;
        const cs = document.getElementById('pupil-class');
        if (cs) cs.value = matchedClassId;
        window.showToast?.('Note: Old class data format detected. Saving will upgrade it.', 'info', 5000);
      }
    } else if (!classId) {
      const className = data.class?.name || data.class || 'Unknown';
      window.showToast?.(`Warning: Could not find class "${className}". Please select the correct class.`, 'warning', 6000);
    }

    document.getElementById('pupil-form-title').textContent = `Edit Pupil: ${data.name}`;
    document.getElementById('save-pupil-btn').textContent = 'Update Pupil';

    document.getElementById('pupil-first-name')?.focus();

    // Scroll to top of the page so the admin sees the edit form immediately
    // (mirrors the same behavior already present in editTeacher())
    window.scrollTo({ top: 0, behavior: 'smooth' });

    console.log('✅ Pupil form loaded successfully for editing');

  } catch (error) {
    console.error('❌ Error loading pupil for edit:', error);
    window.showToast?.('Failed to load pupil details for editing', 'danger');
  }
}

// Make globally available
window.editPupil = editPupil;

/* ======================================== 
   CLASSES MANAGEMENT 
======================================== */
function showClassForm() {
  const form = document.getElementById('class-form');
  if (form) {
    form.style.display = 'block';
    document.getElementById('class-name')?.focus();
  }
}

/**
 * Add Class with Duplicate Name Prevention
 */
async function addClass() {
  const className = document.getElementById('class-name')?.value.trim();
  
  if (!className) {
    window.showToast?.('Class name is required', 'warning');
    return;
  }
  
  // Check for duplicate class names (case-insensitive)
  try {
    const existing = (await classesLive.load()).map(doc => doc.data().name || '');
    if (existing.some(name => name.toLowerCase() === className.toLowerCase())) {
      window.showToast?.(`Class "${className}" already exists. Please use a unique name.`, 'warning', 5000);
      return;
    }
    
    // Create the class
    await db.collection('classes').add({
      name: className,
      subjects: [],
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      createdBy: auth.currentUser?.uid || 'unknown'
    });
    
    window.showToast?.('Class created successfully', 'success');
    document.getElementById('class-form').style.display = 'none';
    document.getElementById('class-name').value = '';
    loadClasses();
    loadDashboardStats();
    
  } catch (error) {
    console.error('Error adding class:', error);
    window.handleError(error, 'Failed to create class');
  }
}

// Kept up to date by the database, so revisiting a section costs no new reads.
// Shared by Classes, Subjects and Assign Teachers.
const classesLive = liveList(() => db.collection('classes'), () => {
  showClasses(true);
  showTeacherAssignments();
});
const subjectsLive = liveList(() => db.collection('subjects'), () => showSubjects(true));

/** Documents of a live list as plain objects, sorted by name. */
function byName(list) {
  return list.docs().map(doc => ({ id: doc.id, ...doc.data() }))
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

let classPupilCounts = new Map();

/**
 * Pupils per class, counted by the database (about 1 read per class) without
 * downloading them. Alumni have no class.id, so they are never counted.
 */
async function countPupilsByClass(classIds) {
  try {
    return new Map(await Promise.all(classIds.map(async id => [id, await countDocs('pupils', 'class.id', id)])));
  } catch (error) {
    // Fallback: read the pupils who are in a class (still skips alumni)
    console.warn('Count query unavailable, reading pupils instead:', error.message);
    const snap = await db.collection('pupils').where('class.id', '>', '').get();
    const counts = new Map(classIds.map(id => [id, 0]));
    snap.forEach(doc => {
      const id = doc.data().class?.id;
      if (counts.has(id)) counts.set(id, counts.get(id) + 1);
    });
    return counts;
  }
}

/** Draws the classes held in memory. */
function showClasses(keepPage) {
  const tbody = document.getElementById('classes-table');
  if (!tbody || !classesLive.docs()) return;

  const classes = byName(classesLive);
  if (!classes.length) {
    AdminUI.showEmpty(tbody, {
      art: 'classes',
      title: 'No classes yet',
      desc: 'Tap <strong>Add Class</strong> to create your first one. Pupils, subjects and teachers are all organised by class.'
    });
    return;
  }

  paginateTable(classes, 'classes-table', 20, (classItem, tbody) => {
    const subjects = classItem.subjects || [];
    const subjectList = subjects.length > 0
      ? subjects.slice(0, 3).join(', ') + (subjects.length > 3 ? '...' : '')
      : 'No subjects assigned';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td data-label="Class Name">${classItem.name}</td>
      <td data-label="Pupil Count">${classPupilCounts.get(classItem.id) ?? '…'}</td>
      <td data-label="Subjects">${subjectList}</td>
      <td data-label="Actions">
        <button class="btn-small btn-primary" data-on-click="openSubjectAssignmentModal" data-args="${actArgs(classItem.id, classItem.name)}">
          Assign Subjects
        </button>
        <button class="btn-small btn-danger" data-on-click="deleteItem" data-args="${actArgs("classes", classItem.id)}">Delete</button>
      </td>
    `;
    tbody.appendChild(tr);
  }, { keepPage });
}

async function loadClasses() {
  const tbody = document.getElementById('classes-table');
  if (!tbody) return;

  if (!classesLive.docs()) {
    AdminUI.clearPagination(tbody);
    tbody.innerHTML = '<tr><td colspan="4" class="table-loading">Loading classes...</td></tr>';
  }

  try {
    await classesLive.load();
    // The list appears at once; pupil numbers fill in when counted
    showClasses(true);
    classPupilCounts = await countPupilsByClass(classesLive.docs().map(doc => doc.id));
    showClasses(true);
  } catch (error) {
    console.error('Error loading classes:', error);
    window.showToast?.('Failed to load classes list. Check connection and try again.', 'danger');
    AdminUI.showError(tbody, {
      title: 'Could not load classes',
      action: { label: 'Try again', act: 'loadClasses', secondary: true }
    });
  }
}

/* ======================================== 
   SUBJECTS MANAGEMENT
======================================== */
function showSubjectForm() {
  const form = document.getElementById('subject-form');
  if (form) {
    form.style.display = 'block';
    document.getElementById('subject-name')?.focus();
  }
}

async function addSubject() {
  const subjectName = document.getElementById('subject-name')?.value.trim();
  
  if (!subjectName) {
    window.showToast?.('Subject name is required', 'warning');
    return;
  }
  
  try {
    const existing = await subjectsLive.load();
    
    if (existing.some(doc => doc.data().name === subjectName)) {
      window.showToast?.('This subject already exists', 'warning');
      return;
    }
    
    await db.collection('subjects').add({
      name: subjectName,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    
    window.showToast?.('Subject created successfully', 'success');
    document.getElementById('subject-form').style.display = 'none';
    document.getElementById('subject-name').value = '';
    loadSubjects();
  } catch (error) {
    console.error('Error adding subject:', error);
    window.handleError(error, 'Failed to create subject');
  }
}

/** Draws the subjects held in memory. */
function showSubjects(keepPage) {
  const tbody = document.getElementById('subjects-table');
  if (!tbody || !subjectsLive.docs()) return;

  const subjects = byName(subjectsLive);
  if (!subjects.length) {
    AdminUI.showEmpty(tbody, {
      art: 'book',
      title: 'No subjects yet',
      desc: 'Tap <strong>Add Subject</strong> to add the subjects your school teaches, then assign them to classes.'
    });
    return;
  }

  paginateTable(subjects, 'subjects-table', 20, (subject, tbodyEl) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td data-label="Subject Name">${subject.name}</td>
      <td data-label="Actions">
        <button class="btn-small btn-danger" data-on-click="deleteItem" data-args="${actArgs("subjects", subject.id)}">Delete</button>
      </td>
    `;
    tbodyEl.appendChild(tr);
  }, { keepPage });
}

async function loadSubjects() {
  const tbody = document.getElementById('subjects-table');
  if (!tbody) return;

  if (!subjectsLive.docs()) {
    AdminUI.clearPagination(tbody);
    tbody.innerHTML = '<tr><td colspan="2" class="table-loading">Loading subjects...</td></tr>';
  }

  try {
    await subjectsLive.load();
    showSubjects(true);
  } catch (error) {
    console.error('Error loading subjects:', error);
    window.showToast?.('Failed to load subjects list. Check connection and try again.', 'danger');
    AdminUI.showError(tbody, {
      title: 'Could not load subjects',
      action: { label: 'Try again', act: 'loadSubjects', secondary: true }
    });
  }
}

/* ========================================
SUBJECT ASSIGNMENT TO CLASSES
======================================== */

let currentAssignmentClassId = null;
let currentAssignmentClassName = null;

async function openSubjectAssignmentModal(classId, className) {
  currentAssignmentClassId = classId;
  currentAssignmentClassName = className;

  const modal = document.getElementById('subject-assignment-modal');
  const classNameEl = document.getElementById('assignment-class-name');
  const checkboxContainer = document.getElementById('subject-checkboxes');

  if (!modal || !classNameEl || !checkboxContainer) {
    console.error('Modal elements not found');
    return;
  }

  classNameEl.textContent = `Class: ${className}`;
  checkboxContainer.innerHTML =
    '<p style="text-align:center; color:var(--color-gray-600);">Loading subjects...</p>';

  modal.style.display = 'block';

  const mainContent = document.getElementById('main-content');
  if (mainContent) {
    mainContent.scrollTo({ top: 0, behavior: 'smooth' });
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });

  try {
    await Promise.all([subjectsLive.load(), classesLive.load()]);
    const subjects = byName(subjectsLive);

    if (!subjects.length) {
      checkboxContainer.innerHTML =
        '<p style="text-align:center; color:var(--color-gray-600);">No subjects available. Create subjects first in the Subjects section.</p>';
      return;
    }

    const currentSubjects = byName(classesLive).find(c => c.id === classId)?.subjects || [];

    checkboxContainer.innerHTML = '';

    subjects.forEach(doc => {
      const subjectName = doc.name;
      const isChecked = currentSubjects.includes(subjectName);

      const itemDiv = document.createElement('div');
      itemDiv.className = 'subject-checkbox-item';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.id = `subject-${doc.id}`;
      checkbox.value = subjectName;
      checkbox.checked = isChecked;

      const label = document.createElement('label');
      label.htmlFor = checkbox.id;
      label.textContent = subjectName;

      itemDiv.appendChild(checkbox);
      itemDiv.appendChild(label);
      checkboxContainer.appendChild(itemDiv);
    });

  } catch (error) {
    console.error('Error loading subjects for assignment:', error);
    checkboxContainer.innerHTML =
      '<p style="text-align:center; color:var(--color-danger);">Error loading subjects. Please try again.</p>';
    window.showToast?.('Failed to load subjects', 'danger');
  }
}

function closeSubjectAssignmentModal() {
  const modal = document.getElementById('subject-assignment-modal');
  if (modal) modal.style.display = 'none';

  currentAssignmentClassId = null;
  currentAssignmentClassName = null;
}

async function saveClassSubjects() {
  if (!currentAssignmentClassId) {
    window.showToast?.('No class selected', 'warning');
    return;
  }

  const checkboxes = document.querySelectorAll(
    '#subject-checkboxes input[type="checkbox"]:checked'
  );
  const selectedSubjects = Array.from(checkboxes).map(cb => cb.value);

  if (selectedSubjects.length === 0) {
    if (!confirm('No subjects selected. This will remove all subjects from this class. Continue?')) {
      return;
    }
  }

  try {
    // Use transaction for atomic updates
    await db.runTransaction(async (transaction) => {
      const classRef = db.collection('classes').doc(currentAssignmentClassId);
      
      // Read class document
      const classDoc = await transaction.get(classRef);
      if (!classDoc.exists) {
        throw new Error('Class not found');
      }
      
      const classData = classDoc.data();
      
      // Read all pupils in this class BEFORE any updates
      const pupilsSnap = await db
        .collection('pupils')
        .where('class.id', '==', currentAssignmentClassId)
        .get();
      
      console.log(`Found ${pupilsSnap.size} pupils to update`);
      
      // Update class subjects (class-level list is unfiltered — the "master" list)
      transaction.update(classRef, {
        subjects: selectedSubjects,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      
      // Update each pupil's subjects individually
      pupilsSnap.forEach(pupilDoc => {
        const pupilReligion = pupilDoc.data().religion || '';
        const filteredSubjects = window.filterSubjectsByReligion
          ? window.filterSubjectsByReligion(selectedSubjects, pupilReligion)
          : selectedSubjects;

        transaction.update(pupilDoc.ref, {
          subjects: filteredSubjects,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      
      console.log('✓ Transaction prepared with all updates (religion-filtered per pupil)');
    });

    window.showToast?.(
      `✓ Subjects updated atomically for class "${currentAssignmentClassName}"`,
      'success',
      5000
    );

    closeSubjectAssignmentModal();
    loadClasses();

  } catch (error) {
    console.error('Error saving subjects:', error);
    
    if (error.message === 'Class not found') {
      window.showToast?.('Class no longer exists', 'danger');
    } else {
      window.handleError(error, 'Failed to save subjects');
    }
  }
}

/* ===============================
   Global function declarations
   =============================== */

window.openSubjectAssignmentModal = openSubjectAssignmentModal;
window.closeSubjectAssignmentModal = closeSubjectAssignmentModal;
window.saveClassSubjects = saveClassSubjects;
window.showSubjectForm = showSubjectForm;
window.addSubject = addSubject;

/* ========================================
TEACHER ASSIGNMENT
======================================== */

/** Draws the dropdowns and table from the teachers and classes held in memory. */
function showTeacherAssignments() {
  const teacherSelect = document.getElementById('assign-teacher');
  const classSelect = document.getElementById('assign-class');
  const tbody = document.getElementById('assignments-table');
  if (!teacherSelect || !classSelect || !tbody || !classesLive.docs() || !teachersLive.docs()) return;

  const teachers = byName(teachersLive);
  const classes = byName(classesLive);

  // Rebuild the options without losing what the admin has already picked
  const fill = (select, placeholder, items, text) => {
    const chosen = select.value;
    select.replaceChildren(new Option(placeholder, ''), ...items.map(item => new Option(text(item), item.id)));
    select.value = items.some(item => item.id === chosen) ? chosen : '';
  };
  fill(teacherSelect, '-- Select Teacher --', teachers, t => `${t.name} (${t.email})`);
  fill(classSelect, '-- Select Class --', classes, c => c.name);

  if (classes.length === 0) {
    AdminUI.showEmpty(tbody, {
      art: 'link',
      title: 'No classes to assign yet',
      desc: 'Create a class first, then come back here to give it a teacher.',
      action: { label: 'Go to Classes', act: 'showSection', args: ['classes'], secondary: true }
    });
    return;
  }

  const teacherById = new Map(teachers.map(t => [t.id, t]));

  paginateTable(classes, 'assignments-table', 15, (cls, tbody) => {
    const assignedTeacher = teacherById.get(cls.teacherId);

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td data-label="Class">${cls.name}</td>
      <td data-label="Assigned Teacher">${assignedTeacher ? assignedTeacher.name : '<em>None assigned</em>'}</td>
      <td data-label="Actions">
        ${cls.teacherId ? `<button class="btn-small btn-danger" data-on-click="unassignTeacher" data-args="${actArgs(cls.id)}">Remove Assignment</button>` : ''}
      </td>
    `;
    tbody.appendChild(tr);
  }, { label: 'classes', keepPage: true });
}

async function loadTeacherAssignments() {
  const tbody = document.getElementById('assignments-table');
  if (!tbody) return;

  try {
    await Promise.all([teachersLive.load(), classesLive.load()]);
    showTeacherAssignments();
  } catch (error) {
    console.error('Error loading assignments:', error);
    window.showToast?.(
      'Failed to load assignment data. Check connection and try again.',
      'danger'
    );
    AdminUI.showError(tbody, {
      title: 'Could not load assignments',
      action: { label: 'Try again', act: 'loadTeacherAssignments', secondary: true }
    });
  }
}

async function assignTeacherToClass() {
  const teacherUid = document.getElementById('assign-teacher')?.value;
  const classId = document.getElementById('assign-class')?.value;

  if (!teacherUid || !classId) {
    window.showToast?.('Please select both a teacher and a class', 'warning');
    return;
  }

  try {
    const teacherDoc = (await teachersLive.load()).find(doc => doc.id === teacherUid);
    const teacherName = teacherDoc ? teacherDoc.data().name : '';

    const pupilsSnap = await db
      .collection('pupils')
      .where('class.id', '==', classId)
      .get();

    await db.runTransaction(async transaction => {
      transaction.update(db.collection('classes').doc(classId), {
        teacherId: teacherUid,
        teacherName: teacherName,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });

      pupilsSnap.forEach(pupilDoc => {
        transaction.update(db.collection('pupils').doc(pupilDoc.id), {
          'assignedTeacher.id': teacherUid,
          'assignedTeacher.name': teacherName,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      });
    });

    window.showToast?.(
      `Teacher assigned successfully! ${pupilsSnap.size} pupil(s) updated.`,
      'success',
      5000
    );

    loadTeacherAssignments();

  } catch (error) {
    console.error('Error assigning teacher:', error);
    window.handleError(error, 'Failed to assign teacher');
  }
}

async function unassignTeacher(classId) {
  if (!confirm('Remove teacher assignment from this class?')) return;

  try {
    await db.collection('classes').doc(classId).update({
      teacherId: firebase.firestore.FieldValue.delete(),
      teacherName: firebase.firestore.FieldValue.delete(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    const pupilsSnap = await db
      .collection('pupils')
      .where('class.id', '==', classId)
      .get();

    if (!pupilsSnap.empty) {
      const batch = db.batch();
      let updateCount = 0;

      pupilsSnap.forEach(pupilDoc => {
        batch.update(db.collection('pupils').doc(pupilDoc.id), {
          'assignedTeacher.id': '',
          'assignedTeacher.name': '-',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        updateCount++;
      });

      await batch.commit();

      window.showToast?.(
        `Teacher unassigned successfully! ${updateCount} pupil(s) updated.`,
        'success',
        5000
      );
    } else {
      window.showToast?.('Teacher unassigned successfully', 'success');
    }

    loadTeacherAssignments();

  } catch (error) {
    console.error('Error unassigning teacher:', error);
    window.handleError(error, 'Failed to remove assignment');
  }
}

/* ========================================
ANNOUNCEMENTS
======================================== */

function showAnnounceForm() {
  const form = document.getElementById('announce-form');
  if (!form) return;
  setFormOpen('announcements', true);        // only the heading and the form show
  form.style.display = 'block';
  toggleAudienceFields();                    // loads a picker only if one is showing
  updateAnnounceForm();
  document.getElementById('announce-title')?.focus({ preventScroll: true });
}

function cancelAnnounceForm() {
  document.getElementById('announce-form').style.display = 'none';
  setFormOpen('announcements', false);
  document.getElementById('add-announcement-form')?.reset();
  _announceRequestId = null;
  toggleAudienceFields();
  updateAnnounceForm();
}
window.cancelAnnounceForm = cancelAnnounceForm;

// Teacher, class and pupil lists are read only when the admin asks for them,
// and remembered for five minutes. Pupils are read one class at a time.
const _annLists = new Map();
function _annList(key, load) {
  const hit = _annLists.get(key);
  if (hit && hit.exp > Date.now()) return hit.promise;
  const promise = load().catch(e => { _annLists.delete(key); throw e; });
  _annLists.set(key, { promise, exp: Date.now() + 5 * 60 * 1000 });
  return promise;
}

function _annFill(select, placeholder, rows) {
  const keep = select.value;
  select.innerHTML = '';
  select.add(new Option(placeholder, ''));
  rows.forEach(([value, label]) => select.add(new Option(label, value)));
  if (rows.some(r => r[0] === keep)) select.value = keep;
}

async function _annLoadPicker(selectId, key, placeholder, load) {
  const select = document.getElementById(selectId);
  if (!select) return;
  if (select.options.length <= 1) _annFill(select, 'Loading...', []);
  try {
    _annFill(select, placeholder, await _annList(key, load));
  } catch (e) {
    console.error('Could not load ' + key + ' for the announcement form:', e);
    _annFill(select, 'Could not load. Choose "Send To" again.', []);
  }
}

const _annByName = rows => rows.sort((a, b) => a[1].localeCompare(b[1]));
const _annLoadTeachers = () => _annLoadPicker('announce-target-teacher', 'teachers', '-- Select Teacher --', async () => {
  const snap = await db.collection('teachers').orderBy('name').get();
  return snap.docs.map(d => ['user:' + d.id, d.data().name || d.data().email || d.id]);
});
const _annLoadClasses = () => _annLoadPicker('announce-target-class', 'classes', '-- Select Class --', async () => {
  const snap = await db.collection('classes').orderBy('name').get();
  return snap.docs.map(d => ['class:' + d.id, d.data().name || d.id]);
});

let _annPupilTicket = 0;
async function _annLoadPupils() {
  const select = document.getElementById('announce-target-pupil');
  if (!select) return;
  const ticket = ++_annPupilTicket;
  const classId = _annValue('announce-target-class').slice('class:'.length);
  select.value = '';
  select.disabled = true;
  _annFill(select, classId ? 'Loading pupils...' : 'Select a class first', []);
  if (!classId) return;
  try {
    const rows = await _annList('pupils:' + classId, async () => {
      const snap = await db.collection('pupils').where('class.id', '==', classId).get();
      return _annByName(snap.docs
        .filter(d => d.data().status !== 'alumni' && d.data().isActive !== false)
        .map(d => ['user:' + d.id, d.data().name || d.id]));
    });
    if (ticket !== _annPupilTicket) return;          // another class was chosen meanwhile
    _annFill(select, rows.length ? '-- Select Pupil --' : 'No pupils in this class', rows);
    select.disabled = !rows.length;
  } catch (e) {
    if (ticket !== _annPupilTicket) return;
    console.error('Could not load pupils for the announcement form:', e);
    _annFill(select, 'Could not load. Choose the class again.', []);
    select.disabled = false;
  }
}

function announceClassChanged() {
  if (_annValue('announce-audience') === 'specific-pupil') _annLoadPupils();
  updateAnnounceReach();
}
window.announceClassChanged = announceClassChanged;

/* Times typed in the form are Nigerian time, whatever the device is set to. */
const _annFromWAT = value => new Date(value + ':00+01:00');
const _annToWAT = date => new Date(date.getTime() + 3600000).toISOString().slice(0, 16);
const _annWhen = date => date.toLocaleString('en-GB', {
  timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
});
const _annScheduled = () => document.querySelector('input[name="announce-when"]:checked')?.value === 'later';

function announceWhenChanged() {
  const later = _annScheduled();
  const row = document.getElementById('announce-send-at-row');
  const input = document.getElementById('announce-send-at');
  row.style.display = later ? '' : 'none';
  if (later) {
    input.min = _annToWAT(new Date());
    if (!input.value) {                              // suggest the next 7:00 AM
      const now = _annToWAT(new Date());
      const day = now.slice(11) < '07:00' ? new Date() : new Date(Date.now() + 86400000);
      input.value = _annToWAT(day).slice(0, 10) + 'T07:00';
    }
  }
  updateAnnounceForm();
}
window.announceWhenChanged = announceWhenChanged;

// Keep these numbers the same as LIMITS in worker/announcements.js
const ANNOUNCE_LIMITS = {
  phoneWords: 30, phoneChars: 180, phoneTitleChars: 65,
  portalWords: 600, portalChars: 6000, portalTitleChars: 120
};
let _announceRequestId = null;
let _announceReach = null;
let _announceReachTicket = 0;
const _annReachCache = new Map();

const _annWords = t => (String(t || '').trim().match(/\S+/g) || []).length;
const _annValue = id => (document.getElementById(id)?.value || '').trim();
const _annChannel = () => document.querySelector('input[name="announce-channel"]:checked')?.value || 'portal';

// The final "Send To" value, or '' if a teacher / class / pupil still has to be picked.
function _announceAudience() {
  const type = _annValue('announce-audience') || 'all';
  const picker = {
    'specific-teacher': 'announce-target-teacher',
    'specific-class':   'announce-target-class',
    'specific-pupil':   'announce-target-pupil'
  }[type];
  return picker ? _annValue(picker) : type;
}

function toggleAudienceFields() {
  const type = document.getElementById('announce-audience')?.value;
  const show = (id, on) => { const el = document.getElementById(id); if (el) el.style.display = on ? '' : 'none'; };
  show('announce-teacher-row', type === 'specific-teacher');
  show('announce-class-row', type === 'specific-class' || type === 'specific-pupil');
  show('announce-pupil-row', type === 'specific-pupil');
  if (type === 'specific-teacher') _annLoadTeachers();
  if (type === 'specific-class') _annLoadClasses();
  if (type === 'specific-pupil') _annLoadClasses().then(_annLoadPupils);
  updateAnnounceReach();
}
window.toggleAudienceFields = toggleAudienceFields;

// Writes "12 / 30 words" under a box and says whether it is over the limit.
function _annCounter(id, value, maxWords, maxChars) {
  const el = document.getElementById(id);
  const words = _annWords(value);
  const overWords = maxWords && words > maxWords;
  const overChars = value.length > maxChars;
  const parts = [];
  if (maxWords) parts.push(`${words} / ${maxWords} words`);
  if (!maxWords || overChars || maxChars <= 200) parts.push(`${value.length} / ${maxChars} characters`);
  if (el) {
    el.textContent = parts.join(' · ') + (overWords || overChars ? ' · too long, please shorten' : '');
    el.classList.toggle('is-over', !!(overWords || overChars));
  }
  return !!(overWords || overChars);
}

// Returns '' when the form may be published, otherwise the reason it may not.
function updateAnnounceForm() {
  const L = ANNOUNCE_LIMITS;
  const channel = _annChannel();
  const title = _annValue('announce-title');
  const content = _annValue('announce-content');
  const phoneRow = document.getElementById('announce-phone-row');
  if (phoneRow) phoneRow.style.display = channel === 'both' ? '' : 'none';

  // What the phone will show in the admin's own words ('' = the "message on your portal" notice).
  const phoneText = channel === 'phone' ? content : channel === 'both' ? _annValue('announce-phone-text') : '';
  const titleOnPhone = channel === 'phone' || !!phoneText;
  const titleOver = _annCounter('announce-title-count', title, 0,
    titleOnPhone ? L.phoneTitleChars : L.portalTitleChars);
  const contentOver = channel === 'phone'
    ? _annCounter('announce-content-count', content, L.phoneWords, L.phoneChars)
    : _annCounter('announce-content-count', content, L.portalWords, L.portalChars);

  let problem = titleOver ? 'The title is too long.' : contentOver ? 'The content is too long.' : '';

  if (channel === 'both') {
    const over = _annCounter('announce-phone-count', phoneText, L.phoneWords, L.phoneChars);
    if (!phoneText) {
      document.getElementById('announce-phone-count').textContent =
        'Optional: leave blank and phones will say there is a message on the portal.';
    }
    if (over) problem = problem || 'The phone message is too long.';
  }

  const preview = document.getElementById('announce-preview');
  if (preview) {
    const urgent = _annValue('announce-priority') === 'urgent';
    document.getElementById('announce-preview-title').textContent =
      (urgent ? 'URGENT: ' : '') + (titleOnPhone ? (title || 'Your title') : 'Fahmid School');
    document.getElementById('announce-preview-body').textContent = phoneText ||
      (channel === 'phone' ? 'Your message' : 'Fahmid School has a message for you on your portal. Tap to open it.');
  }

  if (channel === 'phone' && _announceReach === 0) problem = problem || 'Nobody in this group has phone alerts on.';

  const later = _annScheduled();
  const sendAtValue = _annValue('announce-send-at');
  const note = document.getElementById('announce-send-at-note');
  if (later) {
    const at = sendAtValue ? _annFromWAT(sendAtValue) : null;
    const bad = !at ? 'Choose the date and time to send it.' : at <= new Date() ? 'That time has already passed.' : '';
    if (note) {
      note.textContent = bad || 'Goes out ' + _annWhen(at) + ', Nigerian time.';
      note.classList.toggle('is-over', !!bad);
    }
    problem = problem || bad;
  }

  const btn = document.getElementById('save-announcement-btn');
  const label = document.getElementById('save-announcement-label');
  if (label) label.textContent = later ? 'Schedule' : 'Send Now';
  if (btn && !btn.dataset.busy) btn.disabled = !!problem;
  return problem;
}
window.updateAnnounceForm = updateAnnounceForm;

// Shows how many phones will get the alert.
async function updateAnnounceReach() {
  const note = document.getElementById('announce-reach');
  if (!note) return;
  const ticket = ++_announceReachTicket;
  const channel = _annChannel();
  const audience = _announceAudience();
  _announceReach = null;
  note.classList.remove('is-over');

  if (!audience) { note.textContent = ''; updateAnnounceForm(); return; }

  let cached = _annReachCache.get(audience);
  if (cached && cached.exp < Date.now()) cached = null;
  if (!cached) note.textContent = 'Checking phones...';
  try {
    const r = cached ? cached.r : await window.FahmidAPI.post('/announcements/reach', { audience });
    if (!cached) _annReachCache.set(audience, { r, exp: Date.now() + 2 * 60 * 1000 });
    if (ticket !== _announceReachTicket) return;
    if (!r.configured) {
      note.textContent = 'Phone alerts are not set up on the server yet.';
      note.classList.add('is-over');
    } else {
      _announceReach = r.devices;
      note.textContent = r.devices
        ? `${r.devices} phone${r.devices === 1 ? '' : 's'} or device${r.devices === 1 ? '' : 's'} will get the alert.`
        : 'Nobody in this group has turned on phone alerts yet.';
      note.classList.toggle('is-over', !r.devices && channel === 'phone');
    }
  } catch (e) {
    if (ticket !== _announceReachTicket) return;
    note.textContent = 'Could not check how many phones will get it.';
  }
  updateAnnounceForm();
}
window.updateAnnounceReach = updateAnnounceReach;

document.addEventListener('change', e => {
  if (e.target?.name === 'announce-channel') updateAnnounceReach();
});

async function addAnnouncement() {
  const title = _annValue('announce-title');
  const content = _annValue('announce-content');
  const channel = _annChannel();
  const audience = _announceAudience();
  const expiresAtInput = _annValue('announce-expires-at');

  if (!title || !content) {
    window.showToast?.('Title and content are required', 'warning');
    return;
  }
  if (!audience) {
    window.showToast?.('Please choose who to send it to', 'warning');
    return;
  }
  const problem = updateAnnounceForm();
  if (problem) { window.showToast?.(problem, 'warning'); return; }

  const sendAt = _annScheduled() ? _annFromWAT(_annValue('announce-send-at')) : null;
  let expiresAt = null;
  if (expiresAtInput) {
    const expiresDate = _annFromWAT(expiresAtInput);
    if (expiresDate <= (sendAt || new Date())) {
      window.showToast?.(sendAt ? 'Auto-delete must be after the sending time' : 'Expiry date must be in the future', 'warning');
      return;
    }
    expiresAt = expiresDate.toISOString();
  }

  // The same id is reused if sending fails and the admin presses Publish again,
  // so a weak network can never create the announcement twice.
  _announceRequestId = _announceRequestId || db.collection('announcements').doc().id;

  const saveBtn = document.getElementById('save-announcement-btn');
  const origHTML = saveBtn?.innerHTML;
  if (saveBtn) { saveBtn.disabled = true; saveBtn.dataset.busy = '1'; saveBtn.innerHTML = sendAt ? 'Scheduling...' : 'Sending...'; }

  try {
    const result = await window.FahmidAPI.post('/announcements/publish', {
      requestId: _announceRequestId,
      title,
      content,
      channel,
      audience,
      priority: _annValue('announce-priority') || 'normal',
      phoneText: channel === 'both' ? _annValue('announce-phone-text') : '',
      sendAt: sendAt ? sendAt.toISOString() : null,
      expiresAt
    });
    _announceRequestId = null;

    if (result.scheduledFor && result.alarm === false) {
      window.showToast?.('Saved, but the exact-time alarm could not be set. It will go out at the next 7:00 AM.', 'warning', 9000);
    } else if (result.scheduledFor) {
      window.showToast?.('Scheduled for ' + _annWhen(new Date(result.scheduledFor)) + '.', 'success');
    } else {
      window.showToast?.(result.devices
        ? `Sent. Alerting ${result.devices} phone${result.devices === 1 ? '' : 's'}.`
        : 'Sent. No phone in this group has alerts turned on yet.', 'success');
    }
    cancelAnnounceForm();
    _annFeed = null;

    loadAdminAnnouncements();
    loadDashboardStats();
  } catch (error) {
    console.error('Error adding announcement:', error);
    window.showToast?.(error.message || 'Failed to send the announcement', 'danger', 7000);
  } finally {
    if (saveBtn) { delete saveBtn.dataset.busy; saveBtn.innerHTML = origHTML; saveBtn.disabled = false; }
    window.lucide?.createIcons();
    updateAnnounceForm();
  }
}

/* The list is read eight at a time and remembered for two minutes, so moving around the
   portal does not read it again. Expired letters are removed by the server every morning. */
const ANN_PAGE = 8;
let _annFeed = null;        // { items, last, more, exp }
let _annFetching = null;

async function _annFetchPage(after) {
  let q = db.collection('announcements').orderBy('createdAt', 'desc');
  if (after) q = q.startAfter(after);
  const snap = await q.limit(ANN_PAGE).get();
  return {
    items: snap.docs.map(d => Object.assign({ id: d.id }, d.data())),
    last: snap.docs[snap.docs.length - 1] || after || null,
    more: snap.docs.length === ANN_PAGE
  };
}

function _annForget(id) {
  if (_annFeed) _annFeed.items = _annFeed.items.filter(a => a.id !== id);
}

async function loadAdminAnnouncements(options) {
  const list = document.getElementById('announcements-list');
  if (!list) return;
  const older = options?.older === true;

  function getAudienceBadge(audience) {
    const map = {
      'all':      { label: 'Everyone',      color: '#1a56db', bg: '#eff6ff' },
      'teachers': { label: 'All Teachers',  color: '#7c3aed', bg: '#faf5ff' },
      'pupils':   { label: 'All Pupils',    color: '#0f9764', bg: '#ecfdf5' }
    };
    if (!audience || audience === 'all') return map['all'];
    if (map[audience]) return map[audience];
    if (audience.startsWith('class:')) return { label: 'Specific Class',  color: '#d97706', bg: '#fffbeb' };
    if (audience.startsWith('user:'))  return { label: 'Individual User', color: '#dc2626', bg: '#fef2f2' };
    return map['all'];
  }

  function getPriorityHTML(priority) {
    if (priority === 'urgent') {
      return '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;background:#fee2e2;color:#dc2626;">Urgent</span>';
    }
    if (priority === 'important') {
      return '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;background:#fef3c7;color:#d97706;">Important</span>';
    }
    return '';
  }

  function getExpiryHTML(ann) {
    if (!ann.expiresAt) return '';
    const expiryDate = ann.expiresAt.toDate ? ann.expiresAt.toDate() : new Date(ann.expiresAt);
    const now = new Date();
    const diffMs = expiryDate - now;
    const diffHours = diffMs / (1000 * 60 * 60);
    const diffDays = diffMs / (1000 * 60 * 60 * 24);

    const dateStr = expiryDate.toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });

    // Colour-code by urgency: red if expiring within 24 h, amber within 3 days, grey otherwise
    let color = '#64748b';
    let bg = '#f1f5f9';
    let icon = '';

    if (diffHours < 0) {
      color = '#dc2626'; bg = '#fef2f2'; icon = '';
    } else if (diffHours < 24) {
      color = '#dc2626'; bg = '#fef2f2'; icon = '';
    } else if (diffDays < 3) {
      color = '#d97706'; bg = '#fffbeb'; icon = '';
    }

    return `<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:${bg};color:${color};">
      ${icon} Expires ${dateStr}
    </span>`;
  }

  const escapeAnn = v => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function getChannelHTML(ann) {
    const channel = ann.channel || 'portal';
    const label = { portal: 'Portal', phone: 'Phone only', both: 'Portal + phone' }[channel] || 'Portal';
    let delivery = '';
    const due = ann.createdAt?.toDate?.();
    if (ann.push && !(due > new Date())) {
      const p = ann.push;
      delivery = p.status === 'scheduled' ? 'Sending now'
        : !p.total ? 'No phones had alerts on'
        : p.status === 'sending' ? `Sending: ${p.sent} of ${p.total} phones`
        : `Delivered to ${p.sent} of ${p.total} phones`;
    }
    return `<span class="ann-item-date">${label}${delivery ? ' · ' + delivery : ''}</span>`;
  }

  function getAudienceIconClass(audience) {
    if (!audience || audience === 'all') return 'ph ph-megaphone';
    if (audience === 'teachers')         return 'ph ph-chalkboard-teacher';
    if (audience === 'pupils')           return 'ph ph-student';
    if (audience.startsWith('class:'))   return 'ph ph-door';
    if (audience.startsWith('user:'))    return 'ph ph-user';
    return 'ph ph-megaphone';
  }

  const emptyAnnouncements = {
    art: 'megaphone',
    title: 'No announcements yet',
    desc: 'Tap <strong>New Announcement</strong> to send your first one. Pupils and teachers will see it in their portals.'
  };

  function renderItem(ann) {
      const badge = getAudienceBadge(ann.targetAudience);
      const postedDate = ann.createdAt
        ? ann.createdAt.toDate().toLocaleDateString('en-GB', {
            year: 'numeric', month: 'long', day: 'numeric'
          })
        : 'Just now';

      const div = document.createElement('div');
      div.className = 'ann-item';

      div.innerHTML = `
        <div class="ann-item-head">
          <div class="ann-item-main">
            <div class="ann-item-title-row">
              <span class="ann-item-title">${escapeAnn(ann.title)}</span>
              ${getPriorityHTML(ann.priority)}
            </div>
            <div class="ann-item-meta">
              <span class="ann-audience-chip" style="background:${badge.bg};color:${badge.color};">
                <i class="${getAudienceIconClass(ann.targetAudience)}"></i>
                ${badge.label}
              </span>
              ${ann.createdAt && ann.createdAt.toDate() > new Date()
                ? `<span class="ann-scheduled"><i class="ph ph-clock"></i> Scheduled · ${_annWhen(ann.createdAt.toDate())}</span>`
                : `<span class="ann-item-date">Posted ${postedDate}</span>`}
              ${getChannelHTML(ann)}
              ${getExpiryHTML(ann)}
            </div>
          </div>
          <button class="btn btn-small btn-danger" data-on-click="deleteItem" data-args="${actArgs("announcements", ann.id)}">Delete</button>
        </div>
        <p class="ann-item-body">${escapeAnn(ann.content)}</p>
      `;
      return div;
  }

  function draw() {
    const now = new Date();
    const visible = _annFeed.items.filter(a => !a.expiresAt || a.expiresAt.toDate() > now);
    list.innerHTML = '';
    if (!visible.length && !_annFeed.more) { AdminUI.showEmpty(list, emptyAnnouncements); return; }
    visible.forEach(a => list.appendChild(renderItem(a)));
    if (_annFeed.more) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'btn btn-secondary ann-more';
      more.textContent = 'Show older announcements';
      more.onclick = () => { more.disabled = true; more.textContent = 'Loading...'; loadAdminAnnouncements({ older: true }); };
      list.appendChild(more);
    }
    window.lucide?.createIcons();
  }

  try {
    if (older && _annFeed) {
      const page = await _annFetchPage(_annFeed.last);
      _annFeed = Object.assign(_annFeed, page, { items: _annFeed.items.concat(page.items) });
    } else if (!_annFeed || _annFeed.exp < Date.now()) {
      list.innerHTML = '<div class="loading-container"><div class="spinner"></div><p>Loading announcements...</p></div>';
      _annFetching = _annFetching || _annFetchPage().finally(() => { _annFetching = null; });
      const page = await _annFetching;
      // Letters still sending are checked again sooner, so the delivery count moves.
      const sending = page.items.some(a => a.push?.status === 'sending');
      _annFeed = Object.assign(page, { exp: Date.now() + (sending ? 15 : 120) * 1000 });
    }
    draw();
  } catch (error) {
    console.error('Error loading announcements:', error);
    AdminUI.showError(list, {
      title: 'Could not load announcements',
      action: { label: 'Try again', act: 'loadAdminAnnouncements', secondary: true }
    });
  }
}

/* ======================================== 
   LOAD CURRENT SETTINGS INTO FORM
======================================== */

async function loadCurrentSettings() {
  try {
    console.log('📋 Loading school settings...');
    
    const settingsDoc = await db.collection('settings').doc('current').get();
    
    if (!settingsDoc.exists) {
      window.showToast?.('No settings found. Please configure school settings.', 'warning');
      return;
    }
    
    const data = settingsDoc.data();
    
    // Display current session info in status card
    if (data.currentSession && typeof data.currentSession === 'object') {
      const session = data.currentSession;
      
      const displaySessionName = document.getElementById('display-session-name');
      const displayCurrentTerm = document.getElementById('display-current-term');
      const displaySessionStart = document.getElementById('display-session-start');
      const displaySessionEnd = document.getElementById('display-session-end');
      
      if (displaySessionName) {
        displaySessionName.textContent = session.name || `${session.startYear}/${session.endYear}`;
      }
      
      if (displayCurrentTerm) {
        displayCurrentTerm.textContent = data.term || 'First Term';
      }
      
      if (session.startDate && displaySessionStart) {
        const startDate = session.startDate.toDate();
        displaySessionStart.textContent = startDate.toLocaleDateString('en-GB');
      }
      
      if (session.endDate && displaySessionEnd) {
        const endDate = session.endDate.toDate();
        displaySessionEnd.textContent = endDate.toLocaleDateString('en-GB');
      }
      
      // Check if session is ending soon
      if (session.endDate) {
        const endDate = session.endDate.toDate();
        const today = new Date();
        const daysUntilEnd = Math.ceil((endDate - today) / (1000 * 60 * 60 * 24));
        
        const statusBadge = document.getElementById('session-status-badge');
        const alertDiv = document.getElementById('session-end-alert');
        
        if (daysUntilEnd < 0 && statusBadge) {
          statusBadge.textContent = 'Ended';
          statusBadge.className = 'status-badge ended';
          if (alertDiv) alertDiv.style.display = 'block';
        } else if (daysUntilEnd <= 30 && statusBadge) {
          statusBadge.textContent = 'Ending Soon';
          statusBadge.className = 'status-badge ending-soon';
          if (alertDiv) alertDiv.style.display = 'block';
        } else if (statusBadge) {
          statusBadge.textContent = 'Active';
          statusBadge.className = 'status-badge';
          if (alertDiv) alertDiv.style.display = 'none';
        }
      }
      
      // Populate edit form
      const startYearInput = document.getElementById('session-start-year');
      const endYearInput = document.getElementById('session-end-year');
      const startDateInput = document.getElementById('session-start-date');
      const endDateInput = document.getElementById('session-end-date');
      
      if (startYearInput) startYearInput.value = session.startYear || '';
      if (endYearInput) endYearInput.value = session.endYear || '';
      
      if (session.startDate && startDateInput) {
        const startDate = session.startDate.toDate();
        startDateInput.value = startDate.toISOString().split('T')[0];
      }
      
      if (session.endDate && endDateInput) {
        const endDate = session.endDate.toDate();
        endDateInput.value = endDate.toISOString().split('T')[0];
      }
    } else if (data.session) {
      const displaySessionName = document.getElementById('display-session-name');
      const displayCurrentTerm = document.getElementById('display-current-term');
      
      if (displaySessionName) displaySessionName.textContent = data.session;
      if (displayCurrentTerm) displayCurrentTerm.textContent = data.term || 'First Term';
    }
    
    // Current term
    const currentTermSelect = document.getElementById('current-term');
    if (currentTermSelect) {
      currentTermSelect.value = data.term || 'First Term';
    }
    
    // Resumption date handling
    const displayNextResumption = document.getElementById('display-next-resumption');
    const resumptionDateInput = document.getElementById('resumption-date');
    
    if (data.resumptionDate) {
      try {
        const resumptionDate = data.resumptionDate.toDate();
        
        if (displayNextResumption) {
          displayNextResumption.textContent = resumptionDate.toLocaleDateString('en-GB');
        }
        
        if (resumptionDateInput) {
          resumptionDateInput.value = resumptionDate.toISOString().split('T')[0];
        }
      } catch (error) {
        console.error('Error parsing resumption date:', error);
        if (displayNextResumption) displayNextResumption.textContent = 'Not set';
        if (resumptionDateInput) resumptionDateInput.value = '';
      }
    } else {
      if (displayNextResumption) displayNextResumption.textContent = 'Not set';
      if (resumptionDateInput) resumptionDateInput.value = '';
    }
    
    console.log('✓ Settings loaded successfully');
    
    // Load class hierarchy AFTER settings display is complete
    setTimeout(async () => {
      try {
        console.log('📊 Initializing class hierarchy...');
        const hierarchyStatus = await window.classHierarchy.initializeClassHierarchy();
        
        if (hierarchyStatus && hierarchyStatus.isEmpty) {
          console.log('⚠️ Class hierarchy is empty');
        }
        
        // Only load UI if we're still on settings page
        const settingsSection = document.getElementById('settings');
        if (settingsSection && settingsSection.style.display !== 'none') {
          await loadClassHierarchyUI();
          console.log('✓ Class hierarchy UI loaded');
        } else {
          console.log('ℹ️ User navigated away, skipping hierarchy UI load');
        }
      } catch (error) {
        console.error('⚠️ Class hierarchy load failed:', error);
      }
    }, 300);
    
  } catch (error) {
    console.error('Error loading settings:', error);
    window.showToast?.('Failed to load settings', 'danger');
  }
}

/* ======================================== 
   UPDATE SESSION SETTINGS
======================================== */

async function updateSessionSettings() {
  const startYear       = parseInt(document.getElementById('session-start-year')?.value);
  const endYear         = parseInt(document.getElementById('session-end-year')?.value);
  const startDateVal    = document.getElementById('session-start-date')?.value;
  const endDateVal      = document.getElementById('session-end-date')?.value;
  const currentTerm     = document.getElementById('current-term')?.value;
  const resumptionVal   = document.getElementById('resumption-date')?.value;

  // ── Validation ────────────────────────────────────────────────────────────
  if (!startYear || !endYear) {
    window.showToast?.('Please enter both start and end years for the session', 'warning');
    return;
  }

  if (endYear !== startYear + 1) {
    window.showToast?.('End year must be exactly one year after start year (e.g. 2025/2026)', 'warning');
    return;
  }

  if (!currentTerm) {
    window.showToast?.('Please select the current term', 'warning');
    return;
  }

  if (!startDateVal || !endDateVal) {
    window.showToast?.('Please set both session start and end dates', 'warning');
    return;
  }

  const startDate   = new Date(startDateVal);
  const endDate     = new Date(endDateVal);

  if (endDate <= startDate) {
    window.showToast?.('Session end date must be after the start date', 'warning');
    return;
  }

  // ── Detect term change for arrears migration ───────────────────────────────
  let previousTerm = null;
  try {
    const existingDoc = await db.collection('settings').doc('current').get();
    if (existingDoc.exists) {
      previousTerm = existingDoc.data().term || null;
    }
  } catch (e) {
    console.warn('Could not read existing term for comparison:', e.message);
  }

  const sessionName   = `${startYear}/${endYear}`;
  let previousSessionName = null;
  try {
    const prevDoc = await db.collection('settings').doc('current').get();
    if (prevDoc.exists) previousSessionName = prevDoc.data().session || null;
  } catch (e) { /* ignore */ }
  // A new session with the same term name (e.g. First Term to First Term) is also a term change for fees.
  const termChanged   = !!previousTerm && (previousTerm !== currentTerm ||
                        (!!previousSessionName && previousSessionName !== sessionName));

  // ── Confirm if term is changing ────────────────────────────────────────────
  if (termChanged) {
    const confirmed = confirm(
      `TERM CHANGE DETECTED\n\n` +
      `Changing from: ${previousTerm}\n` +
      `Changing to:   ${currentTerm}\n\n` +
      `This will automatically create payment records for all pupils\n` +
      `in the new term with correct arrears carried forward.\n\n` +
      `Continue?`
    );
    if (!confirmed) return;
  }

  // ── Save button state ──────────────────────────────────────────────────────
  const saveBtn = document.getElementById('save-settings-btn');
  if (saveBtn) {
    saveBtn.disabled  = true;
    saveBtn.innerHTML = '<span class="btn-loading">Saving...</span>';
  }

  try {
    const updateData = {
      session: sessionName,
      term:    currentTerm,
      currentSession: {
        name:      sessionName,
        startYear: startYear,
        endYear:   endYear,
        startDate: firebase.firestore.Timestamp.fromDate(startDate),
        endDate:   firebase.firestore.Timestamp.fromDate(endDate)
      },
      updatedAt:   firebase.firestore.FieldValue.serverTimestamp(),
      updatedBy:   auth.currentUser.uid
    };

    // Resumption date (optional)
    if (resumptionVal) {
      updateData.resumptionDate = firebase.firestore.Timestamp.fromDate(new Date(resumptionVal));
    }

    // Lock the outgoing term's report cards BEFORE the term/session changes.
    if (window.ReportFreeze) {
      const frz = await window.ReportFreeze.freezeBeforeTransition(sessionName, currentTerm);
      if (!frz.ok) {
        window.showToast?.('Settings were not saved because the report cards could not be locked.', 'warning', 8000);
        return;
      }
    }

    await db.collection('settings').doc('current').set(updateData, { merge: true });
    window.SessionCache?.clearCache('settings');

    if (previousSessionName && previousSessionName !== sessionName) {
      await window.restoreCalendarForNewSession?.(previousSessionName, sessionName);
    }

    // ── Audit log ────────────────────────────────────────────────────────────
    await db.collection('audit_log').add({
      action:           'update_settings',
      collection:       'settings',
      documentId:       'current',
      changes: {
        session:      sessionName,
        term:         currentTerm,
        startYear,
        endYear,
        termChanged,
        previousTerm: previousTerm || null
      },
      performedBy:      auth.currentUser.uid,
      performedByEmail: auth.currentUser.email,
      timestamp:        firebase.firestore.FieldValue.serverTimestamp(),
      userAgent:        navigator.userAgent
    });

    console.log('✅ Session settings saved successfully');

    // ── Run arrears migration if term changed ─────────────────────────────────
    if (termChanged && typeof window.migrateArrearsOnTermChange === 'function') {
      window.showToast?.('Settings saved! Running arrears migration for new term...', 'info', 4000);

      try {
        const migrationResult = await window.migrateArrearsOnTermChange(
          previousTerm,
          currentTerm,
          sessionName
        );

        window.showToast?.(
          `Settings updated!\n\n` +
          `Session: ${sessionName}\n` +
          `Term: ${currentTerm}\n\n` +
          `Arrears migration:\n` +
          `• ${migrationResult.count} payment records created or updated\n` +
          `• ${migrationResult.arrearsCount} pupils have arrears\n` +
          `• Total arrears: ₦${(migrationResult.totalArrears || 0).toLocaleString()}`,
          'success',
          10000
        );
      } catch (migrationError) {
        console.error('⚠️ Arrears migration failed:', migrationError);
        window.showToast?.(
          `Settings saved, but arrears migration failed:\n${migrationError.message}\n\n` +
          `You can run it manually from the Fee Management section.`,
          'warning',
          8000
        );
      }

    } else {
      window.showToast?.(
        `Settings updated!\n\nSession: ${sessionName}\nTerm: ${currentTerm}`,
        'success',
        5000
      );
    }

    // Reload display
    await loadCurrentSettings();
    await loadSessionHistory();

  } catch (error) {
    console.error('❌ Error saving session settings:', error);
    window.showToast?.(`Failed to save settings: ${error.message}`, 'danger', 6000);
  } finally {
    if (saveBtn) {
      saveBtn.disabled  = false;
      saveBtn.innerHTML = 'Save Settings';
    }
  }
}

// Expose globally
window.updateSessionSettings = updateSessionSettings;

// ── Wire up the save button via DOMContentLoaded ───────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  const saveBtn = document.getElementById('save-settings-btn');
  if (saveBtn) {
    const freshBtn = saveBtn.cloneNode(true);
    saveBtn.parentNode.replaceChild(freshBtn, saveBtn);
    document.getElementById('save-settings-btn').addEventListener('click', updateSessionSettings);
    console.log('✅ Session settings save button wired up');
  }
});

/* ======================================== 
   START NEW ACADEMIC SESSION
======================================== */

async function confirmStartNewSession() {
  // Check for pending promotions
  const pendingPromotions = await db.collection('promotions')
    .where('status', '==', 'pending')
    .get();
  
  const pendingCount = pendingPromotions.size;
  
  // Check for pupils in terminal class
  let pupilsInTerminalClass = 0;
  
  try {
    // Get class hierarchy to find terminal class
    const hierarchy = await window.classHierarchy.getHierarchy();
    
    if (hierarchy.length > 0) {
      const terminalClassName = hierarchy[hierarchy.length - 1].name;
      
      const pupilsSnap = await db.collection('pupils')
        .where('class.name', '==', terminalClassName)
        .get();
      
      pupilsInTerminalClass = pupilsSnap.docs.filter(d => { const x = d.data(); return x.status !== 'alumni' && x.isActive !== false; }).length;
    }
  } catch (error) {
    console.error('Error checking terminal class pupils:', error);
  }
  
  // Build warning message
  const issues = [];
  
  if (pendingCount > 0) {
    issues.push(`• ${pendingCount} pending promotion request(s) not yet approved`);
  }
  
  if (pupilsInTerminalClass > 0) {
    issues.push(`• ${pupilsInTerminalClass} pupil(s) still in terminal class (should be in alumni)`);
  }
  
  // Show blocking or warning dialog
  if (issues.length > 0) {
    const warningMessage = 
      'WARNING: Issues detected before starting new session:\n\n' +
      issues.join('\n') + '\n\n' +
      'RECOMMENDATIONS:\n' +
      '1. Approve or reject all pending promotions\n' +
      '2. Move terminal class pupils to alumni\n' +
      '3. Verify all teachers have completed their work\n\n' +
      'Do you want to:\n' +
      '• Click CANCEL to fix these issues first (RECOMMENDED)\n' +
      '• Click OK to force start anyway (NOT RECOMMENDED)';
    
    const forceProceed = confirm(warningMessage);
    
    if (!forceProceed) {
      window.showToast?.('Session start cancelled. Please resolve pending issues first.', 'info', 5000);
      return;
    }
    
    // Admin chose to force - require password confirmation
    const adminConfirm = prompt(
      'FORCE START NEW SESSION\n\n' +
      'This will archive the current session with unresolved issues.\n\n' +
      'Type "FORCE START" (without quotes) to confirm:'
    );
    
    if (adminConfirm !== 'FORCE START') {
      window.showToast?.('Session start cancelled', 'info');
      return;
    }
    
    // Log forced start with issues
    await db.collection('session_issues').add({
      sessionStartedAt: firebase.firestore.FieldValue.serverTimestamp(),
      forcedBy: auth.currentUser.uid,
      pendingPromotions: pendingCount,
      pupilsInTerminalClass: pupilsInTerminalClass,
      issues: issues,
      type: 'forced_session_start'
    });
    
  } else {
    const confirmation = confirm(
      'START NEW ACADEMIC SESSION?\n\n' +
      'This will:\n' +
      '• Archive the current session\n' +
      '• Create a new session (next year)\n' +
      '• Reset current term to "First Term"\n' +
      '• Copy this session\'s holidays and breaks into the new one\n' +
      '• Open promotion period for teachers\n\n' +
      'Continue?'
    );
    
    if (!confirmation) return;
    
    // Double confirmation
    const doubleCheck = prompt(
      'Type "START NEW SESSION" (without quotes) to confirm:'
    );
    
    if (doubleCheck !== 'START NEW SESSION') {
      window.showToast?.('Action cancelled', 'info');
      return;
    }
  }
  
  const missing = await classesMissingFee('First Term');
  if (missing.length && !confirm(
    `${missingFeeText(missing, 'First Term')}\n\nThose pupils cannot pay First Term fees until you set them.\n\nStart the new session anyway?`
  )) return;

  // Proceed with session start
  await startNewSession();
}

async function startNewSession() {
  const btn = document.getElementById('start-new-session-btn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="btn-loading">Starting new session...</span>';
  }
  
  try {
    const settingsDoc = await db.collection('settings').doc('current').get();
    
    if (!settingsDoc.exists) {
      window.showToast?.('No current session found', 'danger');
      return;
    }
    
    const currentData = settingsDoc.data();
    const currentSession = currentData.currentSession;
    
    if (!currentSession || !currentSession.endYear) {
      window.showToast?.('Invalid session data. Please configure settings first.', 'danger');
      return;
    }
    
    // Lock every report card of the session that is ending (Third Term) before anything changes.
    if (window.ReportFreeze) {
      const frz = await window.ReportFreeze.freezeBeforeTransition(
        `${currentSession.endYear}/${currentSession.endYear + 1}`, 'First Term');
      if (!frz.ok) {
        window.showToast?.('New session not started because the report cards could not be locked.', 'warning', 8000);
        return;
      }
    }

    // Archive current session
    const archiveId = `${currentSession.startYear}-${currentSession.endYear}`;
    await db.collection('sessions').doc(archiveId).set({
      ...currentSession,
      status: 'archived',
      archivedAt: firebase.firestore.FieldValue.serverTimestamp(),
      archivedBy: auth.currentUser.uid
    });
    
    // Create new session
    const newStartYear = currentSession.endYear;
    const newEndYear = currentSession.endYear + 1;
    const newSessionName = `${newStartYear}/${newEndYear}`;
    
    const newStartDate = new Date(newStartYear, 8, 1);
    const newEndDate = new Date(newEndYear, 6, 31);
    const newResumptionDate = new Date(newStartYear, 8, 1);
    
    window.finance?.clearFeeCache?.();
    await db.collection('settings').doc('current').update({
      currentSession: {
        name: newSessionName,
        startYear: newStartYear,
        endYear: newEndYear,
        startDate: firebase.firestore.Timestamp.fromDate(newStartDate),
        endDate: firebase.firestore.Timestamp.fromDate(newEndDate)
      },
      session: newSessionName,
      term: 'First Term',
      resumptionDate: firebase.firestore.Timestamp.fromDate(newResumptionDate),
      promotionPeriodActive: true,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    window.SessionCache?.clearCache('settings');

    // Bring last session's holidays and breaks forward, so the calendar never starts empty.
    await window.restoreCalendarForNewSession?.(`${currentSession.startYear}/${currentSession.endYear}`, newSessionName);

// ════════════════════════════════════════════════════════════════
// New-session arrears migration
// ════════════════════════════════════════════════════════════════

console.log('🔄 Migrating arrears from old session to new session (on the school server)...');

const oldSessionName = `${currentSession.startYear}/${currentSession.endYear}`;
const syncResult = await runFinanceSync('rollover');
const pupilsWithArrears  = syncResult.withArrears;
const totalArrearsAmount = syncResult.totalArrears;
const newDocsCreated     = syncResult.created;

if (syncResult.errors > 0) {
  window.showToast?.(
    `${syncResult.errors} pupil(s) could not be updated. Please click "Migrate Arrears" in Fee Management to finish them.`,
    'warning', 10000
  );
}

window.showToast?.(
  `✓ New session ${newSessionName} started!\n\n` +
  `Arrears Migration:\n` +
  `• ${pupilsWithArrears} pupils with outstanding balances\n` +
  `• Total carried forward: ₦${totalArrearsAmount.toLocaleString()}\n` +
  `• ${newDocsCreated} new payment records created\n\n` +
  `Promotion period is now ACTIVE for teachers.`,
  'success',
  12000
);
    
    await loadCurrentSettings();
    await loadSessionHistory();
    
  } catch (error) {
    console.error('Error starting new session:', error);
    window.handleError(error, 'Failed to start new session');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = 'Start New Session';
    }
  }
}

// Make function globally available
window.confirmStartNewSession = confirmStartNewSession;

/* ========================================
CLASS HIERARCHY MANAGEMENT
======================================== */
let currentHierarchy = null;

async function loadClassHierarchyUI() {
  const container = document.getElementById('hierarchy-container');
  
  if (!container) {
    console.error('❌ hierarchy-container element not found in DOM');
    return;
  }
  
  console.log('📋 Loading class hierarchy UI...');
  
  try {
    const classesSnapshot = await db.collection('classes').orderBy('name').get();
    
    if (classesSnapshot.empty) {
      console.warn('⚠️ No classes found in classes collection');
      renderEmptyHierarchyUI();
      return;
    }
    
    console.log(`✓ Found ${classesSnapshot.size} classes in database`);
    
    // Get all classes as objects
    const allClasses = [];
    classesSnapshot.forEach(doc => {
      allClasses.push({
        id: doc.id,
        name: doc.data().name || 'Unnamed Class'
      });
    });
    
    // Get saved hierarchy order from settings
    const hierarchyDoc = await db.collection('settings').doc('classHierarchy').get();
    
    let orderedClasses = [];
    
    if (hierarchyDoc.exists && hierarchyDoc.data().orderedClassIds) {
      const savedOrder = hierarchyDoc.data().orderedClassIds;
      console.log(`✓ Found saved order with ${savedOrder.length} classes`);
      
      // Sort classes according to saved order
      savedOrder.forEach(classId => {
        const found = allClasses.find(c => c.id === classId);
        if (found) {
          orderedClasses.push(found);
        }
      });
      
      // Add any NEW classes that aren't in the saved order yet (append to end)
      allClasses.forEach(cls => {
        if (!savedOrder.includes(cls.id)) {
          orderedClasses.push(cls);
          console.log(`➕ Adding new class "${cls.name}" to hierarchy`);
        }
      });
    } else {
      // No saved order - use alphabetical order from classes
      console.log('ℹ️ No saved order found, using alphabetical order');
      orderedClasses = allClasses.sort((a, b) => a.name.localeCompare(b.name));
    }
    
    console.log(`✓ Rendering ${orderedClasses.length} classes in hierarchy UI`);
    renderHierarchyUI(orderedClasses);
    
  } catch (error) {
    console.error('❌ Error loading class hierarchy UI:', error);
    if (container) {
      container.innerHTML = `
        <div class="hx-error">
          <p><strong>Could not load classes</strong></p>
          <p>${error.message}</p>
          <button class="btn" data-on-click="refreshHierarchyUI">
            Try again
          </button>
        </div>
      `;
    }
    window.showToast?.('Failed to load class hierarchy', 'danger');
  }
}

function renderEmptyHierarchyUI() {
  const container = document.getElementById('hierarchy-container');
  if (!container) return;
  
  console.log('📭 Rendering empty hierarchy UI');
  
  container.innerHTML = AdminUI.emptyState({
    art: 'classes',
    title: 'No classes yet',
    desc: 'Create your classes in the <strong>Classes</strong> section first, then come back to put them in progression order.',
    action: { label: 'Go to Classes', act: 'showSection', args: ['classes'] }
  });
}

function renderHierarchyUI(orderedClasses) {
  const container = document.getElementById('hierarchy-container');
  if (!container) {
    console.error('❌ hierarchy-container element not found in DOM');
    return;
  }

  if (!Array.isArray(orderedClasses) || orderedClasses.length === 0) {
    console.warn('⚠️ No classes provided to renderHierarchyUI');
    renderEmptyHierarchyUI();
    return;
  }

  console.log(`🎨 Rendering ${orderedClasses.length} classes in UI`);

  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const ARROW_UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>';
  const ARROW_DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  const total = orderedClasses.length;

  container.innerHTML = `
    <div class="hx">
      <div class="hx-list-wrap">
        <div id="sortable-class-list" class="sortable-list" role="list" aria-label="Classes in progression order"></div>
      </div>

      <aside class="hx-aside">
        <div class="hx-count">
          <strong>${total}</strong>
          <span>${total === 1 ? 'class' : 'classes'}</span>
        </div>
        <p>Drag a class, or use its arrows, to change its place. The last class is the graduation class.</p>
        <div class="hx-actions">
          <button class="btn" data-on-click="saveHierarchyOrder">
            Save progression order
          </button>
          <button class="btn btn-secondary" data-on-click="refreshHierarchyUI">
            Refresh from Classes
          </button>
        </div>
        <p class="hx-tip">Added or removed a class? Make the change in the Classes section, then refresh here.</p>
      </aside>
    </div>
  `;

  const listContainer = document.getElementById('sortable-class-list');
  if (!listContainer) {
    console.error('❌ sortable-class-list not found after innerHTML update');
    return;
  }

  // ── Build items ──────────────────────────────────────────────────────────
  orderedClasses.forEach((cls, index) => {
    const itemDiv = document.createElement('div');
    itemDiv.className = 'hierarchy-item draggable';
    itemDiv.draggable = true;
    itemDiv.dataset.classId = cls.id;
    itemDiv.dataset.index = index;

    const isTerminal = index === orderedClasses.length - 1;
    itemDiv.setAttribute('role', 'listitem');
    if (isTerminal) itemDiv.classList.add('is-terminal');

    itemDiv.innerHTML = `
      <span class="drag-handle" aria-hidden="true"></span>
      <span class="hierarchy-number">${index + 1}</span>
      <span class="hx-text">
        <span class="class-name">${esc(cls.name)}</span>
        ${isTerminal ? '<span class="terminal-badge">Terminal/Graduation Class</span>' : ''}
      </span>
      <span class="hx-move">
        <button type="button" class="hx-move-btn" data-dir="up" aria-label="Move ${esc(cls.name)} up">${ARROW_UP}</button>
        <button type="button" class="hx-move-btn" data-dir="down" aria-label="Move ${esc(cls.name)} down">${ARROW_DOWN}</button>
      </span>
    `;

    listContainer.appendChild(itemDiv);
  });

  // ── Drag state ───────────────────────────────────────────────────────────
  let dragSrc = null;   
  let dragSrcIndex = -1;  

  // ── Helper: re-number all items, update terminal badge and arrow states ───
  function updateNumbers() {
    const items = listContainer.querySelectorAll('.hierarchy-item');
    items.forEach((item, idx) => {
      const numEl = item.querySelector('.hierarchy-number');
      if (numEl) numEl.textContent = idx + 1;

      const textEl = item.querySelector('.hx-text');
      const badge = item.querySelector('.terminal-badge');
      const isLast = idx === items.length - 1;

      item.classList.toggle('is-terminal', isLast);

      if (isLast && !badge && textEl) {
        const span = document.createElement('span');
        span.className = 'terminal-badge';
        span.textContent = 'Terminal/Graduation Class';
        textEl.appendChild(span);
      } else if (!isLast && badge) {
        badge.remove();
      }

      const up = item.querySelector('.hx-move-btn[data-dir="up"]');
      const down = item.querySelector('.hx-move-btn[data-dir="down"]');
      if (up) up.disabled = idx === 0;
      if (down) down.disabled = isLast;
    });
  }
  updateNumbers();

  // ── Arrow buttons: the only way to reorder on touch screens ───────────────
  listContainer.addEventListener('click', function (e) {
    const btn = e.target.closest('.hx-move-btn');
    if (!btn || btn.disabled) return;
    const item = btn.closest('.hierarchy-item');
    if (!item) return;

    if (btn.dataset.dir === 'up' && item.previousElementSibling) {
      listContainer.insertBefore(item, item.previousElementSibling);
    } else if (btn.dataset.dir === 'down' && item.nextElementSibling) {
      listContainer.insertBefore(item.nextElementSibling, item);
    }
    updateNumbers();

    // Keep the keyboard on the same arrow; fall back to the other one at the ends
    let target = item.querySelector('.hx-move-btn[data-dir="' + btn.dataset.dir + '"]');
    if (target && target.disabled) {
      target = item.querySelector('.hx-move-btn:not(:disabled)');
    }
    if (target) target.focus();
  });

  // ── Helper: get element directly below the cursor in the list ─────────────
  function getDragAfterElement(y) {
    const draggables = [...listContainer.querySelectorAll('.hierarchy-item:not(.dragging)')];

    return draggables.reduce((closest, child) => {
      const box = child.getBoundingClientRect();
      const offset = y - box.top - box.height / 2;
      if (offset < 0 && offset > closest.offset) {
        return { offset, element: child };
      }
      return closest;
    }, { offset: Number.NEGATIVE_INFINITY }).element;
  }

  // ── Attach listeners to each item ────────────────────────────────────────
  function attachListeners(item) {
    item.addEventListener('dragstart', function (e) {
      dragSrc = this;
      dragSrcIndex = [...listContainer.children].indexOf(this);
      this.classList.add('dragging');
      this.style.opacity = '0.4';
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', this.dataset.classId);
    });

    item.addEventListener('dragend', function () {
      this.classList.remove('dragging');
      this.style.opacity = '';
      dragSrc = null;
      dragSrcIndex = -1;
      // Clear any hover highlights
      listContainer.querySelectorAll('.hierarchy-item').forEach(el => {
        el.style.borderTop = '';
        el.style.borderBottom = '';
      });
      updateNumbers();
    });

    item.addEventListener('dragover', function (e) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    });

    item.addEventListener('drop', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (!dragSrc || dragSrc === this) return;

      // Determine drop position relative to the target's midpoint
      const box = this.getBoundingClientRect();
      const midY = box.top + box.height / 2;
      const insertBefore = e.clientY < midY;

      if (insertBefore) {
        listContainer.insertBefore(dragSrc, this);
      } else {
        listContainer.insertBefore(dragSrc, this.nextSibling);
      }
    });
  }

  listContainer.querySelectorAll('.hierarchy-item').forEach(attachListeners);

  // ── Container-level dragover: handle dragging over the empty bottom area ──
  listContainer.addEventListener('dragover', function (e) {
    e.preventDefault();
    if (!dragSrc) return;

    const afterEl = getDragAfterElement(e.clientY);
    if (afterEl == null) {
      listContainer.appendChild(dragSrc);
    } else {
      listContainer.insertBefore(dragSrc, afterEl);
    }
  });

  // ── saveHierarchyOrder ────────────────────────────────────────────────────
  window.saveHierarchyOrder = async function () {
    const items = listContainer.querySelectorAll('.hierarchy-item');

    if (items.length === 0) {
      window.showToast?.('No classes to save', 'warning');
      return;
    }

    const orderedClassIds = Array.from(items).map(item => item.dataset.classId);

    try {
      const result = await window.classHierarchy.saveClassHierarchy(orderedClassIds);

      if (result.success) {
        window.showToast?.('Class progression order saved successfully!', 'success');
        await loadClassHierarchyUI();
      } else {
        window.showToast?.('Failed to save progression order', 'danger');
      }
    } catch (error) {
      console.error('Error saving hierarchy order:', error);
      window.handleError?.(error, 'Failed to save progression order');
    }
  };

  // ── refreshHierarchyUI ────────────────────────────────────────────────────
  window.refreshHierarchyUI = async function () {
    console.log('🔄 Refreshing hierarchy from classes...');

    const btn = document.querySelector('#hierarchy-container button.btn-secondary');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="btn-loading">Refreshing...</span>';
    }

    try {
      await window.classHierarchy.initializeClassHierarchy();
      await loadClassHierarchyUI();
      window.showToast?.('Refreshed from Classes section', 'success');
    } catch (error) {
      console.error('❌ Error refreshing hierarchy:', error);
      window.showToast?.('Failed to refresh hierarchy', 'danger');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = 'Refresh from Classes';
      }
    }
  };

  console.log(`✓ Successfully rendered ${orderedClasses.length} classes in hierarchy UI`);
}

/**
 * Automatic arrears migration when term changes
 */
async function migrateArrearsOnTermChange(oldTerm, newTerm, session) {
  // The school server closes the old term (repairing its figures if needed),
  // then creates or refreshes every pupil's record for the new term.
  const r = await runFinanceSync('rollover');
  if (r.errors > 0) {
    throw new Error(`${r.errors} pupil(s) could not be updated. Run "Migrate Arrears" again from Fee Management to finish them.`);
  }
  return {
    success: true,
    count: r.created + r.updated,
    arrearsCount: r.withArrears,
    totalArrears: r.totalArrears
  };
}

window.migrateArrearsOnTermChange = migrateArrearsOnTermChange;
// Export hierarchy functions globally
window.loadClassHierarchyUI = loadClassHierarchyUI;
window.renderEmptyHierarchyUI = renderEmptyHierarchyUI;
window.renderHierarchyUI = renderHierarchyUI;
window.showSection = showSection;

// Make functions globally available
window.editFeeStructure = editFeeStructure;


console.log('✅ Complete fee management fixes loaded');

// Make all UI functions globally available
window.showTeacherForm = showTeacherForm;
window.cancelTeacherForm = cancelTeacherForm;
window.showPupilForm = showPupilForm;
window.cancelPupilForm = cancelPupilForm;
window.editPupil = editPupil;
window.showClassForm = showClassForm;
window.addClass = addClass;
window.showSubjectForm = showSubjectForm;
window.addSubject = addSubject;
window.assignTeacherToClass = assignTeacherToClass;
window.unassignTeacher = unassignTeacher;
window.showAnnounceForm = showAnnounceForm;
window.addAnnouncement = addAnnouncement;
window.loadCurrentSettings = loadCurrentSettings;
window.loadAlumni = loadAlumni;

/* ======================================== 
   SESSION VALIDATION ON LOAD
======================================== */

window.addEventListener('load', async () => {
  try {
    const settings = await window.getCurrentSettings();
    
    // Check if session is configured
    if (!settings.session || !settings.currentSession) {
      window.showToast?.(
        'School settings incomplete. Please configure session details in School Settings.',
        'warning',
        8000
      );
      console.warn('Session not configured properly:', settings);
    } else {
      console.log('✓ Session validated:', settings.session);
    }
  } catch (error) {
    console.error('Error validating session:', error);
  }
});

console.log('✓ Session validation loaded');

/* ========================================
   INITIALIZE LUCIDE ICONS
======================================== */

document.addEventListener('DOMContentLoaded', () => {
    // Initialize Lucide icons
    if (typeof lucide !== 'undefined') {
        lucide.createIcons();
        console.log('✓ Lucide icons initialized');
    }
});

// Toggle all pupils selection for bulk operations
function toggleAllPupils(masterCheckbox) {
  console.log('🔘 toggleAllPupils called:', masterCheckbox?.checked);
  
  const checkboxes = document.querySelectorAll('.pupil-checkbox');
  const isChecked = masterCheckbox.checked;
  
  checkboxes.forEach(checkbox => {
    checkbox.checked = isChecked;
  });
  
  updateBulkActionButtons();
}

window.toggleAllPupils = toggleAllPupils;
window.updateBulkActionButtons = updateBulkActionButtons;
window.applyBulkAction = applyBulkAction;
window.bulkReassignClass = bulkReassignClass;
window.bulkDeletePupils = bulkDeletePupils;

console.log('✓ Bulk operations functions loaded and exposed globally');

/**
 * Export all pupils data to CSV
 */
async function exportPupilsData() {
    try {
        window.showToast?.('Preparing pupils export...', 'info', 2000);

        const snap = await getOnRollPupils();

        if (snap.empty) {
            window.showToast?.('No pupils found to export', 'warning', 4000);
            return;
        }

        const headers = [
            'Name', 'Admission No', 'Class', 'Gender', 'Date of Birth',
            'Parent Name', 'Parent Email', 'Contact', 'Address', 'Email'
        ];

        const rows = snap.docs.filter(d => { const x = d.data(); return x.status !== 'alumni' && x.isActive !== false; }).map(doc => {
            const p = doc.data();
            return [
                p.name || '',
                p.admissionNo || '',
                p.class?.name || p.class || '-',
                p.gender || '',
                p.dob || '',
                p.parentName || '',
                p.parentEmail || '',
                p.contact || '',
                p.address || '',
                p.email || ''
            ];
        });

        const csv = [
            headers,
            ...rows
        ].map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))
         .join('\n');

        downloadCSV(csv, `pupils_export_${new Date().toISOString().split('T')[0]}.csv`);

        window.showToast?.(`Exported ${rows.length} pupil record(s)`, 'success');
    } catch (err) {
        console.error('Pupils export failed:', err);
        window.showToast?.('Export failed. Please try again.', 'danger');
    }
}

/**
 * Export results (filtered by term/session)
 */
async function exportResultsData() {
    try {
        const term = prompt('Enter term (First Term / Second Term / Third Term):')?.trim();
        if (!term) return;

        const session = prompt('Enter session (e.g. 2025/2026) or leave empty for all:')?.trim();

        window.showToast?.('Preparing results export...', 'info', 2000);

        let query = db.collection('results');
        if (term)   query = query.where('term', '==', term);
        if (session) query = query.where('session', '==', session);

        const snap = await query.get();

        if (snap.empty) {
            window.showToast?.('No results found for selected filters', 'warning');
            return;
        }

        const headers = ['Pupil ID', 'Term', 'Session', 'Subject', 'CA Score', 'Exam Score', 'Total'];

        const rows = snap.docs.map(doc => {
            const r = doc.data();
            const total = (Number(r.caScore) || 0) + (Number(r.examScore) || 0);
            return [
                r.pupilId || '',
                r.term || '',
                r.session || '',
                r.subject || '',
                r.caScore ?? 0,
                r.examScore ?? 0,
                total
            ];
        });

        const csv = [
            headers,
            ...rows
        ].map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))
         .join('\n');

        const filename = `results_${term.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.csv`;
        downloadCSV(csv, filename);

        window.showToast?.(`Exported ${snap.size} result record(s)`, 'success');
    } catch (err) {
        console.error('Results export failed:', err);
        window.showToast?.('Export failed. Please try again.', 'danger');
    }
}

// ─── Helper ──────────────────────────────────────────────────────────────────
function downloadCSV(content, filename) {
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
}

// Expose globally
window.exportPupilsData = exportPupilsData;
window.exportResultsData = exportResultsData;

console.log('✓ Data export functions loaded');

/**
 * ✅ Helper functions for financial calculations
 */
window.getPreviousSessionName = function(currentSession) {
    const match = currentSession.match(/(\d{4})\/(\d{4})/);
    if (!match) return null;
    
    const startYear = parseInt(match[1]);
    const endYear = parseInt(match[2]);
    
    return `${startYear - 1}/${endYear - 1}`;
};

/* ========================================
   BULK RESULT APPROVAL
======================================== */

/**
 * Approve the ticked submissions, or every pending one when nothing is ticked
 * (or when called with ignoreSelection = true, as "Approve All Pending" does).
 * Ticks are remembered across pages, so rows on other pages are included.
 */
async function approveAllPendingResults(ignoreSelection = false) {
  const useSelected = ignoreSelection !== true && _resultSelection.size > 0;

  const targetIds = useSelected
    ? Array.from(_resultSelection)
    : null;

  // If no checkboxes selected, fetch all pending from Firestore
  let submissionIds = [];

  if (useSelected) {
    submissionIds = targetIds;
  } else {
    try {
      const snap = await db.collection('result_submissions')
        .where('status', '==', 'pending')
        .get();

      if (snap.empty) {
        window.showToast?.('No pending result submissions found.', 'info');
        return;
      }

      submissionIds = snap.docs.map(doc => doc.id);
    } catch (error) {
      console.error('❌ Error fetching pending submissions:', error);
      window.showToast?.('Failed to fetch pending submissions.', 'danger');
      return;
    }
  }

  if (submissionIds.length === 0) {
    window.showToast?.('No submissions selected or pending.', 'info');
    return;
  }

  const confirmed = confirm(
    `Approve ${submissionIds.length} pending result submission(s)?\n\n` +
    'This will publish all selected results and make them visible to pupils.\n\n' +
    'Continue?'
  );

  if (!confirmed) return;

  const btn = document.getElementById('approve-all-results-btn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="btn-loading">Approving...</span>';
  }

  let successCount = 0;
  let skipCount = 0;
  let failCount = 0;

  // A few at a time. Each one is claimed in its own transaction, which also
  // re-checks its status, and no two submissions write the same result record.
  for (let i = 0; i < submissionIds.length; i += 4) {
    await Promise.all(submissionIds.slice(i, i + 4).map(async (submissionId) => {
      try {
        if (await _approveSubmissionSilently(submissionId)) successCount++;
        else skipCount++;
      } catch (error) {
        console.error(`❌ Failed to approve submission ${submissionId}:`, error);
        failCount++;
      }
    }));
  }

  // Refresh UI once after all approvals
  await loadResultApprovals();

  const message =
    `Bulk Approval Complete!\n\n` +
    `• Approved: ${successCount}\n` +
    `• Skipped (already processed): ${skipCount}\n` +
    `• Failed: ${failCount}`;

  window.showToast?.(message, failCount > 0 ? 'warning' : 'success', 8000);

  if (btn) {
    btn.disabled = false;
    btn.innerHTML = '✓ Approve All Pending';
  }
}

/**
 * Internal: approve one submission without UI refresh or confirm dialog.
 * Mirrors approveResultSubmission() exactly, minus the confirm + reload.
 */
async function _approveSubmissionSilently(submissionId) {
  const submissionRef = db.collection('result_submissions').doc(submissionId);
  let submissionData;

  // ✅ IDEMPOTENCY GUARD — same as approveResultSubmission
  try {
    await db.runTransaction(async (transaction) => {
      const doc = await transaction.get(submissionRef);

      if (!doc.exists) throw new Error('SUBMISSION_NOT_FOUND');

      const data = doc.data();

      if (data.status === 'approved') throw new Error('ALREADY_APPROVED');

      const stuckApproving = data.status === 'approving' &&
        data.approvingStartedAt && data.approvingStartedAt.toMillis &&
        (Date.now() - data.approvingStartedAt.toMillis()) > 120000;
      if (data.status !== 'pending' && !stuckApproving) throw new Error(`INVALID_STATUS:${data.status}`);

      transaction.update(submissionRef, {
        status: 'approving',
        approvingBy: auth.currentUser.uid,
        approvingStartedAt: firebase.firestore.FieldValue.serverTimestamp()
      });

      submissionData = data;
    });
  } catch (txError) {
    // Handled by someone else meanwhile: skipped, not a failure
    if (/^(ALREADY_APPROVED|SUBMISSION_NOT_FOUND|INVALID_STATUS)/.test(txError.message)) return false;
    throw txError;
  }

  try {
    const { classId, term, subject, session } = submissionData;

    const draftsSnap = await raDraftQuery(submissionData).get();

    if (draftsSnap.empty) {
      await _sendBackEmptySubmission(submissionRef, 'No saved scores were found for this subject in session ' + session + '.');
      throw new Error(`No saved scores for ${submissionData.className || ''} ${subject} — sent back to the teacher`);
    }

    const validDrafts = [];
    draftsSnap.forEach(doc => {
      if (doc.data().session === session) validDrafts.push(doc);
    });

    if (validDrafts.length === 0) {
      await _sendBackEmptySubmission(submissionRef, 'The saved scores belong to a different school session.');
      throw new Error(`Session mismatch for ${submissionData.className || ''} ${subject} — sent back to the teacher`);
    }

    const batch = db.batch();
    let copiedCount = 0;

    validDrafts.forEach(draftDoc => {
      const draftData = draftDoc.data();
      const encodedSession = session.replace(/\//g, '-');
      const finalDocId = `${draftData.pupilId}_${encodedSession}_${term}_${subject}`;

      batch.set(db.collection('results').doc(finalDocId), {
        ...draftData,
        status:      'approved',
        approvedAt:  firebase.firestore.FieldValue.serverTimestamp(),
        approvedBy:  auth.currentUser.uid,
        publishedAt: firebase.firestore.FieldValue.serverTimestamp()
      });

      copiedCount++;
    });

    batch.update(submissionRef, {
      status:           'approved',
      approvedBy:       auth.currentUser.uid,
      approvedAt:       firebase.firestore.FieldValue.serverTimestamp(),
      resultsPublished: copiedCount
    });

    await batch.commit();
  } catch (error) {
    // Hand it back to "pending", or it would vanish from the list while unfinished
    try {
      const current = await submissionRef.get();
      if (current.exists && current.data().status === 'approving') {
        await submissionRef.update({
          status: 'pending',
          approvingBy: firebase.firestore.FieldValue.delete(),
          approvingStartedAt: firebase.firestore.FieldValue.delete()
        });
      }
    } catch (rollbackError) {
      console.error('❌ Rollback failed:', rollbackError.message);
    }
    throw error;
  }

  console.log(`✅ Silently approved submission ${submissionId}: ${copiedCount} results published`);
  return true;
}

/**
 * A single row checkbox was ticked or cleared.
 */
function onResultCheckboxChange(checkbox) {
  const id = checkbox.dataset.submissionId;
  if (checkbox.checked) _resultSelection.add(id);
  else _resultSelection.delete(id);
  updateResultsBulkButtons();
}

/**
 * "Select All" ticks every pending submission, including those on other pages.
 */
function toggleAllResultsSelection(masterCheckbox) {
  if (masterCheckbox.checked) _pendingSubmissionIds.forEach(id => _resultSelection.add(id));
  else _resultSelection.clear();

  document.querySelectorAll('.result-submission-checkbox').forEach(cb => {
    cb.checked = masterCheckbox.checked;
  });
  updateResultsBulkButtons();
}

/**
 * Update the bulk bar (button label, "Select All" state) from the selection.
 */
function updateResultsBulkButtons() {
  const count = _resultSelection.size;
  const total = _pendingSubmissionIds.length;

  const approveSelectedBtn = document.getElementById('approve-selected-results-btn');
  if (approveSelectedBtn) {
    approveSelectedBtn.disabled = count === 0;
    approveSelectedBtn.textContent = count > 0
      ? `✓ Approve Selected (${count})`
      : '✓ Approve Selected';
  }

  const master = document.getElementById('select-all-results');
  if (master) {
    master.checked = total > 0 && count === total;
    master.indeterminate = count > 0 && count < total;
  }

  const label = document.getElementById('select-all-results-label');
  if (label) label.textContent = total > 0 ? `Select All (${total})` : 'Select All';
}

// Expose globally
window.approveAllPendingResults = approveAllPendingResults;
window.toggleAllResultsSelection = toggleAllResultsSelection;
window.onResultCheckboxChange = onResultCheckboxChange;
window.updateResultsBulkButtons = updateResultsBulkButtons;

/* ============================================================
   RESULT APPROVAL — INLINE PERFORMANCE PREVIEW PANEL
   ============================================================ */

function computePreviewStats(drafts) {
  if (!drafts || drafts.length === 0) {
    return null;
  }

  const scores = drafts.map(d => {
    const ca   = Number(d.caScore)   || 0;
    const exam = Number(d.examScore) || 0;
    return ca + exam;
  });

  const total   = scores.reduce((sum, s) => sum + s, 0);
  const average = total / scores.length;
  const highest = Math.max(...scores);
  const lowest  = Math.min(...scores);
  const passed  = scores.filter(s => s >= 50).length;
  const failed  = scores.length - passed;
  const passRate = ((passed / scores.length) * 100).toFixed(1);

  // Grade distribution using existing getGrade() logic
  const gradeMap = { A1: 0, B2: 0, B3: 0, C4: 0, C5: 0, C6: 0, D7: 0, D8: 0, F9: 0 };
  scores.forEach(s => {
    const g = getGrade(s);
    gradeMap[g] = (gradeMap[g] || 0) + 1;
  });

  return {
    count:     scores.length,
    average:   average.toFixed(1),
    highest,
    lowest,
    passed,
    failed,
    passRate,
    gradeMap,
    scores
  };
}

function renderResultPreviewPanel(stats, meta) {
  if (!stats) {
    return `
      <div style="padding:var(--space-lg); text-align:center; color:var(--color-gray-600);">
        No draft results found for this submission. The teacher may not have saved scores yet.
      </div>
    `;
  }

  const avgNum      = parseFloat(stats.average);
  const avgGrade    = getGrade(avgNum);
  const avgRemark   = getRemark(avgNum);

  // Colour coding for average
  const avgColor =
    avgNum >= 70 ? '#16a34a' :
    avgNum >= 50 ? '#d97706' :
                   '#dc2626';

  // Grade bar — only grades that have at least 1 pupil
  const gradeOrder = ['A1','B2','B3','C4','C5','C6','D7','D8','F9'];
  const gradeColors = {
    A1: '#16a34a', B2: '#22c55e', B3: '#4ade80',
    C4: '#84cc16', C5: '#a3e635', C6: '#facc15',
    D7: '#fb923c', D8: '#f97316', F9: '#dc2626'
  };

  const gradeBars = gradeOrder
    .filter(g => stats.gradeMap[g] > 0)
    .map(g => {
      const count   = stats.gradeMap[g];
      const percent = ((count / stats.count) * 100).toFixed(0);
      return `
        <div style="display:flex; align-items:center; gap:var(--space-sm); margin-bottom:6px;">
          <span style="
            min-width:28px;
            font-size:11px;
            font-weight:700;
            color:white;
            background:${gradeColors[g]};
            padding:2px 6px;
            border-radius:4px;
            text-align:center;
          ">${g}</span>
          <div style="flex:1; height:10px; background:#e2e8f0; border-radius:999px; overflow:hidden;">
            <div style="
              width:${percent}%;
              height:100%;
              background:${gradeColors[g]};
              border-radius:999px;
              transition: width 0.4s ease;
            "></div>
          </div>
          <span style="min-width:48px; font-size:12px; color:#475569; text-align:right;">
            ${count} pupil${count !== 1 ? 's' : ''} (${percent}%)
          </span>
        </div>
      `;
    }).join('');

  // Score distribution sparkline (simple bar chart across pupils)
  const sparkBars = stats.scores
    .slice()
    .sort((a, b) => b - a)
    .map(s => {
      const h       = Math.max(4, Math.round((s / 100) * 48));
      const barColor =
        s >= 70 ? '#16a34a' :
        s >= 50 ? '#d97706' :
                  '#dc2626';
      return `<div title="${s}/100" style="
        width:6px;
        height:${h}px;
        background:${barColor};
        border-radius:2px 2px 0 0;
        flex-shrink:0;
      "></div>`;
    }).join('');

  return `
    <div style="
      background: linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%);
      border-top: 3px solid #00B2FF;
      padding: var(--space-xl);
      animation: previewFadeIn 0.25s ease;
    ">
      <style>
        @keyframes previewFadeIn {
          from { opacity: 0; transform: translateY(-6px); }
          to   { opacity: 1; transform: translateY(0); }
        }
      </style>

      <!-- Header row -->
      <div style="
        display:flex;
        justify-content:space-between;
        align-items:flex-start;
        margin-bottom:var(--space-lg);
        flex-wrap:wrap;
        gap:var(--space-md);
      ">
        <div>
          <h4 style="margin:0 0 4px; color:#0f172a; font-size:var(--text-lg);">
            Class Performance Preview
          </h4>
          <p style="margin:0; font-size:var(--text-sm); color:#64748b;">
            ${[meta.subject, meta.className, meta.term, meta.session].map(v => window.AdminUI.esc(v)).join(' &nbsp;·&nbsp; ')}
          </p>
        </div>
        <div style="
          background:white;
          border:2px solid ${avgColor};
          border-radius:var(--radius-lg);
          padding:var(--space-sm) var(--space-lg);
          text-align:center;
          min-width:90px;
        ">
          <div style="font-size:11px; color:#64748b; text-transform:uppercase; letter-spacing:0.05em;">
            Class Avg
          </div>
          <div style="font-size:var(--text-2xl); font-weight:800; color:${avgColor}; line-height:1.1;">
            ${stats.average}
          </div>
          <div style="font-size:11px; font-weight:700; color:${avgColor};">
            ${avgGrade} · ${avgRemark}
          </div>
        </div>
      </div>

      <!-- Key stats grid -->
      <div style="
        display:grid;
        grid-template-columns:repeat(auto-fit, minmax(110px, 1fr));
        gap:var(--space-md);
        margin-bottom:var(--space-xl);
      ">
        ${[
          { label: 'Pupils',    value: stats.count,       icon: '', color: '#0369a1' },
          { label: 'Highest',   value: stats.highest,     icon: '', color: '#16a34a' },
          { label: 'Lowest',    value: stats.lowest,      icon: '', color: '#dc2626' },
          { label: 'Passed',    value: stats.passed,      icon: '', color: '#16a34a' },
          { label: 'Failed',    value: stats.failed,      icon: '', color: '#dc2626' },
          { label: 'Pass Rate', value: stats.passRate + '%', icon: '', color: parseFloat(stats.passRate) >= 70 ? '#16a34a' : parseFloat(stats.passRate) >= 50 ? '#d97706' : '#dc2626' },
        ].map(item => `
          <div style="
            background:white;
            border:1px solid #e2e8f0;
            border-radius:var(--radius-md);
            padding:var(--space-md);
            text-align:center;
            box-shadow:0 1px 3px rgba(0,0,0,0.05);
          ">
            <div style="font-size:18px; margin-bottom:4px;">${item.icon}</div>
            <div style="font-size:var(--text-xl); font-weight:800; color:${item.color};">${item.value}</div>
            <div style="font-size:11px; color:#94a3b8; text-transform:uppercase; letter-spacing:0.04em;">${item.label}</div>
          </div>
        `).join('')}
      </div>

      <!-- Two-column bottom: grade distribution + score sparkline -->
      <div style="
        display:grid;
        grid-template-columns:1fr 1fr;
        gap:var(--space-xl);
      ">
        <!-- Grade Distribution -->
        <div>
          <p style="
            margin:0 0 var(--space-md);
            font-size:var(--text-sm);
            font-weight:700;
            color:#475569;
            text-transform:uppercase;
            letter-spacing:0.05em;
          ">Grade Distribution</p>
          ${gradeBars || '<p style="color:#94a3b8; font-size:var(--text-sm);">No grades to display</p>'}
        </div>

        <!-- Score Sparkline -->
        <div>
          <p style="
            margin:0 0 var(--space-md);
            font-size:var(--text-sm);
            font-weight:700;
            color:#475569;
            text-transform:uppercase;
            letter-spacing:0.05em;
          ">Score Distribution (ranked)</p>
          <div style="
            display:flex;
            align-items:flex-end;
            gap:2px;
            height:52px;
            padding:var(--space-xs) 0;
            overflow:hidden;
          ">
            ${sparkBars}
          </div>
          <div style="
            display:flex;
            justify-content:space-between;
            font-size:10px;
            color:#94a3b8;
            margin-top:4px;
          ">
            <span>Highest → Lowest</span>
            <span>Each bar = 1 pupil</span>
          </div>
        </div>
      </div>

      <!-- Pass/fail visual bar -->
      <div style="margin-top:var(--space-xl);">
        <div style="
          display:flex;
          justify-content:space-between;
          font-size:12px;
          font-weight:600;
          margin-bottom:6px;
          color:#475569;
        ">
          <span style="color:#16a34a;">Passed: ${stats.passed} (${stats.passRate}%)</span>
          <span style="color:#dc2626;">Failed: ${stats.failed} (${(100 - parseFloat(stats.passRate)).toFixed(1)}%)</span>
        </div>
        <div style="
          height:12px;
          border-radius:999px;
          overflow:hidden;
          background:#fee2e2;
          box-shadow:inset 0 1px 3px rgba(0,0,0,0.1);
        ">
          <div style="
            width:${stats.passRate}%;
            height:100%;
            background:linear-gradient(90deg, #16a34a, #4ade80);
            border-radius:999px;
            transition:width 0.5s ease;
          "></div>
        </div>
      </div>

      <!-- Recommendation banner -->
      <div style="
        margin-top:var(--space-lg);
        padding:var(--space-md) var(--space-lg);
        border-radius:var(--radius-md);
        background:${
          parseFloat(stats.passRate) >= 70 ? '#f0fdf4' :
          parseFloat(stats.passRate) >= 50 ? '#fffbeb' :
                                             '#fef2f2'
        };
        border-left:4px solid ${
          parseFloat(stats.passRate) >= 70 ? '#16a34a' :
          parseFloat(stats.passRate) >= 50 ? '#d97706' :
                                             '#dc2626'
        };
        font-size:var(--text-sm);
        color:${
          parseFloat(stats.passRate) >= 70 ? '#14532d' :
          parseFloat(stats.passRate) >= 50 ? '#78350f' :
                                             '#7f1d1d'
        };
      ">
        ${
          parseFloat(stats.passRate) >= 70
            ? `<strong>Good performance.</strong> Class average is ${stats.average}/100 with ${stats.passRate}% pass rate. Results appear suitable for approval.`
            : parseFloat(stats.passRate) >= 50
            ? `<strong>Mixed performance.</strong> Class average is ${stats.average}/100 with ${stats.passRate}% pass rate. Review carefully before approving.`
            : `<strong>Poor performance.</strong> Class average is ${stats.average}/100 with only ${stats.passRate}% pass rate. Consider rejecting and requesting review.`
        }
      </div>
    </div>
  `;
}

async function toggleResultPreview(submissionId, classId, term, subject, session, className) {
  const previewRowId = `preview-row-${submissionId}`;
  const btnId        = `preview-btn-${submissionId}`;

  const existingRow = document.getElementById(previewRowId);
  const btn         = document.getElementById(btnId);

  // Collapse if already open
  if (existingRow) {
    existingRow.remove();
    if (btn) {
      btn.textContent = 'Preview';
      btn.style.background = '';
    }
    return;
  }

  // Show loading state on button
  if (btn) {
    btn.textContent = 'Loading...';
    btn.disabled    = true;
  }

  try {
    // Fetch draft results (same query as approveResultSubmission)
    const draftsSnap = await raDraftQuery({ classId, term, subject, session }).get();

    // Filter by session client-side (mirrors existing approval logic)
    const validDrafts = [];
    draftsSnap.forEach(doc => {
      const d = doc.data();
      if (d.session === session) {
        validDrafts.push(d);
      }
    });

    const stats = computePreviewStats(validDrafts);
    const meta  = { subject, className, term, session };
    const html  = renderResultPreviewPanel(stats, meta);

    // Find the submission row and insert a new TR after it
    const submissionRow = document.querySelector(`tr[data-submission-id="${submissionId}"]`);

    if (!submissionRow) {
      console.error('Could not find submission row for', submissionId);
      return;
    }

    const colCount = submissionRow.querySelectorAll('td').length;

    const previewTr      = document.createElement('tr');
    previewTr.id         = previewRowId;
    previewTr.className  = 'result-preview-row';

    const previewTd      = document.createElement('td');
    previewTd.colSpan    = colCount;
    previewTd.style.padding = '0';
    previewTd.innerHTML  = html;

    previewTr.appendChild(previewTd);
    submissionRow.insertAdjacentElement('afterend', previewTr);

    if (btn) {
      btn.textContent      = 'Hide Preview';
      btn.style.background = '#e0f2fe';
      btn.disabled         = false;
    }

  } catch (error) {
    console.error('❌ Error loading result preview:', error);
    window.showToast?.('Failed to load result preview', 'danger');

    if (btn) {
      btn.textContent = 'Preview';
      btn.disabled    = false;
    }
  }
}

// Expose globally
window.toggleResultPreview  = toggleResultPreview;
window.computePreviewStats  = computePreviewStats;
window.renderResultPreviewPanel = renderResultPreviewPanel;

console.log('✅ Result approval performance preview loaded');
console.log('✅ Bulk result approval feature loaded');
console.log('✅ Financial helper functions loaded');
console.log('✅ Admin.js v7.0.0 loaded successfully');
console.log('User creation system: READY');
