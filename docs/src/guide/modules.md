# Modules and lenses

Large models need structure. PySDStudio gives you three levels of it:

- **components**: the equation sets of the model, each drawn as a region
  and saved in its own file;
- **modules**: groups of components (and submodules), such as
  "Energy/Supply", drawn as larger regions around them;
- **lenses**: views of part of the model (what drives a variable, a
  feedback loop, a filter), drawn on their own without moving anything on
  the map.

## Components

Every model has at least one component. Each component is a region on the
map, and each is written to its own `.jl` file.

The **Comps** tab of the side panel lists them. Click a component to open
it:

| Field | Meaning |
|---|---|
| Id | the Julia variable that holds the equation set |
| Name | a name makes it a *namespaced* component (see below); empty = unnamed |
| Title | the title shown on the map |
| Module | where it sits in the module tree, for example `Energy/Supply` |
| File | the file it is saved in (by default named after the id, inside its module's folder) |
| Metadata | other settings of the equation set, kept as they are |

At the bottom of an open component you can delete it, either together with
its variables or moving them to another component first. The last
component can't be deleted.

To add a component, type an id at the bottom of the tab and click **Add**
(untick "namespaced" for an unnamed one), or draw a region with the Region
tool on the map (that gives an unnamed component called "Region 1", "Region
2"…).

To move variables to another component, drag them into its region, use the
Component field of the Inspector, or select several and use "Move to…".

### Unnamed and namespaced components

The variables of all **unnamed** components share one set of names, as if
they were one big equation set. This is what models imported from other SD
tools use.

A **namespaced** component keeps its names apart: from elsewhere its
variables are written with the component's name in front
(`retailer.inventory`). It talks to the rest of the model through the
variables you mark as **input** or **output**, in the Inspector (Component
I/O) or in the Inputs / outputs table of the Comps tab. An input can have a
default value, used when nothing connects it.

On the map, a namespaced component shows its inputs as ports on its left
edge and its outputs on its right edge, with a line from each output to the
inputs it feeds. Click a port to select its variable.

![A namespaced component with its input ports on the left and output ports on the right](../assets/guide/ports.png)

## Modules

A module is a name you give to a group of components. Type it in the
**Module** field of a component in the Comps tab; a `/` makes a submodule
(`Energy/Supply` is the submodule Supply of the module Energy). The field
suggests the module paths already in use. Leave it empty for a component
that belongs to no module.

Modules change only how the model is organised, never its names: a
variable in a module is used in equations exactly as before.

On the map, each module is a region drawn around its components and
submodules. On disk, a component in a module is saved in one folder per
level, named after the modules: `energy/supply/coal.jl`.

### Group components by their titles

Models from other SD tools often put the module in the title of each view,
before a separator: "CLIMATE-Carbon cycle", "Energy: availability". The
**Group by title prefix** button at the top of the Comps tab turns those
prefixes into modules:

- when more than half of the components without a module have such a
  title, each of them gets the prefix as its module and the rest as its
  title ("CLIMATE-Carbon cycle" → module "Climate", title "Carbon cycle");
- separators are `-`, `:` and `.`;
- a prefix written in capitals becomes a capitalised word ("CLIMATE" →
  "Climate"); otherwise it is kept as written;
- inside a module, titles that share a second prefix make submodules
  ("ENERGY-SUPPLY-Coal" and "ENERGY-SUPPLY-Oil" → module "Energy/Supply"),
  but only when at least two components share it, so a dash inside a name
  ("CO2-eq") stays.

The files move into the module folders too. Importing an `.mdl` model does
this for you when the translator gives no modules (see
[Import and export](import-export.md)). Like every edit, it can be undone.

## Zoom in to open modules

When you zoom out, regions turn into **cards**: a card shows the region's
title and how many submodules, components, stocks, flows or variables it
holds. The links between two regions are combined into a single arrow with
the number of links it stands for.

![A large model zoomed out: one card per module, with the number of links between them](../assets/guide/modules-far.png)

As you zoom in, a module **opens** when its card gets large on the screen,
and shows its submodules or components as cards in turn. From about 45 %
zoom, every region shows its variables.

![Zoomed in on the submodule Carbon cycle: its four components as cards](../assets/guide/modules-open.png)

Double-click a card to zoom straight to it (or choose "Zoom to it" in its
menu: right-click it, or long-press it on a touch screen). You can drag cards to arrange
the map; everything inside moves with them. The time cursor is hidden while
the map shows cards.

## The module navigator

When the model has modules or several regions, a **☰ Modules** button sits
at the top left of the map. It opens a tree of modules, submodules and
components, with the number of components and variables of each.

![The module navigator](../assets/guide/navigator.png)

- Click a row to fly to it; double-click to zoom to fit it.
- Click ▾ / ▸ to fold and unfold a branch.
- Type in "Filter…" to find a module or component by name.

## Lenses

A lens shows part of the model in its own window over the map, laid out
automatically, so you can study it without rearranging the map. Open the
lens window with the **Lenses** button at the top right of the map (it
shows how many lenses are saved).

A lens is laid out the way [Auto layout](map.md#Auto-layout) lays out the
map: stocks and flows first, in straight pipes, then the other variables
near the ones they are linked to, none on top of another. When a lens has
no stock, the variable it is about goes in the middle with its causes and
effects around it. A small lens is also drawn the older way (in columns)
and keeps whichever drawing has fewer crossing arrows. The layout runs in
the background, so a large lens never freezes the window.

![A lens: what drives heat_loss_to_room](../assets/guide/lens.png)

Select a variable on the map (opening the lens window keeps the selection),
then in the lens window:

| Action | Shows |
|---|---|
| What drives this? | the variables it depends on, two steps back |
| What does this affect? | the variables that depend on it, two steps forward |
| Loops through this | a list of the feedback loops through it (up to 60), each marked R (reinforcing), B (balancing) or ? (unknown); click one to show it. A lookup on the way counts as + when its points only rise, − when they only fall, and ? otherwise |
| Path to… + Go | the paths from it to the variable you type |

Under **Filter** you can instead show all the variables of some kinds, of a
module or component, over a dimension, with a unit (exact match) or with a
text in their name, title or description; click **Show**. A lens draws at
most 600 variables.

For "what drives" and "what affects" lenses, the ↑ and ↓ buttons in the
lens header change how many steps back and forward it goes.

Inside a lens:

- variables from other regions than the one you started from are drawn
  faded;
- you can select variables (the Inspector shows them), rename them with a
  double-click (or Rename in their menu: right-click, or long-press on a
  touch screen) and use the Link tool, as on the map;
- two fingers pinch to zoom and pan, whatever the tool;
- dragging things moves them in the lens only, never on the map;
- the keyboard shortcuts work as on the map: a tool key picks the tool,
  and Delete removes the selected variables from the model (Ctrl+Z brings
  them back), but not while the keyboard is on one of the lens window's
  buttons;
- **Show on map** flies the map to the variable the lens is about.

**Save lens** keeps the current lens in the model (in the
`.studio.json` file). Saved lenses are listed at the top of the lens
window: click one to show it, double-click (or long-press) to rename it,
× to delete it.
After changing a saved lens (for example its number of steps), **Update
"…"** saves the change.

## Stories

A story is a sequence of views to walk someone through a model. Stories
live at the bottom of the lens window:

1. Click **New story**, then click the story to open it and give it a name.
2. Move the map to the first view you want (and open a saved lens, if you
   want one), write a note, and click **Add step (current view)**. The step
   remembers where the map is, the saved lens on show and the note.
3. Repeat for the next steps.
4. Click ▶ to present: a bar at the bottom of the map shows the note, with
   ‹ and › to go from step to step and × to stop.

Stories are saved in the `.studio.json` file.

## Current limitations

- Lenses with more than 600 variables are not drawn: narrow the filter.
- Steps of a story can be deleted (×) but not reordered or edited.
