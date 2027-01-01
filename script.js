/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Main JavaScript
 */

'use strict';

/* ICON LIBRARY SAFETY NET
   Many scripts call lucide.createIcons() without checking that the library loaded.
   If it ever fails to load, a ReferenceError there would stop the rest of that
   function (for example the CBT timer and question palette). This stub keeps
   those calls harmless; icons simply stay blank. */
if (typeof window.lucide === 'undefined') {
  window.lucide = { createIcons: function () {}, __stub: true };
}

/* NAVIGATION */

function initNavigation() {
  const nav = document.querySelector('.site-nav');
  const toggle = document.getElementById('nav-toggle');
  const mobileMenu = document.getElementById('nav-mobile-menu');
  const overlay = document.getElementById('nav-overlay');

  if (!nav) return;

  const onScroll = throttle(() => {
    nav.classList.toggle('scrolled', window.scrollY > 20);
  }, 50);
  window.addEventListener('scroll', onScroll, { passive: true });

  if (!toggle || !mobileMenu) return;

  function openMenu() {
    toggle.setAttribute('aria-expanded', 'true');
    mobileMenu.classList.add('open');
    overlay && overlay.classList.add('open');
    document.body.style.overflow = 'hidden';
  }

  function closeMenu() {
    toggle.setAttribute('aria-expanded', 'false');
    mobileMenu.classList.remove('open');
    overlay && overlay.classList.remove('open');
    document.body.style.overflow = '';
  }

  toggle.addEventListener('click', () => {
    toggle.getAttribute('aria-expanded') === 'true' ? closeMenu() : openMenu();
  });

  overlay && overlay.addEventListener('click', closeMenu);
  mobileMenu.querySelectorAll('a').forEach(link => link.addEventListener('click', closeMenu));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
  window.addEventListener('resize', debounce(() => { if (window.innerWidth >= 1024) closeMenu(); }, 200));
}

/* SCROLL PROGRESS BAR — thin gold line under the nav that fills as you scroll */

function initScrollProgress() {
  const bar = document.getElementById('nav-progress');
  if (!bar) return;

  const update = throttle(() => {
    const scrollTop = window.scrollY;
    const docHeight = document.documentElement.scrollHeight - window.innerHeight;
    const pct = docHeight > 0 ? (scrollTop / docHeight) * 100 : 0;
    bar.style.width = pct + '%';
  }, 50);

  window.addEventListener('scroll', update, { passive: true });
  update();
}

/* SCROLL REVEAL */

function initScrollReveal() {
  const elements = document.querySelectorAll('.reveal');
  if (!elements.length) return;

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof IntersectionObserver === 'undefined') {
    elements.forEach(el => el.classList.add('revealed'));
    return;
  }

  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('revealed');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.1, rootMargin: '0px 0px -40px 0px' });

  elements.forEach(el => observer.observe(el));
}

/* TYPING HEADLINE (CSS-driven animation; JS only handles reduced motion) */

function initTypingHeadline() {
  const line2 = document.querySelector('.hero h1 .hero-line-2');
  if (!line2) return;

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    line2.style.clipPath = 'inset(0 0% 0 0)';
    line2.style.animation = 'none';
  }
}

/* HERO PARALLAX — background photo drifts gently with the pointer */

function initHeroParallax() {
  const heroBg = document.querySelector('.hero-bg img');
  const hero = document.querySelector('.hero');
  if (!heroBg || !hero) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (window.matchMedia('(hover: none)').matches) return;

  hero.addEventListener('mousemove', (e) => {
    const rect = hero.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    heroBg.style.transform = `scale(1.06) translate(${(x * -16).toFixed(2)}px, ${(y * -12).toFixed(2)}px)`;
  });

  hero.addEventListener('mouseleave', () => {
    heroBg.style.transform = 'scale(1.06) translate(0, 0)';
  });
}

/* PROGRAM CARD TILT — the Nursery/Primary cards lean toward the pointer */

function initCardTilt() {
  const cards = document.querySelectorAll('.program-card');
  if (!cards.length) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (window.matchMedia('(hover: none)').matches) return;

  cards.forEach(card => {
    card.addEventListener('mousemove', (e) => {
      const rect = card.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width - 0.5;
      const y = (e.clientY - rect.top) / rect.height - 0.5;
      const rotateX = (y * -8).toFixed(2);
      const rotateY = (x * 10).toFixed(2);
      card.style.transform = `perspective(900px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) translateY(-4px)`;
    });

    card.addEventListener('mouseleave', () => {
      card.style.transform = '';
    });
  });
}

/* COUNT-UP — trust bar numbers animate from 0. Requires data-target and data-suffix. */

function initCountUp() {
  const els = document.querySelectorAll('.trust-number[data-target]');
  if (!els.length) return;

  function easeOutQuad(t) { return t * (2 - t); }

  function animateCount(el) {
    if (el.dataset.counted) return;
    el.dataset.counted = '1';

    const target = parseFloat(el.dataset.target);
    const suffix = el.dataset.suffix || '';
    const duration = 1800;
    const start = performance.now();

    function tick(now) {
      const elapsed = Math.min(now - start, duration);
      const current = Math.round(easeOutQuad(elapsed / duration) * target);
      el.textContent = current + suffix;
      if (elapsed < duration) {
        requestAnimationFrame(tick);
      } else {
        el.textContent = target + suffix;
      }
    }

    requestAnimationFrame(tick);
  }

  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        animateCount(entry.target);
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.5 });

  els.forEach(el => {
    el.textContent = '0' + (el.dataset.suffix || '');
    observer.observe(el);
  });
}

/* TESTIMONIAL MARQUEE — seamless loop via dynamic clone + measured pixel width */

function initTestimonialMarquee() {
  const track = document.getElementById('testimonials-track') ||
                document.querySelector('.testimonials-track');
  if (!track) return;

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  track.querySelectorAll('.testimonial-card-clone').forEach(el => el.remove());

  const setA = Array.from(track.children);
  if (!setA.length) return;

  setA.forEach(card => {
    const clone = card.cloneNode(true);
    clone.classList.add('testimonial-card-clone');
    clone.setAttribute('aria-hidden', 'true');
    track.appendChild(clone);
  });

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const gap = parseFloat(getComputedStyle(track).gap) || 24;
      let setWidth = 0;
      setA.forEach(card => {
        setWidth += card.getBoundingClientRect().width + gap;
      });

      track.style.setProperty('--set-width', `${setWidth}px`);

      const duration = Math.max(20, Math.round(setWidth / 20));
      track.style.setProperty('--marquee-duration', `${duration}s`);
    });
  });
}

/* FAQ ACCORDION */

function initFAQ() {
  const faqItems = document.querySelectorAll('.faq-item');
  if (!faqItems.length) return;

  faqItems.forEach(item => {
    const question = item.querySelector('.faq-question');
    const answer = item.querySelector('.faq-answer');
    if (!question || !answer) return;

    question.setAttribute('aria-expanded', 'false');
    answer.id = answer.id || `faq-${Math.random().toString(36).substr(2, 8)}`;
    question.setAttribute('aria-controls', answer.id);

    question.addEventListener('click', () => {
      const isOpen = item.classList.contains('open');
      faqItems.forEach(other => {
        if (other !== item && other.classList.contains('open')) {
          other.classList.remove('open');
          other.querySelector('.faq-question')?.setAttribute('aria-expanded', 'false');
        }
      });
      item.classList.toggle('open', !isOpen);
      question.setAttribute('aria-expanded', String(!isOpen));
    });
  });
}

/* GALLERY LIGHTBOX */

function initGalleryLightbox() {
  const galleryItems = document.querySelectorAll('.gallery-item');
  const lightbox = document.getElementById('lightbox');
  const lightboxImg = document.getElementById('lightbox-img');
  const closeBtn = document.querySelector('.lightbox-close');

  if (!galleryItems.length || !lightbox || !lightboxImg) return;

  function openLightbox(src, alt) {
    lightboxImg.src = src;
    lightboxImg.alt = alt || 'Gallery image';
    lightbox.classList.add('active');
    document.body.style.overflow = 'hidden';
    closeBtn?.focus();
  }

  function closeLightbox() {
    lightbox.classList.remove('active');
    document.body.style.overflow = '';
    lightboxImg.src = '';
  }

  galleryItems.forEach(item => {
    const img = item.querySelector('img');
    if (!img) return;
    item.setAttribute('role', 'button');
    item.tabIndex = 0;
    item.setAttribute('aria-label', `View larger: ${img.alt || 'Gallery image'}`);
    item.addEventListener('click', () => openLightbox(img.src, img.alt));
    item.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLightbox(img.src, img.alt); }
    });
  });

  lightbox.addEventListener('click', e => { if (e.target === lightbox) closeLightbox(); });
  closeBtn?.addEventListener('click', closeLightbox);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && lightbox.classList.contains('active')) closeLightbox();
  });
}

/* CONTACT FORM */

function initContactForm() {
  const form = document.getElementById('contact-form');
  if (!form) return;

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const submitBtn = form.querySelector('[type="submit"]');
    const original = submitBtn?.textContent || 'Send Message';
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Sending…'; }
    try {
      await new Promise(r => setTimeout(r, 1500));
      showToast('Thank you! Your message has been sent. We will be in touch shortly.', 'success', 6000);
      form.reset();
    } catch {
      showToast('Sorry, something went wrong. Please try again or call us directly.', 'danger', 6000);
    } finally {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = original; }
    }
  });
}

/* ADMISSIONS FORM */

function initAdmissionsForm() {
  const form = document.getElementById('admissions-form');
  if (!form) return;

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const submitBtn = form.querySelector('[type="submit"]');
    const original = submitBtn?.textContent || 'Submit Enquiry';
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Submitting…'; }
    try {
      await new Promise(r => setTimeout(r, 1500));
      showToast('Enquiry submitted! Our admissions team will contact you within 2 working days.', 'success', 8000);
      form.reset();
    } catch {
      showToast('Submission failed. Please call us directly or try again.', 'danger', 6000);
    } finally {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = original; }
    }
  });
}

/* SMOOTH SCROLL */

function initSmoothScroll() {
  document.querySelectorAll('a[href^="#"]').forEach(anchor => {
    anchor.addEventListener('click', function (e) {
      const href = this.getAttribute('href');
      if (!href || href === '#' || href.startsWith('#/')) return;
      const target = document.getElementById(href.substring(1));
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (history.pushState) history.pushState(null, '', href);
      target.focus({ preventScroll: true });
    });
  });
}

/* COPYRIGHT YEAR */

function setCopyrightYear() {
  document.querySelectorAll('#copyright-year').forEach(el => {
    el.textContent = new Date().getFullYear();
  });
}

/* TOAST NOTIFICATIONS */

window.showToast = function (message, type = 'info', duration = 3000) {
  if (!document.body) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => window.showToast(message, type, duration), { once: true });
    }
    return;
  }

  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-atomic', 'true');
    document.body.appendChild(container);
  }

  // The same message already on screen is not added again: its timer just starts over.
  const key = `${type}|${message}`;
  const same = Array.from(container.children).find(t => t.dataset.key === key && !t.classList.contains('hide'));
  if (same) { same.restartTimer(duration); return; }

  const toast = document.createElement('div');
  toast.dataset.key = key;
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', type === 'danger' ? 'alert' : 'status');

  // Public pages (styles.css) get the drawn design with a close button.
  // The signed-in portals keep their own toast layout and styles.
  const isPublicPage = !!document.querySelector('link[href*="styles.css"]');
  const msg = document.createElement('span');
  msg.textContent = message;

  if (isPublicPage) {
    const svg = d => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const shapes = {
      success: '<circle cx="10" cy="10" r="8.2"/><path d="M6.4 10.3l2.4 2.4 4.8-5"/>',
      danger:  '<circle cx="10" cy="10" r="8.2"/><path d="M10 5.8v5M10 14v.1"/>',
      warning: '<path d="M10 2.8l8 14H2z"/><path d="M10 8v3.8M10 14.3v.1"/>',
      info:    '<circle cx="10" cy="10" r="8.2"/><path d="M10 9.2v5M10 6v.1"/>'
    };
    const icon = document.createElement('span');
    icon.className = 'toast-icon';
    icon.innerHTML = svg(shapes[type] || shapes.info);
    msg.className = 'toast-body';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Dismiss notification');
    close.innerHTML = svg('<path d="M4 4l12 12M16 4L4 16"/>');
    close.addEventListener('click', () => toast.restartTimer(0));
    toast.append(icon, msg, close);
  } else {
    const icons = { success: '✓', danger: '✕', warning: '⚠', info: 'ℹ' };
    const lucideIcons = { success: 'circle-check', danger: 'circle-x', warning: 'triangle-alert', info: 'info' };
    if (window.lucide && lucideIcons[type]) {
      // Pages that load the Lucide icon library get a drawn icon.
      const holder = document.createElement('span');
      holder.style.cssText = 'display:inline-flex;flex-shrink:0;align-items:center;align-self:flex-start;height:1.45em;';
      holder.innerHTML = `<i data-lucide="${lucideIcons[type]}" aria-hidden="true" style="width:18px;height:18px;"></i>`;
      toast.appendChild(holder);
    } else if (icons[type]) {
      const icon = document.createElement('span');
      icon.textContent = icons[type];
      icon.style.cssText = 'font-size:1.1em;flex-shrink:0;';
      toast.appendChild(icon);
    }
    toast.appendChild(msg);
  }

  container.appendChild(toast);
  if (window.lucide) window.lucide.createIcons();
  requestAnimationFrame(() => toast.classList.add('show'));

  let timer;
  toast.restartTimer = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      toast.classList.remove('show');
      toast.classList.add('hide');
      setTimeout(() => toast.parentNode && toast.remove(), 350);
    }, ms);
  };
  if (isPublicPage) {
    // Reading it should not make it disappear.
    toast.addEventListener('mouseenter', () => clearTimeout(timer));
    toast.addEventListener('mouseleave', () => toast.restartTimer(duration));
  }
  toast.restartTimer(duration);
};

