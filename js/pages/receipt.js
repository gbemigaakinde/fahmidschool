    var receiptNo = new URLSearchParams(window.location.search).get('receipt');
    var byId = function(id) { return document.getElementById(id); };
    var setText = function(id, value) { byId(id).textContent = value; };

    /* Paper size: A5 unless this device last chose another */
    var PAPERS = { a4: { width: 210, height: 297, margin: 10 }, a5: { width: 148, height: 210, margin: 8 },
                   a6: { width: 105, height: 148, margin: 4 }, roll: { width: 80, height: 0, margin: 4 } };
    var PX_PER_MM = 96 / 25.4;

    function preparePage() {
      var paper = PAPERS[document.body.dataset.paper], height = byId('receipt').offsetHeight || 700;
      height += byId('void-notice').offsetHeight;   // a cancelled receipt prints its warning on the same page
      var wide = (paper.width - 2 * paper.margin) * PX_PER_MM, size = paper.width + 'mm ' + paper.height + 'mm';
      var fit = Math.min(wide / 340, paper.height ? (paper.height - 2 * paper.margin - 2) * PX_PER_MM / height : 9);
      if (!paper.height) size = '80mm ' + Math.ceil(height * fit / PX_PER_MM + 2 * paper.margin + 3) + 'mm';
      document.querySelector('main').style.setProperty('--fit', fit);
      byId('page-rule').textContent = '@page { size: ' + size + '; margin: ' + paper.margin + 'mm; }';
    }

    /* Code 39: nine bars and gaps per character, three of them wide. Scanners read it. */
    function drawBarcode(value) {
      var keys = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-*';
      var bits = ('000110100 100100001 001100001 101100000 000110001 100110000 001110000 000100101 100100100 001100100 ' +
        '100001001 001001001 101001000 000011001 100011000 001011000 000001101 100001100 001001100 000011100 ' +
        '100000011 001000011 101000010 000010011 100010010 001010010 000000111 100000110 001000110 000010110 ' +
        '110000001 011000001 111000000 010010001 110010000 011010000 010000101 010010100').split(' ');
      var x = 10, bars = '';
      ('*' + String(value).toUpperCase().replace(/[^0-9A-Z-]/g, '') + '*').split('').forEach(function (ch) {
        bits[keys.indexOf(ch)].split('').forEach(function (wide, i) {
          var w = wide === '1' ? 3 : 1;
          if (i % 2 === 0) bars += '<rect x="' + x + '" width="' + w + '" height="10"/>';
          x += w;
        });
        x += 1;
      });
      byId('barcode').setAttribute('viewBox', '0 0 ' + (x + 9) + ' 10');
      byId('barcode').innerHTML = bars;
    }

    var paperFx;
    /* "Hold still" lays the receipt flat at full size; "Let it move" brings the paper back to life. */
    function labelMotion() {
      byId('breeze-btn').querySelector('span').textContent = paperFx.on() ? 'Hold still' : 'Let it move';
      byId('breeze-btn').classList.toggle('is-still', !paperFx.on());
      byId('tilt-btn').hidden = !(paperFx.on() && paperFx.needsMotionPermission() && !tiltAllowed);
    }
    var tiltAllowed = false;
    window.addEventListener('paper-motion', function () { if (paperFx) labelMotion(); });
    byId('breeze-btn').addEventListener('click', function () {
      paperFx.move(!paperFx.on());
      labelMotion();
    });
    /* iPhones only share motion readings after the person asks for it. */
    byId('tilt-btn').addEventListener('click', function () {
      var button = this;
      paperFx.askMotion().then(function (ok) {
        tiltAllowed = ok;
        if (ok) labelMotion();
        else button.querySelector('span').textContent = 'Tilt is blocked';
      });
    });

    function choosePaper(key) {
      if (!PAPERS[key]) key = 'a5';
      document.body.dataset.paper = byId('paper-size').value = key;
      try { localStorage.setItem('receiptPaper', key); } catch (e) {}
      preparePage();
    }

    byId('paper-size').addEventListener('change', function() { choosePaper(this.value); });
    window.addEventListener('beforeprint', preparePage);
    var savedPaper = null;
    try { savedPaper = localStorage.getItem('receiptPaper'); } catch (e) {}
    choosePaper(savedPaper);

    byId('print-btn').addEventListener('click', function() { window.print(); });
    byId('close-btn').addEventListener('click', function() {
      // A receipt opened from the portal is its own tab; otherwise go back a page.
      if (window.opener || history.length < 2) window.close(); else history.back();
    });

    function showNotice(message) {
      setText('notice', message);
      byId('notice').hidden = false;
      byId('holder').hidden = true;
    }

    function money(n) {
      return '\u20A6' + Number(n || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    /* 45500 -> "Forty-five thousand, five hundred naira only" */
    function amountInWords(amount) {
      var ones = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
                  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
      var tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
      function below1000(n) {
        var h = Math.floor(n / 100), r = n % 100, out = h ? ones[h] + ' hundred' : '';
        if (r) out += (h ? ' and ' : '') + (r < 20 ? ones[r] : tens[Math.floor(r / 10)] + (r % 10 ? '-' + ones[r % 10] : ''));
        return out;
      }
      function words(n) {
        if (!n) return 'zero';
        var parts = [];
        [[1e9, ' billion'], [1e6, ' million'], [1e3, ' thousand'], [1, '']].forEach(function(u) {
          var q = Math.floor(n / u[0]);
          if (q) parts.push(below1000(q) + u[1]);
          n %= u[0];
        });
        return parts.join(', ');
      }
      var total = Math.round(Number(amount || 0) * 100);
      var naira = Math.floor(total / 100), kobo = total % 100;
      var text = words(naira) + ' naira' + (kobo ? ', ' + words(kobo) + ' kobo' : '') + ' only';
      return text.charAt(0).toUpperCase() + text.slice(1);
    }

    function has(v) { return v !== undefined && v !== null; }

    var METHODS = { cash: 'Cash', bank: 'Bank Transfer', pos: 'POS / Card', online: 'Online Payment', cheque: 'Cheque' };

    /* cancelled = null for a good receipt, or { at } when the school has cancelled it. */
    function renderReceipt(data, cancelled) {
      var paidOn = data.paymentDate ? data.paymentDate.toDate() : null;
      // Everything printed comes from the receipt as issued, never from today's date or today's records.
      var day = paidOn ? paidOn.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' }) : '-';
      var time = paidOn ? paidOn.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos' }) : '';
      var amount = Number(data.amountPaid) || 0;

      var balance = 0;
      if (has(data.balanceAfter)) balance = Number(data.balanceAfter);
      else if (has(data.totalDue) && has(data.totalPaidAfter)) balance = data.totalDue - data.totalPaidAfter;
      else if (has(data.balanceBefore)) balance = data.balanceBefore - amount;
      balance = Math.max(0, balance);

      setText('receipt-no', data.receiptNo || receiptNo);
      setText('receipt-date', day + (time ? ', ' + time : ''));
      setText('student-name', data.pupilName || '-');
      setText('student-class', data.className || '');
      setText('amount-words', amountInWords(amount));
      setText('receipt-term', data.term || '-');
      setText('receipt-session', data.session || '-');
      setText('payment-method', METHODS[data.paymentMethod] || data.paymentMethod || 'Cash');
      setText('amount-paid-display', money(amount));
      setText('this-payment', money(amount));
      setText('balance-remaining', money(balance));

      // Older receipts may not carry every figure; rows without one stay hidden.
      byId('row-before').hidden = !has(data.balanceBefore);
      setText('balance-before', money(data.balanceBefore));
      if (Number(data.arrearsPayment) > 0) {
        byId('row-arrears').hidden = byId('row-term').hidden = false;
        setText('to-arrears', money(data.arrearsPayment));
        setText('to-term', money(data.currentTermPayment));
      }

      if (data.notes) {
        setText('payment-notes', data.notes);
        byId('notes-row').hidden = false;
      }

      // A cancelled receipt must never carry a "paid" stamp, even in a screenshot of this part alone.
      var shortDay = function (when) {
        return when && when.toDate ? when.toDate().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }) : '';
      };
      byId('stamp').classList.toggle('stamp--part', !cancelled && balance > 0);
      byId('stamp').classList.toggle('stamp--void', !!cancelled);
      setText('stamp-title', cancelled ? 'Cancelled' : balance > 0 ? 'Part payment' : 'Paid in full');
      setText('stamp-date', cancelled ? (cancelled.at ? 'on ' + shortDay(cancelled.at) : 'Not valid') : shortDay(data.paymentDate));
      byId('void-notice').hidden = !cancelled;
      setText('generated-date', day);

      document.title = 'Receipt ' + (data.receiptNo || receiptNo);
      byId('notice').hidden = true;
      byId('holder').hidden = false;
      drawBarcode(data.receiptNo || receiptNo);
      byId('stage').classList.add('is-ready');
      if (!paperFx) paperFx = FahmidPaper(byId('stage'), byId('receipt'));
      labelMotion();
      byId('breeze-btn').disabled = false;
      byId('breeze-btn').hidden = !paperFx.available();
      byId('print-btn').disabled = false;
    }

    function loadReceiptData() {
      new Promise(function(resolve, reject) {
        var maxWait = 10000;
        var startTime = Date.now();
        var checkReady = setInterval(function() {
          if (typeof db !== 'undefined' && typeof auth !== 'undefined') {
            if (auth.currentUser) { clearInterval(checkReady); resolve(); return; }
            auth.onAuthStateChanged(function(user) {
              if (user) { clearInterval(checkReady); resolve(); }
              else if (Date.now() - startTime > maxWait) {
                clearInterval(checkReady);
                resolve();
              }
            });
          } else if (Date.now() - startTime > maxWait) {
            clearInterval(checkReady);
            reject(new Error('Firebase initialization timeout'));
          }
        }, 100);
      }).then(function() {
        return db.collection('payment_transactions').doc(receiptNo).get();
      }).then(function(doc) {
        if (!doc.exists) {
          showNotice('Receipt not found, or you do not have permission to view it.');
          return;
        }
        var data = doc.data();
        // A cancellation is noted on the term record. The receipt itself is shown exactly as issued.
        return finance._read('payments', finance.paymentDocId(data.pupilId, data.session, data.term)).then(function(record) {
          var noted = record && record.cancelledReceipts && record.cancelledReceipts[data.receiptNo || receiptNo];
          // Receipts cancelled long ago carry the mark on the receipt itself.
          renderReceipt(data, noted || (data.reversed ? { at: data.reversedAt } : null));
          document.fonts.ready.then(preparePage);
        });
      }).catch(function(error) {
        console.error('Receipt error:', error);
        var message = 'The receipt could not be loaded.';
        if (error.code === 'permission-denied') message += ' You do not have permission to view it.';
        else if (error.code === 'unavailable') message += ' Check your internet connection and try again.';
        else message += ' Please refresh the page.';
        showNotice(message);
      });
    }

    if (receiptNo) loadReceiptData();
    else showNotice('No receipt number was given. Open the receipt from your payment history.');
