## Run links (port of src/run/runLink.ts): snapshots and a display name in one compact, URL-safe
## text ("cw1." + unpadded base64url), and a strict decoder that never fails.
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Deck = preload("res://rules/sim/deck.gd")
const Rivals = preload("res://rules/run/rivals.gd")

const RUN_LINK_VERSION := 1
const RUN_LINK_PREFIX := "cw"
const MAX_LINK_LENGTH := 8000
const MAX_LINK_SNAPSHOTS := 20
const MAX_LINK_NAME_BYTES := 200
const MAX_KEY_BYTES := 64
const MAX_DICT := 255
const BONUS_ORDER := ["block", "might", "thorns", "energy"]
const RELOAD_UNIT := 100
const B64 := "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

const CUT := "This link is incomplete. Check that you copied all of it."
const DAMAGED := "This link is damaged. Check that you copied it exactly."
const DAMAGED_OR_CUT := "This link is damaged or incomplete. Check that you copied all of it, exactly."
const ORDINALS := ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth"]


# ---------------------------------------------------------------------------
# Bytes, UTF-8, base64url
# ---------------------------------------------------------------------------

static func to_base64_url(bytes: Array) -> String:
	var out := PackedStringArray()
	var i := 0
	while i < bytes.size():
		var b1: int = bytes[i + 1] if i + 1 < bytes.size() else 0
		var b2: int = bytes[i + 2] if i + 2 < bytes.size() else 0
		var n: int = (int(bytes[i]) << 16) | (b1 << 8) | b2
		var chars := 4 if i + 2 < bytes.size() else (3 if i + 1 < bytes.size() else 2)
		for k in chars:
			out.append(B64[(n >> (18 - 6 * k)) & 63])
		i += 3
	return "".join(out)


static func _b64_index(c: int) -> int:
	if c >= 0x41 and c <= 0x5A:
		return c - 0x41
	if c >= 0x61 and c <= 0x7A:
		return c - 0x61 + 26
	if c >= 0x30 and c <= 0x39:
		return c - 0x30 + 52
	if c == 0x2D:
		return 62
	if c == 0x5F:
		return 63
	return -1


## null when the text is not canonical unpadded base64url.
static func from_base64_url(text: String):
	if text.length() % 4 == 1:
		return null
	var out := []
	var i := 0
	while i < text.length():
		var chunk := text.substr(i, 4)
		var n := 0
		for k in 4:
			var v := _b64_index(chunk.unicode_at(k)) if k < chunk.length() else 0
			if v < 0:
				return null
			n = (n << 6) | v
		var bytes := chunk.length() - 1
		for k in bytes:
			out.append((n >> (16 - 8 * k)) & 255)
		if chunk.length() == 2 and (n & 0xFFFF) != 0:
			return null
		if chunk.length() == 3 and (n & 0xFF) != 0:
			return null
		i += 4
	return out


static func utf8_encode(text: String) -> Array:
	var out := []
	for i in text.length():
		var c := text.unicode_at(i)
		if c < 0x80:
			out.append(c)
		elif c < 0x800:
			out.append_array([0xC0 | (c >> 6), 0x80 | (c & 63)])
		elif c < 0x10000:
			out.append_array([0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)])
		else:
			out.append_array([0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)])
	return out


## Strict UTF-8 (no overlong forms, no surrogates); null when invalid. U+0000 decodes as U+0001.
static func utf8_decode(bytes: Array):
	var parts := PackedStringArray()
	var i := 0
	while i < bytes.size():
		var b: int = bytes[i]
		var need: int
		var c: int
		var mn: int
		if b < 0x80:
			need = 0; c = b; mn = 0
		elif b >= 0xC2 and b < 0xE0:
			need = 1; c = b & 31; mn = 0x80
		elif b >= 0xE0 and b < 0xF0:
			need = 2; c = b & 15; mn = 0x800
		elif b >= 0xF0 and b < 0xF5:
			need = 3; c = b & 7; mn = 0x10000
		else:
			return null
		for k in range(1, need + 1):
			if i + k >= bytes.size():
				return null
			var x: int = bytes[i + k]
			if (x & 0xC0) != 0x80:
				return null
			c = (c << 6) | (x & 63)
		if c < mn or c > 0x10FFFF or (c >= 0xD800 and c <= 0xDFFF):
			return null
		# A Godot String cannot hold U+0000: it stands as U+0001, another control character, which
		# everything after treats the same way (a name drops both; a key with either is refused).
		parts.append(String.chr(c if c != 0 else 1))
		i += need + 1
	return "".join(parts)