/* LOADING INDICATOR */

window.showLoading = function (elementId, message = 'Loading…') {
  const el = document.getElementById(elementId);
  if (el) {
    el.innerHTML = `
      <div style="text-align:center;padding:3rem;color:#6B7490;">
        <div style="width:36px;height:36px;border:3px solid #E2E4EC;border-top-color:#2451A8;
          border-radius:50%;animation:spin 0.8s linear infinite;margin:0 auto 1rem;"></div>
        <p style="margin:0;font-size:0.8125rem;">${message}</p>
      </div>`;
  }
};

window.hideLoading = function (elementId) {
  const el = document.getElementById(elementId);
  if (el) el.innerHTML = '';
};

/* RETRY HELPER */

window.retryOperation = async function (operation, maxRetries = 3) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await operation();
    } catch (error) {
      if (i === maxRetries - 1) throw error;
      await new Promise(r => setTimeout(r, 1000 * (i + 1)));
    }
  }
};

/* UTILITY FUNCTIONS */

function debounce(fn, delay) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn.apply(null, args), delay); };
}

function throttle(fn, limit) {
  let locked = false;
  return (...args) => {
    if (!locked) { fn.apply(null, args); locked = true; setTimeout(() => (locked = false), limit); }
  };
}

function announceToScreenReader(message, priority = 'polite') {
  const el = document.createElement('div');
  el.className = 'visually-hidden';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', priority);
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1000);
}

window.FahmidUtils = { debounce, throttle, announceToScreenReader };

/* KEYBOARD NAVIGATION */

function initKeyboardNavigation() {
  if (!document.body) return;
  document.body.addEventListener('keydown', () => document.body.classList.add('keyboard-nav'));
  document.body.addEventListener('mousedown', () => document.body.classList.remove('keyboard-nav'));
}

/* ONLINE / OFFLINE */

window.addEventListener('online', () => window.showToast?.('Connection restored', 'success', 3000));
window.addEventListener('offline', () => window.showToast?.('No internet connection — some features may be unavailable.', 'warning', 8000));

/* MAIN ENTRY POINT */

document.addEventListener('DOMContentLoaded', () => {

  if (document.body.classList.contains('pub')) { initPublicPage(); return; }

  setCopyrightYear();
  initKeyboardNavigation();

  try { initNavigation(); }            catch (e) {}
  try { initScrollProgress(); }        catch (e) {}
  try { initScrollReveal(); }          catch (e) {}
  try { initTypingHeadline(); }        catch (e) {}
  try { initHeroParallax(); }          catch (e) {}
  try { initCardTilt(); }              catch (e) {}
  try { initCountUp(); }               catch (e) {}
  try { initTestimonialMarquee(); }    catch (e) {}
  try { initFAQ(); }                   catch (e) {}
  try { initGalleryLightbox(); }       catch (e) {}
  try { initContactForm(); }           catch (e) {}
  try { initAdmissionsForm(); }        catch (e) {}
  try { initSmoothScroll(); }          catch (e) {}

  if (typeof lucide !== 'undefined') lucide.createIcons();

});
/* ===== Public homepage ===== */
/* The five pictures under the pour, built as solid objects in one small WebGL canvas.
   Returns null without WebGL, and the flat pictures stay. */
function publicSolids(set, arts) {
  var can = document.createElement('canvas'), gl = can.getContext('webgl', { antialias: true });
  if (!gl) return null;
  can.className = 'p-solids'; can.setAttribute('aria-hidden', 'true');
  var prog = gl.createProgram();
  function shader(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s); }
  shader(gl.VERTEX_SHADER, 'attribute vec3 p,n,c;attribute vec2 u;uniform mat4 m,r;varying vec3 vn,vc;varying vec2 vu;void main(){vn=(r*vec4(n,0.)).xyz;vc=c;vu=u;gl_Position=m*vec4(p,1.);}');
  shader(gl.FRAGMENT_SHADER, 'precision mediump float;uniform sampler2D t;uniform float x;varying vec3 vn,vc;varying vec2 vu;void main(){vec3 N=normalize(vn),L=normalize(vec3(-.45,.6,.66));vec3 base=mix(vc,texture2D(t,vu).rgb,x);float d=max(dot(N,L),0.),s=pow(max(dot(reflect(-L,N),vec3(0.,0.,1.)),0.),24.);gl_FragColor=vec4(base*(.48+.62*d)+s*.22,1.);}');
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog); gl.enable(gl.DEPTH_TEST);
  var loc = {};
  ['p', 'n', 'c', 'u'].forEach(function (a) { loc[a] = gl.getAttribLocation(prog, a); gl.enableVertexAttribArray(loc[a]); });
  ['m', 'r', 'x'].forEach(function (a) { loc[a] = gl.getUniformLocation(prog, a); });
  set.appendChild(can); set.classList.add('p-solid');

  /* ── shapes: each vertex is position, normal, colour, texture point ── */
  function rgb(h) { return [1, 3, 5].map(function (i) { return parseInt(h.slice(i, i + 2), 16) / 255; }); }
  function tri(out, a, b, c) { [a, b, c].forEach(function (v) { out.push.apply(out, v); }); }
  function quad(out, a, b, c, d) { tri(out, a, b, c); tri(out, a, c, d); }
  function box(out, x, y, z, w, h, d, col) {
    var k = rgb(col);
    [[[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]], [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]]].forEach(function (f) {
      var v = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(function (s) {
        var p = [0, 1, 2].map(function (i) { return [x, y, z][i] + (f[0][i] + f[1][i] * s[0] + f[2][i] * s[1]) * [w, h, d][i] / 2; });
        return p.concat(f[0], k, [(s[0] + 1) / 2, (1 - s[1]) / 2]);
      });
      quad(out, v[0], v[1], v[2], v[3]);
    });
  }
  function ball(out, x, y, z, rx, ry, rz, colour) {
    function v(i, j) {
      var a = j / 32 * Math.PI * 2, b = i / 20 * Math.PI, n = [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)];
      return [x + n[0] * rx, y + n[1] * ry, z + n[2] * rz].concat(n, rgb(typeof colour === 'function' ? colour(i) : colour), [0, 0]);
    }
    for (var i = 0; i < 20; i++) for (var j = 0; j < 32; j++) quad(out, v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j + 1));
  }
  function slab(out, pts, z, depth, col, centre, edge) {   /* a flat outline given thickness */
    var mid = pts.reduce(function (m, p) { return [m[0] + p[0] / pts.length, m[1] + p[1] / pts.length]; }, [0, 0]);
    var k = rgb(col), kc = rgb(centre || col);
    pts.forEach(function (a, i) {
      var b = pts[(i + 1) % pts.length];
      [1, -1].forEach(function (s) {
        var h = z + s * depth / 2;
        tri(out, [mid[0], mid[1], h, 0, 0, s].concat(kc, [0, 0]), [a[0], a[1], h, 0, 0, s].concat(k, [0, 0]), [b[0], b[1], h, 0, 0, s].concat(k, [0, 0]));
      });
      var dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, n = [dy / l, -dx / l, 0], e = rgb(edge || col).concat([0, 0]);
      quad(out, [a[0], a[1], z + depth / 2].concat(n, e), [b[0], b[1], z + depth / 2].concat(n, e), [b[0], b[1], z - depth / 2].concat(n, e), [a[0], a[1], z - depth / 2].concat(n, e));
    });
  }
  function ring(out, inner, outer, col) {
    var k = rgb(col);
    function v(r, i, s) { var a = i / 64 * Math.PI * 2; return [Math.cos(a) * r, 0, Math.sin(a) * r, 0, s, 0].concat(k, [0, 0]); }
    for (var i = 0; i < 64; i++) quad(out, v(inner, i, 1), v(outer, i, 1), v(outer, i + 1, 1), v(inner, i + 1, 1));
  }
  function cone(out, x, z, r, h, col, sides) {
    var k = rgb(col);
    for (var i = 0; i < sides; i++) {
      var a = i / sides * Math.PI * 2, b = (i + 1) / sides * Math.PI * 2, m = (a + b) / 2, l = Math.hypot(h, r);
      var n = [Math.cos(m) * h / l, r / l, Math.sin(m) * h / l].concat(k, [0, 0]);
      tri(out, [x + Math.cos(a) * r, -0.55, z + Math.sin(a) * r].concat(n), [x, -0.55 + h, z].concat(n), [x + Math.cos(b) * r, -0.55, z + Math.sin(b) * r].concat(n));
    }
  }
  function mesh(build, tex) {
    var data = []; build(data);
    var buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    return { buf: buf, count: data.length / 11, tex: tex };
  }
  function letter(ch, face, ink) {
    var c = document.createElement('canvas'), g = c.getContext('2d'); c.width = c.height = 256;
    g.fillStyle = face; g.fillRect(0, 0, 256, 256); g.strokeStyle = ink; g.lineWidth = 12; g.strokeRect(24, 24, 208, 208);
    g.fillStyle = ink; g.font = '700 150px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, 128, 138);
    var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, c);
    gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  }

  /* ── the five objects, in the order of the figures ── */
  var abacus = [mesh(function (o) {
    [-0.88, 0.88].forEach(function (x) { box(o, x, 0, 0, 0.16, 1.92, 0.34, '#7a4222'); });
    [-0.88, 0.88].forEach(function (y) { box(o, 0, y, 0, 1.92, 0.16, 0.34, '#8c4d28'); });
    [['#c23b3b', 3], ['#2f6fc4', 5], ['#d9a32a', 2], ['#2f9a6c', 4], ['#c23b3b', 6], ['#2f6fc4', 1]].forEach(function (row, r) {
      var y = 0.66 - r * 0.265;
      box(o, 0, y, 0, 1.6, 0.03, 0.03, '#c9c3b8');
      for (var i = 0; i < 9; i++) ball(o, -0.72 + i * 0.158 + (i >= row[1] ? 0.176 : 0), y, 0, 0.075, 0.118, 0.118, row[0]);
    });
  })];
  var saturn = [mesh(function (o) {
    var bands = ['#e9c98d', '#d8ae72', '#f3dca6', '#c9925a', '#ecd09a', '#b97f4b'];
    ball(o, 0, 0, 0, 0.62, 0.6, 0.62, function (i) { return bands[Math.floor(i / 2) % 6]; });
    ring(o, 0.76, 0.9, '#c7a574'); ring(o, 0.92, 1.09, '#eed7a8');
    ball(o, -0.8, 0.6, -0.1, 0.11, 0.11, 0.11, '#c99a68');
  })];
  function wing(side) {
    return mesh(function (o) {
      [[[[0, 0.1], [0.3, 0.55], [0.66, 0.82], [0.98, 0.76], [1.03, 0.5], [0.86, 0.17], [0.5, 0], [0.08, -0.02]], '#a81f3a'],
        [[[0.05, -0.04], [0.45, -0.07], [0.76, -0.28], [0.78, -0.62], [0.56, -0.8], [0.3, -0.7], [0.11, -0.4]], '#8f1d42']].forEach(function (w, k) {
        var pts = w[0].map(function (p) { return [p[0] * side, p[1]]; }); if (side < 0) pts.reverse();
        var mid = pts.reduce(function (m, p) { return [m[0] + p[0] / pts.length, m[1] + p[1] / pts.length]; }, [0, 0]);
        var inner = pts.map(function (p) { return [mid[0] + (p[0] - mid[0]) * 0.83, mid[1] + (p[1] - mid[1]) * 0.83]; });
        slab(o, pts, k * -0.02, 0.05, '#2a1018');
        slab(o, inner, k * -0.02, 0.075, k ? '#c23a3a' : '#dd5522', '#ffc24a', w[1]);
      });
    });
  }
  var butterfly = [wing(1), wing(-1), mesh(function (o) {
    ball(o, 0, -0.12, 0.02, 0.07, 0.46, 0.08, '#24111a'); ball(o, 0, 0.38, 0.02, 0.1, 0.1, 0.1, '#24111a');
    [-1, 1].forEach(function (s) { for (var i = 1; i < 9; i++) ball(o, s * i * 0.032, 0.42 + i * 0.052, 0.02, 0.018, 0.028, 0.018, '#24111a'); ball(o, s * 0.29, 0.86, 0.02, 0.045, 0.045, 0.045, '#24111a'); });
  })];
  var highlands = [mesh(function (o) {
    var disc = []; for (var i = 0; i < 48; i++) { var a = i / 48 * Math.PI * 2; disc.push([Math.cos(a), Math.sin(a)]); }
    var base = []; slab(base, disc, 0, 0.18, '#1d4a5a', '#1d4a5a', '#8a5a3c');
    for (var j = 0; j < base.length; j += 11) {   /* lay the disc flat */
      var y = base[j + 1], z = base[j + 2], ny = base[j + 4], nz = base[j + 5];
      base[j + 1] = -0.64 + z; base[j + 2] = -y; base[j + 4] = nz; base[j + 5] = -ny;
    }
    for (var q = 0; q < base.length; q++) o.push(base[q]);
    cone(o, -0.45, -0.35, 0.5, 0.95, '#8d6a86', 7); cone(o, 0.12, -0.55, 0.42, 1.2, '#b9848a', 7); cone(o, 0.55, -0.2, 0.42, 0.8, '#6c6488', 6);
    cone(o, -0.55, 0.22, 0.35, 0.5, '#35566f', 6); cone(o, 0.62, 0.33, 0.31, 0.42, '#24485c', 5);
    var path = [[0.02, -0.12], [-0.1, 0.14], [0.16, 0.38], [-0.02, 0.62], [0.12, 0.92]];
    var up = [0, 1, 0].concat(rgb('#f3dca0'), [0, 0]);
    for (var r = 0; r < path.length - 1; r++) {
      var p = path[r], n = path[r + 1], w1 = 0.035 + r * 0.025, w2 = w1 + 0.025;
      quad(o, [p[0] - w1, -0.54, p[1]].concat(up), [p[0] + w1, -0.54, p[1]].concat(up), [n[0] + w2, -0.54, n[1]].concat(up), [n[0] - w2, -0.54, n[1]].concat(up));
    }
    ball(o, -0.32, 0.72, -0.55, 0.2, 0.2, 0.2, '#fff2c9');
  })];
  function block(ch, face, side, ink, x, y) {
    var tex = letter(ch, face, ink);
    return [mesh(function (o) { box(o, x, y, 0, 0.82, 0.82, 0.82, side); }), mesh(function (o) {
      var all = []; box(all, x, y, 0, 0.822, 0.822, 0.822, side);
      for (var i = 0; i < 66; i++) o.push(all[i]);   /* the front face carries the letter */
    }, tex)];
  }
  var blocks = [].concat(block('A', '#f7d88f', '#d99a3a', '#8f5512', -0.46, -0.48), block('B', '#a9d3f5', '#3d7fc0', '#154a80', 0.46, -0.48), block('C', '#bfe6b4', '#4c9a5c', '#1f6a35', 0, 0.36));

  /* ── placing and turning them ── */
  function mul(a, b) {
    var o = new Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  }
  function rx(a) { var c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; }
  function ry(a) { var c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; }
  function rz(a) { var c = Math.cos(a), s = Math.sin(a); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
  /* camera five units back, narrow lens */
  var lens = [3.9, 0, 0, 0, 0, 3.9, 0, 0, 0, 0, -1.571, -1, 0, 0, -5.14, 0];
  var up = arts.map(function () { return 0; }), shots = [], places = [], dpr = 1, last = 0;
  function paint(part, model, turnOnly) {
    gl.bindBuffer(gl.ARRAY_BUFFER, part.buf);
    [['p', 3, 0], ['n', 3, 12], ['c', 3, 24], ['u', 2, 36]].forEach(function (a) { gl.vertexAttribPointer(loc[a[0]], a[1], gl.FLOAT, false, 44, a[2]); });
    gl.uniformMatrix4fv(loc.m, false, mul(lens, model)); gl.uniformMatrix4fv(loc.r, false, turnOnly);
    gl.uniform1f(loc.x, part.tex ? 1 : 0);
    if (part.tex) gl.bindTexture(gl.TEXTURE_2D, part.tex);
    gl.drawArrays(gl.TRIANGLES, 0, part.count);
  }
  return {
    fit: function () {
      dpr = Math.min(devicePixelRatio || 1, 2);
      var W = set.clientWidth, H = set.clientHeight;
      can.width = Math.round(W * 1.16 * dpr); can.height = Math.round(H * 1.16 * dpr);
      places = arts.map(function (f) {
        var w = f.offsetWidth, h = f.firstElementChild.offsetHeight;
        return { x: f.offsetLeft + w / 2 + W * 0.08, y: f.offsetTop + h / 2 + H * 0.08, s: Math.max(w, h) * 1.08, d: parseFloat(getComputedStyle(f).getPropertyValue('--d')) || 0 };
      });
      shots = [];
    },
    shot: function (i) { return shots[i]; },
    draw: function (t) {
      var dt = Math.min(0.05, Math.max(0, t - last)); last = t;
      var mx = +set.closest('.p-deep').style.getPropertyValue('--mx') || 0, my = +set.closest('.p-deep').style.getPropertyValue('--my') || 0;
      gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, can.width, can.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      [abacus, saturn, butterfly, highlands, blocks].forEach(function (parts, i) {
        var at = places[i]; if (!at) return;
        var goal = arts[i].classList.contains('p-up') ? 1 : 0;
        up[i] += (goal - up[i]) * Math.min(1, dt * (5 - i * 0.45));
        if (up[i] < 0.02) return;
        var e = up[i], size = at.s * dpr * (0.55 + 0.45 * e);
        var cx = (at.x + mx * at.d) * dpr, cy = (at.y + my * at.d + (1 - e) * 110 + Math.sin(t * 0.9 + i * 1.7) * 6) * dpr;
        gl.viewport(Math.round(cx - size / 2), Math.round(can.height - cy - size / 2), Math.round(size), Math.round(size));
        gl.clear(gl.DEPTH_BUFFER_BIT);
        var yaw = Math.sin(t * 0.55 + i * 1.3) * [0.55, 0.3, 0.45, 0.7, 0.5][i] + mx * 0.9 - (1 - e) * 2.6;
        var turn = mul(rx([0.2, 0.3, 0.2, 0.42, 0.3][i] + my * 0.5), ry(yaw));
        if (i === 1) turn = mul(mul(rz(0.3), rx(0.42 + my * 0.5)), ry(yaw));
        var view = turn.slice(); view[14] = -5;
        parts.forEach(function (part, k) {
          if (i === 2 && k < 2) {   /* wings beat about the body */
            var beat = ry((k ? 1 : -1) * (0.45 + Math.sin(t * 3.2) * 0.38));
            paint(part, mul(view, beat), mul(turn, beat));
          } else paint(part, view, turn);
        });
        if (!shots[i] && e > 0.98) {
          var s = document.createElement('canvas'); s.width = s.height = 200;
          s.getContext('2d').drawImage(can, cx - size / 2, cy - size / 2, size, size, 0, 0, 200, 200);
          shots[i] = s.toDataURL();
        }
      });
    }
  };
}

