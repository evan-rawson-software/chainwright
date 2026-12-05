## Seeded map generation for one floor (port of src/run/map.ts).
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Rng = preload("res://rules/sim/rng.gd")
const Streams = preload("res://rules/run/streams.gd")

const BOSS_NODE_ID := "boss"
const MAX_ATTEMPTS := 5000
const ROW_TRIES := 30

## The types drawn by weight: [type, rows key (null: anywhere; "rivals": rules.run.rivals.rows), apart].
const WEIGHTED := [
	["combat", null, false],
	["event", "eventRows", false],
	["elite", "eliteRows", true],
	["rest", "restRows", true],
	["shop", "shopRows", true],
	["rival", "rivals", true],
]

const NODE_TYPE_INFO := {
	"combat": {"type": "combat", "label": "Fight", "noun": "fight", "description": "A normal fight. You find out who you face when it starts.", "fight": true},
	"elite": {"type": "elite", "label": "Elite", "noun": "elite fight", "description": "A tougher enemy, which may start with a bonus. Its reward offers rarer cards.", "fight": true},
	"rival": {"type": "rival", "label": "Rival", "noun": "rival fight", "description": "Another player's deck, recorded at this depth of their run, with their bonuses and reload; where no such deck is available, one of this floor's elites instead. You find out who when the fight starts. The reward is an elite's either way.", "fight": true},
	"rest": {"type": "rest", "label": "Rest", "noun": "rest site", "description": "Heal, or upgrade one card.", "fight": false},
	"event": {"type": "event", "label": "Event", "noun": "event", "description": "A short scene with a choice to make.", "fight": false},
	"shop": {"type": "shop", "label": "Shop", "noun": "shop", "description": "Cards, a card upgrade and card removal for gold.", "fight": false},
	"boss": {"type": "boss", "label": "Boss", "noun": "boss", "description": "The floor's boss.", "fight": true},
}


static func node_id(row: int, lane: int) -> String:
	return "r%dl%d" % [row, lane]


static func _random_lane_set(rng: Dictionary, content: Dictionary) -> Array:
	var r: Dictionary = content["rules"]["run"]
	var size: int = int(r["minNodesPerRow"]) + Rng.next_int(rng, int(r["maxNodesPerRow"]) - int(r["minNodesPerRow"]) + 1)
	var lanes := []
	for i in int(r["lanes"]):
		lanes.append(i)
	var picked: Array = Rng.shuffled(rng, lanes).slice(0, size)
	return JS.sort_ints(picked)


static func _feasibility(a: Array, b: Array) -> Array:
	var n := a.size()
	var m := b.size()
	var f := []
	for i in n:
		var row := []
		row.resize(m)
		row.fill(false)
		f.append(row)
	var i := n - 1
	while i >= 0:
		var j := m - 1
		while j >= 0:
			if absi(a[i] - b[j]) <= 1:
				if i == n - 1 and j == m - 1:
					f[i][j] = true
				else:
					var down: bool = f[i + 1][j] if i + 1 < n else false
					var right: bool = f[i][j + 1] if j + 1 < m else false
					var diag: bool = f[i + 1][j + 1] if (i + 1 < n and j + 1 < m) else false
					f[i][j] = down or right or diag
			j -= 1
		i -= 1
	return f


static func _staircase(rng: Dictionary, a: Array, b: Array) -> Array:
	var f := _feasibility(a, b)
	var n := a.size()
	var m := b.size()
	var i := 0
	var j := 0
	var out := [[0, 0]]
	while i < n - 1 or j < m - 1:
		var moves := []
		if i + 1 < n and f[i + 1][j]:
			moves.append([i + 1, j])
		if j + 1 < m and f[i][j + 1]:
			moves.append([i, j + 1])
		if i + 1 < n and j + 1 < m and f[i + 1][j + 1]:
			moves.append([i + 1, j + 1])
		var mv: Array = moves[Rng.next_int(rng, moves.size())]
		i = mv[0]
		j = mv[1]
		out.append([i, j])
	return out


static func _in_range(row: int, range: Dictionary) -> bool:
	return row >= range["from"] and row <= range["to"]


