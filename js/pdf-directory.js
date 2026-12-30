/* ==========================================================================
   pdf-directory.js
   The Pupil Register and Staff Directory PDFs (jsPDF + autoTable).

   Both share one look: Fira Sans (which also prints Yoruba letters such as
   ẹ, ọ and ṣ), a ruled register layout, and no decoration that does not help
   someone read the page.

     await PdfDirectory.pupils(docs, { classes, session, term })  -> jsPDF doc
     await PdfDirectory.staff(docs)                               -> jsPDF doc
   ========================================================================== */
(function () {
  'use strict';

  var INK = [21, 23, 58], BRAND = [58, 61, 160], MUTED = [106, 110, 136], LINE = [218, 220, 230],
      SOFT = [244, 245, 249], GIRLS = [176, 134, 74], NONE = [190, 193, 205], WARN = [143, 86, 0];
  var W = 297, H = 210, M = 14, CW = W - M * 2, BOTTOM = H - 16;
  var assets = null;

  async function fetchBase64(url) {
    var response = await fetch(url);
    if (!response.ok) throw new Error('The PDF design files could not be loaded. Please refresh and try again.');
    var bytes = new Uint8Array(await response.arrayBuffer()), out = '';
    for (var i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(out);
  }

  async function newDoc() {
    if (!assets) {
      var files = await Promise.all([
        fetchBase64('vendor/fonts/FiraSans-Regular.ttf'),
        fetchBase64('vendor/fonts/FiraSans-SemiBold.ttf'),
        fetchBase64('icons/crest-144.png').catch(function () { return null; })
      ]);
      assets = { regular: files[0], bold: files[1], crest: files[2] };
    }
    var doc = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    doc.addFileToVFS('fr.ttf', assets.regular); doc.addFont('fr.ttf', 'Fira', 'normal');
    doc.addFileToVFS('fb.ttf', assets.bold); doc.addFont('fb.ttf', 'Fira', 'bold');
    doc.setFont('Fira', 'normal');
    return doc;
  }

  /* ── small drawing helpers ─────────────────────────────────────────────── */

  function text(doc, value, x, y, o) {
    o = o || {};
    doc.setFont('Fira', o.bold ? 'bold' : 'normal');
    doc.setFontSize(o.size || 9);
    doc.setTextColor.apply(doc, o.color || INK);
    doc.text(value, x, y, { align: o.align || 'left' });
  }
  function line(doc, x1, y, x2, colour, width) {
    doc.setDrawColor.apply(doc, colour || LINE);
    doc.setLineWidth(width || 0.2);
    doc.line(x1, y, x2, y);
  }
  function fill(doc, x, y, w, h, colour) {
    if (w <= 0 || h <= 0) return;
    doc.setFillColor.apply(doc, colour);
    doc.rect(x, y, w, h, 'F');
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
  function percent(n, total) { return total ? Math.round(n / total * 100) + '%' : '0%'; }
  function today() { return new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); }
  function byText(a, b) { return String(a).localeCompare(String(b), undefined, { numeric: true }); }

  /** Crest, school name, large document title and a printed-register double rule. */
  function masthead(doc, title, subtitle) {
    if (assets.crest) doc.addImage('data:image/png;base64,' + assets.crest, 'PNG', M, 11, 17, 17);
    var x = assets.crest ? M + 21 : M;
    text(doc, 'Fahmid Nursery & Primary School', x, 18, { size: 13, bold: true });
    text(doc, 'Academic Excellence; Our Duty, Our Right', x, 23.5, { size: 8.5, color: MUTED });
    text(doc, title, W - M, 19.5, { size: 24, bold: true, align: 'right' });
    text(doc, subtitle, W - M, 26, { size: 9, color: MUTED, align: 'right' });
    line(doc, M, 32, W - M, INK, 0.9);
    line(doc, M, 33.4, W - M, INK, 0.2);
    return 43;
  }

  /** Running title on later pages, and page numbers on every page. */
  function finish(doc, title) {
    var pages = doc.internal.getNumberOfPages();
    for (var i = 1; i <= pages; i++) {
      doc.setPage(i);
      if (i > 1) {
        text(doc, title, M, 10, { size: 8, bold: true });
        text(doc, 'Fahmid Nursery & Primary School', W - M, 10, { size: 8, color: MUTED, align: 'right' });
        line(doc, M, 12.5, W - M);
      }
      text(doc, 'Confidential. Generated ' + today(), M, H - 7, { size: 7.5, color: MUTED });
      text(doc, 'Page ' + i + ' of ' + pages, W - M, H - 7, { size: 7.5, color: MUTED, align: 'right' });
    }
    return doc;
  }

  /* ── register table: cells with a main line and a quieter second line ───── */

  var PAD = 2.2, MAIN = 9, SUB = 7.6;

  /**
   * columns: [{ label, width, align }]
   * rows:    [[ [main, sub, colour], ... ]]
   * title:   optional { name, note } drawn above the column labels, repeated on new pages
   */
  function register(doc, startY, columns, rows, title) {
    var head = [columns.map(function () { return ''; })];
    if (title) head.unshift([{ content: ' ', colSpan: columns.length, styles: { minCellHeight: 10 } }]);
    var styles = {};
    columns.forEach(function (c, i) { styles[i] = { cellWidth: c.width }; });

    doc.autoTable({
      startY: startY, theme: 'plain', head: head, body: rows.map(function (r) { return r.map(function () { return ''; }); }),
      margin: { left: M, right: M, top: 18, bottom: H - BOTTOM },
      showHead: 'everyPage', rowPageBreak: 'avoid', columnStyles: styles,
      styles: { font: 'Fira', fontSize: MAIN, cellPadding: PAD, overflow: 'linebreak' },
      headStyles: { fontSize: 7.5, minCellHeight: 7 },
      didParseCell: function (d) {
        if (d.section !== 'body') return;
        var cell = rows[d.row.index][d.column.index];
        var room = columns[d.column.index].width - PAD * 2;
        doc.setFont('Fira', columns[d.column.index].bold ? 'bold' : 'normal'); doc.setFontSize(MAIN);
        var main = doc.splitTextToSize(String(cell[0]), room);
        doc.setFont('Fira', 'normal'); doc.setFontSize(SUB);
        var sub = cell[1] ? doc.splitTextToSize(String(cell[1]), room) : [];
        d.cell.custom = { main: main, sub: sub, colour: cell[2] };
        d.cell.styles.minCellHeight = PAD * 2 + main.length * 3.9 + sub.length * 3.4;
      },
      didDrawCell: function (d) {
        var c = d.cell, col = columns[d.column.index];
        var right = col.align === 'right';
        var x = right ? c.x + c.width - PAD : c.x + PAD;
        if (d.section === 'head') {
          if (title && d.row.index === 0) {
            if (d.column.index !== 0) return;
            var more = d.pageNumber > 1 ? ' (continued)' : '';
            text(doc, title.name + more, M, c.y + 6.5, { size: 13, bold: true, color: BRAND });
            text(doc, title.note, W - M, c.y + 6.5, { size: 8.5, color: MUTED, align: 'right' });
            return;
          }
          text(doc, col.label, x, c.y + 4.4, { size: 7.5, bold: true, color: MUTED, align: col.align });
          line(doc, c.x, c.y + c.height, c.x + c.width, INK, 0.35);
          return;
        }
        var y = c.y + PAD + 2.9;
        c.custom.main.forEach(function (s) {
          text(doc, s, x, y, { size: MAIN, bold: col.bold, color: c.custom.colour, align: col.align });
          y += 3.9;
        });
        c.custom.sub.forEach(function (s) {
          text(doc, s, x, y - 0.2, { size: SUB, color: MUTED, align: col.align });
          y += 3.4;
        });
        line(doc, c.x, c.y + c.height, c.x + c.width);
      }
    });
    return doc.lastAutoTable.finalY;
  }

  /* ── pupils ────────────────────────────────────────────────────────────── */

  function parseDate(value) {
    if (!value) return null;
    var d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }
  function ageOf(birth) {
    var now = new Date(), age = now.getFullYear() - birth.getFullYear(), m = now.getMonth() - birth.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) age--;
    return age;
  }

  function readPupil(raw) {
    var named = function (v) { return (v && typeof v === 'object' ? v.name : v) || ''; };
    var birth = parseDate(raw.dob);
    var gender = String(raw.gender || '').toLowerCase();
    return {
      name: raw.name || 'Unnamed pupil',
      admissionNo: raw.admissionNo || '',
      gender: gender === 'male' ? 'Male' : gender === 'female' ? 'Female' : '',
      birth: birth,
      age: birth ? ageOf(birth) : null,
      classId: raw.class && raw.class.id,
      className: String(named(raw.class) || 'No class').replace(/^UNASSIGNED.*/i, 'Awaiting class'),
      teacher: String(named(raw.assignedTeacher) || '').replace(/^-$/, ''),
      parent: raw.parentName || '',
      email: String(raw.parentEmail || '').trim(),
      phone: String(raw.contact || '').trim(),
      address: raw.address || ''
    };
  }

  /** Pupils grouped by class, in the school's own class order. */
  function groupByClass(pupils, classOrder) {
    var position = new Map((classOrder || []).map(function (c, i) { return [c.name, i]; }));
    var groups = new Map();
    pupils.forEach(function (p) {
      if (!groups.has(p.className)) groups.set(p.className, []);
      groups.get(p.className).push(p);
    });
    var rank = function (name) { return position.has(name) ? position.get(name) : 1000; };
    return Array.from(groups, function (g) { return { name: g[0], pupils: g[1] }; })
      .sort(function (a, b) { return rank(a.name) - rank(b.name) || byText(a.name, b.name); });
  }

  /**
   * A date of birth that cannot be right. Only the lowest class in the school's class order may
   * have a pupil under 1. A date in the future is wrong in any class.
   */
  function flagBirthDates(pupils, classOrder) {
    var order = classOrder || [];
    pupils.forEach(function (p) {
      var above = order.slice(1).some(function (c) { return c.id === p.classId || c.name === p.className; });
      p.badBirth = p.age !== null && (p.age < 0 || (p.age < 1 && above));
    });
  }

  function count(list, gender) { return list.filter(function (p) { return p.gender === gender; }).length; }

  function registerPages(doc, groups, startY) {
    var columns = [
      { label: 'No.', width: 11 }, { label: 'Pupil (first name first)', width: 57, bold: true }, { label: 'Gender', width: 18 },
      { label: 'Date of birth', width: 28 }, { label: 'Parent or guardian', width: 68 },
      { label: 'Phone', width: 30 }, { label: 'Home address', width: 57 }
    ];
    var y = startY, number = 0;
    groups.forEach(function (group) {
      // A small class moves to the next page whole, rather than leaving one or two names behind
      var needed = 18 + group.pupils.length * 9.6;
      if (y > BOTTOM - 42 || (needed > BOTTOM - y && needed < 100)) { doc.addPage(); y = 20; }
      var teachers = Array.from(new Set(group.pupils.map(function (p) { return p.teacher; }).filter(Boolean)));
      var boys = count(group.pupils, 'Male'), girls = count(group.pupils, 'Female');
      var rows = group.pupils.map(function (p) {
        return [
          [++number, '', MUTED],
          [p.name, p.admissionNo || 'No admission number'],
          [p.gender || 'Not set', '', p.gender ? INK : MUTED],
          !p.birth ? ['Not recorded', '', MUTED]
            : p.badBirth ? [p.birth.toLocaleDateString('en-GB'), 'Please check', WARN]
              : [p.birth.toLocaleDateString('en-GB'), 'Age ' + p.age],
          [p.parent || 'Not recorded', p.email || 'No email on file', p.parent ? INK : MUTED],
          [p.phone || 'Not recorded', '', p.phone ? INK : MUTED],
          [p.address || 'Not recorded', '', p.address ? INK : MUTED]
        ];
      });
      y = register(doc, y, columns, rows, {
        name: group.name,
        note: (teachers.length ? 'Taught by ' + teachers.join(', ') + '    ' : '') +
          plural(group.pupils.length, 'pupil') + ': ' + plural(boys, 'boy') + ', ' + plural(girls, 'girl')
      }) + 7;
    });
  }

  /* ── enrolment analysis ────────────────────────────────────────────────── */

  function sectionTitle(doc, title, note, x, y, width) {
    text(doc, title, x, y, { size: 12, bold: true });
    if (note) text(doc, note, x + width, y, { size: 8, color: MUTED, align: 'right' });
    line(doc, x, y + 3, x + width, INK, 0.35);
    return y + 9;
  }

  /** Part of a whole: one bar across the page. */
  function genderBar(doc, pupils, y) {
    var total = pupils.length;
    var parts = [
      { label: 'Boys', n: count(pupils, 'Male'), colour: BRAND },
      { label: 'Girls', n: count(pupils, 'Female'), colour: GIRLS },
      { label: 'Gender not set', n: count(pupils, ''), colour: NONE }
    ].filter(function (p) { return p.n > 0; });
    y = sectionTitle(doc, 'Boys and girls', '', M, y, CW);
    var x = M;
    parts.forEach(function (p, i) {
      var w = CW * p.n / total;
      fill(doc, x, y - 2, w - (i < parts.length - 1 ? 0.8 : 0), 7, p.colour);
      x += w;
    });
    var keyX = M;
    parts.forEach(function (p) {
      fill(doc, keyX, y + 8.2, 2.6, 2.6, p.colour);
      var label = p.label + '  ' + p.n + '  (' + percent(p.n, total) + ')';
      text(doc, label, keyX + 4.5, y + 10.6, { size: 9 });
      keyX += doc.getTextWidth(label) + 16;
    });
    return y + 21;
  }

  /** Distribution: one column for each year of age. */
  function ageColumns(doc, pupils, x, y, width, height) {
    var ages = pupils.filter(function (p) { return p.age !== null && !p.badBirth && p.age >= 0 && p.age < 25; }).map(function (p) { return p.age; });
    var unknown = pupils.length - ages.length;
    y = sectionTitle(doc, 'Ages today', unknown ? plural(unknown, 'pupil') + ' without a usable date of birth' : 'In completed years', x, y, width);
    if (!ages.length) { text(doc, 'No dates of birth recorded yet.', x, y + 6, { color: MUTED }); return; }
    var min = Math.min.apply(null, ages), max = Math.max.apply(null, ages), counts = [];
    for (var a = min; a <= max; a++) counts.push({ age: a, n: ages.filter(function (v) { return v === a; }).length });
    var top = Math.max.apply(null, counts.map(function (c) { return c.n; }));
    var base = y + height - 16, slot = width / Math.max(counts.length, 6), bar = Math.min(12, slot * 0.62);
    var startX = x + (width - slot * counts.length) / 2;
    counts.forEach(function (c, i) {
      var mid = startX + slot * i + slot / 2;
      var h = (base - y - 8) * c.n / top;
      fill(doc, mid - bar / 2, base - h, bar, h, INK);
      if (c.n) text(doc, String(c.n), mid, base - h - 1.6, { size: 8.5, bold: true, align: 'center' });
      text(doc, String(c.age), mid, base + 5, { size: 8.5, color: MUTED, align: 'center' });
    });
    line(doc, x, base, x + width, INK, 0.3);
    text(doc, 'Age', x + width / 2, base + 10.5, { size: 7.5, color: MUTED, align: 'center' });
  }

  /** Make-up of each class: boys to the left of the name, girls to the right. */
  function classBalance(doc, groups, x, y, width, height) {
    y = sectionTitle(doc, 'Class by class', 'Total in brackets', x, y, width);
    var nameW = 46, side = (width - nameW) / 2, mid = x + width / 2;
    var top = Math.max.apply(null, [1].concat(groups.map(function (g) {
      return Math.max(count(g.pupils, 'Male'), count(g.pupils, 'Female'));
    })));
    text(doc, 'Boys', mid - nameW / 2, y, { size: 8, bold: true, color: BRAND, align: 'right' });
    text(doc, 'Girls', mid + nameW / 2, y, { size: 8, bold: true, color: GIRLS });
    y += 3;
    var rowH = Math.min(9, (height - 12) / groups.length);
    var size = rowH < 6 ? 7 : 8.5;
    groups.forEach(function (g, i) {
      var cy = y + rowH * i + rowH / 2;
      if (i % 2 === 0) fill(doc, x, cy - rowH / 2, width, rowH, SOFT);
      var boys = count(g.pupils, 'Male'), girls = count(g.pupils, 'Female');
      var bw = (side - 9) * boys / top, gw = (side - 9) * girls / top, th = rowH * 0.5;
      fill(doc, mid - nameW / 2 - bw, cy - th / 2, bw, th, BRAND);
      fill(doc, mid + nameW / 2, cy - th / 2, gw, th, GIRLS);
      text(doc, String(boys), mid - nameW / 2 - bw - 1.5, cy + 1.2, { size: size, align: 'right' });
      text(doc, String(girls), mid + nameW / 2 + gw + 1.5, cy + 1.2, { size: size });
      var label = g.name.length > 24 ? g.name.slice(0, 23) + '…' : g.name;
      text(doc, label + '  (' + g.pupils.length + ')', mid, cy + 1.2, { size: size, bold: true, align: 'center' });
    });
  }

  function analysisPages(doc, pupils, groups) {
    doc.addPage();
    var teachers = new Map();
    pupils.forEach(function (p) {
      var key = p.teacher || 'No teacher assigned';
      if (!teachers.has(key)) teachers.set(key, { n: 0, classes: new Set() });
      teachers.get(key).n++;
      teachers.get(key).classes.add(p.className);
    });
    var realClasses = groups.filter(function (g) { return g.name !== 'No class' && g.name !== 'Awaiting class'; }).length;
    var realTeachers = teachers.size - (teachers.has('No teacher assigned') ? 1 : 0);

    text(doc, 'Enrolment analysis', M, 25, { size: 22, bold: true });
    text(doc, plural(pupils.length, 'pupil') + ' on roll in ' + plural(realClasses, 'class', 'classes') + ', taught by ' +
      plural(realTeachers, 'teacher') + (realClasses ? '. That is about ' + plural(Math.round(pupils.length / realClasses), 'pupil') + ' to a class.' : '.'),
      M, 33, { size: 11, color: MUTED });

    var y = genderBar(doc, pupils, 47);
    ageColumns(doc, pupils, M, y, 112, BOTTOM - y - 8);
    classBalance(doc, groups, M + 126, y, CW - 126, BOTTOM - y - 8);

    /* second page: contact details, staffing, then the records the office still needs to fill in */
    doc.addPage();
    y = contactDetails(doc, pupils, 22);

    var classRank = new Map(groups.map(function (g, i) { return [g.name, i]; }));
    var firstClass = function (t) { return Math.min.apply(null, Array.from(t[1].classes, function (c) { return classRank.get(c); })); };
    y = register(doc, y,
      [{ label: 'Teacher', width: 101, bold: true }, { label: 'Class', width: 138 }, { label: 'Pupils', width: 30, align: 'right' }],
      Array.from(teachers).sort(function (a, b) { return firstClass(a) - firstClass(b) || byText(a[0], b[0]); }).map(function (t) {
        var names = Array.from(t[1].classes).sort(function (a, b) { return classRank.get(a) - classRank.get(b); });
        return [[t[0]], [names.join(', ')], [t[1].n]];
      }), { name: 'Pupils per teacher', note: '' }) + 10;

    // Parent email is deliberately not here: it is counted under Contact details, not chased.
    var gaps = [];
    groups.forEach(function (group) {
      group.pupils.forEach(function (p) {
        var missing = [];
        if (!p.phone) missing.push('phone number');
        if (!p.birth) missing.push('date of birth');
        else if (p.badBirth) missing.push('correct date of birth');
        if (!p.gender) missing.push('gender');
        if (missing.length) gaps.push({ p: p, missing: missing.join(', ') });
      });
    });
    // A short list moves to the next page whole, like a small class in the register.
    var needed = 18 + gaps.length * 6.6;
    if (y > BOTTOM - 40 || (needed > BOTTOM - y && needed < 150)) { doc.addPage(); y = 20; }
    if (!gaps.length) {
      y = sectionTitle(doc, 'Records to complete', '', M, y + 6, CW);
      text(doc, 'Every pupil has a phone number, date of birth and gender on file.', M, y, { color: MUTED });
      return;
    }
    register(doc, y,
      [{ label: 'No.', width: 11 }, { label: 'Pupil', width: 66, bold: true }, { label: 'Class', width: 34 },
       { label: 'Parent or guardian', width: 66 }, { label: 'Phone', width: 30 }, { label: 'Still needed', width: 62 }],
      gaps.map(function (g, i) {
        return [[i + 1, '', MUTED], [g.p.name], [g.p.className],
          [g.p.parent || 'Not recorded', '', g.p.parent ? INK : MUTED],
          [g.p.phone || 'Not recorded', '', g.p.phone ? INK : MUTED],
          [g.missing.charAt(0).toUpperCase() + g.missing.slice(1), '', WARN]];
      }), { name: 'Records to complete', note: plural(gaps.length, 'pupil') + ' of ' + pupils.length });
  }

  /** How many pupils have each way of reaching home on file. */
  function contactDetails(doc, pupils, y) {
    var total = pupils.length;
    y = sectionTitle(doc, 'Contact details', '', M, y, CW);
    [['Phone number', 'phone'], ['Parent email', 'email']].forEach(function (kind, i) {
      var x = M + i * (CW / 2 + 4);
      var have = pupils.filter(function (p) { return p[kind[1]]; }).length;
      text(doc, kind[0], x, y + 1, { size: 8.5, color: MUTED });
      text(doc, have + ' of ' + total, x, y + 9, { size: 18, bold: true });
      text(doc, have === total ? 'On file for every pupil' : plural(total - have, 'pupil') + ' without one', x, y + 14.5, { size: 8.5, color: MUTED });
    });
    return y + 22;
  }

  async function pupils(docs, info) {
    info = info || {};
    var list = docs.map(function (d) { return readPupil(d.data()); })
      .sort(function (a, b) { return byText(a.name, b.name); });
    var groups = groupByClass(list, info.classes);
    flagBirthDates(list, info.classes);
    var doc = await newDoc();
    var period = [info.term, info.session].filter(Boolean).join(', ');
    var y = masthead(doc, 'Pupil Register', (period ? period + '    ' : '') + plural(list.length, 'pupil') + ' on roll');
    registerPages(doc, groups, y);
    analysisPages(doc, list, groups);
    return finish(doc, 'Pupil Register');
  }

  /* ── staff ─────────────────────────────────────────────────────────────── */

  async function staff(docs) {
    var list = docs.map(function (d) { return d.data(); })
      .sort(function (a, b) { return byText(a.name || '', b.name || ''); });
    var doc = await newDoc();
    var active = list.filter(function (t) { return !t.status || /^active$/i.test(t.status); }).length;
    var y = masthead(doc, 'Staff Directory',
      plural(list.length, 'staff member') + (active === list.length ? '' : ', ' + active + ' active'));
    var rows = list.map(function (t, i) {
      var joined = parseDate(t.dateJoined);
      var status = t.status || 'Active';
      return [
        [i + 1, '', MUTED],
        [t.name || 'Unnamed', t.employeeId ? 'Staff no. ' + t.employeeId : ''],
        [t.roleTitle || 'Class Teacher', t.gender || ''],
        [t.qualification || 'Not recorded', t.specialization || '', t.qualification ? INK : MUTED],
        [t.contact || 'Not recorded', t.email || '', t.contact ? INK : MUTED],
        [joined ? joined.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : (t.dateJoined || 'Not recorded'), '', t.dateJoined ? INK : MUTED],
        [status, '', /^active$/i.test(status) ? INK : WARN]
      ];
    });
    register(doc, y - 3, [
      { label: 'No.', width: 11 }, { label: 'Name', width: 62, bold: true }, { label: 'Role', width: 40 },
      { label: 'Qualification', width: 50 }, { label: 'Phone and email', width: 62 },
      { label: 'Joined', width: 25 }, { label: 'Status', width: 19 }
    ], rows);
    return finish(doc, 'Staff Directory');
  }

  window.PdfDirectory = { pupils: pupils, staff: staff };
}());
