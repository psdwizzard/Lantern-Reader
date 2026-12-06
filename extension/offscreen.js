// Gapless clip queue for the offscreen document.
//
// The background service worker sends one clip per text chunk, in order, as
// a data URL (extension messaging JSON-serializes payloads, so raw binary is
// not an option). Each clip is decoded with Web Audio and scheduled to start
// exactly when the previous one ends, so there is no gap between chunks.

let audioContext = null;
let session = null;              // the read currently playing
const stoppedReads = new Set();  // late clips for these reads are dropped

function getAudioContext() {
    if (!audioContext) {
        audioContext = new AudioContext();
    }
    return audioContext;
}

async function ensureRunning(context) {
    if (context.state !== 'running') {
        await Promise.race([
            context.resume(),
            new Promise(resolve => setTimeout(resolve, 1000))
        ]);
    }
    if (context.state !== 'running') {
        throw new Error(`AudioContext is ${context.state}; audio could not start`);
    }
}

function notify(readId, event, extra) {
    chrome.runtime.sendMessage({ action: 'playbackEvent', readId, event, ...extra })
        .catch(() => {
            // The service worker may be restarting; progress events are advisory.
        });
}

function newSession(readId) {
    return {
        readId,
        nextStartTime: 0,
        sources: new Set(),
        timers: new Set(),
        pending: 0,
        scheduled: 0,
        streamEnded: false,
        chain: Promise.resolve()
    };
}

function stopSession() {
    if (!session) {
        return;
    }
    const s = session;
    session = null;
    stoppedReads.add(s.readId);
    for (const timer of s.timers) {
        clearTimeout(timer);
    }
    for (const source of s.sources) {
        source.onended = null;
        try {
            source.stop();
        } catch (error) {
            // already stopped
        }
    }
    s.sources.clear();
}

function maybeFinish(s) {
    if (session === s && s.streamEnded && s.pending === 0 && s.sources.size === 0) {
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
        return { offset: 0, duration: buffer.duration };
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
        return { offset: 0, duration: buffer.duration };
    }
    return { offset: start, duration: end - start };
}

function scheduleClip(s, context, buffer, index, speed, pauseAfter) {
    const rate = speed || 1.0;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.connect(context.destination);

    const { offset, duration } = findSpeechBounds(buffer);

    // Start right after the previous clip plus its pause; if we are behind
    // (the clip arrived late), start almost immediately.
    const startAt = Math.max(context.currentTime + 0.02, s.nextStartTime);
    source.start(startAt, offset, duration);
    s.nextStartTime = startAt + duration / rate + (typeof pauseAfter === 'number' ? pauseAfter : 0.25);
    s.sources.add(source);
    s.scheduled++;

    const timer = setTimeout(() => {
        s.timers.delete(timer);
        if (session === s) {
            notify(s.readId, 'clipStarted', { index });
        }
    }, Math.max(0, (startAt - context.currentTime) * 1000));
    s.timers.add(timer);

    source.onended = () => {
        s.sources.delete(source);
        maybeFinish(s);
    };
}

function enqueueClip(message) {
    if (stoppedReads.has(message.readId)) {
        return Promise.resolve({ ok: false, error: 'Read was stopped' });
    }
    if (!session || session.readId !== message.readId) {
        stopSession();
        session = newSession(message.readId);
    }

    const s = session;
    s.pending++;
    // Decode in arrival order so clips are scheduled in order.
    const work = s.chain.then(async () => {
        const context = getAudioContext();
        await ensureRunning(context);
        const data = await (await fetch(message.audioUrl)).arrayBuffer();
        const buffer = await context.decodeAudioData(data);
        if (session !== s) {
            return; // stopped while decoding
        }
        scheduleClip(s, context, buffer, message.index, message.speed, message.pauseAfter);
    });
    s.chain = work.catch(() => {});
    work.catch(() => {
        // If nothing of this read ever played here (e.g. audio could not
        // start), drop it: the background falls back to the page player.
        if (session === s && s.scheduled === 0) {
            stopSession();
        }
    }).finally(() => {
        s.pending--;
        maybeFinish(s);
    });

    return work.then(
        () => ({ ok: true }),
        error => ({ ok: false, error: error instanceof Error ? error.message : String(error) })
    );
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
            // Called at the start of a read, while the first chunk is still
            // being synthesized, so the AudioContext is already running.
            ensureRunning(getAudioContext()).then(
                () => sendResponse({ ok: true }),
                error => sendResponse({ ok: false, error: error.message })
            );
            return true;

        case 'stopAudio':
            stopSession();
            sendResponse({ ok: true });
            return false;

        case 'getStatus':
            sendResponse({ ok: true, playing: !!session, readId: session ? session.readId : null });
            return false;

        default:
            return false;
    }
});
