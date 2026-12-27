/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Timetable download (PDF) and printing, used by the admin timetable page.
 *
 *   FahmidTimetableExport.download(sheets)  -> one landscape A4 page (or more) per sheet
 *   FahmidTimetableExport.print(sheets)     -> the same sheets through the device's print dialog
 *
 *   sheet = { title, who, week, periods, note }
 *
 * Needs: js/timetable-core.js. The PDF uses jsPDF
 * and the Fira Sans files in vendor/fonts.
 * admin.html already loads jsPDF. Printing needs no library.
 */
(function (global) {
  'use strict';

  var TT = global.FahmidTimetable;
  var CREST = 'icons/crest-144.png';
  var SCHOOL = 'Fahmid Nursery & Primary School';

  var MOTTO = 'Academic Excellence; Our Duty, Our Right';
  var NAVY = '#15173a', MUTED = '#52566f', PALE = '#cfe6f4';

  /* The wall-chart layout: days down the side, periods across the top. Tiles come from
     TT.mergeTiles (tile.rows counts periods, so here it is the tile's WIDTH; tile.days its height).
     A period that one Assembly / Break / Lunch tile fills from Monday to Friday is a slim column. */
  function layout(sheet) {
    var days = TT.hasWeekendLessons(sheet.periods) ? 7 : 5;
    var pref = TT.getClockPref();
    var clock = function (m) {
      var v = String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
      return (pref === '12' ? TT.fmt24to12(v) : v).replace(/[\u00a0\u2009\u200a\u202f]/g, ' ');
    };
    var off = sheet.days ? TT.offDays(sheet.days, TT.mondayForWeekKey(sheet.weekKey), sheet.exam) : {};
    var tiles = TT.mergeTiles(sheet.periods, days, off);
    var band = false;
    return {
      days: TT.DAY_LONG.slice(0, days),
      tiles: tiles,
      cols: sheet.periods.map(function (p, i) {
        var r = TT.parseRange(p.time || '');
        var first = tiles[i][0];
        /* a band two periods wide starts in one column and carries on into the next */
        if (first !== null) band = !!first && first.shared && first.days === days;
        return {
          from: r ? clock(r.start) : String(p.time || ''),
          to: r ? clock(r.end) : '',
          band: band
        };
      })
    };
  }

  function bandText(tile) { return tile.kind === 'LUNCH' ? 'LUNCH' : tile.label.toUpperCase(); }

  function today() {
    return new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  function fileName(sheets) {
    var base = sheets.length === 1 ? sheets[0].title + ' timetable ' + sheets[0].week : 'All class timetables';
    return base.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '') + '.pdf';
  }

  function toBase64(buffer) {
    var bytes = new Uint8Array(buffer), out = '';
    for (var i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(out);
  }
  function fetchBase64(url) {
    return fetch(url, { cache: 'force-cache' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.arrayBuffer();
    }).then(toBase64).catch(function () { return null; });
  }
  var assets = null;
  async function loadAssets() {
    if (assets && assets[0] && assets[1] && assets[2]) return assets;
    assets = await Promise.all([fetchBase64(CREST), fetchBase64('vendor/fonts/FiraSans-Regular.ttf'), fetchBase64('vendor/fonts/FiraSans-SemiBold.ttf')]);
    return assets;
  }

  function drawSheet(doc, font, crest, sheet) {
    var W = 297, M = 10, width = W - M * 2;
    var fill = function (c) { doc.setFillColor(c); };
    var text = function (str, x, y, size, colour, bold, extra) {
      doc.setFont(font, bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(colour);
      doc.text(str, x, y, extra);
    };
    var box = function (x, y, w, h, colour, r) { fill(colour); doc.roundedRect(x, y, w, h, r || 2.5, r || 2.5, 'F'); };

    /* Largest size at which the words fit the tile without being split */
    var fit = function (str, w, h, max) {
      doc.setFont(font, 'bold');
      for (var size = max; ; size -= 0.5) {
        doc.setFontSize(size);
        var lines = doc.splitTextToSize(str, w);
        var whole = String(str).split(/\s+/).every(function (word) { return doc.getTextWidth(word) <= w; });
        if (whole && lines.length * size * 0.41 <= h) return { size: size, lines: lines };
        if (size <= 5) {   /* far too long for the tile: cut it cleanly rather than spill over */
          var max = Math.max(1, Math.floor(h / (size * 0.41)));
          if (lines.length > max) { lines = lines.slice(0, max); lines[max - 1] = lines[max - 1].replace(/.{2}$/, '') + '…'; }
          return { size: size, lines: lines };
        }
      }
    };
    var centred = function (str, x, y, w, h, max, colour) {
      var f = fit(str, w - 3, h - 2, max), step = f.size * 0.41;
      var top = y + h / 2 - (f.lines.length - 1) * step / 2;
      f.lines.forEach(function (line, i) { text(line, x + w / 2, top + i * step, f.size, colour, true, { align: 'center', baseline: 'middle' }); });
    };

    /* masthead */
    box(M, M, width, 30, NAVY, 4);
    box(M + 6, M + 4, 22, 22, '#ffffff', 4);
    if (crest) doc.addImage('data:image/png;base64,' + crest, 'PNG', M + 8.5, M + 6.5, 17, 17);
    var titleSize = 24;   /* a long group name gets smaller, never cut */
    doc.setFont(font, 'bold');
    for (doc.setFontSize(titleSize); doc.getTextWidth(sheet.title) > 105 && titleSize > 8; doc.setFontSize(titleSize)) titleSize -= 0.5;
    text(SCHOOL, M + 32, M + 13.5, 17, '#ffffff', true);
    text(MOTTO, M + 32, M + 20.5, 9.5, PALE);
    text(sheet.title, W - M - 7, M + 14, titleSize, '#ffffff', true, { align: 'right' });
    text(sheet.week, W - M - 7, M + 21.5, 9.5, PALE, false, { align: 'right' });

    /* grid */
    var t = layout(sheet);
    var gap = 1.2, dayW = 27, top = M + 34, headH = 13;
    /* measure the foot first: a long class list or note wraps and the grid makes room */
    doc.setFontSize(9.5); doc.setFont(font, 'bold');
    var noteLines = sheet.note ? doc.splitTextToSize('Note: ' + sheet.note, 225) : [];
    doc.setFontSize(8.5); doc.setFont(font, 'normal');
    var whoLines = sheet.who ? doc.splitTextToSize('Classes: ' + sheet.who, 225) : [];
    var footH = noteLines.length * 4.4 + whoLines.length * 3.9;
    var bottom = Math.min(190, 198 - footH);
    var bands = t.cols.filter(function (c) { return c.band; }).length;
    var lessons = t.cols.length - bands;
    var bandW = lessons ? Math.min(14, (width - dayW) / t.cols.length) : (width - dayW) / t.cols.length - gap;
    var colW = lessons ? (width - dayW - gap * t.cols.length - bandW * bands) / lessons : 0;
    var rowH = (bottom - top - headH - gap * t.days.length) / t.days.length;
    var gridTop = top + headH + gap, gridH = t.days.length * rowH + (t.days.length - 1) * gap;

    t.days.forEach(function (d, i) {
      var y = gridTop + i * (rowH + gap);
      box(M, y, dayW, rowH, NAVY);
      centred(d, M, y, dayW, rowH, 11.5, '#ffffff');
    });

    var x = M + dayW + gap;
    var xs = [], ws = [];
    t.cols.forEach(function (c) {
      var w = c.band ? bandW : colW;
      xs.push(x); ws.push(w);
      box(x, top, w, headH, c.band ? '#f4f2ee' : '#eef0f6');
      var head = function (str, y, size, colour, bold) {
        var f = fit(str, w - 1.5, 5, size);
        text(str, x + w / 2, y, f.size, colour, bold, { align: 'center' });
      };
      head(c.from, top + 5.8, 10, NAVY, true);
      if (c.to) head(c.to, top + 10.3, 8, MUTED, false);
      x += w + gap;
    });

    t.tiles.forEach(function (column, ci) {
      column.forEach(function (tile, di) {
        if (!tile) return;
        var bx = xs[ci], last = ci + tile.rows - 1, w = xs[last] + ws[last] - bx;
        var y = gridTop + di * (rowH + gap), h = tile.days * rowH + (tile.days - 1) * gap;
        if (tile.off) {
          var dark = tile.off.type === 'exam_period';
          var ink = dark ? '#664000' : '#831843';
          box(bx, y, w, h, dark ? '#fbebc2' : '#f9dee7');
          if (!tile.off.note) { centred(tile.label, bx, y, w, h, 13, ink); return; }
          centred(tile.label, bx, y, w, h / 2 + 3, 13, ink);
          centred(tile.off.note, bx, y + h / 2 - 3, w, h / 2 + 3, 9.5, ink);
          return;
        }
        if (t.cols[ci].band && tile.days === t.days.length) {
          box(bx, y, w, h, '#f4f2ee');
          var label = bandText(tile).split('').join(' ');
          var size = 10;
          doc.setFont(font, 'bold');
          for (doc.setFontSize(size); doc.getTextWidth(label) > h - 6 && size > 5; doc.setFontSize(size)) size -= 0.5;
          text(label, bx + w / 2 + 1.3, y + h / 2 + doc.getTextWidth(label) / 2, size, '#6d675c', true, { angle: 90 });
          return;
        }
        if (!TT.cellHasEvent(tile.label)) { box(bx, y, w, h, '#f6f6f8'); return; }
        var tone = tile.kind ? { tint: '#f4f2ee', ink: '#6d675c' } : TT.subjectTone(tile.label);
        box(bx, y, w, h, tone.tint);
        centred(tile.label, bx, y, w, h, 11, tone.ink);
      });
    });

    /* foot */
    var fy = bottom + 5.5;
    if (noteLines.length) { text(noteLines, M, fy, 9.5, NAVY, true); fy += noteLines.length * 4.4; }
    if (whoLines.length) text(whoLines, M, fy, 8.5, MUTED);
    text('Issued ' + today(), W - M, bottom + 5.5, 8.5, MUTED, false, { align: 'right' });
  }

  async function download(sheets) {
    if (/[\u0600-\u06ff\u0750-\u077f]/.test(JSON.stringify(sheets))) {
      throw Object.assign(new Error('Arabic text cannot be drawn in the PDF'), { code: 'arabic-text' });
    }
    var JsPDF = global.jspdf && global.jspdf.jsPDF;
    if (!JsPDF) throw new Error('jsPDF is not loaded');
    var loaded = await loadAssets();
    var doc = new JsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    var font = 'helvetica';
    if (loaded[1] && loaded[2]) {   /* Fira Sans draws Yoruba letters correctly */
      font = 'FiraSans';
      doc.addFileToVFS('FiraSans-Regular.ttf', loaded[1]); doc.addFont('FiraSans-Regular.ttf', font, 'normal');
      doc.addFileToVFS('FiraSans-SemiBold.ttf', loaded[2]); doc.addFont('FiraSans-SemiBold.ttf', font, 'bold');
    }
    sheets.forEach(function (sheet, i) {
      if (i) doc.addPage();
      drawSheet(doc, font, loaded[0], sheet);
    });
    doc.save(fileName(sheets));
  }

  function sheetHtml(sheet) {
    var esc = TT.esc;
    var t = layout(sheet);
    var bands = t.cols.filter(function (c) { return c.band; }).length;
    var cols = '<col style="width:27mm">' + t.cols.map(function (c) { return c.band && bands < t.cols.length ? '<col style="width:15mm">' : '<col>'; }).join('');
    var head = '<tr><th></th>' + t.cols.map(function (c) {
      return '<th' + (c.band ? ' class="p-band"' : '') + '>' + esc(c.from) + '<small>' + esc(c.to) + '</small></th>';
    }).join('') + '</tr>';
    var rows = t.days.map(function (d, i) {
      return '<tr><th class="p-day">' + d + '</th>' + t.cols.map(function (c, ci) {
        var tile = t.tiles[ci][i];
        if (!tile) return '';   /* covered by a merged tile */
        var span = (tile.days > 1 ? ' rowspan="' + tile.days + '"' : '') + (tile.rows > 1 ? ' colspan="' + tile.rows + '"' : '');
        if (tile.off) return '<td class="p-off" data-off="' + tile.off.type + '"' + span + '>' + esc(tile.label) + '<small>' + esc(tile.off.note) + '</small></td>';
        if (c.band && tile.days === t.days.length) return '<td class="p-break"' + span + '><span>' + esc(bandText(tile)) + '</span></td>';
        var label = TT.cellHasEvent(tile.label) ? tile.label : '';
        return '<td' + (tile.kind ? ' class="p-pause"' : '') + span + TT.toneStyle(label) + '>' + esc(label) + '</td>';
      }).join('') + '</tr>';
    }).join('');
    var dense = t.cols.length > 12 || t.days.length > 5 ? ' is-dense' : '';
    return '<section class="p-sheet' + dense + '">' +
      '<header><div class="p-crest"><img src="' + CREST + '" alt=""></div><div class="p-school"><b>' + esc(SCHOOL) + '</b><span>' + esc(MOTTO) + '</span></div>' +
      '<div class="p-class"><b>' + esc(sheet.title) + '</b><span>' + esc(sheet.week) + '</span></div></header>' +
      '<table><colgroup>' + cols + '</colgroup><thead>' + head + '</thead><tbody>' + rows + '</tbody></table>' +
      '<footer><div>' + (sheet.note ? '<b>Note: ' + esc(sheet.note) + '</b><br>' : '') + (sheet.who ? 'Classes: ' + esc(sheet.who) : '') + '</div><div>Issued ' + today() + '</div></footer>' +
    '</section>';
  }

  function cleanup() {
    var box = document.getElementById('ftt-print'); if (box) box.remove();
    var style = document.getElementById('ftt-print-page'); if (style) style.remove();
    document.body.classList.remove('ftt-printing');
  }

  /* Prints from the page itself: hidden iframes and pop-ups are unreliable on iPhones */
  async function print(sheets) {
    cleanup();
    var box = document.createElement('div');
    box.id = 'ftt-print';
    box.innerHTML = sheets.map(sheetHtml).join('');
    var style = document.createElement('style');
    style.id = 'ftt-print-page';
    style.textContent = '@page { size: A4 landscape; margin: 10mm; }';
    document.head.appendChild(style);
    document.body.appendChild(box);
    document.body.classList.add('ftt-printing');

    await Promise.all(Array.prototype.map.call(box.querySelectorAll('img'), function (img) {
      return img.decode ? img.decode().catch(function () {}) : null;
    }));
    global.addEventListener('afterprint', cleanup, { once: true });
    global.print();
  }

  global.FahmidTimetableExport = { download: download, print: print };
})(window);
