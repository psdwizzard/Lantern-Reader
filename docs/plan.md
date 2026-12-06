# Plan

Goal: ship Pocket Read Aloud as a public, easy-to-install package.

1. **Package** — extension + server + launchers + README in one folder. (done)
2. **Icons** — new 16/32/48/128 icons in the mint/teal style (designed separately); drop them
   into `extension/images/` with the same filenames and add a popup screenshot to the README.
3. **Smoke test on each platform** — fresh clone → launcher → load extension → read a page,
   on macOS, Windows and Linux (CPU only).
4. **Publish** — create the GitHub repo, push, tag v1.0.0; update the clone URL in the README
   if the repo name differs. Optionally a Chrome Web Store listing (needs a privacy note and
   store screenshots).
