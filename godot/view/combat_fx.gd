## Port of src/ui/combatFx.ts: a finished fight's event log as effect cues for the combat screen,
## and the effects clock (slow motion and hit-stop at the finish). Nothing here changes an outcome:
## every cue describes an event the simulation already resolved, at that event's fight time.
extends RefCounted

const JS = preload("res://rules/core/js.gd")
const Deck = preload("res://rules/sim/deck.gd")

const FX_MODES := ["full", "reduced", "off"]
const TRAVEL_MS := 160
const VOLLEY_GAP_MS := 80
const MAX_VOLLEY := 8
const IMPACT_MS := 650
const FLASH_GAP_MS := 700
const LINK_LOCK := 0.22
const SHAKE_GAP_MS := 450
const SCREEN_SHAKE_GAP_MS := 1200
const PANEL_SHAKE_AT := 0.08
const SCREEN_SHAKE_AT := 0.22
const FINALE_MS := 2900
const SLOWMO_RATE := 0.3
const HITSTOP_MS := 50
const HITSTOP_RATE := 0.2
const BANNER_AT := 650
const BANNER_MS := 2000
const TRAIL_HOLD_MS := 380
const TRAIL_CATCH_MS := 420
const ROW_PLAY := ["reloadSweep", "rowReset"]
const M32 := 0xFFFFFFFF


static func _other(s: String) -> String:
	return "b" if s == "a" else "a"


static func seed_of(i: int, k: int) -> int:
	var x := (i * 2654435761 + k * 40503) & M32
	x ^= x >> 15
	x = (x * 2246822519) & M32
	x ^= x >> 13
	return x


static func hit_magnitude(health_damage: float, max_health: float) -> float:
	if health_damage <= 0 or max_health <= 0:
		return 0.0
	return minf(1.0, sqrt(health_damage / max_health / 0.5))


static func number_size(amount: int, max_health: int) -> int:
	if amount <= 0:
		return 14
	return floori(15 + 29 * hit_magnitude(amount, max_health) + 0.5)


static func chain_magnitude(chain: int) -> float:
	return clampf(chain / 6.0, 0.0, 1.0)


static func _badge_label(c: Dictionary) -> String:
	match c["kind"]:
		"opener":
			return "Opener"
		"closer":
			return "Closer"
		"hasBlock":
			return "Block bonus"
		"enemyPoisoned":
			return "Poison bonus"
		"energyAtLeast":
			return "%s+ energy" % str(c["amount"])
		"link":
			return "Link"
		"bloodied":
			return "Bloodied"
	return ""


