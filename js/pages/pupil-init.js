/* ──────────────────────────────────────────────────────────────
   PAGE INITIALISATION — UI/structural only, no business logic
────────────────────────────────────────────────────────────── */
document.getElementById('copyright-year').textContent = new Date().getFullYear();

document.addEventListener('DOMContentLoaded', () => {
  lucide.createIcons();

  // Avatar initials
  const nameEl   = document.getElementById('pupil-name-display');
  const avatarEl = document.getElementById('pp-avatar-initials');
  const avatarObs = new MutationObserver(() => {
    const name = nameEl?.textContent?.trim();
    if (name && name !== 'Loading…' && name !== '-') {
      const initials = name.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();
      avatarEl.innerHTML = `<span>${initials}</span>`;
      avatarEl.classList.add('pp-avatar--loaded');
      avatarObs.disconnect();
    }
  });
  if (nameEl) avatarObs.observe(nameEl, { childList: true, characterData: true, subtree: true });

  // Active nav syncing
  const topLinks = document.querySelectorAll('.pp-nav-link');
  const btmLinks = document.querySelectorAll('.pp-bottom-nav__link');

  function setActive(id) {
    topLinks.forEach(l => l.classList.remove('pp-nav-link--active'));
    const t = document.querySelector(`.pp-nav-link[href="#${id}"]`);
    if (t) t.classList.add('pp-nav-link--active');
    btmLinks.forEach(l => l.classList.remove('pp-bottom-nav__link--active'));
    const b = document.querySelector(`.pp-bottom-nav__link[href="#${id}"]`);
    if (b) b.classList.add('pp-bottom-nav__link--active');
  }

  // Track which section is currently most visible
  const visibilityMap = {};

  const observer = new IntersectionObserver(entries => {
    entries.forEach(e => {
      visibilityMap[e.target.id] = e.intersectionRatio;
    });

    // Pick the section with the highest intersection ratio
    let bestId = null;
    let bestRatio = 0;
    for (const [id, ratio] of Object.entries(visibilityMap)) {
      if (ratio > bestRatio) {
        bestRatio = ratio;
        bestId = id;
      }
    }

    if (bestId && bestRatio > 0) {
      setActive(bestId);
    }
  }, {
    threshold: [0, 0.1, 0.25, 0.5, 0.75, 1.0]
  });

  // Register the three always-present sections
  ['pp-profile', 'pp-tests', 'pp-results'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      visibilityMap[id] = 0;
      observer.observe(el);
    }
  });

  setActive('pp-profile');

  // Watch for fees section becoming visible (pupil.js sets display:block on it)
  const feesEl = document.getElementById('pp-fees');
  if (feesEl) {
    const feesDisplayObs = new MutationObserver(() => {
      if (feesEl.style.display !== 'none' && feesEl.style.display !== '') {
        if (!visibilityMap.hasOwnProperty('pp-fees')) {
          visibilityMap['pp-fees'] = 0;
          observer.observe(feesEl);
        }
        feesDisplayObs.disconnect();
      }
    });
    feesDisplayObs.observe(feesEl, { attributes: true, attributeFilter: ['style'] });
  }

  // Expose for scrollToSection to register fees section once shown
  window.__ppRegisterFeesObserver = el => {
    if (!visibilityMap.hasOwnProperty(el.id)) {
      visibilityMap[el.id] = 0;
      observer.observe(el);
    }
  };
});


/* ── Scroll helper ───────────────────────────────────────────── */
function scrollToSection(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.style.display = 'block';
  if (window.__ppRegisterFeesObserver) window.__ppRegisterFeesObserver(el);
  requestAnimationFrame(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  window.showToast?.('Viewing fee balance', 'info', 2000);
}
window.scrollToFees    = () => scrollToSection('fee-balance-section');
window.scrollToSection = scrollToSection;

/* ── Session-aware print navigation ─────────────────────────── */
function openPrintReport() {
  const select = document.getElementById('pupil-session-select');
  const selected = select ? select.value : 'current';
  const url = selected && selected !== 'current'
    ? `print-results.html?session=${encodeURIComponent(selected)}`
    : 'print-results.html';
  window.location.href = url;
}
window.openPrintReport = openPrintReport;

/* ── getElementById proxy ────────────────────────────────────── */
(function () {
  var _native = document.getElementById.bind(document);
  document.getElementById = function (id) {
    if (id === 'fee-balance-section') return _native('pp-fees') || _native(id);
    return _native(id);
  };
}());
