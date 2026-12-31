# SolderPlan

**A browser-based layout planner for perfboard and veroboard (stripboard) projects.**

SolderPlan models a prototyping board hole by hole. You place parts, route wires on either face, and the app works out what is electrically connected, checks the design, and previews the result in 3D. It plans the *layout*. It is not a schematic editor and not a PCB tool.

**Visual walkthrough of the project:** https://abiibass.github.io/AbiramiBaskaranPortfolio/assets/img/portfolio/SolderPlan/solderplan-website.html

---

## Why it was built

### The gap

Almost every electronics design tool is built around one of two models:

| Kind of tool | What it models | What it leaves out for perfboard work |
|---|---|---|
| Schematic capture | Symbols and nets | Where each lead physically goes on the board |
| PCB layout | Footprints and routed copper on a board that will be fabricated | A perfboard is pre-drilled; you add the links by hand |
| Stripboard planners | Fixed copper strips and cuts | Only strips, and the ones I found were hard to use |
| Perfboard planners | Isolated pads, wires and bridges | I could not find one |

I use perfboard more than any other prototyping board, and students and hobbyists working on perfboard or veroboard need to plan before they build: which hole each lead goes in, which wires cross, which strips need cutting, whether anything is shorted. This project exists to fill that gap with a tool whose data model is the physical board itself.

### The requirements that shaped the design

1. **Model the board physically.** A grid of holes at 2.54 mm pitch, addressed by column and row (for example `D12`). Every part, wire and cut is stored in hole coordinates, so the layout on screen is the layout you build.
2. **Derive connectivity from geometry.** Nothing is a net by declaration. Strips, cuts, wires, solder traces and the internals of parts each join holes, and the nets fall out of that.
3. **Use both faces of a perfboard.** Perfboard has pads on both sides, so parts and wires can live on either, and the solder side must be a true mirrored view.
4. **Any size, any part.** Boards from 3×3 to 120×120 holes, a large library of real parts, renameable pins, and a way to define your own parts.
5. **Verify before building.** Live design checks, plus a tool that explains *why* two points are connected.
6. **See it in 3D.** Look at the finished board, to scale, before building it.
7. **Export what you need.** Bill of materials, netlist, a printable build guide, images, a 3D model, and the project as plain data.

---

## What it does

