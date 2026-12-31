"""SolderPlan - plan perfboard / veroboard builds before you pick up the iron.

Run:  python app.py            (opens http://127.0.0.1:5000)
"""
from __future__ import annotations

import json
import mimetypes
import re
import sys
import threading
import webbrowser
from datetime import datetime
from pathlib import Path

from flask import Flask, Response, abort, jsonify, render_template, request

import exports
import library


def resource_dir() -> Path:
    """Folder holding templates/static (inside the bundle when frozen by PyInstaller)."""
    return Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))


def default_data_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent / "data"
    return Path(__file__).resolve().parent / "data"


# Windows registries sometimes map .js to text/plain, which browsers reject for ES modules (the 3D viewer).
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")

NAME_RE = re.compile(r"[^A-Za-z0-9._ -]+")


def safe_name(name: str) -> str:
    name = NAME_RE.sub("_", (name or "").strip()).strip(" .")
    return name[:80]


def create_app(data_dir: Path | str | None = None) -> Flask:
    base = resource_dir()
    app = Flask(__name__, template_folder=str(base / "templates"), static_folder=str(base / "static"))
    app.config["MAX_CONTENT_LENGTH"] = 32 * 1024 * 1024
    data = Path(data_dir) if data_dir else default_data_dir()
    projects_dir = data / "projects"
    projects_dir.mkdir(parents=True, exist_ok=True)
    custom_file = data / "custom_parts.json"

    # ---------------------------------------------------------------- pages
    @app.get("/")
    def index():
        return render_template("index.html")

    @app.get("/api/health")
    def health():
        return jsonify(ok=True, parts=len(library.build_library()["parts"]))

    # -------------------------------------------------------------- library
    @app.get("/api/library")
    def api_library():
        return jsonify(library.build_library())

    @app.get("/api/custom")
    def api_custom_get():
        if custom_file.exists():
            try:
                return jsonify(json.loads(custom_file.read_text("utf-8")))
            except (OSError, ValueError):
                pass
        return jsonify([])

    @app.put("/api/custom")
    def api_custom_put():
        body = request.get_json(silent=True)
        if not isinstance(body, list):
            abort(400, "Expected a JSON list of part definitions")
        clean = []
        for d in body:
            if isinstance(d, dict) and isinstance(d.get("id"), str) and isinstance(d.get("pins"), list):
                clean.append(d)
        custom_file.write_text(json.dumps(clean, indent=1), "utf-8")
        return jsonify(ok=True, count=len(clean))

    # ------------------------------------------------------------- projects
    @app.get("/api/projects")
    def projects_list():
        items = []
        for f in sorted(projects_dir.glob("*.json"), key=lambda f: f.stat().st_mtime, reverse=True):
            info = {"name": f.stem, "modified": datetime.fromtimestamp(f.stat().st_mtime).isoformat(timespec="seconds")}
            try:
                p = json.loads(f.read_text("utf-8"))
                b = p.get("board", {})
                info.update(cols=b.get("cols"), rows=b.get("rows"), type=b.get("type"), parts=len(p.get("parts", [])))
            except (OSError, ValueError):
                pass
            items.append(info)
        return jsonify(items)

    @app.get("/api/projects/<name>")
    def project_get(name):
        f = projects_dir / (safe_name(name) + ".json")
        if not f.exists():
            abort(404, "No such project")
        return Response(f.read_text("utf-8"), mimetype="application/json")

    @app.put("/api/projects/<name>")
    def project_put(name):
        name = safe_name(name)
        if not name:
            abort(400, "Project needs a name")
        body = request.get_json(silent=True)
        if not isinstance(body, dict) or "board" not in body or "parts" not in body:
            abort(400, "That does not look like a SolderPlan project")
        (projects_dir / (name + ".json")).write_text(json.dumps(body, indent=1), "utf-8")
        return jsonify(ok=True, name=name)

    @app.delete("/api/projects/<name>")
    def project_delete(name):
        f = projects_dir / (safe_name(name) + ".json")
        if f.exists():
            f.unlink()
        return jsonify(ok=True)

    # -------------------------------------------------------------- exports
    def model_or_400():
        model = request.get_json(silent=True)
        if not isinstance(model, dict) or "parts" not in model:
            abort(400, "Missing export model")
        return model

    def attachment(body: str, mimetype: str, filename: str) -> Response:
        return Response(body, mimetype=mimetype, headers={"Content-Disposition": f'attachment; filename="{filename}"'})

    def fname(model, ext):
        return (safe_name(model.get("meta", {}).get("name", "project")) or "project").replace(" ", "_") + ext

    @app.post("/api/export/bom")
    def export_bom():
        m = model_or_400()
        return attachment(exports.bom_csv(m), "text/csv", fname(m, "_bom.csv"))

    @app.post("/api/export/netlist")
    def export_netlist():
        m = model_or_400()
        return attachment(exports.netlist_text(m), "text/plain", fname(m, "_netlist.txt"))

    @app.post("/api/export/guide")
    def export_guide():
        m = model_or_400()
        return Response(render_template("guide.html", **exports.guide_context(m)), mimetype="text/html")

    @app.errorhandler(400)
    @app.errorhandler(404)
    def err(e):
        return jsonify(error=getattr(e, "description", str(e))), e.code

    return app


app = create_app()


def main():
    port = 5000
    for i, a in enumerate(sys.argv):
        if a == "--port" and i + 1 < len(sys.argv):
            port = int(sys.argv[i + 1])
    url = f"http://127.0.0.1:{port}"
    if "--no-browser" not in sys.argv:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    print(f"SolderPlan running at {url}  (close this window or press Ctrl+C to quit)")
    try:
        from waitress import serve          # pure-Python server, fine on Windows
        serve(app, host="127.0.0.1", port=port, threads=4)
    except ImportError:
        app.run(host="127.0.0.1", port=port, debug=False)


if __name__ == "__main__":
    main()
