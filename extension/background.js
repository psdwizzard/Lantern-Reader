// Function to preprocess text with improved handling of punctuation and special cases
function preprocessText(text) {
    if (!text) return '';
    
    // First apply dictionary replacements
    return chrome.storage.local.get(['dictionary'], function(result) {
        const dictionary = result.dictionary || {};
        let processedText = text;
        
        // Replace words from dictionary
        if (Object.keys(dictionary).length > 0) {
            // Sort keys by length descending to handle longer matches first
            const sortedWords = Object.keys(dictionary).sort((a, b) => b.length - a.length);
            
            sortedWords.forEach(word => {
                // Create a regex that matches whole word with word boundaries
                const regex = new RegExp(`\\b${word}\\b`, 'gi');
                processedText = processedText.replace(regex, dictionary[word]);
            });
        }
        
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
        
        // Replace abbreviations with their full forms
        Object.entries(abbreviations).forEach(([abbr, full]) => {
            const regex = new RegExp(`\\b${abbr.replace('.', '\\.')}\\b`, 'g');
            processedText = processedText.replace(regex, full);
        });
        
        // Handle parentheses - instead of removing them, we'll keep the content
        // But add slight pauses with commas to make speech more natural
        processedText = processedText.replace(/\(([^)]+)\)/g, ', $1, ');
        
        // Handle special characters and numbers
        processedText = processedText
            // Convert URLs to more speakable format
            .replace(/(https?:\/\/[^\s]+)/g, 'URL')
            // Remove excessive spaces
            .replace(/\s+/g, ' ')
            // Add pause after periods that aren't part of known abbreviations
            .replace(/(\.)(\s+|$)(?!com|org|net|gov|edu)/g, '$1, $2')
            // Add pause after question marks and exclamation points
            .replace(/([?!])(\s+|$)/g, '$1, $2');
        
        return processedText.trim();
    });
}

// Create context menu on installation
chrome.runtime.onInstalled.addListener(function() {
    chrome.contextMenus.create({
        id: "readAloud",
        title: "Pocket Read Aloud",
        contexts: ["selection"]
    });

    // Google Docs paints its text onto a <canvas>, so there is no real DOM
    // selection for the "selection" context above to attach to. Instead we
    // offer a Docs-specific item that reads whatever the user last copied
    // (Ctrl+C). It uses the "all" context because Docs never reports a
    // selection to the browser.
    chrome.contextMenus.create({
        id: "readAloudDocs",
        title: "Pocket Read Aloud (copied text)",
        contexts: ["all"],
        documentUrlPatterns: ["*://docs.google.com/*"]
    });
});

// Function to fetch voice sets from voiceSets.json
function fetchVoiceSets(callback) {
    // voiceSets.json ships with the extension; voiceSets.local.json is an optional,
    // personal file (gitignored) whose sets are added on top.
    Promise.all(['voiceSets.json', 'voiceSets.local.json'].map(file =>
        fetch(chrome.runtime.getURL(file))
            .then(response => (response.ok ? response.json() : []))
            .catch(() => [])))
        .then(lists => lists.flat())
        .then(predefinedSets => {
            chrome.storage.local.get(['userSets'], function(result) {
                const userSets = result.userSets || [];
                const allSets = predefinedSets.concat(userSets);
                callback(allSets);
            });
        })
        .catch(error => {
            console.error('Error fetching voice sets:', error);
        });
}

// Function to fetch a random voice from a specified set
function fetchRandomVoiceFromSet(setName, voiceSets) {
    return new Promise((resolve, reject) => {
        const set = voiceSets.find(s => s.name.toLowerCase() === setName.toLowerCase());
        if (set && set.voices.length > 0) {
            const randomIndex = Math.floor(Math.random() * set.voices.length);
            const randomVoice = set.voices[randomIndex];
            resolve(randomVoice.voice_id);
        } else {
            console.error(`Set "${setName}" not found or is empty.`);
            reject(new Error(`Set "${setName}" not found or is empty.`));
        }
    });
}

const DEFAULT_RELAY_URL = 'https://your-cloudflare-url.example.com';

function isCloudflareAccessUrl(url) {
    return typeof url === 'string' && url.includes('cloudflareaccess.com');
}