function publicIcon(d) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + d + '"/></svg>'; }

function publicWordmark() {
  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches, mouse = matchMedia('(pointer: fine)').matches;
  var $ = function (q) { return document.querySelector(q); };
  var all = function (q) { return [].slice.call(document.querySelectorAll(q)); };
  /* FAHMID spells itself, jumps together, rests, repeats */
  var letters = all('.p-wordmark span'), timer = 0;
  function spell() {
    if (letters.some(function (l) { return l.getAnimations().length; })) return;
    var up = 'translateY(-' + innerWidth * 0.085 + 'px)';
    letters.forEach(function (l, i) {
      l.animate([{ transform: 'none' }, { transform: up + ' scale(.96,1.06)', color: '#fff', offset: 0.45 }, { transform: up, color: '#fff', offset: 0.6 }, { transform: 'none' }], { duration: 750, delay: i * 420, easing: 'cubic-bezier(.3,.7,.3,1)' });
      l.animate([
        { transform: 'none' }, { transform: 'translateY(6%) scale(1.12,.82)', offset: 0.14 },
        { transform: up + ' scale(.92,1.1) rotate(' + (i % 2 ? 6 : -6) + 'deg)', color: '#fff', offset: 0.42 },
        { transform: up, color: '#ff6b75', offset: 0.62 }, { transform: 'translateY(4%) scale(1.1,.86)', offset: 0.8 },
        { transform: 'translateY(-1.5vw)', offset: 0.9 }, { transform: 'none' }
      ], { duration: 1500, delay: 3200 + i * 45 });
    });
  }
  if (!calm) new IntersectionObserver(function (x) {
    clearInterval(timer);
    if (x[0].isIntersecting) { spell(); timer = setInterval(spell, 30000); }
  }, { threshold: 0.6 }).observe($('.p-wordmark'));
  $('.p-wordmark').addEventListener('click', function () { if (!calm) spell(); });

  /* 3D wordmark */
  var mark = $('.p-wordmark div');
  function turn(x, y) { if (!calm) { mark.style.setProperty('--ry', x * 14 + 'deg'); mark.style.setProperty('--rx', 18 - y * 10 + 'deg'); } }
  addEventListener('deviceorientation', function (e) { if (e.gamma !== null) turn(Math.max(-1, Math.min(1, e.gamma / 30)), Math.max(-1, Math.min(1, (e.beta - 45) / 30))); });
  if (mouse && !calm) addEventListener('pointermove', function (e) { turn(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1); });
}

/* About hero: the sign-in photographs, with the same hold and cross-fade */
function publicSlides() {
  var slides = [].slice.call(document.querySelectorAll('.p-slides img'));
  var still = matchMedia('(prefers-reduced-motion: reduce)'), shown = 0, cursor = 0, timer = 0, busy = false;
  if (slides.length < 2 || (navigator.connection && navigator.connection.saveData)) return;
  function schedule() { clearTimeout(timer); if (!document.hidden && !still.matches) timer = setTimeout(next, 6000); }
  function next() {
    if (busy) return;
    busy = true; cursor = (cursor + 1) % slides.length;
    if (cursor === shown) cursor = (cursor + 1) % slides.length;
    var img = slides[cursor];
    if (!img.getAttribute('src') || (img.complete && !img.naturalWidth)) { img.srcset = img.dataset.srcset || img.srcset; img.src = img.dataset.src || img.src; }
    img.decode().then(function () {
      slides.forEach(function (s) { s.classList.remove('is-prev'); });
      slides[shown].classList.replace('is-on', 'is-prev'); img.classList.add('is-on'); shown = cursor;
    }, function () {}).then(function () { busy = false; schedule(); });
  }
  document.addEventListener('visibilitychange', schedule);
  schedule();
}

