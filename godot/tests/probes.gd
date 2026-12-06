## The probes the parity runner (parity.gd) replays: each one is the GDScript twin of a probe in
## scripts/godot/make-golden.ts, calling the ported rules the way the TypeScript probe calls the
## reference. A probe returns {"v": value} or {"e": {kind, message}} (the outcome of the whole call),
## with nested call() outcomes where the TypeScript probe nests them.
extends RefCounted

const Err = preload("res://rules/core/err.gd")
const JS = preload("res://rules/core/js.gd")
const Rng = preload("res://rules/sim/rng.gd")
const Content = preload("res://rules/sim/content.gd")
const Deck = preload("res://rules/sim/deck.gd")
const Draft = preload("res://rules/sim/draft.gd")
const Battle = preload("res://rules/sim/battle.gd")
const Forecast = preload("res://rules/sim/forecast.gd")
const SimEngine = preload("res://rules/sim/engine.gd")
const Streams = preload("res://rules/run/streams.gd")
const Seeded = preload("res://rules/run/seeded.gd")
const Map = preload("res://rules/run/map.gd")
const Events = preload("res://rules/run/events.gd")
const EventEngine = preload("res://rules/run/event_engine.gd")
const Fights = preload("res://rules/run/fights.gd")
const Shop = preload("res://rules/run/shop.gd")
const Legality = preload("res://rules/run/legality.gd")
const Rivals = preload("res://rules/run/rivals.gd")
const Run = preload("res://rules/run/run.gd")
const Save = preload("res://rules/run/save.gd")
const RunLink = preload("res://rules/run/run_link.gd")
const Text = preload("res://rules/tutorial/text.gd")
const Load = preload("res://rules/tutorial/load.gd")
const Lesson = preload("res://rules/tutorial/lesson.gd")
const Tutorial = preload("res://rules/tutorial/tutorial.gd")

const M32 := 0xFFFFFFFF

## Microseconds spent in simulate_battle alone, per battle case (for the runner's timing line).
static var battle_us := PackedInt64Array()


# ---------------------------------------------------------------------------
# Outcomes
# ---------------------------------------------------------------------------

## The outcome of a call that has just returned `v`: its error if it set one, else {"v": v}.
static func out(v) -> Dictionary:
	if Err.failed():
		var e = Err.take()
		return {"e": {"kind": e["kind"], "message": e["message"]}}
	return {"v": v}


## call(() => f()) of the generator: run f and wrap its outcome.
static func call_(f: Callable) -> Dictionary:
	Err.clear()
	var v = f.call()
	return out(v)


## Undefined passed in args is written {"undefined": true}.
static func arg(v):
	if v is Dictionary and v.size() == 1 and v.get("undefined") == true:
		return JS.UNDEFINED
	return v


static func ids(list: Array) -> Array:
	var o := []
	for x in list:
		o.append(x["id"])
	return o


static func sign(x: int) -> int:
	return -1 if x < 0 else (1 if x > 0 else 0)


# ---------------------------------------------------------------------------
# The probes
# ---------------------------------------------------------------------------