## The plan: {endMs, endReason, winner, cues, maxDur, koImpact, finaleEnd, primed, links,
## chainResets, drops, gains}. mode: full | reduced | off.
static func plan_effects(result: Dictionary, content: Dictionary, mode: String = "full") -> Dictionary:
	var calm := mode == "reduced"
	var events: Array = result["events"]
	var max_health := {"a": result["input"]["a"]["maxHealth"], "b": result["input"]["b"]["maxHealth"]}
	var deck_types := {"a": [], "b": []}
	var conds := {"a": [], "b": []}
	for side in ["a", "b"]:
		for e in result["input"][side]["deck"]:
			var c: Dictionary = Deck.resolve_card(e, content)
			deck_types[side].append(c["type"])
			conds[side].append(c["conditional"]["condition"] if c.get("conditional") != null else null)
	var end_ms: int = result["endMs"]
	var plan := {
		"endMs": end_ms, "endReason": result["endReason"], "winner": result["winner"], "cues": [], "maxDur": 0,
		"koImpact": null, "finaleEnd": end_ms, "primed": {"a": [], "b": []}, "links": {"a": [], "b": []},
		"chainResets": {"a": [], "b": []}, "drops": {"a": [], "b": []}, "gains": {"a": [], "b": []},
	}
	var health := {"a": result["initial"]["a"]["health"], "b": result["initial"]["b"]["health"]}
	var last_play := {"a": null, "b": null}
	var primed_since := {"a": null, "b": null}
	var slot_played_at := {"a": {}, "b": {}}
	for i in events.size():
		var e: Dictionary = events[i]
		var side: String = e["side"]
		if e["kind"] == "play":
			last_play[side] = {"slot": e["slot"], "pass": e["pass"], "playIndex": e["playIndex"], "prevSameSlot": slot_played_at[side].get(e["slot"], -1)}
			slot_played_at[side][e["slot"]] = i
		if e["kind"] == "primed":
			if e["primed"]:
				if primed_since[side] == null:
					primed_since[side] = i
			else:
				var p = last_play[side]
				var from = primed_since[side]
				if p != null and from != null:
					plan["primed"][side].append({"from": from, "until": i, "shownFrom": maxi(from, p["prevSameSlot"]), "slot": p["slot"], "pass": p["pass"], "playIndex": p["playIndex"]})
				primed_since[side] = null
		var h: int = e["after"]["health"]
		if h < health[side]:
			plan["drops"][side].append({"t": e["t"], "before": health[side], "after": h})
		elif h > health[side]:
			plan["gains"][side].append({"t": e["t"], "before": health[side], "after": h})
		health[side] = h
		if e["kind"] == "chain":
			if e["reason"] == "link" and last_play[side] != null:
				plan["links"][side].append({"eventIndex": i, "slot": last_play[side]["slot"], "pass": last_play[side]["pass"], "chain": e["chain"]})
			elif e["chain"] == 0:
				plan["chainResets"][side].append(i)
	if mode == "off":
		return plan

	var cues: Array = plan["cues"]
	var last_shake := {"a": -INF, "b": -INF}
	var last_screen_shake := -INF
	var overtime_started := false
	var prev_chain := {"a": result["initial"]["a"]["chain"], "b": result["initial"]["b"]["chain"]}
	var flash_ok := not calm
	var land_at := {}
	var i := 0
	while i < events.size():
		var t: int = events[i]["t"]
		var j := i
		while j < events.size() and events[j]["t"] == t:
			j += 1
		var plays := {}
		var sums := {}
		var sum_keys := []
		var hits := {"a": [], "b": []}
		var thorns := {"a": null, "b": null}
		var defeated := []
		for k in range(i, j):
			var e: Dictionary = events[k]
			var side: String = e["side"]
			match e["kind"]:
				"play":
					var type: String = deck_types[side][e["slot"]]
					if e["echo"] != null:
						type = Deck.resolve_card(Deck.played_entry(e["echo"]), content)["type"]
					plays[side] = {"slot": e["slot"], "type": type, "primedUsed": false}
					if e["fizzled"]:
						_add(cues, {"kind": "fizzle", "side": side, "slot": e["slot"], "start": t, "dur": 620, "tone": "neutral", "eventIndex": k})
					else:
						_add(cues, {"kind": "fire", "side": side, "slot": e["slot"], "start": t, "dur": 520, "tone": type, "eventIndex": k, "flash": flash_ok})
						if e["energySpent"] > 0:
							_add(cues, {"kind": "cost", "side": side, "slot": e["slot"], "start": t, "dur": 420, "amount": JS.round_div(e["energySpent"], 1000), "tone": "energy", "eventIndex": k})
						var cond = conds[side][e["slot"]]
						if e["conditionMet"] == true and cond != null and cond["kind"] != "link" and e["echo"] == null:
							_add(cues, {"kind": "badge", "side": side, "slot": e["slot"], "start": t, "dur": 1100, "tone": type, "eventIndex": k, "label": _badge_label(cond)})
				"hit":
					hits[side].append({"e": e, "k": k})
				"thorns":
					var th = thorns[side]
					if th == null:
						th = {"amount": 0, "blocked": 0, "damage": 0, "index": k, "indices": []}
					th["amount"] += e["amount"]
					th["blocked"] += e["blocked"]
					th["damage"] += e["healthDamage"]
					th["indices"].append(k)
					thorns[side] = th
				"primed":
					if e["primed"]:
						_sum(sums, sum_keys, "primed", side, null, 1, k)
					elif plays.has(side):
						plays[side]["primedUsed"] = true
				"gainBlock":
					_sum(sums, sum_keys, "shieldUp", side, null, e["amount"], k)
				"blockRemoved":
					_sum(sums, sum_keys, "shieldBreak", side, e["source"], e["amount"], k)
				"blockDecay":
					_sum(sums, sum_keys, "blockDecay", side, null, e["amount"], k)
				"heal":
					_sum(sums, sum_keys, "heal", side, null, e["amount"], k)
				"loseHealth":
					_sum(sums, sum_keys, "selfHarm", side, null, e["amount"], k)
				"poisoned":
					_sum(sums, sum_keys, "poisonSplash", side, e["source"], e["amount"], k)
				"poisonTick":
					_sum(sums, sum_keys, "poisonTick", side, null, e["damage"], k)
				"gainEnergy":
					_sum(sums, sum_keys, "energyGain", side, null, e["amount"], k)
				"energyDrained":
					_sum(sums, sum_keys, "energyDrain", side, e["source"], e["amount"], k)
				"gainMight":
					_sum(sums, sum_keys, "might", side, null, e["amount"], k)
				"gainThorns":
					_sum(sums, sum_keys, "thorns", side, null, e["amount"], k)
				"chain":
					var before: int = prev_chain[side]
					prev_chain[side] = e["chain"]
					if e["reason"] == "link":
						var p = plays.get(side)
						_add(cues, {"kind": "link", "side": side, "slot": p["slot"] if p != null else null, "start": t, "dur": 900 + 60 * mini(6, e["chain"]),
							"amount": e["chain"], "extra": e["chain"], "mag": chain_magnitude(e["chain"]), "tone": "chain", "eventIndex": k, "flash": flash_ok})
					elif e["chain"] == 0 and before > 0 and e["reason"] != "reload":
						var p = plays.get(side)
						_add(cues, {"kind": "chainBreak", "side": side, "slot": p["slot"] if p != null else null, "start": t, "dur": 800, "amount": before, "extra": before, "mag": chain_magnitude(before), "tone": "chain", "eventIndex": k})
				"reload":
					_add(cues, {"kind": "reloadSweep", "side": side, "start": t, "dur": maxi(1, e["endMs"] - t), "tone": "neutral", "eventIndex": k, "index": e["pass"]})
					if e["endMs"] <= end_ms:
						_add(cues, {"kind": "rowReset", "side": side, "start": e["endMs"], "dur": 520, "tone": "neutral", "eventIndex": k, "index": e["pass"] + 1})
				"overtime":
					if not overtime_started:
						overtime_started = true
						_add(cues, {"kind": "overtimeStart", "side": "a", "start": t, "dur": 1600, "amount": e["damage"], "tone": "overtime", "eventIndex": k, "flash": flash_ok})
					_sum(sums, sum_keys, "overtimeTick", side, null, e["damage"], k)
				"defeated":
					defeated.append(side)
		# Hits: one volley per attacking side.
		for target in ["a", "b"]:
			var list: Array = hits[target]
			if list.is_empty():
				continue
			var src := _other(target)
			var play = plays.get(src)
			var charged: bool = play != null and play["primedUsed"]
			var n := mini(list.size(), MAX_VOLLEY)
			var total_damage := 0
			var block_before := -1
			for hh in n:
				var group: Array = list.slice(hh) if hh == n - 1 else [list[hh]]
				var health_damage := 0
				var blocked := 0
				var idx := []
				for x: Dictionary in group:
					health_damage += x["e"]["healthDamage"]
					blocked += x["e"]["blocked"]
					idx.append(x["k"])
				total_damage += health_damage
				var impact := t + (0 if calm else TRAVEL_MS + hh * VOLLEY_GAP_MS)
				for kk in idx:
					land_at[kk] = impact
				var start := t + (0 if calm else hh * VOLLEY_GAP_MS)
				var label := ""
				if charged:
					label = "×2"
				elif group.size() > 1:
					label = "×%d" % group.size()
				_add(cues, {"kind": "strike", "side": target, "from": src, "slot": play["slot"] if play != null else null, "start": start, "impact": impact,
					"dur": (impact - start) + IMPACT_MS, "amount": health_damage, "extra": blocked, "mag": hit_magnitude(health_damage, max_health[target]),
					"tone": play["type"] if play != null else "attack", "eventIndex": group[0]["k"], "index": hh, "label": label})
				if blocked > 0 and group[group.size() - 1]["e"]["after"]["block"] == 0:
					block_before = hh
			if block_before >= 0:
				var impact := t + (0 if calm else TRAVEL_MS + block_before * VOLLEY_GAP_MS)
				_add(cues, {"kind": "shieldBreak", "side": target, "start": impact, "dur": 700, "tone": "block", "eventIndex": list[0]["k"], "label": "broken"})
			var frac: float = float(total_damage) / max_health[target]
			var landed := t + (0 if calm else TRAVEL_MS + (n - 1) * VOLLEY_GAP_MS)
			if not calm and frac >= PANEL_SHAKE_AT and landed - last_shake[target] >= SHAKE_GAP_MS:
				last_shake[target] = landed
				var big: bool = frac >= SCREEN_SHAKE_AT and landed - last_screen_shake >= SCREEN_SHAKE_GAP_MS
				if big:
					last_screen_shake = landed
				_add(cues, {"kind": "shake", "side": target, "start": t + TRAVEL_MS, "dur": 260 + (n - 1) * VOLLEY_GAP_MS, "amount": total_damage,
					"mag": minf(1.0, frac / 0.4), "tone": "health", "eventIndex": list[0]["k"], "label": "screen" if big else "panel", "flash": flash_ok})
		for side in ["a", "b"]:
			var th = thorns[side]
			if th == null:
				continue
			var start := t + (0 if calm else TRAVEL_MS)
			for kk in th["indices"]:
				land_at[kk] = start + (0 if calm else 140)
			_add(cues, {"kind": "thornsJab", "side": side, "from": _other(side), "start": start, "impact": start + (0 if calm else 140),
				"dur": (0 if calm else 140) + IMPACT_MS, "amount": th["damage"], "extra": th["blocked"], "mag": hit_magnitude(th["damage"], max_health[side]),
				"tone": "thorns", "eventIndex": th["index"]})
		for key in sum_keys:
			var s: Dictionary = sums[key]
			if s["amount"] <= 0:
				continue
			var kind: String = s["kind"]
			var pulse := kind == "blockDecay" or kind == "poisonTick" or kind == "overtimeTick"
			var play = null
			if not pulse:
				play = plays.get(s["from"] if s["from"] != null else s["side"])
			var slot = play["slot"] if play != null else null
			for kk in s["indices"]:
				land_at[kk] = t
			var base := {"side": s["side"], "from": s["from"], "slot": slot, "amount": s["amount"], "eventIndex": s["eventIndex"]}
			var amount: int = s["amount"]
			var mh: int = max_health[s["side"]]
			match kind:
				"shieldUp":
					_add(cues, JS.merged(base, {"kind": "shieldUp", "start": t, "dur": 760, "tone": "block", "mag": minf(1.0, amount / 20.0)}))
				"shieldBreak":
					var travel := 0 if calm else TRAVEL_MS
					_add(cues, JS.merged(base, {"kind": "shieldBreak", "start": t, "impact": t + travel, "dur": travel + 700, "tone": "block", "label": "removed"}))
				"blockDecay":
					_add(cues, JS.merged(base, {"kind": "blockDecay", "start": t, "dur": 500, "tone": "block"}))
				"heal":
					_add(cues, JS.merged(base, {"kind": "heal", "start": t, "dur": 900, "tone": "heal", "mag": hit_magnitude(amount, mh)}))
				"selfHarm":
					_add(cues, JS.merged(base, {"kind": "selfHarm", "start": t, "dur": 700, "tone": "health", "mag": hit_magnitude(amount, mh)}))
				"poisonSplash":
					var travel := 0 if calm else TRAVEL_MS + 40
					_add(cues, JS.merged(base, {"kind": "poisonSplash", "start": t, "impact": t + travel, "dur": travel + 760, "tone": "poison", "mag": minf(1.0, amount / 8.0)}))
				"poisonTick":
					_add(cues, JS.merged(base, {"kind": "poisonTick", "slot": null, "start": t, "dur": 760, "tone": "poison", "mag": hit_magnitude(amount, mh)}))
				"energyGain":
					var travel := 0 if calm or slot == null else 220
					_add(cues, JS.merged(base, {"kind": "energyGain", "start": t, "impact": t + travel, "dur": travel + 560, "tone": "energy", "mag": minf(1.0, amount / 4000.0)}))
				"energyDrain":
					var travel := 0 if calm else 260
					_add(cues, JS.merged(base, {"kind": "energyDrain", "start": t, "impact": t + travel, "dur": travel + 520, "tone": "energy", "mag": minf(1.0, amount / 3000.0)}))
				"might":
					_add(cues, JS.merged(base, {"kind": "might", "start": t, "dur": 900, "tone": "might", "mag": minf(1.0, amount / 4.0)}))
				"thorns":
					_add(cues, JS.merged(base, {"kind": "thorns", "start": t, "dur": 900, "tone": "thorns", "mag": minf(1.0, amount / 4.0)}))
				"primed":
					_add(cues, JS.merged(base, {"kind": "primed", "start": t, "dur": 900, "tone": "primed"}))
				"overtimeTick":
					_add(cues, JS.merged(base, {"kind": "overtimeTick", "start": t, "dur": 700, "tone": "overtime", "mag": hit_magnitude(amount, mh), "flash": flash_ok and s["side"] == "a"}))
		if j >= events.size() and result["endReason"] == "knockout" and defeated.size() > 0:
			var ko := t
			for loser in defeated:
				var hp := _health_before(result, events, i, loser)
				var killer := -1
				for k in range(i, j):
					var e: Dictionary = events[k]
					if e["side"] != loser:
						continue
					if hp > 0 and e["after"]["health"] <= 0:
						killer = k
					hp = e["after"]["health"]
				if killer >= 0:
					ko = maxi(ko, land_at.get(killer, t))
			plan["koImpact"] = ko
			for n in defeated.size():
				_add(cues, {"kind": "knockout", "side": defeated[n], "start": ko, "dur": 1500, "tone": "health", "eventIndex": j - 1, "mag": 1.0,
					"flash": flash_ok and n == 0, "label": "both" if defeated.size() > 1 else ""})
			if not calm:
				_add(cues, {"kind": "shake", "side": defeated[0], "start": ko, "dur": 420, "mag": 1.0, "tone": "health", "eventIndex": j - 1, "label": "screen"})
		i = j
	# Row play does not outlive the fight.
	var k := cues.size() - 1
	while k >= 0:
		var c: Dictionary = cues[k]
		if ROW_PLAY.has(c["kind"]):
			if c["start"] >= end_ms:
				cues.remove_at(k)
			else:
				c["dur"] = mini(c["dur"], end_ms - c["start"])
		k -= 1
	var ko_impact = plan["koImpact"]
	var banner_at: int = (ko_impact if ko_impact != null else end_ms) + (BANNER_AT if ko_impact != null else 150)
	_add(cues, {"kind": "banner", "side": "b" if result["winner"] == "b" else "a", "start": banner_at, "dur": BANNER_MS,
		"tone": "chain" if result["winner"] == "a" else ("health" if result["winner"] == "b" else "neutral"), "eventIndex": events.size() - 1,
		"label": "draw" if result["winner"] == "draw" else result["winner"]})
	var finale := banner_at + BANNER_MS
	for c: Dictionary in cues:
		finale = maxi(finale, c["start"] + c["dur"])
	plan["finaleEnd"] = finale
	plan["cues"] = JS.stable_sort(cues, func(x, y): return x["start"] - y["start"] if x["start"] != y["start"] else x["eventIndex"] - y["eventIndex"])
	var md := 0
	for c: Dictionary in plan["cues"]:
		md = maxi(md, c["dur"])
	plan["maxDur"] = md
	_select_flashes(plan["cues"])
	return plan


