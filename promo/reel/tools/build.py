"""Build step for the reel. Run from promo/reel:  python3 tools/build.py [--measure]
- scopes the extension's real style.css to .pp (popup) and strips CSS transitions
- injects popup states (tools/popups.py) and CSS into compositions/page.src.html -> page.html
- --measure writes a native-scale measurement page to tools/measure.html"""
import re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import popups

ROOT = Path(__file__).resolve().parents[1]


def scoped_css():
    css = (ROOT / "../../extension/style.css").resolve().read_text()
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    out = []
    for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", css):
        sels = []
        for s in sel.split(","):
            s = s.strip()
            if not s or "scrollbar" in s:
                continue
            s = re.sub(r"#([A-Za-z][\w-]*)", r".id-\1", s)
            if s == ":root": s = ".pp"
            elif s == '[data-theme="dark"]': s = '.pp[data-theme="dark"]'
            elif s == "body": s = ".pp"
            elif s == "*": s = ".pp, .pp *"
            else: s = ".pp " + s
            sels.append(s)
        if sels:
            body = body.replace("background-attachment: fixed;", "")
            body = re.sub(r"transition\s*:[^;]*;", "", body)
            out.append(", ".join(sels) + " {" + body.strip() + "}")
    return "\n".join(out) + popups.POPUP_EXTRA_CSS


css = scoped_css()
if "--measure" in sys.argv:
    html = f'''<!doctype html><html><head><meta charset="utf-8"><style>{css}
    body{{margin:0;background:#888;display:flex;gap:40px;padding:20px;font-family:Inter}}
    .pp-wrap{{position:relative!important;left:0!important;top:0!important}}
    .pp .ty{{clip-path:none}}</style></head><body>{popups.all_popups().replace('src="assets/', 'src="../assets/')}
    <script>
    window.measure=()=>{{const out={{}};document.querySelectorAll('.pp-wrap').forEach(w=>{{const W=w.getBoundingClientRect();
      w.querySelectorAll('[id]').forEach(e=>{{const r=e.getBoundingClientRect();
        out[e.id]=[+(r.left-W.left+r.width/2).toFixed(1),+(r.top-W.top+r.height/2).toFixed(1),+r.width.toFixed(1),+r.height.toFixed(1)]}});
      out[w.id+'_H']=W.height}});return out}};</script></body></html>'''
    (ROOT / "tools/measure.html").write_text(html)
    print("wrote tools/measure.html")
else:
    src = (ROOT / "compositions/page.src.html").read_text()
    out = src.replace("/*POPUP_CSS*/", css).replace("<!--POPUPS-->", popups.all_popups())
    out = out.replace("/*SCRIPT*/", (ROOT / "tools/page_script.js").read_text())
    (ROOT / "compositions/page.html").write_text(out)
    print("built page.html")