static func fnv1a(bytes: Array) -> int:
	var h := 0x811C9DC5
	for b in bytes:
		h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
	return h


static func _push_varint(out: Array, n: int) -> void:
	var v := n
	while v >= 128:
		out.append((v & 127) | 128)
		v = JS.fdiv(v, 128)
	out.append(v)


## The byte reader. A failed read sets `refused` (the TypeScript Refused message) and returns -1.
class Reader:
	var bytes: Array
	var i := 0
	var refused = null

	func _init(b: Array) -> void:
		bytes = b

	func refuse(message: String) -> int:
		if refused == null:
			refused = message
		return -1

	func u8() -> int:
		if refused != null:
			return -1
		if i >= bytes.size():
			return refuse(CUT)
		i += 1
		return bytes[i - 1]

	func varint() -> int:
		var v := 0
		var scale := 1
		for k in 3:
			var b := u8()
			if b < 0:
				return -1
			v += (b & 127) * scale
			scale *= 128
			if b < 128:
				if k > 0 and b == 0:
					return refuse(DAMAGED)
				return v
		return refuse(DAMAGED)

	func take(n: int):
		if refused != null:
			return null
		if i + n > bytes.size():
			refuse(CUT)
			return null
		var out := bytes.slice(i, i + n)
		i += n
		return out

	func done() -> bool:
		return i == bytes.size()


# ---------------------------------------------------------------------------
# Encoding
# ---------------------------------------------------------------------------

static func encode_run_link(snapshots: Array, name, content: Dictionary):
	if snapshots.size() == 0:
		return Err.run_error("encodeRunLink", "there are no decks to share")
	if snapshots.size() > MAX_LINK_SNAPSHOTS:
		return Err.run_error("encodeRunLink", "at most %d decks fit in a link" % MAX_LINK_SNAPSHOTS)
	var clean := []
	for i in snapshots.size():
		var r := Rivals.validate_rival_snapshot(snapshots[i], content, "snapshots[%d]" % i)
		if Err.failed():
			return null
		if not r["ok"]:
			return Err.run_error("encodeRunLink", r["errors"][0])
		clean.append(r["value"])
	var at := {}
	for s in clean:
		at["%d:%d" % [s["floor"], s["row"]]] = true
	if at.size() != clean.size():
		return Err.run_error("encodeRunLink", "a link carries at most one deck per floor and row")
	var name_bytes := utf8_encode(Rivals.sanitize_rival_name(name))
	var dict := []
	var index := {}
	for s in clean:
		for e in s["deck"]:
			var k := Deck.instance_key(e)
			if not index.has(k):
				index[k] = dict.size()
				dict.append(k)
	if dict.size() > MAX_DICT:
		return Err.run_error("encodeRunLink", "the decks hold more than %d different cards" % MAX_DICT)
	var out := [name_bytes.size()]
	out.append_array(name_bytes)
	out.append(dict.size())
	for k in dict:
		# k.length (UTF-16 units), then [...k].map((c) => c.charCodeAt(0)): one value per code point.
		# Keys are ASCII card ids, so both are one byte per character.
		out.append(JS.utf16_len(k))
		for ci in k.length():
			var c: int = k.unicode_at(ci)
			out.append(0xD800 + ((c - 0x10000) >> 10) if c > 0xFFFF else c)
	out.append(clean.size())
	for s in clean:
		var reload: int = s["reloadMs"]
		if reload % RELOAD_UNIT != 0 or float(reload) / RELOAD_UNIT > 255:
			return Err.run_error("encodeRunLink", "a reload of %dms cannot be written in a link" % reload)
		@warning_ignore("integer_division")
		out.append_array([Rivals.RIVAL_CHARACTERS.find(s["characterId"]), s["floor"], s["row"], reload / RELOAD_UNIT])
		var mask := 0
		for bit in BONUS_ORDER.size():
			var v = s["bonus"].get(BONUS_ORDER[bit])
			if v != null and v != 0:
				mask |= 1 << bit
		out.append(mask)
		for k in BONUS_ORDER:
			var v = s["bonus"].get(k)
			if v != null and v != 0:
				_push_varint(out, v)
		out.append(s["deck"].size())
		for e in s["deck"]:
			out.append(index[Deck.instance_key(e)])
	var h := fnv1a(out)
	out.append_array([(h >> 24) & 255, (h >> 16) & 255, (h >> 8) & 255, h & 255])
	var text := "%s%d.%s" % [RUN_LINK_PREFIX, RUN_LINK_VERSION, to_base64_url(out)]
	if text.length() > MAX_LINK_LENGTH:
		return Err.run_error("encodeRunLink", "the link would be too long")
	return text


