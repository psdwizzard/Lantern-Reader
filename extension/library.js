// Lantern Reader · Voice Library (voices, mixes, and the door to the Add-a-voice wizard).
// Needs ui/settings.js, ui/api.js, ui/hear.js, ui/wav.js and ui/voice-wizard.js.
(function () {
    'use strict';
    const S = window.LanternSettings;
    const Api = window.LanternApi;
    const Hear = window.LanternHear;

    const LANGS = { en: 'English', es: 'Español', fr: 'Français', de: 'Deutsch', it: 'Italiano', pt: 'Português', nl: 'Nederlands' };
    const SEXES = [['female', 'Female'], ['male', 'Male'], ['other', 'Other']];
    const AGES = [['child', 'Child'], ['young', 'Young'], ['adult', 'Adult'], ['older', 'Older']];
    const STYLES = ['Calm', 'Warm', 'Kind', 'Bright', 'Deep', 'Gentle', 'Clear'];
    const ACCENTS = ['American', 'British', 'Scottish', 'Irish', 'Australian', 'Canadian', 'Indian', 'Nigerian', 'South African', 'French', 'Spanish', 'German'];
    const CHIP_LIMIT = 6;
    const SYNC_ITEM_LIMIT = 8000;   // chrome.storage.sync QUOTA_BYTES_PER_ITEM is 8192

    const $ = (sel, el = document) => el.querySelector(sel);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const icon = (name, cls = '') => `<svg class="lr-i ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
    const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
    const styleList = v => String(v.style || '').split(/\s*,\s*/).filter(Boolean);
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

    const state = {
        tab: 'voices',
        voices: [],
        cloning: true,
        status: 'loading',            // loading | ready | down | error
        errorMessage: '',
        search: '',
        filters: { fav: false, kind: new Set(), sex: new Set(), accent: new Set(), language: new Set() },
        expanded: { accent: false, language: false },
        selectedId: null,
        mixKey: null,                 // index in userSets, or 'new'
        mixDraft: null,
        settings: { selectedVoice: '', selectedSet: '', userSets: [], siteVoices: {} }
    };

    const els = {
        grid: $('#grid'), count: $('#count'), chipRows: $('#chip-rows'), search: $('#search'), tools: $('#tools'),
        voicesState: $('#voices-state'), panel: $('#panel'), mixGrid: $('#mix-grid'), mixCount: $('#mix-count'),
        toastDock: $('#toast-dock'), announcer: $('#announcer'), tabVoices: $('#tab-voices'), tabMixes: $('#tab-mixes'),
        viewVoices: $('#view-voices'), viewMixes: $('#view-mixes'), add: $('#add-voice')
    };

    function announce(text) {
        els.announcer.textContent = '';
        setTimeout(() => { els.announcer.textContent = text; }, 30);
    }

    // ------------------------------------------------------------------ toast
    let toastTimer = null, toastRemaining = 0, toastStarted = 0;
    function toast({ iconName = 'check', text, sub = '', action = null, duration = 8000 }) {
        clearTimeout(toastTimer);
        els.toastDock.innerHTML = '';
        const t = document.createElement('div');
        t.className = 'lr-toast';
        t.setAttribute('role', 'status');
        t.innerHTML = `${icon(iconName)}<div class="toast-words"><span>${esc(text)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
        if (action) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'lr-btn lr-btn--sm';
            b.innerHTML = `${action.icon ? icon(action.icon, 'lr-i--sm') : ''}${esc(action.label)}`;
            b.addEventListener('click', () => { dismiss(); action.run(); });
            t.appendChild(b);
        }
        els.toastDock.appendChild(t);
        const dismiss = () => { clearTimeout(toastTimer); if (t.isConnected) t.remove(); };
        const run = ms => { toastRemaining = ms; toastStarted = Date.now(); toastTimer = setTimeout(dismiss, ms); };
        const pause = () => { clearTimeout(toastTimer); toastRemaining -= Date.now() - toastStarted; };
        const resume = () => { if (!t.matches(':hover') && !t.contains(document.activeElement)) run(Math.max(1500, toastRemaining)); };
        t.addEventListener('mouseenter', pause);
        t.addEventListener('focusin', pause);
        t.addEventListener('mouseleave', resume);
        t.addEventListener('focusout', () => setTimeout(resume, 0));
        run(duration);
        return { dismiss };
    }

    // ------------------------------------------------------------------ settings
    async function loadSettings() {
        const s = await S.getSettings(['selectedVoice', 'selectedSet', 'userSets', 'siteVoices']);
        state.settings = { ...s, userSets: cleanSets(s.userSets), siteVoices: s.siteVoices || {} };
    }
    function cleanSets(sets) {
        return (Array.isArray(sets) ? sets : []).filter(m => m && typeof m.name === 'string')
            .map(m => ({ name: m.name, voices: (Array.isArray(m.voices) ? m.voices : []).filter(v => v && v.voice_id).map(v => ({ name: String(v.name || v.voice_id), voice_id: String(v.voice_id) })) }));
    }
    S.onSettingsChanged(changes => {
        let touched = false;
        for (const key of ['selectedVoice', 'selectedSet', 'siteVoices']) if (key in changes) { state.settings[key] = changes[key]; touched = true; }
        if ('userSets' in changes) { state.settings.userSets = cleanSets(changes.userSets); touched = true; }
        if (!touched) return;
        refreshInUse();
        renderMixGrid();
        if (state.tab === 'mixes' && typeof state.mixKey === 'number' && !state.settings.userSets[state.mixKey]) closePanel();
        else if (state.tab === 'mixes' && state.mixKey !== null) updateMixFoot();
        else if (state.tab === 'voices' && state.selectedId) updateVoiceFoot();
    });

    // ------------------------------------------------------------------ data
    async function loadVoices({ quiet = false } = {}) {
        if (!quiet) {
            state.status = 'loading';
            setTimeout(() => { if (state.status === 'loading') renderVoices(); }, 300);
        }
        try {
            const data = await Api.listVoices();
            state.voices = Array.isArray(data.voices) ? data.voices : [];
            state.cloning = data.cloning !== false;
            state.status = 'ready';
        } catch (error) {
            state.status = error.code === 'server_unreachable' ? 'down' : 'error';
            state.errorMessage = error.message;
        }
        if (state.selectedId && !voiceById(state.selectedId)) state.selectedId = null;
        renderChips();
        renderVoices();
        renderMixGrid();
        if (state.tab === 'voices') renderPanel();
        else if (state.mixKey !== null) renderMixPanel();
        return state.status;
    }
    const voiceById = id => state.voices.find(v => v.id === id);

    function sortVoices(list) {
        return list.slice().sort((a, b) =>
            (b.favorite === true) - (a.favorite === true) ||
            (a.kind === 'starter') - (b.kind === 'starter') ||
            a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    }

    function matches(v) {
        const f = state.filters;
        if (f.fav && !v.favorite) return false;
        if (f.kind.size && !f.kind.has(v.kind)) return false;
        if (f.sex.size && !f.sex.has(v.sex)) return false;
        if (f.accent.size && !f.accent.has(String(v.accent || '').trim().toLowerCase())) return false;
        if (f.language.size && !f.language.has(v.language || 'en')) return false;
        const q = state.search.trim().toLowerCase();
        if (q) {
            const hay = [v.name, v.sex, v.accent, v.age, v.style, v.notes, LANGS[v.language] || '', v.kind === 'starter' ? 'starter' : 'yours'].join(' ').toLowerCase();
            if (!q.split(/\s+/).every(word => hay.includes(word))) return false;
        }
        return true;
    }
    const filtersOn = () => { const f = state.filters; return f.fav || f.kind.size || f.sex.size || f.accent.size || f.language.size || state.search.trim(); };

    function badgesHtml(v) {
        const b = [v.kind === 'starter' ? '<span class="lr-badge lr-badge--starter">Starter</span>' : '<span class="lr-badge lr-badge--yours">Yours</span>'];
        if (v.sex) b.push(`<span class="lr-badge">${esc(cap(v.sex))}</span>`);
        if (v.accent) b.push(`<span class="lr-badge">${esc(cap(v.accent))}</span>`);
        if (v.age) b.push(`<span class="lr-badge">${esc(cap(v.age))}</span>`);
        for (const s of styleList(v)) b.push(`<span class="lr-badge">${esc(s)}</span>`);
        if (v.language && v.language !== 'en' && LANGS[v.language]) b.push(`<span class="lr-badge" lang="${esc(v.language)}">${esc(LANGS[v.language])}</span>`);
        return b.join('');
    }

    const isMainVoice = id => !state.settings.selectedSet && state.settings.selectedVoice === id;

    // ------------------------------------------------------------------ chips
    function chip(group, value, label, pressed, extra = '') {
        return `<button type="button" class="lr-chip" data-group="${group}" data-value="${esc(value)}" aria-pressed="${pressed}" ${extra}>${label}</button>`;
    }
    function renderChips() {
        if (state.status !== 'ready') { els.chipRows.innerHTML = ''; return; }
        const f = state.filters, vs = state.voices;
        const show = [];
        if (vs.some(v => v.favorite)) show.push(chip('fav', '1', `${icon('star', 'lr-i--sm')}Favorites`, f.fav));
        if (vs.some(v => v.kind === 'custom')) show.push(chip('kind', 'custom', 'Yours', f.kind.has('custom')));
        if (vs.some(v => v.kind === 'starter')) show.push(chip('kind', 'starter', 'Starter', f.kind.has('starter')));
        for (const [value, label] of SEXES) if (vs.some(v => v.sex === value)) show.push(chip('sex', value, label, f.sex.has(value)));
        const accents = [...new Set(vs.map(v => String(v.accent || '').trim().toLowerCase()).filter(Boolean))].sort();
        const langs = Object.keys(LANGS).filter(code => vs.some(v => (v.language || 'en') === code));
        const row = (group, label, chips) => {
            if (!chips.length) return '';
            const open = state.expanded[group];
            const shown = chips.length > CHIP_LIMIT && !open ? chips.slice(0, CHIP_LIMIT) : chips;
            const more = chips.length > CHIP_LIMIT ? `<button type="button" class="lr-btn lr-btn--ghost lr-btn--sm" data-more="${group}" aria-expanded="${!!open}">${open ? 'Fewer' : `More (${chips.length - CHIP_LIMIT})`}</button>` : '';
            return `<div class="chip-group" role="group" aria-label="${label}"><span class="chip-label" aria-hidden="true">${label}</span>${shown.join('')}${more}</div>`;
        };
        els.chipRows.innerHTML =
            (show.length ? `<div class="chip-group" role="group" aria-label="Show only"><span class="chip-label" aria-hidden="true">Show</span>${show.join('')}</div>` : '') +
            row('accent', 'Accent', accents.map(a => chip('accent', a, esc(cap(a)), f.accent.has(a)))) +
            (langs.length > 1 ? row('language', 'Speaks', langs.map(c => chip('language', c, `<span lang="${c}">${LANGS[c]}</span>`, f.language.has(c)))) : '');
    }
    els.chipRows.addEventListener('click', event => {
        const more = event.target.closest('[data-more]');
        if (more) { state.expanded[more.dataset.more] = !state.expanded[more.dataset.more]; renderChips(); $(`[data-more="${more.dataset.more}"]`, els.chipRows)?.focus(); return; }
        const c = event.target.closest('.lr-chip');
        if (!c) return;
        const { group, value } = c.dataset;
        if (group === 'fav') state.filters.fav = !state.filters.fav;
        else { const set = state.filters[group]; set.has(value) ? set.delete(value) : set.add(value); }
        c.setAttribute('aria-pressed', c.getAttribute('aria-pressed') !== 'true');
        renderVoices();
    });
    let searchTimer = null;
    els.search.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => { state.search = els.search.value; renderVoices(); }, 120);
    });

    function clearFilters() {
        state.search = ''; els.search.value = '';
        const f = state.filters; f.fav = false; f.kind.clear(); f.sex.clear(); f.accent.clear(); f.language.clear();
        renderChips(); renderVoices();
    }

    // ------------------------------------------------------------------ voice cards
    const cardEls = new Map();
    const WAVE = '<div class="wave" aria-hidden="true" hidden>' + '<i></i>'.repeat(20) + '</div>';

    function makeCard(v) {
        const el = document.createElement('article');
        el.className = 'vcard';
        el.setAttribute('role', 'listitem');
        el.dataset.id = v.id;
        el.innerHTML = `
          <div class="vcard-top">
            <button type="button" class="lr-hear lr-hear--lg" data-act="hear" aria-pressed="false">${icon('play')}</button>
            <button type="button" class="lr-iconbtn" data-act="star" aria-pressed="false">${icon('star')}</button>
          </div>
          <button type="button" class="vcard-name" data-act="select"></button>
          ${WAVE}
          <div class="lr-badges"></div>
          <div class="card-error" hidden></div>`;
        cardEls.set(v.id, el);
        updateCard(el, v);
        return el;
    }
    function updateCard(el, v) {
        const hear = $('[data-act="hear"]', el), star = $('[data-act="star"]', el), name = $('.vcard-name', el);
        hear.dataset.label = `Hear ${v.name}`;
        if (hear.getAttribute('aria-pressed') !== 'true' && !hear.hasAttribute('aria-busy')) { hear.setAttribute('aria-label', `Hear ${v.name}`); hear.title = `Hear ${v.name}`; }
        star.setAttribute('aria-pressed', v.favorite ? 'true' : 'false');
        star.setAttribute('aria-label', `Favorite ${v.name}`);
        star.title = v.favorite ? 'Remove from favorites' : 'Add to favorites';
        name.textContent = v.name;
        const inUse = isMainVoice(v.id);
        $('.lr-badges', el).innerHTML = (inUse ? `<span class="in-use">${icon('check', 'lr-i--sm')}Your voice</span>` : '') + badgesHtml(v);
        el.setAttribute('aria-current', state.selectedId === v.id ? 'true' : 'false');
        name.setAttribute('aria-label', `${v.name}. ${[v.kind === 'starter' ? 'Starter' : 'Yours', cap(v.sex), cap(v.accent), cap(v.age), ...styleList(v)].filter(Boolean).join(', ')}${v.favorite ? '. Favorite' : ''}${inUse ? '. Your voice' : ''}`);
    }
    function refreshInUse() {
        for (const v of state.voices) { const el = cardEls.get(v.id); if (el) updateCard(el, v); }
    }

    function addCard(kind) {
        const b = document.createElement('div');
        b.setAttribute('role', 'listitem');
        b.innerHTML = kind === 'voice'
            ? `<button type="button" class="vcard vcard--add" data-act="add"><span class="plus">${icon('plus', 'lr-i--lg')}</span>Add a voice<span class="lr-hint">Yours, or someone you love</span></button>`
            : `<button type="button" class="vcard vcard--add" data-act="new-mix"><span class="plus">${icon('plus', 'lr-i--lg')}</span>Make a mix<span class="lr-hint">A few voices, picked at random</span></button>`;
        return b;
    }
    const addVoiceCard = addCard('voice');

    function stateCard({ kind, title, text, button }) {
        const art = kind === 'down'
            ? `<svg class="unlit-lantern" aria-hidden="true"><use href="#lr-mark"/></svg>`
            : icon(kind === 'error' ? 'warn' : kind === 'loading' ? 'sound' : 'search');
        return `<div class="lr-card lr-empty state" ${kind === 'down' || kind === 'error' ? 'role="alert"' : ''}>${art}<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${button || ''}</div>`;
    }

    function renderVoices() {
        const st = state.status;
        els.tools.hidden = st !== 'ready';
        if (st === 'loading') {
            els.count.textContent = '';
            els.grid.hidden = true;
            els.voicesState.innerHTML = `<div class="lr-card lr-empty state"><span class="lr-spinner" aria-hidden="true"></span><p>Getting your voices…</p></div>`;
            return;
        }
        if (st === 'down' || st === 'error') {
            els.count.textContent = '';
            els.grid.hidden = true;
            els.voicesState.innerHTML = st === 'down'
                ? stateCard({ kind: 'down', title: 'Your lantern has gone out', text: 'Open the Lantern app on this computer. Then light it again.', button: `<button type="button" class="lr-btn lr-btn--primary" data-act="retry">${icon('undo')}Light it again</button>` })
                : stateCard({ kind: 'error', title: 'Something went wrong', text: state.errorMessage, button: `<button type="button" class="lr-btn lr-btn--primary" data-act="retry">Try again</button>` });
            return;
        }
        const focused = document.activeElement;
        const list = sortVoices(state.voices.filter(matches));
        const onlyYours = state.filters.kind.size === 1 && state.filters.kind.has('custom') && !state.voices.some(v => v.kind === 'custom');
        els.count.textContent = filtersOn() ? `${plural(list.length, 'voice', 'voices')} of ${state.voices.length}` : plural(list.length, 'voice', 'voices');
        if (!list.length) {
            els.grid.hidden = true;
            els.voicesState.innerHTML = onlyYours
                ? stateCard({ kind: 'empty', title: 'No voices of your own yet', text: 'Add your voice, or someone you love.', button: `<button type="button" class="lr-btn lr-btn--primary" data-act="add">${icon('plus')}Add a voice</button>` })
                : stateCard({ kind: 'empty', title: 'No voices match', text: 'Try a different word, or show everything.', button: `<button type="button" class="lr-btn" data-act="clear">Show all voices</button>` });
            return;
        }
        els.voicesState.innerHTML = '';
        els.grid.hidden = false;
        const wanted = [addVoiceCard];
        for (const v of list) {
            const el = cardEls.get(v.id) || makeCard(v);
            updateCard(el, v);
            wanted.push(el);
        }
        // Reuse card elements (keeps a playing ▶ playing), reorder only when needed.
        const current = [...els.grid.children];
        if (current.length !== wanted.length || current.some((el, i) => el !== wanted[i])) {
            els.grid.replaceChildren(...wanted);
            if (focused && focused !== document.body && focused.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
        }
        for (const [id, el] of cardEls) if (!voiceById(id)) cardEls.delete(id);
    }

    function showCardError(v, message) {
        const el = cardEls.get(v.id);
        if (!el) return;
        const box = $('.card-error', el);
        box.hidden = false;
        box.innerHTML = `<div class="lr-notice lr-notice--danger" role="alert">${icon('warn')}<div class="lr-stack lr-grow"><div><b>This voice did not load</b>${esc(message || '')}</div>
            <div class="lr-row" style="flex-wrap:wrap"><button type="button" class="lr-btn lr-btn--sm" data-act="hear-retry">Try again</button>${v.kind === 'custom' ? `<button type="button" class="lr-btn lr-btn--sm lr-btn--danger" data-act="delete">Delete</button>` : ''}</div></div></div>`;
    }

    function hearVoice(button, v) {
        const el = cardEls.get(v.id);
        if (el) $('.card-error', el).hidden = true;
        Hear.toggle(button, { key: `voice:${v.id}`, label: `Hear ${v.name}`, load: () => Api.previewVoice(v.id) })
            .catch(error => {
                if (error.code === 'server_unreachable') { state.status = 'down'; renderVoices(); return; }
                showCardError(v, error.message);
                announce(`${v.name} did not load.`);
            });
    }

    document.addEventListener('lantern-hear', event => {
        const { key, state: s } = event.detail;
        if (!key || !key.startsWith('voice:')) return;
        const el = cardEls.get(key.slice(6));
        if (el) $('.wave', el).hidden = s !== 'playing';
    });

    async function toggleFavorite(v) {
        const next = !v.favorite;
        v.favorite = next;
        renderChips();
        renderVoices();
        if (state.selectedId === v.id) syncPanelHead(v);
        announce(next ? `${v.name} added to favorites` : `${v.name} removed from favorites`);
        try {
            const saved = await Api.updateVoice(v.id, { favorite: next });
            Object.assign(v, saved);
        } catch (error) {
            v.favorite = !next;
            renderChips(); renderVoices();
            toast({ iconName: 'warn', text: 'We could not save that.', sub: error.message, duration: 6000 });
        }
    }

    els.grid.addEventListener('click', event => {
        const btn = event.target.closest('[data-act]');
        if (!btn) return;
        const act = btn.dataset.act;
        if (act === 'add') { openWizard(btn); return; }
        const card = btn.closest('.vcard');
        const v = card && voiceById(card.dataset.id);
        if (!v) return;
        if (act === 'hear' || act === 'hear-retry') hearVoice(act === 'hear' ? btn : $('[data-act="hear"]', card), v);
        else if (act === 'star') toggleFavorite(v);
        else if (act === 'select') selectVoice(v.id);
        else if (act === 'delete') deleteVoice(v);
    });
    els.voicesState.addEventListener('click', async event => {
        const btn = event.target.closest('[data-act]');
        if (!btn) return;
        if (btn.dataset.act === 'retry') {
            btn.setAttribute('aria-busy', 'true');
            const result = await loadVoices({ quiet: true });
            if (result === 'ready') announce('The lantern is lit again.');
            else { const again = $('[data-act="retry"]', els.voicesState); if (again) again.focus(); }
        } else if (btn.dataset.act === 'clear') { clearFilters(); els.search.focus(); }
        else if (btn.dataset.act === 'add') openWizard(btn);
    });

    // ------------------------------------------------------------------ panel (voice)
    let saveTimer = null, pending = {}, savedTimer = null;
    const narrow = () => window.matchMedia('(max-width: 980px)').matches;

    function openSheet() {
        if (!narrow()) return;
        els.panel.classList.add('is-open');
        document.body.classList.add('sheet-open');
        const h = $('h2', els.panel);
        if (h) { h.tabIndex = -1; h.focus(); }
    }
    let panelOpener = null;
    function closePanel() {
        flushSave();
        const wasSheet = els.panel.classList.contains('is-open');
        els.panel.classList.remove('is-open');
        document.body.classList.remove('sheet-open');
        if (state.tab === 'voices') { state.selectedId = null; refreshInUse(); renderPanel(); }
        else { state.mixKey = null; state.mixDraft = null; renderMixGrid(); renderMixPanel(); }
        if (wasSheet && panelOpener && panelOpener.isConnected) panelOpener.focus();
    }

    function selectVoice(id) {
        flushSave();
        panelOpener = document.activeElement;
        state.selectedId = id;
        refreshInUse();
        renderPanel();
        openSheet();
    }

    function seg(id, label, options, value, disabled) {
        return `<div class="lr-field"><span class="lr-label" id="${id}-l">${label}</span>
          <div class="lr-seg" role="radiogroup" aria-labelledby="${id}-l" data-field="${id}" ${disabled ? 'aria-disabled="true"' : ''}>
          ${options.map(([v, l], i) => {
              const on = v === value;
              const focusable = on || (!value && i === 0);
              return `<button type="button" role="radio" data-value="${v}" aria-checked="${on}" tabindex="${focusable ? 0 : -1}" ${disabled ? 'disabled' : ''}>${l}</button>`;
          }).join('')}</div></div>`;
    }

    function renderPanel() {
        if (state.tab !== 'voices') return;
        const v = state.selectedId && voiceById(state.selectedId);
        if (!v) {
            els.panel.setAttribute('aria-label', 'Voice details');
            els.panel.classList.remove('is-open');
            document.body.classList.remove('sheet-open');
            els.panel.innerHTML = `<div class="panel-empty"><svg aria-hidden="true"><use href="#lr-mark"/></svg><p>Pick a voice to see its details.</p></div>`;
            return;
        }
        const starter = v.kind === 'starter';
        const ro = starter ? 'readonly aria-readonly="true"' : '';
        const styles = styleList(v).map(s => s.toLowerCase());
        els.panel.setAttribute('aria-label', `${v.name} details`);
        els.panel.innerHTML = `
          <div class="panel-head">
            <button type="button" class="lr-hear lr-hear--lg" data-act="hear" aria-pressed="false" aria-label="Hear ${esc(v.name)}" title="Hear ${esc(v.name)}">${icon('play')}</button>
            <div class="lr-grow"><h2 id="p-name">${esc(v.name)}</h2><span class="saved" role="status" aria-live="polite"></span></div>
            <button type="button" class="lr-iconbtn" data-act="close" aria-label="Close details" title="Close">${icon('x')}</button>
          </div>
          <div class="panel-body">
            <div class="lr-field"><label class="lr-label" for="f-name">Name</label>
              <input id="f-name" class="lr-input" data-field="name" value="${esc(v.name)}" maxlength="60" autocomplete="off" ${ro} aria-describedby="f-name-err">
              <div class="lr-error" id="f-name-err" hidden>${icon('warn', 'lr-i--sm')}Please give this voice a name.</div></div>
            ${seg('sex', 'Sounds like', SEXES, v.sex, starter)}
            ${seg('age', 'Age', AGES, v.age, starter)}
            <div class="lr-field"><label class="lr-label" for="f-accent">Accent</label>
              <input id="f-accent" class="lr-input" data-field="accent" value="${esc(v.accent)}" list="accent-list" placeholder="${starter ? '' : 'Like: Irish'}" maxlength="40" autocomplete="off" ${ro}>
              <datalist id="accent-list">${ACCENTS.map(a => `<option value="${a}">`).join('')}</datalist></div>
            <div class="lr-field"><span class="lr-label" id="f-style-l">Style <span class="lr-hint">(pick up to 2)</span></span>
              <div class="lr-chips" role="group" aria-labelledby="f-style-l" data-field="style" ${starter ? 'aria-disabled="true"' : ''}>
              ${STYLES.map(s => `<button type="button" class="lr-chip" data-value="${s}" aria-pressed="${styles.includes(s.toLowerCase())}" ${starter ? 'disabled' : ''}>${s}</button>`).join('')}</div></div>
            <div class="lr-field"><label class="lr-label" for="f-lang">Speaks</label>
              <select id="f-lang" class="lr-select" data-field="language" ${starter ? 'disabled' : ''}>
              ${Object.entries(LANGS).map(([c, l]) => `<option value="${c}" lang="${c}" ${c === (v.language || 'en') ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
            <div class="lr-field"><label class="lr-label" for="f-notes">Notes</label>
              <textarea id="f-notes" class="lr-textarea" data-field="notes" placeholder="${starter ? '' : 'Anything you want to remember'}" maxlength="500" ${ro}>${esc(v.notes)}</textarea></div>
          </div>
          <div class="panel-foot"></div>`;
        updateVoiceFoot();
    }

    function updateVoiceFoot() {
        const v = state.selectedId && voiceById(state.selectedId);
        const foot = $('.panel-foot', els.panel);
        if (!v || !foot) return;
        const inUse = isMainVoice(v.id);
        const use = inUse
            ? `<button type="button" class="lr-btn lr-btn--block" data-act="use" aria-disabled="true">${icon('check')}Your voice</button>`
            : `<button type="button" class="lr-btn lr-btn--primary lr-btn--block" data-act="use">${icon('check')}Use this voice</button>`;
        if (v.kind === 'starter') {
            foot.className = 'panel-foot panel-foot--one';
            foot.innerHTML = `${use}<p class="lr-hint">Starter voices can’t be changed or deleted. You can still star them.</p>`;
        } else {
            foot.className = 'panel-foot';
            foot.innerHTML = `${use}<button type="button" class="lr-btn lr-btn--danger" data-act="delete">${icon('trash')}Delete</button>`;
        }
    }

    function syncPanelHead(v) {
        const h = $('#p-name', els.panel);
        if (h) h.textContent = v.name || ' ';
    }

    function showSaved(kind, text) {
        const el = $('.saved', els.panel);
        if (!el) return;
        clearTimeout(savedTimer);
        el.classList.toggle('is-error', kind === 'error');
        el.classList.toggle('is-on', kind !== 'hide');
        el.innerHTML = kind === 'saving' ? 'Saving…' : kind === 'error' ? `${icon('warn', 'lr-i--sm')}${esc(text || 'Not saved. Try again.')}` : kind === 'hide' ? '' : `${icon('check', 'lr-i--sm')}${esc(text || 'Saved')}`;
    }

    function queueSave(changes, now = false) {
        Object.assign(pending, changes);
        clearTimeout(saveTimer);
        saveTimer = setTimeout(flushSave, now ? 0 : 600);
    }
    async function flushSave() {
        clearTimeout(saveTimer);
        const id = state.selectedId;
        const changes = pending;
        pending = {};
        if (!id || !Object.keys(changes).length) return;
        const v = voiceById(id);
        if (!v || v.kind === 'starter') return;
        if ('name' in changes && !String(changes.name).trim()) delete changes.name;
        if (!Object.keys(changes).length) return;
        if (state.selectedId === id) showSaved('saving');
        try {
            const saved = await Api.updateVoice(id, changes);
            Object.assign(v, saved);
            const el = cardEls.get(id);
            if (el) updateCard(el, v);
            renderChips();
            if ('name' in changes) renderVoices();
            if (state.selectedId === id) showSaved('ok');
        } catch (error) {
            Object.assign(pending, changes);
            if (state.selectedId === id) showSaved('error', error.code === 'server_unreachable' ? 'Not saved. The lantern has gone out.' : 'Not saved. Try again.');
        }
    }

    function moveRadio(group, button) {
        for (const b of group.querySelectorAll('[role="radio"]')) { const on = b === button; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }
    }

    els.panel.addEventListener('input', event => {
        if (state.tab !== 'voices') return;
        const f = event.target.dataset.field;
        if (!f || event.target.readOnly || event.target.disabled) return;
        const value = event.target.value;
        if (f === 'name') {
            const bad = !value.trim();
            event.target.setAttribute('aria-invalid', bad);
            $('#f-name-err', els.panel).hidden = !bad;
            syncPanelHead({ name: value.trim() });
            if (bad) return;
            queueSave({ name: value.trim() });
        } else if (f === 'language') {
            queueSave({ language: value }, true);
        } else {
            queueSave({ [f]: value });
        }
    });
    els.panel.addEventListener('focusout', event => {
        if (state.tab === 'voices' && event.target.dataset && event.target.dataset.field) flushSave();
    });
    els.panel.addEventListener('keydown', event => {
        const radio = event.target.closest('[role="radio"]');
        if (!radio) return;
        const group = radio.parentElement;
        const items = [...group.querySelectorAll('[role="radio"]:not(:disabled)')];
        const i = items.indexOf(radio);
        let next = null;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = items[(i + 1) % items.length];
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = items[(i - 1 + items.length) % items.length];
        else if (event.key === 'Home') next = items[0];
        else if (event.key === 'End') next = items[items.length - 1];
        if (!next) return;
        event.preventDefault();
        next.focus();
        next.click();
    });
    els.panel.addEventListener('click', event => {
        const btn = event.target.closest('button');
        if (!btn || !els.panel.contains(btn)) return;
        if (state.tab === 'mixes') { mixPanelClick(btn); return; }
        const v = state.selectedId && voiceById(state.selectedId);
        if (!v) return;
        const act = btn.dataset.act;
        if (act === 'close') { closePanel(); return; }
        if (act === 'hear') { hearVoice(btn, v); return; }
        if (act === 'use') { if (btn.getAttribute('aria-disabled') !== 'true') useVoice(v); return; }
        if (act === 'delete') { deleteVoice(v); return; }
        if (v.kind === 'starter') return;
        if (btn.getAttribute('role') === 'radio') {
            const group = btn.closest('[data-field]');
            moveRadio(group, btn);
            queueSave({ [group.dataset.field]: btn.dataset.value }, true);
            return;
        }
        if (btn.classList.contains('lr-chip')) {
            const group = btn.closest('[data-field="style"]');
            const on = btn.getAttribute('aria-pressed') !== 'true';
            if (on) {
                const pressed = [...group.querySelectorAll('.lr-chip[aria-pressed="true"]')];
                // Up to 2: the oldest pick makes way for the new one.
                pressed.sort((a, b) => (a.dataset.at || 0) - (b.dataset.at || 0));
                while (pressed.length >= 2) pressed.shift().setAttribute('aria-pressed', 'false');
                btn.dataset.at = Date.now();
            }
            btn.setAttribute('aria-pressed', on);
            const picked = [...group.querySelectorAll('.lr-chip[aria-pressed="true"]')].map(b => b.dataset.value);
            queueSave({ style: picked.join(', ') }, true);
        }
    });

    async function useVoice(v) {
        await S.setSettings({ selectedVoice: v.id, selectedSet: '' });
        state.settings.selectedVoice = v.id; state.settings.selectedSet = '';
        refreshInUse(); updateVoiceFoot(); renderMixGrid();
        toast({ text: `${v.name} is now your voice.` });
        const use = $('[data-act="use"]', els.panel);
        if (use) use.focus();
    }

    // The voice to fall back to when the main voice is deleted.
    function fallbackVoice(excludeId) {
        const rest = sortVoices(state.voices.filter(x => x.id !== excludeId));
        return rest.find(x => x.favorite) || rest.find(x => x.kind === 'starter') || rest[0] || null;
    }

    async function deleteVoice(v) {
        if (Hear.playingKey() === `voice:${v.id}`) Hear.stop();
        flushSave();
        const el = cardEls.get(v.id);
        if (el) el.classList.add('vcard--leaving');
        let trashId;
        try {
            ({ trash_id: trashId } = await Api.deleteVoice(v.id));
        } catch (error) {
            if (el) el.classList.remove('vcard--leaving');
            toast({ iconName: 'warn', text: 'We could not delete that voice.', sub: error.message, duration: 6000 });
            return;
        }
        const before = await S.getSettings(['selectedVoice', 'siteVoices', 'userSets']);
        const changes = {};
        let sub = '';
        if (before.selectedVoice === v.id) {
            const fb = fallbackVoice(v.id);
            changes.selectedVoice = fb ? fb.id : '';
            if (fb) sub = `Lantern will use ${fb.name} for now.`;
        }
        const sites = { ...(before.siteVoices || {}) };
        let siteHit = false;
        for (const [site, id] of Object.entries(sites)) if (id === v.id) { delete sites[site]; siteHit = true; }
        if (siteHit) { changes.siteVoices = sites; sub = (sub ? sub + ' ' : '') + 'Sites that used it now use your main voice.'; }
        const sets = cleanSets(before.userSets);
        if (sets.some(m => m.voices.some(x => x.voice_id === v.id))) changes.userSets = sets.map(m => ({ ...m, voices: m.voices.filter(x => x.voice_id !== v.id) }));
        if (Object.keys(changes).length) await S.setSettings(changes);

        const wasSelected = state.selectedId === v.id;
        state.voices = state.voices.filter(x => x.id !== v.id);
        cardEls.delete(v.id);
        if (wasSelected) { state.selectedId = null; els.panel.classList.remove('is-open'); document.body.classList.remove('sheet-open'); renderPanel(); }
        renderChips(); renderVoices();
        if (wasSelected || document.activeElement === document.body) (els.grid.querySelector('.vcard-name') || els.search).focus({ preventScroll: true });

        toast({
            iconName: 'trash', text: `“${v.name}” deleted`, sub,
            action: { label: 'Undo', icon: 'undo', run: () => undoDelete(v, trashId, before, Object.keys(changes)) }
        });
    }

    async function undoDelete(v, trashId, before, keys) {
        try {
            const restored = await Api.restoreVoice(trashId);
            const swap = id => (id === v.id ? restored.id : id);
            const back = {};
            if (keys.includes('selectedVoice')) back.selectedVoice = swap(before.selectedVoice);
            if (keys.includes('siteVoices')) back.siteVoices = Object.fromEntries(Object.entries(before.siteVoices || {}).map(([s, id]) => [s, swap(id)]));
            if (keys.includes('userSets')) back.userSets = cleanSets(before.userSets).map(m => ({ ...m, voices: m.voices.map(x => ({ ...x, voice_id: swap(x.voice_id) })) }));
            if (Object.keys(back).length) await S.setSettings(back);
            await loadVoices({ quiet: true });
            if (state.tab === 'voices') selectVoice(restored.id);
            toast({ iconName: 'undo', text: `“${restored.name}” is back.`, duration: 5000 });
        } catch (error) {
            toast({ iconName: 'warn', text: 'We could not bring it back.', sub: error.message, duration: 8000 });
        }
    }

    // ------------------------------------------------------------------ mixes
    const mixes = () => state.settings.userSets;
    const initial = name => (String(name || '?').trim().charAt(0) || '?').toUpperCase();
    const voiceName = id => (voiceById(id) || {}).name;

    function renderMixGrid() {
        const list = mixes();
        els.mixCount.textContent = plural(list.length, 'mix', 'mixes');
        const cards = [addCard('mix')];
        list.forEach((m, i) => {
            const inUse = state.settings.selectedSet === m.name;
            const el = document.createElement('article');
            el.className = 'vcard';
            el.setAttribute('role', 'listitem');
            el.dataset.mix = i;
            el.setAttribute('aria-current', state.mixKey === i ? 'true' : 'false');
            const faces = m.voices.slice(0, 4).map(x => `<span class="lr-avatar">${esc(initial(voiceName(x.voice_id) || x.name))}</span>`).join('');
            el.innerHTML = `
              <div class="vcard-top">
                <button type="button" class="lr-hear lr-hear--lg" data-act="mix-hear" aria-pressed="false" aria-label="Hear a voice from ${esc(m.name)}" title="Hear a voice from ${esc(m.name)}" ${m.voices.length ? '' : 'disabled'}>${icon('play')}</button>
                <div class="stack" aria-hidden="true">${faces}</div>
              </div>
              <button type="button" class="vcard-name" data-act="mix-select">${esc(m.name)}</button>
              <div class="mix-meta">${plural(m.voices.length, 'voice', 'voices')}${inUse ? ` · <span class="in-use">${icon('check', 'lr-i--sm')}In use</span>` : ''}</div>`;
            cards.push(el);
        });
        if (state.mixKey === 'new') {
            const d = state.mixDraft || { name: '', voices: [] };
            const el = document.createElement('article');
            el.className = 'vcard';
            el.setAttribute('role', 'listitem');
            el.setAttribute('aria-current', 'true');
            el.innerHTML = `<div class="vcard-top"><span class="lr-hear lr-hear--lg" aria-hidden="true" style="opacity:.4">${icon('play')}</span></div><button type="button" class="vcard-name" data-act="mix-select-new">${esc(d.name || 'New mix')}</button><div class="mix-meta">Not saved yet</div>`;
            cards.push(el);
        }
        const focusedAct = document.activeElement && els.mixGrid.contains(document.activeElement) ? [document.activeElement.dataset.act, document.activeElement.closest('[data-mix]')?.dataset.mix] : null;
        els.mixGrid.replaceChildren(...cards);
        if (focusedAct) {
            const again = focusedAct[1] != null ? els.mixGrid.querySelector(`[data-mix="${focusedAct[1]}"] [data-act="${focusedAct[0]}"]`) : els.mixGrid.querySelector(`[data-act="${focusedAct[0]}"]`);
            if (again) again.focus({ preventScroll: true });
        }
    }

    function hearMix(button, m) {
        const pick = m.voices[Math.floor(Math.random() * m.voices.length)];
        if (!pick) return;
        const name = voiceName(pick.voice_id) || pick.name;
        Hear.toggle(button, { key: `mix:${m.name}`, label: `Hear a voice from ${m.name}`, load: () => Api.previewVoice(pick.voice_id) })
            .then(() => {}, error => toast({ iconName: 'warn', text: `${name} did not load.`, sub: error.message, duration: 6000 }));
        announce(`Playing ${name}`);
    }

    els.mixGrid.addEventListener('click', event => {
        const btn = event.target.closest('[data-act]');
        if (!btn) return;
        const act = btn.dataset.act;
        if (act === 'new-mix') { panelOpener = btn; state.mixKey = 'new'; state.mixDraft = { name: '', voices: [] }; renderMixGrid(); renderMixPanel(); openSheet(); $('#m-name', els.panel)?.focus(); return; }
        if (act === 'mix-select-new') return;
        const card = btn.closest('[data-mix]');
        if (!card) return;
        const i = Number(card.dataset.mix), m = mixes()[i];
        if (!m) return;
        if (act === 'mix-hear') hearMix(btn, m);
        else if (act === 'mix-select') { panelOpener = btn; state.mixKey = i; state.mixDraft = null; renderMixGrid(); renderMixPanel(); openSheet(); }
    });

    const currentMix = () => (state.mixKey === 'new' ? state.mixDraft : mixes()[state.mixKey]);

    function renderMixPanel() {
        if (state.tab !== 'mixes') return;
        const m = state.mixKey !== null && currentMix();
        if (!m) {
            els.panel.setAttribute('aria-label', 'Mix details');
            els.panel.innerHTML = `<div class="panel-empty"><svg aria-hidden="true"><use href="#lr-mark"/></svg><p>Pick a mix to see its voices. Or make a new one.</p></div>`;
            return;
        }
        const chosen = new Set(m.voices.map(x => x.voice_id));
        const known = sortVoices(state.voices);
        const missing = m.voices.filter(x => !voiceById(x.voice_id));
        const row = (id, name, hint) => `<li class="tick"><label><input type="checkbox" class="box" data-voice="${esc(id)}" ${chosen.has(id) ? 'checked' : ''}><span>${esc(name)}</span>${hint ? `<span class="lr-hint">${esc(hint)}</span>` : ''}</label>
            ${voiceById(id) ? `<button type="button" class="lr-hear" data-act="tick-hear" data-voice="${esc(id)}" aria-pressed="false" aria-label="Hear ${esc(name)}" title="Hear ${esc(name)}">${icon('play')}</button>` : ''}</li>`;
        let list;
        if (state.status === 'down') list = `<div class="lr-notice lr-notice--warn" role="status">${icon('warn')}<div><b>Your lantern has gone out</b>Light it again to see all your voices.</div></div>`;
        else if (state.status !== 'ready') list = `<p class="lr-hint">Getting your voices…</p>`;
        else list = `<ul class="ticks" aria-labelledby="m-voices-l">${known.map(v => row(v.id, v.name, v.kind === 'starter' ? 'Starter' : 'Yours')).join('')}${missing.map(x => row(x.voice_id, x.name, 'Not on this computer')).join('')}</ul>`;
        els.panel.setAttribute('aria-label', `${m.name || 'New mix'} details`);
        els.panel.innerHTML = `
          <div class="panel-head">
            <span class="stack" aria-hidden="true"><span class="lr-avatar">${icon('mix')}</span></span>
            <div class="lr-grow"><h2 id="p-name">${esc(m.name || 'New mix')}</h2><span class="saved" role="status" aria-live="polite"></span></div>
            <button type="button" class="lr-iconbtn" data-act="close" aria-label="Close details" title="Close">${icon('x')}</button>
          </div>
          <div class="panel-body">
            <div class="lr-field"><label class="lr-label" for="m-name">Name</label>
              <input id="m-name" class="lr-input" value="${esc(m.name)}" maxlength="40" placeholder="Like: Bedtime voices" autocomplete="off" aria-describedby="m-name-err">
              <div class="lr-error" id="m-name-err" hidden></div></div>
            <div class="lr-field"><span class="lr-label" id="m-voices-l">Voices in this mix</span>
              <p class="lr-hint" id="m-count">${plural(m.voices.length, 'voice', 'voices')} picked. Pick at least 2.</p>
              ${list}</div>
          </div>
          <div class="panel-foot"></div>`;
        updateMixFoot();
    }

    function updateMixFoot() {
        const foot = $('.panel-foot', els.panel);
        const m = currentMix();
        if (!foot || !m) return;
        const saved = state.mixKey !== 'new';
        const inUse = saved && state.settings.selectedSet === m.name;
        const use = inUse
            ? `<button type="button" class="lr-btn lr-btn--block" data-act="mix-use" aria-disabled="true">${icon('check')}In use</button>`
            : `<button type="button" class="lr-btn lr-btn--primary lr-btn--block" data-act="mix-use" ${saved ? '' : 'disabled aria-describedby="mix-why"'}>${icon('check')}Use this mix</button>`;
        foot.className = 'panel-foot';
        foot.innerHTML = `${use}<button type="button" class="lr-btn lr-btn--danger" data-act="mix-delete">${icon('trash')}${saved ? 'Delete' : 'Cancel'}</button>
            ${saved ? '' : '<p class="lr-hint" id="mix-why">Give it a name and pick 2 voices to save it.</p>'}`;
    }

    // Write the mix being edited back to settings. Returns an error message or ''.
    async function saveMix() {
        const m = currentMix();
        if (!m) return '';
        const name = m.name.trim();
        const all = mixes();
        if (!name) return 'Please give this mix a name.';
        if (all.some((x, i) => i !== state.mixKey && x.name.trim().toLowerCase() === name.toLowerCase())) return `You already have a mix called “${name}”.`;
        if (m.voices.length < 2) return '';
        const next = all.map(x => ({ name: x.name, voices: x.voices.slice() }));
        const clean = { name, voices: m.voices.map(x => ({ name: voiceName(x.voice_id) || x.name, voice_id: x.voice_id })) };
        let oldName = null;
        if (state.mixKey === 'new') next.push(clean);
        else { oldName = next[state.mixKey].name; next[state.mixKey] = clean; }
        if (JSON.stringify(next).length > SYNC_ITEM_LIMIT) return 'That is more mixes than Chrome can sync. Remove a mix or some voices first.';
        const changes = { userSets: next };
        if (oldName && oldName !== name) {
            if (state.settings.selectedSet === oldName) changes.selectedSet = name;
            const sites = { ...(state.settings.siteVoices || {}) };
            let hit = false;
            for (const [s, val] of Object.entries(sites)) if (val === `set:${oldName}`) { sites[s] = `set:${name}`; hit = true; }
            if (hit) changes.siteVoices = sites;
        }
        try {
            await S.setSettings(changes);
        } catch (error) {
            return 'We could not save this mix. ' + (error.message || '');
        }
        Object.assign(state.settings, changes, { userSets: next });
        if (state.mixKey === 'new') { state.mixKey = next.length - 1; state.mixDraft = null; updateMixFoot(); }
        renderMixGrid();
        return '';
    }

    let mixTimer = null;
    async function queueMixSave(now) {
        clearTimeout(mixTimer);
        mixTimer = setTimeout(async () => {
            const m = currentMix();
            if (!m) return;
            const err = await saveMix();
            const errEl = $('#m-name-err', els.panel), input = $('#m-name', els.panel);
            const nameErr = err && /name|called/.test(err);
            if (errEl) { errEl.hidden = !nameErr; errEl.innerHTML = nameErr ? `${icon('warn', 'lr-i--sm')}${esc(err)}` : ''; }
            if (input) input.setAttribute('aria-invalid', nameErr ? 'true' : 'false');
            if (err && !nameErr) showSaved('error', err);
            else if (err) showSaved('hide');
            else if (m.voices.length < 2) showSaved('hide');
            else showSaved('ok');
        }, now ? 0 : 600);
    }

    els.panel.addEventListener('input', event => {
        if (state.tab !== 'mixes') return;
        const m = currentMix();
        if (!m) return;
        if (event.target.id === 'm-name') {
            m.name = event.target.value;
            $('#p-name', els.panel).textContent = m.name.trim() || 'New mix';
            queueMixSave(false);
        }
    });
    els.panel.addEventListener('change', event => {
        if (state.tab !== 'mixes') return;
        const box = event.target.closest('.box');
        const m = currentMix();
        if (!box || !m) return;
        const id = box.dataset.voice;
        if (box.checked) { if (!m.voices.some(x => x.voice_id === id)) m.voices.push({ voice_id: id, name: voiceName(id) || id }); }
        else m.voices = m.voices.filter(x => x.voice_id !== id);
        $('#m-count', els.panel).textContent = `${plural(m.voices.length, 'voice', 'voices')} picked. Pick at least 2.`;
        if (m.voices.length < 2 && state.mixKey !== 'new') { showSaved('error', 'A mix needs at least 2 voices.'); return; }
        queueMixSave(true);
    });

    async function mixPanelClick(btn) {
        const act = btn.dataset.act;
        const m = currentMix();
        if (act === 'close') { closePanel(); return; }
        if (!m) return;
        if (act === 'tick-hear') {
            const id = btn.dataset.voice, v = voiceById(id);
            if (v) hearVoice(btn, v);
        } else if (act === 'mix-use') {
            if (btn.getAttribute('aria-disabled') === 'true' || btn.disabled) return;
            await S.setSettings({ selectedSet: m.name, selectedVoice: '' });
            state.settings.selectedSet = m.name; state.settings.selectedVoice = '';
            renderMixGrid(); updateMixFoot(); refreshInUse();
            toast({ text: `Lantern will now read with “${m.name}”.`, sub: 'It picks one of its voices each time.' });
            $('[data-act="mix-use"]', els.panel)?.focus();
        } else if (act === 'mix-delete') {
            if (state.mixKey === 'new') { closePanel(); return; }
            const before = { userSets: mixes().map(x => ({ ...x, voices: x.voices.slice() })), selectedSet: state.settings.selectedSet, siteVoices: { ...(state.settings.siteVoices || {}) } };
            const changes = { userSets: mixes().filter((_, i) => i !== state.mixKey) };
            if (state.settings.selectedSet === m.name) changes.selectedSet = '';
            const sites = { ...before.siteVoices };
            let hit = false;
            for (const [s, val] of Object.entries(sites)) if (val === `set:${m.name}`) { delete sites[s]; hit = true; }
            if (hit) changes.siteVoices = sites;
            if (changes.selectedSet === '' && !state.settings.selectedVoice) {
                const fb = fallbackVoice(null);
                if (fb) changes.selectedVoice = fb.id;
            }
            await S.setSettings(changes);
            Object.assign(state.settings, changes);
            state.mixKey = null;
            els.panel.classList.remove('is-open'); document.body.classList.remove('sheet-open');
            renderMixGrid(); renderMixPanel();
            els.mixGrid.querySelector('[data-act="new-mix"]').focus();
            toast({
                iconName: 'trash', text: `“${m.name}” deleted`, sub: hit ? 'Sites that used it now use your main voice.' : '',
                action: { label: 'Undo', icon: 'undo', run: async () => { await S.setSettings(before); Object.assign(state.settings, before); renderMixGrid(); toast({ iconName: 'undo', text: `“${m.name}” is back.`, duration: 5000 }); } }
            });
        }
    }

    // ------------------------------------------------------------------ tabs
    function setTab(tab, { focus = false, fromHash = false } = {}) {
        if (state.tab === tab) return;
        flushSave();
        state.tab = tab;
        const voices = tab === 'voices';
        els.tabVoices.setAttribute('aria-selected', voices); els.tabVoices.tabIndex = voices ? 0 : -1;
        els.tabMixes.setAttribute('aria-selected', !voices); els.tabMixes.tabIndex = voices ? -1 : 0;
        els.viewVoices.hidden = !voices; els.viewMixes.hidden = voices;
        els.panel.classList.remove('is-open'); document.body.classList.remove('sheet-open');
        if (voices) { state.mixKey = null; state.mixDraft = null; renderPanel(); }
        else { state.selectedId = null; refreshInUse(); renderMixGrid(); renderMixPanel(); }
        if (focus) (voices ? els.tabVoices : els.tabMixes).focus();
        if (!fromHash) history.replaceState(null, '', voices ? location.pathname : '#mixes');
    }
    for (const tab of [els.tabVoices, els.tabMixes]) {
        tab.addEventListener('click', () => setTab(tab === els.tabVoices ? 'voices' : 'mixes'));
        tab.addEventListener('keydown', event => {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                const to = event.key === 'Home' ? 'voices' : event.key === 'End' ? 'mixes' : (state.tab === 'voices' ? 'mixes' : 'voices');
                setTab(to, { focus: true });
            }
        });
    }
    $('#say-mixes').addEventListener('click', event => Hear.speak('A mix is a group of voices. Each time you press play, Lantern picks one of them.', { button: event.currentTarget, label: 'Hear what a mix is' }));

    // ------------------------------------------------------------------ wizard
    function openWizard(opener) {
        if (!window.LanternWizard) return;
        window.LanternWizard.open({
            opener: opener || els.add,
            cloning: state.status === 'ready' ? state.cloning : true,
            toast,
            async onSaved(voice) {
                await loadVoices({ quiet: true });
                if (state.tab !== 'voices') setTab('voices');
                clearFilters();
                state.selectedId = voice.id;
                refreshInUse();
                renderPanel();
            },
            async onRemoved() {
                state.selectedId = null;
                await loadVoices({ quiet: true });
            },
            async onDone(voice, { used } = {}) {
                if (used) { await loadSettings(); refreshInUse(); updateVoiceFoot(); }
                const v = voiceById(voice.id) || voice;
                const el = cardEls.get(v.id);
                if (el) { el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); $('.vcard-name', el).focus({ preventScroll: true }); }
                if (used) toast({ text: `“${v.name}” is ready. It is now your voice.` });
                else toast({ text: `“${v.name}” is ready.`, action: { label: 'Use this voice', icon: 'check', run: () => useVoice(v) } });
            },
            async onCloningChanged(cloning) {
                state.cloning = cloning;
                await loadVoices({ quiet: true });
            }
        });
    }
    els.add.addEventListener('click', () => openWizard(els.add));

    // ------------------------------------------------------------------ keys + hash
    document.addEventListener('keydown', event => {
        if (event.altKey && (event.key === 'r' || event.key === 'R' || event.code === 'KeyR')) {
            event.preventDefault();
            if (Hear.isPlaying()) { Hear.stop(); return; }
            const btn = $('.panel-head [data-act="hear"]', els.panel) || (state.selectedId && $('[data-act="hear"]', cardEls.get(state.selectedId) || document.createElement('i')));
            if (btn) btn.click();
        }
        if (event.key === 'Escape' && !event.lanternStoppedSound && els.panel.classList.contains('is-open') && !document.querySelector('dialog[open]')) closePanel();
    });
    window.addEventListener('resize', () => { if (!narrow()) { els.panel.classList.remove('is-open'); document.body.classList.remove('sheet-open'); } });

    function readHash() {
        const h = location.hash.replace('#', '');
        if (h === 'mixes') setTab('mixes', { fromHash: true });
        else if (h === 'voices' || h === '') setTab('voices', { fromHash: true });
        if (h === 'add') { history.replaceState(null, '', location.pathname); openWizard(els.add); }
    }
    window.addEventListener('hashchange', readHash);

    // ------------------------------------------------------------------ start
    (async function start() {
        if (window.LanternLook) window.LanternLook.start().catch(() => {});
        await loadSettings();
        renderPanel();
        renderMixGrid();
        const loading = loadVoices();
        if (location.hash === '#mixes') setTab('mixes', { fromHash: true });
        await loading;
        if (location.hash === '#add') readHash();
    })();

    window.LanternLibrary = { reload: () => loadVoices({ quiet: true }), toast };
})();
