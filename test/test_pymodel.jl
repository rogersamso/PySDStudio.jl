# Python PySD models (.py), read-only (src/pymodel.jl, src/python/pysd_model.py).
# Reading needs any Python 3 (the helper uses only the standard library); runs need
# Python PySD (PYSDSTUDIO_PYTHON, PYSDSTUDIO_PYTHONPATH) and are skipped without it, and
# so is "Convert to PySD.jl" without PySD's Julia translator.
using HTTP, JSON3

const PYFIX = joinpath(@__DIR__, "fixtures", "python")
const PYMDL = joinpath(@__DIR__, "models", "mdl")

py_exe() = get(ENV, "PYSDSTUDIO_PYTHON", "python3")
have_python() = Sys.which(py_exe()) !== nothing || isfile(py_exe())
function have_pysd(module_ = "pysd")
    have_python() || return false
    cmd = `$(py_exe()) -c "import $module_"`
    pp = get(ENV, "PYSDSTUDIO_PYTHONPATH", "")
    isempty(pp) || (cmd = addenv(cmd, "PYTHONPATH" => pp))
    try
        success(pipeline(cmd; stdout = devnull, stderr = devnull))
    catch
        false
    end
end
have_py_translator() = have_pysd() && begin
    cmd = `$(py_exe()) -c "import pysd; pysd.translate_to_julia"`
    pp = get(ENV, "PYSDSTUDIO_PYTHONPATH", "")
    isempty(pp) || (cmd = addenv(cmd, "PYTHONPATH" => pp))
    success(pipeline(cmd; stdout = devnull, stderr = devnull))
end

# a copy of fixture models in a fresh folder (runs write __pycache__ next to them)
function pyfixture(names...; mdl = String[])
    dir = mktempdir()
    for n in names
        cp(joinpath(PYFIX, n), joinpath(dir, n))
    end
    for m in mdl
        cp(joinpath(PYMDL, m), joinpath(dir, m))
    end
    dir
end

pycall(s, method, path, body = nothing) = begin
    h, params = P.match_route(method, split(path, '?')[1])
    h === nothing && error("no route $method $path")
    h(HTTP.Request(method, path, ["X-Client" => "ui-test"], body === nothing ? "" : JSON3.write(body)), params, s)
end

function pywait(ch, id; timeout = 300)
    t0 = time()
    while time() - t0 < timeout
        isready(ch) || (sleep(0.05); continue)
        type, json = take!(ch)
        type == "run" || continue
        ev = JSON3.read(json)
        ev.run.id == id && ev.run.status in ("done", "error") && return ev.run
    end
    error("run $id didn't finish")
end

byid(p) = Dict(v["id"] => v for v in p["doc"]["variables"])

