    const badge    = document.getElementById('status-badge');
    const statusTxt = document.getElementById('status-text');
    const retryBtn  = document.getElementById('retry-btn');

    function setStatus(online) {
      if (online) {
        badge.className = 'status-badge online';
        statusTxt.textContent = 'Connected';
      } else {
        badge.className = 'status-badge offline';
        statusTxt.textContent = 'No internet connection';
      }
    }

    async function checkConnection() {
      retryBtn.classList.add('loading');

      try {
        const res = await fetch('/', { method: 'HEAD', cache: 'no-store' });
        if (res.ok) {
          setStatus(true);
          setTimeout(() => window.location.reload(), 600);
          return;
        }
        throw new Error('Not OK');
      } catch {
        retryBtn.classList.remove('loading');
        setStatus(false);
      }
    }

    // Auto-reload when connection is restored
    window.addEventListener('online', () => {
      setStatus(true);
      setTimeout(() => window.location.reload(), 800);
    });

    window.addEventListener('offline', () => setStatus(false));

    // Periodic background check every 5 seconds
    setInterval(() => {
      if (navigator.onLine) {
        fetch('/', { method: 'HEAD', cache: 'no-store' })
          .then(() => window.location.reload())
          .catch(() => {});
      }
    }, 5000);

    // Set initial status
    setStatus(navigator.onLine);
