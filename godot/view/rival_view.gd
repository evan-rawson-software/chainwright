## Port of the parts of src/ui/rivalView.ts a run shows (the Rival nodes on a floor, a rival once
## fought). The collected-rivals and run-link parts are Stage 10B.
extends RefCounted

const Deck = preload("res://rules/sim/deck.gd")
const Format = preload("res://view/format.gd")
const RunView = preload("res://view/run_view.gd")


## "a, b and c".
static func list_words(items: Array) -> String:
	if items.size() <= 1:
		return "".join(PackedStringArray(items))
	return "%s and %s" % [", ".join(PackedStringArray(items.slice(0, items.size() - 1))), items[items.size() - 1]]


static func rival_nodes_note(counts: Dictionary):
	var nodes: int = counts["nodes"]
	if nodes == 0:
		return null
	return "This floor has 1 Rival node." if nodes == 1 else "This floor has %d Rival nodes." % nodes


## "Enemy", or "Rival · Orrin, the Warden".
static func opponent_role(o: Dictionary) -> String:
	if o.get("rival") != null:
		return "Rival · %s, %s" % [o["rival"]["characterName"], o["rival"]["characterTitle"]]
	return "Enemy"


## Starting bonus and a non-default reload, in words, or null.
static func snapshot_extras(s: Dictionary, content: Dictionary):
	var parts := []
	var b := RunView.bonus_words(s.get("bonus"))
	if b != "":
		parts.append("Starts with " + b)
	if s["reloadMs"] != content["rules"]["reloadMs"]:
		parts.append("reload " + Format.format_seconds(Deck.reload_ms_of({"reloadMs": s["reloadMs"]}, content)))
	if parts.is_empty():
		return null
	return " · ".join(PackedStringArray(parts))


## A rival once fought: {name, character, recorded, source, extras, deckLine}.
static func rival_fight_view(r: Dictionary, content: Dictionary) -> Dictionary:
	return {
		"name": r["name"],
		"character": "%s, %s" % [r["characterName"], r["characterTitle"]],
		"recorded": "Their deck was recorded on floor %d, row %d of their run." % [r["recordedFloor"], r["recordedRow"]],
		"source": "One of the rivals you collected from a run link." if r["source"] == "collected" else "One of the game's bundled rivals.",
		"extras": snapshot_extras(r, content),
		"deckLine": RunView.deck_makeup(r["deck"]),
	}
