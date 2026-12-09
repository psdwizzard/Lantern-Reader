// Clip queue for the offscreen document, with pitch-preserving speed.
//
// The background service worker sends one clip per text chunk, in order, as
// a data URL (extension messaging JSON-serializes payloads, so raw binary is
// not an option). Each clip is decoded, trimmed to where the speech actually
// starts and ends, given its pause (silence) at the end, and played through an
// HTMLAudioElement with preservesPitch = true, so changing the speed does not
// change the voice's pitch. The next clip is decoded and buffered while the
// current one plays, and starts the moment it ends; any seam falls inside the
// clip's trailing pause, so it is never heard. Starting a media element takes
// a few hundred milliseconds, so the next clip is started a little early, while
// the current one is still in its trailing pause (silence overlapping silence).
//
// Messages (target: 'offscreen'): enqueueAudio, endOfStream, warmUp, stopAudio
// { keep } (keep = a read id that must not be stopped), pauseAudio, resumeAudio,
// setSpeed { speed }, getStatus, and for Google Docs only readClipboard and
// writeClipboard { text } (the clipboard is used here, never inside a web page).
// Events to the background: playbackEvent clipStarted { index, duration } and
// playbackEnded. `duration` is the clip's length in seconds at the current speed;
// `speech` is how long the speech itself lasts at 1x (silence trimmed, padding
// kept), `head` is where it begins in the clip at 1x and `speed` the rate the
// clip plays at. The page uses them to time the word highlight.

let session = null;              // the read currently playing
const stoppedReads = new Set();  // late clips for these reads are dropped
let speed = 1.0;

function notify(readId, event, extra) {
    chrome.runtime.sendMessage({ action: 'playbackEvent', readId, event, ...extra })
        .catch(() => {
            // The service worker may be restarting; progress events are advisory.
        });
}

function newSession(readId) {
    return {
        readId,
        queue: [],            // ready clips: { audio, url, index, seconds }
        current: null,
        pending: 0,           // clips still decoding
        started: 0,           // clips that actually began playing
        streamEnded: false,
        paused: false,
        tails: new Set(),     // clips handed over early, finishing their silence
        watch: null,
        chain: Promise.resolve()
    };
}

function releaseClip(clip) {
    clip.audio.onended = null;
    clip.audio.onerror = null;
    clip.audio.pause();
    clip.audio.removeAttribute('src');
    clip.audio.load();
    URL.revokeObjectURL(clip.url);
}

function stopSession() {
    if (!session) {
        return;
    }
    const s = session;
    session = null;
    stoppedReads.add(s.readId);
    clearInterval(s.watch);
    if (s.current) releaseClip(s.current);
    s.queue.forEach(releaseClip);
    s.tails.forEach(releaseClip);
    s.tails.clear();
    s.current = null;
    s.queue = [];
}

function maybeFinish(s) {
    if (session === s && s.streamEnded && s.pending === 0 && !s.current && s.queue.length === 0) {
        session = null;
        notify(s.readId, 'playbackEnded');
    }
}

// TTS clips usually carry their own leading/trailing silence, which adds up
// to an awkward pause at every chunk seam (and delays the first word). Find
// where the speech actually starts and ends, keeping a little padding so soft
// onsets ("h", "f") and trailing consonants ("s") are never clipped.
const HEAD_PAD = 0.06;
const TAIL_PAD = 0.1;

function findSpeechBounds(buffer) {
    const channels = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) {
        channels.push(buffer.getChannelData(c));
    }
    const length = buffer.length;
    let peak = 0;
    for (const data of channels) {
        for (let i = 0; i < length; i++) {
            const v = Math.abs(data[i]);
            if (v > peak) peak = v;
        }
    }
    if (peak === 0) {
        return { offset: 0, duration: buffer.duration, head: 0 };
    }
    const threshold = Math.max(0.003, peak * 0.02);
    const loud = i => channels.some(data => Math.abs(data[i]) > threshold);

    let first = 0;
    while (first < length && !loud(first)) first++;
    let last = length - 1;
    while (last > first && !loud(last)) last--;

    const rate = buffer.sampleRate;
    const start = Math.max(0, first / rate - HEAD_PAD);
    const end = Math.min(buffer.duration, (last + 1) / rate + TAIL_PAD);
    if (end - start < 0.05) {
        return { offset: 0, duration: buffer.duration, head: 0 };
    }
    return { offset: start, duration: end - start, head: first / rate - start, speechEnd: (last + 1) / rate - start };
}

// The WAV's own sample rate, so decoding does not resample it.
function wavSampleRate(bytes) {
    const view = new DataView(bytes);
    if (bytes.byteLength < 44 || view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
        return 24000;   // not RIFF/WAVE: decode at Pocket TTS's rate
    }
    let pos = 12;
    while (pos + 8 <= bytes.byteLength) {
        const id = view.getUint32(pos, false);
        const size = view.getUint32(pos + 4, true);
        if (id === 0x666d7420) return view.getUint32(pos + 12, true);   // "fmt "
        pos += 8 + size + (size % 2);
    }
    return 24000;
}

