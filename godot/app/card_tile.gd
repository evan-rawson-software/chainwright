## A card tile in a deck row (src/ui/cards.ts tile): its width follows the card's duration, and what
## it shows depends on that width (layout.gd tile_density). Drawn by itself. A tile in a row the
## player works with (arrange, the fight) takes focus; a static one (a deck shown for reading) does not.
extends Control

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const Format = preload("res://view/format.gd")
const Layout = preload("res://view/layout.gd")

signal picked
signal pointed(on: bool, how: String)

var card: Dictionary
var header := ""
var marker := ""
var marker_tone := ""
var flag := ""
var tall := false
var selected := false
var held := false
var fizzle := false
var done := false
var fizzled := false
var lifted := false
var density := "full"


func setup(c: Dictionary, interactive: bool, is_tall: bool = false) -> void:
	card = c
	tall = is_tall
	header = Format.type_label(c["type"])
	focus_mode = Control.FOCUS_ALL if interactive else Control.FOCUS_NONE
	mouse_filter = Control.MOUSE_FILTER_STOP if interactive else Control.MOUSE_FILTER_IGNORE
	tooltip_text = ""
	if interactive:
		mouse_entered.connect(func() -> void: pointed.emit(true, "hover"))
		mouse_exited.connect(func() -> void: pointed.emit(false, "hover"))
		focus_entered.connect(_on_focus.bind(true))
		focus_exited.connect(_on_focus.bind(false))


var _by_mouse := false


func _on_focus(on: bool) -> void:
	pointed.emit(on, "keyfocus" if on and not _by_mouse else "focus")
	queue_redraw()


func set_box(left: float, width: float, height: float) -> void:
	position.x = left
	size = Vector2(width, height)
	custom_minimum_size = Vector2(width, height)
	density = Layout.tile_density(width)
	queue_redraw()


func set_header(t: String) -> void:
	if t != header:
		header = t
		queue_redraw()


func set_marker(t: String, tone: String = "") -> void:
	if t != marker or tone != marker_tone:
		marker = t
		marker_tone = tone
		queue_redraw()


func set_flag(t: String) -> void:
	if t != flag:
		flag = t
		queue_redraw()


func set_state(what: String, on: bool) -> void:
	var before: bool = get(what)
	if before != on:
		set(what, on)
		queue_redraw()


func _gui_input(e: InputEvent) -> void:
	if e is InputEventMouseButton and e.pressed and e.button_index == MOUSE_BUTTON_LEFT:
		_by_mouse = true
		grab_focus()
		_by_mouse = false
		picked.emit()
		accept_event()
	elif e.is_action_pressed("ui_accept") and not e.is_echo():
		picked.emit()
		accept_event()


