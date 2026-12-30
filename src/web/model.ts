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

  const loopNode = (l: Partial<Choose>, path: Path, from?: string) => {
    const overrides = Object.entries(l.overrides ?? {}).map(([k, o]) => {
      const at = [...path, 'overrides', k];
      return node(
        'override',
        at,
        `When ${k}`,
        summary(o),
        from,
        fieldNodes(optionFields(o.fields, at), from),
      );
    });
    const [variable, spec] = Object.entries(l.for ?? {})[0] ?? ['?', ''];
    return node(
      'loop',
      path,
      String(l.label ?? `\${${variable}}`),
      `${variable}: ${Array.isArray(spec) ? spec.join(', ') : spec}`,
      from,
      [...fieldNodes(optionFields(l.fields, path), from), ...overrides],
    );
  };

  const optionNode = (o: Option, path: Path, from?: string) => {
    if ('separator' in o)
      return node('separator', path, o.separator === true ? '———' : o.separator, '', from);
    if ('for' in o) return loopNode(o, path, from);
    return node(
      'option',
      path,
      String(o.label),
      summary(o),
      from,
      fieldNodes(optionFields(o.fields, path), from),
    );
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
    const from = own(doc.macros[name]!.queries, key)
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
