## Saving and loading a run as versioned plain JSON (port of src/run/save.ts).
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Run = preload("res://rules/run/run.gd")

const RUN_SAVE_FORMAT := "chainwright-run"
const RUN_SAVE_VERSION := 5
const MAX_SAVE_ACTIONS := 2000
const MAX_SAVE_LENGTH := 300000
const SAVE_KEYS := ["format", "version", "seed", "characterId", "rivals", "actions", "check"]

## The fields each action type has besides `type`: "int", "string" or "deck".
const ACTION_FIELDS := {
	"draftPick": {"index": "int"},
	"chooseNode": {"nodeId": "string"},
	"startFight": {},
	"finishFight": {},
	"takeReward": {"index": "int"},
	"skipReward": {},
	"restHeal": {},
	"restUpgrade": {"index": "int"},
	"buyCard": {"index": "int"},
	"buyRemoval": {"index": "int"},
	"buyUpgrade": {"index": "int"},
	"leaveShop": {},
	"chooseEventOption": {"index": "int"},
	"pickEventCard": {"index": "int"},
	"takeEventCard": {"index": "int"},
	"leaveEvent": {},
	"nextFloor": {},
	"reorderDeck": {"deck": "deck"},
}


## FNV-1a of everything in the state but the action log, as 8 hex digits.
static func state_check(s: Dictionary) -> String:
	var text := JS.stringify([
		s["seed"], s["characterId"], s["maxHealth"], s["health"], s["gold"], s["bonus"], s["reloadMs"], s["deck"], s["phase"], s["floor"], s["map"],
		s["bossId"], s["bossIds"], s["draftOffers"], s["path"], s["history"], s["reward"], s["shop"], s["event"], s["seenEvents"],
		s["removalsBought"], s["outcome"], s["rivals"],
	])
	return JS.hex8(JS.fnv1a_utf16(text))


static func serialize_run(state: Dictionary) -> String:
	return JS.stringify({
		"format": RUN_SAVE_FORMAT,
		"version": RUN_SAVE_VERSION,
		"seed": state["seed"],
		"characterId": state["characterId"],
		"rivals": state["rivals"],
		"actions": state["actions"],
		"check": state_check(state),
	})


static func _is_entry_shape(v) -> bool:
	if v is String:
		return true
	if not (v is Dictionary):
		return false
	for k in v:
		if k != "cardId" and k != "upgraded" and k != "durationDeltaMs":
			return false
	if not (v.get("cardId") is String):
		return false
	if v.has("upgraded") and not (v["upgraded"] is bool):
		return false
	if v.has("durationDeltaMs") and not JS.is_int(v["durationDeltaMs"]):
		return false
	return true


static func _field_ok(kind: String, v) -> bool:
	match kind:
		"int":
			return JS.is_int(v)
		"string":
			return v is String
		"deck":
			if not (v is Array):
				return false
			for e in v:
				if not _is_entry_shape(e):
					return false
			return true
	return false


static func _copy_entry(v):
	if v is String:
		return v
	var out := {"cardId": v["cardId"]}
	if v.has("upgraded"):
		out["upgraded"] = v["upgraded"]
	if v.has("durationDeltaMs"):
		out["durationDeltaMs"] = v["durationDeltaMs"]
	return out


## A saved action as a fresh RunAction, or [false, message].
static func _read_action(a, n: int) -> Array:
	if not (a is Dictionary):
		return [false, "Saved action %d is not an object." % n]
	var type = a.get("type")
	if not (type is String) or not ACTION_FIELDS.has(type):
		return [false, "Saved action %d has an unknown type." % n]
	var fields: Dictionary = ACTION_FIELDS[type]
	var out := {"type": type}
	for k in a:
		if k == "type":
			continue
		if not fields.has(k):
			return [false, "Saved action %d (%s) has an unknown field \"%s\"." % [n, type, k]]
	for k in fields:
		var v = a.get(k)
		if not a.has(k) or not _field_ok(fields[k], v):
			return [false, "Saved action %d (%s) has an invalid \"%s\"." % [n, type, k]]
		if v is Array:
			var copy := []
			for e in v:
				copy.append(_copy_entry(e))
			out[k] = copy
		else:
			out[k] = v
	return [true, out]


static func _fail(message: String) -> Dictionary:
	return {"ok": false, "error": message}


## Any error that is not a RunError where the reference catches everything: "corrupt".
static func _corrupt_other() -> Dictionary:
	var e = Err.take()
	return _fail("Saved run is corrupt (%s)." % e["message"])


## Read a saved run: {ok: true, state} or {ok: false, error}. Never leaves an error set.
static func deserialize_run(text, content: Dictionary) -> Dictionary:
	if not (text is String):
		return _fail("Saved run is not text.")
	if JS.utf16_longer_than(text, MAX_SAVE_LENGTH):
		return _fail("Saved run is too large.")
	var parsed := JS.parse_strict(text)
	if not parsed[0]:
		return _fail("Saved run is not valid JSON.")
	var raw = parsed[1]
	if not (raw is Dictionary) or not (raw.get("format") is String) or raw["format"] != RUN_SAVE_FORMAT:
		return _fail("Not a Chainwright run save.")
	var version = raw["version"] if raw.has("version") else JS.UNDEFINED
	if not (JS.is_num(version) and version == RUN_SAVE_VERSION):
		return _fail("Saved run is version %s; this game reads version %d." % [JS.js_str(version), RUN_SAVE_VERSION])
	for k in raw:
		if not SAVE_KEYS.has(k):
			return _fail("Saved run has an unknown field \"%s\"." % k)
	var seed = raw.get("seed")
	if not (JS.is_int(seed) and seed >= 0 and seed <= 0xFFFFFFFF):
		return _fail("Saved run has an invalid seed.")
	var ch = raw.get("characterId")
	if not (ch is String and content["character_by_id"].has(ch)):
		return _fail("Saved run has an unknown character.")
	if not (raw.get("actions") is Array):
		return _fail("Saved run has no action list.")
	if raw["actions"].size() > MAX_SAVE_ACTIONS:
		return _fail("Saved run has too many actions.")
	var state = Run.create_run_with_slots(int(seed), ch, raw["rivals"] if raw.has("rivals") else JS.UNDEFINED, content)
	if Err.failed():
		if Err.current["kind"] == "RunError":
			return _fail("Saved run has invalid rivals (%s)." % Err.take()["message"])
		return _corrupt_other()
	var actions: Array = raw["actions"]
	for i in actions.size():
		var r := _read_action(actions[i], i + 1)
		if not r[0]:
			return _fail(r[1])
		var next = Run.apply_action(state, r[1], content)
		if Err.failed():
			if Err.current["kind"] == "RunError":
				return _fail("Saved action %d is not allowed (%s)." % [i + 1, Err.take()["message"]])
			return _corrupt_other()
		state = next
	var chk = raw.get("check")
	if not (chk is String and chk == state_check(state)):
		return _fail("Saved run does not match this version of the game (its content changed).")
	return {"ok": true, "state": state}