function buildRelayFetchOptions(connectionMode, options = {}) {
    if (connectionMode !== 'relay') {
        return options;
    }

    return {
        ...options,
        credentials: 'include'
    };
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
            files: ['content.js']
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
        creatingOffscreenDocument = chrome.offscreen.createDocument({
            url: 'offscreen.html',
            reasons: ['AUDIO_PLAYBACK'],
            justification: 'Play synthesized read-aloud audio reliably'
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

// Pause to leave after a chunk once the player has trimmed its silence:
// a sentence break gets a sentence-length pause, a clause break a short one.
function pauseAfterChunk(chunk) {
    return /[.!?\u2026]["'\u201d\u2019)\]]*$/.test(chunk) ? 0.3 : 0.15;
}

function applyDictionary(text, dictionary) {
    let processedText = text;
    const sortedWords = Object.keys(dictionary).sort((a, b) => b.length - a.length);
    sortedWords.forEach(word => {
        const regex = new RegExp(`\\b${word}\\b`, 'gi');
        processedText = processedText.replace(regex, dictionary[word]);
    });
    return processedText;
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

async function resolveVoiceId(selectedSet, selectedVoice) {
    if (selectedSet) {
        const voiceSets = await new Promise(resolve => fetchVoiceSets(resolve));
        return fetchRandomVoiceFromSet(selectedSet, voiceSets);
    }
    if (selectedVoice) {
        return selectedVoice;
    }
    throw new Error('No voice or set selected.');
}

async function stopAllPlayback() {
    const session = currentRead;
    currentRead = null;
    if (session) {
        session.cancelled = true;
        session.controller.abort();
    }

    const stops = [];
    try {
        if (await hasOffscreenDocument()) {
            stops.push(sendToOffscreen({ action: 'stopAudio' }).catch(() => {}));
        }
    } catch (error) {
        // Offscreen API unavailable; nothing to stop there.
    }

    let tabId = session && session.tabId;
    if (!tabId) {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        tabId = tabs[0] && tabs[0].id;
    }
    if (tabId) {
        stops.push(messageTabNoInject(tabId, { action: 'stopAudio' }));
    }
    await Promise.all(stops);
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
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0] && tabs[0].id) {
        const status = await messageTabNoInject(tabs[0].id, { action: 'getPlaybackStatus' });
        if (status && status.playing) return true;
    }
    return false;
}

function finishRead(session, reason) {
    if (currentRead === session) {
        currentRead = null;
        console.log(`[Pocket] Read ${session.id} finished (${reason}).`);
    }
}

// Core read-aloud pipeline: take raw text, apply dictionary + preprocessing,
// resolve the voice once for the whole read, then stream chunks to the player.
// Shared by the context menu, the Google Docs clipboard path, the keyboard
// shortcut and the popup. Starting a read always cancels the previous one.
async function readAloudText(rawText) {
    const text = (rawText || '').trim();
    if (!text) {
        console.warn('[Pocket] Nothing to read aloud (empty text).');
        return;
    }

    await stopAllPlayback();

    const session = {
        id: newReadId(),
        controller: new AbortController(),
        cancelled: false,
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
        tabId: null,
        settings: null,
        voiceId: null
    };
    currentRead = session;

    // Create the offscreen player and start its AudioContext while the first
    // request is being synthesized, so the first clip can play immediately.
    ensureOffscreenDocument()
        .then(() => sendToOffscreen({ action: 'warmUp' }))
        .catch(() => { /* playback falls back later if needed */ });

    try {
        const stored = await chrome.storage.local.get([
            'selectedVoice', 'selectedSet', 'serverIp', 'dictionary', 'connectionMode', 'relayUrl'
        ]);
        const dictionary = stored.dictionary || {};
        const paragraphs = text
            .split(/\n\s*\n/)
            .map(paragraph => preprocessAdvancedText(applyDictionary(paragraph, dictionary)))
            .filter(Boolean);

        session.chunks = buildChunks(paragraphs);
        session.settings = {
            connectionMode: stored.connectionMode || 'direct',
            relayUrl: (stored.relayUrl || DEFAULT_RELAY_URL).replace(/\/+$/, ''),
            serverIp: stored.serverIp || 'localhost'
        };
        // Voice "sets" pick a random voice once per read, not per chunk.
        session.voiceId = await resolveVoiceId(stored.selectedSet, stored.selectedVoice);
    } catch (error) {
        console.error('[Pocket] Could not start read:', error);
        finishRead(session, 'setup failed');
        return;
    }

    if (session.cancelled) return;
    if (session.chunks.length === 0) {
        console.warn('[Pocket] Nothing speakable after preprocessing.');
        finishRead(session, 'empty');
        return;
    }

    console.log(`[Pocket] Read ${session.id}: ${session.chunks.length} chunk(s), first ${session.chunks[0].length} chars, voice ${session.voiceId}`);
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
        if (error && error.authRequired) {
            // Sign-in tab is open; the rest of this read would fail the same way.
            console.error('[Pocket] Stopping read:', error.message);
            stopAllPlayback();
            return;
        }
        console.error(`[Pocket] Chunk ${index + 1}/${session.chunks.length} failed, skipping:`, error);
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
        if (session.cancelled || isAbortError(error) || (error && error.authRequired)) {
            throw error;
        }
        console.warn(`[Pocket] Chunk ${index + 1} failed, retrying once:`, error.message);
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
                    console.error(`[Pocket] Could not play chunk ${index + 1}:`, error);
                    session.skipped++;
                }
            } else {
                session.skipped++;
            }
        }

        if (!session.cancelled && session.nextDeliver === session.chunks.length) {
            if (session.delivered === 0) {
                finishRead(session, 'no audio');
            } else {
                await sendEndOfStream(session);
            }
        }
    } finally {
        session.delivering = false;
    }
}

