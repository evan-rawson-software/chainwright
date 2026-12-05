## Port of src/ui/battleLog.ts: the fight's event log as readable lines, and brief floating feedback.
## Nothing here knows a rule; it only describes events the simulation already resolved.
extends RefCounted

const Deck = preload("res://rules/sim/deck.gd")
const SimEngine = preload("res://rules/sim/engine.gd")
const Format = preload("res://view/format.gd")
const ValueReads = preload("res://view/value_reads.gd")


static func _other(s: String) -> String:
	return "b" if s == "a" else "a"


static func _object_name(ctx: Dictionary, side: String) -> String:
	return "you" if side == "a" and ctx["names"]["a"] == "You" else ctx["names"][side]


static func _belongs_to_play(e: Dictionary, side: String) -> bool:
	match e["kind"]:
		"gainBlock", "gainEnergy", "gainMight", "gainThorns", "heal", "loseHealth", "primed", "thorns":
			return e["side"] == side
		"chain":
			return e["side"] == side and e["reason"] != "reload"
		"poisoned", "energyDrained", "blockRemoved", "hit":
			return e["source"] == side
	return false


static func _play_reads(play: Dictionary, group: Array, ctx: Dictionary) -> Array:
	var content: Dictionary = ctx["content"]
	var echo = play.get("echo")
	var source: Dictionary = Deck.resolve_card(Deck.played_entry(echo if echo != null else play), content)
	var met = echo["conditionMet"] if echo != null else play["conditionMet"]
	var refs := []
	for r in ValueReads.read_refs_of_ops(SimEngine.ops_for(source, met)):
		if r != "nextCost" or ctx.get("decks") != null:
			refs.append(r)
	if refs.is_empty():
		return []
	var max_h = ctx["maxHealth"][play["side"]] if ctx.get("maxHealth") != null else null
	var lost := 0
	for e: Dictionary in group:
		if e["kind"] == "loseHealth" and e["side"] == play["side"]:
			lost += e["amount"]
	var missing = null if max_h == null else maxi(0, max_h - play["after"]["health"]) + lost
	var deck: Array = ctx["decks"][play["side"]] if ctx.get("decks") != null else []
	return ValueReads.read_words(refs, {"pass": play["pass"], "slot": play["slot"], "deck": deck, "thorns": play["after"]["thorns"], "missingHealth": missing}, content)


