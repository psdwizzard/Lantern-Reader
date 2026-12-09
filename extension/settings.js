// Lantern Reader Settings page (spec section 6). Everything saves itself to
// LanternSettings (chrome.storage.sync) and the page live-updates when settings
// change here, in the popup, or on another computer.
(function () {
    const $ = id => document.getElementById(id);
    const S = window.LanternSettings;
    const V = window.LanternVoices;
    const API = window.LanternApi;

    let settings = null;
    let voices = [];
    let mixes = [];
    let serverOk = null;

    // ---------- small helpers ----------

    function icon(name, cls) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'lr-i' + (cls ? ' ' + cls : ''));
        svg.setAttribute('aria-hidden', 'true');
        const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        use.setAttribute('href', '#i-' + name);
        svg.appendChild(use);
        return svg;
    }

    function el(tag, props, children) {
        const node = document.createElement(tag);
        Object.entries(props || {}).forEach(([k, v]) => {
            if (k === 'class') node.className = v;
            else if (k === 'text') node.textContent = v;
            else if (k.startsWith('aria-') || k.startsWith('data-') || ['role', 'id', 'type', 'title', 'lang', 'tabindex', 'placeholder', 'for'].includes(k)) node.setAttribute(k, v);
            else node[k] = v;
        });
        (children || []).forEach(c => c && node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
        return node;
    }

    function setIcon(button, name) {
        const use = button.querySelector('use');
        if (use) use.setAttribute('href', '#i-' + name);
    }

    // Resolves true when saved. When Chrome could not save, the page goes back
    // to what is really stored, says "Couldn't save", and resolves false (so the
    // callers' re-render shows the old value, not a change that was lost).
    let savedTimer = null;
    async function save(values) {
        const before = {};
        for (const key of Object.keys(values)) before[key] = settings[key];
        Object.assign(settings, values);
        const line = $('syncLine');
        try {
            await S.setSettings(values);
        } catch (error) {
            console.warn('[Lantern] Could not save settings:', error);
            Object.assign(settings, before);
            try { Object.assign(settings, await S.getSettings(Object.keys(values))); } catch (e) { /* keep `before` */ }
            $('syncText').textContent = 'Couldn’t save. Please try again.';
            line.classList.remove('is-saved');
            toast('Couldn’t save. Please try again.');
            return false;
        }
        $('syncText').textContent = 'Saved. Your settings follow you to your other computers.';
        line.classList.add('is-saved');
        clearTimeout(savedTimer);
        savedTimer = setTimeout(() => line.classList.remove('is-saved'), 600);
        return true;
    }

    function openLibrary(hash) {
        const url = chrome.runtime.getURL('library.html') + (hash || '');
        chrome.windows.create({ url, type: 'popup', width: 1200, height: 860 }).catch(() => chrome.tabs.create({ url }));
    }

    // ---------- sound: one at a time ----------

    const player = V.createPlayer((key, phase) => {
        document.querySelectorAll('[data-hear]').forEach(button => {
            const mine = button.dataset.hear === key;
            const on = mine && phase === 'playing';
            button.setAttribute('aria-pressed', on ? 'true' : 'false');
            if (mine && phase === 'loading') button.setAttribute('aria-busy', 'true'); else button.removeAttribute('aria-busy');
            if (!button.classList.contains('lr-hear--say') && button.id !== 'hearServerHelp') setIcon(button, on ? 'pause' : 'play');
            if (button.dataset.name) button.setAttribute('aria-label', (on ? 'Stop ' : 'Hear ') + button.dataset.name);
        });
    });

    function mainVoiceId() {
        if (settings.selectedVoice) return V.voiceKey(settings.selectedVoice);
        const mix = settings.selectedSet && mixes.find(m => m.name.toLowerCase() === settings.selectedSet.toLowerCase());
        return mix && mix.voices[0] ? V.voiceKey(mix.voices[0].voice_id) : 'starter-alba';
    }

    // Spoken help uses the current voice; if the server is out, the browser's voice.
    function sayHelp(key, text) {
        if (player.current === key) { player.stop(); return; }
        if (serverOk === false) { player.say(key, text); return; }
        player.play(key, () => V.synthesize(text, mainVoiceId())).catch(() => player.say(key, text));
    }

    function hearValue(key, value) {
        const described = V.describeValue(value, voices, mixes);
        let id = described.id;
        if (described.kind === 'mix') {
            const members = described.mix ? described.mix.voices : [];
            if (!members.length) return;
            id = members[Math.floor(Math.random() * members.length)].voice_id;
        }
        player.play(key, () => API.previewVoice(V.voiceKey(id))).catch(handleServerError);
    }

    function handleServerError(error) {
        if (error && error.code === 'server_unreachable') setServer(false);
        // e.g. "Spanish isn't downloaded yet. Open Settings to get it."
        else toast((error instanceof window.LanternApiError && error.message) || 'We could not play that. Please try again.');
    }

    // ---------- toast with Undo (8 s, pauses on hover/focus) ----------

    let toastState = null;
    function toast(text, undo) {
        if (toastState) toastState.close();
        const children = [el('span', { class: 'lr-grow', text })];
        let undoButton = null;
        if (undo) {
            undoButton = el('button', { class: 'lr-btn lr-btn--sm', type: 'button' }, [icon('undo', 'lr-i--sm'), 'Undo']);
            children.push(undoButton);
        }
        const node = el('div', { class: 'lr-toast', role: 'status' }, children);
        $('toastWrap').appendChild(node);
        let remaining = 8000, started = Date.now(), timer = null;
        const close = () => { clearTimeout(timer); node.remove(); if (toastState && toastState.node === node) toastState = null; };
        const run = () => { started = Date.now(); timer = setTimeout(close, remaining); };
        const hold = () => { clearTimeout(timer); remaining -= Date.now() - started; };
        node.addEventListener('mouseenter', hold); node.addEventListener('focusin', hold);
        node.addEventListener('mouseleave', run); node.addEventListener('focusout', run);
        if (undoButton) undoButton.addEventListener('click', () => { close(); undo(); });
        run();
        toastState = { node, close };
    }

    // ---------- nav: highlight the section in view ----------

    function setupNav() {
        const links = [...document.querySelectorAll('.nav a')];
        const byId = new Map(links.map(a => [a.getAttribute('href').slice(1), a]));
        const visible = new Map();
        const observer = new IntersectionObserver(entries => {
            entries.forEach(entry => visible.set(entry.target.id, entry.isIntersecting ? entry.intersectionRatio : 0));
            const first = [...document.querySelectorAll('.sections > section')].find(sec => (visible.get(sec.id) || 0) > 0);
            if (first) links.forEach(a => a.setAttribute('aria-current', a === byId.get(first.id) ? 'true' : 'false'));
        }, { rootMargin: '-90px 0px -45% 0px', threshold: [0, 0.01, 0.5] });
        document.querySelectorAll('.sections > section').forEach(sec => observer.observe(sec));
    }

    // Arrow keys inside a radiogroup move and select (selection follows focus).
    function radioGroup(container, onPick) {
        const radios = () => [...container.querySelectorAll('[role="radio"]')];
        container.addEventListener('click', event => {
            const radio = event.target.closest('[role="radio"]');
            if (radio) onPick(radio.dataset.value);
        });
        container.addEventListener('keydown', event => {
            const list = radios();
            const index = list.indexOf(document.activeElement);
            if (index < 0) return;
            let next = null;
            if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = list[(index + 1) % list.length];
            if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = list[(index - 1 + list.length) % list.length];
            if (next) { event.preventDefault(); next.focus(); onPick(next.dataset.value); }
        });
    }

    function setRadio(container, value) {
        container.querySelectorAll('[role="radio"]').forEach(radio => {
            const on = radio.dataset.value === value;
            radio.setAttribute('aria-checked', on ? 'true' : 'false');
            radio.tabIndex = on ? 0 : -1;
        });
    }

    // ---------- Voices ----------

    function renderVoiceCount() {
        if (serverOk === false) { $('voiceCount').textContent = 'We can’t see your voices while your lantern is out.'; return; }
        const starters = voices.filter(v => v.kind === 'starter').length;
        const yours = voices.length - starters;
        $('voiceCount').textContent = `${starters} starter ${starters === 1 ? 'voice' : 'voices'} · ${yours} of yours`;
    }

    // ---------- Reading help ----------

    const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const HELP = [
        { key: 'highlightSentence', demo: 'sentence', title: 'Light up the sentence', line: 'Shows which sentence is being read.' },
        { key: 'highlightWord', demo: 'word', title: 'Light up each word', line: 'Follows along, one word at a time.' },
        { key: 'readingRuler', demo: 'ruler', title: 'Reading ruler', line: 'Dims the page so one line stands out.' },
        { key: 'cleanPage', demo: 'reader', title: 'Clean page', line: 'Hides ads and clutter. Open it from the Lantern button.' },
        { key: 'clickToHear', demo: 'tap', title: 'Click a word to hear it', line: `Stuck on a word? Hold ${IS_MAC ? 'Option' : 'Alt'} and click it.` }
    ];

    function buildHelp() {
        $('helpRows').replaceChildren(...HELP.map(item => {
            const id = 'help-' + item.key;
            const say = el('button', { class: 'lr-hear lr-hear--say', type: 'button', 'aria-label': 'Hear about: ' + item.title, title: 'Hear about this', 'aria-pressed': 'false', 'data-hear': 'help:' + item.key }, [icon('sound')]);
            say.addEventListener('click', () => sayHelp('help:' + item.key, `${item.title}. ${item.line}`));
            const toggle = el('button', { class: 'lr-switch', type: 'button', role: 'switch', 'aria-checked': 'false', 'aria-labelledby': id, 'data-key': item.key });
            toggle.addEventListener('click', () => save({ [item.key]: toggle.getAttribute('aria-checked') !== 'true' }).then(renderHelp));
            return el('div', { class: 'set' }, [
                el('div', { class: 'demo demo--' + item.demo, 'aria-hidden': 'true' }, [el('i'), el('i'), el('i')]),
                el('div', { class: 'set-text' }, [el('b', { id, text: item.title }), el('span', { text: item.line })]),
                say, toggle
            ]);
        }));
    }

    function renderHelp() {
        document.querySelectorAll('#helpRows .lr-switch').forEach(toggle => {
            toggle.setAttribute('aria-checked', settings[toggle.dataset.key] ? 'true' : 'false');
        });
    }

    // ---------- Look ----------

    const SIZE_KEYS = ['sm', 'md', 'lg', 'xl'];
    const SIZE_WORDS = { sm: 'Small', md: 'Medium', lg: 'Big', xl: 'Very big' };

    function renderLook() {
        setRadio($('themeSeg'), settings.theme || 'dark');
        setRadio($('fontCards'), settings.readingFont || 'lexend');
        const index = Math.max(0, SIZE_KEYS.indexOf(settings.textSize || 'md'));
        const size = $('size');
        size.value = index;
        size.style.setProperty('--fill', (index / 3 * 100) + '%');
        size.setAttribute('aria-valuetext', SIZE_WORDS[SIZE_KEYS[index]]);
    }

    // ---------- Tricky words ----------

    function dictionaryEntries() {
        return Object.entries(settings.dictionary || {}).sort((a, b) => a[0].localeCompare(b[0], undefined, { sensitivity: 'base' }));
    }

    function testSaying(key, text, name) {
        if (!text.trim()) return;
        player.play(key, () => V.synthesize(text.trim(), mainVoiceId())).catch(handleServerError);
    }

    function renderDictionary() {
        const rows = dictionaryEntries().map(([word, say]) => {
            const wordInput = el('input', { class: 'lr-input', value: word, 'aria-label': 'Word', spellcheck: false, autocomplete: 'off' });
            const sayInput = el('input', { class: 'lr-input', value: say, 'aria-label': `Say ${word} like`, spellcheck: false, autocomplete: 'off' });
            const hear = el('button', { class: 'lr-hear', type: 'button', 'aria-label': 'Hear ' + word, title: 'Hear ' + word, 'aria-pressed': 'false', 'data-hear': 'word:' + word, 'data-name': word }, [icon('play')]);
            hear.addEventListener('click', () => testSaying('word:' + word, sayInput.value || wordInput.value, word));
            const bin = el('button', { class: 'lr-iconbtn', type: 'button', 'aria-label': 'Remove ' + word, title: 'Remove ' + word }, [icon('trash')]);
            bin.addEventListener('click', () => removeWord(word));
            const commit = () => {
                const newWord = wordInput.value.trim();
                const newSay = sayInput.value.trim();
                if (!newWord) { wordInput.value = word; return; }
                if (newWord === word && newSay === say) return;
                const dictionary = { ...(settings.dictionary || {}) };
                delete dictionary[word];
                dictionary[newWord] = newSay || newWord;
                save({ dictionary }).then(renderDictionary);
            };
            wordInput.addEventListener('change', commit);
            sayInput.addEventListener('change', commit);
            return el('div', { class: 'dict-row', role: 'group', 'aria-label': word }, [wordInput, icon('right'), sayInput, hear, bin]);
        });
        $('dictRows').replaceChildren(...rows);
        $('dictRows').hidden = !rows.length;
    }

    function removeWord(word) {
        const before = { ...(settings.dictionary || {}) };
        const dictionary = { ...before };
        delete dictionary[word];
        save({ dictionary }).then(renderDictionary);
        toast(`“${word}” removed.`, () => save({ dictionary: before }).then(renderDictionary));
    }

    function setupDictionaryAdd() {
        const word = $('newWord'), say = $('newSay');
        const update = () => {
            $('newAddBtn').disabled = !word.value.trim() || !say.value.trim();
            $('newHear').disabled = !say.value.trim() && !word.value.trim();
        };
        word.addEventListener('input', update);
        say.addEventListener('input', update);
        $('newHear').addEventListener('click', () => testSaying('word:new', say.value || word.value));
        $('newHear').dataset.hear = 'word:new';
        $('newHear').dataset.name = 'it';
        $('dictAdd').addEventListener('submit', event => {
            event.preventDefault();
            if (!word.value.trim() || !say.value.trim()) return;
            const dictionary = { ...(settings.dictionary || {}), [word.value.trim()]: say.value.trim() };
            save({ dictionary }).then(saved => {
                if (!saved) return;   // keep what they typed, so they can try again
                word.value = ''; say.value = ''; update();
                renderDictionary();
                word.focus();
            });
        });
    }

    // ---------- Site voices ----------

    function voiceOptions(selectedValue) {
        const select = el('select', { class: 'lr-select' });
        const sorted = voices.slice().sort((a, b) => (a.kind === 'starter') - (b.kind === 'starter') || a.name.localeCompare(b.name));
        const group = (label, items) => {
            if (!items.length) return;
            const og = el('optgroup', { label });
            items.forEach(([value, text]) => og.appendChild(el('option', { value, text })));
            select.appendChild(og);
        };
        group('Voices', sorted.map(v => [v.id, v.name]));
        group('Mixes', mixes.map(m => ['set:' + m.name, m.name]));
        const known = [...select.options].some(o => V.voiceKey(o.value) === V.voiceKey(selectedValue));
        if (!known && selectedValue) select.prepend(el('option', { value: selectedValue, text: V.describeValue(selectedValue, voices, mixes).name }));
        select.value = [...select.options].find(o => V.voiceKey(o.value) === V.voiceKey(selectedValue))?.value || selectedValue;
        return select;
    }

    function renderSites() {
        const entries = Object.entries(settings.siteVoices || {}).sort((a, b) => a[0].localeCompare(b[0]));
        if (!entries.length) {
            $('siteRows').replaceChildren(el('p', { class: 'empty-line', text: 'No site voices yet. Every site uses your main voice.' }));
            return;
        }
        $('siteRows').replaceChildren(...entries.map(([site, value]) => {
            const described = V.describeValue(value, voices, mixes);
            const name = el('div', { class: 'lr-hint', text: described.kind === 'mix' ? `${described.name} (mix)` : described.name });
            const text = el('div', { class: 'lr-grow' }, [el('b', { text: site }), name]);
            const hear = el('button', { class: 'lr-hear', type: 'button', 'aria-label': 'Hear ' + described.name, title: 'Hear ' + described.name, 'aria-pressed': 'false', 'data-hear': 'site:' + site, 'data-name': described.name }, [icon('play')]);
            hear.addEventListener('click', () => hearValue('site:' + site, value));
            const change = el('button', { class: 'lr-btn lr-btn--sm', type: 'button', text: 'Change', 'aria-label': 'Change the voice for ' + site });
            change.addEventListener('click', () => {
                const select = voiceOptions(value);
                select.setAttribute('aria-label', 'Voice for ' + site);
                name.replaceWith(select);
                change.hidden = true;
                select.focus();
                const done = () => {
                    if (select.value && select.value !== value) save({ siteVoices: { ...settings.siteVoices, [site]: select.value } });
                    renderSites();
                };
                select.addEventListener('change', done);
                select.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== select) renderSites(); }, 100));
                select.addEventListener('keydown', e => { if (e.key === 'Escape') renderSites(); });
            });
            const bin = el('button', { class: 'lr-iconbtn', type: 'button', 'aria-label': 'Remove ' + site, title: 'Remove ' + site }, [icon('trash')]);
            bin.addEventListener('click', () => {
                const before = { ...settings.siteVoices };
                const next = { ...before };
                delete next[site];
                save({ siteVoices: next }).then(renderSites);
                toast(`${site} now uses your main voice.`, () => save({ siteVoices: before }).then(renderSites));
            });
            return el('div', { class: 'list-row' }, [el('span', { class: 'lr-avatar', 'aria-hidden': 'true', text: (described.name || '?')[0].toUpperCase() }), text, hear, change, bin]);
        }));
    }

    // ---------- Shortcut ----------

    async function renderShortcut() {
        let shortcut = '';
        try {
            const commands = await chrome.commands.getAll();
            const command = commands.find(c => c.name === 'play-selected-text');
            shortcut = command ? command.shortcut : '';
        } catch (e) { /* ignore */ }
        const caps = $('keycaps');
        if (!shortcut) {
            caps.replaceChildren(el('span', { class: 'lr-hint', text: 'No shortcut is set.' }));
            $('changeKeys').textContent = 'Set one';
            return;
        }
        // Chrome gives "Ctrl+Shift+S" (or "⌃⇧S" on a Mac).
        const keys = shortcut.includes('+') ? shortcut.split('+') : [...shortcut];
        const nodes = [];
        keys.forEach((key, i) => {
            if (i) nodes.push(el('span', { 'aria-hidden': 'true', text: '+' }));
            nodes.push(el('kbd', { text: key }));
        });
        caps.replaceChildren(...nodes);
        caps.setAttribute('aria-label', 'Shortcut: ' + keys.join(' plus '));
    }

    // ---------- Connection ----------

    function setServer(ok) {
        serverOk = ok;
        const dot = $('serverDot');
        dot.className = 'dot ' + (ok === null ? '' : ok ? 'is-ok' : 'is-out');
        $('serverText').textContent = ok === null ? 'Checking…'
            : ok ? 'Lantern is running on this computer.'
            : 'Your lantern has gone out. Open the Lantern app on this computer, then try again.';
        $('serverActions').hidden = ok !== false;
        renderVoiceCount();
    }

    async function checkServer() {
        try {
            await API.health();
            setServer(true);
            const result = await API.listVoices();
            voices = (result && result.voices) || [];
        } catch (error) {
            setServer(false);
            voices = [];
        }
        mixes = await V.loadMixes().catch(() => []);
        renderVoiceCount();
        renderSites();
    }

    function renderConnection() {
        setRadio($('modeSeg'), settings.connectionMode === 'relay' ? 'relay' : 'direct');
        $('addrField').hidden = settings.connectionMode === 'relay';
        $('relayField').hidden = settings.connectionMode !== 'relay';
        if (document.activeElement !== $('addr')) $('addr').value = settings.serverIp || 'localhost';
        if (document.activeElement !== $('relay')) $('relay').value = settings.relayUrl || '';
    }

    // "http://host:8020/" -> "host:8020"; "host" stays "host".
    function cleanAddress(value) {
        return String(value || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || 'localhost';
    }

    async function testConnection() {
        const result = $('testResult');
        result.textContent = 'Testing…';
        try {
            await API.health();
            result.textContent = '✓ It works. Lantern answered.';
            setServer(true);
        } catch (error) {
            result.textContent = 'No answer at that address. Check it, and that the Lantern app is open.';
            setServer(false);
        }
    }

    // ---------- About: version + the hidden Emerald accent ----------

    function setupAbout() {
        const manifest = chrome.runtime.getManifest();
        $('version').textContent = `Free. Private. No account. Version ${manifest.version}`;
        const clicks = [];
        $('aboutLogo').addEventListener('click', event => {
            const now = Date.now();
            clicks.push(now);
            while (clicks.length && now - clicks[0] > 3000) clicks.shift();
            if (clicks.length < 5) return;
            clicks.length = 0;
            const next = settings.accent === 'emerald' ? 'amber' : 'emerald';
            save({ accent: next });
            window.LanternLook.apply({ ...settings, accent: next });
            celebrate(event);
            $('aboutLive').textContent = next === 'emerald' ? 'Emerald lantern on.' : 'Amber lantern back on.';
        });
    }

    function celebrate(event) {
        const logo = $('aboutLogo');
        logo.classList.remove('is-celebrating');
        void logo.offsetWidth;
        logo.classList.add('is-celebrating');
        const flash = el('div', { class: 'flash', 'aria-hidden': 'true' });
        flash.style.setProperty('--x', event.clientX + 'px');
        flash.style.setProperty('--y', event.clientY + 'px');
        document.body.appendChild(flash);
        setTimeout(() => flash.remove(), 1000);
    }

    // ---------- start ----------

    function renderAll() {
        renderHelp();
        renderLook();
        renderDictionary();
        renderSites();
        renderConnection();
    }

    async function init() {
        window.LanternLook.start();
        settings = await S.getSettings();
        buildHelp();
        renderAll();
        setupNav();
        setupAbout();
        setupDictionaryAdd();
        renderShortcut();

        document.querySelectorAll('[data-library]').forEach(button => button.addEventListener('click', () => openLibrary(button.dataset.library)));
        radioGroup($('themeSeg'), value => { save({ theme: value }); setRadio($('themeSeg'), value); window.LanternLook.apply({ ...settings, theme: value }); });
        radioGroup($('fontCards'), value => { save({ readingFont: value }); setRadio($('fontCards'), value); window.LanternLook.apply({ ...settings, readingFont: value }); });
        $('size').addEventListener('input', event => {
            const key = SIZE_KEYS[Number(event.target.value)] || 'md';
            settings.textSize = key;
            renderLook();
            window.LanternLook.apply({ ...settings, textSize: key });
        });
        $('size').addEventListener('change', event => save({ textSize: SIZE_KEYS[Number(event.target.value)] || 'md' }));
        $('changeKeys').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
        radioGroup($('modeSeg'), value => save({ connectionMode: value }).then(() => { renderConnection(); checkServer(); }));
        $('addr').addEventListener('change', () => { const value = cleanAddress($('addr').value); $('addr').value = value; save({ serverIp: value }).then(checkServer); });
        $('relay').addEventListener('change', () => save({ relayUrl: $('relay').value.trim().replace(/\/+$/, '') }).then(checkServer));
        $('testAddr').addEventListener('click', async () => { await save({ serverIp: cleanAddress($('addr').value) }); testConnection(); });
        $('testRelay').addEventListener('click', async () => { await save({ relayUrl: $('relay').value.trim().replace(/\/+$/, '') }); testConnection(); });
        $('resetConn').addEventListener('click', () => {
            const before = { connectionMode: settings.connectionMode, serverIp: settings.serverIp, relayUrl: settings.relayUrl };
            save({ connectionMode: 'direct', serverIp: 'localhost' }).then(() => { renderConnection(); checkServer(); });
            toast('Connection is back to normal.', () => save(before).then(() => { renderConnection(); checkServer(); }));
        });
        $('relight').addEventListener('click', async () => {
            $('relight').setAttribute('aria-busy', 'true');
            await checkServer();
            $('relight').removeAttribute('aria-busy');
        });
        $('hearServerHelp').dataset.hear = 'server-help';
        $('hearServerHelp').addEventListener('click', () => player.say('server-help', $('hearServerHelp').dataset.say));
        document.addEventListener('keydown', event => { if (event.key === 'Escape' && player.current) player.stop(); });

        S.onSettingsChanged(changes => {
            Object.assign(settings, changes);
            if ('userSets' in changes) V.loadMixes().then(list => { mixes = list; renderSites(); });
            const editing = document.activeElement && document.activeElement.closest('#dictRows, #siteRows');
            if (!editing) renderAll(); else { renderHelp(); renderLook(); renderConnection(); }
        });

        setServer(null);
        await checkServer();
        if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    }

    init().catch(error => console.error('[Lantern] Settings failed to start:', error));
})();
