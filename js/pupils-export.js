/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Pupils Data Export Module
 * Handles Excel and PDF exports with beautiful formatting
 */

'use strict';

/* ======================================== 
   EXCEL EXPORT USING SHEETJS
======================================== */

/**
 * Fetch the pupils who are currently on roll. Alumni (status "alumni") and
 * deactivated pupils (isActive === false) never belong in pupil data exports.
 * Returns an object that behaves like a Firestore snapshot (empty, size, docs, forEach).
 * A 30 second limit stops the button from showing "Generating..." forever
 * if the connection to the database stalls.
 */
async function getActivePupilsSnapshot() {
  const query = window.getOnRollPupils();   // admin.js: reads pupils without the alumni
  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('The pupil list took too long to load. Please check your connection and try again.')), 30000)
  );
  const snap = await Promise.race([query, timeout]);
  // Always export the teacher of the pupil's class today, not the copy saved on the pupil.
  const withTeacher = await window.getTeacherResolver();
  const docs = snap.docs
    .filter(d => d.data().isActive !== false)
    .map(d => {
      const pupil = withTeacher(d.data());
      return { id: d.id, data: () => pupil };
    });
  return {
    docs,
    size: docs.length,
    empty: docs.length === 0,
    forEach: fn => docs.forEach(fn)
  };
}

async function exportPupilsToExcel() {
  const btn = event?.target;
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="btn-loading">Generating Excel...</span>';
  }
  
  try {
    window.showToast?.('Preparing Excel export...', 'info', 3000);
    
    const pupilsSnapshot = await getActivePupilsSnapshot();
    
    if (pupilsSnapshot.empty) {
      window.showToast?.('No pupils data to export', 'warning');
      return;
    }
    
    // Same order as the PDF register: class by class in the school's order, then by name.
    const classes = await Promise.resolve(window.getAllClassesInOrder?.()).catch(() => []);
    const rank = new Map((classes || []).map((c, i) => [c.name, i]));
    const named = v => (v && typeof v === 'object' ? v.name : v) || '';
    const byText = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
    const position = p => rank.has(named(p.class)) ? rank.get(named(p.class)) : rank.size;
    const pupils = pupilsSnapshot.docs.map(d => d.data()).sort((a, b) =>
      position(a) - position(b) || byText(named(a.class), named(b.class)) || byText(a.name || '', b.name || ''));

    // One header row, so sorting and filtering work. Missing details are left blank.
    const excelData = [[
      'S/N', 'Full Name (first name first)', 'Admission No', 'Class', 'Gender', 'Date of Birth',
      'Assigned Teacher', 'Parent/Guardian Name', 'Phone Number', 'Parent Email', 'Address'
    ]];

    pupils.forEach((pupil, i) => {
      const birth = pupil.dob ? new Date(pupil.dob) : null;
      const gender = String(pupil.gender || '');
      excelData.push([
        i + 1,
        pupil.name || '',
        pupil.admissionNo || '',
        named(pupil.class),
        gender.charAt(0).toUpperCase() + gender.slice(1),
        birth && !isNaN(birth) ? birth.toLocaleDateString('en-GB') : (pupil.dob || ''),
        named(pupil.assignedTeacher),
        pupil.parentName || '',
        pupil.contact || '',
        pupil.parentEmail || '',
        pupil.address || ''
      ]);
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(excelData);

    ws['!cols'] = [6, 30, 15, 14, 10, 14, 25, 28, 18, 30, 45].map(wch => ({ wch }));
    ws['!autofilter'] = { ref: ws['!ref'] };

    XLSX.utils.book_append_sheet(wb, ws, 'Pupils Data');
    
    const today = new Date();
    const dateStr = today.toISOString().split('T')[0];
    const filename = `Fahmid_Pupils_Data_${dateStr}.xlsx`;
    
    XLSX.writeFile(wb, filename);
    
    window.showToast?.(
      `✓ Excel file exported successfully!\nFile: ${filename}`,
      'success',
      5000
    );
    
  } catch (error) {
    console.error('Error exporting to Excel:', error);
    window.handleError?.(error, 'Failed to export Excel file');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = 'Export to Excel';
    }
  }
}

/* ======================================== 
   PDF EXPORT USING JSPDF & AUTOTABLE
======================================== */

async function exportPupilsToPDF() {
  try {
    window.showToast?.('Preparing PDF export...', 'info', 3000);

    const pupilsSnapshot = await getActivePupilsSnapshot();
    if (pupilsSnapshot.empty) {
      window.showToast?.('No pupils data to export', 'warning');
      return;
    }

    // Class order and term are nice to have: the register still prints without them
    const [classes, settings] = await Promise.all([
      Promise.resolve(window.getAllClassesInOrder?.()).catch(() => []),
      Promise.resolve(window.getCurrentSettings?.()).catch(() => ({}))
    ]);

    // Layout lives in js/pdf-directory.js
    const doc = await window.PdfDirectory.pupils(pupilsSnapshot.docs, {
      classes: classes || [], session: settings?.session, term: settings?.term
    });

    const filename = `Fahmid_Pupil_Register_${new Date().toISOString().split('T')[0]}.pdf`;
    doc.save(filename);
    window.showToast?.(`✓ PDF exported successfully!\nFile: ${filename}`, 'success', 5000);

  } catch (error) {
    console.error('Error exporting to PDF:', error);
    window.handleError?.(error, 'Failed to export PDF file');
  }
}

// Make functions globally available
window.exportPupilsToExcel = exportPupilsToExcel;
window.exportPupilsToPDF   = exportPupilsToPDF;

console.log('✓ Pupils export module loaded');
