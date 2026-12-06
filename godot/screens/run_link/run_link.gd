## Opening a run link (src/ui/screens/runLink.ts; DESIGN.md 6.1): who it is from and how many decks
## it carries per floor and character, each deck to look at, then Add or Don't add. A refused link
## shows the run module's reason. Either way the player then goes on to the title (or character
## select); a saved run is never touched here. The name in a link is untrusted: text only.
extends "res://screens/screen.gd"

const Err = preload("res://rules/core/err.gd")
const RunLink = preload("res://rules/run/run_link.gd")
const RivalView = preload("res://view/rival_view.gd")
const RivalItem = preload("res://app/rival_item.gd")

const TEXT := {
	"title": "Run link",
	"onwardRun": "Go to my saved run",
	"onward": "Continue",
	"refusedEyebrow": "Run link refused",
	"refusedTitle": "This run link cannot be used",
	"nothingAdded": "Nothing was added to your collected rivals.",
	"eyebrow": "A run link",
	"from": "Rivals from %s",
	"unnamed": "Rivals from an unnamed player",
	"unnamedNote": "The player who shared this link gave no name, so their decks appear as \"%s\".",
	"keep": "Adding them keeps these decks in this game as rivals. Your next new runs can meet them at Rival nodes on the same floor; a run already in progress keeps the rivals it started with.",
	"cannotAdd": "%s They cannot be added here.",
	"addOne": "Add this rival",
	"addMany": "Add these %d rivals",
	"skip": "Don't add",
	"unchanged": "Your saved run is not changed either way.",
	"decksOne": "The deck in this link",
	"decksMany": "The %d decks in this link",
	"notAddedFrom": "The decks from %s were not added.",
	"notAdded": "The decks from that link were not added.",
	"anUnnamed": "an unnamed player",
	"addFailed": "%s Nothing was added.",
}

## The link's "cw…" text (set by the app before build).
var payload := ""
var view: Dictionary
var _first: Button
var _status: Label


func build() -> void:
	Err.clear()
	var decoded: Dictionary = RunLink.decode_run_link(payload, app.content)
	Err.clear()
	var stored: Dictionary = app.rivals.read()
	view = RivalView.import_view(decoded, stored["rivals"] if stored["ok"] else null, app.content)
	var has_run: bool = app.run != null and app.run["phase"] != "over"
	var onward: String = TEXT["onwardRun"] if has_run else TEXT["onward"]
	var b := page(app.header(TEXT["title"]))
	if view["kind"] == "refused":
		_first = UI.button(onward, func() -> void: app.leave_run_link(), "PrimaryButton", true)
		_first.name = "Continue"
		_first.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
		var reason := UI.label(view["reason"], "Lead")
		reason.name = "Reason"
		b.add_child(UI.panel(UI.vbox([
			UI.label(TEXT["refusedEyebrow"].to_upper(), "Eyebrow", false),
			UI.label(TEXT["refusedTitle"], "Heading"),
			reason,
			UI.label(TEXT["nothingAdded"], "Muted"),
			_first,
		], T.S3), "BadPanel"))
		return
	var named: bool = view["named"]
	var top := UI.vbox([UI.label(TEXT["eyebrow"].to_upper(), "Eyebrow", false)], T.S3)
	var who := UI.label(TEXT["from"] % view["from"] if named else TEXT["unnamed"], "Heading")
	who.name = "From"
	top.add_child(who)
	if not named:
		top.add_child(UI.label(TEXT["unnamedNote"] % view["from"], "Muted"))
	top.add_child(UI.label(view["lead"], "Lead"))
	for f: Dictionary in view["floors"]:
		top.add_child(UI.label("•  " + f["line"], ""))
	top.add_child(UI.label(TEXT["keep"], "Muted"))
	if view["preview"] != null:
		var pv := UI.label(view["preview"], "Strong")
		pv.name = "Preview"
		top.add_child(pv)
	if not view["canAdd"]:
		top.add_child(UI.label(TEXT["cannotAdd"] % ("" if stored["ok"] else stored["error"]), "Bad"))
	_status = UI.label("", "Bad")
	_status.name = "Status"
	_status.hide()
	top.add_child(_status)
	var n: int = view["count"]
	_first = UI.button(TEXT["addOne"] if n == 1 else TEXT["addMany"] % n, _add, "PrimaryButton", true)
	_first.name = "Add"
	_first.disabled = not view["canAdd"]
	var skip := UI.button(TEXT["skip"], _skip, "", true)
	skip.name = "Skip"
	top.add_child(UI.hbox([_first, skip], T.S3))
	if has_run:
		top.add_child(UI.label(TEXT["unchanged"], "Small"))
	b.add_child(UI.panel(top))
	# Each deck, to look at before deciding (DESIGN.md 6.1). Add and Don't add stay above.
	b.add_child(UI.label((TEXT["decksOne"] if n == 1 else TEXT["decksMany"] % n).to_upper(), "Eyebrow", false))
	var items := []
	for e: Dictionary in view["entries"]:
		var item := RivalItem.make(app, e, {"showName": false})
		b.add_child(item)
		items.append(item)
	Motion.lines(items, app)


func _finish(text: String) -> void:
	app.notify(text)
	app.leave_run_link()


func _add() -> void:
	var r: Dictionary = app.rivals.add(view["snapshots"])
	if not r["ok"]:
		_status.text = TEXT["addFailed"] % r["error"]
		_status.show()
		return
	_finish(RivalView.merge_message(r["value"], view["from"] if view["named"] else TEXT["anUnnamed"], r["cleaned"]))


func _skip() -> void:
	_finish(TEXT["notAddedFrom"] % view["from"] if view["named"] else TEXT["notAdded"])


func first_focus() -> Control:
	return _first if _first != null and not _first.disabled else null


func cancel() -> bool:
	if view.get("kind") == "refused":
		app.leave_run_link()
	else:
		_skip()
	return true
