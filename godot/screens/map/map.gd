## The floor map (src/ui/screens/map.ts): nodes and connections, the path taken, where the player
## is, what can be reached now, and a strip that describes the selected node with a button to go
## there. Where everything goes comes from map_layout.gd.
extends "res://screens/screen.gd"

const Run = preload("res://rules/run/run.gd")
const RunView = preload("res://view/run_view.gd")
const RivalView = preload("res://view/rival_view.gd")
const MapLayout = preload("res://view/map_layout.gd")
const RunBar = preload("res://app/run_bar.gd")
const Art = preload("res://app/art.gd")
const MapNode = preload("res://screens/map/map_node.gd")

const TEXT := {
	"abandon": "Abandon run",
	"firstStopFloor": "Choose your first stop on floor %d",
	"firstStop": "Choose your first stop",
	"oneWay": "One way on",
	"nextStop": "Choose your next stop",
	"selectHint": "Select a node with a dashed ring (%s reachable now) to see what it is.",
	"oneIs": "one is",
	"nAre": "%d are",
	"here": "You are here",
	"restSite": "Rest site",
}
const LEGEND := ["combat", "elite", "rival", "rest", "event", "shop", "boss"]

var _selected = null
var _selectable: Array
var _view: Dictionary
var _boss: Dictionary
var _buttons := {}
var _map: MapCanvas
var _info_title: Label
var _info_text: Label
var _go: Button


func build() -> void:
	var run: Dictionary = app.run
	var c: Dictionary = app.content
	_boss = Run.boss_of(run, c)
	_selectable = Run.selectable_nodes(run)
	_view = MapLayout.map_view(run["map"], run["path"], _selectable)
	var abandon := UI.button(TEXT["abandon"], func() -> void: app.abandon())
	var outer := UI.vbox([app.header(RunView.map_title(run["floor"], Run.floor_count(c), _boss["name"]), null, abandon)], T.S2)
	var tip = app.tip("map")
	if tip != null:
		outer.add_child(tip)
	outer.add_child(RunBar.make(app))
	add_child(outer)
	_map = MapCanvas.new()
	_map.screen = self
	_map.here_text = TEXT["here"]
	_map.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_map.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_map.clip_contents = true
	var wrap := UI.panel(_map)
	wrap.size_flags_vertical = Control.SIZE_EXPAND_FILL
	outer.add_child(wrap)
	# Buttons in row order (then lane), so Tab moves through the reachable nodes in order.
	var nodes: Array = run["map"]["nodes"].duplicate()
	nodes.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a["row"] < b["row"] or (a["row"] == b["row"] and (a["lane"] if a["lane"] != null else 0) < (b["lane"] if b["lane"] != null else 0)))
	for n: Dictionary in nodes:
		var status: String = _view["status"][n["id"]]
		var b: Button = MapNode.new()
		b.setup(n, status, MapLayout.node_label(n, status, false, _boss["name"]))
		b.pressed.connect(_select.bind(n["id"]))
		b.set_meta("act", {"type": "selectNode", "nodeId": n["id"]})
		_buttons[n["id"]] = b
		_map.add_child(b)
	# The strip: the legend, the floor's Rival nodes, the selected stop and the way there.
	var legend := HFlowContainer.new()
	for t: String in LEGEND:
		var dot := Art.make("node", t, Vector2(16, 16))
		legend.add_child(UI.hbox([dot, UI.label(TEXT["restSite"] if t == "rest" else MapLayout.node_type_word(t), "Small", false)], 4))
	var key := UI.vbox([legend], T.S1)
	var note = RivalView.rival_nodes_note(Run.rival_node_counts(run))
	if note != null:
		key.add_child(UI.label(note, "Small"))
	key.custom_minimum_size.x = 330
	_info_title = UI.label("", "Title")
	_info_text = UI.label("", "")
	var info := UI.vbox([_info_title, _info_text], T.S1)
	info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_go = UI.button("", _go_there, "FightButton", true)
	_go.name = "Go"
	_go.set_meta("act", {"type": "chooseNode"})
	_go.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	outer.add_child(UI.panel(UI.hbox([key, info, _go], T.S5)))
	_render_strip()
	_map.resized.connect(_map.relayout)


func _render_strip() -> void:
	var run: Dictionary = app.run
	if _selected == null:
		var current = run["path"][-1] if run["path"].size() > 0 else null
		if current == null:
			_info_title.text = TEXT["firstStopFloor"] % run["floor"] if Run.floor_count(app.content) > 1 else TEXT["firstStop"]
		else:
			_info_title.text = TEXT["oneWay"] if _selectable.size() == 1 else TEXT["nextStop"]
		_info_text.text = TEXT["selectHint"] % (TEXT["oneIs"] if _selectable.size() == 1 else TEXT["nAre"] % _selectable.size())
		_go.hide()
		return
	var info: Dictionary = RunView.describe_node(run, Run.get_node(run, _selected), app.content)
	_info_title.text = info["title"]
	_info_text.text = info["text"]
	_go.text = info["go"]
	_go.set_meta("act", {"type": "chooseNode", "nodeId": _selected})
	_go.show()


