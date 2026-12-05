## Port of src/ui/eventView.ts: what the event screen shows at each step, from the rules'
## current_event, pending_card_choice and pending_card_offer.
extends RefCounted

const Content = preload("res://rules/sim/content.gd")
const Deck = preload("res://rules/sim/deck.gd")
const Events = preload("res://rules/run/events.gd")
const EventEngine = preload("res://rules/run/event_engine.gd")
const Format = preload("res://view/format.gd")
const CardView = preload("res://view/card_view.gd")
const PickerView = preload("res://view/picker_view.gd")
const RunView = preload("res://view/run_view.gd")


## {name, text, chosen, choiceLabel, outcomes, log, stage}, or null outside an event.
static func event_screen(run: Dictionary, content: Dictionary):
	var v = EventEngine.current_event(run, content)
	if v == null:
		return null
	var chosen: bool = v["chosen"] != null
	var label = null
	if chosen and v["chosen"] < v["event"]["choices"].size():
		label = v["event"]["choices"][v["chosen"]]["label"]
	return {
		"name": v["event"]["name"],
		"text": v["event"]["text"],
		"chosen": chosen,
		"choiceLabel": label,
		"outcomes": v["outcomes"],
		"log": event_log_lines(v["log"], content),
		"stage": _stage_of(run, v["step"], v["done"], content) if chosen else {"kind": "choose", "choices": v["choices"]},
	}


static func _stage_of(run: Dictionary, step, done: bool, content: Dictionary) -> Dictionary:
	if done or step == null:
		return {"kind": "done"}
	match step["kind"]:
		"chooseCard":
			var choice: Dictionary = EventEngine.pending_card_choice(run, content)
			return {
				"kind": "pickCard",
				"op": choice["op"],
				"words": PickerView.pick_words(choice["op"], choice["amountMs"]),
				"remaining": choice["remaining"],
				"filterText": ("Only %s can be chosen." % Events.describe_filter(choice["filter"])) if choice["filter"] != null else null,
				"rows": PickerView.event_pick_rows(run["deck"], choice, step["targets"], content),
			}
		"takeCard":
			var offer: Dictionary = EventEngine.pending_card_offer(run)
			var cards := []
			for id in offer["offer"]:
				cards.append(CardView.card_view(id, content))
			return {"kind": "takeCard", "offer": cards, "remaining": offer["remaining"]}
		"fight":
			var w := fight_words(step["effect"])
			return {"kind": "fight", "title": w["title"], "text": w["text"]}
	return {"kind": "done"}


## {title, text} for an event's fight before it starts.
static func fight_words(effect: Dictionary) -> Dictionary:
	var elite: bool = effect["kind"] == "elite"
	var parts := [
		"A tougher enemy, drawn like an elite on this row, which may start with a bonus." if elite else "An enemy drawn like a normal fight on this row.",
		"You find out who when the fight starts, and its result is fixed then.",
	]
	var extra := RunView.bonus_words(effect.get("enemyBonus"))
	if extra != "":
		parts.append("The event gives the enemy %s at the start, on top of its own." % extra)
	parts.append("Win for the usual gold and a card reward." if effect.get("standardRewards") == true else "The fight itself pays no gold and offers no card.")
	parts.append("Losing ends the run.")
	return {"title": "An elite fight" if elite else "A fight", "text": " ".join(PackedStringArray(parts))}


static func _name(e, content: Dictionary) -> String:
	return Deck.resolve_card(e, content)["name"]


## One sentence about one thing an event did, or null.
static func event_log_line(l: Dictionary, content: Dictionary):
	match l["kind"]:
		"health":
			if l["amount"] == 0:
				return "Already at full health: no health gained."
			return ("Healed %d health." % l["amount"]) if l["amount"] > 0 else ("Lost %d health." % -l["amount"])
		"maxHealth":
			return ("Maximum health raised by %d." % l["amount"]) if l["amount"] >= 0 else ("Maximum health lowered by %d." % -l["amount"])
		"gold":
			return ("Gained %d gold." % l["amount"]) if l["amount"] >= 0 else ("Paid %d gold." % -l["amount"])
		"cardAdded":
			return "%s added to your deck, at position %d." % [_name(l["entry"], content), l["slot"] + 1]
		"cardRemoved":
			return "%s removed from your deck." % _name(l["entry"], content)
		"cardUpgraded":
			return "%s upgraded to %s." % [_name(l["before"], content), _name(l["after"], content)]
		"cardDuplicated":
			return "%s copied; the copy is at position %d." % [_name(l["entry"], content), l["slot"] + 1]
		"cardTransformed":
			return "%s became %s." % [_name(l["before"], content), _name(l["after"], content)]
		"durationChanged":
			var before: Dictionary = Deck.resolve_card(l["before"], content)
			var after: Dictionary = Deck.resolve_card(l["after"], content)
			var words := CardView.duration_delta_words(after["durationMs"] - before["durationMs"])
			return "%s now plays in %s%s." % [after["name"], Format.format_seconds(after["durationMs"]), (" (%s)" % words) if words != "" else ""]
		"startingBonus":
			var words := RunView.bonus_words(l["bonus"])
			return ("For the rest of the run you start every fight with %s." % words) if words != "" else null
		"reload":
			return "Your reload now takes %s (it was %s)." % [Format.format_seconds(l["after"]), Format.format_seconds(l["before"])]
		"chance":
			return null
		"fight":
			var enemy: String = Content.get_enemy(l["enemyId"], content)["name"]
			return ("You beat %s." % enemy) if l["won"] else ("%s beat you." % enemy)
	return null


static func event_log_lines(log: Array, content: Dictionary) -> Array:
	var out := []
	for l: Dictionary in log:
		var s = event_log_line(l, content)
		if s != null:
			out.append(s)
	return out
