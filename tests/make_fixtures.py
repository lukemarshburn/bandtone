"""Record what the original Python code builds and decodes, for the JS tests.

    python3 tests/make_fixtures.py /path/to/bandbox-studio

Reads the reference checkout only; it writes nothing there, not even bytecode.
"""
import json
from pathlib import Path
import random
import struct
import sys

sys.dont_write_bytecode = True
REFERENCE = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(REFERENCE))

import current_preset, current_query, effect_controls as fx, guitar_protocol, looper_controls as looper  # noqa: E402
import mixer_controls as mixer, onboard_controls as onboard, preset_controls as presets  # noqa: E402
from exchange_protocol import RX, packet_for, parse_exchange  # noqa: E402

OUT = Path(__file__).with_name("fixtures")
OUT.mkdir(exist_ok=True)
random.seed(20260101)
CHANNEL = 1


def attempt(call):
    """The result, or {'error': True}. Wording may differ between the two ports."""
    try:
        return call()
    except (ValueError, TypeError, struct.error):
        return {"error": True}


def request(call):
    """A builder's descriptor plus the exact packet made from it."""
    result = attempt(call)
    if "error" not in result:
        result = {"request": {**result, "value_hex": result.get("value_hex", "")}}
        result["packet"] = packet_for(result["request"]).hex().upper()
    return result


def write(name, data):
    (OUT / f"{name}.json").write_text(json.dumps(data, separators=(",", ":")) + "\n")
    print(f"{name}: {len(data)}")


def make_slot(model, bypass=0, pick=None):
    parameters = []
    for definition in model["parameters"]:
        ui = pick(definition) if pick else random.randint(definition["ui_min"], definition["ui_max"])
        raw = struct.pack("<f", ui * definition["wire_multiplier"])
        parameters.append({"parameter_id": definition["parameter_id"], "value": struct.unpack("<f", raw)[0],
                           "value_hex": raw.hex().upper()})
    return {"slot_id": model["slot_id"], "algorithm_id": model["algorithm_id"], "config_id": model["config_id"],
            "bypass_raw": bypass, "parameter_count": len(parameters), "parameters": parameters}


def slot_bytes(slot):
    return (bytes([slot["slot_id"], slot["algorithm_id"], slot["config_id"], slot["bypass_raw"], len(slot["parameters"])])
            + b"".join(bytes([p["parameter_id"]]) + bytes.fromhex(p["value_hex"]) for p in slot["parameters"]))


MODELS = fx.CATALOG["models"]

