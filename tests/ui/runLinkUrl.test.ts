// Where a run link's payload sits in the address, and building and removing it.
import { describe, expect, it } from 'vitest';
import { findRunLink, RUN_LINK_PARAM, shareUrl, withoutRunLink } from '../../src/ui/runLinkUrl';

const PAYLOAD = 'cw1.AbC-_09xyz';

describe('shareUrl', () => {
  it('puts the payload in the fragment of the game address', () => {
    expect(shareUrl('https://x.github.io/chainwright/', PAYLOAD)).toBe(`https://x.github.io/chainwright/#rivals=${PAYLOAD}`);
    expect(RUN_LINK_PARAM).toBe('rivals');
  });
  it('drops the seed, an old link and any fragment, and keeps other query parameters', () => {
    expect(shareUrl('https://x.io/chainwright/?seed=42#old', PAYLOAD)).toBe(`https://x.io/chainwright/#rivals=${PAYLOAD}`);
    expect(shareUrl('http://localhost:5173/chainwright/dev/harness.html?content=rivals&seed=3#rivals=cw1.old', PAYLOAD)).toBe(
      `http://localhost:5173/chainwright/dev/harness.html?content=rivals#rivals=${PAYLOAD}`,
    );
  });
  it('round-trips through findRunLink', () => {
    const url = shareUrl('https://x.io/chainwright/index.html', PAYLOAD);
    expect(findRunLink(url)).toBe(PAYLOAD);
  });
});

describe('findRunLink', () => {
  it('reads the fragment, then the query', () => {
    expect(findRunLink(`https://x.io/#rivals=${PAYLOAD}`)).toBe(PAYLOAD);
    expect(findRunLink(`https://x.io/?seed=4#a=1&rivals=${PAYLOAD}`)).toBe(PAYLOAD);
    expect(findRunLink(`https://x.io/?rivals=${PAYLOAD}`)).toBe(PAYLOAD);
    expect(findRunLink(`https://x.io/?rivals=other#rivals=${PAYLOAD}`)).toBe(PAYLOAD);
  });
  it('returns null when there is none, and the raw text (even empty) when there is', () => {
    expect(findRunLink('https://x.io/chainwright/')).toBeNull();
    expect(findRunLink('https://x.io/?seed=4')).toBeNull();
    expect(findRunLink('https://x.io/#main')).toBeNull();
    expect(findRunLink('https://x.io/#rivals=')).toBe('');
    expect(findRunLink('https://x.io/#rivals=%20cw1.abc%20')).toBe('cw1.abc');
    expect(findRunLink('https://x.io/#rivals=<script>')).toBe('<script>');
    expect(findRunLink('not a url')).toBeNull();
  });
});

describe('withoutRunLink', () => {
  it('removes the payload and keeps the rest of the address', () => {
    expect(withoutRunLink(`https://x.io/chainwright/#rivals=${PAYLOAD}`)).toBe('https://x.io/chainwright/');
    expect(withoutRunLink(`https://x.io/chainwright/?seed=7#rivals=${PAYLOAD}`)).toBe('https://x.io/chainwright/?seed=7');
    expect(withoutRunLink(`https://x.io/?content=rivals#a=1&rivals=${PAYLOAD}`)).toBe('https://x.io/?content=rivals#a=1');
    expect(withoutRunLink(`https://x.io/?seed=7&rivals=${PAYLOAD}`)).toBe('https://x.io/?seed=7');
  });
  it('is null when there is nothing to remove', () => {
    expect(withoutRunLink('https://x.io/?seed=7')).toBeNull();
    expect(withoutRunLink('https://x.io/#main')).toBeNull();
    expect(withoutRunLink('nope')).toBeNull();
  });
});
