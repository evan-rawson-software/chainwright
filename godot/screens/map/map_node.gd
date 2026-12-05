## A node on the floor map: a button drawn as a circle (a rival node as a square, the boss larger),
## its type written on it, a dashed ring when it can be reached now. Only reachable nodes take
## focus or clicks; its accessible description is the node's label (map_layout.gd node_label).
extends Button

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const MapLayout = preload("res://view/map_layout.gd")

var node: Dictionary
var status := ""
var selected := false


func setup(n: Dictionary, st: String, description: String) -> void:
	node = n
	status = st
	text = ""
	flat = true
	tooltip_text = description
	set_meta("label", description)
	disabled = st != "reachable"
	focus_mode = Control.FOCUS_ALL if st == "reachable" else Control.FOCUS_NONE
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND if st == "reachable" else Control.CURSOR_ARROW
	add_theme_stylebox_override("focus", StyleBoxEmpty.new())
	for s in ["normal", "hover", "pressed", "disabled", "hover_pressed"]:
		add_theme_stylebox_override(s, StyleBoxEmpty.new())
	focus_entered.connect(queue_redraw)
	focus_exited.connect(queue_redraw)
	mouse_entered.connect(queue_redraw)
	mouse_exited.connect(queue_redraw)


func set_selected(on: bool, description: String) -> void:
	selected = on
	tooltip_text = description
	set_meta("label", description)
	queue_redraw()


func _draw() -> void:
	var cols: Array = P.node_colors(node["type"])
	var bg: Color = cols[0]
	var edge: Color = cols[1]
	var fg: Color = cols[2]
	var dim := status in ["closed"]
	if dim:
		bg = bg.darkened(0.4)
		edge = edge.darkened(0.55)
		fg = fg.darkened(0.5)
	elif status == "ahead":
		edge = edge.darkened(0.25)
	var c := size / 2
	var rad := minf(size.x, size.y) / 2 - 3
	var square: bool = node["type"] == "rival"
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.border_color = edge
	sb.set_border_width_all(3 if status in ["current", "visited"] or selected else 2)
	sb.set_corner_radius_all(int(rad * (0.3 if square else 1.0)))
	sb.anti_aliasing = true
	var r := Rect2(c - Vector2(rad, rad), Vector2(rad, rad) * 2)
	if status == "visited" or status == "current":
		sb.bg_color = bg.lerp(edge, 0.25)
	draw_style_box(sb, r)
	if status == "reachable":
		var ring := rad + 5
		var n := 24
		for i in n:
			if i % 2 == 0:
				draw_arc(c, ring, TAU * i / n, TAU * (i + 1) / n, 4, P.ENERGY if selected else edge, 2.0, true)
	if selected:
		draw_arc(c, rad + 9, 0, TAU, 40, P.ENERGY, 2.0, true)
	if has_focus():
		draw_arc(c, rad + 12, 0, TAU, 40, P.FOCUS, 3.0, true)
	elif is_hovered() and status == "reachable":
		draw_arc(c, rad + 10, 0, TAU, 40, Color(P.BONE, 0.5), 1.5, true)
	var font := T.sans_bold()
	var word := MapLayout.node_type_word(node["type"])
	var fs := 12 if node["type"] != "boss" else 15
	var tw := font.get_string_size(word, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x
	draw_string(font, c + Vector2(-tw / 2, fs / 2.0 - 1), word, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, fg)
	if status == "visited" or status == "current":
		draw_string(font, c + Vector2(rad * 0.45, -rad * 0.45), "✓", HORIZONTAL_ALIGNMENT_LEFT, -1, 12, P.PARCHMENT)
