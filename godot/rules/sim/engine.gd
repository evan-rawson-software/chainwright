## The combat engine (port of src/sim/engine.ts): event-driven, integer-only, DESIGN.md section 2.
## Every event, play record and trace entry is a Dictionary with the same keys in the same order as
## the TypeScript objects, so their JSON is byte-identical.
extends RefCounted

const JS = preload("res://rules/core/js.gd")

## "Never" as an integer time (Number.MAX_SAFE_INTEGER).
const NEVER := 9007199254740991


class BSide:
	var id: String
	var deck: Array
	var reload_ms: int
	var max_health: int
	var health: int
	var block: int
	var energy: int
	var energy_at: int
	var might: int
	var thorns: int
	var poison: int
	var primed: bool
	var chain: int
	var pass_n: int
	var slot: int
	var next_card_ms: int
	var reload_at_ms: int
	## {type, fizzled, resolved} or null
	var prev = null
	var plays: Array = []
	var reloads: Array = []


class BPlay:
	var side: BSide
	var enemy: BSide
	var card: Dictionary
	## {instance} for a card that is not a plain id, else {}.
	var tag: Dictionary
	var fizzled: bool
	## {card, conditionMet, energySpent} or null
	var resolved
	var ops: Array
	var link_result: String
	var slot: int
	var play_index: int
	var primed_at_start: bool


## value + gain, stopping at cap (DESIGN.md 2.8).
static func capped(value: int, gain: int, cap: int) -> int:
	return value if value >= cap else mini(value + gain, cap)


static func _make_side(id: String, s: Dictionary, rules: Dictionary) -> BSide:
	var cap: int = rules["statCap"]
	var bonus: Dictionary = s["bonus"] if s.get("bonus") != null else {}
	var x := BSide.new()
	x.id = id
	x.deck = s["cards"]
	x.reload_ms = s["reloadMs"]
	x.max_health = s["maxHealth"]
	x.health = s["health"]
	x.block = capped(0, bonus.get("block", 0), cap)
	x.energy = capped(rules["startingEnergy"], int(bonus.get("energy", 0)) * int(rules["energyUnitsPerEnergy"]), cap * int(rules["energyUnitsPerEnergy"]))
	x.energy_at = 0
	x.might = capped(0, bonus.get("might", 0), cap)
	x.thorns = capped(0, bonus.get("thorns", 0), cap)
	x.poison = 0
	x.primed = false
	x.chain = 0
	x.pass_n = 1
	x.slot = 0
	x.next_card_ms = 0 if s["cards"].size() > 0 else NEVER
	x.reload_at_ms = NEVER
	return x


static func _snap(s: BSide) -> Dictionary:
	return {
		"health": s.health,
		"block": s.block,
		"energy": s.energy,
		"might": s.might,
		"thorns": s.thorns,
		"poison": s.poison,
		"primed": s.primed,
		"chain": s.chain,
	}


static func _tag_of(card: Dictionary) -> Dictionary:
	return {} if card["entry"] is String else {"instance": card["entry"]}


static func _is_echo(card: Dictionary) -> bool:
	for o in card["effect"]:
		if o["op"] == "repeatPrevious":
			return true
	return false


## The ops a resolved card applies: base, conditional instead, or base + conditional.
static func ops_for(card: Dictionary, condition_met) -> Array:
	var c = card.get("conditional")
	if c == null or not (condition_met == true):
		return card["effect"]
	if c["mode"] == "instead":
		return c["effect"]
	return card["effect"] + c["effect"]


static func _eval_value(v, self_side: BSide, enemy: BSide, energy_spent: int, slot: int) -> int:
	if v is int:
		return v
	return BRun._source_part(v, BRun._ref_base(v["ref"], self_side, enemy, energy_spent, slot)) + int(v.get("add", 0))


static func _eval_condition(cond: Dictionary, s: BSide, enemy: BSide, slot: int, unit: int) -> bool:
	match cond["kind"]:
		"link":
			return s.prev != null and not s.prev["fizzled"] and s.prev["type"] == cond["after"]
		"opener":
			return slot == 0
		"closer":
			return slot == s.deck.size() - 1
		"hasBlock":
			return s.block > 0
		"enemyPoisoned":
			return enemy.poison > 0
		"energyAtLeast":
			return s.energy >= int(cond["amount"]) * unit
		"bloodied":
			return s.health * 2 <= s.max_health
	return false


