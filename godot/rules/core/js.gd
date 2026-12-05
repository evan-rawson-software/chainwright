## JavaScript semantics the TypeScript reference relies on, made explicit for GDScript:
## JSON.stringify (key order, integers kept as integers), a strict JSON.parse that keeps integers,
## a stable sort, UTF-16 string ordering and lengths, String(x), floor division and String.trim.
extends RefCounted

const MAX_SAFE := 9007199254740991

## JavaScript's undefined where a value (not a key) must carry it, e.g. a missing action field passed
## on: action.get("index", JS.UNDEFINED). Data never holds it (an absent key is undefined there).
const UNDEFINED := &"\u0001undefined"

static var _regex_cache := {}


## { ...a, ...b }: a shallow copy of a with b's keys set (existing keys keep their place, new ones
## are appended), as an object spread does.
static func merged(a: Dictionary, b: Dictionary) -> Dictionary:
	var out := a.duplicate()
	for k in b:
		out[k] = b[k]
	return out


# ---------------------------------------------------------------------------
# Type tests (as the TypeScript helpers isRec, isInt, ...)
# ---------------------------------------------------------------------------

## a === b: numbers by value (an int and a float can be equal), strings by content, other values
## of different types never equal, objects and arrays by identity. (GDScript's == raises a script
## error on some mixed types, e.g. String == int.)
static func same(a, b) -> bool:
	var ta := typeof(a)
	var tb := typeof(b)
	if (ta == TYPE_INT or ta == TYPE_FLOAT) and (tb == TYPE_INT or tb == TYPE_FLOAT):
		return a == b
	if (ta == TYPE_STRING or ta == TYPE_STRING_NAME) and (tb == TYPE_STRING or tb == TYPE_STRING_NAME):
		if (ta == TYPE_STRING_NAME and a == UNDEFINED) != (tb == TYPE_STRING_NAME and b == UNDEFINED):
			return false
		return String(a) == String(b)
	if ta != tb:
		return false
	if ta == TYPE_DICTIONARY or ta == TYPE_ARRAY:
		return is_same(a, b)
	return a == b


## JavaScript truthiness: false for undefined, null, false, 0, NaN and "".
static func truthy(v) -> bool:
	match typeof(v):
		TYPE_NIL:
			return false
		TYPE_BOOL:
			return v
		TYPE_INT:
			return v != 0
		TYPE_FLOAT:
			return v != 0.0 and not is_nan(v)
		TYPE_STRING:
			return v != ""
		TYPE_STRING_NAME:
			return v != UNDEFINED and v != &""
	return true


## typeof v === 'object' && v !== null && !Array.isArray(v)
static func is_rec(v) -> bool:
	return v is Dictionary


## Number.isInteger(v)
static func is_int(v) -> bool:
	if v is int:
		return true
	if v is float:
		return is_finite(v) and v == floor(v)
	return false


## Number.isSafeInteger(v)
static func is_safe_int(v) -> bool:
	if v is int:
		return v >= -MAX_SAFE and v <= MAX_SAFE
	if v is float:
		return is_finite(v) and v == floor(v) and absf(v) <= float(MAX_SAFE)
	return false


static func is_num(v) -> bool:
	return v is int or v is float


## typeof v === 'string' && v.length > 0
static func is_str(v) -> bool:
	return v is String and v.length() > 0


# ---------------------------------------------------------------------------
# Arithmetic
# ---------------------------------------------------------------------------

## Math.floor(a / b) for integers (b != 0).
static func fdiv(a: int, b: int) -> int:
	@warning_ignore("integer_division")
	var q := a / b
	if (a % b != 0) and ((a < 0) != (b < 0)):
		q -= 1
	return q


# ---------------------------------------------------------------------------
# Strings
# ---------------------------------------------------------------------------

