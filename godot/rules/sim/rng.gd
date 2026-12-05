## The seeded generator (port of src/sim/rng.ts). State: one unsigned 32-bit integer in a
## Dictionary {"state": int}, plain data like the TypeScript Rng. Integers are 64-bit here, so every
## step masks to 32 bits; the multipliers are below 2^31, so no product overflows.
extends RefCounted

const Err = preload("res://rules/core/err.gd")

const GOLDEN := 0x9e3779b9
const MIX := 0x045d9f3b
const M32 := 0xFFFFFFFF


static func mix(x: int) -> int:
	var z := x & M32
	z = ((z ^ (z >> 16)) * MIX) & M32
	z = ((z ^ (z >> 16)) * MIX) & M32
	return (z ^ (z >> 16)) & M32


## seed >>> 0 for any integer (JavaScript's ToUint32).
static func u32(n: int) -> int:
	return n & M32


static func create_rng(seed: int, stream: int = 0) -> Dictionary:
	return {"state": mix((u32(seed) ^ mix(u32(stream))) & M32)}


static func next_u32(rng: Dictionary) -> int:
	rng["state"] = (int(rng["state"]) + GOLDEN) & M32
	return mix(rng["state"])


## Integer in [0, n). Error when n is not a positive integer.
static func next_int(rng: Dictionary, n) -> int:
	if not (n is int) or n <= 0:
		Err.error("nextInt: n must be a positive integer")
		return 0
	return next_u32(rng) % n


## Pick an index by integer weights (at least one positive).
static func pick_weighted(rng: Dictionary, weights: Array) -> int:
	var total := 0
	for w in weights:
		total += w
	var roll := next_int(rng, total)
	for i in weights.size():
		roll -= weights[i]
		if roll < 0:
			return i
	return weights.size() - 1


## A shuffled copy (Fisher-Yates, from the end).
static func shuffled(rng: Dictionary, list: Array) -> Array:
	var out := list.duplicate()
	var i := out.size() - 1
	while i > 0:
		var j := next_int(rng, i + 1)
		var tmp = out[i]
		out[i] = out[j]
		out[j] = tmp
		i -= 1
	return out
