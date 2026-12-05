## Event (src/ui/screens/event.ts): the scene and each choice with what it does (unavailable ones
## with the reason); after choosing, the outcome and a running log, and each step in place: a card
## from the deck (before/after preview, a confirmation for a removal or a transform), one of several
## offered cards, or the event's fight. Then back to the map. Everything comes from event_view.gd.
extends "res://screens/screen.gd"

const Run = preload("res://rules/run/run.gd")
const RunView = preload("res://view/run_view.gd")
const EventView = preload("res://view/event_view.gd")
const PickerView = preload("res://view/picker_view.gd")
const PickGuard = preload("res://app/pick_guard.gd")
const RunBar = preload("res://app/run_bar.gd")
const DeckPicker = preload("res://app/deck_picker.gd")
const FightRecap = preload("res://app/fight_recap.gd")

const TEXT := {
	"title": "Floor %d · Event, row %d",
	"event": "Event",
	"chose": "You chose: ",
	"chosen": "You chose: %s.",
	"happened": "What happened",
	"what": "What do you do?",
	"unavailable": "Unavailable: ",
	"toChoose": "%s (%d to choose)",
	"confirmEmpty": "Choose a card from your deck. You confirm before it happens.",
	"plainEmpty": "Choose a card from your deck to see it before and after.",
	"chooseAgain": "Choose again",
	"pickDone": "%s: done.",
	"pickText": "%s (position %d): %s",
	"takeLeft": "Take a card (%d picks left)",
	"take": "Take a card",
	"takeNote": "The card you take goes at the end of your deck, at position %d.",
	"takeCard": "Take %s",
	"took": "Took %s.",
	"fizzleWarn": "%s on the first pass. Open the deck to see why.",
	"inOrder": "Your deck, in play order",
	"openDeck": "Open deck",
	"start": "Start the fight",
	"back": "Back to the map",
}

var _guard: PickGuard
var _bar_wrap: VBoxContainer
var _body: VBoxContainer
var _recap: Control
var _focus_target: Control
var _picker: Control


func build() -> void:
	var run: Dictionary = app.run
	var node: Dictionary = Run.current_node(run)
	_guard = PickGuard.new(app)
	var b := page(app.header(TEXT["title"] % [run["floor"], node["row"]]))
	var tip = app.tip("event")
	_recap = FightRecap.make(app)
	if tip == null and _recap != null:
		tip = app.tip("afterFight")
	if tip != null:
		b.add_child(tip)
	if _recap != null:
		b.add_child(_recap)
	_bar_wrap = UI.vbox()
	b.add_child(_bar_wrap)
	_body = UI.vbox([], T.S4)
	b.add_child(_body)
	_render()


func first_focus() -> Control:
	return _focus_target


func _act(action: Dictionary, said: String = "") -> void:
	if not _guard.ready():
		return
	if not app.act(action):
		return
	if _recap != null and is_instance_valid(_recap):
		_recap.queue_free()
		_recap = null
	if app.run == null or app.run["phase"] != "event":
		app.go()
		return
	_render()
	if said != "":
		app.notify(said)
	if _focus_target != null:
		_focus_target.grab_focus()


func _render() -> void:
	var run: Dictionary = app.run
	var m: Dictionary = EventView.event_screen(run, app.content)
	for x in _bar_wrap.get_children():
		_bar_wrap.remove_child(x)
		x.queue_free()
	_bar_wrap.add_child(RunBar.make(app))
	for x in _body.get_children():
		_body.remove_child(x)
		x.queue_free()
	_picker = null
	var name := UI.label(m["name"], "Heading")
	name.add_theme_font_size_override("font_size", 30)
	var scene := UI.vbox([UI.label(TEXT["event"].to_upper(), "Eyebrow", false), name, UI.label(m["text"], "Lead")], T.S2)
	if m["chosen"]:
		scene.add_child(_happened(m))
	_body.add_child(UI.panel(scene))
	_body.add_child(_stage(m["stage"]))
	_guard.arm()


func _happened(m: Dictionary) -> Control:
	var chose := RichTextLabel.new()
	chose.bbcode_enabled = true
	chose.fit_content = true
	chose.scroll_active = false
	chose.add_theme_color_override("default_color", P.MUTED)
	chose.add_theme_font_size_override("normal_font_size", T.SIZE_BODY)
	chose.add_theme_font_size_override("bold_font_size", T.SIZE_BODY)
	chose.add_theme_font_override("bold_font", T.sans_bold())
	chose.text = "%s[b][color=#%s]%s[/color][/b]" % [TEXT["chose"], P.BONE.to_html(false), _esc(str(m["choiceLabel"]) if m["choiceLabel"] != null else "")]
	var box := UI.vbox([chose], T.S2)
	for t: String in m["outcomes"]:
		box.add_child(UI.label(t))
	if m["log"].size() > 0:
		box.add_child(UI.label(TEXT["happened"].to_upper(), "Eyebrow", false))
		for l: String in m["log"]:
			box.add_child(UI.label("•  " + l, "Small"))
	return box


static func _esc(s: String) -> String:
	return s.replace("[", "[lb]")