## The engine state of one run (the TypeScript closure variables).
class BRun:
	var t: int = 0
	var events: Array = []
	var trace = null
	var cap: int
	var energy_cap: int
	var unit: int

	static func _source_part(v: Dictionary, read: int) -> int:
		return JS.fdiv(read * int(v.get("mul", 1)), int(v.get("div", 1)))


	static func _ref_base(ref: String, self_side: BSide, enemy: BSide, energy_spent: int, slot: int) -> int:
		match ref:
			"thorns":
				return self_side.thorns
			"reloads":
				return self_side.pass_n - 1
			"cardsBefore":
				return slot
			"nextCost":
				if slot + 1 < self_side.deck.size():
					var c = self_side.deck[slot + 1]["cost"]
					return c if c is int else 0
				return 0
			"chain":
				return self_side.chain
			"block":
				return self_side.block
			"enemyPoison":
				return enemy.poison
			"energySpent":
				return energy_spent
			"missingHealth":
				return mini(self_side.max_health, maxi(0, self_side.max_health - self_side.health))
		return 0

	func emit(side: BSide, e: Dictionary) -> int:
		var ev := {"t": t, "side": side.id}
		for k in e:
			ev[k] = e[k]
		ev["after"] = {
			"health": side.health,
			"block": side.block,
			"energy": side.energy,
			"might": side.might,
			"thorns": side.thorns,
			"poison": side.poison,
			"primed": side.primed,
			"chain": side.chain,
		}
		events.append(ev)
		return events.size() - 1

	func trace_op(p: BPlay, op: Dictionary, value: int, scale: int = 1):
		if trace == null:
			return null
		var amount = op.get("amount", 0)
		var source = null
		if not (amount is int):
			var spent: int = p.resolved["energySpent"] if p.resolved != null else 0
			var read := _ref_base(amount["ref"], p.side, p.enemy, spent, p.slot)
			source = {"ref": amount["ref"], "read": read, "adds": _source_part(amount, read) * scale}
		var entry := {"side": p.side.id, "t": t, "playIndex": p.play_index, "op": op["op"], "value": value * scale, "source": source, "events": []}
		trace.append(entry)
		return entry

	func attach(tr, event_index: int) -> void:
		if tr != null:
			tr["events"].append(event_index)

	func set_chain(s: BSide, target: int, reason: String) -> void:
		var value := mini(target, cap)
		if s.chain == value:
			return
		s.chain = value
		emit(s, {"kind": "chain", "chain": value, "reason": reason})


static func _apply_damage(target: BSide, amount: int) -> Array:
	var blocked := mini(target.block, amount)
	target.block -= blocked
	var health_damage := amount - blocked
	target.health -= health_damage
	return [blocked, health_damage]


