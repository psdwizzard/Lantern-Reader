// Fallback player, used only when the offscreen document cannot play audio
// (older Chromium). Clips for one read arrive in order and play back to back;
// the next clip is created (and starts buffering) as soon as it arrives.
let tabPlayer = null;                  // { readId, queue, current, streamEnded }
const tabStoppedReads = new Set();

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
    if (tabPlayer !== player) {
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
        console.error('[Pocket] Error playing audio chunk:', event);
        advance();
    };
    notifyPlayback(player.readId, 'clipStarted', { index: clip.index });
    clip.audio.play().catch(error => {
        console.error('[Pocket] Error starting audio playback:', error);
        advance();
    });
}

function enqueueTabClip(message) {
    if (tabStoppedReads.has(message.readId)) {
        return { ok: false, error: 'Read was stopped' };
    }
    if (!tabPlayer || tabPlayer.readId !== message.readId) {
        stopTabPlayer();
        tabPlayer = { readId: message.readId, queue: [], current: null, streamEnded: false };
    }
    const audio = new Audio(message.audioUrl);
    audio.preload = 'auto';
    audio.playbackRate = message.speed || 1.0;
    tabPlayer.queue.push({ audio, index: message.index });
    if (!tabPlayer.current) {
        playNextTabClip(tabPlayer);
    }
    return { ok: true };
}

// Read the clipboard from within the page context. Google Docs paints its
// text on a <canvas>, so window.getSelection() is empty there; the only way
// to recover the user's selection is what they copied with Ctrl+C. The
// "clipboardRead" permission lets execCommand('paste') work without a direct
// user gesture, so this succeeds even when triggered from the context menu.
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
        console.error('[Pocket] Clipboard read failed:', error);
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
        console.error('[Pocket] Clipboard write failed:', error);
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
        // Used by the Google Docs context-menu item and the debugger-based
        // Play flow (to snapshot and later re-read the clipboard).
        sendResponse({ text: readClipboardText() });
        return; // synchronous response
    }

    if (message.action === "writeClipboardText") {
        // Restores the user's original clipboard after the debugger copy.
        sendResponse({ ok: writeClipboardText(message.text || '') });
        return; // synchronous response
    }

    if (message.action === "getReadableText") {
        // Used by the keyboard shortcut: prefer a real DOM selection, and fall
        // back to the clipboard (e.g. inside Google Docs) when there is none.
        const selection = window.getSelection().toString().trim();
        sendResponse({ text: selection || readClipboardText() });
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
        stopTabPlayer();
        sendResponse({ ok: true });
        return; // synchronous response
    }

    if (message.action === "getPlaybackStatus") {
        sendResponse({ ok: true, playing: !!tabPlayer });
        return; // synchronous response
    }
});
