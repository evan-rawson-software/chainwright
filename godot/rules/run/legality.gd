## Whether a recorded deck is something a run could have had by its floor and row (port of
## src/run/legality.ts). See that file's comment for the two checks.
##
## The TypeScript search throws TooComplex past MAX_STEPS. Here the budget records that it ran out
## (Bud.over) at the same tick, and every search function returns false as soon as it does; the
## caller then treats the whole check as "complex", exactly as the catch does.
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Content = preload("res://rules/sim/content.gd")
const Deck = preload("res://rules/sim/deck.gd")
const Events = preload("res://rules/run/events.gd")

const BONUS_KEYS := ["block", "might", "thorns", "energy"]
const BONUS_WORD := {"block": "Block", "might": "Might", "thorns": "Thorns", "energy": "extra energy"}
const MAX_STEPS := 400000
const CACHE_CAP := 20000


class Bud:
	var steps := 0
	var over := false

	## Count a step; true when the budget has run out (the TypeScript throw).
	func tick() -> bool:
		if over:
			return true
		steps += 1
		if steps > MAX_STEPS:
			over = true
		return over


## A JavaScript int32 (the result of a bitwise operator).
static func _i32(x: int) -> int:
	x = x & 0xFFFFFFFF
	return x - 0x100000000 if x >= 0x80000000 else x


static func _bit(i: int) -> int:
	return _i32(1 << (i & 31))


static func _max0(values: Array) -> int:
	var m := 0
	for v in values:
		if v > m:
			m = v
	return m


static func _new_profile(id: String) -> Dictionary:
	return {"event": id, "bonus": [0, 0, 0, 0], "reloadCut": 0, "reloadRise": 0, "hits": [], "dups": 0, "cards": 0, "upgrades": 0, "gold": 0}


static func _clone_partial(x: Dictionary) -> Dictionary:
	var p: Dictionary = x["p"].duplicate()
	p["bonus"] = x["p"]["bonus"].duplicate()
	p["hits"] = x["p"]["hits"].duplicate()
	var groups := []
	for g in x["groups"]:
		groups.append(g.duplicate())
	return {"p": p, "groups": groups, "last": x["last"]}


static func _target(x: Dictionary, mode: String) -> Dictionary:
	if mode != "same" or x["last"] < 0:
		x["groups"].append({"amount": 0, "upgrade": false})
		x["last"] = x["groups"].size() - 1
	return x["groups"][x["last"]]


static func _walk(effects: Array, start: Array, content: Dictionary) -> Array:
	var cur := start
	for e in effects:
		if e["op"] == "chance":
			var nxt := []
			for x in cur:
				for o in e["outcomes"]:
					nxt.append_array(_walk(o["effects"], [_clone_partial(x)], content))
			cur = nxt
			continue
		if e["op"] == "fight":
			var nxt := []
			for x in cur:
				var y := _clone_partial(x)
				if e["standardRewards"]:
					y["p"]["cards"] += 1
					y["p"]["gold"] += content["rules"]["run"]["gold"]["elite" if e["kind"] == "elite" else "combat"]["max"]
				nxt.append(y)
			cur = nxt
			if e.has("onWin"):
				cur = _walk(e["onWin"], cur, content)
			continue
		for x in cur:
			var p: Dictionary = x["p"]
			match e["op"]:
				"startingBonus":
					for i in 4:
						p["bonus"][i] = p["bonus"][i] + e.get(BONUS_KEYS[i], 0)
				"changeReload":
					if e["amountMs"] < 0:
						p["reloadCut"] += -e["amountMs"]
					else:
						p["reloadRise"] += e["amountMs"]
				"changeDuration":
					_target(x, e["mode"])["amount"] += e["amountMs"]
				"upgradeCard":
					p["upgrades"] += e.get("count", 1)
					_target(x, e["mode"])["upgrade"] = true
				"duplicateCard":
					p["dups"] += 1
					p["cards"] += 1
					if e["mode"] != "same":
						_target(x, e["mode"])
				"removeCard", "transformCard":
					_target(x, e["mode"])
				"addCard":
					p["cards"] += 1
				"addRandomCard":
					p["cards"] += e.get("count", 1)
				"gainGold":
					p["gold"] += e["amount"]
	return cur