static func _health_before(result: Dictionary, events: Array, i: int, side: String) -> int:
	var hp: int = result["initial"][side]["health"]
	for k in i:
		if events[k]["side"] == side:
			hp = events[k]["after"]["health"]
	return hp


## Add a cue with every field (defaults as the TypeScript `add`), seeded by its place in the list.
static func _add(cues: Array, c: Dictionary) -> void:
	var cue := {
		"kind": c["kind"], "side": c["side"], "from": c.get("from"), "slot": c.get("slot"), "start": c["start"], "dur": c["dur"],
		"impact": c.get("impact", c["start"]), "amount": c.get("amount", 0), "extra": c.get("extra", 0), "mag": c.get("mag", 0),
		"tone": c["tone"], "flash": c.get("flash", false), "label": c.get("label", ""), "index": c.get("index", 0),
		"seed": seed_of(c["eventIndex"], cues.size()), "eventIndex": c["eventIndex"],
	}
	cues.append(cue)


static func _sum(sums: Dictionary, keys: Array, kind: String, side: String, from, amount: int, event_index: int) -> void:
	var key := kind + ":" + side
	var s = sums.get(key)
	if s != null:
		s["amount"] += amount
		s["indices"].append(event_index)
	else:
		sums[key] = {"kind": kind, "side": side, "from": from, "amount": amount, "eventIndex": event_index, "indices": [event_index]}
		keys.append(key)


