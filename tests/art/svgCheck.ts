// A small checker for the SVG subset the art registry promises (DESIGN.md 10.4): well-formed markup,
// only basic shapes, path, g, transforms, flat fills, strokes and simple gradients, and no text.

const ELEMENTS = new Set(['svg', 'defs', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'linearGradient', 'radialGradient', 'stop']);
const COMMON = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule', 'opacity', 'transform'];
const ATTRS: Record<string, readonly string[]> = {
  svg: ['xmlns', 'viewBox', 'width', 'height', 'preserveAspectRatio'],
  defs: [],
  g: ['transform'],
  path: ['d', ...COMMON],
  circle: ['cx', 'cy', 'r', ...COMMON],
  ellipse: ['cx', 'cy', 'rx', 'ry', ...COMMON],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry', ...COMMON],
  line: ['x1', 'y1', 'x2', 'y2', ...COMMON],
  polyline: ['points', ...COMMON],
  polygon: ['points', ...COMMON],
  linearGradient: ['id', 'x1', 'y1', 'x2', 'y2'],
  radialGradient: ['id', 'cx', 'cy', 'r'],
  stop: ['offset', 'stop-color'],
};
const COLOUR = /^#[0-9a-f]{6}$/;
const TRANSFORM = /^((translate|scale|rotate|matrix)\((-?[\d.]+)( -?[\d.]+)*\)\s?)+$/;

export interface CheckResult {
  ok: boolean;
  problems: string[];
  elements: number;
  gradients: number;
}

/** Check one picture's markup. */
export function checkSvg(markup: string): CheckResult {
  const problems: string[] = [];
  const stack: string[] = [];
  const ids = new Set<string>();
  const refs: string[] = [];
  let elements = 0;
  let gradients = 0;
  let roots = 0;
  let pos = 0;
  const tag = /<(\/?)([A-Za-z][\w-]*)((?:\s+[A-Za-z:-]+="[^"<>]*")*)\s*(\/?)>/y;
  while (pos < markup.length) {
    if (markup[pos] !== '<') {
      const next = markup.indexOf('<', pos);
      const text = markup.slice(pos, next < 0 ? undefined : next);
      problems.push(`text outside tags: ${JSON.stringify(text.slice(0, 30))}`);
      pos = next < 0 ? markup.length : next;
      continue;
    }
    tag.lastIndex = pos;
    const m = tag.exec(markup);
    if (!m) {
      problems.push(`malformed markup at ${pos}: ${JSON.stringify(markup.slice(pos, pos + 30))}`);
      break;
    }
    pos = tag.lastIndex;
    const [, closing, name, attrText, selfClosing] = m as unknown as [string, string, string, string, string];
    if (closing) {
      if (stack.pop() !== name) problems.push(`unbalanced </${name}>`);
      continue;
    }
    elements++;
    if (!ELEMENTS.has(name)) problems.push(`element <${name}> is not allowed`);
    if (name === 'svg') {
      roots++;
      if (stack.length) problems.push('nested <svg>');
    } else if (stack.length === 0) problems.push(`<${name}> outside the picture`);
    if (name === 'linearGradient' || name === 'radialGradient') gradients++;
    const allowed = ATTRS[name] ?? [];
    for (const a of attrText.matchAll(/([A-Za-z:-]+)="([^"]*)"/g)) {
      const [, k, v] = a as unknown as [string, string, string];
      if (!allowed.includes(k)) problems.push(`attribute ${k} on <${name}> is not allowed`);
      if (k === 'xmlns' && v !== 'http://www.w3.org/2000/svg') problems.push('wrong namespace');
      if (k === 'id') ids.add(v);
      if (k === 'fill' || k === 'stroke' || k === 'stop-color') {
        const u = /^url\(#([\w-]+)\)$/.exec(v);
        if (u) refs.push(u[1]!);
        else if (v !== 'none' && !COLOUR.test(v)) problems.push(`colour ${k}="${v}" is not a literal colour`);
      }
      if (k === 'transform' && !TRANSFORM.test(v)) problems.push(`transform "${v}" is not a simple transform`);
      if (/^on/i.test(k) || /javascript:|href/i.test(k + v)) problems.push(`script or reference in ${k}`);
    }
    if (!selfClosing) stack.push(name);
  }
  if (stack.length) problems.push(`unclosed <${stack.join('>, <')}>`);
  if (roots !== 1) problems.push(`${roots} root <svg> elements`);
  for (const r of refs) if (!ids.has(r)) problems.push(`reference to #${r}, which this picture does not define`);
  return { ok: problems.length === 0, problems, elements, gradients };
}
