## Opening draft (src/ui/screens/draft.ts): pick one card of three for each of the run's opening
## offers, with the deck so far.
extends "res://screens/screen.gd"

const Run = preload("res://rules/run/run.gd")
const CardView = preload("res://view/card_view.gd")
const Format = preload("res://view/format.gd")
const PickGuard = preload("res://app/pick_guard.gd")

const TEXT := {
	"title": "Opening draft · %s",
	"count": "Pick %d of %d",
	"hint": "Take one card. The other two are gone.",
	"deckSoFar": "Your deck so far",
	"noCards": "No cards yet",
	"deckInfo": "%d card%s · %s per pass before the reload",
	"take": "Take %s",
	"slot": "Pick %d",
	"openDeck": "Open deck",
}

var _count: Label
var _offers: HBoxContainer
var _deck: VBoxContainer
var _info: Label
var _guard: PickGuard
var _open: Button


func build() -> void:
	_guard = PickGuard.new(app)
	var c: Dictionary = app.content["character_by_id"][app.run["characterId"]]
	_count = UI.label("", "Title", false)
	var b := page(app.header(TEXT["title"] % c["name"], _count, UI.label(TEXT["hint"], "Muted", false)))
	var tip = app.tip("draft")
	if tip != null:
		b.add_child(tip)
	_offers = UI.hbox([], T.S4)
	b.add_child(_offers)
	_info = UI.label("", "Small", false)
	_deck = UI.vbox()
	# Not in the web version: the rules let the deck be reordered during the draft, so the deck
	# screen opens from here too.
	_open = UI.button(TEXT["openDeck"], func() -> void: app.show_deck(), "GhostButton")
	_open.name = "OpenDeck"
	b.add_child(UI.panel(UI.vbox([UI.hbox([UI.expand(UI.label(TEXT["deckSoFar"].to_upper(), "Eyebrow", false)), _info, _open]), _deck])))
	_render()
	_guard.arm()


func _render() -> void:
	var run: Dictionary = app.run
	var total: int = run["draftOffers"].size()
	var offer: Array = Run.current_draft_offer(run)
	var n: int = run["deck"].size()
	_count.text = TEXT["count"] % [n + 1, total]
	for x in _offers.get_children():
		_offers.remove_child(x)
		x.queue_free()
	for i in offer.size():
		var card := CardView.card_view(offer[i], app.content)
		_offers.add_child(UI.full_card(card, {"action": {"label": TEXT["take"] % card["name"], "cb": _take.bind(i), "act": {"type": "draftPick", "index": i}}}))
	Motion.deal(_offers.get_children(), app)
	var dur := 0
	for e in run["deck"]:
		dur += CardView.card_view(e, app.content)["durationMs"]
	_open.visible = n >= 2
	_info.text = TEXT["noCards"] if n == 0 else TEXT["deckInfo"] % [n, "" if n == 1 else "s", Format.format_seconds(dur)]
	for x in _deck.get_children():
		_deck.remove_child(x)
		x.queue_free()
	var slots := []
	for i in total - n:
		slots.append(TEXT["slot"] % (n + i + 1))
	_deck.add_child(UI.deck_row(run["deck"], app.content, slots))


func _take(index: int) -> void:
	if not _guard.ready():
		return
	var picked: Control = _offers.get_child(index) if index < _offers.get_child_count() else null
	var from := picked.get_global_rect() if picked != null else Rect2()
	var picked_name := ""
	if picked != null:
		picked_name = CardView.card_view(Run.current_draft_offer(app.run)[index], app.content)["name"]
	if not app.act({"type": "draftPick", "index": index}):
		return
	if app.run["phase"] != "draft":
		app.go()
		return
	_render()
	# DESIGN.md 10.3: the picked card travels to the deck row.
	if picked != null:
		var row := _deck.get_child(0)
		var n: int = app.run["deck"].size()
		var tile: Control = row.get_child(n - 1) if n - 1 < row.get_child_count() else _deck
		Motion.travel(from, tile, app, picked_name)
	_guard.arm()
	var f := first_focusable(_offers)
	if f != null:
		f.grab_focus()


func first_focus() -> Control:
	return first_focusable(_offers)
