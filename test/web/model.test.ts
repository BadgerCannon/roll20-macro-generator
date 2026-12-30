import { expect, it } from 'vitest';
import { flowTree, macroFields, MAX_NODES, preview, type FlowNode } from '../../src/web/model';
import { parse } from '../../src/web/yaml-edit';

const doc = parse(`vars: { who: Bron, self: '\${self}!' }
macros:
  base:
    queries: { bonus: Bonus }
    fields: { title: T, sub: S, menu: { buttons: [{ label: Go, macro: x }] } }
    choose:
      prompt: P
      options:
        - label: A
          fields: { inner: { choose: { prompt: Q, options: [{ label: B }] } } }
        - separator: true
        - for: { n: [1, 2] }
          overrides: { 2: { text: hi } }
  child:
    extends: base
    fields: { title: null, sub: Mine, extra: 1 }
  huge:
    choose: { prompt: P, options: [${'{ label: x }, '.repeat(MAX_NODES)}] }
`).doc!;

it('lists fields with where they come from', () => {
  expect(macroFields(doc, 'child').map(({ key, own, from }) => [key, own, from])).toEqual([
    ['title', true, 'base'],
    ['sub', true, 'base'],
    ['menu', false, 'base'],
    ['extra', true, undefined],
  ]);
});

it('draws every step, and points inherited ones at the macro that holds them', () => {
  const outline = (n: FlowNode): string =>
    `${n.kind}:${n.title}${n.children.length ? `(${n.children.map(outline).join(' ')})` : ''}`;
  const steps =
    'query:Bonus button:Go choose:P(option:A(choose:Q(option:B)) separator:——— loop:${n}(override:When 2))';
  expect(outline(flowTree(doc, 'base'))).toBe(`macro:base(${steps})`);
  const child = flowTree(doc, 'child');
  expect(outline(child)).toBe(`macro:child(extends:base ${steps})`);
  for (const n of child.children.slice(1)) {
    expect(n.from).toBe('base');
    expect(n.path.slice(0, 2)).toEqual(['macros', 'base']);
  }
  expect(() => flowTree(doc, 'huge')).toThrow(/more than/);
});

it('previews vars, leaves unknown names, and stops on a cycle', () => {
  const show = (s: string) => preview(doc, doc.macros.base!, s);
  expect(show('${who} ${level} $${who}')).toBe('Bron ${level} $${who}');
  expect(show('${self}')).toContain('${self}!');
});
