## Before a fight (src/ui/screens/encounter.ts): the last chance to look at or reorder the deck. The
## enemy stays unknown until the fight starts; starting it fixes the result.
extends "res://screens/screen.gd"

const Run = preload("res://rules/run/run.gd")
const MapGen = preload("res://rules/run/map.gd")
const RunView = preload("res://view/run_view.gd")
const CardView = preload("res://view/card_view.gd")
const MapLayout = preload("res://view/map_layout.gd")
const RunBar = preload("res://app/run_bar.gd")

const TEXT := {
	"floorOf": "Floor %d of %d · ",
	"lastBoss": "The last boss",
	"theBoss": "The boss",
	"heading": "%s, row %d of %d",
	"elite": "Elite fight",
	"rival": "Rival fight",
	"fight": "Fight",
	"bossLead": "%s waits at the top of %s. %s",
	"theLastFloor": "the last floor",
	"floorNofM": "floor %d of %d",
	"theFloor": "the floor",
	"winRun": "Beat it to win the run.",
	"climb": "Beat it to clear the floor and climb to floor %d, with your health restored to full.",
	"eliteLead": "A tougher enemy waits here, and it may start with a bonus. You find out who when the fight starts.",
	"fightLead": "An enemy waits here. You find out who when the fight starts.",
	"rivalTag": "Rival node",
	"locked": "Your deck fights in the order it is in now. Once the fight starts, the order is locked in and the result is fixed.",
	"fizzles": "%s on the first pass: %s. Open the deck to see why.",
	"position": "%s (position %d)",
	"deck": "Your deck, in play order",
	"openDeck": "Open deck",
	"fightBoss": "Fight the boss",
	"start": "Start the fight",
}

var _start: Button


func build() -> void:
	var run: Dictionary = app.run
	var c: Dictionary = app.content
	var node: Dictionary = Run.current_node(run)
	var is_boss: bool = node["type"] == "boss"
	var boss: Dictionary = Run.boss_of(run, c)
	var floors := Run.floor_count(c)
	var last_floor: bool = run["floor"] >= floors
	var heading := ""
	var lead := ""
	if is_boss:
		heading = "%s: %s" % [TEXT["lastBoss"] if floors > 1 and last_floor else TEXT["theBoss"], boss["name"]]
		var where: String = (TEXT["theLastFloor"] if last_floor else TEXT["floorNofM"] % [run["floor"], floors]) if floors > 1 else TEXT["theFloor"]
		lead = TEXT["bossLead"] % [boss["name"], where, TEXT["winRun"] if last_floor else TEXT["climb"] % (run["floor"] + 1)]
	else:
		var kind: String = TEXT["elite"] if node["type"] == "elite" else (TEXT["rival"] if node["type"] == "rival" else TEXT["fight"])
		heading = TEXT["heading"] % [kind, node["row"], run["map"]["rows"]]
		lead = TEXT["eliteLead"] if node["type"] == "elite" else (MapGen.NODE_TYPE_INFO["rival"]["description"] if node["type"] == "rival" else TEXT["fightLead"])
	var fizzles: Array = Run.deck_fizzles(run, c)
	var flag = RunView.fizzle_flag(fizzles.size())
	var type_name := MapLayout.node_type_name(node["type"])
	var title: String = (TEXT["floorOf"] % [run["floor"], floors] if floors > 1 else "") + type_name.substr(0, 1).to_upper() + type_name.substr(1)
	var b := page(app.header(title))
	var tip = app.tip("encounter")
	if tip != null:
		b.add_child(tip)
	b.add_child(RunBar.make(app, false))
	var box := UI.vbox([], T.S3)
	if node["type"] == "rival":
		var tag := UI.label(TEXT["rivalTag"].to_upper(), "Eyebrow", false)
		tag.add_theme_color_override("font_color", P.node_colors("rival")[2])
		box.add_child(tag)
	box.add_child(UI.label(heading, "Heading"))
	box.add_child(UI.label(lead, "Lead"))
	box.add_child(UI.label(TEXT["locked"], "Muted"))
	if flag != null:
		var names := PackedStringArray()
		for slot: int in fizzles:
			names.append(TEXT["position"] % [CardView.name_with_marks(CardView.card_view(run["deck"][slot], c)), slot + 1])
		box.add_child(UI.label(TEXT["fizzles"] % [flag, ", ".join(names)], "Bad"))
	var open := UI.button(TEXT["openDeck"], func() -> void: app.show_deck(), "", true)
	open.name = "OpenDeck"
	_start = UI.button(TEXT["fightBoss"] if is_boss else TEXT["start"], _start_fight, "FightButton", true)
	_start.name = "Start"
	_start.set_meta("act", {"type": "startFight"})
	box.add_child(UI.hbox([open, _start]))
	box.add_child(UI.label(TEXT["deck"].to_upper(), "Eyebrow", false))
	box.add_child(UI.deck_row(run["deck"], c, [], fizzles))
	b.add_child(UI.panel(box))


func _start_fight() -> void:
	if app.act({"type": "startFight"}):
		app.go()


func first_focus() -> Control:
	return _start