static func run_link_payload(state: Dictionary, name, content: Dictionary):
	var snaps := Rivals.shareable_snapshots(state, name, content)
	if Err.failed():
		return null
	return encode_run_link(snaps, name, content) if snaps.size() > 0 else null


# ---------------------------------------------------------------------------
# Decoding
# ---------------------------------------------------------------------------

const KEY_RE := "^([a-z0-9]+(?:-[a-z0-9]+)*)(\\+?)(?:~(-?[1-9][0-9]{0,5}))?\\z"
const LINK_RE := "^cw([0-9]{1,6})\\.([A-Za-z0-9_-]*)\\z"


static func _entry_of_key(key: String):
	var m := JS.re(KEY_RE).search(key)
	if m == null:
		return null
	var card_id := m.get_string(1)
	var plus := m.get_string(2)
	var has_delta := m.get_start(3) >= 0
	if plus == "" and not has_delta:
		return card_id
	var e := {"cardId": card_id}
	if plus != "":
		e["upgraded"] = true
	if has_delta:
		e["durationDeltaMs"] = m.get_string(3).to_int()
	return e


static func _ordinal(n: int) -> String:
	return (ORDINALS[n - 1] if n - 1 < ORDINALS.size() else "number %d" % n) + " deck"


static func _refused(reason: String) -> Dictionary:
	return {"ok": false, "reason": reason}


## Read a run link payload: {ok: true, name, snapshots} or {ok: false, reason}. Never leaves an error set.
static func decode_run_link(payload, content: Dictionary) -> Dictionary:
	var r = _decode(payload, content)
	if Err.failed():
		Err.take()
		return _refused("This link could not be read.")
	return r