func _stage(stage: Dictionary) -> Control:
	var run: Dictionary = app.run
	_focus_target = null
	match stage["kind"]:
		"choose":
			var list := UI.vbox([UI.label(TEXT["what"].to_upper(), "Eyebrow", false)], T.S2)
			for c: Dictionary in stage["choices"]:
				var b := _choice(c)
				list.add_child(b)
				if _focus_target == null and not b.disabled:
					_focus_target = b
			return list
		"pickCard":
			var w: Dictionary = stage["words"]
			var op: String = stage["op"]
			var title: String = TEXT["toChoose"] % [w["title"], stage["remaining"]] if stage["remaining"] > 1 else w["title"]
			var hint := w["hint"] as String
			if stage["filterText"] != null:
				hint += " " + stage["filterText"]
			var opts := {
				"app": app, "guard": _guard, "rows": stage["rows"],
				"empty_text": TEXT["confirmEmpty"] if w["confirms"] else TEXT["plainEmpty"],
				"action_label": func(r: Dictionary) -> String: return PickerView.pick_action(op, r["card"], r["after"]),
				"act": func(r: Dictionary) -> Dictionary: return {"type": "pickEventCard", "index": r["slot"]},
				"on_pick": func(r: Dictionary) -> void: _act({"type": "pickEventCard", "index": r["slot"]}, TEXT["pickDone"] % PickerView.pick_action(op, r["card"], r["after"])),
			}
			if w["confirms"]:
				opts["confirm"] = func(r: Dictionary) -> Dictionary:
					var a := PickerView.pick_action(op, r["card"], r["after"])
					return {"title": a + "?", "text": TEXT["pickText"] % [r["card"]["name"], r["slot"] + 1, w["hint"]], "confirm": a, "cancel": TEXT["chooseAgain"], "danger": true}
			_picker = DeckPicker.make(opts)
			_focus_target = _picker.first_button()
			return UI.panel(UI.vbox([UI.label(title, "Heading"), UI.label(hint, "Muted"), _picker], T.S3))
		"takeCard":
			var offers := UI.hbox([], T.S4)
			for i in stage["offer"].size():
				var card: Dictionary = stage["offer"][i]
				offers.add_child(UI.full_card(card, {"action": {"label": TEXT["takeCard"] % card["name"], "cb": func() -> void: _act({"type": "takeEventCard", "index": i}, TEXT["took"] % card["name"]), "act": {"type": "takeEventCard", "index": i}}}))
			_focus_target = first_focusable(offers)
			var t: String = TEXT["takeLeft"] % stage["remaining"] if stage["remaining"] > 1 else TEXT["take"]
			return UI.vbox([UI.label(t, "Heading"), UI.label(TEXT["takeNote"] % (run["deck"].size() + 1), "Muted"), offers], T.S3)
		"fight":
			var fizzles: Array = Run.deck_fizzles(run, app.content)
			var flag = RunView.fizzle_flag(fizzles.size())
			var box := UI.vbox([UI.label(stage["title"], "Heading"), UI.label(stage["text"], "Lead")], T.S3)
			if flag != null:
				box.add_child(UI.label(TEXT["fizzleWarn"] % flag, "Bad"))
			var open := UI.button(TEXT["openDeck"], func() -> void: app.show_deck(), "", true)
			open.name = "OpenDeck"
			var start := UI.button(TEXT["start"], func() -> void: _act({"type": "startFight"}), "FightButton", true)
			start.set_meta("act", {"type": "startFight"})
			box.add_child(UI.hbox([open, start], T.S3))
			box.add_child(UI.label(TEXT["inOrder"].to_upper(), "Eyebrow", false))
			box.add_child(UI.deck_row(run["deck"], app.content, [], fizzles))
			_focus_target = start
			return UI.panel(box)
	var back := UI.button(TEXT["back"], func() -> void: _act({"type": "leaveEvent"}), "PrimaryButton", true)
	back.set_meta("act", {"type": "leaveEvent"})
	back.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	_focus_target = back
	return back


func _choice(c: Dictionary) -> Button:
	var b := Button.new()
	b.focus_mode = Control.FOCUS_ALL
	b.disabled = not c["available"]
	b.set_meta("act", {"type": "chooseEventOption", "index": c["index"]})
	b.pressed.connect(func() -> void: _act({"type": "chooseEventOption", "index": c["index"]}, TEXT["chosen"] % c["label"]))
	var box := UI.vbox([UI.label(c["label"], "Strong"), UI.label(c["summary"], "Muted")], 2)
	if not c["available"]:
		box.add_child(UI.label(TEXT["unavailable"] + str(c["reason"] if c["reason"] != null else ""), "Bad"))
	var m := MarginContainer.new()
	for s in ["left", "right", "top", "bottom"]:
		m.add_theme_constant_override("margin_" + s, T.S3)
	m.add_child(box)
	m.set_anchors_preset(Control.PRESET_FULL_RECT)
	m.mouse_filter = Control.MOUSE_FILTER_IGNORE
	for x in box.get_children():
		(x as Control).mouse_filter = Control.MOUSE_FILTER_IGNORE
	box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	if b.disabled:
		m.modulate = Color(1, 1, 1, 0.6)
	b.add_child(m)
	var fit := func() -> void: b.custom_minimum_size.y = m.get_combined_minimum_size().y
	m.minimum_size_changed.connect(fit)
	fit.call()
	return b


func cancel() -> bool:
	return _picker != null and _picker.cancel()
