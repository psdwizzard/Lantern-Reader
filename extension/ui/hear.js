// Lantern Reader "hear it" player: the ONE preview player for every extension
// page (popup, Settings, Voice Library, voice wizard). One sound at a time on a
// page, and starting a sound on one Lantern page stops a sound on any other.
// Needs ui/settings.js and ui/api.js first.
//
//   LanternHear.toggle(button, { key, label, load })   // ▶ button: load() -> Promise<Blob>
//   LanternHear.play(key, load)                         // same, by key (press again to stop)
//   LanternHear.speak(text, { button, label })          // spoken help in the current voice
//   LanternHear.say(key, text)                          // spoken help in the browser's voice
//   LanternHear.playBlob(blob, { button, label, key })  // resolves when it ends or is stopped
//   LanternHear.stop()                                   // Escape does this too
//   LanternHear.onChange(fn)                             // fn(key, 'loading'|'playing'|'idle')
//
// Audio is always played from a Blob (fetched with the X-Lantern header by
// LanternApi), never from a server URL.
//
// Buttons get aria-pressed / aria-busy / aria-label ("Hear Mum" <-> "Stop Mum") and
// their icon swaps between play and pause. document gets a "lantern-hear" event
// { key, state: "loading" | "playing" | "idle" } so cards can show a wave.
(function (root) {
    let current = null;        // { token, key, button, audio, url, utterance, resolve }
    let tokenCounter = 0;
    const speechCache = new Map();
    const listeners = new Set();

    function emit(key, state) {
        if (!key) return;
        document.dispatchEvent(new CustomEvent('lantern-hear', { detail: { key, state } }));
        listeners.forEach(fn => { try { fn(key, state); } catch (error) { console.error(error); } });
    }

    // Other Lantern pages: when one starts a sound, the others stop theirs.
    const pageId = Math.random().toString(36).slice(2);
    let channel = null;
    try {
        channel = new BroadcastChannel('lantern-hear');
        channel.onmessage = event => {
            if (event.data && event.data.type === 'started' && event.data.from !== pageId && current) stop();
        };
    } catch (error) { /* no BroadcastChannel: one page at a time still holds */ }
    function announceStart() {
        try { if (channel) channel.postMessage({ type: 'started', from: pageId }); } catch (error) { /* ignore */ }
    }

    function setButton(button, state, label) {
        if (!button) return;
        const use = button.querySelector('use');
        if (use && !button.dataset.icon) button.dataset.icon = use.getAttribute('href');
        const idleLabel = button.dataset.label || label;
        if (label && !button.dataset.label) button.dataset.label = label;
        button.toggleAttribute('aria-busy', state === 'loading');
        if (state === 'loading') button.setAttribute('aria-busy', 'true');
        button.setAttribute('aria-pressed', state === 'playing' ? 'true' : 'false');
        if (use) use.setAttribute('href', state === 'playing' ? (button.classList.contains('lr-hear--say') ? '#i-stop' : '#i-pause') : button.dataset.icon);
        if (idleLabel) {
            const what = idleLabel.replace(/^Hear /, '');
            button.setAttribute('aria-label', state === 'idle' ? idleLabel : state === 'loading' ? `Getting ${what} ready` : `Stop ${what}`);
            button.title = button.getAttribute('aria-label');
        }
    }

    function finish(entry) {
        if (!entry) return;
        if (entry.audio) { entry.audio.pause(); entry.audio.removeAttribute('src'); }
        if (entry.url) URL.revokeObjectURL(entry.url);
        if (entry.utterance) speechSynthesis.cancel();
        setButton(entry.button, 'idle');
        emit(entry.key, 'idle');
        if (entry.resolve) entry.resolve();
    }

    function stop() {
        const entry = current;
        current = null;
        tokenCounter++;
        finish(entry);
        return !!entry;
    }

    function begin(opts) {
        stop();
        const entry = { token: ++tokenCounter, key: opts.key || null, button: opts.button || null };
        if (opts.label && entry.button) entry.button.dataset.label = opts.label;
        current = entry;
        announceStart();
        return entry;
    }

    const live = entry => current === entry && entry.token === tokenCounter;

    function playEntry(entry, blob) {
        return new Promise((resolve, reject) => {
            if (!live(entry)) return resolve();
            entry.resolve = resolve;
            entry.url = URL.createObjectURL(blob);
            entry.audio = new Audio(entry.url);
            entry.audio.onended = () => { if (live(entry)) { current = null; finish(entry); } else resolve(); };
            entry.audio.onerror = () => { if (live(entry)) { current = null; finish(entry); } reject(new Error('This sound could not be played.')); };
            setButton(entry.button, 'playing');
            emit(entry.key, 'playing');
            entry.audio.play().catch(error => { if (live(entry)) { current = null; finish(entry); } reject(error); });
        });
    }

    async function playBlob(blob, opts = {}) {
        const entry = begin(opts);
        return playEntry(entry, blob);
    }

    // ▶ button. A second press stops it.
    async function toggle(button, opts) {
        if (current && ((button && current.button === button) || (!button && opts.key && current.key === opts.key))) { stop(); return; }
        const entry = begin({ ...opts, button });
        setButton(button, 'loading', opts.label);
        emit(entry.key, 'loading');
        try {
            const blob = await opts.load();
            if (!live(entry)) return;
            await playEntry(entry, blob);
        } catch (error) {
            if (live(entry)) { current = null; finish(entry); }
            throw error;
        }
    }

    // The voice Lantern uses for spoken help: the main voice, the first voice of the
    // chosen mix, or a starter.
    async function helpVoice() {
        const s = await root.LanternSettings.getSettings(['selectedVoice', 'selectedSet', 'userSets']);
        if (s.selectedVoice) return s.selectedVoice;
        const mix = root.LanternSettings.mergeMixes(s.userSets || []).find(m => m.name.toLowerCase() === String(s.selectedSet || '').toLowerCase());
        if (mix && mix.voices && mix.voices[0]) return mix.voices[0].voice_id;
        return 'starter-alba';
    }

    async function synthesize(text) {
        const voice = await helpVoice();
        const key = voice + '\u0000' + text;
        if (!speechCache.has(key)) {
            const job = root.LanternApi.synthesize(text, voice, 'en');
            speechCache.set(key, job);
            job.catch(() => speechCache.delete(key));
        }
        return speechCache.get(key);
    }

    // Warm a line up so it plays at once later.
    function prefetch(text) { synthesize(text).catch(() => {}); }

    function speakWithBrowser(entry, text) {
        return new Promise(resolve => {
            if (!('speechSynthesis' in root)) return resolve();
            const u = new SpeechSynthesisUtterance(text);
            u.lang = 'en';
            u.rate = 0.95;
            entry.utterance = u;
            entry.resolve = resolve;
            const done = () => { clearTimeout(safety); if (live(entry)) { current = null; entry.utterance = null; finish(entry); } else resolve(); };
            // Some systems never fire "end"; don't let the helper wait forever.
            const safety = setTimeout(done, 2500 + text.split(/\s+/).length * 600);
            u.onend = u.onerror = done;
            setButton(entry.button, 'playing');
            emit(entry.key, 'playing');
            speechSynthesis.cancel();
            speechSynthesis.speak(u);
        });
    }

    // Say some words in the current voice (server), or the browser's voice if the server can't.
    async function speak(text, opts = {}) {
        if (opts.button && current && current.button === opts.button) { stop(); return; }
        const entry = begin(opts);
        setButton(entry.button, 'loading', opts.label);
        let blob = null;
        try { blob = await synthesize(text); } catch (e) { /* fall back below */ }
        if (!live(entry)) return;
        if (blob) {
            try { return await playEntry(entry, blob); } catch (e) { /* fall back to the browser voice */ }
            if (current && current !== entry) return;
            current = entry;
        }
        return speakWithBrowser(entry, text);
    }

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && current) {
            stop();
            event.stopPropagation();
            event.preventDefault();
            event.lanternStoppedSound = true;
        }
    }, true);

    // By key, for pages whose buttons draw their own state (onChange).
    function play(key, load) {
        return toggle(null, { key, load });
    }

    // The browser's own voice (works when the server is down). Press again to stop.
    function say(key, text) {
        if (current && key && current.key === key) { stop(); return Promise.resolve(); }
        const entry = begin({ key });
        return speakWithBrowser(entry, text);
    }

    function onChange(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
    }

    root.LanternHear = {
        toggle, play, say, speak, playBlob, prefetch, stop, onChange,
        isPlaying: () => !!current,
        playingKey: () => (current ? current.key : null)
    };
})(window);
