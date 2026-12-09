"""Turn written text into speakable text before it reaches the TTS model.

Pocket TTS reads digits literally ("1,500" -> "one, five hundred"), so numbers,
times, dates and a few symbols are spelled out here. Keep rules small and
predictable; anything not matched passes through unchanged.
"""
import re
from num2words import num2words

ABBREVIATIONS = {
    r"\bDr\.": "Doctor", r"\bMr\.": "Mister", r"\bMrs\.": "Missus", r"\bMs\.": "Miz",
    r"\bProf\.": "Professor", r"\bSt\.(?=\s+[A-Z])": "Saint", r"\bvs\.?(?=\s)": "versus",
    r"\be\.g\.": "for example", r"\bi\.e\.": "that is", r"\betc\.": "et cetera",
    r"\bapprox\.": "approximately", r"\bno\.(?=\s*\d)": "number",
}

UNITS = {
    "KB": "kilobytes", "MB": "megabytes", "GB": "gigabytes", "TB": "terabytes",
    "kb": "kilobits", "Mb": "megabits", "Gb": "gigabits",
    "ms": "milliseconds", "km": "kilometers", "kg": "kilograms", "mph": "miles per hour",
    "GHz": "gigahertz", "MHz": "megahertz", "fps": "frames per second",
}

MONTHS = ("January|February|March|April|May|June|July|August|September|October|"
          "November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec")


def _int_words(n: int) -> str:
    # American style: "one hundred four", not "one hundred and four".
    digits = str(n)
    if len(digits.lstrip("-")) > 15:
        return _digit_words(digits, "en")
    try:
        return num2words(n).replace(",", "").replace(" and ", " ")
    except Exception:
        return _digit_words(digits, "en")


def _digit_words(digits: str, language: str) -> str:
    try:
        return ("minus " if digits.startswith("-") else "") + " ".join(
            num2words(int(d), lang=language) for d in digits if d.isdigit())
    except Exception:
        return digits


def _other_number(raw: str, language: str) -> str:
    cleaned = raw.replace(",", "")
    if len(cleaned.lstrip("-").replace(".", "")) > 15:
        return _digit_words(cleaned, language)
    try:
        value = float(cleaned) if "." in cleaned else int(cleaned)
        return num2words(value, lang=language)
    except Exception:
        return _digit_words(cleaned, language)


def _ordinal_words(digits: str) -> str:
    if len(digits) > 15:
        return _digit_words(digits, "en")
    try:
        return num2words(int(digits), to="ordinal")
    except Exception:
        return _digit_words(digits, "en")


def _year_words(n: int) -> str:
    return num2words(n, to="year")


def _number(match) -> str:
    raw = match if isinstance(match, str) else match.group(0)
    neg = raw.startswith("-")
    raw = raw.lstrip("-").replace(",", "")
    if "." in raw:
        whole, frac = raw.split(".", 1)
        words = (_int_words(int(whole)) if whole and len(whole) <= 15 else _digit_words(whole, "en") if whole else "zero") + " point " + " ".join(
            _int_words(int(d)) for d in frac)
    else:
        words = _int_words(int(raw)) if len(raw) <= 15 else _digit_words(raw, "en")
    return ("minus " if neg else "") + words


def _time(match: re.Match) -> str:
    h, m, ampm = int(match.group(1)), int(match.group(2)), match.group(3)
    hour = _int_words(h)
    if m == 0:
        words = hour if ampm else f"{hour} o'clock"
    elif m < 10:
        words = f"{hour} oh {_int_words(m)}"
    else:
        words = f"{hour} {_int_words(m)}"
    if ampm:
        words += " A M" if ampm.lower().startswith("a") else " P M"
        if ampm.endswith(".") and re.match(r"\s*(?:$|[A-Z])", match.string[match.end():]):
            words += "."
    return words


