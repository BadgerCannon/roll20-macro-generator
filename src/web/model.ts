import { resolveMacro } from '../core/expand';
import type {
  Button,
  Choose,
  Document,
  FieldValue,
  Macro,
  Option,
  OptionPatch,
} from '../core/schema';
import type { Path } from './yaml-edit';

/** Read-only views of the DSL document for the visual editors. */

export interface FieldEntry {
  key: string;
  value: FieldValue;
  /** Where an edit is written. For an inherited field this path does not exist yet. */
  path: Path;
  /** The ancestor macro that also has this field. */
  from?: string;
  /** Set in this macro (or option), not only inherited. */
  own: boolean;
}

const own = <T>(o: Record<string, T> | undefined, k: string): T | undefined =>
  o && Object.hasOwn(o, k) ? o[k] : undefined;

/** The nearest ancestor of `name` for which `has` is true. */
export function ancestorWith(
  doc: Document,
  name: string,
  has: (m: Macro) => boolean,
): string | undefined {
  const seen = new Set([name]);
  let at = own(doc.macros, name)?.extends;
  while (at !== undefined && !seen.has(at)) {
    seen.add(at);
    const m = own(doc.macros, at);
    if (!m) return undefined;
    if (has(m)) return at;
    at = m.extends;
  }
  return undefined;
}

export function optionFields(fields: Record<string, FieldValue> = {}, path: Path): FieldEntry[] {
  return Object.entries(fields).map(([key, value]) => ({
    key,
    value,
    path: [...path, 'fields', key],
    own: true,
  }));
}

/** Fields in output order, with the ones this macro removes (`null`) kept in the list. */
export function macroFields(doc: Document, name: string): FieldEntry[] {
  const m = doc.macros[name]!;
  const parent = (m.extends && resolveMacro(doc, m.extends).fields) || {};
  const mine = m.fields ?? {};
  return Object.keys({ ...parent, ...mine }).map((key) => {
    const isOwn = Object.hasOwn(mine, key);
    const from = Object.hasOwn(parent, key)
      ? ancestorWith(doc, name, (a) => own(a.fields, key) !== undefined)
      : undefined;
    return {
      key,
      value: (isOwn ? mine : parent)[key]!,
      path: ['macros', name, 'fields', key],
      own: isOwn,
      ...(from && { from }),
    };
  });
}

/**
 * Fields that `5eDefault` draws, in card order: the label it prints, then the fields that must be
 * set for it to appear (`a|b` means either). kb: roll-templates.md "5eDefault layout"
 */
const ROLL_TYPE = 'noadvroll|showadvroll|rollhasadv|rollhasdisadv';
export const FIFTH: Record<string, [label: string, ...needs: string[]]> = {
  title: [''],
  subheader: [''],
  subheaderright: ['', 'subheader'],
  subheader2: [''],
  subheaderright2: ['', 'subheader2'],
  character_name: ['', 'emote'],
  emote: [''],
  attack: ['Attack'],
  attackadv: ['Attack (adv)', 'attack'],
  damage: ['Damage'],
  critdamage: ['Crit', 'attack|attackadv'],
  spellgainedfrom: ['Class', 'spellshowinfoblock'],
  spellcomponents: ['Comp.', 'spellshowinfoblock'],
  spellcasttime: ['Cast Time', 'spellshowinfoblock'],
  spellduration: ['Duration', 'spellshowinfoblock'],
  spelltarget: ['Target/AoE', 'spellshowinfoblock'],
  spellrange: ['Range', 'spellshowinfoblock'],
  spellattack: ['Attack', 'spellshowattack'],
  spellattackadv: ['Attack (adv)', 'spellshowattack', 'spellshowattackadv'],
  spellsavedc: ['Save DC', 'spellshowsavethrow'],
  spellsavestat: ['Save', 'spellshowsavethrow'],
  spellhealing: ['Healing', 'spellshowhealing'],
  spelldamage: ['Damage', 'spellshowdamage'],
  spellcritdamage: ['Crit', 'spellcancrit', 'spellshowattack', 'spellattack|spellattackadv'],
  spelleffect: ['Effect', 'spellshoweffects'],
  spellsavesuccess: ['Save success', 'spellshowsavethrow'],
  spelldescription: ['Spell Description', 'spellshowdesc'],
  spellhigherlevel: ['At Higher Levels', 'spellshowhigherlvl'],
  ...Object.fromEntries(
    ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'].flatMap(
      (stat): [string, [string, string]][] => {
        const label = stat.slice(0, 3).toUpperCase();
        return [
          [`npc_${stat}`, [label, 'npccorestats']],
          [`npc_${stat}_mod`, [`${label} mod`, 'npccorestats']],
        ];
      },
    ),
  ),
  npc_damage_resistance: ['Dmg Resistance', 'npctraits'],
  npc_damage_vulnerability: ['Dmg Vuln.', 'npctraits'],
  npc_damage_immunity: ['Dmg Immunity', 'npctraits'],
  npc_condition_immunity: ['Condition Immunity', 'npctraits'],
  npc_traits: ['Other Traits', 'npctraits'],
  npc_multiattack: ['Multi Attack', 'npcaction', 'npc_showmultiattack'],
  npc_action_description: ['Desc.', 'npcaction'],
  npc_action_effect: ['Effect', 'npcaction'],
  freetextname: ['', 'freetext'],
  freetext: [''],
  rollname: ['', 'roll|simple'],
  roll: [''],
  rolladv: ['', 'roll'],
  roll1: ['', 'simple', ROLL_TYPE],
  roll2: ['', 'simple', 'showadvroll|rollhasadv|rollhasdisadv'],
  weapondamage: ['Damage', 'simple'],
  weaponcritdamage: ['Crit', 'simple', 'weapon', 'roll1|roll2', ROLL_TYPE],
  math: ['Math', 'simple'],
  ...Object.fromEntries(
    [1, 2, 3, 4, 5].flatMap((n): [string, [string, ...string[]]][] => [
      [`mattack${n}`, [`Attack${n}`, 'multiattack']],
      [`mattack${n}adv`, [`Attack${n} (adv)`, 'multiattack', `mattack${n}`]],
      [`mdamage${n}`, [`Damage${n}`, 'multiattack']],
      [`mcritdamage${n}`, [`Crit${n}`, 'multiattack', `mattack${n}|mattack${n}adv`]],
    ]),
  ),
};

