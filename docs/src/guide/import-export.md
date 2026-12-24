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
importing; drawing, editing and running don't use it.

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
- Opening `.py` models translated by Python PySD is planned.
- Imports always go into a new `<name>_studio` folder next to the model;
  the interface can't choose another folder yet.
