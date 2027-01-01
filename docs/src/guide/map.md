# The map

The map is one large canvas that holds the whole model. You draw on it with
the tools of the toolbar, and you edit what you select in the side panel
(see [Equations and the inspector](equations.md)).

![The toolbar](../assets/guide/toolbar.png)

## The drawing tools

The middle group of toolbar buttons are the drawing tools. Each has a
one-key shortcut, shown when you hover over the button:

| Button | Key | Use it to |
|---|---|---|
| Select | V | select, move and rename things; pan the map |
| Stock | S | add a stock (click) |
| Flow | F | draw a flow (drag) |
| Auxiliary | A | add an auxiliary variable (click) |
| Parameter | P | add a parameter (click) |
| Lookup | K | add a lookup (click) |
| Initial | I | add an initial variable: computed once, at the start (click) |
| Data | D | add a data series: a value in time, from Excel or points (click) |
| Link | L | use one variable in another's equation (drag) |
| Region (component) | R | draw a new region, which is a new component (drag) |

Esc always goes back to Select. While another tool is active, the status
bar says so ("tool: flow (Esc to select)").

After one use, a tool goes back to Select by itself. Hold **Shift** while
you click (or when you release the mouse, for flows, links and regions) to
keep the tool and add several things in a row. On a touch screen, tap the
tool again for the next one.

## Add a stock or a variable

1. Choose Stock, Auxiliary, Parameter, Lookup, Initial or Data.
2. Click (or tap) an empty spot of the map.
3. A name box opens on the new variable. Type the name and press Enter.

New variables get a name like `stock_1` or `auxiliary_1` until you rename
them, and start with the value `0` (a lookup starts as a straight line from
(0, 0) to (1, 1)). A data series starts reading the model's first input
sheet, times in column A and values in column B (`data(scenario, "A",
"B")`), or, when the model has no input sheets yet, as a line of points from
(0, 0) to (10, 1). The Inspector's Data section switches between Excel,
points, a parent run and an expression, and its **input sheets…** link opens
the Inputs tab, where a sheet gets its Excel file and sheet name. Names are Julia names: letters, digits and `_`, not
starting with a digit. The map shows them with spaces instead of
underscores.

