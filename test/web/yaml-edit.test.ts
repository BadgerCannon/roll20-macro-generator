import { describe, expect, it } from 'vitest';
import {
  add,
  blocked,
  move,
  parse,
  remove,
  renameKey,
  setValue,
  type EditResult,
} from '../../src/web/yaml-edit';

const text = (r: EditResult) => {
  if (!r.ok) throw new Error(r.reason);
  return r.parsed.source;
};
const reason = (r: EditResult) => (r.ok ? undefined : r.reason);
const doc = (fields: string) =>
  `macros:\n  m:\n    fields:\n${fields.replace(/^(?=.)/gm, '      ')}`;
const F = ['macros', 'm', 'fields'];
const O = ['macros', 'm', 'choose', 'options'];
const options = (items: string) =>
  `macros:\n  m:\n    choose:\n      prompt: P\n      options:\n${items.replace(/^(?=.)/gm, '        ')}`;

const VALUES = [
  'plain',
  '${a} [[1d20 + @{x|y}]]',
  'a: b',
  'a #b',
  '#b',
  '@x',
  '&x',
  '*x',
  '[x',
  '{x}',
  '%x',
  '!x',
  '- x',
  '? x',
  '',
  ' ',
  ' lead',
  'trail ',
  '1',
  '007',
  'true',
  'null',
  '~',
  "it's",
  'say "hi"',
  'a, b',
  'back\\slash',
  'tab\there',
  'one\ntwo',
  'one\n\n  two: x\n',
  '\nlead',
  'end\n\n',
  '\u0007bell\u0085',
  '🎲 é',
  '---',
  'word '.repeat(60).trim(),
];

describe('setValue', () => {
  const styles = {
    plain: 'old # beside',
    single: "'old' # beside",
    double: '"old"',
    literal: '|- # beside\n  old\n  more',
    keep: '|+\n  old\n\n',
    folded: '>-\n  old\n  more',
    multilinePlain: 'old\n  more',
    empty: "''",
  };
  it.each(Object.entries(styles))('writes any text over a %s value', (_, old) => {
    const before = '# above\na: 1   # keep me\nx: ';
    const after = `\n\n# below\nb:   "z"\n`;
    const src = doc(before + old + after);
    for (const value of VALUES) {
      const r = setValue(parse(src), [...F, 'x'], value);
      const out = text(r);
      expect(parse(out).doc!.macros.m!.fields!).toEqual({ a: 1, x: value, b: 'z' });
      expect(out.startsWith(doc(before).trimEnd())).toBe(true);
      expect(out.endsWith(src.slice(src.indexOf('\n\n      # below')))).toBe(true);
      expect(out.includes('# beside')).toBe(old.includes('# beside'));
    }
  });

  it('writes any text inside a flow map and leaves its neighbours alone', () => {
    const src = options("- { label: STR,  value: '/r 1d20' }  # beside\n- {label: DEX}\n");
    for (const value of VALUES) {
      const out = text(setValue(parse(src), [...O, 0, 'value'], value));
      expect(parse(out).doc!.macros.m!.choose!.options![0]).toEqual({ label: 'STR', value });
      expect(out).toContain('- { label: STR,  value: ');
      expect(out.endsWith(' }  # beside\n        - {label: DEX}\n')).toBe(true);
    }
  });

  it('keeps the quoting and wrapping style', () => {
    const set = (old: string, value: string) =>
      text(setValue(parse(doc(`x: ${old}\n`)), [...F, 'x'], value));
    expect(set("'a'", 'b')).toBe(doc("x: 'b'\n"));
    expect(set('"a"', 'b')).toBe(doc('x: "b"\n'));
    expect(set('|-\n  a', 'b\nc')).toBe(doc('x: |-\n  b\n  c\n'));
    expect(set('>-\n  a', 'b\nc')).toBe(doc('x: >-\n  b\n\n  c\n'));
  });

  it('keeps a number a number only while the text spells one, and strings as strings', () => {
    const set = (old: string, value: string) =>
      parse(text(setValue(parse(doc(`x: ${old}\n`)), [...F, 'x'], value))).doc!.macros.m!.fields!.x;
    expect(set('1', '2')).toBe(2);
    expect(set('1', '02')).toBe('02');
    expect(set('1', 'true')).toBe('true');
    expect(set('true', 'false')).toBe(false);
    expect(set("'1'", '2')).toBe('2');
    expect(set('one', '2')).toBe('2');
  });

  it('writes null, and adds missing keys and parents', () => {
    const src = 'macros:\n  m:\n    template: default # t\n  n: { body: hi }\n';
    const title = text(setValue(parse(src), [...F, 'title'], 'a: b'));
    expect(title).toBe(
      "macros:\n  m:\n    template: default # t\n    fields:\n      title: 'a: b'\n  n: { body: hi }\n",
    );
    expect(text(setValue(parse(title), [...F, 'title'], null))).toContain('title: null\n');
    expect(text(setValue(parse(src), ['macros', 'n', 'text'], 'x, y'))).toContain(
      "n: { body: hi, text: 'x, y' }",
    );
  });

  it('refuses a value the schema rejects', () => {
    const src = options('- for: { level: 1..9 }\n');
    expect(reason(setValue(parse(src), [...O, 0, 'for', 'level'], 'lots'))).toMatch(/Not a valid/);
  });
});

