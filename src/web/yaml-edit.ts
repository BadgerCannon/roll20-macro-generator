import {
  isAlias,
  isCollection,
  isMap,
  isPair,
  isScalar,
  Scalar,
  stringify,
  visit,
  type Node,
  type Pair,
  type YAMLMap,
  type YAMLSeq,
} from 'yaml';
import { load, type Loaded } from '../core/load';

/**
 * Edits YAML source text in place. Each edit splices the smallest range it can, then parses the
 * result and compares it with the model it should give. A mismatch refuses the edit, so an odd
 * layout can never corrupt the document.
 */
export type Path = (string | number)[];
export type Parsed = Loaded & { source: string };
export type EditResult = { ok: true; parsed: Parsed } | { ok: false; reason: string };

type Plain = string | number | boolean | null;
export type NewValue = Plain | NewValue[] | { [key: string]: NewValue };
type Collection = YAMLMap<Node, Node | null> | YAMLSeq<Node>;
type Item = Pair<Node, Node | null> | Node;

/** Comparable form of a node tree. Unlike `toJS`, it keeps key types, key order and aliases. */
type Tree = unknown[];

/** The one replacement that turns `before` into `after`. */
export function diff(before: string, after: string) {
  let from = 0;
  while (from < before.length && before[from] === after[from]) from++;
  let end = 0;
  const max = Math.min(before.length, after.length) - from;
  while (end < max && before.at(-1 - end) === after.at(-1 - end)) end++;
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) };
}

const refuse = (reason: string): EditResult => ({ ok: false, reason });
const CANNOT = 'This YAML layout cannot be edited safely here. Edit it in YAML.';

export function parse(source: string): Parsed {
  return { ...load(source), source };
}

const keyOf = (item: Item): string | undefined =>
  isPair(item) && isScalar(item.key) ? String(item.key.value) : undefined;
const valueOf = (item: Item) => (isPair(item) ? (item.value as Node | null) : item);
const headOf = (item: Item) => (isPair(item) ? (item.key as Node) : item);

function indexIn(c: Collection, seg: string | number): number {
  if (!isMap(c)) return Number(seg) in c.items ? Number(seg) : -1;
  const hits = c.items.flatMap((it, i) => (keyOf(it) === String(seg) ? [i] : []));
  return hits.length === 1 ? hits[0]! : -1;
}

/** The nodes from the root to `path`; shorter than `path` when part of it does not exist. */
function trail(p: Parsed, path: Path): (Node | null)[] {
  const nodes: (Node | null)[] = [p.yaml.contents as Node | null];
  for (const seg of path) {
    const c = nodes.at(-1);
    const i = isCollection(c) ? indexIn(c as Collection, seg) : -1;
    if (i < 0) break;
    nodes.push(valueOf((c as Collection).items[i]!));
  }
  return nodes;
}

function find(p: Parsed, path: Path): Node | null | undefined {
  const nodes = trail(p, path);
  return nodes.length > path.length ? nodes.at(-1) : undefined;
}

/** Source offset of `path`, or of its nearest existing parent. */
export function offsetOf(p: Parsed, path: Path): number {
  for (let n = path.length; n > 0; n--) {
    const c = find(p, path.slice(0, n - 1));
    const i = isCollection(c) ? indexIn(c as Collection, path[n - 1]!) : -1;
    const range = i >= 0 && headOf((c as Collection).items[i]!).range;
    if (range) return range[0];
  }
  return 0;
}

/** Why an edit at `path` could change other parts of the document, if it could. */
export function blocked(p: Parsed, path: Path): string | undefined {
  for (const node of trail(p, path)) {
    if (isAlias(node)) return `This value is shared through the YAML alias *${node.source}.`;
    if (node && 'anchor' in node && node.anchor)
      return `This value has the YAML anchor &${node.anchor}, so other parts can share it.`;
    if (isMap(node) && node.items.some((it) => keyOf(it as Item) === '<<'))
      return 'This part uses a YAML merge key (<<).';
  }
  return undefined;
}

function hasAnchor(item: Item): boolean {
  let found = false;
  const look = (_: unknown, n: Node) => {
    if ('anchor' in n && n.anchor) found = true;
  };
  for (const n of [headOf(item), valueOf(item)]) if (n) visit(n, { Node: look });
  return found;
}

function tree(node: unknown): Tree {
  if (isAlias(node)) return ['alias', node.source];
  if (isMap(node)) return ['map', ...node.items.map((it) => [tree(it.key), tree(it.value)])];
  if (isCollection(node)) return ['seq', ...node.items.map(tree)];
  return ['scalar', isScalar(node) ? node.value : null];
}