# ---- Effect builders: every model, every parameter, both bypass states ----
effects = []
for model in MODELS:
    for bypass in (0, 1):
        slot = make_slot(model, bypass)
        for definition in model["parameters"]:
            low, high = definition["ui_min"], definition["ui_max"]
            for value in sorted({low, low + 1, (low + high) // 2, high - 1, high, random.randint(low, high), low - 1, high + 1}):
                effects.append({"kind": "parameter", "preset": 52, "slot": slot, "parameter": definition["parameter_id"], "value": value,
                    **request(lambda: fx.set_parameter(CHANNEL, 52, model["slot_id"], model["model_id"],
                                                       definition["parameter_id"], value, bypass == 0, slot))})
        for active in (True, False):
            effects.append({"kind": "bypass", "preset": 254, "slot": slot, "active": active,
                **request(lambda: fx.set_bypass(CHANNEL, 254, model["slot_id"], model["model_id"], active, slot))})
    effects.append({"kind": "parameter", "preset": 52, "slot": make_slot(model), "parameter": 9, "value": 1,
        **request(lambda: fx.set_parameter(CHANNEL, 52, model["slot_id"], model["model_id"], 9, 1, True, make_slot(model)))})
    for target in MODELS:  # includes the same model and models from other blocks, which must fail
        effects.append({"kind": "model", "preset": 1, "slot_id": model["slot_id"], "from": model["model_id"], "to": target["model_id"],
            **request(lambda: fx.set_model(CHANNEL, 1, model["slot_id"], model["model_id"], target["model_id"]))})
write("effects", effects)

# ---- Effect reply matching ----
replies = []
for item in effects:
    if "error" in item or random.random() > 0.2:
        continue
    action, raw = item["request"], bytearray.fromhex(item["request"]["value_hex"])
    candidates = [bytes(raw), bytes(raw[:-1]), bytes(raw) + b"\0", b""]
    for index in range(min(8, len(raw))):
        for value in (0, 1, 2, 4, 5, 255):
            changed = bytearray(raw)
            changed[index] = value
            candidates.append(bytes(changed))
    model = fx.MODELS[action["expected"]["model_id"]]
    for change in range(5):
        for bypass in (0, 1, 2, 255):
            candidates.append(bytes([CHANNEL, action["expected"]["preset_id"], change]) + slot_bytes(make_slot(model, bypass)))
    if len(raw) > 12:
        for tail in (struct.pack("<f", float("nan")), struct.pack("<f", 5000.0), struct.pack("<f", -1.0)):
            candidates.append(bytes(raw[:9]) + tail + bytes(raw[13:]))
        candidates.append(bytes(raw[:7]) + b"\x02" + bytes(raw[8:13]) * 2)
    seen = {c.hex().upper() for c in candidates}
    replies.append({"request": action, "matches": sorted(c for c in seen if fx.match_reply(action, c)),
                    "rejects": sorted(c for c in seen if not fx.match_reply(action, c))})
write("effect_replies", replies)

# ---- Presets ----
NAMES = ["Twin ", "Clean", "é", "日本語", "🎸 Lead", "a" * 48, "x" * 255, "x" * 256, "", "   ", "<b>&\"'", "\ufeffBOM"]
builders = []
for preset in (-1, 0, 1, 27, 50, 51, 52, 85, 254, 255, 256):
    builders.append({"kind": "select", "id": preset, **request(lambda: presets.select(CHANNEL, preset))})
    builders.append({"kind": "save", "id": preset, **request(lambda: presets.save_user_preset(CHANNEL, preset))})
    for name in NAMES:
        for genre in (0, 3, 254, 255):
            builders.append({"kind": "save_as", "id": preset, "name": name, "genre": genre,
                             **request(lambda: presets.save_as(CHANNEL, preset, name, genre))})
        builders.append({"kind": "rename", "id": preset, "name": name, **request(lambda: presets.rename(CHANNEL, preset, name))})
write("preset_builders", builders)

operations = []
for item in builders:
    if "error" in item or item["kind"] == "select" or item.get("genre", 0) == 254:
        continue
    raw = bytearray.fromhex(item["request"]["value_hex"])
    for ids in ([1, 2, 51, 52, 85, 254], [3]):
        for new in (255, 1, 51, 86, raw[2]):
            for source in (raw[2], 255, 7):
                for genre in (raw[4], 9):
                    changed = bytearray(raw)
                    changed[2], changed[3], changed[4] = source, new, genre
                    operations.append((item["request"], bytes(changed), ids))
        for broken in (bytes(raw[:-1]), bytes(raw) + b"a", b"\x03" + bytes(raw[1:]), bytes([1, 1]) + bytes(raw[2:]), bytes(raw[:5]) + b"\x01\xff"):
            operations.append((item["request"], broken, ids))
sampled = random.sample(operations, 4000)
write("operation_replies", [{"request": r, "reply": raw.hex().upper(), "ids": ids,
                             "result": attempt(lambda: presets.parse_operation_response(raw, r, ids))} for r, raw, ids in sampled])


def inventory_bytes(items):
    return b"".join(bytes([i, g, len(n.encode())]) + n.encode() for i, g, n in items)


solo = [(i, i % 6, f"Factory {i}") for i in range(1, 28)] + [(51, 0, "Clean"), (52, 1, "Twin "), (53, 1, "Twin ")] + \
       [(i, 2, f"My preset {i}") for i in range(54, 60)]
inventory = [inventory_bytes(solo), b"", inventory_bytes([(1, 2, "é"), (9, 3, "")]), b"\x01", b"\x01\x02\x05abc", b"\x01\x02\x01\xff",
             inventory_bytes([(5, 0, n) for n in NAMES if len(n.encode()) < 256])]
write("inventory", [{"value": raw.hex().upper(), "result": attempt(lambda: guitar_protocol.parse_inventory(raw))} for raw in inventory])

# ---- Preset details ----
KEEP = ("slot_id", "algorithm_id", "config_id", "bypass_raw", "parameter_count")


def trimmed(info):
    return {**{k: info[k] for k in ("preset_id", "genre", "name", "slot_count")},
            "slots": [{**{k: s[k] for k in KEEP}, "parameters": [{k: p[k] for k in ("parameter_id", "value", "value_hex")}
                                                                    for p in s["parameters"]]} for s in info["slots"]]}


details = []
for model in MODELS:
    others = [random.choice([m for m in MODELS if m["slot_id"] == n]) for n in range(8)]
    others[model["slot_id"]] = model
    name = random.choice([n for n in NAMES if len(n.encode()) < 256]).encode()
    raw = bytes([random.randint(1, 254), random.randint(0, 9), len(name)]) + name + b"\x08" + b"".join(
        slot_bytes(make_slot(m, random.choice((0, 1, 255)))) for m in others)
    details += [raw, raw[:-1], raw + b"\0"]
for _ in range(400):
    raw = bytearray(random.choice(details[::3]))
    raw[random.randrange(len(raw))] = random.randrange(256)
    details.append(bytes(raw))
details += [b"", b"\x01\x00\x00\x00", b"\x01\x00\x01\xff\x00", b"\x01\x00\x00\x01" + bytes([3, 6, 0, 0, 1, 0]) + struct.pack("<f", float("inf"))]
write("details", [{"value": raw.hex().upper(), "result": attempt(lambda: trimmed(current_preset.parse_preset_info(raw)))} for raw in details])

# ---- Practice tools: builders and decoders ----
tools = []
JS_CONTROLS = [n for n in onboard._READ_FEATURES if n not in ("looper_signal_interval", "supported_features")]
for control in JS_CONTROLS:
    tools.append({"kind": "read", "control": control, **request(lambda: onboard.build_read(control))})
VALUES = [True, False, 0, 1, 29, 30, 31, 100, 239, 240, 241, 419.9, 420, 440, 440.1, 440.05, 459.9, 460, 460.1, "nope", "auto"]
for control in onboard.SETTABLE_CONTROLS:
    choices = list(onboard._ENUM_CONTROLS.get(control, {}))
    for value in VALUES + choices:
        tools.append({"kind": "set", "control": control, "value": value, **request(lambda: onboard.build_set(control, value))})
tools.append({"kind": "read", "control": "channel_input", **request(lambda: onboard.build_read("channel_input", channel=CHANNEL))})
for kind in [*onboard.INPUT_TYPES, "other"]:
    tools.append({"kind": "read", "control": "channel_volume", "input": kind,
                  **request(lambda: onboard.build_read("channel_volume", channel=CHANNEL, input_type=kind))})
write("tools", tools)

decoded = []
FIELDS = ("control", "value", "name", "unit", "channel", "plugged", "input_type", "input_type_name")
for feature in [onboard._READ_FEATURES[n] for n in JS_CONTROLS] + [0x3401, 0x3406]:
    samples = [bytes([n]) for n in range(256)] + [b""] + [bytes(random.randrange(256) for _ in range(n)) for n in (2, 2, 3, 4, 4, 5)]
    samples += [struct.pack("<H", n) for n in (0, 4199, 4400, 4401, 4600, 65535)] + [struct.pack("<I", n) for n in (0, 9600, 0xFFFFFFFF)]
    samples += [bytes([1, a, b]) for a in (0, 1, 2) for b in (0, 1, 2, 3, 4, 5, 32, 33, 255)]
    for raw in samples:
        result = attempt(lambda: onboard.decode_response(feature, raw))
        if "error" not in result:
            result = {k: result[k] for k in FIELDS if k in result and not (k == "unit" and result[k] == "not_verified")}
        decoded.append({"feature": feature, "value": raw.hex().upper(), "result": result})
write("tool_replies", decoded)

# ---- Guitar volume ----
volume = []
for level in (-1, 0, 1, 16, 31, 32, 33):
    for plugged in (0, 1, 2):
        for kind in range(6):
            for channel in (1, 3):
                status = bytes([channel, plugged, kind])
                for current in (bytes([1, kind, 8]), bytes([1, kind, 33]), bytes([1, 9, 8]), bytes([3, kind, 8]), b"\x01"):
                    volume.append({"level": level, "input": status.hex().upper(), "current": current.hex().upper(),
                        **request(lambda: mixer.build_set("channel_volume", level, channel=CHANNEL, input_status=status, current_volume=current))})
write("volume", volume)

# ---- Looper guards ----
base = {"looper_recording_state": 0, "looper_recorded_length": 0, "looper_layer_count": 0, "looper_playback": 0,
        "drum_enabled": False, "metronome_enabled": False, "looper_bars": 4, "looper_estimated_duration_ms": 9600,
        "verified": True, "age_seconds": 1, "mode": "drum"}
states = [base]
for key, options in {"looper_recording_state": [1, 2, 3, 4, 6, 7, None], "looper_recorded_length": [1, 65535, None], "looper_layer_count": [1, None],
                     "looper_playback": [1, 2, 3, 4, None], "drum_enabled": [True, None, 1], "metronome_enabled": [True, None],
                     "verified": [False, None], "age_seconds": [0, 30, 30.5, -1, None], "mode": ["metronome", "other", None],
                     "looper_bars": [1, 8, 5, 0, None], "looper_estimated_duration_ms": [0, 3, 60000, 7500, None]}.items():
    states += [{**base, key: option} for option in options]
for mode, drum, metronome in (("drum", True, False), ("metronome", False, True), ("drum", True, True), ("metronome", True, False)):
    for bars in (1, 4, 8, 32):
        for duration in (2400, 9600, 60000):
            states.append({**base, "mode": mode, "drum_enabled": drum, "metronome_enabled": metronome,
                           "looper_bars": bars, "looper_estimated_duration_ms": duration})
loops = []
for state in states:
    loops.append({"kind": "start", "state": state, **request(lambda: looper.build_recording_start(state))})
    loops.append({"kind": "stop", "state": state, **request(lambda: looper.build_recording_stop(state))})
    for bars in (0, 1, 2, 3, 4, 8, 12, 16, 24, 32, 33):
        loops.append({"kind": "bars", "bars": bars, "state": state, **request(lambda: looper.build_bars(bars, state))})
write("looper", loops)

# ---- Whole exchanges: the original's verdict on a list of reply packets ----


def frame(payload, command=3, count=1, index=0, identifier=0xDD00):
    return (struct.pack("<HHBBH", identifier, command, count, index, len(payload)) + payload).hex().upper()


ACK = frame(b"\0\0", 2)
exchanges = []


def exchange(label, req, frames, wanted):
    events = [{"event": "connected"}, {"event": "control_send", "action": req["action"], "hex": packet_for(req).hex(), "setting_write": req["setting_write"]},
              *({"event": "notification", "uuid": RX, "hex": f, "error": None} for f in frames),
              {"event": "complete", "setting_writes": int(req["setting_write"])}]
    parsed = parse_exchange(events, req)
    values = [v["value_hex"] for v in parsed["feature_values"] if v["feature"] == req["response_feature"]]
    exchanges.append({"label": label, "request": req, "frames": frames, "wanted": wanted,
                      "verified": wanted in values and not parsed["errors"] and (parsed["acknowledged"] or req["command"] == 1)})


select = {**presets.select(CHANNEL, 52)}
good = struct.pack("<HHH", 0, 0x3442, 2) + b"\x01\x34"
noise = "00DD0300010008000000010002000000"
for label, frames in {
    "ack then report": [ACK, frame(good)], "report then ack": [frame(good), ACK], "ack only": [ACK], "report only": [frame(good)],
    "nothing": [], "noise only": [noise], "noise between": [noise, ACK, noise, frame(good), noise],
    "wrong value": [ACK, frame(good[:-1] + b"\x35")], "wrong channel": [ACK, frame(good[:-2] + b"\x03\x34")],
    "error ack": [frame(b"\1\0", 2), frame(good)], "short ack": [frame(b"\0", 2), frame(good)], "error status": [ACK, frame(b"\1\0" + good[2:])],
    "cut feature": [ACK, frame(good[:-1])], "forwarded report": [ACK, frame(good, identifier=0xDD01)],
    "reordered parts": [ACK, frame(good[4:], count=2, index=1), frame(good[:4], count=2)],
    "repeated part": [ACK, frame(good[:4], count=2), frame(good[:4], count=2), frame(good[4:], count=2, index=1)],
    "missing part": [ACK, frame(good[:4], count=2)], "mixed counts": [ACK, frame(good[:4], count=3), frame(good[4:], count=2, index=1)],
    "ack in two parts": [frame(b"\0", 2, 2), frame(b"\0", 2, 2, 1), frame(good)], "too many parts": [ACK, frame(b"", count=33)],
}.items():
    exchange(label, select, frames, "0134")
for split in range(1, len(good)):
    exchange(f"split at {split}", select, [frame(good[:split], count=2), ACK, frame(good[split:], count=2, index=1)], "0134")
get = {"action": "read_presets", "command": 1, "feature": 0x3440, "value_hex": "", "setting_write": False, "response_feature": 0x3440}
value = inventory_bytes(solo)
body = struct.pack("<HHH", 0, 0x3440, len(value)) + value
parts = [body[i:i + 240] for i in range(0, len(body), 240)]
exchange("preset list in parts", get, [frame(p, 1, len(parts), i) for i, p in enumerate(parts)], value.hex().upper())
exchange("preset list missing a part", get, [frame(p, 1, len(parts), i) for i, p in enumerate(parts) if i != 1], value.hex().upper())
exchange("preset list out of order", get, [frame(p, 1, len(parts), i) for i, p in reversed(list(enumerate(parts)))], value.hex().upper())
write("exchanges", exchanges)

queries = {"inventory": guitar_protocol.INVENTORY_QUERY, "selection": current_query.selection_query(CHANNEL),
           "detail_52": current_query.DETAIL_QUERY_PREFIX + "34"}
write("queries", queries)
