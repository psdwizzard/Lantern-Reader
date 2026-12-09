// Lantern Reader "Look" settings on our own pages: theme, accent, reading font, text size.
// Load in <head> (no defer) so the cached look applies before first paint, then call
// LanternLook.start() once ui/settings.js has loaded to follow live changes.
(function (root) {
    const KEYS = ['theme', 'accent', 'readingFont', 'textSize'];
    const html = document.documentElement;

    function apply(look) {
        let theme = look.theme || 'dark';
        if (theme === 'system') theme = root.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
        html.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
        html.setAttribute('data-accent', look.accent || 'amber');
        html.setAttribute('data-font', look.readingFont || 'lexend');
        html.setAttribute('data-text-size', look.textSize || 'md');
    }

    let cached = {};
    try { cached = JSON.parse(localStorage.getItem('lanternLook') || '{}'); } catch (e) { cached = {}; }
    apply(cached);

    async function start() {
        const s = await root.LanternSettings.getSettings(KEYS);
        cached = s;
        apply(s);
        try { localStorage.setItem('lanternLook', JSON.stringify(s)); } catch (e) { /* private mode */ }
        root.LanternSettings.onSettingsChanged(changes => {
            if (!KEYS.some(k => k in changes)) return;
            cached = { ...cached, ...changes };
            apply(cached);
            try { localStorage.setItem('lanternLook', JSON.stringify(cached)); } catch (e) { /* ignore */ }
        });
    }

    root.LanternLook = { start, apply };
})(window);