The new variable belongs to the component of the region you clicked in (or
to the model's first component when you click outside every region).

## Draw a flow between two stocks

![Drawing a small population model: two flows, a parameter, an auxiliary and two links](../assets/guide/draw-model.png)

1. Choose Flow.
2. Press the mouse on the stock the flow drains, drag to the stock it
   fills, and release.
3. Type the flow's name and press Enter.

To draw a flow that comes from outside the model (births) or goes out of it
(deaths), start or end the drag on an empty spot instead of a stock: that
end gets a **cloud**. A very short drag does nothing, unless it goes from
one stock to another.

The flow becomes an outflow of the first stock and an inflow of the second,
and the stock's rate is written for you (`∂t(population) ~ births - deaths`).
You can also connect and disconnect flows in the stock's inspector.

## Use a variable in an equation (links)

The arrows between variables (information links) are not drawn by hand:
they come from the equations. When a flow's equation uses `birth_rate`, an
arrow goes from `birth_rate` to the flow, and when you take the name out of
the equation the arrow goes away.

The Link tool is a quick way to write that dependency:

1. Choose Link.
2. Drag from the variable you want to use to the variable whose equation
   should use it.
3. The inspector opens the target's equation with the name added at the
   end (joined with `+` if the equation already has something in it).
4. Edit the equation as you like and press Enter.

A new flow's equation is `0`, so after a link it reads `0 + birth_rate`:
select it and type the full equation.

## Change the shape of arrows and pipes

To bend an arrow, click it to select it and drag the small round handle
that appears.

An arrow can also go round things through points of its own:

1. Click the arrow to select it.
2. Double-click the arrow where it should pass. A filled dot appears there.
3. Drag the dot to where you want it. Double-click the arrow again to add
   more dots.

To remove a dot, double-click it. When the last dot is gone, the arrow is a
simple curve again with its round handle. The dots are kept relative to the
two variables, so when you move either of them, or lay the map out again,
the arrow keeps its shape, only stretched and turned.

A pipe's shape can be changed too. Click the pipe to select its flow: every
straight stretch without the valve on it shows a small bar. Drag a bar to
move that stretch across; the stretches next to it get longer or shorter to
follow. A stretch that goes into a stock slides along the stock's side and
stops at its corner. To move the stretch with the valve on it, drag the
valve (Alt+drag slides the valve along its pipe instead). When you move a
stock or the valve on its own afterwards, the pipe is drawn again from
scratch.

Arrows can also be bent and given dots in a [lens](modules.md), and the
map shows the same shape. Pipes can only be reshaped on the map.

## Draw a region

Regions are the boxes that hold the parts of a model. Each region is a
component (an equation set, saved in its own file).

1. Choose Region (component).
2. Drag a rectangle on the map.

The new region is called "Region 1" (or 2, 3…). Rename it in the Comps tab
of the side panel (its Title). See [Modules and lenses](modules.md) for
components and modules.

## Select things

- Click a stock, flow or variable to select it; the Inspector shows it.
- Click a flow's pipe to select the flow.
- Ctrl+click (Cmd+click on a Mac) adds to the selection.
- Shift+drag on the map draws a selection box.
- Click a region's title to select the region.
- Right-click a variable (or long-press it on a touch screen) for its
  menu: Rename, Add to selection or Remove from selection, Copy, Cut,
  Duplicate, Delete, and for a flow's valve "Slide along its pipe".

With several variables selected, the Inspector offers "Move to…" another
component and "Delete all". "Delete all" removes the same things as the
Delete key: the variables with their pipes, clouds and links.

## Move things around

With the Select tool, drag a stock, a variable, a flow's label (its valve),
a cloud or a region's title.

- Pipes and arrows follow what you move.
- When you drag a flow's valve, its pipe is drawn again through the new
  spot. A valve dropped onto a stock or a variable moves just clear of it,
  so the pipe never runs across it, and a pipe drawn again enters a stock
  beside the pipes already there rather than on top of them.
- **Alt+drag** a valve to slide it along the pipe it already has. Without
  a keyboard: choose "Slide along its pipe" in the valve's menu, then drag
  the valve.
- When you select a flow together with both its ends and move them all, the
  pipe keeps its shape.
- Dragging a region by its title moves everything inside it.
- Dropping a variable into another component's region moves the variable
  to that component.
- A region grows when you drop a variable at its edge.

### Auto layout

The editor lays out a model that has no positions yet by itself: a model
written in code, opened without its layout file, or variables an AI
assistant adds. It does so in two steps:

1. the **stocks and flows** first: each chain of stocks runs from left to
   right, with its flows in between and its stocks level, clouds at the open
   ends;
2. then the **other variables** (auxiliaries, parameters, lookups, data)
   around them, each near the variables it is linked to, so the arrows stay
   short, and none on top of another or across a pipe.

Each component is laid out inside its own region, and the regions inside
their modules, arranged by the links between them (see
[the module overview](modules.md#The-module-overview)). This automatic
placement is not an edit: it doesn't mark the model as changed, and Ctrl+Z
doesn't undo it.

![A model without positions, laid out by the editor](../assets/guide/auto-layout-new-model.png)

When a variable arrives without a position (an AI assistant adds one, for
example), only that variable is placed: next to the variables it is linked to, moved just
enough not to overlap anything. Nothing else on the map moves.

To lay out again what is already on the map, click **Auto layout** (bottom
left of the map) and choose:

| Choice | Lays out | Shown when |
|---|---|---|
| Whole map | every region, and the regions and modules arranged again by the links between them | always |
| Module overview | only the arrangement of the regions and modules; what is inside each region moves with it, unchanged | the model has two regions or more |
| Region: *name* | the selected region (click its title first) | a region is selected |
| Selection (*n* variables) | the selected variables, where they are; the others stay and the selected ones move off them | two or more variables are selected |

A region's menu (right-click or long-press its title) has **Auto layout**
too. The map says how many variables (or, for the module overview, regions)
it laid out, and one Ctrl+Z puts them all back where they were. When the result no longer fits on the screen, the
view zooms out to show all of it.

![An imported diagram as drawn](../assets/guide/auto-layout-before.png)

![The same model after Auto layout → Whole map](../assets/guide/auto-layout-after.png)

Auto layout draws the diagram again from its structure, so it doesn't keep
your arrangement; to keep it and only move overlapping symbols apart, use
Tidy overlaps.

### Tidy overlaps

**Tidy overlaps** (next to Auto layout, and in a region's menu) moves
overlapping symbols apart, as little as it can, so that the drawing stays
the one you know: each symbol only moves as far as it must, and what was
left of, above or next to what stays so. Pipes stay straight: a valve level
with its stock (or cloud) stays level with it and moves only along the
pipe, so a valve dropped on its tank goes back beside it, never above or
below it with the pipe bent round the tank. Select a region to tidy all of it,
or some variables to move only those (the others stay put and the chosen
ones make room). A selection without overlaps says "No overlaps here" and
changes nothing. One Ctrl+Z puts everything back.

The editor never does this by itself on a model you drew or opened. It does
it once right after an [import](import-export.md), when the imported diagram
has overlapping labels: an `.mdl` sketch is drawn with small symbols, and
on the map the names are larger. The map then says how many symbols it
moved; Ctrl+Z shows the diagram exactly as it was drawn.

![An imported diagram as drawn: names overlap](../assets/guide/tidy-overlaps-before.png)

![The same diagram after Tidy overlaps](../assets/guide/tidy-overlaps-after.png)

### Parameters: show, fade, hide or tuck them

Parameters (constants such as `birth_rate = 0.03`) often fill a map with
small pills and arrows. The Parameters button above the map changes how
they are drawn:

- **Show**: drawn like everything else (the default).
- **Fade**: drawn faintly, their arrows too, so the stocks and flows stand
  out.
- **Hide**: not drawn at all, with their arrows. A parameter you select (in
  the Inspector, with Find, or in the Problems tab) is still drawn. The
  Inspector of a variable lists the parameters it uses, with their values,
  under Uses: click one to select it.

This choice belongs to your browser, not to the model: it isn't saved in
the model's files, and it stays the same when you open another model. The
button says "Parameters (faded)" or "Parameters (hidden)" so you don't
forget it is on.

**Tuck beside their users** moves each parameter close beside the variable
that uses it, on the side away from that variable's other arrows and clear
of the other symbols. It moves:

- with a region selected: the parameters of that region;
- with variables selected: the selected parameters and the ones the
  selected variables use;
- with nothing selected: every parameter.

A parameter that nothing in its own region uses stays where it is. Ctrl+Z
undoes the tucking in one step.

## Rename a variable

Double-click it on the map, or select it and press F2 or Enter, or choose
Rename in its menu (right-click, or long-press on a touch screen). Type the
new name and press Enter (Esc cancels; tapping elsewhere keeps the new
name). You can also edit the name at the top of the Inspector.

Renaming changes every equation that uses the variable.

## Delete

Select one or more things and press Delete (or Backspace), use the bin
button in the Inspector, or choose Delete in a variable's menu. A deleted
flow takes its pipe and clouds with it.
Flows of a deleted stock stay, with clouds at the free ends.

Equations that used a deleted variable keep its name and show an
"unknown name" error, so you can see what to fix.

A region can be deleted only when it is empty: move or delete its
variables first.

Delete and Backspace do nothing while the keyboard is in the side panel,
the toolbar, the results panel or on a button of the lens window, so you
can't delete a variable by accident while editing a field. In the lens's
diagram they delete the selected variables, as on the map.

## Copy, cut, paste and duplicate

Select what you want to copy (variables, stocks, flows, a box of them, or a
region by its title), then:

| Keys | Toolbar | Action |
|---|---|---|
| Ctrl+C | Copy | Copy the selection |
| Ctrl+X | Cut | Copy it, then delete it (as the Delete key does) |
| Ctrl+V | Paste | Paste what you copied |
| Ctrl+D | Duplicate | Paste a copy right next to the selection, without touching the clipboard |

The same entries are in the menus: right-click (or long-press) a variable
for Copy, Cut and Duplicate (of the selection when the variable is in it);
a region's menu has Copy region, Duplicate region and Paste here; a
right-click on an empty spot of the map gives Paste here.

**Where a paste lands.** With Ctrl+V, at the mouse pointer when it is over
the map; with the toolbar button, in the middle of the view; with Paste
here, where you clicked. Pasting the same thing again at the same spot
puts each copy a little further right and down, so they don't pile up.
The pasted things go into the region (component) they land in, and they
are selected, ready to be dragged somewhere else.

**What a copy takes with it.** The variables with their equations, units,
descriptions, limits and positions; the arrows between them; the
dimensions they use (and, for a subrange, the dimension it belongs to);
units the model defines itself. A copied region takes everything inside
it and is pasted as a new region.

**Names.** A name that is already taken gets the next free one:
`population` becomes `population_2`, a copy of `population_2` becomes
`population_3`, and a region titled "Teacup" becomes "Teacup 2". Equations
inside the pasted things are rewritten to follow, so a copy of a stock and
its flow use each other, not the originals. An equation that uses
something you didn't copy keeps that name: it works when the model has a
variable of that name, and otherwise the variable shows the usual "not a
variable of the model" warning. The message over the map lists what was
renamed and what is missing.

**Flows and stocks.** A flow copied without its stock gets a cloud where
the stock was. A stock copied without one of its flows leaves that flow
out of its rate (copy them together to keep them connected).

![A stock, its flow and a parameter pasted next to the originals: renamed, using each other, selected](../assets/guide/copy-paste.png)

A paste is one step of the history: Ctrl+Z takes it all back. Cut followed
by Undo puts back what you cut, and the cut copy stays on the clipboard.

**Between models.** The copy goes to the computer's clipboard as text (a
small JSON document), so you can paste it into another model: open the
other model, in the same tab or another tab or window, and paste. If the
model you paste into has a dimension of the same name with other elements,
it keeps its own and the message says so.

When the browser doesn't let the page use the clipboard (the app opened as
`http://` from another computer on the network, for instance), Ctrl+C and
Ctrl+V still work. The Copy and Paste buttons then use a copy the app keeps
itself, shared by the tabs of the same app address.

## Undo and redo

Ctrl+Z undoes, Ctrl+Shift+Z or Ctrl+Y redoes (Cmd on a Mac), and the
toolbar has buttons for both. There is one history for the whole model,
shared by every browser tab and by AI assistants
([AI assistants](ai-assistants.md)): Ctrl+Z also undoes an edit Claude made.

While you type in a field or an equation, these keys undo and redo the
typing instead.

## Find a variable

Press **/** to open the search box. Type part of a name or title, pick a
result with the arrow keys and press Enter (or click it): the map flies to
the variable and selects it. Esc closes the box.

![Searching for "temp"](../assets/guide/search.png)

The Inspector also has a "Find a variable…" box when nothing is selected.

## Move around the map

- Drag an empty part of the map (with the Select tool) to pan.
- Use the mouse wheel to zoom, or pinch with two fingers.
- The buttons at the bottom left zoom in, zoom out and **fit the view** to
  the whole model.
- A model opens with the whole of it in view. A small model (no modules, up
  to 80 variables) always opens close enough to show its variables rather
  than a card, even if it then sticks out a little on a small screen.
- The small overview map at the bottom right can be dragged and scrolled
  too. It outlines the modules and fills the components, and shows the
  variables in their kind's colour (stocks plum, flows peach, the pills in
  their own colours), so even a model of thousands of variables reads at a
  glance. It only shows while part of the model is off screen: when the
  whole model fits the view it would only cover part of it. The last button
  under the zoom buttons switches it off and on (the editor remembers the
  choice). On a small window or a tablet it is drawn smaller.
- Double-click a module or component card to zoom to it (see
  [Modules and lenses](modules.md)).

When you zoom in far enough, parameters show their value after the name.

## Give the map more room

- **Focus map** (toolbar, or Ctrl+Shift+F) hides the side panel and the
  results panel so the map fills the window. Press it again to get both
  panels back as they were. The editor remembers the choice.
- **Full screen** (toolbar) hides the browser's own bars too, which helps
  most on a tablet; Esc or the same button leaves it. Full screen together
  with focus leaves only the toolbar and the map. The button is missing
  where the browser has no full screen mode.
- The **side panel** can be hidden on its own with the › tab on the map's
  right edge and brought back with the "‹ Panel" tab. Drag its left edge
  to make it wider or narrower; the editor remembers the width.

While the side panel is hidden, selecting a variable doesn't open it (so
the map keeps its room); open the panel with the "‹ Panel" tab to edit the
selection in the Inspector, which also leaves focus mode. Renaming on the
map (double-click, F2 or Enter) still works without it.

On a touch screen narrower than about 1300 pixels the side panel starts
hidden.

## What the symbols mean

| Symbol | Meaning |
|---|---|
| Rounded box (a tank) | stock |
| Thick ribbon with a label and an arrow | flow; the arrow shows its direction |
| Dashed circle | cloud: a flow's source or sink outside the model |
| Label with ● | auxiliary |
| Label with ◆ | parameter |
| Label with a small line chart | lookup |
| Label with a clock | data series |
| Label with t₀ | initial (computed once, at the start) |
| Thin curved arrow | information link (one variable used in another's equation) |
| Stacked shadow and a tag such as `cup` | an array over that dimension |
| Badge such as `smooth` or `delay` | the equation uses an operator with memory |
| Red ring and "!" | the variable has an error (hover to read it, or select it: the Inspector lists it) |
| Dashed outline | the variable has a warning |

## The map after a run

After a run, the map shows the results of the active run (the one selected
in the results panel):

- each **tank fills** to the stock's value, compared with its lowest and
  highest values in the run (and its limits, if it has any), and shows the
  value: in white on the fill when the tank is full enough, just above the
  fill line when it is low, and otherwise on a small light label, so the
  fill line never crosses the number;
- each **flow ribbon** is as wide as the flow is large (compared with the
  largest flow of the run), its label shows the value, and its arrow turns
  round when the flow is negative;
- white dashes run along the ribbons in the direction of the flow. The ≋
  button at the bottom left stops or starts this animation (your choice is
  remembered).

![Tanks and ribbons after a run, with the time cursor at 1.75 minutes](../assets/guide/run-look.png)

The **time cursor** at the bottom of the map chooses the moment shown; it
starts at the final time, and goes back to it when another model is opened
(which also clears the runs, the compared runs, the slider settings and the
last **Check model**). For an array, the tank and ribbon show the sum of
its elements.

## On a touch screen

The map works with fingers alone (a tablet with no keyboard and no mouse):

| Gesture | Action |
|---|---|
| Tap | Select a stock, flow, variable, pipe, link or region title; tap empty space to clear the selection |
| Drag (Select tool) | Move what is under the finger; on empty space, pan the map |
| Two fingers | Pinch to zoom, move them together to pan, with any tool |
| Long-press a variable | Its menu: Rename, Add to selection / Remove from selection, Copy, Cut, Duplicate, Delete; for a valve, Slide along its pipe |
| Long-press a region's title or card | Select region, Zoom to it, Auto layout, Tidy overlaps, Copy region, Duplicate region, Paste here |
| Long-press empty space, then drag | Draw a selection box (the box starts once the hint "Drag to draw a selection box" shows) |
| Tap (Stock, Auxiliary, Parameter, Lookup, Initial, Data tool) | Add one there |
| Drag (Flow, Link or Region tool) | Draw, as with the mouse |
| Tap a link, then drag its handle | Bend the link |
| Tap a link, then double-tap it | Add a point the link passes through (double-tap a point to remove it) |
| Tap a pipe, then drag one of its bars | Move that stretch of the pipe |

Pills, valves, clouds, pipes, links, ports and the handles of arrows have larger
touch targets when the screen is a touch screen, and the overview map is
smaller to leave room. Long-press works only with the Select tool, so it
never gets in the way of drawing.

## Current limitations

- Paste takes model fragments only: Julia code (DSL text) on the
  clipboard isn't read; add such code in the Code tab.
- A variable of a named component pasted into another component keeps its
  equations as they were: references to other components may need fixing
  (the message lists them).
- Regions can't be resized by hand (they grow when you drop a variable at
  their edge) or renamed on the map (use the Comps tab).
- Variables are added one at a time with the mouse.
- An import done by an AI assistant isn't tidied by itself: use Tidy
  overlaps.
- In a very large component (more than about 750 variables besides its
  stocks and flows), the second step of the automatic layout places each
  variable near its neighbours without the finer spacing, so links can be
  longer there.
- A stock moved by Tidy overlaps can leave a small bend in a pipe that
  already had an elbow (only straight pipes are kept straight); drag the
  valve to straighten it.
