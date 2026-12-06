## Port of src/ui/mapLayout.ts: where the floor map's nodes go, and how each node and connection is
## shown. The map itself comes from the rules.
extends RefCounted

const ACROSS_MIN_WIDTH := 760
const NODE_SIZE := 56
const BOSS_SIZE := 88
const BOSS_NAME_WIDTH := 140
const ACROSS_HEIGHT := 450
const ACROSS_PAD_LEFT := 70
const ACROSS_PAD_RIGHT := 84
const ACROSS_LANE_TOP := 70
const ACROSS_LANE_BOTTOM := 400
const ACROSS_LABEL_Y := 18
const UP_PAD_X := 58
const UP_MIN_LANE_STEP := 66
const UP_LABEL_X := 10
const UP_BOSS_NAME_Y := 16
const UP_BOSS_Y := 82
const UP_BOSS_TO_TOP_ROW := 118
const UP_ROW_STEP := 84
const UP_PAD_BOTTOM := 52
const MIN_MAP_WIDTH := 300


static func map_orientation(available_width_px: float) -> String:
	return "across" if available_width_px >= ACROSS_MIN_WIDTH else "up"


## Math.round(n * 10) / 10.
static func _round(n: float) -> float:
	return floorf(n * 10.0 + 0.5) / 10.0


static func _pt(x: float, y: float) -> Dictionary:
	return {"x": x, "y": y}


## {orientation, width, height, nodeSize, bossSize, centres, rowLabels, bossName}.
static func layout_map(map: Dictionary, orientation: String, available_width: float) -> Dictionary:
	var width: int = maxi(MIN_MAP_WIDTH, floori(available_width))
	var lanes: int = maxi(1, map["lanes"])
	var rows: int = map["rows"]
	var centres := {}
	var row_labels := []
	var boss = null
	for n: Dictionary in map["nodes"]:
		if n["id"] == map["bossNodeId"]:
			boss = n
	if orientation == "across":
		var step := float(width - ACROSS_PAD_LEFT - ACROSS_PAD_RIGHT) / rows
		var col_x := func(row: int) -> float: return _round(ACROSS_PAD_LEFT + (row - 1) * step)
		var lane_y := func(lane: int) -> float:
			return _round((ACROSS_LANE_TOP + ACROSS_LANE_BOTTOM) / 2.0 if lanes == 1 else ACROSS_LANE_TOP + float(lane * (ACROSS_LANE_BOTTOM - ACROSS_LANE_TOP)) / (lanes - 1))
		for n: Dictionary in map["nodes"]:
			if n["lane"] == null:
				centres[n["id"]] = _pt(col_x.call(rows + 1), _round((ACROSS_LANE_TOP + ACROSS_LANE_BOTTOM) / 2.0))
			else:
				centres[n["id"]] = _pt(col_x.call(n["row"]), lane_y.call(n["lane"]))
		for r in range(1, rows + 2):
			row_labels.append({"text": str(r) if r <= rows else "Boss", "row": r, "x": col_x.call(r), "y": ACROSS_LABEL_Y})
		var b: Dictionary = centres[boss["id"]] if boss != null else _pt(col_x.call(rows + 1), ACROSS_HEIGHT / 2.0)
		return {
			"orientation": orientation, "width": width, "height": ACROSS_HEIGHT, "nodeSize": NODE_SIZE, "bossSize": BOSS_SIZE,
			"centres": centres, "rowLabels": row_labels, "bossName": _pt(b["x"], _round(b["y"] + BOSS_SIZE / 2.0 + 16)),
		}
	var pad_x := minf(UP_PAD_X, (width - (lanes - 1) * UP_MIN_LANE_STEP) / 2.0)
	var lane_x := func(lane: int) -> float:
		return _round(width / 2.0 if lanes == 1 else pad_x + (lane * (width - 2 * pad_x)) / (lanes - 1))
	var row_y := func(row: int) -> int: return UP_BOSS_Y + UP_BOSS_TO_TOP_ROW + (rows - row) * UP_ROW_STEP
	for n: Dictionary in map["nodes"]:
		if n["lane"] == null:
			centres[n["id"]] = _pt(_round(width / 2.0), UP_BOSS_Y)
		else:
			centres[n["id"]] = _pt(lane_x.call(n["lane"]), row_y.call(n["row"]))
	for r in range(1, rows + 1):
		row_labels.append({"text": str(r), "row": r, "x": UP_LABEL_X, "y": row_y.call(r)})
	@warning_ignore("integer_division")
	return {
		"orientation": orientation, "width": width, "height": row_y.call(1) + NODE_SIZE / 2 + UP_PAD_BOTTOM, "nodeSize": NODE_SIZE, "bossSize": BOSS_SIZE,
		"centres": centres, "rowLabels": row_labels, "bossName": _pt(_round(width / 2.0), UP_BOSS_NAME_Y),
	}


## {status: {id: visited|current|reachable|ahead|closed}, edges: [{from, to, status}]}.
static func map_view(map: Dictionary, path: Array, selectable: Array) -> Dictionary:
	var by_id := {}
	for n: Dictionary in map["nodes"]:
		by_id[n["id"]] = n
	var current = path[path.size() - 1] if path.size() > 0 else null
	var on_path := {}
	for id in path:
		on_path[id] = true
	var reach := {}
	for id in selectable:
		reach[id] = true
	var ahead := {}
	var stack: Array = selectable.duplicate()
	while stack.size() > 0:
		var id = stack.pop_back()
		var node = by_id.get(id)
		for nx in (node["next"] if node != null else []):
			if not ahead.has(nx) and not reach.has(nx):
				ahead[nx] = true
				stack.append(nx)
	var status := {}
	for n: Dictionary in map["nodes"]:
		var id: String = n["id"]
		status[id] = "current" if id == current else ("visited" if on_path.has(id) else ("reachable" if reach.has(id) else ("ahead" if ahead.has(id) else "closed")))
	var taken := {}
	for i in range(1, path.size()):
		taken["%s>%s" % [path[i - 1], path[i]]] = true
	var edges := []
	for n: Dictionary in map["nodes"]:
		for to in n["next"]:
			var st := ""
			if taken.has("%s>%s" % [n["id"], to]):
				st = "taken"
			elif n["id"] == current and reach.has(to):
				st = "next"
			elif (reach.has(n["id"]) or ahead.has(n["id"])) and (reach.has(to) or ahead.has(to)):
				st = "ahead"
			else:
				st = "closed"
			edges.append({"from": n["id"], "to": to, "status": st})
	return {"status": status, "edges": edges}


static func node_type_word(type: String) -> String:
	return {"combat": "Fight", "elite": "Elite", "rival": "Rival", "rest": "Rest", "event": "Event", "shop": "Shop", "boss": "Boss"}.get(type, "")


static func node_type_name(type: String) -> String:
	return {"combat": "fight", "elite": "elite fight", "rival": "rival fight", "rest": "rest site", "event": "event", "shop": "shop", "boss": "boss"}.get(type, "")


## "Row 5, rest site, reachable now, selected".
static func node_label(node: Dictionary, status: String, selected: bool, boss_name: String) -> String:
	var what: String = ("Boss: " + boss_name) if node["type"] == "boss" else "Row %d, %s" % [node["row"], node_type_name(node["type"])]
	var past := "visited" if node["type"] in ["rest", "event", "shop"] else "won"
	var tail := {"visited": ", " + past, "current": ", %s. You are here" % past, "reachable": ", reachable now", "ahead": "", "closed": ", out of reach"}
	return what + tail[status] + (", selected" if selected else "")
