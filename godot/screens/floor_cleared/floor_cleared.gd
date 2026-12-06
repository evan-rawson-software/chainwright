## Between floors (src/ui/screens/floorCleared.ts): the floor cleared, health restored (from what to
## what), the next floor's boss, what comes along, and a button to go on. Words from run_view.
extends "res://screens/screen.gd"

const RunView = preload("res://view/run_view.gd")
const RunBar = preload("res://app/run_bar.gd")

const TEXT := {
	"title": "Floor %d of %d cleared",
	"eyebrow": "Floor %d of %d",
	"verdict": "Floor cleared",
	"line": "You beat %s, the boss of floor %d. Your health is restored to full before you climb on.",
	"health": "Health",
	"fightsWon": "Fights won on floor %d",
	"next": "Next: floor %d of %d%s",
	"theLast": ", the last",
	"lastBoss": "The last boss: ",
	"itsBoss": "Its boss: ",
	"newMap": "A new map with its own enemies. You start at its first row and choose your first stop.%s",
	"beatToWin": " Beat its boss to win the run.",
	"carry": "Coming with you",
	"deck": "Your deck, in play order · %d card%s",
	"climb": "Climb to floor %d",
	"openDeck": "Open deck",
}

var _go: Button


func build() -> void:
	var run: Dictionary = app.run
	var v: Dictionary = RunView.floor_cleared_view(run, app.content)
	var b := page(app.header(TEXT["title"] % [v["floor"], v["floors"]]))
	var tip = app.tip("floorCleared")
	if tip != null:
		b.add_child(tip)
	b.add_child(RunBar.make(app, false))
	var verdict := UI.label(TEXT["verdict"], "Huge", false)
	verdict.add_theme_color_override("font_color", P.GOOD)
	var last: bool = v["nextIsLast"]
	var boss := UI.hbox([UI.label(TEXT["lastBoss"] if last else TEXT["itsBoss"], "Muted", false), UI.label(v["nextBoss"], "Title", false)], T.S1)
	var carries := UI.vbox([UI.label(TEXT["carry"].to_upper(), "Eyebrow", false)], T.S1)
	for c: String in v["carries"]:
		carries.add_child(UI.label("•  " + c))
	_go = UI.button(TEXT["climb"] % v["nextFloor"], _climb, "PrimaryButton", true)
	_go.set_meta("act", {"type": "nextFloor"})
	var open := UI.button(TEXT["openDeck"], func() -> void: app.show_deck(), "", true)
	open.name = "OpenDeck"
	var n: int = run["deck"].size()
	var left := UI.vbox([
		UI.label((TEXT["eyebrow"] % [v["floor"], v["floors"]]).to_upper(), "Eyebrow", false),
		verdict,
		UI.label(TEXT["line"] % [v["boss"], v["floor"]], "Lead"),
		UI.facts([[TEXT["health"], v["healthText"]], [TEXT["fightsWon"] % v["floor"], str(v["fightsWon"])]]),
		UI.hbox([_go, open], T.S3),
	], T.S3)
	var right := UI.vbox([
		UI.label((TEXT["next"] % [v["nextFloor"], v["floors"], TEXT["theLast"] if last else ""]).to_upper(), "Eyebrow", false),
		boss,
		UI.label(TEXT["newMap"] % (TEXT["beatToWin"] if last else ""), "Small"),
		carries,
	], T.S2)
	for x: Control in [left, right]:
		x.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	b.add_child(UI.panel(UI.vbox([
		UI.hbox([left, right], T.S5),
		UI.label((TEXT["deck"] % [n, "" if n == 1 else "s"]).to_upper(), "Eyebrow", false),
		UI.deck_row(run["deck"], app.content),
	], T.S4)))


func first_focus() -> Control:
	return _go


func _climb() -> void:
	if app.act({"type": "nextFloor"}):
		app.go()
