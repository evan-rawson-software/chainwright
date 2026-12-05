## Training's intro and end screens (src/ui/screens/training.ts showIntro and showDone). The task and
## the fight are the real arrange and combat screens given a lesson's deck (training_flow.gd).
extends "res://screens/screen.gd"

const Flow = preload("res://app/training_flow.gd")
const LearnView = preload("res://view/learn_view.gd")

const TEXT := {
	"eyebrow": "Lesson %d of %d",
	"noteTask": "You will set the order of a small deck, then watch it fight. The fight pauses to point things out: press Continue (or Enter) to go on.",
	"noteFight": "The fight pauses to point things out: press Continue (or Enter) to go on. You can pause, change speed or skip at any time.",
	"start": "Start the lesson",
	"finishedOne": "Lesson %d of %d finished",
	"finishedAll": "Training finished",
	"done": "%s: done",
	"next": "Next lesson: %s",
	"again": "Play this lesson again",
}

## The lesson (index into the tutorial's lessons) and "intro" or "done"; a lesson id from outside.
var index := -1
var stage := "intro"
var lesson_id := ""
var _first: Button


func build() -> void:
	var lessons: Array = app.tutorial["lessons"]
	if index < 0:
		index = 0
		for k in lessons.size():
			if lessons[k]["id"] == lesson_id:
				index = k
	var i := index
	var lesson: Dictionary = lessons[i]
	var b := page(app.header(Flow.title(app, i)))
	b.add_child(Flow.bar(app, i))
	var box := UI.vbox([], T.S3)
	var actions := UI.hbox([], T.S3)
	if stage == "intro":
		box.add_child(UI.label((TEXT["eyebrow"] % [i + 1, lessons.size()]).to_upper(), "Eyebrow", false))
		box.add_child(UI.label(Flow.fill(app, lesson["title"]), "Heading"))
		for t: String in lesson["intro"]:
			box.add_child(UI.label(Flow.fill(app, t), "Lead"))
		box.add_child(UI.label(TEXT["noteTask"] if lesson.get("task") != null else TEXT["noteFight"], "Small"))
		_first = UI.button(TEXT["start"], func() -> void: Flow.next(app, i, "intro", lesson["deck"]), "PrimaryButton", true)
		_first.name = "StartLesson"
		actions.add_child(_first)
	else:
		var has_next := i + 1 < lessons.size()
		box.add_child(UI.label((TEXT["finishedOne"] % [i + 1, lessons.size()] if has_next else TEXT["finishedAll"]).to_upper(), "Eyebrow", false))
		box.add_child(UI.label(TEXT["done"] % Flow.fill(app, lesson["title"]), "Heading"))
		for t: String in lesson["outro"]:
			box.add_child(UI.label(Flow.fill(app, t), "Lead"))
		if has_next:
			_first = UI.button(TEXT["next"] % Flow.fill(app, lessons[i + 1]["title"]), func() -> void: Flow.show_intro(app, i + 1), "PrimaryButton", true)
			_first.name = "NextLesson"
		else:
			# Decided again on the click (the run may have changed meanwhile).
			_first = UI.button(LearnView.training_exit_label(LearnView.training_exit(app.run), app.leaving_to()), func() -> void:
				if LearnView.training_exit(app.run) == "backToRun":
					app.leave_aside()
				else:
					app.show_select(), "PrimaryButton", true)
			_first.name = "ExitTraining"
		actions.add_child(_first)
		var again := UI.button(TEXT["again"], func() -> void: Flow.show_intro(app, i), "", true)
		again.name = "PlayAgain"
		actions.add_child(again)
	box.add_child(actions)
	var p := UI.panel(box)
	b.add_child(p)
	Motion.lines([p], app)


func first_focus() -> Control:
	return _first


func cancel() -> bool:
	app.leave_aside()
	return true