static func fit(text: String, font: Font, fs: int, width: float) -> String:
	if width <= 4:
		return ""
	if font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x <= width:
		return text
	var t := text
	while t.length() > 1 and font.get_string_size(t + "…", HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x > width:
		t = t.substr(0, t.length() - 1)
	return t + "…" if t.length() > 1 else ""


func _draw() -> void:
	var cols: Array = P.type_colors(card["type"])
	var bg: Color = cols[0]
	var edge: Color = cols[1]
	var lab: Color = cols[2]
	if done:
		bg = bg.darkened(0.35)
		edge = edge.darkened(0.45)
		lab = lab.darkened(0.3)
	var r := Rect2(Vector2(1, 0), size - Vector2(2, 0))
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.border_color = P.BAD if (fizzle or fizzled) else edge
	sb.set_border_width_all(2 if (selected or fizzle or fizzled) else 1)
	sb.border_width_top = 3
	sb.set_corner_radius_all(6)
	if lifted:
		sb.bg_color = bg.lightened(0.12)
		sb.shadow_size = 8
		sb.shadow_color = Color(0, 0, 0, 0.5)
	draw_style_box(sb, r)
	if selected or held:
		var s2 := StyleBoxFlat.new()
		s2.draw_center = false
		s2.border_color = P.BONE if selected and not held else P.ENERGY
		s2.set_border_width_all(2)
		s2.set_corner_radius_all(7)
		draw_style_box(s2, r.grow(-3))
	if has_focus():
		var f := StyleBoxFlat.new()
		f.draw_center = false
		f.border_color = P.FOCUS
		f.set_border_width_all(3)
		f.set_corner_radius_all(8)
		draw_style_box(f, r.grow(2))
	var font := get_theme_default_font()
	var bold := T.sans_bold()
	var w := size.x - 12
	var x := 6.0
	var line := 14.0
	if density == "bare":
		return
	# Top: type (or a fizzle header), the upgrade mark, the cost.
	var cost := Format.format_cost(card["cost"])
	var cost_w := bold.get_string_size(cost, HORIZONTAL_ALIGNMENT_LEFT, -1, 13).x + 8
	if density != "mini":
		draw_string(font, Vector2(x, line + 2), fit(header.to_upper() if density == "full" else header.substr(0, 3).to_upper(), font, 10, w - cost_w), HORIZONTAL_ALIGNMENT_LEFT, -1, 10, P.BAD_TEXT if fizzled else lab)
	var cx := size.x - cost_w - 2
	draw_circle(Vector2(cx + cost_w / 2 - 2, line - 2), 9, P.INK)
	draw_string(bold, Vector2(cx + 2, line + 3), cost, HORIZONTAL_ALIGNMENT_LEFT, -1, 13, P.ENERGY)
	var marks: Dictionary = card.get("marks", {})
	if marks.get("upgraded") == true and density != "mini":
		draw_string(bold, Vector2(cx - 12, line + 3), "+", HORIZONTAL_ALIGNMENT_LEFT, -1, 14, P.ENERGY)
	# Body: the name, the card text on a tall tile, the marker.
	var y := line + 22
	var name_fs := 14 if density == "full" else 12
	var nm: String = card["name"]
	if density == "mini":
		nm = nm.substr(0, 2)
	draw_string(bold, Vector2(x, y), fit(nm, bold, name_fs, w), HORIZONTAL_ALIGNMENT_LEFT, -1, name_fs, P.BONE)
	y += 6
	if tall and density == "full" and size.y > 120:
		var text: String = card["text"]
		var lines := _wrap(text, font, 12, w, int((size.y - y - 44) / 15.0))
		for l in lines:
			y += 15
			draw_string(font, Vector2(x, y), l, HORIZONTAL_ALIGNMENT_LEFT, -1, 12, P.TEXT_2)
	if marker != "" and density != "mini":
		var mc := P.GOOD if marker_tone == "on" else (P.BAD_TEXT if marker_tone == "off" else P.MUTED)
		draw_string(font, Vector2(x, size.y - 26), fit(marker, font, 11, w), HORIZONTAL_ALIGNMENT_LEFT, -1, 11, mc)
	# Foot: the duration (with its change), the flag.
	var dur := Format.format_seconds(card["durationMs"])
	if density != "mini" and marks.get("durationText") != null:
		dur += " " + str(marks["durationText"])
	draw_string(font, Vector2(x, size.y - 8), fit(dur, font, 11, w), HORIZONTAL_ALIGNMENT_LEFT, -1, 11, P.MUTED)
	if flag != "":
		var fw := bold.get_string_size(flag, HORIZONTAL_ALIGNMENT_LEFT, -1, 10).x
		draw_string(bold, Vector2(size.x - fw - 6, size.y - 8), flag, HORIZONTAL_ALIGNMENT_LEFT, -1, 10, P.BAD_TEXT)


static func _wrap(text: String, font: Font, fs: int, width: float, max_lines: int) -> Array:
	var out := []
	var cur := ""
	for word in text.split(" ", false):
		var t := word if cur == "" else cur + " " + word
		if font.get_string_size(t, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x > width and cur != "":
			out.append(cur)
			cur = word
			if out.size() >= max_lines:
				break
		else:
			cur = t
	if out.size() < max_lines and cur != "":
		out.append(cur)
	if out.size() > max_lines:
		out.resize(max_lines)
	return out
