## Port of src/ui/layout.ts: layout maths for deck rows, the energy curve and reordering.
extends RefCounted


static func fit_px_per_ms(available_px: float, pass_lengths_ms: Array) -> float:
	var longest := 1
	for x in pass_lengths_ms:
		longest = maxi(longest, x)
	return maxf(0.0, available_px) / longest


## Like fit_px_per_ms, but never so small that the shortest card is narrower than min_card_px.
static func px_per_ms_with_minimum(available_px: float, pass_length_ms: int, shortest_card_ms: int, min_card_px: float) -> float:
	var fit := fit_px_per_ms(available_px, [pass_length_ms])
	var lowest := min_card_px / shortest_card_ms if shortest_card_ms > 0 else 0.0
	return maxf(fit, lowest)


## Math.round for the pixel edges (halves up).
static func _jround(x: float) -> int:
	return floori(x + 0.5)


## {cards: [{left, width}], reload: {left, width}, width}.
static func layout_row(durations_ms: Array, reload_ms: int, px_per_ms: float) -> Dictionary:
	var cards := []
	var cum := 0
	for d in durations_ms:
		var left := _jround(cum * px_per_ms)
		var right := _jround((cum + d) * px_per_ms)
		cards.append({"left": left, "width": right - left})
		cum += d
	var l := _jround(cum * px_per_ms)
	var r := _jround((cum + reload_ms) * px_per_ms)
	return {"cards": cards, "reload": {"left": l, "width": r - l}, "width": r}


static func tile_density(width_px: float) -> String:
	if width_px >= 92:
		return "full"
	if width_px >= 40:
		return "compact"
	if width_px >= 20:
		return "mini"
	return "bare"


## A copy of items with the item at `from` moved to index `to`.
static func move_item(items: Array, from: int, to: int) -> Array:
	var out := items.duplicate()
	if from < 0 or from >= out.size():
		return out
	var clamped := clampi(to, 0, out.size() - 1)
	var item = out.pop_at(from)
	out.insert(clamped, item)
	return out


## The number of OTHER cards whose centre is left of x (the `to` for move_item).
static func drop_index(centers: Array, from: int, x: float) -> int:
	var n := 0
	for i in centers.size():
		if i != from and centers[i] < x:
			n += 1
	return n


static func energy_y(units: float, height: float, max_units: float, pad_top: float = 6, pad_bottom: float = 4) -> float:
	var span := height - pad_top - pad_bottom
	var frac := clampf(units / max_units, 0.0, 1.0) if max_units > 0 else 0.0
	return height - pad_bottom - frac * span


## A side's plays grouped by pass: result[pass - 1][slot] (null where none).
static func plays_by_pass(plays: Array) -> Array:
	var out := []
	for p: Dictionary in plays:
		while out.size() < p["pass"]:
			out.append([])
		var row: Array = out[p["pass"] - 1]
		while row.size() <= p["slot"]:
			row.append(null)
		row[p["slot"]] = p
	return out


static func clamp_label_x(x: float, label_width: float, row_width: float) -> float:
	return maxf(0.0, minf(x, row_width - label_width))


## Where a row that scrolls inside its own box should be scrolled to keep x in view.
static func follow_scroll(x: float, scroll_left: float, view_width: float, content_width: float) -> float:
	var most := maxf(0.0, content_width - view_width)
	if most == 0.0 or view_width <= 0:
		return 0.0
	var current := clampf(scroll_left, 0.0, most)
	if x >= current + view_width * 0.1 and x <= current + view_width * 0.85:
		return current
	if x < view_width * 0.1:
		return 0.0
	return clampf(floorf(x - view_width * 0.2 + 0.5), 0.0, most)
