## The view probes (Stage 10): godot/view/*.gd called the way scripts/godot/view-golden.ts calls
## src/ui/*.ts. `run` answers a "v.*" case; `ui_parts` is what every run screen shows for a state.
extends RefCounted

const JS = preload("res://rules/core/js.gd")
const Run = preload("res://rules/run/run.gd")
const Fights = preload("res://rules/run/fights.gd")
const Shop = preload("res://rules/run/shop.gd")
const Battle = preload("res://rules/sim/battle.gd")
const Forecast = preload("res://rules/sim/forecast.gd")
const Probes = preload("res://tests/probes.gd")
const Format = preload("res://view/format.gd")
const CardView = preload("res://view/card_view.gd")
const ForecastView = preload("res://view/forecast_view.gd")
const BattleLog = preload("res://view/battle_log.gd")
const CombatFx = preload("res://view/combat_fx.gd")
const MapLayout = preload("res://view/map_layout.gd")
const Layout = preload("res://view/layout.gd")
const ResultMove = preload("res://view/result_move.gd")
const EventView = preload("res://view/event_view.gd")
const PickerView = preload("res://view/picker_view.gd")
const ShopWords = preload("res://view/shop_words.gd")
const RivalView = preload("res://view/rival_view.gd")
const RunView = preload("res://view/run_view.gd")
const RunLinkUrl = preload("res://view/run_link_url.gd")
const LearnView = preload("res://view/learn_view.gd")
const Save = preload("res://rules/run/save.gd")
const RunLink = preload("res://rules/run/run_link.gd")
const Tutorial = preload("res://rules/tutorial/tutorial.gd")
const Lesson = preload("res://rules/tutorial/lesson.gd")


