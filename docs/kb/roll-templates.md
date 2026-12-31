# Roll templates

Sources: Complete Guide → _Roll Templates_; Pathfinder Examples → _Default Roll Templates_,
_Pathfinder Community Sheet Template_; the user's handcrafted macros.

## Syntax

```
&{template:default} {{name=Test Attack}} {{attack=[[1d20]]}} {{damage=[[2d6]]}}
```

- `&{template:NAME}` then any number of `{{key=value}}` fields. For `default`, each field
  is a row and `name` is the title bar. A field without `=` spans the whole row.
- **Sensitive to leading spaces**: `{{name=Dexterity}}` works, `{{ name=Dexterity}}` does not.
- Templates work in plain messages and whispers (`/w gm &{template:…}`). They do **not** work
  with `/roll`; use inline rolls `[[…]]` inside the fields.
- Outside a query, a template must stay on **one line**. Each newline starts a new chat
  message. Newlines inside query options and field text are fine (handcrafted macros).
- Markdown works inside field values: `{{attack= [[1d20]] vs **AC**}}`.
- Image in the name: `{{name=[x](URL#.png)}}`.
- Flags may sit next to the fields: `&{noerror}`, and `&{tracker}` inside an inline roll.

## Query-injects-fields pattern

This is the dominant pattern in the handcrafted macros. Static fields come first, then a
query whose options each carry complete fields. Each field's closing `}}` is escaped
(`&#125;&#125;`) because it is inside the query; the opening `{{` needs no escaping.

```
&{template:5eDefault} {{title=…}} ?{Bonus Action
|Cunning Dash,{{title=Cunning Action: Dash&#125;&#125; {{freetext=…&#125;&#125;
|Cunning Hide,{{title=Cunning Action: Hide&#125;&#125; {{freetext=…&#125;&#125;
}
```

## Field-splice pattern

A Pathfinder style where the query starts inside a field's value. Each option closes the
current field and opens more; the final field is closed by a `} }}` after the query:

```
&{template:pf_attack} {{name=?{Skill Grouping
| Athletics, Athletics Check&#125;&#125; {{[[1d20 + @{CLIMB} ]] Climb=Swim [[1d20 + @{SWIM} ]]
| Senses, Senses&#125;&#125; {{ [[1d20 + @{PERCEPTION} ]]Perception = …
 } }}
```

## `}}}` ambiguity

When a query (or anything ending in `}`) closes right before a field's `}}`, write a space
between them: `{{freetext=?{Rolled |1,…|8,…} }}` (Bron's wild table), not `…}}}`.

## 5eDefault layout

Source: `DnD_5e/DnD_5e.html` and `DnD_5e.css` in
[Roll20/roll20-character-sheets](https://github.com/Roll20/roll20-character-sheets/tree/master/DnD_5e).

The template prints a fixed set of fields in a fixed order. The order in the macro does not matter,
and the template ignores a field that it does not know. Most fields need a switch field:

| Fields | Shown when these are set |
| --- | --- |
| `title`, `subheader`, `subheader2`, `attack`, `damage`, `freetext`, `roll` | always |
| `subheaderright`, `subheaderright2` | `subheader`, `subheader2`. They follow it on the same line after a bullet. |
| `character_name` | `emote` |
| `freetextname` | `freetext` |
| `rollname` | `simple` or `roll` |
| `roll1` | `simple`, and one of `noadvroll`, `showadvroll`, `rollhasadv`, `rollhasdisadv` |
| `roll2` | `simple`, and one of `showadvroll`, `rollhasadv`, `rollhasdisadv` |
| `weapondamage`, `math` | `simple` |
| `weaponcritdamage` | the same as `roll1`, plus `weapon`, and only on a critical hit |
| class, components, cast time, duration, target, range | `spellshowinfoblock` |
| `spelldescription` | `spellshowdesc` |
| `spellhealing` | `spellshowhealing`. The template adds "HP healed". |
| `npc_strength`, `npc_strength_mod` and the other five abilities | `npccorestats` |
| `npc_damage_resistance`, `npc_damage_vulnerability`, `npc_damage_immunity`, `npc_condition_immunity`, `npc_traits` | `npctraits` |
| `npc_action_description`, `npc_action_effect` | `npcaction` |
| `npc_multiattack` | `npcaction` and `npc_showmultiattack` |
| `mattack1` to `mattack5`, `mdamage1` to `mdamage5` | `multiattack` |
| `mcritdamage1` to `mcritdamage5` | `multiattack`, and only on a critical hit of the same attack |

The header color comes from `weapon` (green), `spell` (purple), `ability` (teal), `save` (red) or
`deathsave` (near black). It is gray without them.

Three switches print fields as generic rows, with the field name as the label:

| Switch | Fields that it prints |
| --- | --- |
| `showclassactions` | unknown fields, and the `npc…`, `freetext`, `freetextname` and multi-attack fields |
| `outputall` | all fields except `title`, the subheaders, `emote` and the header color switches |
| `debug` | all fields. The template adds "(DEBUG)" to the label. |

These rows are extra: a field that also has its own place on the card appears twice in Roll20. The
Card view shows such a field once, in its own place.

With `npccorestats`, the card has a Stat / Score / Mod table. The table always lists all six
abilities, and the cells of missing fields are empty.

Roll20 does not show text that is outside the `{{…}}` fields of a `5eDefault` card. For example, a
test attribute with the text `(spell cast)` after the fields did not appear. If the attribute holds
complete `{{key=value}}` fields, they become part of the card.

A test game with sheet version 1.1.4 confirmed the header colors of `weapon`, `spell` and a plain
card on 30 December 2026. It also confirmed the spell, monster and multi-attack rows.

The card background is always white, and the template sets no text color for the body. In the dark
chat theme, the body text was white on white (seen in a test game on 30 December 2026).

## Known templates

| Template | Sheet | Fields seen in sources |
| --- | --- | --- |
| `default` | any game | `name`, arbitrary `label=value` rows |
| `5eDefault` | D&D 5E (Community Contributed) (user's games) | `title`, `subheader`, `subheader2`, `subheaderright`, `character_name`, `freetext`, `freetextname`, `weapon`, `simple`, `rollname`, `roll1`, `roll2`, `showadvroll`, `weapondamage`, `weaponcritdamage`, `spell`, `spellshowinfoblock`, `spellshowdesc`, `spellshowhealing`, `spellcasttime`, `spellduration`, `spelltarget`, `spellrange`, `spellgainedfrom`, `spellcomponents`, `spelldescription`, `spellhealing` |
| `pf_attack`, `pf_generic`, `pf_spell`, `pf_defense` | Pathfinder Community | `name`, `color`, `subtitle`, `name_link`, `attack`, `damage`, `crit_confirm`, `crit_damage`, `attack2…`, `description`, `dc`, `sr`, `range`, `duration`, `saving_throw`, `character_name` |
| `pc` | Pathfinder by Roll20 | `type`, `name`, `attack`, `roll`, `rolldmg1`, `critconfirm`, … |
| `npcaction`, `npcatk`, `simple`, `atkdmg`, `desc` | D&D 5E by Roll20 (legacy) | `rname`, `name`, `r1`, `r2`, `always`, `description`, `mod`, `charname` (rmacro snippets) |
