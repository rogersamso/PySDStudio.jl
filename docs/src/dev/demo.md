# Demo script

A 15-minute live demo of PySDStudio for a system dynamics audience, projected
from a laptop, with a tablet showing the same editor. It uses only the demo
models teacup, SIR and workforce (a folder of their projects, here
`~/PySDStudio-demo`, each with its `.mdl` and its translated `_dsl` project)
and fixtures of the repository. The end-to-end test `ui/e2e/demo-flow.e2e.ts`
follows the same steps on the mock engine, so a change that breaks one fails
in CI.

Each step says what to click, what to say, and what to do if it goes wrong.
Times are a guide: the whole runs in about 13 minutes, which leaves 2 for
questions or a slow moment.

## Before the demo

### Once, a few days before

1. Update and build: `git pull` in the PySDStudio checkout, then in `ui/`
   run `npm install` and `npm run build`. In `mcp/`, `npm install` (it also
   builds). An old `ui/dist` shows an old editor.
2. Python PySD for the import step: check that
   `ENV["PYSDSTUDIO_PYTHON"]` points to a Python with PySD 3.15 or newer
   (or a checkout of PySD with the Julia translator, through
   `PYSDSTUDIO_PYTHONPATH`); see [Import and export](../guide/import-export.md).
3. Lay out the demo models once and save them, so they look good from the
   first second. Their saved layouts come from the `.mdl` sketches, where
   names overlap on the map. For each of **teacup**, **SIR** and
   **workforce**: open it, click the region title "View 1", then **Auto
   layout** → Region (bottom left of the map), then Save (Ctrl+S). Stocks and
   flows end up in a row, nothing overlaps and no pipe bends. (**Tidy
   overlaps** keeps the sketch but leaves pipes that bend around a stock in
   SIR and workforce, and the valve covering teacup's tank.)

   This changes only the `.studio.json` files (the drawing), never the
   equations. Save also rewrites the comment line at the top of `dims.jl`
   and `names.tsv` in the editor's words; the code is the same.
4. Make the working copy the demo will use (the reset below makes it again):

   ```sh
   rm -rf ~/PySDStudio-demo-live
   cp -r ~/PySDStudio-demo ~/PySDStudio-demo-live
   ```

5. AI assistant (optional step 8): register the MCP server with Claude Code
   as in [AI assistants](../guide/ai-assistants.md) and try `get_model` once.

### On the day

Fifteen minutes before the start:

1. Start Julia **with threads** and the editor on teacup:

   ```julia
   # in a terminal: julia -t auto
   using PySDStudio
   studio(path = expanduser("~/PySDStudio-demo-live/teacup/teacup_dsl"))
   ```

   With threads, `studio()` warms up in the background for about a minute:
   it builds and runs a tiny model so that the runs of the demo take well
   under a second. Without `-t auto` it doesn't, and every run freezes the
   editor while it lasts. (Rehearsal, 2026-12-25: the editor answers 20
   seconds after `studio()`; a teacup run straight away took 11.5 s, after
   the warm-up 0.1 to 0.3 s.)
2. Run each model once (it compiles what the warm-up didn't): teacup (Run),
   then Open… → `SIR/SIR_dsl` → Run (about 3 s the first time), then
   `workforce/workforce_dsl` → Run (about 7 s), then back to teacup. Opening
   another model clears the runs, so the demo starts with an empty runs list.
   Also import `SIR.mdl` once and throw it away (Reset step 2 removes it):
   the first import starts Python and takes 12 to 18 s, the next ones about
   1.5 s.
3. Browser: one tab only, the editor's address from the terminal. Zoom
   **125 %** (Ctrl and +) on a 1920 × 1080 projector, **100 %** on a
   1366 × 768 one (at 125 % the map is only about 330 pixels high there,
   workforce sticks out at the top and bottom, there is little room to draw
   the population model, and the toolbar loses its two ends). **Full screen** (F11, or the
   toolbar's Full screen button).
4. Status bar: **theme: light** (reads better on a projector), **autosave
   off**. Focus mode off. Results panel open.
5. Tablet: open a tunnel to the laptop and the same address on the tablet
   (see [The tablet](#The-tablet)). Check that a click on one shows on the
   other.
6. Close notifications, chat and mail on the laptop. Plug in the power.

### The tablet

The editor only listens on the laptop itself (`127.0.0.1`), so the tablet
reaches it through an SSH tunnel. On the tablet (in a terminal app):

```sh
ssh -N -L 8765:127.0.0.1:8765 <you>@<laptop>
```

then open `http://127.0.0.1:8765/#token=<token>` in the tablet's browser.
The token is the one the terminal printed (also in
`~/.pysdstudio/server.json` on the laptop). Both screens show the same model
and every edit appears on both. On the tablet the toolbar shows labels under
the icons and doesn't fit: swipe it sideways for the last buttons (Code);
Run stays pinned at its right end. At 1280 pixels wide the
side panel starts hidden: tap **‹ Panel** at the right edge of the map for
the Inspector. In the file dialogs one tap on a file opens it (no
double tap).

The tablet's files aren't on the laptop: **Upload** in the toolbar sends a
model, a project folder or `.zip`, or data files from the tablet to the
laptop's engine (they land in `~/.pysdstudio/uploads` on the laptop and
open from there), and **Download** saves the model as a `.zip` or a run's
CSV on the tablet (see
[Work from another device](../guide/import-export.md#Work-from-another-device:-upload-and-download)).
To try it during the rehearsal: Download `teacup.zip` on the tablet, then
Upload it again; the same model opens on both screens.

**Fallback:** if the tunnel doesn't come up, skip the tablet; nothing else
depends on it.

## The storyline

### 1. What it is (teacup, 1 minute)

Teacup is open, tidied, with no runs.

- *Say:* "PySDStudio is a stock-and-flow editor for PySD.jl. You draw as in
  any SD tool, but the model is saved as plain Julia code that runs without
  the editor."
- Point at the four parts: toolbar, map, side panel (Inspector), results
  panel.
- Click **Code** (toolbar, top right), then the tab `equations.jl`: the
  `@equations` block is the model. Close it (×).

**Fallback:** none needed.

### 2. Run, look, play (teacup, 2 minutes)

- Click **Run** (or Ctrl+Enter); it takes well under a second. The tank fills to the cup's temperature,
  the flow ribbon's width shows the heat loss, and the plot shows the
  temperature falling to the room's.
- Drag the **time cursor** at the bottom of the map from right to left: the
  tank and the ribbon follow the run.
- In the results panel click **Sliders**, and drag **Characteristic Time**.
  A run starts by itself a moment after you stop ("Sliders" in the runs
  list); the plot changes. Tick the box in front of **Run 1** to compare: the
  first run is dashed.
- *Say:* "Every parameter with limits gets a slider; slider runs never
  change the model."

**Fallback:** if a run takes long (the warm-up didn't happen), say "the first
run compiles the model" and wait; the next ones are instant.

### 3. A mistake (teacup, 1.5 minutes)

- Click the flow **heat loss to room** on the map. The Inspector shows its
  equation.
- Edit it to `(teacup_temperature - room_temperatur) / characteristic_time`
  (remove the last "e" of room) and press Enter. The unknown name is
  underlined, the Inspector lists the problem, and the flow gets a dashed
  outline on the map.
- Click **Run**: a red box at the bottom left of the map says the model
  doesn't build and which name is missing, and the failed run is red in the
  runs list.
- Fix the typo, Enter, **Run**: fine again. Close the error box (×) if it
  is still there.
- *Say:* "Problems show while you type, and the Problems tab lists them all.
  One Ctrl+Z undoes any edit."

**Fallback:** Ctrl+Z brings the equation back.

### 4. A model from scratch (3.5 minutes)

- **New model** (first toolbar button), name `population`, Create. If it
  asks about unsaved changes, continue: the teacup copy doesn't matter.
- **Stock** tool (S), click the middle of the map, type `population`, Enter.
- **Flow** tool (F), drag from empty space on the left onto the stock, type
  `births`, Enter: a cloud on the left. Again from the stock to empty space
  on the right: `deaths`.
- **Parameter** tool (P), click under the births valve: `birth_rate`. Then
  select it and press **Ctrl+D** (Duplicate): a copy appears next to it
  ("Duplicated birth_rate → birth_rate_2" over the map);
  double-click the copy, rename it `lifetime` and drag it under deaths.
  (*Say:* "copy and paste work too, also between models: Ctrl+C, Ctrl+V".)
- **Link** tool (L), drag from `birth_rate` to `births`: the equation of
  births becomes `0 + birth_rate`.
- Equations, each in the Inspector (click the variable on the map first):
  - births: `population * birth_rate`
  - deaths: `population / lifetime`
  - population: initial value `1000`, unit `people`
  - birth_rate: value `0.03`, unit `1/yr`, limits min `0`, max `0.1`
  - lifetime: value `70`, unit `yr`
- **Run**. Click the stock: the plot shows it growing.
- In **Sliders**, drag birth_rate below 1/70 ≈ 0.014: the population falls.
- *Say:* "Units are checked when you ask: the Problems tab, **Check
  model**." (Give the flows the unit `people/yr` first, or it reports them.)

**Fallbacks:** a mis-drawn flow: Ctrl+Z and draw again. A unit that doesn't
exist (for example `person`): the run says "unknown unit `person` … such as
people, dollar, month or 1/yr, or define it in the Units tab"; type
`people`. If time is short, skip the units: the model runs without them.

### 5. Import an .mdl model (SIR, 2 minutes)

- **Import .mdl / XMILE…**, go to `~/PySDStudio-demo-live/SIR`, choose
  `SIR.mdl`, **Import** (about 1.5 seconds when Python was started by the
  import made before the demo, 12 to 18 seconds otherwise: Python PySD
  translates it). Continue without saving the population model.
- The map is laid out from the model's own sketch; a message says how many
  symbols were moved apart because names are larger on the map than in the
  sketch.
- Press **Ctrl+Z**: the diagram exactly as drawn, names on top of each
  other. **Ctrl+Shift+Z**: tidied again. (The tidied SIR has its two flows
  bending down below the stocks; Auto layout → Region straightens it, if
  someone asks.)
- **Run**. Click the **contact infectivity** parameter, give it limits `0`
  and `1` in the Inspector, then click the **infectious** stock (the plot
  follows the selection: with the parameter selected it shows a flat line)
  and move the slider: the epidemic peak moves.
- *Say:* "The import goes through PySD's translator to Julia. The model is
  now a PySD.jl project like the others."

**Fallback:** if the import fails (Python), open the ready translation
instead: Open… → `SIR/SIR_dsl` → Open this folder. Everything else in this
step works the same.

### 6. Understand a bigger model (workforce, 2 minutes)

- Open… → `workforce/workforce_dsl` → **Open this folder**. **Run**. The
  whole model is in view, its names small on a laptop screen: the search
  below zooms in.
- Press **/**, type `hiring`, Enter: the map flies to it and selects it.
- **Lenses** (top right of the map) → **What drives this?** (about 1.2 s):
  the variables hiring depends on, two steps back, laid out on their own.
  Then **Loops through this**: three feedback loops through hiring; click
  one to show it, each marked R (reinforcing) or B (balancing). They go
  through a lookup (effect of pressure on hiring); its points rise, so it
  passes the sign on unchanged.
  **Show on map** goes back. Close the lens window (×).
- *Say:* "Lenses never move the map; you can save them, and string views
  into a story to present a model."

**Optional, modules (1 minute):** Open… → the repository's
`test/fixtures/dsl/supply_chain` folder. Two namespaced components,
retailer and wholesaler, with their input and output ports, and a line from
each output to the input it feeds. **☰ Modules** (top left of the map) lists
the components; zoom out and the regions turn into cards with the number of
links between them.

**Fallback:** if the lens window is slow to lay out, close it and use the
search only.

### 7. Results out, model kept (1 minute)

- In the runs list click **CSV**: the long table (variable, element, time,
  value) downloads. The ▾ next to it has the wide CSV and Excel.
- **Save** (Ctrl+S). Move a variable, then Open… the same folder again
  without saving: the layout as saved comes back. Or simply: "everything you
  see is in the project folder, `.jl` files plus the drawing".
- **Focus map** (Ctrl+Shift+F) hides the panels; again to bring them back.
- The **theme** button in the status bar: light ↔ dark.

**Fallback:** none needed.

### 8. An AI assistant (optional, 1.5 minutes)

Only if Claude Code (or another MCP client) is set up with the pysdstudio
MCP server. In it, ask:

> Build a predator–prey model: rabbits and foxes, rabbits grow 110 % a year,
> foxes die at 40 % a year, each fox eats rabbits in proportion to how many
> there are. Give the parameters limits so I get sliders. Run it for 50
> years.

The variables appear on the map as the assistant adds them, and its run
lands in the results panel. Select the region and **Auto layout** → Region.
Ctrl+Z
undoes its edits like yours.

**Fallback:** skip it and show the picture in
[AI assistants](../guide/ai-assistants.md).

### 9. On the tablet (along the way)

At any step, do one thing on the tablet instead of the laptop: move a
slider, tap a variable, or press Run. The projector follows. Long-press a
variable for its menu (rename, delete).

## Reset

Between rehearsals, or after the demo:

1. In the Julia REPL: `PySDStudio.stop_studio()`.
2. In a terminal:

   ```sh
   rm -rf ~/PySDStudio-demo-live
   cp -r ~/PySDStudio-demo ~/PySDStudio-demo-live
   ```

   This also removes the `SIR_studio` folder the import made, and any model
   saved during the demo.
3. Start again as in [On the day](#On-the-day) (`studio(path = …)`, then a
   run of each model).
4. In the browser: theme light, focus mode off, results panel open, zoom
   125 %. Reload the tab with the new address and token.

## Timings (rehearsal, 2026-12-25)

Measured on the laptop with the real engine (`julia -t auto`), after the
warm-up and the runs of [On the day](#On-the-day):

| step | time |
|------|------|
| Run (teacup, SIR, workforce, population) | 0.1 s (0.2 s for the first) |
| Slider run, after letting go | about 0.6 s |
| Import `SIR.mdl` | 12 to 18 s the first time, about 1.5 s after |
| Open a model | about 1 s |
| Lens "What drives this?" | about 1.2 s |
| Open `supply_chain` | 2 to 3 s |
| Run right after `studio()`, before the warm-up ends | 11.5 s |

Rehearsal 2026-12-29 on the real engine, driven by a script at 1920 × 1080
and 125 % (steps 1 to 7, the same results): Run 0.1 to 0.5 s, the first runs
after the warm-up 3.7 s (teacup), 1.3 s (SIR), 1.5 s (workforce); slider run
0.7 s after letting go; the first import of `SIR.mdl` 6 s, the next 1.7 s;
open workforce 0.3 s; lens 0.7 s; open `supply_chain` 1.6 s. Steps 1 to 7
took under a minute of machine time.

The walkthrough took the same steps at 1920 × 1080, 1366 × 768 (100 % and
125 %), 1920 × 1080 at 125 % and on a 1280 × 800 touch screen.

## Known rough edges

- The very first run after `studio()` without threads takes 25 to 35
  seconds (compilation). With `julia -t auto` the warm-up hides it.
- Importing needs Python PySD with the Julia translator; the first
  translation takes about 18 seconds, later ones 2 to 3.
- **Tidy overlaps** can leave a pipe with a detour around its stock (the
  imported SIR shows it); **Auto layout** gives a cleaner drawing of a small
  model.
- The lens window draws a small neighbourhood (five variables) small in the
  middle of its pane, and a loop as one long row whose names can't be read
  at 1920 × 1080; say what the loop is rather than zooming into it.
- A value wider than its tank ("0.947 people" in SIR's recovered, early on)
  touches the tank's sides.
- After undoing every change back to the model as opened, the status bar
  still says "unsaved changes".
- Unknown names in an equation are warnings, not errors (they could be Julia
  values from a code block), so the map shows them dashed rather than red
  until a run fails.
