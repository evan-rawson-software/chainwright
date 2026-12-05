## The fight recap (src/ui/screens/fightRecap.ts): the screen the game lands on after a run's fight
## (the reward, the event, the run summary) opens with one row with the outcome, the length, health
## lost and health now, gold earned, and "Watch the fight again"; then the opponent's details folded
## away.
extends RefCounted

const Motion = preload("res://app/motion.gd")
const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const UI = preload("res://app/ui.gd")
const Fights = preload("res://rules/run/fights.gd")
const CardView = preload("res://view/card_view.gd")
const RunView = preload("res://view/run_view.gd")
const RivalView = preload("res://view/rival_view.gd")

const TEXT := {
	"length": "Length",
	"lost": "Health lost",
	"now": "Health now",
	"gold": "Gold earned",
	"goldHave": "%d (you have %d)",
	"goldNone": "None from this fight",
	"watch": "Watch the fight again",
	"partOf": " · Part of %s: %s.",
	"afterReward": "after the reward, the event goes on",
	"goesOn": "the event goes on",
	"where": "Where: %s.",
	"rivalSummary": "Your opponent: %s, a rival playing %s — see their deck%s",
	"enemySummary": "Your opponent: %s — their plan and deck%s",
	"stoodIn": "This was a Rival node, but no other player's deck was available for it, so an elite stood in.",
	"startedWith": "It started the fight with %s.",
	"theirDeck": "Their deck: %s.",
	"playing": "Playing %s",
	"inPlayOrder": "Their deck, in play order · %s",
}


## The recap panel, or null when the run has no fight to recap here.
static func make(app: Node) -> Control:
	var run = app.run
	if run == null:
		return null
	var record = RunView.recap_fight(run)
	if record == null:
		return null
	var c: Dictionary = app.content
	var o: Dictionary = RunView.fight_outcome(record, run["map"]["rows"], c)
	var verdict := UI.label(o["verdict"], "Title", false)
	verdict.add_theme_color_override("font_color", P.GOOD if o["won"] else P.BAD_TEXT)
	var line := UI.label(o["recap"], "Lead", false)
	line.clip_text = true
	line.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	line.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	line.custom_minimum_size.x = 160
	var figs := UI.hbox([], T.S4)
	var pairs := [[TEXT["length"], o["length"]], [TEXT["lost"], str(o["lost"])], [TEXT["now"], RunView.health_line(o["healthAfter"], o["maxHealth"])]]
	if o["won"]:
		pairs.append([TEXT["gold"], TEXT["goldHave"] % [o["gold"], run["gold"]] if o["gold"] > 0 else TEXT["goldNone"]])
	for kv: Array in pairs:
		figs.add_child(UI.vbox([UI.label(kv[0], "Small", false), UI.label(kv[1], "Strong", false)], 0))
	var head := UI.hbox([verdict, line, figs], T.S4)
	if app.can_watch_again():
		var w := UI.button(TEXT["watch"], func() -> void: app.watch_again())
		head.add_child(w)
	var note := ""
	if o["eventName"] != null and o["won"] and run["phase"] != "over":
		note = TEXT["partOf"] % [o["eventName"], TEXT["afterReward"] if run["phase"] == "reward" else TEXT["goesOn"]]
	var box := UI.vbox([head, _opponent(app, record, o, note)], T.S2)
	var p := UI.panel(box)
	var sb := T.box(P.SLATE, P.GOOD.darkened(0.35) if o["won"] else P.BAD.darkened(0.3), 1, 10, T.S3)
	sb.border_width_left = 4
	p.add_theme_stylebox_override("panel", sb)
	p.name = "Recap"
	# DESIGN.md 10.3: the recap's lines arrive in order.
	Motion.lines([verdict, line] + figs.get_children(), app)
	return p


static func _opponent(app: Node, record: Dictionary, o: Dictionary, note: String) -> Control:
	var c: Dictionary = app.content
	var where := UI.label(TEXT["where"] % o["where"], "Small")
	var enemy: Dictionary = Fights.fight_opponent(record, c)
	if enemy.get("rival") != null:
		var r: Dictionary = enemy["rival"]
		var v := RivalView.rival_fight_view(r, c)
		var body := UI.vbox([where, UI.label(v["name"], "Strong"), UI.label(TEXT["playing"] % v["character"]), UI.label("%s %s" % [v["recorded"], v["source"]])], T.S2)
		if v["extras"] != null:
			body.add_child(UI.label("%s." % v["extras"], "Small"))
		body.add_child(UI.label((TEXT["inPlayOrder"] % v["deckLine"]).to_upper(), "Eyebrow"))
		body.add_child(UI.deck_row(r["deck"], c))
		var names := PackedStringArray()
		for e in r["deck"]:
			names.append(CardView.name_with_marks(CardView.card_view(e, c)))
		body.add_child(UI.label(", ".join(names), "Small"))
		return UI.fold(TEXT["rivalSummary"] % [v["name"], v["character"], note], body)
	var body := UI.vbox([where, UI.label(enemy["plan"])], T.S2)
	if RunView.elite_stood_in_for_rival(app.run, record):
		body.add_child(UI.label(TEXT["stoodIn"], "Muted"))
	var bonus := RunView.bonus_words(Fights.battle_of(record, c)["input"]["b"].get("bonus"))
	if bonus != "":
		body.add_child(UI.label(TEXT["startedWith"] % bonus, "Small"))
	body.add_child(UI.label(TEXT["theirDeck"] % ", ".join(PackedStringArray(o["enemyDeck"])), "Small"))
	return UI.fold(TEXT["enemySummary"] % [enemy["name"], note], body)
