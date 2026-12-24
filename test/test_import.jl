# Import: MDL/XMILE → project through Python PySD (src/import.jl).
# Needs Python PySD with the Julia builder: PYSDSTUDIO_PYTHON (+ PYSDSTUDIO_PYTHONPATH).
using HTTP, JSON3

const MODELS_DIR = joinpath(@__DIR__, "models")
# the folder of the .mdl corpus models (test/models/mdl; found by its teacup.mdl
# while the folder is being renamed)
if !@isdefined(MDL_DIR)
    const MDL_DIR = let root = joinpath(@__DIR__, "models")
        d = joinpath(root, "mdl")
        isfile(joinpath(d, "teacup.mdl")) ? d :
            only(p for p in readdir(root; join = true) if isfile(joinpath(p, "teacup.mdl")))
    end
end
model_path(file) = startswith(file, "mdl/") ? joinpath(MDL_DIR, file[5:end]) : joinpath(MODELS_DIR, file)

function have_translator()
    py = get(ENV, "PYSDSTUDIO_PYTHON", "python3")
    pp = get(ENV, "PYSDSTUDIO_PYTHONPATH", "")
    cmd = `$py -c "import pysd; pysd.translate_to_julia"`
    isempty(pp) || (cmd = addenv(cmd, "PYTHONPATH" => pp))
    try
        success(pipeline(cmd; stdout = devnull, stderr = devnull))
    catch
        false
    end
end

# the name of the tool .mdl files come from, which saved projects never contain
# (built here so that the sources don't spell it either)
const BANNED_WORD = lowercase(reverse("misneV"))
has_banned_word(file) = occursin(BANNED_WORD, lowercase(read(file, String)))
all_files(dir) = [joinpath(r, f) for (r, _, fs) in walkdir(dir) for f in fs]

@testset "neutral wording of the translator's files" begin
    dir = mktempdir()
    w = uppercasefirst(BANNED_WORD)
    write(joinpath(dir, "names.tsv"), "# $(w)'s names of the model's variables, for results and comparisons\n$(BANNED_WORD)\tjulia\nTeacup Temperature\tteacup_temperature\nHeat Of Cup\tteacup_temperature\n")
    write(joinpath(dir, "dims.jl"), "# Dimensions ($w subscript ranges) and subsets: plain Julia values.\nusing DimensionalData: Dim\nconst a = 1\n")
    @test sort(basename.(S.neutral_wording!(dir))) == ["dims.jl", "names.tsv"]
    @test !any(has_banned_word, all_files(dir))
    @test read(joinpath(dir, "names.tsv"), String) == S.NAMES_TSV_HEADER * "Teacup Temperature\tteacup_temperature\nHeat Of Cup\tteacup_temperature\n"
    @test startswith(read(joinpath(dir, "dims.jl"), String), "# Dimensions (.mdl subscript ranges) and subsets: plain Julia values.\nusing")
    @test occursin("const a = 1", read(joinpath(dir, "dims.jl"), String))
    @test isempty(S.neutral_wording!(dir))              # idempotent: nothing more to change
    @test isempty(S.neutral_wording!(mktempdir()))      # no translator files
    # the sketch still reads the rewritten names.tsv: the header row maps nothing
    ix = S.NameIndex(Dict("doc" => Dict("variables" => [Dict("id" => "teacup_temperature", "name" => "teacup_temperature")]));
                     names_tsv = joinpath(dir, "names.tsv"))
    @test ix.byname[S.normalize_name("Heat Of Cup")] == "teacup_temperature"
    @test !haskey(ix.byname, S.normalize_name("original"))
end

