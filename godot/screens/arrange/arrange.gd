## Arrange deck (src/ui/screens/arrange.ts): reorder the deck, with the first-pass forecast. Every
## new order is saved to the run with reorderDeck, and Back returns to the screen for the run's phase.
## Input: a card is picked up (click and drag, or Enter / the gamepad's A), moved (the arrow keys,
## the d-pad), dropped (Enter / A, or letting go of the mouse) or put back (Escape / B); the move
## buttons and Alt + arrow keys move the selected card at once, as on the web.
extends "res://screens/screen.gd"

const Fights = preload("res://rules/run/fights.gd")
const Forecast = preload("res://rules/sim/forecast.gd")
const CardView = preload("res://view/card_view.gd")
const RunView = preload("res://view/run_view.gd")
const Format = preload("res://view/format.gd")
const ForecastView = preload("res://view/forecast_view.gd")
const Layout = preload("res://view/layout.gd")
const Tile = preload("res://app/card_tile.gd")

const TEXT := {
	"title": "Your deck",
	"back": {
		"encounter": "Back to the fight",
		"map": "Back to the map",
		"event": "Back to the event",
		"shop": "Back to the shop",
		"rest": "Back to the rest site",
		"reward": "Back to the reward",
		"floorCleared": "Back",
	},
	"backDefault": "Back",
	"lede": "Cards play left to right, then the deck reloads and starts again. Pick a card up and move it: drag it with the mouse, or select it and press Enter (the gamepad's A), move it with the arrow keys or the d-pad, and press Enter or A again to put it down (Escape or B puts it back). The move buttons, and Alt + arrow keys, move the selected card too. The new order is saved as you go and used in your next fight.",
	"cards": "%d card%s in play order%s",
	"scrolls": ". The row scrolls sideways to show them all.",
	"energyCurve": "Energy on the first pass",
	"selectedCard": "Selected card",
	"selectHint": "Select a card in the row to read it and move it.",
	"left": "Move left",
	"right": "Move right",
	"start": "Move to start",
	"end": "Move to end",
	"position": "Position %d of %d",
	"holding": "Holding %s: move it with the arrow keys or the d-pad, then put it down with Enter or A (Escape or B puts it back).",
	"forecast": "First pass forecast",
	"passLength": "Pass length",
	"fizzle": "Cards that fizzle",
	"ofN": "%d of %d",
	"conditions": "Conditions met",
	"noneInDeck": "None in deck",
	"energyAt": "Energy when pass 2 starts",
	"yourReload": "Your reload",
	"startsWith": "Every fight starts with",
	"foot": "The forecast covers your own cards only. You never see the enemy's deck before a fight.",
	"healthFoot": "It works out Bloodied and the health you are missing from %s, with what your own cards lose or heal on the pass. In a fight they change as you are hurt or healed.",
	"defeated": "Defeated before it",
	"hasNeeds": "Has %s, needs %s",
	"willFizzle": "WILL FIZZLE",
	"fizzles": "FIZZLES",
	"noteDefeated": "You would be defeated before this card",
	"noteFizzle": "Will fizzle on the first pass",
	"onFirstPass": "%s on the first pass",
	"echoNothing": "Nothing to repeat on the first pass",
	"firstPass": "On the first pass",
	"willTrigger": "Its conditional line will trigger.",
	"willRepeat": "It will repeat that card’s effect.",
	"curveFizzle": "%s energy here, %s needs %s",
	"banked": "%s banked when the deck restarts",
	"reload": "Reload",
	"reloadNote": "%s, then back to the first card",
}

const CURVE_H := 110.0
const MIN_CARD_PX := 30.0
const TILE_H := 168.0
const DRAG_THRESHOLD := 6.0

var _items := []  # [{key, card, tile}]
var _selected = null  # key
var _held = null  # {key, from, order: [keys]}
var _forecast: Dictionary
var _notes := []
var _extras: Dictionary
var _reload_ms := 0
var _px := 0.1
var _layout := {"cards": [], "reload": {"left": 0, "width": 0}, "width": 0}
var _row: Control
var _canvas: RowCanvas
var _track: ScrollContainer
var _row_hint: Label
var _sel_body: VBoxContainer
var _note_box: PanelContainer
var _pos: Label
var _moves := {}
var _summary: VBoxContainer
var _issues: VBoxContainer
var _back: Button
var _drag = null
## Microseconds the last forecast (forecast_pass + forecast_notes) took.
var last_forecast_us := 0


