// Sunlit on-page reading help (spec section 9): what Sunlit draws on
// the page while it reads.
//
//  - Sentence and word highlights on the real page, with the CSS Custom
//    Highlight API, so the page's DOM is never changed.
//  - The floating mini-player (Back one sentence, Play/Pause, Stop, speed).
//  - The reading ruler (a clear band over the line being read, or the pointer).
//  - Click a word to hear it (Alt + click, Option + click on a Mac).
//  - Clean page: a distraction-free view of the article (Mozilla Readability,
//    injected by the background only when it is opened).
//
// Everything Sunlit draws lives in ONE closed shadow root, so the page's CSS
// cannot break it and ours cannot leak. Every feature has its own switch in
// Settings and follows it live (chrome.storage.sync).
//
// How highlighting finds the words: when a read starts from a selection, this
// script walks the selected text nodes and builds the text that is read, with
// a map from each character back to its text node. It hands the background
// that text plus a `key`. The background keeps the original offsets of every
// chunk it speaks (see buildReadPlan) and reports `plan` and `clip` events.
// Pocket TTS gives no word timings, so the word highlight spreads each clip's
// speech time (silence trimmed by the player) across the chunk's words,
// weighted by syllables and punctuation pauses, and follows speed and pause.
(function () {
    'use strict';
    if (self.SunlitOnPage) return;

    const TOP = window === window.top;
    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const reducedMotion = () => reducedMotionQuery.matches;

    // ---------------------------------------------------------------- settings

    const DEFAULTS = {
        highlightSentence: true,
        highlightWord: true,
        readingRuler: false,
        clickToHear: false,
        cleanPage: false,
        speed: 1.0,
        accent: 'amber',
        readingFont: 'lexend',
        textSize: 'md'
    };
    const settings = { ...DEFAULTS };
    let settingsLoaded = false;

    function loadSettings() {
        try {
            chrome.storage.sync.get(Object.keys(DEFAULTS), stored => {
                void chrome.runtime.lastError;
                for (const key of Object.keys(DEFAULTS)) {
                    if (stored && stored[key] !== undefined && stored[key] !== null) settings[key] = stored[key];
                }
                settingsLoaded = true;
                applySettings(Object.keys(DEFAULTS));
            });
        } catch (error) {
            // Extension reloaded under us: nothing to do.
        }
    }

    function clampSpeed(value) {
        const speed = Number(value);
        if (!Number.isFinite(speed)) return 1.0;
        return Math.min(2, Math.max(0.5, Math.round(speed * 10) / 10));
    }

    // ------------------------------------------------------------- colours

    // ONE place for every colour Sunlit draws on a page. These mirror
    // extension/ui/tokens.css, which is the source of truth: keep them identical.
    const PALETTE = {
        // Highlights sit on other people's pages: neutral yellows, kept apart from
        // the brand, the same in every theme. Dark text: word 14.0:1, sentence 15.8:1.
        word: '#FFE58A', wordText: '#1A1A12',
        sentenceOnLight: '#FFF4C2', sentenceOnDark: 'rgba(255, 229, 138, 0.22)',
        edge: '#FFE58A', hint: '#B5603A',
        rulerDimLight: 'rgba(20, 26, 22, 0.55)', rulerDimDark: 'rgba(0, 0, 0, 0.62)',
        // Mini-player and word bubble: always the dark (forest) Sunlit surface.
        bg: '#1F3A2E', surface2: '#2B4F43', surface3: '#33594C', border: '#3D6355', borderStrong: '#8DA99A',
        text: '#FBF7EF', text2: '#DDE4DB', text3: '#BCCAC1', focus: '#8CCBFF',
        shadow: 'rgba(5, 15, 10, 0.45)', shadowDeep: 'rgba(5, 15, 10, 0.70)', halo: 'rgba(251, 247, 239, 0.55)',
        // Clean page papers and inks
        paperCream: '#FBF7EF', paperWhite: '#FFFFFF', paperMint: '#E6F3EA', paperNight: '#1F3A2E',
        ink: '#1F3A2E', ink2: '#3C5046', nightInk: '#FBF7EF', nightInk2: '#DDE4DB'
    };
    // The sun accent, and the hidden Emerald one (Settings > About, click the logo 5 times).
    const ACCENTS = {
        amber: { accent: '#F2A07B', accentHover: '#F5B393', accentEdge: '#B5603A', onAccent: '#1F3A2E', accentText: '#F7B99B', accentWash: 'rgba(251, 247, 239, 0.07)', accentLine: 'rgba(242, 160, 123, 0.70)' },
        emerald: { accent: '#5EDBA2', accentHover: '#86E8BC', accentEdge: '#2E8A60', onAccent: '#0B2418', accentText: '#86E8BC', accentWash: 'rgba(94, 219, 162, 0.14)', accentLine: 'rgba(94, 219, 162, 0.55)' }
    };
    const palette = () => ({ ...PALETTE, ...(ACCENTS[settings.accent] || ACCENTS.amber) });

    const HL = { sentence: 'sunlit-sentence', sentenceDark: 'sunlit-sentence-dark', word: 'sunlit-word', hover: 'sunlit-hover' };

    function highlightCss() {
        const p = palette();
        return `
::highlight(${HL.sentence}) { background-color: ${p.sentenceOnLight}; }
::highlight(${HL.sentenceDark}) { background-color: ${p.sentenceOnDark}; }
::highlight(${HL.word}) { background-color: ${p.word}; color: ${p.wordText}; text-decoration: underline 2px ${p.wordText}; text-underline-offset: 3px; }
::highlight(${HL.hover}) { text-decoration: underline dotted 2px ${p.hint}; text-underline-offset: 4px; }
`;
    }

    const highlightApi = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function';
    let pageSheet = null;
    let pageStyle = null;

    // The ::highlight rules for the page itself (our shadow root has its own copy).
    function ensurePageHighlightStyles() {
        if (!highlightApi) return;
        const css = highlightCss();
        try {
            if (!pageSheet) {
                pageSheet = new CSSStyleSheet();
                pageSheet.replaceSync(css);
            }
            if (!document.adoptedStyleSheets.includes(pageSheet)) {
                document.adoptedStyleSheets = [...document.adoptedStyleSheets, pageSheet];
            }
            return;
        } catch (error) {
            pageSheet = null;
        }
        // Fallback: one <style> element of ours (no page text is touched).
        if (!pageStyle || !pageStyle.isConnected) {
            pageStyle = document.createElement('style');
            pageStyle.setAttribute('data-sunlit', 'highlights');
            (document.head || document.documentElement).appendChild(pageStyle);
        }
        pageStyle.textContent = css;
    }

    function refreshHighlightColors() {
        const css = highlightCss();
        if (pageSheet) pageSheet.replaceSync(css);
        if (pageStyle) pageStyle.textContent = css;
        if (ui) ui.hlStyle.textContent = css;
    }

    const highlights = {};
    function setHighlight(name, range) {
        if (!highlightApi) return;
        if (!range) {
            if (highlights[name]) highlights[name].clear();
            return;
        }
        if (!highlights[name]) {
            highlights[name] = new Highlight();
            highlights[name].priority = name === HL.word ? 2 : (name === HL.hover ? 3 : 1);
        }
        const highlight = highlights[name];
        highlight.clear();
        highlight.add(range);
        if (CSS.highlights.get(name) !== highlight) CSS.highlights.set(name, highlight);
    }

    function clearReadHighlights() {
        setHighlight(HL.sentence, null);
        setHighlight(HL.sentenceDark, null);
        setHighlight(HL.word, null);
    }

    // ---------------------------------------------------------- colour maths

    function parseColor(value) {
        const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/.exec(value || '');
        if (!match) return null;
        let alpha = match[4] === undefined ? 1 : parseFloat(match[4]);
        if (match[4] && match[4].endsWith('%')) alpha /= 100;
        return { r: +match[1], g: +match[2], b: +match[3], a: alpha };
    }

    function luminance({ r, g, b }) {
        const channel = v => {
            const c = v / 255;
            return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    }

    function parentOf(node) {
        if (!node) return null;
        if (node.parentElement) return node.parentElement;
        const parent = node.parentNode;
        return parent && parent.host ? parent.host : null;
    }

    // Is the text around `node` light on dark? Looks for the nearest opaque
    // background; without one, light text means a dark page (spec: > 0.6).
    const darkCache = new WeakMap();
    function isDarkAt(node) {
        let el = node && (node.nodeType === 1 ? node : parentOf(node));
        if (!el) return false;
        if (ui && cleanView && ui.root.contains(el)) return cleanView.paper === 'night';
        if (darkCache.has(el)) return darkCache.get(el);
        let dark = null;
        for (let at = el; at; at = parentOf(at)) {
            const bg = parseColor(getComputedStyle(at).backgroundColor);
            if (bg && bg.a > 0.5) { dark = luminance(bg) < 0.4; break; }
        }
        if (dark === null) {
            const color = parseColor(getComputedStyle(el).color);
            dark = color ? luminance(color) > 0.6 : false;
        }
        darkCache.set(el, dark);
        return dark;
    }

    // ------------------------------------------------------------ text models
    //
    // A model is the text Sunlit reads plus, for every character, the text
    // node and offset it came from (-1 for the spaces and breaks we add).

    const models = new Map();   // key -> model
    const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT', 'OPTION', 'IFRAME', 'OBJECT', 'CANVAS', 'VIDEO', 'AUDIO']);
    const BLOCK_DISPLAY = /^(block|flex|grid|list-item|table|table-row|table-cell|table-caption|flow-root)$/;

    function newKey() {
        return 'lt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    }

    function remember(model) {
        models.set(model.key, model);
        while (models.size > 6) {
            const oldest = models.keys().next().value;
            if (cleanView && cleanView.model && cleanView.model.key === oldest) {
                models.delete(oldest);
                models.set(oldest, cleanView.model);
                if (models.size <= 6) break;
                continue;
            }
            models.delete(oldest);
        }
    }

    // ranges: DOM Ranges to read, or null with `root` to read all of it.
    function buildModel(root, ranges) {
        const chars = [];
        const nodes = [];
        const nodeIdx = [];
        const offs = [];
        const firstIndex = new Map();   // text node -> first character index
        const blockCache = new Map();
        const hiddenCache = new Map();
        let pendingBreak = 0;    // 0 none, 1 line break, 2 paragraph
        let pendingSpace = false;
        let lastBlock = null;

        const blockOf = node => {
            for (let el = parentOf(node); el && el !== root.parentNode; el = parentOf(el)) {
                if (blockCache.has(el)) return blockCache.get(el);
                const display = getComputedStyle(el).display;
                if (BLOCK_DISPLAY.test(display) || el === root) {
                    blockCache.set(el, el);
                    return el;
                }
            }
            return root;
        };
        const hidden = el => {
            if (!el) return false;
            if (!hiddenCache.has(el)) hiddenCache.set(el, getComputedStyle(el).visibility === 'hidden');
            return hiddenCache.get(el);
        };

        const add = (ch, nodeIndex, offset) => {
            chars.push(ch);
            nodeIdx.push(nodeIndex);
            offs.push(offset);
        };

        const walkRange = range => {
            const start = range ? range.commonAncestorContainer : root;
            const walkRoot = start.nodeType === 3 ? start.parentNode : start;
            if (!walkRoot) return;
            const walker = document.createTreeWalker(walkRoot, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
                acceptNode(node) {
                    if (range && !range.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
                    if (node.nodeType === 1) {
                        if (SKIP_TAGS.has(node.tagName) || node.tagName.toLowerCase() === 'sunlit-reader' || node.hasAttribute('data-sunlit-skip')) return NodeFilter.FILTER_REJECT;
                        if (getComputedStyle(node).display === 'none') return NodeFilter.FILTER_REJECT;
                        return NodeFilter.FILTER_SKIP;
                    }
                    return NodeFilter.FILTER_ACCEPT;
                }
            });
            // The walker never visits walkRoot itself when it is a text node's parent
            // and the range lives in one text node, so handle that case directly.
            const textNodes = [];
            if (start.nodeType === 3) textNodes.push(start);
            else for (let node = walker.nextNode(); node; node = walker.nextNode()) textNodes.push(node);

            for (const node of textNodes) {
                const data = node.data;
                let from = 0;
                let to = data.length;
                if (range) {
                    if (node === range.startContainer) from = range.startOffset;
                    if (node === range.endContainer) to = range.endOffset;
                }
                if (from >= to || hidden(node.parentElement)) continue;
                const block = blockOf(node);
                if (lastBlock && block !== lastBlock) pendingBreak = 2;
                lastBlock = block;
                if (precededByBreak(node, block)) pendingBreak = Math.max(pendingBreak, 1);

                let index = -1;
                for (let i = from; i < to; i++) {
                    const ch = data[i];
                    if (/\s/.test(ch)) { pendingSpace = true; continue; }
                    if (chars.length) {
                        if (pendingBreak) {
                            add('\n', -1, -1);
                            if (pendingBreak === 2) add('\n', -1, -1);
                        } else if (pendingSpace) {
                            add(' ', -1, -1);
                        }
                    }
                    pendingBreak = 0;
                    pendingSpace = false;
                    if (index < 0) {
                        index = nodes.length;
                        nodes.push(node);
                        if (!firstIndex.has(node)) firstIndex.set(node, chars.length);
                    }
                    add(ch, index, i);
                }
            }
        };

        if (ranges && ranges.length) {
            ranges.forEach((range, i) => {
                if (i > 0) pendingBreak = 2;
                walkRange(range);
            });
        } else {
            walkRange(null);
        }

        return {
            key: newKey(),
            text: chars.join(''),
            nodes,
            nodeIdx: Int32Array.from(nodeIdx),
            offs: Int32Array.from(offs),
            firstIndex,
            root
        };
    }

    // A <br> right before this text node (within the same block) is a line break.
    function precededByBreak(node, block) {
        let at = node;
        while (at && at !== block) {
            let prev = at.previousSibling;
            while (prev && prev.nodeType === 3 && !prev.data.trim()) prev = prev.previousSibling;
            if (prev) {
                if (prev.nodeType === 1 && prev.tagName === 'BR') return true;
                return false;
            }
            at = at.parentNode;
        }
        return false;
    }

    function rangeOf(model, start, end) {
        if (!model) return null;
        start = Math.max(0, start);
        end = Math.min(model.text.length, end);
        while (start < end && model.nodeIdx[start] < 0) start++;
        while (end > start && model.nodeIdx[end - 1] < 0) end--;
        if (start >= end) return null;
        const startNode = model.nodes[model.nodeIdx[start]];
        const endNode = model.nodes[model.nodeIdx[end - 1]];
        if (!startNode.isConnected || !endNode.isConnected) return null;
        try {
            const range = document.createRange();
            range.setStart(startNode, model.offs[start]);
            range.setEnd(endNode, model.offs[end - 1] + 1);
            return range;
        } catch (error) {
            return null;   // the page changed the text under us
        }
    }

    // The page selection as text Sunlit can light up later.
    function captureSelection() {
        const selection = window.getSelection();
        if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
        const ranges = [];
        for (let i = 0; i < selection.rangeCount; i++) ranges.push(selection.getRangeAt(i));
        let model;
        try {
            const common = ranges[0].commonAncestorContainer;
            model = buildModel(common.nodeType === 3 ? common.parentNode : common, ranges);
        } catch (error) {
            return null;
        }
        if (!model.text.trim()) return null;
        remember(model);
        // The browser paints its selection over our highlights, so let go of
        // it while Sunlit lights up the words (the read keeps its own copy).
        if (highlightApi && (settings.highlightSentence || settings.highlightWord)) {
            lastCapture = { text: model.text, key: model.key };
            selection.removeAllRanges();
        }
        return { text: model.text, key: model.key };
    }

    // The text we let go of, while it is still being read: pressing the
    // shortcut again then means "stop", not "read the clipboard".
    let lastCapture = null;
    function capturedWhileReading() {
        return lastCapture && read && read.key === lastCapture.key ? { ...lastCapture } : null;
    }

    // -------------------------------------------------------- word timing

    const LEAD = 0.05;   // seconds: light a word a touch before it is heard
    // Time after each word, in syllables' worth. Tuned against Pocket TTS audio
    // (pauses in the real speech vs. the estimate, 3 takes of 6 chunks): median
    // error ~60 ms, 90% within ~150 ms, worst ~230 ms, no drift early or late.
    const WORD_GAP = 0.5;
    const SENTENCE_GAP = 1.8;
    const CLAUSE_GAP = 0.9;
    const DASH_GAP = 0.5;

    function countSyllables(word) {
        if (/^\d[\d,.]*$/.test(word)) {
            const digits = word.replace(/\D/g, '').length;
            return Math.max(1, Math.round(digits * 1.5));
        }
        const letters = word.replace(/[^\p{L}]/gu, '');
        if (!letters) return 1;
        if (/^\p{Lu}{2,5}$/u.test(letters) && !/[AEIOUY]/.test(letters)) return letters.length;   // "BBC"
        let w = letters.toLowerCase();
        if (w.length <= 3) return 1;
        w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
        const groups = w.match(/[aeiouyàâäéèêëîïôöùûüáíóúñãõ]{1,2}/g);
        return Math.max(1, groups ? groups.length : 1);
    }

    // The words of chunk `index`, with the time each starts (seconds into the
    // clip at 1x) spread over the clip's speech.
    function timeWords(read, index, head, speechEnd) {
        const chunk = read.chunks[index];
        const text = read.model ? read.model.text : '';
        const from = read.base + chunk.start;
        const to = read.base + chunk.end;
        const words = [];
        const token = /\S+/g;
        const slice = text.slice(from, to);
        let match;
        while ((match = token.exec(slice)) !== null) {
            const raw = match[0];
            const lead = raw.length - raw.replace(/^[^\p{L}\p{N}]+/u, '').length;
            const trail = raw.length - raw.replace(/[^\p{L}\p{N}]+$/u, '').length;
            const core = raw.slice(lead, raw.length - trail);
            const after = raw.slice(raw.length - trail);
            let gap = WORD_GAP;
            if (/[.!?\u2026]/.test(after)) gap += SENTENCE_GAP;
            else if (/[,;:]/.test(after)) gap += CLAUSE_GAP;
            else if (/[)\u2014\u2013-]/.test(after)) gap += DASH_GAP;
            if (!core) {
                if (words.length) words[words.length - 1].gap += gap;
                continue;
            }
            words.push({
                start: from + match.index + lead,
                end: from + match.index + raw.length - trail,
                weight: countSyllables(core),
                gap
            });
        }
        if (!words.length) return words;
        let total = 0;
        words.forEach((word, i) => { total += word.weight + (i < words.length - 1 ? word.gap : 0); });
        const span = Math.max(0.05, speechEnd - head);
        let at = 0;
        for (const word of words) {
            word.time = head + (at / total) * span;
            at += word.weight + word.gap;
        }
        return words;
    }

    // ------------------------------------------------------------ the read

    let read = null;   // { readId, kind, key, base, model, chunks, translated, paused, clip, phase }
    let rafId = 0;
    let lastRendered = '';
    let userScrolled = false;
    let hideTimer = 0;

    function clipPosition(clip) {
        if (!clip) return 0;
        if (clip.paused) return clip.pos0;
        return clip.pos0 + (performance.now() - clip.t0) / 1000 * clip.rate;
    }

    function currentWord() {
        if (!read || !read.clip || !read.clip.words.length) return null;
        const pos = clipPosition(read.clip) + LEAD;
        const words = read.clip.words;
        let index = 0;
        while (index + 1 < words.length && words[index + 1].time <= pos) index++;
        return { index, word: words[index] };
    }

    // Where we are, as text offsets into the model: { sentence: [s, e], word: [s, e] | null }.
    function currentSpot() {
        if (!read || !read.clip || !read.chunks) return null;
        const chunk = read.chunks[read.clip.index];
        if (!chunk) return null;
        const base = read.base;
        if (read.translated || !read.model) {
            return { sentence: [base + chunk.start, base + chunk.end], sentenceStart: chunk.start, word: null };
        }
        const now = currentWord();
        let sentence = chunk.sentences[0];
        if (now) {
            const rel = now.word.start - base;
            sentence = chunk.sentences.find(([s, e]) => rel >= s && rel < e) || sentence;
        }
        return {
            sentence: [base + sentence[0], base + sentence[1]],
            sentenceStart: sentence[0],
            word: now ? [now.word.start, now.word.end] : null
        };
    }

    function renderRead(force) {
        if (!read || !read.model || !read.clip) {
            if (lastRendered) { clearReadHighlights(); lastRendered = ''; }
            updateRuler();
            return;
        }
        const spot = currentSpot();
        if (!spot) return;
        const showSentence = settings.highlightSentence;
        const showWord = settings.highlightWord && !read.translated && spot.word;
        const key = [spot.sentence.join(','), showSentence, showWord && spot.word.join(','), read.dark].join('|');
        if (key !== lastRendered || force) {
            const sentenceChanged = !lastRendered || lastRendered.split('|')[0] !== spot.sentence.join(',');
            lastRendered = key;
            ensurePageHighlightStyles();
            const sentenceRange = rangeOf(read.model, spot.sentence[0], spot.sentence[1]);
            setHighlight(read.dark ? HL.sentenceDark : HL.sentence, showSentence ? sentenceRange : null);
            setHighlight(read.dark ? HL.sentence : HL.sentenceDark, null);
            setHighlight(HL.word, showWord ? rangeOf(read.model, spot.word[0], spot.word[1]) : null);
            if (sentenceChanged && sentenceRange && (showSentence || settings.highlightWord || settings.readingRuler)) keepInView(sentenceRange);
        }
        updateRuler();
    }

    function tick() {
        rafId = 0;
        if (!read || !read.clip || read.paused) return;
        renderRead(false);
        rafId = requestAnimationFrame(tick);
    }

    function startTicking() {
        if (!rafId) rafId = requestAnimationFrame(tick);
    }

    function stopTicking() {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
    }

    function endRead(reason, message) {
        stopTicking();
        clearReadHighlights();
        lastRendered = '';
        const ended = read;
        read = null;
        userScrolled = false;
        updateRuler();
        if (!TOP || !ended) return;
        if (reason === 'error' && message) {
            // Say why it stopped (also for a clicked word: otherwise it is just silence).
            player.showMessage(String(message));
            return;
        }
        if (ended.kind === 'word') return;
        if (reason === 'done') {
            player.setDone();
            clearTimeout(hideTimer);
            hideTimer = setTimeout(() => player.hide(), 4000);
        } else {
            // A new read often follows at once (superseded, Back): wait a moment.
            clearTimeout(hideTimer);
            hideTimer = setTimeout(() => { if (!read || read.kind === 'word') player.hide(); }, 400);
        }
    }

    function onReadMessage(message) {
        const { readId, type } = message;
        if (type === 'end') {
            if (read && read.readId === readId) endRead(message.reason, message.message);
            return;
        }
        if (type === 'notice') {
            if (TOP && read && read.readId === readId && read.kind !== 'word' && message.text) player.note(String(message.text));
            return;
        }
        if (!read || read.readId !== readId) {
            if (read) { stopTicking(); clearReadHighlights(); lastRendered = ''; }
            read = { readId, kind: message.kind || 'read', key: null, base: 0, model: null, chunks: null, translated: false, paused: false, clip: null, dark: false };
            userScrolled = false;
            if (read.kind !== 'word') rulerHiddenByEsc = false;
        }
        if (read.kind === 'word') {
            if (TOP) player.hide();
            return;
        }
        clearTimeout(hideTimer);

        if (type === 'loading') {
            if (TOP) player.show('loading');
        } else if (type === 'plan') {
            read.key = message.key || null;
            read.model = read.key ? models.get(read.key) || null : null;
            read.base = Number(message.base) || 0;
            read.chunks = Array.isArray(message.chunks) ? message.chunks : [];
            read.translated = !!message.translated;
            read.paused = !!message.paused;
            if (read.model && read.chunks.length) {
                const first = rangeOf(read.model, read.base + read.chunks[0].start, read.base + read.chunks[0].end);
                read.dark = first ? isDarkAt(first.startContainer) : false;
            }
            if (TOP) player.show(read.paused ? 'paused' : 'loading');
        } else if (type === 'clip') {
            const index = Number(message.index);
            const rate = clampSpeed(message.speed || settings.speed);
            const head = Number(message.head) || 0;
            const speechEnd = Number(message.speech) || (Number(message.duration) || 0) * rate;
            read.clip = {
                index, rate, head, speechEnd,
                pos0: 0, t0: performance.now(), paused: !!read.paused,
                words: read.model && read.chunks && read.chunks[index] && !read.translated ? timeWords(read, index, head, speechEnd) : []
            };
            if (TOP) player.show(read.paused ? 'paused' : 'playing');
            renderRead(true);
            startTicking();
        } else if (type === 'paused') {
            read.paused = !!message.paused;
            const clip = read.clip;
            if (clip) {
                if (read.paused && !clip.paused) { clip.pos0 = clipPosition(clip); clip.paused = true; }
                if (!read.paused && clip.paused) { clip.t0 = performance.now(); clip.paused = false; }
            }
            if (TOP) player.show(read.paused ? 'paused' : (read.clip ? 'playing' : 'loading'));
            if (read.paused) { stopTicking(); updateRuler(); } else startTicking();
        }
    }

    function onSpeedChanged(speed) {
        const rate = clampSpeed(speed);
        if (read && read.clip) {
            const clip = read.clip;
            clip.pos0 = clipPosition(clip);
            clip.t0 = performance.now();
            clip.rate = rate;
        }
        if (ui) player.renderSpeed();
    }

    // --------------------------------------------------- keeping it in view

    function scrollParent(el) {
        for (let at = el; at; at = parentOf(at)) {
            if (at === document.body || at === document.documentElement) return null;
            const style = getComputedStyle(at);
            if (/(auto|scroll|overlay)/.test(style.overflowY) && at.scrollHeight > at.clientHeight + 2) return at;
        }
        return null;
    }

    function keepInView(range) {
        if (userScrolled) return;
        const rect = range.getBoundingClientRect();
        if (!rect.width && !rect.height) return;
        const bottomLimit = window.innerHeight - (ui && ui.dock && !ui.dock.hidden ? 120 : 24);
        if (rect.top >= 8 && rect.bottom <= bottomLimit) return;
        const behavior = reducedMotion() ? 'auto' : 'smooth';
        // Put the sentence in the top third.
        const delta = rect.top - window.innerHeight / 3;
        const scroller = scrollParent(parentOf(range.startContainer));
        programmaticScrollUntil = performance.now() + 900;
        if (scroller) scroller.scrollBy({ top: delta, behavior });
        else window.scrollBy({ top: delta, behavior });
    }

    let programmaticScrollUntil = 0;
    function noteManualScroll(event) {
        if (!read || !read.clip || !read.model) return;
        if (event.type === 'keydown') {
            if (!['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' '].includes(event.key)) return;
            const target = event.composedPath()[0];
            if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName || ''))) return;
        }
        if (performance.now() < programmaticScrollUntil && event.type !== 'wheel') return;
        if (ui && event.composedPath && event.composedPath().includes(ui.dock)) return;
        if (!userScrolled) {
            userScrolled = true;
            if (TOP) player.renderPlace();
        }
    }

    function backToPlace() {
        userScrolled = false;
        if (TOP) player.renderPlace();
        lastRendered = '';
        renderRead(true);
    }

    // ------------------------------------------------------------- fonts

    const FONT_FILES = {
        'Sunlit Lexend': [['fonts/Lexend.ttf', { weight: '100 900' }]],
        'Sunlit Atkinson': [['fonts/AtkinsonHyperlegible-Regular.ttf', { weight: '400' }], ['fonts/AtkinsonHyperlegible-Bold.ttf', { weight: '700' }]],
        'Sunlit OpenDyslexic': [['fonts/OpenDyslexic-Regular.woff2', { weight: '400' }], ['fonts/OpenDyslexic-Bold.woff2', { weight: '700' }]]
    };
    const fontLoads = {};
    // The font file's bytes. The fonts are web-accessible only through Chrome's
    // per-session (dynamic) URL; if the page cannot load it that way, ask the
    // extension for the bytes instead.
    function fontBytes(file) {
        return fetch(chrome.runtime.getURL(file))
            .then(response => {
                if (!response.ok) throw new Error('font ' + response.status);
                return response.arrayBuffer();
            })
            .catch(() => chrome.runtime.sendMessage({ action: 'getFontData', file }).then(reply => {
                if (!reply || !reply.ok || typeof reply.dataUrl !== 'string') throw new Error('font unavailable');
                const binary = atob(reply.dataUrl.slice(reply.dataUrl.indexOf(',') + 1));
                const bytes = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
                return bytes.buffer;
            }));
    }
    function loadFont(family) {
        if (!FONT_FILES[family] || fontLoads[family]) return fontLoads[family] || Promise.resolve();
        fontLoads[family] = Promise.all(FONT_FILES[family].map(([file, descriptors]) =>
            fontBytes(file)
                .then(buffer => {
                    const face = new FontFace(family, buffer, descriptors);
                    document.fonts.add(face);
                    return face.load();
                })
        )).catch(() => { /* fall back to the next font in the stack */ });
        return fontLoads[family];
    }

    const UI_FONT = '"Sunlit Atkinson", "Atkinson Hyperlegible", "Sunlit Lexend", -apple-system, "Segoe UI", system-ui, sans-serif';
    const READ_FONTS = {
        lexend: { family: 'Sunlit Lexend', stack: '"Sunlit Lexend", "Lexend", system-ui, sans-serif', label: 'Lexend' },
        opendyslexic: { family: 'Sunlit OpenDyslexic', stack: '"Sunlit OpenDyslexic", "OpenDyslexic", "Sunlit Lexend", system-ui, sans-serif', label: 'OpenDyslexic' },
        atkinson: { family: 'Sunlit Atkinson', stack: '"Sunlit Atkinson", "Atkinson Hyperlegible", system-ui, sans-serif', label: 'Atkinson' },
        system: { family: null, stack: '-apple-system, "Segoe UI", system-ui, sans-serif', label: 'My computer’s' }
    };
    function readFont(name) {
        const font = READ_FONTS[name] || READ_FONTS.lexend;
        if (font.family) loadFont(font.family);
        return font;
    }

    // ------------------------------------------------------------- icons

    const ICONS = {
        play: '<path d="M8 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 8 5.5z" fill="currentColor" stroke="none"/>',
        pause: '<rect x="6" y="5" width="4.5" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="4.5" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
        stop: '<rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none"/>',
        undo: '<path d="M8 5L4 9l4 4"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
        minus: '<path d="M5 12h14"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3"/>',
        left: '<path d="M15 6l-6 6 6 6"/>',
        type: '<path d="M4 19l5-14h1l5 14M6 14h7M17 19v-6.5a2.5 2.5 0 0 1 5 0V19M17 16.5h5"/>',
        down: '<path d="M6 9l6 6 6-6"/>',
        check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>'
    };
    const icon = (name, cls) => `<svg class="lr-i${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;

    // ------------------------------------------------------- the shadow root

    let ui = null;

    function shadowCss() {
        const p = palette();
        return `
:host { all: initial !important; }
* { box-sizing: border-box; margin: 0; }
[hidden] { display: none !important; }
:focus { outline: none; }
:focus-visible { outline: 3px solid ${p.focus}; outline-offset: 2px; }
button { font: inherit; color: inherit; -webkit-tap-highlight-color: transparent; }
.lr-i { width: 24px; height: 24px; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.lr-i--sm { width: 18px; height: 18px; }

/* ---------- Mini-player: always the dark Sunlit surface (spec 9) ---------- */
.dock {
  position: fixed; left: 50%; bottom: 20px; z-index: 4;
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  translate: -50% 12px; opacity: 0;
  transition: opacity 200ms cubic-bezier(.2,.8,.2,1), translate 200ms cubic-bezier(.2,.8,.2,1);
  font-family: ${UI_FONT}; color: ${p.text}; pointer-events: none;
}
.dock.is-in { translate: -50% 0; opacity: 1; }
.dock.is-placed { bottom: auto; translate: 0 12px; }
.dock.is-placed.is-in { translate: 0 0; }
.dock.is-dragging { transition: none; }
.mini {
  display: flex; align-items: center; gap: 4px; padding: 8px 10px;
  border-radius: 24px; background: ${p.bg}; color: ${p.text};
  border: 1.5px solid ${p.borderStrong}; box-shadow: 0 12px 40px ${p.shadow}, 0 0 0 4px ${p.halo};
  font-size: 15px; line-height: 1.2; letter-spacing: .01em; pointer-events: auto;
}
.dock.on-dark .mini { box-shadow: 0 12px 40px ${p.shadowDeep}; }
.grip { display: grid; place-items: center; width: 28px; height: 60px; color: ${p.text2}; cursor: grab; border: 0; background: none; border-radius: 8px; padding: 0; touch-action: none; }
.grip:active { cursor: grabbing; }
.btn { display: grid; justify-items: center; align-content: center; gap: 2px; min-width: 64px; min-height: 60px; padding: 6px 6px; border: 0; border-radius: 14px; background: transparent; color: ${p.text}; cursor: pointer; font-size: 15px; }
.btn:hover { background: ${p.surface3}; }
.btn:active { scale: .97; }
.btn:disabled { opacity: .45; cursor: default; background: transparent; }
.btn--main { background: ${p.accent}; color: ${p.onAccent}; font-weight: 700; min-width: 76px; }
.btn--main:hover { background: ${p.accentHover}; }
.btn--main:disabled { background: ${p.accent}; }
.btn--main[aria-busy="true"] .lr-i { display: none; }
.btn--main[aria-busy="true"]::before { content: ""; width: 20px; height: 20px; margin: 2px; border-radius: 50%; border: 2.5px solid currentColor; border-right-color: transparent; animation: spin .8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.sep { width: 1px; height: 36px; background: ${p.border}; margin: 0 4px; }
.speed { display: flex; align-items: center; gap: 2px; }
.speed output { min-width: 48px; text-align: center; font-size: 16px; font-weight: 700; color: ${p.accentText}; font-variant-numeric: tabular-nums; }
.icon { display: grid; place-items: center; width: 44px; height: 44px; border: 0; border-radius: 12px; background: transparent; color: ${p.text}; cursor: pointer; padding: 0; }
.icon:hover { background: ${p.surface3}; }
.icon:disabled { opacity: .4; cursor: default; background: transparent; }
.note {
  display: inline-flex; align-items: center; gap: 8px; min-height: 40px; padding: 8px 16px;
  border-radius: 999px; background: ${p.bg}; color: ${p.text}; border: 1.5px solid ${p.borderStrong};
  box-shadow: 0 8px 24px ${p.shadow}; font-size: 15px; pointer-events: auto;
}
.note .lr-i { color: ${p.accentText}; }
button.note { cursor: pointer; }
button.note:hover { background: ${p.surface2}; }
@media (max-width: 520px) {
  .btn span, .grip { display: none; }
  .btn { min-width: 44px; min-height: 44px; }
  .btn--main { min-width: 52px; }
}

/* ---------- Reading ruler: two dim panels, a clear band between ---------- */
.ruler { position: fixed; inset: 0; z-index: 2; pointer-events: none; }
.ruler-top, .ruler-bottom { position: fixed; left: 0; right: 0; background: ${p.rulerDimLight}; }
.ruler.on-dark .ruler-top, .ruler.on-dark .ruler-bottom { background: ${p.rulerDimDark}; }
.ruler-top { top: 0; height: 0; border-bottom: 3px solid ${p.edge}; }
.ruler-bottom { bottom: 0; top: 100vh; border-top: 3px solid ${p.edge}; }
.ruler.is-gliding .ruler-top { transition: height 200ms cubic-bezier(.2,.8,.2,1); }
.ruler.is-gliding .ruler-bottom { transition: top 200ms cubic-bezier(.2,.8,.2,1); }

/* ---------- Click a word: the word bubble ---------- */
.wordpop {
  position: fixed; z-index: 5; display: flex; align-items: center; gap: 12px;
  padding: 8px 18px 8px 8px; border-radius: 16px; background: ${p.bg}; color: ${p.text};
  border: 1.5px solid ${p.borderStrong}; box-shadow: 0 12px 40px ${p.shadow};
  font-size: 22px; font-weight: 500; letter-spacing: .02em; line-height: 1.3; white-space: nowrap; pointer-events: auto;
}
.wordpop::after { content: ""; position: absolute; left: var(--arrow, 28px); top: -8.5px; width: 14px; height: 14px; rotate: 45deg; background: ${p.bg}; border: solid ${p.borderStrong}; border-width: 1.5px 0 0 1.5px; }
.wordpop.is-above::after { top: auto; bottom: -8.5px; border-width: 0 1.5px 1.5px 0; }
.wordpop i { color: ${p.text3}; font-style: normal; padding: 0 2px; }
.hear { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; border: 1.5px solid ${p.accentLine}; background: ${p.accentWash}; color: ${p.accentText}; cursor: pointer; padding: 0; flex: none; }
.hear:hover { background: ${p.accent}; color: ${p.onAccent}; }
.hear .lr-i { width: 20px; height: 20px; }

/* ---------- Clean page (reader view) ---------- */
.reader {
  --paper: ${p.paperCream}; --ink: ${p.ink}; --ink-2: ${p.ink2};
  position: fixed; inset: 0; z-index: 1; display: flex; flex-direction: column;
  background: var(--paper); color: var(--ink); pointer-events: auto;
  font-family: ${UI_FONT}; font-size: 16px; line-height: 1.5;
}
.reader[data-paper="white"] { --paper: ${p.paperWhite}; }
.reader[data-paper="mint"] { --paper: ${p.paperMint}; }
.reader[data-paper="night"] { --paper: ${p.paperNight}; --ink: ${p.nightInk}; --ink-2: ${p.nightInk2}; }
.reader-bar { display: flex; align-items: center; gap: 12px; padding: 8px 16px; border-bottom: 1px solid color-mix(in srgb, var(--ink) 14%, transparent); flex-wrap: wrap; background: var(--paper); }
.reader-bar .end { margin-left: auto; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
.rbtn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 16px; border-radius: 12px; border: 1.5px solid color-mix(in srgb, var(--ink) 45%, transparent); background: transparent; color: var(--ink); font-size: 16px; font-weight: 500; cursor: pointer; white-space: nowrap; }
.rbtn:hover { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.rbtn--primary { background: ${p.accent}; color: ${p.onAccent}; border-color: ${p.accentEdge}; font-weight: 700; }
.rbtn--primary:hover { background: ${p.accentHover}; }
.rbtn--primary .lr-i { width: 20px; height: 20px; }
.ribtn { display: grid; place-items: center; width: 44px; height: 44px; border: 0; border-radius: 12px; background: transparent; color: var(--ink); cursor: pointer; padding: 0; font-weight: 650; }
.ribtn:hover { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.ribtn:disabled { opacity: .4; cursor: default; }
.grp { display: flex; align-items: center; gap: 4px; }
.swatch { width: 36px; height: 36px; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--ink) 40%, transparent); cursor: pointer; padding: 0; margin: 4px; display: grid; place-items: center; }
.swatch .lr-i { width: 18px; height: 18px; visibility: hidden; }
.swatch[aria-checked="true"] { outline: 3px solid var(--ink); outline-offset: 2px; }
.swatch[aria-checked="true"] .lr-i { visibility: visible; }
.swatch[data-paper="night"] { color: ${p.nightInk}; }
.swatch:not([data-paper="night"]) { color: ${p.ink}; }
.letters { position: relative; }
.menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 2; min-width: 240px; padding: 6px; border-radius: 16px; background: var(--paper); color: var(--ink); border: 1.5px solid color-mix(in srgb, var(--ink) 30%, transparent); box-shadow: 0 12px 40px ${p.shadow}; display: grid; gap: 2px; }
.menu button { display: flex; align-items: center; gap: 10px; min-height: 48px; padding: 0 12px; border: 0; border-radius: 10px; background: transparent; cursor: pointer; text-align: left; font-size: 18px; }
.menu button:hover, .menu button:focus-visible { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.menu button .lr-i { visibility: hidden; color: var(--ink); }
.menu button[aria-checked="true"] { font-weight: 650; }
.menu button[aria-checked="true"] .lr-i { visibility: visible; }
.reader-scroll { flex: 1; overflow-y: auto; overscroll-behavior: contain; }
.reader-col { max-width: 34em; margin: 0 auto; padding: 40px 20px 180px; font-family: var(--read-font); font-size: var(--read-size, 22px); line-height: 1.8; letter-spacing: .035em; word-spacing: .14em; overflow-wrap: break-word; }
.reader-col h1 { font-size: 1.7em; line-height: 1.25; margin-bottom: .4em; letter-spacing: .01em; word-spacing: normal; font-weight: 650; }
.reader-col .by { color: var(--ink-2); font-size: .75em; margin-bottom: 1.6em; }
.reader-col .body p, .reader-col .body li, .reader-col .body blockquote, .reader-col .body pre, .reader-col .body figure, .reader-col .body table { margin-bottom: 1.3em; }
.reader-col .body h2, .reader-col .body h3, .reader-col .body h4, .reader-col .body h5, .reader-col .body h6 { font-size: 1.15em; line-height: 1.35; margin: 1.6em 0 .6em; font-weight: 650; }
.reader-col .body ul, .reader-col .body ol { padding-left: 1.4em; margin-bottom: 1.3em; }
.reader-col .body li { margin-bottom: .5em; }
.reader-col .body blockquote { border-left: 4px solid color-mix(in srgb, var(--ink) 25%, transparent); padding-left: 1em; color: var(--ink-2); }
.reader-col .body img { display: block; max-width: 100%; height: auto; border-radius: 8px; margin: 0 auto; }
.reader-col .body figcaption { color: var(--ink-2); font-size: .7em; line-height: 1.5; margin-top: .5em; }
.reader-col .body a { color: inherit; text-decoration: underline; text-decoration-color: color-mix(in srgb, var(--ink) 50%, transparent); text-underline-offset: 3px; }
.reader-col .body pre { white-space: pre-wrap; font-size: .8em; }
.reader-col .body table { border-collapse: collapse; font-size: .8em; }
.reader-col .body td, .reader-col .body th { border: 1px solid color-mix(in srgb, var(--ink) 20%, transparent); padding: .3em .5em; }
.reader-col .body p, .reader-col .body li, .reader-col .body blockquote, .reader-col .body h2, .reader-col .body h3 { cursor: pointer; }
.reader-fail h1 { margin-bottom: .5em; }
.reader-fail p { margin-bottom: 1.4em; }
@media (max-width: 700px) { .reader-col { font-size: calc(var(--read-size, 22px) * .9); } .rbtn span.wide { display: none; } }

@media (prefers-reduced-motion: reduce) {
  .dock, .ruler.is-gliding .ruler-top, .ruler.is-gliding .ruler-bottom { transition: none !important; }
  .btn--main[aria-busy="true"]::before { animation: none; border-right-color: currentColor; opacity: .6; }
}
`;
    }

    function ensureUi() {
        if (ui) {
            if (!ui.host.isConnected) document.documentElement.appendChild(ui.host);
            return ui;
        }
        loadFont('Sunlit Atkinson');
        const host = document.createElement('sunlit-reader');
        host.setAttribute('style', 'all: initial !important; position: fixed !important; inset: 0 auto auto 0 !important; width: 0 !important; height: 0 !important; z-index: 2147483000 !important; display: block !important; pointer-events: none !important;');
        const root = host.attachShadow({ mode: 'closed' });
        const style = document.createElement('style');
        style.textContent = shadowCss();
        const hlStyle = document.createElement('style');
        hlStyle.textContent = highlightCss();
        root.append(style, hlStyle);
        document.documentElement.appendChild(host);
        ui = { host, root, style, hlStyle, dock: null, ruler: null, pop: null };
        return ui;
    }

    function refreshUiStyles() {
        if (!ui) return;
        ui.style.textContent = shadowCss();
        ui.hlStyle.textContent = highlightCss();
    }

    // --------------------------------------------------------- mini-player

    const player = (function () {
        let state = 'hidden';   // hidden | loading | playing | paused | done
        let els = null;
        let place = null;       // { x, y } when moved by hand
        const siteKey = location.host || 'local';

        function build() {
            const u = ensureUi();
            const dock = document.createElement('div');
            dock.className = 'dock';
            dock.hidden = true;
            dock.innerHTML = `
<button class="note" type="button" data-act="place" hidden>${icon('down', 'lr-i--sm')}<span>Back to the place</span></button>
<p class="note" data-role="status" role="status" hidden></p>
<div class="mini" role="toolbar" aria-label="Sunlit" aria-orientation="horizontal">
  <button class="grip" type="button" tabindex="-1" aria-label="Move the player" title="Drag to move">${icon('grip', 'lr-i--sm')}</button>
  <button class="btn" type="button" data-act="back" aria-label="Back one sentence" title="Back one sentence">${icon('undo')}<span>Back</span></button>
  <button class="btn btn--main" type="button" data-act="play">${icon('pause')}<span>Pause</span></button>
  <button class="btn" type="button" data-act="stop">${icon('stop')}<span>Stop</span></button>
  <span class="sep" aria-hidden="true"></span>
  <div class="speed" role="group" aria-label="Speed">
    <button class="icon" type="button" data-act="slower" aria-label="Slower" title="Slower">${icon('minus')}</button>
    <output aria-live="polite" aria-label="Speed">1×</output>
    <button class="icon" type="button" data-act="faster" aria-label="Faster" title="Faster">${icon('plus')}</button>
  </div>
</div>`;
            u.root.appendChild(dock);
            u.dock = dock;
            els = {
                dock,
                mini: dock.querySelector('.mini'),
                grip: dock.querySelector('.grip'),
                back: dock.querySelector('[data-act="back"]'),
                play: dock.querySelector('[data-act="play"]'),
                stop: dock.querySelector('[data-act="stop"]'),
                slower: dock.querySelector('[data-act="slower"]'),
                faster: dock.querySelector('[data-act="faster"]'),
                output: dock.querySelector('output'),
                status: dock.querySelector('[data-role="status"]'),
                place: dock.querySelector('[data-act="place"]')
            };
            els.tools = [els.back, els.play, els.stop, els.slower, els.faster];
            els.tools.forEach(button => button.setAttribute('tabindex', button === els.play ? '0' : '-1'));

            els.back.addEventListener('click', onBack);
            els.play.addEventListener('click', onPlayPause);
            els.stop.addEventListener('click', onStop);
            els.slower.addEventListener('click', () => nudgeSpeed(-0.1));
            els.faster.addEventListener('click', () => nudgeSpeed(0.1));
            els.place.addEventListener('click', backToPlace);
            els.mini.addEventListener('keydown', onToolbarKey);
            els.mini.addEventListener('focusin', event => {
                if (els.tools.includes(event.target)) els.tools.forEach(b => b.setAttribute('tabindex', b === event.target ? '0' : '-1'));
            });
            els.grip.addEventListener('pointerdown', startDrag);
            els.mini.addEventListener('pointerdown', event => { if (event.target === els.mini || event.target.classList.contains('sep')) startDrag(event); });

            try {
                chrome.storage.local.get('lanternMiniPlaces', stored => {
                    void chrome.runtime.lastError;
                    const saved = stored && stored.lanternMiniPlaces && stored.lanternMiniPlaces[siteKey];
                    if (saved && typeof saved.x === 'number') { place = saved; applyPlace(); }
                });
            } catch (error) { /* ignore */ }
            window.addEventListener('resize', () => { if (place) applyPlace(); });
            return els;
        }

        function applyPlace() {
            if (!els || !place) return;
            const rect = els.mini.getBoundingClientRect();
            const width = rect.width || 420;
            const height = rect.height || 76;
            const x = Math.min(Math.max(8, place.x), Math.max(8, window.innerWidth - width - 8));
            const y = Math.min(Math.max(8, place.y), Math.max(8, window.innerHeight - height - 8));
            els.dock.classList.add('is-placed');
            els.dock.style.left = x + 'px';
            els.dock.style.top = y + 'px';
            els.dock.style.flexDirection = y < 120 ? 'column-reverse' : 'column';
        }

        function startDrag(event) {
            if (event.button !== 0) return;
            event.preventDefault();
            const rect = els.dock.getBoundingClientRect();
            const miniRect = els.mini.getBoundingClientRect();
            const dx = event.clientX - miniRect.left;
            const dy = event.clientY - miniRect.top;
            const offsetY = miniRect.top - rect.top;
            const target = event.currentTarget;
            target.setPointerCapture(event.pointerId);
            els.dock.classList.add('is-dragging');
            const move = e => {
                place = { x: e.clientX - dx, y: e.clientY - dy - offsetY };
                applyPlace();
            };
            const up = () => {
                target.removeEventListener('pointermove', move);
                target.removeEventListener('pointerup', up);
                target.removeEventListener('pointercancel', up);
                els.dock.classList.remove('is-dragging');
                if (!place) return;
                try {
                    chrome.storage.local.get('lanternMiniPlaces', stored => {
                        void chrome.runtime.lastError;
                        const places = (stored && stored.lanternMiniPlaces) || {};
                        places[siteKey] = place;
                        chrome.storage.local.set({ lanternMiniPlaces: places });
                    });
                } catch (error) { /* ignore */ }
            };
            target.addEventListener('pointermove', move);
            target.addEventListener('pointerup', up);
            target.addEventListener('pointercancel', up);
        }

        function onToolbarKey(event) {
            const tools = els.tools.filter(b => !b.disabled);
            const index = tools.indexOf(event.target);
            if (index < 0) return;
            let next = null;
            if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = tools[(index + 1) % tools.length];
            else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = tools[(index - 1 + tools.length) % tools.length];
            else if (event.key === 'Home') next = tools[0];
            else if (event.key === 'End') next = tools[tools.length - 1];
            if (next) {
                event.preventDefault();
                next.focus();
            }
        }

        function send(message) {
            try {
                return chrome.runtime.sendMessage(message).catch(() => null);
            } catch (error) {
                return Promise.resolve(null);
            }
        }

        function onPlayPause() {
            if (!read) return;
            if (state === 'paused') {
                show('playing');
                send({ action: 'resumeReading' });
            } else if (state === 'playing' || state === 'loading') {
                show('paused');
                send({ action: 'pauseReading' });
            }
        }

        function onStop() {
            hide();
            send({ action: 'stopReading' });
        }

        function onBack() {
            if (!read) return;
            const before = state;
            const readId = read.readId;
            const spot = currentSpot();
            show('loading');
            Promise.resolve(send({ action: 'readBack', offset: spot ? spot.sentenceStart : undefined })).then(response => {
                if (response && response.ok) return;
                // Back did not start a new read: don't stay on "Wait".
                if (!read) { hide(); return; }
                if (read.readId === readId && state === 'loading') {
                    show(before === 'paused' ? 'paused' : (read.clip ? 'playing' : 'loading'));
                    note('Sunlit couldn\u2019t go back. Please try again.');
                }
            });
        }

        function nudgeSpeed(step) {
            const next = clampSpeed((Number(settings.speed) || 1) + step);
            settings.speed = next;
            renderSpeed();
            onSpeedChanged(next);
            try { chrome.storage.sync.set({ speed: next }); } catch (error) { /* ignore */ }
        }

        function renderSpeed() {
            if (!els) return;
            const speed = clampSpeed(settings.speed);
            els.output.textContent = (Number.isInteger(speed) ? String(speed) : speed.toFixed(1)) + '×';
            els.slower.disabled = speed <= 0.5;
            els.faster.disabled = speed >= 2;
        }

        function setMain(iconName, label, busy) {
            els.play.innerHTML = `${icon(iconName)}<span>${label}</span>`;
            if (busy) els.play.setAttribute('aria-busy', 'true');
            else els.play.removeAttribute('aria-busy');
        }

        function show(next) {
            if (!els) build();
            clearTimeout(hideTimer);
            if (state === 'done') noteUntil = 0;   // an old message does not carry over to a new read
            state = next;
            els.status.hidden = Date.now() >= noteUntil;
            els.dock.classList.toggle('on-dark', !!(read && read.dark));
            if (next === 'loading') setMain('pause', 'Wait', true);
            else if (next === 'paused') setMain('play', 'Play', false);
            else setMain('pause', 'Pause', false);
            els.play.disabled = false;
            els.back.disabled = !(read && read.chunks && read.chunks.length);
            els.stop.disabled = false;
            renderSpeed();
            renderPlace();
            if (els.dock.hidden) {
                els.dock.hidden = false;
                if (place) applyPlace();
                requestAnimationFrame(() => requestAnimationFrame(() => { if (state !== 'hidden') els.dock.classList.add('is-in'); }));
            } else {
                els.dock.classList.add('is-in');   // also cancels a hide that was on its way out
            }
        }

        function setDone() {
            if (!els || els.dock.hidden) return;
            state = 'done';
            setMain('play', 'Play', false);
            els.play.disabled = true;
            els.back.disabled = true;
            els.place.hidden = true;
            els.status.textContent = 'All done.';
            els.status.hidden = false;
        }

        // A short note above the player while it goes on reading.
        let noteUntil = 0;
        let noteTimer = 0;
        function note(text, ms = 6000) {
            if (!els) build();
            els.status.textContent = text;
            els.status.hidden = false;
            noteUntil = Date.now() + ms;
            clearTimeout(noteTimer);
            noteTimer = setTimeout(() => { if (els && state !== 'done') els.status.hidden = true; }, ms);
        }

        // Only a message (a read failed, or there was nothing to read): the
        // player shows it for a few seconds, then goes away.
        function showMessage(text, ms = 7000) {
            show('loading');
            state = 'done';
            setMain('play', 'Play', false);
            els.play.disabled = true;
            els.back.disabled = true;
            els.place.hidden = true;
            els.status.textContent = text;
            els.status.hidden = false;
            noteUntil = Date.now() + ms;
            clearTimeout(hideTimer);
            hideTimer = setTimeout(() => { if (state === 'done') hide(); }, ms);
        }

        function hide() {
            state = 'hidden';
            if (!els || els.dock.hidden) return;
            const dock = els.dock;
            dock.classList.remove('is-in');
            setTimeout(() => { if (state === 'hidden') dock.hidden = true; }, reducedMotion() ? 0 : 200);
        }

        function renderPlace() {
            if (!els) return;
            els.place.hidden = !(userScrolled && read && read.clip && read.model && state !== 'done');
        }

        return { show, hide, setDone, note, showMessage, renderSpeed, renderPlace, get state() { return state; } };
    })();

    // ------------------------------------------------------------- ruler

    let rulerHiddenByEsc = false;
    let pointer = null;        // { x, y } last pointer position
    let rulerFrame = 0;

    function rulerVisible() {
        return TOP && settings.readingRuler && !rulerHiddenByEsc;
    }

    function ensureRuler() {
        const u = ensureUi();
        if (!u.ruler) {
            const ruler = document.createElement('div');
            ruler.className = 'ruler';
            ruler.hidden = true;
            ruler.innerHTML = '<div class="ruler-top"></div><div class="ruler-bottom"></div>';
            // Keep the ruler under the mini-player and the word bubble.
            u.root.insertBefore(ruler, u.dock || null);
            u.ruler = ruler;
        }
        return u.ruler;
    }

    // The line box around the pointer: the text line under it, else a band
    // as tall as the element's line height.
    function lineAtPoint(x, y) {
        const hit = caretAt(x, y);
        if (hit && hit.node.nodeType === 3 && hit.node.data.length) {
            const range = document.createRange();
            const offset = Math.min(hit.offset, hit.node.data.length - 1);
            range.setStart(hit.node, offset);
            range.setEnd(hit.node, offset + 1);
            const rect = Array.from(range.getClientRects()).find(r => y >= r.top - 4 && y <= r.bottom + 4);
            if (rect) return { top: rect.top, bottom: rect.bottom, node: hit.node };
        }
        const el = deepElementFromPoint(x, y);
        let lineHeight = 24;
        if (el) {
            const style = getComputedStyle(el);
            lineHeight = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 16) * 1.4;
        }
        return { top: y - lineHeight / 2, bottom: y + lineHeight / 2, node: el };
    }

    function deepElementFromPoint(x, y) {
        let el = document.elementFromPoint(x, y);
        if (el === (ui && ui.host) && cleanView) el = ui.root.elementFromPoint(x, y);
        return el;
    }

    function updateRuler() {
        if (!TOP) return;
        if (!rulerVisible()) {
            if (ui && ui.ruler) ui.ruler.hidden = true;
            return;
        }
        let band = null;
        let gliding = false;
        if (read && read.clip && !read.paused && read.model) {
            const spot = currentSpot();
            const range = spot && (spot.word ? rangeOf(read.model, spot.word[0], spot.word[1]) : rangeOf(read.model, spot.sentence[0], spot.sentence[1]));
            const rect = range && range.getClientRects()[0];
            if (rect) {
                band = { top: rect.top, bottom: rect.bottom, node: range.startContainer };
                gliding = !reducedMotion();
            }
        }
        if (!band && pointer) band = lineAtPoint(pointer.x, pointer.y);
        const ruler = ensureRuler();
        if (!band) { ruler.hidden = true; return; }
        const pad = (band.bottom - band.top) * 0.4;
        const top = Math.max(0, band.top - pad);
        const bottom = Math.min(window.innerHeight, band.bottom + pad);
        ruler.classList.toggle('is-gliding', gliding);
        ruler.classList.toggle('on-dark', band.node ? isDarkAt(band.node) : false);
        ruler.firstChild.style.height = top + 'px';
        ruler.lastChild.style.top = bottom + 'px';
        ruler.hidden = false;
    }

    function scheduleRuler() {
        if (rulerFrame || !rulerVisible()) return;
        rulerFrame = requestAnimationFrame(() => {
            rulerFrame = 0;
            updateRuler();
        });
    }

    // ------------------------------------------------------ click a word

    function caretAt(x, y) {
        try {
            if (document.caretPositionFromPoint) {
                const options = ui && cleanView ? { shadowRoots: [ui.root] } : undefined;
                const position = document.caretPositionFromPoint(x, y, options);
                if (position && position.offsetNode) return { node: position.offsetNode, offset: position.offset };
            } else if (document.caretRangeFromPoint) {
                const range = document.caretRangeFromPoint(x, y);
                if (range) return { node: range.startContainer, offset: range.startOffset };
            }
        } catch (error) {
            // ignore
        }
        return null;
    }

    let segmenter = null;
    function wordSegments(text) {
        if (!segmenter && typeof Intl !== 'undefined' && Intl.Segmenter) {
            segmenter = new Intl.Segmenter(document.documentElement.lang || undefined, { granularity: 'word' });
        }
        if (segmenter) return Array.from(segmenter.segment(text));
        const out = [];
        const re = /[\p{L}\p{N}]+|[^\p{L}\p{N}]+/gu;
        let match;
        while ((match = re.exec(text)) !== null) out.push({ segment: match[0], index: match.index, isWordLike: /[\p{L}\p{N}]/u.test(match[0]) });
        return out;
    }

    function wordAtPoint(x, y) {
        const hit = caretAt(x, y);
        if (!hit || hit.node.nodeType !== 3) return null;
        const node = hit.node;
        const parent = node.parentElement;
        if (!parent) return null;
        // Our own controls are not words to read; the clean page is.
        if (ui && node.getRootNode() === ui.root && !(cleanView && cleanView.article && cleanView.article.contains(node))) return null;
        if (parent.isContentEditable || parent.closest('input, textarea, select')) return null;
        const segments = wordSegments(node.data);
        let at = segments.findIndex(s => hit.offset >= s.index && hit.offset < s.index + s.segment.length);
        if (at < 0 && hit.offset === node.data.length) at = segments.length - 1;
        if (at >= 0 && !segments[at].isWordLike && at > 0 && segments[at - 1].isWordLike && hit.offset === segments[at].index) at -= 1;
        if (at < 0 || !segments[at].isWordLike) return null;
        // Join "leather-bound" and "don’t".
        let first = at;
        let last = at;
        const joiner = s => /^[-‐‑'’]$/.test(s.segment);
        while (first >= 2 && joiner(segments[first - 1]) && segments[first - 2].isWordLike) first -= 2;
        while (last + 2 < segments.length && joiner(segments[last + 1]) && segments[last + 2].isWordLike) last += 2;
        const start = segments[first].index;
        const end = segments[last].index + segments[last].segment.length;
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, end);
        const inside = Array.from(range.getClientRects()).some(r => x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3);
        if (!inside) return null;
        return { text: node.data.slice(start, end), range };
    }

    // A simple English-style syllable split for the bubble ("leath·er·bound").
    const DIGRAPHS = ['th', 'sh', 'ch', 'ph', 'wh', 'gh'];
    const BLENDS = ['bl', 'br', 'cl', 'cr', 'dr', 'fl', 'fr', 'gl', 'gr', 'pl', 'pr', 'sc', 'sk', 'sl', 'sm', 'sn', 'sp', 'st', 'sw', 'tr', 'tw', 'qu'];
    function splitPart(part) {
        const lower = part.toLowerCase();
        if (lower.length < 4 || !/^[a-z]+$/.test(lower)) return [part];
        const groups = [];
        const re = /[aeiou]+|y(?![aeiou])/g;
        let match;
        while ((match = re.exec(lower)) !== null) {
            if (match.index === 0 && match[0] === 'y') continue;
            groups.push({ start: match.index, end: match.index + match[0].length });
        }
        // Silent final e ("bake"), but keep "-le" ("ta·ble").
        const lastGroup = groups[groups.length - 1];
        if (groups.length > 1 && lastGroup.start === lower.length - 1 && lower.endsWith('e') && !/[^aeiou]le$/.test(lower)) groups.pop();
        if (groups.length > 1 && lower.endsWith('es') && lastGroup.start === lower.length - 2 && !/(s|x|z|ch|sh|ge|ce)es$/.test(lower)) groups.pop();
        if (groups.length > 1 && lower.endsWith('ed') && lastGroup.start === lower.length - 2 && !/[td]ed$/.test(lower)) groups.pop();
        if (groups.length < 2) return [part];
        const cuts = [];
        for (let i = 0; i < groups.length - 1; i++) {
            const from = groups[i].end;
            const to = groups[i + 1].start;
            const cluster = lower.slice(from, to);
            let cut;
            if (cluster.length === 0) continue;
            if (cluster.length === 1) cut = cluster === 'x' ? to : from;
            else if (cluster.length === 2) {
                if (cluster === 'ck' || cluster === 'ng') cut = to;
                else if (DIGRAPHS.includes(cluster)) cut = from + (i === 0 && groups[0].end - groups[0].start === 2 ? 2 : 0);
                else if (BLENDS.includes(cluster) && cluster !== 'st' && cluster !== 'sp' && cluster !== 'sk') cut = from;
                else cut = from + 1;
            } else {
                const tail = cluster.slice(-2);
                cut = BLENDS.includes(tail) || DIGRAPHS.includes(tail) ? to - 2 : from + 1;
                if (DIGRAPHS.includes(cluster.slice(0, 2))) cut = Math.max(cut, from + 2);
            }
            if (cut > 0 && cut < lower.length) cuts.push(cut);
        }
        const out = [];
        let prev = 0;
        for (const cut of cuts) {
            if (cut > prev) { out.push(part.slice(prev, cut)); prev = cut; }
        }
        out.push(part.slice(prev));
        return out.filter(Boolean);
    }

    function syllableParts(word) {
        return word.split(/[-‐‑]/).filter(Boolean).flatMap(splitPart);
    }

    const escapeHtml = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    let popTimer = 0;
    function closeWordPop() {
        clearTimeout(popTimer);
        if (ui && ui.pop) ui.pop.hidden = true;
    }

    function sayWord(text) {
        try {
            chrome.runtime.sendMessage({ action: 'readAloudText', text, kind: 'word', pageUrl: location.href }).catch(() => {});
        } catch (error) { /* extension reloaded */ }
    }

    function showWordPop(word) {
        const u = ensureUi();
        if (!u.pop) {
            const pop = document.createElement('div');
            pop.className = 'wordpop';
            pop.setAttribute('role', 'dialog');
            pop.hidden = true;
            u.root.appendChild(pop);
            u.pop = pop;
            pop.addEventListener('pointerenter', () => clearTimeout(popTimer));
            pop.addEventListener('pointerleave', () => { popTimer = setTimeout(closeWordPop, 3000); });
        }
        const pop = u.pop;
        const font = readFont(settings.readingFont);
        const parts = syllableParts(word.text);
        pop.style.fontFamily = font.stack;
        pop.setAttribute('aria-label', word.text);
        pop.innerHTML = `<button class="hear" type="button" aria-label="Hear it again" title="Hear it again">${icon('play')}</button><span>${parts.map(escapeHtml).join('<i aria-hidden="true">·</i>')}</span>`;
        pop.querySelector('.hear').addEventListener('click', () => sayWord(word.text));
        pop.hidden = false;
        const rect = word.range.getBoundingClientRect();
        const box = pop.getBoundingClientRect();
        const below = rect.bottom + 14 + box.height < window.innerHeight - 8;
        const left = Math.min(Math.max(8, rect.left - 8), window.innerWidth - box.width - 8);
        pop.style.left = left + 'px';
        pop.style.top = (below ? rect.bottom + 14 : rect.top - 14 - box.height) + 'px';
        pop.style.setProperty('--arrow', Math.max(14, Math.min(box.width - 28, rect.left + Math.min(rect.width / 2, 20) - left - 7)) + 'px');
        pop.classList.toggle('is-above', !below);
        clearTimeout(popTimer);
        popTimer = setTimeout(closeWordPop, 6000);
    }

    let hoverOn = false;
    function setHover(word) {
        if (word) {
            ensurePageHighlightStyles();
            setHighlight(HL.hover, word.range);
            hoverOn = true;
        } else if (hoverOn) {
            setHighlight(HL.hover, null);
            hoverOn = false;
        }
    }

    // Pages can fake mouse and key events; only real ones from the user count,
    // so a page can never make Sunlit speak.
    function onPointerMove(event) {
        if (!event.isTrusted) return;
        pointer = { x: event.clientX, y: event.clientY };
        if (settings.clickToHear && event.altKey) setHover(wordAtPoint(event.clientX, event.clientY));
        else setHover(null);
        if (rulerVisible() && !(read && read.clip && !read.paused)) scheduleRuler();
    }

    function onClickCapture(event) {
        if (!event.isTrusted) return;
        if (!settings.clickToHear || !event.altKey || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const word = wordAtPoint(event.clientX, event.clientY);
        if (!word) return;
        // Alt + click is ours (on a Mac, Option + click would download a link).
        event.preventDefault();
        event.stopImmediatePropagation();
        setHover(null);
        showWordPop(word);
        sayWord(word.text);
    }

    function onMouseDownCapture(event) {
        if (!event.isTrusted) return;
        if (!settings.clickToHear || !event.altKey || event.button !== 0) return;
        if (wordAtPoint(event.clientX, event.clientY)) event.preventDefault();   // no text selection
    }

    function onKeyDown(event) {
        if (!event.isTrusted) return;
        if (event.key === 'Alt' && settings.clickToHear && pointer) {
            setHover(wordAtPoint(pointer.x, pointer.y));
            return;
        }
        if (event.key !== 'Escape') {
            noteManualScroll(event);
            return;
        }
        if (ui && ui.pop && !ui.pop.hidden) { closeWordPop(); return; }
        if (cleanView && cleanView.menuOpen) { cleanView.closeMenu(true); return; }
        if (cleanView) { closeCleanPage(); return; }
        if (rulerVisible()) {
            rulerHiddenByEsc = true;
            updateRuler();
        }
    }

    function onKeyUp(event) {
        if (!event.isTrusted) return;
        if (event.key === 'Alt') setHover(null);
    }

    function onDocumentPointerDown(event) {
        if (ui && ui.pop && !ui.pop.hidden && !event.composedPath().includes(ui.pop)) closeWordPop();
    }

    // ---------------------------------------------------------- clean page

    let cleanView = null;   // { el, article, model, paper, size, font, previousFocus, ... }
    const PAPERS = [['cream', 'Cream', PALETTE.paperCream], ['white', 'White', PALETTE.paperWhite], ['mint', 'Mint', PALETTE.paperMint], ['night', 'Night', PALETTE.paperNight]];
    const SIZE_BY_SETTING = { sm: 18, md: 22, lg: 26, xl: 30 };

    const ALLOWED_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'CODE', 'EM', 'STRONG', 'B', 'I', 'U', 'S', 'SUB', 'SUP', 'SMALL', 'MARK', 'A', 'IMG', 'FIGURE', 'FIGCAPTION', 'PICTURE', 'BR', 'HR', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'CAPTION', 'DL', 'DT', 'DD', 'SPAN', 'DIV', 'SECTION', 'ARTICLE', 'ABBR', 'TIME', 'Q', 'CITE']);
    const DROP_TAGS = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'LINK', 'META', 'NOSCRIPT', 'SVG', 'MATH', 'VIDEO', 'AUDIO', 'CANVAS', 'TEMPLATE', 'SOURCE']);

    // Readability's HTML, reduced to plain article markup (no scripts, no
    // styles, no handlers); links keep only http(s)/mailto targets.
    function sanitizeArticle(html) {
        const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
        const out = document.createDocumentFragment();
        const copy = (node, into) => {
            for (const child of Array.from(node.childNodes)) {
                if (child.nodeType === 3) { into.appendChild(document.createTextNode(child.data)); continue; }
                if (child.nodeType !== 1) continue;
                const tag = child.tagName.toUpperCase();
                if (DROP_TAGS.has(tag)) continue;
                if (!ALLOWED_TAGS.has(tag)) { copy(child, into); continue; }
                const el = document.createElement(tag.toLowerCase());
                if (tag === 'A') {
                    const href = child.getAttribute('href') || '';
                    if (/^(https?:|mailto:)/i.test(href)) {
                        el.setAttribute('href', href);
                        el.setAttribute('target', '_blank');
                        el.setAttribute('rel', 'noopener noreferrer');
                    }
                } else if (tag === 'IMG') {
                    const src = child.getAttribute('src') || '';
                    if (!/^(https?:|data:image\/)/i.test(src)) continue;
                    el.setAttribute('src', src);
                    el.setAttribute('alt', child.getAttribute('alt') || '');
                    el.setAttribute('loading', 'lazy');
                    el.setAttribute('decoding', 'async');
                    el.setAttribute('referrerpolicy', 'no-referrer');
                } else if (tag === 'TD' || tag === 'TH') {
                    for (const name of ['colspan', 'rowspan']) if (child.hasAttribute(name)) el.setAttribute(name, child.getAttribute(name));
                } else if (tag === 'PICTURE') {
                    copy(child, into);   // keep only its <img>
                    continue;
                }
                copy(child, el);
                into.appendChild(el);
            }
        };
        copy(doc.body, out);
        return out;
    }

    function readerPrefs() {
        return new Promise(resolve => {
            try {
                chrome.storage.local.get('lanternCleanPage', stored => {
                    void chrome.runtime.lastError;
                    resolve((stored && stored.lanternCleanPage) || {});
                });
            } catch (error) {
                resolve({});
            }
        });
    }

    function saveReaderPrefs() {
        if (!cleanView) return;
        try { chrome.storage.local.set({ lanternCleanPage: { paper: cleanView.paper, size: cleanView.size } }); } catch (error) { /* ignore */ }
    }

    async function openCleanPage() {
        if (!TOP) return { ok: false };
        if (cleanView) { cleanView.el.querySelector('[data-r="close"]').focus(); return { ok: true, found: !!cleanView.model }; }
        let article = null;
        try {
            if (typeof Readability === 'function') {
                const clone = document.cloneNode(true);
                clone.querySelectorAll('sunlit-reader').forEach(el => el.remove());
                article = new Readability(clone, { charThreshold: 250, keepClasses: false }).parse();
            }
        } catch (error) {
            console.warn('[Sunlit] Could not tidy this page:', error);
            article = null;
        }
        const found = !!(article && article.content && (article.textContent || '').trim().length >= 140);
        const prefs = await readerPrefs();
        const u = ensureUi();
        const el = document.createElement('div');
        el.className = 'reader';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-label', 'Clean page');
        el.innerHTML = `
<div class="reader-bar" role="toolbar" aria-label="Clean page">
  <button class="rbtn" type="button" data-r="close">${icon('left', 'lr-i--sm')}<span>Back to the website</span></button>
  <div class="end">
    <button class="rbtn rbtn--primary" type="button" data-r="read"${found ? '' : ' hidden'}>${icon('play')}<span>Read this</span></button>
    <div class="grp" role="group" aria-label="Text size">
      <button class="ribtn" type="button" data-r="smaller" aria-label="Smaller text" title="Smaller text"><span style="font-size:15px">A</span></button>
      <button class="ribtn" type="button" data-r="bigger" aria-label="Bigger text" title="Bigger text"><span style="font-size:24px">A</span></button>
    </div>
    <div class="grp" role="radiogroup" aria-label="Paper color">
      ${PAPERS.map(([value, label, color]) => `<button class="swatch" type="button" role="radio" aria-checked="false" aria-label="${label}" title="${label}" data-paper="${value}" style="background:${color}">${icon('check')}</button>`).join('')}
    </div>
    <div class="letters">
      <button class="rbtn" type="button" data-r="letters" aria-haspopup="true" aria-expanded="false">${icon('type', 'lr-i--sm')}<span>Letters</span></button>
      <div class="menu" role="menu" aria-label="Letters" hidden>
        ${Object.entries(READ_FONTS).map(([value, font]) => `<button type="button" role="menuitemradio" aria-checked="false" data-font="${value}" style="font-family:${font.stack.replace(/"/g, '&quot;')}">${icon('check', 'lr-i--sm')}${font.label}</button>`).join('')}
      </div>
    </div>
  </div>
</div>
<div class="reader-scroll"><article class="reader-col" lang="${escapeHtml(document.documentElement.lang || '')}"></article></div>`;
        const col = el.querySelector('.reader-col');
        if (found) {
            const words = (article.textContent || '').trim().split(/\s+/).length;
            const minutes = Math.max(1, Math.round(words / 200));
            const site = article.siteName || location.hostname.replace(/^www\./, '');
            const h1 = document.createElement('h1');
            h1.textContent = (article.title || document.title || '').trim();
            const by = document.createElement('div');
            by.className = 'by';
            by.setAttribute('data-sunlit-skip', '');   // not read aloud
            const time = `about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
            by.textContent = site ? `${site} · ${time}` : time.charAt(0).toUpperCase() + time.slice(1);
            const body = document.createElement('div');
            body.className = 'body';
            body.appendChild(sanitizeArticle(article.content));
            // Readability often keeps the headline as the first heading, while
            // the page title is a shorter (or longer) copy: show it once.
            const firstHeading = body.querySelector('h1, h2');
            const norm = text => text.toLowerCase().replace(/\s+/g, ' ').trim();
            if (firstHeading && h1.textContent && !firstHeading.closest('p, li')) {
                const a = norm(firstHeading.textContent);
                const b = norm(h1.textContent);
                const before = body.textContent.slice(0, body.textContent.indexOf(firstHeading.textContent)).trim();
                if (a && !before && (a.includes(b) || b.includes(a))) {
                    if (a.length > b.length) h1.textContent = firstHeading.textContent.trim();
                    firstHeading.remove();
                }
            }
            if (h1.textContent) col.append(h1);
            col.append(by, body);
        } else {
            col.classList.add('reader-fail');
            col.innerHTML = `<h1>We could not tidy this page.</h1><p>You can still press Play.</p><button class="rbtn" type="button" data-r="close">${icon('left', 'lr-i--sm')}<span>Back to the website</span></button>`;
        }

        u.root.insertBefore(el, u.root.querySelector('.ruler, .dock, .wordpop'));
        cleanView = {
            el,
            article: found ? col : null,
            model: null,
            paper: PAPERS.some(p => p[0] === prefs.paper) ? prefs.paper : 'cream',
            size: Number(prefs.size) || SIZE_BY_SETTING[settings.textSize] || 22,
            previousFocus: document.activeElement,
            previousOverflow: document.documentElement.style.getPropertyValue('overflow'),
            previousOverflowPriority: document.documentElement.style.getPropertyPriority('overflow'),
            menuOpen: false,
            closeMenu: null
        };
        document.documentElement.style.setProperty('overflow', 'hidden', 'important');
        applyReaderLook();
        wireCleanPage(el);
        if (found) {
            cleanView.model = buildModel(cleanView.article, null);
            remember(cleanView.model);
        }
        el.querySelector('[data-r="close"]').focus();
        return { ok: true, found };
    }

    function applyReaderLook() {
        if (!cleanView) return;
        const el = cleanView.el;
        el.setAttribute('data-paper', cleanView.paper);
        el.style.setProperty('--read-size', cleanView.size + 'px');
        el.style.setProperty('--read-font', readFont(settings.readingFont).stack);
        el.querySelectorAll('.swatch').forEach(s => {
            const on = s.dataset.paper === cleanView.paper;
            s.setAttribute('aria-checked', on ? 'true' : 'false');
            s.tabIndex = on ? 0 : -1;
        });
        el.querySelectorAll('[data-font]').forEach(b => b.setAttribute('aria-checked', b.dataset.font === (settings.readingFont || 'lexend') ? 'true' : 'false'));
        el.querySelector('[data-r="smaller"]').disabled = cleanView.size <= 16;
        el.querySelector('[data-r="bigger"]').disabled = cleanView.size >= 32;
        if (read && read.model && cleanView.model === read.model) {
            read.dark = cleanView.paper === 'night';
            lastRendered = '';
            renderRead(true);
        }
    }

    function wireCleanPage(el) {
        const menu = el.querySelector('.menu');
        const lettersButton = el.querySelector('[data-r="letters"]');
        const openMenu = () => {
            menu.hidden = false;
            lettersButton.setAttribute('aria-expanded', 'true');
            cleanView.menuOpen = true;
            (menu.querySelector('[aria-checked="true"]') || menu.querySelector('button')).focus();
        };
        cleanView.closeMenu = focusButton => {
            menu.hidden = true;
            lettersButton.setAttribute('aria-expanded', 'false');
            cleanView.menuOpen = false;
            if (focusButton) lettersButton.focus();
        };

        el.addEventListener('click', event => {
            const target = event.target.closest('button');
            if (cleanView.menuOpen && !event.target.closest('.letters')) cleanView.closeMenu(false);
            if (target) {
                const action = target.dataset.r;
                if (action === 'close') closeCleanPage();
                else if (action === 'read') readCleanFrom(0);
                else if (action === 'smaller' || action === 'bigger') {
                    cleanView.size = Math.min(32, Math.max(16, cleanView.size + (action === 'bigger' ? 2 : -2)));
                    applyReaderLook();
                    saveReaderPrefs();
                } else if (action === 'letters') {
                    if (cleanView.menuOpen) cleanView.closeMenu(false); else openMenu();
                } else if (target.dataset.paper) {
                    cleanView.paper = target.dataset.paper;
                    applyReaderLook();
                    saveReaderPrefs();
                } else if (target.dataset.font) {
                    settings.readingFont = target.dataset.font;
                    applyReaderLook();
                    cleanView.closeMenu(true);
                    try { chrome.storage.sync.set({ readingFont: target.dataset.font }); } catch (error) { /* ignore */ }
                }
                return;
            }
            // Click any paragraph to start reading from there.
            if (event.altKey || !cleanView.article || !cleanView.model) return;
            if (event.target.closest('a, img')) return;
            const selection = window.getSelection();
            if (selection && !selection.isCollapsed) return;
            const block = event.target.closest('p, li, blockquote, h1, h2, h3, h4, h5, h6, figcaption, dd, td');
            if (!block || !cleanView.article.contains(block)) return;
            const offset = modelOffsetOf(cleanView.model, block);
            if (offset !== null) readCleanFrom(offset);
        });

        el.querySelector('[role="radiogroup"]').addEventListener('keydown', event => {
            const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
            if (!(event.key in keys)) return;
            event.preventDefault();
            const index = PAPERS.findIndex(p => p[0] === cleanView.paper);
            cleanView.paper = PAPERS[(index + keys[event.key] + PAPERS.length) % PAPERS.length][0];
            applyReaderLook();
            saveReaderPrefs();
            el.querySelector(`.swatch[data-paper="${cleanView.paper}"]`).focus();
        });

        menu.addEventListener('keydown', event => {
            const items = Array.from(menu.querySelectorAll('button'));
            const index = items.indexOf(event.target);
            if (event.key === 'ArrowDown') { event.preventDefault(); items[(index + 1) % items.length].focus(); }
            else if (event.key === 'ArrowUp') { event.preventDefault(); items[(index - 1 + items.length) % items.length].focus(); }
            else if (event.key === 'Tab') cleanView.closeMenu(false);
        });

        // Keep Tab inside the clean page (and the mini-player, which sits on top).
        el.addEventListener('keydown', event => {
            if (event.key !== 'Tab') return;
            const focusables = Array.from(el.querySelectorAll('button:not([disabled]):not([hidden]), a[href]'))
                .filter(node => node.offsetParent !== null && node.tabIndex >= 0);
            if (!focusables.length) return;
            const active = ui.root.activeElement;
            if (event.shiftKey && active === focusables[0]) { event.preventDefault(); focusables[focusables.length - 1].focus(); }
            else if (!event.shiftKey && active === focusables[focusables.length - 1]) { event.preventDefault(); focusables[0].focus(); }
        });
    }

    function modelOffsetOf(model, block) {
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (model.firstIndex.has(node)) return model.firstIndex.get(node);
        }
        return null;
    }

    function readCleanFrom(offset) {
        if (!cleanView || !cleanView.model) return;
        const model = cleanView.model;
        remember(model);
        try {
            chrome.runtime.sendMessage({
                action: 'readAloudText',
                text: model.text.slice(offset),
                key: model.key,
                base: offset,
                pageUrl: location.href
            }).catch(() => {});
        } catch (error) { /* extension reloaded */ }
    }

    function closeCleanPage() {
        if (!cleanView) return;
        const view = cleanView;
        if (read && read.model && read.model === view.model) {
            // The words being lit up are about to disappear: stop the read.
            try { chrome.runtime.sendMessage({ action: 'stopReading' }).catch(() => {}); } catch (error) { /* ignore */ }
        }
        cleanView = null;
        view.el.remove();
        if (view.previousOverflow) document.documentElement.style.setProperty('overflow', view.previousOverflow, view.previousOverflowPriority);
        else document.documentElement.style.removeProperty('overflow');
        if (view.previousFocus && typeof view.previousFocus.focus === 'function' && view.previousFocus.isConnected) view.previousFocus.focus();
        updateRuler();
    }

    // ------------------------------------------------------------ settings

    let listenersOn = false;
    function applySettings(keys) {
        if (keys.includes('accent')) {
            refreshHighlightColors();
            refreshUiStyles();
        }
        if (keys.includes('highlightSentence') || keys.includes('highlightWord')) {
            lastRendered = '';
            renderRead(true);
        }
        if (keys.includes('readingRuler')) {
            if (settings.readingRuler) rulerHiddenByEsc = false;
            updateRuler();
        }
        if (keys.includes('clickToHear') && !settings.clickToHear) {
            setHover(null);
            closeWordPop();
        }
        if (keys.includes('speed')) onSpeedChanged(settings.speed);
        if ((keys.includes('readingFont') || keys.includes('textSize')) && cleanView) applyReaderLook();
        if (!listenersOn) {
            listenersOn = true;
            window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
            window.addEventListener('click', onClickCapture, true);
            window.addEventListener('mousedown', onMouseDownCapture, true);
            window.addEventListener('pointerdown', onDocumentPointerDown, true);
            window.addEventListener('keydown', onKeyDown, true);
            window.addEventListener('keyup', onKeyUp, true);
            window.addEventListener('blur', () => setHover(null));
            window.addEventListener('wheel', noteManualScroll, { capture: true, passive: true });
            window.addEventListener('touchmove', noteManualScroll, { capture: true, passive: true });
            window.addEventListener('scroll', () => { if (rulerVisible()) scheduleRuler(); }, { capture: true, passive: true });
            window.addEventListener('resize', () => { if (rulerVisible()) scheduleRuler(); }, { passive: true });
        }
    }

    try {
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'sync') return;
            const keys = Object.keys(changes).filter(key => key in DEFAULTS);
            if (!keys.length) return;
            for (const key of keys) {
                const value = changes[key].newValue;
                settings[key] = value === undefined || value === null ? DEFAULTS[key] : value;
            }
            if (settingsLoaded) applySettings(keys);
        });
    } catch (error) {
        // ignore
    }

    // ------------------------------------------------------------- messages

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (!message || message.target === 'offscreen') return;
        if (message.action === 'sunlitRead') {
            onReadMessage(message);
            return;
        }
        if (message.action === 'sunlitNotice') {
            // Something to tell the user with no read going (e.g. "Select some words first.").
            if (TOP && message.text) {
                if (read && read.kind !== 'word') player.note(String(message.text));
                else player.showMessage(String(message.text));
            }
            return;
        }
        if (message.action === 'sunlitCapture') {
            sendResponse(captureSelection() || { text: '' });
            return;
        }
        if (message.action === 'sunlitCleanPage') {
            openCleanPage().then(sendResponse, error => sendResponse({ ok: false, error: String(error) }));
            return true;
        }
    });

    self.SunlitOnPage = { captureSelection, capturedWhileReading };
    loadSettings();
})();
