/* Mockup helper only: injects the icon sprite, theme toggle, and tiny demo toggles.
   Works from file:// (no fetch, no modules). In the product, ship the sprite as an inline <svg>. */
(function () {
  var I = {
    play: '<path d="M8 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 8 5.5z" fill="currentColor" stroke="none"/>',
    pause: '<rect x="6" y="5" width="4.5" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="4.5" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none"/>',
    cog: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.9 2.9l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.9-2.9l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.9-2.9l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.9 2.9l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    right: '<path d="M9 6l6 6-6 6"/>',
    left: '<path d="M15 6l-6 6 6 6"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
    upload: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
    screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/><path d="M10 8.2v3.6l3.2-1.8z" fill="currentColor"/>',
    trash: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12M10 11v5.5M14 11v5.5"/>',
    undo: '<path d="M8 5L4 9l4 4"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
    sound: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8.5 8.5 0 0 1 0 11"/>',
    book: '<path d="M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zM12 6.5v13"/>',
    ruler: '<rect x="3" y="9" width="18" height="6" rx="1.5"/><path d="M3 5h18M3 19h18" opacity=".4"/>',
    tap: '<path d="M9 11.5V6a1.8 1.8 0 0 1 3.6 0v5l4.2.9a2 2 0 0 1 1.6 2.3l-.6 3.6A3 3 0 0 1 14.8 20H12a3 3 0 0 1-2.4-1.2L6 14.2a1.6 1.6 0 0 1 2.4-2z"/>',
    sentence: '<rect x="3" y="9" width="18" height="6" rx="2" fill="currentColor" opacity=".3" stroke="none"/><path d="M4 6h13M5 12h14M4 18h9"/>',
    word: '<rect x="8" y="8.5" width="8" height="7" rx="2" fill="currentColor" opacity=".35" stroke="none"/><path d="M3 12h3M9.5 12h5M18 12h3M3 6h18M3 18h12"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18"/>',
    site: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 9h18M6.5 6.8h.01M9.5 6.8h.01"/>',
    mix: '<path d="M3 7h3.5c4 0 5 10 9 10H20M3 17h3.5c1.3 0 2.3-1 3.2-2.4M13.3 9.4C14.2 8 15.2 7 16.5 7H20M17.5 4.5L20 7l-2.5 2.5M17.5 14.5L20 17l-2.5 2.5"/>',
    keys: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M7.5 14h9"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5h.01"/>',
    plug: '<path d="M9 3v5M15 3v5M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0zM12 17v4"/>',
    cloud: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5a4 4 0 0 1-.5 8z"/><path d="M9.5 13.5l2 2 3.5-4"/>',
    edit: '<path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8.5 19z"/>',
    warn: '<path d="M12 4l9 15.5H3z"/><path d="M12 10v4.5M12 17h.01"/>',
    type: '<path d="M4 19l5-14h1l5 14M6 14h7M17 19v-6.5a2.5 2.5 0 0 1 5 0V19M17 16.5h5"/>',
    heart: '<path d="M12 20s-7.5-4.5-7.5-10A4.3 4.3 0 0 1 12 7.5 4.3 4.3 0 0 1 19.5 10c0 5.5-7.5 10-7.5 10z"/>',
    cut: '<circle cx="6" cy="6.5" r="2.5"/><circle cx="6" cy="17.5" r="2.5"/><path d="M8 8l12 9.5M8 16L20 6.5"/>',
    dict: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11"/><path d="M9 8h6"/>',
    grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3"/>',
    open: '<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
    person: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>'
  };
  var logo =
    '<symbol id="lr-logo" viewBox="0 0 64 64">' +
      '<rect width="64" height="64" rx="15" fill="#0E141B"/>' +
      '<circle cx="32" cy="36" r="22" fill="#FFC56B" opacity=".16"/>' +
      '<path d="M23 15a9 9 0 0 1 18 0" fill="none" stroke="#FFC56B" stroke-width="3.5" stroke-linecap="round"/>' +
      '<rect x="20" y="15" width="24" height="6" rx="3" fill="#FFC56B"/>' +
      '<rect x="18" y="23" width="28" height="26" rx="9" fill="#FFE2AE"/>' +
      '<path d="M28.5 29.8v12.4a1.4 1.4 0 0 0 2.1 1.2l10.3-6.2a1.4 1.4 0 0 0 0-2.4l-10.3-6.2a1.4 1.4 0 0 0-2.1 1.2z" fill="#0E141B"/>' +
      '<rect x="21" y="51" width="22" height="5" rx="2.5" fill="#FFC56B"/>' +
    '</symbol>';
  // Mark only (no tile), for use on our own dark or light surfaces
  var mark =
    '<symbol id="lr-mark" viewBox="14 4 36 54">' +
      '<path d="M23 15a9 9 0 0 1 18 0" fill="none" stroke="#F0A93A" stroke-width="3.5" stroke-linecap="round"/>' +
      '<rect x="20" y="15" width="24" height="6" rx="3" fill="#F0A93A"/>' +
      '<rect x="18" y="23" width="28" height="26" rx="9" fill="#FFD68F"/>' +
      '<path d="M28.5 29.8v12.4a1.4 1.4 0 0 0 2.1 1.2l10.3-6.2a1.4 1.4 0 0 0 0-2.4l-10.3-6.2a1.4 1.4 0 0 0-2.1 1.2z" fill="#1A1206"/>' +
      '<rect x="21" y="51" width="22" height="5" rx="2.5" fill="#F0A93A"/>' +
    '</symbol>';
  var s = '<svg xmlns="http://www.w3.org/2000/svg" style="display:none" aria-hidden="true">' + logo + mark;
  Object.keys(I).forEach(function (k) { s += '<symbol id="i-' + k + '" viewBox="0 0 24 24">' + I[k] + '</symbol>'; });
  s += '</svg>';
  document.body.insertAdjacentHTML('afterbegin', s);

  // Theme: ?theme=light or the toggle in the mock bar
  var root = document.documentElement;
  var m = /[?&]theme=(light|dark)/.exec(location.search);
  root.setAttribute('data-theme', m ? m[1] : 'dark');
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-mock-theme]');
    if (t) root.setAttribute('data-theme', root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
    var sw = e.target.closest('[role="switch"]');
    if (sw) sw.setAttribute('aria-checked', sw.getAttribute('aria-checked') !== 'true');
    var p = e.target.closest('.lr-chip, .lr-iconbtn[aria-pressed]');
    if (p) p.setAttribute('aria-pressed', p.getAttribute('aria-pressed') !== 'true');
  });
})();