## The deck to arrange (the web's DeckSource), from the run unless set before build (Training's
## task): {title, deck, extras, reloadMs, summaryExtras: {reload, bonus}, action: Button, lede,
## save: Callable(deck) -> bool, on_change: Callable(forecast, deck) (optional), pre: [Control],
## cancel: Callable -> bool (optional)}.
var src: Dictionary = {}


## The run's deck: every new order is saved with reorderDeck; Back returns to the phase's screen.
func _run_source() -> Dictionary:
	var run: Dictionary = app.run
	var c: Dictionary = app.content
	var extras := Fights.player_extras(run, c).duplicate()
	extras["health"] = maxi(1, run["health"])
	extras["maxHealth"] = run["maxHealth"]
	var back := UI.button(TEXT["back"].get(run["phase"], TEXT["backDefault"]), func() -> void: app.go(), "PrimaryButton")
	return {
		"title": TEXT["title"],
		"deck": run["deck"],
		"extras": extras,
		"reloadMs": run["reloadMs"],
		"summaryExtras": RunView.extras_summary(run, c),
		"action": back,
		"lede": TEXT["lede"],
		"save": func(deck: Array) -> bool:
			if app.act({"type": "reorderDeck", "deck": deck}):
				return true
			app.show_deck()
			return false,
		"pre": [app.tip("arrange")],
		"cancel": func() -> bool:
			app.go()
			return true,
	}


func build() -> void:
	if src.is_empty():
		src = _run_source()
	var c: Dictionary = app.content
	_extras = src["extras"]
	_reload_ms = src["reloadMs"]
	var deck: Array = src["deck"]
	for key in deck.size():
		var card := CardView.card_view(deck[key], c)
		var t: Control = Tile.new()
		t.setup(card, true, true)
		t.picked.connect(_on_pick.bind(key))
		t.gui_input.connect(_tile_input.bind(key))
		_items.append({"key": key, "card": card, "tile": t})
	_back = src["action"]
	_back.name = "Back"
	var b := page(app.header(src["title"], null, _back))
	for x in src.get("pre", []):
		if x != null:
			b.add_child(x)
	b.add_child(UI.label(src["lede"], "Muted"))
	_row_hint = UI.label("", "Small", false)
	b.add_child(_row_hint)
	_canvas = RowCanvas.new()
	_canvas.screen = self
	_canvas.words = TEXT
	_canvas.tile_h = TILE_H
	_canvas.curve_h = CURVE_H
	_canvas.custom_minimum_size.y = TILE_H + 28 + CURVE_H
	_row = Control.new()
	_row.position = Vector2(0, 0)
	_canvas.add_child(_row)
	for it in _items:
		_row.add_child(it["tile"])
	_track = ScrollContainer.new()
	_track.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_track.custom_minimum_size.y = TILE_H + 28 + CURVE_H + 14
	_track.follow_focus = true
	_track.add_child(_canvas)
	b.add_child(UI.panel(_track, "Panel2"))
	# Selected card and forecast.
	_sel_body = UI.vbox()
	for k in ["left", "right", "start", "end"]:
		var mb := UI.button(TEXT[k], _move_selected.bind(k))
		_moves[k] = mb
	_pos = UI.label("", "Small", false)
	_note_box = PanelContainer.new()
	var sel := UI.vbox([UI.label(TEXT["selectedCard"].to_upper(), "Eyebrow", false), _sel_body,
		UI.hbox([_moves["left"], _moves["right"], _moves["start"], _moves["end"], _pos]), _note_box])
	var sel_panel := UI.panel(sel)
	sel_panel.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_summary = UI.vbox([], T.S1)
	_issues = UI.vbox([], T.S1)
	var fc := UI.vbox([UI.label(TEXT["forecast"].to_upper(), "Eyebrow", false), _summary, _issues, UI.label(TEXT["foot"], "Small")])
	if ForecastView.reads_health(deck, c):
		fc.add_child(UI.label(TEXT["healthFoot"] % ForecastView.forecast_health_words(_extras), "Small"))
	var fc_panel := UI.panel(fc)
	fc_panel.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	b.add_child(UI.hbox([sel_panel, fc_panel], T.S4))
	_recompute()
	_track.resized.connect(_relayout)


func first_focus() -> Control:
	return _back


func cancel() -> bool:
	if _held != null:
		_put_back()
		return true
	if src.has("cancel"):
		return src["cancel"].call()
	return false


# ----- forecast and layout --------------------------------------------------------------------

