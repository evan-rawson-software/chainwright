## Character select (src/ui/screens/select.ts): every character, their identity, and a look at their
## card pools. (The Training offer above the characters arrives with Training, Stage 10B.)
extends "res://screens/screen.gd"

const Run = preload("res://rules/run/run.gd")
const RunView = preload("res://view/run_view.gd")
const CardView = preload("res://view/card_view.gd")
const Art = preload("res://app/art.gd")

const TEXT := {
	"title": "Choose a character",
	"back": "Back to my saved run",
	"lede": "Draft six cards, put them in order, then %s Your deck fights on its own and cards always play in the order you set, so the game is building a chain that works. Health carries from fight to fight, and one loss ends the run.",
	"warn": "Choosing a character starts a new run and replaces your saved one.",
	"stats": "%d health · %d cards of their own",
	"play": "Play as %s",
	"see": "See %s's cards",
	"hide": "Hide cards",
	"pool": "%s's cards",
	"count": "%d cards",
	"neutral": "Drafts also offer %d neutral cards that every character shares: basics, energy and setups.",
	"showNeutral": "Show the %d neutral cards",
	"hideNeutral": "Hide the neutral cards",
}

var _toggles := {}
var _open := ""
var _pool: PanelContainer
var _first: Button


func build() -> void:
	var saved = app.run if app.run != null and app.run["phase"] != "over" else null
	var right: Control = null
	if saved != null:
		right = UI.button(TEXT["back"], func() -> void: app.show_title())
	var b := page(app.header(TEXT["title"], null, right))
	b.add_child(UI.label(TEXT["lede"] % RunView.climb_words(Run.floor_count(app.content)), "Lead"))
	if saved != null:
		b.add_child(UI.label(TEXT["warn"], "Bad"))
	var grid := GridContainer.new()
	grid.columns = 3
	grid.add_theme_constant_override("h_separation", T.S3)
	grid.add_theme_constant_override("v_separation", T.S3)
	for ch: Dictionary in app.content["characters"]:
		grid.add_child(_character(ch))
	b.add_child(grid)
	_pool = PanelContainer.new()
	_pool.hide()
	b.add_child(_pool)


func _own_cards(id: String) -> Array:
	var out := []
	for c: Dictionary in app.content["cards"]:
		if c["owner"] == id:
			out.append(c)
	return out


func _character(ch: Dictionary) -> Control:
	var id: String = ch["id"]
	var name := UI.label(ch["name"], "Title", false)
	name.add_theme_color_override("font_color", P.character(id))
	var head := UI.hbox([Art.make("character", id, Vector2(52, 52)), UI.vbox([name, UI.label(ch["title"], "Muted", false)], 0)])
	var play := UI.button(TEXT["play"] % ch["name"], func() -> void: app.new_run(id), "PrimaryButton")
	play.set_meta("act", {"newRun": id})
	if _first == null:
		_first = play
	var see := UI.button(TEXT["see"] % ch["name"], _toggle_pool.bind(ch), "GhostButton")
	_toggles[id] = see
	var box := UI.vbox([head, UI.label(ch["identity"]), UI.label(TEXT["stats"] % [ch["startingHealth"], _own_cards(id).size()], "Small"), UI.spacer(false), UI.hbox([play, see])], T.S2)
	var p := UI.panel(box)
	p.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var sb := T.box(P.SLATE, P.LINE, 1, 10, T.S4)
	sb.border_width_top = 3
	sb.border_color = P.character(id).darkened(0.2)
	p.add_theme_stylebox_override("panel", sb)
	return p


func _toggle_pool(ch: Dictionary) -> void:
	var id: String = ch["id"]
	_open = "" if _open == id else id
	for k in _toggles:
		var c: Dictionary = app.content["character_by_id"][k]
		(_toggles[k] as Button).text = TEXT["hide"] if k == _open else TEXT["see"] % c["name"]
	for c in _pool.get_children():
		c.queue_free()
	_pool.visible = _open != ""
	if _open == "":
		return
	var own := _own_cards(id)
	var neutral := _own_cards("neutral")
	var grid := _card_grid(own)
	var neutral_grid := _card_grid(neutral)
	neutral_grid.hide()
	var toggle := UI.button(TEXT["showNeutral"] % neutral.size(), func() -> void: pass, "GhostButton")
	toggle.pressed.connect(func() -> void:
		neutral_grid.visible = not neutral_grid.visible
		toggle.text = TEXT["hideNeutral"] if neutral_grid.visible else TEXT["showNeutral"] % neutral.size())
	_pool.add_child(UI.vbox([
		UI.hbox([UI.expand(UI.label(TEXT["pool"] % ch["name"], "Title", false)), UI.label(TEXT["count"] % own.size(), "Muted", false)]),
		grid,
		UI.hbox([UI.expand(UI.label(TEXT["neutral"] % neutral.size())), toggle]),
		neutral_grid,
	]))


func _card_grid(cards: Array) -> GridContainer:
	var g := GridContainer.new()
	g.columns = 4
	g.add_theme_constant_override("h_separation", T.S3)
	g.add_theme_constant_override("v_separation", T.S3)
	for c: Dictionary in cards:
		g.add_child(UI.full_card(CardView.card_view(c["id"], app.content), {"size": "small"}))
	return g


func first_focus() -> Control:
	return _first


func cancel() -> bool:
	if app.run != null and app.run["phase"] != "over":
		app.show_title()
		return true
	return false
