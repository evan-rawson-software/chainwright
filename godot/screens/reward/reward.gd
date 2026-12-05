## Reward after a win (src/ui/screens/reward.ts): take one of three cards (it goes at the end of the
## deck) or skip. It opens with the recap of the fight it rewards.
extends "res://screens/screen.gd"

const Run = preload("res://rules/run/run.gd")
const CardView = preload("res://view/card_view.gd")
const PickGuard = preload("res://app/pick_guard.gd")
const RunBar = preload("res://app/run_bar.gd")
const FightRecap = preload("res://app/fight_recap.gd")

const TEXT := {
	"title": "Reward · %s%s",
	"floorPart": "Floor %d, ",
	"theBoss": "the boss",
	"row": "row %d",
	"hint": "Take one card, or skip.",
	"boss": "The boss drops three rare cards.",
	"elite": "Elites offer rarer cards.",
	"rival": "A Rival node gives an elite's reward, with rarer cards.",
	"lede": "The card you take goes at the end of your deck, at position %d. A longer deck takes longer to come back around to its best cards, so skipping can be the stronger choice.",
	"take": "Take %s",
	"skipFinish": "Skip the card and finish the run",
	"skipFloor": "Skip the card and go on to floor %d",
	"skip": "Skip this reward",
	"yourDeck": "Your deck",
	"newSlot": "A new card goes in the dashed slot",
	"newCard": "New card",
}

var _guard: PickGuard
var _offers: HBoxContainer


func build() -> void:
	var run: Dictionary = app.run
	var c: Dictionary = app.content
	var reward: Dictionary = run["reward"]
	var node: Dictionary = Run.get_node(run, reward["nodeId"])
	var at_boss: bool = node["type"] == "boss"
	var floors := Run.floor_count(c)
	var last_floor: bool = run["floor"] >= floors
	_guard = PickGuard.new(app)
	var title: String = TEXT["title"] % [TEXT["floorPart"] % run["floor"] if floors > 1 else "", TEXT["theBoss"] if at_boss else TEXT["row"] % node["row"]]
	title = title.replace("· the", "· The")
	var b := page(app.header(title, null, UI.label(TEXT["hint"], "Muted", false)))
	var tip = app.tip("reward")
	var recap := FightRecap.make(app)
	if tip == null and recap != null:
		tip = app.tip("afterFight")
	if tip != null:
		b.add_child(tip)
	if recap != null:
		b.add_child(recap)
	b.add_child(RunBar.make(app))
	var kind := ""
	if at_boss:
		kind = TEXT["boss"]
	elif node["type"] == "elite":
		kind = TEXT["elite"]
	elif node["type"] == "rival":
		kind = TEXT["rival"]
	b.add_child(UI.label(((kind + " ") if kind != "" else "") + TEXT["lede"] % (run["deck"].size() + 1), "Lead"))
	_offers = UI.hbox([], T.S4)
	for i in reward["offer"].size():
		var card := CardView.card_view(reward["offer"][i], c)
		_offers.add_child(UI.full_card(card, {"size": "small", "action": {"label": TEXT["take"] % card["name"], "cb": _take.bind(i), "act": {"type": "takeReward", "index": i}}}))
	b.add_child(_offers)
	var skip_text: String = (TEXT["skipFinish"] if last_floor else TEXT["skipFloor"] % (run["floor"] + 1)) if at_boss else TEXT["skip"]
	var skip := UI.button(skip_text, _skip, "", true)
	skip.set_meta("act", {"type": "skipReward"})
	skip.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	b.add_child(skip)
	b.add_child(UI.panel(UI.vbox([
		UI.hbox([UI.expand(UI.label(TEXT["yourDeck"].to_upper(), "Eyebrow", false)), UI.label(TEXT["newSlot"], "Small", false)]),
		UI.deck_row(run["deck"], c, [TEXT["newCard"]]),
	])))
	_guard.arm()


func first_focus() -> Control:
	return first_focusable(_offers)


func _take(index: int) -> void:
	if not _guard.ready():
		return
	if app.act({"type": "takeReward", "index": index}):
		app.go()


func _skip() -> void:
	if not _guard.ready():
		return
	if app.act({"type": "skipReward"}):
		app.go()
