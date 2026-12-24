# Line coverage of the engine (src/) after `Pkg.test(coverage = true)`: a table per file, an
# lcov file for HTML reports, and a failure when a file is under the threshold.
#
#   julia --project -e 'using Pkg; Pkg.test(coverage = true)'
#   julia -e 'using Pkg; Pkg.activate(temp = true); Pkg.add("Coverage"); include("test/coverage.jl")'
#
# Environment: COVERAGE_MIN (default 85, percent per file), COVERAGE_LCOV (default
# coverage/lcov.info). `genhtml coverage/lcov.info -o coverage/html` (lcov) makes the HTML report.
using Coverage

const ROOT = dirname(@__DIR__)
const MIN = parse(Float64, get(ENV, "COVERAGE_MIN", "85"))

cov = cd(() -> process_folder("src"), ROOT)
println(rpad("file", 20), lpad("lines", 8), lpad("covered", 9), lpad("%", 8))
low = String[]
total, hit = 0, 0
for fc in sort(cov; by = f -> f.filename)
    c, l = get_summary(fc)
    l == 0 && continue
    pct = 100c / l
    global total += l
    global hit += c
    pct < MIN && push!(low, basename(fc.filename))
    println(rpad(basename(fc.filename), 20), lpad(l, 8), lpad(c, 9), lpad(string(round(pct; digits = 1)), 8), pct < MIN ? "  < $MIN" : "")
end
println(rpad("total", 20), lpad(total, 8), lpad(hit, 9), lpad(string(round(100hit / total; digits = 1)), 8))
lcov = joinpath(ROOT, get(ENV, "COVERAGE_LCOV", joinpath("coverage", "lcov.info")))
mkpath(dirname(lcov))
LCOV.writefile(lcov, cov)
println("lcov: ", lcov)
isempty(low) || (println("under $MIN %: ", join(low, ", ")); exit(1))