## Run probe `p` with args `a`. Returns the outcome dictionary, or {"unknown": p}.
static func run(p: String, a, c: Dictionary) -> Dictionary:
	match p:
		# --- JavaScript semantics ---
		"js.u32":
			return {"v": Rng.u32(a["x"])}
		"js.imul":
			return {"v": (int(a["x"]) * int(a["y"])) & M32}
		"js.xor":
			var x: int = a["x"]
			var y: int = a["y"]
			return {"v": [(x ^ y) & M32, x >> 16, (x << 7) & M32, x & 0xff, (x | y) & M32]}
		"js.div":
			var x: int = a["x"]
			var y: int = a["y"]
			@warning_ignore("integer_division")
			return {"v": {"floor": JS.fdiv(x, y), "trunc": x / y, "rem": x % y, "round": JS.round_div(x, y), "ceil": JS.ceil_div(x, y)}}
		"js.sort":
			return {"v": JS.stable_sort(a["items"], func(p1, p2): return p1[0] - p2[0])}
		"js.strsort":
			var items: Array = a["items"]
			var less := []
			for s1 in items:
				var row := []
				for s2 in items:
					row.append(sign(JS.utf16_cmp(s1, s2)))
				less.append(row)
			return {"v": {"sorted": JS.sort_strings(items), "less": less}}
		"js.json":
			var r := JS.parse_strict(a["text"])
			return {"v": {"ok": true, "out": JS.stringify(r[1])} if r[0] else {"ok": false}}
		"js.undef":
			return {"v": [
				JS.stringify({"a": JS.UNDEFINED, "b": null, "c": 1}),
				JS.stringify([JS.UNDEFINED, null]),
				JS.stringify(JS.merged({"a": 1, "b": 2}, {"a": JS.UNDEFINED})),
				JS.js_str(JS.UNDEFINED),
				JS.js_str(null),
			]}
		"js.holes":
			var arr := []
			arr.resize(a["n"])
			return {"v": JS.stringify(arr)}
		"js.b64":
			return {"v": RunLink.to_base64_url(a["bytes"])}
		"js.utf8":
			return {"v": RunLink.utf8_encode(a["s"])}
		"js.len":
			return {"v": JS.utf16_len(a["s"])}
		"js.trim":
			return {"v": JS.trim(a["s"])}
		"js.num":
			var f: float = String(a["text"]).to_float()
			return {"v": [JS.num_str(f), JS.stringify(f), JS.num_str(f / 1000.0)]}

		# --- The generator and seeded helpers ---
		"rng.seq":
			return call_(func(): return _rng_seq(a))
		"rng.int":
			return call_(func(): return Rng.next_int(Rng.create_rng(1), a["n"]))
		"seeded.floor":
			var floor: int = a["floor"]
			var seed: int = a["seed"]
			return call_(func(): return {
				"enemies": call_(func(): return ids(Seeded.enemies_on_floor(floor, c))),
				"boss": call_(func(): return _id(Seeded.choose_boss(seed, c, floor))),
			})
		"seeded.tiers":
			return call_(func():
				var o := []
				for r in int(c["rules"]["run"]["rows"]) + 3:
					o.append(call_(func(): return Seeded.tier_for_row(r - 1, c)))
				return o)
		"seeded.node":
			return call_(func(): return _node_probe(a, c))
		"seeded.draw":
			return call_(func(): return _draw_probe(a, c))
		"seeded.prices":
			return call_(func():
				var o := []
				for id in a["ids"]:
					o.append(call_(func(): return Seeded.card_price(id, c)))
				return o)

		# --- Drafts and maps ---
		"draft.offers":
			return call_(func(): return Draft.draft_offers(a["seed"], a["characterId"], a["picks"], c))
		"draft.enemy":
			return call_(func(): return Draft.pick_enemy(a["seed"], c)["id"])
		"draft.offer":
			return call_(func():
				var r := Rng.create_rng(a["seed"], a["stream"])
				var o1 = Draft.generate_offer(r, a["characterId"], c)
				if Err.failed():
					return null
				var o2 = Draft.generate_offer_with(r, a["characterId"], a["weights"], c)
				if Err.failed():
					return null
				return [o1, o2, r.duplicate()])
		"map.gen":
			return call_(func():
				var m = Map.generate_map(a["seed"], c, a["floor"])
				if Err.failed():
					return null
				var found := []
				for id in ["r1l0", "boss", "r3l2", "nope"]:
					found.append(Map.find_node(m, id))
				return {"map": m, "find": found})

		# --- Battles, forecasts, the engine, deck helpers ---
		"battle":
			return call_(func(): return _battle(a, c))
		"engine":
			return call_(func():
				var sa = _engine_side(a["a"], c)
				if Err.failed():
					return null
				var sb = _engine_side(a["b"], c)
				if Err.failed():
					return null
				return SimEngine.run_engine(sa, sb, c, a["opts"]))
		"forecast":
			return call_(func(): return _forecast(a, c))
		"deck.entry":
			return call_(func(): return _entry(a["e"], c))
		"deck.validate":
			return call_(func(): return Deck.validate_deck(a["deck"], a["characterId"], c))

		# --- Content and events ---
		"content.loaded":
			return {"v": {"cards": c["cards"], "characters": c["characters"], "enemies": c["enemies"], "rules": c["rules"]}}
		"content.validate":
			return call_(func():
				var r := Content.validate_content(a["raw"])
				return {"ok": true} if r["ok"] else r)
		"events.loaded":
			return call_(func(): return Events.events_of(c))
		"events.validate":
			return call_(func():
				var r = Events.validate_events(a["raw"], c)
				return {"ok": true} if r["ok"] else r)

		# --- Rivals ---
		"rival.check":
			var raw = a["raw"]
			return call_(func():
				var p1 = Rivals.rival_snapshot_problems(raw, c)
				if Err.failed():
					return null
				var p2 = Rivals.validate_rival_snapshot(raw, c)
				if Err.failed():
					return null
				return {"problems": p1, "valid": p2, "legal": Rivals.is_legal_rival_snapshot(raw, c)})
		"rival.defaults":
			return call_(func():
				var cr := Rivals.contributed_read()
				return {"generated": Rivals.generated_rivals(), "contributed": cr["entries"], "dropped": cr["dropped"], "all": Rivals.default_rivals()})
		"rival.bounds":
			return call_(func(): return {"bounds": Rivals.rival_bounds(c), "rise": Legality.max_reload_rise(c)})
		"rival.health":
			return call_(func(): return Rivals.rival_health_for(a["floor"], a["row"], c))
		"rival.limits":
			return call_(func():
				var l = Legality.depth_limits(a["characterId"], a["floor"], a["row"], c)
				if Err.failed():
					return null
				return {"limits": l, "budget": Legality.depth_budget(a["characterId"], a["floor"], a["row"], c)})
		"rival.name":
			return call_(func(): return Rivals.sanitize_rival_name(arg(a["raw"])))
		"json.name":
			# The JSON text is read with the strict parser (as saves and stored rivals are).
			return call_(func(): return Rivals.sanitize_rival_name(JS.parse_strict(a["json"])[1]))
		"rival.key":
			return call_(func(): return [Rivals.rival_key(a["s"]), Rivals.rival_slot_key(a["s"])])
		"rival.list":
			return call_(func():
				if a["cap"] == null:
					return Rivals.validate_rival_list(a["raw"], c)
				return Rivals.validate_rival_list(a["raw"], c, a["cap"]))
		"rival.merge":
			return call_(func(): return Rivals.merge_collected_rivals(a["existing"], a["incoming"], a["cap"], c))
		"rival.pool":
			return call_(func():
				var v := Rivals.validate_rival_pool(a["raw"], c)
				return {"valid": v, "loaded": call_(func(): return Rivals.load_rival_pool(a["raw"], c))})
		"rival.contributed":
			return call_(func():
				var v := Rivals.validate_contributed_pool(a["raw"], c)
				var r := Rivals.read_contributed_pool(a["raw"], c)
				return {"valid": v, "read": r, "loaded": call_(func(): return Rivals.load_contributed_pool(a["raw"], c))})
		"rival.combine":
			return call_(func(): return Rivals.combine_rival_pools(a["generated"], a["contributed"], a["perSlot"]))
		"rival.plan":
			return call_(func():
				var seed: int = a["seed"]
				var planned = Rivals.plan_rivals(seed, pools_of(a["pools"]), c)
				if Err.failed():
					return null
				var copy = JS.parse_trusted(JS.stringify(planned))
				return {"planned": planned, "nodes": ids(Rivals.rival_nodes_of(seed, c)), "check": call_(func(): return Rivals.check_rival_slots(seed, copy, c))})
		"rival.slots":
			return call_(func(): return Rivals.check_rival_slots(a["seed"], a["raw"], c))

		# --- Run links and saves ---
		"link.decode":
			return call_(func(): return RunLink.decode_run_link(arg(a["payload"]), c))
		"link.encode":
			return call_(func(): return RunLink.encode_run_link(a["snapshots"], arg(a["name"]), c))
		"save.load":
			return call_(func():
				var r := Save.deserialize_run(arg(a["text"]), c)
				if r["ok"]:
					return {"ok": true, "state": r["state"], "again": Save.serialize_run(r["state"])}
				return r)

		# --- The tutorial ---
		"tut.load":
			return call_(func(): return Load.load_tutorial(a["raw"], c))
		"tut.default":
			return call_(func():
				var t = Tutorial.default_tutorial()
				return {"tutorial": t, "texts": Load.tutorial_texts(t)})
		"tut.orders":
			return call_(func():
				var lesson: Dictionary = Tutorial.default_tutorial()["lessons"][a["lesson"]]
				var f := Lesson.lesson_fights(lesson)
				var all := Lesson.all_orders(lesson["deck"])
				return {"fights": f, "all": all, "satisfying": Lesson.satisfying_orders(lesson, c)})
		"tut.order":
			return call_(func(): return _tut_order(a, c))
		"tut.pieces":
			return call_(func(): return _tut_pieces(a, c))
		"tut.placeholders":
			return call_(func():
				var table := Text.rules_placeholders(c)
				var texts := []
				for k in table:
					texts.append(Text.placeholder_text(k, c))
				return {"table": table, "texts": texts})
		"tut.text":
			var t: String = a["text"]
			return call_(func():
				return {
					"names": Text.placeholder_names(t),
					"problems": Text.placeholder_problems(t, c),
					"filled": call_(func(): return Text.fill_text(t, c)),
					"numbers": Text.written_numbers(t),
				})
		"tut.seconds":
			var ms: int = a["ms"]
			return call_(func(): return [Text.seconds_words(ms), Text.decimal(ms, 1000), Text.decimal(ms, 100), Text.decimal(ms, 10)])
	return {"unknown": p}


