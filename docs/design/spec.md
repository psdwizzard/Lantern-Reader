# Lantern Reader: UX and visual design spec

Version 1 · 2026-12-09 · Covers the popup, Settings, Voice Library, Add-a-voice wizard, on-page overlays and brand.
Mockups: `docs/design/mockups/*.html` (open by double-click; no server). Screenshots: `mockups/shots/`.
Shared CSS to lift straight into the product: `mockups/tokens.css` and `mockups/components.css`.

---

## 1. Principles

1. **If you can use it by ear, it is easy enough.** Every choice that is hard to judge by reading has a round ▶ "hear it" button: voices, tricky words, help text, the script lines, the new voice.
2. **Short words.** Sentences of 12 words or fewer. Year-3 vocabulary. No jargon on main screens ("server", "TTS", "model", "token" appear only inside *Connection → advanced* and the one-time setup).
3. **Icon and word, together.** No icon-only controls on primary surfaces. The few icon-only buttons (star, close, bin, ▶) are universal, 44 px, and have `aria-label` + tooltip.
4. **Big, calm targets.** 44 px minimum, 48 px default, 64 px for Play. One amber thing per screen: the next best action.
5. **Never a dead end.** Every error says what happened and offers one button that fixes it. Deletes are undoable for 8 seconds (and for 30 days from the server trash). Nothing asks "Are you sure?".
6. **Never colour alone.** On/selected states also carry a tick, a weight change or a shape change. The focus ring is blue so it is never confused with amber "selected".
7. **Quiet by default.** No walls of text, no badges that count, no nagging. Advanced things are tucked away, not removed.
8. **It saves itself.** No Save buttons in Settings or the voice editor. Show a small "Saved" tick.

## 2. Brand

**Name:** Lantern Reader. **Tagline (recommended):** "Light the way to reading." It is shorter, says what the product does, and reads well aloud. Keep "Lighting the way to a better future" for the website's founder story.

**Logo:** a lantern whose flame is a Play triangle ("press play, light the lantern"). Arc handle, cap, rounded glass body, base. Two forms:
- **Tile** (`mockups/logo.svg`, symbol `#lr-logo`): amber lantern on an ink squircle (`#0E141B`, corner radius 23%) with a soft glow disc. Use for the extension icon, store, favicon, About.
- **Mark** (symbol `#lr-mark` in `mock.js`): lantern only, for our own headers on dark or light.
- At 16 px drop the handle and base: glass body + play flame only. Clear space = the cap height on all sides. Never recolour, tilt or put it on amber.
- Wordmark: "Lantern Reader" in Lexend 650, sentence case, `--lr-text`. Never all caps.

**Voice of the copy:** a kind, patient teacher. Says "we" for Lantern and "you" for the reader. Never blames ("We could not hear the voice well", not "Your recording is too quiet"). No exclamation marks. No emoji in the UI.

**Imagery:** warm light on deep ink. One soft amber glow at the top of each page (`--lr-bg-glow`); surfaces are flat and opaque (the old glass blur is gone: it cost contrast).

## 3. Tokens

Exact values live in `mockups/tokens.css`. All are prefixed `--lr-` so they are safe inside a shadow root on any page. Dark is the default; light is `<html data-theme="light">`; "Same as my computer" sets the attribute from `prefers-color-scheme`.

### Colour

