# Lantern Reader website

The public site for Lantern Reader. Plain HTML, CSS and JavaScript.
No build step, no server, no CDN, no analytics. Double-click `index.html` to open it.

## Files

| Path | What it is |
|---|---|
| `index.html` | Home page: hero, video, what it does, why it is free, install steps, privacy |
| `faq.html` | Questions and answers. Anchors: `#free #private #computers #internet #own-voice #consent #hugging-face #languages #credits #open-source` |
| `assets/site.css` | All styles. Colors mirror `docs/design/mockups/tokens.css` |
| `assets/site.js` | Theme, letters and text-size switch (saved in localStorage), "Listen to this page" (browser speechSynthesis), video cover, placeholder-link messages |
| `assets/fonts/` | Lexend and OpenDyslexic with their SIL OFL license files |
| `assets/img/` | App screens rendered at 2x from `docs/design/mockups/*.html` |
| `assets/reel.mp4` | Promo reel (copy of `promo/reel/renders/pocket-read-aloud-reel-v4.mp4`; still shows the old name) |
| `assets/logo.svg` | Logo tile, also the favicon |
| `shots/` | Playwright screenshots used to check the design. **Do not publish this folder.** |

## To publish

Upload everything except `shots/` and this README to any static host
(GitHub Pages, Cloudflare Pages, and so on). All paths are relative.

## Before launch (search the HTML for `TODO(founder)`)

1. Download links: `#download-mac` and `#download-windows` (hero, install step 1, final section).
   Put in the real links and delete the `data-placeholder` attribute on each.
2. Chrome Web Store link: `#chrome-web-store` (install step 3). Same as above.
3. Install step 2: remove the first-launch security note once the apps are signed.
3b. Founder story in `index.html` (marked `DRAFT`): rewrite in your own words, add your name if you wish.
4. `faq.html#computers`: add supported OS versions and disk space.
5. `faq.html#credits`: check against the credits file shipped with the app.
6. Replace `assets/reel.mp4` when the reel with the new name is ready.
7. Add `og:url` and an `og:image` once the site has an address.
