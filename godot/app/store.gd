## Where the run and the settings are kept: two files in the user data
## folder, each written safely (files.gd). The run is the same JSON text as the web version's save
## (rules/run/save.gd). A save that cannot be read is moved aside (never deleted) and reported with
## the web version's wording; nothing here can crash the game.
extends RefCounted

const Files = preload("res://app/files.gd")
const Save = preload("res://rules/run/save.gd")
const Err = preload("res://rules/core/err.gd")

const FX_MODES := ["full", "reduced", "off"]

var dir := "user://"
var content: Dictionary


func _init(c: Dictionary, folder: String = "user://") -> void:
	content = c
	dir = folder


func run_path() -> String:
	return dir.path_join("run.json")


func settings_path() -> String:
	return dir.path_join("settings.json")

## {kind: "none"} | {kind: "ok", state, text} | {kind: "corrupt", error} | {kind: "unavailable", error}.
func load_run() -> Dictionary:
	var text = Files.read_text(run_path())
	if text == null:
		return {"kind": "unavailable", "error": "The game cannot read its save."}
	if text == "":
		return {"kind": "none"}
	Err.clear()
	var r: Dictionary = Save.deserialize_run(text, content)
	Err.clear()
	if r.get("ok") == true:
		return {"kind": "ok", "state": r["state"], "text": text}
	# Kept aside for a look later; the next run's save replaces run.json.
	Files.write_text(dir.path_join("run-unreadable.json"), text)
	Files.remove(run_path())
	return {"kind": "corrupt", "error": str(r.get("error", "Saved run is corrupt."))}


## Write the run. False when it could not be written (the previous save is still there).
func save_run(state: Dictionary) -> bool:
	Err.clear()
	var text := Save.serialize_run(state)
	if Err.failed():
		Err.clear()
		return false
	return Files.write_text(run_path(), text)


func clear_run() -> bool:
	return Files.remove(run_path())


## The settings, with defaults for anything missing or unreadable.
func load_settings() -> Dictionary:
	var out := {"effects": "full", "fullscreen": false, "displayName": ""}
	var text = Files.read_text(settings_path())
	if text is String and text != "":
		var v = JSON.parse_string(text)
		if v is Dictionary:
			if v.get("effects") in FX_MODES:
				out["effects"] = v["effects"]
			if v.get("fullscreen") is bool:
				out["fullscreen"] = v["fullscreen"]
			if v.get("displayName") is String:
				out["displayName"] = (v["displayName"] as String).substr(0, 40)
	return out


func save_settings(s: Dictionary) -> bool:
	return Files.write_text(settings_path(), JSON.stringify(s, " ") + "\n")