| Token | Dark | Light | Use |
|---|---|---|---|
| `--lr-bg` | `#0E141B` | `#FAF6EE` | page |
| `--lr-bg-glow` | `rgba(255,197,107,.10)` | `rgba(255,190,85,.22)` | top glow |
| `--lr-surface` | `#16202B` | `#FFFFFF` | cards |
| `--lr-surface-2` | `#1E2A37` | `#F4EEE3` | controls |
| `--lr-surface-3` | `#293748` | `#EAE2D4` | control hover, badges |
| `--lr-border` | `#2F3E50` | `#E0D7C7` | dividers (decorative) |
| `--lr-border-strong` | `#6F8298` | `#857C6C` | control outlines (≥ 3.7:1) |
| `--lr-text` | `#F4EFE6` | `#1A2430` | main text (16.2 / 14.5 : 1) |
| `--lr-text-2` | `#B8C1CC` | `#485362` | secondary (9.0 / 7.8 : 1) |
| `--lr-text-3` | `#94A0AE` | `#5C6776` | hints, placeholders (≥ 5.0 : 1) |
| `--lr-accent` | `#FFC56B` | `#FFBE55` | amber fills |
| `--lr-accent-hover` / `-press` | `#FFD38F` / `#EFAF4A` | `#FFCB78` / `#F0A93A` | |
| `--lr-on-accent` | `#1A1206` | `#1A1206` | text on amber (11.9 / 11.3 : 1) |
| `--lr-accent-text` | `#FFC56B` | `#855000` | amber as text or icon (≥ 5.8 : 1) |
| `--lr-accent-wash` | `rgba(255,197,107,.14)` | `rgba(255,190,85,.26)` | selected backgrounds |
| `--lr-ok` / `--lr-warn` / `--lr-danger` | `#6FD6A8` / `#FFB454` / `#FF8E8E` | `#1B7550` / `#855000` / `#B3261E` | status (always with icon + words) |
| `--lr-focus` | `#8CCBFF` | `#0B5CAD` | focus ring only |

Reading highlights are the same in both themes because they sit on other people's pages:
`--lr-hl-word-bg #FFC04D` with `--lr-hl-word-text #1A1206` (11.4:1); `--lr-hl-sentence-on-light #FFEBC2` (page text unchanged; 14.8:1 with near-black text); `--lr-hl-sentence-on-dark rgba(255,197,107,.24)`; ruler dim `rgba(20,26,34,.55)` on light pages, `rgba(0,0,0,.62)` on dark; ruler edge `#FFC04D`.
Reader paper: cream `#FBF3E0` (default), white `#FFFFFF`, mint `#E6F3EA`, night `#131A22`.

All text pairs meet WCAG AA (4.5:1); main and secondary text meet AAA. Measured ratios are in the table.

### Type

UI font: `"Lexend", "Atkinson Hyperlegible", -apple-system, "Segoe UI", system-ui, sans-serif`. Bundle Lexend (variable), Atkinson Hyperlegible and OpenDyslexic as WOFF2 inside the extension (all OFL). The mockups only name them, so they fall back to the system font on machines without them.

| Token | Size | Use |
|---|---|---|
| `--lr-text-xs` | 13 px | badges and mini-player labels only. Never a sentence |
| `--lr-text-sm` | 15 px | hints, secondary lines |
| `--lr-text-md` | 16 px | body. The floor for any sentence |
| `--lr-text-lg` | 18 px | buttons, row titles, inputs |
| `--lr-text-xl` | 22 px | card and section titles, Play |
| `--lr-text-2xl` | 28 px | page and dialog titles |
| `--lr-text-3xl` | 36 px | hero numbers (timer uses 56 px) |

Line height 1.5 (1.25 for headings). Letter spacing 0.01em. Weights 400 / 500 / 650. Sentence case everywhere. Left aligned; never justified, never italic for emphasis, never underlined except links.
Reader view text: 22 px default (16 to 32), line height 1.8, letter spacing 0.035em, word spacing 0.14em, column ≤ 34em.

### Space, shape, motion

- Space (4 px grid): `--lr-1` 4 · `-2` 8 · `-3` 12 · `-4` 16 · `-5` 20 · `-6` 24 · `-8` 32 · `-10` 40 · `-12` 48 · `-16` 64.
- Size: `--lr-target` 44 px, `--lr-control` 48 px, `--lr-control-lg` 64 px.
- Radius: 8 / 12 / 16 / 24 / pill. Border 1.5 px on controls, 1 px on dividers.
- Shadows: `--lr-shadow-1..3`; `--lr-glow` only on the primary action and the selected card.
- Motion: `--lr-fast` 120 ms (press, hover), `--lr-base` 200 ms (toggles, chips), `--lr-slow` 320 ms (sheets, dialogs); ease `cubic-bezier(.2,.8,.2,1)`.
  - Motion explains, never decorates: a sheet slides from where it was opened; the word highlight moves, it does not flash.
  - Nothing loops except "sound is playing" bars, spinners and the Reading-help illustrations.
  - `prefers-reduced-motion: reduce`: all durations go to 0, loops stop on a still frame, the ruler and highlights jump instead of glide, page auto-scroll is instant. (Implemented at the bottom of both CSS files.)