function treeOf(v: NewValue): Tree {
  if (Array.isArray(v)) return ['seq', ...v.map(treeOf)];
  if (v !== null && typeof v === 'object')
    return ['map', ...Object.entries(v).map(([k, x]) => [['scalar', k], treeOf(x)])];
  return ['scalar', v];
}

/** `change` receives the parent collection's items, without the leading kind tag. */
function expect(p: Parsed, parent: Path, change: (items: Tree) => void): Tree {
  const root = tree(p.yaml.contents);
  let at = root;
  parent.forEach((seg, depth) => {
    const c = find(p, parent.slice(0, depth)) as Collection;
    const child = at[indexIn(c, seg) + 1] as Tree;
    at = (isMap(c) ? child[1] : child) as Tree;
  });
  const items = at.slice(1);
  change(items);
  at.splice(1, at.length, ...items);
  return root;
}

function splice(p: Parsed, from: number, to: number, insert: string): string {
  return p.source.slice(0, from) + insert + p.source.slice(to);
}

/** Accepts the first candidate text that parses to exactly the `want` tree. */
function verify(candidates: string[], want: Tree): EditResult {
  const goal = JSON.stringify(want);
  for (const text of candidates) {
    let parsed: Parsed;
    try {
      parsed = parse(text);
    } catch {
      continue;
    }
    if (parsed.yaml.errors.length || JSON.stringify(tree(parsed.yaml.contents)) !== goal) continue;
    if (parsed.doc) return { ok: true, parsed };
    return refuse(`Not a valid value here: ${parsed.diagnostics[0]?.message ?? 'schema error'}`);
  }
  return refuse(CANNOT);
}

const column = (src: string, pos: number) => pos - (src.lastIndexOf('\n', pos - 1) + 1);

/** Typed text keeps the type of the value it replaces, if it still spells such a value. */
function typed(text: string, old: unknown): Plain {
  if (typeof old === 'number' && Number.isFinite(Number(text)) && String(Number(text)) === text)
    return Number(text);
  if (typeof old === 'boolean' && (text === 'true' || text === 'false')) return text === 'true';
  return text;
}

