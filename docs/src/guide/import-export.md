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
PySDStudio translates the **original model** (the `.mdl` or XMILE file the
`.py` was made from) again, exactly as **Import .mdl / XMILE** does, and
opens the result, which you can edit and save.

- This works when the original file is **next to the `.py` file, with the
  same name** (`teacup.py` and `teacup.mdl`). If it isn't there, the
  banner says so instead of offering the button: put the original model
  there and open the `.py` again, or import the original model directly.
- PySDStudio can't translate Python code itself yet, so a `.py` file whose
  original model is lost can be explored and run, but not converted.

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
  holds is shown as a subrange of it).
- Macros and the "Time" and control variables (initial and final time,
  time step, saving interval) are not drawn: the time settings are in the
  Model tab.

## Save as PySD.jl code

**Save** and **Save as…** write the model as PySD.jl DSL code (see
[Getting started](getting-started.md) for the files). There is nothing to
export: the saved project *is* a PySD.jl model.

To see the code before saving, click **Code** in the toolbar.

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

The results are a Tables.jl table, so `DataFrame(r)` (with DataFrames.jl)
gives a column per variable and element. PySD.jl's manual explains the rest:
[Running a model](https://sdxorg.github.io/PySD.jl/stable/running/).

The `.studio.json` file isn't needed to run the model; PySD.jl ignores it.

## Current limitations

- Export to XMILE is planned for a later release.
- Python PySD models (`.py`) open read-only; converting them needs the
  original `.mdl`/XMILE file next to them.
- Imports always go into a new `<name>_studio` folder next to the model;
  the interface can't choose another folder yet.
