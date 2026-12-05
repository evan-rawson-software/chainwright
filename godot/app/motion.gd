## Motion outside fights (DESIGN.md 10.3): screens ease in, offered cards are dealt one after another,
## a picked card travels to the deck row, figures count to their new value, an upgraded card turns
## from before to after, recap and summary lines arrive in order. The map's own motion is drawn by the
## map (map.gd) with `progress`.
##
## It follows the Effects setting: "off" has no motion at all, "reduced" only short fades. Motion is
## only ever looks: it never disables, hides or delays a control (a control mid-animation takes
## input as usual; modulate and a drawn offset do not affect it), and nothing waits for it, so the
## game moves on at the same moments with motion on or off.
extends RefCounted

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")

const ENTER_MS := 220
const FADE_MS := 140
const DEAL_STEP_MS := 70
const DEAL_MS := 260
const TRAVEL_MS := 380
const COUNT_MS := 600
const TURN_MS := 420
const LINE_STEP_MS := 90


## The Effects setting now ("full", "reduced" or "off").
static func mode(app: Node) -> String:
	return str(app.settings.get("effects", "full")) if app != null else "full"


static func _tween(n: Node) -> Tween:
	var tw := n.create_tween()
	tw.set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	return tw


## A screen eases in: fades up (and, with full effects, rises a few pixels).
static func enter(s: CanvasItem, app: Node) -> void:
	var m := mode(app)
	if m == "off" or not s.is_inside_tree():
		return
	s.modulate.a = 0.0
	var tw := _tween(s)
	tw.tween_property(s, "modulate:a", 1.0, (ENTER_MS if m == "full" else FADE_MS) / 1000.0)
	if m == "full" and s is Control:
		_rise(s as Control, 10.0, ENTER_MS)


## Items arrive one after another (offered cards dealt; recap and summary lines in order).
static func deal(items: Array, app: Node, step_ms: int = DEAL_STEP_MS, rise: float = 18.0) -> void:
	var m := mode(app)
	if m == "off":
		return
	# Built but not yet on screen: start once it is (the end of this frame, before it is drawn).
	for it in items:
		if it is Node and not (it as Node).is_inside_tree():
			Callable(load("res://app/motion.gd"), "_deal_later").call_deferred(items, app, step_ms, rise)
			return
	var i := 0
	for it in items:
		if not (it is CanvasItem) or not (it as Node).is_inside_tree():
			continue
		var c := it as CanvasItem
		c.modulate.a = 0.0
		var tw := _tween(c)
		if m == "full":
			tw.tween_interval(i * step_ms / 1000.0)
			tw.tween_property(c, "modulate:a", 1.0, DEAL_MS / 1000.0)
			if c is Control:
				_rise(c as Control, rise, DEAL_MS, i * step_ms)
		else:
			tw.tween_property(c, "modulate:a", 1.0, FADE_MS / 1000.0)
		i += 1


static func _deal_later(items: Array, app: Node, step_ms: int, rise: float) -> void:
	var live := items.filter(func(x) -> bool: return is_instance_valid(x) and (x as Node).is_inside_tree())
	if not live.is_empty():
		deal(live, app, step_ms, rise)


## Lines arrive in order (recap and summary lines).
static func lines(items: Array, app: Node) -> void:
	deal(items, app, LINE_STEP_MS, 6.0)


## A drawn offset that settles to zero: the control's children are drawn lower, then rise. Its
## layout (and so where it takes clicks) never moves.
static func _rise(c: Control, by: float, ms: int, delay_ms: int = 0) -> void:
	var rid := c.get_canvas_item()
	var apply := func(y: float) -> void:
		if is_instance_valid(c):
			RenderingServer.canvas_item_set_transform(rid, Transform2D(0.0, Vector2(c.position.x, c.position.y + y)))
	# A canvas item's transform is its position: set it under the layout, then hand it back.
	apply.call(by)
	var tw := _tween(c)
	if delay_ms > 0:
		tw.tween_interval(delay_ms / 1000.0)
	tw.tween_method(apply, by, 0.0, ms / 1000.0)
	tw.tween_callback(func() -> void:
		if is_instance_valid(c):
			RenderingServer.canvas_item_set_transform(rid, Transform2D(0.0, c.position)))


