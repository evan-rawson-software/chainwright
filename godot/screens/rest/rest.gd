## Rest site (src/ui/screens/rest.ts): heal, or upgrade one card that is not yet upgraded, choosing it
## from the deck with the card shown before and after.
extends "res://screens/screen.gd"

const Run = preload("res://rules/run/run.gd")
const RunView = preload("res://view/run_view.gd")
const PickerView = preload("res://view/picker_view.gd")
const PickGuard = preload("res://app/pick_guard.gd")
const RunBar = preload("res://app/run_bar.gd")
const DeckPicker = preload("res://app/deck_picker.gd")

const TEXT := {
	"title": "Floor %d · Rest site, row %d",
	"lede": "A quiet place to stop. Choose one: rest to heal, or upgrade a card.",
	"rest": "Rest",
	"heal": "Heal %d health",
	"nothingHeal": "Nothing to heal",
	"healFromTo": "Health goes from %s to %s.",
	"full": "You are at full health (%s), so resting heals nothing.",
	"restHeal": "Rest and heal %d",
	"restAnyway": "Rest anyway",
	"upgrade": "Upgrade a card",
	"canUpgrade": "%d card%s can be upgraded",
	"nothingUpgrade": "Nothing to upgrade",
	"upgradeNote": "An upgraded card keeps its place in your order and is better for the rest of the run. A card can be upgraded once. You do not heal.",
	"allUpgraded": "Every card in your deck is already upgraded.",
	"choose": "Choose a card to upgrade",
	"hide": "Hide the deck",
	"empty": "Choose a card to see it before and after the upgrade.",
	"upgradeTo": "Upgrade to %s",
	"itsUpgrade": "its upgrade",
}

var _guard: PickGuard
var _heal_btn: Button
var _toggle: Button
var _panel: Control
var _picker: Control


func build() -> void:
	var run: Dictionary = app.run
	var c: Dictionary = app.content
	var node: Dictionary = Run.current_node(run)
	var heal := Run.rest_heal_amount(run, c)
	var slots: Array = Run.upgradeable_slots(run)
	var can_upgrade := slots.size() > 0
	_guard = PickGuard.new(app)
	var b := page(app.header(TEXT["title"] % [run["floor"], node["row"]]))
	var tip = app.tip("rest")
	if tip != null:
		b.add_child(tip)
	b.add_child(RunBar.make(app))
	b.add_child(UI.label(TEXT["lede"], "Lead"))
	_heal_btn = UI.button(TEXT["restHeal"] % heal if heal > 0 else TEXT["restAnyway"], _heal, "PrimaryButton", true)
	_heal_btn.set_meta("act", {"type": "restHeal"})
	var heal_text: String = TEXT["healFromTo"] % [RunView.health_line(run["health"], run["maxHealth"]), RunView.health_line(run["health"] + heal, run["maxHealth"])] if heal > 0 else TEXT["full"] % RunView.health_line(run["health"], run["maxHealth"])
	var rest_box := UI.panel(UI.vbox([
		UI.label(TEXT["rest"], "Heading"),
		UI.label(TEXT["heal"] % heal if heal > 0 else TEXT["nothingHeal"], "Lead"),
		UI.label(heal_text, "Muted"),
		_heal_btn,
	], T.S3))
	_toggle = UI.button(TEXT["choose"], _toggle_picker, "", true)
	_toggle.disabled = not can_upgrade
	_toggle.name = "Toggle"
	var n := slots.size()
	var up_box := UI.panel(UI.vbox([
		UI.label(TEXT["upgrade"], "Heading"),
		UI.label(TEXT["canUpgrade"] % [n, "" if n == 1 else "s"] if can_upgrade else TEXT["nothingUpgrade"], "Lead"),
		UI.label(TEXT["upgradeNote"] if can_upgrade else TEXT["allUpgraded"], "Muted"),
		_toggle,
	], T.S3))
	for x: Control in [rest_box, up_box]:
		x.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	b.add_child(UI.hbox([rest_box, up_box], T.S4))
	if can_upgrade:
		_picker = DeckPicker.make({
			"app": app,
			"rows": PickerView.upgrade_rows(run["deck"], slots, c),
			"guard": _guard,
			"empty_text": TEXT["empty"],
			"action_label": func(r: Dictionary) -> String: return TEXT["upgradeTo"] % (r["after"]["name"] if r["after"] != null else TEXT["itsUpgrade"]),
			"act": func(r: Dictionary) -> Dictionary: return {"type": "restUpgrade", "index": r["slot"]},
			"on_pick": func(r: Dictionary) -> void:
				if app.act({"type": "restUpgrade", "index": r["slot"]}):
					app.go(),
		})
		_panel = UI.panel(_picker)
		_panel.hide()
		b.add_child(_panel)


func first_focus() -> Control:
	return _heal_btn


func _heal() -> void:
	if app.act({"type": "restHeal"}):
		app.go()


func _toggle_picker() -> void:
	if _panel == null:
		return
	_panel.visible = not _panel.visible
	_toggle.text = TEXT["choose"] if not _panel.visible else TEXT["hide"]
	if _panel.visible:
		_guard.arm()
		var f: Control = _picker.first_button()
		if f != null:
			f.grab_focus()


func cancel() -> bool:
	if _panel != null and _panel.visible:
		if _picker.cancel():
			return true
		_toggle_picker()
		_toggle.grab_focus()
		return true
	return false