func _deck() -> Array:
	var out := []
	for it in _items:
		out.append(it["card"]["entry"])
	return out


func _cards() -> Array:
	var out := []
	for it in _items:
		out.append(it["card"])
	return out


func _index(key: int) -> int:
	for i in _items.size():
		if _items[i]["key"] == key:
			return i
	return -1


func _recompute() -> void:
	var t0 := Time.get_ticks_usec()
	_forecast = Forecast.forecast_pass(_deck(), _extras, app.content)
	_notes = ForecastView.forecast_notes(_cards(), _forecast, app.content, _extras)
	last_forecast_us = Time.get_ticks_usec() - t0
	for i in _items.size():
		var it: Dictionary = _items[i]
		var n: Dictionary = _notes[i]
		var t: Control = it["tile"]
		_row.move_child(t, i)
		t.set_state("fizzle", n["fizzle"] != null)
		t.set_state("selected", it["key"] == _selected)
		t.set_state("held", _held != null and it["key"] == _held["key"])
		if n["defeated"]:
			t.set_marker(TEXT["defeated"], "off")
		elif n["fizzle"] != null:
			t.set_marker(TEXT["hasNeeds"] % [Format.format_energy(n["fizzle"]["hadUnits"]), Format.energy_amount(n["fizzle"]["needUnits"])], "off")
		elif n["condition"] != null:
			t.set_marker(n["condition"]["label"], "on" if n["condition"]["met"] else "off")
		elif n["echo"] != null:
			t.set_marker(n["value"]["marker"] if n["value"] != null and not n["value"]["ok"] else n["echo"], "off" if n["why"] != null else "on")
		elif n["value"] != null:
			t.set_marker(n["value"]["marker"], "on" if n["value"]["ok"] else "off")
		else:
			t.set_marker("")
		t.tooltip_text = ""
		t.set_meta("label", ForecastView.tile_aria_label(i, _items.size(), it["card"], n, it["card"]["marks"]["label"]))
	_relayout()
	_render_selected()
	_render_summary()
	if src.has("on_change"):
		src["on_change"].call(_forecast, _deck())


func _relayout() -> void:
	var avail := maxf(320.0, _track.size.x - 8)
	var shortest := 1 << 30
	var durs := []
	for it in _items:
		shortest = mini(shortest, it["card"]["durationMs"])
		durs.append(it["card"]["durationMs"])
	_px = Layout.px_per_ms_with_minimum(avail, _forecast["passLengthMs"], shortest, MIN_CARD_PX)
	_layout = Layout.layout_row(durs, _reload_ms, _px)
	for i in _items.size():
		var t: Control = _items[i]["tile"]
		var box: Dictionary = _layout["cards"][i]
		if _drag != null and _drag["key"] == _items[i]["key"] and _drag["dragging"]:
			continue
		t.set_box(box["left"], box["width"], TILE_H)
		t.position.y = 0
		t.set_flag((TEXT["willFizzle"] if box["width"] >= 150 else TEXT["fizzles"]) if _notes[i]["fizzle"] != null else "")
	_canvas.custom_minimum_size.x = _layout["width"] + 2
	var n := _items.size()
	_row_hint.text = TEXT["cards"] % [n, "" if n == 1 else "s", TEXT["scrolls"] if _layout["width"] > avail + 1 else "."]
	_canvas.queue_redraw()