static func _profile_of(x: Dictionary) -> Dictionary:
	var out: Dictionary = x["p"].duplicate()
	var hits := []
	for g in x["groups"]:
		if g["amount"] != 0:
			hits.append(g)
	out["hits"] = hits
	return out


static func _event_infos(content: Dictionary):
	var cache: Dictionary = content["_cache"]
	if cache.has("legalityInfos"):
		return cache["legalityInfos"]
	var evs = Events.events_of(content)
	if Err.failed():
		return null
	var out := []
	for ev in evs:
		var characters = null
		var floors = null
		var gated := false
		for r in ev.get("requires", []):
			if r["kind"] == "character":
				if characters != null:
					var f := []
					for c in characters:
						if r["ids"].has(c):
							f.append(c)
					characters = f
				else:
					characters = r["ids"].duplicate()
			elif r["kind"] == "floor":
				if floors != null:
					var f := []
					for x in floors:
						if r["floors"].has(x):
							f.append(x)
					floors = f
				else:
					floors = r["floors"].duplicate()
			else:
				gated = true
		var profiles := []
		for c in ev["choices"]:
			for x in _walk(c["effects"], [{"p": _new_profile(ev["id"]), "groups": [], "last": -1}], content):
				profiles.append(_profile_of(x))
		var pre_fight := false
		for c in ev["choices"]:
			var i := -1
			for j in c["effects"].size():
				if c["effects"][j]["op"] == "fight":
					i = j
					break
			if i < 0:
				continue
			var before := _walk(c["effects"].slice(0, i), [{"p": _new_profile(ev["id"]), "groups": [], "last": -1}], content)
			var any := false
			for x in before:
				if _relevant(_profile_of(x)):
					any = true
					break
			if any:
				pre_fight = true
				break
		out.append({"id": ev["id"], "characters": characters, "floors": floors, "gated": gated, "profiles": profiles, "preFight": pre_fight})
	cache["legalityInfos"] = out
	return out


static func _eligible_on(e: Dictionary, c: String, f: int) -> bool:
	return (e["characters"] == null or e["characters"].has(c)) and (e["floors"] == null or e["floors"].has(f))


static func _relevant(p: Dictionary) -> bool:
	for v in p["bonus"]:
		if v != 0:
			return true
	return p["reloadCut"] > 0 or p["reloadRise"] > 0 or p["hits"].size() > 0 or p["dups"] > 0


# ---------------------------------------------------------------------------
# The budget of a depth
# ---------------------------------------------------------------------------

static func _in_range(x: int, rr: Dictionary) -> bool:
	return x >= rr["from"] and x <= rr["to"]


static func depth_budget(character_id: String, floor: int, row: int, content: Dictionary):
	var m: Dictionary = content["_cache"].get_or_add("legalityBudgets", {})
	var key := "%s|%d|%d" % [character_id, floor, row]
	if m.has(key):
		return m[key]
	var r: Dictionary = content["rules"]["run"]
	var infos = _event_infos(content)
	if Err.failed():
		return null
	var event_slots := []
	var gold: int = r["startingGold"]
	var rows := []
	for f in range(1, floor + 1):
		var last: int = r["rows"] + 1 if f < floor else row - 1
		var slots := 0
		var ev_cards := []
		var ev_ups := []
		var ev_gold := []
		for e in infos:
			if _eligible_on(e, character_id, f):
				for p in e["profiles"]:
					ev_cards.append(p["cards"])
					ev_ups.append(p["upgrades"] + p["dups"])
					ev_gold.append(p["gold"])
		var ev_c := _max0(ev_cards)
		var ev_u := _max0(ev_ups)
		var ev_g := _max0(ev_gold)
		for y in range(1, last + 1):
			if y == r["rows"] + 1:
				rows.append({"cards": 1, "ups": 0, "shop": false})
				gold += r["gold"]["boss"]["max"]
				continue
			if y == 1:
				rows.append({"cards": 1, "ups": 0, "shop": false})
				gold += r["gold"]["combat"]["max"]
				continue
			if y == r["rows"]:
				rows.append({"cards": 0, "ups": 1, "shop": false})
				continue
			var event := _in_range(y, r["eventRows"])
			if event:
				slots += 1
			var big_fight := _in_range(y, r["eliteRows"]) or _in_range(y, r["rivals"]["rows"])
			rows.append({
				"cards": maxi(1, ev_c if event else 0),
				"ups": maxi(1 if _in_range(y, r["restRows"]) else 0, ev_u if event else 0),
				"shop": _in_range(y, r["shopRows"]),
			})
			gold += maxi(r["gold"]["elite"]["max"] if big_fight else r["gold"]["combat"]["max"], ev_g if event else 0)
		if f == floor and _in_range(row, r["eventRows"]):
			for e in infos:
				if e["preFight"] and _eligible_on(e, character_id, f):
					slots += 1
					break
		event_slots.append(slots)
	var prices: Dictionary = r["shop"]["prices"]
	var cheapest: int = maxi(1, mini(prices["common"], mini(prices["uncommon"], prices["rare"])))
	var per_shop: int = r["shop"]["characterCards"] + r["shop"]["neutralCards"]
	var cap: int = r["rivals"]["deckSize"]["max"]
	var max_cards: int = mini(cap, content["rules"]["draft"]["openingPicks"] + _best(rows, "cards", per_shop, JS.fdiv(gold, cheapest)))
	var max_upgraded: int = mini(max_cards, _best(rows, "ups", 1, JS.fdiv(gold, maxi(1, r["shop"]["upgradePrice"]))))
	var out := {"eventSlots": event_slots, "maxCards": max_cards, "maxUpgraded": max_upgraded}
	m[key] = out
	return out