@testset "Python PySD models" begin
    if !have_python()
        @warn "no Python ($(py_exe())): Python model tests skipped"
    else

    @testset "read teacup.py" begin
        p = P.read_python_project(joinpath(PYFIX, "teacup.py"))
        @test p["backend"] == "python" && p["format"] == "pysdstudio/1"
        @test p["name"] == "teacup" && p["path"] == PYFIX && p["dirty"] == false
        @test p["python"]["file"] == joinpath(PYFIX, "teacup.py")
        @test p["python"]["source"] === nothing && p["python"]["pysdVersion"] isa String
        @test p["doc"]["numerics"] == "python"
        @test p["doc"]["time"] == Dict("start" => 0, "stop" => 30, "dt" => 0.125, "saveat" => 0.125, "unit" => "Minute")
        @test length(p["doc"]["components"]) == 1 && p["doc"]["components"][1]["file"] == "teacup.py"
        v = byid(p)
        @test sort(collect(keys(v))) == ["characteristic_time", "heat_loss_to_room", "room_temperature", "teacup_temperature"]
        t = v["teacup_temperature"]
        @test t["kind"] == "stock" && t["outflows"] == ["heat_loss_to_room"] && isempty(t["inflows"])
        @test t["initialValue"] == "180" && !haskey(t, "rate")
        @test t["limits"] == [32.0, 212.0] && t["unit"] == "Degrees Fahrenheit" && t["title"] == "Teacup Temperature"
        @test occursin("liquid phase", t["description"])
        @test t["extra"]["python"] == Dict("type" => "Stateful", "subtype" => "Integ", "object" => "Integ")
        @test t["deps"] == ["heat_loss_to_room"]
        h = v["heat_loss_to_room"]
        @test h["kind"] == "flow" && h["equation"] == "(teacup_temperature - room_temperature) / characteristic_time"
        @test sort(h["deps"]) == ["characteristic_time", "room_temperature", "teacup_temperature"]
        @test v["room_temperature"]["kind"] == "parameter" && v["room_temperature"]["value"] == "70"
        @test v["room_temperature"]["limits"] == [-459.67, nothing]
        @test isempty(p["layout"]["nodes"])
        JSON3.write(p)
    end

    @testset "subscripts, lookups, operators" begin
        p = P.read_python_project(joinpath(PYFIX, "test_subscript_2d_arrays.py"))
        dims = Dict(d["name"] => d for d in p["doc"]["dimensions"])
        @test dims["one_dimensional_subscript"]["elements"] == ["Entry 1", "Entry 2", "Entry 3"]
        @test dims["one_dimensional_subscript"]["description"] == "One Dimensional Subscript"
        v = byid(p)
        @test v["stock_a"]["dims"] == ["one_dimensional_subscript", "second_dimension_subscript"]
        @test v["stock_a"]["inflows"] == ["inflow_a"] && v["inflow_a"]["kind"] == "flow"
        @test v["rate_a"]["value"] == "[[0.01, 0.02], [0.03, 0.04], [0.05, 0.06]]"

        w = byid(P.read_python_project(joinpath(PYFIX, "workforce.py")))
        @test w["effect_of_pressure_on_hiring"]["kind"] == "lookup"
        @test startswith(w["effect_of_pressure_on_hiring"]["value"], "piecewise_linear(-1.0 => 0.0, -0.25 => 0.0,")
        @test w["hiring"]["equation"] == "effect_of_pressure_on_hiring(pressure_to_hire)"
        @test w["rookies"]["inflows"] == ["hiring"] && w["rookies"]["outflows"] == ["maturation"]
        @test haskey(w["task_backlog"], "rate") && w["task_completion"]["kind"] == "auxiliary"   # task_arrival is a constant

        sm = byid(P.read_python_project(joinpath(PYFIX, "test_smooth.py")))
        @test sm["smooth_output"]["kind"] == "auxiliary" && sm["smooth_output"]["extra"]["operators"] == ["smooth"]
        @test sm["smooth_output"]["equation"] == "smooth(input_1, adjustment_time, input_1, 1)"
        @test sm["variable_order"]["equation"] == "2 + step(time, 1, 10)"

        # subranges: a range whose elements another one holds
        dir = mktempdir()
        src = read(joinpath(PYFIX, "teacup.py"), String)
        write(joinpath(dir, "sub.py"), replace(src, "component = Component()" =>
            "_subscript_dict = {\"Region\": [\"A\", \"B\", \"C\"], \"North\": [\"A\"], \"9 x\": [\"q\"]}\n\ncomponent = Component()"))
        d = Dict(x["name"] => x for x in P.read_python_project(joinpath(dir, "sub.py"))["doc"]["dimensions"])
        @test d["north"]["subrangeOf"] == "region" && !haskey(d["region"], "subrangeOf")
        @test haskey(d, "_9_x")
        # the editor's choice, kept in the layout next to the .py
        write(joinpath(dir, "sub.studio.json"), "{\"subranges\": {\"north\": null}}")
        pp = P.read_python_project(joinpath(dir, "sub.py"))
        @test !any(x -> haskey(x, "subrangeOf"), pp["doc"]["dimensions"]) && !haskey(pp["layout"], "subranges")
        @test P.saved_layout(pp)["subranges"] == Dict("north" => nothing)
    end

    @testset "modules" begin
        p = P.read_python_project(joinpath(PYFIX, "modules.py"))
        comps = Dict(c["title"] => c for c in p["doc"]["components"])
        @test Set(keys(comps)) == Set(["Carbon cycle", "Temperature", "Coal", "Gas", "Demand", "Intro"])
        @test comps["Coal"]["group"] == "Energy/Supply" && comps["Coal"]["id"] == "energy_supply_coal_view"
        @test comps["Coal"]["file"] == "modules_modules/energy/supply/coal.py"
        @test comps["Carbon cycle"]["group"] == "Climate" && !haskey(comps["Intro"], "group")
        v = byid(p)
        @test v["stock_3"]["component"] == "energy_supply_coal_view" && v["rate_3"]["deps"] == ["stock_2"]
        @test v["stock_3"]["inflows"] == ["rate_3"]
        files = P.python_code(p)
        @test haskey(files, "modules.py") && haskey(files, "modules_modules/energy/supply/coal.py")
        # a module file gone: noted, its variables are not there
        dir = mktempdir()
        cp(joinpath(PYFIX, "modules.py"), joinpath(dir, "modules.py"))
        cp(joinpath(PYFIX, "_subscripts_modules.json"), joinpath(dir, "_subscripts_modules.json"))
        cp(joinpath(PYFIX, "modules_modules"), joinpath(dir, "modules_modules"))
        rm(joinpath(dir, "modules_modules", "intro.py"))
        q = P.read_python_project(joinpath(dir, "modules.py"))
        @test any(n -> occursin("intro.py", n), q["python"]["notes"]) && !haskey(byid(q), "stock_6")
        rm(joinpath(dir, "modules_modules", "_modules.json"))
        q = P.read_python_project(joinpath(dir, "modules.py"))
        @test any(n -> occursin("_modules.json", n), q["python"]["notes"]) && isempty(q["doc"]["variables"])
        @test length(q["doc"]["components"]) == 1
    end

    @testset "errors" begin
        @test_throws ArgumentError P.read_python_project("/nonexistent/x.py")
        @test_throws ArgumentError P.read_python_project(joinpath(PYMDL, "teacup.mdl"))
        dir = mktempdir()
        write(joinpath(dir, "bad.py"), "def (:\n")
        e = try P.read_python_project(joinpath(dir, "bad.py")) catch e; e end
        @test e isa P.PythonModelError && occursin("can't read", e.msg) && occursin("can't read the model", e.details)
        e = try P.read_python_project(joinpath(PYFIX, "teacup.py"); python = "/nonexistent/python") catch e; e end
        @test e isa P.PythonModelError && occursin("Python can't be run", e.msg)
        @test occursin("PythonModelError: x", sprint(showerror, P.PythonModelError("x", "y")))
        # the helper's usage
        @test !success(pipeline(`$(py_exe()) $(P.PYTHON_HELPER)`; stderr = devnull))
        # the open route: a .py that isn't a model → 422
        s = P.Session()
        e = try pycall(s, "POST", "/api/project/open", Dict("path" => joinpath(dir, "bad.py"))) catch e; e end
        @test e isa P.ApiError && e.status == 422
    end

    @testset "read-only session" begin
        dir = pyfixture("teacup.py")
        s = P.Session()
        ch = P.subscribe!(s)
        p = pycall(s, "POST", "/api/project/open", Dict("path" => joinpath(dir, "teacup.py")))
        @test p["backend"] == "python" && s.project === p
        @test P.is_python(p) && !P.is_python(P.empty_project("m"))
        # editing is refused, with the reason
        e = try P.apply_ops!(s, Any[Dict("op" => "updateVariable", "id" => "room_temperature", "set" => Dict("value" => "60"))]) catch e; e end
        @test e isa P.ApiError && e.status == 409 && occursin("read-only", e.msg) && occursin("Convert to PySD.jl", e.msg)
        e = try pycall(s, "POST", "/api/ops", Dict("ops" => [Dict("op" => "layout", "set" => Dict()), Dict("op" => "deleteVariable", "id" => "x")])) catch e; e end
        @test e isa P.ApiError && e.status == 409 && startswith(e.msg, "deleteVariable")
        e = try P.apply_ops!(s, Any[42]) catch e; e end
        @test e isa P.ApiError && e.status == 409
        # how it's drawn can change: layout, lenses, stories (undoable)
        v0 = s.project["version"]
        r = P.apply_ops!(s, Any[Dict("op" => "layout", "set" => Dict("nodes" => Dict("room_temperature" => Dict("x" => 10, "y" => 20))))])
        @test r["version"] == v0 + 1 && s.project["dirty"]
        P.apply_ops!(s, Any[Dict("op" => "setLenses", "lenses" => [Dict("id" => "l1", "name" => "L", "query" => Dict("kind" => "filter"))])])
        @test length(s.project["layout"]["lenses"]) == 1
        P.undo!(s)
        @test isempty(s.project["layout"]["lenses"])
        # copying the equations out: refused
        e = try pycall(s, "POST", "/api/fragment", Dict("ids" => ["room_temperature"])) catch e; e end
        @test e isa P.ApiError && e.status == 409
        # the code view shows the Python file; check says why it doesn't build
        code = pycall(s, "GET", "/api/project/code")
        @test collect(keys(code["files"])) == ["teacup.py"] && occursin("@component.add", code["files"]["teacup.py"])
        c = pycall(s, "POST", "/api/check", Dict())
        @test c["ok"] && occursin("Python PySD", c["global"][1]["message"])
        # saving writes only the layout, next to the .py; opening it again reads it
        r = pycall(s, "POST", "/api/project/save", Dict())
        @test r["files"] == ["teacup.studio.json"] && isfile(joinpath(dir, "teacup.studio.json"))
        @test !s.project["dirty"]
        e = try pycall(s, "POST", "/api/project/save", Dict("path" => mktempdir())) catch e; e end
        @test e isa P.ApiError && e.status == 409
        e = try pycall(s, "POST", "/api/project/save", Dict("name" => "other")) catch e; e end
        @test e isa P.ApiError && e.status == 409
        q = P.open_project(joinpath(dir, "teacup.py"))
        @test q["layout"]["nodes"]["room_temperature"] == Dict("x" => 10, "y" => 20)
        # runs: inputs aren't for Python models
        e = try P.submit_run(s; inputs = Dict("x" => Dict("file" => "a", "sheet" => "b"))) catch e; e end
        @test e isa P.ApiError && e.status == 400
        # convert without the original model: from the Python code, the layout kept
        c = pycall(s, "POST", "/api/project/convert")
        @test !P.is_python(c) && !P.is_python(s.project) && s.project["path"] == c["path"]
        @test c["conversion"]["from"] == "python" && c["conversion"]["file"] == joinpath(dir, "teacup.py")
        @test c["conversion"]["variables"] == 4 && isempty(c["conversion"]["attention"])
        @test !haskey(s.project, "conversion") && c["name"] == "teacup" && c["dirty"]
        @test c["path"] == joinpath(dir, "teacup_studio", "teacup_dsl")
        @test s.project["layout"]["nodes"]["room_temperature"] == Dict("x" => 10, "y" => 20)
        @test Set(v["id"] for v in c["doc"]["variables"]) ==
              Set(["teacup_temperature", "heat_loss_to_room", "room_temperature", "characteristic_time"])
        e = try pycall(s, "POST", "/api/project/convert") catch e; e end
        @test e isa P.ApiError && e.status == 409
        close(ch)
    end

    @testset "layout from the original model's diagram" begin
        dir = pyfixture("teacup.py"; mdl = ["teacup.mdl"])
        p = P.read_python_project(joinpath(dir, "teacup.py"))
        @test p["python"]["source"] == joinpath(dir, "teacup.mdl")
        @test Set(keys(p["layout"]["nodes"])) ⊇ Set(["teacup_temperature", "heat_loss_to_room"])
        # an unreadable source: no layout, still opens
        write(joinpath(dir, "teacup.mdl"), "garbage")
        @test isempty(P.read_python_project(joinpath(dir, "teacup.py"))["layout"]["nodes"])
    end

    if !have_pysd()
        @warn "Python PySD not found (PYSDSTUDIO_PYTHON, PYSDSTUDIO_PYTHONPATH): Python model runs skipped"
    else
    @testset "runs with Python PySD" begin
        dir = pyfixture("teacup.py", "test_subscript_2d_arrays.py")
        s = P.Session(P.read_python_project(joinpath(dir, "teacup.py")))
        ch = P.subscribe!(s)
        id = P.submit_run(s; params = Dict("characteristic_time" => 5), time = Dict("stop" => 10))
        run = pywait(ch, id)
        @test run.status == "done" && run.backend == "python" && run.name == "Run 1 (Python)"
        @test run.times == 81 && run.elements == 4
        sr = pycall(s, "POST", "/api/runs/$id/series", Dict("ids" => ["teacup_temperature", "characteristic_time", "nope"]))
        @test sr["time"][end] == 10.0 && length(sr["time"]) == 81
        @test collect(keys(sr["series"])) |> sort == ["characteristic_time", "teacup_temperature"]
        temp = sr["series"]["teacup_temperature"][""]
        @test temp[1] == 180 && isapprox(temp[end], 70 + 110 * exp(-10 / 5); rtol = 0.02)
        @test all(==(5), sr["series"]["characteristic_time"][""])
        rec = pycall(s, "GET", "/api/runs/$id")
        @test Set(v["id"] for v in rec["variables"]) == Set(["teacup_temperature", "heat_loss_to_room", "room_temperature", "characteristic_time"])
        csv = String(pycall(s, "GET", "/api/runs/$id/export?format=csv").body)
        @test startswith(csv, "time,") && occursin("teacup_temperature", csv)
        long = String(pycall(s, "GET", "/api/runs/$id/export?format=csv&layout=long").body)
        @test startswith(long, "variable,element,time,value\n")
        xlsx = pycall(s, "GET", "/api/runs/$id/export?format=xlsx")
        @test length(xlsx.body) > 100

        # arrays: params as numbers per element, elements labelled as in the model
        P.set_project!(s, P.read_python_project(joinpath(dir, "test_subscript_2d_arrays.py")))
        id = P.submit_run(s; params = Dict("rate_a" => [1, 2, 3, 4, 5, 6]))
        run = pywait(ch, id)
        @test run.status == "done"
        sr = pycall(s, "POST", "/api/runs/$id/series", Dict("ids" => ["stock_a"]))
        st = sr["series"]["stock_a"]
        @test st["Entry 1,Column 1"][end] ≈ 1 + 100 && st["Entry 3,Column 2"][end] ≈ 6 + 600
        rec = pycall(s, "GET", "/api/runs/$id")
        sa = only(v for v in rec["variables"] if v["id"] == "stock_a")
        @test sa["dims"] == ["one_dimensional_subscript", "second_dimension_subscript"] && length(sa["elements"]) == 6
        long = String(pycall(s, "GET", "/api/runs/$id/export?format=csv&layout=long").body)
        @test startswith(long, "variable,element,one_dimensional_subscript,second_dimension_subscript,time,value\n")
        @test occursin("\nstock_a,\"Entry 1,Column 1\",Entry 1,Column 1,0.0,", long)

        # a model whose code fails: the run fails with Python's words
        write(joinpath(dir, "broken.py"), replace(read(joinpath(dir, "teacup.py"), String), "return 70" => "return undefined_name()"))
        P.set_project!(s, P.read_python_project(joinpath(dir, "broken.py")))
        run = pywait(ch, P.submit_run(s))
        @test run.status == "error" && occursin("couldn't run", run.error) && occursin("undefined_name", run.error)
        # a Python without PySD
        e = try P.run_python(s.project; python = "/nonexistent/python") catch e; e end
        @test e isa P.PythonModelError
        fake = mktempdir()
        mkpath(joinpath(fake, "pysd")); write(joinpath(fake, "pysd", "__init__.py"), "raise ImportError('no')\n")
        e = try P.run_python(s.project; pythonpath = fake) catch e; e end
        @test e isa P.PythonModelError && occursin("isn't installed", e.msg)
        close(ch)
    end

    have_py_translator() || @warn "PySD's Julia translator not found: Convert to PySD.jl tests skipped"
    have_py_translator() && @testset "convert to PySD.jl; runs of both kept" begin
        dir = pyfixture("teacup.py"; mdl = ["teacup.mdl"])
        s = P.Session()
        ch = P.subscribe!(s)
        P.set_project!(s, P.read_python_project(joinpath(dir, "teacup.py")))
        pyrun = P.submit_run(s)
        @test pywait(ch, pyrun).status == "done"
        p = pycall(s, "POST", "/api/project/convert")
        @test !P.is_python(p) && endswith(p["path"], "_dsl") && s.project["path"] == p["path"]
        @test p["conversion"]["from"] == "source" && p["conversion"]["file"] == joinpath(dir, "teacup.mdl")
        @test isempty(p["conversion"]["attention"]) && p["conversion"]["variables"] == length(p["doc"]["variables"])
        @test startswith(p["path"], joinpath(dir, "teacup_studio"))
        @test any(r -> r["id"] == pyrun, P.runstore(s).records)          # the Python run is still there
        jrun = P.submit_run(s)
        r = pywait(ch, jrun)
        @test r.status == "done" && r.backend == "julia" && r.name == "Run 2"
        # the same variable in both runs: the same results
        a = pycall(s, "POST", "/api/runs/$pyrun/series", Dict("ids" => ["teacup_temperature"]))
        b = pycall(s, "POST", "/api/runs/$jrun/series", Dict("ids" => ["teacup_temperature"]))
        @test isapprox(a["series"]["teacup_temperature"][""][end], b["series"]["teacup_temperature"][""][end]; rtol = 1e-3)
        @test length(pycall(s, "GET", "/api/runs/$pyrun")["variables"]) == 4
        e = try pycall(s, "POST", "/api/project/convert") catch e; e end
        @test e isa P.ApiError && e.status == 409
        # opening the Python version again keeps the runs too (the same model's other version)
        P.set_project!(s, P.open_project(joinpath(dir, "teacup.py")))
        @test length(P.runstore(s).records) == 2
        # ... but another model drops them
        P.set_project!(s, P.read_python_project(joinpath(PYFIX, "SIR.py")))
        @test isempty(P.runstore(s).records)
        # a source the translator can't translate: 422
        write(joinpath(dir, "teacup.mdl"), "not a model")
        P.set_project!(s, P.read_python_project(joinpath(dir, "teacup.py")))
        e = try P.convert_python!(s) catch e; e end
        @test e isa P.ApiError && e.status == 422
        close(ch)
    end
    end
    end
end
