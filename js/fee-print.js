/* ==========================================================================
   fee-print.js
   "Download" and "Print" for the fee list: an A4 PDF, one page per class,
   with that class's breakdown repeated as cut-out slips. The number of slips
   on a page (9, 8, 6, 4, 2) is picked by measuring what has to fit.
   Payment account details are kept in settings/bankDetails.
   ========================================================================== */
(function () {
  'use strict';

  var SCHOOL = {
    name: 'Fahmid Nursery & Primary School',
    address: '18 Shittu Street, Adura Bus Stop, Alagbado, Lagos State',
    phone: '+234 806 142 7297',
    email: 'info@fahmidschool.com.ng'
  };
  var INK = [21, 23, 58], BRAND = [58, 61, 160], SOFT = [236, 238, 251], MUTED = [94, 98, 128], LINE = [224, 226, 237];
  var TERMS = ['First Term', 'Second Term', 'Third Term'];
  var MAX_ACCOUNTS = 3, LOCAL_KEY = 'fahmidFeeBank';

  var $ = function (id) { return document.getElementById(id); };
  var el = function () { return window.feeItems.el.apply(null, arguments); };
  var naira = function (n) { return '₦' + Number(n || 0).toLocaleString('en-NG'); };

  /* ====================================================================
     PDF
     ==================================================================== */
  var assets = null;

  function base64(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('Could not load ' + url);
      return r.arrayBuffer();
    }).then(function (buffer) {
      var bytes = new Uint8Array(buffer), out = '';
      for (var i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(out);
    });
  }

  async function loadAssets() {
    if (assets) return assets;
    var got = await Promise.all([
      base64('vendor/fonts/FiraSans-Regular.ttf'), base64('vendor/fonts/FiraSans-SemiBold.ttf'),
      base64('icons/crest-receipt.png')
    ]);
    assets = { regular: got[0], bold: got[1], crest: got[2] };
    return assets;
  }

  // Characters the embedded font cannot draw (emoji and the like) are left out.
  var printable = function (s) { return String(s || '').replace(/[\uD800-\uDFFF\u2600-\u27BF\uFE0F\u200D]/g, '').replace(/\s+/g, ' ').trim(); };

  /**
   * Draws one slip with its top-left corner at (x, y), `w` wide, in type scale `s`.
   * With draw = false nothing is painted. Returns the height used.
   */
  function slip(doc, data, x, y, w, s, draw) {
    var top = y;
    var lh = function (pt) { return pt * s * 0.3528 * 1.22; };
    function font(pt, bold, color) {
      doc.setFont('Fira', bold ? 'bold' : 'normal');
      doc.setFontSize(pt * s);
      doc.setTextColor.apply(doc, color || INK);
    }
    function wrap(text, width) { return doc.splitTextToSize(printable(text), width); }
    function write(lines, tx, pt, opts) {
      lines.forEach(function (line) {
        if (draw) doc.text(line, tx, y + pt * s * 0.3528 * 0.95, opts);
        y += lh(pt);
      });
    }
    function box(color, bx, by, bw, bh) {
      if (!draw) return;
      doc.setFillColor.apply(doc, color);
      doc.roundedRect(bx, by, bw, bh, 1.2, 1.2, 'F');
    }

    /* header: crest beside name and contacts */
    var crestH = 14 * s, crestW = crestH * data.crestRatio, tx = x + crestW + 2.4 * s, tw = w - crestW - 2.4 * s;
    if (draw) doc.addImage(data.crest, 'PNG', x, y, crestW, crestH, 'crest', 'FAST');
    font(8, true, BRAND); write(wrap(SCHOOL.name, tw), tx, 8);
    y += 0.5 * s;
    font(5.9, false, MUTED);
    write(wrap(SCHOOL.address, tw), tx, 5.9);
    var contacts = SCHOOL.phone + '   ' + SCHOOL.email;
    write(doc.getTextWidth(contacts) <= tw ? [contacts] : [SCHOOL.phone, SCHOOL.email], tx, 5.9);
    y = Math.max(y, top + crestH) + 2 * s;

    /* class and term */
    var pad = 2.2 * s;
    font(9.6, true); var nameLines = wrap(data.className, w - 2 * pad);
    font(6.8); var subLines = wrap(data.term + ' school fees, ' + data.session + ' session', w - 2 * pad);
    box(SOFT, x, y, w, nameLines.length * lh(9.6) + subLines.length * lh(6.8) + 2 * pad - 0.6 * s);
    y += pad;
    font(9.6, true); write(nameLines, x + pad, 9.6);
    font(6.8, false, MUTED); write(subLines, x + pad, 6.8);
    y += pad - 0.6 * s + 0.8 * s;

    /* items */
    data.lines.forEach(function (item, i) {
      y += 0.85 * s;
      var amount = naira(item.amount);
      font(7.8, true); var aw = doc.getTextWidth(amount);
      font(7.8); var lines = wrap(item.name, w - 2 * pad - aw - 2.5 * s);
      var at = y;
      write(lines, x + pad, 7.8);
      if (draw) { font(7.8, true); doc.text(amount, x + w - pad, at + 7.8 * s * 0.3528 * 0.95, { align: 'right' }); }
      y += 0.85 * s;
      if (draw && i < data.lines.length - 1) {
        doc.setDrawColor.apply(doc, LINE); doc.setLineWidth(0.15);
        doc.line(x + pad, y, x + w - pad, y);
      }
    });
    y += 0.8 * s;

    /* total */
    var th = 6.8 * s;
    box(BRAND, x, y, w, th);
    if (draw) {
      var base = y + th / 2 + 1.15 * s;
      font(8, true, [255, 255, 255]); doc.text('Total', x + pad, base);
      font(9.8, true, [255, 255, 255]); doc.text(naira(data.total), x + w - pad, base, { align: 'right' });
    }
    y += th;

    /* payment accounts */
    var bank = data.bank;
    if (bank && bank.accounts.length) {
      y += 2 * s;
      font(6.6, true, BRAND); write(['Pay into'], x + pad, 6.6);
      bank.accounts.forEach(function (a) {
        y += 0.5 * s;
        font(8.6, true);
        var num = a.number, nw = doc.getTextWidth(num);
        font(7.2);
        var bankLines = wrap(a.bank, w - 2 * pad - nw - 2.5 * s), at = y;
        write(bankLines, x + pad, 7.2);
        if (draw) { font(8.6, true); doc.text(num, x + w - pad, at + 7.2 * s * 0.3528 * 0.95, { align: 'right' }); }
        font(6.6, false, MUTED); write(wrap(a.name, w - 2 * pad), x + pad, 6.6);
      });
      if (bank.note) { y += 0.6 * s; font(6.4, false, MUTED); write(wrap(bank.note, w - 2 * pad), x + pad, 6.4); }
    }
    return y - top;
  }

  // [columns, rows, type scale], best first.
  var LAYOUTS = [[3, 3, 1], [3, 3, .9], [2, 4, .94], [2, 3, 1], [2, 3, .88], [2, 2, 1], [2, 2, .86], [2, 1, 1], [2, 1, .85], [1, 1, .8]];
  var PAGE = { w: 210, h: 297, margin: 5, pad: 4 };

  function pickLayout(doc, data) {
    var fit = null;
    LAYOUTS.some(function (l) {
      var cw = (PAGE.w - 2 * PAGE.margin) / l[0], ch = (PAGE.h - 2 * PAGE.margin) / l[1];
      var h = slip(doc, data, 0, 0, cw - 2 * PAGE.pad, l[2], false);
      fit = { cols: l[0], rows: l[1], scale: l[2], cw: cw, ch: ch, height: h };
      return h <= ch - 2 * PAGE.pad;
    });
    return fit;
  }

  /** classes: [{ className, lines, total }] */
  function build(classes, meta) {
    var doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', compress: true });
    doc.addFileToVFS('Fira-R.ttf', assets.regular); doc.addFont('Fira-R.ttf', 'Fira', 'normal');
    doc.addFileToVFS('Fira-B.ttf', assets.bold); doc.addFont('Fira-B.ttf', 'Fira', 'bold');
    var crest = 'data:image/png;base64,' + assets.crest;
    var props = doc.getImageProperties(crest);
    var layouts = [];

    classes.forEach(function (c, n) {
      if (n) doc.addPage();
      var data = Object.assign({ crest: crest, crestRatio: props.width / props.height }, meta, c);
      var l = pickLayout(doc, data);
      layouts.push({ className: c.className, slips: l.cols * l.rows });
      for (var r = 0; r < l.rows; r++) {
        for (var k = 0; k < l.cols; k++) {
          slip(doc, data, PAGE.margin + k * l.cw + PAGE.pad, PAGE.margin + r * l.ch + PAGE.pad, l.cw - 2 * PAGE.pad, l.scale, true);
        }
      }
      /* cut lines */
      doc.setDrawColor(176, 179, 195); doc.setLineWidth(0.15); doc.setLineDashPattern([1.4, 1.4], 0);
      for (var i = 1; i < l.cols; i++) doc.line(PAGE.margin + i * l.cw, PAGE.margin, PAGE.margin + i * l.cw, PAGE.h - PAGE.margin);
      for (var j = 1; j < l.rows; j++) doc.line(PAGE.margin, PAGE.margin + j * l.ch, PAGE.w - PAGE.margin, PAGE.margin + j * l.ch);
      doc.setLineDashPattern([], 0);
    });
    doc.setProperties({ title: meta.term + ' school fees ' + meta.session });
    return { doc: doc, layouts: layouts };
  }

  /* ====================================================================
     Saved account details
     ==================================================================== */
  var bankRef = function () { return db.collection('settings').doc('bankDetails'); };

  function cleanBank(data) {
    var accounts = ((data && data.accounts) || []).filter(function (a) { return a && a.bank && a.name && /^\d{10}$/.test(a.number); })
      .slice(0, MAX_ACCOUNTS).map(function (a) { return { bank: String(a.bank), name: String(a.name), number: String(a.number) }; });
    return accounts.length ? { accounts: accounts, note: String((data && data.note) || '') } : null;
  }
  function localBank() { try { return cleanBank(JSON.parse(localStorage.getItem(LOCAL_KEY))); } catch (e) { return null; } }
  function setLocalBank(value) {
    try { if (value) localStorage.setItem(LOCAL_KEY, JSON.stringify(value)); else localStorage.removeItem(LOCAL_KEY); } catch (e) {}
  }

  /** null = none saved. Throws when we cannot tell, so saved details are never treated as missing. */
  async function readBank() {
    try {
      var snap = await window.finance._fromServer(bankRef());
      return (snap.exists && cleanBank(snap.data())) || localBank();
    } catch (error) {
      if (error.code === 'permission-denied') return localBank();
      throw error;
    }
  }

  /** value = null removes. Returns 'school' (saved for everyone) or 'device'. */
  async function writeBank(value) {
    var job = value
      ? bankRef().set(Object.assign({}, value, { updatedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedBy: auth.currentUser.uid }))
      : bankRef().delete();
    var timer;
    try {
      // Offline, a write waits for the server for ever.
      await Promise.race([job, new Promise(function (_, no) { timer = setTimeout(function () { no(new Error('timeout')); }, 8000); })]);
      setLocalBank(null);
      return 'school';
    } catch (error) {
      console.warn('Bank details not saved to the database:', error.message);
      setLocalBank(value);
      return 'device';
    } finally { clearTimeout(timer); }
  }

  /* ====================================================================
     Gathering what to print
     ==================================================================== */
  async function gather(term, classId) {
    var f = window.finance;
    var got = await Promise.all([
      f._fromServer(db.collection('classes')), f._fromServer(db.collection('fee_structures')),
      window.getCurrentSettings(true),
      db.collection('settings').doc('classHierarchy').get().catch(function () { return null; }),
      window.feeItems.load(), loadAssets()
    ]);
    if (!got[4]) throw new Error('Could not load the fee items. Check your internet and try again.');
    var order = (got[3] && got[3].exists && got[3].data().orderedClassIds) || [];
    var fees = {};
    got[1].docs.forEach(function (d) { fees[d.id] = d.data(); });
    var rank = function (id) { var i = order.indexOf(id); return i < 0 ? order.length : i; };
    var classes = got[0].docs
      .filter(function (d) { return !classId || d.id === classId; })
      .map(function (d) { return { id: d.id, name: d.data().name || d.id }; })
      .sort(function (a, b) { return rank(a.id) - rank(b.id) || a.name.localeCompare(b.name, undefined, { numeric: true }); });

    var ready = [], missing = [];
    classes.forEach(function (c) {
      var record = fees['fee_' + c.id];
      var entry = record && feeTermsOf(record)[term];
      if (!entry) return missing.push(c.name);
      var lines = window.feeItems.lines(entry.fees);
      var sum = lines.reduce(function (a, l) { return a + l.amount; }, 0);
      // Older records may hold only a total.
      if (!lines.length) lines = [{ name: 'School fees', amount: entry.total }];
      else if (entry.total > sum) lines.push({ name: 'Other charges', amount: entry.total - sum });
      ready.push({ className: c.name, lines: lines, total: entry.total });
    });
    return { classes: ready, missing: missing, settings: got[2] };
  }

  /* ====================================================================
     Dialog: session, account details, then print or download
     ==================================================================== */
  function sessionChoices(current, term) {
    var m = /^(\d{4})\s*\/\s*(\d{4})$/.exec(current || '');
    if (!m) return { list: [current || ''], pick: current || '' };
    var next = (+m[1] + 1) + '/' + (+m[2] + 1);
    // A term that has already passed this session is most likely being printed for the next one.
    return { list: [current, next], pick: TERMS.indexOf(term) < TERMS.indexOf(window.__feeNowTerm) ? next : current };
  }

  function openFlow(action, term, data, bank, bankUnknown) {
    var verb = action === 'print' ? 'Print' : 'Download PDF';
    var dlg = window.feeItems.dialog(verb === 'Print' ? 'Print fee list' : 'Download fee list');
    window.__feeNowTerm = data.settings.term;
    var choice = sessionChoices(data.settings.session, term);
    var session = choice.pick;

    var btn = function (text, cls, onclick) { return el('button', { type: 'button', class: 'btn ' + cls, 'data-bl-skip': 'true', text: text, onclick: onclick }); };
    var link = function (text, onclick) { return el('button', { type: 'button', class: 'fee-text-btn', 'data-bl-skip': 'true', text: text, onclick: onclick }); };

    function summary() {
      var count = data.classes.length;
      var parts = [el('p', { class: 'fee-dialog-note', text: term + ', ' + (count === 1 ? data.classes[0].className : count + ' classes') + '. One A4 page for each class.' })];
      if (data.missing.length) {
        parts.push(el('p', { class: 'fee-dialog-warn', text: 'Left out because no ' + term + ' fee is set: ' + data.missing.join(', ') + '.' }));
      }
      var select = el('select', { id: 'fee-print-session' }, choice.list.map(function (s) { return el('option', { value: s, text: s }); }));
      select.value = session;
      select.addEventListener('change', function () { session = select.value; });
      parts.push(el('div', { class: 'fee-dialog-row' }, [el('label', { for: 'fee-print-session', text: 'Session shown on the list' }), select]));
      return parts;
    }

    function finish(details) {
      var built, name;
      try {
        built = build(data.classes, { term: term, session: session, bank: details });
        name = ('School fees ' + term + ' ' + session + (data.classes.length === 1 ? ' ' + data.classes[0].className : ''))
          .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 90) + '.pdf';
      } catch (error) {
        console.error('Fee PDF failed:', error);
        return window.showToast?.('Could not make the PDF: ' + error.message, 'danger');
      }
      if (action === 'download') {
        built.doc.save(name);
        dlg.close(true);
        return window.showToast?.('Downloaded ' + name, 'success');
      }
      var url = URL.createObjectURL(built.doc.output('blob'));
      var touch = window.matchMedia('(pointer: coarse)').matches || navigator.pdfViewerEnabled === false;
      if (touch) {
        // Phones cannot print a hidden PDF, so the person opens it and uses the viewer's Print.
        dlg.setTitle('Your PDF is ready');
        dlg.body.replaceChildren(
          el('p', { class: 'fee-dialog-note', text: 'Open it, then choose Print from your browser’s menu.' }),
          el('div', { class: 'modal-actions fee-dialog-actions' }, [
            el('a', { class: 'btn btn-secondary', href: url, download: name, text: 'Download' }),
            el('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener', text: 'Open PDF' })
          ]));
        return;
      }
      var old = $('fee-print-frame');
      if (old) { URL.revokeObjectURL(old.src); old.remove(); }
      var frame = el('iframe', { id: 'fee-print-frame', title: 'Fee list for printing', class: 'fee-print-frame' });
      frame.addEventListener('load', function () {
        try { frame.contentWindow.focus(); frame.contentWindow.print(); }
        catch (e) { built.doc.save(name); window.showToast?.('This browser could not open Print, so the PDF was downloaded.', 'warning', 6000); }
      });
      frame.src = url;
      document.body.append(frame);
      dlg.close(true);
    }

    function show() {
      var parts = summary(), actions;
      if (bank) {
        parts.push(el('h3', { text: 'Add these payment details?' }),
          el('ul', { class: 'fee-bank-summary' }, bank.accounts.map(function (a) {
            return el('li', {}, [el('strong', { text: a.number }), el('span', { text: a.bank }), el('span', { text: a.name })]);
          })));
        if (bank.note) parts.push(el('p', { class: 'fee-dialog-note', text: bank.note }));
        parts.push(el('div', { class: 'fee-bank-links' }, [
          link('Change details', function () { form(); }),
          link('Delete saved details', async function () {
            if (!confirm('Delete the saved bank details?')) return;
            if (await writeBank(null) === 'device') window.showToast?.('Could not delete from the database. Check your internet and try again.', 'warning', 6000);
            else { bank = null; show(); }
          })
        ]));
        actions = [btn('Leave them out', 'btn-secondary', function () { finish(null); }), btn(verb + ' with details', '', function () { finish(bank); })];
      } else {
        parts.push(el('h3', { text: 'Add the school’s bank details?' }),
          el('p', { class: 'fee-dialog-note', text: bankUnknown
            ? 'Saved details could not be loaded just now. You can continue without them, or close this and try again.'
            : 'Parents will see where to pay. You only need to type them once.' }));
        actions = [btn(verb + ' without', 'btn-secondary', function () { finish(null); })];
        if (!bankUnknown) actions.push(btn('Add bank details', '', function () { form(); }));
      }
      parts.push(el('div', { class: 'modal-actions fee-dialog-actions' }, actions));
      dlg.body.replaceChildren.apply(dlg.body, parts);
    }

    function form() {
      var rows = el('div', { class: 'fee-bank-rows' });
      var error = el('p', { class: 'fee-dialog-error', role: 'alert' });
      var draft = (bank ? bank.accounts : [{}]).map(function (a) { return Object.assign({ bank: '', name: '', number: '' }, a); });
      var note = el('input', { type: 'text', id: 'fee-bank-note', maxlength: 100, placeholder: 'For example, use your child’s name as the reference' });
      note.value = bank ? bank.note : '';
      var more = link('Add another account', function () { draft.push({ bank: '', name: '', number: '' }); drawRows(); rows.lastChild.querySelector('input').focus(); });

      function field(account, i, key, label, attrs) {
        var id = 'fee-bank-' + key + '-' + i;
        var input = el('input', Object.assign({ type: 'text', id: id, autocomplete: 'off', 'data-field': key }, attrs));
        input.value = account[key];
        input.addEventListener('input', function () {
          if (key === 'number') input.value = input.value.replace(/\D/g, '').slice(0, 10);
          account[key] = input.value; input.removeAttribute('aria-invalid'); error.textContent = '';
        });
        return el('div', { class: 'form-group' }, [el('label', { for: id, text: label }), input]);
      }
      function drawRows() {
        rows.replaceChildren.apply(rows, draft.map(function (a, i) {
          return el('fieldset', {}, [
            draft.length > 1 ? el('legend', { text: 'Account ' + (i + 1) }) : null,
            field(a, i, 'bank', 'Bank name', { maxlength: 50 }),
            field(a, i, 'number', 'Account number', { inputmode: 'numeric', placeholder: '10 digits' }),
            field(a, i, 'name', 'Account name', { maxlength: 70 }),
            draft.length > 1 ? link('Remove account ' + (i + 1), function () { draft.splice(i, 1); drawRows(); }) : null
          ]);
        }));
        more.hidden = draft.length >= MAX_ACCOUNTS;
      }

      var save = el('button', { type: 'submit', class: 'btn', 'data-bl-skip': 'true', text: 'Save and ' + (action === 'print' ? 'print' : 'download') });
      var node = el('form', { novalidate: true }, [
        rows, more,
        el('div', { class: 'form-group' }, [el('label', { for: 'fee-bank-note' }, ['Note to parents ', el('span', { class: 'optional', text: '(optional)' })]), note]),
        error,
        el('div', { class: 'modal-actions fee-dialog-actions' }, [btn('Back', 'btn-secondary', show), save])
      ]);
      node.addEventListener('submit', async function (e) {
        e.preventDefault();
        for (var i = 0; i < draft.length; i++) {
          var a = draft[i];
          var bad = !a.bank.trim() ? ['bank', 'Enter the bank name.'] : !/^\d{10}$/.test(a.number) ? ['number', 'An account number has 10 digits.'] : !a.name.trim() ? ['name', 'Enter the account name.'] : null;
          if (bad) {
            error.textContent = bad[1];
            var input = $('fee-bank-' + bad[0] + '-' + i);
            input.setAttribute('aria-invalid', 'true'); input.focus();
            return;
          }
        }
        if (new Set(draft.map(function (a) { return a.number + a.bank.trim().toLowerCase(); })).size !== draft.length) {
          error.textContent = 'The same account is entered twice.'; return;
        }
        var value = cleanBank({ accounts: draft.map(function (a) { return { bank: a.bank.trim(), name: a.name.trim(), number: a.number }; }), note: note.value.trim() });
        save.disabled = true; save.textContent = 'Saving…';
        var where = await writeBank(value);
        bank = value;
        if (where === 'device') window.showToast?.('Saved on this device only. The database did not accept it.', 'warning', 7000);
        finish(value);
      });
      drawRows();
      dlg.body.replaceChildren(node);
      rows.querySelector('input').focus();
    }

    show();
  }

  async function start(action, button) {
    var term = $('fee-export-term').value, classId = $('fee-export-class').value;
    var buttons = [$('fee-download-btn'), $('fee-print-btn')];
    buttons.forEach(function (b) { b.disabled = true; });
    button.setAttribute('aria-busy', 'true');
    try {
      if (!window.jspdf) throw new Error('The PDF tool has not loaded. Check your internet and refresh the page.');
      var data = await gather(term, classId);
      if (!data.classes.length) {
        return window.showToast?.(classId ? 'No ' + term + ' fee is set for this class yet.' : 'No class has a ' + term + ' fee yet.', 'warning', 6000);
      }
      var bank = null, unknown = false;
      try { bank = await readBank(); } catch (e) { unknown = true; }
      openFlow(action, term, data, bank, unknown);
    } catch (error) {
      console.error('Fee list failed:', error);
      window.showToast?.(error.message, 'danger', 6000);
    } finally {
      buttons.forEach(function (b) { b.disabled = false; });
      button.removeAttribute('aria-busy');
    }
  }

  /** Called by admin.js once classes and settings are known. */
  function setup(classes, currentTerm) {
    var term = $('fee-export-term'), select = $('fee-export-class');
    if (!term || !select) return;
    if (!term.dataset.chosen && TERMS.indexOf(currentTerm) !== -1) term.value = currentTerm;
    var chosen = select.value;
    select.replaceChildren(new Option('All classes', ''));
    classes.forEach(function (d) { select.add(new Option(d.data().name || d.id, d.id)); });
    select.value = Array.from(select.options).some(function (o) { return o.value === chosen; }) ? chosen : '';
  }

  document.addEventListener('change', function (e) { if (e.target.id === 'fee-export-term') e.target.dataset.chosen = '1'; });
  document.addEventListener('click', function (e) {
    var b = e.target.closest('#fee-print-btn, #fee-download-btn');
    if (b) start(b.id === 'fee-print-btn' ? 'print' : 'download', b);
  });

  window.feePrint = { setup: setup, build: build, loadAssets: loadAssets };
})();
