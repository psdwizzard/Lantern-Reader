// Fallback player, used only when the offscreen document cannot play audio
// (older Chromium). Clips for one read arrive in order and play back to back;
// the next clip is created (and starts buffering) as soon as it arrives.
// Speed keeps the pitch (preservesPitch) and can change mid-read (setSpeed).
let tabPlayer = null;                  // { readId, queue, current, streamEnded, paused }
const tabStoppedReads = new Set();
let tabSpeed = 1.0;

function applyTabSpeed(audio) {
    audio.preservesPitch = true;
    audio.defaultPlaybackRate = tabSpeed;
    audio.playbackRate = tabSpeed;
}

function notifyPlayback(readId, event, extra) {
    try {
        chrome.runtime.sendMessage({ action: 'playbackEvent', readId, event, ...extra }, () => {
            void chrome.runtime.lastError;
        });
    } catch (error) {
        // Extension was reloaded; nothing to notify.
    }
}

function stopTabPlayer() {
    if (!tabPlayer) {
        return;
    }
    const player = tabPlayer;
    tabPlayer = null;
    tabStoppedReads.add(player.readId);
    const clips = player.current ? [player.current, ...player.queue] : player.queue;
    for (const clip of clips) {
        clip.audio.onended = null;
        clip.audio.onerror = null;
        clip.audio.pause();
        clip.audio.removeAttribute('src');
        clip.audio.load();
    }
    player.queue = [];
    player.current = null;
}

function playNextTabClip(player) {
    if (tabPlayer !== player || player.paused) {
        return;
    }
    const clip = player.queue.shift();
    player.current = clip || null;
    if (!clip) {
        if (player.streamEnded) {
            tabPlayer = null;
            notifyPlayback(player.readId, 'playbackEnded');
        }
        return;
    }

    const advance = () => {
        if (player.current === clip) {
            player.current = null;
            playNextTabClip(player);
        }
    };
    clip.audio.onended = advance;
    clip.audio.onerror = event => {
        console.error('[Lantern] Error playing audio chunk:', event);
        advance();
    };
    applyTabSpeed(clip.audio);
    clip.audio.play().then(() => {
        if (tabPlayer !== player || player.current !== clip) return;
        const seconds = Number.isFinite(clip.audio.duration) ? clip.audio.duration : null;
        notifyPlayback(player.readId, 'clipStarted', {
            index: clip.index,
            duration: seconds ? seconds / tabSpeed : undefined,
            speech: seconds || undefined,
            head: 0,
            speed: tabSpeed
        });
    }, error => {
        if (player.paused) return;
        console.error('[Lantern] Error starting audio playback:', error);
        advance();
    });
}

function enqueueTabClip(message) {
    if (tabStoppedReads.has(message.readId)) {
        return { ok: false, stopped: true, error: 'Read was stopped' };
    }
    if (!tabPlayer || tabPlayer.readId !== message.readId) {
        stopTabPlayer();
        tabPlayer = { readId: message.readId, queue: [], current: null, streamEnded: false, paused: !!message.paused };
    }
    if (typeof message.speed === 'number' && message.speed > 0) tabSpeed = message.speed;
    const audio = new Audio(message.audioUrl);
    audio.preload = 'auto';
    applyTabSpeed(audio);
    tabPlayer.queue.push({ audio, index: message.index });
    if (!tabPlayer.current) {
        playNextTabClip(tabPlayer);
    }
    return { ok: true };
}

function setTabSpeed(value) {
    const speed = Number(value);
    if (!Number.isFinite(speed) || speed <= 0) return;
    tabSpeed = Math.min(2, Math.max(0.5, speed));
    if (!tabPlayer) return;
    if (tabPlayer.current) applyTabSpeed(tabPlayer.current.audio);
    tabPlayer.queue.forEach(clip => applyTabSpeed(clip.audio));
}

function pauseTabPlayer() {
    if (!tabPlayer) return;
    tabPlayer.paused = true;
    if (tabPlayer.current) tabPlayer.current.audio.pause();
}

function resumeTabPlayer() {
    if (!tabPlayer) return;
    tabPlayer.paused = false;
    if (tabPlayer.current) {
        applyTabSpeed(tabPlayer.current.audio);
        tabPlayer.current.audio.play().catch(error => console.error('[Lantern] Could not resume:', error));
    } else {
        playNextTabClip(tabPlayer);
    }
}

