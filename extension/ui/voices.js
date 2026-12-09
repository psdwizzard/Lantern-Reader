// Lantern Reader voice helpers shared by the popup and Settings (and free for
// the Voice Library to use): badges in the spec's order, mixes, the per-site
// matching rules (same as background.js findSiteVoice) and a one-sound-at-a-time
// preview player. Needs ui/settings.js, ui/api.js and ui/hear.js first.
(function (root) {
    const LANGUAGE_NAMES = { en: 'English', es: 'Español', fr: 'Français', de: 'Deutsch', it: 'Italiano', pt: 'Português', nl: 'Nederlands' };
    const SEX = { female: 'Female', male: 'Male', other: 'Other' };
    const AGE = { child: 'Child', young: 'Young', adult: 'Adult', older: 'Older' };

    const cap = text => String(text || '').trim().replace(/^./, c => c.toUpperCase());

    // Old settings stored "M_Jefferson.wav"; the server's ids drop the ".wav".
    const voiceKey = id => String(id || '').replace(/\.wav$/i, '');

    function findVoice(voices, id) {
        const key = voiceKey(id);
        return (voices || []).find(v => voiceKey(v.id) === key) || null;
    }

    // A readable name when the server is not there to ask.
    function nameFromId(id) {
        return cap(voiceKey(id).replace(/^starter-/, '').replace(/[_-]+/g, ' ')) || 'No voice yet';
    }

    // Badges, in order: Yours/Starter · sex · accent · age · style · language
    function badges(voice) {
        if (!voice) return [];
        const out = [];
        out.push(voice.kind === 'starter' ? { text: 'Starter', kind: 'starter' } : { text: 'Yours', kind: 'yours' });
        if (SEX[voice.sex]) out.push({ text: SEX[voice.sex] });
        if (voice.accent) out.push({ text: cap(voice.accent) });
        if (AGE[voice.age]) out.push({ text: AGE[voice.age] });
        String(voice.style || '').split(/[,;]/).map(cap).filter(Boolean).slice(0, 2).forEach(text => out.push({ text }));
        if (voice.language && voice.language !== 'en' && LANGUAGE_NAMES[voice.language]) out.push({ text: LANGUAGE_NAMES[voice.language], lang: voice.language });
        return out;
    }

    function renderBadges(container, list) {
        container.replaceChildren(...list.map(b => {
            const el = document.createElement('span');
            el.className = 'lr-badge' + (b.kind ? ` lr-badge--${b.kind}` : '');
            el.textContent = b.text;
            if (b.lang) el.lang = b.lang;
            return el;
        }));
    }

    // Mixes: shipped voiceSets.json + optional voiceSets.local.json + settings.userSets.
    // A user's mix wins over a shipped one with the same name; empty mixes are
    // dropped (LanternSettings.mergeMixes, the same rule background.js uses).
    async function loadMixes() {
        const shipped = await Promise.all(['voiceSets.json', 'voiceSets.local.json'].map(file =>
            fetch(chrome.runtime.getURL(file)).then(r => (r.ok ? r.json() : [])).catch(() => [])));
        const { userSets } = await root.LanternSettings.getSettings(['userSets']);
        return root.LanternSettings.mergeMixes(...shipped.map(list => (Array.isArray(list) ? list : [])), Array.isArray(userSets) ? userSets : []);
    }

    // Per-site rules (keep in step with background.js).
    function siteKeyFromUrl(url) {
        try {
            const parsed = new URL(url);
            if (!/^https?:$/.test(parsed.protocol)) return '';
            return parsed.hostname.toLowerCase().replace(/^www\./, '');
        } catch (e) {
            return '';
        }
    }

    function findSiteVoice(siteVoices, url) {
        const key = siteKeyFromUrl(url);
        if (!key || !siteVoices) return null;
        let best = null;
        for (const site of Object.keys(siteVoices)) {
            if ((key === site || key.endsWith('.' + site)) && (!best || site.length > best.length)) best = site;
        }
        return best ? { site: best, value: siteVoices[best] } : null;
    }

    // "set:<mix>" or a voice id -> { kind: 'mix'|'voice', id, name }
    function describeValue(value, voices, mixes) {
        const text = String(value || '');
        if (text.startsWith('set:')) {
            const name = text.slice(4);
            const mix = (mixes || []).find(m => m.name.toLowerCase() === name.toLowerCase());
            return { kind: 'mix', id: name, name: cap(name), mix };
        }
        const voice = findVoice(voices, text);
        return { kind: 'voice', id: text, name: voice ? voice.name : nameFromId(text), voice };
    }

    // One sound at a time, through the shared player (ui/hear.js), so the
    // popup, Settings and the Voice Library never play over each other.
    // play(key, loader) where loader() -> Promise<Blob>; say(key, text) uses the
    // browser's voice. onChange(key|null, state) with state 'loading' | 'playing' | 'idle'.
    function createPlayer(onChange) {
        const Hear = root.LanternHear;
        Hear.onChange((key, state) => onChange(key, state));
        return {
            play: (key, loader) => Hear.play(key, loader),
            say: (key, text) => { Hear.say(key, text); },
            stop: () => { Hear.stop(); },
            get current() { return Hear.playingKey(); }
        };
    }

    // Synthesize a short phrase with a voice (Tricky words "test", mix previews).
    function synthesize(text, voiceId, language) {
        return root.LanternApi.synthesize(text, voiceId, language);
    }

    root.LanternVoices = {
        LANGUAGE_NAMES, voiceKey, findVoice, nameFromId, badges, renderBadges, loadMixes,
        siteKeyFromUrl, findSiteVoice, describeValue, createPlayer, synthesize
    };
})(window);
