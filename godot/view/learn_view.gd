## Port of the pure parts of src/ui/learnStore.ts and src/ui/screens/training.ts: what is remembered
## about learning the game (Training progress, tips seen and on or off) read defensively, the
## Training offer's rule, and the words of Training (what a coach step points at, the task's status
## line, where the end of Training leads).
extends RefCounted

const CardView = preload("res://view/card_view.gd")
const Format = preload("res://view/format.gd")


static func _strings(x) -> Array:
	var out := []
	if x is Array:
		for s in x:
			if s is String and not (s in out):
				out.append(s)
	return out


## JSON.parse(text) when it is an object with v === 1, else null. Never fails.
static func _parse(text) -> Variant:
	if not (text is String):
		return null
	var j := JSON.new()
	if j.parse(text) != OK:
		return null
	var v = j.data
	if v is Dictionary and (v.get("v") is float or v.get("v") is int) and v["v"] == 1:
		return v
	return null


## Stored Training progress: {finished: [ids], dismissed}. Anything unreadable is no progress.
static func parse_training(text) -> Dictionary:
	var v = _parse(text)
	return {"finished": _strings(v.get("finished") if v != null else null), "dismissed": v != null and v.get("dismissed") is bool and v["dismissed"] == true}


## Stored tip state: {off, seen: [ids]}. Anything unreadable is tips on, none seen.
static func parse_tips(text) -> Dictionary:
	var v = _parse(text)
	return {"off": v != null and v.get("off") is bool and v["off"] == true, "seen": _strings(v.get("seen") if v != null else null)}


static func serialize_training(p: Dictionary) -> String:
	return JSON.stringify({"v": 1, "finished": p["finished"], "dismissed": p["dismissed"]}, "", false)


static func serialize_tips(t: Dictionary) -> String:
	return JSON.stringify({"v": 1, "off": t["off"], "seen": t["seen"]}, "", false)


## Whether the Training offer shows on character select (DESIGN.md 9.1, "The offer"): no saved run,
## no run ever started here, and Training neither finished nor dismissed. o: {savedRun, playedBefore,
## progress, lessonIds}.
static func offer_training(o: Dictionary) -> bool:
	var finished := true
	for id in o["lessonIds"]:
		if not (id in o["progress"]["finished"]):
			finished = false
	return not o["savedRun"] and not o["playedBefore"] and not finished and not o["progress"]["dismissed"]


# ---------------------------------------------------------------------------
# Training's words
# ---------------------------------------------------------------------------

## What a coach step points at ("Your energy"); `card_name`: card id -> name.
static func target_words(t: Dictionary, lesson: Dictionary, card_name: Callable) -> String:
	var whose := func(s: String, cap: bool = true) -> String:
		return ("Your" if cap else "your") if s == "a" else "%s's" % lesson["opponent"]["name"]
	match t["kind"]:
		"card":
			return "%s %s card" % [whose.call(t["side"]), card_name.call(t["card"])]
		"energy":
			return "%s energy" % whose.call(t["side"])
		"health":
			return "%s health" % whose.call(t["side"])
		"block":
			return "%s Block" % whose.call(t["side"])
		"reload":
			return "%s reload, the striped segment" % whose.call(t["side"])
		"controls":
			return "The playback controls"
		"log":
			return "The list of what just happened"
	return ""


static func _list(xs: Array) -> String:
	if xs.size() <= 1:
		return xs[0] if xs.size() == 1 else ""
	return "%s and %s" % [", ".join(PackedStringArray(xs.slice(0, xs.size() - 1))), xs[xs.size() - 1]]


## The task's status line: whether the goal holds now, and what keeps it from holding.
static func task_status(lesson: Dictionary, j: Dictionary, deck: Array, content: Dictionary) -> String:
	var task: Dictionary = lesson["task"]
	var cards := []
	for slot in j["failing"]:
		cards.append(CardView.card_view(deck[slot], content))
	if task["goal"]["kind"] == "noFizzle":
		if j["met"]:
			return "Done: no card fizzles on the first pass. Start the fight when you are ready."
		var names := []
		for c in cards:
			names.append(c["name"])
		return "Not yet: %s will fizzle on the first pass." % _list(names)
	if j["met"]:
		return "Done: every condition triggers on the first pass. Start the fight when you are ready."
	var names := []
	for c in cards:
		names.append("%s's %s" % [c["name"], Format.condition_name(c["conditional"]["condition"]) if c.get("conditional") != null else "condition"])
	return "Not yet: %s will not trigger on the first pass." % _list(names)


## Where the end of Training leads: "backToRun" with a saved run that is not over, else "chooseCharacter".
static func training_exit(run) -> String:
	return "backToRun" if run != null and run["phase"] != "over" else "chooseCharacter"


## The words on that button; leaving_to: "run", "select" or "other".
static func training_exit_label(exit: String, leaving_to: String) -> String:
	if exit == "chooseCharacter" or leaving_to == "select":
		return "Choose a character"
	return "Back to my run" if leaving_to == "run" else "Back"