## Whether a string is longer than `limit` UTF-16 code units (JavaScript's string.length > limit).
## Never looks at more than `limit` characters: a string with more characters is longer anyway (a
## character is one or two units), so a huge pasted text or file is refused without a pass over it.
static func utf16_longer_than(s: String, limit: int) -> bool:
	if s.length() > limit:
		return true
	return utf16_len(s) > limit


## The length of a string in UTF-16 code units (JavaScript's string.length).
static func utf16_len(s: String) -> int:
	var n := s.length()
	for i in s.length():
		if s.unicode_at(i) > 0xFFFF:
			n += 1
	return n


## The UTF-16 code units of a string.
static func utf16_units(s: String) -> PackedInt32Array:
	var out := PackedInt32Array()
	for i in s.length():
		var c := s.unicode_at(i)
		if c > 0xFFFF:
			c -= 0x10000
			out.append(0xD800 + (c >> 10))
			out.append(0xDC00 + (c & 0x3FF))
		else:
			out.append(c)
	return out


## JavaScript's default string ordering (< and Array.prototype.sort without a comparator):
## by UTF-16 code units. -1, 0 or 1.
static func utf16_cmp(a: String, b: String) -> int:
	if a == b:
		return 0
	var n: int = mini(a.length(), b.length())
	for i in n:
		var x := a.unicode_at(i)
		var y := b.unicode_at(i)
		if x == y:
			continue
		# Astral code points sort as their high surrogate (0xD800..0xDBFF): below 0xE000..0xFFFF.
		var kx := _utf16_lead(x)
		var ky := _utf16_lead(y)
		if kx != ky:
			return -1 if kx < ky else 1
		return -1 if x < y else 1
	if a.length() == b.length():
		return 0
	return -1 if a.length() < b.length() else 1


static func _utf16_lead(c: int) -> int:
	if c > 0xFFFF:
		return 0xD800 + ((c - 0x10000) >> 10)
	return c


## string.slice(0, n) in UTF-16 units. A surrogate pair cut in half is dropped (JavaScript would
## keep a lone surrogate there).
static func utf16_slice(s: String, n: int) -> String:
	var units := 0
	for i in s.length():
		var w := 2 if s.unicode_at(i) > 0xFFFF else 1
		if units + w > n:
			return s.substr(0, i)
		units += w
	return s


const _JS_SPACE := [0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF]


## Whether a code point is JavaScript white space or a line terminator (\s, String.prototype.trim).
static func is_js_space(c: int) -> bool:
	if c >= 0x2000 and c <= 0x200A:
		return true
	return c in _JS_SPACE


## String.prototype.trim.
static func trim(s: String) -> String:
	var a := 0
	var b := s.length()
	while a < b and is_js_space(s.unicode_at(a)):
		a += 1
	while b > a and is_js_space(s.unicode_at(b - 1)):
		b -= 1
	return s.substr(a, b - a)


## String(v) for the values the rules print.
static func js_str(v) -> String:
	if v is StringName and v == UNDEFINED:
		return "undefined"
	if v == null:
		return "null"
	if v is bool:
		return "true" if v else "false"
	if v is int:
		return str(v)
	if v is float:
		return num_str(v)
	if v is String:
		return v
	if v is Array:
		var parts := PackedStringArray()
		for x in v:
			parts.append("" if x == null else js_str(x))
		return ",".join(parts)
	if v is Dictionary:
		return "[object Object]"
	return str(v)


