        document.addEventListener('DOMContentLoaded', () => {
            lucide.createIcons();
        });
        // Register CBT section in the loader map
        if (window.sectionLoaders) {
            window.sectionLoaders['cbt'] = () => window.loadCbtSection?.();
        }