static func _best(rows: Array, gain: String, shop_gain: int, shop_budget: int) -> int:
	var base := 0
	for x in rows:
		base += x[gain]
	var losses := []
	for x in rows:
		if x["shop"]:
			losses.append(x[gain])
	losses = JS.sort_ints(losses)
	var top := base
	var lost := 0
	for i in losses.size():
		lost += losses[i]
		top = maxi(top, base - lost + mini(shop_gain * (i + 1), shop_budget))
	return top


# ---------------------------------------------------------------------------
# Check 1
# ---------------------------------------------------------------------------

static func _reaches(card: Dictionary, start: int, amounts: Array, min_ms: int) -> bool:
	var total := start
	for a in amounts:
		total += a
	if total == card["s"]:
		return true
	var cuts := 0
	for a in amounts:
		if a < 0:
			cuts -= a
	if cuts == 0 or card["s"] < total:
		return false
	var dmin: int = mini(card["d0"], card["d1"] if card["upgraded"] else card["d0"]) + start
	var absorbable := maxi(0, min_ms - (dmin - cuts))
	return card["s"] <= total + absorbable


static func _minimal(opts: Array) -> Array:
	var out := []
	for ai in opts.size():
		var a: Array = opts[ai]
		var dominated := false
		for bi in opts.size():
			if bi == ai:
				continue
			var b: Array = opts[bi]
			var all_le := true
			var some_lt := false
			for i in b.size():
				if b[i] > a[i]:
					all_le = false
					break
				if b[i] < a[i]:
					some_lt = true
			if all_le and some_lt:
				dominated = true
				break
		if not dominated:
			out.append(a)
	return out


static func _amounts_of(v: Array, types: Array) -> Array:
	var out := []
	for i in v.size():
		for k in v[i]:
			out.append(types[i]["amount"])
	return out


static func _upgrade_hits(v: Array, types: Array) -> int:
	var t := 0
	for i in v.size():
		if types[i]["upgrade"]:
			t += v[i]
	return t


static func _vectors_rec(i: int, v: Array, left: int, types: Array, vectors: Array, bud: Bud) -> void:
	if bud.tick():
		return
	var n := types.size()
	if i == n:
		vectors.append(v.duplicate())
		return
	var max_here: int = mini(1, left) if types[i]["upgrade"] else left
	for k in max_here + 1:
		v[i] = k
		_vectors_rec(i + 1, v, left - k, types, vectors, bud)
		if bud.over:
			return
	v[i] = 0


