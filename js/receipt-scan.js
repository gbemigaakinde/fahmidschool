/**
 * Reads the Code 39 barcode on a school receipt with the device camera.
 * Pictures never leave the device. Only the receipt number is handed back, and it is
 * NOT proof of anything: the caller must still ask the school server about it.
 */
(function () {
  'use strict';

  const LIBRARY = 'vendor/zxing-0.21.3/zxing.min.js';   // loaded on first use only
  const RECEIPT = /^RCT\d{12,}[A-Z0-9]{0,30}$/;
  let libraryLoad = null;
  let session = null;                                    // the camera window now open

  function loadLibrary() {
    if (window.ZXing) return Promise.resolve();
    libraryLoad = libraryLoad || new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = LIBRARY;
      script.onload = resolve;
      script.onerror = () => { libraryLoad = null; script.remove(); reject(new Error('library')); };
      document.head.appendChild(script);
    });
    return libraryLoad;
  }

  function problem(error) {
    if (!navigator.mediaDevices?.getUserMedia) return 'This browser cannot use the camera. Type the receipt number instead.';
    return {
      NotAllowedError: 'Camera access is blocked. Allow the camera for this site in your browser settings, then try again.',
      NotFoundError: 'No camera was found on this device. Type the receipt number instead.',
      NotReadableError: 'The camera is being used by another app. Close that app and try again.'
    }[error?.name] || 'The scanner could not start. Check your connection, or type the receipt number.';
  }

  function close() {
    const s = session;
    if (!s) return;
    session = null;
    clearTimeout(s.timer);
    s.stream?.getTracks().forEach(track => track.stop());  // turns the camera light off
    if (s.dialog.open) s.dialog.close();
    s.dialog.remove();
  }

  async function open(onCode) {
    close();
    const dialog = document.createElement('dialog');
    dialog.className = 'rs';
    dialog.setAttribute('aria-labelledby', 'rs-title');
    dialog.innerHTML = `
      <div class="rs-head">
        <h2 id="rs-title">Scan receipt barcode</h2>
        <button type="button" class="rs-close" aria-label="Close the scanner"><i data-lucide="x" aria-hidden="true"></i></button>
      </div>
      <div class="rs-view"><video muted playsinline></video><div class="rs-aim" aria-hidden="true"></div></div>
      <div class="rs-foot">
        <p role="status">Starting the camera…</p>
        <button type="button" class="rs-light" aria-pressed="false" hidden>Light</button>
      </div>`;
    document.body.appendChild(dialog);
    window.lucide?.createIcons();

    const s = session = { dialog, stream: null, timer: 0, last: '' };
    const video = dialog.querySelector('video');
    const status = dialog.querySelector('[role="status"]');
    const say = text => { if (status.textContent !== text) status.textContent = text; };
    dialog.querySelector('.rs-close').addEventListener('click', close);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });   // Esc, Android back
    dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
    dialog.showModal();

    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
      await loadLibrary();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
      });
      if (session !== s) { stream.getTracks().forEach(t => t.stop()); return; }  // closed while asking
      s.stream = stream;
      video.srcObject = stream;
      await video.play();
    } catch (error) {
      if (session !== s) return;
      console.warn('Scanner could not start:', error);
      s.stream?.getTracks().forEach(t => t.stop());
      dialog.classList.add('has-error');
      say(problem(error));
      return;
    }
    say('Hold the barcode inside the frame.');

    const track = s.stream.getVideoTracks()[0];
    const light = dialog.querySelector('.rs-light');
    if (track.getCapabilities?.().torch) {
      light.hidden = false;
      light.addEventListener('click', () => {
        const on = light.getAttribute('aria-pressed') !== 'true';
        track.applyConstraints({ advanced: [{ torch: on }] })
          .then(() => light.setAttribute('aria-pressed', on), () => { light.hidden = true; });
      });
    }

    const Z = window.ZXing;
    const reader = new Z.Code39Reader();
    const hints = new Map([[Z.DecodeHintType.TRY_HARDER, true]]);
    const canvas = document.createElement('canvas');
    const pen = canvas.getContext('2d', { willReadFrequently: true });

    (function look() {
      if (session !== s) return;
      const w = video.videoWidth, h = video.videoHeight;
      if (w && h) {
        // Read the middle band of the picture, at the camera's own sharpness.
        canvas.width = w;
        canvas.height = Math.round(h * 0.4);
        pen.drawImage(video, 0, (h - canvas.height) / 2, w, canvas.height, 0, 0, w, canvas.height);
        let text = '';
        try {
          text = reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(
            new Z.HTMLCanvasElementLuminanceSource(canvas))), hints).getText().toUpperCase();
        } catch (e) { /* no barcode in this frame */ }
        if (text && !RECEIPT.test(text)) say('That barcode is not from a school receipt.');
        // Code 39 has no check digit, so the same number must be read twice running.
        else if (text && text === s.last) {
          close();
          navigator.vibrate?.(60);
          onCode(text);
          return;
        }
        if (text) s.last = text;
      }
      s.timer = setTimeout(look, 120);
    })();
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) close(); });
  window.addEventListener('pagehide', close);

  window.ReceiptScanner = { open, close };
})();
