// Lantern Reader background service worker: the read-aloud pipeline.
// Settings (voice, speed, read language, site voices, dictionary, connection)
// come from LanternSettings (chrome.storage.sync). Only transient state lives here.
// Server calls go through LanternApi.serverFetch (adds the X-Lantern header);
// the server address comes from LanternApi.connectionFrom, the same rule the
// pages use.
importScripts('ui/settings.js', 'ui/api.js');

// Create context menu on installation
chrome.runtime.onInstalled.addListener(function() {
    chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create({
        id: "readAloud",
        title: "Read aloud with Lantern",
        contexts: ["selection"]
    });

    // Google Docs paints its text onto a <canvas>, so there is no real DOM
    // selection for the "selection" context above to attach to. Instead we
    // offer a Docs-specific item that reads whatever the user last copied
    // (Ctrl+C). It uses the "all" context because Docs never reports a
    // selection to the browser.
    chrome.contextMenus.create({
        id: "readAloudDocs",
        title: "Read copied text with Lantern",
        contexts: ["all"],
        documentUrlPatterns: ["*://docs.google.com/*"]
    });
    });
});

// Mixes ("voice sets"): the shipped voiceSets.json, the optional personal
// voiceSets.local.json (gitignored) and the user's own mixes from settings
// (userSets, made in the Voice Library). Each is { name, voices: [{ name, voice_id }] }.
// Same rule as the popup and Settings (LanternSettings.mergeMixes): a user's mix
// wins over a shipped one with the same name, and empty mixes are skipped.
async function loadVoiceSets() {
    const shipped = await Promise.all(['voiceSets.json', 'voiceSets.local.json'].map(file =>
        fetch(chrome.runtime.getURL(file))
            .then(response => (response.ok ? response.json() : []))
            .catch(() => [])));
    const { userSets } = await LanternSettings.getSettings(['userSets']);
    return LanternSettings.mergeMixes(...shipped.map(list => (Array.isArray(list) ? list : [])), Array.isArray(userSets) ? userSets : []);
}

// A random voice from the named mix, or null when there is no such mix (or it is empty).
function randomVoiceFromSet(setName, voiceSets) {
    const name = String(setName || '').toLowerCase();
    const set = voiceSets.find(s => s.name.toLowerCase() === name);
    if (!set || !set.voices.length) {
        console.warn(`[Lantern] Mix "${setName}" was not found or is empty.`);
        return null;
    }
    return set.voices[Math.floor(Math.random() * set.voices.length)].voice_id;
}

function isCloudflareAccessUrl(url) {
    return typeof url === 'string' && url.includes('cloudflareaccess.com');
}

// With chunked reads several requests can hit the Access redirect at once;
// open the sign-in page only once per burst.
let lastSignInTabAt = 0;

function openSignInTab(url) {
    const now = Date.now();
    if (now - lastSignInTabAt < 10000) {
        return;
    }
    lastSignInTabAt = now;
    chrome.tabs.create({ url });
}

function signInRequiredError(relayUrl) {
    const error = new Error(`Cloudflare Access sign-in required for ${relayUrl}`);
    error.authRequired = true;
    return error;
}

function ensureRelayAuthenticated(response, relayUrl) {
    if (response.redirected && isCloudflareAccessUrl(response.url)) {
        openSignInTab(response.url);
        throw signInRequiredError(relayUrl);
    }

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/html') && isCloudflareAccessUrl(response.url)) {
        openSignInTab(response.url);
        throw signInRequiredError(relayUrl);
    }

    return response;
}

function blobToDataUrl(blob) {
    return blob.arrayBuffer().then(buffer => {
        let binary = '';
        const bytes = new Uint8Array(buffer);
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
        }
        return `data:${blob.type || 'audio/wav'};base64,${btoa(binary)}`;
    });
}

function injectContentScript(tabId) {
    return new Promise((resolve, reject) => {
        chrome.scripting.executeScript({
            target: { tabId },
            files: ['content.js', 'onpage.js']
        }, () => {
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
                return;
            }
            resolve();
        });
    });
}

let creatingOffscreenDocument = null;

async function hasOffscreenDocument() {
    const offscreenUrl = chrome.runtime.getURL('offscreen.html');

    if (chrome.runtime.getContexts) {
        const contexts = await chrome.runtime.getContexts({
            contextTypes: ['OFFSCREEN_DOCUMENT'],
            documentUrls: [offscreenUrl]
        });
        return contexts.length > 0;
    }

    // getContexts was added after the original offscreen API.
    return chrome.offscreen.hasDocument();
}

async function ensureOffscreenDocument() {
    if (await hasOffscreenDocument()) {
        return;
    }

    // Several synthesis requests can finish together. Only create one document.
    if (!creatingOffscreenDocument) {
        // One document does both jobs: it plays the audio, and in Google Docs
        // (where there is no page selection) it reads the copied text, so the
        // clipboard is never touched from inside a web page.
        creatingOffscreenDocument = chrome.offscreen.createDocument({
            url: 'offscreen.html',
            reasons: ['AUDIO_PLAYBACK', 'CLIPBOARD'],
            justification: 'Play read-aloud audio, and read the copied text in Google Docs'
        }).finally(() => {
            creatingOffscreenDocument = null;
        });
    }

    await creatingOffscreenDocument;
}

function sendToOffscreen(message) {
    return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ target: 'offscreen', ...message }, response => {
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
                return;
            }
            resolve(response || {});
        });
    });
}

// Clipboard, Google Docs only: read or write it in the offscreen document.
// Resolves to { ok, text }; ok is false when the offscreen document could not do it.
async function offscreenClipboard(action, text) {
    try {
        await ensureOffscreenDocument();
        const response = await sendToOffscreen({ action, text });
        return { ok: !!response.ok, text: typeof response.text === 'string' ? response.text : '' };
    } catch (error) {
        console.warn('[Lantern] Offscreen clipboard failed:', error);
        return { ok: false, text: '' };
    }
}

// The copied text in Google Docs. Falls back to the Docs tab's content script
// (which only answers on docs.google.com) if the offscreen document cannot.
async function readDocsClipboard(tabId) {
    const result = await offscreenClipboard('readClipboard');
    if (result.ok) return result.text;
    if (!tabId) return '';
    return getReadableTextFromTab(tabId, 'readClipboardText').catch(() => '');
}

async function writeDocsClipboard(tabId, text) {
    const result = await offscreenClipboard('writeClipboard', text);
    if (result.ok || !tabId) return;
    await messageTab(tabId, { action: 'writeClipboardText', text });
}

// A short message on the page itself (in the mini-player), e.g. when there is
// nothing selected. Best effort: some pages cannot be messaged.
function tellPage(tabId, text) {
    if (!tabId || !text) return;
    try {
        chrome.tabs.sendMessage(tabId, { action: 'lanternNotice', text }, () => { void chrome.runtime.lastError; });
    } catch (error) {
        // The tab is gone.
    }
}

// Best-effort message to a tab that must NOT inject the content script (used
// for stop/status, where a missing receiver just means nothing is playing).
function messageTabNoInject(tabId, message) {
    return new Promise(resolve => {
        chrome.tabs.sendMessage(tabId, message, response => {
            void chrome.runtime.lastError;
            resolve(response || null);
        });
    });
}

// --- Text chunking --------------------------------------------------------
//
// Long selections are split so the first audio can start after one short
// request instead of after the whole text has been synthesized. The first
// chunk is a single sentence (or its first clause, if it is long); the rest
// are packed into growing chunks and only ever split inside a sentence when
// that sentence is very long.

const TARGET_CHUNK_CHARS = 200;
const MAX_SENTENCE_CHARS = 400;
const MAX_IN_FLIGHT = 2;      // concurrent synthesis requests per read
const MAX_AHEAD = 3;          // chunks fetched ahead of the one playing

