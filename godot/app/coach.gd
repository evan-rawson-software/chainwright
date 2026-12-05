## The coach panel of Training (src/ui/coach.ts; DESIGN.md 9.1): it points at one part of the fight
## screen and explains it. It takes focus when it appears, Enter (or the gamepad's A) on its button
## continues, and the highlighted target is named in it. It never covers its target: it sits below,
## above, right or left of it (coach.ts placeCoach, wide screens), or docks to the edge the target
## leaves more room at.
extends Control

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const UI = preload("res://app/ui.gd")

const GAP := 12.0
const TEXT := {"coach": "Coach · %d of %d", "look": "Look at: %s", "continue": "Continue", "gotIt": "Got it", "skip": "Skip to the end"}

## The target's rectangle now (global), or an empty one.
var target_rect: Callable
var panel: PanelContainer
var cont: Button
var skip: Button
var motion := true
var _t := 0.0
var _closed := false
var _on_continue: Callable
var _on_skip: Callable


## o: {text, targetName, step, total, target_rect: Callable, motion, on_continue, on_skip}.
func setup(o: Dictionary) -> void:
	name = "Coach"
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	target_rect = o["target_rect"]
	motion = o.get("motion", true)
	_on_continue = o["on_continue"]
	_on_skip = o["on_skip"]
	var last: bool = o["step"] >= o["total"]
	var meta := UI.label(TEXT["coach"] % [o["step"], o["total"]], "Eyebrow", false)
	meta.add_theme_color_override("font_color", P.ENERGY)
	var look := UI.label(TEXT["look"] % o["targetName"], "Small")
	var text := UI.label(o["text"], "")
	cont = UI.button(TEXT["gotIt"] if last else TEXT["continue"], _continue, "PrimaryButton")
	cont.name = "CoachContinue"
	var actions := UI.hbox([cont], T.S2)
	if not last:
		skip = UI.button(TEXT["skip"], _skip, "GhostButton")
		skip.name = "CoachSkip"
		actions.add_child(skip)
	panel = PanelContainer.new()
	panel.name = "CoachPanel"
	panel.add_theme_stylebox_override("panel", T.box(P.SLATE_2, P.ENERGY, 2, 10, T.S4))
	panel.add_child(UI.vbox([meta, look, text, actions], T.S2))
	panel.mouse_filter = Control.MOUSE_FILTER_STOP
	add_child(panel)


func _ready() -> void:
	set_anchors_preset(Control.PRESET_FULL_RECT)
	_place.call_deferred()
	cont.grab_focus.call_deferred()


func _process(delta: float) -> void:
	_t += delta
	_place()
	queue_redraw()


func _continue() -> void:
	if _closed:
		return
	close()
	_on_continue.call()


func _skip() -> void:
	if _closed:
		return
	close()
	_on_skip.call()


func close() -> void:
	if _closed:
		return
	_closed = true
	var p := get_parent()
	if p != null:
		p.remove_child(self)
	queue_free()


func _target_local() -> Rect2:
	var r: Rect2 = target_rect.call()
	if r.size.x <= 0 and r.size.y <= 0:
		return Rect2()
	return Rect2(r.position - global_position, r.size)


## Where the panel goes so it does not cover the target (coach.ts placeCoach, the wide branch).
static func place_coach(target: Rect2, panel_size: Vector2, view: Vector2) -> Vector2:
	if target.size == Vector2.ZERO:
		return Vector2(view.x - panel_size.x - GAP * 2, view.y - panel_size.y - GAP * 2)
	var left := clampf(target.position.x, GAP, view.x - panel_size.x - GAP)
	var below := target.end.y + GAP
	if below + panel_size.y <= view.y - GAP:
		return Vector2(left, below)
	var above := target.position.y - GAP - panel_size.y
	if above >= GAP:
		return Vector2(left, above)
	var top := clampf(target.position.y, GAP, view.y - panel_size.y - GAP)
	var right := target.end.x + GAP
	if right + panel_size.x <= view.x - GAP:
		return Vector2(right, top)
	var left_side := target.position.x - GAP - panel_size.x
	if left_side >= GAP:
		return Vector2(left_side, top)
	# Nowhere beside it: dock to whichever edge it leaves more room at.
	var at_top := target.position.y > view.y - target.end.y
	return Vector2(GAP, GAP if at_top else view.y - panel_size.y - GAP)


func _place() -> void:
	if panel == null:
		return
	var w := minf(400.0, size.x - 2 * GAP)
	panel.size = Vector2(w, 0)
	panel.custom_minimum_size.x = w
	panel.reset_size()
	var ps := panel.get_combined_minimum_size()
	ps.x = w
	panel.size = ps
	panel.position = place_coach(_target_local(), ps, size)


func _draw() -> void:
	var r := _target_local()
	if r.size == Vector2.ZERO:
		return
	var pulse := 0.5 + 0.5 * sin(_t * 4.0) if motion else 1.0
	draw_rect(r.grow(4), Color(P.ENERGY, 0.55 + 0.45 * pulse), false, 3.0)
	draw_rect(r.grow(8), Color(P.ENERGY, 0.18 * pulse), false, 4.0)
