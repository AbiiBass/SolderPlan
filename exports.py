"""Turn the browser's resolved *export model* into BOMs, netlists and a solder guide.

The browser owns the geometry (pin positions, nets, checks) because it needs
them live; it posts a flat model here and the server formats it.

Model shape (see ``static/js/app.js: buildExportModel``)::

    {meta:{name, date, board:{type, label, cols, rows}},
     parts:[{ref, name, category, kind, value, plugged, loc, rot, pins:[{n, loc, net}]}],
     wires:[{kind, color, side, a, b, net}], cuts:[loc], labels:[{loc, text}],
     nets:[{name, pins:[str], auto}], checks:[{level, msg}], svg:{top, bottom}}
"""
from __future__ import annotations

import csv
import io
import re
from collections import OrderedDict

# Low-profile parts first so the board lies flat while you solder.
KIND_RANK = {
    "link": 0, "resistor": 1, "diode": 1, "film": 2, "disc": 2, "dip": 3, "crystal": 3, "to92": 4,
    "led": 4, "rgbled": 4, "slide": 5, "button": 5, "header_f": 6, "header_m": 6, "terminal": 6,
    "to220": 7, "pot": 7, "electro": 8, "buzzer": 8, "module": 9,
}
RANK_TITLES = {
    0: "Jumper links", 1: "Resistors and diodes", 2: "Small capacitors", 3: "IC sockets and crystals",
    4: "Transistors and LEDs", 5: "Switches", 6: "Headers, sockets and terminals", 7: "Large semiconductors and pots",
    8: "Electrolytic capacitors and buzzers", 9: "Modules and boards",
}


def rank(part: dict) -> int:
    return KIND_RANK.get(part.get("kind"), 9)


def sanitize_svg(svg: str) -> str:
    """Local-only tool, but the guide is HTML, so strip anything executable."""
    if not isinstance(svg, str):
        return ""
    svg = re.sub(r"<script.*?</script>", "", svg, flags=re.I | re.S)
    svg = re.sub(r"\son\w+\s*=\s*(\"[^\"]*\"|'[^']*')", "", svg, flags=re.I)
    svg = re.sub(r"javascript:", "", svg, flags=re.I)
    return svg


def bom_rows(model: dict):
    groups: "OrderedDict[tuple, dict]" = OrderedDict()
    for p in sorted(model.get("parts", []), key=lambda p: (rank(p), p.get("ref", ""))):
        key = (p.get("name", ""), p.get("value", ""), bool(p.get("plugged")), p.get("side") == "bottom")
        g = groups.setdefault(key, {"name": key[0], "value": key[1], "plugged": key[2], "back": key[3],
                                    "category": p.get("category", ""), "refs": []})
        g["refs"].append(p.get("ref", "?"))
    rows = [{"qty": len(g["refs"]), "refs": ", ".join(g["refs"]), **{k: g[k] for k in ("name", "value", "category", "plugged", "back")}}
            for g in groups.values()]
    wires = model.get("wires", [])
    by_color: "OrderedDict[str, int]" = OrderedDict()
    for w in wires:
        if w.get("kind") == "wire":
            by_color[w.get("color", "?")] = by_color.get(w.get("color", "?"), 0) + 1
    for color, n in by_color.items():
        rows.append({"qty": n, "refs": "", "name": f"Hook-up wire ({color})", "value": "", "category": "Wire", "plugged": False, "back": False})
    solder = sum(1 for w in wires if w.get("kind") == "solder")
    if solder:
        rows.append({"qty": solder, "refs": "", "name": "Solder trace / bridge", "value": "", "category": "Solder", "plugged": False, "back": False})
    return rows


def bom_csv(model: dict) -> str:
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["Qty", "Part", "Value / option", "Category", "Reference(s)", "Mounting"])
    for r in bom_rows(model):
        mount = "plug-in (socketed)" if r["plugged"] else ("solder, mounted on solder side" if r.get("back") else "solder")
        w.writerow([r["qty"], r["name"], r["value"], r["category"], r["refs"], mount])
    return out.getvalue()


def netlist_text(model: dict) -> str:
    meta = model.get("meta", {})
    b = meta.get("board", {})
    lines = [f"SolderPlan netlist - {meta.get('name', 'Untitled')}",
             f"Board: {b.get('label', '')} ({b.get('cols')} x {b.get('rows')} holes)",
             f"Generated: {meta.get('date', '')}", ""]
    for n in model.get("nets", []):
        pins = n.get("pins", [])
        if len(pins) < 2 and not n.get("named"):
            continue
        lines.append(f"{n.get('name', '?')}  ({len(pins)} pins)")
        for p in pins:
            lines.append(f"    {p}")
        lines.append("")
    unconnected = [n for n in model.get("nets", []) if len(n.get("pins", [])) < 2 and not n.get("named")]
    if unconnected:
        lines.append(f"Unconnected pins ({len(unconnected)}):")
        lines.append("    " + ", ".join(p for n in unconnected for p in n.get("pins", [])))
    return "\n".join(lines).rstrip() + "\n"


def guide_context(model: dict) -> dict:
    parts = sorted(model.get("parts", []), key=lambda p: (rank(p), p.get("ref", "")))
    def steps_for(subset):
        return [{"title": RANK_TITLES.get(r, "Parts"), "parts": [p for p in subset if rank(p) == r]}
                for r in sorted({rank(p) for p in subset})]

    top_parts = [p for p in parts if p.get("side") != "bottom"]
    back_parts = [p for p in parts if p.get("side") == "bottom"]
    wires = model.get("wires", [])
    return {
        "meta": model.get("meta", {}),
        "bom": bom_rows(model),
        "steps": steps_for(top_parts),
        "steps_bottom": steps_for(back_parts),
        "top_wires": [w for w in wires if w.get("kind") == "wire" and w.get("side") == "top"],
        "bottom_wires": [w for w in wires if w.get("kind") == "wire" and w.get("side") != "top"],
        "solder": [w for w in wires if w.get("kind") == "solder"],
        "cuts": model.get("cuts", []),
        "labels": model.get("labels", []),
        "nets": [n for n in model.get("nets", []) if len(n.get("pins", [])) >= 2],
        "checks": model.get("checks", []),
        "svg_top": sanitize_svg((model.get("svg") or {}).get("top", "")),
        "svg_bottom": sanitize_svg((model.get("svg") or {}).get("bottom", "")),
    }
