# Running and results

## Set the simulation time

The **Model** tab of the side panel holds the time settings:

| Field | Meaning |
|---|---|
| Start (t₀) | the initial time |
| Stop | the final time |
| Time step (Δt) | the step of the simulation |
| Save every | how often results are saved |
| Time unit | the unit of time, in Unitful notation: `yr`, `month`, `wk`, `d`, `minute` |

Below them, the tab shows how many steps of Δt the run will take.

![The Model tab](../assets/guide/model-tab.png)

Each of the four times is usually a number. Switch it to **variable** to
read it from a scalar variable of the model instead (a setting that
changes during the run, as some models from other SD tools have).

Under **Numerics**, "Maths" chooses between `julia` (Julia's own
mathematical functions, the default) and `python` (results that match
Python PySD's digit for digit).

## Run the model

Click **Run** (in the toolbar or at the top of the results panel), or press
**Ctrl+Enter** (Cmd+Enter on a Mac). In an equation or a field of the side
panel, Ctrl+Enter first saves what you typed, and the run includes it. It
does nothing while a file dialog (Open, Import, Save as, New) is open.

While a model runs, the Run button and the run's row in the results panel
say how far it has got:

- **Building…**: the model is being built from its equations;
- **Preparing…**: Julia is preparing the first step. The first run of a
  model in a session spends most of its time here, compiling the model;
- **34%**, with a bar: the share of the simulation time done (point at the
  row to see the time reached).

Each row also shows the time since the run started. The **■** button next
to Run, or on the run's row, cancels it. A run that is waiting for another
one to finish is cancelled at once. A running one stops at its next step,
or straight after Preparing if it is still there. A model opened from
Python or ModelingToolkit code can't be stopped halfway: its run goes on
in the background and its results are dropped.

The first run builds the model and compiles its equations: a second for a
small model, about a minute for one of 2,000 variables, a few minutes for
the largest. Later runs of the same model start straight away (a large
model runs in about a second); the model is built again only after you
change it.

If a run fails, a box under the Run button shows the error; × closes it.

## The results panel

![Two runs compared: the slider run (solid lines) and the baseline (dashed)](../assets/guide/results-compare.png)

The panel at the bottom of the window has three columns:

- on the left, the **runs**, newest first;
- in the middle, the **plot** (or the table);
- on the right, the **variables** to show, or the **sliders**.

Click "▾ Results" to fold the panel away, and drag its top edge to make it
taller or shorter. Drag the edges between the columns to make the runs
list or the variables column wider or narrower; double-click an edge to
set it back.

The panel shows the newest finished run as soon as it ends, including runs
started from another browser tab or by an AI assistant. Click another
finished run to make it the active run; the map then shows its values too
(see [The map](map.md)).

### Choose what to plot

With **follow canvas** ticked (the default), the plot shows the variables
selected on the map. When nothing is selected, it shows the first few
stocks.

Tick variables in the list to choose them yourself (this turns "follow
canvas" off); type in "Search variables…" to find them. For an array, the
element buttons under its name choose which elements to plot, one
dimension per row; **all** and **none** at the start of a row turn every
element of that dimension on or off at once. Lookups can't be plotted.

### Read the plot

- Each variable has its own colour. The active run is drawn with solid
  lines; compared runs with dashed or dotted lines.
- The legend under the plot shows the values under the mouse.
- Drag across the plot to zoom into a stretch of time; double-click to zoom
  out again.
- When the variables have different units, the axis says "mixed units" and
  the legend gives each unit.

**Table** (top right of the panel) shows the same series as numbers. Long
runs show only some of the rows; export the run to get them all.

Values that are only rounding noise of the computation, such as `2.2e-16`
for a stock that has emptied, show as `0` in the legend, the table and on
the map: a value counts as noise when it is under a millionth of a
millionth (10⁻¹²) of the series' range (or of 1 when the series is flat).
Each variable is measured against its own values: a small flow next to a
much larger one keeps its value. Exported files keep the numbers exactly as computed.

## Compare runs

Tick the box in front of a run to draw it on top of the active run. You can
compare as many runs as you like.

To keep track of runs, click a run's name and type a new one. The new name
is only shown in this browser tab: it isn't saved, and exported files keep
the original name.

## Try other parameter values with sliders

![Sliders for the parameters with limits](../assets/guide/sliders.png)

The **Sliders** tab (next to Variables) has a slider for each parameter
that has a plain number as its value and **limits** (minimum and maximum,
and optionally a step) in the Inspector. A missing bound is replaced by a
range around the current value.

- With **live** ticked, moving a slider starts a run named "Sliders" a
  moment after you stop. Each new slider run replaces the previous one, so
  the runs list doesn't fill up. Click **keep** on a slider run to keep it.
- With **live** unticked, set the sliders and click **Run with these
  values**.
- **Reset** puts the sliders back to the model's values.

Slider values apply to those runs only: the model itself doesn't change.
To change a parameter for good, edit its value in the Inspector.

## Export a run

Each finished run has a **CSV** link in the runs list, and a **▾** button
next to it with the other formats (the **Download** button of the toolbar
lists the same links for every run, handy on a tablet: see
[Work from another device](import-export.md#Work-from-another-device:-upload-and-download)):

- **CSV** (the link, and first in the menu): a *long* table, one row per
  variable, element and saved time, with the columns `variable`, `element`
  (such as `north,a`), one column per dimension of the model (the element of
  that dimension, empty when the variable doesn't have it), `time` and
  `value`. It stays a handful of columns however large the model is, and
  spreadsheets, pandas-style tools and Julia's DataFrames read it directly:

  ```julia
  using CSV, DataFrames
  df = CSV.read("Run 1.csv", DataFrame)
  subset(df, :variable => ByRow(==("stock")), :region => ByRow(==("north")))
  ```

- **CSV, wide**: one row per saved time and one column per variable and
  element, as a spreadsheet of the run. A large model has tens of thousands
  of columns.
- **Excel**: an Excel workbook laid out as the wide CSV (more sheets when
  there are more columns than a sheet holds). It is offered only when the
  saved times fit in a sheet's rows; above about a million cells the editor
  asks first, since such a workbook is slow to write and to open.

## Delete a run

Click × at the end of a run in the list.

Runs are kept in memory while the editor runs (the last 50 of them). They
are not saved with the project and are gone when you stop the editor, or
when you open, import or start another model (opening the same project
again keeps them). The next run is then "Run 1" again.

## Current limitations

- Parquet export isn't available yet; only CSV and XLSX.
- From the interface, parameter values can only be changed for a run with
  the sliders (scalar parameters with limits). Other per-run changes are
  not in the interface yet: other time settings for one run (possible with
  the AI assistant tools) and another input sheet for one run, a scenario
  (possible through the engine's HTTP API).
- Run names you type are not saved.
- There is no button to save results with the project; export them.
