## How to play (src/ui/screens/howToPlay.ts; DESIGN.md 9.3): Training's lessons (which are finished,
## each startable again), the rules in brief (data, with rules numbers filled from the rules file),
## and the tips switch. It opens aside, without changing the run, and Back returns to exactly where
## the player was.
extends "res://screens/screen.gd"

const Err = preload("res://rules/core/err.gd")
const Text = preload("res://rules/tutorial/text.gd")

const TEXT := {
	"title": "How to play",
	"back": "Back",
	"lede": "Chainwright in brief: draft a deck, set its order, and watch it fight. Everything below is how the game works now.",
	"training": "Training",
	"trainingText": "%d short lessons on the real fight and deck screens. They never touch a run.",
	"finished": "Finished",
	"notFinished": "Not finished",
	"start": "Start",
	"again": "Play again",
	"tips": "Tips",
	"tipsText": "The first time you reach each run screen, a short tip at its top says what the screen is for.",
	"tipsOn": "Show tips on run screens",
	"tipsAgain": "Show the tips again",
	"noteOn": "Tips are on.",
	"noteOff": "Tips are off.",
	"noteAgain": "Tips are on, and every tip will show again.",
}

var _back: Button
var _check: CheckButton
var _note: Label


func _fill(t: String) -> String:
	Err.clear()
	var s = Text.fill_text(t, app.content)
	Err.clear()
	return str(s)


func build() -> void:
	_back = UI.button(TEXT["back"], func() -> void: app.leave_aside(), "PrimaryButton")
	_back.name = "Back"
	var b := page(app.header(TEXT["title"], null, _back))
	var lede := UI.label(TEXT["lede"], "Lead")
	b.add_child(lede)
	var sections: Array = [lede]
	# Training.
	var progress: Dictionary = app.learn.training()
	var lessons: Array = app.tutorial["lessons"]
	var list := UI.vbox([], T.S2)
	for i in lessons.size():
		var l: Dictionary = lessons[i]
		var done: bool = l["id"] in progress["finished"]
		var name := UI.label("%d. %s" % [i + 1, _fill(l["title"])], "Strong", false)
		name.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var tag := UI.label(TEXT["finished"] if done else TEXT["notFinished"], "Good" if done else "Muted", false)
		tag.custom_minimum_size.x = 120
		var go := UI.button(TEXT["again"] if done else TEXT["start"], func() -> void: app.start_training(l["id"]))
		go.name = "Lesson_" + str(l["id"])
		go.custom_minimum_size.x = 120
		var row := UI.hbox([name, tag, go], T.S3)
		for c in row.get_children():
			(c as Control).size_flags_vertical = Control.SIZE_SHRINK_CENTER
		list.add_child(row)
	var training := UI.panel(UI.vbox([UI.label(TEXT["training"], "Heading"), UI.label(TEXT["trainingText"] % lessons.size(), "Muted"), list], T.S3))
	training.name = "Training"
	b.add_child(training)
	sections.append(training)
	# The rules in brief.
	for s: Dictionary in app.tutorial["howToPlay"]:
		var box := UI.vbox([UI.label(_fill(s["title"]), "Heading")], T.S2)
		for p: String in s["paragraphs"]:
			box.add_child(UI.label(_fill(p), ""))
		if not s["terms"].is_empty():
			var terms := UI.vbox([], T.S2)
			for t: Dictionary in s["terms"]:
				var term := UI.label(_fill(t["term"]), "Strong", false)
				term.custom_minimum_size.x = 160
				term.size_flags_vertical = Control.SIZE_SHRINK_BEGIN
				var text := UI.label(_fill(t["text"]), "")
				text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
				terms.add_child(UI.hbox([term, text], T.S3))
			box.add_child(terms)
		var sec := UI.panel(box)
		b.add_child(sec)
		sections.append(sec)
	# Tips.
	_check = CheckButton.new()
	_check.text = TEXT["tipsOn"]
	_check.name = "TipsOn"
	_check.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	_check.toggled.connect(func(on: bool) -> void:
		app.learn.set_tips_off(not on)
		_note.text = TEXT["noteOn"] if on else TEXT["noteOff"]
		_sync())
	var again := UI.button(TEXT["tipsAgain"], func() -> void:
		app.learn.reset_tips()
		_sync()
		_note.text = TEXT["noteAgain"])
	again.name = "TipsAgain"
	again.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	_note = UI.label("", "Muted")
	var tips := UI.panel(UI.vbox([UI.label(TEXT["tips"], "Heading"), UI.label(TEXT["tipsText"], "Muted"), _check, again, _note], T.S3))
	tips.name = "Tips"
	b.add_child(tips)
	sections.append(tips)
	_sync()
	Motion.lines(sections, app)


func _sync() -> void:
	_check.set_pressed_no_signal(not app.learn.tips()["off"])


func first_focus() -> Control:
	return _back


func cancel() -> bool:
	app.leave_aside()
	return true
