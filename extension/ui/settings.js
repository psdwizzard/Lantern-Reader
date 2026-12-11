// Sunlit settings: one place for every user setting.
//
// Settings live in chrome.storage.sync so they follow the user to every
// computer signed in to the same Chrome profile (free, no servers of ours).
// Sync has small quotas (8 KB per key, ~100 KB total), which is plenty for
// settings, the dictionary, site voices and mixes. Voice audio never syncs;
// it stays on each computer's Sunlit server.
//
// Works in the service worker (importScripts) and in pages (<script>).
(function (root) {
    const DEFAULTS = {
        // Voice
        selectedVoice: '',          // voice id, e.g. "F_Brittany" or "starter-alba"
        selectedSet: '',            // mix name when a mix is chosen instead of a voice
        siteVoices: {},             // { "claude.ai": "<voice id>" | "set:<mix name>" }
        userSets: [],               // mixes: [{ name, voices: [{ name, voice_id }] }]
        // Reading
        speed: 1.0,                 // 0.5 .. 2.0, pitch preserved
        readLanguage: '',           // '' = same as the page, else en/es/fr/de/it/pt/nl
        dictionary: {},             // { word: "how to say it" }
        // Reading help (each can be switched off)
        highlightSentence: true,
        highlightWord: true,
        readingRuler: false,
        cleanPage: false,
        clickToHear: false,
        // Look
        theme: 'dark',              // 'dark' | 'light' | 'system' (same as my computer)
        accent: 'amber',            // 'amber' | 'emerald' (hidden: click the About logo 5 times)
        readingFont: 'lexend',      // 'opendyslexic' | 'lexend' | 'atkinson' | 'system'
        textSize: 'md',             // 'sm' | 'md' | 'lg' | 'xl'
        // Connection (advanced)
        connectionMode: 'direct',   // 'direct' | 'relay'
        serverIp: 'localhost',
        relayUrl: ''
    };
    const KEYS = Object.keys(DEFAULTS);

    // A value too big for chrome.storage.sync (8 KB per key, ~100 KB in all) is
    // kept on this computer in chrome.storage.local under OVERFLOW + key. Reads
    // prefer that copy; the next save that fits in sync removes it again.
    // Storage keys keep the old 'lantern' prefix on purpose so settings survive the rename.
    const OVERFLOW = 'lanternOverflow.';
    const local = () => chrome.storage.local;
    const sync = () => chrome.storage.sync;

    async function syncGet(keys) {
        try { return (await sync().get(keys)) || {}; } catch (error) { return {}; }
    }

    // Save one key: sync if it fits, else this computer only. Throws when neither works.
    async function saveOne(key, value) {
        try {
            await sync().set({ [key]: value });
            await local().remove(OVERFLOW + key).catch(() => {});
        } catch (error) {
            console.warn(`[Sunlit] "${key}" is too big to sync; keeping it on this computer.`, error);
            await local().set({ [OVERFLOW + key]: value });
        }
    }

    // One-time move from chrome.storage.local (older versions) into sync, one key
    // at a time so one big value (a long dictionary) cannot block the others.
    async function migrate() {
        const { settingsMigrated } = await local().get('settingsMigrated');
        if (settingsMigrated) return;
        const old = await local().get(KEYS);
        const current = await syncGet(KEYS);
        let allMoved = true;
        for (const key of KEYS) {
            if (old[key] === undefined || old[key] === null || current[key] !== undefined) continue;
            try {
                await saveOne(key, old[key]);
            } catch (error) {
                allMoved = false;
                console.warn(`[Sunlit] Could not move the "${key}" setting:`, error);
            }
        }
        if (allMoved) await local().set({ settingsMigrated: true });
    }

    let migrating = null;
    function ready() {
        if (!migrating) migrating = migrate().catch(error => console.warn('[Sunlit] settings migration failed:', error));
        return migrating;
    }

    async function getSettings(keys) {
        await ready();
        const wanted = keys || KEYS;
        const [stored, overflow] = await Promise.all([
            syncGet(wanted),
            local().get(wanted.map(key => OVERFLOW + key)).catch(() => ({}))
        ]);
        const result = {};
        for (const key of wanted) {
            const big = overflow[OVERFLOW + key];
            const value = big !== undefined && big !== null ? big : stored[key];
            result[key] = value !== undefined && value !== null ? value : structuredClone(DEFAULTS[key]);
        }
        return result;
    }

    // Rejects (error.keys = the keys that were not saved) only when a value could
    // not be saved anywhere. Callers show "Couldn't save" then.
    async function setSettings(values) {
        await ready();
        const keys = Object.keys(values || {});
        if (!keys.length) return;
        try {
            await sync().set(values);
            await local().remove(keys.map(key => OVERFLOW + key)).catch(() => {});
            return;
        } catch (error) {
            // Too big (or too many writes) for sync: save key by key below.
        }
        const failed = [];
        for (const key of keys) {
            try { await saveOne(key, values[key]); } catch (error) { failed.push(key); }
        }
        if (failed.length) {
            const error = new Error('Couldn\u2019t save. Please try again.');
            error.keys = failed;
            throw error;
        }
    }

    // callback(changes) with { key: newValue } for settings keys only (the value
    // this computer actually uses, so an overflow copy wins over sync).
    function onSettingsChanged(callback) {
        chrome.storage.onChanged.addListener((changes, area) => {
            const keys = [];
            for (const name of Object.keys(changes)) {
                if (area === 'sync' && name in DEFAULTS) keys.push(name);
                else if (area === 'local' && name.startsWith(OVERFLOW) && name.slice(OVERFLOW.length) in DEFAULTS) keys.push(name.slice(OVERFLOW.length));
            }
            if (!keys.length) return;
            getSettings([...new Set(keys)]).then(callback).catch(error => console.warn('[Sunlit] Could not read changed settings:', error));
        });
    }

    // Mixes from several places, later lists winning on a name clash (case-
    // insensitive), empty or broken mixes dropped. Order: shipped files first,
    // then the user's own mixes (settings.userSets), so the user's mix wins.
    function mergeMixes(...lists) {
        const seen = new Set();
        return lists.flat()
            .filter(set => set && typeof set.name === 'string' && set.name && Array.isArray(set.voices)
                && set.voices.some(v => v && v.voice_id))
            .reverse()
            .filter(set => { const k = set.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
            .reverse()
            .map(set => ({ ...set, voices: set.voices.filter(v => v && v.voice_id) }));
    }

    root.SunlitSettings = { DEFAULTS, getSettings, setSettings, onSettingsChanged, mergeMixes };
})(typeof self !== 'undefined' ? self : window);
