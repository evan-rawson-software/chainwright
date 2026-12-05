## Public battle API (port of src/sim/battle.ts): simulate_battle and state_at.
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Deck = preload("res://rules/sim/deck.gd")
const SimEngine = preload("res://rules/sim/engine.gd")


static func _check_combatant(c: Dictionary, label: String, content: Dictionary):
	var errors := []
	var deck := Deck.validate_deck(c.get("deck"), null, content, false)
	if not deck["ok"]:
		for e in deck["errors"]:
			errors.append(label + "." + e)
	var mh = c.get("maxHealth")
	if not JS.is_int(mh) or mh <= 0:
		errors.append(label + ".maxHealth: must be a positive integer")
	var h = c.get("health")
	if not JS.is_int(h) or h <= 0 or not JS.is_num(mh) or h > mh:
		errors.append(label + ".health: must be an integer in 1..maxHealth")
	errors.append_array(Deck.extras_errors(c, label, content))
	if errors.size() > 0 or not deck["ok"]:
		return Err.error("Invalid battle input:\n  " + "\n  ".join(PackedStringArray(errors)))
	return deck["value"]


static func _copy_combatant(c: Dictionary, content: Dictionary) -> Dictionary:
	var deck := []
	for e in c["deck"]:
		deck.append(Deck.normalize_instance(e, content))
	var out := {"deck": deck, "health": c["health"], "maxHealth": c["maxHealth"]}
	if c.has("bonus"):
		out["bonus"] = c["bonus"].duplicate()
	if c.has("reloadMs"):
		out["reloadMs"] = c["reloadMs"]
	return out


## The Combatant for an enemy at full health, with its starting bonus if it has one.
static func enemy_combatant(enemy: Dictionary) -> Dictionary:
	var deck := []
	for e in enemy["deck"]:
		deck.append(e if e is String else e.duplicate())
	var out := {"deck": deck, "health": enemy["health"], "maxHealth": enemy["health"]}
	if enemy.has("bonus"):
		out["bonus"] = enemy["bonus"].duplicate()
	return out


## Run one battle to completion. input: {a, b, seed}. Error (a plain Error) on invalid input.
static func simulate_battle(input: Dictionary, content: Dictionary):
	var a_cards = _check_combatant(input["a"], "a", content)
	if Err.failed():
		return null
	var b_cards = _check_combatant(input["b"], "b", content)
	if Err.failed():
		return null
	var seed = input.get("seed")
	if not JS.is_int(seed) or seed < 0 or seed > 0xffffffff:
		return Err.error("Invalid battle input: seed must be an unsigned 32-bit integer")
	var a: Dictionary = input["a"]
	var b: Dictionary = input["b"]
	var a_reload := Deck.reload_ms_of(a, content)
	var b_reload := Deck.reload_ms_of(b, content)
	var out := SimEngine.run_engine(
		{"cards": a_cards, "reloadMs": a_reload, "health": a["health"], "maxHealth": a["maxHealth"], "bonus": a.get("bonus")},
		{"cards": b_cards, "reloadMs": b_reload, "health": b["health"], "maxHealth": b["maxHealth"], "bonus": b.get("bonus")},
		content,
		{"stopMs": content["rules"]["safetyStopMs"], "safetyStop": true},
	)
	return {
		"winner": out["winner"],
		"endReason": "knockout" if out["endReason"] == "knockout" else "safetyStop",
		"endMs": out["endMs"],
		"seed": seed,
		"input": {"a": _copy_combatant(a, content), "b": _copy_combatant(b, content)},
		"initial": out["initial"],
		"events": out["events"],
		"schedule": {
			"a": {"plays": out["plays"]["a"], "reloads": out["reloads"]["a"], "passLengthMs": _pass_len(a_cards, a_reload)},
			"b": {"plays": out["plays"]["b"], "reloads": out["reloads"]["b"], "passLengthMs": _pass_len(b_cards, b_reload)},
		},
	}


