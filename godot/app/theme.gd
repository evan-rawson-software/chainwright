## The one Theme every screen uses (DESIGN.md 10.2): one spacing scale, one type scale, one set of
## panel, button and focus styles. Body text in a sans face; the wordmark and headings in a serif
## from the system's fonts (DESIGN.md 10.1, "Lettering").
extends RefCounted

const P = preload("res://app/palette.gd")

## The spacing scale (px at the 1280x720 design size).
const S1 := 4
const S2 := 8
const S3 := 12
const S4 := 16
const S5 := 24
const S6 := 32

## The type scale.
const SIZE_SMALL := 13
const SIZE_BODY := 15
const SIZE_LEAD := 17
const SIZE_TITLE := 20
const SIZE_HEADING := 26
const SIZE_HUGE := 44

const SANS_NAMES := ["Inter", "Segoe UI", "Noto Sans", "DejaVu Sans", "Helvetica", "Arial", "sans-serif"]
const SERIF_NAMES := ["Iowan Old Style", "Palatino Linotype", "Book Antiqua", "Georgia", "DejaVu Serif", "Noto Serif", "FreeSerif", "serif"]

static var _theme: Theme = null
static var _serif: Font = null
static var _sans: Font = null
static var _sans_bold: Font = null


static func sans() -> Font:
	if _sans == null:
		var f := SystemFont.new()
		f.font_names = PackedStringArray(SANS_NAMES)
		_sans = f
	return _sans


static func sans_bold() -> Font:
	if _sans_bold == null:
		var f := SystemFont.new()
		f.font_names = PackedStringArray(SANS_NAMES)
		f.font_weight = 650
		_sans_bold = f
	return _sans_bold


static func serif() -> Font:
	if _serif == null:
		var f := SystemFont.new()
		f.font_names = PackedStringArray(SERIF_NAMES)
		f.font_weight = 600
		_serif = f
	return _serif


static func box(bg: Color, border: Color = Color(0, 0, 0, 0), width: int = 0, radius: int = 8, pad: int = S3) -> StyleBoxFlat:
	var s := StyleBoxFlat.new()
	s.bg_color = bg
	s.border_color = border
	s.set_border_width_all(width)
	s.set_corner_radius_all(radius)
	s.content_margin_left = pad
	s.content_margin_right = pad
	s.content_margin_top = pad * 0.6
	s.content_margin_bottom = pad * 0.6
	s.anti_aliasing = true
	return s


static func focus_box(radius: int = 8) -> StyleBoxFlat:
	var s := StyleBoxFlat.new()
	s.draw_center = false
	s.border_color = P.FOCUS
	s.set_border_width_all(3)
	s.set_corner_radius_all(radius + 2)
	s.expand_margin_left = 3
	s.expand_margin_right = 3
	s.expand_margin_top = 3
	s.expand_margin_bottom = 3
	return s


static func _button(t: Theme, name: String, bg: Color, border: Color, fg: Color, hover_bg: Color) -> void:
	t.set_stylebox("normal", name, box(bg, border, 1, 8, S4))
	t.set_stylebox("hover", name, box(hover_bg, border.lightened(0.15), 1, 8, S4))
	t.set_stylebox("pressed", name, box(bg.darkened(0.2), border, 1, 8, S4))
	t.set_stylebox("hover_pressed", name, box(bg.darkened(0.1), border, 1, 8, S4))
	t.set_stylebox("disabled", name, box(P.SLATE, P.GRID, 1, 8, S4))
	t.set_stylebox("focus", name, focus_box())
	t.set_color("font_color", name, fg)
	t.set_color("font_hover_color", name, fg)
	t.set_color("font_pressed_color", name, fg)
	t.set_color("font_hover_pressed_color", name, fg)
	t.set_color("font_focus_color", name, fg)
	t.set_color("font_disabled_color", name, P.MUTED.darkened(0.25))


