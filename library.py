"""Component library for SolderPlan.

Everything the editor can place lives here and is served to the browser as
JSON (``/api/library``).  A *definition* describes a footprint on the 2.54 mm
hole grid: pin names, pin positions (in holes, relative to pin 1), how to draw
it (``kind``) and which properties the user can edit (``params``).

Pin positions use hole units: x grows to the right, y grows downward.

Pinouts of breakout boards are the *typical* ones.  Clones differ, so every
placed part lets you rename pins, and you can build your own parts in the UI.
"""
from __future__ import annotations

import re

# --------------------------------------------------------------------------
# helpers
# --------------------------------------------------------------------------


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower().replace("+", " plus ")).strip("-")


def grp(names, x=0, y=0, dx=1, dy=0):
    """A straight run of pins."""
    return [{"n": n, "x": x + i * dx, "y": y + i * dy} for i, n in enumerate(names)]


def paired(names, vertical=False):
    """2xN header numbering: odd pins on one row, even pins on the other."""
    if vertical:
        return [{"n": n, "x": i % 2, "y": i // 2} for i, n in enumerate(names)]
    return [{"n": n, "x": i // 2, "y": i % 2} for i, n in enumerate(names)]


def dual(left, right, spacing):
    """Two columns of pins ``spacing`` holes apart (typical dev board)."""
    return grp(left, 0, 0, 0, 1) + grp(right, spacing, 0, 0, 1)


def param(key, label, type="text", default=None, options=None, **extra):
    p = {"key": key, "label": label, "type": type, "default": default}
    if options is not None:
        p["options"] = options
    p.update(extra)
    return p


def _fmt(v: float) -> str:
    if v >= 1e6:
        return f"{v / 1e6:g}M"
    if v >= 1e3:
        return f"{v / 1e3:g}k"
    return f"{v:g}"


E12 = [1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2]
RESISTOR_VALUES = [_fmt(round(m * 10**e, 3)) for e in range(0, 6) for m in E12] + ["10M"]
RESISTOR_VALUES = list(dict.fromkeys(RESISTOR_VALUES))
CAP_VALUES = ["10pF", "22pF", "100pF", "1nF", "10nF", "47nF", "100nF", "220nF", "470nF",
              "1µF", "2.2µF", "4.7µF", "10µF", "22µF", "47µF", "100µF", "220µF", "470µF",
              "1000µF", "2200µF"]
LED_COLORS = ["red", "green", "blue", "yellow", "white", "orange", "purple", "pink", "ir", "uv"]


# --------------------------------------------------------------------------
# discrete parts (parametric, drawn by the front-end)
# --------------------------------------------------------------------------

def _discrete():
    P = []

    def add(id, name, sub, kind, **kw):
        d = {"id": id, "name": name, "cat": "Components", "sub": sub, "kind": kind, "prefix": kw.pop("prefix", "U")}
        d.update(kw)
        P.append(d)

    sp = lambda default, lo=1, hi=12, label="Pin spacing (holes)": param(
        "spacing", label, "select", default, options=list(range(lo, hi + 1)), numeric=True)

    # --- passives
    add("resistor", "Resistor", "Passive", "resistor", prefix="R", gen="row", names=["1", "2"],
        defaults={"value": "10k", "tol": "5%", "spacing": 4},
        params=[param("value", "Value", "text", "10k", options=RESISTOR_VALUES),
                param("tol", "Tolerance", "select", "5%", options=["1%", "2%", "5%", "10%"]),
                sp(4, 2, 12, "Lead span (holes)")],
        desc="Axial resistor. Colour bands are drawn from the value. 1/4 W is usually 4 holes.")
    add("inductor", "Inductor (axial)", "Passive", "resistor", prefix="L", gen="row", names=["1", "2"],
        bodyColor="#3b5f9a", noBands=True,
        defaults={"value": "10µH", "spacing": 4},
        params=[param("value", "Value", "text", "10µH"), sp(4, 2, 12, "Lead span (holes)")])
    add("cap-ceramic", "Capacitor (ceramic disc)", "Passive", "disc", prefix="C", gen="row",
        names=["1", "2"], color="#d79b3d", defaults={"value": "100nF", "spacing": 2},
        params=[param("value", "Value", "text", "100nF", options=CAP_VALUES), sp(2, 1, 6)])
    add("cap-electrolytic", "Capacitor (electrolytic)", "Passive", "electro", prefix="C", gen="row",
        names=["+", "-"], pinLabels=True, defaults={"value": "100µF", "volt": "16V", "spacing": 2},
        params=[param("value", "Value", "text", "100µF", options=CAP_VALUES),
                param("volt", "Voltage", "select", "16V", options=["6.3V", "10V", "16V", "25V", "35V", "50V"]),
                sp(2, 1, 6)],
        desc="Polarised. '+' is the long lead; the stripe marks the negative side.")
    add("cap-film", "Capacitor (film / box)", "Passive", "film", prefix="C", gen="row",
        names=["1", "2"], color="#e0a436", defaults={"value": "100nF", "spacing": 4},
        params=[param("value", "Value", "text", "100nF", options=CAP_VALUES), sp(4, 2, 8)])
    add("pot", "Potentiometer (rotary)", "Passive", "pot", prefix="RV", gen="row",
        names=["1", "W", "3"], pinLabels=True, defaults={"value": "10k", "spacing": 2},
        params=[param("value", "Value", "text", "10k", options=["1k", "5k", "10k", "50k", "100k", "1M"]),
                sp(2, 1, 4)],
        desc="Pin 1 / wiper (W) / pin 3. Body hangs below the pin row.")
    add("thermistor", "NTC thermistor", "Passive", "disc", prefix="TH", gen="row", names=["1", "2"],
        color="#2d6aa3", defaults={"value": "10k NTC", "spacing": 2},
        params=[param("value", "Value", "text", "10k NTC"), sp(2, 1, 6)])
    add("ldr", "LDR (photoresistor)", "Passive", "disc", prefix="LDR", gen="row", names=["1", "2"],
        color="#c2863a", defaults={"value": "GL5528", "spacing": 2},
        params=[param("value", "Type", "text", "GL5528"), sp(2, 1, 6)])
    add("crystal", "Crystal (HC-49)", "Passive", "crystal", prefix="Y", gen="row", names=["1", "2"],
        defaults={"value": "16MHz", "spacing": 2},
        params=[param("value", "Frequency", "text", "16MHz", options=["8MHz", "12MHz", "16MHz", "20MHz", "32.768kHz"]),
                sp(2, 1, 4)])
    add("buzzer", "Buzzer (12 mm)", "Passive", "buzzer", prefix="BZ", gen="row", names=["+", "-"],
        pinLabels=True, defaults={"value": "active", "spacing": 5},
        params=[param("value", "Type", "select", "active", options=["active", "passive"]), sp(5, 3, 8)])
    add("link", "Jumper link (0 Ω)", "Passive", "link", prefix="JP", gen="row", names=["1", "2"],
        internal=[[0, 1]], defaults={"spacing": 3}, params=[sp(3, 1, 12, "Length (holes)")],
        desc="A bare wire link on the component side. Connects its two ends.")

    # --- semiconductors
    add("led", "LED", "Semiconductors", "led", prefix="D", gen="row", names=["A", "K"], pinLabels=True,
        defaults={"color": "red", "size": "5mm", "spacing": 1},
        params=[param("color", "Colour", "select", "red", options=LED_COLORS),
                param("size", "Size", "select", "5mm", options=["3mm", "5mm", "8mm", "10mm"]),
                sp(1, 1, 3)],
        desc="A = anode (long lead, +). K = cathode (flat side).")
    add("led-rgb-cc", "RGB LED (common cathode)", "Semiconductors", "rgbled", prefix="D", gen="row",
        names=["R", "K", "G", "B"], pinLabels=True, defaults={"spacing": 1}, params=[])
    add("led-rgb-ca", "RGB LED (common anode)", "Semiconductors", "rgbled", prefix="D", gen="row",
        names=["R", "A", "G", "B"], pinLabels=True, defaults={"spacing": 1}, params=[])
    add("diode", "Diode", "Semiconductors", "diode", prefix="D", gen="row", names=["A", "K"], pinLabels=True,
        defaults={"value": "1N4148", "spacing": 4},
        params=[param("value", "Part", "text", "1N4148",
                      options=["1N4148", "1N4007", "1N5819", "1N5817", "BAT85", "1N4728A (3.3V Zener)",
                               "1N4733A (5.1V Zener)", "1N4742A (12V Zener)"]),
                sp(4, 2, 8)],
        desc="K = cathode, the end with the stripe.")
    npn = {"E-B-C": ["E", "B", "C"], "C-B-E": ["C", "B", "E"]}
    add("bjt-npn", "NPN transistor (TO-92)", "Semiconductors", "to92", prefix="Q", gen="row", nameSets=npn,
        pinLabels=True, defaults={"value": "2N2222", "pinout": "E-B-C", "spacing": 1},
        params=[param("value", "Part", "text", "2N2222", options=["2N2222", "2N3904", "BC547", "BC337", "S8050"]),
                param("pinout", "Pinout (flat face towards you)", "select", "E-B-C", options=list(npn)),
                sp(1, 1, 2)],
        desc="Check the datasheet: 2N2222/2N3904/S8050 are E-B-C, BC547/BC337 are C-B-E.")
    add("bjt-pnp", "PNP transistor (TO-92)", "Semiconductors", "to92", prefix="Q", gen="row", nameSets=npn,
        pinLabels=True, defaults={"value": "2N3906", "pinout": "E-B-C", "spacing": 1},
        params=[param("value", "Part", "text", "2N3906", options=["2N3906", "BC557", "BC327", "S8550"]),
                param("pinout", "Pinout (flat face towards you)", "select", "E-B-C", options=list(npn)),
                sp(1, 1, 2)])
    mos = {"S-G-D": ["S", "G", "D"], "D-G-S": ["D", "G", "S"]}
    add("mosfet-to92", "MOSFET (TO-92, 2N7000 / BS170)", "Semiconductors", "to92", prefix="Q", gen="row",
        nameSets=mos, pinLabels=True, defaults={"value": "2N7000", "pinout": "S-G-D", "spacing": 1},
        params=[param("value", "Part", "text", "2N7000", options=["2N7000", "BS170", "BS250"]),
                param("pinout", "Pinout", "select", "S-G-D", options=list(mos)), sp(1, 1, 2)],
        desc="2N7000 is S-G-D, BS170 is D-G-S (flat face towards you).")
    add("mosfet-to220", "Power MOSFET (TO-220)", "Semiconductors", "to220", prefix="Q", gen="row",
        names=["G", "D", "S"], pinLabels=True, defaults={"value": "IRLZ44N", "spacing": 1},
        params=[param("value", "Part", "text", "IRLZ44N",
                      options=["IRLZ44N", "IRF540N", "IRF520", "IRF9540", "IRLB8721"]), sp(1, 1, 2)])
    add("bjt-to220", "Power transistor (TO-220, TIP120…)", "Semiconductors", "to220", prefix="Q", gen="row",
        names=["B", "C", "E"], pinLabels=True, defaults={"value": "TIP120", "spacing": 1},
        params=[param("value", "Part", "text", "TIP120", options=["TIP120", "TIP122", "TIP31C", "TIP2955"]),
                sp(1, 1, 2)])
    add("reg-78xx", "Voltage regulator (78xx, TO-220)", "Semiconductors", "to220", prefix="U", gen="row",
        names=["IN", "GND", "OUT"], pinLabels=True, defaults={"value": "7805", "spacing": 1},
        params=[param("value", "Part", "text", "7805", options=["7805", "7809", "7812", "7833", "L7805CV"]),
                sp(1, 1, 2)])
    add("reg-lm317", "Adjustable regulator (LM317, TO-220)", "Semiconductors", "to220", prefix="U", gen="row",
        names=["ADJ", "OUT", "IN"], pinLabels=True, defaults={"value": "LM317", "spacing": 1},
        params=[param("value", "Part", "text", "LM317"), sp(1, 1, 2)])
    add("reg-78l", "Regulator (78L05, TO-92)", "Semiconductors", "to92", prefix="U", gen="row",
        names=["OUT", "GND", "IN"], pinLabels=True, defaults={"value": "78L05", "spacing": 1},
        params=[param("value", "Part", "text", "78L05"), sp(1, 1, 2)])
    add("reg-mcp1700", "LDO (MCP1700, TO-92)", "Semiconductors", "to92", prefix="U", gen="row",
        names=["GND", "VIN", "VOUT"], pinLabels=True, defaults={"value": "MCP1700-3302", "spacing": 1},
        params=[param("value", "Part", "text", "MCP1700-3302"), sp(1, 1, 2)])
    add("tl431", "Shunt reference (TL431, TO-92)", "Semiconductors", "to92", prefix="U", gen="row",
        names=["REF", "A", "K"], pinLabels=True, defaults={"value": "TL431", "spacing": 1},
        params=[param("value", "Part", "text", "TL431"), sp(1, 1, 2)])

    # --- ICs
    add("dip-generic", "DIP IC / socket (generic)", "ICs", "dip", prefix="U", gen="dip",
        defaults={"pins": 8, "spacing": 3, "value": ""},
        params=[param("pins", "Pins", "select", 8, options=[4, 6, 8, 14, 16, 18, 20, 24, 28, 40], numeric=True),
                param("spacing", "Row spacing (holes)", "select", 3, options=[3, 6], numeric=True),
                param("value", "Part number", "text", "")],
        desc="Pins are numbered 1..N counter-clockwise from the notch. Rename them freely.")
    ics = [
        ("NE555 timer", ["GND", "TRIG", "OUT", "RESET", "CTRL", "THR", "DISCH", "VCC"]),
        ("LM358 dual op-amp", ["OUT1", "IN1-", "IN1+", "GND", "IN2+", "IN2-", "OUT2", "VCC"]),
        ("LM393 dual comparator", ["OUT1", "IN1-", "IN1+", "GND", "IN2+", "IN2-", "OUT2", "VCC"]),
        ("TL072 dual op-amp", ["OUT1", "IN1-", "IN1+", "V-", "IN2+", "IN2-", "OUT2", "V+"]),
        ("LM386 audio amp", ["GAIN", "IN-", "IN+", "GND", "OUT", "VS", "BYPASS", "GAIN2"]),
        ("ATtiny85", ["PB5/RESET", "PB3", "PB4", "GND", "PB0", "PB1", "PB2", "VCC"]),
        ("DS1307 RTC", ["X1", "X2", "VBAT", "GND", "SDA", "SCL", "SQW", "VCC"]),
        ("24C256 EEPROM", ["A0", "A1", "A2", "GND", "SDA", "SCL", "WP", "VCC"]),
        ("LM324 quad op-amp", ["OUT1", "IN1-", "IN1+", "VCC", "IN2+", "IN2-", "OUT2", "OUT3", "IN3-", "IN3+", "GND", "IN4+", "IN4-", "OUT4"]),
        ("74HC00 quad NAND", ["1A", "1B", "1Y", "2A", "2B", "2Y", "GND", "3Y", "3A", "3B", "4Y", "4A", "4B", "VCC"]),
        ("74HC04 hex inverter", ["1A", "1Y", "2A", "2Y", "3A", "3Y", "GND", "4Y", "4A", "5Y", "5A", "6Y", "6A", "VCC"]),
        ("74HC595 shift register", ["QB", "QC", "QD", "QE", "QF", "QG", "QH", "GND", "QH'", "SRCLR", "SRCLK", "RCLK", "OE", "SER", "QA", "VCC"]),
        ("74HC165 shift register", ["PL", "CP", "D4", "D5", "D6", "D7", "Q7N", "GND", "Q7", "DS", "D0", "D1", "D2", "D3", "CE", "VCC"]),
        ("CD4017 decade counter", ["Q5", "Q1", "Q0", "Q2", "Q6", "Q7", "Q3", "VSS", "Q8", "Q4", "Q9", "CO", "CLK_INH", "CLK", "RESET", "VDD"]),
        ("L293D motor driver", ["EN1", "IN1", "OUT1", "GND", "GND2", "OUT2", "IN2", "VCC2", "EN2", "IN3", "OUT3", "GND3", "GND4", "OUT4", "IN4", "VCC1"]),
        ("MAX232", ["C1+", "V+", "C1-", "C2+", "C2-", "V-", "T2OUT", "R2IN", "R2OUT", "T2IN", "T1IN", "R1OUT", "R1IN", "T1OUT", "GND", "VCC"]),
        ("MCP3008 ADC", ["CH0", "CH1", "CH2", "CH3", "CH4", "CH5", "CH6", "CH7", "DGND", "CS", "DIN", "DOUT", "CLK", "AGND", "VREF", "VDD"]),
        ("PCF8574 I/O expander", ["A0", "A1", "A2", "P0", "P1", "P2", "P3", "GND", "P4", "P5", "P6", "P7", "INT", "SCL", "SDA", "VCC"]),
        ("ULN2003A driver", ["1B", "2B", "3B", "4B", "5B", "6B", "7B", "GND", "COM", "7C", "6C", "5C", "4C", "3C", "2C", "1C"]),
        ("ULN2803A driver", ["1B", "2B", "3B", "4B", "5B", "6B", "7B", "8B", "GND", "COM", "8C", "7C", "6C", "5C", "4C", "3C", "2C", "1C"]),
        ("PC817 optocoupler", ["A", "K", "E", "C"]),
        ("4N35 optocoupler", ["A", "K", "NC", "E", "C", "B"]),
        ("ATmega328P-PU", ["PC6/RESET", "PD0/RXD", "PD1/TXD", "PD2", "PD3", "PD4", "VCC", "GND", "PB6/XTAL1",
                           "PB7/XTAL2", "PD5", "PD6", "PD7", "PB0", "PB1", "PB2", "PB3/MOSI", "PB4/MISO",
                           "PB5/SCK", "AVCC", "AREF", "AGND", "PC0", "PC1", "PC2", "PC3", "PC4/SDA", "PC5/SCL"]),
    ]
    for name, pins in ics:
        add("ic-" + slug(name), name, "ICs", "dip", prefix="U", gen="dip", names=pins,
            defaults={"spacing": 3, "value": name.split(" ")[0]},
            params=[param("value", "Part number", "text", name.split(" ")[0])],
            desc=f"DIP-{len(pins)} - pins numbered 1..{len(pins)} from the notch.")

    # --- connectors
    hdr = [param("pins", "Pins", "number", 6, min=1, max=40, numeric=True),
           param("rows", "Rows", "select", 1, options=[1, 2], numeric=True)]
    add("header-male", "Pin header (male)", "Connectors", "header_m", prefix="J", gen="header",
        defaults={"pins": 6, "rows": 1}, params=hdr,
        desc="Breakaway 2.54 mm header. 2 rows are numbered odd/even like a ribbon connector.")
    add("header-female", "Pin socket (female)", "Connectors", "header_f", prefix="J", gen="header",
        defaults={"pins": 6, "rows": 1}, params=hdr,
        desc="Female socket strip. Place it under a module to make it removable.")
    add("terminal", "Screw terminal (5.08 mm)", "Connectors", "terminal", prefix="TB", gen="terminal",
        defaults={"pins": 2, "pitch": 2},
        params=[param("pins", "Ways", "number", 2, min=1, max=12, numeric=True),
                param("pitch", "Pitch (holes)", "select", 2, options=[2, 1], numeric=True)])
    pi_names = pi_header_names()
    add("pi-gpio-female", "Raspberry Pi GPIO socket (2x20, labelled)", "Connectors", "header_f", prefix="J",
        pins=paired(pi_names, vertical=True), pinLabels=True, desc="Female 2x20 socket with Raspberry Pi pin names (pin 1 top-left).")
    add("pi-gpio-male", "Raspberry Pi GPIO header (2x20, labelled)", "Connectors", "header_m", prefix="J",
        pins=paired(pi_names, vertical=True), pinLabels=True, desc="Male 2x20 header with Raspberry Pi pin names (HAT build).")

    # --- switches
    add("button", "Tactile button (6 mm)", "Switches & input", "button", prefix="SW",
        pins=[{"n": "A1", "x": 0, "y": 0}, {"n": "B1", "x": 2, "y": 0}, {"n": "A2", "x": 0, "y": 3}, {"n": "B2", "x": 2, "y": 3}],
        internal=[[0, 2], [1, 3]], pinLabels=True,
        defaults={"color": "black"},
        params=[param("color", "Cap colour", "select", "black",
                      options=["black", "red", "green", "blue", "yellow", "white", "orange", "grey"])],
        desc="A1-A2 are always connected, B1-B2 too. Pressing joins A and B.")
    add("slide-switch", "Slide switch (SPDT)", "Switches & input", "slide", prefix="SW", gen="row",
        names=["A", "COM", "B"], pinLabels=True, defaults={"spacing": 1}, params=[sp(1, 1, 3)])
    add("encoder-ec11", "Rotary encoder (EC11)", "Switches & input", "module", prefix="SW", color="#4a5568",
        pins=[{"n": "A", "x": 0, "y": 0}, {"n": "C", "x": 2, "y": 0}, {"n": "B", "x": 4, "y": 0},
              {"n": "SW1", "x": 1, "y": 4}, {"n": "SW2", "x": 3, "y": 4}],
        outline={"x": -0.8, "y": -0.8, "w": 5.6, "h": 6.2}, pinLabels=True)
    return P


def pi_header_names():
    return [
        "3V3", "5V", "GPIO2/SDA", "5V", "GPIO3/SCL", "GND", "GPIO4", "GPIO14/TXD", "GND", "GPIO15/RXD",
        "GPIO17", "GPIO18/PWM0", "GPIO27", "GND", "GPIO22", "GPIO23", "3V3", "GPIO24", "GPIO10/MOSI", "GND",
        "GPIO9/MISO", "GPIO25", "GPIO11/SCLK", "GPIO8/CE0", "GND", "GPIO7/CE1", "ID_SD", "ID_SC", "GPIO5", "GND",
        "GPIO6", "GPIO12/PWM0", "GPIO13/PWM1", "GND", "GPIO19/MISO", "GPIO16", "GPIO26", "GPIO20/MOSI", "GND",
        "GPIO21/SCLK",
    ]


# --------------------------------------------------------------------------
# microcontroller boards
# --------------------------------------------------------------------------

def _boards():
    B = []

    def dev(name, sub, left, right, spacing, color, usb="top", desc="", prefix="U", id=None):
        B.append({
            "id": id or slug(name), "name": name, "cat": "Boards", "sub": sub, "kind": "module",
            "prefix": prefix, "gen": "dual", "left": left, "right": right,
            "defaults": {"spacing": spacing},
            "params": [param("spacing", "Row spacing (holes)", "number", spacing, min=1, max=30, numeric=True)],
            "color": color, "usb": usb, "pinLabels": True,
            "desc": desc or "Pins read top-to-bottom as drawn (USB at the top). Row spacing differs between clones - adjust it.",
        })

    def static(name, sub, pins, color, outline=None, usb=None, desc="", ghost=False, id=None, prefix="U"):
        d = {"id": id or slug(name), "name": name, "cat": "Boards", "sub": sub, "kind": "module",
             "prefix": prefix, "pins": pins, "color": color, "pinLabels": True, "desc": desc}
        if outline:
            d["outline"] = outline
        if usb:
            d["usb"] = usb
        if ghost:
            d["ghost"] = True
        B.append(d)

    # ---- ESP32 family
    esp_black, esp_blue, esp_red = "#1d2733", "#1f3a5f", "#7a1f2b"
    dev("ESP32 DevKit V1 (30-pin, DOIT)", "ESP32", [
        "EN", "GPIO36/VP", "GPIO39/VN", "GPIO34", "GPIO35", "GPIO32", "GPIO33", "GPIO25", "GPIO26", "GPIO27",
        "GPIO14", "GPIO12", "GPIO13", "GND", "VIN"], [
        "GPIO23", "GPIO22", "GPIO1/TX0", "GPIO3/RX0", "GPIO21", "GPIO19", "GPIO18", "GPIO5", "GPIO17/TX2",
        "GPIO16/RX2", "GPIO4", "GPIO2", "GPIO15", "GND", "3V3"], 9, esp_black)
    dev("ESP32 DevKitC V4 (38-pin)", "ESP32", [
        "3V3", "EN", "GPIO36/VP", "GPIO39/VN", "GPIO34", "GPIO35", "GPIO32", "GPIO33", "GPIO25", "GPIO26",
        "GPIO27", "GPIO14", "GPIO12", "GND", "GPIO13", "GPIO9/SD2", "GPIO10/SD3", "GPIO11/CMD", "5V"], [
        "GND", "GPIO23", "GPIO22", "GPIO1/TX0", "GPIO3/RX0", "GPIO21", "GND", "GPIO19", "GPIO18", "GPIO5",
        "GPIO17/TX2", "GPIO16/RX2", "GPIO4", "GPIO0", "GPIO2", "GPIO15", "GPIO8/SD1", "GPIO7/SD0", "GPIO6/CLK"],
        9, esp_black, id="esp32-devkitc-38")
    dev("ESP32-S3 DevKitC-1 (44-pin)", "ESP32", [
        "3V3", "3V3", "RST", "GPIO4", "GPIO5", "GPIO6", "GPIO7", "GPIO15", "GPIO16", "GPIO17", "GPIO18",
        "GPIO8", "GPIO3", "GPIO46", "GPIO9", "GPIO10", "GPIO11", "GPIO12", "GPIO13", "GPIO14", "5V", "GND"], [
        "GND", "GPIO43/TX", "GPIO44/RX", "GPIO1", "GPIO2", "GPIO42", "GPIO41", "GPIO40", "GPIO39", "GPIO38",
        "GPIO37", "GPIO36", "GPIO35", "GPIO0", "GPIO45", "GPIO48", "GPIO47", "GPIO21", "GPIO20", "GPIO19",
        "GND", "GND"], 9, esp_black)
    dev("ESP32-C3 Super Mini", "ESP32", [
        "5V", "GND", "3V3", "GPIO4", "GPIO3", "GPIO2", "GPIO1", "GPIO0"], [
        "GPIO5", "GPIO6", "GPIO7", "GPIO8", "GPIO9", "GPIO10", "GPIO20/RX", "GPIO21/TX"], 6, esp_blue,
        desc="Tiny 16-pin board. 0.6 in row spacing; check your clone.")
    dev("Seeed XIAO ESP32-C3 / S3 / RP2040 / SAMD21", "ESP32", [
        "D0", "D1", "D2", "D3", "D4/SDA", "D5/SCL", "D6/TX"], [
        "5V", "GND", "3V3", "D10/MOSI", "D9/MISO", "D8/SCK", "D7/RX"], 6, esp_blue, id="seeed-xiao",
        desc="Same 14-pin footprint across XIAO ESP32-C3/S3, RP2040 and SAMD21. GPIO numbers differ per chip.")
    dev("ESP32-CAM (AI-Thinker)", "ESP32", [
        "5V", "GND", "GPIO12", "GPIO13", "GPIO15", "GPIO14", "GPIO2", "GPIO4"], [
        "3V3", "GPIO16", "GPIO0", "GND", "VCC", "U0R/GPIO3", "U0T/GPIO1", "GND"], 6, esp_red, usb=None,
        desc="No USB: flash through an FTDI adapter. GPIO0 to GND enters flash mode.")

    # ---- ESP8266
    dev("ESP8266 NodeMCU v1.0 (ESP-12E)", "ESP8266", [
        "A0", "RSV", "RSV", "SD3", "SD2", "SD1", "CMD", "SD0", "CLK", "GND", "3V3", "EN", "RST", "GND", "VIN"], [
        "D0/GPIO16", "D1/GPIO5", "D2/GPIO4", "D3/GPIO0", "D4/GPIO2", "3V3", "GND", "D5/GPIO14", "D6/GPIO12",
        "D7/GPIO13", "D8/GPIO15", "RX/GPIO3", "TX/GPIO1", "GND", "3V3"], 9, esp_black)
    dev("Wemos / Lolin D1 Mini (ESP8266)", "ESP8266", [
        "RST", "A0", "D0/GPIO16", "D5/GPIO14", "D6/GPIO12", "D7/GPIO13", "D8/GPIO15", "3V3"], [
        "TX/GPIO1", "RX/GPIO3", "D1/GPIO5", "D2/GPIO4", "D3/GPIO0", "D4/GPIO2", "GND", "5V"], 6, esp_blue)
    B.append({
        "id": "esp-01", "name": "ESP-01 / ESP-01S", "cat": "Boards", "sub": "ESP8266", "kind": "module", "prefix": "U",
        "pins": paired(["GND", "TXD", "GPIO2", "CH_PD", "GPIO0", "RST", "RXD", "VCC"]), "color": "#1f3a5f",
        "pinLabels": True, "desc": "2x4 header, 3.3 V only. Pin order as seen from the top with antenna to the left."})

    # ---- Raspberry Pi (40-pin header; board outline is a ghost)
    pins40 = paired(pi_header_names(), vertical=True)
    pi_green = "#2f7d4f"
    full = {"x": -1, "y": -3, "w": 22, "h": 34}
    for name, outline in [
        ("Raspberry Pi 5", full), ("Raspberry Pi 4 Model B", full), ("Raspberry Pi 3 Model B+", full),
        ("Raspberry Pi 3 Model B", full), ("Raspberry Pi 2 Model B", full),
        ("Raspberry Pi 3 Model A+", {"x": -1, "y": -3, "w": 22, "h": 26}),
        ("Raspberry Pi Zero / Zero W / Zero 2 W", {"x": -1, "y": -3, "w": 12, "h": 26}),
    ]:
        static(name, "Raspberry Pi", [dict(p) for p in pins40], pi_green, outline=outline, ghost=True,
               desc="40-pin GPIO header (pin 1 top-left, pins numbered across). Dashed outline is the approximate "
                    "board size; the Pi plugs into a female 2x20 socket on your board.")
    static("Raspberry Pi 1 Model B Rev2 (26-pin)", "Raspberry Pi", [dict(p) for p in paired(pi_header_names()[:26], True)],
           pi_green, outline={"x": -1, "y": -3, "w": 22, "h": 34}, ghost=True,
           desc="26-pin P1 header, same layout as the first 26 pins of the 40-pin header.")

    # ---- Raspberry Pi Pico family
    pico_l = ["GP0", "GP1", "GND", "GP2", "GP3", "GP4", "GP5", "GND", "GP6", "GP7", "GP8", "GP9", "GND",
              "GP10", "GP11", "GP12", "GP13", "GND", "GP14", "GP15"]
    pico_r = ["VBUS", "VSYS", "GND", "3V3_EN", "3V3", "ADC_VREF", "GP28", "AGND", "GP27", "GP26", "RUN", "GP22",
              "GND", "GP21", "GP20", "GP19", "GP18", "GND", "GP17", "GP16"]
    for n in ["Raspberry Pi Pico", "Raspberry Pi Pico W", "Raspberry Pi Pico H / WH", "Raspberry Pi Pico 2", "Raspberry Pi Pico 2 W"]:
        dev(n, "Raspberry Pi Pico", pico_l, pico_r, 7, "#2f7d4f",
            desc="40-pin DIP-style module: solder directly or use two 1x20 sockets, 0.7 in apart (7 holes).")

    # ---- Arduino
    ard = "#00797f"
    top = ["SCL", "SDA", "AREF", "GND", "D13/SCK", "D12/MISO", "D11/MOSI", "D10/SS", "D9", "D8"]
    top2 = ["D7", "D6", "D5", "D4", "D3", "D2", "D1/TX", "D0/RX"]
    power = ["NC", "IOREF", "RESET", "3V3", "5V", "GND", "GND", "VIN"]
    analog = ["A0", "A1", "A2", "A3", "A4", "A5"]

    def uno_pins():
        return (grp(top, 0, 0) + grp(top2, 11, 0) + grp(power, 2, 19) + grp(analog, 11, 19))

    uno_desc = ("Shield footprint, USB on the left. The real headers are offset by 0.16 in (off-grid) between "
                "groups; this uses a 1-hole gap. Use female headers if you build a shield.")
    for n in ["Arduino Uno R3", "Arduino Uno R4 Minima", "Arduino Uno R4 WiFi", "Arduino Leonardo"]:
        static(n, "Arduino", uno_pins(), ard, outline={"x": -8, "y": -1, "w": 27, "h": 21}, usb="left", desc=uno_desc)
    mega = (grp(top, 0, 0) + grp(top2, 11, 0)
            + grp(["D14/TX3", "D15/RX3", "D16/TX2", "D17/RX2", "D18/TX1", "D19/RX1", "D20/SDA", "D21/SCL"], 20, 0)
            + grp(power, 2, 19) + grp(["A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7"], 11, 19)
            + grp(["A8", "A9", "A10", "A11", "A12", "A13", "A14", "A15"], 20, 19))
    for i in range(16):
        mega.append({"n": f"D{22 + 2 * i}", "x": 30, "y": 2 + i})
        mega.append({"n": f"D{23 + 2 * i}", "x": 31, "y": 2 + i})
    static("Arduino Mega 2560", "Arduino", mega, "#006a70", outline={"x": -8, "y": -1, "w": 40, "h": 21}, usb="left",
           desc=uno_desc)

    nano_l = ["D13/SCK", "3V3", "AREF", "A0", "A1", "A2", "A3", "A4/SDA", "A5/SCL", "A6", "A7", "5V", "RST", "GND", "VIN"]
    nano_r = ["D12/MISO", "D11/MOSI", "D10/SS", "D9", "D8", "D7", "D6", "D5", "D4", "D3", "D2", "GND", "RST", "D0/RX", "D1/TX"]
    for n in ["Arduino Nano", "Arduino Nano Every", "Arduino Nano 33 IoT", "Arduino Nano 33 BLE",
              "Arduino Nano RP2040 Connect", "Arduino Nano ESP32"]:
        dev(n, "Arduino", nano_l, nano_r, 6, "#0a7d86", id=slug(n),
            desc="Nano footprint (USB at top). Names follow the classic Nano silkscreen; newer Nano boards "
                 "keep the footprint but reassign some functions - rename pins if needed.")
    dev("Arduino Pro Mini", "Arduino", ["TXO", "RXI", "RST", "GND", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9"],
        ["RAW", "GND", "RST", "VCC", "A3", "A2", "A1", "A0", "D13", "D12", "D11", "D10"], 6, "#b3262e", usb=None,
        desc="No USB. Extra pads A4/A5 and A6/A7 are not included - add a header and name them if you need them.")
    dev("Arduino / SparkFun Pro Micro (ATmega32U4)", "Arduino",
        ["TXO", "RXI", "GND", "GND", "D2/SDA", "D3/SCL", "D4", "D5", "D6", "D7", "D8", "D9"],
        ["RAW", "GND", "RST", "VCC", "A3/D21", "A2/D20", "A1/D19", "A0/D18", "D15/SCK", "D14/MISO", "D16/MOSI", "D10"],
        6, "#b3262e")

    # ---- other popular boards
    dev("Teensy 4.0", "Other boards", ["GND", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"],
        ["VIN", "GND", "3V3", "23", "22", "21", "20", "19", "18", "17", "16", "15", "14", "13"], 6, "#2d3b4e")
    dev("STM32 Blue Pill (F103C8)", "Other boards", [
        "PB12", "PB13", "PB14", "PB15", "PA8", "PA9", "PA10", "PA11", "PA12", "PA15", "PB3", "PB4", "PB5", "PB6",
        "PB7", "PB8", "PB9", "5V", "GND", "3V3"], [
        "VBAT", "PC13", "PC14", "PC15", "PA0", "PA1", "PA2", "PA3", "PA4", "PA5", "PA6", "PA7", "PB0", "PB1",
        "PB10", "PB11", "NRST", "3V3", "GND", "GND"], 9, "#1b3f8c", usb="bottom",
        desc="USB is at the bottom edge. Verify against your clone's silkscreen.")
    left_f = ["RST", "3V", "AREF", "GND", "A0", "A1", "A2", "A3", "A4", "A5", "SCK", "MOSI", "MISO", "RX", "TX", "NC"]
    right_f = ["BAT", "EN", "USB", "D13", "D12", "D11", "D10", "D9", "D6", "D5", "SCL", "SDA"]
    dev("Adafruit Feather (generic)", "Other boards", left_f, right_f, 7, "#6a2c70",
        desc="Feather footprint (0.7 in rows). Pin functions vary by Feather model - rename as needed.")
    return B


# --------------------------------------------------------------------------
# sensors & modules, defined in a tiny text DSL
#   Name | Category | pins [| description]
#   pins:  A,B,C           one row
#          2x:A,B,C,D      2xN header, odd/even numbering
#          A,B ; C,D @6    two sides, N holes apart
# --------------------------------------------------------------------------

SENSOR_CATEGORIES = [
    "Temperature & Humidity", "Pressure & Air Quality", "Light & Colour", "Motion & Orientation",
    "Distance & Proximity", "Position & GPS", "Sound & Audio", "Biometric & Health",
    "Current, Voltage & Power", "Soil, Water & Weather", "Communication", "Displays & LEDs",
    "Input & HMI", "Motors, Relays & Drivers", "Time, ADC & I/O", "Power & Interface",
]

_SENSORS = """
# ---- Temperature & Humidity
DHT11 (3-pin module)|Temperature & Humidity|VCC,DATA,GND
DHT22 / AM2302 (3-pin module)|Temperature & Humidity|VCC,DATA,GND
DHT11 / DHT22 (4-pin bare)|Temperature & Humidity|VCC,DATA,NC,GND
AM2320|Temperature & Humidity|VDD,SDA,GND,SCL
SHT31|Temperature & Humidity|VIN,GND,SCL,SDA,ADDR,ALERT
SHT40|Temperature & Humidity|VIN,GND,SCL,SDA
AHT20 / AHT10|Temperature & Humidity|VIN,GND,SCL,SDA
HTU21D / SI7021|Temperature & Humidity|VIN,GND,SCL,SDA
HDC1080|Temperature & Humidity|VCC,GND,SCL,SDA
DS18B20 (TO-92)|Temperature & Humidity|GND,DQ,VDD
DS18B20 (waterproof probe)|Temperature & Humidity|GND,DQ,VDD|Black = GND, yellow = data, red = VDD.
LM35 (TO-92)|Temperature & Humidity|+VS,VOUT,GND
TMP36 (TO-92)|Temperature & Humidity|+VS,VOUT,GND
MAX6675 (K-type thermocouple)|Temperature & Humidity|VCC,GND,SCK,CS,SO
MAX31855 (thermocouple)|Temperature & Humidity|VIN,3V3,GND,DO,CS,CLK
MAX31865 (PT100 RTD)|Temperature & Humidity|VIN,3V3,GND,CLK,SDO,SDI,CS,RDY
MLX90614 (IR thermometer)|Temperature & Humidity|VIN,GND,SCL,SDA
AMG8833 (thermal camera 8x8)|Temperature & Humidity|VIN,3V3,SDA,SCL,GND,INT
MLX90640 (thermal camera 32x24)|Temperature & Humidity|VIN,3V3,GND,SDA,SCL
NTC thermistor module (KY-013)|Temperature & Humidity|S,VCC,GND
# ---- Pressure & Air Quality
BME280 (I2C/SPI)|Pressure & Air Quality|VCC,GND,SCL,SDA,CSB,SDO
BMP280 (I2C/SPI)|Pressure & Air Quality|VCC,GND,SCL,SDA,CSB,SDO
BMP180|Pressure & Air Quality|VCC,GND,SCL,SDA
BMP388|Pressure & Air Quality|VIN,GND,SCL,SDA,SDO,CS,INT
BME680 (gas, T, H, P)|Pressure & Air Quality|VIN,GND,SCL,SDA,SDO,CS
MS5611|Pressure & Air Quality|VCC,GND,SCL,SDA,CSB,SDO,PS
CCS811 (eCO2 / TVOC)|Pressure & Air Quality|VCC,GND,SCL,SDA,WAK,INT,RST,ADD
SGP30 (TVOC / eCO2)|Pressure & Air Quality|VIN,GND,SCL,SDA
SGP40 (VOC index)|Pressure & Air Quality|VIN,GND,SCL,SDA
SCD40 (CO2)|Pressure & Air Quality|VIN,GND,SCL,SDA
ENS160 + AHT21|Pressure & Air Quality|VIN,GND,SCL,SDA,INT,CS
MH-Z19B (CO2, NDIR)|Pressure & Air Quality|VIN,GND,TX,RX,PWM
PMS5003 (particulates)|Pressure & Air Quality|VCC,GND,SET,RX,TX,RST
MQ-2 (smoke / LPG)|Pressure & Air Quality|VCC,GND,DO,AO
MQ-3 (alcohol)|Pressure & Air Quality|VCC,GND,DO,AO
MQ-4 (methane)|Pressure & Air Quality|VCC,GND,DO,AO
MQ-5 (LPG / natural gas)|Pressure & Air Quality|VCC,GND,DO,AO
MQ-6 (LPG / butane)|Pressure & Air Quality|VCC,GND,DO,AO
MQ-7 (carbon monoxide)|Pressure & Air Quality|VCC,GND,DO,AO
MQ-8 (hydrogen)|Pressure & Air Quality|VCC,GND,DO,AO
MQ-9 (CO / flammable)|Pressure & Air Quality|VCC,GND,DO,AO
MQ-135 (air quality)|Pressure & Air Quality|VCC,GND,DO,AO
# ---- Light & Colour
BH1750 (lux)|Light & Colour|VCC,GND,SCL,SDA,ADDR
TSL2561 (lux)|Light & Colour|VCC,3V3,GND,SCL,SDA,INT
TSL2591 (high-range lux)|Light & Colour|VIN,3V3,GND,SCL,SDA,INT
VEML7700 (lux)|Light & Colour|VIN,3V3,GND,SCL,SDA,INT
TEMT6000 (analog light)|Light & Colour|VCC,GND,SIG
LDR module (LM393)|Light & Colour|VCC,GND,DO,AO
TCS34725 (RGB colour)|Light & Colour|VIN,3V3,GND,SDA,SCL,INT,LED
APDS-9960 (gesture / colour)|Light & Colour|VCC,GND,SCL,SDA,INT,VL
GUVA-S12SD (UV)|Light & Colour|VCC,GND,SIG
ML8511 (UV)|Light & Colour|3V3,OUT,GND,EN
Flame sensor module|Light & Colour|VCC,GND,DO,AO
# ---- Motion & Orientation
MPU6050 / GY-521 (6-axis)|Motion & Orientation|VCC,GND,SCL,SDA,XDA,XCL,AD0,INT
MPU9250 (9-axis)|Motion & Orientation|VCC,GND,SCL,SDA,EDA,ECL,AD0,INT,NCS,FSYNC
ICM-20948 (9-axis)|Motion & Orientation|VIN,3V3,GND,SCL,SDA,ADO,INT,CS
LSM6DS3 (6-axis)|Motion & Orientation|VIN,3V3,GND,SCL,SDA,SDO,INT1,INT2,CS
ADXL345 (accelerometer)|Motion & Orientation|GND,VCC,CS,INT1,INT2,SDO,SDA,SCL
ADXL335 (analog accel.)|Motion & Orientation|VCC,XOUT,YOUT,ZOUT,GND,ST
LIS3DH (accelerometer)|Motion & Orientation|VIN,3V3,GND,SCL,SDA,SDO,CS,INT
BNO055 (absolute orientation)|Motion & Orientation|VIN,3V3,GND,SDA,SCL,RST,PS1,PS0,INT,ADR
BNO085 (rotation vector)|Motion & Orientation|VIN,3V3,GND,SCL,SDA,RST,INT,PS0,PS1
HMC5883L / QMC5883L (compass)|Motion & Orientation|VCC,GND,SCL,SDA,DRDY
AS5600 (magnetic encoder)|Motion & Orientation|VCC,GND,SCL,SDA,DIR,OUT,PGO
PIR HC-SR501|Motion & Orientation|VCC,OUT,GND
PIR AM312 (mini)|Motion & Orientation|VCC,OUT,GND
RCWL-0516 (microwave radar)|Motion & Orientation|3V3,GND,OUT,VIN,CDS
HLK-LD2410 (mmWave presence)|Motion & Orientation|5V,GND,TX,RX,OUT
Tilt switch module (SW-520D)|Motion & Orientation|S,VCC,GND
Vibration sensor (SW-420)|Motion & Orientation|VCC,GND,DO
Hall sensor module (A3144 / KY-003)|Motion & Orientation|S,VCC,GND
Reed switch module|Motion & Orientation|VCC,GND,DO,AO
# ---- Distance & Proximity
HC-SR04 (ultrasonic)|Distance & Proximity|VCC,TRIG,ECHO,GND
JSN-SR04T (waterproof ultrasonic)|Distance & Proximity|VCC,TRIG,ECHO,GND
RCWL-1601 (ultrasonic, 3.3 V)|Distance & Proximity|VCC,TRIG,ECHO,GND
VL53L0X (ToF 2 m)|Distance & Proximity|VIN,GND,SCL,SDA,GPIO1,XSHUT
VL53L1X (ToF 4 m)|Distance & Proximity|VIN,GND,SCL,SDA,GPIO1,XSHUT
VL6180X (ToF 10 cm)|Distance & Proximity|VIN,GND,SCL,SDA,GPIO0,GPIO1
Sharp GP2Y0A21 (IR analog)|Distance & Proximity|VCC,GND,VO
Sharp GP2Y0E02B (IR distance, I2C)|Distance & Proximity|VDD,GND,SDA,SCL|Terminals 1-4 per Sharp's application note. 2.7-3.6 V supply, I2C address 0x40, range 4-50 cm. The bare sensor has a 1.5 mm pitch JST ZHR-4 socket: this footprint is for a 2.54 mm breakout or pigtail.
TF-Luna (LiDAR)|Distance & Proximity|5V,RXD,TXD,GND
IR obstacle avoidance module|Distance & Proximity|VCC,GND,OUT
TCRT5000 (reflective IR)|Distance & Proximity|VCC,GND,DO,AO
QTR-1A (line sensor)|Distance & Proximity|VCC,GND,OUT
Laser diode module (KY-008)|Distance & Proximity|S,VCC,GND
# ---- Position & GPS
u-blox NEO-6M GPS|Position & GPS|VCC,RX,TX,GND,PPS
u-blox NEO-M8N GPS|Position & GPS|VCC,RX,TX,GND,PPS
BN-220 GPS|Position & GPS|VCC,TX,RX,GND
Rotary encoder KY-040|Position & GPS|CLK,DT,SW,+,GND
# ---- Sound & Audio
Sound sensor (LM393 / KY-038)|Sound & Audio|AO,GND,VCC,DO
MAX9814 (mic + AGC)|Sound & Audio|GND,VDD,GAIN,OUT,AR
MAX4466 (mic amp)|Sound & Audio|GND,VCC,OUT
INMP441 (I2S mic)|Sound & Audio|SCK,WS,SD,L/R,VDD,GND
MAX98357A (I2S amp)|Sound & Audio|VIN,GND,SD,GAIN,DIN,BCLK,LRC
PAM8403 (2x3 W amp)|Sound & Audio|L,GND,R,VCC
DFPlayer Mini (MP3)|Sound & Audio|VCC,RX,TX,DAC_R,DAC_L,SPK1,GND,SPK2 ; IO1,GND,IO2,ADKEY1,ADKEY2,USB+,USB-,BUSY @6
Piezo buzzer module (KY-006)|Sound & Audio|S,VCC,GND
# ---- Biometric & Health
MAX30102 (pulse ox / HR)|Biometric & Health|VIN,SCL,SDA,INT,RD,IRD,GND
MAX30100 (pulse ox / HR)|Biometric & Health|VIN,SCL,SDA,INT,RD,IRD,GND
AD8232 (ECG)|Biometric & Health|GND,3.3V,OUTPUT,LO-,LO+,SDN
Pulse sensor (analog)|Biometric & Health|S,VCC,GND
GSR sensor (skin response)|Biometric & Health|SIG,VCC,GND
R307 fingerprint sensor|Biometric & Health|VCC,TX,RX,GND,WAKE,3V3T
# ---- Current, Voltage & Power
INA219 (current / power)|Current, Voltage & Power|VCC,GND,SCL,SDA,VIN+,VIN-
INA226 (current / power)|Current, Voltage & Power|VCC,GND,SCL,SDA,ALERT,VIN+,VIN-
ACS712 (current, Hall)|Current, Voltage & Power|VCC,OUT,GND
ZMPT101B (AC voltage)|Current, Voltage & Power|VCC,OUT,GND
Voltage sensor module (25 V)|Current, Voltage & Power|S,+,-
HX711 (load cell amp)|Current, Voltage & Power|E+,E-,A-,A+,B-,B+ ; GND,DT,SCK,VCC @5|Sensor side (left), MCU side (right).
FSR 402 (force sensor)|Current, Voltage & Power|1,2
Flex sensor|Current, Voltage & Power|1,2
# ---- Soil, Water & Weather
Soil moisture (capacitive)|Soil, Water & Weather|VCC,GND,AOUT
Soil moisture (resistive, LM393)|Soil, Water & Weather|VCC,GND,AO,DO
Rain sensor module|Soil, Water & Weather|VCC,GND,DO,AO
Water level sensor|Soil, Water & Weather|+,-,S
Water flow sensor (YF-S201)|Soil, Water & Weather|VCC,GND,SIG
TDS sensor|Soil, Water & Weather|V+,GND,A
Turbidity sensor|Soil, Water & Weather|VCC,GND,SIG
Anemometer (analog)|Soil, Water & Weather|V+,GND,OUT
# ---- Communication
nRF24L01+ (2.4 GHz)|Communication|2x:GND,VCC,CE,CSN,SCK,MOSI,MISO,IRQ
LoRa SX127x breakout (Ra-01/02)|Communication|VCC,GND,MISO,MOSI,SCK,NSS,RST,DIO0,DIO1,DIO2
HC-05 (Bluetooth)|Communication|EN,VCC,GND,TXD,RXD,STATE
HC-06 (Bluetooth)|Communication|VCC,GND,TXD,RXD
HM-10 (BLE)|Communication|STATE,RXD,TXD,GND,VCC,EN
HC-12 (433 MHz serial)|Communication|VCC,GND,RXD,TXD,SET
RC522 (RFID 13.56 MHz)|Communication|SDA,SCK,MOSI,MISO,IRQ,GND,RST,3V3
PN532 (NFC, I2C)|Communication|VCC,GND,SDA,SCL
PN532 (NFC, SPI)|Communication|VCC,GND,SCK,MISO,MOSI,SS
IR receiver (VS1838B / TSOP)|Communication|OUT,GND,VCC
IR transmitter module (KY-005)|Communication|S,VCC,GND
433 MHz receiver|Communication|VCC,DATA,DATA2,GND
433 MHz transmitter|Communication|DATA,VCC,GND
CC1101 (sub-GHz)|Communication|VCC,GND,MOSI,SCK,MISO,GDO2,GDO0,CSN
MCP2515 (CAN)|Communication|VCC,GND,CS,SO,SI,SCK,INT
SN65HVD230 (CAN transceiver)|Communication|3V3,GND,CTX,CRX,RS,CANH,CANL
MAX485 (RS-485)|Communication|RO,RE,DE,DI,GND,VCC,A,B
W5500 (Ethernet)|Communication|MO,MI,SCK,CS,RST,INT,3V3,GND
ENC28J60 (Ethernet)|Communication|VCC,GND,SCK,SO,SI,CS,INT,RST
SIM800L (GSM)|Communication|VCC,RST,RXD,TXD,GND
CP2102 (USB-UART)|Communication|5V,3V3,GND,TXD,RXD,DTR
CH340 (USB-UART)|Communication|GND,VCC,TXD,RXD,3V3,DTR
FTDI FT232RL (USB-UART)|Communication|GND,CTS,VCC,TXD,RXD,DTR
# ---- Displays & LEDs
SSD1306 OLED 0.96in (I2C)|Displays & LEDs|GND,VCC,SCL,SDA
Adafruit #938 1.3in OLED 128x64 (I2C, 0x3D)|Displays & LEDs|GND,VIN,3Vo,DATA/SDA,CLK/SCL,D/C,RST,CS|Adafruit 938 (STEMMA QT version, SSD1306). Defaults to I2C at 0x3C; bridge the ADDR jumper on the back for 0x3D. VIN takes 3-5 V, 3Vo is a 3.3 V output, RST is optional. Header order is the usual Adafruit OLED order - confirm against the silkscreen.
SSD1306 OLED 0.96in (SPI, 7-pin)|Displays & LEDs|GND,VCC,D0,D1,RES,DC,CS
SH1106 OLED 1.3in (I2C)|Displays & LEDs|GND,VCC,SCL,SDA
LCD 1602 / 2004 (I2C backpack)|Displays & LEDs|GND,VCC,SDA,SCL
HD44780 LCD (16-pin parallel)|Displays & LEDs|VSS,VDD,V0,RS,RW,E,D0,D1,D2,D3,D4,D5,D6,D7,A,K
TM1637 (4-digit 7-seg)|Displays & LEDs|CLK,DIO,VCC,GND
TM1638 (8-digit + keys)|Displays & LEDs|VCC,GND,STB,CLK,DIO
MAX7219 (8x8 LED matrix)|Displays & LEDs|VCC,GND,DIN,CS,CLK
ST7735 TFT 1.8in|Displays & LEDs|VCC,GND,CS,RESET,A0/DC,SDA,SCK,LED
ST7789 TFT 1.3 / 2.0in|Displays & LEDs|GND,VCC,SCL,SDA,RES,DC,CS,BLK
ILI9341 TFT 2.8in (+touch)|Displays & LEDs|VCC,GND,CS,RESET,DC,SDI,SCK,LED,SDO,T_CLK,T_CS,T_DIN,T_DO,T_IRQ
Nokia 5110 (PCD8544)|Displays & LEDs|RST,CE,DC,DIN,CLK,VCC,BL,GND
E-paper 2.9in (SPI)|Displays & LEDs|VCC,GND,DIN,CLK,CS,DC,RST,BUSY
WS2812B / NeoPixel strip connector|Displays & LEDs|5V,DIN,GND
APA102 / DotStar strip connector|Displays & LEDs|5V,DI,CI,GND
# ---- Input & HMI
Joystick module (KY-023)|Input & HMI|GND,+5V,VRx,VRy,SW
Keypad 4x4 membrane|Input & HMI|R1,R2,R3,R4,C1,C2,C3,C4
Keypad 4x3 membrane|Input & HMI|R1,R2,R3,R4,C1,C2,C3
TTP223 (capacitive touch)|Input & HMI|VCC,I/O,GND
MPR121 (12-ch capacitive touch)|Input & HMI|VIN,3Vo,GND,SCL,SDA,IRQ,ADDR,0,1,2,3,4,5,6,7,8,9,10,11
Slide potentiometer|Input & HMI|1,W,3
Microswitch (lever)|Input & HMI|COM,NO,NC
# ---- Motors, Relays & Drivers
Servo SG90 / MG90S|Motors, Relays & Drivers|GND,VCC,SIG|Brown = GND, red = 5 V, orange = signal.
Relay module 1-channel|Motors, Relays & Drivers|VCC,GND,IN
Relay module 2-channel|Motors, Relays & Drivers|VCC,IN1,IN2,GND
Relay module 4-channel|Motors, Relays & Drivers|VCC,IN1,IN2,IN3,IN4,GND
Relay module 8-channel|Motors, Relays & Drivers|VCC,IN1,IN2,IN3,IN4,IN5,IN6,IN7,IN8,GND
L298N (control header)|Motors, Relays & Drivers|ENA,IN1,IN2,IN3,IN4,ENB
TB6612FNG|Motors, Relays & Drivers|VM,VCC,GND,AO1,AO2,BO2,BO1,GND2 ; PWMA,AIN2,AIN1,STBY,BIN1,BIN2,PWMB,GND3 @6
A4988 (stepper driver)|Motors, Relays & Drivers|ENABLE,MS1,MS2,MS3,RESET,SLEEP,STEP,DIR ; VMOT,GND,2B,2A,1A,1B,VDD,GND2 @6
DRV8825 (stepper driver)|Motors, Relays & Drivers|EN,M0,M1,M2,RST,SLP,STEP,DIR ; VMOT,GND,B2,B1,A1,A2,FLT,GND2 @6
TMC2209 (stepper driver)|Motors, Relays & Drivers|EN,MS1,MS2,PDN,UART,CLK,STEP,DIR ; VM,GND,2B,2A,1A,1B,VIO,GND2 @6
ULN2003 board (28BYJ-48)|Motors, Relays & Drivers|IN1,IN2,IN3,IN4,-,+
28BYJ-48 stepper (5-pin plug)|Motors, Relays & Drivers|BLUE,PINK,YELLOW,ORANGE,RED
PCA9685 (16-ch PWM)|Motors, Relays & Drivers|GND,OE,SCL,SDA,VCC,V+
MOSFET switch module (IRF520)|Motors, Relays & Drivers|SIG,VCC,GND
Fan 3-pin|Motors, Relays & Drivers|GND,+12V,TACH
Fan 4-pin PWM|Motors, Relays & Drivers|GND,+12V,TACH,PWM
# ---- Time, ADC & I/O
DS3231 (RTC)|Time, ADC & I/O|32K,SQW,SCL,SDA,VCC,GND
DS1307 (RTC module)|Time, ADC & I/O|SQ,DS,SCL,SDA,VCC,GND,BAT
ADS1115 (16-bit ADC)|Time, ADC & I/O|VDD,GND,SCL,SDA,ADDR,ALRT,A0,A1,A2,A3
ADS1015 (12-bit ADC)|Time, ADC & I/O|VDD,GND,SCL,SDA,ADDR,ALRT,A0,A1,A2,A3
MCP4725 (12-bit DAC)|Time, ADC & I/O|VCC,SCL,SDA,GND,OUT,A0
PCF8574 module (8-bit I/O)|Time, ADC & I/O|VCC,GND,SDA,SCL,INT ; P0,P1,P2,P3,P4,P5,P6,P7 @3
MCP23017 module (16-bit I/O)|Time, ADC & I/O|GPA0,GPA1,GPA2,GPA3,GPA4,GPA5,GPA6,GPA7,INTA,INTB ; GPB0,GPB1,GPB2,GPB3,GPB4,GPB5,GPB6,GPB7,VCC,GND @3
TCA9548A (I2C multiplexer)|Time, ADC & I/O|VIN,GND,SDA,SCL,RST,A0,A1,A2
CD74HC4067 (16-ch analog mux)|Time, ADC & I/O|SIG,S0,S1,S2,S3,EN,VCC,GND
SD card module (SPI)|Time, ADC & I/O|GND,3V3,5V,CS,MOSI,SCK,MISO
microSD card module (SPI)|Time, ADC & I/O|CS,SCK,MOSI,MISO,VCC,GND
# ---- Power & Interface
AMS1117-3.3 module|Power & Interface|VIN,GND,VOUT
LM2596 buck module|Power & Interface|IN+,IN- ; OUT+,OUT- @4
MT3608 boost module|Power & Interface|IN+,IN- ; OUT+,OUT- @4
TP4056 charger (USB-C / micro)|Power & Interface|IN+,IN-,OUT+,OUT-,B+,B-
Adafruit #6106 bq25185 charger + 5V boost|Power & Interface|VIN,VU,GND,BAT,5V,EN,D+,D-|Edge/bottom pads: VIN = 5-18 V DC or solar input, VU = USB 5 V, BAT = battery monitor pad, 5V = boost output (1 A max), EN low disables the 5V output, D+/D- = USB data. Pad order here is approximate: check the board silkscreen and rename pins to match.
Battery holder 18650 (leads)|Power & Interface|+,-
Micro-USB breakout|Power & Interface|VBUS,D-,D+,ID,GND
USB-C breakout|Power & Interface|VBUS,CC1,D-,D+,CC2,GND
DC barrel jack (3 leads)|Power & Interface|TIP,SLEEVE,SW
"""


def _parse_pins(spec: str):
    spec = spec.strip()
    if spec.startswith("2x:"):
        return paired([s.strip() for s in spec[3:].split(",")]), {}
    if ";" in spec:
        sides, _, sp = spec.partition("@")
        left, right = sides.split(";")
        spacing = int(sp.strip()) if sp.strip() else 6
        return dual([s.strip() for s in left.split(",")], [s.strip() for s in right.split(",")], spacing), {}
    return grp([s.strip() for s in spec.split(",")]), {}


def _sensors():
    out, seen = [], set()
    palette = {
        "Temperature & Humidity": "#2f6f9f", "Pressure & Air Quality": "#3b7d6b", "Light & Colour": "#a88a2d",
        "Motion & Orientation": "#6a4fa3", "Distance & Proximity": "#2b7a8c", "Position & GPS": "#4b6b3c",
        "Sound & Audio": "#8c4b6a", "Biometric & Health": "#a23d4a", "Current, Voltage & Power": "#b0662c",
        "Soil, Water & Weather": "#5a7d2f", "Communication": "#33569b", "Displays & LEDs": "#2f3d57",
        "Input & HMI": "#5e5e6e", "Motors, Relays & Drivers": "#8a4a22", "Time, ADC & I/O": "#2b6b4f",
        "Power & Interface": "#7a3030",
    }
    for raw in _SENSORS.splitlines():
        raw = raw.strip()
        if not raw or raw.startswith("#"):
            continue
        parts = [p.strip() for p in raw.split("|")]
        name, cat, spec = parts[0], parts[1], parts[2]
        desc = parts[3] if len(parts) > 3 else "Typical breakout pinout - check your module's silkscreen and rename pins if it differs."
        pins, _ = _parse_pins(spec)
        pid = "sn-" + slug(name)
        while pid in seen:
            pid += "-x"
        seen.add(pid)
        out.append({"id": pid, "name": name, "cat": "Sensors & modules", "sub": cat, "kind": "module",
                    "prefix": "M", "pins": pins, "color": palette.get(cat, "#445"), "pinLabels": True, "desc": desc})
    return out


# --------------------------------------------------------------------------

_CACHE = None


def build_library():
    """Return the complete library as a JSON-serialisable dict."""
    global _CACHE
    if _CACHE is None:
        parts = _discrete() + _boards() + _sensors()
        ids = [p["id"] for p in parts]
        assert len(ids) == len(set(ids)), "duplicate part ids: " + str({i for i in ids if ids.count(i) > 1})
        _CACHE = {
            "version": 1,
            "parts": parts,
            "cats": ["Components", "Boards", "Sensors & modules"],
            "sensor_categories": SENSOR_CATEGORIES,
        }
    return _CACHE