static func flash_at(c: Dictionary) -> float:
	return c["start"] + LINK_LOCK * c["dur"] if c["kind"] == "link" else float(c["start"])


static func _select_flashes(cues: Array) -> void:
	var rank := func(c: Dictionary) -> int: return 0 if c["kind"] == "knockout" else (1 if c["kind"] == "overtimeStart" else 2)
	var candidates := []
	for c: Dictionary in cues:
		if c["flash"]:
			candidates.append(c)
	candidates = JS.stable_sort(candidates, func(x, y):
		var r: int = rank.call(x) - rank.call(y)
		if r != 0:
			return r
		var d := flash_at(x) - flash_at(y)
		if d != 0:
			return -1 if d < 0 else 1
		return x["eventIndex"] - y["eventIndex"])
	var kept := []
	for c: Dictionary in candidates:
		var at := flash_at(c)
		var clash := false
		for kk in kept:
			if absf(kk - at) < FLASH_GAP_MS:
				clash = true
				break
		if clash:
			c["flash"] = false
		else:
			kept.append(at)


## {word, sub, tone} of the result banner.
static func banner_text(winner: String, end_reason: String, both_down: bool = false) -> Dictionary:
	var word := "Draw" if winner == "draw" else ("Victory" if winner == "a" else "Defeat")
	var tone := "draw" if winner == "draw" else ("win" if winner == "a" else "loss")
	var sub := ""
	if end_reason == "safetyStop":
		sub = "Time ran out with health level" if winner == "draw" else ("Time ran out, and you had more health" if winner == "a" else "Time ran out, and the enemy had more health")
	elif both_down:
		sub = "Nobody is left standing" if winner == "draw" else ("Both fell, and you had more health left" if winner == "a" else "Both fell, and the enemy had more health left")
	else:
		sub = "Nobody is left standing" if winner == "draw" else ("The enemy is down" if winner == "a" else "You are down")
	return {"word": word, "sub": sub, "tone": tone}


