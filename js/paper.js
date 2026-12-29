/* The receipt as a real sheet of paper, held at its top edge.
   The HTML receipt stays in the page for screen readers and printing. On screen it is
   painted once onto a texture and stretched over a mesh that is simulated as paper:
   it follows each finger, folds, swings, and reacts to the phone tilting or shaking. */
window.FahmidPaper = function (stage, sheet, opts) {
  'use strict';
  /* Optional settings, used by the admin dashboard. The receipt passes none.
     tear: false     straight bottom edge
     fit: false      never shrink the sheet to fit the screen
     bounds          element the drawing area must stay inside (default: the whole window)
     fills: true     also paint the background colour of elements on the sheet
     underlay(g,w,h) draws on the blank paper before the print (ruled lines)
     shadow: false   leave the shadow to CSS */
  opts = opts || {};
  let asleep = false;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canvas = document.createElement('canvas');
  canvas.className = 'paper3d'; canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
  let live = !!gl && !reduced, wind = reduced ? 0 : 1;

  const STEP = 1 / 120, GRAVITY = 1500, EYE = 1100, TOOTH = 7;
  let W = 0, H = 0, S = 1, cols = 0, rows = 0, n = 0;
  let pos, prev, rest, nor, links = [], index, vw = 0, vh = 0, ox = 0, oy = 0;
  let raf = 0, last = 0, acc = 0, t = 0, calm = 0, recover = 0, prog, buf = {}, tex, loc = {}, building = 0;
  const grabs = new Map();
  const tilt = { x: 0, y: 1, z: 0, base: null };
  const jolt = { x: 0, y: 0, z: 0 };
  let hover = null;

  /* ── painting the HTML receipt onto a canvas ── */
  function paintTexture(k) {
    const c = document.createElement('canvas');
    c.width = Math.ceil(W * k); c.height = Math.ceil(H * k);
    const g = c.getContext('2d');
    g.scale(k, k);
    g.fillStyle = getComputedStyle(sheet).backgroundColor; g.fillRect(0, 0, W, H);
    if (opts.underlay) opts.underlay(g, W, H);
    const origin = sheet.getBoundingClientRect();
    const box = r => ({ x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height });

    function edge(x1, y1, x2, y2, width, style, colour) {
      g.strokeStyle = colour; g.lineWidth = width;
      g.setLineDash(style === 'dashed' ? [4, 3] : []);
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.setLineDash([]);
    }
    function borders(cs, b) {
      const radius = parseFloat(cs.borderTopLeftRadius), all = parseFloat(cs.borderTopWidth);
      if (radius && all && cs.borderTopStyle !== 'none') {       // rounded box, such as the stamp
        g.strokeStyle = cs.borderTopColor;
        const ring = (inset, w) => {
          const x = b.x + inset, y = b.y + inset, wd = b.w - 2 * inset, ht = b.h - 2 * inset, r = Math.max(0, radius - inset);
          g.lineWidth = w; g.beginPath(); g.moveTo(x + r, y);
          g.arcTo(x + wd, y, x + wd, y + ht, r); g.arcTo(x + wd, y + ht, x, y + ht, r);
          g.arcTo(x, y + ht, x, y, r); g.arcTo(x, y, x + wd, y, r); g.closePath(); g.stroke();
        };
        if (cs.borderTopStyle === 'double') { ring(all / 6, all / 3); ring(all * 5 / 6, all / 3); }
        else ring(all / 2, all);
        return;
      }
      [['Top', b.x, b.y, b.x + b.w, b.y, 0, 1], ['Bottom', b.x, b.y + b.h, b.x + b.w, b.y + b.h, 0, -1],
       ['Left', b.x, b.y, b.x, b.y + b.h, 1, 0], ['Right', b.x + b.w, b.y, b.x + b.w, b.y + b.h, -1, 0]]
      .forEach(([side, x1, y1, x2, y2, dx, dy]) => {
        const width = parseFloat(cs['border' + side + 'Width']), style = cs['border' + side + 'Style'];
        if (!width || style === 'none') return;
        const colour = cs['border' + side + 'Color'];
        const line = (inset, w) => edge(x1 + dx * inset, y1 + dy * inset, x2 + dx * inset, y2 + dy * inset, w, style, colour);
        if (style === 'double') { line(width / 6, width / 3); line(width * 5 / 6, width / 3); }
        else line(width / 2, width);
      });
    }
    function text(node, cs) {
      const value = node.nodeValue, range = document.createRange();
      g.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      g.fillStyle = cs.color; g.textBaseline = 'alphabetic';
      for (let i = 0; i < value.length;) {
        const ch = String.fromCodePoint(value.codePointAt(i));
        range.setStart(node, i); range.setEnd(node, i + ch.length); i += ch.length;
        if (!ch.trim()) continue;
        const r = range.getClientRects()[0]; if (!r) continue;
        const out = cs.textTransform === 'uppercase' ? ch.toUpperCase() : ch;
        const m = g.measureText(out);
        const up = m.fontBoundingBoxAscent || parseFloat(cs.fontSize) * .8;
        const down = m.fontBoundingBoxDescent || parseFloat(cs.fontSize) * .2;
        g.fillText(out, r.left - origin.left, r.top - origin.top + (r.height + up - down) / 2);
      }
    }
    function walk(el) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      const turned = cs.transform !== 'none' && el !== sheet;
      let angle = 0, saved = '';
      if (turned) {                       // measure upright, then draw rotated (the stamp)
        const m = new DOMMatrixReadOnly(cs.transform); angle = Math.atan2(m.b, m.a);
        saved = el.style.transform; el.style.transform = 'none';
      }
      const b = box(el.getBoundingClientRect());
      g.save();
      if (turned) {
        g.translate(b.x + b.w / 2, b.y + b.h / 2); g.rotate(angle); g.translate(-b.x - b.w / 2, -b.y - b.h / 2);
      }
      if (el.tagName === 'IMG') { if (el.naturalWidth) g.drawImage(el, b.x, b.y, b.w, b.h); }
      else if (el.tagName.toLowerCase() === 'svg') {
        const vbw = el.viewBox.baseVal.width;
        g.fillStyle = cs.color;
        el.querySelectorAll('rect').forEach(r => g.fillRect(b.x + r.x.baseVal.value / vbw * b.w, b.y, r.width.baseVal.value / vbw * b.w, b.h));
      } else {
        if (opts.fills && el !== sheet && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') {
          g.fillStyle = cs.backgroundColor; g.fillRect(b.x, b.y, b.w, b.h);
        }
        if (el !== sheet) borders(cs, b);
        el.childNodes.forEach(node => {
          if (node.nodeType === 1) walk(node);
          else if (node.nodeType === 3 && node.nodeValue.trim()) text(node, cs);
        });
      }
      g.restore();
      if (turned) el.style.transform = saved;
    }
    const scaled = sheet.style.transform; sheet.style.transform = 'none';
    const o = sheet.getBoundingClientRect(); origin.x = o.x; origin.y = o.y;
    walk(sheet);
    sheet.style.transform = scaled;
    if (opts.tear === false) return c;
    /* torn bottom edge */
    g.globalCompositeOperation = 'destination-out';
    const count = Math.round(W / 14), tw = W / count;
    for (let i = 0; i <= count; i++) {
      g.beginPath(); g.moveTo(i * tw - tw / 2, H + 1); g.lineTo(i * tw, H - TOOTH); g.lineTo(i * tw + tw / 2, H + 1); g.fill();
    }
    return c;
  }

  /* ── mesh ── */
  function makeMesh() {
    cols = 17; rows = Math.max(12, Math.min(48, Math.round(H * S / (W * S / (cols - 1))) + 1));
    n = cols * rows;
    pos = new Float32Array(n * 3); prev = new Float32Array(n * 3); rest = new Float32Array(n * 3); nor = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2), ids = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c, u = c / (cols - 1), v = r / (rows - 1);
      rest.set([u * W * S, v * H * S, 0], i * 3); uv.set([u, v], i * 2);
      if (r < rows - 1 && c < cols - 1) ids.push(i, i + 1, i + cols, i + 1, i + cols + 1, i + cols);
    }
    pos.set(rest); prev.set(rest); index = ids.length;
    links = [];
    const link = (a, b, k) => {
      const d = Math.hypot(rest[b * 3] - rest[a * 3], rest[b * 3 + 1] - rest[a * 3 + 1]);
      links.push(a * 3, b * 3, d, k);
    };
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (c < cols - 1) link(i, i + 1, 1);
      if (r < rows - 1) link(i, i + cols, 1);
      if (c < cols - 1 && r < rows - 1) { link(i, i + cols + 1, .7); link(i + 1, i + cols, .7); }
      if (c < cols - 2) link(i, i + 2, .22);       // bending: stiff enough to curve, soft enough to fold
      if (r < rows - 2) link(i, i + 2 * cols, .22);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.uv); gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.ids); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ids), gl.STATIC_DRAW);
  }

  function setupGL() {
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, `
      attribute vec3 p, q; attribute vec2 uv; uniform vec2 view, origin, centre, offset; uniform mediump float shadow;
      varying vec2 v; varying vec3 nv;
      void main() {
        vec3 a = p;
        float w = (${EYE}.0 - a.z) / ${EYE}.0;
        if (shadow > 0.5) w = 1.0;
        vec2 flatPos = a.xy + shadow * (offset + vec2(a.z * .25, a.z * .35));
        vec2 s = origin + centre + (flatPos - centre) / w;
        v = uv; nv = q;
        gl_Position = vec4((s.x / view.x * 2.0 - 1.0) * w, (1.0 - s.y / view.y * 2.0) * w, -a.z / 900.0 * w, w);
      }`));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, `
      precision mediump float; uniform sampler2D tex; uniform float shadow; varying vec2 v; varying vec3 nv;
      void main() {
        vec4 c = texture2D(tex, v);
        if (c.a < .04) discard;
        if (shadow > 0.5) { gl_FragColor = vec4(0.0, 0.0, 0.0, c.a * .055); return; }
        vec3 N = normalize(nv);
        if (!gl_FrontFacing) {        /* the blank back, with the print faintly showing through */
          c.rgb = mix(vec3(.945, .937, .910), c.rgb / max(c.a, .001), .07) * c.a;
          N = -N;
        }
        vec3 L = normalize(vec3(-.35, -.45, .82));
        float light = clamp(1.0 + (dot(N, L) - L.z) * .55, .58, 1.06);
        gl_FragColor = vec4(c.rgb * light, c.a);
      }`));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    ['p', 'q', 'uv'].forEach(a => { loc[a] = gl.getAttribLocation(prog, a); gl.enableVertexAttribArray(loc[a]); });
    ['view', 'origin', 'centre', 'offset', 'shadow'].forEach(u => loc[u] = gl.getUniformLocation(prog, u));
    ['p', 'q', 'uv', 'ids'].forEach(b => buf[b] = gl.createBuffer());
    tex = gl.createTexture();
    gl.frontFace(gl.CW);          // screen y runs downwards
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /* ── layout ── */
  function showFlat() {
    stage.classList.remove('is-live'); stage.style.height = ''; sheet.style.transform = '';
    stage.parentNode.style.removeProperty('--slot');
    canvas.hidden = true; cancelAnimationFrame(raf); raf = 0; grabs.clear(); hover = null;
  }

  async function build() {
    if (!live) return showFlat();
    const job = ++building;
    await Promise.all([...sheet.querySelectorAll('img')].map(i => i.decode().catch(() => {})));
    if (job !== building || !live) return;
    showFlat();
    W = sheet.offsetWidth; H = sheet.offsetHeight;
    if (!W || !H) return;
    const root = document.documentElement;
    const top = stage.getBoundingClientRect().top + scrollY;
    /* Fit the whole sheet on screen when that stays readable; otherwise let the page scroll. */
    S = opts.fit === false ? 1 : Math.min(1, Math.max(.74, (innerHeight - top - 28) / H));
    stage.classList.add('is-live'); stage.style.height = H * S + 'px';
    sheet.style.transform = `scale(${S})`;
    stage.parentNode.style.setProperty('--slot', W * S + 'px');
    canvas.hidden = false;
    const sr = stage.getBoundingClientRect();
    const br = opts.bounds ? opts.bounds.getBoundingClientRect() : { left: 0, width: root.clientWidth };
    vw = br.width; ox = sr.left - br.left + (sr.width - W * S) / 2; oy = 0; vh = Math.ceil(H * S + 36);
    canvas.style.left = br.left - sr.left + 'px'; canvas.style.top = '0px';
    canvas.style.width = vw + 'px'; canvas.style.height = vh + 'px';
    const dpr = Math.min(devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    makeMesh();
    /* paint while the sheet is at its natural size */
    const max = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const art = paintTexture(Math.min(max / Math.max(W, H), Math.max(1.5, dpr * S)));
    upload(art);
    [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]
      .forEach(([k, v]) => gl.texParameteri(gl.TEXTURE_2D, k, v));
    draw(); wake();
  }

  function upload(art) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, art);
  }
  /* New words on the same sheet: print again without disturbing how it hangs. */
  function repaint() {
    if (!live) return;
    if (canvas.hidden || !pos || sheet.offsetWidth !== W || sheet.offsetHeight !== H) return build();
    const max = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    upload(paintTexture(Math.min(max / Math.max(W, H), Math.max(1.5, canvas.width / vw * S))));
    draw(); wake();
  }
  /* A picture of the sheet as it hangs right now, for showing it leave. */
  function snapshot() {
    if (!live || canvas.hidden || !pos) return null;
    draw();
    const c = document.createElement('canvas');
    c.width = canvas.width; c.height = canvas.height;
    c.getContext('2d').drawImage(canvas, 0, 0);
    ['left', 'top', 'width', 'height'].forEach(k => { c.style[k] = canvas.style[k]; });
    return c;
  }
  /* A fresh sheet: flat again, with a small push so that it settles like paper. */
  function fresh(push) {
    if (!live || !pos) return;
    grabs.clear(); hover = null; recover = 0;
    pos.set(rest); prev.set(rest);
    for (let i = cols; i < n; i++) prev[i * 3 + 2] -= push * rest[i * 3 + 1] / (H * S);
  }

  /* ── touch and cursor ── */
  const local = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left - ox, y: e.clientY - r.top - oy }; };
  const project = i => {
    const w = (EYE - pos[i * 3 + 2]) / EYE, cx = W * S / 2, cy = H * S * .35;
    return { x: cx + (pos[i * 3] - cx) / w, y: cy + (pos[i * 3 + 1] - cy) / w };
  };
  function hit(p, slack) {
    if (!live || !pos) return -1;
    const reach = Math.max(rest[3] - rest[0], slack);
    let best = -1, score = -1e9;
    for (let i = 0; i < n; i++) {
      const s = project(i), d = Math.hypot(s.x - p.x, s.y - p.y);
      if (d > reach) continue;
      const v = pos[i * 3 + 2] * 4 - d;          // the layer on top wins
      if (v > score) { score = v; best = i; }
    }
    return best;
  }

  function down(e) {
    if (e.button > 0) return;
    const p = local(e), i = hit(p, e.pointerType === 'touch' ? 24 : 14);
    if (i < 0) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
    const s = project(i), near = [], radius = e.pointerType === 'touch' ? 30 : 22;
    for (let j = 0; j < n; j++) {
      if (j < cols) continue;                    // the held edge cannot be pulled out
      const dx = rest[j * 3] - rest[i * 3], dy = rest[j * 3 + 1] - rest[i * 3 + 1];
      if (dx * dx + dy * dy <= radius * radius) near.push({ j, dx, dy, dz: pos[j * 3 + 2] - pos[i * 3 + 2] });
    }
    grabs.set(e.pointerId, { i, near, x: p.x, y: p.y, off: { x: s.x - p.x, y: s.y - p.y }, z: pos[i * 3 + 2], z0: pos[i * 3 + 2],
      start: { x: p.x, y: p.y, t: e.timeStamp }, moved: false, tx: pos[i * 3], ty: pos[i * 3 + 1] });
    canvas.style.cursor = 'grabbing'; wake();
  }
  function move(e) {
    const p = local(e), g = grabs.get(e.pointerId);
    if (g) {
      g.x = p.x; g.y = p.y;
      if (Math.hypot(p.x - g.start.x, p.y - g.start.y) > 8) g.moved = true;
      wake();
    } else if (e.pointerType === 'mouse') {
      const over = hit(p, 4) >= 0;
      canvas.style.cursor = over ? 'grab' : '';
      hover = over ? { x: p.x, y: p.y, dx: hover ? p.x - hover.x : 0, dy: hover ? p.y - hover.y : 0 } : null;
      if (over) wake();
    }
  }
  function up(e) {
    const g = grabs.get(e.pointerId);
    if (!g) return;
    grabs.delete(e.pointerId);
    if (!grabs.size && g.moved) recover = 1;      // ease it open so no fold stays caught
    if (e.type === 'pointerup' && !g.moved && e.timeStamp - g.start.t < 280) poke(g.start.x, g.start.y);
    canvas.style.cursor = ''; wake();
  }
  function poke(x, y) {
    for (let i = cols; i < n; i++) {
      const d2 = (pos[i * 3] - x) ** 2 + (pos[i * 3 + 1] - y) ** 2;
      if (d2 < 10000) prev[i * 3 + 2] += 5.5 * (1 - d2 / 10000);   // pushes the sheet away
    }
  }
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(k => canvas.addEventListener(k, up));
  canvas.addEventListener('pointerleave', () => { hover = null; });
  /* A finger on the paper moves the paper; a finger beside it still scrolls the page. */
  canvas.addEventListener('touchstart', e => {
    if ([...e.changedTouches].some(tc => hit(local(tc), 24) >= 0) || grabs.size) e.preventDefault();
  }, { passive: false });
  canvas.addEventListener('touchmove', e => { if (grabs.size) e.preventDefault(); }, { passive: false });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('blur', () => { grabs.clear(); hover = null; });

  /* Where each finger wants its bit of paper, kept within what paper can reach without tearing. */
  function targets() {
    const list = [...grabs.values()], cx = W * S / 2, cy = H * S * .35;
    list.forEach(g => {
      const w = (EYE - g.z) / EYE;
      let tx = cx + (g.x + g.off.x - cx) * w, ty = cy + (g.y + g.off.y - cy) * w;
      const ax = rest[g.i * 3], len = rest[g.i * 3 + 1];
      const d = Math.hypot(tx - ax, ty);
      /* pulled closer to the top than its length, the sheet must come forward and fold */
      const slack = Math.max(0, len - d);
      const want = Math.min(170, slack * .42 + Math.abs(tx - ax) * .12 + g.z0 * .3);
      g.z += (want - g.z) * .12;
      const flatReach = Math.sqrt(Math.max(0, len * len - g.z * g.z));
      if (d > flatReach && d > 0) { tx = ax + (tx - ax) * flatReach / d; ty *= flatReach / d; }
      g.tx = tx; g.ty = ty;
    });
    /* two or more fingers cannot stretch the paper between them */
    for (let k = 0; k < 3; k++) for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      const A = list[a], B = list[b];
      const max = Math.hypot(rest[B.i * 3] - rest[A.i * 3], rest[B.i * 3 + 1] - rest[A.i * 3 + 1]);
      const dx = B.tx - A.tx, dy = B.ty - A.ty, d = Math.hypot(dx, dy);
      if (d > max && d > 0) {
        const f = (d - max) / d / 2;
        A.tx += dx * f; A.ty += dy * f; B.tx -= dx * f; B.ty -= dy * f;
      } else if (k === 0 && d < max * .92) {      // squeezed together: buckle towards the viewer
        const push = Math.min(1.2, (max - d) / 120);
        for (let i = cols; i < n; i++) prev[i * 3 + 2] -= push * .06;
      }
    }
    return list;
  }

  function step() {
    t += STEP;
    const held = targets(), g2 = STEP * STEP;
    const gx = tilt.x * GRAVITY, gy = tilt.y * GRAVITY, gz = tilt.z * GRAVITY;
    for (let i = cols; i < n; i++) {
      const a = i * 3, u = rest[a + 1] / (H * S);
      let fx = gx + jolt.x, fy = gy + jolt.y, fz = gz + jolt.z;
      if (wind) {       // one slow draught travelling down the sheet, stronger at the free end
        const gust = .65 + .35 * Math.sin(t * .47) * Math.sin(t * .31 + 1.3);
        fz += u * u * gust * (190 * Math.sin(t * 2.1 - u * 3.2 + rest[a] * .004) + 45 * Math.sin(t * 3.7 - u * 5));
        fx += u * u * gust * 22 * Math.sin(t * 1.3 - u * 2);
      }
      for (let k = 0; k < 3; k++) {
        const v = Math.max(-14, Math.min(14, (pos[a + k] - prev[a + k]) * .982));
        prev[a + k] = pos[a + k];
        pos[a + k] += v + (k === 0 ? fx : k === 1 ? fy : fz) * g2;
      }
      /* paper remembers its flat shape, so it opens out again when let go */
      if (!held.length) {
        const sag = 1 - Math.min(1, Math.abs(tilt.x) + Math.abs(tilt.z));
        const open = recover * .04;
        pos[a + 2] -= pos[a + 2] * (.004 + open);
        pos[a] += (rest[a] - pos[a]) * (.0015 * sag + open);
        pos[a + 1] += (rest[a + 1] - pos[a + 1]) * open;
      }
    }
    if (hover && !held.length) {
      for (let i = cols; i < n; i++) {
        const a = i * 3, d2 = (pos[a] - hover.x) ** 2 + (pos[a + 1] - hover.y) ** 2;
        if (d2 > 8100) continue;
        const f = (1 - d2 / 8100) ** 2;
        pos[a] += Math.max(-12, Math.min(12, hover.dx)) * f * .09;
        pos[a + 2] += f * (.12 + Math.min(.5, Math.hypot(hover.dx, hover.dy) * .03));
      }
      hover.dx *= .85; hover.dy *= .85;
    }
    const pin = () => held.forEach(g => g.near.forEach(q => {
      const a = q.j * 3;
      pos[a] = g.tx + q.dx; pos[a + 1] = g.ty + q.dy; pos[a + 2] = g.z + q.dz * .9;
    }));
    held.forEach(g => g.near.forEach(q => { q.dz *= .96; }));
    for (let it = 0; it < 9; it++) {
      pin();
      for (let l = 0; l < links.length; l += 4) {
        const a = links[l], b = links[l + 1], len = links[l + 2];
        const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        const wa = a < cols * 3 ? 0 : 1, wb = b < cols * 3 ? 0 : 1;
        if (!(wa + wb)) continue;
        const f = (d - len) / d * links[l + 3] / (wa + wb);
        pos[a] += dx * f * wa; pos[a + 1] += dy * f * wa; pos[a + 2] += dz * f * wa;
        pos[b] -= dx * f * wb; pos[b + 1] -= dy * f * wb; pos[b + 2] -= dz * f * wb;
      }
      /* never longer than itself, measured from the held edge */
      for (let i = cols; i < n; i++) {
        const a = i * 3, top = (i % cols) * 3, len = rest[a + 1];
        const dx = pos[a] - pos[top], dy = pos[a + 1] - pos[top + 1], dz = pos[a + 2] - pos[top + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > len * 1.004) { const f = len * 1.004 / d; pos[a] = pos[top] + dx * f; pos[a + 1] = pos[top + 1] + dy * f; pos[a + 2] = pos[top + 2] + dz * f; }
      }
    }
    pin();
    jolt.x *= .9; jolt.y *= .9; jolt.z *= .9;
    recover *= .995;
  }

  function draw() {
    nor.fill(0);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = (r * cols + c) * 3;
      const l = c ? i - 3 : i, rt = c < cols - 1 ? i + 3 : i, up = r ? i - cols * 3 : i, dn = r < rows - 1 ? i + cols * 3 : i;
      const ax = pos[rt] - pos[l], ay = pos[rt + 1] - pos[l + 1], az = pos[rt + 2] - pos[l + 2];
      const bx = pos[dn] - pos[up], by = pos[dn + 1] - pos[up + 1], bz = pos[dn + 2] - pos[up + 2];
      nor[i] = ay * bz - az * by; nor[i + 1] = az * bx - ax * bz; nor[i + 2] = ax * by - ay * bx;
    }
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const attr = (name, b, data, size) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      if (data) gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(loc[name], size, gl.FLOAT, false, 0, 0);
    };
    attr('p', buf.p, pos, 3); attr('q', buf.q, nor, 3); attr('uv', buf.uv, null, 2);
    gl.uniform2f(loc.view, vw, vh); gl.uniform2f(loc.origin, ox, oy); gl.uniform2f(loc.centre, W * S / 2, H * S * .35);
    gl.disable(gl.DEPTH_TEST); gl.uniform1f(loc.shadow, 1);
    if (opts.shadow !== false) [[3, 7], [7, 11], [1, 13], [9, 16], [5, 20]].forEach(([x, y]) => {
      gl.uniform2f(loc.offset, x, y); gl.drawElements(gl.TRIANGLES, index, gl.UNSIGNED_SHORT, 0);
    });
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.uniform1f(loc.shadow, 0);
    gl.drawElements(gl.TRIANGLES, index, gl.UNSIGNED_SHORT, 0);
  }

  function tick(now) {
    acc += Math.min(.05, (now - last) / 1000 || STEP); last = now;
    while (acc >= STEP) { step(); acc -= STEP; }
    draw();
    let speed = 0;
    for (let i = 0; i < n * 3; i++) speed = Math.max(speed, Math.abs(pos[i] - prev[i]));
    calm = !wind && !grabs.size && !hover && speed < .04 ? calm + 1 : 0;
    raf = calm > 30 ? 0 : requestAnimationFrame(tick);
  }
  function wake() { calm = 0; if (!asleep && live && pos && !raf) { last = performance.now(); acc = 0; raf = requestAnimationFrame(tick); } }

  /* ── the phone itself: tilting, turning and shaking ── */
  const turned = (x, y) => {          // device axes to screen axes, for landscape too
    const a = ((screen.orientation && screen.orientation.angle) || window.orientation || 0) * Math.PI / 180;
    return [x * Math.cos(a) + y * Math.sin(a), -x * Math.sin(a) + y * Math.cos(a)];
  };
  function orient(e) {
    if (e.beta === null || e.gamma === null) return;
    heard();
    const b = e.beta * Math.PI / 180, g = e.gamma * Math.PI / 180;
    const [gx, gy] = turned(Math.cos(b) * Math.sin(g), Math.sin(b));
    const lean = Math.cos(b) * Math.cos(g);
    if (tilt.base === null) tilt.base = lean;
    tilt.base += (lean - tilt.base) * .01;       // however the phone is normally held counts as level
    const x = Math.max(-.85, Math.min(.85, gx)), z = Math.max(-.5, Math.min(.5, (tilt.base - lean) * .8));
    const y = gy < -.5 ? gy * .5 : Math.max(.45, gy);     // held upside down, the sheet falls back over
    if (Math.abs(x - tilt.x) + Math.abs(y - tilt.y) + Math.abs(z - tilt.z) > .012) { tilt.x = x; tilt.y = y; tilt.z = z; wake(); }
  }
  function motion(e) {
    const a = e.acceleration;
    if (!a || a.x === null) return;
    const spin = (e.rotationRate && e.rotationRate.gamma) || 0;
    if (Math.hypot(a.x, a.y, a.z) < 1.2 && Math.abs(spin) < 60) return;
    const cap = v => Math.max(-4200, Math.min(4200, v));
    const [x, y] = turned(a.x, a.y);
    jolt.x = cap(-x * 230 - spin * 4); jolt.y = cap(y * 160); jolt.z = cap(-a.z * 230);
    wake();
  }
  /* Listen straight away. Where the phone only shares motion after being asked (iPhone),
     nothing arrives until then, and the page offers a button for it. */
  let sensing = false;
  function heard() { if (!sensing) { sensing = true; dispatchEvent(new Event('paper-motion')); } }
  addEventListener('deviceorientation', orient); addEventListener('devicemotion', motion);
  const canAsk = typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function'
    && matchMedia('(pointer: coarse)').matches;

  /* ── start ── */
  if (gl) {
    try { setupGL(); stage.appendChild(canvas); } catch (e) { console.warn('Paper effect unavailable:', e); live = false; prog = null; }
    canvas.addEventListener('webglcontextlost', () => { live = false; showFlat(); });
  }
  let lastW = innerWidth, lastH = innerHeight, timer;
  addEventListener('resize', () => {
    if (innerWidth === lastW && Math.abs(innerHeight - lastH) < 130) return;   // phone address bar
    lastW = innerWidth; lastH = innerHeight; clearTimeout(timer); timer = setTimeout(build, 150);
  });
  document.fonts.ready.then(build);
  document.fonts.addEventListener && document.fonts.addEventListener('loadingdone', () => { if (live) build(); });

  return {
    available: () => !!gl && !!prog,
    on: () => live,
    move(yes) { live = yes && !!prog; wind = live ? 1 : 0; if (live) build(); else showFlat(); },
    needsMotionPermission: () => canAsk && !sensing,
    repaint, snapshot, fresh,
    held: () => grabs.size > 0 || !!hover,
    sleep(yes) { asleep = yes; if (yes) { cancelAnimationFrame(raf); raf = 0; grabs.clear(); hover = null; } else wake(); },
    askMotion() {
      return Promise.all([DeviceMotionEvent.requestPermission(),
        typeof DeviceOrientationEvent.requestPermission === 'function' ? DeviceOrientationEvent.requestPermission() : 'granted'])
        .then(r => r.every(x => x === 'granted'), () => false);
    }
  };
};
