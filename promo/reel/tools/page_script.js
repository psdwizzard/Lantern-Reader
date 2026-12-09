(function () {
  const tl = gsap.timeline({ paused: true });
  const SCROLL = 900;
  const PY = (y) => 142 + y - SCROLL;                       // page y -> screen y after scrolling
  const P = (nx, ny) => [1880 - (340 - nx) * 1.6, 146 + ny * 1.6]; // popup native -> screen (unzoomed)
  const ZOOM = { scale: 1.35, x: -688, y: -454 };           // camera framing on the open popup
  const CTEXT = (n) => PY(1070 + (n - 1) * 150 + 74);       // comment n text centre y

  // ---- helpers ----
  const move = (xy, t, d = 0.45, ease = "power2.inOut") => tl.to("#pg-cursor", { x: xy[0], y: xy[1], duration: d, ease }, t);
  const click = (t) => tl.fromTo("#pg-cursor svg", { scale: 1 }, { scale: 0.84, duration: 0.07, yoyo: true, repeat: 1, transformOrigin: "10% 5%", ease: "power1.out" }, t);
  const sel = (id, t, d) => tl.fromTo(id, { backgroundSize: "0% 100%" }, { backgroundSize: "100% 100%", duration: d, ease: "none" }, t);
  const unsel = (id, t) => tl.to(id, { backgroundSize: "0% 100%", duration: 0.15, ease: "power1.in" }, t);
  const popIn = (id, t) => tl.fromTo(id, { scale: 0.06, opacity: 0, filter: "blur(8px)" }, { scale: 1.6, opacity: 1, filter: "blur(0px)", duration: 0.3, ease: "power3.out" }, t);
  const popOut = (id, t) => tl.to(id, { scale: 0.06, opacity: 0, duration: 0.18, ease: "power3.in" }, t);
  const swap = (from, to, t) => { tl.set(to, { opacity: 1, scale: 1.6 }, t); tl.set(from, { opacity: 0 }, t); };
  const zoomIn = (t) => tl.to("#pg-cam", { ...ZOOM, duration: 0.6, ease: "power2.inOut" }, t);
  const zoomOut = (t) => tl.to("#pg-cam", { scale: 1, x: 0, y: 0, duration: 0.6, ease: "power2.inOut" }, t);
  const type = (id, t, n, perChar = 0.07) => tl.fromTo(id, { clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)", duration: n * perChar, ease: `steps(${n})` }, t);
  const press = (id, t) => tl.fromTo(id, { scale: 1 }, { scale: 0.94, duration: 0.08, yoyo: true, repeat: 1, ease: "power1.out" }, t);
  const keys = (x, y, t) => {
    tl.fromTo("#pg-keys", { x, y, opacity: 0, scale: 0.7 }, { x, y, opacity: 1, scale: 1, duration: 0.16, ease: "back.out(2)" }, t);
    tl.to("#pg-keys", { opacity: 0, duration: 0.18, ease: "power1.in" }, t + 0.9);
  };
  const speaking = (a, b) => { tl.set("#pg-spk", { opacity: 1 }, a); tl.set("#pg-spk", { opacity: 0 }, b); };
  const voiceMark = (n, a, b) => {
    tl.fromTo(`#pg-c${n}-bar`, { scaleY: 0 }, { scaleY: 1, duration: 0.3, ease: "expo.out" }, a);
    tl.fromTo(`#pg-c${n}-tag`, { opacity: 0, filter: "blur(6px)" }, { opacity: 1, filter: "blur(0px)", duration: 0.18, ease: "power4.out" }, a);
    tl.to(`#pg-c${n}-bar`, { opacity: 0.35, duration: 0.25 }, b);
    speaking(a, b);
  };
  const selectComment = (n, t, x1, dy = 0) => {
    move([388, CTEXT(n) - 4 - dy], t - 0.35, 0.35);
    sel(`#pg-c${n}-l`, t, 0.55);
    move([x1, CTEXT(n) - 4 - dy], t, 0.55, "none");
  };

  // ---- initial states ----
  tl.set("#pg-cursor", { x: 1500, y: 1200 }, 0);
  tl.set(["#pg-ctx", "#pg-keys", "#ps1", "#ppl", "#pdc",
          "#ps1-list", "#ps1-selB", "#ps1-cvB",
          "#ppl-ck-Voice1", "#ppl-ck-Voice2", "#ppl-ck-Voice3", "#ppl-ck-Voice4", "#ppl-ck-Voice5",
          "#pdc-e1", "#pg-c1-tag", "#pg-c2-tag", "#pg-c3-tag", "#pg-c4-tag"], { opacity: 0 }, 0);
  tl.set(["#ps1", "#ppl", "#pdc"], { scale: 0.06 }, 0);
  tl.set(["#pg-c1-bar", "#pg-c2-bar", "#pg-c3-bar", "#pg-c4-bar"], { scaleY: 0 }, 0);

  // ── 1. Read anything + speed ─────────────────────────────────────────────
  tl.set("#pg-cursor", { x: 296, y: 562 }, 0.0);
  move([296, 562], 0.0, 0.1);
  sel("#pg-l1", 0.6, 0.8);
  move([1050, 562], 0.6, 0.8, "none");
  sel("#pg-l2", 1.4, 0.5);
  move([866, 620], 1.4, 0.5, "power1.out");
  click(2.1);
  tl.fromTo("#pg-ctx", { opacity: 0, scale: 0.96 }, { opacity: 1, scale: 1, duration: 0.1, ease: "power2.out" }, 2.15);
  move([1000, 828], 2.6, 0.35);
  click(3.02);
  tl.to("#pg-ctx", { opacity: 0, duration: 0.08 }, 3.08);
  move([1500, 1200], 3.4, 0.6, "power2.in");
  speaking(3.32, 7.36);
  unsel("#pg-l1", 8.0); unsel("#pg-l2", 8.0);

  // ── 2. All local ────────────────────────────────────────────────────────
  tl.to("#pg-page", { y: -SCROLL, duration: 0.7, ease: "power2.inOut" }, 8.2);
  move([1790, 110], 8.9, 0.55);
  click(9.52);
  popIn("#ps1", 9.6);
  zoomIn(10.0);
  tl.to("#ps1-ip", { boxShadow: "0 0 0 2px #5FD4B0", duration: 0.2 }, 10.8);
  move([1700, 640], 10.7, 0.5);
  tl.to("#ps1-ip", { boxShadow: "0 0 0 0px #5FD4B0", duration: 0.2 }, 12.9);

  // ── 3. Playlists: pick a set, hear it on the comments ──────────────────
  move(P(170, 481), 13.1, 0.45);
  click(13.6);
  tl.fromTo("#ps1-list", { opacity: 0, scaleY: 0.6 }, { opacity: 1, scaleY: 1, duration: 0.14, ease: "power3.out" }, 13.65);
  move(P(108, 450), 13.9, 0.4);
  click(14.4);
  tl.to("#ps1-list", { opacity: 0, duration: 0.1 }, 14.46);
  tl.set(["#ps1-selB", "#ps1-cvB"], { opacity: 1 }, 14.46);
  tl.set(["#ps1-selA", "#ps1-cvA"], { opacity: 0 }, 14.46);
  zoomOut(15.0);
  move([1000, 500], 15.25, 0.3);
  click(15.6);
  popOut("#ps1", 15.65);
  selectComment(1, 16.1, 1170);
  keys(1200, CTEXT(1) - 30, 16.8);
  voiceMark(1, 17.1, 20.53);
  unsel("#pg-c1-l", 20.9);
  selectComment(2, 21.2, 1220);
  keys(1250, CTEXT(2) - 30, 21.9);
  voiceMark(2, 22.2, 25.3);
  unsel("#pg-c2-l", 25.6);

  // ── 4. How to build a playlist ─────────────────────────────────────────
  move([1790, 110], 25.75, 0.5);
  click(26.3);
  popIn("#ps1", 26.38);
  zoomIn(26.7);
  move(P(170, 190), 26.85, 0.4);
  click(27.3);
  swap("#ps1", "#ppl", 27.38);
  move(P(250, 272), 27.5, 0.35);
  click(27.9);
  type("#ppl-name", 28.05, 8, 0.09);
  [["Voice1", 363.6], ["Voice2", 391], ["Voice4", 445.8], ["Voice5", 473.2]].forEach(([v, ny], i) => {
    const t = 29.0 + i * 0.42;
    move(P(52, ny), t - 0.3, 0.28);
    click(t);
    tl.set(`#ppl-ck-${v}`, { opacity: 1 }, t + 0.04);
  });
  move(P(170, 521), 30.55, 0.4);
  click(31.0);
  press("#ppl-save", 31.0);
  zoomOut(31.7);
  move([1000, 500], 31.95, 0.3);
  click(32.3);
  popOut("#ppl", 32.35);

  // ── 5. Dictionary: basil said wrong, fixed, said again ─────────────────
  selectComment(3, 33.0, 1280);
  keys(1310, CTEXT(3) - 30, 33.7);
  voiceMark(3, 34.0, 37.51);
  unsel("#pg-c3-l", 37.8);
  move([1790, 110], 37.75, 0.5);
  click(38.3);
  popIn("#ps1", 38.38);
  zoomIn(38.7);
  move(P(272, 190), 38.85, 0.4);
  click(39.3);
  swap("#ps1", "#pdc", 39.38);
  move(P(139, 272), 39.5, 0.3);
  click(39.85);
  type("#pdc-w1", 40.0, 5, 0.1);
  move(P(139, 334), 40.45, 0.3);
  click(40.75);
  type("#pdc-p1", 40.9, 7, 0.08);
  move(P(284, 334), 41.35, 0.3);
  click(41.7);
  press("#pdc-add", 41.7);
  tl.fromTo("#pdc-e1", { opacity: 0, x: -14 }, { opacity: 1, x: 0, duration: 0.2, ease: "expo.out" }, 41.76);
  tl.set(["#pdc-w1", "#pdc-p1"], { opacity: 0 }, 41.8);
  zoomOut(42.6);
  move([1000, 500], 42.85, 0.3);
  click(43.2);
  popOut("#pdc", 43.25);
  selectComment(3, 43.8, 1280);
  keys(1310, CTEXT(3) - 30, 44.5);
  tl.fromTo("#pg-c3-bar", { opacity: 0.35 }, { opacity: 1, duration: 0.2 }, 44.8);
  tl.to("#pg-c3-bar", { opacity: 0.35, duration: 0.25 }, 48.32);
  speaking(44.8, 48.32);
  unsel("#pg-c3-l", 48.7);

  // ── 6. Any voice (told by the callout) + last comment ──────────────────
  tl.to("#pg-page", { y: -SCROLL - 260, duration: 0.5, ease: "power2.inOut" }, 48.75);   // lift comment 4 clear of the callout
  selectComment(4, 49.35, 1150, 260);
  keys(1180, CTEXT(4) - 290, 49.85);
  voiceMark(4, 50.1, 53.3);
  move([1500, 1200], 50.4, 0.6, "power2.in");

  window.__timelines["page"] = tl;
})();
