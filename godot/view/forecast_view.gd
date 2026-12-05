## Port of src/ui/forecastView.ts: the markers and sentences of the deck ordering screen, from the
## rules' forecast_pass output.
extends RefCounted

const JS = preload("res://rules/core/js.gd")
const Deck = preload("res://rules/sim/deck.gd")
const Format = preload("res://view/format.gd")
const ValueReads = preload("res://view/value_reads.gd")

const EFFECT_WORD := {
	"damage": "damage", "damageBonus": "damage", "block": "Block", "poison": "Poison", "energy": "energy",
	"might": "Might", "thorns": "Thorns", "heal": "healing", "loseHealth": "health lost",
	"drainEnergy": "energy drained", "removeBlock": "Block removed",
}


static func _plural(n: int, word: String) -> String:
	return "%d %s%s" % [n, word, "" if n == 1 else "s"]


static func _has_thorns_source(deck: Array, extras: Dictionary) -> bool:
	var bonus = extras.get("bonus")
	if bonus != null and int(bonus.get("thorns", 0)) > 0:
		return true
	for c: Dictionary in deck:
		var ops: Array = c["effect"].duplicate()
		if c.get("conditional") != null:
			ops.append_array(c["conditional"]["effect"])
		for op: Dictionary in ops:
			if op["op"] == "thorns":
				return true
	return false


static func forecast_health_words(extras: Dictionary) -> String:
	if extras.has("health") and extras.has("maxHealth"):
		return "your current health, %d of %d" % [extras["health"], extras["maxHealth"]]
	return "full health"


static func reads_health(deck: Array, content: Dictionary) -> bool:
	for e in deck:
		var c: Dictionary = Deck.resolve_card(e, content)
		var cond = c.get("conditional")
		if (cond != null and cond["condition"]["kind"] == "bloodied") or ValueReads.read_refs_of_card(c).has("missingHealth"):
			return true
	return false


static func _amount_words(op: String, amount: int, hits = 1) -> String:
	var n := Format.energy_amount(amount) if op == "energy" or op == "drainEnergy" else str(amount)
	return "%s %s%s" % [n, EFFECT_WORD.get(op, op), " per hit" if hits != null and hits > 1 else ""]


static func _adds_words(e: Dictionary) -> String:
	return "adds " + _amount_words(e["op"], e["source"]["adds"], e.get("hits", 1))


static func _total_words(e: Dictionary) -> String:
	if e["op"] == "damage" and int(e.get("hits", 1)) > 1:
		return "%d hits of %s" % [e["hits"], _amount_words("damage", e["amount"])]
	return _amount_words(e["op"], e["amount"])


static func _in_all(e: Dictionary) -> String:
	if e["amount"] == e["source"]["adds"] and int(e.get("hits", 1)) == 1:
		return ""
	return ", for %s in all" % _total_words(e)


static func _value(label: String, ok: bool, detail: String, marker: String) -> Dictionary:
	return {"label": label, "ok": ok, "detail": detail, "marker": marker}


