# Visual editor: Card and Flow views

The web app has three views of one document: **YAML**, **Card** and **Flow**. The YAML text in
CodeMirror is the only source of truth. The other two views draw from it and write small text
changes back to it. This is a prototype.

## Options and decisions

Package facts are from the npm registry and GitHub, checked on 29 December 2026.

### Writing changes back to YAML

| Option | Result |
| --- | --- |
| Rebuild the text from a JS object | Loses comments, quoting and layout. Rejected. |
| `yaml` `Document`: change nodes, then `toString()` | Writes the whole document again. The docs warn that comment handling is "not completely stable, in particular for trailing comments". Rejected. |
| `yaml` CST: `CST.setScalarValue`, `CST.stringify` | Keeps every character. Works on tokens, does no validation, and gives no help with adding or moving items. |
| **Node `range` offsets plus text splices** | Chosen. Text outside the splice cannot change. |

A splice can still be wrong in a rare layout. So each edit is checked: the new text is parsed and
its node tree must equal the tree that the edit is meant to give. If it does not, the edit is refused.

### Flowchart

| Option | Licence | Needs | Unpacked size | Last release | Notes |
| --- | --- | --- | --- | --- | --- |
| `@xyflow/react` 13.1 (React Flow) | MIT | React | 1.3 MB | Dec 2026 | Active. No layout of its own. It points to dagre for trees. |
| `@xyflow/system` 1.0 | MIT | d3 modules | 0.9 MB | Dec 2026 | Active. A core for building bindings, without the drawing. |
| `drawflow` 0.0.60 | MIT | Nothing | 65 KB | Sep 2024 | Takes HTML strings or registered elements. You give each node's position. Exports its own JSON model. |
| `rete` 2.0 | MIT | Render plugin (React, Vue, Angular, Svelte or Lit) | 0.2 MB plus plugins | Jun 2025 | Built for dataflow graphs. |
| `@joint/core` 4.3 | MPL-2.0 | Nothing | 6.3 MB | Dec 2026 | Full diagram toolkit. |
| **Nested HTML lists with CSS lines** | Own code | Nothing | None | None | Chosen. |

A macro is always a tree and its order comes from the YAML. Free node positions and hand-drawn
links have no place in the DSL. The libraries mainly offer those two things. Nested lists also give
a sensible reading and Tab order. If free-form graphs are ever needed, look at React Flow first.

### Editing in place

| Option | Result |
| --- | --- |
| ProseMirror, Tiptap or Lexical | Rich-text models of their own. Field values are plain DSL text. Rejected. |
| `contenteditable="plaintext-only"` | Possible, but the page must manage the caret and line breaks. Rejected. |
| **Preview that opens a `<textarea>`** | Chosen. Holds the raw text, with native labels, caret and mobile keyboards. |

## How it works

- `src/web/yaml-edit.ts` has the text edits: set, add, remove, rename key and move. It has no DOM code.
- `src/web/model.ts` turns the document into card fields and flow steps. It has no DOM code.
- `src/web/visual.ts` draws the views and sends the new text to CodeMirror as one small change.
- Undo, draft save, sharing, history and lint see normal editor changes.
- User text enters the page only as text, never as HTML.
- Flow stops at 500 steps, because a shared link can hold a very large document.

### Rules for values

- The box shows raw DSL text. The preview fills in simple `${var}` references and marks rolls.
- A string stays a string. `'1'` changed to `2` becomes `'2'`.
- If the new text is a plain number, a number stays a number. If not, it becomes a string. `1` changed to `2` is the number
  `2`. `1` changed to `02` or `true` is a string. Booleans follow the same rule.
- New values are strings.
- If the old style can hold the new text, it stays. If it cannot, the order is: plain, single
  quotes, literal block, double quotes. A folded block wraps again at 100 columns.

### Rules for comments

- A comment on the same line as an item moves or goes with that item.
- Comment lines directly above an option move with it. When you delete the option, they stay.
- Comments inside a deleted option go with it.
- New items go below comments that are indented like the list.

### Rules for shared and inherited parts

- An edit through an anchor, an alias or a `<<` key is refused. The view shows the reason and an
  **Edit in YAML** button.
- A field from `extends` is marked with its macro. An edit writes an override in the child.
  **✕** writes `null`. **Revert** and **Put back** delete the override or the `null`.
- An inherited `choose` is read-only in the child. A button opens the macro that holds it.

### Invalid YAML

The views show the first error and no edit controls. When the YAML is valid again, they come back.
An edit that breaks the schema is refused, and the YAML keeps the last valid value.

## Known limits

- `5eDefault` follows the order, labels, switches and colors of the D&D 5E (Community Contributed)
  sheet ([layout](kb/roll-templates.md#5edefault-layout)).
  Fields that Roll20 will not show are listed below the card with the reason. A badge marks `text`,
  because Roll20 shows it only if it adds `{{fields}}`. Every other template
  gets a title and rows.
- The card does not roll dice or work out `${level + 3}`. It always shows critical hit rows.
- The card shows the loop template, not each loop value.
- These parts are for YAML only: `vars`, `rolls`, `chat`, lists of query answers, lists of loop
  values, whole macros, new `choose` blocks, new overrides, separators and buttons.
- An option with a `value` hides its `fields` and `text`, because the generator ignores them.
- The first key of a block-style option cannot be removed, nor can items beside comments inside
  `{ }` or `[ ]`.
- Enter closes a box, so a new line needs Shift+Enter. Many phone keyboards cannot send that.
- Text with tabs or other control characters is written in double quotes.

## Next steps

1. Try the views with real macros.
2. Add `vars`, `rolls` and lists of query answers to Flow.
3. Add new `choose` blocks, separators, overrides and buttons.
4. Let the card show one loop value, with its override applied.

## Sources

- `yaml`: <https://eemeli.org/yaml/> (nodes, comments, CST)
- React Flow layout: <https://reactflow.dev/learn/layouting/layouting>
- Drawflow: <https://github.com/jerosoler/Drawflow>
- Rete rendering: <https://retejs.org/docs/concepts/integration>
- `contenteditable`: <https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/contenteditable>
- CodeMirror history: <https://github.com/codemirror/commands/blob/main/src/history.ts>
- Versions, licences and sizes: `https://registry.npmjs.org/<package>`