/* A tiny pupil, ray-marched in its own small canvas, that hops along the mission and vision words */
function publicDoll(host) {
  var c = document.createElement('canvas'), gl = c.getContext('webgl');
  if (!gl) return;
  var spans = [];
  [].forEach.call(host.querySelectorAll('.p-sheet p'), function (p) {
    p.innerHTML = p.textContent.trim().split(/\s+/).map(function (w) { return '<span>' + w + '</span>'; }).join(' ');
    spans = spans.concat([].slice.call(p.children));
  });
  var pr = gl.createProgram();
  function sh(t, s) { var x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(pr, x); }
  sh(gl.VERTEX_SHADER, 'attribute vec2 a;varying vec2 v;void main(){v=a;gl_Position=vec4(a,0.,1.);}');
  sh(gl.FRAGMENT_SHADER, 'precision mediump float;varying vec2 v;uniform float yaw,air;' +
    'float cap(vec3 p,vec3 a,vec3 b,float r){vec3 d=p-a,e=b-a;return length(d-e*clamp(dot(d,e)/dot(e,e),0.,1.))-r;}' +
    'vec2 m(vec2 a,vec2 b){return a.x<b.x?a:b;}' +
    'vec2 map(vec3 p){float c=cos(yaw),s=sin(yaw);p.xz=mat2(c,-s,s,c)*p.xz;vec3 q=vec3(abs(p.x),p.y,p.z);' +
    'vec2 r=vec2(length(p-vec3(0,.42,0))-.3,1.);' +
    'r=m(r,vec2(max(length(p-vec3(0,.45,-.02))-.36,-(length(p-vec3(0,.39,.34))-.26)),2.));' +
    'r=m(r,vec2(cap(p,vec3(0,.16,-.03),vec3(0,.02,-.03),.27),2.));' +
    'float h=clamp((.12-p.y)/.55,0.,1.);r=m(r,vec2(max(length(p.xz)-(.18+.18*h),abs(p.y+.17)-.29),3.));' +
    'r=m(r,vec2(cap(q,vec3(.2,.02,0),vec3(.4,-.22+air*.5,.02),.07),3.));' +
    'r=m(r,vec2(cap(q,vec3(.13,-.45,0),vec3(.14,-.75+air*.18,air*.12),.08),4.));' +
    'r=m(r,vec2(length(q-vec3(.1,.44,.29))-.04,4.));return r;}' +
    'void main(){vec3 o=vec3(v.x*.72,v.y*.92,2.),d=vec3(0,0,-1);float t=0.;vec2 h;for(int i=0;i<44;i++){h=map(o+d*t);if(h.x<.004||t>4.)break;t+=h.x*.9;}' +
    'if(h.x>.02){gl_FragColor=vec4(0);return;}vec3 p=o+d*t;vec2 e=vec2(.004,0);vec3 n=normalize(vec3(map(p+e.xyy).x-map(p-e.xyy).x,map(p+e.yxy).x-map(p-e.yxy).x,map(p+e.yyx).x-map(p-e.yyx).x));' +
    'vec3 k=h.y<1.5?vec3(.55,.34,.22):h.y<2.5?vec3(.97,.97,.95):h.y<3.5?vec3(.09,.27,.5):vec3(.08,.08,.1);float l=max(dot(n,normalize(vec3(-.5,.6,.7))),0.);gl_FragColor=vec4(k*(.5+.62*l),1.);}');
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return;
  gl.useProgram(pr); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  var a = gl.getAttribLocation(pr, 'a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  var uy = gl.getUniformLocation(pr, 'yaw'), ua = gl.getUniformLocation(pr, 'air');
  c.className = 'p-doll'; c.setAttribute('aria-hidden', 'true'); c.width = 88; c.height = 112; gl.viewport(0, 0, 88, 112);
  host.appendChild(c);
  var at = 0, hop = null, land = 0, yaw = 0, frame = 0, n = spans.length;
  function goal() {
    var top = spans[0].getBoundingClientRect().top, end = spans[n - 1].getBoundingClientRect().bottom;
    return Math.round(Math.max(0, Math.min(1, (innerHeight * 0.6 - top) / Math.max(1, end - top))) * (n - 1));
  }
  function spot(i) { var r = spans[i].getBoundingClientRect(), o = host.getBoundingClientRect(); return { x: r.left - o.left + r.width / 2, y: r.top - o.top + r.height * 0.22 }; }
  function tick(now) {
    var want = goal();
    if (!hop && want !== at) {   /* one word at a time; a fast scroll becomes one long leap */
      var far = Math.abs(want - at) > 3;
      hop = { from: at, to: far ? want : at + (want > at ? 1 : -1), t: now, d: far ? 420 : 190 };
      spans[at].classList.remove('p-on');
    }
    var k = hop ? Math.min(1, (now - hop.t) / hop.d) : 0, a0 = spot(hop ? hop.from : at), b = hop ? spot(hop.to) : a0;
    var x = a0.x + (b.x - a0.x) * k, rise = Math.sin(Math.PI * k), y = a0.y + (b.y - a0.y) * k - rise * (16 + Math.min(70, Math.abs(b.y - a0.y) * 0.3 + Math.abs(b.x - a0.x) * 0.08));
    var face = hop ? Math.max(-0.9, Math.min(0.9, (b.x - a0.x) / 60)) : 0;
    yaw += (face - yaw) * 0.18;
    if (hop && k === 1) { at = hop.to; hop = null; land = now; }
    if (!hop) spans[at].classList.add('p-on');
    var squash = Math.max(0, 1 - (now - land) / 160) * 0.18;
    c.style.transform = 'translate(' + (x - 16) + 'px,' + (y - 37) + 'px) scale(' + (1 + squash) + ',' + (1 - squash) + ')';
    c.style.transformOrigin = '50% 100%';
    gl.uniform1f(uy, yaw); gl.uniform1f(ua, rise); gl.drawArrays(gl.TRIANGLES, 0, 3);
    frame = requestAnimationFrame(tick);
  }
  new IntersectionObserver(function (e) { cancelAnimationFrame(frame); if (e[0].isIntersecting) frame = requestAnimationFrame(tick); }).observe(host);
}

/* About page: one facility model. Boxes, sloped solids and balls are sorted back to front and painted
   on a single canvas. The viewer is always on the low-x, high-y side, which keeps the sorting simple. */
function publicRoom(canvas) {
  var ctx = canvas.getContext('2d'), kind = +canvas.dataset.room, solids = [], last = '', turn = 0.5, up = 1;
  var NAVY = '#16467f', DEEP = '#0d2c52', RED = '#b81f2d', GOLD = '#e0a92e', GREEN = '#2f8f62', WOOD = '#a9764a', DARK = '#7a4a2a', WHITE = '#f6f8fb', GLASS = '#a9d3ea';

  function solid(faces, colour) {
    var b = [1e9, -1e9, 1e9, -1e9, 1e9, -1e9];
    faces.forEach(function (f) { f.forEach(function (p) { for (var i = 0; i < 3; i++) { b[i * 2] = Math.min(b[i * 2], p[i]); b[i * 2 + 1] = Math.max(b[i * 2 + 1], p[i]); } }); });
    solids.push({ f: faces, c: colour, b: b });
  }
  /* a box: corner x, y, z then width, depth, height */
  function box(x, y, z, w, d, h, c) {
    var X = x + w, Y = y + d, Z = z + h;
    solid([
      [[x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z]],
      [[x, Y, z], [x, Y, Z], [X, Y, Z], [X, Y, z]],
      [[x, y, z], [x, y, Z], [x, Y, Z], [x, Y, z]]
    ], c);
  }
  function legs(x, y, z, w, d, h, c) { [[0, 0], [w - 4, 0], [0, d - 4], [w - 4, d - 4]].forEach(function (p) { box(x + p[0], y + p[1], z, 4, 4, h, c); }); }
  function ball(x, y, z, r, c) { solids.push({ ball: [x, y, z, r], c: c, b: [x - r, x + r, y - r, y + r, z - r, z + r] }); }
  /* windows on the right-hand wall */
  function windowOnRight(x, y) {
    box(x - 3, y, 46, 3, 62, 52, WHITE);
    [[4, 50], [33, 50], [4, 75], [33, 75]].forEach(function (p) { box(x - 4, y + p[0], p[1], 1, 25, 19, GLASS); });
  }
  function shell(floor) {
    box(0, 0, -14, 300, 300, 14, floor);
    box(0, 0, 0, 300, 10, 122, '#e9f1f9');
    box(290, 10, 0, 10, 290, 122, '#dbe6f2');
  }
  var i, j;
  if (kind === 0) {
    shell('#e4bd8b');
    box(58, 10, 38, 170, 3, 70, WOOD); box(64, 13, 44, 158, 1, 58, '#1f4d3d');
    [[76, 88, 64], [76, 76, 100], [76, 64, 46], [196, 88, 14], [172, 58, 34]].forEach(function (l) { box(l[0], 14, l[1], l[2], 1, 3, '#e9f2ec'); });
    windowOnRight(290, 70); windowOnRight(290, 180);
    box(24, 34, 0, 62, 34, 32, DARK); box(32, 42, 32, 24, 18, 3, WHITE); box(68, 46, 32, 9, 9, 12, RED);
    for (i = 0; i < 2; i++) for (j = 0; j < 3; j++) {
      var dx = 34 + j * 86, dy = 108 + i * 94;
      legs(dx, dy, 0, 56, 32, 28, DARK); box(dx, dy, 28, 56, 32, 5, WOOD);
      box(dx + 10 + (j % 2) * 10, dy + 8, 33, 20, 15, 2, [WHITE, '#f2c14e', '#bfe0f2'][(i + j) % 3]);
      legs(dx + 16, dy + 42, 0, 24, 24, 15, DEEP); box(dx + 16, dy + 42, 15, 24, 24, 4, NAVY); box(dx + 16, dy + 62, 19, 24, 4, 22, NAVY);
    }
  }
  if (kind === 1) {
    shell('#b98a5f');
    for (i = 0; i < 3; i++) {
      var sx = 14 + i * 92;
      box(sx, 10, 0, 76, 4, 112, '#5f3820'); box(sx, 14, 0, 4, 24, 112, DARK); box(sx + 72, 14, 0, 4, 24, 112, DARK);
      [0, 36, 72, 108].forEach(function (z) { box(sx + 4, 14, z, 68, 24, 4, DARK); });
      [4, 40, 76].forEach(function (z, row) {
        var at = sx + 6;
        for (j = 0; j < 7 && at < sx + 62; j++) {
          var wide = 7 + ((i + j + row) % 3) * 2, tall = 21 + ((i * 3 + j * 5 + row) % 4) * 3;
          box(at, 18, z, wide, 17, tall, [RED, NAVY, GOLD, GREEN, '#6b4c93'][(i + j * 2 + row) % 5]);
          at += wide + 1;
        }
      });
    }
    windowOnRight(290, 70); windowOnRight(290, 180);
    box(52, 92, 0, 184, 164, 2, '#2d6c8f'); box(62, 102, 2, 164, 144, 1, '#e8d9b5');
    legs(94, 134, 3, 104, 62, 27, DARK); box(90, 130, 30, 112, 70, 6, WOOD);
    box(118, 150, 36, 28, 32, 3, WHITE); box(147, 150, 36, 28, 32, 3, '#eef2f8'); box(177, 140, 36, 16, 22, 6, RED);
    box(100, 212, 3, 36, 32, 14, RED); box(160, 212, 3, 36, 32, 14, NAVY); box(234, 148, 0, 32, 36, 16, GREEN);
  }
  if (kind === 2) {
    box(0, 0, -14, 300, 300, 14, '#76b866');
    [[40, 46], [94, 46], [40, 100], [94, 100]].forEach(function (p) { box(p[0], p[1], 0, 7, 7, 70, NAVY); box(p[0], p[1], 77, 7, 7, 39, NAVY); });
    box(40, 46, 70, 61, 61, 7, WOOD);
    (function () {
      var a = [34, 40, 116], b = [107, 40, 116], c = [107, 113, 116], d = [34, 113, 116], t = [70.5, 76.5, 150];
      solid([[a, b, t], [b, c, t], [c, d, t], [d, a, t]], RED);
    })();
    /* the slide comes down towards the viewer; the ladder is on the side of the tower */
    function slope(x, w, y0, z0, y1, z1, thick, colour) {
      var a = [x, y0, z0], b = [x + w, y0, z0], c = [x + w, y1, z1], d = [x, y1, z1];
      solid([[a, b, c, d], [a, d, [x, y1, z1 - thick], [x, y0, z0 - thick]], [d, c, [x + w, y1, z1 - thick], [x, y1, z1 - thick]]], colour);
    }
    slope(48, 5, 107, 88, 200, 20, 16, '#d59a1c'); slope(53, 36, 107, 76, 200, 8, 6, '#f6c94f'); slope(89, 5, 107, 88, 200, 20, 16, GOLD);
    [54, 94].forEach(function (y) { var a = [1, y, 14], b = [40, y, 81], c = [40, y + 4, 81], d = [1, y + 4, 14]; solid([[a, b, c, d], [d, c, [40, y + 4, 73], [1, y + 4, 6]], [a, d, [1, y + 4, 6], [1, y, 6]]], WOOD); });
    for (i = 0; i < 4; i++) box(1 + i * 10, 58, i * 17 + 10, 9, 36, 5, GOLD);
    box(222, 60, 0, 12, 12, 46, DARK); ball(228, 66, 74, 32, GREEN);
    box(48, 222, 0, 8, 8, 100, NAVY); box(226, 222, 0, 8, 8, 100, NAVY); box(48, 222, 100, 186, 8, 7, NAVY);
    [[84, RED], [160, GOLD]].forEach(function (s) {
      box(s[0] + 3, 225, 30, 2, 2, 70, '#444c57'); box(s[0] + 33, 225, 30, 2, 2, 70, '#444c57'); box(s[0], 218, 25, 38, 16, 5, s[1]);
    });
    box(220, 140, 0, 62, 5, 9, WOOD); box(220, 145, 0, 5, 54, 9, WOOD); box(277, 145, 0, 5, 54, 9, WOOD); box(220, 199, 0, 62, 5, 9, WOOD); box(225, 145, 0, 52, 54, 4, '#ecd69c');
    box(240, 160, 4, 13, 13, 12, RED); ball(140, 168, 13, 13, RED);
  }
  if (kind === 3) {
    box(0, 0, -14, 300, 300, 14, '#d6d0c2');
    box(62, 42, 0, 168, 104, 82, '#f4efe3');
    (function () {   /* pitched roof */
      var x = 54, X = 238, y = 34, Y = 154, m = 94, a = [x, y, 82], b = [X, y, 82], c = [X, Y, 82], d = [x, Y, 82], r = [x, m, 128], s = [X, m, 128];
      solid([[r, s, c, d], [a, b, s, r], [a, r, d]], RED);
    })();
    box(132, 146, 0, 30, 2, 52, DARK); box(155, 148, 24, 3, 1, 4, GOLD);
    [76, 102, 176, 202].forEach(function (x) { box(x, 146, 30, 20, 2, 30, WHITE); box(x + 2, 148, 32, 16, 1, 26, GLASS); });
    [62, 106].forEach(function (y) { box(60, y, 30, 2, 22, 30, WHITE); box(59, y + 2, 32, 1, 18, 26, GLASS); });
    box(126, 150, 0, 42, 126, 2, '#b9b2a2');
    var post = function (x, y) { box(x, y, 0, 6, 6, 52, DEEP); };
    var railX = function (x, y, w) { box(x, y + 2, 16, w, 2, 4, NAVY); box(x, y + 2, 38, w, 2, 4, NAVY); };
    var railY = function (x, y, d) { box(x + 2, y, 16, 2, d, 4, NAVY); box(x + 2, y, 38, 2, d, 4, NAVY); };
    for (i = 0; i < 15; i++) { var x = 8 + i * 19.9; post(x, 8); if (i < 14) railX(x + 6, 8, 13.9); }
    for (i = 1; i < 15; i++) { var y = 8 + i * 19.4; post(8, y); post(286.6, y); railY(8, y - 13.4, 13.4); railY(286.6, y - 13.4, 13.4); }
    [27.9, 47.8, 67.7, 226.9, 246.8, 266.7].forEach(function (x) { post(x, 279.6); });
    [14, 33.9, 53.8].forEach(function (x) { railX(x, 279.6, 13.9); });
    [232.9, 252.8, 272.7].forEach(function (x) { railX(x, 279.6, 13.9); });
    railX(73.7, 279.6, 22.3); railX(213, 279.6, 13.9);
    [96, 196].forEach(function (x) { box(x, 274, 0, 17, 17, 74, RED); box(x - 2, 272, 74, 21, 21, 6, DEEP); });
    for (i = 0; i < 9; i++) box(115 + i * 9.4, 282, 4, 4, 3, 50 + Math.round(8 * Math.sin(Math.PI * i / 8)), NAVY);
    box(228, 196, 0, 44, 44, 54, '#e8f4fa'); box(227, 206, 20, 1, 24, 22, GLASS); box(223, 191, 54, 54, 54, 8, RED);
  }

  function shade(hex, k) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgb(' + [n >> 16, n >> 8 & 255, n & 255].map(function (v) { return Math.min(255, Math.round(v * k)); }).join(',') + ')';
  }
  /* paint order: A goes before B when A is wholly farther back (higher x), lower in y, or underneath */
  function behind(a, b) { return a[0] >= b[1] - 0.01 || a[3] <= b[2] + 0.01 || a[5] <= b[4] + 0.01; }
  var after = solids.map(function () { return []; }), waits = solids.map(function () { return 0; }), order = [], ready = [];
  solids.forEach(function (a, m) { solids.forEach(function (b, n) { if (m !== n && behind(a.b, b.b) && !behind(b.b, a.b)) { after[m].push(n); waits[n]++; } }); });
  waits.forEach(function (w, n) { if (!w) ready.push(n); });
  while (ready.length) { var n = ready.shift(); order.push(solids[n]); after[n].forEach(function (m) { if (!--waits[m]) ready.push(m); }); }
  solids.forEach(function (s) { if (order.indexOf(s) < 0) order.push(s); });

  function paint() {
    var yaw = (-66 + turn * 42) * Math.PI / 180, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(1.0), sp = Math.sin(1.0);
    var k = canvas.width / 470, eye = [sy * sp, cy * sp, cp];
    function at(p) {
      var x = p[0] - 150, y = p[1] - 150, z = p[2] > 0 ? p[2] * up : p[2];
      return [(235 + x * cy - y * sy) * k, (232 + (x * sy + y * cy) * cp - z * sp) * k];
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    /* soft shadow under the floor */
    ctx.save(); ctx.shadowColor = 'rgba(13,44,82,.28)'; ctx.shadowBlur = 26 * k; ctx.shadowOffsetY = 16 * k; ctx.fillStyle = '#c3ccd8';
    ctx.beginPath(); [[0, 0, -14], [300, 0, -14], [300, 300, -14], [0, 300, -14]].forEach(function (p, i) { var q = at(p); ctx[i ? 'lineTo' : 'moveTo'](q[0], q[1]); }); ctx.closePath(); ctx.fill(); ctx.restore();
    ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(1, 0.7 * k);
    order.forEach(function (s) {
      if (s.ball) {
        var q = at(s.ball), r = s.ball[3] * k, g = ctx.createRadialGradient(q[0] - r * 0.35, q[1] - r * 0.4, r * 0.1, q[0], q[1], r);
        g.addColorStop(0, shade(s.c, 1.45)); g.addColorStop(1, shade(s.c, 0.7));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, 7); ctx.fill(); return;
      }
      var mid = [(s.b[0] + s.b[1]) / 2, (s.b[2] + s.b[3]) / 2, (s.b[4] + s.b[5]) / 2];
      s.f.forEach(function (f) {
        var a = f[0], b = f[1], c = f[2];
        var u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        var nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0], len = Math.hypot(nx, ny, nz) || 1;
        var out = (a[0] - mid[0]) * nx + (a[1] - mid[1]) * ny + (a[2] - mid[2]) * nz < 0 ? -1 : 1;
        nx *= out / len; ny *= out / len; nz *= out / len;
        if (nx * eye[0] + ny * eye[1] + nz * eye[2] <= 0.001) return;   /* facing away */
        var colour = shade(s.c, 0.74 + 0.34 * Math.max(0, nz) + 0.16 * Math.max(0, ny));
        ctx.fillStyle = ctx.strokeStyle = colour;
        ctx.beginPath(); f.forEach(function (p, i) { var q = at(p); ctx[i ? 'lineTo' : 'moveTo'](q[0], q[1]); }); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = 'rgba(13,28,48,.16)'; ctx.stroke();
      });
    });
  }
  function size() {
    /* extra pixels so the picture stays sharp while it grows on the way out */
    var w = Math.min(1500, Math.round(canvas.clientWidth * Math.min(2, window.devicePixelRatio || 1) * 1.35));
    if (!w || w === canvas.width) return;
    canvas.width = w; canvas.height = Math.round(w * 0.8); paint();
  }
  size();
  return {
    box: canvas.parentNode,
    size: size,
    draw: function (t, rise) {
      var key = t.toFixed(2) + '|' + rise.toFixed(2);
      if (key === last) return;
      last = key; turn = t; up = Math.max(0.02, rise); paint();
    }
  };
}

