## forecastPass (port of src/sim/forecast.ts): the player's own first pass with no enemy
## interference (deck ordering screen).
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Deck = preload("res://rules/sim/deck.gd")
const SimEngine = preload("res://rules/sim/engine.gd")

const FORECAST_HEALTH := 1000000000


static func _health_errors(extras: Dictionary) -> Array:
	var has_h := extras.has("health")
	var has_m := extras.has("maxHealth")
	if not has_h and not has_m:
		return []
	if not has_h or not has_m:
		return ["extras: health and maxHealth go together"]
	var health = extras["health"]
	var max_health = extras["maxHealth"]
	var errors := []
	if not JS.is_safe_int(max_health) or max_health <= 0:
		errors.append("extras.maxHealth: must be a positive integer")
	if not JS.is_safe_int(health) or health <= 0 or not JS.is_num(max_health) or health > max_health:
		errors.append("extras.health: must be an integer in 1..maxHealth")
	return errors


static func _amount_of(ev: Dictionary) -> int:
	return ev.get("amount", 0)


## Forecast the first pass of a deck on its own. extras: {bonus?, reloadMs?, health?, maxHealth?}.
## Errors: an Error for an invalid deck, a ContentError for invalid extras.
static func forecast_pass(deck: Array, extras: Dictionary, content: Dictionary):
	var v := Deck.validate_deck(deck, null, content, false)
	if not v["ok"]:
		return Err.error("Invalid deck:\n  " + "\n  ".join(PackedStringArray(v["errors"])))
	var extra_errors := Deck.extras_errors(extras, "extras", content) + _health_errors(extras)
	if extra_errors.size() > 0:
		return Err.content_error(extra_errors)
	var cards: Array = v["value"]
	var reload_ms := Deck.reload_ms_of(extras, content)
	var reload_start_ms := 0
	for c in cards:
		reload_start_ms += c["durationMs"]
	var pass_length_ms := reload_start_ms + reload_ms
	var out := SimEngine.run_engine(
		{"cards": cards, "reloadMs": reload_ms, "health": extras.get("health", FORECAST_HEALTH), "maxHealth": extras.get("maxHealth", FORECAST_HEALTH), "bonus": extras.get("bonus")},
		{"cards": [], "reloadMs": content["rules"]["reloadMs"], "health": FORECAST_HEALTH, "maxHealth": FORECAST_HEALTH},
		content,
		{"stopMs": pass_length_ms - 1, "safetyStop": false, "trace": true, "deaths": false},
	)
	var events: Array = out["events"]
	var trace: Array = out.get("trace", [])
	# Each play's effects, from the engine's record of its ops (side a only), grouped by play.
	var effects_by_play := {}
	for tr in trace:
		if tr["side"] != "a":
			continue
		var evs := []
		for i in tr["events"]:
			evs.append(events[i])
		var eff := {"op": tr["op"], "source": tr["source"]}
		var op: String = tr["op"]
		if op == "damage":
			eff["amount"] = _amount_of(evs[0]) if evs.size() > 0 else 0
			eff["hits"] = evs.size()
		elif op == "damageBonus" or op == "heal":
			eff["amount"] = tr["value"]
		else:
			var sum := 0
			for ev in evs:
				sum += _amount_of(ev)
			eff["amount"] = sum
		effects_by_play.get_or_add(tr["playIndex"], []).append(eff)

	var regen: int = content["rules"]["energyRegenPerMs"]
	var energy_cap: int = content["rules"]["statCap"] * content["rules"]["energyUnitsPerEnergy"]
	var curve := [{"t": 0, "energy": out["initial"]["a"]["energy"]}]
	var fc_cards := []
	var has_health := extras.has("health")
	for p in out["plays"]["a"]:
		var after := _energy_after_at(events, p["startMs"], p["energyBefore"] - p["energySpent"])
		if p["startMs"] != 0 or curve[0]["energy"] != p["energyBefore"]:
			_regen_to(curve, p["startMs"], p["energyBefore"], regen, energy_cap)
		curve.append({"t": p["startMs"], "energy": after})
		var card := {
			"slot": p["slot"],
			"cardId": p["cardId"],
			"startMs": p["startMs"],
			"endMs": p["endMs"],
			"energyAvailable": p["energyBefore"],
			"energyAfter": after,
			"fizzles": p["fizzled"],
			"conditionMet": p["conditionMet"],
			"echo": p["echo"],
			"effects": effects_by_play.get(p["index"], []),
		}
		if p.has("instance"):
			card["instance"] = p["instance"]
		if has_health:
			card["healthBefore"] = _health_before_at(events, out["initial"]["a"]["health"], p["startMs"])
		fc_cards.append(card)
	var last: Dictionary = curve[curve.size() - 1]
	_regen_to(curve, reload_start_ms, SimEngine.capped(last["energy"], (reload_start_ms - last["t"]) * regen, energy_cap), regen, energy_cap)
	var energy_at_next_pass := SimEngine.capped(last["energy"], (pass_length_ms - last["t"]) * regen, energy_cap)
	_regen_to(curve, pass_length_ms, energy_at_next_pass, regen, energy_cap)
	var fizzles := 0
	for c in fc_cards:
		if c["fizzles"]:
			fizzles += 1
	return {
		"passLengthMs": pass_length_ms,
		"reloadStartMs": reload_start_ms,
		"cards": fc_cards,
		"energyCurve": curve,
		"energyAtNextPass": energy_at_next_pass,
		"fizzleCount": fizzles,
	}


## Energy of side a right after everything at a given millisecond.
static func _energy_after_at(events: Array, t: int, fallback: int) -> int:
	var e := fallback
	for ev in events:
		if ev["t"] > t:
			break
		if ev["t"] == t and ev["side"] == "a":
			e = ev["after"]["energy"]
	return e


## Health of side a after everything before a given millisecond.
static func _health_before_at(events: Array, initial: int, t: int) -> int:
	var hp := initial
	for ev in events:
		if ev["t"] >= t:
			break
		if ev["side"] == "a":
			hp = ev["after"]["health"]
	return hp


## Regeneration up to point t; if it reaches the cap on the way, add the corner where it levels off.
static func _regen_to(curve: Array, t: int, energy: int, regen: int, energy_cap: int) -> void:
	var last: Dictionary = curve[curve.size() - 1]
	if regen > 0 and last["energy"] < energy_cap and last["energy"] + (t - last["t"]) * regen > energy_cap:
		var t_cap: int = last["t"] + JS.fdiv(energy_cap - last["energy"] + regen - 1, regen)
		if t_cap < t:
			curve.append({"t": t_cap, "energy": energy_cap})
	curve.append({"t": t, "energy": energy})
