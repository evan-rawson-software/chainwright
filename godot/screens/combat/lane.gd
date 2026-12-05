## One side's deck row in the fight (src/ui/screens/combat.ts makeLane): the tiles at the shared
## time scale, the reload segment, the playhead with "Pass n · t", and the floating labels shown
## when the effects are off. A long deck's row scrolls inside its own box and follows the playhead.
extends VBoxContainer

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const Tile = preload("res://app/card_tile.gd")
const Deck = preload("res://rules/sim/deck.gd")
const CardView = preload("res://view/card_view.gd")
const Format = preload("res://view/format.gd")
const Layout = preload("res://view/layout.gd")

const TILE_H := 66.0
const HAND_SCROLL_MS := 2500
const FLOAT_MS := 1100.0

signal pointed(side: String, slot, how: String)

var side := "a"
var deck: Array = []
var tiles: Array = []
var by_pass: Array = []
var reload_ms := 0
var px := 0.1
var lay: Dictionary = {"cards": [], "reload": {"left": 0, "width": 0}, "width": 0}
var reload_active := false
var head_x := 0.0
var head_label := ""
var floats := []  # [{text, tone, x, row, born}]
var words: Dictionary
var scroller: ScrollContainer
var track: Control
var overlay: Overlay
var _states := []
var _set_left := 0
var _hand_scroll_at := -100000


func setup(s: String, result: Dictionary, content: Dictionary, w: Dictionary) -> void:
	side = s
	words = w
	add_theme_constant_override("separation", 0)
	for e in result["input"][s]["deck"]:
		deck.append(CardView.card_view(e, content))
	by_pass = Layout.plays_by_pass(result["schedule"][s]["plays"])
	reload_ms = Deck.reload_ms_of(result["input"][s], content)
	var box := Control.new()
	box.custom_minimum_size.y = TILE_H + 22
	box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	add_child(box)
	scroller = ScrollContainer.new()
	scroller.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroller.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_SHOW_NEVER
	scroller.set_anchors_preset(Control.PRESET_FULL_RECT)
	scroller.offset_top = 20
	box.add_child(scroller)
	track = TrackBg.new()
	track.lane = self
	track.custom_minimum_size.y = TILE_H
	scroller.add_child(track)
	for slot in deck.size():
		var t: Control = Tile.new()
		t.setup(deck[slot], true)
		t.pointed.connect(func(on: bool, how: String) -> void: pointed.emit(side, slot if on else null, how))
		t.picked.connect(func() -> void: pointed.emit(side, slot, "pin"))
		t.set_meta("slot", slot)
		track.add_child(t)
		tiles.append(t)
		_states.append("")
	overlay = Overlay.new()
	overlay.lane = self
	overlay.set_anchors_preset(Control.PRESET_FULL_RECT)
	overlay.mouse_filter = Control.MOUSE_FILTER_IGNORE
	box.add_child(overlay)
	scroller.get_h_scroll_bar().value_changed.connect(func(v: float) -> void:
		if absf(v - _set_left) > 1:
			_hand_scroll_at = Time.get_ticks_msec())


func play_at(pass_n: int, slot: int):
	if pass_n - 1 < 0 or pass_n - 1 >= by_pass.size():
		return null
	var row: Array = by_pass[pass_n - 1]
	return row[slot] if slot < row.size() else null


func layout(px_per_ms: float) -> void:
	px = px_per_ms
	var durs := []
	for c: Dictionary in deck:
		durs.append(c["durationMs"])
	lay = Layout.layout_row(durs, reload_ms, px)
	track.custom_minimum_size.x = lay["width"]
	for i in tiles.size():
		(tiles[i] as Control).set_box(lay["cards"][i]["left"], lay["cards"][i]["width"], TILE_H)
	for i in _states.size():
		_states[i] = ""
	track.queue_redraw()