static func first_live_index(plan: Dictionary, t: float) -> int:
	var from: float = t - plan["maxDur"]
	var cues: Array = plan["cues"]
	var lo := 0
	var hi := cues.size()
	while lo < hi:
		var mid := (lo + hi) >> 1
		if cues[mid]["start"] < from:
			lo = mid + 1
		else:
			hi = mid
	return lo


static func live_cues(plan: Dictionary, t: float) -> Array:
	var out := []
	var cues: Array = plan["cues"]
	for k in range(first_live_index(plan, t), cues.size()):
		var c: Dictionary = cues[k]
		if c["start"] > t:
			break
		if t < c["start"] + c["dur"]:
			out.append(c)
	return out


static func linked_slots_at(plan: Dictionary, side: String, event_count: int) -> Array:
	var since := -1
	for r in plan["chainResets"][side]:
		if r < event_count:
			since = r
	var out := []
	for l: Dictionary in plan["links"][side]:
		if l["eventIndex"] > since and l["eventIndex"] < event_count:
			out.append({"slot": l["slot"], "chain": l["chain"]})
	return out


static func _ease_out(x: float) -> float:
	return 1.0 - (1.0 - x) * (1.0 - x) * (1.0 - x)


static func health_trail(drops: Array, t: float, current: float, calm: bool = false) -> float:
	var v := current
	for k in range(drops.size() - 1, -1, -1):
		var d: Dictionary = drops[k]
		if d["t"] > t:
			continue
		var age: float = t - d["t"]
		if age >= TRAIL_HOLD_MS + TRAIL_CATCH_MS:
			break
		var keep := 1.0 if age < TRAIL_HOLD_MS or calm else 1.0 - _ease_out((age - TRAIL_HOLD_MS) / TRAIL_CATCH_MS)
		v = maxf(v, d["after"] + (d["before"] - d["after"]) * keep)
	return v


