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
  const docs = snap.docs.filter(d => d.data().isActive !== false);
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
    
    const excelData = [];
    
    // Main header row
    excelData.push([
      'S/N',
      'Full Name',
      'Admission No',
      'Date of Birth',
      'Gender',
      'Class',
      'Assigned Teacher',
      'Parent/Guardian Name',
      'Parent Email',
      'Contact Number',
      'Address'
    ]);

    // Sub-header row with italic note under Full Name
    excelData.push([
      '',
      '(First name first)',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      ''
    ]);
    
    let serialNumber = 1;
    pupilsSnapshot.forEach(doc => {
      const pupil = doc.data();
      
      let className = '-';
      if (pupil.class) {
        if (typeof pupil.class === 'object' && pupil.class.name) {
          className = pupil.class.name;
        } else if (typeof pupil.class === 'string') {
          className = pupil.class;
        }
      }
      
      let teacherName = '-';
      if (pupil.assignedTeacher) {
        if (typeof pupil.assignedTeacher === 'object' && pupil.assignedTeacher.name) {
          teacherName = pupil.assignedTeacher.name;
        } else if (typeof pupil.assignedTeacher === 'string') {
          teacherName = pupil.assignedTeacher;
        }
      }
      
      let dob = '-';
      if (pupil.dob) {
        try {
          dob = new Date(pupil.dob).toLocaleDateString('en-GB');
        } catch (e) {
          dob = pupil.dob;
        }
      }
      
      excelData.push([
        serialNumber++,
        pupil.name || '-',
        pupil.admissionNo || '-',
        dob,
        pupil.gender || '-',
        className,
        teacherName,
        pupil.parentName || '-',
        pupil.parentEmail || '-',
        pupil.contact || '-',
        pupil.address || '-'
      ]);
    });
    
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(excelData);

    // Style the sub-header cell (row index 1, col index 1 = B2) as italic grey
    const subHeaderCellRef = XLSX.utils.encode_cell({ r: 1, c: 1 });
    if (!ws[subHeaderCellRef]) ws[subHeaderCellRef] = { v: '(First name first)', t: 's' };
    ws[subHeaderCellRef].s = {
      font: { italic: true, color: { rgb: '888888' }, sz: 9 },
      alignment: { horizontal: 'left' }
    };
    
    ws['!cols'] = [
      { wch: 6 },
      { wch: 25 },
      { wch: 15 },
      { wch: 12 },
      { wch: 10 },
      { wch: 20 },
      { wch: 25 },
      { wch: 25 },
      { wch: 30 },
      { wch: 18 },
      { wch: 35 }
    ];
    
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