func _render_selected() -> void:
	for x in _sel_body.get_children():
		_sel_body.remove_child(x)
		x.queue_free()
	for x in _note_box.get_children():
		_note_box.remove_child(x)
		x.queue_free()
	var i: int = -1 if _selected == null else _index(_selected)
	if i < 0:
		_sel_body.add_child(UI.label(TEXT["selectHint"], "Muted"))
		_note_box.hide()
		for k in _moves:
			(_moves[k] as Button).disabled = true
		_pos.text = ""
		return
	var it: Dictionary = _items[i]
	var n: Dictionary = _notes[i]
	_sel_body.add_child(UI.card_detail(it["card"]))
	if _held != null:
		_sel_body.add_child(UI.label(TEXT["holding"] % it["card"]["name"], "Good"))
	_moves["left"].disabled = i == 0
	_moves["start"].disabled = i == 0
	_moves["right"].disabled = i == _items.size() - 1
	_moves["end"].disabled = i == _items.size() - 1
	_pos.text = TEXT["position"] % [i + 1, _items.size()]
	if n["why"] != null:
		var title := ""
		if n["defeated"]:
			title = TEXT["noteDefeated"]
		elif n["fizzle"] != null:
			title = TEXT["noteFizzle"]
		elif n["condition"] != null and not n["condition"]["met"]:
			title = TEXT["onFirstPass"] % n["condition"]["label"]
		elif n["value"] != null and not n["value"]["ok"]:
			title = n["value"]["label"]
		elif n["echo"] != null:
			title = TEXT["echoNothing"] if n["echo"] == "Echoes nothing" else n["echo"]
		else:
			title = TEXT["firstPass"]
		_note_box.theme_type_variation = "BadPanel"
		_note_box.add_child(UI.vbox([UI.label(title, "Bad"), UI.label(n["why"])], T.S1))
		_note_box.show()
	elif (n["condition"] != null and n["condition"]["met"]) or (n["echo"] != null and n["why"] == null) or (n["value"] != null and n["value"]["ok"]):
		var title := ""
		var text := ""
		if n["condition"] != null and n["condition"]["met"]:
			title = TEXT["onFirstPass"] % n["condition"]["label"]
			text = TEXT["willTrigger"]
		elif n["echo"] != null:
			title = n["echo"]
			text = TEXT["willRepeat"]
		else:
			title = n["value"]["label"]
			text = n["value"]["detail"]
		var box := UI.vbox([UI.label(title, "Good"), UI.label(text)], T.S1)
		if ((n["condition"] != null and n["condition"]["met"]) or n["echo"] != null) and n["value"] != null and n["value"]["ok"]:
			box.add_child(UI.label(n["value"]["detail"]))
		_note_box.theme_type_variation = "GoodPanel"
		_note_box.add_child(box)
		_note_box.show()
	else:
		_note_box.hide()


func _render_summary() -> void:
	for x in _summary.get_children() + _issues.get_children():
		x.get_parent().remove_child(x)
		x.queue_free()
	var cards := _cards()
	var s: Dictionary = ForecastView.forecast_summary(cards, _forecast)
	var extras: Dictionary = src["summaryExtras"]
	var rows := [
		[TEXT["passLength"], s["passLabel"]],
		[TEXT["fizzle"], TEXT["ofN"] % [s["fizzles"], s["cards"]], s["fizzles"] > 0],
		[TEXT["conditions"], TEXT["ofN"] % [s["conditionsMet"], s["conditionsTotal"]] if s["conditionsTotal"] > 0 else TEXT["noneInDeck"]],
		[TEXT["energyAt"], Format.format_energy(s["energyAtNextPass"])],
	]
	if extras["reload"] != null:
		rows.append([TEXT["yourReload"], extras["reload"]])
	if extras["bonus"] != null:
		rows.append([TEXT["startsWith"], extras["bonus"]])
	_summary.add_child(UI.facts(rows))
	for i in _notes.size():
		var n: Dictionary = _notes[i]
		if n["why"] != null:
			var l := UI.card_text("[b]%s: [/b]%s" % [cards[i]["name"], n["why"]], T.SIZE_SMALL)
			l.text = "[b]%s: [/b]%s" % [(cards[i]["name"] as String).replace("[", "[lb]"), (n["why"] as String).replace("[", "[lb]")]
			_issues.add_child(l)


# ----- selecting and moving -------------------------------------------------------------------

func _select(key, focus: bool = false) -> void:
	_selected = key
	for it in _items:
		(it["tile"] as Control).set_state("selected", it["key"] == key)
	_render_selected()
	if focus and key != null:
		var t: Control = _items[_index(key)]["tile"]
		t.grab_focus()


func _on_pick(key: int) -> void:
	if _drag != null and _drag.get("moved", false):
		return
	if _held != null:
		_drop()
		return
	if _selected == key and Input.is_action_pressed("ui_accept"):
		_pick_up(key)
		return
	_select(key)
	if Input.is_action_pressed("ui_accept"):
		_pick_up(key)


func _pick_up(key: int) -> void:
	var order := []
	for it in _items:
		order.append(it["key"])
	_held = {"key": key, "from": _index(key), "order": order}
	_select(key)
	(_items[_index(key)]["tile"] as Control).set_state("held", true)


## Put the held card down where it is now: the order is saved.
func _drop() -> void:
	if _held == null:
		return
	var key: int = _held["key"]
	var moved: bool = _index(key) != _held["from"]
	_held = null
	(_items[_index(key)]["tile"] as Control).set_state("held", false)
	if moved:
		_commit()
	_render_selected()