## A number as JavaScript prints it (Number.prototype.toString): the shortest digits that read
## back as the same double, laid out by JavaScript's rules: plain digits for 1e-7 <= |v| < 1e21,
## else "1.5e+21" / "1e-7". Godot's String.num_scientific gives the shortest digits except
## sometimes when it needs 16 or 17 (5400.599999999999 comes out as 5400.5999999999995), so those
## are worked out exactly (_shortest_digits).
static func num_str(v: float) -> String:
	if is_nan(v):
		return "NaN"
	if is_inf(v):
		return "Infinity" if v > 0 else "-Infinity"
	if v == 0.0:
		return "0"
	var neg := v < 0
	var sci := String.num_scientific(absf(v))
	# Digits and the decimal exponent n (value = 0.<digits> x 10^n).
	var digits := ""
	var n := 0
	var e_at := sci.find("e")
	var mant := sci if e_at < 0 else sci.substr(0, e_at)
	var dot := mant.find(".")
	if dot < 0:
		digits = mant
		n = mant.length()
	else:
		digits = mant.substr(0, dot) + mant.substr(dot + 1)
		n = dot
	if e_at >= 0:
		n += int(sci.substr(e_at + 1))
	# Leading zeros (0.000025 written plainly) move into the exponent; trailing zeros go.
	while digits.length() > 1 and digits.begins_with("0"):
		digits = digits.substr(1)
		n -= 1
	while digits.length() > 1 and digits.ends_with("0"):
		digits = digits.substr(0, digits.length() - 1)
	if digits.length() >= 16:
		var exact = _shortest_digits(absf(v))
		if exact != null:
			digits = exact[0]
			n = exact[1]
	var k := digits.length()
	var out := ""
	if k <= n and n <= 21:
		out = digits + "0".repeat(n - k)
	elif 0 < n and n <= 21:
		out = digits.substr(0, n) + "." + digits.substr(n)
	elif -6 < n and n <= 0:
		out = "0." + "0".repeat(-n) + digits
	else:
		var e := n - 1
		out = digits.substr(0, 1) + ("." + digits.substr(1) if k > 1 else "") + "e" + ("+" if e >= 0 else "-") + str(absi(e))
	return ("-" if neg else "") + out


## The shortest digits that read back as v (a positive normal double), the closest to v when
## several do: [digits, n] with v ~ 0.<digits> x 10^n. Exact integer arithmetic on decimal digit
## strings: v = m * 2^e2, scaled by 10^f to the integer V; a candidate reads back as v when it is
## nearer than half the gap to the next double (above) or the previous one (below). Null when
## v is subnormal or so small that the exact digits would be very long.
static func _shortest_digits(v: float):
	var bytes := PackedByteArray()
	bytes.resize(8)
	bytes.encode_double(0, v)
	var bits := bytes.decode_s64(0)
	var exp_bits := (bits >> 52) & 0x7ff
	if exp_bits == 0 or exp_bits == 0x7ff:
		return null
	var m := (bits & ((1 << 52) - 1)) | (1 << 52)
	var e2 := exp_bits - 1075
	if e2 < -200:
		return null
	var f := maxi(1, 2 - e2)
	# 5^f, then V = m * 2^(e2+f) * 5^f, half gaps H = 2^(e2+f-1) * 5^f and (just above a power of
	# two, where the gap below is half as wide) 2^(e2+f-2) * 5^f.
	var five := _dec_pow([1], 5, f)
	var big_v := _dec_pow(_dec_mul(five, m), 2, e2 + f)
	var half := _dec_pow(five, 2, e2 + f - 1)
	var half_below := _dec_pow(five, 2, e2 + f - 2) if m == (1 << 52) and exp_bits > 1 else half
	var vs := _dec_str(big_v)
	var hs := _dec_str(half)
	var hbs := _dec_str(half_below)
	var even := m % 2 == 0
	var l := vs.length()
	for k in range(1, mini(17, l) + 1):
		var c := vs.substr(0, k)
		var carry := 0
		if k < l and vs.unicode_at(k) >= 53:  # "5"
			c = _dec_str_inc(c)
			carry = c.length() - k
		var cand := c + "0".repeat(l - k)
		var above := _dec_cmp(cand, vs) > 0
		var diff := _dec_sub(cand, vs) if above else _dec_sub(vs, cand)
		var lim := hs if above else hbs
		var cmp := _dec_cmp(diff, lim)
		if cmp < 0 or (cmp == 0 and even):
			while c.length() > 1 and c.ends_with("0"):
				c = c.substr(0, c.length() - 1)
			return [c, l - f + carry]
	return null