describe('structure edits', () => {
  const src = options(
    '# first\n- label: A # a\n  value: |\n    x\n\n    y\n\n# about B\n- { label: B, value: 1 } # b\n\n# loose\n\n- separator: true\n- label: C',
  );

  it('reorders with comments attached to their items', () => {
    const down = text(move(parse(src), [...O, 0], 1));
    expect(down).toBe(
      options(
        '# about B\n- { label: B, value: 1 } # b\n\n# first\n- label: A # a\n  value: |\n    x\n\n    y\n\n# loose\n\n- separator: true\n- label: C',
      ),
    );
    expect(text(move(parse(down), [...O, 1], -1))).toBe(src);
    const last = text(move(parse(src), [...O, 3], -1));
    expect(last.endsWith('- label: C\n        - separator: true')).toBe(true);
    expect(reason(move(parse(src), [...O, 3], 1))).toMatch(/cannot move/);
  });

  it('removes an item and keeps the comment lines around it', () => {
    expect(text(remove(parse(src), [...O, 1]))).toBe(
      src.replace('        - { label: B, value: 1 } # b\n', ''),
    );
    const only = doc('# why\na: 1 # beside\n# end\n').replace('fields:', 'fields: # own');
    expect(text(remove(parse(only), [...F, 'a']))).toBe(
      'macros:\n  m:\n    fields: {} # own\n      # why\n      # end\n',
    );
  });

  it('appends below comments that belong to the list, with or without a final newline', () => {
    const out = text(add(parse(src), O, undefined, { label: 'D', value: '' }));
    expect(out).toBe(`${src}\n        - label: D\n          value: ''\n`);
    const tail = doc('a: 1\n# tail\n') + '  # next\n  n: { body: x }\n';
    expect(text(add(parse(tail), F, 'b', 'x'))).toBe(
      doc('a: 1\n# tail\nb: x\n') + '  # next\n  n: { body: x }\n',
    );
    expect(reason(add(parse(tail), F, 'a', 'x'))).toMatch(/already exists/);
  });

  it('edits flow collections, and refuses to move or remove around comments in them', () => {
    const flow = options('').replace(
      'options:\n',
      'options: [{ label: A }, { label: B, value: 1 }]\n',
    );
    expect(text(move(parse(flow), [...O, 0], 1))).toContain(
      '[{ label: B, value: 1 }, { label: A }]',
    );
    expect(text(remove(parse(flow), [...O, 0]))).toContain('options: [{ label: B, value: 1 }]');
    expect(text(remove(parse(flow), [...O, 1, 'value']))).toContain('{ label: B }]');
    const none = text(remove(parse(text(remove(parse(flow), [...O, 0]))), [...O, 0]));
    expect(none).toContain('options: []');
    expect(text(add(parse(none), O, undefined, { label: 'N, 1' }))).toContain(
      "[ { label: 'N, 1' } ]",
    );
    const noted = flow.replace('A }, ', 'A }, # note\n          ');
    expect(reason(move(parse(noted), [...O, 0], 1))).toMatch(/Edit it in YAML/);
    expect(reason(remove(parse(noted), [...O, 0]))).toMatch(/Edit it in YAML/);
  });

  it('renames a key in place and refuses a duplicate', () => {
    const fields = parse(doc('a: 1 # x\nb: 2\n'));
    expect(text(renameKey(fields, [...F, 'a'], '@{x}: y'))).toBe(doc("'@{x}: y': 1 # x\nb: 2\n"));
    expect(reason(renameKey(fields, [...F, 'a'], 'b'))).toMatch(/already exists/);
  });
});

describe('shared YAML', () => {
  const src = `macros:
  m:
    fields: &shared
      title: &t Hi
      rollname: *t
  n:
    fields: *shared
  o:
    fields: { <<: 1, a: 2 }
    choose:
      prompt: P
      options:
        - { label: &l A }
        - { label: *l }
`;
  it('refuses edits that could reach other parts', () => {
    const p = parse(src);
    expect(p.doc).toBeDefined();
    expect(blocked(p, [...F, 'title'])).toMatch(/anchor &shared/);
    expect(reason(setValue(p, [...F, 'title'], 'x'))).toMatch(/anchor/);
    expect(reason(setValue(p, ['macros', 'n', 'fields', 'title'], 'x'))).toMatch(/alias/);
    expect(reason(add(p, ['macros', 'n', 'fields'], 'new', 'x'))).toMatch(/alias/);
    expect(reason(setValue(p, ['macros', 'o', 'fields', 'a'], 'x'))).toMatch(/merge key/);
    const options = ['macros', 'o', 'choose', 'options'];
    expect(reason(remove(p, [...options, 0]))).toMatch(/anchor/);
    expect(reason(move(p, [...options, 1], -1))).toMatch(/anchor/);
    expect(reason(setValue(p, [...options, 1, 'label'], 'x'))).toMatch(/alias/);
  });
});