def normalize(text: str, language: str = "en") -> str:
    if language != "en":
        # English-specific dates, units and abbreviations would corrupt other languages.
        return re.sub(r"\s+", " ", re.sub(
            r"(?<!\w)-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?",
            lambda m: _other_number(m.group(), language), text)).strip()
    t = text

    for pat, rep in ABBREVIATIONS.items():
        t = re.sub(pat, rep, t)

    # Times: 9:30, 9:30 a.m., 9:30pm, 9 a.m.
    t = re.sub(r"\b(\d{1,2}):(\d{2})\s*([AaPp]\.?\s?[Mm]\.?)?(?=\W|$)", _time, t)
    def _hour_ampm(m):
        words = f"{_int_words(int(m.group(1)))} {'A' if m.group(2).lower() == 'a' else 'P'} M"
        if m.group(0).endswith(".") and re.match(r"\s*(?:$|[A-Z])", m.string[m.end():]):
            words += "."
        return words
    t = re.sub(r"\b(\d{1,2})\s*([AaPp])\.?\s?[Mm]\.?(?=\W|$)", _hour_ampm, t)

    # Dates: "March 4th, 2026" / "March 4, 2026" -> ordinal day + spoken year.
    t = re.sub(rf"\b({MONTHS})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?\b(,?\s+)(\d{{4}})\b",
               lambda m: f"{m.group(1)} {num2words(int(m.group(2)), to='ordinal')}{m.group(3)}{_year_words(int(m.group(4)))}", t)
    t = re.sub(rf"\b({MONTHS})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?\b",
               lambda m: f"{m.group(1)} {num2words(int(m.group(2)), to='ordinal')}", t)

    # Status/error codes: "404 error", "error 500" -> "four oh four"
    def _code(d):
        if d.endswith("00"):
            return _int_words(int(d))
        return " ".join("oh" if c == "0" else num2words(int(c)) for c in d)
    t = re.sub(r"\b([1-5]\d\d)(?=\s+(?:error|status|code|response)\b)", lambda m: _code(m.group(1)), t, flags=re.I)
    t = re.sub(r"\b((?:error|status|code|HTTP)\s+)([1-5]\d\d)\b", lambda m: m.group(1) + _code(m.group(2)), t, flags=re.I)

    # Ordinals: 4th, 21st, 102nd
    t = re.sub(r"\b(\d+)(st|nd|rd|th)\b",
               lambda m: _ordinal_words(m.group(1)), t)

    # Standalone years 1100-2099 (not followed by more digits/units): "in 2026" -> "twenty twenty-six"
    t = re.sub(r"(?<![\d,.$])\b(1[1-9]\d{2}|20\d{2})\b(?![\d%]|[,.]\d|\s*(?:" + "|".join(UNITS) + r")\b)",
               lambda m: _year_words(int(m.group(1))), t)

    # Money: $5, $1,200.50
    def _money(m):
        whole, cents = m.group(1).replace(",", ""), m.group(2)
        s = f"{_int_words(int(whole))} dollar{'s' if whole != '1' else ''}"
        if cents and int(cents):
            s += f" and {_int_words(int(cents))} cent{'s' if cents != '01' else ''}"
        return s
    t = re.sub(r"\$(\d[\d,]*)(?:\.(\d{2}))?\b", _money, t)

    # Percent
    t = re.sub(r"(-?\d[\d,]*(?:\.\d+)?)\s*%", lambda m: _number(m.group(1)) + " percent", t)

    # Units after a number: 1,500 KB -> 1,500 kilobytes (number spelled out below)
    t = re.sub(r"(\d)\s*(" + "|".join(map(re.escape, UNITS)) + r")\b(/s)?",
               lambda m: f"{m.group(1)} {UNITS[m.group(2)]}{' per second' if m.group(3) else ''}", t)

    # Version-like strings with 2+ dots: 1.2.3 -> one point two point three
    t = re.sub(r"\b\d+(?:\.\d+){2,}\b",
               lambda m: " point ".join(_int_words(int(p)) for p in m.group(0).split(".")), t)

    # Remaining numbers: 1,500 / 3.2 / -7 / 404
    t = re.sub(r"(?<![\w.])-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|(?<![\w.])-?\d+(?:\.\d+)?", _number, t)

    t = t.replace("&", " and ")
    t = re.sub(r"\s+", " ", t).strip()
    return t


if __name__ == "__main__":
    import sys
    samples = sys.argv[1:] or [
        "Version 3.2 of the API returns a 404 error when the request exceeds 1,500 kilobytes; see the docs for details. "
        "Dr. Smith said the fix ships on March 4th, 2026, at 9:30 a.m.",
        "It costs $1,200.50, about 15% more, and downloads at 300 MB/s in 2024.",
        "Meet at 5pm or 10:05, room no. 12, version 1.2.3.",
    ]
    for s in samples:
        print(s, "\n  ->", normalize(s))
