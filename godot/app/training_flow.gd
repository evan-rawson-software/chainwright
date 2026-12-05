## Training (src/ui/screens/training.ts; DESIGN.md 9.1): four short lessons on the real arrange and
## combat screens, given a deck or a fight that does not come from a run. Each lesson: an intro, at
## most one task on the arrange screen, a short fight that pauses while the coach panel points at one
## thing at a time, and an end with a button for the next lesson. Training never acts on the run or
## writes its save (every Training screen is shown aside); "Leave Training" goes back to exactly
## where the player came from (app.leave_aside). Its fights never move on by themselves.
extends RefCounted

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const UI = preload("res://app/ui.gd")
const Err = preload("res://rules/core/err.gd")
const Text = preload("res://rules/tutorial/text.gd")
const Lesson = preload("res://rules/tutorial/lesson.gd")
const CardView = preload("res://view/card_view.gd")
const LearnView = preload("res://view/learn_view.gd")
const Coach = preload("res://app/coach.gd")

## How long the task waits without progress before it offers a hint, then the answer.
const HINT_AFTER_MS := 20000

const TEXT := {
	"title": "Training · Lesson %d of %d",
	"barK": "Training",
	"barWhere": "  Lesson %d of %d: ",
	"leave": "Leave Training",
	"fightTitle": "%s · You vs %s",
	"opponent": "Opponent",
	"toTask": "Go to the task",
	"continue": "Continue",
	"startFight": "Start the fight",
	"taskK": "Your task",
	"showHint": "Show a hint",
	"hint": "Hint: %s",
	"showAnswer": "Show the answer",
	"answer": "Answer: %s The order: %s.",
	"useAnswer": "Put the cards in this order",
	# Godot's controls in place of the web's (drag, move buttons, Alt + arrow keys).
	"lede": "Pick a card up and move it: drag it with the mouse, or select it and press Enter (the gamepad's A), move it with the arrow keys or the d-pad, and press Enter or A again to put it down. The move buttons, and Alt + arrow keys, move the selected card too. The fight starts once the task is done.",
}


static func fill(app: Node, t: String) -> String:
	Err.clear()
	var s = Text.fill_text(t, app.content)
	Err.clear()
	return str(s)


static func lessons(app: Node) -> Array:
	return app.tutorial["lessons"]


static func title(app: Node, i: int) -> String:
	return TEXT["title"] % [i + 1, lessons(app).size()]


## Start Training at a lesson (by id; the first when not found).
static func start(app: Node, lesson_id: String = "") -> void:
	var i := 0
	var ls := lessons(app)
	for k in ls.size():
		if ls[k]["id"] == lesson_id:
			i = k
	show_intro(app, i)


## "Training  Lesson 2 of 4: Energy", and the way out: under the top bar of every Training screen.
static func bar(app: Node, i: int) -> Control:
	var lesson: Dictionary = lessons(app)[i]
	var k := UI.label(TEXT["barK"].to_upper(), "Eyebrow", false)
	k.add_theme_color_override("font_color", P.ENERGY)
	var where := UI.label(TEXT["barWhere"] % [i + 1, lessons(app).size()], "", false)
	var name := UI.label(fill(app, lesson["title"]), "Strong", false)
	var gap := Control.new()
	gap.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var leave := UI.button(TEXT["leave"], func() -> void: app.leave_aside())
	leave.name = "LeaveTraining"
	var row := UI.hbox([k, where, name, gap, leave], T.S2)
	for c in row.get_children():
		(c as Control).size_flags_vertical = Control.SIZE_SHRINK_CENTER
	var p := UI.panel(row, "Panel2")
	p.name = "TrainingBar"
	return p


## What comes after a stage of a lesson ("intro", "before", "main" or "task").
static func next(app: Node, i: int, done: String, order: Array) -> void:
	var lesson: Dictionary = lessons(app)[i]
	var fights := Lesson.lesson_fights(lesson)
	if done == "intro":
		if fights[0] == "before":
			show_fight(app, i, "before", lesson["deck"])
		elif lesson.get("task") != null:
			show_task(app, i, lesson["deck"], 0)
		else:
			show_fight(app, i, "main", lesson["deck"])
	elif done == "before":
		show_task(app, i, lesson["deck"], 0)
	elif done == "task":
		show_fight(app, i, "main", order)
	else:
		show_done(app, i)


static func show_intro(app: Node, i: int) -> void:
	app.show_aside("training", func(s: Control) -> void:
		s.index = i
		s.stage = "intro")


