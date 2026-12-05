## The one place pictures come from (DESIGN.md 10.1, 11.3). Asked for by kind and id:
##   character <id> · enemy <id> (tier normal | elite | boss | rival) · card <id> (the band on a full
##   card) · node <type> · status <name> · resource <name> · floor <n> (a backdrop).
## It answers res://art/<kind>/<id>.svg when that file exists, else a neutral picture drawn here,
## fixed by the id. Art is decoration: everything it shows is also written next to it.
extends RefCounted

const P = preload("res://app/palette.gd")

const KINDS := ["character", "enemy", "card", "node", "status", "resource", "floor"]

static var _cache := {}


static func path_for(kind: String, id: String) -> String:
	return "res://art/%s/%s.svg" % [kind, id]


## The picture's texture from its file, or null when there is no file (the placeholder is drawn).
static func texture(kind: String, id: String, size: Vector2i) -> Texture2D:
	var path := path_for(kind, id)
	var key := "%s@%dx%d" % [path, size.x, size.y]
	if _cache.has(key):
		return _cache[key]
	var tex: Texture2D = null
	if FileAccess.file_exists(path):
		var img := Image.new()
		var svg := FileAccess.get_file_as_bytes(path)
		if img.load_svg_from_buffer(svg, 1.0) == OK and img.get_width() > 0:
			img.resize(size.x, size.y, Image.INTERPOLATE_LANCZOS)
			tex = ImageTexture.create_from_image(img)
	_cache[key] = tex
	return tex


## A picture to put in a screen: the file when there is one, else the drawn placeholder.
## `extra`: the enemy's tier, the card's type (for its band colour).
static func make(kind: String, id: String, size: Vector2, extra: String = "") -> Control:
	var tex := texture(kind, id, Vector2i(int(size.x), int(size.y)))
	if tex != null:
		var r := TextureRect.new()
		r.texture = tex
		r.custom_minimum_size = size
		r.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		r.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		r.mouse_filter = Control.MOUSE_FILTER_IGNORE
		return r
	var p := Placeholder.new()
	p.kind = kind
	p.id = id
	p.extra = extra
	p.custom_minimum_size = size
	p.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return p


## A neutral drawn placeholder: a soft shape in the kind's colour with a mark fixed by the id.
class Placeholder extends Control:
	var kind := ""
	var id := ""
	var extra := ""

	func _seed() -> int:
		return absi(hash(kind + ":" + id))

	func _accent() -> Color:
		match kind:
			"character":
				return P.character(id)
			"enemy":
				return {"elite": Color("#f2994a"), "boss": P.BAD, "rival": Color("#f27ac4")}.get(extra, P.MUTED)
			"card":
				return (P.type_colors(extra)[1] as Color)
			"node":
				return (P.node_colors(id)[1] as Color)
			"resource":
				return {"health": P.HEALTH, "energy": P.ENERGY, "gold": P.GOLD, "block": P.BLOCK}.get(id, P.SOFT)
			"status":
				return {"block": P.BLOCK, "poison": Color("#9be36b"), "might": Color("#f2994a"), "thorns": Color("#d6a96b"), "primed": P.ENERGY, "chain": Color("#b89cff")}.get(id, P.SOFT)
		return P.SOFT

	func _draw() -> void:
		var r := Rect2(Vector2.ZERO, size)
		var a := _accent()
		var s := _seed()
		var c := r.get_center()
		var m := minf(size.x, size.y)
		match kind:
			"floor":
				draw_rect(r, P.INK.lerp(a, 0.04))
				for i in 5:
					var x := float((s >> (i * 3)) % 100) / 100.0 * size.x
					draw_circle(Vector2(x, size.y * (0.3 + 0.12 * i)), size.y * 0.25, Color(P.SLATE_2, 0.18))
			"card":
				draw_rect(r, Color(a, 0.16))
				var n := 3 + s % 4
				for i in n:
					var x := size.x * (float(i) + 0.5) / n
					var h := size.y * (0.25 + float((s >> i) % 5) / 10.0)
					draw_line(Vector2(x, c.y - h / 2), Vector2(x, c.y + h / 2), Color(a, 0.45), 2.0, true)
			"node", "status", "resource":
				draw_circle(c, m * 0.42, Color(a, 0.22))
				draw_arc(c, m * 0.42, 0, TAU, 32, Color(a, 0.9), 1.5, true)
				draw_circle(c, m * 0.12, Color(a, 0.9))
			_:
				# Portraits: a framed shape, the frame telling enemy tiers apart.
				var frame := Color(a, 0.9)
				var bg := StyleBoxFlat.new()
				bg.bg_color = P.SLATE_2.lerp(a, 0.12)
				bg.border_color = frame
				bg.set_border_width_all(3 if extra in ["elite", "boss", "rival"] else 2)
				bg.set_corner_radius_all(int(m * (0.5 if kind == "character" else 0.18)))
				draw_style_box(bg, r)
				var pts := PackedVector2Array()
				var sides := 3 + s % 4
				for i in sides:
					var ang := TAU * float(i) / sides - PI / 2 + float(s % 7) * 0.1
					pts.append(c + Vector2(cos(ang), sin(ang)) * m * 0.26)
				draw_colored_polygon(pts, Color(a, 0.7))