## 4. Components

All in `components.css`. State comes from native pseudo-classes and ARIA attributes, so the CSS and the accessibility tree cannot disagree.

| Component | Class | States |
|---|---|---|
| Button | `.lr-btn` + `--primary` `--ghost` `--danger` `--lg` `--sm` `--block` | default; hover = one surface step lighter; active = scale .98; focus = blue ring; disabled = 45% opacity, no glow, `disabled`; loading = `aria-busy="true"` adds a spinner before the label and blocks clicks (label stays) |
| Icon button | `.lr-iconbtn` | 44 px; `aria-pressed="true"` fills the icon amber (star); always `aria-label` |
| Hear button | `.lr-hear` (`--lg` 64 px, `--say` speaker icon for spoken help) | idle ▶; playing = `aria-pressed="true"`, solid amber, pause icon, label changes to "Stop …"; loading = `aria-busy` spinner; disabled 45%. Only one thing plays at a time: starting one stops the others |
| Chip | `.lr-chip` | toggle button; on = `aria-pressed="true"`: amber wash + amber border + "✓" + weight 500 |
| Badge | `.lr-badge` (`--yours` amber, `--starter` outlined) | read-only facts; order: Yours/Starter · sex · accent · age · style |
| Switch | `.lr-switch` | `<button role="switch" aria-checked>`; 56×32 track with a 44 px hit area; on = amber track + knob with a tick |
| Field | `.lr-field` `.lr-label` `.lr-input` `.lr-select` `.lr-textarea` `.lr-search` | 48 px; error = `aria-invalid="true"` red border + `.lr-error` line (icon + words) linked by `aria-describedby` |
| Slider | `.lr-slider` | 44 px tall hit area, 28 px thumb, filled track via `--fill` |
| Segmented | `.lr-seg` | `role="radiogroup"` of `role="radio"` (or tablist); arrows move, selection follows focus |
| Card | `.lr-card` | flat surface, 16 px radius |
| Notice | `.lr-notice` `--ok` `--warn` `--danger` | icon + bold 2 to 4 word title + one sentence + at most two buttons |
| Toast | `.lr-toast` | bottom centre, inverse colours, one action (Undo), stays 8 s, pauses on hover/focus, `role="status"` |
| Empty | `.lr-empty` | icon, title, one line, one button |
| Avatar | `.lr-avatar` | first letter of the voice name |
| Playing bars | `.lr-bars` | three bars; frozen under reduced motion |
| Top bar | `.lr-topbar`, `.lr-sync` | sticky, full pages only |

Loading rule: anything that takes over 300 ms shows a spinner and a few words ("Getting the voice ready…"). Over 5 s, add a rough time. Skeletons are not used.

## 5. Popup

Mockup: `popup.html` (four states). 380 px wide, content about 550 px tall, never scrolls on the main screen.

Order, top to bottom (nothing else goes here):

1. **Header** (48 px): mark + "Lantern Reader"; right: ghost button `⚙ Settings` (opens Settings in a tab).
2. **Play / Stop**: `▶ Play` (primary, 64 px, fills the row) and `■ Stop` (64 px, disabled until something is playing). While reading, Play becomes `❚❚ Pause`; paused shows `▶ Play`.
3. **Status line** (one line, `role="status"`):
   - idle: "Pick some words, or press Play to hear the page."
   - loading: spinner + "Getting the voice ready…"
   - reading: playing bars + "Reading" + progress bar
   - translating: "Changing it to Español…"
   - done: "All done."
4. **Voice**: one big box. Left part is the picker trigger: name (18 px bold), star if favourite, badges on one line (clipped, never wrapped). Then a ▶ hear button, then a chevron. The trigger and the hear button are siblings, not nested.
5. **Speed**: label + live value ("1× · Normal"). `− Slower` · slider · `Faster +`. Range 0.5 to 2 in 0.1 steps; buttons step 0.1. Value words: ≤ 0.7 "Slow", 0.8 to 0.9 "A bit slow", 1 "Normal", 1.1 to 1.4 "A bit fast", ≥ 1.5 "Fast". Changes apply to the current read at once; pitch stays the same.
6. **Read in**: globe + label + select: "Same as the page" (default), English, Español, Français, Deutsch, Italiano, Português, Nederlands (each in its own language). First use of a language shows "Getting Español ready… about a minute. One time only."
7. **Site switch**: "Always use this voice on **mail.google.com**" + switch. On: this site is pinned to the voice shown. Changing the voice while it is on updates the pin. Hidden on pages with no site (new tab, `chrome://`).

