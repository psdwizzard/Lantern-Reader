// Sunlit popup (spec section 5): Play/Pause/Stop, the voice picker,
// speed, "Read in", the per-site voice switch, reading state and the
// "Sunlit isn’t running" state. Settings live in SunlitSettings (sync).
(function () {
    const $ = id => document.getElementById(id);
    const S = window.SunlitSettings;
    const V = window.SunlitVoices;
    const API = window.SunlitApi;

    // English names for sentences ("Spanish needs a one-time download"); the
    // select itself shows each language in its own language.
    const LANG_EN = { en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', nl: 'Dutch' };
    const HELP_TEXT = 'Sunlit isn’t running. Open the Sunlit app on this computer, then try again.';
    const libraryUrl = hash => chrome.runtime.getURL('library.html') + (hash || '');

    const state = {
        settings: null,
        voices: [],
        mixes: [],
        serverOk: null,        // null = not checked yet
        tab: null,
        site: '',              // hostname without www
        pageLang: null,        // supported page language or null
        read: { active: false, paused: false, phase: 'idle' },
        playError: null,       // 'no_text' | 'page_not_allowed' | 'no_tab'
        previewError: null,    // short words when a voice preview could not play
        langPrompt: null,      // { code, mb, source, previous }
        langPolling: null
    };

    // ---------- helpers ----------

    function icon(name, cls) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'lr-i' + (cls ? ' ' + cls : ''));
        svg.setAttribute('aria-hidden', 'true');
        const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        use.setAttribute('href', '#i-' + name);
        svg.appendChild(use);
        return svg;
    }

    function setIcon(button, name) {
        const use = button.querySelector('use');
        if (use) use.setAttribute('href', '#i-' + name);
    }

    function el(tag, props, children) {
        const node = document.createElement(tag);
        Object.entries(props || {}).forEach(([k, v]) => {
            if (k === 'class') node.className = v;
            else if (k === 'text') node.textContent = v;
            else if (k.startsWith('aria-') || k === 'role' || k === 'tabindex' || k === 'id' || k === 'lang' || k === 'title' || k === 'type') node.setAttribute(k, v);
            else node[k] = v;
        });
        (children || []).forEach(c => c && node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
        return node;
    }

    function sendMessage(message) {
        return new Promise(resolve => {
            chrome.runtime.sendMessage(message, response => {
                void chrome.runtime.lastError;
                resolve(response || null);
            });
        });
    }

    function speedWords(speed) {
        const v = Math.round(speed * 10) / 10;
        if (v <= 0.7) return 'Slow';
        if (v < 1) return 'A bit slow';
        if (v === 1) return 'Normal';
        if (v < 1.5) return 'A bit fast';
        return 'Fast';
    }

    // Value of the voice in use here: the site's pin if there is one, else the main voice.
    function siteRule() {
        return state.tab ? V.findSiteVoice(state.settings.siteVoices, state.tab.url) : null;
    }

    function effectiveValue() {
        const rule = siteRule();
        if (rule) return String(rule.value);
        const s = state.settings;
        if (s.selectedSet) return 'set:' + s.selectedSet;
        return s.selectedVoice || '';
    }

    // ---------- the preview player (one sound at a time) ----------

    const player = V.createPlayer((key, phase) => {
        document.querySelectorAll('[data-hear]').forEach(button => {
            const mine = button.dataset.hear === key;
            const playing = mine && phase === 'playing';
            button.setAttribute('aria-pressed', playing ? 'true' : 'false');
            if (mine && phase === 'loading') button.setAttribute('aria-busy', 'true'); else button.removeAttribute('aria-busy');
            if (button.querySelector('use') && button.id !== 'hearHelpBtn') setIcon(button, playing ? 'pause' : 'play');
            const name = button.dataset.name;
            if (name) button.setAttribute('aria-label', (playing ? 'Stop ' : 'Hear ') + name);
        });
        const help = $('hearHelpBtn');
        const helpOn = key === 'help' && phase === 'playing';
        help.setAttribute('aria-pressed', helpOn ? 'true' : 'false');
        help.querySelector('span').textContent = helpOn ? 'Stop help' : 'Hear help';
        if (key && phase === 'playing' && !$('picker').hidden && key !== 'help') {
            const described = V.describeValue(key, state.voices, state.mixes);
            announce('Playing ' + described.name);
        }
    });

    function previewValue(value) {
        const described = V.describeValue(value, state.voices, state.mixes);
        let voiceId = described.id;
        if (described.kind === 'mix') {
            const members = described.mix ? described.mix.voices : [];
            if (!members.length) return;
            voiceId = members[Math.floor(Math.random() * members.length)].voice_id;
        }
        state.previewError = null;
        player.play(value, () => API.previewVoice(V.voiceKey(voiceId))).catch(error => {
            if (error && error.code === 'server_unreachable') { setServerDown(); return; }
            // e.g. "Spanish isn't downloaded yet. Open Settings to get it."
            state.previewError = (error && error.message) || 'Please try again.';
            render();
        });
    }

    // ---------- render: notice, play buttons, status ----------

    function setServerDown() {
        state.serverOk = false;
        render();
    }

    function renderNotice() {
        const notice = $('notice');
        let title = '', text = '', kind = 'warn', actions = false, keepStatus = false;
        const serverDown = state.serverOk === false || state.read.error === 'server_unreachable';
        if (serverDown) {
            title = 'Sunlit isn’t running';
            text = 'Open the Sunlit app on this computer, then try again.';
            actions = true;
        } else if (state.playError === 'no_text') {
            title = 'No words picked';
            text = 'Select some words first.';
            kind = 'ok';
        } else if (state.playError === 'page_not_allowed' || state.playError === 'no_tab') {
            title = 'Sunlit can’t read this page';
            text = 'Try another tab.';
        } else if (state.read.phase === 'error' && state.read.message) {
            // A read stopped early: say why, in the background's short words.
            title = 'Sunlit stopped reading';
            text = state.read.message;
        } else if (state.previewError) {
            title = 'We couldn’t play that';
            text = state.previewError;
        } else if (state.read.notice) {
            // Something to know while it reads; the reading status stays.
            title = 'Good to know';
            text = state.read.notice;
            keepStatus = true;
        }
        notice.hidden = !title;
        notice.className = 'lr-notice lr-notice--' + (kind === 'ok' ? 'warn' : kind);
        notice.setAttribute('role', serverDown ? 'alert' : 'status');
        $('noticeTitle').textContent = title;
        $('noticeText').textContent = text;
        $('noticeActions').hidden = !actions;
        $('status').hidden = !!title && !keepStatus;
        return serverDown;
    }

    function renderPlay(serverDown) {
        const read = state.read;
        const play = $('playBtn');
        const reading = read.active && !read.paused;
        setIcon(play, reading ? 'pause' : 'play');
        play.querySelector('span').textContent = reading ? 'Pause' : 'Play';
        play.disabled = serverDown && !read.active;
        $('stopBtn').disabled = !read.active;
    }

    function renderStatus() {
        const status = $('status');
        const read = state.read;
        const nodes = [];
        const fallback = read.languageFallback;
        if (read.active && (read.phase === 'loading')) {
            nodes.push(el('span', { class: 'lr-spinner', 'aria-hidden': 'true' }));
            if (read.preparingLanguage) nodes.push(`Getting ${LANG_EN[read.language] || 'the language'} ready…`);
            else if (read.sourceLanguage) nodes.push(el('span', {}, ['Changing it to ', el('span', { lang: read.language, text: V.LANGUAGE_NAMES[read.language] || read.language }), '…']));
            else nodes.push('Getting the voice ready…');
        } else if (read.active) {
            const bars = el('span', { class: 'lr-bars' + (read.paused ? ' is-still' : ''), 'aria-hidden': 'true' }, [el('i'), el('i'), el('i')]);
            const pct = Math.round((read.progress || 0) * 100);
            const bar = el('span', { class: 'pop-progress', role: 'progressbar', 'aria-label': 'How far through', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) }, [el('i')]);
            bar.firstChild.style.width = Math.max(4, pct) + '%';
            nodes.push(bars, read.paused ? 'Paused' : 'Reading', bar);
        } else if (read.phase === 'done') {
            nodes.push('All done.');
        } else {
            nodes.push('Pick some words on the page, then press Play.');
        }
        status.replaceChildren(...nodes);
    }

    // The background read another language because the chosen one is not
    // downloaded yet. Say so, and offer the download (never automatic).
    function renderFallback() {
        const fallback = state.read.languageFallback;
        if (!fallback || state.langPrompt || state.langPolling) return false;
        const wanted = LANG_EN[fallback.wanted] || fallback.wanted;
        const readIn = LANG_EN[fallback.readIn] || fallback.readIn;
        if (fallback.downloading) {
            showLangNote('busy', `Getting ${wanted} ready… We read in ${readIn} for now.`);
        } else {
            showLangNote('info', `${wanted} is not on this computer yet, so we read in ${readIn}.`, {
                label: `Get ${wanted}`,
                onClick: () => askToDownload(fallback.wanted, fallback.source || null, state.settings.readLanguage, fallback.downloadMb)
            });
        }
        return true;
    }

    function render() {
        if (!state.settings) return;
        const serverDown = renderNotice();
        renderPlay(serverDown);
        renderStatus();
        renderVoiceBox(serverDown);
        renderSpeed(state.settings.speed);
        $('readIn').value = state.langPrompt && state.langPrompt.fromSelect ? state.langPrompt.selectValue : (state.settings.readLanguage || '');
        renderSite();
        renderClean();
        if (!state.langPrompt && !state.langPolling && !renderFallback() && $('langNote').dataset.kind !== 'done') hideLangNote();
    }

    // ---------- voice box ----------

    function renderVoiceBox(serverDown) {
        const value = effectiveValue();
        const described = V.describeValue(value, state.voices, state.mixes);
        $('voiceName').textContent = value ? described.name : 'Pick a voice';
        $('voiceStar').style.display = described.voice && described.voice.favorite ? '' : 'none';
        const list = described.kind === 'mix'
            ? [{ text: `Mix · ${described.mix ? described.mix.voices.length : 0} voices` }]
            : V.badges(described.voice);
        V.renderBadges($('voiceBadges'), list);
        const hear = $('voiceHear');
        hear.dataset.hear = value;
        hear.dataset.name = described.name;
        hear.setAttribute('aria-label', (player.current === value ? 'Stop ' : 'Hear ') + described.name);
        hear.title = 'Hear ' + described.name;
        hear.disabled = serverDown || !value;
    }

    // ---------- speed ----------

    let speedTimer = null;
    function renderSpeed(speed) {
        const v = Math.round(Number(speed || 1) * 10) / 10;
        const input = $('speed');
        if (document.activeElement !== input) input.value = v;
        input.style.setProperty('--fill', ((v - 0.5) / 1.5 * 100) + '%');
        const words = speedWords(v);
        $('speedValue').textContent = `${v}× · ${words}`;
        input.setAttribute('aria-valuetext', `${v} times, ${words.toLowerCase()}`);
        $('slowerBtn').disabled = v <= 0.5;
        $('fasterBtn').disabled = v >= 2;
    }

    function setSpeed(value, now) {
        const v = Math.min(2, Math.max(0.5, Math.round(value * 10) / 10));
        state.settings.speed = v;
        renderSpeed(v);
        clearTimeout(speedTimer);
        // Sync has a write budget, so a slider drag saves once it settles.
        speedTimer = setTimeout(() => S.setSettings({ speed: v }), now ? 0 : 150);
    }

    // ---------- site switch ----------

    // Clean page (Settings > Reading help): only on ordinary web pages.
    function renderClean() {
        const url = state.tab && state.tab.url || '';
        $('cleanBtn').hidden = !(state.settings && state.settings.cleanPage && /^https?:/.test(url)
            && !/^https:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com|docs\.google\.com)/.test(url));
        $('main').classList.toggle('has-clean', !$('cleanBtn').hidden);
    }

    async function openCleanPage() {
        const button = $('cleanBtn');
        button.setAttribute('aria-busy', 'true');
        const response = await sendMessage({ action: 'openCleanPage', tabId: state.tab && state.tab.id });
        button.removeAttribute('aria-busy');
        if (response && response.ok) window.close();
        else { state.playError = 'page_not_allowed'; render(); }
    }

    // Local and private pages (localhost, 127.0.0.1, a bare IP, file:, new tab) get no
    // per-site switch: a raw address means nothing to a reader.
    function isPlainSite(host) {
        if (!host) return false;
        if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return false;
        if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[')) return false;
        return host.includes('.');
    }

    function renderSite() {
        const row = $('siteRow');
        if (!isPlainSite(state.site)) { row.hidden = true; return; }
        row.hidden = false;
        const rule = siteRule();
        $('siteName').textContent = rule ? rule.site : state.site;
        $('siteSwitch').setAttribute('aria-checked', rule ? 'true' : 'false');
    }

    async function toggleSite() {
        const rule = siteRule();
        const siteVoices = { ...(state.settings.siteVoices || {}) };
        if (rule) {
            delete siteVoices[rule.site];
        } else {
            const value = effectiveValue();
            if (!value) return;
            siteVoices[state.site] = value;
        }
        state.settings.siteVoices = siteVoices;
        render();
        await S.setSettings({ siteVoices });
    }

    // Choosing a voice: with the site switch on, it changes this site's pin;
    // otherwise it changes the main voice.
    async function chooseValue(value) {
        const rule = siteRule();
        if (rule) {
            const siteVoices = { ...(state.settings.siteVoices || {}), [rule.site]: value };
            state.settings.siteVoices = siteVoices;
            await S.setSettings({ siteVoices });
        } else if (value.startsWith('set:')) {
            state.settings.selectedSet = value.slice(4);
            state.settings.selectedVoice = '';
            await S.setSettings({ selectedSet: state.settings.selectedSet, selectedVoice: '' });
        } else {
            state.settings.selectedVoice = value;
            state.settings.selectedSet = '';
            await S.setSettings({ selectedVoice: value, selectedSet: '' });
        }
        render();
    }

    // ---------- read in (language) ----------

    function showLangNote(kind, text, action) {
        const note = $('langNote');
        note.dataset.kind = kind;
        const nodes = [];
        if (kind === 'busy') nodes.push(el('span', { class: 'lr-spinner', 'aria-hidden': 'true' }));
        if (kind === 'done') nodes.push(icon('check', 'lr-i--sm'));
        nodes.push(el('span', { class: 'lr-grow', text }));
        if (action) {
            const button = el('button', { class: 'lr-btn lr-btn--sm', type: 'button', text: action.label });
            button.addEventListener('click', action.onClick);
            nodes.push(button);
        }
        note.replaceChildren(...nodes);
        note.hidden = false;
    }

    function hideLangNote() {
        const note = $('langNote');
        note.hidden = true;
        note.dataset.kind = '';
        note.replaceChildren();
    }

    // The kind confirm before any download: "Spanish needs a one-time
    // download (about 525 MB). Download now?" [Download] [Not now]
    function askToDownload(code, source, previous, mb, selectValue) {
        // selectValue: what was picked in the select ('' = same as the page), or undefined
        state.langPrompt = { code, source, previous, mb, fromSelect: selectValue !== undefined, selectValue };
        const name = LANG_EN[code] || code;
        const size = typeof mb === 'number' && mb > 0 ? ` (about ${mb >= 1000 ? (mb / 1000).toFixed(1) + ' GB' : Math.round(mb) + ' MB'})` : '';
        const note = $('langNote');
        note.dataset.kind = 'ask';
        const box = el('div', { class: 'lr-notice', role: 'alertdialog', 'aria-labelledby': 'dlTitle', style: 'width:100%' }, [
            icon('globe'),
            el('div', { class: 'lr-grow' }, [
                el('b', { id: 'dlTitle', text: `${name} needs a one-time download${size}.` }),
                el('span', { text: 'Download now?' }),
                el('div', { class: 'notice-actions' }, [
                    el('button', { class: 'lr-btn lr-btn--primary lr-btn--sm', type: 'button', id: 'dlYes', text: 'Download' }),
                    el('button', { class: 'lr-btn lr-btn--sm lr-btn--ghost', type: 'button', id: 'dlNo', text: 'Not now' })
                ])
            ])
        ]);
        note.replaceChildren(box);
        note.hidden = false;
        $('dlYes').addEventListener('click', () => startDownload());
        $('dlNo').addEventListener('click', () => {
            state.langPrompt = null;
            $('readIn').value = state.settings.readLanguage || '';
            hideLangNote();
            render();
            $('readIn').focus();
        });
        $('dlYes').focus();
    }

    async function startDownload() {
        const prompt = state.langPrompt;
        if (!prompt) return;
        state.langPrompt = null;
        // Keep the user's choice; the background reads in another language
        // until this one is installed.
        if (prompt.fromSelect && prompt.selectValue !== state.settings.readLanguage) {
            state.settings.readLanguage = prompt.selectValue;
            await S.setSettings({ readLanguage: prompt.selectValue });
        }
        try {
            await API.prepareLanguage(prompt.code, prompt.source);
        } catch (error) {
            if (error && error.code === 'server_unreachable') { setServerDown(); return; }
            showLangNote('info', 'We could not start the download. Please try again.');
            return;
        }
        pollLanguage(prompt.code, prompt.source);
    }

    // No exact progress exists, so poll every 2 s and show a calm spinner.
    function pollLanguage(code, source) {
        clearTimeout(state.langPolling);
        const name = LANG_EN[code] || code;
        showLangNote('busy', `Getting ${name} ready… One time only.`);
        const tick = async () => {
            let entry = null;
            try {
                const list = await API.languages(source || undefined);
                entry = list.find(item => item.code === code);
            } catch (error) {
                state.langPolling = setTimeout(tick, 4000);
                return;
            }
            const installed = entry && (entry.installed !== undefined ? entry.installed : entry.loaded);
            const translator = !source || source === code || !entry || entry.translation_installed !== false;
            if (entry && installed && translator && !entry.downloading) {
                state.langPolling = null;
                showLangNote('done', `${name} is ready.`);
                setTimeout(() => { if ($('langNote').dataset.kind === 'done') hideLangNote(); }, 4000);
                return;
            }
            state.langPolling = setTimeout(tick, 2000);
        };
        state.langPolling = setTimeout(tick, 2000);
    }

    // Check a language before using it. Downloads only after the user says yes.
    async function checkLanguage(code, previous) {
        const target = code || state.pageLang;
        if (!target || (target === 'en' && (!code || state.pageLang === 'en' || !state.pageLang))) {
            hideLangNote();
            return true;
        }
        const source = code && state.pageLang && state.pageLang !== code ? state.pageLang : null;
        let list;
        try {
            list = await API.languages(source || undefined);
        } catch (error) {
            if (error && error.code === 'server_unreachable') setServerDown();
            return true;
        }
        const entry = list.find(item => item.code === target);
        if (!entry) return true;
        if (entry.downloading) { pollLanguage(target, source); return true; }
        const mb = typeof entry.download_mb === 'number' ? entry.download_mb
            : ((entry.installed !== undefined ? entry.installed : entry.loaded) ? 0 : null);
        if (mb === 0) {
            hideLangNote();
            // Installed: load it into memory now so the first read is quick.
            if (!entry.loaded) API.prepareLanguage(target, source).catch(() => {});
            return true;
        }
        askToDownload(target, source, previous, mb, code);
        return false;
    }

    async function onReadInChange() {
        const code = $('readIn').value;
        const previous = state.settings.readLanguage || '';
        clearTimeout(state.langPolling);
        state.langPolling = null;
        const ok = await checkLanguage(code, previous);
        if (ok) {
            state.settings.readLanguage = code;
            await S.setSettings({ readLanguage: code });
        }
    }

    // ---------- picker sheet ----------

    const picker = { options: [], active: -1, chips: new Set(), query: '' };

    function announce(text) {
        $('pkLive').textContent = '';
        setTimeout(() => { $('pkLive').textContent = text; }, 30);
    }

    function searchText(item) {
        if (item.kind === 'mix') return `${item.name} mix ${item.mix.voices.map(v => v.name).join(' ')}`.toLowerCase();
        const v = item.voice;
        return [v.name, ...V.badges(v).map(b => b.text), v.style, v.notes, v.language].join(' ').toLowerCase();
    }

    function chipGroups() {
        const groups = [];
        const has = fn => state.voices.some(fn);
        const sex = [];
        if (has(v => v.sex === 'female')) sex.push({ key: 'sex:female', label: 'Female', test: v => v.sex === 'female' });
        if (has(v => v.sex === 'male')) sex.push({ key: 'sex:male', label: 'Male', test: v => v.sex === 'male' });
        groups.push(sex);
        const accents = [...new Set(state.voices.map(v => (v.accent || '').trim().toLowerCase()).filter(Boolean))].sort();
        groups.push(accents.map(a => ({ key: 'accent:' + a, label: a.replace(/^./, c => c.toUpperCase()), test: v => (v.accent || '').trim().toLowerCase() === a })));
        const langs = [...new Set(state.voices.map(v => v.language || 'en'))];
        if (langs.length > 1) groups.push(langs.map(l => ({ key: 'lang:' + l, label: V.LANGUAGE_NAMES[l] || l, lang: l, test: v => (v.language || 'en') === l })));
        if (has(v => v.kind !== 'starter') && has(v => v.kind === 'starter')) groups.push([{ key: 'yours', label: 'Yours', test: v => v.kind !== 'starter' }]);
        return groups.filter(g => g.length);
    }

    function renderChips() {
        const chips = chipGroups().flat();
        $('pkChips').replaceChildren(...chips.map(chip => {
            const button = el('button', { class: 'lr-chip', type: 'button', 'aria-pressed': picker.chips.has(chip.key) ? 'true' : 'false', text: chip.label });
            if (chip.lang) button.lang = chip.lang;
            button.addEventListener('click', () => {
                if (picker.chips.has(chip.key)) picker.chips.delete(chip.key); else picker.chips.add(chip.key);
                button.setAttribute('aria-pressed', picker.chips.has(chip.key) ? 'true' : 'false');
                renderList(true);
            });
            return button;
        }));
        $('pkChips').hidden = !chips.length;
    }

    function matches(item) {
        if (picker.query && !searchText(item).includes(picker.query)) return false;
        if (!picker.chips.size) return true;
        if (item.kind === 'mix') return false;
        // AND across groups, OR within a group
        return chipGroups().every(group => {
            const on = group.filter(chip => picker.chips.has(chip.key));
            return !on.length || on.some(chip => chip.test(item.voice));
        });
    }

    function sortVoices(a, b) {
        const rank = v => (v.kind === 'starter' ? 1 : 0);
        return rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    }

    function buildItems() {
        const voices = state.voices.slice().sort(sortVoices).map(voice => ({ kind: 'voice', value: voice.id, name: voice.name, voice }));
        const mixes = state.mixes.map(mix => ({ kind: 'mix', value: 'set:' + mix.name, name: mix.name.replace(/^./, c => c.toUpperCase()), mix }));
        return {
            favorites: voices.filter(i => i.voice.favorite).filter(matches),
            all: voices.filter(i => !i.voice.favorite).concat(mixes).filter(matches)
        };
    }

    function optionLabel(item) {
        if (item.kind === 'mix') return `${item.name}. Mix of ${item.mix.voices.length} voices.`;
        const words = V.badges(item.voice).map(b => b.text).join(', ');
        return `${item.name}.${words ? ' ' + words + '.' : ''}${item.voice.favorite ? ' Favorite.' : ''}`;
    }

    function renderOption(item, index, selectedValue) {
        const selected = V.voiceKey(item.value) === V.voiceKey(selectedValue) || (item.kind === 'mix' && selectedValue.toLowerCase() === item.value.toLowerCase());
        const hear = el('button', { class: 'lr-hear', type: 'button', tabindex: '-1', 'aria-label': 'Hear ' + item.name, title: 'Hear ' + item.name, 'aria-pressed': player.current === item.value ? 'true' : 'false' }, [icon(player.current === item.value ? 'pause' : 'play')]);
        hear.dataset.hear = item.value;
        hear.dataset.name = item.name;
        hear.addEventListener('click', event => { event.stopPropagation(); previewValue(item.value); });
        const badges = el('span', { class: 'lr-badges' });
        V.renderBadges(badges, item.kind === 'mix' ? [{ text: `Mix · ${item.mix.voices.length} voices` }] : V.badges(item.voice));
        const meta = el('span', { class: 'voice-meta lr-grow' }, [el('span', { class: 'voice-name' }, [el('span', { text: item.name })]), badges]);
        const tick = icon('check', 'tick');
        let star;
        if (item.kind === 'voice') {
            star = el('button', { class: 'lr-iconbtn', type: 'button', tabindex: '-1', 'aria-label': 'Favorite', title: 'Favorite', 'aria-pressed': item.voice.favorite ? 'true' : 'false' }, [icon('star')]);
            star.addEventListener('click', event => { event.stopPropagation(); toggleFavorite(item); });
        } else {
            star = el('span', { class: 'star-gap', 'aria-hidden': 'true' });
        }
        const row = el('div', { class: 'opt', role: 'option', id: 'pk-opt-' + index, 'aria-selected': selected ? 'true' : 'false', 'aria-label': optionLabel(item) }, [hear, meta, tick, star]);
        row.addEventListener('click', () => choose(index));
        row.addEventListener('mousemove', () => { if (picker.active !== index) setActive(index, false); });
        return row;
    }

    function renderList(resetActive) {
        const { favorites, all } = buildItems();
        const selectedValue = effectiveValue();
        picker.options = [...favorites, ...all];
        const list = $('pkList');
        const nodes = [];
        let index = 0;
        const group = (id, label, items) => {
            if (!items.length) return;
            const rows = items.map(item => renderOption(item, index++, selectedValue));
            nodes.push(el('div', { role: 'group', 'aria-labelledby': id }, [el('div', { class: 'group-label', id, text: label }), ...rows]));
        };
        group('pk-g-fav', '★ Favorites', favorites);
        group('pk-g-all', `All voices · ${all.length}`, all);
        if (!picker.options.length) {
            const reset = el('button', { class: 'lr-btn lr-btn--sm', type: 'button', text: 'Show all voices' });
            reset.addEventListener('click', () => {
                picker.query = '';
                picker.chips.clear();
                $('pkSearch').value = '';
                renderChips();
                renderList(true);
                $('pkSearch').focus();
            });
            const message = state.serverOk === false
                ? 'We can’t see your voices while Sunlit isn’t running.'
                : 'No voices match.';
            nodes.push(el('div', { class: 'lr-empty pk-empty' }, [icon('search'), el('p', { text: message }), state.serverOk === false ? null : reset]));
            announce(message);
        } else {
            announce(`${picker.options.length} ${picker.options.length === 1 ? 'voice' : 'voices'}`);
        }
        list.replaceChildren(...nodes);
        if (resetActive || picker.active >= picker.options.length) {
            const chosen = picker.options.findIndex(item => V.voiceKey(item.value) === V.voiceKey(selectedValue));
            setActive(picker.options.length ? (resetActive && !picker.query && !picker.chips.size && chosen >= 0 ? chosen : 0) : -1, true);
        } else {
            setActive(picker.active, false);
        }
    }

    function setActive(index, scroll) {
        picker.active = index;
        document.querySelectorAll('#pkList .opt').forEach(row => row.classList.remove('is-active'));
        const search = $('pkSearch');
        if (index < 0) { search.removeAttribute('aria-activedescendant'); return; }
        const row = $('pk-opt-' + index);
        if (!row) return;
        row.classList.add('is-active');
        search.setAttribute('aria-activedescendant', row.id);
        if (scroll) row.scrollIntoView({ block: 'nearest' });
    }

    async function choose(index) {
        const item = picker.options[index];
        if (!item) return;
        await chooseValue(item.value);
        announce(item.name + ' chosen');
        closePicker();
    }

    async function toggleFavorite(item) {
        const next = !item.voice.favorite;
        item.voice.favorite = next;
        renderList(false);
        render();
        try {
            await API.updateVoice(item.voice.id, { favorite: next });
            announce(next ? `${item.name} is a favorite` : `${item.name} is not a favorite`);
        } catch (error) {
            item.voice.favorite = !next;
            renderList(false);
            if (error && error.code === 'server_unreachable') setServerDown();
        }
    }

    let returnFocus = null;
    function openPicker() {
        returnFocus = document.activeElement;
        document.body.classList.add('is-picking');
        $('main').setAttribute('aria-hidden', 'true');
        $('main').inert = true;
        $('picker').hidden = false;
        picker.query = '';
        $('pkSearch').value = '';
        renderChips();
        renderList(true);
        $('pkSearch').focus();
    }

    function closePicker() {
        if ($('picker').hidden) return;
        player.stop();
        $('picker').hidden = true;
        document.body.classList.remove('is-picking');
        $('main').removeAttribute('aria-hidden');
        $('main').inert = false;
        render();
        ($('voiceTrigger') || returnFocus).focus();
    }

    function onSearchKey(event) {
        const count = picker.options.length;
        const item = picker.options[picker.active];
        if (event.key === 'ArrowDown' && count) { event.preventDefault(); setActive((picker.active + 1) % count, true); }
        else if (event.key === 'ArrowUp' && count) { event.preventDefault(); setActive((picker.active - 1 + count) % count, true); }
        else if (event.key === 'Home' && count) { event.preventDefault(); setActive(0, true); }
        else if (event.key === 'End' && count) { event.preventDefault(); setActive(count - 1, true); }
        else if (event.key === 'Enter') { event.preventDefault(); if (item) choose(picker.active); }
        else if (event.key === 'Escape') { event.preventDefault(); closePicker(); }
        else if ((event.key === 'ArrowRight' || (event.key === ' ' && event.ctrlKey)) && item) {
            // Only steal → when the caret is at the end of what was typed.
            const input = event.target;
            if (event.key === ' ' || input.selectionStart === input.value.length) { event.preventDefault(); if (player.current !== item.value) previewValue(item.value); }
        }
        else if (event.key === 'ArrowLeft' && item && player.current) {
            const input = event.target;
            if (input.selectionStart === 0 || !input.value) { event.preventDefault(); player.stop(); announce('Stopped'); }
        }
        else if ((event.key === 'f' || event.key === 'F' || event.code === 'KeyF') && event.altKey && item && item.kind === 'voice') { event.preventDefault(); toggleFavorite(item); }
    }

    // Focus stays inside the sheet while it is open.
    function trapFocus(event) {
        if (event.key !== 'Tab') return;
        const focusable = [...$('picker').querySelectorAll('button:not([tabindex="-1"]):not([disabled]), input')].filter(n => n.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }

    // ---------- actions ----------

    function openLibrary(hash) {
        chrome.windows.create({ url: libraryUrl(hash), type: 'popup', width: 1200, height: 860 })
            .catch(() => chrome.tabs.create({ url: libraryUrl(hash) }));
        window.close();
    }

    async function onPlay() {
        state.playError = null;
        state.previewError = null;
        if (state.read.active) {
            const response = await sendMessage({ action: state.read.paused ? 'resumeReading' : 'pauseReading' });
            if (response && response.state) applyReadState(response.state);
            return;
        }
        const play = $('playBtn');
        play.setAttribute('aria-busy', 'true');
        const response = await sendMessage({ action: 'playFromPopup' });
        play.removeAttribute('aria-busy');
        if (!response || !response.ok) {
            state.playError = (response && response.error) || 'no_text';
            render();
            return;
        }
        state.read = { ...state.read, active: true, paused: false, phase: 'loading', error: null };
        render();
    }

    async function onStop() {
        await sendMessage({ action: 'stopReading' });
        state.read = { active: false, paused: false, phase: 'idle' };
        render();
    }

    async function retryServer() {
        const button = $('retryBtn');
        button.setAttribute('aria-busy', 'true');
        try {
            await API.health();
            state.serverOk = true;
            state.read = { ...state.read, error: null, phase: state.read.active ? state.read.phase : 'idle' };
            await loadVoices();
        } catch (error) {
            state.serverOk = false;
            $('noticeText').textContent = 'Sunlit still isn’t running. Open the Sunlit app on this computer, then try again.';
        } finally {
            button.removeAttribute('aria-busy');
        }
        render();
        if (state.serverOk) $('playBtn').focus();
    }

    function applyReadState(read) {
        if (!read) return;
        const wasActive = state.read.active;
        state.read = read;
        if (read.error === 'server_unreachable') state.serverOk = false;
        if (read.active || (wasActive && !read.active)) state.playError = null;
        render();
    }

    // ---------- loading ----------

    async function loadVoices() {
        try {
            const result = await API.listVoices();
            state.voices = (result && result.voices) || [];
            state.serverOk = true;
        } catch (error) {
            state.voices = [];
            state.serverOk = false;
        }
        state.mixes = await V.loadMixes().catch(() => []);
        // A fresh install has no voice yet: start with a starter voice.
        const s = state.settings;
        if (!s.selectedVoice && !s.selectedSet && state.voices.length) {
            const pick = state.voices.find(v => v.favorite) || state.voices.find(v => v.id === 'starter-alba') || state.voices[0];
            s.selectedVoice = pick.id;
            S.setSettings({ selectedVoice: pick.id });
        }
    }

    function detectPageLanguage(tabId) {
        return new Promise(resolve => {
            if (!tabId || !chrome.tabs.detectLanguage) return resolve(null);
            chrome.tabs.detectLanguage(tabId, language => {
                void chrome.runtime.lastError;
                const base = String(language || '').toLowerCase().split(/[-_]/)[0];
                resolve(V.LANGUAGE_NAMES[base] ? base : null);
            });
        });
    }

    async function init() {
        window.SunlitLook.start();
        state.settings = await S.getSettings();
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        state.tab = tab || null;
        state.site = tab ? V.siteKeyFromUrl(tab.url) : '';
        render();

        const [, status, pageLang] = await Promise.all([
            loadVoices(),
            sendMessage({ action: 'getReadStatus' }),
            detectPageLanguage(tab && tab.id)
        ]);
        state.pageLang = pageLang;
        if (status && status.state) state.read = status.state;
        if (status && status.active && !state.read.active) state.read = { ...state.read, active: true, phase: 'reading' };
        render();

        // A language the user agreed to download that is still on its way.
        if (state.serverOk && state.settings.readLanguage) {
            API.languages(state.pageLang && state.pageLang !== state.settings.readLanguage ? state.pageLang : undefined).then(list => {
                const entry = list.find(item => item.code === state.settings.readLanguage);
                if (entry && entry.downloading) pollLanguage(entry.code, state.pageLang);
            }).catch(() => {});
        }
    }

    // ---------- wiring ----------

    $('settingsBtn').addEventListener('click', () => { chrome.runtime.openOptionsPage(); window.close(); });
    $('playBtn').addEventListener('click', onPlay);
    $('stopBtn').addEventListener('click', onStop);
    $('retryBtn').addEventListener('click', retryServer);
    $('hearHelpBtn').addEventListener('click', () => player.say('help', HELP_TEXT));
    $('voicebox').addEventListener('click', event => { if (!event.target.closest('#voiceHear')) openPicker(); });
    $('voiceHear').addEventListener('click', event => { event.stopPropagation(); const v = effectiveValue(); if (v) previewValue(v); });
    $('speed').addEventListener('input', event => setSpeed(Number(event.target.value)));
    $('speed').addEventListener('change', event => setSpeed(Number(event.target.value), true));
    $('slowerBtn').addEventListener('click', () => setSpeed(Number(state.settings.speed || 1) - 0.1, true));
    $('fasterBtn').addEventListener('click', () => setSpeed(Number(state.settings.speed || 1) + 0.1, true));
    $('readIn').addEventListener('change', onReadInChange);
    $('siteSwitch').addEventListener('click', toggleSite);
    $('cleanBtn').addEventListener('click', openCleanPage);
    $('pkBack').addEventListener('click', closePicker);
    $('pkSearch').addEventListener('keydown', onSearchKey);
    $('pkSearch').addEventListener('input', event => { picker.query = event.target.value.trim().toLowerCase(); renderList(true); });
    $('picker').addEventListener('keydown', event => {
        trapFocus(event);
        if (event.key === 'Escape' && event.target !== $('pkSearch')) { event.preventDefault(); closePicker(); }
    });
    $('pkAdd').addEventListener('click', () => openLibrary('#add'));
    $('pkAll').addEventListener('click', () => openLibrary(''));
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && $('picker').hidden && player.current) player.stop(); });

    chrome.runtime.onMessage.addListener(message => {
        if (message && message.action === 'readState') applyReadState(message.state);
    });
    S.onSettingsChanged(changes => {
        if (!state.settings) return;
        if ('speed' in changes && document.activeElement === $('speed')) delete changes.speed;
        Object.assign(state.settings, changes);
        if ('userSets' in changes) V.loadMixes().then(mixes => { state.mixes = mixes; render(); });
        if (['serverIp', 'connectionMode', 'relayUrl'].some(k => k in changes)) loadVoices().then(render);
        render();
    });

    init().catch(error => console.error('[Sunlit] Popup failed to start:', error));
})();