static func heal_glow(gains: Array, t: float):
	for k in range(gains.size() - 1, -1, -1):
		var g: Dictionary = gains[k]
		if g["t"] > t:
			continue
		var age: float = t - g["t"]
		if age >= 900:
			return null
		return {"from": g["before"], "to": g["after"], "alpha": 1.0 - age / 900.0}
	return null


static func clock_rate(plan: Dictionary, end_ms: int, ft: float, mode: String) -> float:
	var ko = plan["koImpact"]
	if mode != "full" or ko == null:
		return 1.0
	if ft >= end_ms and ft < ko:
		return SLOWMO_RATE
	if ft >= ko and ft < ko + HITSTOP_MS:
		return HITSTOP_RATE
	return 1.0


## Advance the effects clock by real_ms of wall time at speed (1 or 2).
static func advance_clock(plan: Dictionary, end_ms: int, ft: float, real_ms: float, speed: float, mode: String) -> float:
	var stop: float = end_ms if mode == "off" else plan["finaleEnd"]
	var left := maxf(0.0, real_ms)
	var at := ft
	var ko = plan["koImpact"]
	var guard := 0
	while guard < 8 and left > 0 and at < stop:
		guard += 1
		var rate := clock_rate(plan, end_ms, at, mode) * speed
		var next := INF
		for m in [float(end_ms), INF if ko == null else float(ko), INF if ko == null else float(ko + HITSTOP_MS), stop]:
			if m > at:
				next = minf(next, m)
		var need := (next - at) / rate
		if need >= left:
			at += left * rate
			left = 0.0
		else:
			at = next
			left -= need
	return minf(at, stop)


static func progress(c: Dictionary, t: float) -> float:
	if c["dur"] <= 0:
		return 1.0
	return clampf((t - c["start"]) / c["dur"], 0.0, 1.0)


static func charged_slot_at(plan: Dictionary, side: String, event_count: int):
	for p: Dictionary in plan["primed"][side]:
		if p["shownFrom"] < event_count and event_count <= p["until"]:
			return p["slot"]
	return null
