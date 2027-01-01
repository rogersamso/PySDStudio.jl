# A theme of one's own (src/theme.jl): the TOML file, what is taken and what left out, the route.
using HTTP, JSON3

@testset "themes" begin
    dir = mktempdir()
    file(name, text) = (p = joinpath(dir, name); write(p, text); p)

    @testset "colours the editor knows, and only colours" begin
        p = file("mine.toml", """
            name = "Sea at night"
            [light]
            accent = "#1f5f8b"
            canvas-bg = "rgb(238, 241, 243)"
            link = "hsl(200 20% 50% / 0.8)"
            fg = "black"
            bg = "#fff"
            nope = "#000000"
            panel = "red; } body { display: none"
            muted = 3
            [dark]
            accent = "#6fb3e0aa"
            extra = 1
            """)
        t = S.read_theme(p)
        @test t["name"] == "Sea at night"
        @test t["light"] == Dict("accent" => "#1f5f8b", "canvas-bg" => "rgb(238, 241, 243)",
                                 "link" => "hsl(200 20% 50% / 0.8)", "fg" => "black", "bg" => "#fff")
        @test t["dark"] == Dict("accent" => "#6fb3e0aa")
        @test t["problems"] == ["dark.extra: not a colour of the editor", "light.muted: 3 is not a colour",
                                "light.nope: not a colour of the editor",
                                "light.panel: \"red; } body { display: none\" is not a colour"]
        # no name: the file's; a table that isn't one; unknown keys at the top
        t = S.read_theme(file("plain.toml", "light = 3\nfoo = 1\n"))
        @test t["name"] == "plain" && isempty(t["light"]) && isempty(t["dark"])
        @test t["problems"] == ["foo: unknown (name, [light] and [dark] only)", "light: a table of colours ([light])"]
        @test_throws ArgumentError S.read_theme(file("bad.toml", "name = \n"))
        @test !S.is_colour("#12345") && !S.is_colour("rgb(1,2)") && !S.is_colour("url(x)") && S.is_colour("transparent")
    end

    @testset "the theme colours are the default palette's (ui/src/index.css)" begin
        css = read(joinpath(@__DIR__, "..", "ui", "src", "index.css"), String)
        block = match(r":root \{([^}]*)\}", css)[1]
        names = Set(m[1] for m in eachmatch(r"--([a-z0-9-]+):\s*(?:#|rgba?\()", block))
        @test names == S.THEME_COLOURS
    end

    @testset "GET /api/theme: the file given, the default one, none" begin
        s = S.Session()
        call(path) = begin
            h, params = S.match_route("GET", path)
            h(HTTP.Request("GET", path), params, s)
        end
        s.cache["theme"] = file("t.toml", "name = \"T\"\n[light]\naccent = \"#010203\"\n")
        r = call("/api/theme")
        @test r["theme"]["name"] == "T" && r["theme"]["light"]["accent"] == "#010203"
        write(s.cache["theme"], "name = \"T2\"\n")                 # read again at every request
        @test call("/api/theme")["theme"]["name"] == "T2"
        s.cache["theme"] = joinpath(dir, "missing.toml")
        r = call("/api/theme")
        @test r["theme"] === nothing && occursin("no theme file", r["error"])
        s.cache["theme"] = file("broken.toml", "[[")
        r = call("/api/theme")
        @test r["theme"] === nothing && occursin("not a TOML file", r["error"])
        # at the start: a warning that says what is left out
        @test_logs (:warn, r"leaves out:\n  light.zz") S._advise_theme(file("w.toml", "[light]\nzz = \"#fff\"\n"))
        @test_logs (:warn, r"no theme file") S._advise_theme(joinpath(dir, "none.toml"))
        @test_logs S._advise_theme(nothing)
        delete!(s.cache, "theme")
        @test S.theme_file(s) == (isfile(S.default_theme_file()) ? S.default_theme_file() : nothing)
    end
end
