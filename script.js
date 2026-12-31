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
  var all = function (q, r) { return [].slice.call((r || document).querySelectorAll(q)); };
  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var mouse = matchMedia('(pointer: fine)').matches;
  function add(tag, cls, parent) { var e = document.createElement(tag); e.className = cls; if (parent) parent.appendChild(e); return e; }
  function clamp(v) { return Math.max(0, Math.min(1, v)); }

  /* headlines rise word by word */
  all('main h2').forEach(function (h) {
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

  /* a section that holds still while scrolling moves through its steps */
  function pinned(section, steps) {
    var hold = add('div', 'p-hold');
    while (section.firstChild) hold.appendChild(section.firstChild);
    section.appendChild(hold);
    var api = {
      fit: function () {
        section.classList.remove('p-pin'); section.style.height = '';
        if (calm) return;
        section.classList.add('p-pin');
        if (hold.scrollHeight > hold.clientHeight + 2) { section.classList.remove('p-pin'); return; }
        section.style.height = hold.offsetHeight + steps * innerHeight * 0.22 + 'px';
      },
      on: function () { return section.classList.contains('p-pin'); },
      progress: function () {
        var r = section.getBoundingClientRect();
        return api.on() ? clamp((80 - r.top) / (r.height - hold.offsetHeight)) : clamp((innerHeight * 0.75 - r.top) / (r.height * 0.8));
      },
      go: function (p) { scrollTo({ top: scrollY + section.getBoundingClientRect().top - 80 + p * (section.offsetHeight - hold.offsetHeight), behavior: 'smooth' }); }
    };
    return api;
  }

  /* programmes: choose a stage, the right one opens */
  var programs = $('.p-program-cards'), cards = all('.p-program-card');
  var stages = ['Age 2', 'Age 3', 'Age 4', 'Age 5', 'Primary 1', 'Primary 2', 'Primary 3', 'Primary 4', 'Primary 5', 'Primary 6'];
  var picker = add('label', 'p-picker');
  picker.innerHTML = '<span>Where is your child now? <output></output></span><input type="range" min="0" max="9" value="1">';
  programs.before(picker);
  var range = picker.querySelector('input'), shown = -1;
  var school = pinned(programs.closest('section'), 10);
  function pick(i) {
    if (i === shown) return; shown = i;
    range.value = i; picker.querySelector('output').textContent = stages[i]; range.setAttribute('aria-valuetext', stages[i]);
    cards.forEach(function (c, k) { c.classList.toggle('p-open', k === (i < 4 ? 0 : 1)); });
  }
  function choose(i) { if (school.on()) school.go((i + 0.5) / 10); else { pick(i); held2 = true; } }
  var held2 = false;
  range.oninput = function () { var i = +range.value; if (school.on()) { pick(i); scrollTo({ top: scrollY + programs.closest('section').getBoundingClientRect().top - 80 + (i + 0.5) / 10 * (programs.closest('section').offsetHeight - programs.closest('.p-hold').offsetHeight), behavior: 'instant' }); } else choose(i); };
  cards.forEach(function (c, k) {
    c.addEventListener('click', function (e) { if (!e.target.closest('a') && !c.classList.contains('p-open')) choose(k ? 4 : 1); });
    c.addEventListener('focusin', function () { cards.forEach(function (o) { o.classList.toggle('p-open', o === c); }); shown = -1; });
  });

  /* six reasons: the photo changes with the reason being read */
  var list = $('.p-grid-3'), reasons = all('.p-feature-card'), stage = add('div', 'p-stage');
  list.before(stage);
  ['pupils/IMG_4611-960.webp', 'pupils/IMG_4612-960.webp', 'pupils/IMG_4613-960.webp', 'pupils/IMG_4615-960.webp', 'pupils/IMG_4617-960.webp', 'pupils/IMG_4620-960.webp'].forEach(function (src) {
    var im = add('img', '', stage); im.src = 'images/' + src; im.alt = ''; im.loading = 'lazy';
  });
  var photos = all('img', stage), now = -1;
  function reason(i) {
    if (i === now) return; now = i;
    reasons.forEach(function (r, k) { r.classList.toggle('p-active', k === i); });
    photos.forEach(function (p, k) { p.classList.toggle('p-active', k <= i); });
  }

  /* parents: a stack of notes to flick through */
  var track = $('.p-testimonials-track'), notes = all('.p-testimonial-card'), names = add('div', 'p-names');
  track.after(names);
  var family = pinned(track.closest('section'), notes.length), at2 = 0;
  var spring = { x: 0, v: 0, rx: 0, ry: 0, tx: 0, ty: 0 }, from = null, top = 0;
  function paint() {
    notes.forEach(function (n, k) {
      if (calm) return;
      var t = at2 - k, front = k === top, d = Math.max(0, -t), gone = clamp(t);
      n.style.transform = 'translate3d(' + (front ? spring.x : 0) + 'px,' + (d * 16 - gone * 60) + 'px,' + (-d * 70) + 'px) rotateX(' + (gone * 110 + (front ? spring.rx : 0)) + 'deg) rotateY(' + (front ? spring.ry + spring.x / 12 : 0) + 'deg) rotateZ(' + (front ? spring.x / 30 : (k % 2 ? 1.5 : -1.5) * Math.min(1, d)) + 'deg)';
      n.style.opacity = d > 2.5 ? 0 : 1 - clamp((t - 0.55) / 0.45);
      n.style.zIndex = notes.length - k;
      n.inert = !front;
    });
  }
  function turnTo(f) {
    at2 = f; top = Math.max(0, Math.min(notes.length - 1, Math.round(f)));
    all('button', names).forEach(function (b, k) { b.setAttribute('aria-pressed', k === top); });
    paint();
  }
  function deal(i) {
    i = Math.max(0, Math.min(notes.length - 1, i));
    if (family.on()) family.go(i / (notes.length - 1)); else turnTo(i);
  }
  /* paper feel, after paper.js: keep velocity, damp it, ease back to flat */
  var moving = 0;
  function settle() {
    if (from === null) { spring.v = (spring.v - spring.x * 0.08) * 0.82; spring.x += spring.v; }
    spring.rx += (spring.tx - spring.rx) * 0.12; spring.ry += (spring.ty - spring.ry) * 0.12;
    paint();
    moving = Math.abs(spring.v) + Math.abs(spring.x) + Math.abs(spring.tx - spring.rx) + Math.abs(spring.ty - spring.ry) > 0.2 ? requestAnimationFrame(settle) : 0;
  }
  function wake() { if (!moving && !calm) moving = requestAnimationFrame(settle); }
  notes.forEach(function (n, k) {
    var b = add('button', '', names); b.type = 'button'; b.textContent = n.querySelector('.p-testimonial-name').textContent; b.onclick = function () { deal(k); };
    n.onpointerdown = function (e) { from = e.clientX - spring.x; n.setPointerCapture(e.pointerId); };
    n.onpointermove = function (e) {
      var r = n.getBoundingClientRect();
      if (from !== null) spring.x = e.clientX - from;
      else { spring.ty = ((e.clientX - r.left) / r.width - 0.5) * 16; spring.tx = (0.5 - (e.clientY - r.top) / r.height) * 12; }
      wake();
    };
    n.onpointerup = function () { if (from === null) return; from = null; if (Math.abs(spring.x) > 80) deal(top + (spring.x < 0 ? 1 : -1)); wake(); };
    n.onpointercancel = function () { from = null; wake(); };
    n.onpointerleave = function () { spring.tx = spring.ty = 0; wake(); };
  });
  addEventListener('deviceorientation', function (e) { if (e.gamma !== null && from === null) { spring.ty = Math.max(-12, Math.min(12, e.gamma / 3)); wake(); } });

  /* news: the photo follows the cursor */
  var peek = add('img', 'p-peek', document.body); peek.alt = '';
  if (mouse) all('.p-news-card').forEach(function (c) {
    c.onpointerenter = function () { peek.src = c.querySelector('img').src; peek.classList.add('p-on'); };
    c.onpointerleave = function () { peek.classList.remove('p-on'); };
  });

  /* gallery: two drifting rows that react to scrolling and dragging */
  var grid = $('.p-gallery-grid-home'), items = all('.p-gallery-item', grid), river = add('div', 'p-river');
  var box = $('#lightbox'), big = $('#lightbox-img'), shut = box.querySelector('button'), at = 0, last, moved = false;
  function show(i) { at = (i + items.length) % items.length; var im = items[at].querySelector('img'); big.src = im.src; big.alt = im.alt; box.classList.add('p-active'); document.body.style.overflow = 'hidden'; }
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
  function label() { pause.textContent = paused ? 'Play photos' : 'Pause photos'; }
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
  var hero = $('.p-hero-bg img'), bar = add('div', 'p-progress', $('#site-nav')), lastY = scrollY;
  function scrolled() {
    var max = document.documentElement.scrollHeight - innerHeight;
    bar.style.transform = 'scaleX(' + (max ? scrollY / max : 0) + ')';
    if (scrollY !== lastY) way = scrollY > lastY ? 1 : -1;
    boost = Math.min(9, boost + Math.abs(scrollY - lastY) / 30); lastY = scrollY;
    if (calm) boost = 0;
    if (!calm && scrollY < innerHeight) hero.style.transform = 'translateY(' + scrollY * 0.3 + 'px)';
    all('[data-wipe]').forEach(function (s) { s.style.setProperty('--p', calm ? 1 : clamp((innerHeight - s.getBoundingClientRect().top) / (innerHeight * 0.7))); });
    var line = innerHeight * (innerWidth > 800 ? 0.55 : 0.75), i = 0;
    reasons.forEach(function (r, k) { if (r.getBoundingClientRect().top < line) i = k; });
    reason(i);
    reveal();
    if (school.on() || !held2) pick(Math.min(9, Math.floor(school.progress() * 10)));
    if (family.on()) turnTo(family.progress() * (notes.length - 1));
    $('.p-hero').style.visibility = scrollY > innerHeight * 1.5 ? 'hidden' : '';
  }
  [track.closest('section'), river.closest('section'), $('.p-cta-banner')].forEach(function (s, i) { s.setAttribute('data-wipe', ['panel', 'panel', 'circle'][i]); });
  addEventListener('scroll', scrolled, { passive: true });
  var wide = 0;
  function fit() { wide = innerWidth; school.fit(); family.fit(); turnTo(family.on() ? family.progress() * (notes.length - 1) : top); scrolled(); }
  addEventListener('resize', function () { if (innerWidth !== wide) fit(); });
  document.fonts.ready.then(fit); fit();


  /* FAHMID spells itself, jumps together, rests, repeats */
  var letters = all('.p-wordmark span'), timer = 0;
  function spell() {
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
  if (mouse && !calm) {
    addEventListener('pointermove', function (e) {
      turn(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1);
      peek.style.left = Math.min(e.clientX + 24, innerWidth - 340) + 'px'; peek.style.top = e.clientY - 100 + 'px';
    });
    all('.p-btn').forEach(function (b) {
      b.onpointermove = function (e) { var r = b.getBoundingClientRect(); b.style.transform = 'translate(' + (e.clientX - r.left - r.width / 2) * 0.12 + 'px,' + (e.clientY - r.top - r.height / 2) * 0.2 + 'px)'; };
      b.onpointerleave = function () { b.style.transform = ''; };
    });
  }
}

/* page change: the crest fills while the next public page downloads */
(function () {
  var pages = /(^\/$|\/(index|about|academics|admissions|school-life|gallery|news|contact|policy)(\.html)?$)/;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !pages.test(location.pathname)) return;
  var busy = false;
  function cover() {
    var o = document.createElement('div');
    o.setAttribute('role', 'status'); o.setAttribute('aria-label', 'Loading page');
    o.style.cssText = 'position:fixed;inset:0;z-index:99;background:#0d2c52;display:grid;place-content:center;justify-items:center;gap:24px;color:#fff;font:600 20px/1.8 Georgia,serif;text-align:center';
    var img = '<img src="IMG_4629.png" alt="" style="grid-area:1/1;width:150px;height:150px;object-fit:contain';
    o.innerHTML = '<div style="display:grid;background:#fff;border-radius:50%;padding:28px;transition:transform .2s">' + img + ';filter:grayscale(1);opacity:.25">' + img + ';clip-path:inset(100% 0 0 0)"></div><div><div>Academic excellence</div><div>Our duty</div><div>Our right</div></div>';
    o.onpointermove = function (e) { o.firstChild.style.transform = 'perspective(600px) rotateY(' + (e.clientX / innerWidth - 0.5) * 50 + 'deg) rotateX(' + (0.5 - e.clientY / innerHeight) * 50 + 'deg)'; };
    document.body.appendChild(o);
    return o;
  }
  addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });
  document.addEventListener('click', function (e) {
    var a = e.target.closest('a[href]');
    if (!a || a.target || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
    var url = new URL(a.href);
    if (url.origin !== location.origin || url.pathname === location.pathname || !pages.test(url.pathname)) return;
    e.preventDefault(); if (busy) return; busy = true;
    var o = cover(), at = (e.clientX || innerWidth / 2) + 'px ' + (e.clientY || innerHeight / 2) + 'px';
    o.animate([{ clipPath: 'circle(0 at ' + at + ')' }, { clipPath: 'circle(150% at ' + at + ')' }], { duration: 500, easing: 'ease-in-out' });
    var fill = o.querySelectorAll('img')[1].animate([{ clipPath: 'inset(100% 0 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: 1000, delay: 250, fill: 'forwards' });
    [].forEach.call(o.lastChild.children, function (w, i) { w.animate([{ opacity: 0.15 }, { opacity: 1 }], { duration: 300, delay: 300 + i * 250, fill: 'both' }); });
    var done = false;
    function go() { if (done) return; done = true; try { sessionStorage.setItem('fahmidArrive', '1'); } catch (x) {} location.href = a.href; }
    Promise.all([fill.finished, fetch(a.href).then(function (r) { return r.text(); }).catch(function () {})]).then(go);
    setTimeout(go, 4000);
  });
  var arrive; try { arrive = sessionStorage.getItem('fahmidArrive'); sessionStorage.removeItem('fahmidArrive'); } catch (x) {}
  if (arrive) {
    var o = cover(); o.querySelectorAll('img')[1].style.clipPath = 'none';
    o.animate([{ clipPath: 'circle(150% at 50% 50%)' }, { clipPath: 'circle(0 at 50% 50%)' }], { duration: 650, delay: 150, easing: 'ease-in-out', fill: 'forwards' }).finished.then(function () { o.remove(); });
  }
})();