## Put the held card back where it was picked up.
func _put_back() -> void:
	if _held == null:
		return
	var key: int = _held["key"]
	var order: Array = _held["order"]
	_held = null
	var by_key := {}
	for it in _items:
		by_key[it["key"]] = it
	_items = []
	for k in order:
		_items.append(by_key[k])
	(_items[_index(key)]["tile"] as Control).set_state("held", false)
	_recompute()
	_select(key, true)


## Move a card to `to` (preview while held; saved otherwise).
func _move_to(key: int, to: int, focus: bool, save: bool) -> void:
	var from := _index(key)
	if from < 0 or to == from or to < 0 or to >= _items.size():
		return
	_items = Layout.move_item(_items, from, to)
	_selected = key
	if save and not _commit():
		return
	_recompute()
	if focus:
		(_items[to]["tile"] as Control).grab_focus()


func _move_selected(where: String) -> void:
	if _selected == null:
		return
	var i := _index(_selected)
	var to: int = {"left": i - 1, "right": i + 1, "start": 0, "end": _items.size() - 1}[where]
	_move_to(_selected, to, false, true)


## Keep the order shown (the run saves it). False when the source refused it (it then shows what is true).
func _commit() -> bool:
	return src["save"].call(_deck())


func _tile_input(e: InputEvent, key: int) -> void:
	var i := _index(key)
	if e is InputEventMouseButton and e.button_index == MOUSE_BUTTON_LEFT:
		if e.pressed:
			_drag = {"key": key, "x": e.global_position.x, "from": i, "dragging": false, "moved": false, "to": i}
		elif _drag != null:
			var d: Dictionary = _drag
			_drag = null
			if d["dragging"]:
				_items[_index(key)]["tile"].set_state("lifted", false)
				if d["to"] != d["from"]:
					_items = Layout.move_item(_items, _index(key), d["to"])
					_commit()
				_recompute()
				_select(key, true)
		return
	if e is InputEventMouseMotion and _drag != null and _drag["key"] == key:
		var dx: float = e.global_position.x - _drag["x"]
		if not _drag["dragging"]:
			if absf(dx) < DRAG_THRESHOLD:
				return
			_drag["dragging"] = true
			_drag["moved"] = true
			_select(key)
			(_items[i]["tile"] as Control).set_state("lifted", true)
		var origin: Dictionary = _layout["cards"][_drag["from"]]
		var x := clampf(origin["left"] + dx, -origin["width"] / 2.0, _layout["reload"]["left"] - origin["width"] / 2.0)
		var t: Control = _items[i]["tile"]
		t.position.x = x
		var centers := []
		for bx: Dictionary in _layout["cards"]:
			centers.append(bx["left"] + bx["width"] / 2.0)
		var to := Layout.drop_index(centers, _drag["from"], x + origin["width"] / 2.0)
		if to != _drag["to"]:
			_drag["to"] = to
			_preview(key, to)
		return
	if not (e is InputEventKey or e is InputEventJoypadButton or e is InputEventJoypadMotion):
		return
	var modifier: bool = e is InputEventKey and (e.alt_pressed or e.shift_pressed)
	var dir := 0
	if e.is_action_pressed("ui_left", true):
		dir = -1
	elif e.is_action_pressed("ui_right", true):
		dir = 1
	var home: bool = e is InputEventKey and e.pressed and e.keycode == KEY_HOME
	var end: bool = e is InputEventKey and e.pressed and e.keycode == KEY_END
	if dir != 0 or home or end:
		var to: int = (0 if home else _items.size() - 1) if (home or end) else i + dir
		if _held != null and _held["key"] == key:
			_move_to(key, clampi(to, 0, _items.size() - 1), true, false)
		elif modifier:
			_move_to(key, clampi(to, 0, _items.size() - 1), true, true)
		elif to >= 0 and to < _items.size():
			_select(_items[to]["key"], true)
		accept_event_on(e)
	elif e.is_action_pressed("ui_up") or e.is_action_pressed("ui_down"):
		if _held != null:
			accept_event_on(e)


func accept_event_on(_e: InputEvent) -> void:
	get_viewport().set_input_as_handled()


func _preview(key: int, to: int) -> void:
	var from := _index(key)
	var order := Layout.move_item(_items, from, to)
	var durs := []
	for it in order:
		durs.append(it["card"]["durationMs"])
	var lay := Layout.layout_row(durs, _reload_ms, _px)
	for k in order.size():
		if order[k]["key"] != key:
			(order[k]["tile"] as Control).position.x = lay["cards"][k]["left"]