// Clipboard fallback for Google Docs ONLY. Lantern normally reads the copied
// text in its own offscreen document; this page-side copy is used only if that
// fails, and only on docs.google.com, because a page can watch a textarea it
// hosts. Google Docs paints its text on a <canvas>, so window.getSelection()
// is empty there; the only way to recover the user's selection is what they
// copied with Ctrl+C.
const ON_GOOGLE_DOCS = location.hostname === 'docs.google.com';

function readClipboardText() {
    const textarea = document.createElement('textarea');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    textarea.setAttribute('aria-hidden', 'true');
    document.body.appendChild(textarea);

    const previouslyFocused = document.activeElement;
    textarea.focus();

    let text = '';
    try {
        if (document.execCommand('paste')) {
            text = textarea.value;
        }
    } catch (error) {
        console.error('[Lantern] Clipboard read failed:', error);
    }

    document.body.removeChild(textarea);
    // Restore focus so we don't disrupt the page (e.g. the Docs editor).
    if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
    }

    return text;
}

// Write text back to the clipboard. Used to restore the user's original
// clipboard after we temporarily hijack it to grab the Google Docs selection.
// The "clipboardWrite" permission lets execCommand('copy') work without a gesture.
function writeClipboardText(text) {
    const textarea = document.createElement('textarea');
    textarea.value = text || '';
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    textarea.setAttribute('aria-hidden', 'true');
    document.body.appendChild(textarea);

    const previouslyFocused = document.activeElement;
    textarea.focus();
    textarea.select();

    let ok = false;
    try {
        ok = document.execCommand('copy');
    } catch (error) {
        console.error('[Lantern] Clipboard write failed:', error);
    }

    document.body.removeChild(textarea);
    if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
    }

    return ok;
}

// Listen for messages from the background script
chrome.runtime.onMessage.addListener(function(message, sender, sendResponse) {
    if (message.action === "readClipboardText") {
        // Google Docs only (fallback when the offscreen document cannot).
        sendResponse({ text: ON_GOOGLE_DOCS ? readClipboardText() : '' });
        return; // synchronous response
    }

    if (message.action === "writeClipboardText") {
        // Google Docs only: restores the user's clipboard after the debugger copy.
        sendResponse({ ok: ON_GOOGLE_DOCS ? writeClipboardText(message.text || '') : false });
        return; // synchronous response
    }

    if (message.action === "getReadableText") {
        // Used by the keyboard shortcut and the popup: a real DOM selection
        // (kept by onpage.js so it can be lit up while it is read). Never the
        // clipboard: in Google Docs the background reads the copied text itself.
        const captured = self.LanternOnPage ? self.LanternOnPage.captureSelection() : null;
        if (captured && captured.text.trim()) {
            sendResponse(captured);
            return;
        }
        const selection = window.getSelection().toString().trim();
        const reading = !selection && self.LanternOnPage ? self.LanternOnPage.capturedWhileReading() : null;
        sendResponse(reading || { text: selection });
        return; // synchronous response
    }

    if (message.action === "enqueueAudio") {
        sendResponse(enqueueTabClip(message));
        return; // synchronous response
    }

    if (message.action === "endOfStream") {
        if (tabPlayer && tabPlayer.readId === message.readId) {
            tabPlayer.streamEnded = true;
            if (!tabPlayer.current && tabPlayer.queue.length === 0) {
                playNextTabClip(tabPlayer);
            }
        }
        sendResponse({ ok: true });
        return; // synchronous response
    }

    if (message.action === "stopAudio") {
        // `keep`: a read that started after this stop was sent stays.
        if (!(message.keep && tabPlayer && tabPlayer.readId === message.keep)) stopTabPlayer();
        sendResponse({ ok: true });
        return; // synchronous response
    }

    if (message.action === "getPlaybackStatus") {
        sendResponse({ ok: true, playing: !!tabPlayer, paused: !!(tabPlayer && tabPlayer.paused) });
        return; // synchronous response
    }

    if (message.action === "setSpeed") {
        setTabSpeed(message.speed);
        sendResponse({ ok: true });
        return; // synchronous response
    }

    if (message.action === "pauseAudio") {
        pauseTabPlayer();
        sendResponse({ ok: true });
        return; // synchronous response
    }

    if (message.action === "resumeAudio") {
        resumeTabPlayer();
        sendResponse({ ok: true });
        return; // synchronous response
    }
});
