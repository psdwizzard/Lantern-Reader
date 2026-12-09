// Lantern Reader server client (the local TTS server, default http://localhost:8020).
// Needs ui/settings.js loaded first. Works in pages (<script>) and in the
// service worker (importScripts).
//
// Every request to the server goes through serverFetch(), which adds the
// X-Lantern header the server requires (without it the server answers 403).
// That is also why audio is never loaded with <audio src="http://..."> or
// new Audio(url): fetch it here, then play a blob URL.
//
// Every api function throws LanternApiError with a plain-English `message` the
// UI can show as-is; `code` is the server's error code ("server_unreachable"
// when the lantern has gone out).
(function (root) {
    class LanternApiError extends Error {
        constructor(code, message, status, details) { super(message); this.code = code; this.status = status; this.details = details || null; }
    }

    const DEFAULT_PORT = 8020;
    const LANGUAGE_NAMES_EN = { en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', nl: 'Dutch' };
    const UNREACHABLE = 'Your lantern has gone out. Open the Lantern app on this computer, then try again.';

    // Short, friendly words for the server's error codes.
    function friendlyMessage(code, body) {
        if (code === 'server_unreachable') return UNREACHABLE;
        if (code === 'language_not_installed') {
            const name = LANGUAGE_NAMES_EN[body && body.language] || 'This language';
            return `${name} isn’t downloaded yet. Open Settings to get it.`;
        }
        if (code === 'voice_model_not_set_up') return 'This voice needs the one-time voice setup. Pick a starter voice, or open Settings.';
        return null;
    }

    // --- Where the server is: one rule for the pages and the service worker ---

    // serverIp may be "localhost", "192.168.1.5", "host:port" or an old
    // "http://host[:port][/]". Direct mode is always plain http.
    function directBaseUrl(serverIp) {
        let host = String(serverIp || '').trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
        host = host.split(/[/?#]/)[0] || 'localhost';
        return /:\d+$/.test(host) ? `http://${host}` : `http://${host}:${DEFAULT_PORT}`;
    }

    // -> { connectionMode, baseUrl, relayUrl, serverIp }. Relay mode with no relay
    // address yet works like direct mode (the address box is still empty).
    function connectionFrom(s) {
        const settings = s || {};
        let relayUrl = String(settings.relayUrl || '').trim().replace(/\/+$/, '');
        if (relayUrl && !/^https?:\/\//i.test(relayUrl)) relayUrl = 'https://' + relayUrl;
        const serverIp = String(settings.serverIp || 'localhost');
        if (settings.connectionMode === 'relay' && relayUrl) {
            return { connectionMode: 'relay', baseUrl: relayUrl, relayUrl, serverIp };
        }
        return { connectionMode: 'direct', baseUrl: directBaseUrl(serverIp), relayUrl, serverIp };
    }

    async function connection() {
        return connectionFrom(await root.LanternSettings.getSettings(['connectionMode', 'serverIp', 'relayUrl']));
    }

    async function baseUrl() {
        return (await connection()).baseUrl;
    }

    // --- This browser's id, sent with every read so the server can tell readers apart ---

    let clientIdJob = null;
    function clientId() {
        if (!clientIdJob) {
            clientIdJob = (async () => {
                const stored = await chrome.storage.local.get('lanternClientId');
                if (stored && typeof stored.lanternClientId === 'string' && stored.lanternClientId) return stored.lanternClientId;
                const id = (root.crypto && root.crypto.randomUUID) ? root.crypto.randomUUID()
                    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
                await chrome.storage.local.set({ lanternClientId: id });
                return id;
            })().catch(error => {
                clientIdJob = null;
                throw error;
            });
        }
        return clientIdJob;
    }

    // --- The one way to talk to the server ---

    // fetch() with the X-Lantern header. `url` may be a full URL or a path
    // ("/voices"); paths use the current connection. Relay requests carry
    // cookies (Cloudflare Access). options.connectionMode says which mode a
    // full URL belongs to (defaults to sending cookies).
    async function serverFetch(url, options = {}) {
        let full = String(url);
        let mode = options.connectionMode;
        if (full.startsWith('/')) {
            const c = await connection();
            full = c.baseUrl + full;
            mode = c.connectionMode;
        }
        const headers = new Headers(options.headers || {});
        headers.set('X-Lantern', '1');
        const init = { ...options, headers };
        delete init.connectionMode;
        if (init.credentials === undefined && mode !== 'direct') init.credentials = 'include';
        return fetch(full, init);
    }

    async function errorFrom(response) {
        let body = null;
        try { body = await response.clone().json(); } catch (e) { /* not JSON */ }
        const code = (body && body.error) || `http_${response.status}`;
        const message = friendlyMessage(code, body) || (body && body.message) || 'Something went wrong. Please try again.';
        return new LanternApiError(code, message, response.status, body);
    }

    async function request(path, options = {}) {
        let response;
        try {
            response = await serverFetch(path, options);
        } catch (error) {
            throw new LanternApiError('server_unreachable', UNREACHABLE, 0);
        }
        if (!response.ok) throw await errorFrom(response);
        return response;
    }

    const json = r => r.json();
    const send = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

    // Say `text` with a voice. Returns a Blob (audio/wav). Relay-aware.
    async function synthesize(text, voiceId, language) {
        const c = await connection();
        const relay = c.connectionMode === 'relay';
        const body = relay
            ? { text, voiceId, language: language || 'en' }
            : { text, speaker_wav: voiceId, language: language || 'en' };
        const response = await request(relay ? '/api/tts/synthesize' : '/tts_to_audio/', send('POST', body));
        return response.blob();
    }

    const api = {
        baseUrl,
        connection,
        connectionFrom,
        directBaseUrl,
        serverFetch,
        errorFrom,
        friendlyMessage,
        clientId,
        LANGUAGE_NAMES_EN,
        health: () => request('/health').then(json),
        // { cloning: bool, voices: [{ id, name, sex, accent, age, style, language, notes,
        //   favorite, source, created, kind: "custom"|"starter", preview_url }] }
        // Never play preview_url directly: it needs the header. Use previewVoice().
        listVoices: () => request('/voices').then(json),
        // Returns a Blob (audio/wav). language: en/es/fr/de/it/pt/nl.
        previewVoice: (id, language = 'en') => request(`/voices/${encodeURIComponent(id)}/preview?language=${language}`).then(r => r.blob()),
        synthesize,
        // wavBlob: a WAV Blob; details: { name, sex, accent, age, style, language, notes, source: "file"|"mic"|"computer" }
        addVoice: (wavBlob, details) => {
            const form = new FormData();
            form.append('file', wavBlob, 'voice.wav');
            for (const [key, value] of Object.entries(details || {})) if (value !== undefined && value !== null) form.append(key, value);
            return request('/voices', { method: 'POST', body: form }).then(json);
        },
        updateVoice: (id, changes) => request(`/voices/${encodeURIComponent(id)}`, send('PATCH', changes)).then(json),
        deleteVoice: id => request(`/voices/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(json),       // -> { trash_id }
        restoreVoice: trashId => request(`/voices/trash/${encodeURIComponent(trashId)}/restore`, { method: 'POST' }).then(json),
        // [{ code, name, loaded, installed, downloading, cloning, download_mb,
        //    translation_installed (only with `source`, when source != code) }]
        // download_mb > 0 means picking it downloads that much now: ask first.
        languages: source => request('/languages' + (source ? `?source=${encodeURIComponent(source)}` : '')).then(json),
        // Warm a language up when the user picks it (and the translator from `source`).
        prepareLanguage: (code, source) => request(`/languages/${code}/prepare`, send('POST', { source: source || null })).then(json),
        translate: (text, source, target) => request('/translate', send('POST', { text, source, target })).then(json)
    };

    root.LanternApi = api;
    root.LanternApiError = LanternApiError;
})(typeof self !== 'undefined' ? self : window);
