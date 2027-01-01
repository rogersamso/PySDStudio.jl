# Import and export

## Import an .mdl or XMILE model

PySDStudio can open models made with other SD tools: `.mdl` files and
XMILE files (`.xmile`, `.stmx`, `.itmx`). It translates them into PySD.jl
code with **Python PySD's translator**, then opens the result like any
other project.

### What you need

- Python with **PySD 3.15 or later** (the first version that can translate
  to Julia). Install or upgrade it with pip in a terminal:

  ```sh
  pip install --upgrade pysd
  ```

- By default PySDStudio runs `python3`. If PySD lives in another Python
  (a virtual environment, for example), set **`PYSDSTUDIO_PYTHON`** to that
  Python. **`PYSDSTUDIO_PYTHONPATH`** adds a folder to Python's path, for a
  PySD source checkout that isn't installed.

You can set them in Julia before importing:

```julia
ENV["PYSDSTUDIO_PYTHON"] = "/home/me/venvs/sd/bin/python"
using PySDStudio
studio()
```

or in the terminal before starting Julia. Python is only needed for
importing and for Python PySD models (below); drawing, editing and
running PySD.jl models don't use it.

### Import a model

1. Click **Import .mdl / XMILE…** in the toolbar.
2. Find the model file and select it (the dialog shows only folders and
   model files).
3. Click **Import** (or double-click the file).

![The Import dialog](../assets/guide/import-dialog.png)

The translation can take a moment. If it fails, a red message at the top of
the window says why, for example that PySD isn't installed for the Python
it tried, that the PySD version is too old, or that PySD couldn't
translate the file. Click the message to close it.

### What the import does

- It makes a new folder next to the model, called `<name>_studio`, and
  copies the model into it, together with the data files the model names
  and the data files next to it. Your original files are not touched.
- PySD translates the copy into a project folder inside it,
  `<name>_studio/<name>_dsl/`, which is the project that opens. Each view
  of an `.mdl` model becomes its own component.
- When the components' titles share module prefixes ("CLIMATE-Carbon
  cycle"), they are grouped into modules (see
  [Modules and lenses](modules.md)).
