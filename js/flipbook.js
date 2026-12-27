/**
 * FAHMID  ·  flipbook.js
 * A top-bound jotter whose pages turn under the finger or cursor.
 *
 * How a turn works: the reader takes hold of a point on the free (bottom) edge and moves it.
 * The paper folds along the line halfway between where that point was and where it is now,
 * so it follows left, right, up, down and diagonal pulls. The two top corners are held by
 * the rings, so the fold can never cut through the binding. Past the rings the page swings
 * away behind the pad.
 */
(function () {
  'use strict';

  var DWELL_MS = 10000;   /* how long a page stays before it turns by itself */
  var TURN_MS = 950;      /* a full automatic turn */

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function smooth(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function ease(t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function reduced() { return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }

  /* keep the part of a polygon where  sign * (x·n - c) >= 0 */
  function cut(poly, nx, ny, c, sign) {
    var out = [];
    for (var i = 0; i < poly.length; i++) {
      var a = poly[i], b = poly[(i + 1) % poly.length];
      var da = sign * (a[0] * nx + a[1] * ny - c), db = sign * (b[0] * nx + b[1] * ny - c);
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) { var t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    return out;
  }
  function polyCss(p) {
    if (p.length < 3) return 'polygon(0 0,0 0,0 0)';
    return 'polygon(' + p.map(function (q) { return q[0].toFixed(2) + 'px ' + q[1].toFixed(2) + 'px'; }).join(',') + ')';
  }

  /* o: { stage, total(), page(i) -> {html, back}, onShow(i), busy() } */
  function create(o) {
    var stage = o.stage;
    stage.innerHTML = '<div class="fb-base"></div><div class="fb-cast"></div><div class="fb-flat"></div>' +
      '<div class="fb-wrap"><div class="fb-flap"><i></i></div></div>';
    var base = stage.children[0], cast = stage.children[1], flat = stage.children[2], wrap = stage.children[3], flap = wrap.firstChild, sheen = flap.firstChild;

    var index = 0, turn = null, drag = null, gust = null, nextGust = 2200, hover = null, peel = null;
    var queued = 0, elapsed = 0, paused = false, raf = 0, last = 0;

    function W() { return stage.clientWidth; }
    function H() { return stage.clientHeight; }
    function wrapIndex(i) { var n = o.total(); return n ? ((i % n) + n) % n : 0; }

    function put(el, i) {
      var html = i == null ? '<article class="dxp is-blank"></article>' : o.page(i).html;
      if (el._html !== html) el.innerHTML = el._html = html;
    }
    function hideLeaf() {
      stage.classList.remove('has-leaf');
      put(base, index);
    }
    function showLeaf(leaf, under) {
      put(base, under);
      put(flat, leaf);
      flap.style.backgroundColor = o.page(leaf).back;
      stage.classList.add('has-leaf');
    }

    /* the rings hold both top corners: the pulled point may never get further from either */
    function hold(p0, p) {
      var w = W(), x = p.x, y = Math.min(p.y, H() - .01);
      for (var k = 0; k < 3; k++) {
        [0, w].forEach(function (cx) {
          var r = Math.hypot(p0.x - cx, p0.y), d = Math.hypot(x - cx, y);
          if (d > r) { x = cx + (x - cx) * r / d; y = y * r / d; }
        });
      }
      return { x: x, y: y };
    }

    function draw(p0, p) {
      var w = W(), h = H(), dx = p0.x - p.x, dy = p0.y - p.y, len = Math.hypot(dx, dy);
      var rect = [[0, 0], [w, 0], [w, h], [0, h]];
      if (len < .6) {
        flat.style.clipPath = 'none'; wrap.style.visibility = 'hidden'; cast.style.visibility = 'hidden';
        return;
      }
      var nx = dx / len, ny = dy / len, c = ((p0.x + p.x) / 2) * nx + ((p0.y + p.y) / 2) * ny;
      var folded = polyCss(cut(rect, nx, ny, c, 1));
      flat.style.clipPath = polyCss(cut(rect, nx, ny, c, -1));
      flap.style.clipPath = cast.style.clipPath = folded;
      wrap.style.visibility = cast.style.visibility = 'visible';
      flap.style.transform = 'matrix(' + [1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * ny, 1 - 2 * ny * ny, 2 * c * nx, 2 * c * ny].join(',') + ')';

      /* light and shade, both measured from the fold line */
      var rad = Math.atan2(nx, -ny), L = Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad));
      var s = c - (w / 2 * nx + h / 2 * ny) + L / 2, deg = (rad * 180 / Math.PI).toFixed(2) + 'deg';
      var at = function (v) { return (s + v).toFixed(1) + 'px'; };
      var reach = clamp(len / 3, 6, 46);
      sheen.style.background = 'linear-gradient(' + deg + ',rgba(20,22,45,.22) ' + at(0) + ',rgba(255,255,255,.55) ' + at(reach * .35) + ',rgba(20,22,45,.07) ' + at(reach * 1.4) + ',rgba(20,22,45,0) ' + at(reach * 3) + ')';
      cast.style.background = 'linear-gradient(' + deg + ',rgba(12,14,34,.34) ' + at(0) + ',rgba(12,14,34,0) ' + at(reach) + ')';

      /* once over the rings the sheet swings away behind the pad */
      var q = clamp((h - p.y) / (2 * h), 0, 1), k = q <= .5 ? 1 : 1 - .97 * smooth((q - .5) / .5);
      wrap.style.transform = 'scaleY(' + k.toFixed(3) + ')';
      wrap.style.opacity = q > .93 ? Math.max(0, (1 - q) / .07).toFixed(3) : 1;
    }

    function turnedPoint(p0) { return { x: p0.x, y: -H() }; }
    function restPoint(p0) { return { x: p0.x, y: p0.y }; }

    /* open a turn: dir 1 lifts the current page away, dir -1 brings page `to` back down */
    function begin(dir, to, x0) {
      gust = null; peel = null;
      var p0 = { x: x0 == null ? W() : x0, y: H() };
      turn = { dir: dir, from: index, to: to, p0: p0, p: dir > 0 ? restPoint(p0) : turnedPoint(p0), anim: null, commit: true };
      if (dir > 0) showLeaf(index, to); else showLeaf(to, index);
      draw(p0, turn.p);
    }

    function animate(commit, ms) {
      var t = turn; if (!t) return;
      var goingUp = (t.dir > 0) === commit;
      var end = goingUp ? turnedPoint(t.p0) : restPoint(t.p0), start = { x: t.p.x, y: t.p.y };
      var share = clamp(Math.hypot(end.x - start.x, end.y - start.y) / (2 * H()), 0, 1);
      /* a turn that starts from flat bows sideways, the way a corner leads a real page */
      var bow = share > .9 ? (t.p0.x < W() / 2 ? 1 : -1) * W() * .3 : 0;
      t.commit = commit;
      t.anim = { start: start, end: end, bow: bow, t: 0, ms: ms || Math.max(280, TURN_MS * share) };
      o.onShow(commit ? t.to : t.from);
    }

    function finish() {
      if (!turn) return;
      var t = turn; turn = null;
      index = t.commit ? t.to : t.from;
      elapsed = 0; nextGust = 2200;
      hideLeaf();
      o.onShow(index);
      if (queued) { var d = queued > 0 ? 1 : -1; queued -= d; step(d, queued ? 260 : 520); }
    }

    function go(to, dir, ms) {
      if (o.total() < 2) return;
      to = wrapIndex(to);
      if (turn) { if (turn.anim) finish(); else return; }
      if (to === index) return;
      if (reduced()) { index = to; elapsed = 0; hideLeaf(); o.onShow(index); return; }
      begin(dir, to);
      animate(true, ms);
    }

    function step(d, ms) {
      if (o.total() < 2) return;
      if (turn && turn.anim) {
        if (!turn.commit) { turn.commit = true; queued = 0; animate(true); return; }
        if (d === turn.dir) {                                     /* same way again: hurry, then go on */
          queued = clamp(queued + d, -3, 3);
          var a = turn.anim; a.ms = Math.min(a.ms, a.t + 200);
        } else { queued = 0; animate(false); }                    /* other way: lay it back */
        return;
      }
      go(index + d, d, ms);
    }

    /* ───── pointer ───── */
    function local(e) { var r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    function snapX(x) { var w = W(); return x < w * .3 ? 0 : x > w * .7 ? w : x; }

    stage.addEventListener('pointerdown', function (e) {
      if (drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      var p = local(e);
      drag = { id: e.pointerId, x: p.x, y: p.y, moved: false, caught: false, v: 0, score: 0, time: e.timeStamp, t0: e.timeStamp };
      if (turn && turn.anim) {                                    /* catch a page in mid-air */
        turn.anim = null; queued = 0; drag.caught = true; drag.start = { x: turn.p.x, y: turn.p.y };
      }
      gust = null;
      try { stage.setPointerCapture(e.pointerId); } catch (err) { /* optional */ }
      stage.classList.add('is-held');
    });

    stage.addEventListener('pointermove', function (e) {
      var p = local(e);
      if (!drag) { if (e.pointerType === 'mouse') hover = p; return; }
      if (e.pointerId !== drag.id) return;
      var dx = p.x - drag.x, dy = p.y - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 7) return;
      drag.moved = true;
      var score = -dy - dx;                                       /* up or left = next, down or right = previous */
      drag.v = (score - drag.score) / Math.max(8, e.timeStamp - drag.time);
      drag.score = score; drag.time = e.timeStamp;
      if (reduced()) return;

      var single = o.total() < 2;
      if (!drag.caught) {
        var dir = score >= 0 ? 1 : -1;
        if (single) dir = 1;
        if (!turn || (turn.dir !== dir && Math.abs(score) > 14)) {
          if (turn) { turn = null; hideLeaf(); }
          var x0 = dir < 0 && dx > Math.abs(dy) ? 0 : snapX(drag.x);
          if (single) { var p1 = { x: x0, y: H() }; turn = { dir: 1, from: 0, to: 0, p0: p1, p: p1, anim: null, commit: false }; showLeaf(0, null); }
          else { begin(dir, wrapIndex(index + dir), x0); o.onShow(turn.to); }
        }
      }
      if (!turn) return;
      var p0 = turn.p0, want;
      if (drag.caught) want = { x: drag.start.x + dx * 1.2, y: drag.start.y + dy * 1.8 };
      else if (single) want = { x: p0.x + dx * .25, y: p0.y + Math.min(0, dy) * .3 - Math.abs(dx) * .12 };
      else if (turn.dir > 0) want = { x: p0.x + dx * 1.25, y: p0.y + dy * 1.8 - Math.abs(dx) * .6 };
      else want = { x: p0.x + dx * .5, y: -H() + Math.max(0, dy) * 2 + Math.max(0, dx) * 1.5 };
      turn.p = hold(p0, want);
      draw(p0, turn.p);
    });

    function release(e, cancelled) {
      if (!drag || e.pointerId !== drag.id) return;
      var d = drag; drag = null;
      stage.classList.remove('is-held');
      if (reduced()) { if (!cancelled) step(d.moved && d.score < 0 ? -1 : 1); return; }
      if (!d.moved) {
        if (d.caught) return animate(turn.commit);
        if (!cancelled && e.timeStamp - d.t0 < 600) step(1);
        return;
      }
      if (!turn) return;
      if (o.total() < 2) return animate(false, 320);
      var v = e.timeStamp - d.time < 90 ? d.v * turn.dir : 0;       /* px per ms, towards completing */
      var travel = clamp(Math.hypot(turn.p.x - turn.p0.x, turn.p.y - turn.p0.y) / (2 * H()), 0, 1);
      var progress = turn.dir > 0 ? travel : 1 - travel;
      animate(!cancelled && (v > .35 || (progress > .24 && v > -.25)));
    }
    stage.addEventListener('pointerup', function (e) { release(e, false); });
    stage.addEventListener('pointercancel', function (e) { release(e, true); });
    stage.addEventListener('lostpointercapture', function (e) { release(e, true); });
    stage.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') hover = null; });
    stage.addEventListener('touchmove', function (e) { e.preventDefault(); }, { passive: false });
    stage.addEventListener('contextmenu', function (e) { if (drag) e.preventDefault(); });
    stage.addEventListener('keydown', function (e) {
      var d = { ArrowLeft: 1, ArrowUp: 1, ArrowRight: -1, ArrowDown: -1 }[e.key];
      if (e.key === 'Enter' || e.key === ' ') d = 1;
      if (d) { e.preventDefault(); step(d); }
    });

    /* ───── resting page: cursor lift and breeze ───── */
    function idle(dt) {
      var w = W(), h = H(), under = o.total() > 1 ? wrapIndex(index + 1) : null;
      var target = null;
      if (hover && !reduced()) {
        var near = clamp((hover.y - h * .4) / (h * .6), 0, 1);
        if (near > 0) {
          var x0 = snapX(hover.x), inward = x0 === 0 ? 1 : -1;
          target = { p0: { x: x0, y: h }, dx: inward * near * 26, dy: -near * 40 };
        }
      }
      if (target || peel) {
        gust = null;
        if (!peel) { peel = { p0: target.p0, dx: 0, dy: 0 }; showLeaf(index, under); }
        if (target) peel.p0 = target.p0;
        var f = 1 - Math.pow(.82, dt / 16);
        peel.dx += ((target ? target.dx : 0) - peel.dx) * f;
        peel.dy += ((target ? target.dy : 0) - peel.dy) * f;
        if (!target && Math.abs(peel.dy) < .7) { peel = null; hideLeaf(); return; }
        draw(peel.p0, hold(peel.p0, { x: peel.p0.x + peel.dx, y: h + peel.dy }));
        return;
      }
      if (paused || reduced() || o.busy()) { if (gust) { gust = null; hideLeaf(); } return; }
      if (!gust) {
        nextGust -= dt;
        if (nextGust > 0) return;
        gust = { t: 0, ms: 1500 + Math.random() * 700, amp: 18 + Math.random() * 16, right: Math.random() < .7 };
        showLeaf(index, under);
      }
      gust.t += dt;
      var u = gust.t / gust.ms;
      if (u >= 1) { gust = null; nextGust = 1400 + Math.random() * 1800; hideLeaf(); return; }
      var a = gust.amp * Math.pow(Math.sin(Math.PI * u), .8) * (1 + .3 * Math.sin(u * Math.PI * 7));
      var sway = Math.sin(u * Math.PI * 5) * 5 * Math.sin(Math.PI * u);
      var p0 = { x: gust.right ? w : 0, y: h };
      draw(p0, hold(p0, { x: p0.x + (gust.right ? -a : a) * .7 + sway, y: h - a }));
    }

    function frame(now) {
      var dt = Math.min(100, now - last); last = now;
      raf = requestAnimationFrame(frame);
      if (!stage.clientWidth) return;
      if (turn) {
        var a = turn.anim;
        if (!a) return;                                           /* under the finger */
        a.t += dt;
        var u = Math.min(1, a.t / a.ms), e = ease(u);
        turn.p = hold(turn.p0, { x: a.start.x + (a.end.x - a.start.x) * e + a.bow * Math.sin(Math.PI * e), y: a.start.y + (a.end.y - a.start.y) * e });
        draw(turn.p0, turn.p);
        if (u >= 1) finish();
        return;
      }
      if (drag) return;
      /* the 10 seconds only count while nobody is touching or pointing at the page */
      if (!paused && !hover && !o.busy() && o.total() > 1) {
        elapsed += dt;
        if (elapsed >= DWELL_MS) { elapsed = 0; step(1); return; }
      }
      idle(dt);
    }

    function reset() { turn = null; drag = null; gust = null; peel = null; queued = 0; stage.classList.remove('is-held'); hideLeaf(); }

    return {
      go: go,
      step: step,
      get index() { return index; },
      set: function (i) { index = wrapIndex(i); elapsed = 0; reset(); o.onShow(index); },
      /* new data arrived: repaint without disturbing a page that is moving */
      refresh: function () {
        if (turn) return;
        index = wrapIndex(index);
        if (gust || peel) { put(flat, index); put(base, o.total() > 1 ? wrapIndex(index + 1) : null); }
        else put(base, index);
      },
      setPaused: function (v) { paused = v; elapsed = 0; },
      start: function () { if (raf) return; last = performance.now(); raf = requestAnimationFrame(frame); },
      stop: function () { cancelAnimationFrame(raf); raf = 0; hover = null; if (turn) { index = turn.commit ? turn.to : turn.from; } reset(); o.onShow(index); },
      resize: function () { if (turn) index = turn.commit ? turn.to : turn.from; reset(); o.onShow(index); }
    };
  }

  window.FahmidFlipbook = { create: create };
})();
