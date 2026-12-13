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
  const query = window.db.collection('pupils').orderBy('name').get();
  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('The pupil list took too long to load. Please check your connection and try again.')), 30000)
  );
  const snap = await Promise.race([query, timeout]);
  const docs = snap.docs.filter(d => {
    const p = d.data();
    return p.status !== 'alumni' && p.isActive !== false;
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

/* ── Analysis helpers ────────────────────────────────────────────────────── */

/**
 * Build all analysis objects from the raw pupils snapshot.
 * Kept pure (no PDF calls) so it is easy to test or reuse.
 */
function buildAnalysis(pupilsSnapshot) {
  const today = new Date();

  // Accumulators
  const classCounts   = {};   // className -> { total, male, female, other }
  const teacherCounts = {};   // teacherName -> pupil count
  let   totalMale     = 0;
  let   totalFemale   = 0;
  let   totalOther    = 0;
  let   missingEmail  = 0;
  let   missingPhone  = 0;
  let   missingBoth   = 0;
  let   missingDob    = 0;

  // Age bands relevant to nursery/primary (years)
  const ageBands = {
    'Under 3':  0,
    '3 – 5':    0,
    '6 – 8':    0,
    '9 – 11':   0,
    '12 – 14':  0,
    '15+':      0,
    'Unknown':  0
  };

  pupilsSnapshot.forEach(doc => {
    const p = doc.data();

    // ── Class ──────────────────────────────────────────────────────────────
    let className = 'Unassigned';
    if (p.class) {
      if (typeof p.class === 'object' && p.class.name) className = p.class.name;
      else if (typeof p.class === 'string')             className = p.class;
    }
    if (!classCounts[className]) {
      classCounts[className] = { total: 0, male: 0, female: 0, other: 0 };
    }
    classCounts[className].total++;

    // ── Gender ─────────────────────────────────────────────────────────────
    const gender = (p.gender || '').toLowerCase();
    if (gender === 'male') {
      totalMale++;
      classCounts[className].male++;
    } else if (gender === 'female') {
      totalFemale++;
      classCounts[className].female++;
    } else {
      totalOther++;
      classCounts[className].other++;
    }

    // ── Teacher ────────────────────────────────────────────────────────────
    let teacherName = 'Unassigned';
    if (p.assignedTeacher) {
      if (typeof p.assignedTeacher === 'object' && p.assignedTeacher.name)
        teacherName = p.assignedTeacher.name;
      else if (typeof p.assignedTeacher === 'string' && p.assignedTeacher.trim())
        teacherName = p.assignedTeacher;
    }
    teacherCounts[teacherName] = (teacherCounts[teacherName] || 0) + 1;

    // ── Contact completeness ───────────────────────────────────────────────
    const noEmail = !p.parentEmail || !p.parentEmail.trim();
    const noPhone = !p.contact     || !p.contact.trim();
    if (noEmail) missingEmail++;
    if (noPhone) missingPhone++;
    if (noEmail && noPhone) missingBoth++;

    // ── DOB / Age ──────────────────────────────────────────────────────────
    if (!p.dob) {
      missingDob++;
      ageBands['Unknown']++;
    } else {
      try {
        const birth = new Date(p.dob);
        // Age in completed years
        let age = today.getFullYear() - birth.getFullYear();
        const m = today.getMonth() - birth.getMonth();
        if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) age--;

        if      (age < 3)  ageBands['Under 3']++;
        else if (age <= 5) ageBands['3 – 5']++;
        else if (age <= 8) ageBands['6 – 8']++;
        else if (age <= 11) ageBands['9 – 11']++;
        else if (age <= 14) ageBands['12 – 14']++;
        else if (age >= 15) ageBands['15+']++;
        else                ageBands['Unknown']++;
      } catch (e) {
        missingDob++;
        ageBands['Unknown']++;
      }
    }
  });

  const total = pupilsSnapshot.size;

  return {
    total,
    gender: { male: totalMale, female: totalFemale, other: totalOther },
    classCounts,
    teacherCounts,
    contact: { missingEmail, missingPhone, missingBoth },
    ageBands,
    missingDob
  };
}

/* ── PDF drawing helpers ─────────────────────────────────────────────────── */

/**
 * Draw a section title with a coloured left bar.
 * Returns the new Y position after drawing.
 */
function drawSectionTitle(doc, text, x, y, pageWidth, colour) {
  const barH = 7;
  // Coloured left accent bar
  doc.setFillColor(...colour);
  doc.rect(x, y - 5.5, 3, barH, 'F');
  // Title text
  doc.setFontSize(9);
  doc.setFont(undefined, 'bold');
  doc.setTextColor(...colour);
  doc.text(text, x + 5, y);
  // Thin rule to the right of the title
  doc.setDrawColor(220, 220, 220);
  doc.setLineWidth(0.3);
  doc.line(x + 5 + doc.getTextWidth(text) + 3, y - 1, pageWidth - x, y - 1);
  doc.setTextColor(30, 30, 30);
  return y + 5;
}

/**
 * Draw a simple horizontal progress bar.
 * filled  : 0–1 fraction
 * colours : [r,g,b] for the filled portion
 */
function drawBar(doc, x, y, w, h, filled, colour) {
  // Background track
  doc.setFillColor(230, 230, 230);
  doc.roundedRect(x, y, w, h, h / 2, h / 2, 'F');
  // Filled portion
  if (filled > 0) {
    doc.setFillColor(...colour);
    doc.roundedRect(x, y, Math.max(h, w * filled), h, h / 2, h / 2, 'F');
  }
}

/**
 * Draw the enrolment analysis on its own page, so it never collides with the
 * pupil table or the page footer. Layout (A4 landscape):
 *   1. title block      2. five summary tiles
 *   3. three cards: gender split, age groups, record completeness
 *   4. two tables: enrolment by class, pupils per teacher
 * Returns the Y position after the last element.
 */
function drawAnalysis(doc, analysis, pageWidth, pageHeight, margin, dateStr) {
  const { total, gender, classCounts, teacherCounts, contact, ageBands, missingDob } = analysis;

  const INK = PdfBrand.INK, BRAND = PdfBrand.BRAND, LINE = PdfBrand.LINE;
  const PAPER = PdfBrand.PAPER, MUTED = PdfBrand.MUTED, TEXT = PdfBrand.TEXT;
  const FEMALE = [0, 134, 150];
  const usable = pageWidth - margin * 2;
  const pct = (n) => (total > 0 ? n / total : 0);
  const pctText = (n) => `${n} (${(pct(n) * 100).toFixed(1)}%)`;

  doc.addPage();
  let y = margin + 4;

  // ── 1. Title block ────────────────────────────────────────────────────────
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(...INK);
  doc.text('Enrolment analysis', margin, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  doc.text(`Based on ${total} pupil${total !== 1 ? 's' : ''} currently on roll (alumni excluded)`, margin, y + 10);
  doc.text(`Generated ${dateStr}`, pageWidth - margin, y + 4, { align: 'right' });
  doc.setDrawColor(...INK);
  doc.setLineWidth(0.6);
  doc.line(margin, y + 14, pageWidth - margin, y + 14);
  y += 19;

  // ── 2. Summary tiles ──────────────────────────────────────────────────────
  const classNames = Object.keys(classCounts);
  const teacherNames = Object.keys(teacherCounts);
  const tiles = [
    { label: 'Pupils on roll', value: total },
    { label: 'Boys',           value: gender.male },
    { label: 'Girls',          value: gender.female },
    { label: 'Classes',        value: classNames.filter(n => n !== 'Unassigned').length },
    { label: 'Teachers',       value: teacherNames.filter(n => n !== 'Unassigned').length }
  ];
  const tileGap = 5;
  const tileW = (usable - tileGap * (tiles.length - 1)) / tiles.length;
  const tileH = 17;
  tiles.forEach((t, i) => {
    const x = margin + i * (tileW + tileGap);
    doc.setFillColor(...PAPER);
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, y, tileW, tileH, 2, 2, 'FD');
    doc.setFillColor(...BRAND);
    doc.rect(x, y + 3, 1.2, tileH - 6, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.setTextColor(...INK);
    doc.text(String(t.value), x + 6, y + 10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...MUTED);
    doc.text(t.label, x + 6, y + 14.5);
  });
  y += tileH + 6;

  // ── 3. Three cards ────────────────────────────────────────────────────────
  const cardGap = 6;
  const cardW = (usable - cardGap * 2) / 3;
  const cardH = 60;

  function card(i, title) {
    const x = margin + i * (cardW + cardGap);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, y, cardW, cardH, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...BRAND);
    doc.text(title, x + 5, y + 7);
    doc.setDrawColor(...LINE);
    doc.line(x + 5, y + 10, x + cardW - 5, y + 10);
    return x + 5;
  }

  /** One labelled bar: label on its own line, bar below, value at the right. */
  function barRow(x, rowY, label, value, fraction, colour) {
    const w = cardW - 10;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...TEXT);
    doc.text(label, x, rowY);
    doc.setTextColor(...MUTED);
    doc.text(value, x + w, rowY, { align: 'right' });
    drawBar(doc, x, rowY + 1.6, w, 2.4, fraction, colour);
  }

  // Card 1: gender
  let cx = card(0, 'Gender split');
  let cy = y + 17;
  barRow(cx, cy,      'Boys',          pctText(gender.male),   pct(gender.male),   BRAND);
  barRow(cx, cy + 12, 'Girls',         pctText(gender.female), pct(gender.female), FEMALE);
  if (gender.other > 0) {
    barRow(cx, cy + 24, 'Not specified', pctText(gender.other), pct(gender.other), MUTED);
  }

  // Card 2: age groups (hide empty bands, keep Unknown only if used)
  cx = card(1, 'Age groups');
  cy = y + 17;
  const bands = Object.entries(ageBands).filter(([k, v]) => v > 0 || (k !== 'Unknown' && ['3 – 5', '6 – 8', '9 – 11'].includes(k)));
  const bandStep = Math.min(9, (cardH - 21) / Math.max(1, bands.length));
  bands.forEach(([label, count], i) => {
    barRow(cx, cy + i * bandStep, label === 'Unknown' ? 'Date of birth missing' : `${label} years`.replace('Under 3 years', 'Under 3 years'), pctText(count), pct(count), BRAND);
  });

  // Card 3: record completeness
  cx = card(2, 'Record completeness');
  cy = y + 17;
  const emailOk = total - contact.missingEmail;
  const phoneOk = total - contact.missingPhone;
  const dobOk   = total - missingDob;
  const okColour = PdfBrand.OK;
  barRow(cx, cy,      'Parent email on file', `${emailOk} of ${total}`, pct(emailOk), okColour);
  barRow(cx, cy + 12, 'Contact number on file', `${phoneOk} of ${total}`, pct(phoneOk), okColour);
  barRow(cx, cy + 24, 'Date of birth on file', `${dobOk} of ${total}`, pct(dobOk), okColour);
  const flags = [];
  if (contact.missingBoth > 0) flags.push(`${contact.missingBoth} with no email and no phone`);
  if (missingDob > 0)          flags.push(`${missingDob} with no date of birth`);
  doc.setFontSize(8);
  if (flags.length) {
    doc.setTextColor(...PdfBrand.WARN);
    doc.setFont('helvetica', 'bold');
    doc.text('Needs attention', cx, cy + 33);
    doc.setFont('helvetica', 'normal');
    flags.forEach((f, i) => doc.text(f, cx, cy + 37.5 + i * 4));
  } else {
    doc.setTextColor(...PdfBrand.OK);
    doc.setFont('helvetica', 'bold');
    doc.text('All records are complete', cx, cy + 33);
  }
  y += cardH + 6;

  // ── 4. Tables: classes and teachers side by side ─────────────────────────
  const maxRows = 9;
  function topRows(map, valueOf) {
    const rows = Object.entries(map).sort((a, b) => valueOf(b[1]) - valueOf(a[1]) || a[0].localeCompare(b[0]));
    if (rows.length <= maxRows) return rows;
    const rest = rows.slice(maxRows - 1);
    const sum = rest.reduce((s, r) => s + valueOf(r[1]), 0);
    return rows.slice(0, maxRows - 1).concat([[`Other (${rest.length})`, sum]]);
  }
  const classRows = topRows(classCounts, c => (typeof c === 'number' ? c : c.total)).map(([name, c]) => {
    const t = typeof c === 'number' ? c : c.total;
    return [name, String(t), typeof c === 'number' ? '' : String(c.male), typeof c === 'number' ? '' : String(c.female), t];
  });
  const teacherRows = topRows(teacherCounts, n => n).map(([name, n]) => [name, String(n), n]);

  const halfW = (usable - cardGap) / 2;
  const tableStartY = y;
  const common = {
    theme: 'plain',
    styles: { fontSize: 8.5, cellPadding: { top: 1.3, bottom: 1.3, left: 3, right: 3 }, textColor: TEXT, lineColor: LINE, lineWidth: 0 },
    headStyles: { fillColor: INK, textColor: 255, fontStyle: 'bold', fontSize: 8.5 },
    alternateRowStyles: { fillColor: PAPER },
    pageBreak: 'avoid'
  };

  function barCell(maxVal, colour) {
    return function (data) {
      if (data.section !== 'body') return;
      const row = data.row.raw;
      const val = row[row.length - 1];
      if (data.column.index !== data.table.columns.length - 1) return;
      const c = data.cell;
      const bw = c.width - 6;
      drawBar(doc, c.x + 3, c.y + c.height / 2 - 1.2, bw, 2.4, maxVal > 0 ? val / maxVal : 0, colour);
    };
  }

  const classMax = Math.max(1, ...classRows.map(r => r[4]));
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(...BRAND);
  doc.text('Enrolment by class', margin, tableStartY);
  doc.autoTable(Object.assign({}, common, {
    startY: tableStartY + 3,
    margin: { left: margin, right: pageWidth - margin - halfW },
    head: [['Class', 'Total', 'Boys', 'Girls', 'Share']],
    body: classRows.map(r => [r[0], r[1], r[2], r[3], r[4]]),
    columnStyles: {
      0: { cellWidth: 36 }, 1: { halign: 'center', cellWidth: 16 }, 2: { halign: 'center', cellWidth: 16 },
      3: { halign: 'center', cellWidth: 16 }, 4: { cellWidth: 'auto', textColor: [255, 255, 255, 0] }
    },
    willDrawCell: d => { if (d.section === 'body' && d.column.index === 4) d.cell.text = ['']; },
    didDrawCell: barCell(classMax, BRAND)
  }));
  const classEnd = doc.lastAutoTable.finalY;

  const teacherMax = Math.max(1, ...teacherRows.map(r => r[2]));
  const rightX = margin + halfW + cardGap;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(...BRAND);
  doc.text('Pupils per teacher', rightX, tableStartY);
  doc.autoTable(Object.assign({}, common, {
    startY: tableStartY + 3,
    margin: { left: rightX, right: margin },
    head: [['Teacher', 'Pupils', 'Share']],
    body: teacherRows.map(r => [r[0], r[1], r[2]]),
    columnStyles: { 0: { cellWidth: 50 }, 1: { halign: 'center', cellWidth: 18 }, 2: { cellWidth: 'auto' } },
    willDrawCell: d => { if (d.section === 'body' && d.column.index === 2) d.cell.text = ['']; },
    didDrawCell: barCell(teacherMax, FEMALE)
  }));

  doc.setTextColor(...TEXT);
  return Math.max(classEnd, doc.lastAutoTable.finalY);
}

