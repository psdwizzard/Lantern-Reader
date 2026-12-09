// Lantern Reader · Add-a-voice wizard (spec §8). A modal <dialog id="wizard"> over the Voice Library.
// Needs ui/settings.js, ui/api.js, ui/hear.js, ui/wav.js.
//
//   LanternWizard.open({ opener, cloning, toast, onSaved(voice), onRemoved(voice), onDone(voice), onCloningChanged(bool) })
(function () {
    'use strict';
    const Api = window.LanternApi;
    const Hear = window.LanternHear;
    const Wav = window.LanternWav;
    const S = window.LanternSettings;

    const $ = (sel, el) => (el || dlg).querySelector(sel);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const icon = (name, cls = '') => `<svg class="lr-i ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
    const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    const secondsWord = n => `${n} ${n === 1 ? 'second' : 'seconds'}`;

    const SCRIPT = [
        'Hello. This is my reading voice.',
        'The quick brown fox jumps over the lazy dog.',
        'I like big ships, warm bread and yellow kites.',
        'Could you show me the way to the old lighthouse?',
        'One, two, three, four, five.',
        'Thank you for listening. Goodbye.'
    ];
    const SEXES = [['female', 'Female'], ['male', 'Male'], ['other', 'Other']];
    const AGES = [['child', 'Child'], ['young', 'Young'], ['adult', 'Adult'], ['older', 'Older']];
    const ACCENTS = ['American', 'British', 'Scottish', 'Irish', 'Australian', 'Canadian', 'Indian', 'Nigerian', 'South African', 'French', 'Spanish', 'German'];
    const GOAL_S = 30, MIN_S = 15, MAX_S = 60, CLIP_MAX = 30, CLIP_MIN = 3;
    const PREVIEW_LINE = 'Hi! This is how I sound when I read to you.';
    const HF_JOIN = 'https://huggingface.co/join';
    const HF_MODEL = 'https://huggingface.co/kyutai/pocket-tts';

    const dlg = document.getElementById('wizard');
    let opts = {};
    let draft = null;          // kept when the wizard closes mid-way (this window only)

    // Everything about the voice being made.
    let m = null;
    function freshModel() {
        return {
            step: 'source', source: 'mic', error: null, readFirst: true,
            chunks: [], rate: 48000, raw: null, fileName: '',
            louder: false, cutSilence: true, window: null, userTrim: false,
            name: '', accent: '', sex: '', age: '', consent: false,
            saved: null, used: false, saveError: null
        };
    }

    // ------------------------------------------------------------------ dialog shell
    function stepsHtml(now) {
        const order = ['source', 'record', 'check'];
        const at = order.indexOf(now);
        const labels = ['Choose', 'Record', 'Check'];
        return `<ol class="steps" aria-label="Steps">${labels.map((label, i) => {
            const done = i < at || (now === 'check' && i === 1 && m.source === 'file');
            const cls = i === at ? 'step--now' : done ? 'step--done' : 'step--todo';
            return `<li class="step ${cls}" ${i === at ? 'aria-current="step"' : ''}><span class="step-n">${done ? icon('check', 'lr-i--sm') : i + 1}</span>${label}${done ? '<span class="lr-sr"> (done)</span>' : ''}</li>`;
        }).join('')}</ol>`;
    }

    function shell({ head, title, body, foot, label }) {
        dlg.setAttribute('aria-label', label || title);
        dlg.innerHTML = `<div class="wz-inner">
            <header class="wz-head">${head}<button type="button" class="lr-iconbtn" data-act="close" aria-label="Close" title="Close">${icon('x')}</button></header>
            <h2 class="wz-title" id="wz-title" tabindex="-1">${esc(title)}</h2>
            ${body}
            <div class="lr-sr" id="wz-live" role="status" aria-live="polite"></div>
          </div>
          <footer class="wz-foot">${foot}</footer>`;
    }

    function live(text) {
        const el = $('#wz-live');
        if (!el) return;
        el.textContent = '';
        setTimeout(() => { el.textContent = text; }, 30);
    }

    function focusTitle() { const t = $('#wz-title'); if (t) t.focus({ preventScroll: true }); }

    function go(step) {
        if (m.step === 'record' && step !== 'record') stopRecorder();
        Hear.stop();
        m.step = step;
        render();
        focusTitle();
    }

    function render() {
        if (m.step === 'setup') renderSetup();
        else if (m.step === 'source') renderSource();
        else if (m.step === 'record') renderRecord();
        else if (m.step === 'check') renderCheck();
        else if (m.step === 'done') renderDone();
    }

    function notice(kind, title, text, buttons = '') {
        const ic = kind === 'ok' ? 'check' : 'warn';
        return `<div class="lr-notice lr-notice--${kind}" ${kind === 'danger' ? 'role="alert"' : ''}>${icon(ic)}<div class="lr-stack lr-grow" style="gap:8px"><div><b>${esc(title)}</b>${esc(text)}</div>${buttons ? `<div class="lr-row" style="flex-wrap:wrap">${buttons}</div>` : ''}</div></div>`;
    }

    // ------------------------------------------------------------------ step 1: where is the voice?
    const SOURCES = [
        ['mic', 'mic', 'Record my voice', 'Talk into your microphone. We will help.'],
        ['file', 'upload', 'Use a file', 'A recording you already have.'],
        ['computer', 'screen', 'Record this computer', 'A video or call playing in a tab.']
    ];

    function renderSource() {
        const err = m.error;
        const draftNote = draft && draft !== m && (draft.raw || draft.chunks.length)
            ? notice('ok', 'Your recording is saved', ' Carry on any time.', `<button type="button" class="lr-btn lr-btn--primary lr-btn--sm" data-act="draft-resume">${icon('right', 'lr-i--sm')}Carry on</button><button type="button" class="lr-btn lr-btn--sm" data-act="draft-drop">Start fresh</button>`)
            : '';
        shell({
            head: stepsHtml('source'),
            title: 'Where is the voice?',
            label: 'Add a voice, step 1 of 3',
            body: `${draftNote}
              <div class="sources" role="radiogroup" aria-labelledby="wz-title">
                ${SOURCES.map(([key, ic, title, text]) => `<button type="button" class="source" role="radio" data-source="${key}" aria-checked="${m.source === key}" tabindex="${m.source === key ? 0 : -1}">
                  <span class="source-ic">${icon(ic, 'lr-i--lg')}</span><b>${title}</b><span>${text}</span></button>`).join('')}
              </div>
              <input type="file" id="wz-file" accept="audio/*,.wav,.mp3,.m4a,.ogg,.oga,.opus,.webm,.flac,.aac" hidden>
              <div class="say"><button type="button" class="lr-hear lr-hear--say" data-act="say-source" aria-pressed="false" aria-label="Hear these choices" title="Hear these choices">${icon('sound')}</button>
                <span>You need about 30 seconds of one person talking. A quiet room is best.</span></div>
              ${m.source === 'computer' ? `<p class="lr-hint" id="wz-share-tip">${icon('info', 'lr-i--sm')} Next, pick the tab and tick “Share tab audio”. For the whole screen, tick “Share system audio”.</p>` : ''}
              <div id="wz-err">${err ? notice('danger', err.title, err.text, err.retry ? `<button type="button" class="lr-btn lr-btn--sm" data-act="next">Try again</button>` : '') : ''}</div>`,
            foot: `<button type="button" class="lr-btn lr-btn--ghost" data-act="close">Cancel</button>
              <div class="end"><button type="button" class="lr-btn lr-btn--primary" data-act="next">${m.source === 'file' ? 'Choose a file' : 'Next'}${icon('right')}</button></div>`
        });
        const fileInput = $('#wz-file');
        fileInput.addEventListener('change', () => { if (fileInput.files[0]) useFile(fileInput.files[0]); });
        const fileCard = $('[data-source="file"]');
        fileCard.addEventListener('dragover', e => { e.preventDefault(); fileCard.classList.add('is-drop'); });
        fileCard.addEventListener('dragleave', () => fileCard.classList.remove('is-drop'));
        fileCard.addEventListener('drop', e => {
            e.preventDefault();
            fileCard.classList.remove('is-drop');
            const f = e.dataTransfer.files && e.dataTransfer.files[0];
            if (f) useFile(f);
        });
    }

    function pickSource(key, focus) {
        m.source = key;
        m.error = null;
        renderSource();
        const btn = $(`[data-source="${key}"]`);
        if (focus && btn) btn.focus();
    }

    async function nextFromSource() {
        m.error = null;
        if (m.source === 'file') { $('#wz-file').click(); return; }
        const btn = $('[data-act="next"]', dlg.querySelector('.wz-foot'));
        if (btn) btn.setAttribute('aria-busy', 'true');
        try {
            if (m.source === 'mic') await openMic();
            else await openComputer();
            m.chunks = []; m.raw = null; m.line = 0;
            go('record');
        } catch (error) {
            m.error = error.lantern || { title: 'Something went wrong', text: ' Please try again.', retry: true };
            renderSource();
            const errBox = $('#wz-err [role="alert"]');
            if (errBox) live(errBox.textContent);
        }
    }

    // ------------------------------------------------------------------ files
    async function useFile(file) {
        m.error = null;
        if (file.size > 150 * 1024 * 1024) {
            m.error = { title: 'That file is very big', text: ' Please pick one smaller than 150 MB.' };
            renderSource(); return;
        }
        const next = $('[data-act="next"]', dlg.querySelector('.wz-foot'));
        if (next) { next.setAttribute('aria-busy', 'true'); next.lastChild && (next.firstChild.textContent = 'Opening the file…'); }
        live('Opening the file…');
        try {
            const { samples, sampleRate } = await Wav.decode(file);
            if (!samples.length) throw new Error('empty');
            m.raw = samples; m.rate = sampleRate; m.chunks = [];
            m.fileName = file.name;
            m.name = m.name || cleanFileName(file.name);
            m.window = null; m.userTrim = false; m.louder = false; m.cutSilence = true;
            go('check');
        } catch (e) {
            m.error = { title: 'We could not open that file', text: ' Try a different one, like an MP3, WAV or M4A.' };
            renderSource();
        }
    }
    const cleanFileName = n => n.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'New voice';

    // ------------------------------------------------------------------ recorder
    const rec = { stream: null, ctx: null, source: null, analyser: null, proc: null, recording: false, capturing: false, level: 0, raf: 0, loop: 0, lineAction: null, buf: null, lastAria: 0, nudge: '', announced: 0 };

    function lanternError(title, text, retry = true) { const e = new Error(title); e.lantern = { title, text, retry }; return e; }

    async function openMic() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw lanternError('Lantern can’t hear the microphone', ' This browser has no microphone access.', false);
        try {
            rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
        } catch (error) {
            if (error.name === 'NotFoundError') throw lanternError('We can’t find a microphone', ' Plug one in, then try again.');
            throw lanternError('Lantern can’t hear the microphone', ' Click the lock in the address bar and allow the microphone.');
        }
        buildGraph();
    }

    async function openComputer() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) throw lanternError('This computer can’t share its sound', ' Try “Use a file” instead.', false);
        let stream;
        try {
            stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true, systemAudio: 'include', selfBrowserSurface: 'exclude' });
        } catch (error) {
            throw lanternError('Nothing was shared', ' Press Next, pick a tab, and tick “Share tab audio”.');
        }
        stream.getVideoTracks().forEach(t => t.stop());
        const audio = stream.getAudioTracks();
        if (!audio.length) {
            stream.getTracks().forEach(t => t.stop());
            throw lanternError('We could not hear any sound', ' Pick it again and tick “Share tab audio” (or “Share system audio”).');
        }
        rec.stream = new MediaStream(audio);
        audio[0].addEventListener('ended', () => { if (m && m.step === 'record' && rec.recording) setRecording(false); });
        buildGraph();
    }

    function buildGraph() {
        rec.ctx = new AudioContext();
        m.rate = rec.ctx.sampleRate;
        rec.source = rec.ctx.createMediaStreamSource(rec.stream);
        rec.analyser = rec.ctx.createAnalyser();
        rec.analyser.fftSize = 2048;
        rec.buf = new Float32Array(rec.analyser.fftSize);
        rec.proc = rec.ctx.createScriptProcessor(4096, 1, 1);
        rec.proc.onaudioprocess = event => {
            if (!rec.recording || !rec.capturing) return;
            m.chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
        };
        const mute = rec.ctx.createGain();
        mute.gain.value = 0;
        rec.source.connect(rec.analyser);
        rec.source.connect(rec.proc);
        rec.proc.connect(mute);
        mute.connect(rec.ctx.destination);
        tick();
    }

    function stopRecorder() {
        rec.recording = false; rec.capturing = false; rec.loop++;
        cancelAnimationFrame(rec.raf);
        if (rec.proc) rec.proc.onaudioprocess = null;
        if (rec.stream) rec.stream.getTracks().forEach(t => t.stop());
        if (rec.ctx) rec.ctx.close().catch(() => {});
        Object.assign(rec, { stream: null, ctx: null, source: null, analyser: null, proc: null });
    }

    const capturedSeconds = () => m.chunks.reduce((n, c) => n + c.length, 0) / m.rate;

    // meter + ring, every frame
    function tick() {
        if (!rec.analyser) return;
        rec.analyser.getFloatTimeDomainData(rec.buf);
        let sum = 0;
        for (let i = 0; i < rec.buf.length; i++) sum += rec.buf[i] * rec.buf[i];
        const rms = Math.sqrt(sum / rec.buf.length);
        const db = 20 * Math.log10(rms + 1e-8);
        rec.level = Math.max(0, Math.min(100, (db + 60) / 60 * 100));
        rec.peakHistory = (rec.peakHistory || []).concat(rec.level).slice(-180);
        drawMeter();
        drawRing();
        rec.raf = requestAnimationFrame(tick);
    }

    function levelWord(v) { return v < 25 ? 'Quiet' : v > 70 ? 'Loud' : 'Good'; }

    function drawMeter() {
        const bar = $('.meter-bar');
        if (!bar) return;
        const v = Math.round(rec.level);
        bar.firstElementChild.style.width = v + '%';
        const now = performance.now();
        if (now - rec.lastAria > 250) {
            rec.lastAria = now;
            const word = levelWord(v);
            bar.setAttribute('aria-valuenow', v);
            if (bar.getAttribute('aria-valuetext') !== word) {
                bar.setAttribute('aria-valuetext', word);
                dlg.querySelectorAll('.meter-words > *').forEach(w => {
                    const on = w.dataset.word === word;
                    const tag = on ? 'B' : 'SPAN';
                    if (w.tagName !== tag) {
                        const n = document.createElement(tag.toLowerCase());
                        n.dataset.word = w.dataset.word;
                        n.innerHTML = (w.dataset.word === 'Good' ? icon('check', 'lr-i--sm') : '') + w.dataset.word;
                        w.replaceWith(n);
                    }
                });
            }
            updateNudge();
        }
    }

    function updateNudge() {
        const el = $('#wz-nudge');
        if (!el) return;
        let text = '';
        if (rec.recording && rec.capturing) {
            const h = rec.peakHistory || [];
            const recent = h.slice(-120);   // ~2 s
            const max = Math.max(0, ...recent);
            const sorted = recent.slice().sort((a, b) => a - b);
            const floor = sorted[Math.floor(sorted.length * 0.1)] || 0;
            if (recent.length > 100 && floor > 45) text = 'It is noisy here. Try a quieter room.';
            else if (recent.filter(v => v > 92).length > 8) text = 'A little softer.';
            else if (recent.length > 100 && max > 8 && max < 30) text = 'A bit closer, please.';
        }
        if (text !== rec.nudge) { rec.nudge = text; el.textContent = text; }
    }

    function drawRing() {
        const ring = $('.ring');
        if (!ring) return;
        const s = capturedSeconds();
        const shown = Math.floor(s);
        const fill = ring.querySelector('.fill');
        fill.style.strokeDashoffset = String(565.5 * (1 - Math.min(s, GOAL_S) / GOAL_S));
        const full = s >= GOAL_S;
        ring.classList.toggle('is-full', full);
        const b = ring.querySelector('b');
        if (b.textContent !== String(shown)) {
            b.textContent = shown;
            ring.setAttribute('aria-label', `${secondsWord(shown)} of ${GOAL_S}`);
            ring.querySelector('.ring-done').hidden = !full;
            for (const mark of [10, 20, 30]) if (shown >= mark && rec.announced < mark) { rec.announced = mark; live(mark === 30 ? '30 seconds. That is enough. You can stop.' : secondsWord(mark)); }
            updateRecordFoot();
        }
        if (s >= MAX_S && rec.recording) setRecording(false);
    }

    function renderRecord() {
        const computer = m.source === 'computer';
        const s = capturedSeconds();
        rec.announced = Math.floor(s / 10) * 10;
        const lines = SCRIPT.map((text, i) => `<li class="line" data-line="${i}"><span class="mark">${i + 1}</span><div class="line-text">${esc(text)}<div class="turn" role="status"></div></div></li>`).join('');
        shell({
            head: stepsHtml('record'),
            title: computer ? 'Play it, and we will listen' : 'Listen, then say it',
            label: 'Add a voice, step 2 of 3',
            body: `<div class="rec ${computer ? 'rec--solo' : ''}">
              <div class="rec-left">
                <div class="ring" role="timer" aria-label="${secondsWord(Math.floor(s))} of ${GOAL_S}">
                  <svg viewBox="0 0 200 200" aria-hidden="true"><circle class="track" cx="100" cy="100" r="90"/><circle class="fill" cx="100" cy="100" r="90"/></svg>
                  <div class="ring-text" aria-hidden="true"><span class="ring-done" hidden>${icon('check')}</span><b>${Math.floor(s)}</b><span>of ${GOAL_S} seconds</span></div>
                </div>
                <div class="meter"><div class="meter-bar" role="meter" aria-label="How loud" aria-valuenow="0" aria-valuemin="0" aria-valuemax="100" aria-valuetext="Quiet"><i></i></div>
                  <div class="meter-words" aria-hidden="true"><b data-word="Quiet">Quiet</b><span data-word="Good">Good</span><span data-word="Loud">Loud</span></div></div>
                <p class="nudge" id="wz-nudge" aria-live="polite"></p>
                <button type="button" class="recbtn" data-act="rec" aria-pressed="false"><span class="dot"></span><span class="rec-label">Record</span></button>
                <div id="wz-again"></div>
              </div>
              ${computer
                ? `<div class="say"><button type="button" class="lr-hear lr-hear--say" data-act="say-computer" aria-pressed="false" aria-label="Hear what to do" title="Hear what to do">${icon('sound')}</button><span>Press Record, then play the video now. We are listening.</span></div>`
                : `<div class="lr-stack">
                    <ol class="lines" aria-label="Lines to say">${lines}</ol>
                    <div class="lr-row" style="flex-wrap:wrap">
                      <button type="button" class="lr-btn lr-btn--sm" data-act="line-again">${icon('sound', 'lr-i--sm')}Hear the line again</button>
                      <button type="button" class="lr-btn lr-btn--sm lr-btn--ghost" data-act="line-skip">Skip this line</button>
                    </div>
                    <div class="lr-row"><span class="lr-grow" id="wz-rf">Read each line to me first</span><button type="button" class="lr-switch" role="switch" data-act="read-first" aria-checked="${m.readFirst}" aria-labelledby="wz-rf"></button></div>
                  </div>`}
            </div>`,
            foot: `<button type="button" class="lr-btn lr-btn--ghost" data-act="back">${icon('left')}Back</button>
              <div class="end"><span class="lr-hint" id="wz-rec-why"></span><button type="button" class="lr-btn lr-btn--primary" data-act="rec-next" aria-describedby="wz-rec-why">Next${icon('right')}</button></div>`
        });
        if (!rec.stream) {
            // Came back here (Back from step 3, "Record some more"): open the source again.
            const reopen = m.source === 'computer' ? openComputer : openMic;
            reopen().catch(error => { m.error = error.lantern || null; go('source'); });
        } else if (!rec.raf) tick();
        showLine(m.line || 0, '');
        updateRecordFoot();
    }

    function updateRecordFoot() {
        const next = $('[data-act="rec-next"]');
        const why = $('#wz-rec-why');
        if (!next) return;
        const s = capturedSeconds();
        const ok = s >= MIN_S;
        next.disabled = !ok;
        why.textContent = !ok ? `Next works after ${MIN_S} seconds.` : s < GOAL_S ? 'That will work. A bit more makes it better.' : '';
        const again = $('#wz-again');
        if (again && !again.dataset.undo) {
            again.innerHTML = s > 0 && !rec.recording ? `<button type="button" class="lr-btn lr-btn--ghost lr-btn--sm" data-act="rec-clear">${icon('undo', 'lr-i--sm')}Start again</button>` : '';
        }
    }

    function showLine(i, turn) {
        dlg.querySelectorAll('.line').forEach(li => {
            const n = Number(li.dataset.line);
            const idx = i % SCRIPT.length;
            const done = (m.doneLines || new Set()).has(n) && n !== idx;
            li.className = 'line' + (n === idx ? ' line--now' : done ? ' line--done' : '');
            if (n === idx) li.setAttribute('aria-current', 'true'); else li.removeAttribute('aria-current');
            li.querySelector('.mark').innerHTML = done ? icon('check', 'lr-i--sm') : String(n + 1);
            const t = li.querySelector('.turn');
            t.innerHTML = n === idx && turn ? turn : '';
        });
    }

    const LISTEN = `<span class="lr-bars" aria-hidden="true"><i></i><i></i><i></i></span>Listen…`;
    const YOUR_TURN = `${icon('mic', 'lr-i--sm')}Your turn. Say it now.`;

    function chime() {
        return new Promise(resolve => {
            if (!rec.ctx) return resolve();
            const ctx = rec.ctx, t = ctx.currentTime;
            [[660, 0], [880, 0.13]].forEach(([f, at]) => {
                const o = ctx.createOscillator(), g = ctx.createGain();
                o.frequency.value = f; o.type = 'sine';
                g.gain.setValueAtTime(0, t + at);
                g.gain.linearRampToValueAtTime(0.18, t + at + 0.02);
                g.gain.exponentialRampToValueAtTime(0.001, t + at + 0.18);
                o.connect(g); g.connect(ctx.destination);
                o.start(t + at); o.stop(t + at + 0.2);
            });
            setTimeout(resolve, 420);
        });
    }

    const wait = ms => new Promise(r => setTimeout(r, ms));

    // Waits for the reader to say the line: some talking, then 1.2 s of quiet (or 15 s, or Skip).
    function waitForLine(token) {
        return new Promise(resolve => {
            let heard = 0, quiet = 0, elapsed = 0;
            rec.lineAction = action => { clearInterval(timer); rec.lineAction = null; resolve(action); };
            const timer = setInterval(() => {
                if (token !== rec.loop || !rec.recording) { clearInterval(timer); rec.lineAction = null; resolve('stopped'); return; }
                elapsed += 100;
                if (rec.level > 38) { heard += 100; quiet = 0; } else quiet += 100;
                if ((heard >= 400 && quiet >= 1200) || elapsed > 15000) { clearInterval(timer); rec.lineAction = null; resolve('done'); }
            }, 100);
        });
    }

    async function scriptLoop() {
        const token = ++rec.loop;
        m.doneLines = m.doneLines || new Set();
        while (rec.recording && token === rec.loop) {
            const i = (m.line || 0) % SCRIPT.length;
            if (m.readFirst) {
                rec.capturing = false;
                showLine(i, LISTEN);
                Hear.prefetch(SCRIPT[(i + 1) % SCRIPT.length]);
                await Hear.speak(SCRIPT[i], { key: 'wizard-line' });
                if (token !== rec.loop || !rec.recording) return;
                await wait(150);
                await chime();
                if (token !== rec.loop || !rec.recording) return;
            }
            rec.capturing = true;
            showLine(i, YOUR_TURN);
            live(`Your turn. ${SCRIPT[i]}`);
            const result = await waitForLine(token);
            if (token !== rec.loop) return;
            if (result === 'again') continue;
            if (result === 'done') m.doneLines.add(i);
            m.line = (m.line || 0) + 1;
            if (!rec.recording) { showLine(m.line, ''); return; }
        }
    }

    function setRecording(on) {
        if (!rec.ctx) return;
        rec.recording = on;
        const btn = $('[data-act="rec"]');
        if (btn) { btn.setAttribute('aria-pressed', on); btn.querySelector('.rec-label').textContent = on ? 'Stop' : capturedSeconds() > 0 ? 'Record more' : 'Record'; }
        if (on) {
            rec.ctx.resume();
            const again = $('#wz-again');
            if (again) { delete again.dataset.undo; again.innerHTML = ''; }
            if (m.source === 'computer') { rec.capturing = true; live('Recording. Play the video now.'); }
            else scriptLoop();
        } else {
            rec.capturing = false;
            rec.loop++;
            Hear.stop();
            showLine(m.line || 0, '');
            live(`Stopped. You have ${secondsWord(Math.floor(capturedSeconds()))}.`);
        }
        updateRecordFoot();
    }

    // ------------------------------------------------------------------ step 3: check and name
    function working() {
        let base = m.raw;
        if (m.louder) base = Wav.louder(base);
        const cut = m.cutSilence ? Wav.cutSilences(base, m.rate) : { samples: base, cutSeconds: 0 };
        return { base, samples: cut.samples, cutSeconds: cut.cutSeconds };
    }

    function prepareCheck() {
        if (!m.raw && m.chunks.length) m.raw = Wav.concat(m.chunks);
        const w = working();
        const facts = Wav.analyze(w.base, m.rate);
        const duration = w.samples.length / m.rate;
        if (!m.window || !m.userTrim) m.window = Wav.bestWindow(w.samples, m.rate, CLIP_MAX);
        m.window.end = Math.min(m.window.end, duration);
        m.window.start = Math.max(0, Math.min(m.window.start, m.window.end - Math.min(CLIP_MIN, duration)));
        return { w, facts, duration };
    }

    function renderCheck() {
        if (!m.raw && !m.chunks.length) { go('source'); return; }
        const { w, facts, duration } = prepareCheck();
        m.current = w;
        const file = m.source === 'file';
        const redo = file
            ? `<button type="button" class="lr-btn lr-btn--sm" data-act="redo">${icon('upload', 'lr-i--sm')}Choose another file</button>`
            : `<button type="button" class="lr-btn lr-btn--primary lr-btn--sm" data-act="redo">${icon('mic', 'lr-i--sm')}Record again</button>`;
        const problems = [];
        const warnings = [];
        const short = duration < MIN_S;
        if (short) problems.push(notice('danger', 'Too short', ` We have ${secondsWord(Math.max(0, Math.floor(duration)))}. We need at least ${MIN_S}.`,
            file ? redo : `<button type="button" class="lr-btn lr-btn--primary lr-btn--sm" data-act="more">${icon('mic', 'lr-i--sm')}Record some more</button>`));
        if (facts.tooQuiet && !m.louder) problems.push(notice('danger', 'Too quiet', ' We could not hear the voice well. ' + (file ? 'Try a louder file.' : 'Move closer and try again.'),
            `${redo}<button type="button" class="lr-btn lr-btn--sm" data-act="louder">Make it louder for me</button>`));
        if (m.louder) warnings.push(notice('ok', 'Made louder', ' We turned the sound up for you.', `<button type="button" class="lr-btn lr-btn--sm" data-act="louder-undo">${icon('undo', 'lr-i--sm')}Undo</button>`));
        if (facts.clipping) problems.push(notice('danger', 'Too loud', file ? ' The sound is crackly. A different file may work better.' : ' The sound is crackly. Sit a little further back.', redo));
        if (w.cutSeconds > 0) warnings.push(notice('warn', 'A few long quiet bits', ' We cut them out for you.', `<button type="button" class="lr-btn lr-btn--sm" data-act="cut-undo">${icon('undo', 'lr-i--sm')}Undo</button>`));
        else if (!m.cutSilence) warnings.push(notice('warn', 'Quiet bits kept', ' The long quiet bits are back in.', `<button type="button" class="lr-btn lr-btn--sm" data-act="cut-redo">${icon('cut', 'lr-i--sm')}Cut them out</button>`));
        if (facts.noisy) warnings.push(notice('warn', 'We can hear other sounds', ' It may still work. Have a listen.', redo.replace('lr-btn--primary ', '')));
        const allGood = !problems.length;
        const checks = (allGood && !warnings.some(n => n.includes('other sounds')) ? notice('ok', 'Loud and clear', ' Nice and steady, no crackle, long enough.') : '') + problems.join('') + warnings.join('');
        const nBars = 96;
        const heights = Wav.bars(w.samples, nBars);
        shell({
            head: stepsHtml('check'),
            title: allGood ? 'Sounds good. Give it a name.' : 'Nearly there.',
            label: 'Add a voice, step 3 of 3',
            body: `
              <div class="checks" aria-label="Sound check">${checks}</div>
              ${m.saveError ? notice('danger', m.saveError.title, m.saveError.text, `<button type="button" class="lr-btn lr-btn--sm" data-act="save">Try again</button>`) : ''}
              <div class="trim">
                <div class="lr-row"><div class="lr-grow"><b>${duration > CLIP_MAX ? 'We picked the best 30 seconds' : 'This is the clip we will use'}</b><div class="lr-hint">Drag the ends to change it. Or leave it.</div></div>
                  <button type="button" class="lr-hear" data-act="hear-clip" aria-pressed="false" aria-label="Hear the clip" title="Hear the clip">${icon('play')}</button></div>
                <div class="wavebox" id="wz-wave">${Array.from(heights, h => `<i style="height:${Math.round(h * 100)}%"></i>`).join('')}
                  <span class="sel" aria-hidden="true"></span>
                  <button type="button" class="handle" data-edge="start" role="slider" aria-label="Start of the clip" aria-valuemin="0" aria-valuemax="${duration.toFixed(1)}"></button>
                  <button type="button" class="handle" data-edge="end" role="slider" aria-label="End of the clip" aria-valuemin="0" aria-valuemax="${duration.toFixed(1)}"></button>
                </div>
                <div class="trim-words"><span>0:00</span><b id="wz-picked"></b><span>${fmt(duration)}</span></div>
              </div>
              <div class="two">
                <div class="lr-field"><label class="lr-label" for="wz-name">Name</label><input id="wz-name" class="lr-input" value="${esc(m.name || (m.source === 'mic' ? 'My voice' : m.source === 'computer' ? 'New voice' : ''))}" maxlength="40" autocomplete="off" required></div>
                <div class="lr-field"><label class="lr-label" for="wz-accent">Accent</label><input id="wz-accent" class="lr-input" value="${esc(m.accent)}" placeholder="Like: Irish" list="wz-accents" maxlength="40" autocomplete="off"><datalist id="wz-accents">${ACCENTS.map(a => `<option value="${a}">`).join('')}</datalist></div>
                ${segHtml('wz-sex', 'Sounds like', SEXES, m.sex)}
                ${segHtml('wz-age', 'Age', AGES, m.age)}
              </div>
              <label class="consent"><input type="checkbox" class="box" id="wz-consent" ${m.consent ? 'checked' : ''}><span>This is my voice, or I have permission to use it.</span></label>`,
            foot: `<button type="button" class="lr-btn lr-btn--ghost" data-act="${file ? 'back-source' : 'back-record'}">${icon('left')}Back</button>
              <div class="end"><span class="lr-hint save-why" id="wz-why"></span><button type="button" class="lr-btn lr-btn--primary" data-act="save" aria-describedby="wz-why">${icon('check')}Save voice</button></div>`
        });
        m.name = $('#wz-name').value;
        layoutTrim(duration);
        bindTrim(duration);
        updateSaveGate();
    }

    function segHtml(id, label, options, value) {
        return `<div class="lr-field"><span class="lr-label" id="${id}-l">${label}</span><div class="lr-seg" role="radiogroup" aria-labelledby="${id}-l" data-seg="${id}">
            ${options.map(([v, l], i) => `<button type="button" role="radio" data-value="${v}" aria-checked="${v === value}" tabindex="${v === value || (!value && i === 0) ? 0 : -1}">${l}</button>`).join('')}</div></div>`;
    }

    function layoutTrim(duration) {
        const { start, end } = m.window;
        const box = $('#wz-wave');
        if (!box) return;
        const pct = t => (duration ? (t / duration) * 100 : 0);
        const sel = box.querySelector('.sel');
        sel.style.left = pct(start) + '%';
        sel.style.width = (pct(end) - pct(start)) + '%';
        const hs = box.querySelector('[data-edge="start"]'), he = box.querySelector('[data-edge="end"]');
        hs.style.left = pct(start) + '%';
        he.style.left = pct(end) + '%';
        for (const [h, t] of [[hs, start], [he, end]]) {
            h.setAttribute('aria-valuenow', t.toFixed(1));
            h.setAttribute('aria-valuetext', fmt(t));
        }
        const bars = box.querySelectorAll('i');
        bars.forEach((b, i) => { const t = (i + 0.5) / bars.length * duration; b.classList.toggle('in', t >= start && t <= end); });
        $('#wz-picked').textContent = `${secondsWord(Math.round(end - start))} picked`;
        updateSaveGate();
    }

    function moveEdge(edge, t, duration) {
        const w = m.window;
        const minLen = Math.min(CLIP_MIN, duration);
        if (edge === 'start') w.start = Math.max(0, Math.max(w.end - CLIP_MAX, Math.min(t, w.end - minLen)));
        else w.end = Math.min(duration, Math.min(w.start + CLIP_MAX, Math.max(t, w.start + minLen)));
        m.userTrim = true;
        layoutTrim(duration);
    }

    function bindTrim(duration) {
        const box = $('#wz-wave');
        box.querySelectorAll('.handle').forEach(h => {
            h.addEventListener('pointerdown', e => {
                e.preventDefault();
                h.setPointerCapture(e.pointerId);
                h.focus();
                const rect = box.getBoundingClientRect();
                const move = ev => moveEdge(h.dataset.edge, ((ev.clientX - rect.left) / rect.width) * duration, duration);
                h.addEventListener('pointermove', move);
                h.addEventListener('pointerup', () => h.removeEventListener('pointermove', move), { once: true });
            });
            h.addEventListener('keydown', e => {
                const step = e.shiftKey ? 5 : 0.5;
                const cur = h.dataset.edge === 'start' ? m.window.start : m.window.end;
                let t = null;
                if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') t = cur - step;
                else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') t = cur + step;
                else if (e.key === 'Home') t = 0;
                else if (e.key === 'End') t = duration;
                if (t === null) return;
                e.preventDefault();
                moveEdge(h.dataset.edge, t, duration);
            });
        });
    }

    function saveBlocker() {
        const duration = m.current ? m.current.samples.length / m.rate : 0;
        if (duration < MIN_S) return `We need at least ${MIN_S} seconds to save.`;
        if (m.window && m.window.end - m.window.start < CLIP_MIN) return 'Pick a longer clip to save.';
        if (!String(m.name || '').trim()) return 'Add a name to save.';
        if (!m.consent) return 'Tick the box to save.';
        return '';
    }
    function updateSaveGate() {
        const btn = $('[data-act="save"]', dlg.querySelector('.wz-foot'));
        const why = $('#wz-why');
        if (!btn) return;
        const reason = saveBlocker();
        btn.disabled = !!reason;
        why.textContent = reason;
    }

    async function save() {
        if (saveBlocker()) return;
        const btn = $('[data-act="save"]', dlg.querySelector('.wz-foot'));
        btn.setAttribute('aria-busy', 'true');
        $('#wz-why').textContent = 'Saving…';
        live('Saving your voice…');
        m.saveError = null;
        try {
            const clip = Wav.slice(m.current.samples, m.rate, m.window.start, m.window.end);
            const samples = await Wav.resample(clip, m.rate, Wav.TARGET_RATE);
            const blob = Wav.encodeWav(samples, Wav.TARGET_RATE);
            const voice = await Api.addVoice(blob, {
                name: m.name.trim(), sex: m.sex, accent: m.accent.trim(), age: m.age, language: 'en', source: m.source
            });
            m.saved = voice;
            if (opts.onSaved) await opts.onSaved(voice);
            if (draft === m) draft = null;
            go('done');
            playNewVoice();
        } catch (error) {
            btn.removeAttribute('aria-busy');
            if (error.code === 'voice_model_not_set_up') { if (opts.onCloningChanged) opts.onCloningChanged(false); go('setup'); return; }
            m.saveError = error.code === 'server_unreachable'
                ? { title: 'Your lantern has gone out', text: ' Open the Lantern app on this computer, then try again. Your recording is safe.' }
                : { title: 'We could not save it', text: ' ' + (error.message || 'Please try again.') };
            renderCheck();
            const alert = dlg.querySelector('[role="alert"]');
            if (alert) live(alert.textContent);
        }
    }

    // ------------------------------------------------------------------ done: hear it, keep it or remove it
    function renderDone() {
        const v = m.saved;
        shell({
            head: `<div class="lr-row"><span class="unlit is-lit"><svg aria-hidden="true"><use href="#lr-mark"/></svg></span></div>`,
            title: `“${v.name}” is saved.`,
            label: 'Your new voice',
            body: `<div class="test">
                <button type="button" class="lr-hear lr-hear--lg" data-act="hear-new" aria-pressed="false" aria-label="Hear ${esc(v.name)}" title="Hear ${esc(v.name)}">${icon('play')}</button>
                <div class="lr-grow"><b>Try the new voice</b><div><q>${esc(PREVIEW_LINE)}</q></div><div class="lr-hint" id="wz-making" hidden>Making the voice… about 10 seconds.</div></div></div>
              <div class="say"><span>Does it sound right? If not, you can remove it and try a different clip.</span></div>
              <div id="wz-done-err"></div>`,
            foot: `<button type="button" class="lr-btn lr-btn--danger" data-act="remove">${icon('trash')}Remove this voice</button>
              <div class="end">${m.used
                ? `<button type="button" class="lr-btn" data-act="use" aria-disabled="true">${icon('check')}This is your voice</button>`
                : `<button type="button" class="lr-btn" data-act="use">${icon('check')}Use this voice</button>`}
                <button type="button" class="lr-btn lr-btn--primary" data-act="done">Done</button></div>`
        });
    }

    function playNewVoice() {
        const btn = $('[data-act="hear-new"]');
        if (!btn || !m.saved) return;
        const making = $('#wz-making');
        making.hidden = false;
        Hear.toggle(btn, { key: `voice:${m.saved.id}`, label: `Hear ${m.saved.name}`, load: () => Api.previewVoice(m.saved.id) })
            .then(() => { making.hidden = true; }, error => {
                making.hidden = true;
                $('#wz-done-err').innerHTML = notice('danger', 'This voice did not load', ' ' + error.message, `<button type="button" class="lr-btn lr-btn--sm" data-act="hear-new-retry">Try again</button>`);
            });
        document.addEventListener('lantern-hear', function onPlay(e) {
            if (e.detail.key === `voice:${m && m.saved && m.saved.id}` && e.detail.state !== 'loading') { making.hidden = true; document.removeEventListener('lantern-hear', onPlay); }
        });
    }

    async function removeSaved() {
        const v = m.saved;
        const btn = $('[data-act="remove"]');
        btn.setAttribute('aria-busy', 'true');
        Hear.stop();
        try {
            await Api.deleteVoice(v.id);
        } catch (error) {
            btn.removeAttribute('aria-busy');
            $('#wz-done-err').innerHTML = notice('danger', 'We could not remove it', ' ' + error.message);
            return;
        }
        if (m.used) {
            const s = await S.getSettings(['selectedVoice']);
            if (s.selectedVoice === v.id) await S.setSettings({ selectedVoice: m.previousVoice || '' });
            m.used = false;
        }
        m.saved = null;
        if (opts.onRemoved) await opts.onRemoved(v);
        draft = m;
        go('check');
        live(`${v.name} removed. Your recording is still here.`);
    }

    async function useSaved() {
        const s = await S.getSettings(['selectedVoice']);
        m.previousVoice = s.selectedVoice;
        await S.setSettings({ selectedVoice: m.saved.id, selectedSet: '' });
        m.used = true;
        renderDone();
        $('[data-act="use"]').focus();
        live(`${m.saved.name} is now your voice.`);
    }

    // ------------------------------------------------------------------ not set up yet
    function renderSetup(result) {
        const lit = result === 'ok';
        shell({
            head: `<div class="lr-row"><span class="unlit ${lit ? 'is-lit' : ''}"><svg aria-hidden="true"><use href="#lr-mark"/></svg></span></div>`,
            title: lit ? 'All set' : 'One more step to add voices',
            label: 'One more step to add voices',
            body: `<div class="say"><button type="button" class="lr-hear lr-hear--say" data-act="say-setup" aria-pressed="false" aria-label="Hear this" title="Hear this">${icon('sound')}</button>
                <span>To copy a voice, Lantern needs a free key. It takes about 2 minutes. You only do it once. A grown-up can help.</span></div>
              <ol class="setup-steps">
                <li><span class="step-n" style="${lit ? 'background:var(--lr-ok-wash);color:var(--lr-ok)' : ''}">${lit ? icon('check', 'lr-i--sm') : 1}</span><span class="lr-grow"><b>Make a free Hugging Face account</b></span>
                  <a class="lr-btn lr-btn--sm" href="${HF_JOIN}" target="_blank" rel="noopener">Open Hugging Face${icon('open', 'lr-i--sm')}</a></li>
                <li><span class="step-n" style="${lit ? 'background:var(--lr-ok-wash);color:var(--lr-ok)' : ''}">${lit ? icon('check', 'lr-i--sm') : 2}</span><span class="lr-grow"><b>Say yes to the voice rules</b><div class="lr-hint">Opens a page. Press “Agree”.</div></span>
                  <a class="lr-btn lr-btn--sm" href="${HF_MODEL}" target="_blank" rel="noopener">Open the page${icon('open', 'lr-i--sm')}</a></li>
                <li><span class="step-n" style="${lit ? 'background:var(--lr-ok-wash);color:var(--lr-ok)' : ''}">${lit ? icon('check', 'lr-i--sm') : 3}</span><span class="lr-grow"><b>Finish the setup on this computer</b><div class="lr-hint">The Lantern app asks for your key once. Then press Check.</div></span>
                  <button type="button" class="lr-btn lr-btn--sm" data-act="setup-check">Check</button></li>
              </ol>
              <div role="status" id="wz-setup-result">${lit ? notice('ok', 'All set', ' You can add voices now.')
                : result === 'not-yet' ? notice('warn', 'Not yet', ' Finish the setup on this computer, then press Check again.')
                : result === 'down' ? notice('danger', 'Your lantern has gone out', ' Open the Lantern app on this computer, then press Check.') : ''}</div>
              <p class="lr-hint">Starter voices work without this.</p>`,
            foot: `<button type="button" class="lr-btn lr-btn--ghost" data-act="close">Not now</button>
              <div class="end"><button type="button" class="lr-btn ${lit ? 'lr-btn--primary' : ''}" data-act="setup-go" ${lit ? '' : 'disabled'}>Add a voice${icon('right')}</button></div>`
        });
    }

    async function setupCheck(btn) {
        btn.setAttribute('aria-busy', 'true');
        let result;
        try { result = (await Api.listVoices()).cloning ? 'ok' : 'not-yet'; } catch (e) { result = e.code === 'server_unreachable' ? 'down' : 'not-yet'; }
        renderSetup(result);
        if (result === 'ok') { if (opts.onCloningChanged) opts.onCloningChanged(true); $('[data-act="setup-go"]').focus(); }
        else $('[data-act="setup-check"]').focus();
        live($('#wz-setup-result').textContent);
    }

    // ------------------------------------------------------------------ events
    dlg.addEventListener('click', event => {
        const btn = event.target.closest('button, [data-act]');
        if (!btn || !dlg.contains(btn)) return;
        const src = btn.dataset.source;
        if (src) { pickSource(src, true); if (src === 'file') $('#wz-file').click(); return; }
        if (btn.getAttribute('role') === 'radio' && btn.closest('[data-seg]')) {
            const group = btn.closest('[data-seg]');
            group.querySelectorAll('[role="radio"]').forEach(b => { const on = b === btn; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; });
            if (group.dataset.seg === 'wz-sex') m.sex = btn.dataset.value; else m.age = btn.dataset.value;
            return;
        }
        const act = btn.dataset.act;
        switch (act) {
            case 'close': close(); break;
            case 'next': nextFromSource(); break;
            case 'say-source': Hear.speak('Where is the voice? You can record your voice. You can use a file you already have. Or you can record this computer, like a video playing in a tab. You need about 30 seconds of one person talking. A quiet room is best.', { button: btn, label: 'Hear these choices' }); break;
            case 'say-computer': Hear.speak('Press Record. Then play the video now. We are listening.', { button: btn, label: 'Hear what to do' }); break;
            case 'say-setup': Hear.speak('To copy a voice, Lantern needs a free key. It takes about 2 minutes. You only do it once. A grown-up can help.', { button: btn, label: 'Hear this' }); break;
            case 'draft-resume': if (draft) { m = draft; m.step = 'check'; m.saved = null; go(m.raw || m.chunks.length ? 'check' : 'source'); } break;
            case 'draft-drop': draft = null; renderSource(); focusTitle(); break;
            case 'rec': setRecording(!rec.recording); break;
            case 'rec-clear': {
                const kept = { chunks: m.chunks, line: m.line, done: m.doneLines };
                m.chunks = []; m.line = 0; m.doneLines = new Set(); m.raw = null; rec.announced = 0;
                showLine(0, '');
                const again = $('#wz-again');
                again.dataset.undo = '1';
                again.innerHTML = `<div class="lr-row" role="status"><span class="lr-hint">Cleared.</span><button type="button" class="lr-btn lr-btn--sm" data-act="rec-unclear">${icon('undo', 'lr-i--sm')}Undo</button></div>`;
                again.querySelector('button').focus();
                m.cleared = kept;
                updateRecordFoot();
                const label = $('.rec-label'); if (label) label.textContent = 'Record';
                break;
            }
            case 'rec-unclear':
                if (m.cleared) { m.chunks = m.cleared.chunks; m.line = m.cleared.line; m.doneLines = m.cleared.done; m.cleared = null; }
                delete $('#wz-again').dataset.undo;
                showLine(m.line || 0, '');
                updateRecordFoot();
                $('[data-act="rec"]').focus();
                break;
            case 'line-again': if (rec.lineAction) rec.lineAction('again'); else if (rec.recording) { rec.loop++; Hear.stop(); scriptLoop(); } else Hear.speak(SCRIPT[(m.line || 0) % SCRIPT.length], { button: btn, label: 'Hear the line again' }); break;
            case 'line-skip':
                if (rec.lineAction) rec.lineAction('skip');
                else if (rec.recording) { rec.loop++; Hear.stop(); m.line = (m.line || 0) + 1; scriptLoop(); }
                else { m.line = (m.line || 0) + 1; showLine(m.line, ''); }
                break;
            case 'read-first': m.readFirst = !m.readFirst; btn.setAttribute('aria-checked', m.readFirst); break;
            case 'back': go('source'); break;
            case 'rec-next': if (rec.recording) setRecording(false); m.raw = null; m.window = null; m.userTrim = false; m.louder = false; m.cutSilence = true; go('check'); break;
            case 'back-record': m.raw = null; go('record'); break;
            case 'back-source': go('source'); break;
            case 'more': m.raw = null; go('record'); break;
            case 'redo':
                if (m.source === 'file') { m.raw = null; m.step = 'source'; render(); focusTitle(); $('#wz-file').click(); }
                else { m.chunks = []; m.raw = null; m.line = 0; m.doneLines = new Set(); go('record'); }
                break;
            case 'louder': m.louder = true; rerenderCheck('louder-undo'); live('We turned the sound up.'); break;
            case 'louder-undo': m.louder = false; rerenderCheck(); break;
            case 'cut-undo': m.cutSilence = false; m.userTrim = false; rerenderCheck('cut-redo'); live('The quiet bits are back in.'); break;
            case 'cut-redo': m.cutSilence = true; m.userTrim = false; rerenderCheck('cut-undo'); break;
            case 'hear-clip': {
                const clip = Wav.slice(m.current.samples, m.rate, m.window.start, m.window.end);
                if (Hear.playingKey() === 'wizard-clip') { Hear.stop(); break; }
                Hear.playBlob(Wav.encodeWav(clip, m.rate), { button: btn, label: 'Hear the clip', key: 'wizard-clip' }).catch(() => {});
                break;
            }
            case 'save': save(); break;
            case 'hear-new': playNewVoice(); break;
            case 'hear-new-retry': $('#wz-done-err').innerHTML = ''; playNewVoice(); break;
            case 'remove': removeSaved(); break;
            case 'use': if (btn.getAttribute('aria-disabled') !== 'true') useSaved(); break;
            case 'done': finish(); break;
            case 'setup-check': setupCheck(btn); break;
            case 'setup-go': m.step = 'source'; go('source'); break;
        }
    });

    function rerenderCheck(focusAct) {
        const keep = { name: m.name, accent: m.accent, consent: m.consent };
        Object.assign(m, keep);
        renderCheck();
        const target = focusAct && $(`[data-act="${focusAct}"]`);
        (target || $('#wz-title')).focus();
    }

    dlg.addEventListener('input', event => {
        if (event.target.id === 'wz-name') { m.name = event.target.value; updateSaveGate(); }
        if (event.target.id === 'wz-accent') m.accent = event.target.value;
    });
    dlg.addEventListener('change', event => {
        if (event.target.id === 'wz-consent') { m.consent = event.target.checked; updateSaveGate(); }
    });
    dlg.addEventListener('keydown', event => {
        const radio = event.target.closest('[role="radio"]');
        if (!radio) return;
        const group = radio.parentElement;
        const items = [...group.querySelectorAll('[role="radio"]')];
        const i = items.indexOf(radio);
        let next = null;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = items[(i + 1) % items.length];
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = items[(i - 1 + items.length) % items.length];
        if (!next) return;
        event.preventDefault();
        if (next.dataset.source) { pickSource(next.dataset.source, true); return; }
        next.focus();
        next.click();
    });
    dlg.addEventListener('cancel', event => { event.preventDefault(); close(); });

    // ------------------------------------------------------------------ open / close
    function open(options = {}) {
        opts = options;
        if (dlg.open) return;
        m = freshModel();
        if (options.cloning === false) m.step = 'setup';
        render();
        dlg.showModal();
        focusTitle();
    }

    function close() {
        const mid = m && !m.saved && (m.chunks.length || m.raw);
        stopRecorder();
        Hear.stop();
        if (mid) draft = m;
        dlg.close();
        dlg.innerHTML = '';
        if (opts.opener && opts.opener.isConnected) opts.opener.focus();
        if (mid && opts.toast) opts.toast({ iconName: 'check', text: 'Your recording is saved.', sub: 'Carry on any time.', duration: 6000 });
    }

    function finish() {
        const voice = m.saved;
        const used = m.used;
        stopRecorder();
        Hear.stop();
        draft = null;
        dlg.close();
        dlg.innerHTML = '';
        if (voice && opts.onDone) opts.onDone(voice, { used });
        else if (opts.opener && opts.opener.isConnected) opts.opener.focus();
    }

    window.LanternWizard = { open, close };
})();