func _select(id: String) -> void:
	if id not in _selectable:
		return
	_selected = id
	for nid in _buttons:
		var status: String = _view["status"][nid]
		if status != "reachable":
			continue
		var b: Button = _buttons[nid]
		b.set_selected(nid == id, MapLayout.node_label(Run.get_node(app.run, nid), status, nid == id, _boss["name"]))
	_render_strip()


func _go_there() -> void:
	if _selected == null:
		return
	if app.act({"type": "chooseNode", "nodeId": _selected}):
		app.go()


func first_focus() -> Control:
	if _selectable.size() > 0:
		return _buttons.get(_selectable[0])
	return null


## The map itself: lines between nodes, row labels, "You are here", the boss's name; the node
## buttons are its children, placed by map_layout.gd.
class MapCanvas extends Control:
	const P = preload("res://app/palette.gd")
	const T = preload("res://app/theme.gd")
	const MapLayout = preload("res://view/map_layout.gd")
	const Run = preload("res://rules/run/run.gd")
	var screen: Node
	var here_text := ""
	var geometry: Dictionary = {}
	var scale_y := 1.0
	var offset := Vector2.ZERO

	func relayout() -> void:
		var w := size.x
		if w <= 0:
			return
		var g := MapLayout.layout_map(screen.app.run["map"], MapLayout.map_orientation(w), w)
		geometry = g
		# Fit the map's height into the space there is (the layout is 450 px tall across).
		scale_y = minf(1.0, size.y / float(g["height"])) if g["orientation"] == "across" else 1.0
		custom_minimum_size.y = 0 if g["orientation"] == "across" else g["height"]
		for id in screen._buttons:
			var b: Control = screen._buttons[id]
			var n: Dictionary = b.node
			var cpt: Dictionary = g["centres"][id]
			var s: float = g["bossSize"] if n["type"] == "boss" else g["nodeSize"]
			s *= maxf(0.75, scale_y)
			b.size = Vector2(s, s)
			b.position = _pt(cpt) - Vector2(s, s) / 2
		queue_redraw()

	func _pt(c: Dictionary) -> Vector2:
		return Vector2(c["x"], c["y"] * scale_y)

	func _draw() -> void:
		if geometry.is_empty():
			return
		var run: Dictionary = screen.app.run
		var font := get_theme_default_font()
		var colors := {"closed": Color(P.LINE, 0.5), "ahead": P.MUTED.darkened(0.3), "taken": P.PARCHMENT, "next": P.ENERGY}
		for st in ["closed", "ahead", "taken", "next"]:
			for e: Dictionary in screen._view["edges"]:
				if e["status"] != st:
					continue
				var a := _pt(geometry["centres"][e["from"]])
				var b := _pt(geometry["centres"][e["to"]])
				if st == "ahead" or st == "closed":
					draw_dashed_line(a, b, colors[st], 2.0, 6.0, true, true)
				else:
					draw_line(a, b, colors[st], 3.0 if st == "taken" else 2.5, true)
		var current = run["path"][-1] if run["path"].size() > 0 else null
		var current_row = Run.get_node(run, current)["row"] if current != null else null
		for l: Dictionary in geometry["rowLabels"]:
			var active: bool = current_row != null and current_row == l["row"]
			var p := Vector2(l["x"], l["y"] * scale_y if geometry["orientation"] != "across" else l["y"])
			var tw := font.get_string_size(l["text"], HORIZONTAL_ALIGNMENT_LEFT, -1, 12).x
			draw_string(font, p + Vector2(-tw / 2 if geometry["orientation"] == "across" else 0, 4), l["text"], HORIZONTAL_ALIGNMENT_LEFT, -1, 12, P.ENERGY if active else P.MUTED)
		if current != null:
			var cp := _pt(geometry["centres"][current])
			var t := here_text
			var tw := font.get_string_size(t, HORIZONTAL_ALIGNMENT_LEFT, -1, 12).x
			draw_string(font, cp + Vector2(-tw / 2, geometry["nodeSize"] / 2.0 * maxf(0.75, scale_y) + 16), t, HORIZONTAL_ALIGNMENT_LEFT, -1, 12, P.ENERGY)
		var bn := Vector2(geometry["bossName"]["x"], geometry["bossName"]["y"] * scale_y)
		var name: String = screen._boss["name"]
		var nw := T.serif().get_string_size(name, HORIZONTAL_ALIGNMENT_LEFT, -1, 15).x
		draw_string(T.serif(), bn + Vector2(clampf(-nw / 2, -bn.x + 4, size.x - bn.x - nw - 4), 0), name, HORIZONTAL_ALIGNMENT_LEFT, -1, 15, P.BAD_TEXT)