async function deliverClip(session, index, audioUrl) {
    const message = {
        action: 'enqueueAudio',
        readId: session.id,
        index,
        audioUrl,
        speed: 1.0,
        pauseAfter: pauseAfterChunk(session.chunks[index])
    };

    if (session.sink !== 'tab') {
        try {
            await ensureOffscreenDocument();
            const response = await sendToOffscreen(message);
            if (!response.ok) {
                throw new Error(response.error || 'Offscreen audio playback failed');
            }
            session.sink = 'offscreen';
            return;
        } catch (error) {
            if (session.sink === 'offscreen') {
                throw error;
            }
            // Older Chromium builds may not support offscreen documents (or
            // audio could not start there). Fall back to the page player for
            // the rest of this read.
            console.warn('[Pocket] Offscreen playback unavailable; using active tab:', error);
            session.sink = 'tab';
        }
    }

    if (!session.tabId) {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        session.tabId = tabs[0] && tabs[0].id;
        if (!session.tabId) {
            throw new Error('No active tab found to play audio');
        }
    }
    const response = await messageTab(session.tabId, message);
    if (!response.ok) {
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
        console.warn('[Pocket] Could not signal end of stream:', error);
        finishRead(session, 'player unreachable');
    }
}

// Progress events from the offscreen document or the content-script player.
function handlePlaybackEvent(message) {
    const session = currentRead;
    if (!session || session.id !== message.readId) {
        return;
    }
    if (message.event === 'clipStarted') {
        session.playingIndex = Math.max(session.playingIndex, message.index);
        pumpFetches(session);
    } else if (message.event === 'playbackEnded') {
        finishRead(session, 'done');
    }
}

