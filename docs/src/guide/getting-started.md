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
| Open… | Opens a project folder, or its main `.jl` file. |
| Import .mdl / XMILE… | Translates a model from another SD tool into a new project (see [Import and export](import-export.md)). |
| Save | Saves the model (Ctrl+S). |
| Save as… | Saves the model into a new project folder. |

When you start the editor without a `path`, you get an empty model called
`model`, with time running from 0 to 100 years in steps of 1.

The Open, Import and Save as dialogs are small file browsers: click a
folder to select it, double-click to go into it, use the arrow button for
the parent folder, or type a folder in the box at the top and press Enter.
They only show folders under your home folder.

If the open model has unsaved changes, New, Open and Import first ask
whether to continue without saving.

## Where your model is saved

A model is a **project folder**. Save as asks where to put it and for the
name of the new project folder (it suggests the model's name), and writes
the model's files into `<folder>/<name>/`. Keep the suggested name: the
files inside are always named after the model (the name shown in the
toolbar), whatever you type.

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
dot when there are unsaved changes, and the browser warns you if you try to
close the tab with unsaved changes.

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
- Save as can't rename a model: with a name other than the model's, the
  folder gets the new name but the files inside keep the old one (the
  dialog's "Writes …" hint says otherwise).
