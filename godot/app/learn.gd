## What the game remembers about learning it (src/ui/learnStore.ts; DESIGN.md 9.1 and 9.2), each in
## its own file in the user data folder, apart from the run's save, the settings and the collected
## rivals, with the web version's text in each:
##
##   training.json  {"v":1,"finished":["energy",…],"dismissed":false}  Training progress and the offer
##   tips.json      {"v":1,"off":false,"seen":["map",…]}               tips seen, and tips on or off
##   played         1                                                   a run has been started here
##
## Unreadable progress counts as none and never fails the game. A write that fails keeps the change
## for as long as the game runs (as the web version does for a page whose storage fails).
extends RefCounted

const Files = preload("res://app/files.gd")
const LearnView = preload("res://view/learn_view.gd")

var dir := "user://"
var _local_training = null
var _local_tips = null
var _local_played := false


func _init(folder: String = "user://") -> void:
	dir = folder


func _path(name: String) -> String:
	return dir.path_join(name)


func _read(name: String):
	var t = Files.read_text(_path(name))
	return t if t is String and t != "" else null


func training() -> Dictionary:
	var stored := LearnView.parse_training(_read("training.json"))
	if _local_training == null:
		return stored
	var finished: Array = stored["finished"].duplicate()
	for id in _local_training["finished"]:
		if not (id in finished):
			finished.append(id)
	return {"finished": finished, "dismissed": stored["dismissed"] or _local_training["dismissed"]}


func tips() -> Dictionary:
	var text = _read("tips.json")
	if text == null and _local_tips != null:
		return _local_tips
	return LearnView.parse_tips(text)


func _write_training(p: Dictionary) -> void:
	_local_training = p
	Files.write_text(_path("training.json"), LearnView.serialize_training(p))


func _write_tips(t: Dictionary) -> void:
	_local_tips = t
	Files.write_text(_path("tips.json"), LearnView.serialize_tips(t))


func finish_lesson(id: String) -> void:
	var p := training()
	if not (id in p["finished"]):
		var f: Array = p["finished"].duplicate()
		f.append(id)
		_write_training({"finished": f, "dismissed": p["dismissed"]})


func dismiss_offer() -> void:
	var p := training()
	_write_training({"finished": p["finished"], "dismissed": true})


func set_tips_off(off: bool) -> void:
	var t := tips()
	_write_tips({"off": off, "seen": t["seen"]})


func see_tip(id: String) -> void:
	var t := tips()
	if not (id in t["seen"]):
		var seen: Array = t["seen"].duplicate()
		seen.append(id)
		_write_tips({"off": t["off"], "seen": seen})


## "Show the tips again": none seen, and tips on.
func reset_tips() -> void:
	_write_tips({"off": false, "seen": []})


func played_before() -> bool:
	return _local_played or FileAccess.file_exists(_path("played"))


func mark_played() -> void:
	_local_played = true
	if not FileAccess.file_exists(_path("played")):
		Files.write_text(_path("played"), "1")
