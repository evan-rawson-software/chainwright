## Run summary (src/ui/screens/summary.ts): victory or defeat, how far the run got, each floor of the
## climb, the fights won, what ended it, the final deck, the gold, the seed, and a new run. The share
## panel (run links: share_panel.gd), with "Share as rivals" to go to its name field.
extends "res://screens/screen.gd"

const CardView = preload("res://view/card_view.gd")
const RunView = preload("res://view/run_view.gd")
const FightRecap = preload("res://app/fight_recap.gd")
const SharePanel = preload("res://app/share_panel.gd")

const TEXT := {
	"title": "Run summary",
	"allCleared": "All %d floors cleared",
	"fell": "Fell on floor %d of %d",
	"wonAll": "%s climbed all %d floors and beat %s, the last boss. The run is won.",
	"wonOne": "%s beat the boss and cleared the floor.",
	"draw": "%s's run ended in a draw with %s, which counts as a loss.",
	"byRival": "%s's run was ended by %s, %s.",
	"by": "%s's run was ended by %s.",
	"anEnemy": "an enemy",
	"reached": "Reached",
	"fightsWon": "Fights won",
	"ofN": "%d of %d",
	"endedBy": "Ended by",
	"health": "Health at the end",
	"gold": "Gold",
	"seed": "Seed",
	"climb": "The climb",
	"floorState": "Floor %d · %s",
	"cleared": "Boss beaten",
	"endedHere": "The run ended here",
	"reachedState": "Reached",
	"notReached": "Not reached",
	"boss": "Boss: ",
	"fights": "%d of %d fight%s won",
	"noFights": "No fights",
	"finalDeck": "Final deck · %s",
	"newRun": "New run",
	"again": "Play this seed again",
	"share": "Share as rivals",
}

var _new: Button


func build() -> void:
	var run: Dictionary = app.run
	var s: Dictionary = RunView.run_summary(run, app.content)
	var several: bool = s["floors"].size() > 1
	var line := ""
	if s["victory"]:
		line = TEXT["wonAll"] % [s["character"], s["floors"].size(), s["lastBoss"]] if several else TEXT["wonOne"] % s["character"]
	elif s["draw"]:
		line = TEXT["draw"] % [s["character"], s["endedBy"]]
	elif s["endedByRival"] != null:
		line = TEXT["byRival"] % [s["character"], s["endedBy"], s["endedByRival"]]
	else:
		line = TEXT["by"] % [s["character"], s["endedBy"] if s["endedBy"] != null else TEXT["anEnemy"]]
	var b := page(app.header(TEXT["title"]))
	var recap := FightRecap.make(app)
	if recap != null:
		var tip = app.tip("afterFight")
		if tip != null:
			b.add_child(tip)
		b.add_child(recap)
	var box := UI.vbox([], T.S3)
	if several:
		box.add_child(UI.label((TEXT["allCleared"] % s["floors"].size() if s["victory"] else TEXT["fell"] % [run["floor"], s["floors"].size()]).to_upper(), "Eyebrow", false))
	var verdict := UI.label(s["verdict"], "Huge", false)
	verdict.add_theme_color_override("font_color", P.GOOD if s["victory"] else P.BAD_TEXT)
	box.add_child(verdict)
	box.add_child(UI.label(line, "Lead"))
	var facts := [[TEXT["reached"], s["reached"]], [TEXT["fightsWon"], TEXT["ofN"] % [s["fightsWon"], s["fightsFought"]]]]
	if s["endedBy"] != null:
		facts.append([TEXT["endedBy"], "%s%s%s" % [s["endedBy"], (", " + s["endedByRival"]) if s["endedByRival"] != null else "", (" (%s)" % s["endedAt"]) if s["endedAt"] != null else ""]])
	facts.append_array([[TEXT["health"], s["health"]], [TEXT["gold"], str(s["gold"])], [TEXT["seed"], str(s["seed"])]])
	var stats := UI.facts(facts)
	var top := UI.hbox([UI.expand(stats)], T.S5)
	if several:
		var climb := UI.vbox([UI.label(TEXT["climb"].to_upper(), "Eyebrow", false)], T.S2)
		for f: Dictionary in s["floors"]:
			climb.add_child(_floor_item(f, not s["victory"] and f["floor"] == run["floor"]))
		climb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		top.add_child(climb)
	box.add_child(top)
	box.add_child(UI.label((TEXT["finalDeck"] % s["deckLine"]).to_upper(), "Eyebrow", false))
	box.add_child(UI.deck_row(s["deck"], app.content))
	var names := PackedStringArray()
	for e in s["deck"]:
		names.append(CardView.name_with_marks(CardView.card_view(e, app.content)))
	box.add_child(UI.label(", ".join(names), "Small"))
	_new = UI.button(TEXT["newRun"], func() -> void: app.show_select(), "PrimaryButton", true)
	_new.name = "NewRun"
	var again := UI.button(TEXT["again"], _again, "", true)
	again.name = "Again"
	var actions := UI.hbox([_new, again], T.S3)
	var share := SharePanel.make(app)
	if share["focus"] != null:
		var sh := UI.button(TEXT["share"], share["focus"], "", true)
		sh.name = "ShareAsRivals"
		actions.add_child(sh)
	box.add_child(actions)
	var p := UI.panel(box)
	var sb := T.box(P.SLATE, P.GOOD.darkened(0.35) if s["victory"] else P.BAD.darkened(0.3), 1, 12, T.S5)
	sb.border_width_top = 4
	p.add_theme_stylebox_override("panel", sb)
	b.add_child(p)
	b.add_child(share["el"])
	Motion.lines([recap, p, share["el"]] if recap != null else [p, share["el"]], app)


func _floor_item(f: Dictionary, ended_here: bool) -> Control:
	var state: String = TEXT["cleared"] if f["cleared"] else (TEXT["endedHere"] if ended_here else (TEXT["reachedState"] if f["reached"] else TEXT["notReached"]))
	var head := UI.label(TEXT["floorState"] % [f["floor"], state], "Strong", false)
	if f["cleared"]:
		head.add_theme_color_override("font_color", P.GOOD)
	elif ended_here:
		head.add_theme_color_override("font_color", P.BAD_TEXT)
	elif not f["reached"]:
		head.add_theme_color_override("font_color", P.MUTED)
	var n: int = f["fightsFought"]
	return UI.vbox([
		head,
		UI.hbox([UI.label(TEXT["boss"], "Muted", false), UI.label(f["boss"], "", false)], 0),
		UI.label(TEXT["fights"] % [f["fightsWon"], n, "" if n == 1 else "s"] if f["reached"] else TEXT["noFights"], "Small", false),
	], 0)


## The web's link to the same seed: here it opens character select with the seed set.
func _again() -> void:
	app.pending_seed = app.run["seed"]
	app.show_select()


func first_focus() -> Control:
	return _new