static func theme() -> Theme:
	if _theme != null:
		return _theme
	var t := Theme.new()
	t.default_font = sans()
	t.default_font_size = SIZE_BODY
	# Text.
	t.set_color("font_color", "Label", P.BONE)
	t.set_constant("line_spacing", "Label", 2)
	for v: Array in [["Heading", SIZE_HEADING, serif(), P.BONE], ["Title", SIZE_TITLE, serif(), P.BONE], ["Brand", SIZE_BODY, serif(), P.PARCHMENT],
			["Huge", SIZE_HUGE, serif(), P.PARCHMENT], ["Eyebrow", 12, sans_bold(), P.MUTED], ["Muted", SIZE_BODY, sans(), P.MUTED],
			["Small", SIZE_SMALL, sans(), P.MUTED], ["Lead", SIZE_LEAD, sans(), P.TEXT_2], ["Strong", SIZE_BODY, sans_bold(), P.BONE],
			["Bad", SIZE_BODY, sans_bold(), P.BAD_TEXT], ["Good", SIZE_BODY, sans_bold(), P.GOOD], ["BigNum", 30, sans_bold(), P.BONE]]:
		t.set_type_variation(v[0], "Label")
		t.set_font_size("font_size", v[0], v[1])
		t.set_font("font", v[0], v[2])
		t.set_color("font_color", v[0], v[3])
	# Buttons.
	_button(t, "Button", P.SLATE_2, P.LINE, P.BONE, P.SLATE_2.lightened(0.08))
	t.set_font("font", "Button", sans_bold())
	t.set_constant("h_separation", "Button", S2)
	for v: Array in [["PrimaryButton", P.PARCHMENT, P.PARCHMENT, P.INK], ["FightButton", Color("#c2602a"), Color("#f2994a"), P.BONE],
			["DangerButton", Color("#7a2a2e"), P.BAD, P.BONE], ["GhostButton", Color(0, 0, 0, 0), P.LINE, P.SOFT],
			["ToggleButton", P.SLATE_2, P.LINE, P.BONE]]:
		t.set_type_variation(v[0], "Button")
		_button(t, v[0], v[1], v[2], v[3], (v[1] as Color).lightened(0.08) if v[0] != "GhostButton" else P.SLATE_2)
	t.set_stylebox("pressed", "ToggleButton", box(P.SLATE_2.lightened(0.15), P.FOCUS, 2, 8, S4))
	t.set_type_variation("BigButton", "Button")
	t.set_font_size("font_size", "BigButton", SIZE_LEAD)
	# Panels.
	t.set_stylebox("panel", "PanelContainer", box(P.SLATE, P.LINE, 1, 10, S4))
	t.set_type_variation("Panel2", "PanelContainer")
	t.set_stylebox("panel", "Panel2", box(P.SLATE_2, P.LINE, 1, 8, S3))
	t.set_type_variation("Bare", "PanelContainer")
	t.set_stylebox("panel", "Bare", StyleBoxEmpty.new())
	t.set_type_variation("NoticePanel", "PanelContainer")
	t.set_stylebox("panel", "NoticePanel", box(Color("#2b2a1c"), P.ENERGY.darkened(0.3), 1, 8, S3))
	t.set_type_variation("BadPanel", "PanelContainer")
	t.set_stylebox("panel", "BadPanel", box(P.BAD_BG, P.BAD.darkened(0.3), 1, 8, S3))
	t.set_type_variation("GoodPanel", "PanelContainer")
	t.set_stylebox("panel", "GoodPanel", box(Color("#15302a"), P.GOOD.darkened(0.3), 1, 8, S3))
	t.set_stylebox("panel", "PopupPanel", box(P.SLATE, P.LINE, 1, 10, S5))
	# Containers.
	t.set_constant("separation", "VBoxContainer", S3)
	t.set_constant("separation", "HBoxContainer", S3)
	t.set_constant("h_separation", "HFlowContainer", S2)
	t.set_constant("v_separation", "HFlowContainer", S2)
	t.set_constant("h_separation", "GridContainer", S4)
	t.set_constant("v_separation", "GridContainer", S1)
	# Option buttons, line edits, scroll bars.
	_button(t, "OptionButton", P.SLATE_2, P.LINE, P.BONE, P.SLATE_2.lightened(0.08))
	t.set_stylebox("normal", "LineEdit", box(P.INK, P.LINE, 1, 6, S3))
	t.set_stylebox("focus", "LineEdit", focus_box(6))
	t.set_color("font_color", "LineEdit", P.BONE)
	t.set_stylebox("panel", "PopupMenu", box(P.SLATE_2, P.LINE, 1, 6, S2))
	t.set_stylebox("hover", "PopupMenu", box(P.LINE, Color(0, 0, 0, 0), 0, 4, S2))
	t.set_color("font_color", "PopupMenu", P.BONE)
	t.set_color("font_hover_color", "PopupMenu", P.BONE)
	t.set_stylebox("scroll", "VScrollBar", box(P.INK, Color(0, 0, 0, 0), 0, 4, 2))
	t.set_stylebox("grabber", "VScrollBar", box(P.LINE, Color(0, 0, 0, 0), 0, 4, 2))
	t.set_stylebox("grabber_highlight", "VScrollBar", box(P.MUTED, Color(0, 0, 0, 0), 0, 4, 2))
	t.set_stylebox("scroll", "HScrollBar", box(P.INK, Color(0, 0, 0, 0), 0, 4, 2))
	t.set_stylebox("grabber", "HScrollBar", box(P.LINE, Color(0, 0, 0, 0), 0, 4, 2))
	t.set_stylebox("grabber_highlight", "HScrollBar", box(P.MUTED, Color(0, 0, 0, 0), 0, 4, 2))
	t.set_color("font_color", "CheckButton", P.BONE)
	t.set_stylebox("focus", "CheckButton", focus_box())
	t.set_color("font_color", "RichTextLabel", P.BONE)
	t.set_color("default_color", "RichTextLabel", P.BONE)
	t.set_font("bold_font", "RichTextLabel", sans_bold())
	_theme = t
	return t