static func _id(x):
	if Err.failed() or x == null:
		return null
	return x["id"]


## {bundled: "default"} as the bundled pool.
static func pools_of(spec) -> Dictionary:
	if spec == null:
		return {}
	var p := {}
	if spec.has("collected"):
		p["collected"] = spec["collected"]
	if spec.has("bundled"):
		p["bundled"] = Rivals.default_rivals() if spec["bundled"] is String and spec["bundled"] == "default" else spec["bundled"]
	return p


static func _rng_seq(a: Dictionary):
	var r := Rng.create_rng(a["seed"], a["stream"])
	var o := [r.duplicate()]
	for op in a["ops"]:
		var x = op[1]
		match op[0]:
			"u":
				for n in int(x):
					o.append(Rng.next_u32(r))
			"i":
				o.append(Rng.next_int(r, x))
			"w":
				o.append(call_(func(): return Rng.pick_weighted(r, x)))
			"s":
				o.append(Rng.shuffled(r, x))
	o.append(r.duplicate())
	return o


static func _node_probe(a: Dictionary, c: Dictionary):
	var seed: int = a["seed"]
	var ch: String = a["characterId"]
	var m = Map.generate_map(seed, c, a["floor"])
	if Err.failed():
		return null
	var node: Dictionary = Map.find_node(m, a["nodeId"])
	var boss_id: String = a["bossId"]
	var prev = a["prev"]
	var kinds := ["combat", "elite", "rival", "boss"]
	var event_kinds := ["normal", "elite", "boss"]
	var ee := []
	for k in event_kinds:
		ee.append(call_(func(): return _id(Seeded.choose_event_enemy(seed, node, k, prev, c))))
	var rk := []
	for k in kinds:
		rk.append([Seeded.reward_kind_of(k), call_(func(): return Seeded.reward_offer_for_kind(seed, ch, node, k, c)), call_(func(): return Seeded.fight_gold_for(seed, node, k, c))])
	return {
		"key": Streams.node_key(node),
		"kind": Seeded.fight_kind_of(node),
		"battleSeed": Seeded.battle_seed_for(seed, node),
		"enemy": call_(func(): return _id(Seeded.choose_enemy(seed, node, boss_id, prev, c))),
		"eventEnemies": ee,
		"reward": call_(func(): return Seeded.reward_offer_for(seed, ch, node, c)),
		"rewardKinds": rk,
		"shop": call_(func(): return Seeded.shop_stock_for(seed, ch, node, c)),
	}