static func show_done(app: Node, i: int) -> void:
	app.learn.finish_lesson(lessons(app)[i]["id"])
	app.show_aside("training", func(s: Control) -> void:
		s.index = i
		s.stage = "done")


static func show_fight(app: Node, i: int, fight: String, order: Array, from_step: int = 1) -> void:
	var lesson: Dictionary = lessons(app)[i]
	var c: Dictionary = app.content
	Err.clear()
	var plan: Dictionary = Lesson.plan_lesson_fight(lesson, fight, order, c)
	Err.clear()
	var name := func(id: String) -> String: return CardView.card_view(id, c)["name"]
	var holds := []
	for m: Dictionary in plan["moments"]:
		holds.append(m["t"])
	var state := {"coach": null}
	var start_ms: int = plan["moments"][from_step - 1]["t"] if from_step - 1 < plan["moments"].size() else 0
	app.show_aside("lessonFight", func(s: Control) -> void:
		s.src = {
			"result": plan["result"],
			"stopMs": plan["endMs"],
			"title": TEXT["fightTitle"] % [title(app, i), lesson["opponent"]["name"]],
			"opponent": {"name": lesson["opponent"]["name"], "role": fill(app, lesson["opponent"]["role"]), "kind": TEXT["opponent"]},
			"finishLabel": TEXT["toTask"] if fight == "before" else TEXT["continue"],
			"finishShown": false,
			"autoFinish": false,
			"onFinish": func() -> void: next(app, i, fight, order),
			"pre": [bar(app, i)],
			"startMs": start_ms,
			"coach": {
				"holds": holds,
				"on_hold": func(k: int, screen: Control) -> void:
					var m: Dictionary = plan["moments"][k]
					var co: Control = Coach.new()
					co.setup({
						"text": fill(app, m["text"]),
						"targetName": LearnView.target_words(m["target"], lesson, name),
						"step": k + 1,
						"total": plan["moments"].size(),
						"target_rect": func() -> Rect2: return screen.coach_rect(m["target"]) if is_instance_valid(screen) else Rect2(),
						"motion": app.settings.get("effects", "full") != "off",
						"on_continue": func() -> void:
							state["coach"] = null
							screen.coach_resume()
							_refocus(screen),
						"on_skip": func() -> void:
							state["coach"] = null
							screen.coach_skip()
							_refocus(screen),
					})
					state["coach"] = co
					screen.add_child(co),
				"on_skip": func() -> void:
					var co = state["coach"]
					state["coach"] = null
					if co != null and is_instance_valid(co):
						co.close(),
			},
		})


## Focus after the coach panel closes: the fight's controls (the panel had it).
static func _refocus(screen: Control) -> void:
	if not is_instance_valid(screen) or not screen.is_inside_tree():
		return
	var f := screen.get_viewport().gui_get_focus_owner()
	if f == null or not f.is_visible_in_tree():
		var first: Control = screen.first_focus()
		if first != null and first.is_visible_in_tree() and not (first is BaseButton and (first as BaseButton).disabled):
			first.grab_focus()
		else:
			var any: Control = screen.first_focusable(screen)
			if any != null:
				any.grab_focus()


## The task on the arrange screen. help: 0 nothing offered yet, 1 the hint offered, 2 the answer
## offered, -1 ("applied") drawn again after "Put the cards in this order".
static func show_task(app: Node, i: int, start_order: Array, help: int) -> void:
	var lesson: Dictionary = lessons(app)[i]
	var c: Dictionary = app.content
	var panel := TaskPanel.new()
	panel.setup(app, i, lesson, help)
	var fight_btn := UI.button(TEXT["startFight"], func() -> void: next(app, i, "task", panel.order), "FightButton")
	fight_btn.name = "StartFight"
	panel.start_btn = fight_btn
	panel.order = start_order.duplicate()
	app.show_aside("lessonTask", func(s: Control) -> void:
		s.src = {
			"title": title(app, i),
			"deck": start_order.duplicate(),
			"extras": {},
			"reloadMs": c["rules"]["reloadMs"],
			"summaryExtras": {"reload": null, "bonus": null},
			"action": fight_btn,
			"lede": TEXT["lede"],
			"save": func(_deck: Array) -> bool: return true,
			"on_change": panel.on_change,
			"pre": [bar(app, i), panel],
		})
	# After "Put the cards in this order" the task is met: the next step is the fight.
	if help == -1:
		fight_btn.grab_focus.call_deferred()