## BRun the engine. a_setup / b_setup: {cards, reloadMs, health, maxHealth, bonus?}.
## opts: {stopMs, safetyStop, trace?, deaths?}.
static func run_engine(a_setup: Dictionary, b_setup: Dictionary, content: Dictionary, opts: Dictionary) -> Dictionary:
	var rules: Dictionary = content["rules"]
	var unit: int = rules["energyUnitsPerEnergy"]
	var cap: int = rules["statCap"]
	var energy_cap: int = cap * unit
	var regen: int = rules["energyRegenPerMs"]
	var pulse_ms: int = rules["pulseMs"]
	var block_decay: int = rules["blockDecay"]
	var poison_decay: int = rules["poisonDecay"]
	var overtime_start: int = rules["overtimeStartMs"]
	var stop_ms: int = opts["stopMs"]
	var a := _make_side("a", a_setup, rules)
	var b := _make_side("b", b_setup, rules)
	var sides := [a, b]
	var R := BRun.new()
	R.cap = cap
	R.energy_cap = energy_cap
	R.unit = unit
	if opts.get("trace", false):
		R.trace = []
	var initial := {"a": _snap(a), "b": _snap(b)}

	var next_pulse: int = pulse_ms
	var winner = null
	var end_reason := "stopped"
	var end_ms := stop_ms
	var deaths: bool = opts.get("deaths", true) != false

	while true:
		var t: int = mini(mini(mini(next_pulse, a.next_card_ms), mini(a.reload_at_ms, b.next_card_ms)), b.reload_at_ms)
		if t > stop_ms:
			t = stop_ms
			R.t = t
			break
		R.t = t
		for s: BSide in sides:
			s.energy = capped(s.energy, (t - s.energy_at) * regen, energy_cap)
			s.energy_at = t

		# 1. Pulse.
		if t == next_pulse:
			next_pulse += pulse_ms
			for s: BSide in sides:
				if s.block > 0 and block_decay > 0:
					var amount := mini(s.block, block_decay)
					s.block -= amount
					R.emit(s, {"kind": "blockDecay", "amount": amount})
				if s.poison > 0:
					var poison_before := s.poison
					s.health -= poison_before
					s.poison = maxi(0, poison_before - poison_decay)
					R.emit(s, {"kind": "poisonTick", "damage": poison_before, "poisonBefore": poison_before})
				if t >= overtime_start:
					var damage := JS.fdiv(t - overtime_start, pulse_ms) + 1
					s.health -= damage
					R.emit(s, {"kind": "overtime", "damage": damage})

		# Reloads beginning now.
		for s: BSide in sides:
			if s.reload_at_ms == t:
				var end_r := t + s.reload_ms
				s.reloads.append({"pass": s.pass_n, "startMs": t, "endMs": end_r})
				R.emit(s, {"kind": "reload", "pass": s.pass_n, "endMs": end_r})
				R.set_chain(s, 0, "reload")
				s.prev = null
				s.reload_at_ms = NEVER
				s.pass_n += 1

		# 2. Cards starting now.
		var plays: Array = []
		for s: BSide in sides:
			if s.next_card_ms != t:
				continue
			var enemy: BSide = b if s == a else a
			var slot := s.slot
			var card: Dictionary = s.deck[slot]
			var energy_before := s.energy
			var spent_units: int
			var fizzled: bool
			var cost = card["cost"]
			if cost is String:
				fizzled = s.energy < unit
				@warning_ignore("integer_division")
				var points := s.energy / unit
				if fizzled:
					spent_units = 0
				else:
					spent_units = (points if card.get("spendLimit") == null else mini(points, card["spendLimit"])) * unit
			else:
				spent_units = int(cost) * unit
				fizzled = s.energy < spent_units
				if fizzled:
					spent_units = 0
			var resolved = null
			var condition_met = null
			var echo = null
			var link_result := ""
			if not fizzled:
				s.energy -= spent_units
				if _is_echo(card):
					var prev = s.prev
					resolved = prev["resolved"] if prev != null and not prev["fizzled"] else null
					if resolved != null:
						echo = {"cardId": resolved["card"]["id"], "conditionMet": resolved["conditionMet"]}
						if not (resolved["card"]["entry"] is String):
							echo["instance"] = resolved["card"]["entry"]
				else:
					if card.get("conditional") != null:
						condition_met = _eval_condition(card["conditional"]["condition"], s, enemy, slot, unit)
						if card["conditional"]["condition"]["kind"] == "link":
							link_result = "met" if condition_met else "failed"
					@warning_ignore("integer_division")
					resolved = {"card": card, "conditionMet": condition_met, "energySpent": spent_units / unit}
			var end_ms_play: int = t + int(card["durationMs"])
			var tag := _tag_of(card)
			var play := {
				"index": s.plays.size(),
				"cardId": card["id"],
				"pass": s.pass_n,
				"slot": slot,
				"startMs": t,
				"endMs": end_ms_play,
				"fizzled": fizzled,
				"conditionMet": condition_met,
				"energyBefore": energy_before,
				"energySpent": spent_units,
				"echo": echo,
			}
			if tag.has("instance"):
				play["instance"] = tag["instance"]
			s.plays.append(play)
			var pe := {
				"kind": "play",
				"playIndex": play["index"],
				"cardId": card["id"],
				"pass": s.pass_n,
				"slot": slot,
				"fizzled": fizzled,
				"conditionMet": condition_met,
				"energySpent": spent_units,
				"echo": echo,
			}
			if tag.has("instance"):
				pe["instance"] = tag["instance"]
			R.emit(s, pe)
			var p := BPlay.new()
			p.side = s
			p.enemy = enemy
			p.card = card
			p.tag = tag
			p.fizzled = fizzled
			p.resolved = resolved
			p.ops = ops_for(resolved["card"], resolved["conditionMet"]) if resolved != null else []
			p.link_result = link_result
			p.slot = slot
			p.play_index = play["index"]
			p.primed_at_start = s.primed
			plays.append(p)
			s.prev = {"type": card["type"], "fizzled": fizzled, "resolved": resolved}
			if slot == s.deck.size() - 1:
				s.slot = 0
				s.reload_at_ms = end_ms_play
				s.next_card_ms = end_ms_play + s.reload_ms
			else:
				s.slot = slot + 1
				s.next_card_ms = end_ms_play

		if plays.is_empty():
			# Nothing else can happen at this millisecond but deaths.
			pass
		else:
			_self_effects(R, plays)
			_enemy_effects(R, plays)
			_damage(R, plays)

		# 3. Deaths, once, at the end of the millisecond.
		var a_down := deaths and a.health <= 0
		var b_down := deaths and b.health <= 0
		if a_down or b_down:
			if a_down:
				R.emit(a, {"kind": "defeated"})
			if b_down:
				R.emit(b, {"kind": "defeated"})
			if a_down and b_down:
				winner = "a" if a.health > b.health else ("b" if b.health > a.health else "draw")
			else:
				winner = "b" if a_down else "a"
			end_reason = "knockout"
			end_ms = t
			break
		if t == stop_ms:
			break

	if winner == null:
		var t: int = R.t
		for s: BSide in sides:
			s.energy = capped(s.energy, (t - s.energy_at) * regen, energy_cap)
			s.energy_at = t
		end_ms = stop_ms
		if opts.get("safetyStop", false):
			end_reason = "safetyStop"
			winner = "a" if a.health > b.health else ("b" if b.health > a.health else "draw")

	var out := {
		"winner": winner,
		"endReason": end_reason,
		"endMs": end_ms,
		"initial": initial,
		"events": R.events,
		"plays": {"a": a.plays, "b": b.plays},
		"reloads": {"a": a.reloads, "b": b.reloads},
	}
	if R.trace != null:
		out["trace"] = R.trace
	return out


