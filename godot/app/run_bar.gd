## The run's status bar (src/ui/runBar.ts): character, health, gold, floor and row, the floor's Rival
## nodes, the bonus and reload, the deck, fizzles, and the Open deck button. The words come from run_view.
extends RefCounted

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const UI = preload("res://app/ui.gd")
const Art = preload("res://app/art.gd")
const Run = preload("res://rules/run/run.gd")
const Fights = preload("res://rules/run/fights.gd")
const RunView = preload("res://view/run_view.gd")

const TEXT := {
	"health": "Health",
	"gold": "Gold",
	"rivals": "Rival nodes",
	"startsWith": "Every fight starts with ",
	"reload": "Reload ",
	"openDeck": "Open deck",
}


static func make(app: Node, open_deck: bool = true, health = null) -> PanelContainer:
	var run: Dictionary = app.run
	var c: Dictionary = app.content
	var ch: Dictionary = c["character_by_id"][run["characterId"]]
	var hp: int = run["health"] if health == null else health
	var fizzles = RunView.fizzle_flag(Run.deck_fizzles(run, c).size())
	var can_open: bool = open_deck and run["phase"] in Run.REORDER_PHASES
	var extras: Dictionary = RunView.extras_summary(run, c)
	var place: Dictionary = RunView.place_bar(run, c)
	var rival_nodes: int = 0 if run["phase"] == "draft" else Run.rival_node_counts(run)["nodes"]
	var name := UI.label(ch["name"], "Strong", false)
	name.add_theme_color_override("font_color", P.character(run["characterId"]))
	var who := UI.hbox([Art.make("character", run["characterId"], Vector2(34, 34)), UI.vbox([name, UI.label(ch["title"], "Small", false)], 0)], T.S2)
	var bar := UI.HealthBar.make(hp, run["maxHealth"], 12)
	bar.custom_minimum_size.x = 110
	# A flow: on a narrow window the bar takes a second line rather than squeezing anything.
	var row := UI.flow([who, UI.hbox([_kv(TEXT["health"], ""), bar, UI.label(RunView.health_line(hp, run["maxHealth"]), "Strong", false)], T.S2),
		_kv(TEXT["gold"], str(run["gold"])), _kv(place["label"], place["value"])])
	row.add_theme_constant_override("h_separation", T.S4)
	row.add_theme_constant_override("v_separation", T.S1)
	if rival_nodes > 0:
		row.add_child(_kv(TEXT["rivals"], str(rival_nodes)))
	if extras["bonus"] != null:
		row.add_child(_kv(TEXT["startsWith"].strip_edges(), extras["bonus"]))
	if extras["reload"] != null:
		row.add_child(_kv(TEXT["reload"].strip_edges(), extras["reload"]))
	var deck := UI.hbox([], T.S2)
	if fizzles != null:
		var f := UI.label(fizzles, "Bad", false)
		deck.add_child(UI.panel(f, "BadPanel"))
	var dl := UI.label(RunView.deck_line(run["deck"], c, Fights.player_extras(run, c)), "Muted", false)
	dl.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	deck.add_child(dl)
	if can_open:
		var b := UI.button(TEXT["openDeck"], func() -> void: app.show_deck())
		b.name = "OpenDeck"
		deck.add_child(b)
	deck.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(deck)
	for x in row.get_children():
		(x as Control).size_flags_vertical = Control.SIZE_SHRINK_CENTER
	var p := UI.panel(row, "Panel2")
	return p


static func _kv(k: String, v: String) -> HBoxContainer:
	var box := UI.hbox([UI.label(k, "Small", false)], T.S1)
	if v != "":
		box.add_child(UI.label(v, "Strong", false))
	return box