static func _duration_usages(t: Dictionary, types: Array, slots: int, min_ms: int, bud: Bud) -> Array:
	var n := types.size()
	var cards := JS.stable_sort(t["changed"], func(a, b):
		var d: int = absi(a["s"]) - absi(b["s"])
		return d if d != 0 else a["s"] - b["s"])
	var vectors := []
	var v0 := []
	v0.resize(n)
	v0.fill(0)
	_vectors_rec(0, v0, mini(slots, 24), types, vectors, bud)
	if bud.over:
		return []
	var states := []
	var s0 := []
	s0.resize(n + 1)
	s0.fill(0)
	states.append(s0)
	for ci in cards.size():
		var card: Dictionary = cards[ci]
		var out := []
		for v in vectors:
			var uh := _upgrade_hits(v, types)
			if uh > (1 if card["upgraded"] else 0):
				continue
			var amounts := _amounts_of(v, types)
			if _reaches(card, 0, amounts, min_ms):
				out.append(v + [0])
			for j in ci:
				var o: Dictionary = cards[j]
				if o["cardId"] != card["cardId"] or (o["upgraded"] and not card["upgraded"]):
					continue
				if uh > 0 and o["upgraded"]:
					continue
				if _reaches(card, o["s"], amounts, min_ms):
					out.append(v + [1])
		var opts := _minimal(out)
		if opts.size() == 0:
			return []
		var nxt := {}
		for st in states:
			for o in opts:
				if bud.tick():
					return []
				var u := []
				var sum := 0
				for i in st.size():
					u.append(st[i] + o[i])
					sum += st[i] + o[i]
				if sum > slots:
					continue
				nxt[",".join(PackedStringArray(u.map(func(x): return str(x))))] = u
		states = _minimal(nxt.values())
		if states.size() == 0:
			return []
	return states


static func _schedulable(c: String, slots: Array, need: Dictionary, infos: Array, bud: Bud) -> bool:
	var useful := []
	for id in need:
		for e in infos:
			if e["id"] == id:
				useful.append(e)
				break
	var others := []
	for e in infos:
		if need.has(e["id"]):
			continue
		var any := false
		for i in slots.size():
			if _eligible_on(e, c, i + 1):
				any = true
				break
		if any:
			others.append(e)
	var classes := {}
	for e in others:
		var floors := []
		var words := PackedStringArray()
		for i in slots.size():
			var el := _eligible_on(e, c, i + 1)
			floors.append(el)
			words.append("true" if el else "false")
		var key := ",".join(words) + "|" + ("true" if e["gated"] else "false")
		var cl: Dictionary = classes.get(key, {"floors": floors, "gated": e["gated"], "size": 0})
		cl["size"] += 1
		classes[key] = cl
	var cls: Array = classes.values()
	var ctx := {"c": c, "slots": slots, "useful": useful, "cls": cls, "memo": {}, "bud": bud}
	var needs := []
	for e in useful:
		needs.append(need[e["id"]])
	var cls_seen := []
	for k in cls:
		cls_seen.append(0)
	return _go(ctx, 1, 0, cls_seen, needs)


static func _join(a: Array) -> String:
	var p := PackedStringArray()
	for x in a:
		p.append(str(x))
	return ",".join(p)


static func _go(ctx: Dictionary, f: int, seen: int, cls_seen: Array, needs: Array) -> bool:
	var bud: Bud = ctx["bud"]
	if bud.tick():
		return false
	var all_zero := true
	for x in needs:
		if x != 0:
			all_zero = false
			break
	if all_zero:
		return true
	var slots: Array = ctx["slots"]
	if f > slots.size():
		return false
	var key := "%d|%d|%s|%s" % [f, seen, _join(cls_seen), _join(needs)]
	var memo: Dictionary = ctx["memo"]
	if memo.has(key):
		return false
	memo[key] = true
	var s: int = slots[f - 1]
	var useful: Array = ctx["useful"]
	var cls: Array = ctx["cls"]
	var c: String = ctx["c"]
	var elig := []
	var useful_unseen := []
	for i in useful.size():
		var el := _eligible_on(useful[i], c, f)
		elig.append(el)
		useful_unseen.append(el and (seen & _bit(i)) == 0)
	var cls_elig := []
	var cls_unseen := []
	for i in cls.size():
		var el: bool = cls[i]["floors"][f - 1]
		cls_elig.append(el)
		cls_unseen.append(cls[i]["size"] - cls_seen[i] if el else 0)
	var exhaust := 0
	for i in useful.size():
		if useful_unseen[i] and not useful[i]["gated"]:
			exhaust += 1
	for i in cls.size():
		if not cls[i]["gated"]:
			exhaust += cls_unseen[i]
	# Option B: see every eligible event, then repeat freely.
	if s >= exhaust:
		var n2 := needs.duplicate()
		var seen2 := seen
		for i in useful.size():
			if useful_unseen[i] and not useful[i]["gated"]:
				seen2 = _i32(seen2 | _bit(i))
				if n2[i] > 0:
					n2[i] -= 1
		var cs2 := []
		for i in cls.size():
			cs2.append(cls[i]["size"] if (cls_elig[i] and not cls[i]["gated"]) else cls_seen[i])
		var free := s - exhaust
		var idx := []
		for i in useful.size():
			if elig[i] and n2[i] > 0:
				idx.append(i)
		if _spread(ctx, f, seen2, cs2, idx, 0, free, n2):
			return true
		if bud.over:
			return false
	# Option A: s distinct unseen events (some useful, the rest fillers by class).
	var cand := []
	for i in useful.size():
		if useful_unseen[i]:
			cand.append(i)
	var unseen_total := 0
	for x in cls_unseen:
		unseen_total += x
	var limit := _bit(cand.size())
	var mask := 0
	while mask < limit:
		var picked := []
		for j in cand.size():
			if mask & _bit(j):
				picked.append(cand[j])
		mask += 1
		if picked.size() > s:
			continue
		var fill := s - picked.size()
		if fill > unseen_total:
			continue
		var n2 := needs.duplicate()
		var seen2 := seen
		for i in picked:
			seen2 = _i32(seen2 | _bit(i))
			if n2[i] > 0:
				n2[i] -= 1
		if _dist(ctx, f, seen2, n2, cls_unseen, 0, fill, cls_seen):
			return true
		if bud.over:
			return false
	return false