## One sentence for a card play and everything it caused: {text, tone, reads, effect}.
static func describe_play(play: Dictionary, group: Array, ctx: Dictionary) -> Dictionary:
	var side: String = play["side"]
	var content: Dictionary = ctx["content"]
	var card: Dictionary = Deck.resolve_card(Deck.played_entry(play), content)
	if play["fizzled"]:
		var plays: Array = ctx["plays"][side]
		var record = plays[play["playIndex"]] if play["playIndex"] < plays.size() else null
		var need = 1 if card["cost"] is String else card["cost"]
		var had := (", had " + Format.format_energy(record["energyBefore"])) if record != null else ""
		return {"text": "%s fizzled: needed %d energy%s" % [card["name"], need, had], "tone": "fizzle", "reads": [], "effect": null}
	var reads := _play_reads(play, group, ctx)
	var read_text := ", ".join(PackedStringArray(reads))
	var label: String = ("%s (%s)" % [card["name"], read_text]) if read_text != "" else card["name"]
	var tags := []
	var echo = play.get("echo")
	if echo != null:
		var copied: Dictionary = Deck.resolve_card(Deck.played_entry(echo), content)
		var cond := (", " + Format.condition_name(copied["conditional"]["condition"])) if echo["conditionMet"] == true and copied.get("conditional") != null else ""
		label = "%s (repeats %s%s%s)" % [card["name"], copied["name"], cond, ("; " + read_text) if read_text != "" else ""]
	else:
		for op: Dictionary in card["effect"]:
			if op["op"] == "repeatPrevious":
				return {"text": card["name"] + ": nothing to repeat", "tone": "normal", "reads": [], "effect": "nothing to repeat"}
	if play["conditionMet"] == true and card.get("conditional") != null:
		tags.append(Format.condition_name(card["conditional"]["condition"]))
	for e: Dictionary in group:
		if e["kind"] == "primed" and not e["primed"]:
			tags.append("Primed")
			break
	var parts := []
	var hits := []
	for e: Dictionary in group:
		if e["kind"] == "hit":
			hits.append(e)
	if hits.size() > 0:
		var total := 0
		var blocked := 0
		var health := 0
		for h: Dictionary in hits:
			total += h["amount"]
			blocked += h["blocked"]
			health += h["healthDamage"]
		var d := ("%d damage" % total) if hits.size() == 1 else ("%d hits for %d damage" % [hits.size(), total])
		if blocked > 0:
			d += " (all blocked)" if health == 0 else " (%d blocked)" % blocked
		parts.append(d)
	for e: Dictionary in group:
		match e["kind"]:
			"gainBlock":
				parts.append("gain %d Block" % e["amount"])
			"gainEnergy":
				parts.append("gain %s energy" % Format.energy_amount(e["amount"]))
			"gainMight":
				parts.append("gain %d Might" % e["amount"])
			"gainThorns":
				parts.append("gain %d Thorns" % e["amount"])
			"heal":
				parts.append("heal %d" % e["amount"])
			"loseHealth":
				parts.append("lose %d health" % e["amount"])
			"primed":
				if e["primed"]:
					parts.append("next Attack deals double")
			"poisoned":
				parts.append("apply %d Poison" % e["amount"])
			"energyDrained":
				parts.append("drain %s energy" % Format.energy_amount(e["amount"]))
			"blockRemoved":
				parts.append("remove %d Block" % e["amount"])
			"chain":
				parts.append(("Chain %d" % e["chain"]) if e["reason"] == "link" else "Chain broken")
	var effect: String = ", ".join(PackedStringArray(parts)) if parts.size() > 0 else "no effect"
	var text := "%s%s: %s" % [label, (", " + ", ".join(PackedStringArray(tags))) if tags.size() > 0 else "", effect]
	var thorns := []
	for e: Dictionary in group:
		if e["kind"] == "thorns":
			thorns.append(e)
	if thorns.size() > 0:
		var total := 0
		var health := 0
		for e: Dictionary in thorns:
			total += e["amount"]
			health += e["healthDamage"]
		var blocked := total - health
		var times := (" (%d times)" % thorns.size()) if thorns.size() > 1 else ""
		var blk := ""
		if blocked > 0:
			blk = ", all blocked" if health == 0 else ", %d blocked" % blocked
		var back := ". Thorns hits %s for %d%s%s" % [_object_name(ctx, side), total, times, blk]
		text += back
		effect += back
	return {"text": text, "tone": "normal", "reads": reads, "effect": effect}


static func _line(t: int, i: int, side, who: String, text: String, tone: String) -> Dictionary:
	return {"t": t, "eventIndex": i, "side": side, "who": who, "text": text, "tone": tone, "playIndex": null, "reads": [], "effect": null}


## "2.5" for ms of a reload: (ms / 1000).toFixed(1) (reloads are whole tenths of a second).
static func _seconds_fixed1(ms: int) -> String:
	var neg := ms < 0
	var a := absi(ms)
	@warning_ignore("integer_division")
	var tenths := a / 100 + (1 if a % 100 >= 50 else 0)
	return ("-" if neg and tenths > 0 else "") + Format.tenths_str(tenths)