**Voice picker (open).** A sheet that slides up over the whole popup (it needs the room). Top: `←` Back + "Pick a voice"; search field (placeholder "Find a voice", focused on open); one scrolling row of chips (Female, Male, the accents and languages that exist in the list, Yours). List groups: "★ Favourites", then "All voices · n", with Mixes inside as rows badged "Mix · 3 voices". Row (64 px): ▶ hear, name + badges, ✓ on the chosen one, ☆ star. Footer: `+ Add a voice` and `All voices ↗` (both open the Voice Library).
- Click or Enter on a row chooses it, closes the sheet and returns focus to the trigger. Hearing a voice does not choose it.
- Search matches name and every badge ("scottish", "calm"). Chips combine with AND across groups, OR within a group.
- Empty: "No voices match." + `Show all voices`.

**Errors** (a notice replaces the status line; Play is disabled; the voice and speed stay visible):
- Server not reachable: "**Lantern is asleep.** Open the Lantern app on this computer, then try again." `Try again` · `🔈 Hear help`.
- Nothing to read: "**No words found here.** Try picking some words first." (Play stays enabled.)
- Page not allowed: "**Lantern can't read this page.** Try another tab."

## 6. Settings

Mockup: `settings.html`. Full tab. Sticky top bar: mark, "Settings", and on the right a quiet line with a cloud-tick: "Saved. Your settings follow you to your other computers." (tooltip: "Voices stay on this computer."). If Chrome sync is off: "Saved on this computer."
Left nav (240 px, sticky, icon + word, highlights the section in view); one card per section, max 760 px wide. Under 860 px the nav becomes a wrapped grid on top.

