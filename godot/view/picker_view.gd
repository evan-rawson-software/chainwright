## Port of src/ui/pickerView.ts: the rows of a "choose a card from your deck" list (rest-site
## upgrade, shop removal and upgrade, an event's card choice), and the words for an event's card op.
extends RefCounted

const Deck = preload("res://rules/sim/deck.gd")
const Run = preload("res://rules/run/run.gd")
const Events = preload("res://rules/run/events.gd")
const Format = preload("res://view/format.gd")
const CardView = preload("res://view/card_view.gd")


static func _row(slot: int, card: Dictionary, eligible: bool, reason, after) -> Dictionary:
	return {"slot": slot, "card": card, "eligible": eligible, "reason": reason, "after": after}


## Rest site (and the shop's upgrade): every card, the upgradeable ones with their upgraded version.
static func upgrade_rows(deck: Array, upgradeable: Array, content: Dictionary) -> Array:
	var out := []
	for slot in deck.size():
		var card := CardView.card_view(deck[slot], content)
		if not upgradeable.has(slot):
			out.append(_row(slot, card, false, "Already upgraded", null))
		else:
			out.append(_row(slot, card, true, null, CardView.card_view(Run.upgrade_preview(deck[slot], content)["after"]["entry"], content)))
	return out


## Shop: every card can be removed when removal can be bought; otherwise none (with the shop's reason).
static func removal_rows(deck: Array, removal: Dictionary, content: Dictionary) -> Array:
	var out := []
	for slot in deck.size():
		out.append(_row(slot, CardView.card_view(deck[slot], content), removal["canBuy"], null if removal["canBuy"] else removal["reason"], null))
	return out


## An event's card choice (pending_card_choice); `chosen` are slots this effect already took.
static func event_pick_rows(deck: Array, choice: Dictionary, chosen: Array, content: Dictionary) -> Array:
	var previews := {}
	for p: Dictionary in choice["previews"]:
		previews[p["slot"]] = p
	var out := []
	for slot in deck.size():
		var card := CardView.card_view(deck[slot], content)
		var p = previews.get(slot)
		if p != null:
			out.append(_row(slot, card, true, null, CardView.card_view(p["after"]["entry"], content) if p["after"] != null else null))
		else:
			out.append(_row(slot, card, false, _ineligible_reason(choice, deck[slot], slot, deck.size(), chosen), null))
	return out


static func _ineligible_reason(choice: Dictionary, entry, slot: int, deck_size: int, chosen: Array) -> String:
	if chosen.has(slot):
		return "Already chosen"
	if choice["op"] == "removeCard" and deck_size <= 1:
		return "Your deck can never be empty"
	if choice["op"] == "upgradeCard" and Deck.is_upgraded(entry):
		return "Already upgraded"
	if choice["filter"] != null:
		return "Only %s can be chosen" % Events.describe_filter(choice["filter"])
	return "Cannot be chosen here"


## {title, hint, confirms} for an event's card op (the action words come from pick_action).
static func pick_words(op: String, amount_ms) -> Dictionary:
	match op:
		"removeCard":
			return {"title": "Choose a card to remove", "hint": "The card leaves your deck for the rest of the run.", "confirms": true}
		"upgradeCard":
			return {"title": "Choose a card to upgrade", "hint": "The card keeps its place in your order and is upgraded for the rest of the run.", "confirms": false}
		"duplicateCard":
			return {"title": "Choose a card to copy", "hint": "The copy, with any upgrade or duration change, goes right after the card.", "confirms": false}
		"transformCard":
			return {"title": "Choose a card to transform", "hint": "The card is replaced, in the same place, by a random different card. Any upgrade or duration change is lost.", "confirms": true}
		"changeDuration":
			var words := CardView.duration_delta_words(int(amount_ms) if amount_ms != null else 0)
			if words == "":
				words = "changed"
			return {"title": "Choose a card to make " + words, "hint": "For the rest of the run the card plays %s, and its width in your deck row follows its new duration." % words, "confirms": false}
	return {}


## The action button for a chosen card (pickWords(...).action).
static func pick_action(op: String, card: Dictionary, after) -> String:
	match op:
		"removeCard":
			return "Remove " + card["name"]
		"upgradeCard":
			return "Upgrade to " + (after["name"] if after != null else "its upgrade")
		"duplicateCard":
			return "Copy " + card["name"]
		"transformCard":
			return "Transform " + card["name"]
		"changeDuration":
			return ("Make %s %s" % [card["name"], Format.format_seconds(after["durationMs"])]) if after != null else "Change " + card["name"]
	return ""