## Show the side at the state v (battle.gd state_at's side view).
func update(v: Dictionary) -> void:
	var pass_n: int = v["position"]["pass"]
	var plays: Array = by_pass[pass_n - 1] if pass_n - 1 < by_pass.size() else []
	for slot in tiles.size():
		var t: Control = tiles[slot]
		var p = plays[slot] if slot < plays.size() else null
		var triggered: bool = p != null and p["index"] < v["playsTriggered"]
		var state := "up" if not triggered else ("fz" if p["fizzled"] else "done")
		var key := "%s:%s" % [state, t.density]
		if _states[slot] == key:
			continue
		_states[slot] = key
		t.set_state("done", state != "up")
		t.set_state("fizzled", state == "fz")
		if state == "fz":
			var need = 1 if t.card["cost"] is String else t.card["cost"]
			t.set_header(words["fizzledNeeded"] % [need, Format.format_energy(p["energyBefore"])] if t.density == "full" and t.size.x >= 200 else words["fizzled"])
		else:
			t.set_header(Format.type_label(t.card["type"]))
		var status: String = words["upcoming"] if state == "up" else (words["fizzledWord"] if state == "fz" else words["triggered"])
		t.set_meta("label", "%s, %s, %s%s" % [t.card["name"], Format.type_label(t.card["type"]), status, (". " + t.card["marks"]["label"]) if t.card["marks"]["label"] != "" else ""])
	var in_reload: bool = v["position"]["phase"] == "reload"
	if in_reload != reload_active:
		reload_active = in_reload
		track.queue_redraw()
	head_x = v["position"]["passElapsedMs"] * px
	var view := scroller.size.x
	if lay["width"] > view and Time.get_ticks_msec() - _hand_scroll_at > HAND_SCROLL_MS:
		var target := Layout.follow_scroll(head_x, scroller.scroll_horizontal, view, lay["width"])
		if absf(target - scroller.scroll_horizontal) > 1:
			_set_left = int(target)
			scroller.scroll_horizontal = int(target)
	head_label = words["passAt"] % [pass_n, Format.format_seconds(v["position"]["passElapsedMs"])]
	overlay.queue_redraw()


## Floating labels (effects off): placed at the playhead, in the first free row.
func add_floats(labels: Array, now_ms: float) -> void:
	var rows := 2
	for l: Dictionary in labels:
		var taken := {}
		for f: Dictionary in floats:
			taken[f["row"]] = true
		var i := 0
		while i < rows and taken.has(i):
			i += 1
		if i >= rows:
			i = floats[0]["row"]
			floats.remove_at(0)
		floats.append({"text": l["text"], "tone": l["tone"], "x": head_x - scroller.scroll_horizontal, "row": i, "born": now_ms})


func tick_floats(now_ms: float) -> void:
	var k := floats.size() - 1
	while k >= 0:
		if now_ms - floats[k]["born"] > FLOAT_MS:
			floats.remove_at(k)
		k -= 1
	if not floats.is_empty():
		overlay.queue_redraw()


## Bring a card into its row's view (a coach step pointing at it); the row then holds still a while.
func scroll_to_slot(slot: int) -> void:
	if slot < 0 or slot >= lay["cards"].size():
		return
	var box: Dictionary = lay["cards"][slot]
	var view := scroller.size.x
	var left := scroller.scroll_horizontal
	var want := left
	if box["left"] < left:
		want = int(box["left"])
	elif box["left"] + box["width"] > left + view:
		want = int(box["left"] + box["width"] - view)
	if want != left:
		scroller.scroll_horizontal = want
		_hand_scroll_at = Time.get_ticks_msec()


## A tile's rectangle in the lane's coordinates (for the effects layer).
func tile_rect(slot: int) -> Rect2:
	if slot < 0 or slot >= tiles.size():
		return Rect2()
	var t: Control = tiles[slot]
	return Rect2(t.global_position, t.size)


func reload_rect() -> Rect2:
	return Rect2(track.global_position + Vector2(lay["reload"]["left"], 0), Vector2(lay["reload"]["width"], TILE_H))


