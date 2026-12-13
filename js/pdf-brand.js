/* ==========================================================================
   pdf-brand.js
   Shared look for every PDF the admin portal produces (jsPDF).

   Why this exists
   - Keeps jsPDF's built-in Helvetica (the original PDF font).
   - One header (crest, school name, document title) and one footer.

   Usage
     await PdfBrand.load();            // once, before building the document
     const doc = new jsPDF(...);
     PdfBrand.apply(doc);              // Naira-safe text on this document
     const y = PdfBrand.header(doc, { title: 'Staff directory', meta: '...' });
     ...
     PdfBrand.footer(doc, 'Total staff: 12');
   ========================================================================== */
(function () {
  'use strict';

  var CREST_FILE = 'icons/crest-144.png';

  var COLORS = {
    INK:   [21, 23, 58],
    BRAND: [58, 61, 160],
    SKY:   [207, 230, 244],
    PAPER: [248, 249, 252],
    LINE:  [227, 229, 238],
    TEXT:  [23, 26, 59],
    MUTED: [102, 106, 136],
    OK:    [18, 121, 90],
    WARN:  [143, 86, 0],
    BAD:   [192, 38, 47]
  };

  var assets = null;      // { crest } once loaded
  var loading = null;

  function toBase64(buffer) {
    var bytes = new Uint8Array(buffer), chunk = 0x8000, out = '';
    for (var i = 0; i < bytes.length; i += chunk) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(out);
  }

  function fetchBase64(url) {
    return fetch(url, { cache: 'force-cache' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + url);
      return r.arrayBuffer();
    }).then(toBase64);
  }

  /** Fetch the crest once; safe to call repeatedly. Never rejects. */
  function load() {
    if (assets) return Promise.resolve(true);
    if (loading) return loading;
    loading = fetchBase64(CREST_FILE).catch(function () { return null; }).then(function (crest) {
      assets = { crest: crest };
      return true;
    });
    return loading;
  }

  /** Keeps the built-in Helvetica look. Helvetica cannot draw the Naira sign, so spell it out. */
  function apply(doc) {
    if (!doc) return false;
    var original = doc.text;
    doc.text = function (text) {
      var swap = function (s) { return typeof s === 'string' ? s.replace(/\u20A6/g, 'NGN ') : s; };
      var args = Array.prototype.slice.call(arguments);
      args[0] = Array.isArray(text) ? text.map(swap) : swap(text);
      return original.apply(this, args);
    };
    return false;
  }

  function pageSize(doc) {
    return { w: doc.internal.pageSize.getWidth(), h: doc.internal.pageSize.getHeight() };
  }

  /**
   * Draw the standard first-page header.
   * opts: { title, subtitle, meta, margin }  -> returns the y where content may start
   */
  function header(doc, opts) {
    opts = opts || {};
    var m = opts.margin != null ? opts.margin : 14;
    var p = pageSize(doc);
    var y = m;
    var crestSize = 16;

    if (assets && assets.crest) {
      try { doc.addImage('data:image/png;base64,' + assets.crest, 'PNG', m, y, crestSize, crestSize); } catch (e) {}
    }
    var textX = assets && assets.crest ? m + crestSize + 4 : m;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.setTextColor.apply(doc, COLORS.INK);
    doc.text('Fahmid Nursery & Primary School', textX, y + 6.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor.apply(doc, COLORS.MUTED);
    doc.text('Academic Excellence; Our Duty, Our Right', textX, y + 12);

    if (opts.meta) {
      doc.setFontSize(8.5);
      var lines = Array.isArray(opts.meta) ? opts.meta : [opts.meta];
      lines.forEach(function (ln, i) { doc.text(String(ln), p.w - m, y + 6.5 + i * 4.5, { align: 'right' }); });
    }

    var ruleY = y + crestSize + 3;
    doc.setDrawColor.apply(doc, COLORS.INK);
    doc.setLineWidth(0.6);
    doc.line(m, ruleY, p.w - m, ruleY);

    var cy = ruleY + 8;
    if (opts.title) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor.apply(doc, COLORS.BRAND);
      doc.text(opts.title, m, cy);
      cy += 5;
    }
    if (opts.subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor.apply(doc, COLORS.MUTED);
      doc.text(opts.subtitle, m, cy);
      cy += 5;
    }
    doc.setTextColor.apply(doc, COLORS.TEXT);
    doc.setFont('helvetica', 'normal');
    return cy + 3;
  }

  /** Page numbers on every page, with an optional left-hand note. */
  function footer(doc, note, margin) {
    var m = margin != null ? margin : 14;
    var p = pageSize(doc);
    var total = doc.internal.getNumberOfPages();
    for (var i = 1; i <= total; i++) {
      doc.setPage(i);
      doc.setDrawColor.apply(doc, COLORS.LINE);
      doc.setLineWidth(0.2);
      doc.line(m, p.h - 11, p.w - m, p.h - 11);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor.apply(doc, COLORS.MUTED);
      doc.text(note ? String(note) : 'Fahmid Nursery & Primary School', m, p.h - 6.5);
      doc.text('Page ' + i + ' of ' + total, p.w - m, p.h - 6.5, { align: 'right' });
    }
    doc.setTextColor.apply(doc, COLORS.TEXT);
  }

  window.PdfBrand = {
    load: load,
    apply: apply,
    header: header,
    footer: footer,
    INK: COLORS.INK, BRAND: COLORS.BRAND, SKY: COLORS.SKY, PAPER: COLORS.PAPER,
    LINE: COLORS.LINE, TEXT: COLORS.TEXT, MUTED: COLORS.MUTED,
    OK: COLORS.OK, WARN: COLORS.WARN, BAD: COLORS.BAD
  };
}());
