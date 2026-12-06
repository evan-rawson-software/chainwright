## The project's only scene: loads the bundled content through the ported rules and shows a
## one-line self-check. Run headless (`npm run godot:check`) it prints the line and quits, with exit
## code 1 if the check failed.
extends Control

const Err = preload("res://rules/core/err.gd")
const Content = preload("res://rules/sim/content.gd")
const Draft = preload("res://rules/sim/draft.gd")
const Battle = preload("res://rules/sim/battle.gd")
const Events = preload("res://rules/run/events.gd")
const Rivals = preload("res://rules/run/rivals.gd")
const Run = preload("res://rules/run/run.gd")
const Save = preload("res://rules/run/save.gd")
const Tutorial = preload("res://rules/tutorial/tutorial.gd")


func _ready() -> void:
	var r := self_check()
	$Label.text = r["line"]
	print(r["line"])
	if DisplayServer.get_name() == "headless":
		get_tree().quit(0 if r["ok"] else 1)


## Load everything once, fight one battle and round-trip one saved run.
static func self_check() -> Dictionary:
	Err.clear()
	var c := Content.default_content()
	if c.is_empty():
		return {"ok": false, "line": "Self-check failed: the bundled content does not load."}
	var events = Events.events_of(c)
	var rivals = Rivals.default_rivals()
	var tutorial = Tutorial.default_tutorial()
	if Err.failed():
		return {"ok": false, "line": "Self-check failed: " + str(Err.take()["message"])}
	var ch: Dictionary = c["characters"][0]
	var deck := []
	for offer in Draft.draft_offers(1, ch["id"], null, c):
		deck.append(offer[0])
	var enemy: Dictionary = c["enemies"][0]
	var fight = Battle.simulate_battle({
		"a": {"deck": deck, "health": ch["startingHealth"], "maxHealth": ch["startingHealth"]},
		"b": Battle.enemy_combatant(enemy),
		"seed": 1,
	}, c)
	var state = Run.create_run(1, ch["id"], {"bundled": rivals}, c)
	if Err.failed() or fight == null or state == null:
		return {"ok": false, "line": "Self-check failed: " + str(Err.take())}
	var text := Save.serialize_run(state)
	var back := Save.deserialize_run(text, c)
	if not back["ok"] or Save.serialize_run(back["state"]) != text:
		return {"ok": false, "line": "Self-check failed: a saved run does not load back."}
	return {"ok": true, "line": "Rules OK: %d cards, %d characters, %d enemies, %d events, %d rivals, %d lessons; %s vs %s: %s at %.1fs; save round trip OK." % [
		c["cards"].size(), c["characters"].size(), c["enemies"].size(), events.size(), rivals.size(), tutorial["lessons"].size(),
		ch["name"], enemy["name"], "draw" if fight["winner"] == "draw" else ("won" if fight["winner"] == "a" else "lost"), fight["endMs"] / 1000.0,
	]}