## The whole fight as log lines in time order (oldest first). ctx: {names, plays, content, decks?, maxHealth?}.
static func build_log(events: Array, ctx: Dictionary) -> Array:
	var out := []
	var used := PackedByteArray()
	used.resize(events.size())
	var names: Dictionary = ctx["names"]
	for i in events.size():
		if used[i]:
			continue
		var e: Dictionary = events[i]
		used[i] = 1
		match e["kind"]:
			"play":
				var group := []
				var j := i + 1
				while j < events.size() and events[j]["t"] == e["t"]:
					if not used[j] and _belongs_to_play(events[j], e["side"]):
						used[j] = 1
						group.append(events[j])
					j += 1
				var d := describe_play(e, group, ctx)
				out.append({"t": e["t"], "eventIndex": i, "side": e["side"], "who": names[e["side"]], "text": d["text"], "tone": d["tone"], "playIndex": e["playIndex"], "reads": d["reads"], "effect": d["effect"]})
			"reload":
				out.append(_line(e["t"], i, e["side"], names[e["side"]], "Reload: %ss, then pass %d starts" % [_seconds_fixed1(e["endMs"] - e["t"]), e["pass"] + 1], "pulse"))
			"poisonTick":
				out.append(_line(e["t"], i, e["side"], names[e["side"]], "Poison deals %d (Poison now %d)" % [e["damage"], e["after"]["poison"]], "pulse"))
			"overtime":
				var both := false
				var j := i + 1
				while j < events.size() and events[j]["t"] == e["t"]:
					var o: Dictionary = events[j]
					if not used[j] and o["kind"] == "overtime" and o["side"] == _other(e["side"]) and o["damage"] == e["damage"]:
						used[j] = 1
						both = true
						break
					j += 1
				out.append(_line(e["t"], i, null if both else e["side"], "Overtime" if both else names[e["side"]],
					("both sides take %d" % e["damage"]) if both else ("Overtime: take %d" % e["damage"]), "pulse"))
			"defeated":
				var text: String = "You are defeated" if e["side"] == "a" and names["a"] == "You" else "%s is defeated" % names[e["side"]]
				out.append(_line(e["t"], i, e["side"], names[e["side"]], text, "end"))
	return out


## Log lines that have happened by event_count, newest first, at most `limit`.
static func visible_log(entries: Array, event_count: int, limit: int) -> Array:
	var lo := 0
	var hi := entries.size()
	while lo < hi:
		var mid := (lo + hi) >> 1
		if entries[mid]["eventIndex"] < event_count:
			lo = mid + 1
		else:
			hi = mid
	var out := []
	var i := lo - 1
	while i >= 0 and out.size() < limit:
		out.append(entries[i])
		i -= 1
	return out


## Brief floating feedback for the events in [from, to): [{side, text, tone}].
static func floats_for(events: Array, from: int, to: int) -> Array:
	var acc := {}
	for side in ["a", "b"]:
		acc[side] = {"damage": 0, "absorbed": 0, "block": 0, "heal": 0, "poison": 0, "might": 0, "thorns": 0, "energy": 0, "fizzle": false}
	for i in range(maxi(0, from), mini(to, events.size())):
		var e: Dictionary = events[i]
		var s: Dictionary = acc[e["side"]]
		match e["kind"]:
			"hit", "thorns":
				s["damage"] += e["healthDamage"]
				s["absorbed"] += e["blocked"]
			"poisonTick", "overtime":
				s["damage"] += e["damage"]
			"loseHealth":
				s["damage"] += e["amount"]
			"gainBlock":
				s["block"] += e["amount"]
			"heal":
				s["heal"] += e["amount"]
			"poisoned":
				s["poison"] += e["amount"]
			"gainMight":
				s["might"] += e["amount"]
			"gainThorns":
				s["thorns"] += e["amount"]
			"gainEnergy":
				s["energy"] += e["amount"]
			"play":
				if e["fizzled"]:
					s["fizzle"] = true
	var out := []
	for side in ["a", "b"]:
		var s: Dictionary = acc[side]
		if s["fizzle"]:
			out.append({"side": side, "text": "Fizzled", "tone": "fizzle"})
		if s["damage"] > 0:
			out.append({"side": side, "text": "−%d" % s["damage"], "tone": "damage"})
		elif s["absorbed"] > 0:
			out.append({"side": side, "text": "Blocked %d" % s["absorbed"], "tone": "block"})
		if s["block"] > 0:
			out.append({"side": side, "text": "+%d Block" % s["block"], "tone": "block"})
		if s["heal"] > 0:
			out.append({"side": side, "text": "+%d health" % s["heal"], "tone": "heal"})
		if s["poison"] > 0:
			out.append({"side": side, "text": "+%d Poison" % s["poison"], "tone": "poison"})
		if s["might"] > 0:
			out.append({"side": side, "text": "+%d Might" % s["might"], "tone": "buff"})
		if s["thorns"] > 0:
			out.append({"side": side, "text": "+%d Thorns" % s["thorns"], "tone": "buff"})
		if s["energy"] > 0:
			out.append({"side": side, "text": "+%s energy" % Format.energy_amount(s["energy"]), "tone": "buff"})
	return out
