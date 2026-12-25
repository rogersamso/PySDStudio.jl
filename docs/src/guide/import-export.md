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

- Export to XMILE is planned for a later release.
- Opening `.py` models translated by Python PySD is planned.
- Imports always go into a new `<name>_studio` folder next to the model;
  the interface can't choose another folder yet.
- Pictures of the map or of the plots can't be downloaded yet (take a
  screenshot), and results download as CSV or Excel only (no Parquet).
- An upload is read whole by the engine before its size is checked: the
  limit protects the disk, not the engine's memory during the upload.
- Uploads stay in `~/.pysdstudio/uploads` until you delete them.