## The task panel: the goal, its status now, and the help offered over time.
class TaskPanel extends PanelContainer:
	const T = preload("res://app/theme.gd")
	const P = preload("res://app/palette.gd")
	const UI = preload("res://app/ui.gd")
	const Lesson = preload("res://rules/tutorial/lesson.gd")
	const LearnView = preload("res://view/learn_view.gd")
	const CardView = preload("res://view/card_view.gd")

	var app: Node
	var i := 0
	var lesson: Dictionary
	var task: Dictionary
	var order: Array = []
	var start_btn: Button
	var status: Label
	var help_box: VBoxContainer
	var applied := false
	var offered := 0
	var hint_shown := false
	var answer_shown := false
	var best := -1
	## When the next help is offered (app.now_ms), or -1.
	var due := -1

	static func _flow() -> GDScript:
		return load("res://app/training_flow.gd")

	func setup(a: Node, index: int, l: Dictionary, help: int) -> void:
		app = a
		i = index
		lesson = l
		task = l["task"]
		applied = help == -1
		offered = 2 if applied else help
		name = "TaskPanel"
		status = UI.label("", "Strong")
		status.name = "TaskStatus"
		help_box = UI.vbox([], T.S2)
		help_box.name = "Help"
		add_child(UI.vbox([UI.label(TEXT["taskK"].to_upper(), "Eyebrow", false), UI.label(_flow().fill(app, task["text"]), "Lead"), status, help_box], T.S2))
		_render_help()

	func on_change(forecast: Dictionary, deck: Array) -> void:
		order = []
		for e in deck:
			order.append(e if e is String else e["cardId"])
		var j: Dictionary = Lesson.judge_task(task, forecast)
		status.text = LearnView.task_status(lesson, j, deck, app.content)
		status.add_theme_color_override("font_color", P.GOOD if j["met"] else P.BONE)
		if start_btn != null:
			start_btn.disabled = not j["met"]
		# The answer's order changed so the task is no longer met: the answer is on offer again.
		if applied and not j["met"]:
			applied = false
			_render_help()
		if j["done"] > best:
			best = j["done"]
			_arm()

	## Offer the next piece of help after a while without progress.
	func _arm() -> void:
		due = -1 if offered >= 2 or applied else app.now_ms() + HINT_AFTER_MS

	func _process(_dt: float) -> void:
		if due >= 0 and app.now_ms() >= due:
			offered = mini(2, offered + 1)
			_render_help()
			_arm()

	func _render_help() -> void:
		var fo := get_viewport().gui_get_focus_owner() if is_inside_tree() else null
		var key := String(fo.name) if fo != null and help_box.is_ancestor_of(fo) else ""
		for x in help_box.get_children():
			help_box.remove_child(x)
			x.queue_free()
		if applied:
			return
		if hint_shown:
			var h := UI.label(TEXT["hint"] % _flow().fill(app, task["hint"]), "")
			h.name = "HintText"
			help_box.add_child(h)
		if offered >= 1 and not hint_shown:
			var b := UI.button(TEXT["showHint"], func() -> void: _reveal("hint"))
			b.name = "ShowHint"
			b.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
			help_box.add_child(b)
		if answer_shown:
			var names := PackedStringArray()
			for id in task["answer"]["order"]:
				names.append(CardView.card_view(id, app.content)["name"])
			var a := UI.label(TEXT["answer"] % [_flow().fill(app, task["answer"]["text"]), ", ".join(names)], "")
			a.name = "AnswerText"
			help_box.add_child(a)
			var use := UI.button(TEXT["useAnswer"], func() -> void: _flow().show_task(app, i, task["answer"]["order"].duplicate(), -1))
			use.name = "UseAnswer"
			use.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
			help_box.add_child(use)
		if offered >= 2 and not answer_shown:
			var b := UI.button(TEXT["showAnswer"], func() -> void: _reveal("answer"))
			b.name = "ShowAnswer"
			b.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
			help_box.add_child(b)
		if key != "":
			var again := help_box.find_child(key, false, false)
			if again is Control:
				(again as Control).grab_focus()

	func _reveal(what: String) -> void:
		if what == "hint":
			hint_shown = true
		else:
			answer_shown = true
		_render_help()
		# The button pressed has gone: focus goes to the next thing to press.
		var f: Control = help_box.find_child("UseAnswer" if what == "answer" else "ShowAnswer", false, false)
		if f == null:
			f = start_btn if start_btn != null and not start_btn.disabled else null
		if f != null:
			f.grab_focus()
		elif is_inside_tree():
			var first: Control = app.screen.first_focus() if app.screen != null else null
			if first != null:
				first.grab_focus()