/** Fields that only switch parts of `5eDefault` on. */
const FIFTH_SWITCH =
  /^(weapon|spell|ability|save|deathsave|simple|noadvroll|showadvroll|rollhas(dis)?adv|spellshow(infoblock|attack|attackadv|savethrow|healing|damage|effects|desc|higherlvl)|spellcancrit|showclassactions|outputall|debug|multiattack|npc(corestats|traits|action|_showmultiattack))$/;

/** Whether `outputall`, `showclassactions` or `debug` prints the field as a generic row. */
function caught(key: string, set: ReadonlySet<string>): boolean {
  if (set.has('debug')) return true;
  if (
    set.has('outputall') &&
    !/^(outputall|title|subheader(right)?2?|emote|weapon|spell|ability|save|deathsave)$/.test(key)
  )
    return true;
  return (
    set.has('showclassactions') &&
    (/^(npc|freetext|m(attack|(crit)?damage)[1-5]|multiattack$|outputall$)/.test(key) ||
      !(Object.hasOwn(FIFTH, key) || FIFTH_SWITCH.test(key)))
  );
}

/** Where `5eDefault` puts a field, given all the fields that are set. */
export function fifthPlace(
  key: string,
  set: ReadonlySet<string>,
): 'card' | 'other' | 'switch' | { hidden: string } {
  const slot = Object.hasOwn(FIFTH, key) ? FIFTH[key] : undefined;
  const missing = slot?.slice(1).filter((need) => !need.split('|').some((k) => set.has(k)));
  if (missing?.length === 0) return 'card';
  if (caught(key, set)) return 'other';
  if (FIFTH_SWITCH.test(key)) return 'switch';
  if (!missing) return { hidden: 'not a 5eDefault field' };
  return { hidden: `needs ${missing.map((m) => m.replaceAll('|', ' or ')).join(' and ')}` };
}

export type FlowKind =
  | 'macro'
  | 'extends'
  | 'query'
  | 'choose'
  | 'option'
  | 'loop'
  | 'override'
  | 'separator'
  | 'button';

export interface FlowNode {
  id: string;
  kind: FlowKind;
  title: string;
  detail: string;
  path: Path;
  /** Set when the node belongs to an ancestor macro. */
  from?: string;
  children: FlowNode[];
}

/** A share link can hold a huge document; drawing it all would freeze the page. */
export const MAX_NODES = 500;

export const nodeId = (path: Path, kind: FlowKind) => JSON.stringify([kind, ...path]);