static func _draw_probe(a: Dictionary, c: Dictionary):
	var r := Rng.create_rng(a["seed"], 4)
	var ex := {}
	for id in a["exclude"]:
		ex[id] = true
	var cands := ids(Seeded.draw_candidates(a["characterId"], a["spec"], ex, c))
	var card = Seeded.draw_card(r, a["characterId"], a["spec"], ex, c)
	if Err.failed():
		return null
	var distinct := Seeded.draw_distinct_cards(r, a["characterId"], a["spec"], a["n"], c)
	if Err.failed():
		return null
	return {"cands": cands, "card": card, "distinct": distinct, "rng": r.duplicate()}


static func _side(x, c: Dictionary):
	if x is Dictionary and x.get("enemy") is String:
		var e = Content.get_enemy(x["enemy"], c)
		if Err.failed():
			return null
		return Battle.enemy_combatant(e)
	return x


static func _battle(a: Dictionary, c: Dictionary):
	var sa = _side(a["a"], c)
	if Err.failed():
		return null
	var sb = _side(a["b"], c)
	if Err.failed():
		return null
	var t0 := Time.get_ticks_usec()
	var res = Battle.simulate_battle({"a": sa, "b": sb, "seed": a["seed"]}, c)
	battle_us.append(Time.get_ticks_usec() - t0)
	if Err.failed():
		return null
	if a["times"] == null:
		return {"result": res, "views": null}
	var at_times := []
	for t in a["times"]:
		at_times.append(call_(func(): return Battle.state_at(res, t, c)))
	return {"result": res, "views": at_times}