## Little-endian decimal digit arrays.
static func _dec_mul(a: Array, x: int) -> Array:
	var out := []
	var carry := 0
	for d in a:
		var t: int = d * x + carry
		out.append(t % 10)
		@warning_ignore("integer_division")
		carry = t / 10
	while carry > 0:
		out.append(carry % 10)
		carry /= 10
	return out


static func _dec_pow(a: Array, base: int, times: int) -> Array:
	var out := a
	var left := times
	# Multiply by base^chunk at a time while it stays small.
	while left > 0:
		var chunk := mini(left, 20 if base == 2 else 8)
		out = _dec_mul(out, int(pow(base, chunk)))
		left -= chunk
	return out


static func _dec_str(a: Array) -> String:
	var i := a.size() - 1
	while i > 0 and a[i] == 0:
		i -= 1
	var s := ""
	while i >= 0:
		s += char(48 + a[i])
		i -= 1
	return s


static func _dec_str_inc(s: String) -> String:
	var d := s.to_ascii_buffer()
	var i := d.size() - 1
	while i >= 0:
		if d[i] == 57:
			d[i] = 48
			i -= 1
		else:
			d[i] += 1
			return d.get_string_from_ascii()
	return "1" + d.get_string_from_ascii()


## Compare two digit strings without leading zeros.
static func _dec_cmp(a: String, b: String) -> int:
	if a.length() != b.length():
		return -1 if a.length() < b.length() else 1
	return -1 if a < b else (1 if a > b else 0)


## a - b for digit strings with a >= b.
static func _dec_sub(a: String, b: String) -> String:
	var x := a.to_ascii_buffer()
	var y := b.to_ascii_buffer()
	var out := PackedByteArray()
	out.resize(x.size())
	var borrow := 0
	var j := y.size() - 1
	for i in range(x.size() - 1, -1, -1):
		var t: int = x[i] - 48 - borrow - (y[j] - 48 if j >= 0 else 0)
		j -= 1
		borrow = 0
		if t < 0:
			t += 10
			borrow = 1
		out[i] = 48 + t
	var s := out.get_string_from_ascii()
	var z := 0
	while z < s.length() - 1 and s.unicode_at(z) == 48:
		z += 1
	return s.substr(z)


## Math.round(a / b) for integers: halves round up (toward +Infinity), as JavaScript does.
static func round_div(a: int, b: int) -> int:
	if b < 0:
		a = -a
		b = -b
	return fdiv(2 * a + b, 2 * b)


## Math.ceil(a / b) for integers.
static func ceil_div(a: int, b: int) -> int:
	return -fdiv(-a, b)


## A cached RegEx (PCRE2). Patterns use \z for JavaScript's $.
static func re(pattern: String) -> RegEx:
	var r = _regex_cache.get(pattern)
	if r == null:
		r = RegEx.new()
		var err := (r as RegEx).compile(pattern)
		if err != OK:
			push_error("bad regex: " + pattern)
		_regex_cache[pattern] = r
	return r


## JavaScript's String.prototype.repeat for spaces etc.
static func repeat(s: String, n: int) -> String:
	return s.repeat(n)


# ---------------------------------------------------------------------------
# Arrays
# ---------------------------------------------------------------------------

## A stable sort (Array.prototype.sort with a comparator: negative, 0 or positive). Returns a new array.
static func stable_sort(arr: Array, cmp: Callable) -> Array:
	var a := arr.duplicate()
	var n := a.size()
	if n < 2:
		return a
	var b := []
	b.resize(n)
	var width := 1
	while width < n:
		var i := 0
		while i < n:
			var mid: int = mini(i + width, n)
			var hi: int = mini(i + 2 * width, n)
			var l := i
			var r := mid
			var k := i
			while l < mid and r < hi:
				if cmp.call(a[r], a[l]) < 0:
					b[k] = a[r]
					r += 1
				else:
					b[k] = a[l]
					l += 1
				k += 1
			while l < mid:
				b[k] = a[l]
				l += 1
				k += 1
			while r < hi:
				b[k] = a[r]
				r += 1
				k += 1
			i += 2 * width
		var t := a
		a = b
		b = t
		width *= 2
	return a