- **Four board types:** perfboard (isolated pads), veroboard with strips along rows or along columns, and tri-pad boards. Any size from 3×3 to 120×120 holes, size presets, and a choice of board colour.
- **Both faces of a perfboard:** parts can be mounted on either face. A Component side / Solder side switch flips the view; the solder side is drawn mirrored, as you see it when you turn the board over. Strip boards are single-sided, so a back-mounted part there is flagged.
- **296-part library:** 57 components (resistors, capacitors, LEDs, diodes, transistors, regulators, 23 IC presets, headers, sockets, terminals, switches), 38 dev boards (ESP32, ESP8266, every Raspberry Pi, Pico, Arduino Uno/Mega/Nano, Teensy, Blue Pill, Feather) and 201 sensors and modules in 16 groups.
- **Custom parts:** a builder supporting a single row, a 2×N header, two sides, or exact coordinates. Every pin of every part can be renamed; dev boards have adjustable row spacing.
- **Wiring:** wires in 12 colours on either face; click to lock a bend and double-click to finish; optional right-angle routing; solder traces and bridges; strip cuts; net labels.
- **Check connections (a virtual multimeter):** click any hole or pin and everything electrically joined to it lights up, with the *route* that links each point, for example `strip C → yellow wire (component side) → strip I`.
- **Design checks that run live:** supply tied to ground, 3.3 V and 5 V rails joined, split grounds, pins off the board, two leads in one hole, overlapping parts, pins in cut holes, parts on the wrong face for the board type, conflicting net labels, unconnected pins.
- **Editing:** undo and redo (120 steps), copy/cut/paste for parts and wires with multi-select, rotate, nudge, duplicate, editable part length/width/height, and plug-in (socketed) modules.
- **3D view:** a to-scale 3D model of the board with orbit and zoom, a one-button flip between the top and the underside, and an image export.
- **Exports:** bill of materials (CSV), netlist, a printable build guide, PNG and SVG of either face, the project as JSON, and a single `.glb` 3D model with its colours embedded (built for PowerPoint's *Insert → 3D Models*).

---

## How it is built

### Technology

| Layer | Technology |
|---|---|
| Server | Python 3, Flask 3, Jinja2 templates, Waitress (optional production server) |
| Editor | Plain JavaScript (no framework, no bundler), SVG rendering |
| 3D | Three.js, bundled with the project and loaded only on demand |
| Data | Plain JSON files on disk; no database |
| Tests | Python `unittest`, and Node's built-in test runner |

### Architecture

SolderPlan is a thin Flask server and a framework-free engine that runs in the browser. Flask serves the page, the parts library and saved projects, and formats exports. Almost everything interesting happens client-side.

```
Browser                                   Flask                         Disk
-------                                   -----                         ----
core.js   engine: holes, nets, checks,    app.py      routes, storage   data/projects/*.json
          SVG drawing (no DOM access)     library.py  every built-in    data/custom_parts.json
app.js    editor: tools, selection,                   part
          clipboard, panels, IO           exports.py  BOM, netlist,
view3d.js 3D viewer (lazy-loaded)                     guide context
```

| File | Lines | Role |
|---|---|---|
| `static/js/core.js` | 880 | Geometry, connectivity analysis, design checks, SVG rendering. Never touches the DOM, so it runs headlessly in tests |
| `static/js/app.js` | 1,371 | The editor: tools, selection, undo, copy and paste, panels, save/load, exports |
| `static/js/view3d.js` | 624 | The 3D scene builder, the viewer, and the 3D exporters |
| `app.py` | 185 | Flask app factory, routes, project and custom-part storage |
| `library.py` | 722 | The whole parts library |
| `exports.py` | 123 | BOM, netlist and build-guide formatting |

### The data model

A project is one plain JSON object:

```json
{
  "name": "Example",
  "board": { "type": "perf", "cols": 34, "rows": 22, "color": "green", "cuts": [] },
  "parts":  [{ "id": 3, "def": "header-female", "x": 11, "y": 3, "rot": 1, "side": "top",
               "ref": "J2", "props": { "pins": 15 }, "pinNames": {} }],
  "wires":  [{ "id": 9, "kind": "wire", "side": "top", "color": "red",
               "x1": 11, "y1": 17, "x2": 19, "y2": 3, "via": [[16, 17]] }],
  "labels": { "21,3": "I2C_SDA" },
  "customParts": []
}
```

Everything is in hole coordinates. Because the project is just data, undo and redo are a stack of JSON snapshots, the clipboard is JSON, and a project file can be saved, shared or version-controlled as is.

### Connectivity is derived, not declared

`analyze()` in `core.js` builds a union-find (disjoint-set) structure over every hole in the grid, using an `Int32Array`, and unites holes according to the physical rules:

- **Veroboard strips** unite horizontal (or vertical) neighbours, unless either hole has been cut. A cut hole is therefore isolated, exactly like drilling it out.
- **Tri-pad boards** unite neighbours only within each group of three holes.
- **Wires** unite their two ends. Bends are only routing.
- **Solder traces** unite every hole along each straight or 45° segment.
- **Parts** add internal links, such as a tactile switch joining pins A1–A2 and B1–B2, and dev boards tying their same-named GND and supply pins together.

Nets are then collected and named from labels first, then `GND`, then the supply pin name. The design checks run over the resulting nets.

Every non-strip link is recorded with a human-readable description. The **check connections** tool uses it: `explain()` runs a breadth-first search from the clicked hole, remembers how it reached each hole, and reads the path back as a route.

### Two faces, one rule

Each part has a side (`top` or `bottom`). For a back-mounted part, `worldPins()` negates the part's local x before rotation, so its pins land on the correct holes as seen from the component side. The same rule is applied in all three renderers: the 2D drawing uses `scale(-1, 1)`, and the 3D scene flips the part with `scale(-1, -1, 1)` under the board. Solder joints are drawn on the opposite face, the overlap check ignores parts on opposite faces, and strip boards flag back-mounted parts as errors.

### Rendering without a framework

`core.js` builds SVG strings: a board layer (holes and pads as SVG patterns, strips as rectangles), parts drawn by 20 drawing kinds, wires as paths, and a separate label layer. The solder-side view mirrors the board layer with a group transform and keeps the labels in an unmirrored layer, so text never reads backwards. The same `sceneToSvg()` output feeds the editor, the PNG and SVG exports, and the images in the build guide. Panels (nets, checks, bill of materials, connections) are re-rendered from the analysis result after every change.

### Parts are data

A part is a record: an id, a group, a drawing kind, pin names and positions on the hole grid (or a generator: `row`, `header`, `dip`, `dual`, `terminal`), editable parameters, optional internal links and an outline. Sensors are written as one line of text, parsed into pin positions by `library.py`:

```
BME280 (I2C/SPI)|Pressure & Air Quality|VCC,GND,SCL,SDA,CSB,SDO
nRF24L01+ (2.4 GHz)|Communication|2x:GND,VCC,CE,CSN,SCK,MOSI,MISO,IRQ
TB6612FNG|Motors, Relays & Drivers|VM,VCC,GND,AO1,AO2,BO2,BO1,GND2 ; PWMA,AIN2,AIN1,STBY,BIN1,BIN2,PWMB,GND3 @6
```

`2x:` marks a 2×N header, and `;` with `@N` describes a two-sided module `N` holes wide. The library is served as JSON and merged in the browser with the user's custom parts. Placed custom parts are also embedded in each project, so a project file is self-contained.

### The 3D viewer and the 3D export

`view3d.js` is imported on demand (a dynamic `import()` resolved through an import map to the bundled Three.js), so the 2D editor never downloads it. It builds the board in millimetres (2.54 mm pitch, 1.6 mm board) from the same project data, with 20 part builders that mirror the 2D drawing kinds, tube wires, and a solder joint on every pin and wire end. The scene construction is a pure function with no renderer, which is what makes it testable in Node.

**Export 3D model** writes a single binary glTF (`.glb`) file. To keep it compatible with PowerPoint it:

- bakes every transform into the vertices, so there are no node hierarchies or negative scales;
- expands the instanced hole and pad discs into ordinary meshes;
- turns unlit materials into plain PBR materials and uses alpha cut-out for name plates;
- shares one material per distinct look (about 35 for a typical board) and folds the LED glow into a plain emissive colour;
- uses core glTF 2.0 only, with no extensions;
- converts to metres and centres the model on its bounding box.

The file was checked with the Khronos glTF validator and by reading the materials back and comparing them with the colours used in the app.

### Backend

| Route | Purpose |
|---|---|
| `GET /` | The editor page |
| `GET /api/library` | The whole parts library as JSON |
| `GET`/`PUT /api/custom` | Read and save the user's custom parts |
| `GET /api/projects` | List saved projects |
| `GET`/`PUT`/`DELETE /api/projects/<name>` | Load, save and delete a project |
| `POST /api/export/bom` · `/netlist` · `/guide` | Format an export |

Exports receive a resolved model posted by the browser (pin positions, nets, checks and SVG images), so geometry is implemented in exactly one place. Project names are sanitised so they can never escape the data folder, SVG in the guide is sanitised, and `.js` is explicitly served as `text/javascript` so the lazily loaded ES modules also work on Windows machines whose registry says otherwise.

---

## Testing

The connectivity engine has no DOM access and the 3D scene is built as a plain object graph before any renderer exists, so both can be tested headlessly.

| Suite | Tests | What it covers |
|---|---|---|
| Python (`unittest`) | 17 | Library integrity (unique ids, no colliding pins), the Flask API (project round-trip, filename sanitising, custom parts), and the BOM, netlist and guide exports |
| Engine (Node) | 21 | Strips and cuts, tri-pad groups, solder traces, shorts, mirrored back-side parts, bends, size overrides, route explanations, and every library part rendered at every rotation on both faces |
| 3D scene and exports (Node) | 21 | The Three.js scene for all 296 parts, wire and joint geometry, the OBJ writer, and the `.glb` exporter (valid container, colours, units, centring, no extensions) |

**59 automated tests in total.** During development the browser interface was also exercised with a simulated browser and with headless Chromium, and the 3D geometry was checked with a throwaway software renderer because the build environment had no GPU. Those scripts are not part of the repository.

---

## Design notes and lessons

- **What a cut means.** A strip edge exists only if neither neighbouring hole is cut, so the cut hole is isolated. A pin placed in a cut hole raises a warning.
- **Duplicate pins on a module.** An ESP32 has several GND pins joined inside the module. Modelling them as strangers produced a false "split ground" warning, so same-named GND and supply pins on a module are tied by an internal link.
- **Mirrored text.** Mirroring the whole scene also mirrors the labels, so labels live in their own unmirrored layer.
- **SVG pitfalls found by headless tests.** `className` is read-only on SVG elements, and a double-quoted font family inside a double-quoted attribute produces invalid XML.
- **Testing 3D without a GPU.** The scene graph is built and asserted on without a renderer. The first real look at the live WebGL view found a bug the tests could not: wire ends had no solder joints.
- **Layout robustness.** A control that fell off the edge of a non-wrapping toolbar led to a tool row that wraps instead of scrolling.

---

## Accuracy and limits

- Pinouts for breakout boards and dev boards are the *typical* ones. Clones differ in pin order, row spacing and silkscreen, which is why every pin can be renamed and dev boards have adjustable spacing.
- The Arduino Uno shield headers sit slightly off the 0.1 in grid on the real board; the footprint uses a 1-hole gap. Raspberry Pi board outlines are approximate, while the pin positions are exact.
- The 3D view is the newest and least battle-tested part of the app.

---

## Development process

SolderPlan was built iteratively with an AI pair-programmer (Claude): the requirements, real-screen testing and bug reports came from me, and the assistant wrote the code, tests and documentation. Each round added a capability: the editor and library; parts on both faces of a perfboard; bendable wires and the 3D view; copy, cut and paste; the one-button 3D flip and the check-connections tool; solder joints in 3D and the single-file 3D export.

## Project layout

```
app.py                 Flask app: pages, library, project and custom-part APIs, exports
library.py             Every built-in part (sensors are one text line each)
exports.py             BOM, netlist and build-guide formatting
templates/             index.html (the editor), guide.html (the printable build guide)
static/js/core.js      Geometry, net tracing, design checks, SVG rendering (no DOM)
static/js/app.js       The editor
static/js/view3d.js    The 3D viewer and 3D exporters (lazy-loaded)
static/vendor/three/   Bundled Three.js, OrbitControls and GLTFExporter
static/css/style.css   Styles
data/                  Saved projects and custom parts (JSON)
tests/                 Python and Node tests
```
