# SPEC: Pocket Read Aloud sizzle reel (storyline A, "The comments come alive")

GOAL:    The viewer thinks: I can highlight anything, even a comment thread, and hear it right away in a
         voice I picked, all on my own computer.
OUTPUT:  HyperFrames, 1920 x 1080, 30 fps. Project: promo/reel/
TIME:    25.0 s x 30 = 750 frames. The voices are the clock; the music bed (bed-a, ~133 bpm) sits under them.
LOOK:    Home world = a light browser (chrome #DEE1E6 / tab #FFFFFF / page #FFFFFF, ink #1C2422).
         Page type: Poppins 700, 64 px headline, -1.5% tracking; Lato 400, 34 px body, line-height 1.5.
         The page is shown at 1.6-2x its real size (a 1200 px column, set left at x=300, not centred).
         The product = the real popup markup + real extension/style.css (dark theme), at 2x scale.
         Accent mint #5FD4B0 is rationed: the text selection, the speaking comment's rule and voice tag,
         the "0.3 s" figure, and the end card. Navy #0D1117 for the speed band and the end card only.
         Shadows on floating UI: 0 24 64 rgba(0,0,0,.28). No grain or vignette.
OBJECTS: Browser: a tab with favicon + title, a speaker glyph in the tab while audio plays, an address bar
         "gardennotes.blog/balcony-tomatoes", the Pocket icon (real icon128.png) in the toolbar.
         Cursor: a black macOS-style arrow, 64 px tall (6% of frame), white 3 px outline.
         Context menu: real Chrome-style menu, "Pocket Read Aloud" item with its real icon.
         Comments: avatar circle with initial, handle, time, body text 34 px.
         Finder-style "voices" folder window with .wav file rows (a real analogue the viewer knows).
MOTION:  enter = expo.out / power4.out; camera + scroll = power2.inOut 0.5-0.6 s; exits power3.in, 60% of
         entry time. Popup opens as a scale-from-icon morph (0.25 s, power3.out, blur 8 -> 0).
         Cursor moves power2.inOut 0.35-0.5 s and clicks 4 frames before the thing it causes.
SHOTS:
  S1 0.0-4.8   page top. Frame 0 already shows the article. Cursor drags a selection across the
               tomato paragraph (0.15-0.95), right-clicks, the menu opens, "Pocket Read Aloud" is clicked (1.15).
               Voice F_Julia starts 1.35. A navy band wipes in bottom-left at 1.5: "0.3 s" mint 140 px +
               "click to voice · on your CPU" 40 px. Holds, then wipes out at 4.5.
  S2 4.8-7.8   the page scrolls to "3 Comments" (4.8-5.4). Cursor to the toolbar icon, click 5.6, the popup
               morphs open at 2x. Punch on "Server address: localhost" with the label "All local" (5.9-6.6).
               Click the voice select 6.6; the list drops; "Set: Comments" picked 7.0; Current Voice/Set
               updates; popup closes into its icon 7.45-7.7.
  S3 7.8-19.2  three comments, one take. Each: cursor selects the comment, a key cap "Ctrl+Shift+S" pops,
               a voice plays, the comment's left rule turns mint and a voice tag shows its voice name.
               C1 M_Theo 8.3; C2 Natalie 11.0; C3: the selection on "lol imo..." -> Dictionary tab pops open
               (14.1), rows "lol -> laugh out loud", "imo -> in my opinion" land (14.4, 14.7), it closes (15.2),
               M_Andrew reads 15.45 with a "heard:" line under the comment.
  S4 19.2-22.0 a Finder "voices" window whips in from the left; F_Elizabeth.wav is dragged in and drops
               (19.9); the popup voice list shows F_Elizabeth highlighted (20.1); she says her line (20.2).
  S5 22.0-25.0 end card: a navy colour flood rises from the toolbar icon; the logo is carried up into the
               centre, the wordmark wipes in, then the tagline "All local · Runs on your CPU" and the
               URL github.com/psdwizzard/Pocket-Read-Aloud. F_Julia says "Pocket Read Aloud." at 22.7.
               Hold to 25.0.
SOUND:   voices at 1.0; music bed 0.16 under voices, 0.5 under the end card; clicks on real clicks,
         a whoosh on the scroll and the Finder whip, a pop on the drop, the riser on the end card only.
BANNED:  dark void with floating UI; glow/particles; purple/blue gradients; everything centred before
         the end card; fade-and-slide-up on every element; text moving while read; corner labels/HUD;
         three cards in a row; logo docked in a corner; invented product UI (the popup is the real markup);
         famous-person voice clones.
QA:      0.0 (thumbnail: the article is readable), 1.0 (selection + menu), 2.2 (speed band), 6.2 (localhost
         punch), 7.1 (Set: Comments), 9.5 / 12.5 / 16.5 (each comment reading + tag), 14.6 (dictionary rows),
         20.3 (new voice in list), 24.0 (end card).
