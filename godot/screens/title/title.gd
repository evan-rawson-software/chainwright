## Title (src/ui/screens/title.ts): continue the saved run, or start a new one (asking first when
## that would replace it); How to play (with Training); the collected rivals in brief
## (rivalsPanel.ts), and here, where a run link another player shared is pasted. The wordmark is in
## the heading serif over a calm backdrop drawn from the theme (no picture files).
extends "res://screens/screen.gd"

const RunView = preload("res://view/run_view.gd")
const RivalView = preload("res://view/rival_view.gd")
const RivalStore = preload("res://app/rival_store.gd")
const LinkPaste = preload("res://app/link_paste.gd")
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
	"help": "How to play",
	"settings": "Settings",
	"askTitle": "Start a new run?",
	"askText": "Your saved run (%s, %s, health %s) will be lost once you choose a character.",
	"askConfirm": "Start a new run",
	"askCancel": "Keep my run",
	"rivals": "Collected rivals",
	"unreadable": "Collected rivals cannot be read",
	"unreadableText": "%s New runs use the game's bundled rivals.",
	"noRivals": "Open a run link another player shares to add their decks. Until then, Rival nodes use the game's bundled rivals.",
	"someRivals": "%s. New runs meet them at Rival nodes on the same floor.",
	"review": "Review collected rivals",
	"about": "About collected rivals",
}

var _continue: Button


func build() -> void:
	var brief: Dictionary = RunView.run_brief(app.run, app.content)
	var over: bool = brief["over"]
	var backdrop := Backdrop.new()
	backdrop.set_anchors_preset(Control.PRESET_FULL_RECT)
	backdrop.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(backdrop)
	var center := CenterContainer.new()
	center.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(center)
	var brand := Label.new()
	brand.text = TEXT["brand"]
	var fv := FontVariation.new()
	fv.base_font = T.serif()
	fv.spacing_glyph = 6
	brand.add_theme_font_override("font", fv)
	brand.add_theme_font_size_override("font_size", 76)
	brand.add_theme_color_override("font_color", P.PARCHMENT)
	brand.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.45))
	brand.add_theme_constant_override("shadow_offset_y", 3)
	brand.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	brand.name = "Wordmark"
	var rule := ColorRect.new()
	rule.color = Color(P.ENERGY, 0.55)
	rule.custom_minimum_size = Vector2(120, 2)
	rule.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	var tag := UI.label(TEXT["tag"], "Lead", false)
	tag.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_continue = UI.button(TEXT["summary"] if over else TEXT["continue"], func() -> void: app.go(), "PrimaryButton", true)
	_continue.name = "Continue"
	var new_run := UI.button(TEXT["newRun"], _new_run, "", true)
	new_run.name = "NewRun"
	var help := UI.button(TEXT["help"], func() -> void: app.show_help(), "GhostButton", true)
	help.name = "Help"
	var settings := UI.button(TEXT["settings"], func() -> void: app.show_settings(), "GhostButton", true)
	settings.name = "Settings"
	var who := UI.hbox([Art.make("character", app.run["characterId"], Vector2(56, 56)), UI.vbox([UI.label(TEXT["lastRun"] if over else TEXT["savedRun"], "Eyebrow", false), UI.label(brief["character"], "Title", false)], 2)])
	var facts := UI.facts([
		[TEXT["reached"] if over else TEXT["where"], brief["where"]],
		[TEXT["health"], brief["health"]],
		[TEXT["result"] if over else TEXT["now"], brief["doing"]],
	])
	var actions := HFlowContainer.new()
	actions.add_theme_constant_override("h_separation", T.S2)
	actions.add_theme_constant_override("v_separation", T.S2)
	for x in [_continue, new_run, help, settings]:
		actions.add_child(x)
	var save := UI.panel(UI.vbox([who, facts, actions], T.S3))
	save.custom_minimum_size.x = 540
	save.size_flags_vertical = Control.SIZE_EXPAND_FILL
	var side := UI.vbox([_rivals_panel(), UI.panel(LinkPaste.make(app))], T.S3)
	side.custom_minimum_size.x = 500
	var cols := UI.hbox([save, side], T.S4)
	var col := UI.vbox([brand, rule, tag, UI.spacer(false), cols], T.S3)
	center.add_child(col)
	Motion.lines([brand, tag, save, side], app)