static func _decode(payload, content: Dictionary) -> Dictionary:
	if not (payload is String):
		return _refused("This is not a run link.")
	if JS.utf16_longer_than(payload, MAX_LINK_LENGTH + 64):
		return _refused("This link is too long to be a Chainwright run link.")
	var text := JS.trim(payload)
	if JS.utf16_longer_than(text, MAX_LINK_LENGTH):
		return _refused("This link is too long to be a Chainwright run link.")
	var m := JS.re(LINK_RE).search(text)
	if m == null:
		return _refused("This is not a Chainwright run link.")
	var version := m.get_string(1).to_int()
	if version != RUN_LINK_VERSION:
		return _refused("This link was made by a newer version of the game, so this version cannot read it." if version > RUN_LINK_VERSION else "This link was made by an older version of the game that this version no longer reads.")
	var bytes = from_base64_url(m.get_string(2))
	if bytes == null or bytes.size() < 5:
		return _refused(DAMAGED_OR_CUT)
	var body: Array = bytes.slice(0, bytes.size() - 4)
	var tail: Array = bytes.slice(bytes.size() - 4)
	var h := fnv1a(body)
	if tail[0] != ((h >> 24) & 255) or tail[1] != ((h >> 16) & 255) or tail[2] != ((h >> 8) & 255) or tail[3] != (h & 255):
		return _refused(DAMAGED_OR_CUT)

	var r := Reader.new(body)
	var name_len := r.u8()
	if r.refused != null:
		return _refused(r.refused)
	if name_len > MAX_LINK_NAME_BYTES:
		return _refused("The name in this link is too long.")
	var name_bytes = r.take(name_len)
	if r.refused != null:
		return _refused(r.refused)
	var raw_name = utf8_decode(name_bytes)
	if raw_name == null:
		return _refused("The name in this link is damaged. Check that you copied the link exactly.")
	var name := Rivals.sanitize_rival_name(raw_name)

	var dict_size := r.u8()
	if r.refused != null:
		return _refused(r.refused)
	if dict_size == 0:
		return _refused("This link does not carry any decks.")
	var dict := []
	for i in dict_size:
		var len := r.u8()
		if r.refused != null:
			return _refused(r.refused)
		if len == 0 or len > MAX_KEY_BYTES:
			return _refused(DAMAGED)
		var kb = r.take(len)
		if r.refused != null:
			return _refused(r.refused)
		var chars := PackedStringArray()
		for b in kb:
			# A NUL can never match the key pattern (and a GDScript String cannot hold one).
			if b == 0:
				return _refused(DAMAGED)
			chars.append(String.chr(b))
		var entry = _entry_of_key("".join(chars))
		if entry == null:
			return _refused(DAMAGED)
		var card: String = entry if entry is String else entry["cardId"]
		if not content["card_by_id"].has(card):
			return _refused("This link has a card this version of the game does not know (%s). It may come from a newer version." % card)
		dict.append(entry)

	var count := r.u8()
	if r.refused != null:
		return _refused(r.refused)
	if count == 0:
		return _refused("This link does not carry any decks.")
	if count > MAX_LINK_SNAPSHOTS:
		return _refused("This link carries %d decks, but a link can carry at most %d." % [count, MAX_LINK_SNAPSHOTS])
	var snapshots := []
	var at := {}
	for n in range(1, count + 1):
		var ch := r.u8()
		if r.refused != null:
			return _refused(r.refused)
		if ch >= Rivals.RIVAL_CHARACTERS.size():
			return _refused("The %s in this link belongs to a character this game does not have." % _ordinal(n))
		var character_id: String = Rivals.RIVAL_CHARACTERS[ch]
		var floor := r.u8()
		var row := r.u8()
		var reload := r.u8() * RELOAD_UNIT
		var mask := r.u8()
		if r.refused != null:
			return _refused(r.refused)
		if mask > 15:
			return _refused(DAMAGED)
		var bonus := {}
		for bit in BONUS_ORDER.size():
			if mask & (1 << bit):
				bonus[BONUS_ORDER[bit]] = r.varint()
				if r.refused != null:
					return _refused(r.refused)
		for k in BONUS_ORDER:
			if bonus.get(k) == 0:
				return _refused(DAMAGED)
		var size := r.u8()
		if r.refused != null:
			return _refused(r.refused)
		var deck := []
		for i in size:
			var di := r.u8()
			if r.refused != null:
				return _refused(r.refused)
			if di >= dict.size():
				return _refused(DAMAGED)
			var e = dict[di]
			deck.append(e if e is String else e.duplicate())
		var v := Rivals.rival_snapshot_problems({"characterId": character_id, "floor": floor, "row": row, "deck": deck, "bonus": bonus, "reloadMs": reload, "name": name}, content)
		if Err.failed():
			return {}
		if v["value"] == null:
			return _refused("The %s in this link cannot be used: %s." % [_ordinal(n), v["problems"][0]])
		var where := "%d:%d" % [v["value"]["floor"], v["value"]["row"]]
		if at.has(where):
			return _refused("This link carries two decks from the same point of a run (floor %d, row %d), which no run can share." % [v["value"]["floor"], v["value"]["row"]])
		at[where] = true
		snapshots.append(v["value"])
	if not r.done():
		return _refused(DAMAGED)
	return {"ok": true, "name": name, "snapshots": snapshots}
