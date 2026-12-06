## Port of src/ui/resultMove.ts: a run's fight moves on by itself once it has played out, after a
## short beat of real time, unless the player is using the screen (paused, a card held open or
## focused from the keyboard or gamepad, the window hidden). Pure state functions plus a small mover.
extends RefCounted

const RESULT_BEAT_MS := 1200


static func no_point() -> Dictionary:
	return {"hover": null, "pinned": null, "keyFocus": null}


static func _same_pick(x, y) -> bool:
	return x != null and y != null and x["side"] == y["side"] and x["slot"] == y["slot"]


## Point at a card (or away from one: p null). how: hover | focus | keyfocus | pin.
static func point_at(s: Dictionary, p, how: String) -> Dictionary:
	var out := s.duplicate()
	if how == "pin":
		out["pinned"] = null if _same_pick(p, s["pinned"]) else p
	elif how == "hover":
		out["hover"] = p
	else:
		out["hover"] = p
		out["keyFocus"] = p if how == "keyfocus" else null
	return out


static func let_go(s: Dictionary) -> Dictionary:
	if s["pinned"] == null:
		return s
	var out := s.duplicate()
	out["pinned"] = null
	return out


## holds: {paused, point, parked, hidden}.
static func move_held(h: Dictionary) -> bool:
	return h["paused"] or h["point"]["pinned"] != null or h["point"]["keyFocus"] != null or h["parked"] or h["hidden"]


static func new_result_move() -> Dictionary:
	return {"waitedMs": 0, "done": false}


## One frame of dt_ms real time: {state, open}.
static func tick_result_move(s: Dictionary, over: bool, held: bool, dt_ms: float, beat_ms: float = RESULT_BEAT_MS) -> Dictionary:
	if s["done"] or not over:
		return {"state": s, "open": false}
	if held:
		return {"state": s if s["waitedMs"] == 0 else {"waitedMs": 0, "done": s["done"]}, "open": false}
	var waited: float = s["waitedMs"] + maxf(0.0, dt_ms)
	if waited >= beat_ms:
		return {"state": {"waitedMs": waited, "done": true}, "open": true}
	return {"state": {"waitedMs": waited, "done": s["done"]}, "open": false}


static func restart_beat(s: Dictionary) -> Dictionary:
	if s["done"] or s["waitedMs"] == 0:
		return s
	return {"waitedMs": 0, "done": s["done"]}


static func opened_by_hand(s: Dictionary) -> Dictionary:
	if s["done"]:
		return s
	return {"waitedMs": s["waitedMs"], "done": true}

