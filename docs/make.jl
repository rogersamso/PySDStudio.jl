# Builds the documentation site:
#   julia --project=docs -e 'using Pkg; Pkg.instantiate()'   # once
#   julia --project=docs docs/make.jl
# then open docs/build/index.html. CI deploys it to GitHub Pages: main as "dev"
# (https://rogersamso.github.io/PySDStudio.jl/dev/), each release tag as its version.
using Documenter, PySDStudio

# The user guide pages. A page that doesn't exist yet is left out of the menu
# with a warning, and links to it then warn instead of failing the build.
const GUIDE = [
    "Getting started" => "guide/getting-started.md",
    "The map" => "guide/map.md",
    "Modules" => "guide/modules.md",
    "Equations" => "guide/equations.md",
    "Running and results" => "guide/running.md",
    "Import and export" => "guide/import-export.md",
    "AI assistants" => "guide/ai-assistants.md",
    "Keyboard shortcuts" => "guide/shortcuts.md",
]
const guide = filter(GUIDE) do (title, file)
    isfile(joinpath(@__DIR__, "src", file)) && return true
    @warn "docs: guide page $file is missing; left out of the site"
    return false
end
const guide_complete = length(guide) == length(GUIDE)

makedocs(;
    sitename = "PySDStudio.jl",
    authors = "Roger Samsó and contributors",
    modules = [PySDStudio],
    repo = Remotes.GitHub("rogersamso", "PySDStudio.jl"),
    format = Documenter.HTML(;
        prettyurls = get(ENV, "CI", nothing) == "true",
        # switch to /stable after the first release
        canonical = "https://rogersamso.github.io/PySDStudio.jl/dev",
        edit_link = "main",
        size_threshold_ignore = ["dev/design.md"],
    ),
    pages = [
        "Home" => "index.md",
        (isempty(guide) ? [] : ["Guide" => guide])...,
        "Reference" => ["Julia API" => "reference/api.md"],
        "Developers" => [
            "Contributing" => "dev/contributing.md",
            "Design" => "dev/design.md",
            "UI development" => "dev/ui.md",
            "Automatic layout" => "dev/layout.md",
            "Tests and coverage" => "dev/testing.md",
            "Performance" => "dev/performance.md",
            "Corpus round trip" => "dev/corpus.md",
            "Demo script" => "dev/demo.md",
            "Releases" => "dev/release.md",
        ],
    ],
    checkdocs = :exports,
    warnonly = guide_complete ? Symbol[] : [:cross_references],
)

deploydocs(; repo = "github.com/rogersamso/PySDStudio.jl", devbranch = "main", push_preview = false)