static func _value_note(deck: Array, slot: int, refs: Array, extras: Dictionary, effects: Array, echo_of = null) -> Dictionary:
	var pre := ""
	if echo_of != null:
		pre = ("It repeats %s, reading the health you are missing when the repeat plays. " % echo_of) if refs.has("missingHealth") else ("It repeats %s from its own place. " % echo_of)
	var off := func(label: String, why: String, marker = null) -> Dictionary:
		return {"value": _value(label, false, pre + why, label if marker == null else marker), "why": pre + why}
	var on := func(label: String, detail: String, marker = null) -> Dictionary:
		return {"value": _value(label, true, pre + detail, label if marker == null else marker), "why": null}
	var plus := func(e: Dictionary) -> String:
		return "Adds " + _amount_words(e["op"], e["source"]["adds"], e.get("hits", 1))
	var effect_of := func(ref: String):
		for e: Dictionary in effects:
			if e.get("source") != null and e["source"]["ref"] == ref:
				return e
		return null
	var result := func(e) -> String:
		return (" That %s%s." % [_adds_words(e), _in_all(e)]) if e != null else ""
	if refs.has("nextCost"):
		var e = effect_of.call("nextCost")
		if slot + 1 >= deck.size():
			return off.call("No next card", "It is last in the deck, so there is no next card: the next card’s cost counts as 0.")
		var next: Dictionary = deck[slot + 1]
		if next["cost"] is String:
			return off.call("Next costs All", "The next card, %s, costs all your energy, which counts as 0 for the next card’s cost." % next["name"])
		if next["cost"] == 0:
			return off.call("Next costs 0", "The next card, %s, costs 0, so the next card’s cost adds nothing." % next["name"])
		if e != null and e["source"]["adds"] == 0:
			return off.call("Next costs %d: %s" % [next["cost"], _adds_words(e)], "The next card, %s, costs %d, which is too little to add anything." % [next["name"], next["cost"]], plus.call(e))
		if e != null:
			return on.call("Next costs %d: %s" % [next["cost"], _adds_words(e)], "The next card, %s, costs %d.%s" % [next["name"], next["cost"], result.call(e)], plus.call(e))
		return on.call("Next costs %d" % next["cost"], "The next card, %s, costs %d." % [next["name"], next["cost"]])
	if refs.has("cardsBefore"):
		var e = effect_of.call("cardsBefore")
		if slot == 0:
			return off.call("0 cards before", "It is first in the deck, so it counts no cards before it.")
		var before := _plural(slot, "card") + " before"
		if e != null and e["source"]["adds"] == 0:
			return off.call("%s: %s" % [before, _adds_words(e)], "It counts the %s ahead of it, which is too few to add anything yet: move it later in the deck." % _plural(slot, "card"), plus.call(e))
		if e != null:
			return on.call("%s: %s" % [before, _adds_words(e)], "It counts the %s ahead of it in your deck.%s" % [_plural(slot, "card"), result.call(e)], plus.call(e))
		return on.call(before, "It counts the %s ahead of it in your deck." % _plural(slot, "card"))
	if refs.has("reloads"):
		var e = effect_of.call("reloads")
		return on.call("Grows each Reload", "It counts 0 Reloads on the first pass, 1 on the second, 2 on the third and so on, so it gets stronger the longer the fight goes." + ((" On the first pass it comes to %s." % _total_words(e)) if e != null else ""))
	if refs.has("missingHealth"):
		var e = effect_of.call("missingHealth")
		var at := forecast_health_words(extras)
		if e == null:
			return on.call("Reads missing health", "It grows with the health you are missing as it plays.")
		var missing: int = e["source"]["read"]
		return on.call("%d health missing: %s" % [missing, _adds_words(e)],
			"It grows with the health you are missing as it plays. The forecast starts from %s, with what your cards lose or heal before it, so it reads %d health missing, which %s%s. In a fight it reads what you are missing then." % [at, missing, _adds_words(e), _in_all(e)],
			plus.call(e))
	if refs.has("thorns"):
		if not _has_thorns_source(deck, extras):
			return off.call("No Thorns", "Nothing in your deck or your starting bonus gives you Thorns, so your Thorns stays 0 and adds nothing.")
		var e = effect_of.call("thorns")
		var shown = e if e != null and e["source"]["adds"] > 0 else null
		return on.call(("Reads your Thorns: " + _adds_words(shown)) if shown != null else "Reads your Thorns",
			"It adds your Thorns as it plays, so it grows with every Thorns you gain before it, this pass and earlier ones." + ((" On the first pass it reads %d Thorns, which %s%s." % [e["source"]["read"], _adds_words(e), _in_all(e)]) if e != null else ""),
			plus.call(shown) if shown != null else "Reads your Thorns")
	return {"value": null, "why": null}