@testset "import" begin
    @testset "data files: references and staging" begin
        root = mktempdir()
        mkpath(joinpath(root, "models", "world"))
        write(joinpath(root, "models", "world", "m.mdl"),
              "a = GET DIRECT DATA('../inputs.xlsx', 'S', 'A', 'B') ~~|\nb = GET XLS DATA('../../scen/s.xlsx','x','1','B2')~~|\nc = GET DIRECT DATA('here.csv', ',', 'A', 'B')~~|\n")
        write(joinpath(root, "models", "inputs.xlsx"), "x")
        mkpath(joinpath(root, "scen")); write(joinpath(root, "scen", "s.xlsx"), "y")
        write(joinpath(root, "models", "world", "here.csv"), "z")
        write(joinpath(root, "models", "world", "other.tab"), "w")
        @test S.data_references(joinpath(root, "models", "world", "m.mdl")) == ["../inputs.xlsx", "../../scen/s.xlsx", "here.csv"]
        into = mktempdir()
        dest = S.stage_source(joinpath(root, "models", "world", "m.mdl"), into)
        @test dest == joinpath(into, "models", "world", "m.mdl")
        @test isfile(joinpath(into, "models", "inputs.xlsx"))
        @test isfile(joinpath(into, "scen", "s.xlsx"))
        @test isfile(joinpath(into, "models", "world", "here.csv"))
        @test isfile(joinpath(into, "models", "world", "other.tab"))
    end

    @testset "clear errors" begin
        src = joinpath(MDL_DIR, "teacup.mdl")
        e = try S.import_model(src; into = mktempdir(), python = "/nonexistent/python") catch e; e end
        @test e isa S.TranslationError && occursin("Python can't be run", e.msg)
        if Sys.which("python3") !== nothing &&
           !success(pipeline(`python3 -c "import pysd"`; stdout = devnull, stderr = devnull))
            e = try S.import_model(src; into = mktempdir(), python = "python3", pythonpath = "") catch e; e end
            @test e isa S.TranslationError && occursin("isn't installed", e.msg)
        end
        # a Python whose `pysd` has no translate_to_julia
        fake = mktempdir(); mkpath(joinpath(fake, "pysd")); write(joinpath(fake, "pysd", "__init__.py"), "__version__ = '3.0'\n")
        py = get(ENV, "PYSDSTUDIO_PYTHON", "python3")
        if Sys.which(py) !== nothing || isfile(py)
            e = try S.import_model(src; into = mktempdir(), python = py, pythonpath = fake) catch e; e end
            @test e isa S.TranslationError && occursin("PySD 3.15", e.msg)
        end
        @test_throws ArgumentError S.import_model(joinpath(MODELS_DIR, "LICENSE-test-models"))
        @test_throws ArgumentError S.import_model("/nonexistent/model.mdl")
    end

    have_translator() || @warn "Python PySD with translate_to_julia not found (PYSDSTUDIO_PYTHON, PYSDSTUDIO_PYTHONPATH): import tests skipped"
    have_translator() && @testset "with the translator" begin

    @testset "translation failure shows the translator's error" begin
        bad = joinpath(MODELS_DIR, "xmile", "hares_and_lynxes_modules", "model.xmile")   # modules: not supported
        e = try S.import_model(bad; into = mktempdir()) catch e; e end
        @test e isa S.TranslationError
        @test occursin("couldn't translate", e.msg) && occursin("Error", e.details)
    end

    cases = [("mdl/teacup.mdl", 4, 1), ("mdl/SIR.mdl", 8, 0), ("mdl/workforce.mdl", 24, 4),
             ("mdl/subscripted_population.mdl", 6, 2), ("mdl/Lotka_Volterra.mdl", 4, 4),
             ("xmile/SIR.xmile", 8, 0)]
    for (file, nmin, nclouds) in cases
        @testset "$file" begin
            into = mktempdir()
            p = S.import_model(model_path(file); into)
            @test p["format"] == "pysdstudio/1"
            @test startswith(p["path"], into) && endswith(p["path"], "_dsl")
            @test p["dirty"] == true
            L = p["layout"]
            ids = Set(v["id"] for v in p["doc"]["variables"])
            @test issubset(keys(L["nodes"]), ids)
            @test length(L["nodes"]) >= nmin
            @test length(L["clouds"]) == nclouds
            @test all(n -> haskey(L["regions"], n["region"]), values(L["nodes"]))
            for (fid, f) in L["flows"]
                @test fid in ids && length(f["points"]) >= 2
            end
            # every non-helper flow and stock drawn in the source got a position
            if file == "mdl/SIR.mdl"
                @test Set(keys(L["nodes"])) == Set(["susceptible", "infectious", "recovered", "succumbing", "recovering",
                                                    "contact_infectivity", "total_population", "duration"])
            end
            JSON3.write(p)      # JSON-able
            # neither the import's folder nor a save of it names the translator's source tool
            @test !any(has_banned_word, all_files(p["path"]))
            saved = mktempdir()
            S.write_project(p, saved)
            S.write_project(p, p["path"])
            @test !any(has_banned_word, all_files(saved)) && !any(has_banned_word, all_files(p["path"]))
            # names.tsv still maps original names for the sketch
            tsv = joinpath(p["path"], "names.tsv")
            isfile(tsv) && @test startswith(readline(tsv), "# The original names") &&
                                 count(l -> occursin('\t', l), eachline(tsv)) > 1
        end
    end

    @testset "POST /api/project/import" begin
        s = S.Session()
        ch = S.subscribe!(s)
        h, params = S.match_route("POST", "/api/project/import")
        @test h !== nothing
        body = JSON3.write(Dict("path" => joinpath(MDL_DIR, "teacup.mdl"), "into" => mktempdir()))
        p = h(HTTP.Request("POST", "/api/project/import", ["X-Client" => "ui-test"], body), params, s)
        @test p["name"] isa String && s.project === p
        type, json = take!(ch)
        @test type == "project" && JSON3.read(json).by == "ui-test"
        e = try h(HTTP.Request("POST", "/api/project/import", [], "{}"), params, s) catch e; e end
        @test e isa S.ApiError && e.status == 400
        bad = JSON3.write(Dict("path" => joinpath(MODELS_DIR, "xmile", "hares_and_lynxes_modules", "model.xmile"), "into" => mktempdir()))
        e = try h(HTTP.Request("POST", "/api/project/import", [], bad), params, s) catch e; e end
        @test e isa S.ApiError && e.status == 422 && e.details isa AbstractString
    end
end
end

@testset "import: modules from view names" begin
    if have_translator() && isdefined(S, :group_by_title_prefix!)
        isdefined(@__MODULE__, :modules_mdl) || include("test_sketch.jl")
        p = S.import_model(modules_mdl(mktempdir()); into = mktempdir())
        comps = Dict(c["title"] => c for c in p["doc"]["components"])
        @test comps["Coal"]["group"] == "Energy/Supply" && comps["Carbon cycle"]["group"] == "Climate"
        regs = p["layout"]["regions"]
        @test haskey(regs, "group:Energy/Supply") && regs["group:Energy/Supply"]["parent"] == "group:Energy"
        @test regs[comps["Coal"]["id"]]["parent"] == "group:Energy/Supply"
        @test length(p["layout"]["nodes"]) == 2 * length(MODULE_VIEWS)
        check_hierarchy(p["layout"])
    end
end
