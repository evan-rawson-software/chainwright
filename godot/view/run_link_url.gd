## Port of src/ui/runLinkUrl.ts: where a run link's payload sits in the game's address ("#rivals=",
## or "?rivals=" as a fallback), and how a share URL is built around it. The Godot version has no
## address bar: the share panel builds the web version's own address for the payload (GAME_URL), so
## the link opens in a browser as well as in this game, and a pasted link (the whole address, or the
## payload alone) is read with link_from_text.
extends RefCounted

const JS = preload("res://rules/core/js.gd")

## The name of the fragment (or query) parameter that carries a run link payload.
const RUN_LINK_PARAM := "rivals"
## Query parameters a share URL drops from the sharer's address.
const DROPPED_FROM_SHARE := ["seed", RUN_LINK_PARAM]
## The web version's address (vite.config.ts: served from https://<owner>.github.io/chainwright/;
## the owner is src/submission.ts's GITHUB_REPOSITORY.owner).
const GAME_URL := "https://evan-rawson-software.github.io/chainwright/"


## application/x-www-form-urlencoded decoding of one name or value ("+" is a space).
static func _form_decode(s: String) -> String:
	return s.replace("+", " ").uri_decode()


## The pairs of "a=1&b=2" in order, decoded ([[name, value], ...]).
static func _params(s: String) -> Array:
	var out := []
	for part in s.split("&", false):
		var i := part.find("=")
		if i < 0:
			out.append([_form_decode(part), ""])
		else:
			out.append([_form_decode(part.substr(0, i)), _form_decode(part.substr(i + 1))])
	return out


static func _param(params: Array, key: String) -> Variant:
	for p: Array in params:
		if p[0] == key:
			return p[1]
	return null


## {base, query, hash} of an absolute address ("scheme://..."), or null when it is not one.
static func _split(href: String):
	var t := href.strip_edges()
	var colon := t.find("://")
	if colon <= 0 or t.contains(" "):
		return null
	var hash := ""
	var h := t.find("#")
	if h >= 0:
		hash = t.substr(h)
		t = t.substr(0, h)
	var query := ""
	var q := t.find("?")
	if q >= 0:
		query = t.substr(q)
		t = t.substr(0, q)
	return {"base": t, "query": query, "hash": hash}


## The run link payload in an address, or null when there is none (findRunLink). The fragment wins
## over the query; the text is returned as found (only trimmed); an empty value counts ("").
static func find_run_link(href: String):
	var u = _split(href)
	if u == null:
		return null
	if u["hash"].length() > 1:
		var v = _param(_params(u["hash"].substr(1)), RUN_LINK_PARAM)
		if v != null:
			return JS.trim(v as String)
	if u["query"].length() > 1:
		var v = _param(_params(u["query"].substr(1)), RUN_LINK_PARAM)
		if v != null:
			return JS.trim(v as String)
	return null


## What a player pasted or typed on the title: a whole address carrying a run link (the web
## version's share URL), or else the text itself as the payload (decode_run_link then decides).
static func link_from_text(text: String) -> String:
	var found = find_run_link(text)
	return found if found != null else JS.trim(text)


## The URL to share for a payload (shareUrl): the address `href` with its fragment replaced by the
## payload, and ?seed= and ?rivals= dropped. The payload is URL-safe as the run module makes it.
static func share_url(href: String, payload: String) -> String:
	var u = _split(href)
	if u == null:
		return "%s#%s=%s" % [GAME_URL, RUN_LINK_PARAM, payload]
	var kept := PackedStringArray()
	if u["query"].length() > 1:
		for p: Array in _params(u["query"].substr(1)):
			if not (p[0] in DROPPED_FROM_SHARE):
				kept.append("%s=%s" % [p[0].uri_encode(), p[1].uri_encode()])
	var q := ("?" + "&".join(kept)) if kept.size() > 0 else ""
	return "%s%s#%s=%s" % [u["base"], q, RUN_LINK_PARAM, payload]