static func run(p: String, a, c: Dictionary) -> Dictionary:
	match p:
		"v.format":
			return Probes.call_(func():
				var out := []
				for x in a["nums"]:
					out.append([Format.format_energy(x), Format.energy_amount(x), Format.format_seconds(x), Format.format_clock(x), CardView.format_duration_delta(x), CardView.duration_delta_words(x)])
				return out)
		"v.costs":
			return Probes.call_(func():
				var out := []
				for x in a["costs"]:
					out.append([Format.format_cost(x), Format.cost_words(x)])
				return out)
		"v.card":
			return Probes.call_(func():
				var out := []
				for e in a["entries"]:
					var v: Dictionary = CardView.card_view(e, c)
					var cond = v["conditional"]["condition"] if v.get("conditional") != null else null
					out.append({
						"marks": v["marks"], "name": CardView.name_with_marks(v), "meta": Format.card_meta_line(v), "split": Format.split_card_text(v["text"]),
						"cond": [Format.condition_name(cond), Format.condition_on_label(cond), Format.condition_off_label(cond)] if cond != null else null,
					})
				return out)
		"v.pickWords":
			return Probes.call_(func():
				var w: Dictionary = PickerView.pick_words(a["op"], a["amount"])
				var card: Dictionary = CardView.card_view(c["cards"][0]["id"], c)
				var upgraded = null
				for x in c["cards"]:
					if x.get("upgrade") != null:
						upgraded = x
						break
				var after: Dictionary = CardView.card_view({"cardId": upgraded["id"], "upgraded": true}, c)
				return {
					"title": w["title"], "hint": w["hint"], "confirms": w["confirms"],
					"actions": [PickerView.pick_action(a["op"], card, null), PickerView.pick_action(a["op"], card, after)],
					"card": card["id"], "after": upgraded["id"],
				})
		"v.fightWords":
			return Probes.call_(func(): return EventView.fight_words(a["effect"]))
		"v.eventLog":
			return Probes.call_(func():
				var out := []
				for l in a["log"]:
					out.append(EventView.event_log_line(l, c))
				return out)
		"v.bonus":
			return Probes.call_(func():
				var out := []
				for b in a["bonuses"]:
					out.append(RunView.bonus_words(b))
				return out)
		"v.nodeWords":
			return Probes.call_(func():
				var out := []
				for t in a["types"]:
					out.append([MapLayout.node_type_word(t), MapLayout.node_type_name(t)])
				return out)
		"v.density":
			return Probes.call_(func():
				var out := []
				for w in a["widths"]:
					out.append(Layout.tile_density(w))
				return out)
		"v.move":
			return Probes.call_(func():
				return [Layout.move_item([1, 2, 3, 4, 5], 0, 4), Layout.move_item([1, 2, 3], 2, 0), Layout.move_item([1, 2, 3], 5, 1), Layout.move_item([1, 2, 3], 1, 9), Layout.move_item([1, 2, 3], 1, -2)])
		"v.resultMove":
			return Probes.call_(func(): return _result_move(a["steps"]))
		"v.forecast":
			return Probes.call_(func():
				var deck: Array = a["deck"]
				var extras: Dictionary = a["extras"]
				var cards := []
				for e in deck:
					cards.append(CardView.card_view(e, c))
				var f: Dictionary = Forecast.forecast_pass(deck, extras, c)
				var durations := []
				for x in cards:
					durations.append(x["durationMs"])
				return {
					"notes": ForecastView.forecast_notes(cards, f, c, extras), "summary": ForecastView.forecast_summary(cards, f),
					"curve": ForecastView.curve_description(cards, f), "reads": ForecastView.reads_health(deck, c),
					"row": Layout.layout_row(durations, f["passLengthMs"] - f["reloadStartMs"], a["px"]),
				})
		"v.fight":
			return Probes.call_(func(): return _fight(a["record"], c))
		"v.rows":
			return Probes.call_(func():
				var out := []
				for r in a["rowSets"]:
					out.append(RivalView.rows_words(r))
				return out)
		"v.collected":
			return Probes.call_(func(): return {"view": RivalView.collected_view(a["list"], c, a["drops"]), "groups": RivalView.group_by_floor(a["list"], c)})
		"v.drops":
			return Probes.call_(func():
				var out := []
				for d in a["dropSets"]:
					out.append([RivalView.drops_words(d, "ignored"), RivalView.drops_words(d, "removed")])
				return out)
		"v.merge":
			return Probes.call_(func():
				var out := []
				for i in a["merges"].size():
					var m: Dictionary = a["merges"][i]
					out.append([RivalView.merge_message(m, "Ana"), RivalView.merge_message(m, "an unnamed player", a["dropSets"][i % a["dropSets"].size()])])
				return out)
		"v.share":
			return Probes.call_(func():
				var r: Dictionary = Save.deserialize_run(a["save"], c)
				return RivalView.share_view(r["state"], a["name"], a["href"], c))
		"v.import":
			return Probes.call_(func(): return RivalView.import_view(RunLink.decode_run_link(a["payload"], c), a["collected"], c))
		"v.linkUrl":
			return Probes.call_(func():
				var out := []
				for u in a["urls"]:
					out.append([RunLinkUrl.find_run_link(u), RunLinkUrl.share_url(u, "cw1.PAY") if RunLinkUrl.find_run_link(u) != null or u.contains("://") else null])
				return out)
		"v.learn":
			return Probes.call_(func():
				var out := []
				for t in a["texts"]:
					out.append([LearnView.parse_training(t), LearnView.parse_tips(t)])
				return out)
		"v.offer":
			return Probes.call_(func():
				var out := []
				for o in a["offers"]:
					out.append(LearnView.offer_training(o))
				return out)
		"v.targets":
			return Probes.call_(func():
				var lesson: Dictionary = Tutorial.default_tutorial()["lessons"][a["lesson"]]
				var out := []
				for t in a["targets"]:
					out.append(LearnView.target_words(t, lesson, func(id: String) -> String: return CardView.card_view(id, c)["name"]))
				return out)
		"v.task":
			return Probes.call_(func():
				var lesson: Dictionary = Tutorial.default_tutorial()["lessons"][a["lesson"]]
				var out := []
				for o in a["orders"]:
					var j = Lesson.judge_order(lesson["task"], o, c)
					out.append([j, LearnView.task_status(lesson, j, o, c)])
				return out)
		"v.exits":
			return Probes.call_(func():
				var out := []
				for k in a["cases"]:
					var e := LearnView.training_exit(k[0])
					out.append([e, LearnView.training_exit_label(e, k[1])])
				return out)
	return {"unknown": true}


static func _result_move(steps: Array) -> Array:
	var st := ResultMove.new_result_move()
	var point := ResultMove.no_point()
	var out := []
	for f: Dictionary in steps:
		var pin = f["pin"]
		var p = {"side": pin[0], "slot": int(pin[2])} if pin != null else null
		point = ResultMove.point_at(point, p, f["how"])
		if f.get("restart") == true:
			st = ResultMove.restart_beat(st)
		if f.get("hand") == true:
			st = ResultMove.opened_by_hand(st)
		var held := ResultMove.move_held({"paused": f["paused"], "point": point, "parked": false, "hidden": false})
		var r := ResultMove.tick_result_move(st, f["over"], held, f["dt"])
		st = r["state"]
		out.append([st["waitedMs"], st["done"], r["open"], held])
		if f["paused"] and pin == null:
			point = ResultMove.let_go(point)
	return out


