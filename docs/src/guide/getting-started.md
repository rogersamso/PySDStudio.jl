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

## Install

You need **Julia 1.11 or later**.

PySDStudio and PySD.jl are not in Julia's General registry yet, so you
install both from GitHub. In the Julia REPL:

```julia
using Pkg
Pkg.develop(url = "https://github.com/SDXorg/PySD.jl")
Pkg.develop(url = "https://github.com/rogersamso/PySDStudio.jl")
```

PySD.jl has to be installed with `Pkg.develop` (its own README explains
why). PySDStudio is installed the same way for now because, until the first
release, the web interface is not shipped ready-built: you build it once
with [Node.js](https://nodejs.org) (version 20 or newer). In a terminal:

```sh
cd ~/.julia/dev/PySDStudio/ui
npm install
npm run build
```

If you skip this step, the browser shows "PySDStudio: the UI isn't built
(cd ui && npm run build)". Released versions will include the built
interface, so Julia alone will be enough.

Importing `.mdl` and XMILE models needs one more piece, Python PySD; see
[Import and export](import-export.md). Drawing, editing and running models
don't need Python.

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

## Start, open or import a model

The first buttons of the toolbar work on files:

| Button | What it does |
|---|---|
| New model | Asks for a model name (a Julia name: letters, digits and `_`, not starting with a digit) and starts an empty model. |
| Open… | Opens a project folder, or its main `.jl` file; or a Python PySD model (`.py`), read-only ([Import and export](import-export.md#Open-a-Python-PySD-model)). |
| Import .mdl / XMILE… | Translates a model from another SD tool into a new project (see [Import and export](import-export.md)). |
| Save | Saves the model (Ctrl+S). |
| Save as… | Saves the model into a new project folder, optionally under a new name. |

When you start the editor without a `path`, you get an empty model called
`model`, with time running from 0 to 100 years in steps of 1.

The Open, Import and Save as dialogs are small file browsers: click a
folder to go into it, click a file to select it and double-click it (or
use the main button) to open it. Use the arrow button for the parent
folder, or type a folder in the box at the top and press Enter. To open a
project folder, go into it and press "Open this folder". They only show
folders under your home folder.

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

- Installation needs Node.js to build the interface until the first
  release.
- One model is open at a time per editor.
- The Open, Import and Save as dialogs can't browse outside your home
  folder.
