/* Sunlit website. Plain script: no modules, no network requests, no tracking.
   Everything here is optional polish. The pages read fine with JavaScript off. */
(function () {
  'use strict';

  var root = document.documentElement;
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function $(sel, el) { return (el || document).querySelector(sel); }
  function $all(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function save(key, value) { try { localStorage.setItem('lantern-' + key, value); } catch (e) { /* private mode: fine */ } }
  function load(key) { try { return localStorage.getItem('lantern-' + key); } catch (e) { return null; } }

  /* ---------- Reading options: theme, letters, text size ---------- */
  var SIZES = ['Normal', 'Large', 'Larger', 'Largest'];

  function applyTheme(t) {
    root.setAttribute('data-theme', t);
    $all('[data-set-theme]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-set-theme') === t)); });
    $all('.theme-btn').forEach(function (b) { b.setAttribute('aria-label', t === 'dark' ? 'Switch to light colors' : 'Switch to dark colors'); });
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#1F3A2E' : '#FBF7EF');   /* mirrors extension/ui/tokens.css */
  }
  function applyFont(f) {
    root.setAttribute('data-font', f);
    $all('[data-set-font]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-set-font') === f)); });
  }
  function applySize(n) {
    n = Math.max(0, Math.min(SIZES.length - 1, n));
    root.setAttribute('data-size', String(n));
    $all('[data-size-out]').forEach(function (o) { o.textContent = SIZES[n]; });
    $all('[data-size-step="-1"]').forEach(function (b) { b.disabled = n === 0; });
    $all('[data-size-step="1"]').forEach(function (b) { b.disabled = n === SIZES.length - 1; });
    return n;
  }

  var theme = root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  var font = /^(dyslexic|lexend)$/.test(root.getAttribute('data-font') || '') ? root.getAttribute('data-font') : 'atkinson';
  var size = parseInt(root.getAttribute('data-size') || '0', 10) || 0;
  applyTheme(theme); applyFont(font); size = applySize(size);

  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-set-theme],[data-toggle-theme],[data-set-font],[data-size-step]') : null;
    if (!t) return;
    if (t.hasAttribute('data-set-theme')) { theme = t.getAttribute('data-set-theme'); applyTheme(theme); save('theme', theme); }
    else if (t.hasAttribute('data-toggle-theme')) { theme = theme === 'dark' ? 'light' : 'dark'; applyTheme(theme); save('theme', theme); }
    else if (t.hasAttribute('data-set-font')) { font = t.getAttribute('data-set-font'); applyFont(font); save('font', font); }
    else if (t.hasAttribute('data-size-step')) { size = applySize(size + parseInt(t.getAttribute('data-size-step'), 10)); save('size', String(size)); }
  });

  /* The "Aa" panel */
  var optsBtn = $('#opts-btn');
  var opts = $('#opts');
  function setOpts(open) {
    if (!opts || !optsBtn) return;
    opts.hidden = !open;
    optsBtn.setAttribute('aria-expanded', String(open));
  }
  if (optsBtn && opts) {
    optsBtn.addEventListener('click', function () { setOpts(opts.hidden); });
    document.addEventListener('click', function (e) {
      if (!opts.hidden && !opts.contains(e.target) && !optsBtn.contains(e.target)) setOpts(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !opts.hidden) { setOpts(false); optsBtn.focus(); }
    });
  }

  /* ---------- Small messages ---------- */
  var toast = $('#toast');
  var toastTimer = 0;
  function say(msg) {
    if (!toast) return;
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.hidden = true; }, 6000);
  }

  /* ---------- Download buttons ----------
     TODO(founder): when the real download and store links are in the HTML,
     remove data-placeholder from those links and this block does nothing. */
  $all('a[data-placeholder]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      say(a.getAttribute('data-placeholder'));
    });
  });

  /* Make the button for this computer the bright one */
  (function () {
    var ua = navigator.userAgent || '';
    var plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
    var mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Mac/i.test(plat) && navigator.maxTouchPoints > 1);
    var os = mobile ? 'mobile' : /Win/i.test(plat) ? 'windows' : /Mac/i.test(plat) ? 'mac' : '';
    if (os === 'mac' || os === 'windows') {
      $all('[data-os]').forEach(function (b) {
        if (b.getAttribute('data-os') !== os) b.classList.remove('btn--primary');
      });
    }
    if (os === 'mobile') {
      $all('[data-mobile-note]').forEach(function (n) { n.hidden = false; });
      $all('[data-desktop-only]').forEach(function (n) { n.hidden = true; });
    }
  })();

  /* ---------- On a phone: send the link to a computer ----------
     navigator.share where the phone has it (https only), else copy the link. */
  (function () {
    var btns = $all('[data-share-link]');
    if (!btns.length) return;
    var url = 'https://lanternreader.net/';
    var canShare = typeof navigator.share === 'function' && window.isSecureContext;
    btns.forEach(function (b) {
      var label = $('[data-share-label]', b);
      if (label) label.textContent = canShare ? 'Send the link to my computer' : 'Copy the link';
      b.addEventListener('click', function () {
        if (canShare) {
          navigator.share({ title: 'Sunlit', text: 'Sunlit reads any page aloud. Open this on a computer.', url: url })
            .catch(function () { /* closed the share sheet: fine */ });
          return;
        }
        copy(url).then(function () { say('Link copied. Paste it in an email or message to yourself.'); },
          function () { say('Copy this link: lanternreader.net'); });
      });
    });
    function copy(text) {
      if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
      return new Promise(function (resolve, reject) {
        var t = document.createElement('textarea');
        t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
        document.body.appendChild(t); t.select();
        var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        t.remove(); if (ok) resolve(); else reject();
      });
    }
  })();

  /* ---------- Hero picture: words light up as they are "read" ---------- */
  (function () {
    var box = $('#demo-text');
    if (!box) return;
    var sentences = $all('.s', box);
    var words = [];
    sentences.forEach(function (s, si) {
      var parts = s.textContent.split(/\s+/).filter(Boolean);
      s.textContent = '';
      parts.forEach(function (p, i) {
        var w = document.createElement('span');
        w.className = 'w';
        w.textContent = p;
        s.appendChild(w);
        if (i < parts.length - 1) s.appendChild(document.createTextNode(' '));
        words.push({ el: w, s: si });
      });
    });
    var at = sentences[0].textContent.split(/\s+/).length + 4; /* still frame: "turned", as in the app */
    function paint() {
      words.forEach(function (w, i) { w.el.classList.toggle('on', i === at); });
      sentences.forEach(function (s, i) { s.classList.toggle('on', i === words[at].s); });
    }
    at = Math.min(at, words.length - 1);
    paint();
    if (reduceMotion) return; /* loops stop on a still frame */
    var seen = true;
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (en) { seen = en[0].isIntersecting; }).observe(box);
    }
    setInterval(function () {
      if (document.hidden || !seen) return;
      at = (at + 1) % words.length;
      paint();
    }, 380);
  })();

  /* ---------- Video ---------- */
  (function () {
    var vid = $('#reel');
    var cover = $('#reel-cover');
    var play = $('#reel-play');
    if (!vid || !cover || !play) return;
    function missing() {
      play.hidden = true;
      var p = $('#reel-msg');
      if (p) p.textContent = 'The video is on its way. For now, scroll down to see what Sunlit can do.';
      cover.hidden = false;
      vid.removeAttribute('controls');
    }
    var src = $('source', vid);
    if (src) src.addEventListener('error', missing);
    vid.addEventListener('error', missing);
    play.addEventListener('click', function () {
      cover.hidden = true;
      vid.setAttribute('controls', '');
      stopReading();
      var p = vid.play();
      if (p && p.catch) p.catch(function () {});
      vid.focus();
    });
  })();

  /* ---------- Listen to this page ----------
     A small taste of the real thing, using the voice built into the browser.
     Nothing is sent anywhere. Sunlit itself uses much more natural voices. */
  var synth = window.speechSynthesis;
  var canSpeak = !!(synth && window.SpeechSynthesisUtterance);
  var player = $('#player');
  var blocks = [];
  var idx = -1;
  var session = 0;
  var playing = false;
  var rates = [0.7, 0.85, 1, 1.15, 1.3];
  var rateAt = 2;
  var hasHL = !!(window.CSS && CSS.highlights && window.Highlight);

  function collect() {
    var main = $('main');
    if (!main) return [];
    return $all('h1, h2, h3, p, li, figcaption', main).filter(function (el) {
      if (el.closest('[data-noread], [hidden], [aria-hidden="true"]')) return false;
      if (el.parentElement && el.parentElement.closest('p, li, h1, h2, h3, figcaption')) return false;
      if (!el.getClientRects().length) return false;
      return /\S/.test(el.textContent);
    });
  }

  function textMap(el) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var p = n.parentElement;
        if (!p || p.closest('[aria-hidden="true"], svg')) return NodeFilter.FILTER_REJECT;
        if (!p.getClientRects().length) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var text = '', map = [], n;
    while ((n = walker.nextNode())) {
      map.push({ node: n, start: text.length, end: text.length + n.data.length });
      text += n.data;
    }
    return { text: text.replace(/\s/g, ' '), map: map };
  }

  function locate(map, pos) {
    for (var i = 0; i < map.length; i++) {
      if (pos <= map[i].end) return { node: map[i].node, offset: Math.max(0, pos - map[i].start) };
    }
    return null;
  }

  function clearMarks() {
    $all('.is-reading').forEach(function (el) { el.classList.remove('is-reading'); });
    if (hasHL) CSS.highlights.delete('lr-word');
  }

  function updatePlayer() {
    if (!player) return;
    var b = $('#player-toggle');
    if (b) {
      $('.i use', b).setAttribute('href', playing ? '#i-pause' : '#i-play');
      $('span', b).textContent = playing ? 'Pause' : 'Play';
    }
    var sp = $('#player-speed');
    if (sp) sp.textContent = String(rates[rateAt]) + '×';
    $all('[data-listen]').forEach(function (btn) {
      btn.setAttribute('aria-pressed', String(!player.hidden));
      btn.setAttribute('aria-label', player.hidden ? 'Listen to this page' : 'Stop listening');
      var lab = $('[data-listen-label]', btn);
      if (lab) lab.textContent = player.hidden ? lab.getAttribute('data-idle') : 'Stop listening';
      var short = $('.short', btn);
      if (short) short.textContent = player.hidden ? 'Listen' : 'Stop';
      var use = $('.i use', btn);
      if (use) use.setAttribute('href', player.hidden ? '#i-sound' : '#i-stop');
    });
  }

  function speak(i) {
    var my = ++session;
    synth.cancel();
    clearMarks();
    if (i >= blocks.length) { stopReading(); return; }
    idx = i;
    var el = blocks[i];
    var tm = textMap(el);
    if (!/\S/.test(tm.text)) { speak(i + 1); return; }
    el.classList.add('is-reading');
    var r = el.getBoundingClientRect();
    if (r.top < 90 || r.bottom > window.innerHeight - 150) {
      window.scrollTo({ top: window.scrollY + r.top - Math.max(100, window.innerHeight * 0.3), behavior: reduceMotion ? 'auto' : 'smooth' });
    }
    var u = new SpeechSynthesisUtterance(tm.text);
    u.lang = root.lang || 'en';
    u.rate = rates[rateAt];
    u.onboundary = function (ev) {
      if (my !== session || !hasHL || (ev.name && ev.name !== 'word')) return;
      var start = ev.charIndex;
      var m = /^\S+/.exec(tm.text.slice(start));
      if (!m) return;
      var a = locate(tm.map, start), z = locate(tm.map, start + m[0].length);
      if (!a || !z) return;
      try {
        var range = document.createRange();
        range.setStart(a.node, Math.min(a.offset, a.node.data.length));
        range.setEnd(z.node, Math.min(z.offset, z.node.data.length));
        CSS.highlights.set('lr-word', new Highlight(range));
      } catch (e) { /* highlight is a nicety */ }
    };
    u.onend = function () { if (my === session && playing) speak(i + 1); };
    u.onerror = function (ev) {
      if (my !== session) return;
      if (ev.error === 'interrupted' || ev.error === 'canceled') return;
      stopReading();
      say('Your browser could not read this page aloud. Sunlit itself does not need the browser voice.');
    };
    playing = true;
    updatePlayer();
    synth.speak(u);
  }

  function startReading() {
    if (!canSpeak) return;
    blocks = collect();
    if (!blocks.length) return;
    var first = 0;
    for (var i = 0; i < blocks.length; i++) {
      if (blocks[i].getBoundingClientRect().bottom > 80) { first = i; break; }
    }
    $all('video').forEach(function (v) { try { v.pause(); } catch (e) {} });
    if (toast) toast.hidden = true;
    player.hidden = false;
    speak(first);
  }
  function pauseReading() { session++; playing = false; synth.cancel(); if (hasHL) CSS.highlights.delete('lr-word'); updatePlayer(); }
  function stopReading() {
    if (!canSpeak || !player) return;
    session++; playing = false; idx = -1;
    synth.cancel();
    clearMarks();
    player.hidden = true;
    updatePlayer();
  }

  if (canSpeak && player) {
    root.classList.add('can-speak');
    $all('[data-listen]').forEach(function (b) {
      b.hidden = false;
      b.addEventListener('click', function () { if (player.hidden) startReading(); else stopReading(); });
    });
    $('#player-toggle').addEventListener('click', function () { if (playing) pauseReading(); else speak(Math.max(0, idx)); });
    $('#player-stop').addEventListener('click', stopReading);
    $('#player-back').addEventListener('click', function () { speak(Math.max(0, idx - 1)); });
    $('#player-slower').addEventListener('click', function () { rateAt = Math.max(0, rateAt - 1); if (playing) speak(idx); else updatePlayer(); });
    $('#player-faster').addEventListener('click', function () { rateAt = Math.min(rates.length - 1, rateAt + 1); if (playing) speak(idx); else updatePlayer(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !player.hidden && (!opts || opts.hidden)) stopReading(); });
    window.addEventListener('pagehide', function () { synth.cancel(); });
    synth.cancel(); /* a reload can leave the browser voice mid-sentence */
    updatePlayer();
  }
})();
