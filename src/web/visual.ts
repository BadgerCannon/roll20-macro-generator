import { chatPrefix, resolveMacro } from '../core/expand';
import { KNOWN_FIELDS, type Choose, type FieldValue, type OptionPatch } from '../core/schema';
import { el } from './dom';
import {
  ancestorWith,
  flowTree,
  macroFields,
  nodeId,
  optionFields,
  preview,
  type FieldEntry,
  type FlowKind,
  type FlowNode,
  FIFTH,
  fifthPlace,
} from './model';
import {
  add,
  blocked,
  move,
  offsetOf,
  parse,
  remove,
  renameKey,
  setValue,
  type EditResult,
  type Parsed,
  type Path,
} from './yaml-edit';

export type Mode = 'yaml' | 'card' | 'flow';

/** The text editor, which holds the only copy of the document. */
export interface Host {
  source(): string;
  /** Replaces the text. `typing` lets quick edits share one undo step. */
  apply(text: string, typing: boolean): void;
  goTo(pos: number): void;
  undo(): void;
  redo(): void;
}

type Loaded = Parsed & { doc: NonNullable<Parsed['doc']> };

const KIND: Record<FlowKind, string> = {
  macro: 'Macro',
  extends: 'Extends',
  query: 'Query',
  choose: 'Choose',
  option: 'Option',
  loop: 'Loop',
  override: 'Override',
  separator: 'Separator',
  button: 'Button',
};

/** Header fields of `5eDefault`, line by line. */
const HEAD = [['title'], ['subheader', 'subheaderright'], ['subheader2', 'subheaderright2']];
/** Header colors of `5eDefault`; the first one that is set wins. */
const HEAD_COLOR = ['deathsave', 'save', 'ability', 'spell', 'weapon'];
const ROLL = ['rollname', 'roll', 'rolladv', 'roll1', 'roll2'];
const PROSE = /^(character_name|emote|freetext(name)?|spell(effect|description|higherlevel))$/;