- The map is laid out from the model's own diagram: variables, valves and
  clouds keep their places, and each view of an `.mdl` model becomes a
  region. Where the diagram's names overlap on the map (its symbols are
  drawn smaller than the map's), the editor moves them apart once, as
  little as it can ([Tidy overlaps](map.md#Tidy-overlaps)); one Ctrl+Z
  shows the diagram exactly as drawn. Copies of a variable that a view shows but another view defines
  (shadow variables) are left out: use a [lens](modules.md) to see where a
  variable comes from.

The imported model is not saved yet (its layout only exists in the
editor): press **Save** (Ctrl+S) to write it into its `_dsl` folder.

### What is supported

What can be imported is what Python PySD's Julia translator handles. The
repository tests every model of its test set (from the SDXorg test models):
translate it, read it, save it, read it again, and run both versions. On
the last run, 28 of the 33 test models translated; all 28 were read and
saved back unchanged, and 25 of them gave the same results after saving.
The models that fail stop in the translator (some XMILE features such as
modules and subscript subranges) or translate into code that doesn't run.
The full table is in
[the corpus table](../dev/corpus.md).

When a model contains Julia code the editor can't draw (helper functions,
types), it keeps that code as it is, in the Code tab of the side panel
(see [Equations and the inspector](equations.md)).

## Open a PySD.jl project

**Open…** opens a project folder, or its main `.jl` file, whether it was
written by PySDStudio, by PySD's translator or by hand. Opening a project
runs its Julia files (that's how the editor reads the model), so open only
models you trust.

Two things in hand-written models are read differently from how they were
written: `for` loops inside `@equations` are read as the equations they
produce, and components written as functions are read as the equation sets
they produce. Saving writes them out that way.

## Open a Python PySD model

Python PySD translates `.mdl` and XMILE models into Python code: a `.py`
file (plus a `modules_<name>` folder when the model was split into its
views). PySDStudio can open such a file to look at the model and run it,
without converting it first.

1. Click **Open…** in the toolbar.
2. Find the `.py` file (the dialog lists `.py` files next to project
   folders and `.jl` files) and double-click it.

![A Python PySD model, open read-only](../assets/guide/python-model.png)

The model opens **read-only**: a banner under the toolbar says so.

### What you can do with it

- **Explore it**: the map, lenses, the navigator and modules work as for
  any model. Stocks, flows, auxiliaries, constants and lookups are drawn
  as usual; the links come from the dependencies PySD recorded. A model
  split into views shows each view as a component, grouped into modules
  and submodules as PySD's folders are.
- **Read the equations**: the inspector shows each variable's equation,
  unit, limits and description, as Python code the way PySD wrote it
  (with `teacup_temperature` instead of `teacup_temperature()`). The
  **Code** button shows the `.py` files.
- **Run it**: **Run** runs it with Python PySD, and the results go to the
  results panel as usual (the run's name ends in "(Python)" and it has a
  small *Py* tag). Sliders work for the constants that have limits, and
  you can export the results to CSV or Excel.
- **Arrange it**: you can move things on the map and make lenses.
  **Save** then writes only the layout, to `<name>.studio.json` next to
  the `.py` file, so the arrangement is there the next time you open it.
  When the original `.mdl` or XMILE file is next to the `.py`, the first
  opening lays the map out from that model's own diagram.

### What you can't do

You can't change the model: the drawing tools are switched off, the
inspector's fields are greyed out, and Delete, Cut, Copy, Paste and
Duplicate do nothing (a message says why). **Save as** is off too: a
Python model can only be saved as a PySD.jl project after converting it.

Running needs Python with **PySD** installed (`PYSDSTUDIO_PYTHON`, as for
importing, above). Reading the model needs only Python itself: the editor
reads the code without running it.

### Convert to PySD.jl

To edit the model, convert it: click **Convert to PySD.jl** in the banner.
PySDStudio makes a PySD.jl project from it and opens it, which you can edit
and save. There are two ways, and it picks the right one:

- **From the original model**, when the `.mdl` or XMILE file the `.py` was
  made from is **next to the `.py` file, with the same name** (`teacup.py`
  and `teacup.mdl`). PySDStudio translates that model again, exactly as
  **Import .mdl / XMILE** does.
- **From the Python code**, when the original model isn't there. PySDStudio
  reads the Python code PySD wrote and writes the same model in Julia:
  stocks, flows, smooths and delays, lookups, Excel inputs, subscripted
  variables and so on. The banner says that this is what will happen.

![After converting from the Python code: what is left to do](../assets/guide/python-convert.png)

After converting, a notice under the toolbar says which way was used. When
the model came from its Python code, the notice also says how many
variables **need attention**: the few equations PySDStudio couldn't write in
Julia (macros, for instance). Each of them is a link to the variable. Such
a variable keeps its Python code as a placeholder, `python"…"`, with an
error on it:

```julia
leaving_rate ~ python"some_function(population)"
```

Write the equation in Julia instead (the Python code shows what it
computes) and the error goes away. The model can't run until no
placeholder is left. The new project is in a `teacup_studio` folder next to
the `.py` file; save it there or elsewhere with **Save as…**.

Check the conversion by comparing runs (next section): a run of the
converted model should give the same numbers as the Python run.

### Compare the Python and Julia versions

The runs you made with the Python model **stay** after converting, so
you can run the PySD.jl version and plot both together: tick the Python
run's box in the runs list to overlay it on the newest run. The runs also
stay when you open the `.py` file again after its PySD.jl version (the two
have the same model name). Opening any other model clears them, as
always.

Variables are matched by name. A scalar variable has the same name in
both versions; the elements of an array may be named differently (the
Python model keeps the original names, "Entry 1", where the Julia model
may use `entry_1`), so for arrays the plot can show the two runs as
separate lines.

### What is shown, and what isn't

- Stocks (PySD's integrals) with their initial value and their flows,
  when the stock's rate is a sum and difference of auxiliaries; otherwise
  the stock keeps its rate as an expression and has no pipes.
- Smooth, delay, trend, forecast and sample-if-true variables are drawn
  as auxiliaries with a badge for the operator; their equations show the
  operator and its arguments.
- Lookups written in the model show their points (and the lookup's chart
  in the inspector); lookups and data read from Excel files show the call
  that reads them.
- Subscript ranges become dimensions (a range whose elements another one
  holds is shown as a subrange of it, unless its elements are numbers).
- Macros and the "Time" and control variables (initial and final time,
  time step, saving interval) are not drawn: the time settings are in the
  Model tab.

## Open a ModelingToolkit model

Python PySD can also translate a model for
[ModelingToolkit](https://docs.sciml.ai/ModelingToolkit/stable/)
(`translate_to_julia(…; backend = "mtk")`): a `.jl` file (plus a
`modules_<name>` folder when the model was split into its views) that builds
the model as a ModelingToolkit system and has a `run_model()`. PySDStudio
opens such a file and edits it in its own code:

1. Click **Open…** in the toolbar.
2. Find the `.jl` file and double-click it.

The banner under the toolbar says it is a ModelingToolkit model.

- **Explore it**: the map, lenses, the navigator and modules. Stocks are
  the variables with a `D(x) ~ …` equation; the plain terms added to or
  taken from a stock are its flows. Units, descriptions and limits come from
  the comments the translation wrote. A model split into views shows each
  view as a component. When the `.mdl` or XMILE file the model was
  translated from is next to it (same name), the first opening lays the map
  out from that model's diagram.
- **Read the equations**: as Julia, the way the translation wrote them.
  **Code** shows the `.jl` files, with your unsaved changes.
- **Edit it**: equations, values, initial values, units, descriptions and
  limits in the inspector; new stocks, flows, auxiliaries and parameters with
  the map's tools; deleting, renaming, connecting flows; the time settings
  in the Model tab. You write the expressions as the code reads: Julia, with
  ModelingToolkit's and PySD.jl's functions (`ifelse`,
  `pysd_tick_time(_ticks, t)` …) and, in an array's equation, its indices
  (`current[_i0]`). Problems lists the names the code doesn't know; the rest
  ModelingToolkit reports when it builds the model.
- What stays as the code has it, changed only by editing the `.jl` files:
  dimensions, lookups and data (the code reads them with its own
  functions), the units list, the files' components, and a variable's kind
  (but an auxiliary into a flow). Copy and paste and XMILE export are off;
  convert the model to PySD.jl for those.
- **Run it**: **Run** runs the model's own `run_model()`, with your changes
  even before you save them; the results go to the results panel as usual
  (the run's name ends in "(MTK)"). The first run of a session loads the
  model, which for a large model takes minutes (ModelingToolkit simplifies
  and compiles it); the next runs take seconds. A change of the values of
  `@parameters` only reuses the loaded model; any other change loads it
  again.
  Running needs the packages the file loads (its first `using` line, such as
  ModelingToolkit and OrdinaryDiffEq) in the Julia environment PySDStudio
  runs in: when one is missing, the run says which, and how to add it:

  ```julia
  using Pkg
  Pkg.add(["ModelingToolkit", "OrdinaryDiffEq", "OrdinaryDiffEqLowOrderRK", "NCDatasets"])
  ```

  Sliders work for the parameters with limits. The code's constants (data
  read from files) are shown but can't be changed for a run.
- **Save**: writes your changes into the `.jl` files, line by line: every
  other line (comments, blank lines, code written by hand) stays as it was.
  The layout goes to `<name>.studio.json` next to the `.jl`. **Save as…**
  copies the model into another folder (its files, the data next to it and
  the model it was translated from), with your changes, and goes on there.
- **Convert to PySD.jl**: translates the `.mdl` or XMILE file next to it
  again into a PySD.jl project. Without that file, Convert is off:
  a ModelingToolkit model can't be converted from its code.

## Save as PySD.jl code

**Save** and **Save as…** write the model as PySD.jl DSL code (see
[Getting started](getting-started.md) for the files). There is nothing to
export for PySD.jl: the saved project *is* a PySD.jl model. For other
tools, export it to XMILE; to run it as ModelingToolkit code, export it to
ModelingToolkit (both below).

To see the code before saving, click **Code** in the toolbar.

## Export to XMILE

XMILE is the standard file format for system dynamics models (an OASIS
standard, version 1.0). **Export → XMILE…** writes the open model as an
XMILE file that other system dynamics tools and Python PySD can read.

1. Click **Export** (the square with an arrow) in the toolbar.
2. Click **Download `<model>.xmile`** to save the file on the device your
   browser runs on, or **Save next to the project** to write
   `<model>.xmile` in the project's folder (the model needs a folder:
   save it first).
3. Read the list under the buttons: what couldn't be exported as it is.
   Click a variable's name to see it on the map.

![The Export to XMILE dialog, after a download](../assets/guide/xmile-export.png)

Unsaved changes are included. The button is off for a Python PySD model
(convert it first).

### What the file holds

- **Simulation settings**: start, stop and time step, and the time unit
  (`yr` becomes "Years", `minute` "Minutes", and so on). XMILE has no save
  interval: other tools save every time step.
- **Dimensions** with their elements. XMILE has no subranges, so a subrange
  is written as a dimension of its own with its elements; Python PySD
  recognises it as a subrange again.
- **Variables**: stocks with their inflows, outflows, initial value and
  "non-negative", flows, auxiliaries, parameters, lookups (as XMILE
  graphical functions, with their points), units, descriptions and slider
  limits. Arrays are written for all their elements at once when one
  equation covers them, and element by element otherwise (equations for
  some elements, array values such as `[100, 200, 150]`).
- **Equations**, translated: `ifelse(c, a, b)` becomes `IF c THEN a ELSE b`,
  `smooth` becomes `SMTH1`, `SMTH3` or `SMTHN`, `delay` `DELAY1`, `DELAY3` or
  `DELAYN`, `trend` `TREND`, `x(t - τ; init)` the fixed delay `DELAY`,
  `x(t₀)` `INIT(x)`, `zidz`/`xidz` `SAFEDIV`, `min`/`max` `MIN`/`MAX`,
  `t` `TIME`, `log` `LN`, `trunc` `INT`, `rem` `MOD`, `sum_over(x, d)`
  `SUM(x[d!])`, a selection `x[region = At(:north)]` `x[north]`, and so on.
  The time functions the DSL writes as expressions (a step, a pulse, a
  ramp with `clamp`) are translated as they are written.
- **Components** become XMILE groups, listing their variables. Variables of
  named components get the component's name in front (`retailer_inventory`
  for `retailer.inventory`): XMILE models have one namespace.
- **The map** becomes the file's diagram: stocks with their size, flows
  with their pipes, auxiliaries, the links (with their curvature), and the
  regions as groups. Importing the file again (here or in another tool)
  draws the model where it was.

### What can't be exported

Some things have no XMILE form. The export never writes them wrong: it
writes a placeholder (`0`, or a flat lookup) with an XML comment holding
the DSL equation, and lists them in the dialog as warnings:

- `sample_if_true`, the random functions, and functions XMILE doesn't have
  (`previous`, the `vector_*` and `allocate_*` functions, `round`, …);
- Excel inputs (`constant`, `lookup` and `data` read from a sheet) and
  Julia code blocks (variables that use a function defined there);
- selections XMILE can't write: some elements of a dimension when no
  dimension has exactly those elements, dimensions renamed to other ones;
- units written inside equations (`5u"yr"`).

Other things are written another way, and the dialog says so in its notes:
`Δt` and `t₀` in equations are written as their values (Python PySD's XMILE
reader doesn't know `DT` and `STARTTIME`); a stock whose rate isn't a sum of
flows gets a flow of its own (`<stock>_net_flow`); a stock whose initial
values differ by element gets an auxiliary with them (`<stock>_initial`);
sums are written `SUM(x[d!])`, the form Python PySD reads (XMILE tools
also write `SUM(x[*])`); `mod(x, m)` is written as XMILE's `MOD`, which
Python PySD reads as `rem(x, m)` (they differ for negative values).

### Checked by a round trip

The repository's tests export models, import the files again with Python
PySD's XMILE translator (as **Import .mdl / XMILE…** does), run both and
compare the results. On the last run, all 35 models tried (the repository's
demo and test models, and the 28 test-set models Python PySD translates)
were exported and imported again, and 27 gave the same results (the largest
difference is a rounding error, 3 in 10¹⁶). The 4 that differ use what XMILE
can't say (priority allocation, `sample_if_true`, subscript mappings,
vector sorting: their warnings list them). Of the other 4, three don't run
before the export either, and the fourth reads Excel data, which XMILE
can't hold. The table is in
[the corpus table](../dev/corpus.md#XMILE-export).

From Julia:

```julia
using PySDStudio
p = PySDStudio.read_project("teacup")
x = PySDStudio.export_xmile(p)      # x.xml: the file's text; x.notes: warnings and notes
write("teacup.xmile", x.xml)
```

## Export to ModelingToolkit

**Export → ModelingToolkit…** writes the open model as
[ModelingToolkit](https://docs.sciml.ai/ModelingToolkit/stable/) code: one
`.jl` file, in the same layout as the models PySD translates to
ModelingToolkit. It builds the model as a ModelingToolkit system and runs on
its own, with the same results as the model here. PySD.jl writes it (its
`write_mtk`), and checks that its test models give the same results both ways.

1. Click **MTK** (next to **Export**) in the toolbar.
2. Click **Download `<model>.jl`** to save the file on the device your browser
   runs on, or **Save next to the project** to write it into the folder
   `<model>_mtk` next to the project (the model needs a folder: save it first).
3. After saving, **Open the ModelingToolkit model** opens it here, where it
   can be edited in its own code ([Open a ModelingToolkit model](#Open-a-ModelingToolkit-model)).

Unsaved changes are included. The model you export stays the one to edit:
the ModelingToolkit file is written again, replaced, on each export. The
button is off for a Python PySD model (convert it first) and for a
ModelingToolkit model.

Running the file needs ModelingToolkit, OrdinaryDiffEq,
OrdinaryDiffEqLowOrderRK and NCDatasets in the Julia environment (as for
[Open a ModelingToolkit model](#Open-a-ModelingToolkit-model)).

What PySD.jl can't write as ModelingToolkit code yet is refused, with a
message saying what: random draws (`random_uniform` and the others),
`previous`, the `vector_` and `allocate_` functions, and the inverse of an
expression that isn't a variable of its own (write `ia ~ I - m` and
`inverse ~ inv(ia)` rather than `inverse ~ inv(I - m)`).

## Run a saved model without the editor

A saved project runs with PySD.jl alone. Its main file defines a `Model`
with the project's name:

```julia
using PySD
include("teacup/teacup.jl")       # defines `teacup`, the Model

r = run_model(teacup)
r[:teacup_temperature]             # its values at the saved times
r.time                             # the saved times

# again with another parameter value: nothing is compiled again
r2 = run_model(teacup; params = (; characteristic_time = 5))
```

The main file also records the PySD.jl version it was saved with, in a
line such as `check_compat(v"0.14.2")`. When the model loads, PySD.jl
compares it with the version installed. If the major version differs,
loading stops with a message. If the installed version is older, PySD.jl
warns that some features may be missing. Saving the model again in PySDStudio
writes the version in use at the time.

The results are a Tables.jl table, so `DataFrame(r)` (with DataFrames.jl)
gives a column per variable and element. PySD.jl's manual explains the rest:
[Running a model](https://sdxorg.github.io/PySD.jl/stable/running/).

The `.studio.json` file isn't needed to run the model; PySD.jl ignores it.

## Work from another device: upload and download

The file dialogs (**Open…**, **Import…**, **Save as…**) browse the disk of
the machine the editor's engine runs on. When your browser is on another
device, a tablet or a colleague's laptop reaching your engine, its files
aren't there. Two toolbar buttons move files between that device and the
engine:

- **Upload** (arrow up) sends files from the device you are on.
- **Download** (arrow down) saves the model or run results on it.

On a touch screen they show the labels "Upload" and "Download" under their
icons; swipe the toolbar sideways if they don't fit. Files dropped
anywhere on the editor's window open the upload dialog with them, and
**From this device…** in the Open and Import dialogs leads there too.

### Upload a model or data

![The upload dialog](../assets/guide/upload-dialog.png)

1. Click **Upload**, then **Choose files…** or **Choose a folder…**, or
   drop files or a folder on the dashed box.
2. Check the list: files the editor won't take are in red with the reason.
3. Click **Upload and open**.

What you can send:

- an `.mdl` or XMILE model (`.xmile`, `.stmx`, `.itmx`), with its data
  files if it reads some (pick them together): it is imported as with
  **Import…** (see above), so Python PySD is needed on the engine's machine;
- a PySD.jl project: its folder (its `.jl` files and its `.studio.json`),
  or a `.zip` of it, such as the one **Download** makes;
- data files alone (`.xlsx`, `.csv`, `.nc` and the other data types).

The files go into a folder of the engine's machine kept for uploads,
`~/.pysdstudio/uploads` (one folder per upload), and the model opens from
there. **Save** then writes it in that folder; download it to keep a copy
on your device. When an upload holds more than one model or project, the
dialog shows a button for each: tap the one to open.

Data files uploaded alone go into the open model's folder when that model
was uploaded too, so the model finds them by their name. Otherwise they go
into an upload folder of their own, and the dialog shows their full path
on the engine's machine: type that path in the
[Inputs tab](equations.md).

To start the editor with another upload folder or size limit:

```julia
studio(; workspace = "/data/pysdstudio-uploads", upload_limit = 500 * 2^20)   # 500 MiB a file
```

**Safety.** An upload needs the editor's token, like everything else. A
file larger than the limit (100 MiB by default) is refused; so is a `.zip`
that unpacks to more than four times the limit or to more than 5000
files. Only model, PySD.jl and data files are kept: other types are
refused (in a `.zip`, they are left out, as are hidden files). A name that
would put a file outside the upload's folder (`../`, a full path) is
refused, and a `.zip` holding one is refused as a whole, before anything is
written. Uploads never replace files outside the upload folder. Opening an
uploaded project runs its Julia files, like **Open…**: upload only models
you trust.

### Download the model and results

![The download dialog](../assets/guide/download-dialog.png)

Click **Download**:

- **`<model>.zip`**: the model's DSL files, its `.studio.json` layout and
  the data files next to it (and those its inputs name in nearby folders),
  as the model is in the editor now, unsaved changes included. Upload the
  `.zip` on another device's editor to go on there, or unpack it and run it
  with PySD.jl alone (see below).
- **Run results**: each finished run as CSV (a row per variable, element
  and time), wide CSV or Excel, the same files as the export menu of the
  runs list ([Running and results](running.md)).

The downloads are plain links, so a tablet's browser saves them in its
downloads folder like any other file.

## Current limitations

- The XMILE export writes one diagram view; named components are
  flattened into the model's namespace (groups keep them together), and
  XMILE modules are not written. See [Export to XMILE](#Export-to-XMILE)
  for what has no XMILE form.
- Python PySD models (`.py`) open read-only; converting them needs the
  original `.mdl`/XMILE file next to them.
- Imports always go into a new `<name>_studio` folder next to the model;
  the interface can't choose another folder yet.
- Pictures of the map or of the plots can't be downloaded yet (take a
  screenshot), and results download as CSV or Excel only (no Parquet).
- An upload is read whole by the engine before its size is checked: the
  limit protects the disk, not the engine's memory during the upload.
- Uploads stay in `~/.pysdstudio/uploads` until you delete them.
