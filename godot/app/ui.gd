## Building blocks shared by every screen (src/ui/cards.ts, dom.ts): text, buttons, panels, full
## cards, the card detail, static deck rows, the health bar. Rendering only; the words come from
## godot/view.
extends RefCounted

const P = preload("res://app/palette.gd")
const T = preload("res://app/theme.gd")
const Art = preload("res://app/art.gd")
const Tile = preload("res://app/card_tile.gd")
const Format = preload("res://view/format.gd")
const CardView = preload("res://view/card_view.gd")

## Static deck rows: 100 px per second, never narrower than this (src/ui/screens/draft.ts).
const DRAFT_PX_PER_MS := 0.1
const MIN_TILE_PX := 44
const MAX_BAR_MS := 3000


static func label(text: String, variation: String = "", wrap: bool = true) -> Label:
	var l := Label.new()
	l.text = text
	if variation != "":
		l.theme_type_variation = variation
	if wrap:
		l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return l


static func vbox(children: Array = [], sep: int = -1) -> VBoxContainer:
	var b := VBoxContainer.new()
	if sep >= 0:
		b.add_theme_constant_override("separation", sep)
	for c in children:
		if c != null:
			b.add_child(c)
	return b


static func hbox(children: Array = [], sep: int = -1) -> HBoxContainer:
	var b := HBoxContainer.new()
	if sep >= 0:
		b.add_theme_constant_override("separation", sep)
	for c in children:
		if c != null:
			b.add_child(c)
	return b


static func flow(children: Array = []) -> HFlowContainer:
	var b := HFlowContainer.new()
	for c in children:
		if c != null:
			b.add_child(c)
	return b


static func panel(child: Control, variation: String = "") -> PanelContainer:
	var p := PanelContainer.new()
	if variation != "":
		p.theme_type_variation = variation
	if child != null:
		p.add_child(child)
	return p


static func spacer(h: bool = true) -> Control:
	var c := Control.new()
	if h:
		c.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	else:
		c.size_flags_vertical = Control.SIZE_EXPAND_FILL
	c.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return c


static func button(text: String, cb: Callable, variation: String = "", big: bool = false) -> Button:
	var b := Button.new()
	b.text = text
	if variation != "":
		b.theme_type_variation = variation
	if big:
		b.add_theme_font_size_override("font_size", T.SIZE_LEAD)
		b.custom_minimum_size.y = 46
	else:
		b.custom_minimum_size.y = 38
	b.focus_mode = Control.FOCUS_ALL
	if cb.is_valid():
		b.pressed.connect(cb)
	return b


static func expand(c: Control) -> Control:
	c.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return c


## A "key: value" list (the web's <dl class="summary">).
static func facts(pairs: Array) -> GridContainer:
	var g := GridContainer.new()
	g.columns = 2
	for kv: Array in pairs:
		g.add_child(label(str(kv[0]), "Muted", false))
		var v := label(str(kv[1]), "Bad" if kv.size() > 2 and kv[2] else "Strong")
		v.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		g.add_child(v)
	return g


## The card's text, one paragraph per line, the keyword in bold.
static func card_text(text: String, size: int = T.SIZE_BODY, color: Color = P.TEXT_2) -> RichTextLabel:
	var r := RichTextLabel.new()
	r.bbcode_enabled = true
	r.fit_content = true
	r.scroll_active = false
	r.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	r.mouse_filter = Control.MOUSE_FILTER_IGNORE
	r.add_theme_font_size_override("normal_font_size", size)
	r.add_theme_font_size_override("bold_font_size", size)
	r.add_theme_color_override("default_color", color)
	var lines := PackedStringArray()
	for parts: Array in Format.split_card_text(text):
		var s := ""
		for part: Dictionary in parts:
			var t: String = (part["text"] as String).replace("[", "[lb]")
			s += ("[b]%s[/b]" % t) if part.has("keyword") else t
		lines.append(s)
	r.text = "\n".join(lines)
	return r


static func cost_badge(cost, size: int = 16) -> PanelContainer:
	var l := label(Format.format_cost(cost), "Strong", false)
	l.add_theme_color_override("font_color", P.ENERGY)
	l.add_theme_font_size_override("font_size", size)
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	var p := panel(l)
	p.add_theme_stylebox_override("panel", T.box(P.INK, P.ENERGY.darkened(0.4), 1, 20, 8))
	p.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	return p


## The "+ Upgraded" and "−0.3s" marks, in words, never colour alone (null for a plain card).
static func marks(card: Dictionary, compact: bool = false) -> Control:
	var m = card.get("marks")
	if m == null or (not m["upgraded"] and m["durationText"] == null):
		return null
	var row := hbox([], T.S1)
	if m["upgraded"]:
		row.add_child(_pill("+" if compact else "+ Upgraded", P.ENERGY))
	if m["durationText"] != null:
		row.add_child(_pill(str(m["durationText"]), P.BLOCK))
	return row


