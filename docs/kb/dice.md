# Dice syntax (as used in the sources)

Sources: Complete Guide → _Dice Syntax_, _Inline Rolls_, _Inline Labels_, _Reusing Rolls_;
Pathfinder Examples; rmacro grammar.

| Syntax | Meaning |
| --- | --- |
| `NdX`, `dX`, `dF` | Roll N X-sided dice; Fate dice |
| `cs>N`, `cs<N`, `cs=N`, `cf<N`, `cf>N` | Critical success / failure highlight thresholds. `cs>N` and `cf<N` are inclusive (sourced): `1d20cs>19` highlights 19 or 20, `1d20cs>20` only a natural 20 (5e), `1d20cf<3` fumbles on 1–3. `cs<N` and `cf>N` are assumed inclusive by symmetry (see Crit ranges). `1d100cs0cf0` turns highlights off |
| `khN`, `klN`, `dhN`, `dlN` | Keep / drop highest / lowest |
| `!`, `!!`, `!p` | Exploding, compounding, penetrating |
| `rN`, `roN` | Reroll (once) |
| `>N`, `<N` | Count successes |
| `{a, b}kh1` | Grouped roll: `[[ 1d8 + ( { 5 , @{Level} }kl1) ]]` |
| `floor() ceil() round() abs()` | Math functions |
| `+ - * / %` and `(…)` | Arithmetic |
| `2d10+5[Fire Damage]` | Inline label (shown on hover) |
| `1t[table]` | Rollable table |

## Inline rolls `[[ … ]]`

- Allowed in any chat message and in template fields; only the total is shown (hover shows
  the breakdown). Crits are highlighted green, fumbles red, both blue.
- Evaluated before `/roll`, so they can act as random variables.
- **Nested inline rolls** compute dice counts: `[[ [[1+3]]d6 + @{bonus} ]]`, or
  `[[ [[ {10, @{CasterLevel} }kl1 ]]d6 ]]`. There must be no space between `]]` and `d6`.

## Reusing rolls `$[[n]]`

After inline rolls run, `$[[n]]` displays the result of inline roll `n`. Each line of a macro is a
separate message with its own numbering. This is the example from the Roll20 wiki:

```
&{template:default} [[ [[1d20]] + [[1d6]] + [[6]] ]] {{name=My Attack}} {{$[[0]] + $[[1]] + $[[2]]==$[[3]]}}
```

Here 1d20 is `$[[0]]`, 1d6 is `$[[1]]`, 6 is `$[[2]]` and the outer sum is `$[[3]]`.

These rules come from tests in a real game on 30 December 2026. A plain roll has no roll inside it.

| Line | Order of the numbers |
| --- | --- |
| Only plain rolls | left to right |
| Starts with a nested roll, then only plain rolls | the nested roll from the inside out, then the plain rolls |
| Plain rolls, one nested roll with one level, more plain rolls | all plain and inner rolls from left to right, then the outer roll |

For example, `[[11]] [[ [[22]] + 100 ]] [[33]]` gives 11, 22, 33, 122. In
`[[ [[22]] + 100 ]] [[33]]` the order is 22, 122, 33.

With more nested rolls on the line, the order follows no rule that we know. For example,
`[[ [[22]] + 100 ]] [[ [[33]] + 200 ]] [[44]]` gives 22, 122, 33, 44, 233. The start of the line is
still safe: the plain rolls before the first nested roll, and then its innermost rolls. The generator
gives a warning when a reused roll is outside the known part.

`$[[n]]` is display-only; it cannot be used inside another inline roll's math. If a
preceding query option contains inline rolls, the index depends on the chosen option,
so reuse after such a query is unstable.

## Crit ranges

Source: Pathfinder Examples → _Calculating Crits_: "`1d20cs>19` will display the result with a
green critical highlight on a 19 or 20. `1d20cs>15`, on a 15-20". So `cs>N` includes `N`.
For D&D 5e (crit only on a natural 20) use `1d20cs>20`, as in the handcrafted Guiding Bolt.

Source: Roll20 Dice Reference (<https://wiki.roll20.net/Dice_Reference>, also the Help Center
article of the same name): `/roll 1d20cf<3` shows "any roll equal to or less than 3" as a
critical failure. So `cf<N` includes `N` too.

The sources quote no example for `cs<N` or `cf>N`. These notes assume they also include `N`, by
symmetry with the two documented forms; confirm in Roll20 before relying on an edge value.