static func _fight(record: Dictionary, c: Dictionary) -> Dictionary:
	var r: Dictionary = Fights.battle_of(record, c)
	var opp: Dictionary = Fights.fight_opponent(record, c)
	var log := BattleLog.build_log(r["events"], {
		"names": {"a": "You", "b": opp["name"]},
		"plays": {"a": r["schedule"]["a"]["plays"], "b": r["schedule"]["b"]["plays"]},
		"content": c,
		"decks": {"a": r["input"]["a"]["deck"], "b": r["input"]["b"]["deck"]},
		"maxHealth": {"a": r["input"]["a"]["maxHealth"], "b": r["input"]["b"]["maxHealth"]},
	})
	var events: Array = r["events"]
	var n := events.size()
	var floats := []
	for i in range(0, n, 7):
		floats.append(BattleLog.floats_for(events, i, i + 5))
	var visible := []
	@warning_ignore("integer_division")
	for k in [0, n / 3, n / 2, n]:
		var ids := []
		for l in BattleLog.visible_log(log, k, 9):
			ids.append(l["eventIndex"])
		visible.append(ids)
	var end_ms: int = r["endMs"]
	var plans := {}
	var clocks := {}
	for mode in ["full", "reduced", "off"]:
		var p := CombatFx.plan_effects(r, c, mode)
		plans[mode] = p
		var ticks := []
		var ft: float = maxi(0, end_ms - 300)
		var stop: float = end_ms if mode == "off" else p["finaleEnd"]
		var k := 0
		while k < 400 and ft < stop:
			ft = CombatFx.advance_clock(p, end_ms, ft, 16.7 * (1 + k % 3), 2 if k % 2 == 1 else 1, mode)
			ticks.append(ft)
			k += 1
		clocks[mode] = ticks
	var full: Dictionary = plans["full"]
	var samples := []
	for i in 12:
		var t: int = floori(float(full["finaleEnd"]) * i / 11.0 + 0.5)
		var v: Dictionary = Battle.state_at(r, mini(t, end_ms), c)
		var live := []
		for cue in CombatFx.live_cues(full, t):
			live.append(cue["seed"])
		samples.append({
			"t": t, "live": live,
			"trail": CombatFx.health_trail(full["drops"]["a"], t, v["a"]["health"]),
			"trailCalm": CombatFx.health_trail(full["drops"]["b"], t, v["b"]["health"], true),
			"glow": CombatFx.heal_glow(full["gains"]["a"], t),
			"linked": CombatFx.linked_slots_at(full, "a", v["eventCount"]),
			"charged": [CombatFx.charged_slot_at(full, "a", v["eventCount"]), CombatFx.charged_slot_at(full, "b", v["eventCount"])],
		})
	var downs := 0
	for e: Dictionary in events:
		if e["kind"] == "defeated":
			downs += 1
	return {
		"log": log, "floats": floats, "visible": visible, "plans": plans, "clocks": clocks, "samples": samples,
		"banner": CombatFx.banner_text(r["winner"], r["endReason"], downs > 1),
	}


# ---------------------------------------------------------------------------
# What every run screen shows for a state (view-golden.ts uiParts)
# ---------------------------------------------------------------------------

static func _event_out(s: Dictionary, c: Dictionary):
	var m = EventView.event_screen(s, c)
	if m == null:
		return null
	var st: Dictionary = m["stage"]
	if st["kind"] != "pickCard":
		return m
	var actions := []
	for r: Dictionary in st["rows"]:
		actions.append(PickerView.pick_action(st["op"], r["card"], r["after"]) if r["eligible"] else null)
	var out: Dictionary = m.duplicate()
	out["stage"] = {
		"kind": st["kind"], "op": st["op"], "words": st["words"], "remaining": st["remaining"], "filterText": st["filterText"],
		"rows": st["rows"], "actions": actions,
	}
	return out