## The collected rivals in brief, and a way to review them (src/ui/screens/rivalsPanel.ts).
func _rivals_panel() -> Control:
	var stored: Dictionary = app.rivals.read()
	var view = RivalView.collected_view(stored["rivals"], app.content, RivalStore.drops_of(stored)) if stored["ok"] else null
	var box := UI.vbox([UI.label(TEXT["rivals"].to_upper(), "Eyebrow", false)], T.S2)
	box.add_child(UI.label(view["headline"] if view != null else TEXT["unreadable"], "Title", false))
	var text := ""
	if view == null:
		text = TEXT["unreadableText"] % stored["error"]
	elif view["count"] == 0:
		text = TEXT["noRivals"]
	else:
		var lines := PackedStringArray()
		for f: Dictionary in view["floors"]:
			lines.append(f["line"])
		text = TEXT["someRivals"] % ". ".join(lines)
	box.add_child(UI.label(text, "Small"))
	if view != null:
		var b := UI.button(TEXT["review"] if view["count"] > 0 else TEXT["about"], func() -> void: app.show_rivals())
		b.name = "Rivals"
		b.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
		box.add_child(b)
	var p := UI.panel(box)
	p.name = "RivalsPanel"
	return p


func first_focus() -> Control:
	return _continue


func _new_run() -> void:
	var brief: Dictionary = RunView.run_brief(app.run, app.content)
	if not brief["over"]:
		var where: String = brief["where"]
		var ok: bool = await app.confirm({
			"title": TEXT["askTitle"],
			"text": TEXT["askText"] % [brief["character"], where.substr(0, 1).to_lower() + where.substr(1), (brief["health"] as String).replace(" ", " ")],
			"confirm": TEXT["askConfirm"],
			"cancel": TEXT["askCancel"],
			"danger": true,
		})
		if not ok:
			return
	app.show_select()


## A calm backdrop from the theme's colours: a deep gradient, a faint chain of links across the
## screen behind the wordmark, and a soft vignette. Drawn once; it never moves.
class Backdrop extends Control:
	const P = preload("res://app/palette.gd")

	func _draw() -> void:
		# The whole screen area (past the screen's margins): the app's box that holds the screen.
		var holder := get_parent().get_parent() as Control
		if holder != null:
			draw_set_transform(holder.global_position - global_position)
		var full := holder.size if holder != null else size
		var h := full.y
		var w := full.x
		var bands := 24
		for i in bands:
			var k := float(i) / bands
			var c := P.INK.lerp(P.SLATE, 0.9 * sin(k * PI))
			draw_rect(Rect2(0, h * k, w, h / bands + 1), c)
		# A chain of links, large and faint, across the upper third.
		var y := h * 0.2
		var link := Vector2(84, 40)
		var step := 66.0
		var x := -40.0
		var n := 0
		while x < w + 80:
			var flat := n % 2 == 0
			var r := link if flat else Vector2(link.x, link.y * 0.45)
			var col := Color(P.PARCHMENT, 0.055 if flat else 0.04)
			_ellipse(Vector2(x, y + sin(x / 260.0) * 14.0), r, col, 7.0 if flat else 5.0)
			x += step
			n += 1
		# A low horizon of thin lines.
		for i in 6:
			var yy := h * (0.78 + i * 0.04)
			draw_line(Vector2(0, yy), Vector2(w, yy), Color(P.LINE, 0.18 - i * 0.025), 1.0)
		# Vignette.
		for i in 10:
			var a := 0.035 * (10 - i) / 10.0
			var m := i * 14.0
			draw_rect(Rect2(m, m, w - 2 * m, h - 2 * m), Color(0, 0, 0, a), false, 14.0)

	func _ellipse(c: Vector2, r: Vector2, col: Color, width: float) -> void:
		var pts := PackedVector2Array()
		for i in 49:
			var a := TAU * i / 48.0
			pts.append(c + Vector2(cos(a) * r.x / 2.0, sin(a) * r.y / 2.0))
		draw_polyline(pts, col, width, true)

	func _notification(what: int) -> void:
		if what == NOTIFICATION_RESIZED:
			queue_redraw()
