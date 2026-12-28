/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Small preview pictures for School Documents.
 *
 *   DocThumbs.supports(ext)      can this kind of file have a preview?
 *   DocThumbs.make(blob, ext)    -> JPEG Blob, or null when THIS file has nothing to show
 *                                   (locked, damaged, empty). Throws when it should be
 *                                   tried again later (library or connection problem).
 *
 * Everything happens in the browser. No file is sent to any outside service, and no
 * text from a document is ever put into the page as HTML: it is only drawn on a canvas.
 *
 *   JPG PNG WEBP   the picture itself
 *   PDF            first page (vendor/pdfjs)
 *   DOCX PPTX XLSX the preview saved inside the file, otherwise its opening text or first rows
 *   TXT CSV        opening lines or first rows
 *   DOC XLS PPT ZIP  no preview (old binary formats); the type label is shown instead
 */
(function () {
  'use strict';

  var PDF_DIR = 'vendor/pdfjs-3.11.174/';
  var W = 480, H = 600;                       // portrait page
  var FONT = '"Source Sans 3 Variable", system-ui, sans-serif';
  var KINDS = { jpg: 'image', jpeg: 'image', png: 'image', webp: 'image', pdf: 'pdf',
    docx: 'office', pptx: 'office', xlsx: 'office', txt: 'text', csv: 'text' };

  function canvas(w, h) {
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    var g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // transparent pictures sit on white
    return { c: c, g: g };
  }
  function toJpeg(c) {
    return new Promise(function (resolve, reject) {
      c.toBlob(function (b) { if (b) resolve(b); else reject(new Error('Could not encode the preview.')); }, 'image/jpeg', 0.82);
    });
  }

  function loadImage(blob) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(blob), img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }
  async function fromImage(blob) {
    var img = await loadImage(blob);
    if (!img || !img.naturalWidth || !img.naturalHeight) return null;
    var w = img.naturalWidth, h = img.naturalHeight;
    // Very tall or very wide scans are cropped to their beginning, so the thumbnail stays readable
    var sw = Math.min(w, h * 2), sh = Math.min(h, w * 1.5);
    var k = Math.min(1, W / sw);
    var out = canvas(sw * k, sh * k);
    out.g.imageSmoothingQuality = 'high';
    out.g.drawImage(img, 0, 0, sw, sh, 0, 0, out.c.width, out.c.height);
    return toJpeg(out.c);
  }

  var pdfLoading = null;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!pdfLoading) pdfLoading = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = PDF_DIR + 'pdf.min.js';
      s.onload = function () { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_DIR + 'pdf.worker.min.js'; resolve(window.pdfjsLib); };
      s.onerror = function () { pdfLoading = null; s.remove(); reject(new Error('The PDF previewer could not load.')); };
      document.head.appendChild(s);
    });
    return pdfLoading;
  }
  async function fromPdf(blob) {
    var lib = await loadPdfJs();
    // isEvalSupported must stay false: it stops a crafted PDF from running script (CVE-2024-4367)
    var task = lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false });
    var timer;
    try {
      return await Promise.race([
        (async function () {
          var page = await (await task.promise).getPage(1);
          var base = page.getViewport({ scale: 1 });
          var view = page.getViewport({ scale: W / base.width });
          var out = canvas(W, Math.min(view.height, W * 1.5));
          await page.render({ canvasContext: out.g, viewport: view, background: '#fff' }).promise;
          return toJpeg(out.c);
        })(),
        new Promise(function (_, reject) { timer = setTimeout(function () { reject(new Error('The preview took too long.')); }, 20000); })
      ]);
    } catch (e) {
      if (e && /Password|InvalidPDF|FormatError|MissingPDF/.test(e.name || '')) return null;   // locked or damaged
      throw e;
    } finally {
      clearTimeout(timer);
      task.destroy();
    }
  }

  /* ── Reading the parts of a .docx / .pptx / .xlsx (they are zip files) ── */
  async function openZip(blob) {
    var tail = new DataView(await blob.slice(Math.max(0, blob.size - 66000)).arrayBuffer());
    var end = -1;
    for (var i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { end = i; break; }
    if (end < 0) return null;
    var count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), at = tail.getUint32(end + 16, true);
    if (size > 4194304 || at + size > blob.size) return null;
    var dir = new DataView(await blob.slice(at, at + size).arrayBuffer());
    var entries = {}, p = 0, names = new TextDecoder();
    for (var n = 0; n < count && p + 46 <= dir.byteLength; n++) {
      if (dir.getUint32(p, true) !== 0x02014b50) break;
      var nameLen = dir.getUint16(p + 28, true);
      entries[names.decode(new Uint8Array(dir.buffer, p + 46, nameLen))] =
        { method: dir.getUint16(p + 10, true), size: dir.getUint32(p + 20, true), offset: dir.getUint32(p + 42, true) };
      p += 46 + nameLen + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
    }
    return {
      names: Object.keys(entries),
      async read(name) {
        var e = entries[name];
        if (!e || e.size > 8388608) return null;
        var head = new DataView(await blob.slice(e.offset, e.offset + 30).arrayBuffer());
        var from = e.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
        var data = blob.slice(from, from + e.size);
        if (e.method === 0) return data;
        if (e.method !== 8) return null;
        if (!window.DecompressionStream) throw new Error('This browser cannot read inside Office files.');
        var reader = data.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        var parts = [], total = 0;
        for (;;) {
          var step = await reader.read();
          if (step.done) break;
          total += step.value.length;
          if (total > 12582912) { reader.cancel(); return null; }     // never unpack without limit
          parts.push(step.value);
        }
        return new Blob(parts);
      },
      async xml(name) {
        var part = await this.read(name);
        return part ? new DOMParser().parseFromString(await part.text(), 'application/xml') : null;
      }
    };
  }
  var tags = function (node, name) { return Array.prototype.slice.call(node.getElementsByTagNameNS('*', name)); };
  var textOf = function (node) { return tags(node, 't').map(function (t) { return t.textContent; }).join(''); };

  /* ── Drawing text and tables as a page ── */
  function drawText(blocks, w, h) {
    var out = canvas(w, h), g = out.g, pad = 38, y = pad;
    g.textBaseline = 'top';
    for (var i = 0; i < blocks.length && y < h - pad; i++) {
      var b = blocks[i], size = b.head ? 25 : 17, gap = size * 1.45;
      g.font = (b.head ? '700 ' : '400 ') + size + 'px ' + FONT;
      g.fillStyle = b.head ? '#15173a' : '#3f4361';
      var words = String(b.text).slice(0, 1200).split(/\s+/), line = '';
      for (var n = 0; n < words.length && y < h - pad; n++) {
        var next = line ? line + ' ' + words[n] : words[n];
        if (line && g.measureText(next).width > w - pad * 2) { g.fillText(line, pad, y); y += gap; line = words[n]; }
        else line = next;
      }
      if (line && y < h - pad) { g.fillText(line, pad, y, w - pad * 2); y += gap; }
      y += b.head ? 10 : 7;
    }
    return toJpeg(out.c);
  }
  function drawTable(rows) {
    var out = canvas(W, H), g = out.g, rowH = 30;
    var cols = Math.min(4, Math.max.apply(null, rows.map(function (r) { return r.length; })));
    var colW = (W - 32) / cols;
    g.textBaseline = 'middle';
    rows.slice(0, Math.floor((H - 32) / rowH)).forEach(function (row, r) {
      var y = 16 + r * rowH;
      if (!r) { g.fillStyle = '#eceefb'; g.fillRect(16, y, W - 32, rowH); }
      g.strokeStyle = '#d5d8e6'; g.lineWidth = 1;
      for (var c = 0; c < cols; c++) {
        var x = 16 + c * colW;
        g.strokeRect(x + .5, y + .5, colW, rowH);
        g.save(); g.beginPath(); g.rect(x, y, colW - 4, rowH); g.clip();
        g.fillStyle = '#23264a';
        g.font = (r ? '400 ' : '700 ') + '15px ' + FONT;
        g.fillText(String(row[c] == null ? '' : row[c]).slice(0, 40), x + 7, y + rowH / 2 + 1);
        g.restore();
      }
    });
    return toJpeg(out.c);
  }

  async function fromDocx(zip) {
    var doc = await zip.xml('word/document.xml');
    if (!doc) return null;
    var blocks = [];
    var paras = tags(doc, 'p');
    for (var i = 0; i < paras.length && blocks.length < 40; i++) {
      var text = textOf(paras[i]).trim();
      var style = tags(paras[i], 'pStyle')[0];
      var head = !!style && /heading|title/i.test(style.getAttribute('w:val') || '');
      if (text) blocks.push({ text: text, head: head });
    }
    return blocks.length ? drawText(blocks, W, H) : null;
  }
  async function fromPptx(zip) {
    var doc = await zip.xml('ppt/slides/slide1.xml');
    if (!doc) return null;
    var blocks = tags(doc, 'p').map(textOf).filter(function (t) { return t.trim(); })
      .map(function (t, i) { return { text: t, head: i === 0 }; });
    return blocks.length ? drawText(blocks, W, 300) : null;
  }
  async function fromXlsx(zip) {
    var sheetName = zip.names.filter(function (n) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(n); })
      .sort(function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); })[0];
    var sheet = sheetName && await zip.xml(sheetName);
    if (!sheet) return null;
    var shared = await zip.xml('xl/sharedStrings.xml');
    var strings = shared ? tags(shared, 'si').map(textOf) : [];
    var rows = tags(sheet, 'row').slice(0, 19).map(function (row) {
      var cells = [];
      tags(row, 'c').forEach(function (c) {
        var letters = /^[A-Z]+/.exec(c.getAttribute('r') || '');
        var col = letters ? letters[0].split('').reduce(function (a, ch) { return a * 26 + ch.charCodeAt(0) - 64; }, 0) - 1 : cells.length;
        if (col > 3) return;
        var v = tags(c, 'v')[0], type = c.getAttribute('t');
        cells[col] = type === 's' ? strings[v ? +v.textContent : -1] : type === 'inlineStr' ? textOf(c) : v ? v.textContent : '';
      });
      return cells;
    }).filter(function (r) { return r.some(Boolean); });
    return rows.length ? drawTable(rows) : null;
  }
  async function fromOffice(blob, ext) {
    var zip = await openZip(blob);
    if (!zip) return null;                   // password-protected Office files are not zips
    var saved = zip.names.filter(function (n) { return /^docProps\/thumbnail\.(jpe?g|png)$/i.test(n); })[0];
    if (saved) {
      var part = await zip.read(saved);
      var picture = part && await fromImage(part);
      if (picture) return picture;
    }
    return ext === 'docx' ? fromDocx(zip) : ext === 'pptx' ? fromPptx(zip) : fromXlsx(zip);
  }

  function csvRows(text) {
    var rows = [], row = [], cell = '', quoted = false;
    for (var i = 0; i < text.length && rows.length < 19; i++) {
      var ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(Boolean); });
  }
  async function fromText(blob, ext) {
    var text = await blob.slice(0, 6000).text();
    if (!text.trim() || text.indexOf('\u0000') !== -1) return null;
    if (ext === 'csv') { var rows = csvRows(text); return rows.length ? drawTable(rows) : null; }
    return drawText(text.split(/\r?\n/).filter(function (l) { return l.trim(); }).slice(0, 40)
      .map(function (l) { return { text: l }; }), W, H);
  }

  window.DocThumbs = {
    supports: function (ext) { return Object.prototype.hasOwnProperty.call(KINDS, ext); },
    make: async function (blob, ext) {
      var kind = KINDS[ext];
      if (!kind || !blob || !blob.size) return null;
      if (kind === 'image') return fromImage(blob);
      if (kind === 'pdf') return fromPdf(blob);
      if (kind === 'office') return fromOffice(blob, ext);
      return fromText(blob, ext);
    }
  };
})();