## [name, value] pairs, in the TypeScript order.
static func ui_parts(s: Dictionary, c: Dictionary) -> Array:
	var out := []
	var fizzles: Array = Run.deck_fizzles(s, c)
	out.append(["bar", {
		"brief": RunView.run_brief(s, c),
		"place": RunView.place_bar(s, c),
		"deck": RunView.deck_line(s["deck"], c, Fights.player_extras(s, c)),
		"extras": RunView.extras_summary(s, c),
		"fizzle": RunView.fizzle_flag(fizzles.size()),
		"draft": RunView.draft_progress(s),
		"rivals": null if s["phase"] == "draft" else RivalView.rival_nodes_note(Run.rival_node_counts(s)),
		"healthPct": RunView.health_percent(s["health"], s["maxHealth"]),
	}])
	if s["phase"] == "map":
		var boss: Dictionary = Run.boss_of(s, c)
		var sel: Array = Run.selectable_nodes(s)
		var v := MapLayout.map_view(s["map"], s["path"], sel)
		var describe := []
		for id in sel:
			describe.append(RunView.describe_node(s, Run.get_node(s, id), c))
		var labels := []
		for n: Dictionary in s["map"]["nodes"]:
			labels.append(MapLayout.node_label(n, v["status"][n["id"]], false, boss["name"]))
		out.append(["map", {
			"title": RunView.map_title(s["floor"], Run.floor_count(c), boss["name"]),
			"view": v, "describe": describe, "labels": labels,
			"across": MapLayout.layout_map(s["map"], "across", 1180),
			"up": MapLayout.layout_map(s["map"], "up", 360),
		}])
	else:
		out.append(["map", null])
	if s["phase"] in Run.REORDER_PHASES and s["deck"].size() > 0:
		var extras: Dictionary = Fights.player_extras(s, c).duplicate()
		extras["health"] = maxi(1, s["health"])
		extras["maxHealth"] = s["maxHealth"]
		var cards := []
		for e in s["deck"]:
			cards.append(CardView.card_view(e, c))
		var f: Dictionary = Forecast.forecast_pass(s["deck"], extras, c)
		var notes: Array = ForecastView.forecast_notes(cards, f, c, extras)
		var aria := []
		for i in notes.size():
			aria.append(ForecastView.tile_aria_label(i, cards.size(), cards[i], notes[i], cards[i]["marks"]["label"]))
		out.append(["forecast", {
			"notes": notes, "summary": ForecastView.forecast_summary(cards, f), "curve": ForecastView.curve_description(cards, f),
			"readsHealth": ForecastView.reads_health(s["deck"], c), "aria": aria,
		}])
	else:
		out.append(["forecast", null])
	var fight = Run.current_fight(s) if s["phase"] == "fight" else null
	out.append(["fight", {"label": RunView.after_fight_label(fight), "role": RivalView.opponent_role(Fights.fight_opponent(fight, c))} if fight != null else null])
	var rec = RunView.recap_fight(s)
	if rec != null:
		var opp: Dictionary = Fights.fight_opponent(rec, c)
		out.append(["recap", {
			"outcome": RunView.fight_outcome(rec, s["map"]["rows"], c),
			"stoodIn": RunView.elite_stood_in_for_rival(s, rec),
			"rival": RivalView.rival_fight_view(opp["rival"], c) if opp.get("rival") != null else null,
			"bonus": RunView.bonus_words(Fights.battle_of(rec, c)["input"]["b"].get("bonus")),
		}])
	else:
		out.append(["recap", null])
	if s["phase"] == "rest":
		out.append(["rest", {"heal": Run.rest_heal_amount(s, c), "rows": PickerView.upgrade_rows(s["deck"], Run.upgradeable_slots(s), c)}])
	else:
		out.append(["rest", null])
	if s["phase"] == "shop":
		var v: Dictionary = Shop.shop_view(s, c)
		var items := []
		for it in v["items"]:
			items.append(ShopWords.shop_item_status(it))
		out.append(["shop", {
			"items": items, "removal": ShopWords.service_status(v["removal"]), "upgrade": ShopWords.service_status(v["upgrade"]),
			"rules": ShopWords.shop_rules_line(v),
			"removalRows": PickerView.removal_rows(s["deck"], v["removal"], c),
			"upgradeRows": PickerView.upgrade_rows(s["deck"], Run.upgradeable_slots(s), c),
		}])
	else:
		out.append(["shop", null])
	out.append(["event", _event_out(s, c)])
	out.append(["floor", RunView.floor_cleared_view(s, c)])
	out.append(["summary", RunView.run_summary(s, c) if s["phase"] == "over" else null])
	return out


## ui_parts as {name: JSON text of call_(value)}, with the order as an array of names.
static func ui_texts(s: Dictionary, c: Dictionary) -> Array:
	var out := []
	for kv in ui_parts(s, c):
		out.append([kv[0], JS.stringify({"v": kv[1]})])
	return out