## The row's background: the reload segment and the first pass's energy curve.
class RowCanvas extends Control:
	const P = preload("res://app/palette.gd")
	const Format = preload("res://view/format.gd")
	const Layout = preload("res://view/layout.gd")
	var screen: Node
	var words: Dictionary
	var tile_h := 0.0
	var curve_h := 0.0

	func _draw() -> void:
		var s: Node = screen
		var lay: Dictionary = s._layout
		var font := get_theme_default_font()
		var th := tile_h
		var rl: Dictionary = lay["reload"]
		var rr := Rect2(Vector2(rl["left"] + 1, 0), Vector2(maxf(0, rl["width"] - 2), th))
		var sb := StyleBoxFlat.new()
		sb.bg_color = Color("#1b1f28")
		sb.border_color = P.LINE
		sb.set_border_width_all(1)
		sb.set_corner_radius_all(6)
		draw_style_box(sb, rr)
		draw_string(font, rr.position + Vector2(8, 20), words["reload"], HORIZONTAL_ALIGNMENT_LEFT, rr.size.x - 12, 13, P.SOFT)
		draw_string(font, rr.position + Vector2(8, 40), words["reloadNote"] % Format.format_seconds(s._reload_ms), HORIZONTAL_ALIGNMENT_LEFT, rr.size.x - 12, 11, P.MUTED)
		# The curve.
		var top := th + 28
		var h := curve_h
		draw_string(font, Vector2(0, top - 8), (words["energyCurve"] as String).to_upper(), HORIZONTAL_ALIGNMENT_LEFT, -1, 11, P.MUTED)
		var f: Dictionary = s._forecast
		var max_units := 1000.0
		for p: Dictionary in f["energyCurve"]:
			max_units = maxf(max_units, p["energy"])
		max_units *= 1.3
		var base := top + Layout.energy_y(0, h, max_units)
		var w: float = lay["width"]
		draw_line(Vector2(0, base), Vector2(w, base), P.LINE, 1.0)
		for k in range(1, lay["cards"].size()):
			var x: float = lay["cards"][k]["left"]
			draw_line(Vector2(x, top), Vector2(x, base), P.GRID, 1.0)
		draw_line(Vector2(rl["left"], top), Vector2(rl["left"], base), P.GRID, 1.0)
		var pts := PackedVector2Array()
		for p: Dictionary in f["energyCurve"]:
			pts.append(Vector2(p["t"] * s._px, top + Layout.energy_y(p["energy"], h, max_units)))
		if pts.size() > 1:
			draw_polyline(pts, P.ENERGY, 2.0, true)
		var start: Dictionary = f["energyCurve"][0]
		draw_string(font, Vector2(6, maxf(top + 14, top + Layout.energy_y(start["energy"], h, max_units) - 8)), Format.format_energy(start["energy"]), HORIZONTAL_ALIGNMENT_LEFT, -1, 12, P.ENERGY)
		var labelled := false
		for i in f["cards"].size():
			var fc: Dictionary = f["cards"][i]
			if not fc["fizzles"]:
				continue
			var x: float = fc["startMs"] * s._px
			var y := top + Layout.energy_y(fc["energyAvailable"], h, max_units)
			draw_circle(Vector2(x, y), 5, P.BAD)
			if not labelled:
				labelled = true
				var n: Dictionary = s._notes[i]
				var text: String = words["curveFizzle"] % [Format.format_energy(fc["energyAvailable"]), s._items[i]["card"]["name"], Format.format_energy(n["fizzle"]["needUnits"])]
				var tw := font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, 12).x
				var near_end := x > w * 0.55
				draw_string(font, Vector2(x - 10 - tw if near_end else x + 10, maxf(top + 14, y - 12)), text, HORIZONTAL_ALIGNMENT_LEFT, -1, 12, P.BAD_TEXT)
		var end_y := top + Layout.energy_y(f["energyAtNextPass"], h, max_units)
		var bt: String = words["banked"] % Format.format_energy(f["energyAtNextPass"])
		var bw := font.get_string_size(bt, HORIZONTAL_ALIGNMENT_LEFT, -1, 12).x
		draw_string(font, Vector2(w - 6 - bw, maxf(top + 14, end_y - 10)), bt, HORIZONTAL_ALIGNMENT_LEFT, -1, 12, P.SOFT)
