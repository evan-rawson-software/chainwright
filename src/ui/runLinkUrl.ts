// Pure: where a run link's payload (DESIGN.md 6.1) lives in the game's URL, how a share URL is
// built around it, and how it is taken out of the address bar again. The payload itself is made and
// read only by the run module (runLinkPayload, decodeRunLink); this file never looks inside it.
//
// Format: the game's own address with the payload in the fragment, as "#rivals=<payload>":
//
//   https://example.github.io/chainwright/#rivals=cw1.C1RhbXNp…
//
// A fragment is never sent to the server, so the decks travel only between the two players. Other
// query parameters of the page are kept (the harness's ?content=), except ?seed= (the sharer's seed
// is not part of the share). A link whose payload arrived as a query value (?rivals=…, e.g. after a
// tool rewrote the fragment) is read too.

/** The name of the fragment (or query) parameter that carries a run link payload. */
export const RUN_LINK_PARAM = 'rivals';

/** Query parameters a share URL drops from the sharer's address. */
const DROPPED_FROM_SHARE = ['seed', RUN_LINK_PARAM];

const parse = (href: string): URL | null => {
  try {
    return new URL(href);
  } catch {
    return null;
  }
};

/** The fragment's parameters ("#a=1&b=2"), or null when the fragment is not of that form. */
function hashParams(hash: string): URLSearchParams {
  return new URLSearchParams(hash.replace(/^#/, ''));
}

/**
 * The run link payload in an address, or null when there is none. The fragment wins over the
 * query. The text is returned as found (only trimmed): it may be damaged or not a run link at all;
 * decodeRunLink decides. An empty value counts as a payload ("") so the player is told it is empty.
 */
export function findRunLink(href: string): string | null {
  const url = parse(href);
  if (!url) return null;
  const fromHash = url.hash.length > 1 ? hashParams(url.hash).get(RUN_LINK_PARAM) : null;
  if (fromHash !== null) return fromHash.trim();
  const fromQuery = url.searchParams.get(RUN_LINK_PARAM);
  return fromQuery === null ? null : fromQuery.trim();
}

/**
 * The same address without the run link payload (the rest of the fragment and query kept), for
 * history.replaceState once the link has been handled. Null when there is nothing to remove.
 */
export function withoutRunLink(href: string): string | null {
  const url = parse(href);
  if (!url) return null;
  let changed = false;
  if (url.hash.length > 1) {
    const p = hashParams(url.hash);
    if (p.has(RUN_LINK_PARAM)) {
      p.delete(RUN_LINK_PARAM);
      const rest = p.toString();
      url.hash = rest ? `#${rest}` : '';
      changed = true;
    }
  }
  if (url.searchParams.has(RUN_LINK_PARAM)) {
    url.searchParams.delete(RUN_LINK_PARAM);
    changed = true;
  }
  if (!changed) return null;
  // new URL keeps a bare "#" when the hash is set to ""; drop it.
  return url.href.replace(/#$/, '');
}

/**
 * The URL to share for a payload: the game's address (`href`, the page the player is on) with its
 * fragment replaced by the payload, and the seed dropped. The payload is URL-safe as made by the
 * run module (A-Z a-z 0-9 - _ .), so it goes in as it is.
 */
export function shareUrl(href: string, payload: string): string {
  const url = parse(href);
  if (!url) throw new Error(`shareUrl: not a URL: ${href}`);
  for (const k of DROPPED_FROM_SHARE) url.searchParams.delete(k);
  url.hash = '';
  return `${url.href.replace(/#$/, '')}#${RUN_LINK_PARAM}=${payload}`;
}