class TrackBg extends Control:
	const P = preload("res://app/palette.gd")
	const Format = preload("res://view/format.gd")
	var lane: Node

	func _draw() -> void:
		var r: Dictionary = lane.lay["reload"]
		var rect := Rect2(Vector2(r["left"] + 1, 0), Vector2(maxf(0, r["width"] - 2), size.y))
		var sb := StyleBoxFlat.new()
		sb.bg_color = Color("#2a2a1c") if lane.reload_active else P.SLATE
		sb.border_color = P.ENERGY.darkened(0.3) if lane.reload_active else P.LINE
		sb.set_border_width_all(1)
		sb.set_corner_radius_all(6)
		draw_style_box(sb, rect)
		var font := get_theme_default_font()
		draw_string(font, rect.position + Vector2(8, 18), lane.words["reload"], HORIZONTAL_ALIGNMENT_LEFT, rect.size.x - 12, 12, P.SOFT)
		if rect.size.x >= 110:
			draw_string(font, rect.position + Vector2(8, 36), lane.words["reloadNote"] % Format.format_seconds(lane.reload_ms), HORIZONTAL_ALIGNMENT_LEFT, rect.size.x - 12, 11, P.MUTED)
		else:
			draw_string(font, rect.position + Vector2(8, 36), Format.format_seconds(lane.reload_ms), HORIZONTAL_ALIGNMENT_LEFT, rect.size.x - 12, 11, P.MUTED)


class Overlay extends Control:
	const P = preload("res://app/palette.gd")
	const FLOAT_MS := 1100.0
	const Layout = preload("res://view/layout.gd")
	var lane: Node

	func _draw() -> void:
		var sx: float = lane.scroller.scroll_horizontal
		var hx: float = lane.head_x - sx
		var view: float = lane.scroller.size.x
		var font := get_theme_default_font()
		if hx >= -1 and hx <= view + 1:
			draw_line(Vector2(hx, 16), Vector2(hx, size.y), P.ENERGY, 2.0)
			var lw := font.get_string_size(lane.head_label, HORIZONTAL_ALIGNMENT_LEFT, -1, 12).x
			var lx := Layout.clamp_label_x(hx + 6, lw, view)
			draw_string(font, Vector2(lx, 13), lane.head_label, HORIZONTAL_ALIGNMENT_LEFT, -1, 12, P.ENERGY)
		var now := float(Time.get_ticks_msec())
		var tones := {"damage": P.BAD_TEXT, "block": P.BLOCK, "heal": P.GOOD, "fizzle": P.BAD_TEXT, "energy": P.ENERGY, "buff": P.ENERGY, "poison": Color("#ddd2ff")}
		for f: Dictionary in lane.floats:
			var k := clampf((now - f["born"]) / FLOAT_MS, 0.0, 1.0)
			var m := Overlay.float_up(k)
			var c: Color = tones.get(f["tone"], P.BONE)
			c.a = m.x
			var x: float = Layout.clamp_label_x(f["x"] + 8, 96, view)
			var at := Vector2(x, 36 + f["row"] * 22 + m.y)
			draw_string_outline(font, at, f["text"], HORIZONTAL_ALIGNMENT_LEFT, -1, 14, 4, Color(P.INK, m.x))
			draw_string(font, at, f["text"], HORIZONTAL_ALIGNMENT_LEFT, -1, 14, c)

	## The web's float-up keyframes (style.css) with ease-out on each step, at k in 0..1:
	## (opacity, y offset). 0%: 0, +6px; 15%: 1, 0; 70%: 1; 100%: 0, -12px.
	static func float_up(k: float) -> Vector2:
		var ease_out := func(x: float) -> float: return 1.0 - pow(1.0 - x, 2.2)
		if k < 0.15:
			var e: float = ease_out.call(k / 0.15)
			return Vector2(e, lerpf(6.0, 0.0, e))
		var e2: float = ease_out.call((k - 0.15) / 0.85)
		var y := lerpf(0.0, -12.0, e2)
		if k < 0.7:
			return Vector2(1.0, y)
		return Vector2(1.0 - ease_out.call((k - 0.7) / 0.3), y)