static func _pass_len(cards: Array, reload_ms: int) -> int:
	var sum := reload_ms
	for c in cards:
		sum += c["durationMs"]
	return sum


# ---------------------------------------------------------------------------
# state_at
# ---------------------------------------------------------------------------

## Number of items with key(item) <= t in a list sorted by key.
static func _count_up_to(list: Array, t: int, key: String) -> int:
	var lo := 0
	var hi := list.size()
	while lo < hi:
		var mid := (lo + hi) >> 1
		if list[mid][key] <= t:
			lo = mid + 1
		else:
			hi = mid
	return lo


static func _position_at(schedule: Dictionary, t: int) -> Dictionary:
	var plays: Array = schedule["plays"]
	var n := _count_up_to(plays, t, "startMs")
	var p: Dictionary = plays[maxi(0, n - 1)]
	var first := p
	for q in plays:
		if q["pass"] == p["pass"] and q["slot"] == 0:
			first = q
			break
	var pass_start_ms: int = first["startMs"]
	var reload = null
	for r in schedule["reloads"]:
		if r["pass"] == p["pass"]:
			reload = r
			break
	if t >= p["endMs"] and reload != null and t >= reload["startMs"]:
		return {
			"pass": p["pass"],
			"passStartMs": pass_start_ms,
			"passElapsedMs": t - pass_start_ms,
			"phase": "reload",
			"slot": p["slot"],
			"playIndex": p["index"],
			"phaseElapsedMs": t - reload["startMs"],
			"phaseLengthMs": reload["endMs"] - reload["startMs"],
		}
	return {
		"pass": p["pass"],
		"passStartMs": pass_start_ms,
		"passElapsedMs": t - pass_start_ms,
		"phase": "card",
		"slot": p["slot"],
		"playIndex": p["index"],
		"phaseElapsedMs": t - p["startMs"],
		"phaseLengthMs": p["endMs"] - p["startMs"],
	}


## The full display state of both sides at time_ms (clamped to [0, endMs]).
static func state_at(result: Dictionary, time_ms: int, content: Dictionary) -> Dictionary:
	var t: int = maxi(0, mini(time_ms, result["endMs"]))
	var events: Array = result["events"]
	var event_count := _count_up_to(events, t, "t")
	var latest := {"a": {"snap": result["initial"]["a"], "at": 0}, "b": {"snap": result["initial"]["b"], "at": 0}}
	var defeated := {"a": false, "b": false}
	var found := {"a": false, "b": false}
	var i := event_count - 1
	while i >= 0 and not (found["a"] and found["b"]):
		var e: Dictionary = events[i]
		if not found[e["side"]]:
			found[e["side"]] = true
			latest[e["side"]] = {"snap": e["after"], "at": e["t"]}
		i -= 1
	i = event_count - 1
	while i >= 0 and events[i]["t"] == result["endMs"]:
		var e: Dictionary = events[i]
		if e["kind"] == "defeated":
			defeated[e["side"]] = true
		i -= 1
	var regen: int = content["rules"]["energyRegenPerMs"]
	var energy_cap: int = content["rules"]["statCap"] * content["rules"]["energyUnitsPerEnergy"]
	var views := {}
	for id in ["a", "b"]:
		var snap: Dictionary = latest[id]["snap"]
		var at: int = latest[id]["at"]
		var schedule: Dictionary = result["schedule"][id]
		var v: Dictionary = snap.duplicate()
		v["energy"] = SimEngine.capped(snap["energy"], (t - at) * regen, energy_cap)
		v["maxHealth"] = result["input"][id]["maxHealth"]
		v["defeated"] = defeated[id]
		v["position"] = _position_at(schedule, t)
		v["playsTriggered"] = _count_up_to(schedule["plays"], t, "startMs")
		views[id] = v
	return {
		"t": t,
		"a": views["a"],
		"b": views["b"],
		"eventCount": event_count,
		"winner": result["winner"] if t >= result["endMs"] else null,
	}
