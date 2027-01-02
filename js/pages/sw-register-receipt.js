    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function() {
        navigator.serviceWorker.register('/sw.js')
          .then(function() { console.log('Service Worker registered'); })
          .catch(function(err) { console.error('Service Worker registration failed:', err); });
      });
    }