static func _ref_of(p: BPlay) -> Dictionary:
	var ref := {"cardId": p.card["id"]}
	if p.tag.has("instance"):
		ref["instance"] = p.tag["instance"]
	return ref


## kind, amount, then the card ref (cardId, instance?).
static func _gain_event(kind: String, amount: int, p: BPlay) -> Dictionary:
	var e := {"kind": kind, "amount": amount, "cardId": p.card["id"]}
	if p.tag.has("instance"):
		e["instance"] = p.tag["instance"]
	return e


# 2.2 Self-targeted effects, both sides.
static func _self_effects(R: BRun, plays: Array) -> void:
	var cap := R.cap
	var energy_cap := R.energy_cap
	var unit := R.unit
	for p: BPlay in plays:
		var s := p.side
		if p.fizzled:
			R.set_chain(s, 0, "fizzle")
			continue
		if p.link_result == "met":
			R.set_chain(s, s.chain + 1, "link")
		elif p.link_result == "failed":
			R.set_chain(s, 0, "linkFailed")
		var spent: int = p.resolved["energySpent"] if p.resolved != null else 0
		for op: Dictionary in p.ops:
			match op["op"]:
				"block":
					var before := s.block
					var value := _eval_value(op["amount"], s, p.enemy, spent, p.slot)
					var tr = R.trace_op(p, op, value)
					s.block = capped(before, value, cap)
					R.attach(tr, R.emit(s, _gain_event("gainBlock", s.block - before, p)))
				"energy":
					var before := s.energy
					var value := _eval_value(op["amount"], s, p.enemy, spent, p.slot)
					var tr = R.trace_op(p, op, value, unit)
					s.energy = capped(before, value * unit, energy_cap)
					R.attach(tr, R.emit(s, _gain_event("gainEnergy", s.energy - before, p)))
				"might":
					var before := s.might
					var value := _eval_value(op["amount"], s, p.enemy, spent, p.slot)
					var tr = R.trace_op(p, op, value)
					s.might = capped(before, value, cap)
					R.attach(tr, R.emit(s, _gain_event("gainMight", s.might - before, p)))
				"thorns":
					var before := s.thorns
					var value := _eval_value(op["amount"], s, p.enemy, spent, p.slot)
					var tr = R.trace_op(p, op, value)
					s.thorns = capped(before, value, cap)
					R.attach(tr, R.emit(s, _gain_event("gainThorns", s.thorns - before, p)))
				"heal":
					var want := _eval_value(op["amount"], s, p.enemy, spent, p.slot)
					var tr = R.trace_op(p, op, want)
					var amount := maxi(0, mini(want, s.max_health - s.health))
					s.health += amount
					R.attach(tr, R.emit(s, _gain_event("heal", amount, p)))
				"loseHealth":
					var amount := _eval_value(op["amount"], s, p.enemy, spent, p.slot)
					var tr = R.trace_op(p, op, amount)
					s.health -= amount
					R.attach(tr, R.emit(s, _gain_event("loseHealth", amount, p)))
				"prime":
					if p.card["type"] == "attack" and p.primed_at_start and s.primed:
						s.primed = false
						var e0 := {"kind": "primed", "primed": false, "cardId": p.card["id"]}
						if p.tag.has("instance"):
							e0["instance"] = p.tag["instance"]
						R.emit(s, e0)
					s.primed = true
					var tr = R.trace_op(p, op, 0)
					var e1 := {"kind": "primed", "primed": true, "cardId": p.card["id"]}
					if p.tag.has("instance"):
						e1["instance"] = p.tag["instance"]
					R.attach(tr, R.emit(s, e1))