/** Ways to write `value`, best first: the style the old node had, then ever safer ones. */
function scalarTexts(p: Parsed, node: Scalar, value: Plain, parentCol: number): string[] {
  const [from, to] = node.range!;
  const old = p.source.slice(from, to);
  const space = from > 0 && /\S/.test(p.source[from - 1]!) ? ' ' : '';
  const isBlock = node.type === Scalar.BLOCK_FOLDED || node.type === Scalar.BLOCK_LITERAL;
  const note = isBlock ? (/^[|>][-+\d]*([ \t]+#.*)?/.exec(old)?.[1] ?? '') : '';
  const tail = isBlock ? (/\n\s*$/.exec(old)?.[0] ?? '') : '';
  const inline = (s: string) => space + s + note + tail;
  if (typeof value !== 'string') return [inline(String(value))];

  const double = inline(JSON.stringify(value));
  if (/[^\P{Cc}\n]/u.test(value)) return [double];
  const single = inline(`'${value.replace(/'/g, "''")}'`);

  const body = value.replace(/\n$/, '');
  const indent = isBlock
    ? (/\n([ ]+)\S/.exec(old)?.[1] ?? ' '.repeat(parentCol + 2))
    : ' '.repeat(parentCol + 2);
  const block = (kind: string, lines: string[]) =>
    body && !body.endsWith('\n')
      ? [
          `${space}${kind}${body === value ? '-' : ''}${note}\n` +
            lines.map((l) => (l ? indent + l : '')).join('\n') +
            tail,
        ]
      : [];
  const literal = block('|', body.split('\n'));
  const folded = block(
    '>',
    body.split('\n').flatMap((l, i) => [...(i ? [''] : []), ...wrap(l, 100 - indent.length)]),
  );

  switch (node.type) {
    case Scalar.BLOCK_FOLDED:
      return [...folded, ...literal, double];
    case Scalar.BLOCK_LITERAL:
      return [...literal, double];
    case Scalar.QUOTE_DOUBLE:
      return [double];
    case Scalar.QUOTE_SINGLE:
      if (node.value === '') return [inline(value), single, ...literal, double];
      return [single, ...literal, double];
    default:
      return [inline(value), single, ...literal, double];
  }
}

function wrap(line: string, width: number): string[] {
  const out: string[] = [];
  for (const word of line.split(/(?<=\S) (?=\S)/)) {
    const last = out.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= width)
      out[out.length - 1] += ` ${word}`;
    else out.push(word);
  }
  return out;
}

/** Sets a scalar, adding the key (and missing parents) when `path` does not exist yet. */
export function setValue(p: Parsed, path: Path, value: string | null): EditResult {
  const why = blocked(p, path);
  if (why) return refuse(why);
  const parent = path.slice(0, -1);
  const last = path.at(-1)!;
  const node = find(p, path);
  if (node === undefined) return add(p, parent, last, value);
  if (!isScalar(node) || !node.range) return refuse(CANNOT);
  const next = value === null ? null : typed(value, node.value);
  if (next === node.value) return { ok: true, parsed: p };
  const c = find(p, parent) as Collection;
  const i = indexIn(c, last);
  const col = column(p.source, headOf(c.items[i]!).range![0]);
  const want = expect(p, parent, (items) => {
    if (isMap(c)) (items[i] as Tree)[1] = ['scalar', next];
    else items[i] = ['scalar', next];
  });
  return verify(
    scalarTexts(p, node, next, isMap(c) ? col : col - 2).map((t) =>
      splice(p, node.range![0], node.range![1], t),
    ),
    want,
  );
}

export function renameKey(p: Parsed, path: Path, name: string): EditResult {
  const parent = path.slice(0, -1);
  const c = find(p, parent);
  const why = blocked(p, parent);
  if (why) return refuse(why);
  const i = isMap(c) ? indexIn(c as Collection, path.at(-1)!) : -1;
  if (i < 0) return refuse(CANNOT);
  const key = headOf((c as Collection).items[i]!) as Scalar;
  if (key.anchor) return refuse(CANNOT);
  if (name === String(key.value)) return { ok: true, parsed: p };
  if (indexIn(c as Collection, name) >= 0) return refuse(`"${name}" already exists.`);
  const next = typed(name, key.value);
  const want = expect(p, parent, (items) => ((items[i] as Tree)[0] = ['scalar', next]));
  return verify(
    scalarTexts(p, key, next, 0).map((t) => splice(p, key.range![0], key.range![1], t)),
    want,
  );
}

/** End of a node's text, without the trailing comment or blank lines. */
function endOf(src: string, item: Item): number {
  const node = valueOf(item) ?? headOf(item);
  if (isCollection(node) && !node.flow && node.items.length)
    return endOf(src, (node as Collection).items.at(-1)!);
  const [from, to] = node.range!;
  const isBlock = isScalar(node) && /^BLOCK/.test(node.type ?? '');
  if (!isBlock || /^[|>]\d*\+/.test(src.slice(from, to))) return to;
  return from + src.slice(from, to).replace(/\n\s*$/, '\n').length;
}

/** Start of the line after an item in a block collection. */
function lineAfter(src: string, item: Item): number {
  const end = endOf(src, item);
  if (src[end - 1] === '\n') return end;
  const nl = src.indexOf('\n', end);
  return nl < 0 ? src.length : nl + 1;
}

/** Start of an item's line, or `undefined` when something else comes first on that line. */
function lineStart(src: string, c: Collection, item: Item): number | undefined {
  const head = headOf(item).range![0];
  const start = src.lastIndexOf('\n', head - 1) + 1;
  return (isMap(c) ? /^ *$/ : /^ *- +$/).test(src.slice(start, head)) ? start : undefined;
}

/** True when only commas and spaces sit between the items of a flow collection. */
function plainGaps(src: string, c: Collection): boolean {
  let at = c.range![0] + 1;
  for (const item of c.items) {
    if (!/^[\s,]*$/.test(src.slice(at, headOf(item).range![0]))) return false;
    at = endOf(src, item);
  }
  return /^[\s,]*$/.test(src.slice(at, c.range![1] - 1));
}

const STYLE = { singleQuote: true, lineWidth: 0 } as const;

/** Adds `value` under `key`, or appends it to a sequence when `key` is `undefined`. */
export function add(
  p: Parsed,
  path: Path,
  key: string | number | undefined,
  value: NewValue,
): EditResult {
  const why = blocked(p, path);
  if (why) return refuse(why);
  const c = find(p, path) as Collection | Node | null | undefined;
  const entry: NewValue = key === undefined ? [value] : { [key]: value };
  if (c === undefined && path.length) return add(p, path.slice(0, -1), path.at(-1)!, entry);
  if (!isCollection(c) || !c.range || isMap(c) !== (key !== undefined)) return refuse(CANNOT);
  if (key !== undefined && c.items.some((it) => keyOf(it as Item) === String(key)))
    return refuse(`"${key}" already exists.`);

  const src = p.source;
  const items = (c as Collection).items;
  const want = expect(p, path, (list) => list.push((treeOf(entry) as Tree)[1]));
  if (c.flow) {
    const text = stringify(entry, { ...STYLE, collectionStyle: 'flow' }).trim();
    if (!items.length) return verify([splice(p, c.range[0], c.range[1], text)], want);
    const at = endOf(src, items.at(-1)!);
    return verify([splice(p, at, at, `, ${text.slice(1, -1).trim()}`)], want);
  }
  const first = headOf(items[0]!).range![0];
  const col = isMap(c)
    ? column(src, first)
    : /^ */.exec(src.slice(first - column(src, first)))![0].length;
  const pad = ' '.repeat(col);
  let at = lineAfter(src, items.at(-1)!);
  // Comments indented like the items belong to this collection, so the new item goes below them.
  for (let m; (m = /^( *)#.*(\n|$)/.exec(src.slice(at))) && m[1]!.length >= col;) at += m[0].length;
  const text = stringify(entry, STYLE).replace(/^(?=.)/gm, pad);
  return verify([splice(p, at, at, (src[at - 1] === '\n' ? '' : '\n') + text)], want);
}

/** Removes an item with the comment on its own line. Comment lines above it stay. */
export function remove(p: Parsed, path: Path): EditResult {
  const parent = path.slice(0, -1);
  const c = find(p, parent) as Collection;
  const i = isCollection(c) ? indexIn(c, path.at(-1)!) : -1;
  const why = blocked(p, path);
  if (why) return refuse(why);
  if (i < 0) return refuse(CANNOT);
  const item = c.items[i]!;
  if (hasAnchor(item)) return refuse('This part contains a YAML anchor that other parts can use.');

  const src = p.source;
  const want = expect(p, parent, (items) => items.splice(i, 1));
  const cut = (from: number, to: number, insert = '') =>
    verify([splice(p, from, to, insert)], want);
  const head = headOf(item).range![0];
  if (c.flow) {
    if (!plainGaps(src, c)) return refuse(CANNOT);
    if (c.items[i + 1]) return cut(head, headOf(c.items[i + 1]!).range![0]);
    if (i) return cut(endOf(src, c.items[i - 1]!), endOf(src, item));
    return cut(c.range![0], c.range![1], isMap(c) ? '{}' : '[]');
  }
  const start = lineStart(src, c, item);
  if (start === undefined) return refuse(CANNOT);
  const end = lineAfter(src, item);
  if (c.items.length > 1) return cut(start, end);
  // An empty block collection reads as null, so write the empty value beside the parent key.
  const above = find(p, parent.slice(0, -1)) as Collection;
  const owner = parent.length ? headOf(above.items[indexIn(above, parent.at(-1)!)]!) : undefined;
  const colon = owner && isMap(above) ? src.indexOf(':', owner.range![1]) + 1 : 0;
  if (!colon) return refuse(CANNOT);
  return cut(colon, end, ` ${isMap(c) ? '{}' : '[]'}${src.slice(colon, start)}`);
}

/** Swaps a sequence item with its neighbour. Comments directly above or beside it move too. */
export function move(p: Parsed, path: Path, delta: -1 | 1): EditResult {
  const parent = path.slice(0, -1);
  const c = find(p, parent) as Collection;
  const index = isCollection(c) ? indexIn(c, path.at(-1)!) : -1;
  const i = Math.min(index, index + delta);
  const why = blocked(p, path);
  if (why) return refuse(why);
  const [a, b] = [c?.items[i], c?.items[i + 1]];
  if (index < 0 || !a || !b) return refuse('This item cannot move further.');
  if (hasAnchor(a) || hasAnchor(b))
    return refuse('This part contains a YAML anchor that other parts can use.');

  const src = p.source;
  const want = expect(p, parent, (items) => items.splice(i, 2, items[i + 1], items[i]));
  const swap = (a0: number, a1: number, b0: number, b1: number) => {
    let first = src.slice(b0, b1);
    let second = src.slice(a0, a1);
    if (!c.flow && !first.endsWith('\n')) {
      first += '\n';
      second = second.replace(/\n$/, '');
    }
    return verify([splice(p, a0, b1, first + src.slice(a1, b0) + second)], want);
  };
  if (c.flow) {
    if (!plainGaps(src, c)) return refuse(CANNOT);
    return swap(headOf(a).range![0], endOf(src, a), headOf(b).range![0], endOf(src, b));
  }
  const starts = [a, b].map((item) => {
    let at = lineStart(src, c, item);
    if (at === undefined) return undefined;
    const pad = /^ */.exec(src.slice(at))![0];
    while (at > 0) {
      const prev: number = src.lastIndexOf('\n', at - 2) + 1;
      if (!src.startsWith(`${pad}#`, prev)) break;
      at = prev;
    }
    return at;
  });
  if (starts[0] === undefined || starts[1] === undefined) return refuse(CANNOT);
  return swap(starts[0], lineAfter(src, a), starts[1], lineAfter(src, b));
}
