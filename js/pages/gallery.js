  document.addEventListener('DOMContentLoaded', () => {
    const filterBtns = document.querySelectorAll('.gallery-filter-btn');
    const thumbs     = document.querySelectorAll('.gallery-thumb');
    const emptyMsg   = document.getElementById('gallery-empty');
    const lightbox   = document.getElementById('lightbox');
    const lightboxImg = document.getElementById('lightbox-img');
    const closeBtn   = document.querySelector('.lightbox-close');

    filterBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const filter = btn.dataset.filter;

        filterBtns.forEach(b => {
          b.classList.remove('active');
          b.setAttribute('aria-pressed', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-pressed', 'true');

        let visibleCount = 0;
        thumbs.forEach(thumb => {
          const match = filter === 'all' || thumb.dataset.category === filter;
          if (match) {
            thumb.removeAttribute('data-hidden');
            thumb.style.display = '';
            visibleCount++;
          } else {
            thumb.dataset.hidden = 'true';
            thumb.style.display = 'none';
          }
        });

        emptyMsg.style.display = visibleCount === 0 ? 'block' : 'none';
      });
    });

    function openLightbox(src, alt) {
      lightboxImg.src = src;
      lightboxImg.alt = alt;
      lightbox.classList.add('active');
      document.body.style.overflow = 'hidden';
      closeBtn && closeBtn.focus();
    }

    function closeLightbox() {
      lightbox.classList.remove('active');
      document.body.style.overflow = '';
      lightboxImg.src = '';
    }

    thumbs.forEach(thumb => {
      const img = thumb.querySelector('img');
      if (!img) return;

      thumb.addEventListener('click', () => openLightbox(img.dataset.full || img.src, img.alt));
      thumb.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openLightbox(img.dataset.full || img.src, img.alt);
        }
      });
    });

    closeBtn && closeBtn.addEventListener('click', closeLightbox);

    lightbox && lightbox.addEventListener('click', e => {
      if (e.target === lightbox) closeLightbox();
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && lightbox.classList.contains('active')) {
        closeLightbox();
      }
    });
  });
