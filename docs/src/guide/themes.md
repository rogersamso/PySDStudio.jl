# Your own colours

Besides the palettes that come with the editor, you can give it colours of
your own, in a small text file. The editor then offers them in the
**colours** menu of the status bar, after the built-in palettes, under the
name you give them.

## The theme file

Write a file `theme.toml` in the folder `.pysdstudio` of your home folder
(`~/.pysdstudio/theme.toml`; on Windows `C:\Users\<you>\.pysdstudio\theme.toml`).
The editor reads it when it starts. To use another file, give its path when
you start the editor:

```julia
studio(theme = "~/colours/night-sea.toml")
```

The file has a name and two tables of colours, one for the light theme and
one for the dark:

```toml
name = "Night sea"

[light]
accent = "#1f5f8b"
canvas-bg = "#eef1f3"
stock = "#1b4f72"
flow = "#4fb3a9"
link = "#8a9aa6"

[dark]
accent = "#6fb3e0"
canvas-bg = "#0f161c"
stock = "#4a93c4"
```

Every colour you leave out keeps the editor's default (the *Plum & peach*
palette's) for that theme, light or dark. Switching between light and
dark with the **theme** button works as with the other palettes.

A colour is written as in a web page: `#1f5f8b` (or `#fff`, or with
transparency, `#1f5f8b80`), `rgb(31, 95, 139)`, `rgba(31, 95, 139, 0.5)`,
`hsl(205, 64%, 33%)`, or a colour name (`white`, `black`, `transparent`).

After you change the file, reload the page in the browser to see the new
colours; there's no need to restart the editor.

## What is left out

The editor takes only the names listed below, and only values that are
colours. Anything else is left out, and the rest of the theme is used. When
the editor starts it says what it left out and why:

```
┌ Warning: PySDStudio: the theme /home/ana/.pysdstudio/theme.toml leaves out:
│   light.acent: not a colour of the editor
└   dark.stock: "blue-ish" is not a colour
```

A file that isn't valid TOML is not used at all, and the editor says so.

## The colours you can set

### The editor

Backgrounds, text, borders and the accent of buttons and selections.

`bg`, `fg`, `muted`, `line`, `line-2`, `panel`, `panel-2`, `input-bg`, `hover`, `accent`, `accent-hover`, `accent-soft`, `accent-fg`, `error`, `warn`, `ok`, `info`, `chip-bg`, `chip-fg`

### The map

The map's background, modules, stocks (tanks), flows (ribbons and valves), clouds and links.

`canvas-bg`, `island`, `module`, `island-title`, `island-sel`, `stock`, `flow`, `tank-bg`, `tank-border`, `tank-name`, `tank-a`, `tank-b`, `tank-line`, `ribbon-a`, `ribbon-b`, `ribbon-dash`, `valve-bg`, `valve-border`, `valve-fg`, `cloud`, `link`, `link-hl`

### The minimap

`mini-module`, `mini-module-line`, `mini-region`, `mini-region-line`

### The kinds of variables

Background (`-bg`), border (`-bd`) and text (`-fg`) of parameters, auxiliaries, lookups, data and initial variables.

`p-param-bg`, `p-param-bd`, `p-param-fg`, `p-aux-bg`, `p-aux-bd`, `p-aux-fg`, `p-lookup-bg`, `p-lookup-bd`, `p-lookup-fg`, `p-data-bg`, `p-data-bd`, `p-data-fg`, `p-init-bg`, `p-init-bd`, `p-init-fg`

### Code

The colours of the equations and the code view.

`hl-keyword`, `hl-number`, `hl-string`, `hl-comment`, `hl-operator`, `hl-atom`, `hl-builtin`, `hl-def`

To see what each one does, start from the colours of a built-in palette:
they are in the editor's source, in `ui/src/index.css` (the default) and
`ui/src/palettes.css` (the others), under the same names with `--` in front.
