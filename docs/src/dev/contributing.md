# Contributing

Thank you for helping. This page says what PySDStudio is trying to be, so
that you can tell before writing any code whether a change fits. The other
developer pages explain how the code works: [Design](design.md),
[UI development](ui.md), [Tests and coverage](testing.md),
[Performance](performance.md) and [Releases](release.md).

## What PySDStudio is for

PySDStudio is for drawing, reading, editing and running
[PySD.jl](https://github.com/SDXorg/PySD.jl) models. The model's code is what
matters: the editor is one way to work on it, next to a text editor, git and
the Julia REPL. A model saved by PySDStudio is plain PySD.jl code, and runs
without it.

## Few features, each one reliable

**A small editor that always works is worth more than a large one that
mostly works.** This is the rule every other rule here comes from.

Every feature costs every user, for as long as it exists: one more thing to
learn, to scroll past and to wait for, and one more thing that can break.
The people who use PySDStudio are modelers, often on large models, in the
middle of their own work. They need it to open the model, show it clearly,
save it exactly and run it, every time.

So before adding something, ask:

- **What problem does it solve, and for whom?** Describe what a modeler
  does today without it. If it's rare, or a few lines of Julia or a few
  clicks already do it, it doesn't belong in the editor.
- **Can an existing feature do it instead?** Making something that exists
  faster, clearer or more reliable is almost always better than adding
  something new.
- **Does it still work on a large model?** Test on the 2,000-name fixtures
  of [Performance](performance.md), not only on the teacup. A feature that
  makes opening, editing or drawing slower on a large model is a regression,
  even if it's useful on a small one.
- **Is it one more way to do something the editor already does?** Keep
  one way.

## What this means in practice

- **Defaults instead of settings.** A setting is a feature too: it doubles
  what has to be tested and documented, and most people never change it.
  Choose a good default instead.
- **The model stays plain code.** Saving writes the same bytes for an
  unchanged model; a model written by hand keeps its comments, order and
  formatting. Nothing about the model may exist only inside PySDStudio: the
  layout file holds where things are drawn, never what the model means.
- **Model, run and data features go in PySD.jl.** A new function, solver,
  input format or analysis belongs in PySD.jl, where scripts, notebooks and
  other tools can use it too. PySDStudio then shows it. If a change needs
  new computation, it probably starts as a pull request to PySD.jl.
- **Read-only where we can't be exact.** Models translated to Python or to
  ModelingToolkit open read-only, because PySDStudio can't save them back
  without changing them. Don't add a feature that would edit a model it
  can't save exactly.
- **Reuse widely used libraries** instead of writing our own parser,
  plotting, layout or file format. Keep the parts composable: the engine,
  the web interface and the MCP server talk only through the operations
  and events of [Design](design.md).
- **Name file formats, not products.** Say ".mdl", "XMILE" or "MDL
  sketch", not the name of the tool that writes them.

Things we'll usually say no to: a feature copied from another tool for
parity, a panel that repeats what the plots or tables already show, a
setting for a preference, and anything that makes a large model slower to
open, edit or run.

## Before you start

**Open an issue first** for anything bigger than a bug fix. Describe the
problem, not the feature: what you were doing, and what got in the way.
Agreeing on the problem first saves you from writing code that won't be
merged.

Bug fixes are always welcome. A pull request that removes code, simplifies
a screen or makes something faster is as valuable as one that adds
something.

## When a pull request is ready

- **Tests**: the change is tested, and line coverage stays at or above 85 %
  in every part ([Tests and coverage](testing.md)). CI passes on Linux,
  macOS and Windows.
- **Documentation for users**: the guide says what the change does, in
  plain words, for modelers rather than programmers, and `NEWS.md` has an
  entry.
- **The contract**: if the change touches the operations, events or files
  between the parts, [Design](design.md) says so.
- **Speed**: for a change on a path the interface uses, `benchmark/engine.jl`
  shows it no slower on the large fixtures ([Performance](performance.md)).
- **Code style**: Julia in Julian style (dispatch, no type piracy,
  docstrings for exported names); TypeScript that passes `npx tsc -b` and
  `npm run lint` ([UI development](ui.md)).
