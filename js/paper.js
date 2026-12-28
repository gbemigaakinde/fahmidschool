/* A sheet hanging from its top edge. The real element stays for screen readers and printing;
   on screen it is redrawn as thin strips, joined end to end, that bend in 3D. */
window.FahmidPaper = function (stage, sheet) {
  const N = 36, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rig = document.createElement('div'); rig.className = 'rig'; rig.setAttribute('aria-hidden', 'true');
  stage.appendChild(rig);
  let strips = [], h = 0, raf = 0, wind = still ? 0 : 1, gust = wind, drag = null;
  let x = 0, vx = 0, lift = 0, vl = 0, grip = 1, last = 0, t = 0;

  function build() {
    const H = sheet.offsetHeight; if (!H) return;
    h = H / N; rig.textContent = ''; rig.style.height = H + 'px';
    strips = Array.from({ length: N }, (_, i) => {
      const s = document.createElement('div'), c = sheet.cloneNode(true), shade = document.createElement('i');
      s.className = 'strip'; s.style.top = i * h + 'px'; s.style.height = h + 1.6 + 'px';
      c.removeAttribute('id'); c.querySelectorAll('[id]').forEach(e => { e.dataset.id = e.id; e.removeAttribute('id'); });
      c.style.top = -i * h + 'px';
      s.append(c, shade); rig.appendChild(s);
      return { s, shade };
    });
    stage.classList.add('is-live'); paint();
  }

  /* Bend angle (radians) at depth u, where 0 is the clipped top and 1 the free end. */
  function angle(u) {
    const breeze = gust * u * (.23 * Math.sin(u * 7.5 - t * 3.1) + .09 * Math.sin(u * 13 - t * 5.3));
    return breeze + lift * Math.sin(u * Math.PI * .9);
  }
  function paint() {
    let y = 0, z = 0;
    const light = a => { const v = Math.sin(a); return v > 0 ? `rgba(255,255,255,${v * .5})` : `rgba(48,40,24,${-v * .55})`; };
    strips.forEach(({ s, shade }, i) => {
      const u = (i + .5) / N, a = angle(u);
      /* sideways pull is strongest at the held point and fades towards the clip */
      const bend = k => x * Math.pow(Math.min(k / grip, 1), 1.7) + x * .25 * Math.max(0, k - grip)
        + gust * 5 * k * k * Math.sin(t * 1.7 - k * 3);
      const x0 = bend(i / N), skew = Math.atan((bend((i + 1) / N) - x0) / h);
      s.style.transform = `translate3d(${x0}px,${y - i * h}px,${z}px) rotateX(${a}rad) skewX(${skew}rad)`;
      shade.style.background = `linear-gradient(${light(angle(i / N))},${light(angle((i + 1) / N))})`;
      y += h * Math.cos(a); z += h * Math.sin(a);
    });
    stage.style.setProperty('--sway', x + 'px');
  }
  function tick(now) {
    const dt = Math.min(.032, (now - last) / 1000 || .016); last = now; t += dt;
    gust += (wind - gust) * dt * 3;
    if (!drag) { vx += (-70 * x - 4.2 * vx) * dt; x += vx * dt; vl += (-90 * lift - 6 * vl) * dt; lift += vl * dt; }
    paint();
    const moving = drag || wind || gust > .01 || Math.abs(x) + Math.abs(vx) > .3 || Math.abs(lift) + Math.abs(vl) > .004;
    raf = moving ? requestAnimationFrame(tick) : 0;
  }
  const run = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } };

  rig.addEventListener('pointerdown', e => {
    const r = stage.getBoundingClientRect();
    grip = Math.max(.2, Math.min(1, (e.clientY - r.top) / (h * N)));
    drag = { px: e.clientX - x, py: e.clientY, time: e.timeStamp };
    rig.setPointerCapture(e.pointerId); run();
  });
  rig.addEventListener('pointermove', e => {
    if (!drag) return;
    const limit = Math.max(18, Math.min(stage.clientWidth * .35, (document.documentElement.clientWidth - stage.clientWidth) / 2 - 6)), nx = Math.max(-limit, Math.min(limit, e.clientX - drag.px));
    vx = (nx - x) / Math.max(.008, (e.timeStamp - drag.time) / 1000); drag.time = e.timeStamp; x = nx;
    lift = Math.max(-.5, Math.min(.5, (drag.py - e.clientY) / 320));
  });
  const drop = () => { drag = null; vx = Math.max(-900, Math.min(900, vx)); vl = 0; run(); };
  rig.addEventListener('pointerup', drop); rig.addEventListener('pointercancel', drop);

  let width = stage.clientWidth;
  addEventListener('resize', () => { if (stage.clientWidth !== width) { width = stage.clientWidth; build(); } });
  document.fonts.ready.then(() => { build(); run(); });
  return { breeze(on) { wind = on ? 1 : 0; run(); }, on: () => wind > 0 };
};