static func _spread(ctx: Dictionary, f: int, seen2: int, cs2: Array, idx: Array, j: int, left: int, n3: Array) -> bool:
	var bud: Bud = ctx["bud"]
	if bud.tick():
		return false
	if j == idx.size() or left == 0:
		return _go(ctx, f + 1, seen2, cs2, n3)
	var i: int = idx[j]
	var k: int = mini(left, n3[i])
	while k >= 0:
		var n4 := n3.duplicate()
		n4[i] = n4[i] - k
		if _spread(ctx, f, seen2, cs2, idx, j + 1, left - k, n4):
			return true
		if bud.over:
			return false
		k -= 1
	return false


static func _dist(ctx: Dictionary, f: int, seen2: int, n2: Array, cls_unseen: Array, j: int, left: int, cs: Array) -> bool:
	var bud: Bud = ctx["bud"]
	if bud.tick():
		return false
	var cls: Array = ctx["cls"]
	if j == cls.size():
		return left == 0 and _go(ctx, f + 1, seen2, cs, n2)
	var k: int = mini(left, cls_unseen[j])
	while k >= 0:
		var cs2 := cs.duplicate()
		cs2[j] = cs2[j] + k
		if _dist(ctx, f, seen2, n2, cls_unseen, j + 1, left - k, cs2):
			return true
		if bud.over:
			return false
		k -= 1
	return false


static func _type_index(types: Array, h: Dictionary) -> int:
	for i in types.size():
		if types[i]["amount"] == h["amount"] and types[i]["upgrade"] == h["upgrade"]:
			return i
	return -1