static func _engine_side(x: Dictionary, c: Dictionary):
	var cards := []
	for e in x["deck"]:
		var r = Deck.resolve_card(e, c)
		if Err.failed():
			return null
		cards.append(r)
	return {"cards": cards, "reloadMs": x["reloadMs"], "health": x["health"], "maxHealth": x["maxHealth"], "bonus": x["bonus"]}


static func _forecast(a: Dictionary, c: Dictionary):
	var deck: Array = a["deck"]
	var extras = a["extras"]
	var x: Dictionary = extras if extras != null else {}
	var f = Forecast.forecast_pass(deck, x, c)
	if Err.failed():
		return null
	var pass_ms = Deck.pass_length_ms(deck, x, c)
	if Err.failed():
		return null
	var fizzles = Run.first_pass_fizzles(deck, x, c)
	if Err.failed():
		return null
	var reload = Deck.reload_ms_of(extras, c)
	if Err.failed():
		return null
	return {"f": f, "pass": pass_ms, "fizzles": fizzles, "reload": reload, "extrasErrors": Deck.extras_errors(x, "extras", c)}


static func _entry(e, c: Dictionary):
	var errors := Deck.instance_errors(e, "e", c)
	if errors.size() > 0:
		return {"errors": errors}
	var step: int = c["rules"]["durationStepMs"]
	return {
		"errors": errors,
		"id": Deck.instance_card_id(e),
		"up": Deck.is_upgraded(e),
		"delta": Deck.instance_duration_delta_ms(e),
		"norm": call_(func(): return Deck.normalize_instance(e, c)),
		"key": Deck.instance_key(e),
		"same": Deck.same_instance(e, Deck.instance_card_id(e)),
		"upgraded": call_(func(): return Deck.upgrade_instance(e, c)),
		"longer": call_(func(): return Deck.change_instance_duration(e, 2 * step, c)),
		"shorter": call_(func(): return Deck.change_instance_duration(e, -10 * step, c)),
		"card": call_(func(): return Deck.resolve_card(e, c)),
	}