async function decode(bytes) {
    const rate = wavSampleRate(bytes);
    const context = new OfflineAudioContext(1, 1, rate);
    return context.decodeAudioData(bytes);
}

// Mono 16-bit WAV of buffer[offset, offset + duration] followed by `silence` seconds.
function encodeWav(buffer, offset, duration, silence) {
    const rate = buffer.sampleRate;
    const from = Math.floor(offset * rate);
    const count = Math.max(1, Math.min(buffer.length - from, Math.round(duration * rate)));
    const quiet = Math.max(0, Math.round(silence * rate));
    const total = count + quiet;
    const channels = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));

    const out = new ArrayBuffer(44 + total * 2);
    const view = new DataView(out);
    const text = (pos, value) => { for (let i = 0; i < value.length; i++) view.setUint8(pos + i, value.charCodeAt(i)); };
    text(0, 'RIFF'); view.setUint32(4, 36 + total * 2, true); text(8, 'WAVE');
    text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, total * 2, true);
    let pos = 44;
    for (let i = 0; i < count; i++, pos += 2) {
        let v = 0;
        for (const data of channels) v += data[from + i];
        v = Math.max(-1, Math.min(1, v / channels.length));
        view.setInt16(pos, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    }
    // the remaining `quiet` samples are already zero
    return new Blob([out], { type: 'audio/wav' });
}

function applySpeed(audio) {
    audio.preservesPitch = true;
    audio.defaultPlaybackRate = speed;
    audio.playbackRate = speed;
}

// While a clip plays, hand over to the next ready clip once only its trailing
// pause is left (minus a little), so the next one's start-up delay is hidden.
const HANDOVER_MARGIN = 0.03;
function watchHandover(s) {
    clearInterval(s.watch);
    s.watch = setInterval(() => {
        const clip = s.current;
        if (session !== s || !clip || s.paused || !s.queue.length || !clip.audio.duration) return;
        const left = (clip.audio.duration - clip.audio.currentTime) / (clip.audio.playbackRate || 1);
        if (left > Math.max(0, clip.pause - HANDOVER_MARGIN)) return;
        s.current = null;
        s.tails.add(clip);
        clip.audio.onended = () => { s.tails.delete(clip); releaseClip(clip); };
        startNext(s).catch(() => {});
    }, 25);
}

function makeClip(blob, index, seconds, pause, bounds) {
    const url = URL.createObjectURL(blob);
    const audio = new Audio();
    audio.preload = 'auto';
    audio.src = url;
    applySpeed(audio);   // after src: loading resets playbackRate to the default
    return { audio, url, index, seconds, pause: pause || 0, bounds: bounds || null };
}

// Start the next ready clip. Resolves when it is playing (or nothing is due);
// rejects only when the very first clip of a read cannot start, so the
// background can fall back to the page player.
function startNext(s) {
    if (session !== s || s.current || s.paused) {
        return Promise.resolve();
    }
    const clip = s.queue.shift();
    if (!clip) {
        maybeFinish(s);
        return Promise.resolve();
    }
    s.current = clip;

    const advance = () => {
        if (s.current !== clip) return;
        s.current = null;
        releaseClip(clip);
        startNext(s).catch(() => {});
    };
    clip.audio.onended = advance;
    clip.audio.onerror = () => {
        console.error('[Lantern] Could not play a clip:', clip.audio.error);
        advance();
    };
    applySpeed(clip.audio);
    return clip.audio.play().then(() => {
        if (session !== s || s.current !== clip) return;
        s.started++;
        watchHandover(s);
        const bounds = clip.bounds || {};
        notify(s.readId, 'clipStarted', {
            index: clip.index,
            duration: clip.seconds / speed,
            speech: typeof bounds.speechEnd === 'number' ? bounds.speechEnd : clip.seconds - clip.pause,
            head: bounds.head || 0,
            speed
        });
    }, error => {
        if (session !== s || s.current !== clip) return;
        if (s.paused && error && error.name === 'AbortError') return;   // paused before it began
        if (s.started === 0) {
            stopSession();
            throw error;
        }
        console.error('[Lantern] Could not start a clip:', error);
        advance();
    });
}

