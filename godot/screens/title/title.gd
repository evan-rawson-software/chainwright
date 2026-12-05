## Title (src/ui/screens/title.ts): continue the saved run, or start a new one (asking first when
## that would replace it).
extends "res://screens/screen.gd"

const RunView = preload("res://view/run_view.gd")
const Art = preload("res://app/art.gd")

const TEXT := {
	"brand": "CHAINWRIGHT",
	"tag": "Draft a deck, set its order, and watch it fight.",
	"lastRun": "Your last run",
	"savedRun": "Saved run",
	"reached": "Reached",
	"where": "Where",
	"health": "Health",
	"result": "Result",
	"now": "Now",
	"summary": "See the summary",
	"continue": "Continue",
	"newRun": "New run",
	"settings": "Settings",
	"askTitle": "Start a new run?",
	"askText": "Your saved run (%s, %s, health %s) will be lost once you choose a character.",
	"askConfirm": "Start a new run",
	"askCancel": "Keep my run",
}

var _continue: Button


func build() -> void:
	var brief: Dictionary = RunView.run_brief(app.run, app.content)
	var over: bool = brief["over"]
	var backdrop := Art.make("floor", "title", Vector2.ZERO)
	backdrop.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(backdrop)
	var center := CenterContainer.new()
	center.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(center)
	var brand := UI.label(TEXT["brand"], "Huge", false)
	brand.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	var tag := UI.label(TEXT["tag"], "Lead", false)
	tag.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_continue = UI.button(TEXT["summary"] if over else TEXT["continue"], func() -> void: app.go(), "PrimaryButton", true)
	_continue.name = "Continue"
	var new_run := UI.button(TEXT["newRun"], _new_run, "", true)
	new_run.name = "NewRun"
	var settings := UI.button(TEXT["settings"], func() -> void: app.show_settings(), "GhostButton", true)
	var who := UI.hbox([Art.make("character", app.run["characterId"], Vector2(56, 56)), UI.vbox([UI.label(TEXT["lastRun"] if over else TEXT["savedRun"], "Eyebrow", false), UI.label(brief["character"], "Title", false)], 2)])
	var facts := UI.facts([
		[TEXT["reached"] if over else TEXT["where"], brief["where"]],
		[TEXT["health"], brief["health"]],
		[TEXT["result"] if over else TEXT["now"], brief["doing"]],
	])
	var save := UI.panel(UI.vbox([who, facts, UI.hbox([_continue, new_run, settings])], T.S4))
	save.custom_minimum_size.x = 560
	center.add_child(UI.vbox([brand, tag, UI.spacer(false), save], T.S4))


func first_focus() -> Control:
	return _continue


func _new_run() -> void:
	var brief: Dictionary = RunView.run_brief(app.run, app.content)
	if not brief["over"]:
		var where: String = brief["where"]
		var ok: bool = await app.confirm({
			"title": TEXT["askTitle"],
			"text": TEXT["askText"] % [brief["character"], where.substr(0, 1).to_lower() + where.substr(1), (brief["health"] as String).replace(" ", "\u00a0")],
			"confirm": TEXT["askConfirm"],
			"cancel": TEXT["askCancel"],
			"danger": true,
		})
		if not ok:
			return
	app.show_select()
