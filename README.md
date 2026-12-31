# SolderPlan

Plan a perfboard or veroboard build on screen before you pick up the soldering iron.
A Flask app with a browser-based board editor, a library of 290+ parts, live net tracing and design checks, and a printable solder guide.

## Run it

**Windows**: double-click `run.bat`. It creates a private Python environment the first time, installs Flask, and opens the app at http://127.0.0.1:5000. Needs Python 3.9+ (tick *Add python.exe to PATH* when installing).

**macOS / Linux**: `./run.sh`

**Manually**:

```
python -m venv .venv
.venv\Scripts\activate          # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python app.py                   # --port 8080, --no-browser also work
```

### Build a standalone `SolderPlan.exe` (Windows)

Run `build_exe.bat` **on a Windows machine**. It uses PyInstaller and produces `dist\SolderPlan\SolderPlan.exe`; zip that whole folder to share it. Projects are saved in `dist\SolderPlan\data`. Unsigned executables trigger a SmartScreen warning ("More info → Run anyway"); a code-signing certificate is the only way to avoid that.

## What it does

| | |
|---|---|
| **Boards** | Perfboard (isolated pads), veroboard with strips along rows or columns, tri-pad boards. Any size from 3×3 to 120×120 holes, plus presets (2×8 cm … 9×15 cm). Choose the colour. |
| **Passives & semiconductors** | Resistors (value → colour bands), ceramic / electrolytic / film capacitors, inductors, pots, thermistors, LDRs, crystals, buzzers, LEDs (10 colours, 3–10 mm), RGB LEDs, diodes, NPN/PNP/MOSFET (TO-92 and TO-220, selectable pinout), regulators, optocouplers. |
| **ICs** | Generic DIP 4-40 plus 23 presets with real pin names (NE555, LM358, ATmega328P, 74HC595, L293D, MCP3008…). |
| **Connectors** | Male pin headers and female pin sockets (1-40 pins, 1 or 2 rows), screw terminals, labelled Raspberry Pi 2×20 header. |
| **Boards** | ESP32 (DevKit V1, DevKitC, S3, C3 Super Mini, XIAO, CAM), ESP8266 (NodeMCU, D1 Mini, ESP-01), Raspberry Pi 1-5 / Zero, Pico / Pico W / Pico 2, Arduino Uno R3/R4, Leonardo, Mega, Nano family, Pro Mini, Pro Micro, Teensy 4.0, Blue Pill, Feather. |
| **Sensors & modules** | About 200 breakouts in 16 groups: temperature, air quality, light, IMUs, distance, GPS, audio, biometrics, current/power, soil/water, radio (nRF24, LoRa, RFID, CAN…), displays, input, motor drivers, RTC/ADC/DAC/expanders, power modules. |
| **Your own parts** | *My parts → New custom part*: single row, 2×N header, two sides, or exact coordinates. Saved to `data/custom_parts.json`. |
| **Wiring** | Hook-up wires in 12 colours on either side of the board, solder traces and bridges, strip cuts, net labels. Every pin can be renamed. |
| **Both sides of a perfboard** | Perfboard has pads on both faces, so parts can be mounted on either. Flip the view with `F` and new parts land on the face you are looking at, or set *Mounted on* in the Selection tab. Solder-side parts are mirrored correctly, show their joints on the opposite view, and may overlap parts on the other face. The guide lists them in their own step. Strip boards stay single-sided. |
| **Check connections** | Press `C` (or the *Check connections* tool) and click any hole or pin. Everything electrically joined to it lights up with name tags, and the **Connect** tab lists every point with the route that links it, e.g. `strip C → yellow wire (component side) → strip I`. Click a row to trace that route on the board, or use Next / Previous to step through the points. It explains strips, wires, solder traces, a button's internal links, and a board's tied GND/supply pins, and reports isolated holes and cuts. |
| **Copy, cut, paste** | `Ctrl+C`, `Ctrl+X`, `Ctrl+V` work on parts and wires, including bends, properties and renamed pins. Paste lands at the mouse pointer when it is over the board, otherwise one hole down-right of the original. `Shift`-click, `Shift`-drag (box) and `Ctrl+A` select several; drag any selected item to move the group. `Ctrl+D` duplicates. The clipboard survives *New* and *Open*, so you can copy a sub-circuit into another project. |
| **Board colours** | Perfboard starts green and every other board type starts tan. Switching the board type resets to that type's default, so going Perfboard → Veroboard → Perfboard always lands on green again. You can still pick any colour afterwards. |
| **Bendable wires** | Click a start hole, *click* to lock each bend as you move around, *double-click* where the wire ends. Optional right-angle routing adds elbows for you. Double-click a placed wire to add a bend, drag the handles to reshape it, double-click a bend to remove it. Works for solder traces too. |
| **Part sizes & colours** | Every part has editable body **length, width and height** (mm) in the Selection tab; blank uses the default. Tactile buttons have a cap colour. |
| **3D view** | The editor is 2D. When you are done, **View in 3D** shows the board with all parts, wires, solder joints on every pin and wire end, and both faces (orbit, zoom, one button flips between the component side and the underside, **Save image** for a PNG, **Export 3D model** for a `.glb`). Three.js is bundled in `static/vendor/three`, so it works offline, and it only loads when you click the button. |
| **Export as 3D model (.glb)** | In the 3D view, **Export 3D model** downloads **one file**, a binary glTF (`.glb`), with the original colours, LED translucency and glow, and the name plates on ESP32/OLED boards all embedded. It is built for PowerPoint: **Insert → 3D Models → This Device** (also works in Word, Excel, Windows 3D Viewer, Blender and web viewers). To keep PowerPoint happy it uses only core glTF 2.0 (no extensions), plain PBR materials (about 35 shared ones, not one per part) and baked transforms, in metres, centred so it rotates about its middle. On very large boards (over 8,000 holes) the hole and pad discs are left out to keep the file small. The file is checked with the Khronos glTF validator and by reading its materials back. A Wavefront OBJ/MTL writer (`exportOBJ` in `view3d.js`) is still in the code but no longer on the toolbar, because an OBJ cannot carry its colours in a single file. |
| **View controls** | The Component side / Solder side switch, Tracks, Pin names, Labels and *View in 3D* sit at the right-hand end of the tool row (next to Select, Wire, Solder trace…), so nothing overlays the board. The row wraps rather than scrolls on narrow windows, so no control can be pushed out of reach. |
| **Two views** | Component side and **solder side, mirrored** as you see it when you flip the board, with copper strips, cuts and solder joints. |
| **Checks** | Supply-to-ground shorts, mixed 3.3 V / 5 V rails, pins off the board, two leads in one hole, overlapping parts, pins in cut holes, split grounds, unconnected pins. |
| **Export** | Printable solder guide (layout images, step-by-step checklist ordered low-profile first, strip cuts, wires, continuity test list), BOM CSV, netlist, PNG / SVG of either side, JSON project file. |