## A picked card travels from where it was (a global rectangle) to the deck row (a control): a
## ghost of it slides over the screen and fades as it lands.
static func travel(from: Rect2, to: Control, app: Node, label: String = "") -> void:
	var m := mode(app)
	if m == "off" or to == null or not to.is_inside_tree():
		return
	var layer := app as Control
	var ghost := Panel.new()
	ghost.mouse_filter = Control.MOUSE_FILTER_IGNORE
	ghost.add_theme_stylebox_override("panel", T.box(Color(P.SLATE_2, 0.95), P.ENERGY, 2, 8, 0))
	ghost.top_level = true
	ghost.z_index = 50
	if label != "":
		var l := Label.new()
		l.text = label
		l.add_theme_color_override("font_color", P.BONE)
		l.set_anchors_preset(Control.PRESET_CENTER)
		l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		l.mouse_filter = Control.MOUSE_FILTER_IGNORE
		ghost.add_child(l)
	layer.add_child(ghost)
	# Where it lands is read each frame (the deck row may still be laying itself out).
	# By id: the row may be drawn again (and `to` freed) before the card lands.
	var to_id := to.get_instance_id()
	var place := func(k: float) -> void:
		if not is_instance_valid(ghost):
			return
		var target := instance_from_id(to_id) as Control
		var dest := target.get_global_rect() if target != null and target.is_inside_tree() else from
		ghost.global_position = from.position.lerp(dest.position, k)
		ghost.size = from.size.lerp(dest.size, k)
	place.call(0.0)
	var tw := _tween(ghost)
	if m == "full":
		tw.tween_method(place, 0.0, 1.0, TRAVEL_MS / 1000.0)
		tw.tween_property(ghost, "modulate:a", 0.0, 0.14)
	else:
		place.call(1.0)
		tw.tween_method(func(a: float) -> void:
			place.call(1.0)
			ghost.modulate.a = a, 0.8, 0.0, FADE_MS / 1000.0)
	tw.tween_callback(ghost.queue_free)


## A figure counts from its old value to its new one (the label shows `fmt % value` throughout,
## and ends on exactly the new value's text).
static func count(l: Label, from: int, to: int, app: Node, fmt: String = "%d") -> void:
	var m := mode(app)
	var final_text := fmt % to
	if m != "full" or from == to:
		l.text = final_text
		if m == "reduced" and from != to:
			l.modulate.a = 0.4
			_tween(l).tween_property(l, "modulate:a", 1.0, FADE_MS / 1000.0)
		return
	l.text = fmt % from
	var tw := _tween(l)
	tw.tween_method(func(v: float) -> void:
		if is_instance_valid(l):
			l.text = fmt % int(round(v)), float(from), float(to), COUNT_MS / 1000.0)
	tw.tween_callback(func() -> void:
		if is_instance_valid(l):
			l.text = final_text)


## An upgraded card turns from before to after: the "before" fades and squeezes away as the
## "after" opens out in its place.
static func turn(before: Control, after: Control, app: Node) -> void:
	var m := mode(app)
	if m == "off" or not after.is_inside_tree():
		return
	after.pivot_offset = after.size / 2.0
	if m == "reduced":
		after.modulate.a = 0.3
		_tween(after).tween_property(after, "modulate:a", 1.0, FADE_MS / 1000.0)
		return
	after.scale = Vector2(0.05, 1.0)
	after.modulate.a = 0.0
	var tw := _tween(after)
	tw.set_parallel(true)
	tw.tween_property(after, "scale", Vector2.ONE, TURN_MS / 2000.0).set_delay(TURN_MS / 2000.0)
	tw.tween_property(after, "modulate:a", 1.0, TURN_MS / 2000.0).set_delay(TURN_MS / 2000.0)
	if before != null and before.is_inside_tree():
		before.pivot_offset = before.size / 2.0
		var tb := _tween(before)
		tb.set_parallel(true)
		tb.tween_property(before, "scale", Vector2(0.05, 1.0), TURN_MS / 2000.0)
		tb.tween_property(before, "modulate:a", 0.35, TURN_MS / 2000.0)