/* ── Main PDF export function ────────────────────────────────────────────── */

async function exportPupilsToPDF() {
  const btn = event?.target;
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="btn-loading">Generating PDF...</span>';
  }
  
  try {
    window.showToast?.('Preparing PDF export...', 'info', 3000);
    
    const pupilsSnapshot = await getActivePupilsSnapshot();
    
    if (pupilsSnapshot.empty) {
      window.showToast?.('No pupils data to export', 'warning');
      return;
    }

    // Build analysis before drawing anything
    const analysis = buildAnalysis(pupilsSnapshot);
    
    await PdfBrand.load();
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('landscape', 'mm', 'a4');
    PdfBrand.apply(doc);

    const pageWidth  = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin     = 8;

    // ── Report header (page 1) ───────────────────────────────────────────────
    const today = new Date();
    const dateStr = today.toLocaleDateString('en-GB', {
      year: 'numeric', month: 'long', day: 'numeric'
    });
    const headY = PdfBrand.header(doc, {
      title: 'Pupils data report',
      subtitle: `${pupilsSnapshot.size} pupil${pupilsSnapshot.size !== 1 ? 's' : ''} on roll`,
      meta: `Generated ${dateStr}`,
      margin: 10
    });

    // ── Build table rows ─────────────────────────────────────────────────────
    const tableData = [];
    let serialNumber = 1;
    
    pupilsSnapshot.forEach(docSnap => {
      const pupil = docSnap.data();
      
      let className = '-';
      if (pupil.class) {
        if (typeof pupil.class === 'object' && pupil.class.name) className = pupil.class.name;
        else if (typeof pupil.class === 'string')                className = pupil.class;
      }
      
      let teacherName = '-';
      if (pupil.assignedTeacher) {
        if (typeof pupil.assignedTeacher === 'object' && pupil.assignedTeacher.name)
          teacherName = pupil.assignedTeacher.name;
        else if (typeof pupil.assignedTeacher === 'string')
          teacherName = pupil.assignedTeacher;
      }
      
      let dob = '-';
      if (pupil.dob) {
        try { dob = new Date(pupil.dob).toLocaleDateString('en-GB'); }
        catch (e) { dob = pupil.dob; }
      }
      
      tableData.push([
        serialNumber++,
        pupil.name         || '-',
        pupil.admissionNo  || '-',
        dob,
        pupil.gender       || '-',
        className,
        teacherName,
        pupil.parentName   || '-',
        pupil.parentEmail  || '-',
        pupil.contact      || '-',
        pupil.address      || '-'
      ]);
    });
    
    // ── Draw pupils table ────────────────────────────────────────────────────
    doc.autoTable({
      head: [[
        'S/N', 'Full Name', 'Admission No', 'DOB', 'Gender',
        'Class', 'Teacher', 'Parent Name', 'Parent Email', 'Contact', 'Address'
      ]],
      body: tableData,
      startY: headY,
      theme: 'grid',
      headStyles: {
        fillColor:     PdfBrand.INK,
        textColor:     [255, 255, 255],
        fontStyle:     'bold',
        fontSize:      8,
        halign:        'center',
        minCellHeight: 14
      },
      bodyStyles:          { fontSize: 7, cellPadding: 2 },
      alternateRowStyles:  { fillColor: PdfBrand.PAPER },
      columnStyles: {
        0:  { halign: 'center', cellWidth: 10 },
        1:  { cellWidth: 32 },
        2:  { halign: 'center', cellWidth: 20 },
        3:  { halign: 'center', cellWidth: 18 },
        4:  { halign: 'center', cellWidth: 15 },
        5:  { cellWidth: 22 },
        6:  { cellWidth: 28 },
        7:  { cellWidth: 28 },
        8:  { cellWidth: 33 },
        9:  { cellWidth: 22 },
        10: { cellWidth: 32 }
      },
      margin:    { left: margin, right: margin },
      showHead:  'everyPage',

      didDrawCell: function (data) {
        if (data.section !== 'head' || data.column.index !== 1) return;
        const cell = data.cell;
        doc.setFontSize(6.5);
        doc.setFont(undefined, 'italic');
        doc.setTextColor(220, 235, 255);
        doc.text('(first name first)', cell.x + cell.width / 2, cell.y + cell.height - 3, { align: 'center' });
        doc.setFont(undefined, 'bold');
        doc.setFontSize(8);
        doc.setTextColor(255, 255, 255);
      }
    });
    
    // ── Total count ──────────────────────────────────────────────────────────
    let currentY = (doc.lastAutoTable.finalY || 35) + 8;
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.setTextColor(...PdfBrand.BRAND);
    doc.text(`Total Pupils: ${tableData.length}`, margin, currentY);
    currentY += 10;

    // ── Analysis section (always on its own page) ───────────────────────────
    drawAnalysis(doc, analysis, pageWidth, pageHeight, margin, dateStr);
    
    // ── Page footers — stamped after ALL content is drawn ────────────────────
    const totalPages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
      doc.setPage(i);
      doc.setFontSize(9);
      doc.setFont(undefined, 'normal');
      doc.setTextColor(150, 150, 150);
      doc.text(`Page ${i} of ${totalPages}`, pageWidth / 2, pageHeight - 10, { align: 'center' });
      doc.setFontSize(8);
      doc.text('Fahmid Nursery & Primary School - Confidential Document', pageWidth / 2, pageHeight - 5, { align: 'center' });
    }
    
    // ── Save ─────────────────────────────────────────────────────────────────
    const filename = `Fahmid_Pupils_Data_${today.toISOString().split('T')[0]}.pdf`;
    doc.save(filename);
    
    window.showToast?.(
      `✓ PDF exported successfully!\nFile: ${filename}`,
      'success',
      5000
    );
    
  } catch (error) {
    console.error('Error exporting to PDF:', error);
    window.handleError?.(error, 'Failed to export PDF file');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = 'Export to PDF';
    }
  }
}

// Make functions globally available
window.exportPupilsToExcel = exportPupilsToExcel;
window.exportPupilsToPDF   = exportPupilsToPDF;

console.log('✓ Pupils export module loaded');
