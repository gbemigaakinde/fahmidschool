/* ==========================================================================
   fee-items.js
   The items on the fee form (Tuition Fee, Books Fee, ...): renaming, adding and
   removing them. One list for the whole school, kept in settings/feeItems:
     { items: [{ key, name, archived }] }
   A key never changes, so renaming an item renames it on every saved fee.
   A removed item that a saved fee still uses is kept (archived) so its name and
   money are never lost.
   ========================================================================== */
(function () {
  'use strict';

  var DEFAULTS = [
    ['tuition', 'Tuition Fee', 'fee-tuition'], ['exam_fee', 'Exam Fee', 'fee-exam'],
    ['uniform', 'Uniform Fee', 'fee-uniform'], ['books', 'Books Fee', 'fee-books'],
    ['pta', 'PTA Fee', 'fee-pta'], ['other', 'Other Fees', 'fee-other']
  ];
  var MAX_ITEMS = 30, MAX_NAME = 60;

  var items = defaults();
  var loaded = false;
  var lastExtra = [];

  function defaults() { return DEFAULTS.map(function (d) { return { key: d[0], name: d[1], archived: false }; }); }
  function inputId(key) {
    var d = DEFAULTS.find(function (x) { return x[0] === key; });
    return d ? d[2] : 'fee-item-' + key;
  }
  function clean(name) { return String(name == null ? '' : name).replace(/\s+/g, ' ').trim(); }
  function same(a, b) { return clean(a).toLocaleLowerCase() === clean(b).toLocaleLowerCase(); }
  function prettify(key) {
    return String(key).replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') node.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) node.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    });
    (children || []).forEach(function (c) { if (c != null) node.append(c); });
    return node;
  }

  /* ---- shared dialog (also used by fee-print.js) ---- */
  function dialog(title, opts) {
    opts = opts || {};
    var opener = document.activeElement;
    var heading = el('h2', { id: 'fee-dialog-title', text: title });
    var body = el('div', { class: 'fee-dialog-body' });
    var closeBtn = el('button', { type: 'button', class: 'modal-close', 'aria-label': 'Close', 'data-bl-skip': 'true', text: '×' });
    var box = el('div', { class: 'modal-content fee-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'fee-dialog-title', tabindex: '-1' },
      [closeBtn, heading, body]);
    var root = el('div', { class: 'modal', style: 'display:block' }, [box]);

    function close(force) {
      if (!force && opts.canClose && !opts.canClose()) return;
      root.remove();
      document.removeEventListener('keydown', trap, true);
      document.body.style.overflow = '';
      if (opener && opener.isConnected) opener.focus();
    }
    function trap(e) {
      if (e.key !== 'Tab') return;
      var f = Array.from(box.querySelectorAll('button, input, textarea, select, a[href]'))
        .filter(function (n) { return !n.disabled && n.offsetParent !== null; });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    closeBtn.addEventListener('click', function () { close(); });
    document.addEventListener('keydown', trap, true);
    document.body.append(root);
    document.body.style.overflow = 'hidden';
    box.focus();
    return { body: body, close: close, setTitle: function (t) { heading.textContent = t; box.focus(); } };
  }

  /* ---- stored list ---- */
  function sanitise(list) {
    var seen = {}, out = [];
    (Array.isArray(list) ? list : []).forEach(function (i) {
      if (!i || !/^[a-z0-9_]{1,40}$/i.test(i.key) || seen[i.key] || !clean(i.name)) return;
      seen[i.key] = true;
      out.push({ key: i.key, name: clean(i.name).slice(0, MAX_NAME), archived: !!i.archived });
    });
    return out.length ? out : defaults();
  }

  var ref = function () { return db.collection('settings').doc('feeItems'); };

  async function load() {
    try {
      var snap = await window.finance._fromServer(ref());
      items = sanitise(snap.exists ? snap.data().items : null);
      loaded = true;
    } catch (error) {
      if (error.code === 'permission-denied') { loaded = true; }
      else { console.warn('Fee items not loaded:', error.message); }
    }
    render(lastExtra);
    return loaded;
  }

  /* ---- form fields ---- */
  /** Draws one amount box per item, plus any removed item named in `extra`. Typed amounts are kept. */
  function render(extra) {
    lastExtra = extra || [];
    var shown = items.filter(function (i) { return !i.archived || lastExtra.indexOf(i.key) !== -1; });
    lastExtra.forEach(function (key) {
      if (!items.some(function (i) { return i.key === key; })) shown.push({ key: key, name: prettify(key), archived: true });
    });
    // admin.js reads the form through this list, so it must always match the boxes on screen.
    FEE_FIELDS.splice.apply(FEE_FIELDS, [0, FEE_FIELDS.length].concat(shown.map(function (i) { return [i.key, inputId(i.key)]; })));

    var host = document.getElementById('fee-item-fields');
    if (!host) return;
    var typed = {};
    host.querySelectorAll('input').forEach(function (n) { typed[n.id] = n.value; });
    host.replaceChildren.apply(host, shown.map(function (i) {
      var id = inputId(i.key);
      var input = el('input', { type: 'number', id: id, min: '0', step: '1', placeholder: '0', inputmode: 'numeric' });
      input.value = typed[id] || '';
      return el('div', { class: 'form-group' }, [
        el('label', { for: id }, [i.name + ' (₦)', i.archived ? el('small', { text: 'Removed from the form. Clear the amount to drop it from this fee.' }) : null]),
        input
      ]);
    }));
    var note = document.getElementById('fee-items-error');
    if (note) note.hidden = loaded;
    if (window.updateFeeFormTotal) window.updateFeeFormTotal();
  }

  /** [{ name, amount }] for a saved fee, in the school's order. */
  function lines(fees) {
    fees = fees || {};
    var order = items.map(function (i) { return i.key; });
    return Object.keys(fees)
      .filter(function (k) { return Number(fees[k]) > 0; })
      .sort(function (a, b) {
        var x = order.indexOf(a), y = order.indexOf(b);
        return (x < 0 ? 999 : x) - (y < 0 ? 999 : y) || a.localeCompare(b);
      })
      .map(function (k) {
        var item = items.find(function (i) { return i.key === k; });
        return { name: item ? item.name : prettify(k), amount: Math.round(Number(fees[k])) };
      });
  }

  /* ---- manager dialog ---- */
  async function manage(addNew) {
    if (!await load()) return window.showToast?.('Could not load the fee items. Check your internet and try again.', 'danger');

    var draft = items.map(function (i) { return Object.assign({}, i); });
    var before = JSON.stringify(draft);
    var dirty = function () { return JSON.stringify(draft) !== before; };
    var dlg = dialog('Fee items', { canClose: function () { return !dirty() || confirm('Discard your changes to the fee items?'); } });

    var list = el('ol', { class: 'fee-item-list' });
    var removed = el('div', { class: 'fee-item-removed' });
    var error = el('p', { class: 'fee-dialog-error', role: 'alert' });
    var count = el('span', { class: 'fee-item-count' });
    var addBtn = el('button', { type: 'button', class: 'btn btn-small btn-secondary', 'data-bl-skip': 'true', text: 'Add item', onclick: function () { add(); } });
    var saveBtn = el('button', { type: 'button', class: 'btn', 'data-bl-skip': 'true', text: 'Save items', onclick: save });

    // The name box grows with the name, so a long one can be read in full.
    function grow(box) { box.style.height = 'auto'; box.style.height = (box.scrollHeight + 2) + 'px'; }

    function draw(focusKey) {
      var active = draft.filter(function (i) { return !i.archived; });
      list.replaceChildren.apply(list, active.map(function (item, n) {
        var input = el('textarea', { rows: 1, maxlength: MAX_NAME, autocomplete: 'off', 'aria-label': 'Name of item ' + (n + 1), placeholder: 'For example, Transport Fee' });
        input.value = item.name;
        input.addEventListener('input', function () { input.value = input.value.replace(/[\r\n]+/g, ' '); grow(input); item.name = input.value; input.removeAttribute('aria-invalid'); error.textContent = ''; });
        input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); add(); } });
        var row = el('li', { 'data-key': item.key }, [input, el('button', {
          type: 'button', class: 'fee-text-btn', 'data-bl-skip': 'true', text: 'Remove', 'aria-label': 'Remove ' + (item.name || 'this item'),
          disabled: active.length === 1,
          onclick: function () {
            if (item.isNew) draft.splice(draft.indexOf(item), 1); else item.archived = true;
            error.textContent = ''; draw();
          }
        })]);
        if (item.key === focusKey) setTimeout(function () { input.focus(); input.scrollIntoView({ block: 'nearest' }); }, 0);
        return row;
      }));
      list.querySelectorAll('textarea').forEach(grow);
      var gone = draft.filter(function (i) { return i.archived; });
      removed.hidden = !gone.length;
      removed.replaceChildren.apply(removed, [el('h3', { text: 'Removed items' })].concat(gone.map(function (item) {
        return el('div', {}, [el('span', { text: item.name }), el('button', {
          type: 'button', class: 'fee-text-btn', 'data-bl-skip': 'true', text: 'Restore', 'aria-label': 'Restore ' + item.name,
          onclick: function () {
            if (active.length >= MAX_ITEMS) { error.textContent = 'The form can hold up to ' + MAX_ITEMS + ' items.'; return; }
            item.archived = false; draw(item.key);
          }
        })]);
      })));
      addBtn.disabled = active.length >= MAX_ITEMS;
      count.textContent = active.length + ' of ' + MAX_ITEMS;
    }

    function add() {
      if (draft.filter(function (i) { return !i.archived; }).length >= MAX_ITEMS) return;
      var blank = draft.find(function (i) { return !i.archived && !clean(i.name); });
      if (blank) return draw(blank.key);
      var key = 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      draft.push({ key: key, name: '', archived: false, isNew: true });
      draw(key);
    }

    function fail(message, key) {
      error.textContent = message;
      var input = key && list.querySelector('li[data-key="' + key + '"] textarea');
      if (input) { input.setAttribute('aria-invalid', 'true'); input.focus(); }
    }

    async function save() {
      var next = draft.filter(function (i) { return !(i.isNew && !clean(i.name)); });
      var active = next.filter(function (i) { return !i.archived; });
      for (var n = 0; n < active.length; n++) {
        var item = active[n];
        if (!clean(item.name)) return fail('Every item needs a name. Type one, or remove the item.', item.key);
        if (active.slice(0, n).some(function (o) { return same(o.name, item.name); })) return fail('Two items are called “' + clean(item.name) + '”. Give each its own name.', item.key);
        var old = next.find(function (o) { return o.archived && same(o.name, item.name); });
        if (old) return fail('“' + clean(item.name) + '” is under Removed items. Restore it there instead.', item.key);
      }
      if (!active.length) return fail('Keep at least one item on the form.');

      saveBtn.disabled = true; saveBtn.textContent = 'Saving…';
      try {
        // Removed items that no saved fee uses can be dropped for good.
        var fees = await window.finance._fromServer(db.collection('fee_structures'));
        var used = {};
        fees.docs.forEach(function (d) {
          var data = d.data();
          [data].concat(Object.values(data.terms || {}), (data.feeHistory || []).flatMap(function (h) { return Object.values(h.terms || {}); }))
            .forEach(function (e) { Object.keys((e && e.fees) || {}).forEach(function (k) { if (Number(e.fees[k]) > 0) used[k] = true; }); });
        });
        var stored = next
          .filter(function (i) { return !i.archived || used[i.key]; })
          .map(function (i) { return { key: i.key, name: clean(i.name), archived: !!i.archived }; });
        await db.runTransaction(async function (tx) {
          var snap = await tx.get(ref());
          if (JSON.stringify(sanitise(snap.exists ? snap.data().items : null)) !== JSON.stringify(items)) {
            throw new Error('Someone else changed the items just now. Close this and open it again.');
          }
          tx.set(ref(), { items: stored, updatedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedBy: auth.currentUser.uid });
        });
        items = stored;
        dlg.close(true);
        render(lastExtra.filter(function (k) { return items.some(function (i) { return i.key === k; }); }));
        window.showToast?.('Fee items saved.', 'success');
        window.loadFeeStructures?.();
      } catch (e) {
        console.error('Saving fee items failed:', e);
        fail(e.code === 'permission-denied' ? 'The database did not allow this change. Check the rules for settings/feeItems.' : 'Could not save: ' + e.message);
        saveBtn.disabled = false; saveBtn.textContent = 'Save items';
      }
    }

    dlg.body.append(
      el('p', { class: 'fee-dialog-note', text: 'These names apply to every class and term. Renaming an item also renames it on fees already saved.' }),
      list, el('div', { class: 'fee-item-add' }, [addBtn, count]), removed, error,
      el('div', { class: 'modal-actions fee-dialog-actions' }, [
        el('button', { type: 'button', class: 'btn btn-secondary', 'data-bl-skip': 'true', text: 'Cancel', onclick: function () { dlg.close(); } }),
        saveBtn
      ]));
    draw();
    if (addNew) add();
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-fee-items]');
    if (t) manage(t.dataset.feeItems === 'add');
    if (e.target.closest('#fee-items-retry')) load();
    var more = e.target.closest('.fee-show-all');
    if (more) {
      var card = more.closest('.fee-structure-card');
      var open = card.classList.toggle('is-expanded');
      more.setAttribute('aria-expanded', open);
      more.textContent = open ? 'Show fewer items' : more.dataset.label;
    }
  });

  window.feeItems = { load: load, render: render, lines: lines, ready: function () { return loaded; }, dialog: dialog, el: el };
  render([]);
})();