## Array.prototype.sort() with no comparator on strings (UTF-16 order).
static func sort_strings(arr: Array) -> Array:
	return stable_sort(arr, func(x, y): return utf16_cmp(js_str(x), js_str(y)))


## Integers ascending (stable).
static func sort_ints(arr: Array) -> Array:
	return stable_sort(arr, func(x, y): return x - y)


# ---------------------------------------------------------------------------
# JSON
# ---------------------------------------------------------------------------

## JSON.stringify(v): keys in insertion order, integers as integers, strings escaped as JavaScript
## does (only ", \ and control characters). null values in objects are kept; there is no undefined
## in GDScript data (an absent key is undefined).
static func stringify(v) -> String:
	var parts := PackedStringArray()
	_stringify(v, parts)
	return "".join(parts)


static func _stringify(v, parts: PackedStringArray) -> void:
	match typeof(v):
		TYPE_NIL:
			parts.append("null")
		TYPE_BOOL:
			parts.append("true" if v else "false")
		TYPE_INT:
			parts.append(str(v))
		TYPE_FLOAT:
			if is_nan(v) or is_inf(v):
				parts.append("null")
			else:
				parts.append(num_str(v))
		TYPE_STRING:
			parts.append(quote(v))
		TYPE_STRING_NAME:
			# JS.UNDEFINED in an array prints null (objects skip the key, below).
			parts.append("null" if v == UNDEFINED else quote(String(v)))
		TYPE_ARRAY, TYPE_PACKED_INT32_ARRAY, TYPE_PACKED_INT64_ARRAY, TYPE_PACKED_STRING_ARRAY:
			parts.append("[")
			var first := true
			for x in v:
				if not first:
					parts.append(",")
				first = false
				_stringify(x, parts)
			parts.append("]")
		TYPE_DICTIONARY:
			parts.append("{")
			var first := true
			for k in v:
				var x = v[k]
				if x is StringName and x == UNDEFINED:
					continue
				if not first:
					parts.append(",")
				first = false
				parts.append(quote(String(k)))
				parts.append(":")
				_stringify(x, parts)
			parts.append("}")
		_:
			parts.append("null")


static func quote(s: String) -> String:
	if re("[\\x00-\\x1f\"\\\\\\x{F0000}-\\x{F07FF}]").search(s) == null:
		return "\"" + s + "\""
	var out := PackedStringArray()
	out.append("\"")
	for i in s.length():
		var c := s.unicode_at(i)
		if c == 0x22:
			out.append("\\\"")
		elif c == 0x5C:
			out.append("\\\\")
		elif c == 0x08:
			out.append("\\b")
		elif c == 0x0C:
			out.append("\\f")
		elif c == 0x0A:
			out.append("\\n")
		elif c == 0x0D:
			out.append("\\r")
		elif c == 0x09:
			out.append("\\t")
		elif c < 0x20:
			out.append("\\u%04x" % c)
		elif c >= 0xF0000 and c <= 0xF07FF:
			# The strict parser's stand-in for a lone surrogate (_JsonParser.lone_surrogate) is
			# written as JSON.stringify writes the lone surrogate itself.
			out.append("\\u%04x" % (0xD800 + c - 0xF0000))
		else:
			out.append(String.chr(c))
	out.append("\"")
	return "".join(out)


## Recursively turn integral floats (as Godot's JSON parser gives every number) into ints.
static func ints(v):
	if v is float:
		if is_finite(v) and v == floor(v) and absf(v) <= float(MAX_SAFE):
			return int(v)
		return v
	if v is Array:
		var out := []
		out.resize(v.size())
		for i in v.size():
			out[i] = ints(v[i])
		return out
	if v is Dictionary:
		var out := {}
		for k in v:
			out[k] = ints(v[k])
		return out
	return v


