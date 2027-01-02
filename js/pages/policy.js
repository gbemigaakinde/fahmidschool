  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  // Mobile TOC toggle
  const tocToggle = document.getElementById('toc-toggle');
  const tocPanel = document.getElementById('toc-mobile-panel');
  if (tocToggle && tocPanel) {
    tocToggle.addEventListener('click', () => {
      const isOpen = tocPanel.classList.toggle('open');
      tocToggle.classList.toggle('open', isOpen);
      tocToggle.setAttribute('aria-expanded', isOpen);
      tocPanel.setAttribute('aria-hidden', !isOpen);
    });
  }

  // Active TOC link on scroll
  const sections = document.querySelectorAll('.policy-section');
  const tocLinks = document.querySelectorAll('.toc-list a');

  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        const id = entry.target.id;
        tocLinks.forEach(link => {
          link.classList.toggle('active', link.getAttribute('href') === '#' + id);
        });
      }
    });
  }, {
    rootMargin: '-80px 0px -60% 0px',
    threshold: 0
  });

  sections.forEach(section => observer.observe(section));