## Whether the target can be explained (check 1). Check bud.over afterwards ("complex").
static func _explainable(t: Dictionary, slots: Array, content: Dictionary, bud: Bud) -> bool:
	var rules: Dictionary = content["rules"]
	var infos: Array = _event_infos(content)
	var total := 0
	for s in slots:
		total += s
	var usable := []
	for e in infos:
		for i in slots.size():
			if slots[i] > 0 and _eligible_on(e, t["characterId"], i + 1):
				usable.append(e)
				break
	var profiles := []
	for e in usable:
		for p in e["profiles"]:
			if _relevant(p):
				profiles.append(p)
	if t["changed"].size() > total:
		return false
	var types := []
	for p in profiles:
		for h in p["hits"]:
			if _type_index(types, h) < 0:
				types.append(h.duplicate())
	var usages: Array
	if t["changed"].size() > 0:
		usages = _duration_usages(t, types, total, rules["minDurationMs"], bud)
		if bud.over:
			return false
	else:
		var z := []
		z.resize(types.size() + 1)
		z.fill(0)
		usages = [z]
	if usages.size() == 0:
		return false
	var base: int = rules["reloadMs"]
	var any_rise := false
	for p in profiles:
		if p["reloadRise"] > 0:
			any_rise = true
	var need_cut: int = base - maxi(t["reloadMs"], rules["minReloadMs"])
	var max_hit_need := []
	for i in types.size():
		var m := 0
		for u in usages:
			m = maxi(m, u[i])
		max_hit_need.append(m)
	var max_dup_need := 0
	for u in usages:
		max_dup_need = maxi(max_dup_need, u[types.size()])
	var upper := []
	for p in profiles:
		var lim := total
		var useful := 0
		var any_bonus := false
		for j in 4:
			var g: int = p["bonus"][j]
			if g > 0:
				lim = mini(lim, JS.fdiv(t["bonus"][j], g))
				any_bonus = true
		if any_bonus:
			useful = lim
		if p["reloadCut"] > 0:
			useful = maxi(useful, total if any_rise else JS.fdiv(maxi(0, need_cut) + p["reloadCut"] - 1, p["reloadCut"]))
		if p["reloadRise"] > 0:
			useful = total
		for h in p["hits"]:
			useful = maxi(useful, max_hit_need[_type_index(types, h)])
		if p["dups"] > 0:
			useful = maxi(useful, max_dup_need)
		upper.append(mini(lim, useful))
	var counts := []
	counts.resize(profiles.size())
	counts.fill(0)
	var ctx := {"t": t, "slots": slots, "rules": rules, "infos": infos, "profiles": profiles, "types": types, "usages": usages, "counts": counts, "upper": upper, "tried": {}, "bud": bud}
	return _rec_profiles(ctx, 0, total)


static func _rec_profiles(ctx: Dictionary, i: int, left: int) -> bool:
	var bud: Bud = ctx["bud"]
	if bud.tick():
		return false
	var profiles: Array = ctx["profiles"]
	var counts: Array = ctx["counts"]
	if i == profiles.size():
		return _check(ctx)
	var top: int = mini(left, ctx["upper"][i])
	for k in top + 1:
		counts[i] = k
		if _rec_profiles(ctx, i + 1, left - k):
			return true
		if bud.over:
			return false
	counts[i] = 0
	return false


static func _reload_ok(t: Dictionary, rules: Dictionary, cut: int, rise: int) -> bool:
	var base: int = rules["reloadMs"]
	if rise == 0:
		return t["reloadMs"] == maxi(rules["minReloadMs"], base - cut)
	return t["reloadMs"] >= maxi(rules["minReloadMs"], base - cut + rise) and t["reloadMs"] <= maxi(rules["minReloadMs"], base - cut) + rise


static func _check(ctx: Dictionary) -> bool:
	var t: Dictionary = ctx["t"]
	var profiles: Array = ctx["profiles"]
	var counts: Array = ctx["counts"]
	var types: Array = ctx["types"]
	var bonus := [0, 0, 0, 0]
	var cut := 0
	var rise := 0
	var hits := []
	hits.resize(types.size())
	hits.fill(0)
	var dups := 0
	var need := {}
	for i in profiles.size():
		var k: int = counts[i]
		if k == 0:
			continue
		var p: Dictionary = profiles[i]
		for j in 4:
			bonus[j] += p["bonus"][j] * k
		cut += p["reloadCut"] * k
		rise += p["reloadRise"] * k
		for h in p["hits"]:
			hits[_type_index(types, h)] += k
		dups += p["dups"] * k
		need[p["event"]] = need.get(p["event"], 0) + k
	for j in 4:
		if bonus[j] != t["bonus"][j]:
			return false
	if not _reload_ok(t, ctx["rules"], cut, rise):
		return false
	var any_usage := false
	for u in ctx["usages"]:
		var ok := true
		for i in u.size():
			if i < types.size():
				if hits[i] < u[i]:
					ok = false
					break
			elif dups < u[i]:
				ok = false
				break
		if ok:
			any_usage = true
			break
	if not any_usage:
		return false
	# [...need.entries()].sort().join(';'): each entry prints as "id,count".
	var entries := []
	for id in need:
		entries.append("%s,%d" % [id, need[id]])
	var key := ";".join(PackedStringArray(JS.sort_strings(entries)))
	var tried: Dictionary = ctx["tried"]
	if tried.has(key):
		return false
	tried[key] = true
	return need.size() == 0 or _schedulable(t["characterId"], ctx["slots"], need, ctx["infos"], ctx["bud"])


