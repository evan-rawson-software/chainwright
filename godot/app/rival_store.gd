## The rivals collected from run links (src/ui/rivalStore.ts; DESIGN.md 6.1): rivals.json in the
## user data folder, apart from the run's save, holding the same JSON list the web version keeps
## under its storage key. The stored list is checked with the rules on every read (nothing stored is
## trusted), and every change reads the file, changes the list and writes it straight back.
##
##   read()  -> {ok: true, rivals, dropped, duplicates, overCap, unreadable} | {ok: false, error}
##   add / remove / clear -> {ok: true, value, cleaned: {invalid, duplicates, overCap, unreadable}} | {ok: false, error}
extends RefCounted

const Files = preload("res://app/files.gd")
const Err = preload("res://rules/core/err.gd")
const Rivals = preload("res://rules/run/rivals.gd")

## Godot's wording for the web version's storage failures (the web speaks of "this browser").
const BLOCKED := "The game cannot read its collected rivals."
const FULL := "The game could not write its collected rivals, so nothing was changed."

var path := "user://rivals.json"
var content: Dictionary
var cap: int = Rivals.MAX_COLLECTED_RIVALS


func _init(c: Dictionary, folder: String = "user://") -> void:
	content = c
	path = folder.path_join("rivals.json")


func _parse(text: String) -> Dictionary:
	if text == "":
		return {"list": [], "unreadable": false}
	var j := JSON.new()
	if j.parse(text) != OK:
		return {"list": [], "unreadable": true}
	var v = j.data
	if v is Array:
		return {"list": v, "unreadable": false}
	return {"list": [], "unreadable": true}


func read() -> Dictionary:
	var text = Files.read_text(path)
	if text == null:
		return {"ok": false, "error": BLOCKED}
	var p := _parse(text)
	Err.clear()
	var checked: Dictionary = Rivals.validate_rival_list(p["list"], content, cap)
	Err.clear()
	return {"ok": true, "rivals": checked["rivals"], "dropped": checked["invalid"], "duplicates": checked["duplicates"], "overCap": checked["overCap"], "unreadable": p["unreadable"]}


## The collected rivals to use (none when they cannot be read).
func rivals() -> Array:
	var l := read()
	return l["rivals"] if l["ok"] else []


static func drops_of(l: Dictionary) -> Dictionary:
	return {"invalid": l["dropped"], "duplicates": l["duplicates"], "overCap": l["overCap"], "unreadable": l["unreadable"]}


func _update(change: Callable) -> Dictionary:
	var now := read()
	if not now["ok"]:
		return {"ok": false, "error": now["error"]}
	var r: Dictionary = change.call(now["rivals"])
	var next = r["next"]
	var ok := false
	if next == null or (next as Array).is_empty():
		ok = Files.remove(path)
	else:
		ok = Files.write_text(path, JSON.stringify(next))
	if not ok:
		return {"ok": false, "error": FULL}
	return {"ok": true, "value": r["value"], "cleaned": drops_of(now)}


func add(snapshots: Array) -> Dictionary:
	return _update(func(now: Array) -> Dictionary:
		Err.clear()
		var merged: Dictionary = Rivals.merge_collected_rivals(now, snapshots, cap, content)
		Err.clear()
		return {"next": merged["rivals"], "value": merged})


func remove(key: String) -> Dictionary:
	return _update(func(now: Array) -> Dictionary:
		var next := now.filter(func(r: Dictionary) -> bool: return Rivals.rival_key(r) != key)
		return {"next": next, "value": next.size() != now.size()})


func clear() -> Dictionary:
	return _update(func(_now: Array) -> Dictionary: return {"next": null, "value": null})
