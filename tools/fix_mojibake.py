"""Repair UTF-8 text that was decoded as cp1252 and re-saved (PowerShell 5 Get-Content/Set-Content)."""
import pathlib
import re
import sys

LEAD = "\u00c2\u00c3\u00c4\u00c5\u00c8\u00e2"  # typical lead chars of double-encoded UTF-8
bad = re.compile("[" + LEAD + "][\u0080-\u02ff\u2000-\u21ff]")


def undo(s: str) -> str:
    out = bytearray()
    for ch in s:
        try:
            out += ch.encode("cp1252")
        except UnicodeEncodeError:
            o = ord(ch)
            out += bytes([o]) if o < 256 else ch.encode("utf-8")
    return out.decode("utf-8")


root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "frontend/src")
for p in [*root.rglob("*.ts"), *root.rglob("*.tsx"), *root.rglob("*.css")]:
    s = p.read_text(encoding="utf-8-sig")
    if bad.search(s):
        fixed = undo(s)
        print("fixed", p, len(bad.findall(s)), "->", len(bad.findall(fixed)))
        s = fixed
    p.write_text(s, encoding="utf-8")