// Send a message to a tab's content script, injecting the script and retrying
// once if the tab has no receiver yet. Resolves with the response object.
function messageTab(tabId, message) {
    function attempt(resolve, reject, allowInject) {
        chrome.tabs.sendMessage(tabId, message, response => {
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
    return new Promise((resolve, reject) => attempt(resolve, reject, true));
}

// Ask the content script in a tab to hand back the current selection, or, if
// there is none (e.g. Google Docs), the clipboard contents.
function getReadableTextFromTab(tabId, action) {
    return messageTab(tabId, { action }).then(response => (response && response.text) || '');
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
    let savedClipboard = '';
    try {
        savedClipboard = await getReadableTextFromTab(tabId, 'readClipboardText');
    } catch (error) {
        console.warn('[Pocket] Could not snapshot clipboard before copy:', error);
    }

    await attachDebugger(tabId);
    try {
        // 2. Send a real Ctrl+C so Docs writes the selection to the clipboard.
        await sendCopyKeystroke(tabId);
        // Give Docs a moment to populate the system clipboard.
        await delay(250);
        // 3. Read the selection back off the clipboard.
        const selected = await getReadableTextFromTab(tabId, 'readClipboardText');
        // 4. Restore the user's original clipboard contents.
        try {
            await messageTab(tabId, { action: 'writeClipboardText', text: savedClipboard });
        } catch (error) {
            console.warn('[Pocket] Could not restore original clipboard:', error);
        }
        return selected;
    } finally {
        await detachDebugger(tabId);
    }
}

// Orchestrates the popup Play button: Google Docs uses the debugger copy,
// everything else reads the live DOM selection.
async function handlePlayFromPopup() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab || !tab.id) {
        return { ok: false, error: 'No active tab found.' };
    }

    let text = '';
    if (isGoogleDocsUrl(tab.url)) {
        text = await readDocsSelectionViaDebugger(tab.id);
    } else {
        text = await getReadableTextFromTab(tab.id, 'getReadableText');
    }

    text = (text || '').trim();
    if (!text) {
        return { ok: false, error: 'No selected text found. Highlight some text and try again.' };
    }

    readAloudText(text).catch(error => console.error('[Pocket] Read failed:', error));
    return { ok: true };
}

// Shortcut and context menu act as a toggle: stop the current read if one is
// active, otherwise read the text `getText` resolves to.
async function toggleRead(getText, emptyHint) {
    if (await isReadActive()) {
        console.log('[Pocket] Stopping current read.');
        await stopAllPlayback();
        return;
    }
    const text = await getText();
    if (text && text.trim()) {
        await readAloudText(text);
    } else if (emptyHint) {
        console.warn(emptyHint);
    }
}

// Context menu click handler
chrome.contextMenus.onClicked.addListener(function(info, tab) {
    if (info.menuItemId === "readAloud") {
        toggleRead(async () => info.selectionText || '')
            .catch(error => console.error('[Pocket] Read Aloud failed:', error));
    } else if (info.menuItemId === "readAloudDocs") {
        if (!tab || !tab.id) {
            console.error('[Pocket] No tab available for Google Docs read-aloud.');
            return;
        }
        toggleRead(
            () => getReadableTextFromTab(tab.id, 'readClipboardText'),
            '[Pocket] No copied text found. In Google Docs, select text and press Ctrl+C first, then choose "Pocket Read Aloud (copied text)".'
        ).catch(error => console.error('[Pocket] Failed to read clipboard for Google Docs:', error));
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
        readAloudText(message.text).catch(error => console.error('[Pocket] Read failed:', error));
        sendResponse({ ok: true });
        return; // synchronous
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
        isReadActive()
            .then(active => sendResponse({ ok: true, active }))
            .catch(() => sendResponse({ ok: true, active: false }));
        return true; // async response
    }
});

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
            console.error('[Pocket] No active tab for keyboard shortcut.');
            return;
        }
        toggleRead(
            () => getReadableTextFromTab(tab.id, 'getReadableText'),
            '[Pocket] Nothing selected. In Google Docs, copy text with Ctrl+C first, then press Ctrl+Shift+S.'
        ).catch(error => console.error('[Pocket] Failed to get text for keyboard shortcut:', error));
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
    const { connectionMode, relayUrl, serverIp } = session.settings;
    let apiUrl, bodyPayload;

    if (connectionMode === 'relay') {
        apiUrl = `${relayUrl}/api/tts/synthesize`;
        bodyPayload = {
            text: text,
            voiceId: session.voiceId,
            language: "en"
        };
    } else {
        apiUrl = `http://${serverIp}:8020/tts_to_audio/`;
        bodyPayload = {
            text: text,
            speaker_wav: session.voiceId,
            language: "en"
        };
    }

    const label = `chunk ${index + 1}/${session.chunks.length}`;
    const startedAt = Date.now();
    console.log(`[Pocket] ${label}: ${connectionMode} request to ${apiUrl} (${text.length} chars)`);

    const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(bodyPayload),
        signal: session.controller.signal,
        ...buildRelayFetchOptions(connectionMode)
    });

    console.log(`[Pocket] ${label}: status=${response.status}, content-type=${response.headers.get('content-type')}, ${Date.now() - startedAt} ms`);
    ensureRelayAuthenticated(response, relayUrl);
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
