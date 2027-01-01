# Getting started

PySDStudio is a stock-and-flow editor for [PySD.jl](https://github.com/SDXorg/PySD.jl)
models. It runs on your own computer as a small web app: Julia starts the
engine and your browser shows the editor. Everything you draw is saved as
plain PySD.jl code, so the model also runs without the editor.

![The PySDStudio window: toolbar, map, side panel and results](../assets/guide/app-overview.png)

The window has four parts:

- the **toolbar** at the top (files, undo, drawing tools, Code, Run),
- the **map** in the middle, where you draw,
- the **side panel** on the right (Inspector, Model, Dims, Inputs, Units, Comps, Code, Problems),
- the **results panel** at the bottom (runs, plots, sliders),

and a status bar at the very bottom that shows whether the engine is
connected, the document version, whether there are unsaved changes, and
the number of errors and warnings.

The editor is light or dark as your computer is. The **theme** button in
the status bar switches between that ("theme: auto"), light and dark; the
browser remembers the choice. A light theme usually reads better on a
projector.

The **colours** menu next to it picks the palette, in light and dark alike:
*Plum & peach* (the default), *Ocean* (blue stocks, teal flows), *Forest*
(green stocks, amber flows) or *Slate* (graphite and sky blue, quiet for
papers and slides). The browser remembers it too. The colours of the kinds
of variables (parameters, lookups, data), of errors and of the plotted
lines are the same in every palette. You can also add colours of your own:
see [Your own colours](themes.md).

## Install

You need three things; the last two are optional.

| What | Needed for | How |
|---|---|---|
| Julia 1.11 or later | everything | from [julialang.org](https://julialang.org/downloads/) (the `juliaup` installer is the easiest) |
| Python with PySD 3.15 or later | importing `.mdl` and XMILE models | `pip install --upgrade pysd`, see [Import and export](import-export.md) |
| Node.js 20 or later | the AI assistants' MCP server | from [nodejs.org](https://nodejs.org), see [AI assistants](ai-assistants.md) |

Drawing, editing and running models need Julia only: no Python and no
Node.js. If you work in Python, Python can install Julia and both packages
for you: see [From Python](#From-Python).

### 1. Install Julia

Install Julia with the instructions on
[julialang.org](https://julialang.org/downloads/). Then open a terminal
and type `julia`: you get the Julia prompt `julia>`. The commands below go
there.

### 2. Install PySD.jl and PySDStudio

PySDStudio and PySD.jl, the library that runs the models, are not in
Julia's General registry yet, so you install both from GitHub. PySD.jl
comes first, then two packages every model loads (units, and named
dimensions for arrays):

```julia
using Pkg
Pkg.add(url = "https://github.com/SDXorg/PySD.jl", rev = "v0.14.13")
Pkg.add(url = "https://github.com/rogersamso/PySDStudio.jl", rev = "v0.1.0")
Pkg.add(["Unitful", "DimensionalData"])
```

A model's files start with `using PySD, Unitful` (and `using DimensionalData`
with arrays), in the editor as without it, so those two must be in the same
Julia environment. `studio()` warns, with the command that adds them, when
they aren't.

`rev = "v0.14.13"` and `rev = "v0.1.0"` pick the releases; leave them out
for the newest development versions, which may be less stable.

The first `using PySDStudio` takes a few minutes: Julia compiles the
packages once, and with them what a session does (opening, editing,
checking, running and exporting a small model), so that the editor answers
at once in every later session.

Once both packages are registered, this becomes:

```julia
using Pkg
Pkg.add(["PySDStudio", "Unitful", "DimensionalData"])
```

### 3. The first start

The editor itself is a web page that comes ready-built with each release.
The first time you run `studio()` (see below), Julia downloads it (about
2 MB) and keeps it, so you need an internet connection once. Julia checks
the download against the checksum recorded in the release, and later starts
work offline.

If the download fails (no connection, a firewall), Julia says so and
prints what to do, and the browser shows a page that explains it: connect,
stop the editor with `PySDStudio.stop_studio()` and start it again.

### Updating

```julia
using Pkg
Pkg.update()        # a registered PySDStudio, or one added without `rev`
Pkg.add(url = "https://github.com/rogersamso/PySDStudio.jl", rev = "v0.2.0")   # another release
```

A new release downloads its own web page on its first start. PySD.jl updates
the same way: `Pkg.update()` for one added without `rev`, or `Pkg.add(url =
"https://github.com/SDXorg/PySD.jl", rev = "v0.14.13")` for another release.

### From a source checkout (developers)

A checkout of the repository has no ready-built web page. Build it once
with Node.js 20 or newer, and again after changing the UI:

```sh
cd PySDStudio.jl/ui
npm ci
npm run build
```

`studio()` uses `ui/dist` when it is there, before any downloaded
release. Another folder holding a built interface can be named with the
environment variable `PYSDSTUDIO_UI`. See
[UI development](../dev/ui.md) and [Releases](../dev/release.md).

## Start the editor

Start Julia with several threads, from a terminal:

```sh
julia -t auto          # Julia 1.11: julia -t auto,1
```

The editor's engine answers the browser on a thread of its own (Julia's
*interactive* thread, which `-t auto` adds from Julia 1.12 on and `-t auto,1`
asks for explicitly) while models build, run and export on the others. With
a single thread, the editor stops responding until a run or an export ends,
and `studio()` warns you once:

```
┌ Warning: Julia is running on one thread: while a model builds, runs or exports,
│ the editor won't respond. Start Julia with threads: `julia -t auto` …
```

`Threads.nthreads()` in the REPL tells how many threads Julia has. Then:

```julia
using PySDStudio
studio()
```

Julia prints the address and a token, and opens your browser at
`http://127.0.0.1:8765/#token=…`. The token is new each time you start the
editor and keeps other programs on your computer out of it. If the browser
doesn't open by itself, open that address yourself, with `#token=` and the
printed token at the end.

To open a model straight away, give its project folder (or its main `.jl`
file):

```julia
studio(path = "models/teacup")
```

Other options: `studio(port = 8800)` uses another port (the default is
8765) and `studio(open = false)` starts the engine without opening a
browser.

In the REPL, `studio()` returns at once and the editor keeps running in the
background. Stop it with:

```julia
PySDStudio.stop_studio()
```

(`stop_studio` is not exported, so write the `PySDStudio.` in front.) When
you run `studio()` from a script instead, it serves until you press Ctrl+C.

After a restart, the old browser tab no longer has a valid token: open the
new address Julia prints.

You can open the same editor in several browser tabs. They show the same
model and every edit appears in all of them at once.

## From Python

If you work in Python, in scripts or notebooks, Python can install Julia,
PySD.jl and PySDStudio for you and start the editor. The package that does
it is [juliapkg](https://github.com/JuliaPy/pyjuliapkg), which keeps the
Julia packages a Python environment needs. Install it, with Python PySD
for importing `.mdl` and XMILE models, in a terminal:

```sh
pip install juliapkg pysd
```

Then, once, in Python:

```python
import juliapkg

juliapkg.add("PySD", "d7e3e0f0-7a2b-4e3a-9c1d-5a6b8c9d0e1f",
             url="https://github.com/SDXorg/PySD.jl", rev="v0.14.13")
juliapkg.add("PySDStudio", "c6231aea-900a-465d-be3c-1ae463784080",
             url="https://github.com/rogersamso/PySDStudio.jl", rev="v0.1.0")
juliapkg.add("Unitful", "1986cc42-f94f-5a68-af5c-568840ba703d")
juliapkg.add("DimensionalData", "0703355e-b756-11e9-17c0-8b28908087d0")
juliapkg.resolve()
```

`juliapkg.resolve()` downloads Julia if your computer doesn't have a
recent enough one, and installs the four packages into the Python
environment's own Julia environment. The first time takes several minutes:
Julia compiles the packages.

To start the editor:

```python
import os, subprocess, sys
import juliapkg

studio = subprocess.Popen(
    [juliapkg.executable(), f"--project={juliapkg.project()}", "--threads=auto,1",
     "-e", "using PySDStudio; studio()"],
    env={**os.environ, "PYSDSTUDIO_PYTHON": sys.executable},
)
```

The editor runs as a program of its own: Julia prints the address and the
token and opens your browser, as when you start it from Julia, while your
Python goes on (in a notebook, the cell finishes at once). `PYSDSTUDIO_PYTHON`
makes the editor import models with this same Python and its PySD. Options go
into the `studio(…)` call, for example
`"using PySDStudio; studio(path = \"models/teacup\")"`.

To stop the editor:

```python
studio.terminate()
```

Call it before you close Python or restart the notebook's kernel: the
editor may otherwise keep running.

[juliacall](https://github.com/JuliaPy/PythonCall.jl), which runs Julia
inside Python, doesn't suit the editor: its engine would answer the browser
only while Python waits in a Julia call.

## Start, open or import a model

The first buttons of the toolbar work on files:

| Button | What it does |
|---|---|
| New model | Asks for a model name (a Julia name: letters, digits and `_`, not starting with a digit) and starts an empty model. |
| Open… | Opens a project folder, or its main `.jl` file; or a Python PySD model (`.py`), read-only ([Import and export](import-export.md#Open-a-Python-PySD-model)); or a model PySD translated to ModelingToolkit (`.jl`), edited in its own code ([Open a ModelingToolkit model](import-export.md#Open-a-ModelingToolkit-model)). |
| Import .mdl / XMILE… | Translates a model from another SD tool into a new project (see [Import and export](import-export.md)). |
| Save | Saves the model (Ctrl+S). |
| Save as… | Saves the model into a new project folder, optionally under a new name. |
| Upload, Download | Move files between the device your browser is on and the engine ([Import and export](import-export.md#Work-from-another-device:-upload-and-download)). |
| Export | Writes the model as an XMILE file for other SD tools ([Export to XMILE](import-export.md#Export-to-XMILE)). |

When you start the editor without a `path`, you get an empty model called
`model`, with time running from 0 to 100 years in steps of 1.

The Open, Import and Save as dialogs are small file browsers: click a
folder to go into it, click a file to select it and double-click it (or
use the main button) to open it. Use the arrow button for the parent
folder, or type a folder in the box at the top and press Enter. To open a
project folder, go into it and press "Open this folder". They start in
your home folder (or the open model's) and reach any folder you can read.

If the open model has unsaved changes, New, Open and Import first ask
whether to continue without saving.

## Where your model is saved

A model is a **project folder**. Save as asks where to put it and for a
name (it suggests the model's name), and writes the model's files into
`<folder>/<name>/`. A new name **renames the model**: the main file
`<name>.jl`, the `<name> = Model(…)` line, the drawing `<name>.studio.json`
and the name shown in the toolbar all take it, and the dialog says so
before you save. The name must be a Julia name that no variable,
component, dimension or input of the model already uses.

![The Save as dialog](../assets/guide/save-as.png)

A saved project looks like this:

```
teacup/
  teacup.jl            the main file: loads the others and defines `teacup = Model(…)`
  teacup_view.jl       one file per component (equation set): the equations
  dims.jl              dimensions (subscripts), when the model has any
  units.jl             your own units, when the model has any
  inputs.jl            the Excel sheets the model reads, when it has any
  code.jl              Julia code kept as it is (helper functions), when there is some
  teacup.studio.json   the drawing: positions, regions, lenses, stories
```

The `.jl` files **are** the model: PySD.jl reads them directly. The
`<name>.studio.json` file only holds how the model is drawn. If you open a
project without it, the editor lays the model out automatically. Components
that belong to a module are saved in sub-folders named after the module
(for example `climate/carbon_cycle.jl`); see [Modules and lenses](modules.md).

Saving an unchanged model gives the same files byte for byte, so the
folder works well with git.

Save (Ctrl+S) writes to the project's folder. A model that was never saved
opens the Save as dialog instead. The model's name in the toolbar shows a
dot when there are unsaved changes, the status bar at the bottom says
"unsaved changes" or when the model was last saved ("saved 10 s ago"), and
the browser warns you if you try to close or reload the tab with unsaved
changes.

### Autosave

The **autosave** switch in the status bar saves the model by itself 10
seconds after your last change. It is off until you switch it on: saving
rewrites the model's files, and you may prefer to decide when that happens
(for example when the folder is in git, or you also edit the files by
hand). The browser remembers the choice. Autosave only writes a model that
already has a folder: save a new model once with Save as first (the switch
then reads "on (save once first)"). If an autosave fails, a message says
why and the editor tries again after your next change.

## Tablets and touch screens

The editor works on a tablet in the browser. On a touch screen the toolbar
shows a short name under each button (there are no tooltips without a
mouse) and the buttons are larger. On a screen narrower than about 1300
pixels the side panel starts hidden, and when the toolbar doesn't fit (a
tablet held upright) you swipe it sideways to reach the last buttons, while
Run stays pinned at its right end (the results panel has its own Run button too); use **Focus map** and **Full screen**
in the toolbar to give the map the whole screen (see
[The map](map.md#Give-the-map-more-room)). In the file dialogs, one tap goes into
a folder or opens a file. If the tablet loses the connection for a moment
(for example when the screen turns off), the editor catches up with the
model by itself when it reconnects, including models opened meanwhile by
another tab or an AI assistant.

## Next steps

- [The map](map.md): draw stocks, flows and variables.
- [Equations and the inspector](equations.md): write the equations.
- [Running and results](running.md): run the model and plot the results.

## Current limitations

- One model is open at a time per editor.
