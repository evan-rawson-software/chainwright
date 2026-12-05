## Port of src/ui/cardView.ts: a deck entry as the screens show it (resolve_card plus the words for
## its marks). Every number comes from the rules' resolve_card.
extends RefCounted

const Deck = preload("res://rules/sim/deck.gd")
const Format = preload("res://view/format.gd")

const MINUS := "−"


## -300 -> "−0.3s", 500 -> "+0.5s", 0 -> "".
static func format_duration_delta(ms: int) -> String:
	if ms == 0:
		return ""
	return (MINUS if ms < 0 else "+") + Format.format_seconds(absi(ms))


## -300 -> "0.3s faster", 500 -> "0.5s slower", 0 -> "".
static func duration_delta_words(ms: int) -> String:
	if ms == 0:
		return ""
	return "%s %s" % [Format.format_seconds(absi(ms)), "faster" if ms < 0 else "slower"]


## {upgraded, durationDeltaMs, durationText, durationWords, label}.
static func marks_for(card: Dictionary, printed_ms: int) -> Dictionary:
	var delta: int = card["durationMs"] - printed_ms
	var parts := PackedStringArray()
	if card["upgraded"]:
		parts.append("Upgraded.")
	if delta != 0:
		parts.append("Duration changed: %s." % duration_delta_words(delta))
	return {
		"upgraded": card["upgraded"],
		"durationDeltaMs": delta,
		"durationText": null if delta == 0 else format_duration_delta(delta),
		"durationWords": null if delta == 0 else duration_delta_words(delta),
		"label": " ".join(parts),
	}


## The resolved card with its marks (a fresh Dictionary: resolve_card's keys, then "marks").
static func card_view(entry, content: Dictionary) -> Dictionary:
	var card: Dictionary = Deck.resolve_card(entry, content)
	var printed: Dictionary = card
	if card["durationDeltaMs"] != 0:
		printed = Deck.resolve_card({"cardId": card["id"], "upgraded": true} if card["upgraded"] else card["id"], content)
	card["marks"] = marks_for(card, printed["durationMs"])
	return card


static func has_marks(card: Dictionary) -> bool:
	var m = card.get("marks")
	return m != null and (m["upgraded"] or m["durationDeltaMs"] != 0)


## "Strike+ (0.3s faster)" style name.
static func name_with_marks(card: Dictionary) -> String:
	var m = card.get("marks")
	if m == null or m["durationWords"] == null:
		return card["name"]
	return "%s (%s)" % [card["name"], m["durationWords"]]