const editId = (path: Path) => `edit:${JSON.stringify(path)}`;
const showId = (path: Path) => `show:${JSON.stringify(path)}`;
const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function createVisual(root: HTMLElement, host: Host) {
  let mode: Mode = 'yaml';
  let macro = '';
  let selected = '';
  /** `data-id` of the card text that is open for editing. */
  let open = '';
  const picks = new Map<string, string>();
  let p: Loaded;
  let applying = false;
  let pointerDown = false;
  /** A rename changed paths that the controls on screen still hold. */
  let stale = false;
  let redrawCanvas = () => {};

  // -------------------------------------------------------------------------------------------
  // Shell

  const button = (id: string, text: string, onClick: () => void, label = text) => {
    const b = el('button', { type: 'button', ariaLabel: label }, text);
    b.dataset.id = id;
    b.addEventListener('click', onClick);
    return b;
  };

  const picker = el('select', { ariaLabel: 'Macro' });
  picker.addEventListener('change', () => openMacro(picker.value));
  const notice = el('p', { className: 'notice', role: 'status' });
  const body = el('div', { className: 'visual-body' });
  const undo = button('undo', 'Undo', () => host.undo());
  const redo = button('redo', 'Redo', () => host.redo());
  root.append(el('div', { className: 'visual-bar' }, picker, undo, redo), notice, body);

  root.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.target instanceof HTMLInputElement) return;
    const key = e.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    e.preventDefault();
    if (key === 'y' || e.shiftKey) host.redo();
    else host.undo();
  });
  body.addEventListener(
    'click',
    (e) => {
      const id = (e.target as Element).closest<HTMLElement>('[data-id]')?.dataset.id;
      if (!stale || !id) return;
      e.stopPropagation();
      render();
      body.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)?.click();
    },
    true,
  );
  document.addEventListener('pointerdown', () => (pointerDown = true), true);
  for (const type of ['pointerup', 'pointercancel'])
    document.addEventListener(type, () => (pointerDown = false), true);

  /** Runs `fn` after the current click: a redraw between press and release would lose the click. */
  function afterClick(fn: () => void) {
    if (!pointerDown) return void setTimeout(fn);
    const stop = new AbortController();
    const run = () => {
      stop.abort();
      setTimeout(fn);
    };
    for (const type of ['pointerup', 'pointercancel'])
      document.addEventListener(type, run, { signal: stop.signal });
  }

  function openMacro(name: string) {
    macro = name;
    selected = open = notice.textContent = '';
    render();
  }

  function apply(next: Parsed, typing: boolean) {
    p = next as Loaded;
    applying = true;
    try {
      host.apply(next.source, typing);
    } finally {
      applying = false;
    }
  }

  /** Runs an edit against the text on screen; `focus` is the `data-id` to focus afterwards. */
  function commit(edit: (p: Loaded) => EditResult, focus?: string, then?: () => void) {
    if (host.source() !== p.source) {
      render();
      return void (notice.textContent = 'The YAML changed, so nothing was edited. Try again.');
    }
    const r = edit(p);
    notice.textContent = r.ok ? '' : r.reason;
    if (!r.ok) return;
    apply(r.parsed, false);
    then?.();
    render(focus);
  }

  const yamlLink = (path: Path) =>
    button(`yaml:${JSON.stringify(path)}`, 'Edit in YAML', () => host.goTo(offsetOf(p, path)));

  function problem(message: string, pos: number, title: string): HTMLElement {
    return el(
      'div',
      { className: 'problem' },
      el('p', {}, el('strong', {}, title)),
      el('p', {}, message),
      button('yaml', 'Edit in YAML', () => host.goTo(pos)),
    );
  }

  function draw(): HTMLElement {
    let next: Parsed;
    try {
      next = parse(host.source());
    } catch (e) {
      return problem((e as Error).message, 0, 'This view needs valid YAML.');
    }
    const { doc } = next;
    picker.disabled = !doc;
    if (!doc) {
      const d = next.diagnostics.find((x) => x.severity === 'error');
      const where = d?.line === undefined ? '' : ` (line ${d.line})`;
      return problem(`${d?.message}${where}`, d?.from ?? 0, 'This view needs valid YAML.');
    }
    p = next as Loaded;
    const names = Object.keys(doc.macros);
    if (!names.includes(macro)) macro = names[0] ?? '';
    picker.replaceChildren(
      ...names.map((n) => el('option', { value: n, selected: n === macro }, n)),
    );
    if (!names.length)
      return problem('Add a macro under `macros:` to see it here.', 0, 'No macros yet.');
    try {
      return mode === 'card' ? card() : flow();
    } catch (e) {
      const pos = offsetOf(p, ['macros', macro]);
      return problem((e as Error).message, pos, 'This macro cannot be shown.');
    }
  }

  function render(focus?: string) {
    stale = false;
    if (mode === 'yaml') return;
    const active = document.activeElement as HTMLElement | null;
    const inside = body.contains(active);
    const id = focus ?? (inside ? active!.dataset.id : undefined);
    const caret =
      inside && active instanceof HTMLTextAreaElement
        ? ([active.selectionStart, active.selectionEnd] as const)
        : undefined;
    const scroll = [body, body.querySelector('.flow-canvas')].map((n) => [
      n?.scrollLeft ?? 0,
      n?.scrollTop ?? 0,
    ]);
    redrawCanvas = () => {};
    body.replaceChildren(draw());
    for (const area of body.querySelectorAll('textarea')) grow(area);
    [body, body.querySelector('.flow-canvas')].forEach((n, i) =>
      n?.scrollTo(scroll[i]![0]!, scroll[i]![1]!),
    );
    if (id === undefined) return;
    const target = body.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
    if (!target || target.matches(':disabled')) {
      (body.querySelector<HTMLElement>('.node[aria-pressed="true"]') ?? picker).focus();
      return;
    }
    target.focus();
    if (caret && !focus) (target as HTMLTextAreaElement).setSelectionRange?.(...caret);
  }

  // -------------------------------------------------------------------------------------------
  // Text editing, shared by both views

  function grow(area: HTMLTextAreaElement) {
    area.style.height = 'auto';
    area.style.height = `${area.scrollHeight + 2}px`;
  }

  /** Edits one value as raw DSL text. Each keystroke goes straight to the YAML. */
  function control(path: Path, label: string, value: FieldValue | undefined): HTMLElement {
    const text = String(value ?? '');
    const area = el('textarea', { rows: 1, value: text, ariaLabel: label, spellcheck: false });
    area.dataset.id = editId(path);
    const why =
      blocked(p, path) ??
      (area.value === text ? undefined : 'This text holds characters that a text box changes.');
    if (why) return locked(text, why, path);

    // Working from the text as it was on focus keeps the value's type and quoting while the
    // box is, for a moment, empty or half typed.
    let base = p;
    let changed = false;
    area.addEventListener('focus', () => (base = p));
    const input = () => {
      grow(area);
      if (host.source() !== p.source) return render();
      const untouched = value === undefined && area.value === '';
      const r: EditResult = untouched
        ? { ok: true, parsed: base }
        : setValue(base, path, area.value);
      notice.textContent = r.ok ? '' : r.reason;
      area.ariaInvalid = String(!r.ok);
      if (!r.ok) return;
      changed = true;
      apply(r.parsed, true);
      redrawCanvas();
    };
    area.addEventListener('input', (e) => {
      if (!(e as InputEvent).isComposing) input();
    });
    area.addEventListener('compositionend', input);
    const finish = () => {
      open = '';
      render(mode === 'card' ? showId(path) : undefined);
    };
    area.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        finish();
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        if (host.source() === p.source && p !== base) apply(base, false);
        notice.textContent = '';
        finish();
      }
    });
    area.addEventListener('blur', () =>
      afterClick(() => {
        if (!area.isConnected || document.activeElement === area) return;
        const wasOpen = open === area.dataset.id;
        if (wasOpen) open = '';
        if (wasOpen || changed || area.ariaInvalid === 'true') render();
      }),
    );
    return area;
  }

  const locked = (text: string, why: string, path: Path) =>
    el(
      'div',
      { className: 'locked' },
      el('span', { className: 'value' }, text),
      el('span', { className: 'muted' }, why),
      yamlLink(path),
    );

  const inheritedNote = (from: string) =>
    el(
      'p',
      { className: 'inherited-note' },
      `Inherited from ${from}, so it is read-only here. `,
      button(`open:${from}`, `Open ${from}`, () => openMacro(from)),
    );

  /** Remove, put back, or go back to the inherited value. */
  function fieldAction({ key, value, path, own, from }: FieldEntry): HTMLElement | string {
    if (blocked(p, path)) return '';
    const id = `remove:${JSON.stringify(path)}`;
    if (own && from) {
      const text = value === null ? 'Put back' : 'Revert';
      return button(id, text, () => commit((d) => remove(d, path), id), `${text} ${key}`);
    }
    if (from)
      return button(id, '✕', () => commit((d) => setValue(d, path, null), id), `Remove ${key}`);
    return button(id, '✕', () => commit((d) => remove(d, path)), `Remove ${key}`);
  }

  function addField(base: Path, entries: FieldEntry[]): HTMLElement | string {
    if (blocked(p, [...base, 'fields'])) return '';
    const name = el('input', { ariaLabel: 'New field name', placeholder: 'field name' });
    name.setAttribute('list', 'known-fields');
    name.dataset.id = `new:${JSON.stringify(base)}`;
    const form = el(
      'form',
      { className: 'add-field' },
      name,
      el('button', { type: 'submit' }, 'Add field'),
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const key = name.value.trim();
      if (!key) return void (notice.textContent = 'Type a name for the new field.');
      if (entries.some((x) => x.key === key && x.value !== null))
        return void (notice.textContent = `"${key}" already exists.`);
      const path = [...base, 'fields', key];
      commit(
        (d) => setValue(d, path, ''),
        editId(path),
        () => (open = editId(path)),
      );
    });
    return form;
  }

  const knownFields = () =>
    el(
      'datalist',
      { id: 'known-fields' },
      ...Object.keys(KNOWN_FIELDS).map((value) => el('option', { value })),
    );

  // -------------------------------------------------------------------------------------------
  // Card

  function card(): HTMLElement {
    const m = p.doc.macros[macro]!;
    const full = resolveMacro(p.doc, macro);
    const base: Path = ['macros', macro];
    const mine = macroFields(p.doc, macro);

    const chooseFrom =
      full.choose && !m.choose
        ? ancestorWith(p.doc, macro, (a) => a.choose !== undefined)
        : undefined;
    const choice =
      full.choose && choiceOf(full.choose, ['macros', chooseFrom ?? macro, 'choose'], !!chooseFrom);
    const picked = choice ? choice.fields : [];

    const all = [
      ...mine.map((e) => ({ e, lock: false, pick: false })),
      ...picked.map((e) => ({ e, lock: !!chooseFrom, pick: true })),
    ];
    const known = full.template === '5eDefault';

    const out = el('div', { className: 'card-view' }, knownFields());
    if (m.extends) {
      const parent = m.extends;
      const go = button(`open:${parent}`, `Open ${parent}`, () => openMacro(parent));
      out.append(el('p', { className: 'inherited-note' }, 'Extends ', go));
    }
    if (full.chat) {
      const chat = el('p', { className: 'inherited-note' });
      chat.append('Sent with ', el('code', {}, chatPrefix(full.chat).trim()), ' ');
      if (m.chat) chat.append(yamlLink([...base, 'chat']));
      out.append(chat);
    }
    if (full.template || all.length) {
      out.append(...(known ? fifthCard(all) : [plainCard(all, full.template)]));
      out.append(addField(base, mine));
    }
    const message = (key: 'text' | 'body') => {
      if (full[key] === undefined) return;
      const from = m[key] === undefined && ancestorWith(p.doc, macro, (a) => a[key] !== undefined);
      out.append(
        el(
          'div',
          { className: 'message' },
          el(
            'span',
            { className: 'key' },
            key,
            from ? badge(`from ${from}`) : '',
            // kb: roll-templates.md
            key === 'text' && known && !String(full[key]).includes('{{')
              ? badge('Roll20 shows this only if it adds {{fields}}')
              : '',
          ),
          cell([...base, key], key, full[key]),
        ),
      );
    };
    message('text');
    if (choice) {
      if (chooseFrom) out.append(inheritedNote(chooseFrom));
      out.append(choice.element);
      if (!chooseFrom && !choice.hasValue) out.append(addField(choice.path, picked));
    }
    message('body');
    out.append(
      el(
        'p',
        { className: 'hint muted' },
        'Enter or Tab: done. Shift+Enter: new line. Escape: cancel.',
      ),
    );
    return out;
  }

  type Row = { e: FieldEntry; lock: boolean; pick: boolean };
  const rowOf = (x: Row, className: string, title?: string) =>
    fieldRow(x.e, className, x.lock, x.pick, title);

  function plainCard(all: Row[], template?: string): HTMLElement {
    const titles = template === 'default' ? ['name'] : ['title', 'name'];
    const titleKey = titles.find((k) => all.some((x) => x.e.key === k));
    const inTitle = (x: Row) => x.e.key === titleKey;
    return el(
      'section',
      { className: 'r20-card', ariaLabel: `Card for ${macro}` },
      el('div', { className: 'r20-title' }, ...all.filter(inTitle).map((x) => rowOf(x, 'slot'))),
      ...all.filter((x) => !inTitle(x)).map((x) => rowOf(x, 'row')),
    );
  }

  /** kb: roll-templates.md "5eDefault layout" */
  function fifthCard(all: Row[]): HTMLElement[] {
    const full = resolveMacro(p.doc, macro);
    const isSet = ({ value }: FieldEntry) =>
      typeof value === 'object' ? value !== null : preview(p.doc, full, String(value)) !== '';
    const set = new Set(all.filter(({ e }) => isSet(e)).map(({ e }) => e.key));
    const at = (x: Row) => fifthPlace(x.e.key, set);
    const onCard = (keys: string[]) =>
      keys.flatMap((k) => all.filter((x) => x.e.key === k && at(x) === 'card'));
    const slots = (keys: string[]) => onCard(keys).map((x) => rowOf(x, 'slot'));
    const group = (className: string, children: HTMLElement[]) =>
      children.length ? [el('div', { className }, ...children)] : [];

    const color = HEAD_COLOR.find((k) => set.has(k)) ?? '';
    const parts: HTMLElement[] = [
      el(
        'div',
        { className: `r20-title ${color}` },
        ...HEAD.flatMap((keys) => group('head-line', slots(keys))),
      ),
    ];
    const isInfo = (k: string) => FIFTH[k]!.includes('spellshowinfoblock');
    const isStat = (k: string) => FIFTH[k]!.includes('npccorestats');
    const statTable = () =>
      el(
        'div',
        { className: 'stat-table' },
        ...['Stat', 'Score', 'Mod'].map((name) => el('b', {}, name)),
        ...Object.keys(FIFTH)
          .filter((k) => isStat(k) && !k.endsWith('_mod'))
          .flatMap((k) => [
            el('span', {}, FIFTH[k]![0]),
            ...[k, `${k}_mod`].map((cellKey) => {
              const [x] = onCard([cellKey]);
              return x ? rowOf(x, 'slot prose') : el('span');
            }),
          ]),
      );
    let infoDrawn = false;
    let statsDrawn = false;
    for (const key of Object.keys(FIFTH)) {
      if (HEAD.flat().includes(key)) continue;
      if (isInfo(key)) {
        if (!infoDrawn)
          parts.push(
            ...group(
              'info-block',
              onCard(Object.keys(FIFTH).filter(isInfo)).map((x) =>
                rowOf(x, 'slot prose', FIFTH[x.e.key]![0]),
              ),
            ),
          );
        infoDrawn = true;
      } else if (isStat(key)) {
        if (!statsDrawn && set.has('npccorestats')) parts.push(statTable());
        statsDrawn = true;
      } else if (ROLL.includes(key)) {
        if (key === 'rollname')
          parts.push(
            ...group('roll-line', [
              ...group('roll-name', slots(['rollname'])),
              ...group('roll-values', slots(ROLL.slice(1))),
            ]),
          );
      } else
        parts.push(
          ...onCard([key]).map((x) =>
            rowOf(x, PROSE.test(key) ? 'slot prose' : 'row', FIFTH[key]![0]),
          ),
        );
    }
    parts.push(...all.filter((x) => at(x) === 'other').map((x) => rowOf(x, 'row')));

    const extra = (title: string, rows: HTMLElement[]) =>
      rows.length
        ? [el('section', { className: 'settings', ariaLabel: title }, el('h3', {}, title), ...rows)]
        : [];
    return [
      el('section', { className: 'r20-card fifth', ariaLabel: `Card for ${macro}` }, ...parts),
      ...extra(
        'Not shown in Roll20',
        all.flatMap((x) => {
          const place = at(x);
          if (typeof place === 'string') return [];
          const row = rowOf(x, 'row');
          row.firstElementChild!.append(badge(place.hidden));
          return [row];
        }),
      ),
      ...extra(
        'Card settings',
        all.filter((x) => at(x) === 'switch').map((x) => rowOf(x, 'row')),
      ),
    ];
  }

  const badge = (text: string) => el('span', { className: 'badge' }, text);

  /** Shows a value as chat would; activating it opens the raw text. */
  function cell(path: Path, label: string, value: FieldValue | undefined, lock = false) {
    const text = String(value ?? '');
    const shown = preview(p.doc, resolveMacro(p.doc, macro), text);
    if (lock) return el('span', { className: 'value' }, ...pretty(shown));
    const why = blocked(p, path);
    if (why) return locked(shown, why, path);
    if (open === editId(path)) return control(path, label, value);
    const b = button(
      showId(path),
      '',
      () => {
        open = editId(path);
        render(open);
      },
      `Edit ${label}: ${text.trim() ? shown : 'empty'}`,
    );
    b.className = text.trim() ? 'value' : 'value blank';
    b.append(...(text.trim() ? pretty(shown) : ['empty']));
    return b;
  }

  function fieldRow(
    e: FieldEntry,
    className: string,
    lock: boolean,
    pick: boolean,
    title = '',
  ): HTMLElement {
    const { key, value, path, own, from } = e;
    const row = el('div', { className: `${className}${pick ? ' picked' : ''}` });
    row.dataset.field = key;
    const label = el('span', { className: 'key' }, keyLabel(e, lock));
    if (title) label.prepend(el('b', {}, title), ' ');
    if (from) label.append(badge(own ? `overrides ${from}` : `from ${from}`));
    row.append(label);
    if (value === null) row.append(el('span', { className: 'value removed' }, 'Removed'));
    else if (typeof value !== 'object') row.append(cell(path, key, value, lock));
    else
      row.append(
        structured(value, own || !from ? path : ['macros', from, 'fields', key], lock || !own),
      );
    if (!lock) row.append(el('span', { className: 'row-actions' }, fieldAction(e)));
    return row;
  }

  function keyLabel(
    { key, value, path, own, from }: FieldEntry,
    lock: boolean,
  ): HTMLElement | string {
    if (lock || !own || from || value === null || blocked(p, path)) return key;
    const id = `key:${JSON.stringify(path)}`;
    if (open !== id) {
      return button(
        id,
        key,
        () => {
          open = id;
          render(id);
        },
        `Rename ${key}`,
      );
    }
    const input = el('input', { value: key, ariaLabel: `New name for ${key}` });
    input.dataset.id = id;
    const rename = (name: string) => {
      if (open !== id) return;
      open = '';
      if (!name || name === key || host.source() !== p.source) return;
      const r = renameKey(p, path, name);
      notice.textContent = r.ok ? '' : r.reason;
      if (!r.ok) return;
      apply(r.parsed, false);
      const before = JSON.stringify(path).slice(0, -1);
      path[path.length - 1] = name;
      const after = JSON.stringify(path).slice(0, -1);
      const moved = (s: string) => s.replace(before, () => after);
      // A redraw finds the focused or clicked control by its id.
      for (const n of body.querySelectorAll<HTMLElement>('[data-id]'))
        n.dataset.id = moved(n.dataset.id!);
      for (const [k, v] of [...picks]) picks.set(moved(k), v);
      stale = true;
    };
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
      e.stopPropagation();
      rename(e.key === 'Enter' ? input.value.trim() : key);
      render(`key:${JSON.stringify(path)}`);
    });
    input.addEventListener('blur', () => {
      rename(input.value.trim());
      afterClick(() => {
        if (input.isConnected) render();
      });
    });
    return input;
  }

  function structured(value: FieldValue & object, path: Path, lock: boolean): HTMLElement {
    if ('choose' in value) {
      const choice = choiceOf(value.choose, [...path, 'choose'], lock);
      return el(
        'div',
        { className: 'nested' },
        choice.element,
        ...choice.fields.map((e) => fieldRow(e, 'row', lock, true)),
      );
    }
    const buttons =
      'button' in value
        ? [{ b: value.button, at: [...path, 'button'] }]
        : value.buttons.map((b, i) => ({ b, at: [...path, 'buttons', i] }));
    return el(
      'div',
      { className: 'r20-buttons' },
      ...buttons.map(({ b, at }) => cell([...at, 'label'], 'button label', b.label, lock)),
    );
  }

  /** A drop-down shows one option at a time, picked with a select. */
  function choiceOf(c: Choose, path: Path, lock: boolean) {
    const items: { name: string; path: Path; patch: OptionPatch }[] = [];
    const loopName = (spec: Choose['for']) =>
      Object.entries(spec ?? {})
        .map(([k, v]) => `each ${k} in ${Array.isArray(v) ? v.join(', ') : v}`)
        .join();
    c.options?.forEach((o, i) => {
      if ('separator' in o) return;
      const at = [...path, 'options', i];
      if ('for' in o) items.push({ name: loopName(o.for), path: at, patch: o });
      else items.push({ name: String(o.label), path: at, patch: o });
    });
    if (c.for) items.push({ name: loopName(c.for), path, patch: c });

    const id = `pick:${JSON.stringify(path)}`;
    const item = items[Number(picks.get(id) ?? 0)] ?? items[0];
    const element = el('div', { className: 'choice' });
    const select = el(
      'select',
      { ariaLabel: `Show option of ${c.prompt.trim()}` },
      ...items.map((x, i) =>
        el('option', { value: String(i), selected: x === item }, clip(x.name, 50)),
      ),
    );
    select.dataset.id = id;
    select.addEventListener('change', () => {
      picks.set(id, select.value);
      render();
    });
    const part = (label: string, at: Path, value: OptionPatch['value']) =>
      element.append(
        el(
          'div',
          { className: 'row' },
          el('span', { className: 'key' }, label),
          cell(at, label, value, lock),
        ),
      );
    part('prompt', [...path, 'prompt'], c.prompt);
    element.append(el('label', { className: 'pick' }, 'Showing option ', select));
    if (item?.patch.label !== undefined) part('label', [...item.path, 'label'], item.patch.label);
    if (item?.patch.value !== undefined) part('value', [...item.path, 'value'], item.patch.value);
    else if (item?.patch.text !== undefined) part('text', [...item.path, 'text'], item.patch.text);
    return {
      element,
      path: item?.path ?? path,
      hasValue: !item || item.patch.value !== undefined,
      fields:
        item && item.patch.value === undefined ? optionFields(item.patch.fields, item.path) : [],
    };
  }

  // -------------------------------------------------------------------------------------------
  // Flow

  function flow(): HTMLElement {
    const canvas = el('div', { className: 'flow-canvas', tabIndex: 0, ariaLabel: 'Flowchart' });
    canvas.setAttribute('role', 'region');
    canvas.dataset.id = 'canvas';

    const branch = (n: FlowNode): HTMLLIElement => {
      const b = button(`node:${n.id}`, '', () => {
        selected = n.id;
        render();
      });
      b.removeAttribute('aria-label');
      b.className = `node ${n.kind}${n.from ? ' inherited' : ''}`;
      b.setAttribute('aria-pressed', String(n.id === selected));
      b.append(
        el('span', { className: 'kind' }, KIND[n.kind], n.from ? badge(`from ${n.from}`) : ''),
        el('span', { className: 'node-title' }, clip(n.title)),
      );
      if (n.detail) b.append(el('span', { className: 'node-detail' }, clip(n.detail)));
      return el(
        'li',
        {},
        b,
        ...(n.children.length ? [el('ul', {}, ...n.children.map(branch))] : []),
      );
    };
    const paint = (tree: FlowNode) => canvas.replaceChildren(el('ul', {}, branch(tree)));

    const tree = flowTree(p.doc, macro);
    let parent: FlowNode | undefined;
    const search = (n: FlowNode, up?: FlowNode): FlowNode | undefined => {
      if (n.id === selected) {
        parent = up;
        return n;
      }
      for (const c of n.children) {
        const hit = search(c, n);
        if (hit) return hit;
      }
      return undefined;
    };
    const node = search(tree) ?? tree;
    selected = node.id;
    paint(tree);
    redrawCanvas = () => {
      const { scrollLeft, scrollTop } = canvas;
      paint(flowTree(p.doc, macro));
      canvas.scrollTo(scrollLeft, scrollTop);
    };
    return el('div', { className: 'flow-view' }, canvas, inspector(node, parent));
  }

  function inspector(n: FlowNode, parent: FlowNode | undefined): HTMLElement {
    const form = el(
      'section',
      { className: 'inspector', ariaLabel: 'Selected step' },
      knownFields(),
    );
    form.append(el('h3', {}, `${KIND[n.kind]}: ${clip(n.title, 60)}`));
    if (n.from) {
      form.append(inheritedNote(n.from));
      return form;
    }
    const { path } = n;
    const line = (label: string, at: Path, value: FieldValue | undefined, from?: string) =>
      form.append(
        el(
          'div',
          { className: 'line' },
          el('span', { className: 'key' }, label, from ? badge(`from ${from}`) : ''),
          control(at, label, value),
        ),
      );
    const fields = (entries: FieldEntry[], base: Path) => {
      for (const e of entries) {
        const { key, value, from, own } = e;
        const row = el('div', { className: 'line field' });
        const label = el('span', { className: 'key' }, key);
        if (from) label.append(badge(own ? `overrides ${from}` : `from ${from}`));
        row.append(label);
        if (value === null) row.append(el('span', { className: 'value removed' }, 'Removed'));
        else if (typeof value === 'object')
          row.append(el('span', { className: 'value muted' }, 'Shown as its own step'));
        else row.append(control(e.path, key, value));
        row.append(fieldAction(e));
        form.append(row);
      }
      form.append(addField(base, entries));
    };
    const patch = (o: OptionPatch) => {
      const hasContent = !!Object.keys(o.fields ?? {}).length || o.text !== undefined;
      if (o.value !== undefined || !hasContent) line('value', [...path, 'value'], o.value);
      if (o.value !== undefined) return;
      line('text', [...path, 'text'], o.text);
      fields(optionFields(o.fields, path), path);
    };

    const data = at(p.doc, path);
    const m = p.doc.macros[macro]!;
    const actions = el('div', { className: 'node-actions' });
    switch (n.kind) {
      case 'macro': {
        const full = resolveMacro(p.doc, macro);
        line('description', [...path, 'description'], m.description);
        for (const key of ['template', 'text', 'body'] as const)
          line(
            key,
            [...path, key],
            full[key],
            m[key] === undefined
              ? ancestorWith(p.doc, macro, (a) => a[key] !== undefined)
              : undefined,
          );
        fields(macroFields(p.doc, macro), path);
        break;
      }
      case 'extends':
        actions.append(button(`open:${n.title}`, `Open ${n.title}`, () => openMacro(n.title)));
        break;
      case 'query':
        if (typeof data === 'string') line('prompt', path, data);
        else {
          line('prompt', [...path, 'prompt'], data.prompt);
          if (data.options)
            form.append(el('p', { className: 'muted' }, 'Edit the list of answers in YAML.'));
          else line('default', [...path, 'default'], data.default);
        }
        break;
      case 'choose': {
        const next: Path = [...path, 'options', data.options?.length ?? 0];
        line('prompt', [...path, 'prompt'], data.prompt);
        if (!blocked(p, [...path, 'options']))
          actions.append(
            button('add', 'Add option', () =>
              commit(
                (d) => add(d, [...path, 'options'], undefined, { label: 'New option' }),
                editId([...next, 'label']),
                () => (selected = nodeId(next, 'option')),
              ),
            ),
          );
        break;
      }
      case 'loop': {
        const [variable, spec] = Object.entries(data.for)[0] ?? ['', []];
        if (typeof spec === 'string') line(`${variable} range`, [...path, 'for', variable], spec);
        else
          form.append(
            el('p', { className: 'muted' }, `Edit the list of ${variable} values in YAML.`),
          );
        line('label', [...path, 'label'], data.label);
        patch(data);
        break;
      }
      case 'option':
      case 'override':
        line('label', [...path, 'label'], data.label);
        patch(data);
        break;
      case 'separator':
        if (data.separator === true)
          form.append(el('p', { className: 'muted' }, 'A plain dividing line.'));
        else line('separator', [...path, 'separator'], data.separator);
        break;
      case 'button':
        line('label', [...path, 'label'], data.label);
        for (const key of ['ability', 'macro', 'api', 'send'])
          if (data[key] !== undefined) line(key, [...path, key], data[key]);
        break;
    }

    const last = path.at(-1);
    const isItem = path.at(-2) === 'options' && typeof last === 'number';
    if (!blocked(p, path)) {
      if (isItem) {
        const shift = (delta: -1 | 1, text: string) => {
          const b = button(text, text, () =>
            commit(
              (d) => move(d, path, delta),
              text,
              () => (selected = nodeId([...path.slice(0, -1), last + delta], n.kind)),
            ),
          );
          const siblings = at(p.doc, path.slice(0, -1)).length;
          b.disabled = last + delta < 0 || last + delta >= siblings;
          return b;
        };
        actions.append(shift(-1, 'Move up'), shift(1, 'Move down'));
      }
      if (isItem || n.kind === 'override')
        actions.append(
          button('delete', 'Delete', () =>
            commit(
              (d) => remove(d, path),
              parent && `node:${parent.id}`,
              () => (selected = parent?.id ?? ''),
            ),
          ),
        );
    }
    actions.append(yamlLink(path));
    form.append(actions);
    return form;
  }

  return {
    show(next: Mode) {
      mode = next;
      open = notice.textContent = '';
      root.hidden = next === 'yaml';
      render();
    },
    /** Call when the text changed. Edits made here are already on screen. */
    refresh() {
      if (!applying) render();
    },
  };
}

// The node kind decides the shape, which the schema has already checked.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const at = (value: any, path: Path): any => path.reduce((v, k) => v[k], value);

/** Marks inline rolls and bold text the way chat does. */
function pretty(text: string): (Node | string)[] {
  const out: (Node | string)[] = [];
  let plain = 0;
  const push = (from: number, to: number, node: Node) => {
    out.push(text.slice(plain, from), node);
    plain = to;
  };
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith('[[', i)) {
      let depth = 1;
      let end = i + 2;
      while (end < text.length && depth) {
        const pair = text.slice(end, end + 2);
        if (pair === '[[') depth++;
        if (pair === ']]') depth--;
        end += pair === '[[' || pair === ']]' ? 2 : 1;
      }
      if (depth) break;
      push(i, end, el('span', { className: 'roll' }, text.slice(i + 2, end - 2).trim()));
      i = end - 1;
    } else if (text.startsWith('**', i)) {
      const end = text.indexOf('**', i + 2);
      if (end < i + 3) continue;
      push(i, end + 2, el('strong', {}, text.slice(i + 2, end)));
      i = end + 1;
    }
  }
  out.push(text.slice(plain));
  return out;
}
