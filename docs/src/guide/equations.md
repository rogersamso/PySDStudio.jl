# Equations and the inspector

Select a stock, flow or variable on the map and the **Inspector** tab of the
side panel shows everything about it: its equation, unit, dimensions,
description and more. The other tabs of the side panel hold the settings of
the whole model (Model, Dims, Inputs, Units, Comps, Code, Problems).

![The Inspector for a stock](../assets/guide/inspector-stock.png)

Every change in the side panel is saved into the model as soon as you
press Enter or leave the field, and can be undone with Ctrl+Z (once you
are out of the field). Esc in a field puts back what it had.

You can drag the left edge of the side panel to make it wider.

## The kinds of variables

At the top of the Inspector are the variable's kind, its name (edit it to
rename the variable everywhere) and a bin button to delete it.

| Kind | What it is | In the DSL |
|---|---|---|
| Stock | an accumulation: changes by its inflows minus its outflows | `∂t(x) ~ inflow - outflow`, `x(t₀) ~ 100` |
| Flow | a rate that fills or drains stocks | `births ~ birth_rate * population` |
| Auxiliary | computed at every step | `x ~ a * b` |
| Initial (computed once) | computed once, at the start | a variable without `(t)` |
| Parameter | a value: a number, an array or an expression | `k = 0.1` in `@parameters` |
| Lookup | a table function, used as `name(x)` | `piecewise_linear(0 => 1, 10 => 0.5)` |
| Data series | a series in time, used as `name(t)` | `data(sheet, "A", "B")` |

The kind menu switches between related kinds: Auxiliary, Flow and Initial;
or Parameter, Lookup and Data series. A stock stays a stock.

Badges next to the kind show the variable's dimensions and the operators
with memory its equation uses (`smooth`, `delay`…). Errors and warnings
are listed just below.

## Write an equation

Equations are Julia expressions, written as PySD.jl's DSL writes them:
`ifelse(temperature > 30, a, b)`, `smooth(x, 5)`, `x(t₀)` for the initial
value of `x`, `sum_over(x, region)`. Click in the equation box and type.

- **Enter** saves the equation; **Shift+Enter** starts a new line.
- **Ctrl+Enter** (Cmd+Enter on a Mac) saves the equation and runs the model.
- **Esc** puts back the equation as it was.
- Clicking somewhere else also saves.

Names the model doesn't know are underlined in red after a moment; hover
over them to read the message.

![An unknown name underlined in red](../assets/guide/unknown-name.png)

Variables of the same component are written by their name; variables of
another namespaced component with the component's name in front
(`retailer.inventory`).

### Autocompletion

![Autocompletion offers variables and functions as you type](../assets/guide/autocomplete.png)

As you type, a list offers what fits:

- the model's variables, with their kind, unit and dimensions;
- the DSL's functions, with their arguments and a short help (including
  the name other SD tools use for the same function, such as IF THEN
  ELSE);
- dimensions, and the time names `t`, `t₀`, `Δt` and `∂t`;
- after `At(:`, the elements of the dimensions;
- inside `u"…"`, units.

Use the arrow keys and Enter (or Tab) to accept a suggestion, or keep
typing. **Ctrl+Space** opens the list when it isn't showing.

Special characters can be typed as in the Julia REPL: `\Delta` then Tab
gives `Δ`, `\_0` gives `₀`, `\tau` gives `τ`, `\le` gives `≤`. The list
also offers `t₀` when you type `t0`, `Δt` for `dt` and `∂t` for `partial`.

### The Insert menu

![The Insert menu](../assets/guide/insert-menu.png)

The **Insert** button above the equation lists ready-made pieces, grouped
as Memory (smooth, delay, trend, forecast, initial value, fixed delay,
sample if true), Time (pulse, pulse train, step, ramp), Random, Logic
(ifelse, xidz, zidz, min, max), Arrays (sum, product, maximum and minimum
over a dimension, vector functions, allocation) and Lookup
(piecewise_linear). Hover over an item for its help.

Click into the equation first, then pick an item: it is typed at the
cursor with placeholders for its arguments (Tab moves to the next one).
Type in "Search operators…" to find one by name.

## Stocks

A stock has:

- an **Initial value** (a number, or an expression of parameters and
  initials);
- its **+ inflows** and **− outflows**: click a flow to select it, × to
  disconnect it, and "+ add" to connect an existing flow;
- a line showing the rate that results, such as
  `∂t(teacup_temperature) ~ - heat_loss_to_room`.

A stock without flows has a **Rate ∂t** field instead, for its rate of
change written as an expression. Under Properties, **Non-negative** cuts
its outflows so that it never goes below zero.

## Parameters

A parameter's value can be given three ways:

- **Expression**: a number or an expression, for example `0.1` or
  `[1, 2, 3]` for an array;
- **Grid**: one box per element, for a parameter over one or two
  dimensions;
- **Excel**: a cell or range of an input sheet (see Inputs below), with an
  option to transpose it.

![An array parameter edited in the grid](../assets/guide/array-grid.png)

A parameter with a number value and **limits** gets a slider in the results
panel (see [Running and results](running.md)).

## Lookups

![The lookup editor](../assets/guide/lookup-editor.png)

A lookup is a table function, used in equations as `name(x)`. Its points
can be given as:

- **Points**: a graph you edit with the mouse, or a table (Graph / Table).
  In the graph, drag a point to move it, double-click to add one, and
  select a point and press Delete (or right-click it) to remove it. With a
  point selected, the arrow keys move it (Shift moves it ten times
  further). Points snap to a grid.
- **Excel**: the x and y cells of an input sheet.
- **Expression**: any expression, such as `piecewise_linear(0 => 0, 1 => 1)`.

## Data series

A data series is a value that changes in time, used as `name(t)`. It can
come from:

- **Excel**: the time and value cells of an input sheet, with a method for
  the values in between (interpolate, hold_backward, look_forward or raw);
- **Points**: points in time, edited as for lookups;
- **Parent run**: a series from another model's run, given when the model
  is run with PySD.jl (`run_model(m; inputs = (; parents = …))`);
- **Expression**: any expression.

## Properties

| Field | Meaning |
|---|---|
| Unit | the unit, in Unitful notation: `°F/minute`, `1/yr`, `animal`. Empty means dimensionless. The box suggests units as you type. |
| Dimensions | the dimensions of an array: "+ dim" adds one, × removes it, ‹ moves it left. "scalar" means no dimensions. |
| Component | the component it belongs to (choose another to move it) |
| Title | a readable name, shown in search results and lists |
| Description | free text |
| Limits | minimum, maximum and step; empty means no bound. Used for sliders and to scale the stock tanks. |
| Non-negative | stocks only: never below zero |

Variables of a namespaced component also have **Component I/O** (input,
output) and an **Input default**; see [Modules and lenses](modules.md).

**Comments in the code** are the comments written above the variable in the
model's files: above its declaration, and above each of its equations (its
equation or rate, its initial value, each partial equation, its connection).
Type them as plain text; saving writes each line as a `# …` comment, and keeps
the blank lines around it as they were. Unlike the description, a comment is
not part of the model: it is there for whoever reads the code. The comments of
a model written by hand are read with it, and saved back where they were.

**Other metadata** holds any other settings the variable has, as names and
values, kept as they are.

**Uses** lists the variables the equation uses, and **Used by** the ones
that use it. Click a name to go to it.

## Arrays (subscripts)

An array is a variable over one or more **dimensions** (subscript ranges).

The **Dims** tab lists the model's dimensions with their elements. Click
one to change its elements (separated by commas or spaces), to make it a
subrange of another dimension, or to add a description. To add a
dimension, fill in "New dimension" at the bottom: a name and its elements,
or, for a subrange, the parent dimension and the elements you pick from it.
Deleting a dimension that variables use asks first.

The code has no separate mark for a subrange: when a model is opened, a
dimension whose elements are all elements of a larger one is shown as its
subrange. Numbered dimensions (`0, 1, 2, …`) are not, since a short
numbered list is rarely a part of a longer one. A subrange you set or
remove in the Dims tab is kept in the layout file (`<name>.studio.json`),
so it stays that way the next time the model is opened.

Give a variable its dimensions with "+ dim" in the Inspector. Its equation
then applies to every element.

For an auxiliary, flow or initial over dimensions, **Partial equations**
give different equations for parts of the array. Each row has a selector
(a dimension, some of its elements, optionally "not") and an equation; the
main equation, if any, covers the rest. In the DSL these are lines such as
`x[region = At(:north)] ~ …`.

## Input sheets

The **Inputs** tab lists the Excel sheets the model reads: a name, the
file (relative to the project folder) and the sheet. Add one with the last
row of the table. The name is what `constant`, `lookup` and `data` use,
and what the Excel options of the Inspector offer. The "Used" column counts
the variables that read each sheet.

Renaming a sheet that variables use asks first, because their expressions
are not renamed with it.

## Units of your own

Unitful.jl knows the usual units (s, minute, yr, m, kg, °F…). The **Units**
tab adds the ones it doesn't have, such as widgets or animals (PySD.jl
already adds `people`, `dollar` and `month`): a symbol, a name and a
definition. Leave the definition empty for a unit of its own
kind. They are saved in `units.jl`. A unit that nothing defines stops the
model from building, with the message "unknown unit `animal` (the unit of
`prey`, …)" on the variables that use it.

## Julia code

The **Code** tab of the side panel holds Julia code kept exactly as you
write it: helper functions, types or constants that equations call. Each
block has a file name; add one with "Add code block". In a block, Enter
starts a new line and **Ctrl+Enter** saves it and runs the model (leaving
the editor saves it too). A block left empty writes no file.

## Problems

The **Problems** tab lists the errors and warnings of every variable,
errors first. Click one to select the variable. **Check model** builds the
model and checks its units, and shows whether it builds; problems that
belong to the whole model are listed under "Model".

The tab shows the number of errors, and the status bar shows the counts of
errors and warnings (click it to open the tab). On the map, variables with
errors have a red ring and a "!" badge, and variables with warnings a
dashed outline.

## See the generated code

The **Code** button at the right of the toolbar shows the DSL files that
Save would write, one tab per file, updated as you edit. It is read-only;
⧉ copies the file shown.

![The generated DSL code of the teacup model](../assets/guide/code-view.png)

## Current limitations

- Generated code can't be edited in the Code view; write Julia helper code
  in the Code tab of the side panel.
- The Grid editor works for parameters over one or two dimensions only.
- Renaming an input sheet doesn't rename it in the expressions that use it.
