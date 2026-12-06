## Collected rivals (src/ui/screens/rivals.ts; DESIGN.md 6.1): the decks added from run links, by
## floor and character, each with its name, character, floor and row, deck size, bonus and reload, a
## deck list on request, and ways to remove one or clear them all (each confirmed). Names are
## untrusted: text only. Removal is always by rival key. Here too, a run link can be pasted.
extends "res://screens/screen.gd"

const RivalView = preload("res://view/rival_view.gd")
const RivalStore = preload("res://app/rival_store.gd")
const RivalItem = preload("res://app/rival_item.gd")
const LinkPaste = preload("res://app/link_paste.gd")

const TEXT := {
	"title": "Collected rivals",
	"backTitle": "Back to the title",
	"backSelect": "Back to character select",
	"blocked": "%s New runs use the game's bundled rivals only.",
	"none": "When another player shares a run link with you, open it to add their decks here. Until then, Rival nodes use the game's bundled rivals.",
	"some": "Decks added from run links in this game. At a Rival node, a new run uses a collected deck from that floor before the game's bundled ones, and never the same deck twice. A run in progress keeps the rivals it started with.",
	"removeAll": "Remove all",
	"remove": "Remove",
	"removeTitle": "Remove %s's deck?",
	"removeText": "%s (%s, %s) will no longer be met in new runs. A run in progress keeps its rivals. Opening the same run link again would add it back.",
	"keepIt": "Keep it",
	"removed": "Removed %s's deck (%s).",
	"alreadyRemoved": "That rival had already been removed.",
	"clearTitle": "Remove all collected rivals?",
	"clearText": "New runs will meet only the game's bundled rivals until you open more run links. A run in progress keeps its rivals. This cannot be undone.",
	"keepThem": "Keep them",
	"cleared": "All collected rivals were removed.",
}

var _back: Button
var _clear: Button


func build() -> void:
	_back = UI.button(TEXT["backTitle"] if app.run != null else TEXT["backSelect"], func() -> void: app.show_title())
	_back.name = "Back"
	var b := page(app.header(TEXT["title"], null, _back))
	var stored: Dictionary = app.rivals.read()
	if not stored["ok"]:
		b.add_child(UI.panel(UI.vbox([UI.label(TEXT["title"], "Heading"), UI.label(TEXT["blocked"] % stored["error"], "Bad")], T.S2)))
		return
	var view := RivalView.collected_view(stored["rivals"], app.content, RivalStore.drops_of(stored))
	var top := UI.vbox([UI.label(view["headline"], "Heading"), UI.label(TEXT["none"] if view["count"] == 0 else TEXT["some"], "Muted")], T.S2)
	if view["ignored"] != null:
		top.add_child(UI.label(view["ignored"], "Bad"))
	for f: Dictionary in view["floors"]:
		top.add_child(UI.label("•  " + f["line"], ""))
	if view["count"] > 0:
		_clear = UI.button(TEXT["removeAll"], _clear_all, "DangerButton")
		_clear.name = "RemoveAll"
		_clear.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
		top.add_child(_clear)
	b.add_child(UI.panel(top))
	b.add_child(UI.panel(LinkPaste.make(app)))
	var items := []
	for e: Dictionary in view["entries"]:
		var rm := UI.button(TEXT["remove"], _remove_one.bind(e), "GhostButton")
		rm.name = "Remove"
		var item := RivalItem.make(app, e, {"actions": [rm]})
		b.add_child(item)
		items.append(item)
	Motion.lines(items.slice(0, 12), app)


func _remove_one(e: Dictionary) -> void:
	var where_low: String = e["where"].to_lower()
	var ok: bool = await app.confirm({
		"title": TEXT["removeTitle"] % e["name"],
		"text": TEXT["removeText"] % [e["name"], e["character"], where_low],
		"confirm": TEXT["remove"], "cancel": TEXT["keepIt"], "danger": true,
	})
	if not ok:
		return
	var r: Dictionary = app.rivals.remove(e["key"])
	app.notify(_written(TEXT["removed"] % [e["name"], where_low] if r["value"] else TEXT["alreadyRemoved"], r["cleaned"]) if r["ok"] else r["error"])
	app.show_rivals()


func _clear_all() -> void:
	var ok: bool = await app.confirm({"title": TEXT["clearTitle"], "text": TEXT["clearText"], "confirm": TEXT["removeAll"], "cancel": TEXT["keepThem"], "danger": true})
	if not ok:
		return
	var r: Dictionary = app.rivals.clear()
	app.notify(TEXT["cleared"] if r["ok"] else r["error"])
	app.show_rivals()


func _written(text: String, cleaned: Dictionary) -> String:
	var old = RivalView.drops_words(cleaned, "removed")
	return "%s %s" % [text, old] if old != null else text


func first_focus() -> Control:
	return _back


func cancel() -> bool:
	app.show_title()
	return true