static func _pill(text: String, c: Color) -> PanelContainer:
	var l := label(text, "Small", false)
	l.add_theme_color_override("font_color", c)
	var p := panel(l)
	p.add_theme_stylebox_override("panel", T.box(Color(c, 0.08), Color(c, 0.6), 1, 10, 6))
	return p


## A full-size card (draft offers, rewards, the shop, previews, card pools).
## opts: size "large" | "small"; action {label, cb, disabled, act}; note (a Control).
static func full_card(card: Dictionary, opts: Dictionary = {}) -> PanelContainer:
	var large: bool = opts.get("size", "large") == "large"
	var cols: Array = P.type_colors(card["type"])
	var box := vbox([], T.S2)
	var top := hbox([label("%s · %s" % [Format.type_label(card["type"]), Format.rarity_label(card["rarity"])], "Small", false), spacer(), cost_badge(card["cost"], 18 if large else 15)])
	(top.get_child(0) as Label).add_theme_color_override("font_color", cols[2])
	box.add_child(top)
	var name := label(card["name"], "Title")
	if not large:
		name.add_theme_font_size_override("font_size", 17)
	box.add_child(name)
	var mk := marks(card)
	if mk != null:
		box.add_child(mk)
	var band := Art.make("card", card["id"], Vector2(0, 46 if large else 30), card["type"])
	band.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	box.add_child(band)
	var text := card_text(card["text"], T.SIZE_BODY if large else T.SIZE_SMALL)
	text.size_flags_vertical = Control.SIZE_EXPAND_FILL
	box.add_child(text)
	var dur_words = card.get("marks", {}).get("durationWords")
	var dur := hbox([label("Duration", "Muted", false), spacer(), label(Format.format_seconds(card["durationMs"]) + ((" (%s)" % dur_words) if dur_words != null else ""), "Strong", false)])
	box.add_child(dur)
	box.add_child(DurBar.make(minf(1.0, float(card["durationMs"]) / MAX_BAR_MS), cols[1]))
	var note = opts.get("note")
	if note is Control:
		box.add_child(note)
	var a = opts.get("action")
	if a is Dictionary:
		var b := button(a["label"], a["cb"], "PrimaryButton" if not a.get("disabled", false) else "")
		b.disabled = a.get("disabled", false)
		b.name = "Take"
		if a.has("act"):
			b.set_meta("act", a["act"])
		box.add_child(b)
	var p := panel(box)
	var sb := T.box(cols[0].lerp(P.SLATE, 0.45), cols[1], 1, 10, T.S4)
	sb.border_width_top = 4
	p.add_theme_stylebox_override("panel", sb)
	p.custom_minimum_size.x = 250 if large else 200
	p.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return p


## The card detail panel's content for one card.
static func card_detail(card: Dictionary) -> VBoxContainer:
	var cols: Array = P.type_colors(card["type"])
	var box := vbox([], T.S2)
	box.add_child(hbox([expand(label(card["name"], "Title")), cost_badge(card["cost"], 16)]))
	var meta := label(Format.card_meta_line(card), "Small")
	meta.add_theme_color_override("font_color", cols[2])
	box.add_child(meta)
	var mk := marks(card)
	if mk != null:
		box.add_child(mk)
	box.add_child(card_text(card["text"]))
	return box


## A row of static deck tiles (width follows duration), then placeholder slots (src/ui/screens/draft.ts deckSoFar).
static func deck_row(entries: Array, content: Dictionary, slots: Array = [], fizzle_slots: Array = []) -> HFlowContainer:
	var row := HFlowContainer.new()
	row.add_theme_constant_override("h_separation", 4)
	row.add_theme_constant_override("v_separation", 6)
	for slot in entries.size():
		var card := CardView.card_view(entries[slot], content)
		var t: Control = Tile.new()
		t.setup(card, false)
		var w := maxi(MIN_TILE_PX, floori(card["durationMs"] * DRAFT_PX_PER_MS + 0.5))
		t.set_box(0, w, 78)
		if slot in fizzle_slots:
			t.set_state("fizzle", true)
			t.set_flag("FIZZLES" if w >= 92 else "")
		row.add_child(t)
	for i in slots.size():
		var s := PanelContainer.new()
		var sb := T.box(Color(0, 0, 0, 0), P.MUTED if i == 0 else P.LINE, 1, 6, 6)
		s.add_theme_stylebox_override("panel", sb)
		var l := label(slots[i], "Small", false)
		l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		l.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
		s.add_child(l)
		s.custom_minimum_size = Vector2(88, 78)
		row.add_child(s)
	return row


