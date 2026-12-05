## Code point class tests over the generated tables (unicode_classes.gd), which mirror the
## reference's \p{...} regular expressions exactly.
extends RefCounted

const UC = preload("res://rules/core/unicode_classes.gd")


## Whether code point c is in a class of unicode_classes.gd (binary search over its ranges).
static func in_class(name: String, c: int) -> bool:
	var r: PackedInt32Array = UC.RANGES[name]
	var lo := 0
	@warning_ignore("integer_division")
	var hi := r.size() / 2 - 1
	while lo <= hi:
		var mid := (lo + hi) >> 1
		if c < r[mid * 2]:
			hi = mid - 1
		elif c > r[mid * 2 + 1]:
			lo = mid + 1
		else:
			return true
	return false


## The UTF-16 offset of a code point index in a string (JavaScript's match.index).
static func utf16_index(s: String, i: int) -> int:
	var n := i
	for j in i:
		if s.unicode_at(j) > 0xFFFF:
			n += 1
	return n
