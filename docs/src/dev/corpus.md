# Corpus round trip

Every model of `test/models` (PySD's test models, MIT): translated by Python PySD
(`translate_to_julia`, DSL backend), read into a document (`read_project`), written
back (`write_project`) and read again; the translated model and the written one are run
and their results compared (largest relative difference, tolerance 1.0e-9).

Made by `test/test_roundtrip_corpus.jl` (`CORPUS_WRITE=1 julia --project=. test/run_import_tests.jl corpus`)
on 2026-12-23.

Totals: 33 models; translated 28, read 28, round trip equal 28, results equal 25.

| model | translated? | read? | round-trip equal? | results equal? | notes |
|---|---|---|---|---|---|
| features/allocate_by_priority/test_allocate_by_priority.mdl | yes | yes | yes | yes |  |
| features/data_from_other_model/test_data_from_other_model.mdl | yes | yes | yes | n/a | translated model doesn't run: `var_0dim` comes from outside the model: give a run or a file that has it, run_model(m; inputs = (; parents = (run_model(parent),)… |
| features/delay_fixed/test_delay_fixed.mdl | yes | yes | yes | yes |  |
| features/delays/test_delays.mdl | yes | yes | yes | yes |  |
| features/get_lookups_data_3d_xls/test_get_lookups_data_3d_xls.mdl | yes | yes | yes | yes |  |
| features/lookups/test_lookups.mdl | yes | yes | yes | yes |  |
| features/lookups/test_lookups.stmx | no | n/a | n/a | n/a | PySD couldn't translate test_lookups.stmx: <Node matching ")"> |
| features/lookups/test_lookups.xmile | yes | yes | yes | yes |  |
| features/lookups/test_lookups_no-indirect.stmx | yes | yes | yes | n/a | translated model doesn't run: LoadError: ArgumentError: Model needs at least one set of @equations in expression starting at /tmp/jl_14UHkV/test_lookups_no-indi… |
| features/lookups/test_lookups_no-indirect.xmile | yes | yes | yes | yes |  |
| features/lookups/test_lookups_xpts_sep.xmile | yes | yes | yes | yes |  |
| features/lookups/test_lookups_xscale.xmile | yes | yes | yes | yes |  |
| features/lookups/test_lookups_ypts_sep.xmile | yes | yes | yes | yes |  |
| features/sample_if_true/test_sample_if_true.mdl | yes | yes | yes | yes |  |
| features/smooth/test_smooth.mdl | yes | yes | yes | yes |  |
| features/subscript_2d_arrays/test_subscript_2d_arrays.mdl | yes | yes | yes | yes |  |
| features/subscript_mapping_simple/test_subscript_mapping_simple.mdl | yes | yes | yes | yes |  |
| features/subscript_subranges/test_subscript_subrange.mdl | yes | yes | yes | yes |  |
| features/subscript_subranges/test_subscript_subrange.stmx | no | n/a | n/a | n/a | PySD couldn't translate test_subscript_subrange.stmx: parsimonious.exceptions.ParseError: Rule 'expr_type' didn't match at '???' (line 1, column 1). |
| features/subscript_subranges/test_subscript_subrange.xmile | no | n/a | n/a | n/a | PySD couldn't translate test_subscript_subrange.xmile: parsimonious.exceptions.ParseError: Rule 'expr_type' didn't match at '???' (line 1, column 1). |
| features/subscripted_delays/test_subscripted_delays.mdl | yes | yes | yes | yes |  |
| features/trend/test_trend.mdl | yes | yes | yes | yes |  |
| features/vector_order/test_vector_order.mdl | yes | yes | yes | yes |  |
| mdl/Lotka_Volterra.mdl | yes | yes | yes | yes |  |
| mdl/SIR.mdl | yes | yes | yes | yes |  |
| mdl/subscripted_population.mdl | yes | yes | yes | yes |  |
| mdl/teacup.mdl | yes | yes | yes | yes |  |
| mdl/workforce.mdl | yes | yes | yes | yes |  |
| xmile/SIR.stmx | yes | yes | yes | yes |  |
| xmile/SIR.xmile | yes | yes | yes | yes |  |
| xmile/hares_and_lynxes_modules/model.stmx | no | n/a | n/a | n/a | PySD couldn't translate model.stmx: parsimonious.exceptions.ParseError: Rule 'expr_type' didn't match at '{Enter equation for ' (line 1, column 1). |
| xmile/hares_and_lynxes_modules/model.xmile | no | n/a | n/a | n/a | PySD couldn't translate model.xmile: parsimonious.exceptions.ParseError: Rule 'expr_type' didn't match at '{Enter equation for ' (line 1, column 1). |
| xmile/hares_and_lynxes_modules/model_legacy.stmx | yes | yes | yes | n/a | translated model doesn't run: LoadError: ArgumentError: Model needs at least one set of @equations in expression starting at /tmp/jl_XQaGyE/model_legacy_dsl/mod… |

<!-- xmile-export:begin -->
## XMILE export

Each model is exported to XMILE (`export_xmile`), imported again with Python PySD's XMILE
translator (`import_model`, the editor's import), and both are run; the results are compared at
the original's saved times (largest relative difference, tolerance 1.0e-6). Fixtures are
the repository's DSL models; corpus models are first translated from their .mdl/XMILE file.
Warnings name what the export wrote as a placeholder.

Made by `test/xmile_corpus.jl` (`XMILE_WRITE=1 julia --project=. test/xmile_corpus.jl`) on 2026-12-25.

Totals: 35 models; exported 35, imported 35, same results 27.

| model | exported? | warnings | imported by Python PySD? | same results? | notes |
|---|---|---|---|---|---|
| fixture: teacup | yes | 0 | yes | yes | 5 columns compared |
| fixture: xmile_features | yes | 0 | yes | yes | max rel diff 2.64e-16 (total_capital); 53 columns compared |
| fixture: regions | yes | 0 | yes | yes | 15 columns compared |
| fixture: supply_chain | yes | 0 | yes | yes | 13 columns compared |
| fixture: own_units | yes | 0 | yes | yes | 2 columns compared |
| models/dsl/arrays2d | yes | 0 | yes | yes | 23 columns compared |
| fixture: workforce-import (with its diagram) | yes | 0 | yes | yes | 24 columns compared |
| features/allocate_by_priority/test_allocate_by_priority.mdl | yes | 5 | yes | no | `allocation1`: the equation of `allocation1` not exported: the function `allocate_by_priority` …; `allocation2`: the equation of `allocation2` not exported: the function `allocate_by_priority` …; `allocation2d`: the equation of `allocation2D` not exported: the function `allocate_by_priority`…; and 2 more warnings; max rel diff 1.0 (allocation1[a]); 251 columns compared |
| features/data_from_other_model/test_data_from_other_model.mdl | yes | 4 | yes | n/a | `var_0dim`: the equation of `var 0dim` not exported: the function `data` with 2 arguments. W…; `var_1dim`: the equation of `var 1dim` not exported: the function `data` with 2 arguments. W…; `var_2dim`: the equation of `var 2dim` not exported: the function `data` with 2 arguments. W…; and 1 more warnings; the original doesn't run: `var_0dim` comes from outside the model: give a run or a file that has it, run_model(m; inputs = (; parents = (run_model(par… |
| features/delay_fixed/test_delay_fixed.mdl | yes | 0 | yes | yes | 9 columns compared |
| features/delays/test_delays.mdl | yes | 1 | yes | yes | `outputdelayn`: delay(…; lagged_times = true) is written as XMILE's DELAYN, which uses the delay…; 9 columns compared |
| features/get_lookups_data_3d_xls/test_get_lookups_data_3d_xls.mdl | yes | 2 | yes | n/a | `data_function_table`: the equation of `data function table` not exported: `[data(input2_sheet1, "4", "…; `lookup_function`: the lookup `lookup function` not exported: only piecewise_linear tables can be w…; the import doesn't run: the model doesn't build: MethodError: no method matching length(::DataInterpolations.LinearInterpolation{Vector{Float64}, Vect… |
| features/lookups/test_lookups.mdl | yes | 0 | yes | yes | 3 columns compared |
| features/lookups/test_lookups.xmile | yes | 0 | yes | yes | 4 columns compared |
| features/lookups/test_lookups_no-indirect.stmx | yes | 0 | yes | n/a | the original doesn't run: the model doesn't build: ArgumentError: Model needs at least one set of @equations |
| features/lookups/test_lookups_no-indirect.xmile | yes | 0 | yes | yes | 3 columns compared |
| features/lookups/test_lookups_xpts_sep.xmile | yes | 0 | yes | yes | 4 columns compared |
| features/lookups/test_lookups_xscale.xmile | yes | 0 | yes | yes | 4 columns compared |
| features/lookups/test_lookups_ypts_sep.xmile | yes | 0 | yes | yes | 4 columns compared |
| features/sample_if_true/test_sample_if_true.mdl | yes | 8 | yes | no | `sample_001`: the equation of `sample 001` not exported: the function `sample_if_true` with 2 …; `sample_010`: the equation of `sample 010` not exported: the function `sample_if_true` with 2 …; `sample_011`: the equation of `sample 011` not exported: the function `sample_if_true` with 2 …; and 5 more warnings; max rel diff 1.0 (sample_001[a]); 38 columns compared |
| features/smooth/test_smooth.mdl | yes | 0 | yes | yes | 9 columns compared |
| features/subscript_2d_arrays/test_subscript_2d_arrays.mdl | yes | 0 | yes | yes | 24 columns compared |
| features/subscript_mapping_simple/test_subscript_mapping_simple.mdl | yes | 4 | yes | no | `level_2`: the rate of `Level 2` not exported: set(…, :dimb => dimc). Written as 0, with an…; `population`: the rate of `POPULATION` not exported: set(…, :age => Dim{:age}(all_but_youngest…; `link_level`: the equation of `link level` not exported: set(…, :dimc => dimb). Written as 0, …; and 1 more warnings; max rel diff 1.82 (level_1[da1,db1]); 90 columns compared |
| features/subscript_subranges/test_subscript_subrange.mdl | yes | 0 | yes | yes | 11 columns compared |
| features/subscripted_delays/test_subscripted_delays.mdl | yes | 0 | yes | yes | 304 columns compared |
| features/trend/test_trend.mdl | yes | 0 | yes | yes | 4 columns compared |
| features/vector_order/test_vector_order.mdl | yes | 28 | yes | no | `sort_order`: the equation of `SORT ORDER` not exported: the function `vector_sort_order` with…; `sort_order_neg`: the equation of `SORT ORDER neg` not exported: the function `vector_sort_order` …; `sort_order_neg2a`: the equation of `SORT ORDER neg2A` not exported: the function `vector_sort_order…; and 25 more warnings; max rel diff 1.0 (median_revenue); 416 columns compared |
| mdl/Lotka_Volterra.mdl | yes | 0 | yes | yes | 16 columns compared |
| mdl/SIR.mdl | yes | 0 | yes | yes | 8 columns compared |
| mdl/subscripted_population.mdl | yes | 0 | yes | yes | 1756 columns compared |
| mdl/teacup.mdl | yes | 0 | yes | yes | 4 columns compared |
| mdl/workforce.mdl | yes | 0 | yes | yes | 24 columns compared |
| xmile/SIR.stmx | yes | 0 | yes | yes | 8 columns compared |
| xmile/SIR.xmile | yes | 0 | yes | yes | 8 columns compared |
| xmile/hares_and_lynxes_modules/model_legacy.stmx | yes | 0 | yes | n/a | the original doesn't run: the model doesn't build: ArgumentError: Model needs at least one set of @equations |
<!-- xmile-export:end -->