# ---------------------------------------------------------------------------
# The check, with reasons in plain words
# ---------------------------------------------------------------------------

static func _seconds_text(ms: int) -> String:
	var sign := "-" if ms < 0 else "+"
	var a := absi(ms)
	return "%s%d.%d" % [sign, JS.fdiv(a, 1000), JS.fdiv(a % 1000, 100)] + "s"


static func _char_name(c: String, content: Dictionary) -> String:
	var ch = content["character_by_id"].get(c)
	return ch["name"] if ch != null else c


static func _bonus_vec(b: Dictionary) -> Array:
	var out := []
	for k in BONUS_KEYS:
		var v = b.get(k)
		out.append(0 if v == null else v)
	return out


## Why a structurally valid snapshot could not have come from a run by its floor and row, or null.
static func depth_problem(s: Dictionary, content: Dictionary):
	var cache: Dictionary = content["_cache"].get_or_add("legalityResults", {})
	var changed := []
	for e in s["deck"]:
		if Deck.instance_duration_delta_ms(e) == 0:
			continue
		var card = Content.get_card(Deck.instance_card_id(e), content)
		if Err.failed():
			return null
		var up = card.get("upgrade")
		var d1 = up.get("durationMs") if up != null else null
		changed.append({"cardId": card["id"], "upgraded": Deck.is_upgraded(e), "s": Deck.instance_duration_delta_ms(e), "d0": card["durationMs"], "d1": d1 if d1 != null else card["durationMs"]})
	var ups := 0
	for e in s["deck"]:
		if Deck.is_upgraded(e):
			ups += 1
	var bonus_words := PackedStringArray()
	for v in _bonus_vec(s["bonus"]):
		bonus_words.append(str(v))
	var changed_words := []
	for c in changed:
		changed_words.append(c["cardId"] + ("+" if c["upgraded"] else "") + str(c["s"]))
	var key := "|".join(PackedStringArray([s["characterId"], str(s["floor"]), str(s["row"]), str(s["deck"].size()), str(ups), str(s["reloadMs"]), "/".join(bonus_words), ",".join(PackedStringArray(JS.sort_strings(changed_words)))]))
	if cache.has(key):
		return cache[key]
	var out = _compute_problem(s, changed, content)
	if Err.failed():
		return null
	if cache.size() >= CACHE_CAP:
		cache.clear()
	cache[key] = out
	return out


## explainable with a fresh budget: true, false or "complex".
static func _run(t: Dictionary, slots: Array, content: Dictionary):
	var bud := Bud.new()
	var r := _explainable(t, slots, content, bud)
	if bud.over:
		return "complex"
	return r


static func _compute_problem(s: Dictionary, changed: Array, content: Dictionary):
	var where := "by floor %d, row %d" % [s["floor"], s["row"]]
	var who := _char_name(s["characterId"], content)
	var b = depth_budget(s["characterId"], s["floor"], s["row"], content)
	if Err.failed():
		return null
	if s["deck"].size() > b["maxCards"]:
		return "it has %d cards, but a run can have at most %d %s" % [s["deck"].size(), b["maxCards"], where]
	var ups := 0
	for e in s["deck"]:
		if Deck.is_upgraded(e):
			ups += 1
	if ups > b["maxUpgraded"]:
		return "%d of its cards are upgraded, but a run can have at most %d upgraded cards %s" % [ups, b["maxUpgraded"], where]
	var bonus := _bonus_vec(s["bonus"])
	var base := {"characterId": s["characterId"], "floor": s["floor"], "row": s["row"], "bonus": [0, 0, 0, 0], "reloadMs": content["rules"]["reloadMs"], "changed": []}
	var infos: Array = _event_infos(content)
	var slots: Array = b["eventSlots"]
	for i in 4:
		if bonus[i] == 0:
			continue
		var k: String = BONUS_KEYS[i]
		var grants := false
		for e in infos:
			var reach := false
			for f in slots.size():
				if slots[f] > 0 and _eligible_on(e, s["characterId"], f + 1):
					reach = true
					break
			if not reach:
				continue
			for p in e["profiles"]:
				if p["bonus"][i] > 0:
					grants = true
					break
			if grants:
				break
		if not grants:
			return "it starts with %s %d, but no event %s can meet %s grants %s" % [BONUS_WORD[k], bonus[i], who, where, BONUS_WORD[k]]
		var one := [0, 0, 0, 0]
		one[i] = bonus[i]
		var r = _run(JS.merged(base, {"bonus": one}), slots, content)
		if not (r is bool and r == true):
			return "it starts with %s %d, more than %s's events could grant %s" % [BONUS_WORD[k], bonus[i], who, where]
	if s["reloadMs"] != content["rules"]["reloadMs"]:
		var r = _run(JS.merged(base, {"reloadMs": s["reloadMs"]}), slots, content)
		if not (r is bool and r == true):
			return "its reload of %s is not one %s's events could give %s" % [_seconds_text(s["reloadMs"]).substr(1), who, where]
	for c in changed:
		var r = _run(JS.merged(base, {"changed": [c]}), slots, content)
		if not (r is bool and r == true):
			var card = Content.get_card(c["cardId"], content)
			return "%s%s has a duration change of %s, which %s's events could not make %s" % [card["name"], "+" if c["upgraded"] else "", _seconds_text(c["s"]), who, where]
	if changed.size() > 1:
		var r = _run(JS.merged(base, {"changed": changed}), slots, content)
		if not (r is bool and r == true):
			return "%d of its cards have changed durations, more than %s's events could change %s" % [changed.size(), who, where]
	var all = _run(JS.merged(base, {"bonus": bonus, "reloadMs": s["reloadMs"], "changed": changed}), slots, content)
	if all is String:
		return "it is too unusual to check, so it is refused"
	if not all:
		return "its starting bonus, reload and duration changes together need more events than %s could meet %s" % [who, where]
	return null