static func _try_generate(rng: Dictionary, floor: int, content: Dictionary):
	var r: Dictionary = content["rules"]["run"]
	var rows: int = r["rows"]
	var lane_rows := [_random_lane_set(rng, content)]
	for row in range(2, rows + 1):
		var prev: Array = lane_rows[lane_rows.size() - 1]
		var chosen = null
		var t := 0
		while t < ROW_TRIES and chosen == null:
			var cand := _random_lane_set(rng, content)
			if _feasibility(prev, cand)[0][0]:
				chosen = cand
			t += 1
		lane_rows.append(chosen if chosen != null else prev.duplicate())

	var grid := []
	for i in lane_rows.size():
		var row_nodes := []
		for lane in lane_rows[i]:
			row_nodes.append({"id": node_id(i + 1, lane), "floor": floor, "row": i + 1, "lane": lane, "type": "combat", "next": []})
		grid.append(row_nodes)
	var parents := {}
	for i in rows - 1:
		var lower: Array = grid[i]
		var upper: Array = grid[i + 1]
		for pair in _staircase(rng, lane_rows[i], lane_rows[i + 1]):
			var from: Dictionary = lower[pair[0]]
			var to: Dictionary = upper[pair[1]]
			from["next"].append(to["id"])
			var ps: Array = parents.get(to["id"], []).duplicate()
			ps.append(from)
			parents[to["id"]] = ps
	for n in grid[rows - 1]:
		n["next"].append(BOSS_NODE_ID)

	var count := {"combat": 0, "event": 0, "elite": 0, "rest": 0, "shop": 0, "rival": 0}
	for row in range(2, rows + 1):
		for node in grid[row - 1]:
			if row == rows:
				node["type"] = "rest"
				continue
			var ps: Array = parents.get(node["id"], [])
			var options := []
			var weights := []
			for w in WEIGHTED:
				var type: String = w[0]
				var weight: int = r["nodeWeights"][type]
				var range = null
				if w[1] == "rivals":
					range = r["rivals"]["rows"]
				elif w[1] != null:
					range = r[w[1]]
				var apart_hit := false
				if w[2]:
					for p in ps:
						if p["type"] == type:
							apart_hit = true
							break
				if weight <= 0 or (range != null and not _in_range(row, range)) or apart_hit:
					continue
				options.append(type)
				weights.append(weight)
			var type: String = options[Rng.pick_weighted(rng, weights)]
			node["type"] = type
			count[type] += 1
	if count["elite"] < r["minElites"] or count["rest"] < r["minRests"] or count["event"] < r["minEvents"] or count["shop"] < r["minShops"] or count["rival"] < r["rivals"]["minPerFloor"]:
		return null

	var nodes := []
	for row_nodes in grid:
		nodes.append_array(row_nodes)
	nodes.append({"id": BOSS_NODE_ID, "floor": floor, "row": rows + 1, "lane": null, "type": "boss", "next": []})
	return {"floor": floor, "rows": rows, "lanes": r["lanes"], "nodes": nodes, "bossNodeId": BOSS_NODE_ID}


## A floor's map for a seed (default floor 1). Error only if the rules make a valid map impossible.
static func generate_map(seed: int, content: Dictionary, floor: int = 1):
	var cache: Dictionary = content["_cache"].get_or_add("maps", {})
	var key := "%d|%d" % [seed, floor]
	var hit = cache.get(key)
	if hit != null:
		return _copy_map(hit)
	var rng := Rng.create_rng(seed, Streams.RUN_STREAM["map"] + Streams.FLOOR_STREAM_STEP * (floor - 1))
	for attempt in MAX_ATTEMPTS:
		var map = _try_generate(rng, floor, content)
		if map != null:
			if cache.size() > 2000:
				cache.clear()
			cache[key] = map
			return _copy_map(map)
	return Err.error("generateMap: no valid map for seed %d in %d attempts; check rules.run" % [seed, MAX_ATTEMPTS])


## A fresh copy (generateMap returns a new map each call in the reference).
static func _copy_map(map: Dictionary) -> Dictionary:
	return map.duplicate(true)


static func find_node(map: Dictionary, id: String):
	for n in map["nodes"]:
		if n["id"] == id:
			return n
	return null
