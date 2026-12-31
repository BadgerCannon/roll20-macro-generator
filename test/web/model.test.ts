import { expect, it } from 'vitest';
import {
  fifthPlace,
  flowTree,
  macroFields,
  MAX_NODES,
  preview,
  type FlowNode,
} from '../../src/web/model';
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
  valued:
    extends: base
    queries: { bonus: '' }
    choose:
      prompt: P
      options:
        - { label: A, value: 1, fields: &menu { menu: { buttons: [{ label: Go, macro: x }] } } }
        - for: { n: [1, 2] }
          fields: *menu
          overrides: { 1: { value: 0, fields: *menu }, 2: { fields: *menu } }
        - for: { m: [1] }
          value: ''
          fields: *menu
          overrides: { 1: { fields: *menu } }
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

const outline = (n: FlowNode): string =>
  `${n.kind}:${n.title}${n.children.length ? `(${n.children.map(outline).join(' ')})` : ''}`;

it('draws every step, and points inherited ones at the macro that holds them', () => {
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

it('leaves out fields that the generator ignores because of a value', () => {
  expect(outline(flowTree(doc, 'valued').children.at(-1)!)).toBe(
    'choose:P(option:A loop:${n}(button:Go override:When 1 override:When 2(button:Go)) loop:${m}(override:When 1))',
  );
});

it('keeps an empty query override in the child', () => {
  const query = flowTree(doc, 'valued').children.find((n) => n.kind === 'query')!;
  expect(query).toMatchObject({ title: '', path: ['macros', 'valued', 'queries', 'bonus'] });
  expect(query.from).toBeUndefined();
});

it('places 5eDefault fields by the switches that are set', () => {
  const place = (key: string, ...set: string[]) => fifthPlace(key, new Set([key, ...set]));
  expect(place('title')).toBe('card');
  expect(place('spellshowdesc')).toBe('switch');
  expect(place('roll2', 'simple', 'noadvroll')).toEqual({
    hidden: 'needs showadvroll or rollhasadv or rollhasdisadv',
  });
  expect(place('roll2', 'simple', 'rollhasadv')).toBe('card');
  expect(place('weaponcritdamage')).toEqual({
    hidden:
      'needs simple and weapon and roll1 or roll2 and noadvroll or showadvroll or rollhasadv or rollhasdisadv',
  });
  expect(place('npc_wisdom_mod', 'npccorestats')).toBe('card');
  expect(place('npc_multiattack', 'npcaction')).toEqual({ hidden: 'needs npc_showmultiattack' });
  expect(place('mcritdamage5', 'multiattack', 'mattack4')).toEqual({
    hidden: 'needs mattack5 or mattack5adv',
  });
  expect(place('Damage')).toEqual({ hidden: 'not a 5eDefault field' });
  expect(place('spellshowdescc')).toEqual({ hidden: 'not a 5eDefault field' });
});

it('places 5eDefault fields that a catch-all switch prints as rows', () => {
  const place = (key: string, ...set: string[]) => fifthPlace(key, new Set([key, ...set]));
  expect(place('Damage', 'showclassactions')).toBe('other');
  expect(place('npc_traits', 'showclassactions')).toBe('other');
  expect(place('character_name', 'showclassactions')).toEqual({ hidden: 'needs emote' });
  expect(place('character_name', 'outputall')).toBe('other');
  expect(place('simple', 'outputall')).toBe('other');
  expect(place('weapon', 'outputall')).toBe('switch');
  expect(place('subheaderright', 'outputall')).toEqual({ hidden: 'needs subheader' });
  expect(place('damage', 'outputall')).toBe('card');
});

it('previews vars, leaves unknown names, and stops on a cycle', () => {
  const show = (s: string) => preview(doc, doc.macros.base!, s);
  expect(show('${who} ${level} $${who}')).toBe('Bron ${level} $${who}');
  expect(show('${self}')).toContain('${self}!');
});