static func _tut_order(a: Dictionary, c: Dictionary):
	var lesson: Dictionary = Tutorial.default_tutorial()["lessons"][a["lesson"]]
	var order: Array = a["order"]
	var task = lesson["task"]
	var judge = null
	var tj = null
	if task != null:
		judge = Lesson.judge_order(task, order, c)
		if Err.failed():
			return null
		var f = Forecast.forecast_pass(order, {}, c)
		if Err.failed():
			return null
		tj = Lesson.judge_task(task, f)
	var plans := []
	for fight in Lesson.lesson_fights(lesson):
		var p = Lesson.plan_lesson_fight(lesson, fight, order, c)
		if Err.failed():
			return null
		plans.append(p)
	return {"judge": judge, "task": tj, "plans": plans}


static func _tut_pieces(a: Dictionary, c: Dictionary):
	var lesson: Dictionary = Tutorial.default_tutorial()["lessons"][a["lesson"]]
	var result = Lesson.lesson_battle(lesson, lesson["deck"], c)
	if Err.failed():
		return null
	var o := []
	for f in Lesson.lesson_fights(lesson):
		var end_ms := Lesson.lesson_end_ms(lesson, f, result)
		var steps := []
		for st in lesson["steps"]:
			steps.append({
				"t": call_(func(): return Lesson.trigger_time(st["trigger"], result, end_ms, c)),
				"target": call_(func(): return Lesson.resolve_target(st["target"], {"a": lesson["deck"], "b": lesson["opponent"]["deck"]})),
				"missing": call_(func(): return Lesson.resolve_target(st["target"], {"a": [], "b": []})),
			})
		o.append({"endMs": end_ms, "steps": steps})
	return o


# ---------------------------------------------------------------------------
# Replays: the run module's queries on a state (scripts/godot/golden-lib.ts views)
# ---------------------------------------------------------------------------

static func views(s: Dictionary, c: Dictionary) -> Dictionary:
	Err.clear()
	var up = Run.upgradeable_slots(s)
	if Err.failed() or up == null:
		Err.clear()
		up = []
	return {
		"node": call_(func(): return Run.current_node(s)),
		"row": call_(func(): return Run.current_row(s)),
		"selectable": call_(func(): return Run.selectable_nodes(s)),
		"draftOffer": call_(func(): return Run.current_draft_offer(s)),
		"boss": call_(func(): return Run.boss_of(s, c)),
		"nextFloor": call_(func(): return Run.next_floor_info(s, c)),
		"fight": call_(func(): return Run.current_fight(s)),
		"enemy": call_(func(): return Run.current_enemy(s, c)),
		"rival": call_(func(): return Run.current_rival(s, c)),
		"opponent": call_(func(): return Run.current_opponent(s, c)),
		"rivalCounts": call_(func(): return Run.rival_node_counts(s)),
		"restHeal": call_(func(): return Run.rest_heal_amount(s, c)),
		"upgradeable": call_(func(): return Run.upgradeable_slots(s)),
		"canUpgrade": call_(func(): return Run.can_upgrade_card(s)),
		"preview": call_(func(): return Run.upgrade_preview(s["deck"][up[up.size() - 1]], c) if up.size() > 0 else null),
		"fizzles": call_(func(): return Run.deck_fizzles(s, c)),
		"won": call_(func(): return Run.fights_won(s)),
		"extras": call_(func(): return Fights.player_extras(s, c)),
		"shop": call_(func(): return Shop.shop_view(s, c)),
		"event": call_(func(): return EventEngine.current_event(s, c)),
		"cardChoice": call_(func(): return EventEngine.pending_card_choice(s, c)),
		"cardOffer": call_(func(): return EventEngine.pending_card_offer(s)),
	}