| Nav word | Section | Content and copy |
|---|---|---|
| Voices | Voices | "18 starter voices · 3 of yours". `Open Voice Library` (primary, new window) · `+ Add a voice` |
| Reading help | Reading help | "Turn on what helps you. Turn off what does not." Five rows, each: 112×72 animated picture, title, one line, 🔈 hear button (speaks the title and line), switch |
| Look | Appearance | Colours: Dark / Light / Same as my computer. Letters: four cards showing "Aa" in OpenDyslexic, Lexend, Atkinson, My computer's. Size slider (small A to big A, 16 to 32 px). A live preview paragraph on cream paper with the highlights |
| Tricky words | Pronunciation dictionary | "Teach Lantern how to say a name or word." Rows: Word → Say it like, ▶ test, bin. Last row is the empty add row with `Add`. Delete shows an Undo toast |
| Site voices | Site voices | "These sites always use their own voice." Rows: site, voice name, ▶, `Change` (opens the picker), bin. Help line: "To add one, open Lantern on that site and turn on 'Always use this voice'." Empty: "No site voices yet. Every site uses your main voice." |
| Mixes | Mixes | "A mix is a group of voices. Lantern picks one each time." Rows: stacked avatars, name, voice names, ▶ (plays a random member), `Edit`, bin. `+ New mix` opens a dialog: name + a tick list of voices (each with ▶). A mix needs at least 2 voices |
| Shortcut | Keyboard shortcut | Key caps "Alt + R" · "Play or pause" · `Change` (opens Chrome's shortcut page) |
| Connection | Server (advanced) | Status dot + "Lantern is running on this computer." or "Lantern is asleep. Open the Lantern app." Inside a closed `<details>` named "For grown-ups: advanced": Server address + `Test`, hint "Leave this alone unless you moved the server.", `Put it back to normal` |
| About | About | Tile logo, name, tagline, "Free. Private. No account. Version x". "Everything happens on your computer. Nothing you read is sent anywhere." `Thanks and credits` · `Get help` |

Reading-help rows (title / line):
- **Light up the sentence** / "Shows which sentence is being read."
- **Light up each word** / "Follows along, one word at a time."
- **Reading ruler** / "Dims the page so one line stands out."
- **Clean page** / "Hides ads and clutter. Just the words."
- **Click a word to hear it** / "Stuck on a word? Click it."

The pictures are pure CSS (see `.demo--*`), always drawn on cream so they look like a page; they stop on a clear still frame under reduced motion.

## 7. Voice Library

Mockup: `library.html`. Opens in its own window (about 1200×800). Top bar: mark, "Voice Library", `Voices | Mixes` tabs, `+ Add a voice` (primary).

**Tools:** search ("Find a voice"), then three labelled chip rows: Show (★ Favourites, Yours, Starter, Female, Male), Accent, Speaks. Only values that exist are shown; over 6 in a row collapses the rest behind `More`. A live count ("9 voices", `aria-live`).

**Grid:** cards min 210 px, auto-fill. First card is always the dashed "Add a voice · Yours, or someone you love". Sort: favourites, then Yours, then Starter, A to Z.

**Voice card:** 64 px ▶ top left, ☆ top right, name (22 px), badges (Yours or Starter first, then sex · accent · age · style).
- hover: lifts 2 px, stronger border. selected (`aria-current`): amber border + glow, side panel shows it.
- playing: ▶ becomes ❚❚ on solid amber; a small wave appears under the name.
- loading (just added, still encoding): spinner in the ▶, "Getting ready… about 10 seconds", not selectable.
- error: notice inside the card: "**This voice did not load.**" `Try again` · `Delete`.
- The whole card is one click target (the name is the real button, stretched); ▶ and ☆ sit above it.

**Side panel** (380 px, sticky; a bottom sheet under 980 px): 64 px ▶ + name + "✓ Saved" · close. Fields: Name · Sounds like (Female / Male / Other) · Age (Child / Young / Adult / Older) · Accent (free text with suggestions) · Style (chips, pick up to 2: Calm, Warm, Kind, Bright, Deep, Gentle, Clear) · Speaks (language) · Notes. Footer, always visible: `✓ Use this voice` (primary; sets the main voice) · `Delete`.
- Changes save on blur or 600 ms after typing stops; "Saved" fades in.
- Starter voices: fields are read-only, Delete is hidden, and the footer says "Starter voices can't be changed or deleted. You can still star them."
- Nothing selected: panel shows "Pick a voice to see its details."

**Delete:** no confirm. The card leaves at once; toast "'Test voice' deleted · Undo" for 8 s. If the voice was the main voice or pinned to sites, those fall back to the previous voice and the toast adds "Sites that used it now use your main voice." Undo restores everything.

**Empty states:** no results: "**No voices match.** Try a different word, or show everything." `Show all voices`. No own voices (filter Yours): "**No voices of your own yet.**" `+ Add a voice`. Server down: the Lantern-is-asleep notice with `Try again`.

**Mixes tab:** same grid; a mix card shows stacked avatars, name, "3 voices", ▶. Its panel is a name field and a tick list of voices.

## 8. Add-a-voice wizard

Mockup: `wizard.html`. A modal dialog (max 760 px) over the library. Header: three step pills (1 Choose · 2 Record · 3 Check; done steps show a tick) and close. Footer: Back / Cancel on the left, one primary on the right. Closing mid-way keeps the recording as a draft: "Your recording is saved. Carry on any time." Uploading a file skips step 2.

**Step 1 · "Where is the voice?"** Three large radio cards, each icon + title + one line:
- **Record my voice** / "Talk into your microphone. We will help." (pre-selected)
- **Use a file** / "A recording you already have." (opens the file picker for audio: mp3, wav, m4a, ogg; drag-and-drop onto the card also works)
- **Record this computer** / "A video or call playing in a tab." (uses the tab-share picker; before it opens: "Next, pick the tab and tick 'Share tab audio'.")
Below: 🔈 + "You need about 30 seconds of one person talking. A quiet room is best." `Next`.
Mic blocked: "**Lantern can't hear the microphone.** Click the lock in the address bar and allow the microphone." `Try again`.

**Step 2 · "Listen, then say it"**
- Left: timer ring (200 px; big number + "of 30 seconds"; fills amber; turns green with a tick at 30; can run to 60). Level meter with a marked good zone and words under it (Quiet · ✓ Good · Loud); the word that applies is bold. Big round-ended `● Record` / `■ Stop` button. `↺ Start again` (undoable).
- Right: six script lines. The current line is large on an amber wash. With "Read each line to me first" on (default), each line goes: Lantern says it (label "Listen…", speaker bars) → a soft chime → "Your turn. Say it now." (recording continues) → 1.2 s of quiet moves to the next line and ticks it. `🔈 Hear the line again` · `Skip this line`. Lantern's own speech is cut out of the recording.
- Script: "Hello. This is my reading voice." / "The quick brown fox jumps over the lazy dog." / "I like big ships, warm bread and yellow kites." / "Could you show me the way to the old lighthouse?" / "One, two, three, four, five." / "Thank you for listening. Goodbye." Loops if more time is needed.
- Live nudges (one at a time, under the meter): "A bit closer, please." / "A little softer." / "It is noisy here. Try a quieter room."
- `Next` enables at 15 s of speech. Under 30 s: "That will work. A bit more makes it better."
- Computer-audio source: no script; shows the ring, the meter and "Play the video now. We are listening."

**Step 3 · "Sounds good. Give it a name."** (problem title: "Nearly there.")
- **Sound check**: one green notice when all is well ("**Loud and clear.** Nice and steady, no crackle, long enough."). Otherwise one notice per problem, plain words, each with its fix:

| Check | Words | Fix buttons |
|---|---|---|
| Too quiet | "We could not hear the voice well. Move closer and try again." | `Record again` · `Make it louder for me` |
| Clipping | "**Too loud.** The sound is crackly. Sit a little further back." | `Record again` |
| Too much silence | "**A few long quiet bits.** We cut them out for you." | `Undo` |
| Too short | "We have 9 seconds. We need at least 15." | `Record some more` |
| Noise / music / two voices | "**We can hear other sounds.** It may still work. Have a listen." | `Record again` |

- **Trim**: "We picked the best 30 seconds. Drag the ends to change it. Or leave it." Waveform with an amber window and two 44 px handles (arrow keys move 0.5 s; Shift + arrow 5 s), ▶ plays the window.
- **Test**: 64 px ▶ "Try the new voice": "Once upon a time, a lantern lit the way home." First press shows a spinner + "Making the voice… about 10 seconds".
- **Name and badges**: Name (required; pre-filled "My voice" or the file name) · Accent · Sounds like · Age. Everything except the name is optional and editable later.
- **Consent** (large checkbox): "This is my voice, or I have permission to use it."
- `✓ Save voice` is disabled until the name and the box are filled; the line "Tick the box to save." sits beside it (`aria-describedby`). After saving: dialog closes, the new card is selected, toast "'Grandpa Joe' is ready. · Use this voice".

**"Not set up yet" state** (replaces step 1 when cloning is locked): unlit grey lantern, "**One more step to add voices**", 🔈 "To copy a voice, Lantern needs a free key. It takes about 2 minutes. You only do it once. A grown-up can help." Three rows with ticks as they complete: 1 "Make a free Hugging Face account" `Open Hugging Face ↗` · 2 "Say yes to the voice rules" ("Opens a page. Press 'Agree'.") `Open the page ↗` · 3 "Paste your key" field + `Check`. Results: "✓ All set. You can add voices now." / "That key did not work. Copy it again and paste it here." Footer: `Not now` · `Add a voice →` (enabled when done). Small print: "Starter voices work without this. Why do I need a key?" The lantern lights up (colour returns) on success.

## 9. On-page overlays

Mockup: `overlay.html`. Everything Lantern draws on a host page lives in one closed shadow root with its own copy of the tokens, `all: initial` on the host element, and `z-index: 2147483000`.

**Sentence and word highlight.** Use the CSS Custom Highlight API (`CSS.highlights`, `::highlight(lr-sentence)`, `::highlight(lr-word)`), so the page's DOM is never changed. That API only allows `background-color`, `color` and `text-decoration`, and the design stays inside that:
- sentence: background `--lr-hl-sentence-on-light`, or `--lr-hl-sentence-on-dark` when the text's computed colour is light (luminance > 0.6). Text colour untouched.
- word: background `#FFC04D`, colour `#1A1206`, 2 px underline in the same dark colour (the non-colour cue). Until real word timings exist, the word highlight uses the estimated timing; if it drifts, turning off "Light up each word" leaves a rock-solid sentence highlight.
- The page scrolls to keep the sentence in the middle third (smooth; instant under reduced motion). If the user scrolls by hand, auto-scroll stops and the mini-player shows `↧ Back to the place`.

**Reading ruler.** Two fixed dim panels with a clear band between; the band is the line box of the current word plus 40% of a line above and below, with 3 px amber edges. While reading it follows the word; when paused or idle it follows the pointer (or ↑/↓). It never blocks clicks (`pointer-events: none`).

**Click a word.** When on, hovering text shows a dotted amber underline on the word under the pointer. Click speaks the word at 0.8× and shows a small dark bubble under it: ▶ (again) + the word in 22 px, split into parts when known ("leath·er·bound"). Closes on Escape, on a click elsewhere or after 6 s. Links and buttons keep their normal click; Alt + click speaks a word inside a link.

**Mini-player.** A dark pill (always the dark tokens, on any page) at bottom centre, 20 px above the edge; draggable by the grip; remembers its place per site. Left to right: grip · `↶ Back` (re-read the last sentence) · `❚❚ Pause` / `▶ Play` (amber, biggest) · `■ Stop` (also closes the player) · divider · `−` `1×` `+` speed. Buttons are 56 px with a 13 px word under each icon; under 520 px the words hide and buttons drop to 44 px. Appears with a 200 ms rise when reading starts and leaves 4 s after the page finishes ("All done."). It is a `role="toolbar"`; arrow keys move between buttons. Loading: the main button shows a spinner and "Wait".

**Clean page (reader view).** A full-viewport layer over the page. Bar: `← Back to the website` · small A / big A · four paper swatches (Cream, White, Mint, Night) · `Aa Letters` (the four reading fonts). Article column ≤ 34em, centred, with the reader type settings from section 3. Images stay, at full column width, with their captions. Click any paragraph to start reading from there. If no article is found: "**We could not tidy this page.** You can still press Play." `Back to the website`.

## 10. Accessibility rules

- **Contrast:** text ≥ 4.5:1 (most is ≥ 7:1); control outlines and icons ≥ 3:1. Re-check any new colour pair.
- **Targets:** 44×44 px minimum with 8 px between neighbours. The switch and slider get there with invisible padding.
- **Focus:** always visible: `outline: 3px solid var(--lr-focus); outline-offset: 2px`. Never removed, never amber. Order follows reading order. Dialogs and the picker sheet trap focus, close on Escape and return focus to what opened them; on open, focus goes to the dialog title (wizard) or the search field (picker).
- **Keyboard:** everything works without a mouse. Space/Enter activate; arrows move inside radiogroups, tablists, toolbars, sliders and trim handles. Alt + R plays or pauses anywhere.
- **Voice picker ARIA (combobox with listbox popup):**
  - trigger button: `aria-haspopup="dialog"`, labelled "Voice, Brittany".
  - sheet: `role="dialog" aria-modal="true" aria-labelledby`.
  - search: `<input role="combobox" aria-expanded="true" aria-controls="pk-list" aria-autocomplete="list" aria-activedescendant="…">`. DOM focus stays in the input.
  - list: `role="listbox"`; groups are `role="group"` + `aria-labelledby`; rows are `role="option"` with `aria-selected` and an accessible name built as "Andrew. Male, American, Warm. Favourite."
  - keys: ↓/↑ move the active option (wraps; scrolls into view), Home/End, Enter chooses, Escape closes, typing filters. **→ (or Ctrl + Space) plays the active voice**, ← stops it, **Alt + F** stars it.
  - the ▶ and ☆ inside a row are mouse/touch conveniences: `tabindex="-1"`; the keys above do the same job, so the listbox has no nested tab stops.
  - a polite live region says "6 voices", "Playing Andrew", "Brittany chosen", "No voices match".
- **Screen-reader labels:** every icon is `aria-hidden`; every icon-only button has `aria-label` naming its target ("Hear Mum", "Remove bbc.co.uk", "Favourite" with `aria-pressed`). Badges are plain text. Status lines use `role="status"`; errors that block use `role="alert"`. The timer is `role="timer"` and announces only at 10, 20 and 30 s; the level meter is `role="meter"` with `aria-valuetext` ("Quiet", "Good", "Loud").
- **Sound:** previews never autoplay. One sound at a time. Escape stops any sound. Lantern's speech pauses while a screen reader is being spoken to where that can be detected (otherwise Escape).
- **Words:** `lang` is set on every language name ("Español" has `lang="es"`). No instructions rely on position or colour ("the amber button").
- **Zoom:** pages work at 200% zoom and 320 px width; the popup works with Chrome's minimum font size set to 20 px (rows may then scroll).
- **Motion:** see section 3. No flashing, no parallax.

## 11. Implementation checklist

**Shared**
- [ ] Copy `tokens.css` + `components.css` into `extension/ui/`; remove the old glass styles in `extension/style.css`.
- [ ] Inline the icon sprite from `mock.js` (do not ship `mock.js`); bundle the three fonts as WOFF2 with `font-display: swap`.
- [ ] Theme: read from `chrome.storage.sync`; set `data-theme` before first paint to avoid a flash.
- [ ] One shared audio controller so only one preview or read plays at a time.
- [ ] All copy in one strings file (ready for translation later).

**Popup**
- [ ] 380 px wide; main screen does not scroll at default font size.
- [ ] Play/Pause/Stop states and the five status lines; Stop disabled when idle.
- [ ] Voice box: trigger and ▶ are siblings; badges on one line, clipped.
- [ ] Picker sheet with the combobox pattern in section 10, including →/← preview and the live region.
- [ ] Speed applies live, pitch preserved; value words update.
- [ ] Read-in select; first-use "getting ready" message.
- [ ] Site switch hidden where there is no site; three error notices.

**Settings**
- [ ] Sticky nav highlights the section in view (IntersectionObserver); `#hash` deep links (the popup cog can open `#voices`).
- [ ] Auto-save everything to `chrome.storage.sync`; sync line reflects real state.
- [ ] Five reading-help switches with CSS pictures and spoken descriptions.
- [ ] Look: theme, four font cards, size slider, live preview.
- [ ] Tricky words with ▶ test and undo; site voices; mixes (min 2 voices); shortcut; advanced connection closed by default; About with credits.

**Voice Library**
- [ ] Grid, search, chip filters (only existing values), live count, sort order.
- [ ] Card states: default, hover, selected, playing, loading, error.
- [ ] Side panel auto-save via `PATCH /voices/{id}`; starter voices read-only; bottom sheet under 980 px.
- [ ] Delete → trash + 8 s Undo toast; fallbacks for main and site voices.
- [ ] Three empty states; Mixes tab.

**Wizard**
- [ ] Modal with focus trap, step pills, draft kept on close.
- [ ] Three sources, permission errors, browser-side conversion to WAV.
- [ ] Recorder: ring, meter with good zone, read-aloud script loop with echo removal, nudges.
- [ ] Sound check (five checks) with fixes; auto-pick best 30 s; keyboard-usable trim.
- [ ] Test sentence before saving; name + badges; consent gate; success toast.
- [ ] "Not set up yet" state wired to the Hugging Face step.

**Overlays**
- [ ] Closed shadow root; no page DOM changes for highlights (Custom Highlight API; a span fallback only if the API is missing).
- [ ] Light/dark page detection for the sentence colour.
- [ ] Auto-scroll with manual-scroll pause and "Back to the place".
- [ ] Ruler follows the word, then the pointer; never blocks clicks.
- [ ] Click-a-word bubble; links still work.
- [ ] Mini-player: drag, per-site position, toolbar keys, compact mode under 520 px.
- [ ] Clean page: article extraction, four papers, fonts, sizes, click-to-read-from-here, failure state.

## 12. Open questions for the founder

1. Tagline: recommended "Light the way to reading." in the product; the longer line for the website.
2. Section names: plain words ("Look", "Tricky words", "Clean page") are used instead of "Appearance", "Pronunciation dictionary", "Reader view". Keep, or use the grown-up names?
3. The mini-player has a `Back` (re-read the last sentence) button that was not in the brief. Keep it?
4. Spoken help (the 🔈 buttons) uses the current voice. Should it always use one fixed "guide" voice so it sounds the same everywhere?
5. "Sounds like: Female / Male / Other" is the wording for the sex badge. OK?
6. Mixes also get a tab in the Voice Library as well as a list in Settings. One home or both?