export function flowTree(doc: Document, name: string): FlowNode {
  const macro = resolveMacro(doc, name);
  let count = 0;

  const node = (
    kind: FlowKind,
    path: Path,
    title: string,
    detail: string,
    from: string | undefined,
    children: FlowNode[] = [],
  ): FlowNode => {
    if (++count > MAX_NODES)
      throw new Error(`This macro has more than ${MAX_NODES} steps to draw.`);
    return { id: nodeId(path, kind), kind, title, detail, path, children, ...(from && { from }) };
  };

  const buttonNode = (b: Button, path: Path, from?: string) => {
    const [kind, target] =
      Object.entries(b).find(([k, v]) => k !== 'label' && v !== undefined) ?? [];
    return node('button', path, b.label, kind ? `${kind}: ${target}` : 'no target', from);
  };

  const fieldNodes = (fields: FieldEntry[], from?: string): FlowNode[] =>
    fields.flatMap(({ key, value, path, own: isOwn, from: parent }) => {
      const owner = isOwn ? from : parent;
      const at = isOwn || !parent ? path : ['macros', parent, 'fields', key];
      if (!value || typeof value !== 'object') return [];
      if ('choose' in value) return [chooseNode(value.choose, [...at, 'choose'], owner, key)];
      if ('button' in value) return [buttonNode(value.button, [...at, 'button'], owner)];
      return value.buttons.map((b, i) => buttonNode(b, [...at, 'buttons', i], owner));
    });

  /** The generator ignores the fields of an option that has a `value`. */
  const patchNodes = (o: OptionPatch, path: Path, from?: string) =>
    o.value === undefined ? fieldNodes(optionFields(o.fields, path), from) : [];

  const loopNode = (l: Partial<Choose>, path: Path, from?: string) => {
    const overrides = Object.entries(l.overrides ?? {}).map(([k, o]) => {
      const at = [...path, 'overrides', k];
      return node(
        'override',
        at,
        `When ${k}`,
        summary(o),
        from,
        l.value === undefined ? patchNodes(o, at, from) : [],
      );
    });
    const [variable, spec] = Object.entries(l.for ?? {})[0] ?? ['?', ''];
    return node(
      'loop',
      path,
      String(l.label ?? `\${${variable}}`),
      `${variable}: ${Array.isArray(spec) ? spec.join(', ') : spec}`,
      from,
      [...patchNodes(l, path, from), ...overrides],
    );
  };

  const optionNode = (o: Option, path: Path, from?: string) => {
    if ('separator' in o)
      return node('separator', path, o.separator === true ? '———' : o.separator, '', from);
    if ('for' in o) return loopNode(o, path, from);
    return node('option', path, String(o.label), summary(o), from, patchNodes(o, path, from));
  };

  function chooseNode(c: Choose, path: Path, from?: string, field?: string): FlowNode {
    const children = (c.options ?? []).map((o, i) => optionNode(o, [...path, 'options', i], from));
    if (c.for) children.push(loopNode(c, path, from));
    return node('choose', path, c.prompt, field ? `in field ${field}` : '', from, children);
  }

  const base: Path = ['macros', name];
  const children: FlowNode[] = [];
  if (macro !== doc.macros[name]) {
    const parent = doc.macros[name]!.extends!;
    children.push(
      node('extends', [...base, 'extends'], parent, 'fields, vars and queries', undefined),
    );
  }
  for (const [key, q] of Object.entries(macro.queries ?? {})) {
    const from =
      own(doc.macros[name]!.queries, key) !== undefined
        ? undefined
        : ancestorWith(doc, name, (m) => own(m.queries, key) !== undefined);
    children.push(
      node(
        'query',
        ['macros', from ?? name, 'queries', key],
        typeof q === 'string' ? q : q.prompt,
        `\${${key}}`,
        from,
      ),
    );
  }
  children.push(...fieldNodes(macroFields(doc, name)));
  if (macro.choose) {
    const from = doc.macros[name]!.choose
      ? undefined
      : ancestorWith(doc, name, (m) => m.choose !== undefined);
    children.push(chooseNode(macro.choose, ['macros', from ?? name, 'choose'], from));
  }
  return node(
    'macro',
    base,
    name,
    macro.template ? `template: ${macro.template}` : '',
    undefined,
    children,
  );
}

function summary(o: OptionPatch): string {
  if (o.value !== undefined) return String(o.value);
  const n = Object.keys(o.fields ?? {}).length;
  return [n ? `${n} field${n === 1 ? '' : 's'}` : '', o.text ?? ''].filter(Boolean).join(' · ');
}

const MAX_PREVIEW = 5000;

/** Fills in simple `${var}` references for display. Queries, rolls and loop values stay as written. */
export function preview(doc: Document, macro: Macro, text: string): string {
  let budget = 200;
  const fill = (s: string, depth: number): string =>
    s.replace(/(?<!\$)\$\{\s*([\w-]+)\s*\}/g, (raw, id: string) => {
      const v = own(macro.vars, id) ?? own(doc.vars, id);
      if (v === undefined || --budget < 0) return raw;
      return depth ? fill(String(v), depth - 1) : String(v);
    });
  return fill(text, 5).slice(0, MAX_PREVIEW);
}