## Parse trusted JSON (content files, golden files) quickly: Godot's parser, then integers back.
static func parse_trusted(text: String):
	var j := JSON.new()
	if j.parse(text) != OK:
		push_error("JSON parse error: " + j.get_error_message() + " at line " + str(j.get_error_line()))
		return null
	return ints(j.data)


## JSON.parse with JavaScript's exact grammar. Returns [true, value] or [false, null].
## Numbers that are whole and safe become ints, others floats; a repeated key keeps its first
## position and its last value (as JavaScript objects do).
static func parse_strict(text: String) -> Array:
	var p := _JsonParser.new(text)
	p.skip_ws()
	var v = p.value()
	if p.bad:
		return [false, null]
	p.skip_ws()
	if p.i != p.n:
		return [false, null]
	return [true, v]


class _JsonParser:
	const MAX_DEPTH := 128
	var s: String
	var i := 0
	var n := 0
	var bad := false

	func _init(text: String) -> void:
		s = text
		n = text.length()

	func skip_ws() -> void:
		while i < n:
			var c := s.unicode_at(i)
			if c == 0x20 or c == 0x09 or c == 0x0A or c == 0x0D:
				i += 1
			else:
				break

	func fail():
		bad = true
		return null

	## A value, without recursion: nested arrays and objects are kept on a stack of their own, so
	## any depth parses (JavaScript's JSON.parse takes deep nesting too) and never overflows the
	## script's call stack. Past MAX_DEPTH a container is still read to its end (the text must be
	## valid JSON) but kept as an empty one of its kind: Godot frees nested values recursively, so a
	## very deep value would crash the engine when dropped, and nothing in the rules ever looks that
	## deep (a save or a stored rival is a few levels deep; deeper input is refused by its shape).
	func value():
		# Open containers: [container, key (objects) or null, is_object].
		var stack := []
		while true:
			if bad:
				return null
			if i >= n:
				return fail()
			var c := s.unicode_at(i)
			var v = null
			if c == 0x7B:
				i += 1
				skip_ws()
				if i < n and s.unicode_at(i) == 0x7D:
					i += 1
					v = {}
				else:
					var k = _key()
					if bad:
						return null
					stack.append([{} if stack.size() < MAX_DEPTH else null, k, true])
					continue
			elif c == 0x5B:
				i += 1
				skip_ws()
				if i < n and s.unicode_at(i) == 0x5D:
					i += 1
					v = []
				else:
					stack.append([[] if stack.size() < MAX_DEPTH else null, null, false])
					continue
			elif c == 0x22:
				v = string()
			elif c == 0x2D or (c >= 0x30 and c <= 0x39):
				v = number()
			elif s.substr(i, 4) == "true":
				i += 4
				v = true
			elif s.substr(i, 5) == "false":
				i += 5
				v = false
			elif s.substr(i, 4) == "null":
				i += 4
				v = null
			else:
				return fail()
			if bad:
				return null
			# Put the value in its container; close every container that ends here.
			while true:
				if stack.is_empty():
					return v
				var top: Array = stack[stack.size() - 1]
				if top[2]:
					if top[0] != null:
						top[0][top[1]] = v
				else:
					if top[0] != null:
						top[0].append(v)
				skip_ws()
				if i >= n:
					return fail()
				var d := s.unicode_at(i)
				if d == 0x2C:
					i += 1
					skip_ws()
					if top[2]:
						top[1] = _key()
						if bad:
							return null
					break
				if (top[2] and d == 0x7D) or (not top[2] and d == 0x5D):
					i += 1
					stack.pop_back()
					if top[0] == null:
						v = {} if top[2] else []
					else:
						v = _js_key_order(top[0]) if top[2] else top[0]
					continue
				return fail()
		return null

	## An object's key and its colon, and the space after: the next value starts at i.
	func _key():
		skip_ws()
		if i >= n or s.unicode_at(i) != 0x22:
			return fail()
		var k = string()
		if bad:
			return null
		skip_ws()
		if i >= n or s.unicode_at(i) != 0x3A:
			return fail()
		i += 1
		skip_ws()
		return k

	## JavaScript objects list array-index keys ("0", "17", ...) first, ascending, then the rest in
	## insertion order.
	static func _js_key_order(d: Dictionary) -> Dictionary:
		var idx := []
		for k in d:
			if _is_index(k):
				idx.append(k)
		if idx.is_empty():
			return d
		idx.sort_custom(func(a, b): return a.to_int() < b.to_int())
		var out := {}
		for k in idx:
			out[k] = d[k]
		for k in d:
			if not out.has(k):
				out[k] = d[k]
		return out

	static func _is_index(k: String) -> bool:
		if k.is_empty() or k.length() > 10:
			return false
		if k == "0":
			return true
		if k.unicode_at(0) < 0x31 or k.unicode_at(0) > 0x39:
			return false
		for j in k.length():
			var c := k.unicode_at(j)
			if c < 0x30 or c > 0x39:
				return false
		return k.to_int() < 4294967295

	func string():
		i += 1
		var start := i
		# Fast path: no escapes.
		while i < n:
			var c := s.unicode_at(i)
			if c == 0x22:
				var out := s.substr(start, i - start)
				i += 1
				return out
			if c == 0x5C or c < 0x20:
				break
			i += 1
		i = start
		var parts := PackedStringArray()
		var pending_high := -1
		while i < n:
			var c := s.unicode_at(i)
			if c == 0x22:
				if pending_high >= 0:
					parts.append(lone_surrogate(pending_high))
				i += 1
				return "".join(parts)
			if c < 0x20:
				return fail()
			if c == 0x5C:
				i += 1
				if i >= n:
					return fail()
				var e := s.unicode_at(i)
				var ch := -1
				match e:
					0x22: ch = 0x22
					0x5C: ch = 0x5C
					0x2F: ch = 0x2F
					0x62: ch = 0x08
					0x66: ch = 0x0C
					0x6E: ch = 0x0A
					0x72: ch = 0x0D
					0x74: ch = 0x09
					0x75:
						var hex := s.substr(i + 1, 4)
						if hex.length() != 4:
							return fail()
						ch = 0
						for h in 4:
							var d := hex.unicode_at(h)
							var dv := -1
							if d >= 0x30 and d <= 0x39:
								dv = d - 0x30
							elif d >= 0x41 and d <= 0x46:
								dv = d - 0x41 + 10
							elif d >= 0x61 and d <= 0x66:
								dv = d - 0x61 + 10
							if dv < 0:
								return fail()
							ch = ch * 16 + dv
						i += 4
					_:
						return fail()
				i += 1
				if ch >= 0xDC00 and ch <= 0xDFFF and pending_high >= 0:
					parts.append(String.chr(0x10000 + ((pending_high - 0xD800) << 10) + (ch - 0xDC00)))
					pending_high = -1
					continue
				if pending_high >= 0:
					parts.append(lone_surrogate(pending_high))
					pending_high = -1
				if ch >= 0xD800 and ch <= 0xDBFF:
					pending_high = ch
				else:
					# A Godot String cannot hold U+0000: "\u0000" reads as U+0001, another control
					# character, which the rules treat alike (names drop both, ids refuse both).
					parts.append(lone_surrogate(ch) if ch >= 0xDC00 and ch <= 0xDFFF else String.chr(ch if ch != 0 else 1))
				continue
			if pending_high >= 0:
				parts.append(lone_surrogate(pending_high))
				pending_high = -1
			parts.append(String.chr(c))
			i += 1
		return fail()

	## A Godot String cannot hold a lone surrogate (it would become U+FFFD, a visible character that
	## the name rules keep). It reads as one of 2048 private-use characters (U+F0000 + its offset)
	## instead: still distinct from every other text, refused wherever an id is expected, and dropped
	## from display names as JavaScript drops the lone surrogate (both are in the dropped classes).
	static func lone_surrogate(c: int) -> String:
		return String.chr(0xF0000 + c - 0xD800)

	func number():
		var start := i
		if s.unicode_at(i) == 0x2D:
			i += 1
		if i >= n:
			return fail()
		var c := s.unicode_at(i)
		if c == 0x30:
			i += 1
		elif c >= 0x31 and c <= 0x39:
			while i < n and _digit(s.unicode_at(i)):
				i += 1
		else:
			return fail()
		var is_float := false
		if i < n and s.unicode_at(i) == 0x2E:
			i += 1
			if i >= n or not _digit(s.unicode_at(i)):
				return fail()
			while i < n and _digit(s.unicode_at(i)):
				i += 1
			is_float = true
		if i < n and (s.unicode_at(i) == 0x65 or s.unicode_at(i) == 0x45):
			i += 1
			if i < n and (s.unicode_at(i) == 0x2B or s.unicode_at(i) == 0x2D):
				i += 1
			if i >= n or not _digit(s.unicode_at(i)):
				return fail()
			while i < n and _digit(s.unicode_at(i)):
				i += 1
			is_float = true
		var text := s.substr(start, i - start)
		if not is_float and text.length() <= 15:
			return text.to_int()
		var f := text.to_float()
		if f == 0.0:
			f = _tiny(text)
		if is_finite(f) and f == floor(f) and absf(f) <= float(MAX_SAFE):
			return int(f)
		return f

	## Godot reads a number below the smallest normal double as 0, where JavaScript keeps the
	## subnormal value (5e-324 is not 0 there, and not a whole number). Rebuilt by arithmetic, which
	## keeps subnormals: the digits as a number, scaled in two steps.
	static func _tiny(text: String) -> float:
		var neg := text.begins_with("-")
		var body := text.substr(1) if neg else text
		var exp := 0
		var e_at := body.findn("e")
		if e_at >= 0:
			exp = body.substr(e_at + 1).to_int()
			body = body.substr(0, e_at)
		var dot := body.find(".")
		if dot >= 0:
			exp -= body.length() - dot - 1
			body = body.substr(0, dot) + body.substr(dot + 1)
		var k := 0
		while k < body.length() and body.unicode_at(k) == 0x30:
			k += 1
		body = body.substr(k)
		if body == "":
			return -0.0 if neg else 0.0
		if body.length() > 17:
			exp += body.length() - 17
			body = body.substr(0, 17)
		# log10 of the value: below JavaScript's halfway point to 5e-324 it is 0 there too.
		if float(exp) + log(body.to_float()) / log(10.0) < -323.6072:
			return -0.0 if neg else 0.0
		var v := body.to_float() * pow(10.0, exp + 300) * 1e-300
		return -v if neg else v

	func _digit(c: int) -> bool:
		return c >= 0x30 and c <= 0x39


# ---------------------------------------------------------------------------
# Hashing
# ---------------------------------------------------------------------------

## FNV-1a over a string's UTF-16 code units (as the TypeScript `text.charCodeAt(i)` loops), unsigned.
static func fnv1a_utf16(text: String) -> int:
	var h := 0x811c9dc5
	var len := text.length()
	for i in len:
		var c := text.unicode_at(i)
		if c > 0xFFFF:
			c -= 0x10000
			h = ((h ^ (0xD800 + (c >> 10))) * 0x01000193) & 0xFFFFFFFF
			h = ((h ^ (0xDC00 + (c & 0x3FF))) * 0x01000193) & 0xFFFFFFFF
		else:
			h = ((h ^ c) * 0x01000193) & 0xFFFFFFFF
	return h


## (n >>> 0).toString(16).padStart(8, '0')
static func hex8(n: int) -> String:
	return ("%08x" % (n & 0xFFFFFFFF))
