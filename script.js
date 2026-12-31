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
  var year = document.getElementById('copyright-year');
  if (year) year.textContent = new Date().getFullYear();

  var $ = function (q) { return document.querySelector(q); };
  var all = function (q) { return Array.prototype.slice.call(document.querySelectorAll(q)); };
  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var mouse = matchMedia('(pointer: fine)').matches;
  function add(tag, cls, parent) { var e = document.createElement(tag); e.className = cls; parent.appendChild(e); return e; }

  /* page transitions */
  var curtain = add('div', 'p-curtain', document.body);
  curtain.innerHTML = '<img src="IMG_4629.png" alt="">';
  addEventListener('pageshow', function () { curtain.classList.remove('p-on'); });
  document.addEventListener('click', function (e) {
    var a = e.target.closest('a[href]');
    if (calm || !a || a.target || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    var url = new URL(a.href);
    if (url.origin !== location.origin || url.pathname === location.pathname) return;
    e.preventDefault(); curtain.classList.add('p-on');
    setTimeout(function () { location.href = a.href; }, 450);
  });

  /* parallax and reading progress */
  var hero = $('.p-hero-bg img'), bar = add('div', 'p-progress', $('#site-nav'));
  function scrolled() {
    var max = document.documentElement.scrollHeight - innerHeight;
    bar.style.transform = 'scaleX(' + (max ? scrollY / max : 0) + ')';
    if (!calm && scrollY < innerHeight) hero.style.transform = 'translateY(' + scrollY * 0.3 + 'px)';
  }
  addEventListener('scroll', scrolled, { passive: true }); scrolled();

  /* scroll animations and counting numbers */
  if (!calm && 'IntersectionObserver' in window) {
    all('.p-section-header,.p-program-card,.p-feature-card,.p-testimonial-card,.p-news-card,.p-cta-banner-inner,.p-trust-item').forEach(function (el) { el.setAttribute('data-rise', ''); });
    all('.p-program-card-bg,.p-news-card-image').forEach(function (el) { el.parentElement.setAttribute('data-unveil', ''); });
    document.body.classList.add('p-ready');
    var seen = new IntersectionObserver(function (list) {
      list.forEach(function (x) {
        if (!x.isIntersecting) return;
        seen.unobserve(x.target); x.target.classList.add('p-in');
        var n = x.target.querySelector('[data-target]');
        if (!n) return;
        var start;
        requestAnimationFrame(function count(t) {
          start = start || t;
          var k = Math.min(1, (t - start) / 1200);
          n.textContent = Math.round(n.dataset.target * (1 - Math.pow(1 - k, 3))) + n.dataset.suffix;
          if (k < 1) requestAnimationFrame(count);
        });
      });
    }, { threshold: 0.05 });
    all('[data-rise],[data-unveil]').forEach(function (el) { seen.observe(el); });
  }

  /* media showcase: grab, throw and spring (adapted from paper.js) */
  var reel = $('.p-gallery-grid-home'), shots = all('.p-gallery-item');
  var grab = null, speed = 0, raf = 0, dragged = false;
  function lean(v) { if (!calm) shots.forEach(function (s) { s.style.transform = v ? 'rotate(' + Math.max(-3, Math.min(3, v / 8)) + 'deg)' : ''; }); }
  function glide() {
    reel.scrollLeft -= speed; speed *= 0.93; lean(speed);
    if (Math.abs(speed) > 0.5) raf = requestAnimationFrame(glide); else lean(0);
  }
  reel.addEventListener('pointerdown', function (e) {
    cancelAnimationFrame(raf); dragged = false;
    if (e.pointerType !== 'mouse' || e.button) return;
    grab = { start: e.clientX, x: e.clientX }; speed = 0;
  });
  addEventListener('pointermove', function (e) {
    if (!grab) return;
    speed = e.clientX - grab.x; grab.x = e.clientX;
    if (Math.abs(e.clientX - grab.start) > 6) dragged = true;
    reel.scrollLeft -= speed; lean(speed);
  });
  addEventListener('pointerup', function () { if (grab) { grab = null; glide(); } });
  var controls = add('div', 'p-reel-controls', reel.parentElement);
  [['Previous', -1], ['Next', 1]].forEach(function (c) {
    var b = add('button', '', controls); b.type = 'button'; b.textContent = c[0];
    b.onclick = function () { reel.scrollBy({ left: c[1] * (shots[0].offsetWidth + 16), behavior: 'smooth' }); };
  });

  /* photo viewer with previous and next */
  var box = $('#lightbox'), big = $('#lightbox-img'), shut = box.querySelector('button'), at = 0, last;
  function show(i) { at = (i + shots.length) % shots.length; var im = shots[at].querySelector('img'); big.src = im.src; big.alt = im.alt; box.classList.add('p-active'); }
  function hide() { box.classList.remove('p-active'); last.focus(); }
  var steps = [['Previous', -1, 'left'], ['Next', 1, 'right']].map(function (c) {
    var b = add('button', 'p-step', box); b.textContent = c[0]; b.style[c[2]] = '16px';
    b.onclick = function (e) { e.stopPropagation(); show(at + c[1]); };
    return b;
  });
  shots.forEach(function (s, i) {
    s.tabIndex = 0; s.setAttribute('role', 'button');
    s.onclick = function () { if (dragged) return; last = s; show(i); shut.focus(); };
    s.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); dragged = false; s.click(); } };
  });
  box.onclick = function (e) { if (e.target !== big) hide(); };
  box.onkeydown = function (e) {
    if (e.key === 'Escape') hide();
    if (e.key === 'ArrowLeft') show(at - 1);
    if (e.key === 'ArrowRight') show(at + 1);
    if (e.key === 'Tab') { e.preventDefault(); var f = [shut].concat(steps); f[(f.indexOf(document.activeElement) + 1) % 3].focus(); }
  };

  /* 3D wordmark: follows the cursor, or the phone's tilt */
  var mark = $('.p-wordmark div');
  function turn(x, y) { if (!calm) { mark.style.setProperty('--ry', x * 14 + 'deg'); mark.style.setProperty('--rx', 18 - y * 10 + 'deg'); } }
  addEventListener('deviceorientation', function (e) {
    if (e.gamma !== null) turn(Math.max(-1, Math.min(1, e.gamma / 30)), Math.max(-1, Math.min(1, (e.beta - 45) / 30)));
  });

  /* cursor interactions */
  if (mouse && !calm) {
    var dot = add('div', 'p-cursor', document.body); dot.textContent = 'Drag';
    addEventListener('pointermove', function (e) {
      turn(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1);
      dot.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px)';
      dot.classList.toggle('p-on', reel.contains(e.target));
    });
    all('.p-btn').forEach(function (b) {
      b.addEventListener('pointermove', function (e) { var r = b.getBoundingClientRect(); b.style.transform = 'translate(' + (e.clientX - r.left - r.width / 2) * 0.12 + 'px,' + (e.clientY - r.top - r.height / 2) * 0.2 + 'px)'; });
      b.addEventListener('pointerleave', function () { b.style.transform = ''; });
    });
  }
}