## A button that holds other controls (a card row, an event choice) and takes their size: a
## container with the button behind and the content (which ignores the mouse) over it. Returns the
## button; add its parent (the container) to the screen.
static func content_button(content: Control, pad: int = T.S3) -> Button:
	var wrap := PanelContainer.new()
	wrap.add_theme_stylebox_override("panel", StyleBoxEmpty.new())
	var b := Button.new()
	b.focus_mode = Control.FOCUS_ALL
	wrap.add_child(b)
	var m := MarginContainer.new()
	for s in ["left", "right", "top", "bottom"]:
		m.add_theme_constant_override("margin_" + s, pad)
	m.add_child(content)
	wrap.add_child(m)
	_ignore_mouse(m)
	return b


static func _ignore_mouse(n: Node) -> void:
	if n is Control:
		(n as Control).mouse_filter = Control.MOUSE_FILTER_IGNORE
	for c in n.get_children():
		_ignore_mouse(c)


## A fold (the web's <details>): a button with the summary line that shows or hides `content`.
static func fold(summary: String, content: Control, open: bool = false) -> VBoxContainer:
	var b := Button.new()
	b.theme_type_variation = "GhostButton"
	b.alignment = HORIZONTAL_ALIGNMENT_LEFT
	b.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	b.focus_mode = Control.FOCUS_ALL
	b.custom_minimum_size.y = 34
	b.name = "Fold"
	content.visible = open
	var set_text := func() -> void: b.text = ("▾ " if content.visible else "▸ ") + summary
	set_text.call()
	b.pressed.connect(func() -> void:
		content.visible = not content.visible
		set_text.call())
	return vbox([b, content], T.S2)


## A thin bar: the card's duration on full cards.
class DurBar extends Control:
	var frac := 0.0
	var color := Color.WHITE

	static func make(f: float, c: Color) -> Control:
		var d := DurBar.new()
		d.frac = f
		d.color = c
		d.custom_minimum_size = Vector2(0, 6)
		d.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		d.mouse_filter = Control.MOUSE_FILTER_IGNORE
		return d

	func _draw() -> void:
		draw_rect(Rect2(Vector2.ZERO, size), Color("#2a2f3c"))
		draw_rect(Rect2(Vector2.ZERO, Vector2(size.x * frac, size.y)), color)


## The health bar: the fill, a trailing "lost" segment behind it and a heal glow over it (the fight).
class HealthBar extends Control:
	var health := 0.0
	var max_health := 1.0
	var trail := -1.0
	var glow_from := 0.0
	var glow_to := 0.0
	var glow_alpha := 0.0

	static func make(h: float, m: float, height: float = 12) -> HealthBar:
		var b := HealthBar.new()
		b.health = h
		b.max_health = maxf(1.0, m)
		b.custom_minimum_size = Vector2(120, height)
		b.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		b.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		b.mouse_filter = Control.MOUSE_FILTER_IGNORE
		return b

	func set_values(h: float, m: float, tr: float = -1.0, glow = null) -> void:
		health = h
		max_health = maxf(1.0, m)
		trail = tr
		if glow is Dictionary:
			glow_from = glow["from"]
			glow_to = glow["to"]
			glow_alpha = glow["alpha"]
		else:
			glow_alpha = 0.0
		queue_redraw()

	func _draw() -> void:
		var w := size.x
		var r := Rect2(Vector2.ZERO, size)
		var sb := StyleBoxFlat.new()
		sb.bg_color = Color("#2a2f3c")
		sb.set_corner_radius_all(int(size.y / 2))
		draw_style_box(sb, r)
		var f := clampf(health / max_health, 0.0, 1.0)
		if trail > health:
			var tf := clampf(trail / max_health, 0.0, 1.0)
			draw_rect(Rect2(Vector2(w * f, 1), Vector2(w * (tf - f), size.y - 2)), Color("#f2c14e", 0.85))
		var fill := StyleBoxFlat.new()
		fill.bg_color = Color("#e5484d")
		fill.set_corner_radius_all(int(size.y / 2))
		if f > 0:
			draw_style_box(fill, Rect2(Vector2.ZERO, Vector2(maxf(size.y, w * f), size.y)))
		if glow_alpha > 0:
			var a := clampf(glow_from / max_health, 0.0, 1.0) * w
			var b := clampf(glow_to / max_health, 0.0, 1.0) * w
			draw_rect(Rect2(Vector2(a, 0), Vector2(maxf(2.0, b - a), size.y)), Color("#7dffb0", 0.7 * glow_alpha))