# 2.3 Enemy-targeted non-damage effects, both sides: every amount first, then applied.
static func _enemy_effects(R: BRun, plays: Array) -> void:
	var cap := R.cap
	var unit := R.unit
	var enemy_ops := []
	for p: BPlay in plays:
		var spent: int = p.resolved["energySpent"] if p.resolved != null else 0
		for op: Dictionary in p.ops:
			var name: String = op["op"]
			if name == "poison" or name == "drainEnergy" or name == "removeBlock":
				var amount := _eval_value(op["amount"], p.side, p.enemy, spent, p.slot)
				enemy_ops.append([p, op, amount, R.trace_op(p, op, amount, unit if name == "drainEnergy" else 1)])
	for x in enemy_ops:
		var p: BPlay = x[0]
		var op: Dictionary = x[1]
		var want: int = x[2]
		var tr = x[3]
		var s := p.side
		var e := p.enemy
		match op["op"]:
			"poison":
				var before := e.poison
				e.poison = capped(before, want, cap)
				R.attach(tr, R.emit(e, _enemy_event("poisoned", e.poison - before, s, p)))
			"drainEnergy":
				var amount := mini(e.energy, want * unit)
				e.energy -= amount
				R.attach(tr, R.emit(e, _enemy_event("energyDrained", amount, s, p)))
			"removeBlock":
				var amount := mini(e.block, want)
				e.block -= amount
				R.attach(tr, R.emit(e, _enemy_event("blockRemoved", amount, s, p)))


static func _enemy_event(kind: String, amount: int, source: BSide, p: BPlay) -> Dictionary:
	var ev := {"kind": kind, "amount": amount, "source": source.id, "cardId": p.card["id"]}
	if p.tag.has("instance"):
		ev["instance"] = p.tag["instance"]
	return ev


# 2.4 Damage, both sides: compute every hit from the current state, then apply together.
static func _damage(R: BRun, plays: Array) -> void:
	var volleys := []
	for p: BPlay in plays:
		if p.fizzled:
			continue
		var s := p.side
		var spent: int = p.resolved["energySpent"] if p.resolved != null else 0
		var doubled := false
		if p.card["type"] == "attack" and p.primed_at_start:
			doubled = true
			var primes := false
			for o in p.ops:
				if o["op"] == "prime":
					primes = true
					break
			if not primes:
				s.primed = false
				var e0 := {"kind": "primed", "primed": false, "cardId": p.card["id"]}
				if p.tag.has("instance"):
					e0["instance"] = p.tag["instance"]
				R.emit(s, e0)
		var bonus := 0
		for op: Dictionary in p.ops:
			if op["op"] != "damageBonus":
				continue
			var value := _eval_value(op["amount"], s, p.enemy, spent, p.slot)
			R.trace_op(p, op, value)
			bonus += value
		var hits := []
		for op: Dictionary in p.ops:
			if op["op"] != "damage":
				continue
			var value := _eval_value(op["amount"], s, p.enemy, spent, p.slot)
			var tr = R.trace_op(p, op, value)
			var per_hit := value + bonus + s.might
			var amount := per_hit * 2 if doubled else per_hit
			var n: int = op.get("hits", 1)
			for i in n:
				hits.append([amount, hits.size(), tr])
		if hits.size() > 0:
			volleys.append([p, hits, p.enemy.thorns])
	var deferred := []
	for vi in volleys.size():
		var v: Array = volleys[vi]
		var p: BPlay = v[0]
		var s := p.side
		var e := p.enemy
		var thorns: int = v[2]
		var defer := vi == 0 and volleys.size() > 1
		for h: Array in v[1]:
			var amount: int = h[0]
			var r := _apply_damage(e, amount)
			var ev := {"kind": "hit", "source": s.id, "cardId": p.card["id"], "hitIndex": h[1], "amount": amount, "blocked": r[0], "healthDamage": r[1]}
			if p.tag.has("instance"):
				ev["instance"] = p.tag["instance"]
			var hit_event := R.emit(e, ev)
			R.attach(h[2], hit_event)
			if amount > 0 and thorns > 0:
				if defer:
					deferred.append([s, e, thorns])
				else:
					_thorns(R, s, e, thorns)
	for d in deferred:
		_thorns(R, d[0], d[1], d[2])


static func _thorns(R: BRun, s: BSide, e: BSide, thorns: int) -> void:
	var rt := _apply_damage(s, thorns)
	R.emit(s, {"kind": "thorns", "source": e.id, "amount": thorns, "blocked": rt[0], "healthDamage": rt[1]})