static func _article(word: String) -> String:
	return ("an " if "AEIOUaeiou".contains(word.substr(0, 1)) and word != "" else "a ") + word


## One note per deck slot: {slot, fizzle, condition, echo, defeated, value, why}.
static func forecast_notes(deck: Array, f: Dictionary, content: Dictionary, extras: Dictionary = {}) -> Array:
	var cards: Array = f["cards"]
	var fallen := -1
	for i in cards.size():
		var hb = cards[i].get("healthBefore")
		if hb != null and hb <= 0:
			fallen = i
			break
	var out := []
	for slot in deck.size():
		var card: Dictionary = deck[slot]
		var note := {"slot": slot, "fizzle": null, "condition": null, "echo": null, "defeated": false, "value": null, "why": null}
		out.append(note)
		if slot >= cards.size():
			continue
		var fc: Dictionary = cards[slot]
		if fallen >= 0 and slot >= fallen:
			note["defeated"] = true
			if slot == fallen:
				note["why"] = "Starting from %s, the health your own cards before it cost takes you to 0: you would be defeated before this card." % forecast_health_words(extras)
			else:
				note["why"] = "You would be defeated before %s, earlier in the pass, so this card would not play." % deck[fallen]["name"]
			continue
		if fc["fizzles"]:
			note["fizzle"] = {"needUnits": Format.cost_units(card["cost"]), "hadUnits": fc["energyAvailable"]}
			var need := "at least 1 energy" if card["cost"] is String else "%d energy" % card["cost"]
			note["why"] = "It costs %s and you will have %s when it starts." % [need, Format.format_energy(fc["energyAvailable"])]
			continue
		var is_echo := false
		for op: Dictionary in card["effect"]:
			if op["op"] == "repeatPrevious":
				is_echo = true
		if is_echo:
			var echoed = Deck.resolve_card(Deck.played_entry(fc["echo"]), content) if fc["echo"] != null else null
			var bloodied = null
			if echoed != null and echoed.get("conditional") != null and echoed["conditional"]["condition"]["kind"] == "bloodied":
				bloodied = fc["echo"]["conditionMet"]
			if echoed == null:
				note["echo"] = "Echoes nothing"
			elif bloodied == null:
				note["echo"] = "Echoes " + echoed["name"]
			else:
				note["echo"] = "Echoes %s, %s" % [echoed["name"], "Bloodied" if bloodied else "not Bloodied"]
			if echoed != null:
				var refs := []
				for r in ValueReads.read_refs_of_card(echoed):
					if r == "cardsBefore" or r == "nextCost" or r == "missingHealth":
						refs.append(r)
				var v := _value_note(deck, slot, refs, extras, fc["effects"], echoed["name"])
				note["value"] = v["value"]
				note["why"] = v["why"]
				if JS.same(bloodied, false) and note["why"] == null:
					note["why"] = "It repeats %s as it played: %s was not Bloodied when it started (the forecast starts from %s), so its Bloodied line is not repeated." % [echoed["name"], echoed["name"], forecast_health_words(extras)]
			if fc["echo"] == null:
				var prev = deck[slot - 1] if slot > 0 else null
				if prev == null:
					note["why"] = "It is first in the pass, so there is nothing before it to repeat."
				elif cards[slot - 1]["fizzles"]:
					note["why"] = "The card before it, %s, fizzles, so there is nothing to repeat." % prev["name"]
				else:
					note["why"] = "The card before it, %s, repeats nothing itself, so there is nothing to repeat." % prev["name"]
			continue
		var cond = card["conditional"]["condition"] if card.get("conditional") != null else null
		if cond != null and fc["conditionMet"] != null:
			var met: bool = fc["conditionMet"]
			note["condition"] = {"met": met, "label": Format.condition_on_label(cond) if met else Format.condition_off_label(cond)}
			if not met:
				note["why"] = _why_unmet(deck, slot, f, extras)
		var v := _value_note(deck, slot, ValueReads.read_refs_of_card(card), extras, fc["effects"])
		note["value"] = v["value"]
		if note["why"] == null:
			note["why"] = v["why"]
	return out