## Quick tour

1. **Board** tab: pick a type and size.
2. Click a part in the library, then click the board. `R` rotates, `Esc` stops placing.
3. Press `W` and click two holes for a wire, `T` for a solder trace, `X` to cut a strip, `L` to name a net.
4. Click any hole to light up everything connected to it.
5. Use the **Component side / Solder side** switch at the top of the canvas (or press `F`) to flip the board. Check the **Checks** tab. **Export → Printable solder guide.**

Click **Open… → Load the example** for an ESP32 + OLED + LED + button project.

Tip: tick **Plug-in module** on a module that sits in sockets. Place female header strips under it; the guide then tells you to solder the sockets, not the module. Boards tie their duplicate GND/3V3/5V pins together internally, so a module bridges those holes.

## Accuracy: please read

Breakout and dev-board pinouts are the **typical** ones. Clones differ in pin order, row spacing (0.9 in vs 1.0 in on ESP32 boards, for example) and silkscreen. Always compare against your actual board: every part lets you rename pins, and dev boards let you change row spacing. The Arduino Uno shield headers sit slightly off the 0.1 in grid in real life; the footprint here uses a 1-hole gap. Raspberry Pi board outlines are approximate; the pin positions are exact.

## Project layout

```
app.py               Flask app: pages, library/project/custom-part APIs, exports
library.py           Every built-in part. Sensors are one line each in the _SENSORS text block
exports.py           BOM / netlist / guide formatting
templates/           index.html (editor), guide.html (printable solder guide)
static/js/core.js    Geometry, net tracing, design checks, SVG rendering (no DOM, unit-tested)
static/js/view3d.js  3D viewer (lazy-loaded) built on the bundled Three.js in static/vendor/three
static/js/app.js     Editor UI: tools, panels, save/load, export
static/css/style.css
data/projects/       Saved projects (JSON)       data/custom_parts.json   Your parts
tests/               Python and Node tests
```

### Add a sensor

Append a line to `_SENSORS` in `library.py`:

```
My sensor|Distance & Proximity|VCC,GND,SCL,SDA
My 2x4 radio|Communication|2x:GND,VCC,CE,CSN,SCK,MOSI,MISO,IRQ
My driver|Motors, Relays & Drivers|A,B,C,D ; E,F,G,H @6
```

Restart and it shows up in the library.

### API

`GET /api/library` · `GET|PUT /api/custom` · `GET /api/projects` · `GET|PUT|DELETE /api/projects/<name>` · `POST /api/export/{bom,netlist,guide}`

## Tests

```
python -m unittest discover -s tests -v
node --test tests/engine.test.js tests/view3d.test.mjs
```

The 3D tests build the scene graph without WebGL. The Node tests need Node 20+ and run the browser engine headlessly against the real library, including rendering every part at every rotation on both sides.