# ---------------------------------------------------------------------------
# Limits for screens, reports and tests
# ---------------------------------------------------------------------------

static func depth_limits(character_id: String, floor: int, row: int, content: Dictionary):
	var b = depth_budget(character_id, floor, row, content)
	if Err.failed():
		return null
	var rules: Dictionary = content["rules"]
	var base := {"characterId": character_id, "floor": floor, "row": row, "bonus": [0, 0, 0, 0], "reloadMs": rules["reloadMs"], "changed": []}
	var slots: Array = b["eventSlots"]
	var ok := func(t: Dictionary) -> bool:
		var bud := Bud.new()
		var r := _explainable(t, slots, content, bud)
		return r and not bud.over
	var max_bonus := {"block": 0, "might": 0, "thorns": 0, "energy": 0}
	var visits := 0
	for x in slots:
		visits += x
	var infos: Array = _event_infos(content)
	for i in 4:
		var k: String = BONUS_KEYS[i]
		var gs := []
		for e in infos:
			for p in e["profiles"]:
				gs.append(p["bonus"][i])
		var top: int = mini(rules["statCap"], visits * _max0(gs))
		for v in range(1, top + 1):
			var one := [0, 0, 0, 0]
			one[i] = v
			if ok.call(JS.merged(base, {"bonus": one})):
				max_bonus[k] = v
	var min_reload_ms: int = rules["reloadMs"]
	var r: int = rules["reloadMs"] - rules["durationStepMs"]
	while r >= rules["minReloadMs"]:
		if ok.call(JS.merged(base, {"reloadMs": r})):
			min_reload_ms = r
		r -= rules["durationStepMs"]
	var card := {"cardId": "probe", "upgraded": false, "s": 0, "d0": 3000, "d1": 3000}
	var lo := 0
	var hi := 0
	var d: int = -rules["durationStepMs"]
	while d > 100 - 3000:
		if ok.call(JS.merged(base, {"changed": [JS.merged(card, {"s": d})]})):
			lo = d
		d -= rules["durationStepMs"]
	d = rules["durationStepMs"]
	while d <= 30000:
		if ok.call(JS.merged(base, {"changed": [JS.merged(card, {"s": d})]})):
			hi = d
		d += rules["durationStepMs"]
	return {"eventVisits": visits, "maxCards": b["maxCards"], "maxUpgraded": b["maxUpgraded"], "maxBonus": max_bonus, "minReloadMs": min_reload_ms, "durationDeltaMs": {"min": lo, "max": hi}}


static func max_reload_rise(content: Dictionary) -> int:
	var infos = _event_infos(content)
	var rs := []
	for e in infos:
		for p in e["profiles"]:
			rs.append(p["reloadRise"])
	return _max0(rs)
