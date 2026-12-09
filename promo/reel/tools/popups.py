"""Popup states for the reel, built from the extension's real popup.html structure.

Each state is one .pp-wrap; switching tabs = swapping which state is visible.
Typing is a text span over an empty real <input>, revealed with a stepped clip-path.
"""

HEADER = '''<div class="header"><img src="assets/icon128.png" alt=""><h1>Pocket Read Aloud</h1></div>
<div class="play-bar"><div class="play-actions" style="display:flex;gap:8px">
<button class="id-playSelection" style="flex:1">▶ Play Selected Text</button>
<button class="id-stopReading" style="padding:12px 16px;font-size:14px;font-weight:700;border-radius:12px">■ Stop</button></div>
<p class="play-status"></p></div>'''

VOICES = ["Voice 1", "Voice 2", "Voice 3", "Voice 4", "Voice 5"]  # on-screen names only; real voice names stay off screen


def tabs(p, active):
    names = [("server", "Server"), ("playlist", "Create Playlist"), ("dict", "Dictionary")]
    btns = "".join(
        f'<button id="{p}-tab-{k}" class="tab-button{" active" if k == active else ""}">{label}</button>'
        for k, label in names)
    return f'<div class="tab-navigation">{btns}</div>'


def typed(id_, text, width="100%"):
    return (f'<div class="ty-wrap" style="position:relative;width:{width}"><input id="{id_}-in" type="text" value="">'
            f'<span id="{id_}" class="ty">{text}</span></div>')


def stack(id_a, a, id_b, b, tag="p"):
    return (f'<div class="cv-wrap"><{tag} id="{id_a}">{a}</{tag}><{tag} id="{id_b}">{b}</{tag}></div>')


def server(p, sel_a, sel_b, list_items, list_on):
    items = "".join(f'<div id="{p}-opt-{v.replace(":", "").replace(" ", "")}"{" class=\"on\"" if v == list_on else ""}>{v}</div>'
                    for v in list_items)
    return f'''<div id="{p}" class="pp-wrap"><div class="pp" data-theme="dark">{HEADER}{tabs(p, "server")}
<div class="tab-content active"><div class="content">
<div class="connection-mode-container"><label>Connection Mode:</label>
<div class="radio-group"><label class="radio-label"><input type="radio" checked> Direct (local)</label>
<label class="radio-label"><input type="radio"> Relay (advanced)</label></div></div>
<div class="server-ip-container"><div class="server-ip-input"><label>Server address (port 8020):</label>
<input id="{p}-ip" type="text" value="localhost"></div></div>
<div class="save-connection-container"><button class="id-saveServerIp">Save</button></div>
<div class="button-row"><button id="{p}-refresh" class="id-refreshList">Refresh List</button></div>
<div id="{p}-sel" class="sel-wrap"><select id="{p}-selA"><option>{sel_a}</option></select>
<select id="{p}-selB" class="sel-b"><option>{sel_b}</option></select></div>
</div>
<div class="current-voice"><h2>Current Voice/Set:</h2>{stack(f"{p}-cvA", sel_a, f"{p}-cvB", sel_b)}</div>
</div>
<div id="{p}-list" class="pp-list">{items}</div>
</div></div>'''


def playlist(p, checked):
    rows = "".join(
        f'''<div id="{p}-cb-{v.replace(" ", "")}" class="voice-checkbox-item"><span class="cb-stack"><input type="checkbox">'''
        f'''<input id="{p}-ck-{v.replace(" ", "")}" type="checkbox" checked class="cb-on"></span><label>{v}</label></div>'''
        for v in VOICES)
    return f'''<div id="{p}" class="pp-wrap"><div class="pp" data-theme="dark">{HEADER}{tabs(p, "playlist")}
<div class="tab-content active"><div class="content">
<label>Playlist Name:</label>{typed(f"{p}-name", "Comments")}
<button class="id-refreshVoices" style="margin-top:10px">Refresh Voices</button>
<div class="voice-list-container"><div class="voice-checkboxes">{rows}</div></div>
<button id="{p}-save" class="id-savePlaylist">Save Playlist</button>
</div></div>
</div></div>'''


def dictionary(p):
    return f'''<div id="{p}" class="pp-wrap"><div class="pp" data-theme="dark">{HEADER}{tabs(p, "dict")}
<div class="tab-content active"><div class="content">
<div class="dictionary-form"><div class="dictionary-inputs">
<div class="form-group"><label>Word:</label>
<div style="position:relative">{typed(f"{p}-w1", "basil")}</div></div>
<div class="form-group"><label>Pronunciation:</label>
<div style="position:relative">{typed(f"{p}-p1", "bay-zil")}</div></div>
</div><button id="{p}-add" class="id-addToDictionary">Add</button></div>
<div class="dictionary-list-container"><h3>Dictionary Entries</h3><div class="dictionary-entries">
<div id="{p}-e1" class="dictionary-entry"><span class="entry-word">basil</span><span class="entry-pronunciation">bay-zil</span><div class="entry-actions"><button>Delete</button></div></div>
</div></div>
</div></div>
</div></div>'''


def all_popups():
    return "\n".join([
        server("ps1", "Voice 3", "Set: Comments", VOICES + ["Set: Favs", "Set: Comments"], "Set: Comments"),
        playlist("ppl", ["Voice 1", "Voice 2", "Voice 4", "Voice 5"]),
        dictionary("pdc"),
    ])


POPUP_EXTRA_CSS = '''
.pp-wrap { position: absolute; left: 1540px; top: 146px; width: 340px; transform-origin: 100% 0%;
  border-radius: 12px; overflow: hidden; box-shadow: 0 24px 64px rgba(0,0,0,.35); }
.pp { background:
    radial-gradient(120% 100% at 0% 0%, var(--bg-grad-1) 0%, transparent 55%),
    radial-gradient(120% 100% at 100% 0%, var(--bg-grad-2) 0%, transparent 55%),
    linear-gradient(160deg, var(--bg-grad-2), var(--bg-grad-3)); }
.pp select { width: 100%; margin-top: 10px; padding: 8px 10px; border-radius: 10px; font-size: 12.5px;
  background: var(--field-bg); color: var(--text); border: 1px solid var(--field-border); appearance: none; }
.pp .sel-wrap { position: relative; }
.pp .sel-wrap .sel-b { position: absolute; left: 0; right: 0; top: 0; }
.pp .cv-wrap { position: relative; height: 20px; }
.pp .cv-wrap > * { position: absolute; left: 0; right: 0; top: 0; margin: 0; }
.pp .ty { position: absolute; left: 12px; top: 0; line-height: 34px; font-size: 12px; color: var(--text);
  white-space: nowrap; clip-path: inset(0 100% 0 0); }
.pp .cb-stack { position: relative; width: 13px; height: 13px; display: inline-block; }
.pp .cb-stack input { position: absolute; left: 0; top: 0; margin: 0; }
.pp-list { position: absolute; left: 28px; right: 28px; top: 302px; background: #2A2F37; border-radius: 8px; padding: 5px;
  box-shadow: 0 10px 28px rgba(0,0,0,.5); font: 400 12.5px "Inter", sans-serif; color: #E8F5F1; transform-origin: 50% 100%; }
.pp-list div { height: 22px; line-height: 22px; padding: 0 9px; border-radius: 5px; }
.pp-list .on { background: #2F6FED; color: #fff; }
'''