/* About page: signboard, values, roped leadership cards, rooms and registration card */
function publicAbout() {
  var all = function (q, r) { return [].slice.call((r || document).querySelectorAll(q)); }, one = function (q) { return document.querySelector(q); };
  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var clamp = function (v) { return Math.max(0, Math.min(1, v)); };
  if (!calm) publicDoll(one('.p-letter'));

  var board = one('.p-sign-board'), past = one('.p-sign-old'), chapters = all('.p-chapters li'), shown = 0;
  function rename(n) {
    if (n === shown) return;
    shown = n;
    var name = chapters[n].dataset.name, earlier = [];
    chapters.slice(1, n).forEach(function (c) { var o = c.dataset.name; if (o !== name && earlier.indexOf(o) < 0) earlier.push(o); });
    if (n === chapters.length - 1) earlier.push('Fahmid Kiddies Academy');
    board.innerHTML = '<span>' + name + '</span>';
    past.innerHTML = earlier.map(function (e) { return '<li>' + e + '</li>'; }).join('');
    chapters.forEach(function (c, k) { c.classList.toggle('p-now', k === n); });
  }
  chapters[0].classList.add('p-now');

  /* rooms: each little building is one drawing on one canvas, so the page has four light pictures to move
     instead of hundreds of separate 3D panels */
  var models = all('.p-model').map(publicRoom);

  /* one scroll pass drives the sign, the value cards and the rooms; it reads positions, so any speed lands right */
  var vals = all('.p-vals li'), queued = 0;
  function scrolled() {
    queued = 0;
    var h = innerHeight, now = 0;
    chapters.forEach(function (c, k) { if (c.getBoundingClientRect().top < h * 0.55) now = k; });
    rename(now);
    if (calm) return;
    var end = scrollY + h >= document.documentElement.scrollHeight - 2;
    vals.forEach(function (li) { li.style.setProperty('--r', end ? 1 : clamp((h * 0.94 - li.getBoundingClientRect().top) / (h * 0.32)).toFixed(3)); });
    models.forEach(function (m) {
      var r = m.box.getBoundingClientRect();
      if (r.bottom < -h * 0.5 || r.top > h * 1.5) return;   /* far off screen: nothing to redraw */
      m.draw(clamp((h - r.top) / (h + r.height)), clamp((h - r.top) / (r.height * 0.9)));
    });
  }
  function queue() { if (!queued) queued = requestAnimationFrame(scrolled); }
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', function () { models.forEach(function (m) { m.size(); }); queue(); });
  scrolled();

  /* ropes join the cards; cursor, finger and phone tilt all push them the same way */
  var wall = one('.p-board'), svg = one('.p-ropes'), cards = [one('.p-note')].concat(all('.p-door')), regcard = one('.p-regcard');
  var aim = { x: 0, y: 0 }, pos = cards.map(function () { return { x: 0, y: 0, vx: 0, vy: 0 }; }), frame = 0, live = false;
  var ropes = [0, 1].map(function () {
    return [['#0006', 15, ''], ['#5e4020', 12, ''], ['#c3955c', 8, ''], ['#f1d5a2', 7, '2 9'], ['#7b5530', 7, '1 10']].map(function (s) {
      var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('stroke', s[0]); p.setAttribute('stroke-width', s[1]); if (s[2]) p.setAttribute('stroke-dasharray', s[2]);
      svg.appendChild(p); return p;
    });
  });
  function draw() {
    var o = wall.getBoundingClientRect(), r = cards.map(function (c) { var q = c.getBoundingClientRect(); return { x: q.left - o.left, y: q.top - o.top, w: q.width, h: q.height }; });
    var narrow = innerWidth <= 900;
    ropes.forEach(function (set, k) {
      var from = narrow ? r[k] : r[0], to = r[k + 1];
      var ax = from.x + from.w * (narrow ? 0.5 : (k ? 0.75 : 0.25)), ay = from.y + from.h - 10, bx = to.x + to.w / 2, by = to.y + 10;
      var sag = (by - ay) * 0.55, sway = pos[k + 1].vx * 9;
      var d = 'M' + ax + ' ' + ay + 'C' + (ax + sway) + ' ' + (ay + sag) + ' ' + (bx + sway) + ' ' + (by - sag) + ' ' + bx + ' ' + by;
      set.forEach(function (p, n) { p.setAttribute('d', d); if (!n) p.setAttribute('transform', 'translate(6 8)'); });
    });
  }
  function swing() {
    cards.forEach(function (c, k) {
      var p = pos[k], depth = k ? 22 : 12;
      p.vx = (p.vx + (aim.x * depth - p.x) * 0.05) * 0.88; p.vy = (p.vy + (aim.y * depth * 0.7 - p.y) * 0.05) * 0.88;
      p.x += p.vx; p.y += p.vy;
      c.style.transform = 'translate(' + p.x.toFixed(2) + 'px,' + p.y.toFixed(2) + 'px) rotate(' + ((k ? p.x * 0.12 : -1.5 + p.x * 0.2)).toFixed(2) + 'deg)';
    });
    draw();
    var moving = cards.some(function (c, k) {
      var p = pos[k], depth = k ? 22 : 12;
      return Math.abs(p.vx) + Math.abs(p.vy) > 0.02 || Math.abs(aim.x * depth - p.x) + Math.abs(aim.y * depth * 0.7 - p.y) > 0.1;
    });
    frame = live && moving ? requestAnimationFrame(swing) : 0;
  }
  function point(x, y) {
    if (calm) return;
    aim.x = Math.max(-1, Math.min(1, x)); aim.y = Math.max(-1, Math.min(1, y));
    if (live && !frame) frame = requestAnimationFrame(swing);
    var q = regcard.getBoundingClientRect();
    if (q.bottom > 0 && q.top < innerHeight) { regcard.style.setProperty('--tx', aim.x.toFixed(2)); regcard.style.setProperty('--ty', aim.y.toFixed(2)); }
  }
  var fromXY = function (x, y) { point(x / innerWidth * 2 - 1, y / innerHeight * 2 - 1); };
  addEventListener('pointermove', function (e) { fromXY(e.clientX, e.clientY); }, { passive: true });
  ['touchstart', 'touchmove'].forEach(function (t) { addEventListener(t, function (e) { fromXY(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true }); });
  var rest = null;
  function tilt(e) { if (e.gamma === null) return; if (!rest) rest = { g: e.gamma, b: e.beta }; point((e.gamma - rest.g) / 22, (e.beta - rest.b) / 22); }
  addEventListener('deviceorientation', tilt);
  if (window.DeviceOrientationEvent && DeviceOrientationEvent.requestPermission) wall.addEventListener('click', function () { DeviceOrientationEvent.requestPermission().catch(function () {}); }, { once: true });
  if (calm) { draw(); addEventListener('resize', draw); document.fonts.ready.then(draw); return; }
  new IntersectionObserver(function (e) { live = e[0].isIntersecting; cancelAnimationFrame(frame); frame = 0; if (live) swing(); }).observe(wall);
}

/* Contact page: copy buttons, the letter form, live office hours and the map */
function publicContact() {
  var one = function (q) { return document.querySelector(q); }, all = function (q) { return [].slice.call(document.querySelectorAll(q)); };

  function copy(text, done) {
    var fail = function () { done(false); };
    if (!navigator.clipboard) return fail();
    navigator.clipboard.writeText(text).then(function () { done(true); }, fail);
  }
  all('[data-copy]').forEach(function (b) {
    var label = b.textContent, timer;
    b.addEventListener('click', function () {
      copy(b.dataset.copy, function (ok) {
        b.textContent = ok ? 'Copied' : 'Could not copy';
        one('.p-copied').textContent = ok ? 'Copied ' + b.dataset.copy : '';
        clearTimeout(timer); timer = setTimeout(function () { b.textContent = label; }, 2200);
      });
    });
  });
  /* a tapped strip tears downwards, then hangs back in place; the link itself is never delayed */
  all('.p-tear').forEach(function (a) {
    a.addEventListener('click', function () { a.classList.remove('p-torn'); void a.offsetWidth; a.classList.add('p-torn'); });
    a.addEventListener('animationend', function () { a.classList.remove('p-torn'); });
  });

  var form = one('.p-paper'), posted = one('.p-posted'), wrong = one('.p-wrong'), message = '';
  function check() {
    var bad = [];
    ['name', 'email', 'message'].forEach(function (n) {
      var el = form.elements[n], ok = el.value.trim() !== '' && el.checkValidity();
      el.setAttribute('aria-invalid', !ok);
      if (!ok) bad.push({ el: el, say: { name: 'your name', email: 'a valid email address', message: 'your message' }[n] });
    });
    var chosen = form.querySelector('[name=topic]:checked'), topics = form.querySelector('.p-topics');
    topics.classList.toggle('p-missing', !chosen);
    if (!chosen) bad.splice(bad.length && bad[bad.length - 1].el.name === 'message' ? bad.length - 1 : bad.length, 0, { el: form.querySelector('[name=topic]'), say: 'what it is about' });
    wrong.textContent = bad.length ? 'Please add ' + bad.map(function (b) { return b.say; }).join(', ').replace(/, ([^,]*)$/, ' and $1') + '.' : '';
    if (bad.length) bad[0].el.focus();
    return !bad.length;
  }
  function send(via) {
    if (!check()) return;
    var v = function (n) { return form.elements[n].value.trim(); };
    var topic = form.querySelector('[name=topic]:checked').dataset.label;
    message = ['New enquiry from the Fahmid School website', '', 'Name: ' + v('name'), 'Phone: ' + (v('phone') || 'Not provided'), 'Email: ' + v('email'), 'Subject: ' + topic, '', 'Message:', v('message')].join('\n');
    var text = encodeURIComponent(message), app;
    if (via === 'whatsapp') { app = 'WhatsApp'; window.open('https://wa.me/2348061427297?text=' + text, '_blank', 'noopener'); }
    else if (via === 'email') { app = 'your email app'; location.href = 'mailto:fahmidschool@gmail.com?subject=' + encodeURIComponent('Website enquiry: ' + topic) + '&body=' + text; }
    else { app = 'your messages app'; location.href = 'sms:+2348061427297' + (/iPad|iPhone|iPod/.test(navigator.userAgent) ? '&' : '?') + 'body=' + text; }
    posted.style.minHeight = form.offsetHeight + 'px';
    form.hidden = true; posted.hidden = false;
    one('.p-posted-note').textContent = 'Your message is not sent yet. Press send in ' + app + '. If nothing opened, copy the message and send it to 0806 142 7297 or fahmidschool@gmail.com.';
    var h = posted.querySelector('h3'); h.focus({ preventScroll: true }); posted.scrollIntoView({ block: 'nearest' });
  }
  form.addEventListener('submit', function (e) { e.preventDefault(); send('email'); });
  all('.p-paper [data-via]').forEach(function (b) { if (b.type === 'button') b.addEventListener('click', function () { send(b.dataset.via); }); });
  form.addEventListener('input', function (e) {
    e.target.removeAttribute('aria-invalid');
    if (e.target.name === 'topic') form.querySelector('.p-topics').classList.remove('p-missing');
  });
  one('[data-back]').addEventListener('click', function () { posted.hidden = true; form.hidden = false; form.elements.message.focus(); });
  var again = one('[data-copy-message]');
  again.addEventListener('click', function () { copy(message, function (ok) { again.textContent = ok ? 'Copied' : 'Could not copy'; setTimeout(function () { again.textContent = 'Copy the message'; }, 2200); }); });

  /* office hours, always read in Lagos time whatever the visitor's clock says */
  function hours() {
    var part = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).forEach(function (p) { part[p.type] = p.value; });
    var day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(part.weekday), mins = part.hour * 60 + +part.minute, week = day > 0 && day < 6;
    /* public holidays with a fixed date; Eid and Easter move, so the note under the table covers them */
    var holiday = ['1/1', '1/5', '12/6', '1/10', '25/12', '26/12'].indexOf(+part.day + '/' + +part.month) > -1;
    var say = holiday ? 'Today is a public holiday. Please call before you come.'
      : week && mins >= 480 && mins < 960 ? 'Within office hours now, until 4:00 PM.'
      : week && mins < 480 ? 'Closed now. Opens at 8:00 AM today.'
      : day === 6 ? 'Saturday visits are by appointment.'
      : 'Closed now. Opens ' + (day >= 1 && day <= 4 ? 'tomorrow' : 'on Monday') + ' at 8:00 AM.';
    one('.p-open-now').textContent = say;
    all('.p-board-hours tr').forEach(function (r) { r.classList.toggle('p-today', +r.dataset.day === day); });
  }
  hours(); setInterval(hours, 60000);

  /* the map only takes over the finger or wheel after it is tapped */
  var shield = one('.p-shield'), map = one('.p-map');
  shield.addEventListener('click', function () { shield.hidden = true; one('.p-map iframe').focus(); });
  map.addEventListener('pointerleave', function () { shield.hidden = false; });
  new IntersectionObserver(function (e) { if (!e[0].isIntersecting) shield.hidden = false; }).observe(map);
}