// Sentence end = terminal punctuation, optional closing quote/bracket, the
// optional pause comma preprocessing appends ("end., Next"), then whitespace.
// Decimals ("3.14") and URLs (already replaced by "URL") have no whitespace
// after the dot, so they are never split.
const SENTENCE_BOUNDARY = /(?<=[.!?…]+["'”’)\]]*,?)\s+/;

function packPieces(pieces, joiner, target) {
    const out = [];
    let current = '';
    for (const piece of pieces) {
        if (!piece) continue;
        if (current && current.length + joiner.length + piece.length > target) {
            out.push(current);
            current = piece;
        } else {
            current = current ? current + joiner + piece : piece;
        }
    }
    if (current) out.push(current);
    return out;
}

// Split a sentence longer than MAX_SENTENCE_CHARS on commas/semicolons/colons,
// falling back to word boundaries for a clause that is still too long.
function splitLongSentence(sentence) {
    if (sentence.length <= MAX_SENTENCE_CHARS) {
        return [sentence];
    }
    const clauses = sentence.split(/(?<=[,;:])\s+/).flatMap(clause => {
        if (clause.length <= MAX_SENTENCE_CHARS) return [clause];
        const words = clause.split(/\s+/).flatMap(word =>
            word.length <= TARGET_CHUNK_CHARS ? [word] : word.match(new RegExp(`.{1,${TARGET_CHUNK_CHARS}}`, 'g')));
        return packPieces(words, ' ', TARGET_CHUNK_CHARS);
    });
    return packPieces(clauses, ' ', TARGET_CHUNK_CHARS);
}

// Abbreviations preprocessing does not expand ("St.", "vs.") and initials
// ("J. R. R.", "U.S.") end in a dot but do not end a sentence.
const NON_TERMINAL_DOT = /(?:^|[\s,(])(?:[A-Za-z]|St|Sr|Jr|vs|Mt|No|Inc|Ltd|Co|Corp|Fig|Vol|approx)\.,?$/;

function joinFalseBreaks(parts) {
    const out = [];
    for (const part of parts) {
        if (out.length && NON_TERMINAL_DOT.test(out[out.length - 1])) {
            out[out.length - 1] += ' ' + part;
        } else {
            out.push(part);
        }
    }
    return out;
}

function cleanChunk(chunk) {
    // Drop the stray pause commas preprocessing leaves at the edges.
    return chunk.replace(/^[\s,]+/, '').replace(/[\s,]+$/, '');
}

// `paragraphs` are already preprocessed strings. Returns the ordered chunks.
// Later chunks grow: the second is small enough to be synthesized while the
// first (one sentence) plays, then chunks get longer so there are fewer seams.
const RAMP_TARGETS = [140, 220, 300];
const FIRST_CHUNK_SOFT_MAX = 160;

function packRamped(pieces) {
    const out = [];
    let current = '';
    for (const piece of pieces) {
        const target = RAMP_TARGETS[Math.min(out.length, RAMP_TARGETS.length - 1)];
        if (current && current.length + 1 + piece.length > target) {
            out.push(current);
            current = piece;
        } else {
            current = current ? current + ' ' + piece : piece;
        }
    }
    if (current) out.push(current);
    return out;
}

// A long opening sentence would delay the first audio, so split it at a
// clause boundary (comma/semicolon/colon) when there is a natural one.
function splitFirstSentence(sentence) {
    if (sentence.length <= FIRST_CHUNK_SOFT_MAX) {
        return [sentence];
    }
    const boundary = /[,;:]\s+/g;
    let cut = -1;
    let match;
    while ((match = boundary.exec(sentence)) !== null) {
        const end = match.index + 1;
        if (end > 140) break;
        if (end >= 40) cut = end;
    }
    if (cut < 0) {
        return [sentence];
    }
    return [sentence.slice(0, cut), sentence.slice(cut).trim()];
}

// `paragraphs` are already preprocessed strings. Returns the ordered chunks.
function buildChunks(paragraphs) {
    const sentences = [];
    for (const paragraph of paragraphs) {
        for (const sentence of joinFalseBreaks(paragraph.split(SENTENCE_BOUNDARY))) {
            const cleaned = cleanChunk(sentence);
            if (cleaned) sentences.push(...splitLongSentence(cleaned));
        }
    }
    if (sentences.length === 0) return [];

    const [firstSentence, ...restSentences] = sentences;
    const [first, ...firstRest] = splitFirstSentence(firstSentence);
    return [first, ...packRamped([...firstRest, ...restSentences])]
        .map(cleanChunk)
        .filter(chunk => /[\p{L}\p{N}]/u.test(chunk));
}

// --- Read plans: chunks that remember where they came from -----------------
//
// On-page highlighting needs to know which part of the ORIGINAL text each
// chunk speaks, but chunk text is preprocessed (tricky words, abbreviations,
// pause commas). So the original text is split first, keeping offsets, and
// each piece is preprocessed on its own. The packing mirrors buildChunks.
// Returns { chunks: [spoken text], ranges: [{ start, end, sentences: [[s, e]] }] }
// with offsets into `text`.

// Abbreviations that preprocessing expands ("Dr." -> "Doctor") never end a
// sentence either, so they join here too.
const ORIGINAL_NON_TERMINAL = /(?:^|[\s,(])(?:[A-Za-z]|St|Sr|Jr|vs|Mt|No|Inc|Ltd|Co|Corp|Fig|Vol|approx|Dr|Mr|Mrs|Ms|Prof|etc|e\.g|i\.e)\.$/;
const ORIGINAL_SENTENCE_BOUNDARY = /(?<=[.!?…]+["'”’)\]]*)\s+/g;

// Non-empty, whitespace-trimmed pieces of str between matches of `regex` (global).
function splitWithOffsets(str, base, regex) {
    const out = [];
    const push = (a, b) => {
        while (a < b && /\s/.test(str[a])) a++;
        while (b > a && /\s/.test(str[b - 1])) b--;
        if (b > a) out.push({ start: base + a, end: base + b });
    };
    let pos = 0;
    for (const match of str.matchAll(regex)) {
        push(pos, match.index);
        pos = match.index + match[0].length;
    }
    push(pos, str.length);
    return out;
}

function packRanges(pieces, target) {
    const out = [];
    let current = null;
    for (const piece of pieces) {
        if (current && (piece.end - current.start) > target) {
            out.push(current);
            current = { ...piece };
        } else if (current) {
            current.end = piece.end;
        } else {
            current = { ...piece };
        }
    }
    if (current) out.push(current);
    return out;
}

function splitLongOriginal(text, sentence) {
    if (sentence.end - sentence.start <= MAX_SENTENCE_CHARS) return [sentence];
    const clauses = splitWithOffsets(text.slice(sentence.start, sentence.end), sentence.start, /(?<=[,;:])\s+/g).flatMap(clause => {
        if (clause.end - clause.start <= MAX_SENTENCE_CHARS) return [clause];
        const words = splitWithOffsets(text.slice(clause.start, clause.end), clause.start, /\s+/g).flatMap(word => {
            if (word.end - word.start <= TARGET_CHUNK_CHARS) return [word];
            const parts = [];
            for (let at = word.start; at < word.end; at += TARGET_CHUNK_CHARS) parts.push({ start: at, end: Math.min(word.end, at + TARGET_CHUNK_CHARS) });
            return parts;
        });
        return packRanges(words, TARGET_CHUNK_CHARS);
    });
    return packRanges(clauses, TARGET_CHUNK_CHARS);
}

function splitFirstOriginal(text, unit) {
    const sentence = text.slice(unit.start, unit.end);
    if (sentence.length <= FIRST_CHUNK_SOFT_MAX) return [unit];
    const boundary = /[,;:]\s+/g;
    let cut = -1;
    let match;
    while ((match = boundary.exec(sentence)) !== null) {
        const end = match.index + 1;
        if (end > 140) break;
        if (end >= 40) cut = end;
    }
    if (cut < 0) return [unit];
    let second = unit.start + cut;
    while (second < unit.end && /\s/.test(text[second])) second++;
    return [{ start: unit.start, end: unit.start + cut }, { start: second, end: unit.end }];
}

// options.wholeSentences: the text will be translated, so never cut the first
// sentence at a clause; the translator should always see whole sentences.
function buildReadPlan(text, dictionary, options = {}) {
    const units = [];   // { start, end, sentence }
    let sentenceId = 0;
    for (const paragraph of splitWithOffsets(text, 0, /\n\s*\n/g)) {
        const pieces = splitWithOffsets(text.slice(paragraph.start, paragraph.end), paragraph.start, ORIGINAL_SENTENCE_BOUNDARY);
        const sentences = [];
        for (const piece of pieces) {
            const last = sentences[sentences.length - 1];
            if (last && ORIGINAL_NON_TERMINAL.test(text.slice(last.start, last.end))) last.end = piece.end;
            else sentences.push({ ...piece });
        }
        for (const sentence of sentences) {
            const id = sentenceId++;
            for (const piece of splitLongOriginal(text, sentence)) units.push({ ...piece, sentence: id });
        }
    }
    if (!units.length) return { chunks: [], ranges: [] };

    // The first chunk is one sentence (or its first clause); the rest grow.
    const [first, ...rest] = units;
    const firstPieces = options.wholeSentences ? [first] : splitFirstOriginal(text, first);
    const ordered = [...firstPieces.map(piece => ({ ...piece, sentence: first.sentence })), ...rest];
    const groups = [[ordered[0]]];
    let current = null;
    let currentLength = 0;
    let packed = 0;
    for (const unit of ordered.slice(1)) {
        const length = unit.end - unit.start;
        const target = RAMP_TARGETS[Math.min(packed, RAMP_TARGETS.length - 1)];
        if (current && currentLength + 1 + length > target) {
            groups.push(current);
            packed++;
            current = [unit];
            currentLength = length;
        } else if (current) {
            current.push(unit);
            currentLength += 1 + length;
        } else {
            current = [unit];
            currentLength = length;
        }
    }
    if (current) groups.push(current);

    const chunks = [];
    const ranges = [];
    for (const group of groups) {
        const spoken = cleanChunk(group
            .map(unit => preprocessAdvancedText(applyDictionary(text.slice(unit.start, unit.end), dictionary)))
            .filter(Boolean)
            .join(' '));
        if (!/[\p{L}\p{N}]/u.test(spoken)) continue;
        const sentences = [];
        for (const unit of group) {
            const last = sentences[sentences.length - 1];
            if (last && last.id === unit.sentence) last.end = unit.end;
            else sentences.push({ id: unit.sentence, start: unit.start, end: unit.end });
        }
        chunks.push(spoken);
        ranges.push({ start: group[0].start, end: group[group.length - 1].end, sentences: sentences.map(s => [s.start, s.end]) });
    }
    return { chunks, ranges };
}

// Pause to leave after a chunk once the player has trimmed its silence:
// a sentence break gets a sentence-length pause, a clause break a short one.
function pauseAfterChunk(chunk) {
    return /[.!?\u2026]["'\u201d\u2019)\]]*$/.test(chunk) ? 0.3 : 0.15;
}

// Tricky words: { word: "how to say it" }. Words are matched whole (not inside
// a longer word, in any alphabet), ignoring case, and taken literally: "C++",
// "Zoë" and "$5" all work, and "$&" in what to say is not special. All words
// are replaced in one pass (longest first), so a replacement is never itself
// replaced again. A broken entry is skipped; it can never stop a read.
function escapeRegExp(text) {
    return text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
}

function applyDictionary(text, dictionary) {
    if (!dictionary || typeof dictionary !== 'object') return text;
    const sayings = new Map();   // lower-case word -> how to say it
    const patterns = [];
    for (const [rawWord, said] of Object.entries(dictionary)) {
        const word = String(rawWord || '').trim();
        if (!word || typeof said !== 'string' || sayings.has(word.toLowerCase())) continue;
        const pattern = escapeRegExp(word);
        try {
            new RegExp(pattern, 'giu');
        } catch (error) {
            console.warn(`[Lantern] Skipping the tricky word "${word}":`, error);
            continue;
        }
        sayings.set(word.toLowerCase(), said);
        patterns.push({ word, pattern });
    }
    if (!patterns.length) return text;
    patterns.sort((a, b) => b.word.length - a.word.length);
    try {
        const regex = new RegExp(`(?<![\\p{L}\\p{N}])(?:${patterns.map(p => p.pattern).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
        return text.replace(regex, match => {
            const said = sayings.get(match.toLowerCase());
            if (said !== undefined) return said;
            // Case folding the regex did that toLowerCase() does not (rare).
            for (const [word, value] of sayings) {
                if (word.localeCompare(match, undefined, { sensitivity: 'accent' }) === 0) return value;
            }
            return match;
        });
    } catch (error) {
        console.warn('[Lantern] Tricky words were skipped for this read:', error);
        return text;
    }
}

// --- Read sessions --------------------------------------------------------
//
// One read = one session: chunks are synthesized with at most MAX_IN_FLIGHT
// requests at a time and at most MAX_AHEAD chunks ahead of playback, then
// handed to the player strictly in order. Stopping aborts every pending
// request and clears the player's queue.

let currentRead = null;

function newReadId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function isAbortError(error) {
    return error && (error.name === 'AbortError' || error.message === 'Read cancelled');
}

// Per-site voices: settings.siteVoices maps a site ("claude.ai") to a voice id
// or "set:<mix name>". A rule also covers that site's subdomains. (The popup
// uses the same rules for its "Always use this voice on ..." switch.)
function siteKeyFromUrl(url) {
    try {
        const parsed = new URL(url);
        if (!/^https?:$/.test(parsed.protocol)) return '';
        return parsed.hostname.toLowerCase().replace(/^www\./, '');
    } catch (error) {
        return '';
    }
}

function findSiteVoice(siteVoices, url) {
    const key = siteKeyFromUrl(url);
    if (!key || !siteVoices) return null;
    let best = null;
    for (const site of Object.keys(siteVoices)) {
        if ((key === site || key.endsWith('.' + site)) && (!best || site.length > best.length)) {
            best = site;
        }
    }
    return best ? { site: best, value: siteVoices[best] } : null;
}

async function activeTab() {
    try {
        const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        return tabs[0] || null;
    } catch (error) {
        return null;
    }
}

// The voice for a read: a random voice from the mix, else the main voice.
// A mix that is missing or empty falls back to the main voice (or, with no
// main voice, a starter voice) instead of failing the read.
async function resolveVoiceId(selectedSet, selectedVoice) {
    if (selectedSet) {
        const picked = randomVoiceFromSet(selectedSet, await loadVoiceSets());
        if (picked) return picked;
    }
    if (selectedVoice) {
        return selectedVoice;
    }
    // Nothing picked yet (a fresh install): a friendly starter voice.
    return DEFAULT_VOICE;
}

// --- Connection -------------------------------------------------------------

const DEFAULT_VOICE = 'starter-alba';

// One rule for every part of Lantern (ui/api.js): relay only with a relay
// address, old "http://host" addresses cleaned up.
function connectionFromSettings(stored) {
    return LanternApi.connectionFrom(stored);
}

// Every server request: adds the X-Lantern header, and cookies for the relay.
function serverFetch(url, connection, options = {}) {
    return LanternApi.serverFetch(url, { ...options, connectionMode: connection.connectionMode });
}

// A read error the popup and the mini-player can show: { code, message }.
const READ_ERRORS = {
    setup_failed: 'Something went wrong. Please try again.',
    no_audio: 'Lantern couldn’t make any sound. Please try again.',
    empty: 'There are no words to read there.',
    player_unreachable: 'Lantern couldn’t play the sound. Please try again.',
    resume_failed: 'Lantern couldn’t carry on. Press Play to start again.',
    sign_in: 'Please sign in, then try again.',
    no_text: 'Select some words first.',
    no_copied_text: 'Copy some words first, then try again.'
};

function readError(code, details) {
    const message = LanternApi.friendlyMessage(code, details) || READ_ERRORS[code] || READ_ERRORS.setup_failed;
    return { code, message };
}

// --- Languages ----------------------------------------------------------------
//
// The server reads en/es/fr/de/it/pt/nl. "Read in" (settings.readLanguage)
// translates first; with "Same as the page" ('') a supported page language is
// read in that language, anything else in English.

const SUPPORTED_LANGUAGES = ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl'];

function supportedLanguage(code) {
    const base = String(code || '').toLowerCase().split(/[-_]/)[0];
    return SUPPORTED_LANGUAGES.includes(base) ? base : null;
}

function detectTabLanguage(tabId) {
    return new Promise(resolve => {
        if (!tabId || !chrome.tabs.detectLanguage) return resolve(null);
        try {
            chrome.tabs.detectLanguage(tabId, language => {
                void chrome.runtime.lastError;
                resolve(language && language !== 'und' ? language : null);
            });
        } catch (error) {
            resolve(null);
        }
    });
}

// -> { language, reliable } or null
function detectTextLanguage(text) {
    return new Promise(resolve => {
        if (!chrome.i18n || !chrome.i18n.detectLanguage) return resolve(null);
        try {
            chrome.i18n.detectLanguage(String(text).slice(0, 2000), result => {
                void chrome.runtime.lastError;
                const best = result && result.languages && result.languages[0];
                resolve(best && best.language && best.language !== 'und'
                    ? { language: best.language, reliable: !!result.isReliable }
                    : null);
            });
        } catch (error) {
            resolve(null);
        }
    });
}

// The language of the words being read. The selected text itself is the best
// guide when Chrome is sure about it (a Spanish quote on an English page);
// otherwise the tab's language, then an unsure guess from the text.
// -> { code ('en' when unknown or unsupported), supported, detected | null }
async function pageLanguage(tabId, text) {
    const fromText = await detectTextLanguage(text);
    const detected = (fromText && fromText.reliable ? fromText.language : null)
        || (await detectTabLanguage(tabId))
        || (fromText ? fromText.language : null);
    const supported = supportedLanguage(detected);
    return { code: supported || 'en', supported: !!supported, detected: detected || null };
}

// -> { language, sourceLanguage | null, cannotTranslate }
// Lantern only translates from a language it knows. When the words are in
// another language (or we cannot tell), they are read as they are, never
// "translated" as if they were English.
function chooseLanguages(readLanguage, page) {
    const target = supportedLanguage(readLanguage);
    if (target) {
        // Unknown language: read it as it is, quietly (it is most likely
        // already readable). A known language we cannot translate: say so.
        if (!page.supported) return { language: target, sourceLanguage: null, cannotTranslate: !!page.detected };
        return { language: target, sourceLanguage: page.code !== target ? page.code : null, cannotTranslate: false };
    }
    return { language: page.supported ? page.code : 'en', sourceLanguage: null, cannotTranslate: false };
}

// "Lantern can't translate this page's language yet." is said once per
// language per browser session, not on every read.
const CANNOT_TRANSLATE = 'Lantern can’t translate this page’s language yet.';
async function firstTimeCannotTranslate(detected) {
    const key = 'toldCannotTranslate';
    const name = detected || 'unknown';
    try {
        const stored = await chrome.storage.session.get(key);
        const told = Array.isArray(stored[key]) ? stored[key] : [];
        if (told.includes(name)) return false;
        await chrome.storage.session.set({ [key]: [...told, name] });
    } catch (error) {
        // No session storage: say it anyway.
    }
    return true;
}

// What the server has for each language, as seen from `source`:
// [{ code, loaded, installed, downloading, download_mb, translation_installed }].
// null when the server could not be asked.
async function languageList(connection, source) {
    try {
        const query = source ? `?source=${encodeURIComponent(source)}` : '';
        const response = await serverFetch(`${connection.baseUrl}/languages${query}`, connection);
        if (!response.ok) return null;
        const list = await response.json();
        return Array.isArray(list) ? list : null;
    } catch (error) {
        return null;
    }
}

// Can we read in `code` (translating from `source`) without downloading anything?
// Older servers do not report `installed`; then only a loaded model counts.
function languageReady(list, code, source) {
    if (code === 'en' && !source) return true;
    const entry = (list || []).find(item => item.code === code);
    if (!entry) return false;
    const installed = entry.installed !== undefined ? entry.installed : entry.loaded;
    if (!installed || entry.downloading) return false;
    if (source && source !== code && entry.translation_installed === false) return false;
    return true;
}

// Load an installed language model (and translator) into memory on the server.
// Only called for languages that are already installed: it must never be the
// thing that starts a download (the founder's rule: ask first, in the popup).
// Resolves to { loaded } or null when the server could not be asked.
async function prepareLanguage(connection, code, source) {
    try {
        const response = await serverFetch(`${connection.baseUrl}/languages/${code}/prepare`, connection, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source: source || null })
        });
        if (!response.ok) return null;
        return await response.json();
    } catch (error) {
        return null;
    }
}

// --- Read state (for the popup) -----------------------------------------------
//
// phase: idle | loading | reading | paused | done | error
// The popup asks with { action: 'getReadStatus' } and also listens for
// { action: 'readState', state } broadcasts. A failed read ends with
// phase 'error', `error` (a code) and `message` (short words to show).

let lastOutcome = { phase: 'idle', error: null, message: null, at: 0 };

function readState() {
    const session = currentRead;
    if (!session) {
        // "done"/"error" are shown for a short while after a read ends.
        const fresh = Date.now() - lastOutcome.at < 15000;
        return {
            active: false, paused: false,
            phase: fresh ? lastOutcome.phase : 'idle',
            error: fresh ? lastOutcome.error : null,
            message: fresh ? lastOutcome.message : null,
            notice: fresh ? lastOutcome.notice || null : null,
            progress: 0, chunkIndex: -1, chunkCount: 0,
            languageFallback: fresh ? lastOutcome.languageFallback || null : null
        };
    }
    const count = session.chunks.length;
    const playing = session.playingIndex >= 0;
    return {
        active: true,
        paused: !!session.paused,
        phase: session.paused ? 'paused' : (playing ? 'reading' : 'loading'),
        error: null,
        message: null,
        // Something to tell the user while it reads ("can't translate this yet").
        notice: session.notice || null,
        readId: session.id,
        chunkIndex: session.playingIndex,
        chunkCount: count,
        progress: count ? Math.min(1, (session.playingIndex + 1) / count) : 0,
        language: session.language || 'en',
        sourceLanguage: session.sourceLanguage || null,
        preparingLanguage: !!session.preparingLanguage,
        // { wanted, readIn, downloading, downloadMb, source } when the chosen
        // language was not installed and we read in another one instead.
        languageFallback: session.languageFallback || null,
        voiceId: session.voiceId || null
    };
}

function publishState() {
    chrome.runtime.sendMessage({ action: 'readState', state: readState() }).catch(() => {
        // No popup open: nothing is listening.
    });
}

// problem: null, an error code, or { code, message }.
function setOutcome(phase, problem, languageFallback, notice) {
    const error = problem ? (typeof problem === 'string' ? readError(problem) : problem) : null;
    lastOutcome = {
        phase,
        error: error ? error.code : null,
        message: error ? error.message : null,
        at: Date.now(),
        languageFallback: languageFallback || null,
        notice: notice || null
    };
}

// --- The read, saved for a service-worker restart -----------------------------
//
// Chrome may stop this service worker during a long pause (or even mid-read).
// The little that is needed to carry on (or to end cleanly, with the popup and
// the mini-player reset) is kept in chrome.storage.session: the text, where it
// is in it, the voice and the languages.

const SAVED_READ = 'lanternSavedRead';
let savedChain = Promise.resolve();

function savedOp(work) {
    savedChain = savedChain.then(work).catch(error => console.warn('[Lantern] Could not save the read:', error));
    return savedChain;
}

function persistRead(session) {
    if (!session || session.kind === 'word' || !session.ranges.length) return;
    const saved = {
        id: session.id,
        sourceText: session.sourceText,
        key: session.key,
        base: session.base,
        kind: session.kind,
        tabId: session.tabId,
        pageUrl: session.pageUrl,
        voiceId: session.voiceId,
        language: session.language,
        sourceLanguage: session.sourceLanguage,
        languageFallback: session.languageFallback,
        ranges: session.ranges,
        chunkCount: session.chunks.length,
        playingIndex: session.playingIndex,
        paused: !!session.paused
    };
    savedOp(() => chrome.storage.session.set({ [SAVED_READ]: saved }));
}

function forgetRead(id) {
    savedOp(async () => {
        const stored = await chrome.storage.session.get(SAVED_READ);
        const saved = stored[SAVED_READ];
        if (saved && (!id || saved.id === id)) await chrome.storage.session.remove(SAVED_READ);
    });
}

async function loadSavedRead() {
    await savedChain;
    try {
        const stored = await chrome.storage.session.get(SAVED_READ);
        return stored[SAVED_READ] || null;
    } catch (error) {
        return null;
    }
}

function updateSavedRead(id, changes) {
    savedOp(async () => {
        const stored = await chrome.storage.session.get(SAVED_READ);
        const saved = stored[SAVED_READ];
        if (saved && saved.id === id) await chrome.storage.session.set({ [SAVED_READ]: { ...saved, ...changes } });
    });
}

// Where the sentence that is playing starts, as an offset into the read's text.
function currentSentenceOffset(read) {
    const ranges = read.ranges || [];
    const playing = ranges[Math.max(0, read.playingIndex)];
    return playing && playing.sentences && playing.sentences[0] ? playing.sentences[0][0] : 0;
}

// Start a new read of the same text from `offset`, with the same voice and
// languages (Back, resuming after Chrome closed the player, ...).
function continueRead(read, offset, reason) {
    console.log(`[Lantern] Read ${read.id}: carrying on from offset ${offset} (${reason}).`);
    return readAloudText(read.sourceText.slice(offset), read.pageUrl, read.tabId, {
        key: read.key,
        base: read.base + offset,
        kind: read.kind,
        reuse: { voiceId: read.voiceId, language: read.language, sourceLanguage: read.sourceLanguage, languageFallback: read.languageFallback }
    });
}

// --- Speed and pause: forwarded to whichever player is playing ---------------

let currentSpeed = 1.0;
LanternSettings.getSettings(['speed']).then(s => { currentSpeed = clampSpeed(s.speed); }).catch(() => {});

function clampSpeed(value) {
    const speed = Number(value);
    if (!Number.isFinite(speed)) return 1.0;
    return Math.min(2, Math.max(0.5, Math.round(speed * 10) / 10));
}

// `session` is passed in when the caller has already let go of currentRead
// (failRead), so the page player of that read is still reached.
async function messagePlayers(message, session = currentRead) {
    const sends = [];
    try {
        if (await hasOffscreenDocument()) {
            sends.push(sendToOffscreen(message).catch(() => null));
        }
    } catch (error) {
        // no offscreen API
    }
    if (session && session.sink === 'tab' && session.tabId) {
        sends.push(messageTabNoInject(session.tabId, message));
    }
    return Promise.all(sends);
}

// Stop the players, but never the read that is current by the time the
// message is sent (a new read may have started while we were waiting).
function stopMessage() {
    return { action: 'stopAudio', keep: currentRead ? currentRead.id : null };
}

LanternSettings.onSettingsChanged(changes => {
    if ('speed' in changes) {
        currentSpeed = clampSpeed(changes.speed);
        messagePlayers({ action: 'setSpeed', speed: currentSpeed });
    }
});

async function pauseReading() {
    const session = currentRead;
    if (!session) {
        // The service worker restarted: pause whatever still plays.
        const saved = await loadSavedRead();
        await messagePlayers({ action: 'pauseAudio' }, null);
        if (saved) {
            updateSavedRead(saved.id, { paused: true });
            notifyPage(saved, { type: 'paused', paused: true });
        }
        publishState();
        return;
    }
    session.paused = true;
    await messagePlayers({ action: 'pauseAudio' }, session);
    notifyPage(session, { type: 'paused', paused: true });
    persistRead(session);
    publishState();
}

// Does the offscreen player still hold this read where it was paused? Chrome
// closes an audio-only offscreen document after 30 seconds of silence, so after
// a long pause it may be gone (or a new one may hold only later clips).
async function offscreenHolds(session) {
    let status = null;
    try {
        if (await hasOffscreenDocument()) status = await sendToOffscreen({ action: 'getStatus' });
    } catch (error) {
        return false;
    }
    if (!status || status.readId !== session.id) return false;
    const held = Array.isArray(status.held) ? status.held : [];
    if (!held.length) return session.nextDeliver < session.chunks.length;   // more clips are on their way
    return Math.min(...held) <= Math.max(0, session.playingIndex) + 1;
}

async function resumeReading() {
    const session = currentRead;
    if (!session) {
        // The service worker restarted while paused: start again from the
        // sentence that was playing, or end cleanly if nothing was saved.
        const saved = await loadSavedRead();
        if (!saved) {
            setOutcome('idle');
            publishState();
            return;
        }
        await continueRead(saved, currentSentenceOffset(saved), 'resume after restart').catch(error => {
            console.error('[Lantern] Could not resume:', error);
        });
        return;
    }
    session.paused = false;
    if (session.sink === 'offscreen' && !(await offscreenHolds(session))) {
        if (currentRead !== session) return;
        await continueRead(session, currentSentenceOffset(session), 'player closed while paused').catch(error => {
            console.error('[Lantern] Could not resume:', error);
            failRead(session, 'resume_failed');
        });
        return;
    }
    if (currentRead !== session) return;
    await messagePlayers({ action: 'resumeAudio' }, session);
    notifyPage(session, { type: 'paused', paused: false });
    persistRead(session);
    publishState();
}

// --- The page's own view of a read (highlights, mini-player, ruler) ----------
//
// The content script on the read's tab gets { action: 'lanternRead', readId, type }:
//   loading   a read is starting (the mini-player shows "Wait")
//   plan      { key, base, kind, translated, chunks: [{ start, end, sentences }] }
//             offsets are into the read's text; `key` names the text the page
//             captured (null when it came from the clipboard, Docs or elsewhere)
//   clip      { index, duration, speech, head, speed } a chunk started playing
//   paused    { paused }
//   notice    { text } something to tell the user; the read goes on
//   end       { reason: 'done' | 'stopped' | 'error' | ..., message } (message
//             only for 'error': short words for the mini-player)
function notifyPage(session, payload) {
    if (!session || !session.tabId) return;
    try {
        chrome.tabs.sendMessage(session.tabId, { action: 'lanternRead', readId: session.id, kind: session.kind, ...payload }, () => {
            void chrome.runtime.lastError;
        });
    } catch (error) {
        // The tab is gone.
    }
}

// "Back one sentence": start a new read from the sentence before the one that
// is playing, with the same voice, language and page text. `offset` is where
// the current sentence starts in the read's text, when the page knows it.
async function readBackOneSentence(offset) {
    const session = currentRead || await loadSavedRead();
    if (!session || !session.ranges || !session.ranges.length) return { ok: false };
    const sentences = session.ranges.flatMap(range => range.sentences);
    let current = typeof offset === 'number' ? offset : null;
    if (current === null) current = currentSentenceOffset(session);
    const before = sentences.filter(([start]) => start < current);
    const target = before.length ? before[before.length - 1][0] : (sentences[0] ? sentences[0][0] : 0);
    continueRead(session, target, 'back one sentence').catch(error => console.error('[Lantern] Back failed:', error));
    return { ok: true };
}

function cancelSession(session) {
    if (!session) return;
    session.cancelled = true;
    session.controller.abort();
}

// Stop both players. `target` (a read or a saved read) names the tab whose page
// player may be playing; with `activeTabToo`, the active tab is told as well.
async function stopPlayers(target, activeTabToo) {
    const stops = [];
    try {
        if (await hasOffscreenDocument()) {
            stops.push(sendToOffscreen(stopMessage()).catch(() => {}));
        }
    } catch (error) {
        // Offscreen API unavailable; nothing to stop there.
    }
    let tabId = target && target.tabId;
    if (!tabId && activeTabToo) {
        const tab = await activeTab();
        tabId = tab && tab.id;
    }
    if (tabId) {
        stops.push(messageTabNoInject(tabId, stopMessage()));
    }
    await Promise.all(stops);
}

async function stopAllPlayback() {
    const session = currentRead;
    currentRead = null;
    cancelSession(session);
    const ended = session || await loadSavedRead();
    if (ended) forgetRead(ended.id);
    await stopPlayers(ended, true);
    if (ended) {
        notifyPage(ended, { type: 'end', reason: 'stopped' });
        setOutcome('idle');
        publishState();
    }
}

// True while a read is fetching or playing. If the service worker was
// restarted mid-read, the in-memory session is gone, so ask the players.
async function isReadActive() {
    if (currentRead) {
        return true;
    }
    try {
        if (await hasOffscreenDocument()) {
            const status = await sendToOffscreen({ action: 'getStatus' });
            if (status && status.playing) return true;
        }
    } catch (error) {
        // ignore
    }
    const tab = await activeTab();
    if (tab && tab.id) {
        const status = await messageTabNoInject(tab.id, { action: 'getPlaybackStatus' });
        if (status && status.playing) return true;
    }
    return false;
}

// For the popup: the read's state, also after a service-worker restart.
async function readStatus() {
    if (currentRead) return { active: true, state: readState() };
    const saved = await loadSavedRead();
    let offscreen = null;
    try {
        if (await hasOffscreenDocument()) offscreen = await sendToOffscreen({ action: 'getStatus' });
    } catch (error) {
        offscreen = null;
    }
    if (saved) {
        const playing = offscreen && offscreen.playing && offscreen.readId === saved.id;
        if (playing || saved.paused) {
            const paused = playing ? !!offscreen.paused : true;
            const count = saved.chunkCount || 0;
            return {
                active: true,
                state: {
                    ...readState(), active: true, paused, phase: paused ? 'paused' : 'reading', readId: saved.id,
                    chunkIndex: saved.playingIndex, chunkCount: count,
                    progress: count ? Math.min(1, (saved.playingIndex + 1) / count) : 0,
                    language: saved.language || 'en', sourceLanguage: saved.sourceLanguage || null,
                    languageFallback: saved.languageFallback || null, voiceId: saved.voiceId || null
                }
            };
        }
        // Nothing plays it any more: end it cleanly so no screen stays on "Reading".
        forgetRead(saved.id);
        notifyPage(saved, { type: 'end', reason: 'stopped' });
        return { active: false, state: readState() };
    }
    const active = await isReadActive();
    const state = readState();
    if (active && !state.active) {
        // An old player still plays something we know nothing about.
        state.active = true;
        state.phase = 'reading';
    }
    return { active, state };
}

// problem: null, an error code, or { code, message } (see readError).
function finishRead(session, reason, problem) {
    if (currentRead !== session) return;
    currentRead = null;
    const error = problem ? (typeof problem === 'string' ? readError(problem) : problem) : null;
    console.log(`[Lantern] Read ${session.id} finished (${reason}${error ? `: ${error.code}` : ''}).`);
    notifyPage(session, error
        ? { type: 'end', reason: 'error', error: error.code, message: error.message }
        : { type: 'end', reason });
    setOutcome(error ? 'error' : (reason === 'done' ? 'done' : 'idle'), error, session.languageFallback, session.notice);
    forgetRead(session.id);
    publishState();
}

// Something makes the rest of the read impossible (the server could not be
// reached, a language is not downloaded, ...): end it and say why.
function failRead(session, code, details) {
    if (currentRead !== session) return;
    cancelSession(session);
    finishRead(session, code, readError(code, details));
    // `session` is passed on: currentRead is already null, and the page
    // player of this read must still be told to stop.
    messagePlayers(stopMessage(), session);
}

// Pick the voice (site voice, mix or main voice) and the language for a new
// read, without ever starting a download.
async function chooseVoiceAndLanguage(session, stored, pageUrl, tabId, text) {
    // A voice saved for this site wins over the normal voice. Mixes pick
    // a random voice once per read, not per chunk. A site's mix that is gone
    // or empty falls back to the main voice.
    const siteVoice = findSiteVoice(stored.siteVoices, pageUrl || '');
    const siteValue = siteVoice ? String(siteVoice.value || '') : '';
    if (siteValue.startsWith('set:')) {
        const picked = randomVoiceFromSet(siteValue.slice(4), await loadVoiceSets());
        session.voiceId = picked || await resolveVoiceId(stored.selectedSet, stored.selectedVoice);
        console.log(`[Lantern] Using the ${siteVoice.site} voice: ${siteValue}${picked ? '' : ' (not found, main voice instead)'}`);
    } else if (siteValue) {
        session.voiceId = siteValue;
        console.log(`[Lantern] Using the ${siteVoice.site} voice: ${siteValue}`);
    } else {
        session.voiceId = await resolveVoiceId(stored.selectedSet, stored.selectedVoice);
    }
    if (currentRead !== session) return;

    const page = await pageLanguage(tabId, text);
    if (currentRead !== session) return;
    let { language, sourceLanguage, cannotTranslate } = chooseLanguages(stored.readLanguage, page);
    if (cannotTranslate && await firstTimeCannotTranslate(page.detected)) {
        session.notice = CANNOT_TRANSLATE;
    }
    if (language !== 'en' || sourceLanguage) {
        // Never download a language the user did not agree to: when the
        // language (or its translator) is not on this computer yet, read
        // in the page's own language, or English, and tell the popup.
        const list = await languageList(session.settings, sourceLanguage);
        if (currentRead !== session) return;
        if (!languageReady(list, language, sourceLanguage)) {
            const wanted = language;
            const entry = (list || []).find(item => item.code === wanted);
            const pageList = page.supported && page.code !== 'en' ? await languageList(session.settings, null) : null;
            const fallback = page.supported && page.code !== wanted && languageReady(pageList, page.code, null) ? page.code : 'en';
            session.languageFallback = {
                wanted,
                readIn: fallback,
                downloading: !!(entry && entry.downloading),
                downloadMb: entry && typeof entry.download_mb === 'number' ? entry.download_mb : null,
                source: sourceLanguage
            };
            console.warn(`[Lantern] ${wanted} is not ready on this computer${sourceLanguage ? ` (with translation from ${sourceLanguage})` : ''}${session.languageFallback.downloading ? ' (still downloading)' : ''}; reading in ${fallback} instead. Nothing was downloaded.`);
            language = fallback;
            sourceLanguage = null;
        }
        if (language !== 'en' && currentRead === session) {
            const entry = (list || []).find(item => item.code === language);
            if (entry && !entry.loaded) {
                // Installed but not in memory: load it now (a few seconds).
                const prepared = await prepareLanguage(session.settings, language, sourceLanguage);
                session.preparingLanguage = !!(prepared && prepared.loaded === false);
            }
        }
    }
    session.language = language;
    session.sourceLanguage = sourceLanguage;
    console.log(`[Lantern] Read ${session.id}: page language ${page.detected || 'unknown'} -> reading in ${language}${sourceLanguage ? ` (translated from ${sourceLanguage})` : ''}`);
}

// Core read-aloud pipeline: take raw text, apply dictionary + preprocessing,
// resolve the voice once for the whole read, then stream chunks to the player.
// Shared by the context menu, the Google Docs clipboard path, the keyboard
// shortcut and the popup. Starting a read always cancels the previous one.
//
// The new session becomes currentRead at once, before anything is awaited, so
// two quick reads (double Back, two Alt-clicks, the shortcut during a menu
// read) can never both run: the older one sees it is no longer current after
// each await and quietly gives up.
//
// options (all optional):
//   key     the page's name for the captured text, so it can highlight it
//   base    where rawText starts inside that captured text
//   kind    'read' (default) or 'word' (click a word: slower, no mini-player)
//   reuse   { voiceId, language, sourceLanguage } to keep the voice and
//           language of the read this one continues ("Back one sentence")
async function readAloudText(rawText, pageUrl, tabId, options = {}) {
    const raw = String(rawText || '');
    const text = raw.trim();
    if (!text) {
        console.warn('[Lantern] Nothing to read aloud (empty text).');
        return;
    }

    const kind = options.kind === 'word' ? 'word' : 'read';
    const session = {
        id: newReadId(),
        sourceText: text,
        kind,
        key: options.key || null,
        base: (Number(options.base) || 0) + (raw.length - raw.trimStart().length),
        ranges: [],
        pageUrl: pageUrl || null,
        speed: null,
        controller: new AbortController(),
        cancelled: false,
        paused: false,
        chunks: [],
        ready: new Map(),     // index -> data URL, or null if synthesis failed
        nextFetch: 0,
        nextDeliver: 0,
        inFlight: 0,
        playingIndex: -1,
        skipped: 0,
        delivered: 0,
        delivering: false,
        sink: null,           // 'offscreen' | 'tab'
        tabId: tabId || null,
        settings: null,
        voiceId: null,
        language: 'en',
        sourceLanguage: null,
        preparingLanguage: false,
        languageFallback: null,
        notice: null
    };

    // Take over synchronously, then stop the previous read's sound.
    const previous = currentRead;
    currentRead = session;
    cancelSession(previous);
    const live = () => currentRead === session && !session.cancelled;
    if (previous) notifyPage(previous, { type: 'end', reason: 'stopped' });
    publishState();
    if (kind !== 'word') notifyPage(session, { type: 'loading' });

    const saved = previous ? null : await loadSavedRead();   // a read from before a restart
    if (saved) forgetRead(saved.id);
    await stopPlayers(previous || saved || { tabId: session.tabId }, false);
    if (!live()) return;

    // Create the offscreen player while the first request is being
    // synthesized, so the first clip can play immediately.
    ensureOffscreenDocument()
        .then(() => sendToOffscreen({ action: 'warmUp' }))
        .catch(() => { /* playback falls back later if needed */ });

    try {
        const stored = await LanternSettings.getSettings([
            'selectedVoice', 'selectedSet', 'serverIp', 'dictionary', 'connectionMode', 'relayUrl',
            'siteVoices', 'readLanguage', 'speed'
        ]);
        if (!live()) return;
        currentSpeed = clampSpeed(stored.speed);
        // A clicked word is said a little slower, never faster than the reader's speed.
        if (kind === 'word') session.speed = Math.min(currentSpeed, 0.8);
        session.settings = connectionFromSettings(stored);

        if (!tabId || !pageUrl) {
            const tab = await activeTab();
            if (!live()) return;
            if (tab) {
                tabId = tabId || tab.id;
                pageUrl = pageUrl || tab.url;
            }
        }
        if (!session.tabId && tabId) {
            session.tabId = tabId;
            if (kind !== 'word') notifyPage(session, { type: 'loading' });
        }
        session.pageUrl = pageUrl || null;
        if (options.reuse && options.reuse.voiceId) {
            // Continuing a read: same voice and language, no new checks.
            session.voiceId = options.reuse.voiceId;
            session.language = options.reuse.language || 'en';
            session.sourceLanguage = options.reuse.sourceLanguage || null;
            session.languageFallback = options.reuse.languageFallback || null;
        } else {
            await chooseVoiceAndLanguage(session, stored, pageUrl, tabId, text);
            if (!live()) return;
        }
        // Text that will be translated is cut on whole sentences only.
        const plan = buildReadPlan(text, stored.dictionary || {}, { wholeSentences: !!session.sourceLanguage });
        session.chunks = plan.chunks;
        session.ranges = plan.ranges;
    } catch (error) {
        if (!live()) return;
        console.error('[Lantern] Could not start read:', error);
        finishRead(session, 'setup failed', 'setup_failed');
        return;
    }

    if (!live()) return;
    if (session.chunks.length === 0) {
        console.warn('[Lantern] Nothing speakable after preprocessing.');
        finishRead(session, 'empty', 'empty');
        return;
    }

    console.log(`[Lantern] Read ${session.id}: ${session.chunks.length} chunk(s), first ${session.chunks[0].length} chars, voice ${session.voiceId}`);
    notifyPage(session, {
        type: 'plan',
        key: session.key,
        base: session.base,
        translated: !!session.sourceLanguage,
        paused: !!session.paused,
        chunks: session.ranges
    });
    if (session.notice && kind !== 'word') notifyPage(session, { type: 'notice', text: session.notice });
    persistRead(session);
    publishState();
    pumpFetches(session);
}

function pumpFetches(session) {
    while (
        !session.cancelled &&
        session.inFlight < MAX_IN_FLIGHT &&
        session.nextFetch < session.chunks.length &&
        session.nextFetch <= session.playingIndex + MAX_AHEAD + session.skipped
    ) {
        fetchChunk(session, session.nextFetch++);
    }
}

async function fetchChunk(session, index) {
    session.inFlight++;
    let audioUrl = null;
    try {
        audioUrl = await synthesizeWithRetry(session, index);
    } catch (error) {
        if (session.cancelled || isAbortError(error)) {
            return;
        }
        // These would fail the same way for every other chunk: end the read and say why.
        if (error && error.authRequired) {
            console.error('[Lantern] Stopping read:', error.message);
            failRead(session, 'sign_in');
            return;
        }
        if (error && error.unreachable) {
            console.warn('[Lantern] The server could not be reached:', error.message);
            failRead(session, 'server_unreachable');
            return;
        }
        if (error && error.readErrorCode) {
            console.warn(`[Lantern] Stopping read: ${error.readErrorCode}`);
            failRead(session, error.readErrorCode, error.details);
            return;
        }
        console.error(`[Lantern] Chunk ${index + 1}/${session.chunks.length} failed, skipping:`, error);
    } finally {
        session.inFlight--;
    }
    if (session.cancelled) return;

    session.ready.set(index, audioUrl);
    await deliverReadyChunks(session);
    pumpFetches(session);
}

async function synthesizeWithRetry(session, index) {
    try {
        return await synthesizeChunk(session, session.chunks[index], index);
    } catch (error) {
        if (error && error.voiceMissing && !session.cancelled) {
            // Fall back to a starter voice for the rest of this read instead of failing.
            if (session.voiceId !== DEFAULT_VOICE) {
                console.warn(`[Lantern] ${error.message}; reading with ${DEFAULT_VOICE} instead.`);
                session.voiceId = DEFAULT_VOICE;
                session.voiceFallback = true;
            }
            return synthesizeChunk(session, session.chunks[index], index);
        }
        if (session.cancelled || isAbortError(error) || (error && (error.authRequired || error.unreachable || error.superseded || error.readErrorCode))) {
            throw error;
        }
        console.warn(`[Lantern] Chunk ${index + 1} failed, retrying once:`, error.message);
        return synthesizeChunk(session, session.chunks[index], index);
    }
}

// Hand chunks to the player strictly in order. Only one delivery loop runs per
// session; chunks that finish early wait in `ready` until their turn.
async function deliverReadyChunks(session) {
    if (session.delivering) return;
    session.delivering = true;
    try {
        while (!session.cancelled && session.ready.has(session.nextDeliver)) {
            const index = session.nextDeliver;
            const audioUrl = session.ready.get(index);
            session.ready.delete(index);
            session.nextDeliver++;

            if (audioUrl) {
                try {
                    await deliverClip(session, index, audioUrl);
                    session.delivered++;
                } catch (error) {
                    if (session.cancelled) return;
                    if (isAbortError(error)) {
                        // The player says this read was stopped: end it quietly.
                        finishRead(session, 'stopped');
                        return;
                    }
                    console.error(`[Lantern] Could not play chunk ${index + 1}:`, error);
                    session.skipped++;
                }
            } else {
                session.skipped++;
            }
        }

        if (!session.cancelled && session.nextDeliver === session.chunks.length) {
            if (session.delivered === 0) {
                finishRead(session, 'no audio', 'no_audio');
            } else {
                await sendEndOfStream(session);
            }
        }
    } finally {
        session.delivering = false;
    }
}

function readStoppedError() {
    return new Error('Read cancelled');   // isAbortError() knows this one
}

async function deliverClip(session, index, audioUrl) {
    const message = {
        action: 'enqueueAudio',
        readId: session.id,
        index,
        audioUrl,
        speed: session.speed || currentSpeed,
        paused: !!session.paused,
        pauseAfter: pauseAfterChunk(session.chunks[index])
    };

    if (session.sink !== 'tab') {
        try {
            await ensureOffscreenDocument();
            if (session.cancelled) throw readStoppedError();
            const response = await sendToOffscreen(message);
            if (!response.ok) {
                // A stopped read is not a playback problem: never move it to the page player.
                if (response.stopped || response.error === 'Read was stopped') throw readStoppedError();
                throw new Error(response.error || 'Offscreen audio playback failed');
            }
            session.sink = 'offscreen';
            return;
        } catch (error) {
            if (session.cancelled || isAbortError(error) || session.sink === 'offscreen') {
                throw error;
            }
            // Older Chromium builds may not support offscreen documents (or
            // audio could not start there). Fall back to the page player for
            // the rest of this read.
            console.warn('[Lantern] Offscreen playback unavailable; using active tab:', error);
            session.sink = 'tab';
        }
    }

    if (!session.tabId) {
        const tab = await activeTab();
        session.tabId = tab && tab.id;
        if (!session.tabId) {
            throw new Error('No active tab found to play audio');
        }
    }
    if (session.cancelled) throw readStoppedError();
    const response = await messageTab(session.tabId, message);
    if (!response.ok) {
        if (response.stopped || response.error === 'Read was stopped') throw readStoppedError();
        throw new Error(response.error || 'Tab audio playback failed');
    }
}

async function sendEndOfStream(session) {
    const message = { action: 'endOfStream', readId: session.id };
    try {
        if (session.sink === 'tab') {
            await messageTab(session.tabId, message);
        } else {
            await sendToOffscreen(message);
        }
    } catch (error) {
        console.warn('[Lantern] Could not signal end of stream:', error);
        finishRead(session, 'player unreachable', 'player_unreachable');
    }
}

// Progress events from the offscreen document or the content-script player.
function handlePlaybackEvent(message) {
    const session = currentRead;
    if (!session) {
        handleOrphanPlaybackEvent(message);
        return;
    }
    if (session.id !== message.readId) {
        return;
    }
    if (message.event === 'clipStarted') {
        session.playingIndex = Math.max(session.playingIndex, message.index);
        session.preparingLanguage = false;
        notifyPage(session, {
            type: 'clip', index: message.index,
            duration: message.duration, speech: message.speech, head: message.head,
            speed: message.speed || session.speed || currentSpeed
        });
        if (session.kind !== 'word') updateSavedRead(session.id, { playingIndex: session.playingIndex });
        pumpFetches(session);
        publishState();
    } else if (message.event === 'playbackEnded') {
        finishRead(session, 'done');
    }
}

// The service worker restarted mid-read: the player still plays the clips it
// had, but nothing fetches the rest. Keep the page in step, and when the
// player runs out, carry on from the next chunk (or end cleanly).
async function handleOrphanPlaybackEvent(message) {
    const saved = await loadSavedRead();
    if (!saved || saved.id !== message.readId || currentRead) return;
    if (message.event === 'clipStarted') {
        updateSavedRead(saved.id, { playingIndex: Math.max(saved.playingIndex, message.index) });
        notifyPage(saved, {
            type: 'clip', index: message.index,
            duration: message.duration, speech: message.speech, head: message.head,
            speed: message.speed || currentSpeed
        });
    } else if (message.event === 'playbackEnded') {
        const next = (saved.ranges || [])[saved.playingIndex + 1];
        if (next) {
            continueRead(saved, next.start, 'player ran out after a restart').catch(error => {
                console.error('[Lantern] Could not carry on:', error);
            });
        } else {
            forgetRead(saved.id);
            notifyPage(saved, { type: 'end', reason: 'done' });
            setOutcome('done');
            publishState();
        }
    }
}

// Send a message to a tab's content script, injecting the script and retrying
// once if the tab has no receiver yet. Resolves with the response object.
function messageTab(tabId, message, frameId) {
    const target = typeof frameId === 'number' ? { frameId } : {};
    function attempt(resolve, reject, allowInject) {
        chrome.tabs.sendMessage(tabId, message, target, response => {
            if (chrome.runtime.lastError) {
                const errMessage = chrome.runtime.lastError.message || '';
                if (allowInject && /Receiving end does not exist/i.test(errMessage)) {
                    injectContentScript(tabId)
                        .then(() => attempt(resolve, reject, false))
                        .catch(reject);
                    return;
                }
                reject(new Error(errMessage));
                return;
            }
            resolve(response || {});
        });
    }
    // Content scripts only run in the top frame, so never inject into a subframe.
    return new Promise((resolve, reject) => attempt(resolve, reject, !target.frameId));
}

// Ask the content script in a tab to hand back the current selection, or, if
// there is none (e.g. Google Docs), the clipboard contents.
function getReadableTextFromTab(tabId, action) {
    return messageTab(tabId, { action }).then(response => (response && response.text) || '');
}

// The page's selection as { text, key }: `key` names the text the content
// script kept, so it can highlight what is read. Empty text when nothing is
// selected in that frame (Google Docs, canvas apps).
function captureFromTab(tabId, action, frameId) {
    return messageTab(tabId, { action }, frameId).then(response => ({
        text: (response && response.text) || '',
        key: (response && response.key) || null
    }));
}

function isGoogleDocsUrl(url) {
    return typeof url === 'string' && /^https?:\/\/docs\.google\.com\//.test(url);
}

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// --- Debugger-driven copy (popup Play button, Google Docs only) -----------
//
// Google Docs only puts the selection on the clipboard in response to a real
// Ctrl+C keystroke. The chrome.debugger API can dispatch a genuine key event
// that Docs accepts. We snapshot the clipboard, send Ctrl+C, read back the
// selection, then restore the user's original clipboard. This runs ONLY from
// the popup's Play button — never from right-click or the keyboard shortcut.

function attachDebugger(tabId) {
    return new Promise((resolve, reject) => {
        chrome.debugger.attach({ tabId }, '1.3', () => {
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
                return;
            }
            resolve();
        });
    });
}

function detachDebugger(tabId) {
    return new Promise(resolve => {
        chrome.debugger.detach({ tabId }, () => {
            // Swallow "not attached" style errors — detach is best-effort.
            void chrome.runtime.lastError;
            resolve();
        });
    });
}

function debuggerSend(tabId, method, params) {
    return new Promise((resolve, reject) => {
        chrome.debugger.sendCommand({ tabId }, method, params || {}, result => {
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
                return;
            }
            resolve(result);
        });
    });
}

async function sendCopyKeystroke(tabId) {
    // Ctrl down
    await debuggerSend(tabId, 'Input.dispatchKeyEvent', {
        type: 'rawKeyDown', modifiers: 2,
        key: 'Control', code: 'ControlLeft',
        windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17
    });
    // C down, carrying the explicit "copy" editing command so Chrome performs
    // the copy on the focused editable frame (the Docs editor).
    await debuggerSend(tabId, 'Input.dispatchKeyEvent', {
        type: 'keyDown', modifiers: 2,
        key: 'c', code: 'KeyC',
        windowsVirtualKeyCode: 67, nativeVirtualKeyCode: 67,
        commands: ['Copy']
    });
    // C up
    await debuggerSend(tabId, 'Input.dispatchKeyEvent', {
        type: 'keyUp', modifiers: 2,
        key: 'c', code: 'KeyC',
        windowsVirtualKeyCode: 67, nativeVirtualKeyCode: 67
    });
    // Ctrl up
    await debuggerSend(tabId, 'Input.dispatchKeyEvent', {
        type: 'keyUp', modifiers: 0,
        key: 'Control', code: 'ControlLeft',
        windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17
    });
}

async function readDocsSelectionViaDebugger(tabId) {
    // 1. Snapshot the current clipboard so we can put it back afterward.
    //    (The clipboard is read in the offscreen document, not in the page.)
    let savedClipboard = '';
    try {
        savedClipboard = await readDocsClipboard(tabId);
    } catch (error) {
        console.warn('[Lantern] Could not snapshot clipboard before copy:', error);
    }

    await attachDebugger(tabId);
    try {
        // 2. Send a real Ctrl+C so Docs writes the selection to the clipboard.
        await sendCopyKeystroke(tabId);
        // Give Docs a moment to populate the system clipboard.
        await delay(250);
        // 3. Read the selection back off the clipboard.
        const selected = await readDocsClipboard(tabId);
        // 4. Restore the user's original clipboard contents.
        try {
            await writeDocsClipboard(tabId, savedClipboard);
        } catch (error) {
            console.warn('[Lantern] Could not restore original clipboard:', error);
        }
        return selected;
    } finally {
        await detachDebugger(tabId);
    }
}

// Orchestrates the popup Play button: Google Docs uses the debugger copy,
// everything else reads the live DOM selection. Errors come back as codes the
// popup turns into plain words: no_tab, page_not_allowed, no_text.
function isRestrictedUrl(url) {
    return !url || /^(chrome|edge|about|chrome-extension|devtools|view-source):/i.test(url)
        || /^https:\/\/chrome\.google\.com\/webstore/i.test(url)
        || /^https:\/\/chromewebstore\.google\.com/i.test(url);
}

async function handlePlayFromPopup() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab || !tab.id) {
        return { ok: false, error: 'no_tab' };
    }
    if (isRestrictedUrl(tab.url)) {
        return { ok: false, error: 'page_not_allowed' };
    }

    let text = '';
    let key = null;
    try {
        if (isGoogleDocsUrl(tab.url)) {
            text = await readDocsSelectionViaDebugger(tab.id);
        } else {
            ({ text, key } = await captureFromTab(tab.id, 'getReadableText'));
        }
    } catch (error) {
        console.warn('[Lantern] Could not get text from the page:', error);
        return { ok: false, error: 'page_not_allowed' };
    }

    text = (text || '').trim();
    if (!text) {
        return { ok: false, error: 'no_text' };
    }

    readAloudText(text, tab.url, tab.id, { key }).catch(error => console.error('[Lantern] Read failed:', error));
    return { ok: true };
}

// Keyboard shortcut: with a new selection, stop whatever is playing
// and read the new text right away. Only the same text that is already being
// read (or no selection at all) acts as Stop.
async function toggleRead(getText, emptyHint, pageUrl, tabId) {
    const active = await isReadActive();
    let text = '';
    let key = null;
    try {
        const got = (await getText()) || {};
        text = (got.text || '').trim();
        key = got.key || null;
    } catch (error) {
        if (!active) throw error;
    }
    const sameAsCurrent = currentRead && (currentRead.sourceText === text || (key && currentRead.key === key));
    if (active && (!text || sameAsCurrent)) {
        console.log('[Lantern] Stopping current read.');
        await stopAllPlayback();
        return;
    }
    if (text) {
        await readAloudText(text, pageUrl, tabId, { key });   // stops the previous read first
    } else if (emptyHint) {
        tellPage(tabId, emptyHint);
    }
}

// Context menu click handler
chrome.contextMenus.onClicked.addListener(function(info, tab) {
    if (info.menuItemId === "readAloud") {
        // Always (re)start with the selection, even if it is already playing.
        // Stopping is the popup's Stop button or Ctrl+Shift+S. The page keeps
        // the selection it hands back, so it can light up what is read.
        const pageUrl = info.pageUrl || (tab && tab.url);
        const tabId = tab && tab.id;
        const capture = tabId && !isGoogleDocsUrl(pageUrl)
            ? captureFromTab(tabId, 'lanternCapture', info.frameId || 0).catch(() => ({ text: '', key: null }))
            : Promise.resolve({ text: '', key: null });
        capture
            .then(({ text, key }) => text.trim()
                ? readAloudText(text, pageUrl, tabId, { key })
                : readAloudText(info.selectionText || '', pageUrl, tabId))
            .catch(error => console.error('[Lantern] Read Aloud failed:', error));
    } else if (info.menuItemId === "readAloudDocs") {
        if (!tab || !tab.id) {
            console.error('[Lantern] No tab available for Google Docs read-aloud.');
            return;
        }
        readDocsClipboard(tab.id).then(text => {
            if (!text.trim()) {
                tellPage(tab.id, READ_ERRORS.no_copied_text);
                return;
            }
            return readAloudText(text, tab.url, tab.id);
        }).catch(error => console.error('[Lantern] Failed to read clipboard for Google Docs:', error));
    }
});

// Messages from the popup and from the audio players.
chrome.runtime.onMessage.addListener(function(message, sender, sendResponse) {
    if (!message || message.target === 'offscreen') {
        return;
    }

    if (message.action === 'playbackEvent') {
        handlePlaybackEvent(message);
        return;
    }

    if (message.action === 'readAloudText' && message.text) {
        // From the page (Read this, click a word, a clean-page paragraph) or the popup.
        const options = {};
        if (message.key) options.key = String(message.key);
        if (typeof message.base === 'number') options.base = message.base;
        if (message.kind === 'word') options.kind = 'word';
        readAloudText(message.text, message.pageUrl || (sender.tab && sender.tab.url), message.tabId || (sender.tab && sender.tab.id), options).catch(error => console.error('[Lantern] Read failed:', error));
        sendResponse({ ok: true });
        return; // synchronous
    }

    if (message.action === 'readBack') {
        readBackOneSentence(typeof message.offset === 'number' ? message.offset : null)
            .then(result => sendResponse(result))
            .catch(() => sendResponse({ ok: false }));
        return true; // async response
    }

    if (message.action === 'getFontData' && typeof message.file === 'string' && /^fonts\/[\w.-]+\.(ttf|woff2)$/.test(message.file)) {
        // The page could not load a font file itself: send it as a data URL.
        fetch(chrome.runtime.getURL(message.file))
            .then(response => response.blob())
            .then(blobToDataUrl)
            .then(dataUrl => sendResponse({ ok: true, dataUrl }))
            .catch(() => sendResponse({ ok: false }));
        return true; // async response
    }

    if (message.action === 'openCleanPage') {
        openCleanPage(message.tabId)
            .then(result => sendResponse(result))
            .catch(error => sendResponse({ ok: false, error: String(error && error.message ? error.message : error) }));
        return true; // async response
    }

    if (message.action === 'playFromPopup') {
        handlePlayFromPopup()
            .then(result => sendResponse(result))
            .catch(error => sendResponse({ ok: false, error: String(error && error.message ? error.message : error) }));
        return true; // async response
    }

    if (message.action === 'stopReading') {
        stopAllPlayback()
            .then(() => sendResponse({ ok: true }))
            .catch(error => sendResponse({ ok: false, error: String(error && error.message ? error.message : error) }));
        return true; // async response
    }

    if (message.action === 'getReadStatus') {
        // { ok, active, state } — state is readState() (phase, progress, ...)
        readStatus()
            .then(({ active, state }) => sendResponse({ ok: true, active, state }))
            .catch(() => sendResponse({ ok: true, active: false, state: readState() }));
        return true; // async response
    }

    if (message.action === 'pauseReading' || message.action === 'resumeReading') {
        (message.action === 'pauseReading' ? pauseReading() : resumeReading())
            .then(() => readStatus())
            .then(({ state }) => sendResponse({ ok: true, state }))
            .catch(error => sendResponse({ ok: false, error: String(error && error.message ? error.message : error) }));
        return true; // async response
    }
});

// Clean page: load Readability into the tab (only when asked) and let the
// page script draw the distraction-free view over the page.
async function openCleanPage(tabId) {
    if (!tabId) {
        const tab = await activeTab();
        tabId = tab && tab.id;
        if (!tab || isRestrictedUrl(tab.url)) return { ok: false, error: 'page_not_allowed' };
    }
    await new Promise((resolve, reject) => {
        chrome.scripting.executeScript({ target: { tabId }, files: ['vendor/Readability.js'] }, () => {
            if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
            else resolve();
        });
    });
    return messageTab(tabId, { action: 'lanternCleanPage' }, 0);
}

// Keyboard shortcut (Ctrl+Shift+S). Works everywhere, including Google Docs,
// where it falls back to the clipboard because there is no DOM selection.
// Pressing it while a read is active stops that read.
chrome.commands.onCommand.addListener(function(command) {
    if (command !== 'play-selected-text') {
        return;
    }
    chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
        const tab = tabs[0];
        if (!tab || !tab.id) {
            console.error('[Lantern] No active tab for keyboard shortcut.');
            return;
        }
        // Only in Google Docs (no page selection there) is the copied text read;
        // everywhere else Lantern never looks at the clipboard.
        const docs = isGoogleDocsUrl(tab.url);
        toggleRead(
            async () => {
                const got = await captureFromTab(tab.id, 'getReadableText');
                if (!got.text.trim() && docs) return { text: await readDocsClipboard(tab.id), key: null };
                return got;
            },
            docs ? READ_ERRORS.no_copied_text : READ_ERRORS.no_text,
            tab.url,
            tab.id
        ).catch(error => console.error('[Lantern] Failed to get text for keyboard shortcut:', error));
    });
});

// Function for additional text preprocessing
function preprocessAdvancedText(text) {
    if (!text) return '';
    
    // Replace common abbreviations with full forms for better speech
    const abbreviations = {
        'Dr.': 'Doctor',
        'Mr.': 'Mister',
        'Mrs.': 'Misses',
        'Ms.': 'Miss',
        'Prof.': 'Professor',
        'etc.': 'etcetera',
        'i.e.': 'that is',
        'e.g.': 'for example'
    };
    
    let processedText = text;
    
    // Replace abbreviations with their full forms. (A trailing "\\b" never
    // matches after the final dot, so anchor on following whitespace/end.)
    Object.entries(abbreviations).forEach(([abbr, full]) => {
        const regex = new RegExp(`\\b${abbr.replace(/\./g, '\\.')}(?=\\s|$)`, 'g');
        processedText = processedText.replace(regex, full);
    });
    
    // Handle parentheses - instead of removing them, we'll keep the content
    // But add slight pauses with commas to make speech more natural
    processedText = processedText.replace(/\(([^)]+)\)/g, ', $1, ');
    
    // Handle special characters and numbers
    processedText = processedText
        // Convert URLs to more speakable format
        // (leave trailing punctuation, so a URL ending a sentence keeps its dot)
        .replace(/https?:\/\/[^\s]*[^\s.,;:!?)\]'"]/g, 'URL')
        // Remove excessive spaces
        .replace(/\s+/g, ' ')
        // Add pause after periods that aren't part of known abbreviations
        // (or initials such as "J. R. R.")
        .replace(/(?<!\b[A-Za-z])(\.)(\s+|$)(?!com|org|net|gov|edu)/g, '$1, $2')
        // Add pause after question marks and exclamation points
        .replace(/([?!])(\s+|$)/g, '$1, $2');
    
    return processedText.trim();
}

// Synthesize one chunk with the TTS server (relay or direct mode) and return
// it as a data URL. Extension messaging JSON-serializes payloads, so binary
// audio cannot be passed to the offscreen document or a tab as an ArrayBuffer,
// and service workers cannot create object URLs; base64 is the only option on
// this path. The players decode it straight back into binary.
async function synthesizeChunk(session, text, index) {
    const { connectionMode, relayUrl, baseUrl } = session.settings;
    // This browser's id goes with every read id, so the server only drops
    // work for a read that THIS browser replaced.
    const clientId = await LanternApi.clientId().catch(() => null);
    let apiUrl, bodyPayload;

    if (connectionMode === 'relay') {
        apiUrl = `${relayUrl}/api/tts/synthesize`;
        bodyPayload = {
            text: text,
            voiceId: session.voiceId,
            language: session.language || 'en',
            readId: session.id
        };
        if (clientId) bodyPayload.clientId = clientId;
        if (session.sourceLanguage) bodyPayload.sourceLanguage = session.sourceLanguage;
    } else {
        apiUrl = `${baseUrl}/tts_to_audio/`;
        bodyPayload = {
            text: text,
            speaker_wav: session.voiceId,
            language: session.language || 'en',
            read_id: session.id   // lets the server drop work for a read that was replaced
        };
        if (clientId) bodyPayload.client_id = clientId;
        if (session.sourceLanguage) bodyPayload.source_language = session.sourceLanguage;
    }

    const label = `chunk ${index + 1}/${session.chunks.length}`;
    const startedAt = Date.now();
    console.log(`[Lantern] ${label}: ${connectionMode} request to ${apiUrl} (${text.length} chars)`);

    let response;
    try {
        response = await serverFetch(apiUrl, session.settings, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(bodyPayload),
            signal: session.controller.signal
        });
    } catch (error) {
        if (isAbortError(error) || session.cancelled) throw error;
        // fetch only rejects like this when nothing answered at all.
        const unreachable = new Error(`Could not reach ${apiUrl}: ${error.message}`);
        unreachable.unreachable = true;
        throw unreachable;
    }

    console.log(`[Lantern] ${label}: status=${response.status}, content-type=${response.headers.get('content-type')}, ${Date.now() - startedAt} ms`);
    ensureRelayAuthenticated(response, relayUrl);
    let errorBody = null;
    if (response.status === 409 || response.status === 503) {
        try { errorBody = await response.clone().json(); } catch (error) { /* plain text */ }
    }
    if (errorBody && (errorBody.error === 'language_not_installed' || errorBody.error === 'voice_model_not_set_up')) {
        // The language (or the voice setup) is not on this computer: nothing
        // is downloaded behind the user's back. End the read and say so.
        const notReady = new Error(`Server says ${errorBody.error}`);
        notReady.readErrorCode = errorBody.error;
        notReady.details = errorBody;
        throw notReady;
    }
    if (response.status === 409) {
        // The server dropped this chunk because a newer read started.
        const superseded = new Error('Superseded by a newer read');
        superseded.superseded = true;
        throw superseded;
    }
    if (response.status === 404) {
        // The voice is gone (deleted in the Voice Library, or never on this server).
        const missing = new Error(`Voice "${session.voiceId}" was not found`);
        missing.voiceMissing = true;
        throw missing;
    }
    if (!response.ok) {
        throw new Error('Failed to fetch audio: ' + response.status + ' ' + response.statusText);
    }

    const blob = await response.blob();
    if (blob.size === 0) {
        throw new Error('Server returned an empty response body');
    }
    if (blob.type && !blob.type.startsWith('audio/')) {
        // Not audio (often JSON or an HTML error/sign-in page). Surface the
        // payload instead of silently failing playback.
        const body = await blob.text();
        throw new Error(`Expected audio but server returned "${blob.type}". First 300 chars: ${body.slice(0, 300)}`);
    }
    if (session.cancelled) {
        throw new Error('Read cancelled');
    }
    return blobToDataUrl(blob);
}
