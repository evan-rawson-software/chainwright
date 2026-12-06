## Seeded stream numbers for the run (port of src/run/streams.ts).
extends RefCounted

const RUN_STREAM := {
	"map": 10,
	"boss": 11,
	"enemy": 1000000,
	"reward": 2000000,
	"battle": 3000000,
	"gold": 4000000,
	"shop": 5000000,
	"event": 6000000,
	"eventRandom": 7000000,
	"eventChance": 10000000,
	"rival": 20000000,
}

const FLOOR_STREAM_STEP := 1000


## A number unique to a node within a run.
static func node_key(node: Dictionary) -> int:
	var lane = node["lane"]
	return (int(node["floor"]) - 1) * 200000 + int(node["row"]) * 1000 + (999 if lane == null else int(lane))