function initPublicPage() {
  var toggle = document.getElementById('nav-toggle');
  var menu = document.getElementById('nav-mobile-menu');
  var shade = document.getElementById('nav-overlay');
  var rest = document.querySelectorAll('#main, .site-footer, #site-nav');
  function setMenu(open) {
    menu.classList.toggle('p-open', open);
    shade.classList.toggle('p-open', open);
    menu.inert = !open;
    rest.forEach(function (el) { el.inert = open; });
    document.body.style.overflow = open ? 'hidden' : '';
    toggle.setAttribute('aria-expanded', open);
    (open ? menu.querySelector('button, a') : toggle).focus();
  }
  if (toggle && menu && shade) {
    var close = document.createElement('button');
    close.className = 'p-menu-close';
    close.textContent = 'Close';
    close.onclick = function () { setMenu(false); };
    menu.prepend(close);
    menu.inert = true;
    toggle.onclick = function () { setMenu(true); };
    shade.onclick = close.onclick;
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && menu.classList.contains('p-open')) setMenu(false);
    });
    matchMedia('(min-width:1100px)').addEventListener('change', function (e) {
      if (e.matches && menu.classList.contains('p-open')) setMenu(false);
    });
  }
  var row = document.querySelector('.p-nav-inner');
  if (row) {
    var mark_ = document.createElement('i'), links = [].slice.call(row.querySelectorAll('.p-nav-links a, .p-nav-portal-link'));
    var here = row.querySelector('[aria-current]');
    mark_.className = 'p-glide'; mark_.setAttribute('aria-hidden', 'true'); row.prepend(mark_);
    var place = function (a) {
      if (!a || !a.offsetWidth) { mark_.style.opacity = 0; return; }
      var r = a.getBoundingClientRect(), o = row.getBoundingClientRect();
      mark_.style.opacity = 1; mark_.style.width = r.width + 'px'; mark_.style.transform = 'translateX(' + (r.left - o.left) + 'px)';
    };
    links.forEach(function (a) { a.addEventListener('pointerenter', function () { place(a); }); a.addEventListener('focus', function () { place(a); }); });
    row.addEventListener('pointerleave', function () { place(here); });
    row.addEventListener('focusout', function () { place(here); });
    addEventListener('resize', function () { place(here); });
    document.fonts.ready.then(function () { place(here); });
  }
  var year = document.getElementById('copyright-year');
  if (year) year.textContent = new Date().getFullYear();

  var $ = function (q) { return document.querySelector(q); };
  var all = function (q, r) { return [].slice.call((r || document).querySelectorAll(q)); };
  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var mouse = matchMedia('(pointer: fine)').matches;
  function add(tag, cls, parent) { var e = document.createElement(tag); e.className = cls; if (parent) parent.appendChild(e); return e; }
  function clamp(v) { return Math.max(0, Math.min(1, v)); }
  if (!$('.p-hero')) { publicSlides(); publicWordmark(); if ($('.p-letter')) publicAbout(); if ($('.p-notice')) publicContact(); return; }

  /* headlines rise word by word */
  all('main h2:not(.p-deep h2)').forEach(function (h) {
    h.innerHTML = h.textContent.trim().split(/\s+/).map(function (w, i) { return '<span class="p-word"><span style="transition-delay:' + i * 70 + 'ms">' + w + '</span></span>'; }).join(' ');
  });
  /* replay on the way down and on the way up */
  var reveals = all('main h2,.p-trust-item,.p-news-card');
  function reveal() {
    reveals.forEach(function (el) {
      var r = el.getBoundingClientRect(), on = r.top < innerHeight * 0.92 && r.bottom > 80;
      if (on === el.classList.contains('p-in')) return;
      el.classList.toggle('p-in', on);
      var n = el.querySelector('[data-target]'), start;
      if (on && n && !calm) requestAnimationFrame(function count(t) {
        start = start || t; var k = clamp((t - start) / 1200);
        n.textContent = Math.round(n.dataset.target * k * (2 - k)) + n.dataset.suffix;
        if (k < 1) requestAnimationFrame(count);
      });
    });
  }
  document.body.classList.add('p-ready');

  /* programmes: choose a stage, the right one opens */
  var programs = $('.p-program-cards'), cards = all('.p-program-card');
  var scrollChoice = 0;
  /* 0 while the cards arrive, 1 as they leave past the header; nothing is held in place */
  function through() { return clamp((220 - programs.getBoundingClientRect().top) / 300); }
  var sw = add('div', 'p-switch'); sw.innerHTML = '<button type="button">Nursery</button><button type="button">Primary</button><i aria-hidden="true"><b><span>Nursery</span><span>Primary</span></b></i>';
  var thumb = sw.querySelector('i'), words = thumb.firstChild;
  programs.before(sw);
  var share = 0, target = 0, from = 0, began = null, gliding = 0, sides = all('button', sw), descs = all('.p-program-card-desc');
  sides[0].onclick = function () { pick(0); }; sides[1].onclick = function () { pick(1); };
  var lean = cards.map(function () { return { x: 0, y: 0 }; });
  function photos_() {
    var wideScreen = innerWidth > 800;
    var w = wideScreen ? (programs.clientWidth - 8) * 2.6 / 3.6 : programs.clientWidth;
    var h = wideScreen ? programs.clientHeight : programs.clientHeight * 0.8;
    cards.forEach(function (c, k) {
      var img = c.querySelector('.p-program-card-bg img'), s = k ? share : 1 - share;
      if (!img) return;
      var iw = Math.round(w + 48) + 'px', ih = Math.round(h + 64) + 'px';
      if (img.style.width !== iw) img.style.width = iw;
      if (img.style.height !== ih) img.style.height = ih;
      var x = calm ? 0 : lean[k].x * 18, y = calm ? 0 : lean[k].y * 14 + (1 - s) * (k ? 20 : -20);
      img.style.transform = 'translate3d(calc(-50% + ' + x.toFixed(1) + 'px), calc(-50% + ' + y.toFixed(1) + 'px), 0)';
    });
  }
  cards.forEach(function (c, k) {
    c.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse') return;   /* a finger on the photo is scrolling, not aiming */
      var r = c.getBoundingClientRect();
      lean[k] = { x: 0.5 - (e.clientX - r.left) / r.width, y: 0.5 - (e.clientY - r.top) / r.height }; photos_();
    });
    ['pointerleave', 'pointercancel', 'pointerup'].forEach(function (n) {
      c.addEventListener(n, function (e) { if (n === 'pointerleave' || e.pointerType === 'touch') { lean[k] = { x: 0, y: 0 }; photos_(); } });
    });
  });
  function apply() {
    var wideScreen = innerWidth > 800;
    thumb.style.transform = 'translateX(' + share * 100 + '%)';
    words.style.transform = 'translateX(' + share * -50 + '%)';
    cards.forEach(function (c, k) {
      var s = k ? share : 1 - share;
      c.style.flexGrow = wideScreen ? 1 + s * 1.6 : s + 0.001;
      var shown = s > 0.5;   /* the words are either fully there or away, never half cut */
      descs[k].style.maxHeight = shown ? descs[k].scrollHeight + 'px' : '0px';
      descs[k].style.opacity = shown ? 1 : 0;
      descs[k].style.transform = shown || calm ? 'none' : 'translateY(16px)';
      var link = c.querySelector('.p-program-card-link');
      link.style.cssText = wideScreen ? '' : 'overflow:hidden;padding-block:0;max-height:' + (shown ? 48 : 0) + 'px;opacity:' + (shown ? 1 : 0);
    });
    photos_();
  }
  function glide(t) {
    began = began === null ? t : began;
    var k = calm ? 1 : clamp((t - began) / 620), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    share = from + (target - from) * e;
    apply();
    gliding = k < 1 ? requestAnimationFrame(glide) : 0;
  }
  function pick(v) {
    var m = clamp(v), was = target; target = m * m * (3 - 2 * m);   /* follows the scroll, not a switch */
    if (innerWidth <= 800 && innerHeight <= 700) target = Math.round(target);   /* short phones have no room to rest half open */
    sides.forEach(function (b, k) { b.setAttribute('aria-pressed', k === (target < 0.5 ? 0 : 1)); });
    if (target !== was) { from = share; began = null; }
    if (!gliding && share !== target) gliding = requestAnimationFrame(glide);
    else if (!gliding) apply();
  }
  cards.forEach(function (c, k) {
    c.addEventListener('click', function (e) { if (!e.target.closest('a')) { pick(k); } });
    c.addEventListener('focusin', function () { pick(k); });
  });

  /* six reasons: the photo changes with the reason being read */
  var list = $('.p-grid-3'), reasons = all('.p-feature-card'), stage = add('div', 'p-stage');
  list.before(stage);
  ['pupils/IMG_4611-960.webp', 'pupils/IMG_4612-960.webp', 'pupils/IMG_4613-960.webp', 'pupils/IMG_4615-960.webp', 'pupils/IMG_4617-960.webp', 'pupils/IMG_4620-960.webp'].forEach(function (src) {
    var im = add('img', '', stage); im.loading = 'lazy'; im.decoding = 'async'; im.alt = ''; im.src = 'images/' + src;
  });
  var photos = all('img', stage), now = -1;
  function reason(i) {
    if (i === now) return; now = i;
    reasons.forEach(function (r, k) { r.classList.toggle('p-active', k === i); });
    photos.forEach(function (p, k) { p.classList.toggle('p-active', k <= i); });
  }

  /* parents: a stack of notes to flick through */
  /* parents: a book of real paper pages (engine copied from paper.js) */
  var track = $('.p-testimonials-track'), notes = all('.p-testimonial-card');
  var seen = 0, leaves = [], papers = [], page = 0, inView = false, flip = 0, turner = null;
  if (!calm) {
    leaves = notes.map(function (n) { var l = add('div', 'p-leaf', track); l.appendChild(n); return l; });
    papers = leaves.map(function (l, k) {
      var paper = FahmidPage(l, notes[k], { tear: false, fit: false, fills: true, bounds: track.parentNode });
      paper.el.addEventListener('pointerup', function (e) { if (e.pointerType === 'touch' && paper.needsMotionPermission()) paper.askMotion(); });
      return paper;
    });
    var drg = null, last = notes.length - 1;
    var where = function (e) { return Math.max(0, Math.min(last, page - Math.max(-1, Math.min(1, (e.clientX - drg.x) / (track.offsetWidth * 0.9))))); };
    track.parentNode.addEventListener('pointerdown', function (e) { if (e.isPrimary && e.button <= 0) drg = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, on: false }; });
    addEventListener('pointermove', function (e) {
      if (!drg || e.pointerId !== drg.id) return;
      if (!drg.on) {
        var dx = Math.abs(e.clientX - drg.x), dy = Math.abs(e.clientY - drg.y);
        if (Math.max(dx, dy) < 8) return;
        if (dx <= dy * 1.2) { drg = null; return; }   /* up or down: the page scrolls */
        drg.on = true;
      }
      cancelAnimationFrame(flip); turnTo(where(e));
    });
    var release = function (e) {
      if (!drg || e.pointerId !== drg.id) return;
      if (!drg.on) { drg = null; return; }   /* a tap, or an up and down scroll */
      var dx = e.clientX - drg.x, flick = Math.abs(dx) > 30 && Math.abs(dx) / (e.timeStamp - drg.t) > 0.4;
      var go = e.type === 'pointerup' && (flick || Math.abs(dx) > track.offsetWidth * 0.22);
      drg = null;
      deal(go ? page + (dx < 0 ? 1 : -1) : page);
    };
    addEventListener('pointerup', release); addEventListener('pointercancel', release);
    track.tabIndex = 0; track.setAttribute('aria-label', 'Book of parent comments. Use the left and right arrow keys.');
    track.onkeydown = function (e) { if (e.key === 'ArrowRight') deal(page + 1); if (e.key === 'ArrowLeft') deal(page - 1); };
  }
  function size() {
    if (calm) return;
    var head = track.closest('section').querySelector('.p-section-header');
    var h = Math.max(200, Math.min(500, innerHeight - 80 - (head.offsetHeight || 0) - 130));
    track.style.height = h + 'px';
    notes.forEach(function (n, k) {
      n.style.height = h + 'px';
      var q = n.querySelector('.p-testimonial-quote'), f = 21;
      if (q) { q.style.fontSize = f + 'px'; while (f > 11 && n.scrollHeight > h) q.style.fontSize = --f + 'px'; }
      papers[k].repaint();
    });
  }
  function turnTo(f) {
    if (calm) return;
    seen = f;
    var last = notes.length - 1, desk = innerWidth > 800;
    track.style.transform = desk ? 'translateX(' + -50 * (1 - clamp(f)) + '%)' : '';
    papers.forEach(function (paper, k) {
      var t = k === last ? 0 : clamp(f - k);
      var gone = desk ? clamp(f - k - 1.5) * 2 : clamp((t - 0.7) / 0.3);
      var flat = !paper.on();
      paper.turn(t * Math.PI * 0.995);
      leaves[k].style.transform = flat ? 'rotateY(' + -180 * t + 'deg)' : '';
      leaves[k].style.zIndex = t <= 0 ? notes.length - k : t >= 1 ? k + 1 : 20;
      leaves[k].style.opacity = 1 - clamp(gone);
      paper.el.style.pointerEvents = k === page ? 'auto' : 'none';
    });
  }
  /* The book is turned by hand (swipe, arrow keys or the buttons); the page never holds the scroll.
     Each sheet is a live simulation, so only the open page and its neighbours run, and only on screen. */
  function idle() { papers.forEach(function (paper, k) { paper.sleep(!inView || Math.abs(k - page) > 1); }); }
  function deal(i) {
    i = Math.max(0, Math.min(notes.length - 1, i));
    var from = seen, began = null;
    page = i; idle(); if (turner) turner.label(); cancelAnimationFrame(flip);
    flip = requestAnimationFrame(function step(t) {
      began = began === null ? t : began;
      var k = clamp((t - began) / 520);
      turnTo(from + (i - from) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) flip = requestAnimationFrame(step);
    });
  }
  if (!calm) {
    var controls = add('div', 'p-book-nav'), prev = add('button', '', controls), next = add('button', '', controls);
    prev.type = next.type = 'button'; prev.innerHTML = publicIcon('M19 12H5M11 6l-6 6 6 6'); next.innerHTML = publicIcon('M5 12h14M13 6l6 6-6 6');
    prev.setAttribute('aria-label', 'Previous comment'); next.setAttribute('aria-label', 'Next comment');
    prev.onclick = function () { deal(page - 1); }; next.onclick = function () { deal(page + 1); };
    track.parentNode.after(controls);
    turner = { label: function () { prev.disabled = page === 0; next.disabled = page === notes.length - 1; } };
    turner.label();
    new IntersectionObserver(function (x) { inView = x[0].isIntersecting; idle(); }, { rootMargin: '200px 0px' }).observe(track.parentNode);
  }

  /* news: the photo follows the cursor */
  var peek = add('img', 'p-peek', document.body); peek.alt = '';
  if (mouse) all('.p-news-card').forEach(function (c) {
    c.onpointerenter = function () { peek.src = c.querySelector('img').src; peek.classList.add('p-on'); };
    c.onpointerleave = function () { peek.classList.remove('p-on'); };
  });

  /* gallery: two drifting rows that react to scrolling and dragging */
  var grid = $('.p-gallery-grid-home'), items = all('.p-gallery-item', grid), river = add('div', 'p-river');
  var box = $('#lightbox'), big = $('#lightbox-img'), shut = box.querySelector('button'), at = 0, last, moved = false;
  function show(i) { at = (i + items.length) % items.length; var im = items[at].querySelector('img'); big.src = im.dataset.full || im.src; big.alt = im.alt; box.classList.add('p-active'); document.body.style.overflow = 'hidden'; }
  function hide() { box.classList.remove('p-active'); document.body.style.overflow = ''; if (last) last.focus(); }
  var rows = [0, 1].map(function (r) {
    var el = add('div', 'p-row', river);
    for (var i = 0; i < 12; i++) (function (n, copy) {
      var f = items[n].cloneNode(true); el.appendChild(f);
      f.setAttribute('role', 'button'); f.tabIndex = copy || r ? -1 : 0; if (copy || r) f.setAttribute('aria-hidden', 'true');
      f.onclick = function () { if (!moved) { last = f; show(n); shut.focus(); } };
      f.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); moved = false; f.click(); } };
    })((i + r * 3) % 6, i >= 6);
    return { el: el, x: r ? 400 : 0, dir: r ? -1 : 1 };
  });
  grid.replaceWith(river);
  var pause = add('button', 'p-pause'), paused = calm, boost = 0, way = 1, drag = null, held = false, visible = false;
  pause.type = 'button'; river.after(pause);
  function label() { pause.innerHTML = publicIcon(paused ? 'M8 5.5v13l10-6.5z' : 'M9 6v12M15 6v12'); pause.setAttribute('aria-label', paused ? 'Play photos' : 'Pause photos'); pause.title = paused ? 'Play photos' : 'Pause photos'; }
  pause.onclick = function () { paused = !paused; label(); }; label();
  river.onpointerdown = function (e) { drag = e.clientX; moved = false; };
  addEventListener('pointermove', function (e) { if (drag === null) return; var d = e.clientX - drag; if (Math.abs(d) > 4) moved = true; if (moved) { drag = e.clientX; rows.forEach(function (r) { r.x -= d; }); } });
  addEventListener('pointerup', function () { drag = null; });
  addEventListener('pointercancel', function () { drag = null; });
  river.onmouseenter = function () { held = true; }; river.onmouseleave = function () { held = false; };
  new IntersectionObserver(function (x) { visible = x[0].isIntersecting; }).observe(river);
  (function drift() {
    if (visible) rows.forEach(function (r) {
      if (!paused && !held && drag === null && !box.classList.contains('p-active')) r.x += r.dir * way * (0.6 + boost);
      var half = r.el.scrollWidth / 2; r.x = ((r.x % half) + half) % half;
      r.el.style.transform = 'translateX(' + -r.x + 'px)';
    });
    boost *= 0.94; requestAnimationFrame(drift);
  })();
  box.onclick = function (e) { if (e.target === big) show(at + (e.offsetX > big.width / 2 ? 1 : -1)); else hide(); };
  var sx = 0;
  box.ontouchstart = function (e) { sx = e.touches[0].clientX; };
  box.ontouchend = function (e) { var d = e.changedTouches[0].clientX - sx; if (Math.abs(d) > 50) { e.preventDefault(); show(at + (d < 0 ? 1 : -1)); } };
  box.onkeydown = function (e) { if (e.key === 'Escape') hide(); if (e.key === 'ArrowLeft') show(at - 1); if (e.key === 'ArrowRight') show(at + 1); if (e.key === 'Tab') { e.preventDefault(); shut.focus(); } };

  /* one scroll handler drives every section */
  /* hero: scrolling pours the school blue into the screen; words under the surface bend like words in a glass */
  var pour = (function () {
    var box = $('.p-hero'), content = $('.p-hero-content', box), tank = document.createElement('div');
    tank.className = 'p-pour'; box.before(tank); tank.appendChild(box);
    var can = add('canvas', 'p-liquid', box), g = can.getContext('2d'), wet = $('.p-deep'), arts = all('.p-art', wet);
    var solids = publicSolids($('.p-art-set'), arts);
    can.setAttribute('aria-hidden', 'true');
    /* photo trail: moving over the submerged screen leaves a short wake of pictures */
    var last = { x: 0, y: 0 }, turnNo = 0;
    function trail(x, y) {
      if (!on || at < 0.75 || Math.hypot(x - last.x, y - last.y) < 90) return;
      last = { x: x, y: y };
      var r = box.getBoundingClientRect(), img = add('img', 'p-trail');
      var n = turnNo++ % arts.length, shot = solids && solids.shot(n);
      if (shot) img.style.objectFit = 'contain';
      img.alt = ''; img.src = shot || arts[n].querySelector('img').src;
      img.style.left = x - r.left + 'px'; img.style.top = y - r.top + 'px'; wet.prepend(img);
      var tilt = (turnNo % 2 ? 7 : -7) + 'deg';
      img.animate([{ opacity: 0, transform: 'scale(.5)' }, { opacity: .7, transform: 'scale(1) rotate(' + tilt + ')', offset: .25 }, { opacity: 0, transform: 'translateY(48px) scale(.8) rotate(' + tilt + ')' }], { duration: 1100, easing: 'ease-out' }).onfinish = function () { img.remove(); };
    }
    function lean_(x, y) { wet.style.setProperty('--mx', (x / innerWidth - 0.5).toFixed(3)); wet.style.setProperty('--my', (y / innerHeight - 0.5).toFixed(3)); }
    box.addEventListener('pointermove', function (e) { if (e.pointerType !== 'touch') { trail(e.clientX, e.clientY); lean_(e.clientX, e.clientY); } });
    box.addEventListener('touchmove', function (e) { trail(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
    var tops = [], nav = 80, W = 0, H = 0, at = 0, level = 0, slosh = 0, raf = 0, seen = true, on = false, cx = 0, cy = 0;
    var bubbles = []; for (var i = 0; i < 28; i++) bubbles.push({ x: (i * 0.618) % 1, y: (i * 0.377) % 1, r: 1.5 + (i % 5), v: 0.0012 + (i % 7) * 0.0004 });
    function wave(x, t, shift) { var a = 7 + slosh; return level + shift + Math.sin(x * 0.012 + t * 2 + shift) * a + Math.sin(x * 0.027 - t * 3.1) * a * 0.35; }
    function body(t, shift, colour) {
      g.beginPath(); g.moveTo(0, H);
      for (var x = 0; x <= W + 12; x += 12) g.lineTo(x, wave(x, t, shift));
      g.lineTo(W, H); g.closePath(); g.fillStyle = colour; g.fill();
    }
    function dry() { g.clearRect(0, 0, W, H); wet.style.visibility = 'hidden'; content.style.clipPath = ''; }
    function draw(now) {
      raf = 0;
      if (!on) return;
      if (at <= 0.001) { dry(); return; }
      var t = now / 1000;
      level += ((H + 40) - at * (H + 110) - level) * 0.16; slosh *= 0.94;
      g.clearRect(0, 0, W, H);
      body(t + 1.7, -12, 'rgba(58,124,190,.45)');
      body(t, 0, 'rgba(22,70,127,.9)');
      g.beginPath();
      for (var x = 0; x <= W + 12; x += 12) g.lineTo(x, wave(x, t, 0));
      g.strokeStyle = 'rgba(232,244,250,.85)'; g.lineWidth = 2; g.stroke();
      g.strokeStyle = 'rgba(232,244,250,.4)'; g.lineWidth = 1;
      bubbles.forEach(function (b) {
        b.y -= b.v; if (b.y < 0) b.y += 1;
        var y = level + 16 + b.y * (H - level);
        if (y < H) { g.beginPath(); g.arc(b.x * W + Math.sin(t * 2 + b.r * 9) * 5, y, b.r, 0, 7); g.stroke(); }
      });
      /* the same surface cuts the dry words above and the wet words below */
      arts.forEach(function (f, i) { f.classList.toggle('p-up', level < tops[i]); });
      var dryCut = [], wetCut = [];
      for (var i = 0; i <= 24; i++) {
        var px = -40 + (W + 80) * i / 24, py = wave(px, t, 0);
        dryCut.push((px - cx).toFixed(1) + 'px ' + (py - cy).toFixed(1) + 'px');
        wetCut.push(px.toFixed(1) + 'px ' + py.toFixed(1) + 'px');
      }
      content.style.clipPath = 'polygon(-40px -200px,' + (W + 40) + 'px -200px,' + dryCut.reverse().join(',') + ')';
      wet.style.clipPath = 'polygon(' + wetCut.join(',') + ',' + (W + 40) + 'px ' + (H + 40) + 'px,-40px ' + (H + 40) + 'px)';
      wet.style.visibility = 'visible';
      if (solids) solids.draw(t);
      if (seen) raf = requestAnimationFrame(draw);
    }
    function wake() { if (!raf && on) raf = requestAnimationFrame(draw); }
    function measure() {
      at = on ? clamp(scrollY / ((tank.offsetHeight - box.offsetHeight) * 0.65)) : 0;
    }
    new IntersectionObserver(function (x) { seen = x[0].isIntersecting; if (seen) wake(); }).observe(tank);
    content.addEventListener('focusin', function (e) { if (on && at > 0.1 && e.target.matches(':focus-visible')) scrollTo(0, 0); });
    return {
      on: function () { return on; },
      fit: function () {
        nav = $('#site-nav').offsetHeight;
        tank.style.setProperty('--nav', nav + 'px');
        on = !calm && content.offsetHeight + 120 <= innerHeight - nav;   /* very short screens keep the plain hero */
        tank.classList.toggle('p-pouring', on);
        if (!on) { dry(); return; }
        W = box.clientWidth; H = box.clientHeight;
        var d = Math.min(devicePixelRatio || 1, 1.5);
        can.width = W * d; can.height = H * d; g.setTransform(d, 0, 0, d, 0, 0);
        content.style.clipPath = '';
        if (solids) solids.fit();
        var b = box.getBoundingClientRect(), c = content.getBoundingClientRect();
        cx = c.left - b.left; cy = c.top - b.top;
        tops = arts.map(function (f) { return f.getBoundingClientRect().top - b.top + f.offsetHeight * 0.6; });
        measure(); level = (H + 40) - at * (H + 110); wake();
      },
      scroll: function (moved) { if (!on) return; slosh = Math.min(16, slosh + Math.abs(moved) * 0.06); measure(); wake(); }
    };
  })();

  var hero = $('.p-hero-bg img'), lastY = scrollY;
  function scrolled() {
    if (scrollY !== lastY) way = scrollY > lastY ? 1 : -1;
    pour.scroll(scrollY - lastY);
    boost = Math.min(9, boost + Math.abs(scrollY - lastY) / 30); lastY = scrollY;
    if (calm) boost = 0;
    if (!calm && scrollY < innerHeight) hero.style.transform = pour.on() ? '' : 'translateY(' + scrollY * 0.3 + 'px)';
    all('[data-wipe=panel], [data-wipe=circle]').forEach(function (s) { s.style.setProperty('--p', calm ? 1 : clamp((innerHeight - s.getBoundingClientRect().top) / (innerHeight * 0.7))); });
    var line = innerHeight * (innerWidth > 800 ? 0.55 : 0.75), i = 0;
    reasons.forEach(function (r, k) { if (r.getBoundingClientRect().top < line) i = k; });
    reason(i);
    reveal();
    /* one glide when the section crosses its middle, not a resize on every scroll step; a tapped choice holds until then */
    var t = through(), next = t > 0.6 ? 1 : t < 0.4 ? 0 : scrollChoice;
    if (next !== scrollChoice) { scrollChoice = next; pick(next); }
    $('.p-hero').style.visibility = $('.p-pour').getBoundingClientRect().bottom < 0 ? 'hidden' : '';
  }
  /* the testimonials keep the blue panel but skip the scroll-driven wipe, which repaints the book every frame */
  track.closest('section').setAttribute('data-wipe', 'still');
  [river.closest('section'), $('.p-cta-banner')].forEach(function (s, i) { s.setAttribute('data-wipe', ['panel', 'circle'][i]); });
  addEventListener('scroll', scrolled, { passive: true });
  var wide = 0;
  function fit() { wide = innerWidth; pour.fit(); size(); apply(); if (!calm) { turnTo(page); idle(); } scrolled(); }
  addEventListener('resize', function () { if (innerWidth !== wide) fit(); });
  document.fonts.ready.then(fit); fit();


  publicWordmark();
  if (mouse && !calm) {
    addEventListener('pointermove', function (e) {
      peek.style.left = Math.min(e.clientX + 24, innerWidth - 340) + 'px'; peek.style.top = e.clientY - 100 + 'px';
    });
    all('.p-btn').forEach(function (b) {
      b.onpointermove = function (e) { var r = b.getBoundingClientRect(); b.style.transform = 'translate(' + (e.clientX - r.left - r.width / 2) * 0.12 + 'px,' + (e.clientY - r.top - r.height / 2) * 0.2 + 'px)'; };
      b.onpointerleave = function () { b.style.transform = ''; };
    });
  }
}

/* ===== Paper engine for the homepage: a copy of js/paper.js, held on the left edge ===== */
/* The receipt as a real sheet of paper, held at its top edge.
   The HTML receipt stays in the page for screen readers and printing. On screen it is
   painted once onto a texture and stretched over a mesh that is simulated as paper:
   it follows each finger, folds, swings, and reacts to the phone tilting or shaking. */
window.FahmidPage = function (stage, sheet, opts) {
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

  const STEP = 1 / 120, GRAVITY = 1500, EYE = 2400, TOOTH = 7;
  let W = 0, H = 0, S = 1, cols = 0, rows = 0, n = 0;
  let pos, prev, rest, nor, links = [], index, vw = 0, vh = 0, ox = 0, oy = 0;
  let raf = 0, last = 0, acc = 0, t = 0, calm = 0, recover = 0, prog, buf = {}, tex, loc = {}, building = 0;
  const grabs = new Map();
  const tilt = { x: 0, y: 1, z: 0, base: null };
  const jolt = { x: 0, y: 0, z: 0 };
  let hover = null, goal = 0, flip = 0;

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
    vw = br.width; ox = sr.left - br.left + (sr.width - W * S) / 2; oy = 70; vh = Math.ceil(H * S + 140);
    canvas.style.left = br.left - sr.left + 'px'; canvas.style.top = '-70px';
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
    for (let i = 0; i < n; i++) if (i % cols) prev[i * 3 + 2] -= push * rest[i * 3 + 1] / (H * S);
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

  let wait = null;
  function down(e) {
    if (e.button > 0) return;
    if (e.pointerType === 'touch') wait = e; else grab(e);
  }
  function grab(e) {
    const p = local(e), i = hit(p, e.pointerType === 'touch' ? 24 : 14);
    if (i < 0) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
    const s = project(i), near = [], radius = e.pointerType === 'touch' ? 30 : 22;
    for (let j = 0; j < n; j++) {
      if (!(j % cols)) continue;                    // the held edge cannot be pulled out
      const dx = rest[j * 3] - rest[i * 3], dy = rest[j * 3 + 1] - rest[i * 3 + 1];
      if (dx * dx + dy * dy <= radius * radius) near.push({ j, dx, dy, dz: pos[j * 3 + 2] - pos[i * 3 + 2] });
    }
    grabs.set(e.pointerId, { i, near, x: p.x, y: p.y, off: { x: s.x - p.x, y: s.y - p.y }, z: pos[i * 3 + 2], z0: pos[i * 3 + 2],
      start: { x: p.x, y: p.y, t: e.timeStamp }, moved: false, tx: pos[i * 3], ty: pos[i * 3 + 1] });
    canvas.style.cursor = 'grabbing'; wake();
  }
  function move(e) {
    if (wait && e.pointerId === wait.pointerId) {
      const dx = Math.abs(e.clientX - wait.clientX), dy = Math.abs(e.clientY - wait.clientY);
      if (Math.max(dx, dy) < 8) return;
      if (dx > dy * 1.2) grab(wait);
      wait = null;
    }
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
    if (wait && e.pointerId === wait.pointerId) {
      if (e.type === 'pointerup') { const p = local(e); poke(p.x, p.y); wake(); }
      wait = null;
    }
    const g = grabs.get(e.pointerId);
    if (!g) return;
    grabs.delete(e.pointerId);
    if (!grabs.size && g.moved) recover = 1;      // ease it open so no fold stays caught
    if (e.type === 'pointerup' && !g.moved && e.timeStamp - g.start.t < 280) poke(g.start.x, g.start.y);
    canvas.style.cursor = ''; wake();
  }
  function poke(x, y) {
    for (let i = 0; i < n; i++) if (i % cols) {
      const d2 = (pos[i * 3] - x) ** 2 + (pos[i * 3 + 1] - y) ** 2;
      if (d2 < 10000) prev[i * 3 + 2] += 5.5 * (1 - d2 / 10000);   // pushes the sheet away
    }
  }
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(k => canvas.addEventListener(k, up));
  canvas.addEventListener('pointerleave', () => { hover = null; });
  /* A finger on the paper moves the paper; a finger beside it still scrolls the page. */
  canvas.style.touchAction = 'pan-y';
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('blur', () => { grabs.clear(); hover = null; });

  /* Where each finger wants its bit of paper, kept within what paper can reach without tearing. */
  function targets() {
    const list = [...grabs.values()], cx = W * S / 2, cy = H * S * .35;
    list.forEach(g => {
      const w = (EYE - g.z) / EYE;
      let tx = cx + (g.x + g.off.x - cx) * w, ty = cy + (g.y + g.off.y - cy) * w;
      const ax = 0, ay = rest[g.i * 3 + 1], len = rest[g.i * 3];
      const d = Math.hypot(tx, ty - ay);
      /* pulled closer to the top than its length, the sheet must come forward and fold */
      const slack = Math.max(0, len - d);
      const want = Math.min(170, slack * .42 + Math.abs(ty - ay) * .12 + g.z0 * .3);
      g.z += (want - g.z) * .12;
      const flatReach = Math.sqrt(Math.max(0, len * len - g.z * g.z));
      if (d > flatReach && d > 0) { tx *= flatReach / d; ty = ay + (ty - ay) * flatReach / d; }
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
        for (let i = 0; i < n; i++) if (i % cols) prev[i * 3 + 2] -= push * .06;
      }
    }
    return list;
  }

  function step() {
    t += STEP;
    const held = targets(), g2 = STEP * STEP;
    const gx = 0, gy = 0, gz = (tilt.x + tilt.z) * 400;
    flip += (goal - flip) * .14;
    if (goal === 0 && flip < .5 && recover > .05 && !grabs.size) for (let j = 0; j < n * 3; j++) { pos[j] += (rest[j] - pos[j]) * .05 * recover; prev[j] += (rest[j] - prev[j]) * .05 * recover; }
    for (let i = 0; i < n; i++) if (i % cols) {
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
      const fr = rest[a] / (W * S), k = held.length ? .0006 : .004 + .012 * (1 - fr) + recover * .06;
      pos[a] += (rest[a] * Math.cos(flip) - pos[a]) * k;
      pos[a + 1] += (rest[a + 1] - pos[a + 1]) * .02;
      pos[a + 2] += (rest[a] * Math.sin(flip) - pos[a + 2]) * k;
    }
    if (hover && !held.length) {
      for (let i = 0; i < n; i++) if (i % cols) {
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
      for (let i = 0; i < n; i++) if (i % cols) {
        const a = i * 3, top = (i - i % cols) * 3, len = rest[a];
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
    calm = !wind && !grabs.size && !hover && speed < .04 && Math.abs(goal - flip) < .002 ? calm + 1 : 0;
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
    el: canvas,
    turn(v) { if (v !== goal) { if (v < goal) recover = 1; goal = v; wake(); } },   /* turning back: open out any fold */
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