## A deck tile's accessible label: "2 of 6: Echo, skill. Echoes Procession. ...".
static func tile_aria_label(slot: int, count: int, card: Dictionary, n: Dictionary, marks: String = "") -> String:
	var lines := []
	if n["defeated"]:
		lines.append("Defeated before this card")
	elif n["fizzle"] != null:
		lines.append("Will fizzle")
	else:
		if n["condition"] != null:
			lines.append(n["condition"]["label"])
		elif n["echo"] != null:
			lines.append(n["echo"])
		if n["value"] != null and (not n["value"]["ok"] or lines.is_empty()):
			lines.append(n["value"]["label"])
	var status := ""
	for l in lines:
		status += " %s." % l
	return "%d of %d: %s, %s.%s%s" % [slot + 1, count, card["name"], card["type"], status, (" " + marks) if marks != "" else ""]


static func _why_unmet(deck: Array, slot: int, f: Dictionary, extras: Dictionary) -> String:
	var card: Dictionary = deck[slot]
	var cond: Dictionary = card["conditional"]["condition"]
	match cond["kind"]:
		"link":
			var want := _article(Format.type_label(cond["after"]))
			if slot == 0:
				return "It is first in the pass, so its Link has no card before it. It needs %s before it." % want
			var prev: Dictionary = deck[slot - 1]
			if f["cards"][slot - 1]["fizzles"]:
				return "It follows %s, which fizzles. Its Link needs %s before it." % [prev["name"], want]
			return "It follows %s. Its Link needs %s before it." % [_article(Format.type_label(prev["type"])), want]
		"opener":
			return "Opener only triggers for the first card of the pass."
		"closer":
			return "Closer only triggers for the last card of the deck."
		"hasBlock":
			return "You will have no Block when it starts."
		"enemyPoisoned":
			return "The enemy will not be Poisoned by your earlier cards when it starts."
		"energyAtLeast":
			return "You will have under %s energy after paying for it." % str(cond["amount"])
		"bloodied":
			return "Bloodied needs you at half your maximum health or below when it starts. The forecast starts from %s, and you are still above half when it starts; in a fight it triggers once you are hurt enough." % forecast_health_words(extras)
	return ""


static func forecast_summary(deck: Array, f: Dictionary) -> Dictionary:
	var conditional := 0
	for c: Dictionary in deck:
		if c.get("conditional") != null:
			conditional += 1
	var met := 0
	for c: Dictionary in f["cards"]:
		if JS.same(c["conditionMet"], true):
			met += 1
	var reload_ms: int = f["passLengthMs"] - f["reloadStartMs"]
	return {
		"cardsMs": f["reloadStartMs"],
		"reloadMs": reload_ms,
		"passLabel": "%s + %s reload" % [Format.format_seconds(f["reloadStartMs"]), Format.format_seconds(reload_ms)],
		"fizzles": f["fizzleCount"],
		"cards": deck.size(),
		"conditionsMet": met,
		"conditionsTotal": conditional,
		"energyAtNextPass": f["energyAtNextPass"],
	}


static func curve_description(deck: Array, f: Dictionary) -> String:
	var curve: Array = f["energyCurve"]
	var start := Format.format_energy(curve[0]["energy"] if curve.size() > 0 else 0)
	var fizzled := []
	for c: Dictionary in f["cards"]:
		if c["fizzles"]:
			fizzled.append(deck[c["slot"]]["name"] if c["slot"] < deck.size() else c["cardId"])
	var fz := (" Not enough energy for %s." % ", ".join(PackedStringArray(fizzled))) if fizzled.size() > 0 else " Every card can be paid for."
	return "Energy across the first pass: starts at %s.%s %s banked when the deck restarts." % [start, fz, Format.format_energy(f["energyAtNextPass"])]