function enqueueClip(message) {
    if (stoppedReads.has(message.readId)) {
        return Promise.resolve({ ok: false, stopped: true, error: 'Read was stopped' });
    }
    if (!session || session.readId !== message.readId) {
        stopSession();
        session = newSession(message.readId);
        if (message.paused) session.paused = true;
    }
    if (typeof message.speed === 'number' && message.speed > 0) {
        speed = message.speed;
    }

    const s = session;
    s.pending++;
    let counted = false;
    // Decode in arrival order so clips play in order.
    const work = s.chain.then(async () => {
        const bytes = await (await fetch(message.audioUrl)).arrayBuffer();
        const buffer = await decode(bytes);
        if (session !== s) {
            return; // stopped while decoding
        }
        const bounds = findSpeechBounds(buffer);
        const { offset, duration } = bounds;
        const pause = typeof message.pauseAfter === 'number' ? message.pauseAfter : 0.25;
        s.queue.push(makeClip(encodeWav(buffer, offset, duration, pause), message.index, duration + pause, pause, bounds));
        s.pending--;
        counted = true;
        await startNext(s);
    });
    s.chain = work.catch(() => {});

    return work.then(
        () => ({ ok: true }),
        error => {
            if (session === s && s.started === 0) stopSession();
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
    ).finally(() => {
        if (!counted) s.pending--;
        maybeFinish(s);
    });
}

function setSpeed(value) {
    const next = Number(value);
    if (!Number.isFinite(next) || next <= 0) return;
    speed = Math.min(2, Math.max(0.5, next));
    if (!session) return;
    if (session.current) applySpeed(session.current.audio);
    session.queue.forEach(clip => applySpeed(clip.audio));
}

function pause() {
    if (!session) return;
    session.paused = true;
    if (session.current) session.current.audio.pause();
    session.tails.forEach(clip => { session.tails.delete(clip); releaseClip(clip); });
}

function resume() {
    if (!session) return Promise.resolve();
    const s = session;
    s.paused = false;
    if (s.current) {
        applySpeed(s.current.audio);
        return s.current.audio.play().catch(error => console.error('[Lantern] Could not resume:', error));
    }
    return startNext(s).catch(() => {});
}

// --- Clipboard (Google Docs only) -------------------------------------------
//
// Google Docs draws its text on a canvas, so the only way to get the words the
// user picked is what they copied. That is read here, in the extension's own
// document, so no web page ever sees the clipboard. "clipboardRead" and
// "clipboardWrite" let execCommand work without a user gesture.

function clipboardBox() {
    const box = document.createElement('textarea');
    box.setAttribute('aria-hidden', 'true');
    document.body.appendChild(box);
    return box;
}

function readClipboard() {
    const box = clipboardBox();
    try {
        box.focus();
        const ok = document.execCommand('paste');
        return { ok, text: ok ? box.value : '' };
    } catch (error) {
        console.error('[Lantern] Clipboard read failed:', error);
        return { ok: false, text: '' };
    } finally {
        box.remove();
    }
}

function writeClipboard(text) {
    const box = clipboardBox();
    try {
        box.value = text;
        box.select();
        return document.execCommand('copy');
    } catch (error) {
        console.error('[Lantern] Clipboard write failed:', error);
        return false;
    } finally {
        box.remove();
    }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.target !== 'offscreen') {
        return false;
    }

    switch (message.action) {
        case 'enqueueAudio':
            enqueueClip(message).then(sendResponse);
            return true;

        case 'endOfStream':
            if (session && session.readId === message.readId) {
                session.streamEnded = true;
                maybeFinish(session);
            }
            sendResponse({ ok: true });
            return false;

        case 'warmUp':
            // Called at the start of a read so the document exists before the
            // first clip arrives. Media elements need nothing else started.
            sendResponse({ ok: true });
            return false;

        case 'stopAudio':
            // `keep`: a read that started after this stop was sent stays.
            if (!(message.keep && session && session.readId === message.keep)) stopSession();
            sendResponse({ ok: true });
            return false;

        case 'readClipboard':
            sendResponse(readClipboard());
            return false;

        case 'writeClipboard':
            sendResponse({ ok: writeClipboard(message.text || '') });
            return false;

        case 'pauseAudio':
            pause();
            sendResponse({ ok: true });
            return false;

        case 'resumeAudio':
            resume().then(() => sendResponse({ ok: true }));
            return true;

        case 'setSpeed':
            setSpeed(message.speed);
            sendResponse({ ok: true, speed });
            return false;

        case 'getStatus':
            sendResponse({
                ok: true,
                playing: !!session,
                paused: !!(session && session.paused),
                readId: session ? session.readId : null,
                // the chunk indexes this document still has (playing, then queued)
                held: session ? [session.current, ...session.queue].filter(Boolean).map(clip => clip.index) : [],
                speed,
                // what the playing clip is really doing (for checks and debugging)
                playbackRate: session && session.current ? session.current.audio.playbackRate : null,
                preservesPitch: session && session.current ? session.current.audio.preservesPitch : null,
                currentTime: session && session.current ? session.current.audio.currentTime : null
            });
            return false;

        default:
            return false;
    }
});
