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

<!-- py2dsl corpus -->
## Python → DSL converter

Python PySD models (`.py`) converted to the DSL without the model they were translated
from (`src/python/py2dsl.py`, "Convert to PySD.jl" when the `.mdl`/XMILE file isn't next
to the `.py`): the Python fixtures (`test/fixtures/python`) and PySD's own test models
(`tests/test-models` of the PySD checkout, MIT), translated to `.py` by Python PySD and run
with it; the converted model run with PySD.jl and the results compared, variable by
variable and element by element (largest relative difference, tolerance 1.0e-9).
A model with variables left as placeholders isn't run. "translator equal?" is the same
comparison for the model translated from its original by PySD's Julia translator (as Import
does): where it is "no" too, the difference is PySD.jl's, not the converter's.

Made by `test/py2dsl_corpus.jl` (`CORPUS_WRITE=1 julia --project=. test/py2dsl_corpus.jl`)
on 2026-12-25, PySD 3.15.0.

Totals: 201 models; converted 188 (176 of them completely); variables converted 1504 of 1543 (97.5 %); run with PySD.jl 173; results equal 164 (PySD's Julia translator, on the same models: 159).

Reading the table:

- Where the results differ, PySD's Julia translator gives the same difference on the
  same model ("translator equal?" no): PySD.jl's numerics, not the conversion
  (ALLOCATE AVAILABLE and ALLOCATE BY PRIORITY, DELAY N with a delay time that
  changes, last digits of long sums near zero, a saving step that isn't a multiple
  of the time step). The other way round, "translator equal?" can say no where the
  translator declares an array's dimensions differently from the original (in another
  order, or over a range of its own), which this comparison doesn't line up, so it
  isn't a measure of the translator.
- Models that don't run need what isn't in the model: another model's results
  (`data(parents, …)`), or data files that aren't there (Python PySD can't run them
  either).
- Variables left as placeholders: macros, GET TIME VALUE relative to the model's
  time in other measures than the time unit, constants read from several places of a
  sheet inside an :EXCEPT: mask, INVERT MATRIX of more than two dimensions,
  `np.random`, positions compared with a plain numpy array, lookups that don't
  define every element.

| model | variables | converted | runs? | results equal? | translator equal? | notes |
|---|---|---|---|---|---|---|
| fixtures/python/SIR.py | 8 | 8 | yes | yes | n/a |  |
| fixtures/python/modules.py | 12 | 12 | yes | yes | n/a |  |
| fixtures/python/teacup.py | 4 | 4 | yes | yes | n/a |  |
| fixtures/python/test_smooth.py | 9 | 9 | yes | yes | n/a |  |
| fixtures/python/test_subscript_2d_arrays.py | 4 | 4 | yes | yes | n/a |  |
| fixtures/python/workforce.py | 25 | 25 | yes | yes | n/a |  |
| tests/abs/test_abs.mdl | 3 | 3 | yes | yes | yes |  |
| tests/abs/test_abs.xmile | 3 | 3 | yes | yes | yes |  |
| tests/active_initial/test_active_initial.mdl | 3 | 3 | yes | yes | yes |  |
| tests/active_initial/test_active_initial.xmile | 3 | 3 | yes | yes | yes |  |
| tests/active_initial_circular/test_active_initial_circular.mdl | 2 | 2 | yes | yes | yes |  |
| tests/allocate_available/test_allocate_available.mdl | 33 | 33 | yes | no | no | max rel diff 1.0 (allocation2_far) |
| tests/allocate_by_priority/test_allocate_by_priority.mdl | 22 | 22 | yes | no | no | max rel diff 0.000888 (allocation4d) |
| tests/arguments/test_arguments.mdl | 6 | 6 | yes | yes | yes |  |
| tests/arithmetics/test_arithmetics.mdl | 10 | 10 | yes | no | no | max rel diff 0.00178 (add_substract) |
| tests/arithmetics_exp/test_arithmetics_exp.mdl | 8 | 8 | yes | no | no | max rel diff 0.000888 (add_substract) |
| tests/arithmetics_exp/test_arithmetics_exp.xmile | 8 | 8 | yes | no | no | max rel diff 0.000888 (add_substract) |
| tests/array_with_line_break/test_array_with_line_break.mdl | 2 | 2 | yes | yes | yes |  |
| tests/chained_initialization/test_chained_initialization.mdl | 8 | 8 | yes | yes | yes |  |
| tests/chained_initialization/test_chained_initialization.xmile | 8 | 8 | yes | yes | yes |  |
| tests/conditional_subscripts/test_conditional_subscripts.mdl | 8 | 8 | yes | yes | yes |  |
| tests/constant_expressions/test_constant_expressions.mdl | 1 | 1 | yes | yes | yes |  |
| tests/constant_expressions/test_constant_expressions.xmile | 1 | 1 | yes | yes | yes |  |
| tests/control_vars/test_control_vars.mdl | 1 | 1 | yes | yes | yes |  |
| tests/data_from_other_model/test_data_from_other_model.mdl | 9 | 9 | no | n/a | n/a | doesn't run: `var_0dim` comes from outside the model: give a run or a file that has it, run_model(m; inputs = (; parents = (run_model(parent),))); Python PySD can't run it: the model failed: ValueError('var_0dim\nTrying to interpolate data variable before loading the data...') |
| tests/delay_fixed/test_delay_fixed.mdl | 9 | 9 | yes | yes | yes |  |
| tests/delay_numeric_error/test_delay_numeric_error.mdl | 3 | 3 | yes | no | no | max rel diff 0.334 (stock_delayn) |
| tests/delay_parentheses/test_delay_parentheses.mdl | 3 | 3 | yes | yes | yes | max rel diff 2.11e-16 (delay_them) |
| tests/delay_pipeline/test_pipeline_delays.mdl | 14 | 14 | yes | yes | yes | max rel diff 1.22e-15 (output_second_order_delay) |
| tests/delay_xmile/test_delay_xmile.xmile | 8 | 8 | yes | yes | yes |  |
| tests/delays/test_delays.mdl | 9 | 9 | yes | yes | yes | max rel diff 2.22e-16 (output_delay3i) |
| tests/dynamic_final_time/test_dynamic_final_time.mdl | 3 | 3 | yes | yes | yes |  |
| tests/elm_count/test_elm_count.mdl | 4 | 4 | yes | yes | yes |  |
| tests/euler_step_vs_saveper/test_euler_step_vs_saveper.mdl | 2 | 2 | yes | yes | yes |  |
| tests/except/test_except.mdl | 5 | 5 | yes | yes | yes |  |
| tests/except_multiple/test_except_multiple.mdl | 4 | 4 | yes | yes | yes |  |
| tests/except_subranges/test_except_subranges.mdl | 4 | 4 | yes | yes | yes |  |
| tests/exp/test_exp.mdl | 3 | 3 | yes | yes | yes |  |
| tests/exp/test_exp.xmile | 3 | 3 | yes | yes | yes |  |
| tests/forecast/test_forecast.mdl | 14 | 14 | yes | yes | yes |  |
| tests/fully_invalid_names/test_fully_invalid_names.mdl | 3 | 3 | yes | yes | yes |  |
| tests/function_capitalization/test_function_capitalization.mdl | 5 | 5 | yes | yes | yes |  |
| tests/function_capitalization/test_function_capitalization.xmile | 5 | 5 | yes | yes | yes |  |
| tests/game/test_game.mdl | 4 | 4 | yes | yes | yes |  |
| tests/game/test_game.xmile | 4 | 4 | yes | yes | yes |  |
| tests/get_constants/test_get_constants.mdl | 2 | 2 | no | n/a | n/a | doesn't run: SystemError: opening file "/tmp/jl_4ZOGAn/46/model/data.csv": El fitxer o directori no existeix; Python PySD can't run it: the model failed: FileNotFoundError("_ext_constant_direct_constants\nFile '/tmp/jl_4ZOGAn/46/model/data.csv' not found.") |
| tests/get_constants_incomplete_subscript/test_get_constants_incomplete_subscript.mdl | 4 | 4 | yes | yes | no |  |
| tests/get_constants_subranges/test_get_constants_subranges.mdl | 1 | 0 | n/a | n/a | yes | `constant_var`: a part of a range read from a sheet |
| tests/get_data/test_get_data.mdl | 4 | 4 | no | n/a | n/a | doesn't run: `xls_data_across`: File /tmp/jl_4ZOGAn/49/model/data across.xls not found.; Python PySD can't run it: the model failed: FileNotFoundError("_ext_data_xls_data_across\nFile '/tmp/jl_4ZOGAn/49/model/data across.xls' not found.") |
| tests/get_data_args_3d_xls/test_get_data_args_3d_xls.mdl | 4 | 4 | yes | yes | yes |  |
| tests/get_lookups_data_3d_xls/test_get_lookups_data_3d_xls.mdl | 6 | 6 | yes | yes | yes |  |
| tests/get_lookups_subscripted_args/test_get_lookups_subscripted_args.mdl | 19 | 19 | yes | yes | yes |  |
| tests/get_lookups_subset/test_get_lookups_subset.mdl | 5 | 5 | yes | yes | yes |  |
| tests/get_mixed_definitions/test_get_mixed_definitions.mdl | 11 | 5 | n/a | n/a | yes | `const_var_1`: a part read from several places of a sheet; `const_var_2`: a part read from several places of a sheet; `const_var_3`: a part read from several places of a sheet; `data_var_1`: a part read from several places of a sheet; `data_var_2`: a part read from several places of a sheet; `data_var_3`: a part read from several places of a sheet |
| tests/get_subscript_3d_arrays_xls/test_get_subscript_3d_arrays_xls.mdl | 2 | 2 | yes | yes | no |  |
| tests/get_time_value/test_get_time_value.mdl | 22 | 2 | n/a | n/a | n/a | `get_time_0_dim_1`: GET TIME VALUE(0, …, 1); `get_time_1_dim_1`: GET TIME VALUE(1, …, 1); `get_time_0_dim_2`: GET TIME VALUE(0, …, 2); `get_time_1_dim_2`: GET TIME VALUE(1, …, 2); `get_time_0_dim_3`: GET TIME VALUE(0, …, 3); `get_time_1_dim_3`: GET TIME VALUE(1, …, 3); `get_time_0_dim_4`: GET TIME VALUE(0, …, 4); `get_time_1_dim_4`: GET TIME VALUE(1, …, 4); `get_time_0_dim_5`: GET TIME VALUE(0, …, 5); `get_time_1_dim_5`: GET TIME VALUE(1, …, 5); `get_time_0_dim_6`: GET TIME VALUE(0, …, 6); `get_time_1_dim_6`: GET TIME VALUE(1, …, 6); `get_time_0_dim_7`: GET TIME VALUE(0, …, 7); `get_time_1_dim_7`: GET TIME VALUE(1, …, 7); `get_time_0_dim_8`: GET TIME VALUE(0, …, 8); `get_time_1_dim_8`: GET TIME VALUE(1, …, 8); `get_time_0_dim_9`: GET TIME VALUE(0, …, 9); `get_time_1_dim_9`: GET TIME VALUE(1, …, 9); `get_time_0_dim_10`: GET TIME VALUE(0, …, 10); `get_time_1_dim_10`: GET TIME VALUE(1, …, 10) |
| tests/get_time_value/test_get_time_value_simple.mdl | 1 | 1 | yes | yes | yes |  |
| tests/get_values_order/test_get_values_order.mdl | 5 | 5 | yes | yes | yes |  |
| tests/get_with_missing_values_xlsx/test_get_with_missing_values_xlsx.mdl | 28 | 28 | yes | yes | yes |  |
| tests/get_xls_cellrange/test_get_xls_cellrange.mdl | 12 | 12 | yes | yes | yes |  |
| tests/initial_function/test_initial.mdl | 3 | 3 | yes | yes | yes |  |
| tests/initial_function/test_initial.xmile | 3 | 3 | yes | yes | yes |  |
| tests/input_functions/test_inputs.mdl | 6 | 6 | yes | yes | yes |  |
| tests/invert_matrix/test_invert_matrix.mdl | 6 | 4 | n/a | n/a | yes | `matrix_2i`: INVERT MATRIX of an array that isn't a matrix; `matrix3i`: INVERT MATRIX of an array that isn't a matrix |
| tests/limits/test_limits.mdl | 2 | 2 | yes | yes | yes |  |
| tests/limits/test_limits.xmile | 2 | 2 | yes | yes | yes |  |
| tests/line_breaks/test_line_breaks.mdl | 3 | 3 | yes | yes | yes |  |
| tests/line_breaks/test_line_breaks.xmile | 3 | 3 | yes | yes | yes |  |
| tests/line_continuation/test_line_continuation.mdl | 4 | 4 | yes | yes | yes |  |
| tests/line_continuation/test_line_continuation.xmile | 4 | 4 | yes | yes | yes |  |
| tests/ln/test_ln.mdl | 3 | 3 | yes | yes | yes |  |
| tests/ln/test_ln.xmile | 3 | 3 | yes | yes | yes |  |
| tests/log/test_log.mdl | 3 | 3 | yes | yes | yes |  |
| tests/log/test_log.xmile | 3 | 3 | yes | yes | yes |  |
| tests/logicals/test_logicals.mdl | 5 | 5 | yes | yes | yes |  |
| tests/logicals/test_logicals.xmile | 5 | 5 | yes | yes | yes |  |
| tests/logicals/test_logicals_caseinsensitive.xmile | 5 | 5 | yes | yes | yes |  |
| tests/lookups/test_lookups.mdl | 5 | 5 | yes | yes | yes |  |
| tests/lookups/test_lookups.xmile | 5 | 5 | yes | yes | yes |  |
| tests/lookups/test_lookups_no-indirect.xmile | 3 | 3 | yes | yes | yes |  |
| tests/lookups/test_lookups_xpts_sep.xmile | 5 | 5 | yes | yes | yes |  |
| tests/lookups/test_lookups_xscale.xmile | 5 | 5 | yes | yes | yes |  |
| tests/lookups/test_lookups_ypts_sep.xmile | 5 | 5 | yes | yes | yes |  |
| tests/lookups_funcnames/test_lookups_funcnames.mdl | 7 | 7 | yes | yes | yes |  |
| tests/lookups_inline/test_lookups_inline.mdl | 1 | 1 | yes | yes | yes |  |
| tests/lookups_inline/test_lookups_inline.xmile | 1 | 1 | yes | yes | yes |  |
| tests/lookups_inline_bounded/test_lookups_inline_bounded.mdl | 2 | 2 | yes | yes | yes |  |
| tests/lookups_inline_spaces/test_lookups_inline_spaces.mdl | 1 | 1 | yes | yes | yes |  |
| tests/lookups_with_expr/test_lookups_with_expr.mdl | 1 | 1 | yes | yes | yes |  |
| tests/lookups_without_range/test_lookups_without_range.mdl | 5 | 5 | yes | yes | yes |  |
| tests/macro_cross_reference/test_macro_cross_reference.mdl | 3 | 2 | n/a | n/a | yes | `macro_output`: PySD's Macro object |
| tests/macro_expression/test_macro_expression.mdl | 3 | 2 | n/a | n/a | yes | `macro_output`: PySD's Macro object |
| tests/macro_expression/test_macro_expression.xmile | 0 | 0 | n/a | n/a | n/a | Python PySD can't translate it: Rule 'expr_type' matched in its entirety, but it didn't consume all the text. The non-matching portion of the text beg… |
| tests/macro_multi_expression/test_macro_multi_expression.mdl | 3 | 2 | n/a | n/a | yes | `macro_output`: PySD's Macro object |
| tests/macro_multi_expression/test_macro_multi_expression.xmile | 0 | 0 | n/a | n/a | n/a | Python PySD can't translate it: Rule 'expr_type' matched in its entirety, but it didn't consume all the text. The non-matching portion of the text beg… |
| tests/macro_multi_macros/test_macro_multi_macros.mdl | 4 | 2 | n/a | n/a | yes | `second_macro_output`: PySD's Macro object; `macro_output`: PySD's Macro object |
| tests/macro_multi_macros/test_macro_multi_macros.xmile | 0 | 0 | n/a | n/a | n/a | Python PySD can't translate it: Rule 'expr_type' matched in its entirety, but it didn't consume all the text. The non-matching portion of the text beg… |
| tests/macro_stock/test_macro_stock.mdl | 3 | 2 | n/a | n/a | yes | `macro_output`: PySD's Macro object |
| tests/macro_stock/test_macro_stock.xmile | 0 | 0 | n/a | n/a | n/a | Python PySD can't translate it: Rule 'expr_type' matched in its entirety, but it didn't consume all the text. The non-matching portion of the text beg… |
| tests/macro_trailing_definition/test_macro_trailing_definition.mdl | 3 | 2 | n/a | n/a | yes | `macro_output`: PySD's Macro object |
| tests/min_max_1arg/test_min_max_1arg.xmile | 3 | 3 | yes | yes | yes |  |
| tests/multiple_lines_def/test_multiple_lines_def.mdl | 1 | 1 | yes | yes | yes |  |
| tests/na/test_na.mdl | 1 | 1 | yes | yes | yes |  |
| tests/nested_functions/test_nested_functions.mdl | 2 | 2 | yes | yes | yes |  |
| tests/non_negative_all/test_non_negative_all1.xmile | 6 | 6 | yes | yes | yes |  |
| tests/non_negative_all/test_non_negative_all2.xmile | 6 | 6 | yes | yes | yes |  |
| tests/non_negative_flows/test_non_negative_flows.xmile | 6 | 6 | yes | yes | yes |  |
| tests/non_negative_flows/test_non_negative_flows_behavior.xmile | 6 | 6 | yes | yes | yes |  |
| tests/non_negative_stocks/test_non_negative_stocks.xmile | 6 | 6 | yes | yes | yes |  |
| tests/non_negative_stocks/test_non_negative_stocks_behavior.xmile | 6 | 6 | yes | yes | yes |  |
| tests/number_handling/test_number_handling.mdl | 5 | 5 | yes | yes | yes |  |
| tests/number_handling/test_number_handling.xmile | 5 | 5 | yes | yes | yes |  |
| tests/parentheses/test_parens.mdl | 4 | 4 | yes | yes | yes |  |
| tests/parentheses/test_parens.xmile | 4 | 4 | yes | yes | yes |  |
| tests/partial_range_definitions/test_partial_range_definitions.mdl | 7 | 5 | n/a | n/a | no | `partial_lookup`: a lookup read from a sheet that doesn't define every element; `partiall_hardcoded_lookup`: a subscripted lookup that doesn't define every element |
| tests/pi/test_pi.xmile | 3 | 3 | yes | no | no | max rel diff 0.000122 (test_sin) |
| tests/reality_checks/test_reality_checks.mdl | 4 | 4 | yes | yes | yes |  |
| tests/reference_capitalization/test_reference_capitalization.mdl | 2 | 2 | yes | yes | yes |  |
| tests/reference_capitalization/test_reference_capitalization.xmile | 2 | 2 | yes | yes | yes |  |
| tests/repeated_subscript/test_repeated_subscript.mdl | 5 | 5 | yes | yes | yes |  |
| tests/rounding/test_rounding.mdl | 3 | 3 | yes | yes | yes |  |
| tests/rounding/test_rounding.xmile | 3 | 3 | yes | yes | yes |  |
| tests/sample_if_true/test_sample_if_true.mdl | 13 | 13 | yes | yes | yes |  |
| tests/smaller_range/test_smaller_range.mdl | 2 | 2 | yes | yes | no |  |
| tests/smooth/test_smooth.mdl | 9 | 9 | yes | yes | yes |  |
| tests/smooth_and_stock/test_smooth_and_stock.mdl | 7 | 7 | yes | yes | yes |  |
| tests/smooth_and_stock/test_smooth_and_stock.xmile | 4 | 4 | yes | yes | yes |  |
| tests/special_characters/test_special_variable_names.mdl | 10 | 10 | yes | yes | yes |  |
| tests/special_characters_xmile/test_special_variable_names.xmile | 9 | 9 | yes | yes | yes |  |
| tests/sqrt/test_sqrt.mdl | 3 | 3 | yes | yes | yes |  |
| tests/sqrt/test_sqrt.xmile | 3 | 3 | yes | yes | yes |  |
| tests/subrange_merge/test_subrange_merge.mdl | 5 | 5 | yes | yes | yes |  |
| tests/subscript_1d_arrays/test_subscript_1d_arrays.mdl | 3 | 3 | yes | yes | yes |  |
| tests/subscript_1d_arrays/test_subscript_1d_arrays.xmile | 0 | 0 | n/a | n/a | n/a | Python PySD can't translate it: Rule 'expr_type' didn't match at '???' (line 1, column 1). |
| tests/subscript_2d_arrays/test_subscript_2d_arrays.mdl | 4 | 4 | yes | yes | yes |  |
| tests/subscript_3d_arrays/test_subscript_3d_arrays.mdl | 4 | 4 | yes | yes | no |  |
| tests/subscript_3d_arrays_lengthwise/test_subscript_3d_arrays_lengthwise.mdl | 2 | 2 | yes | yes | no |  |
| tests/subscript_3d_arrays_widthwise/test_subscript_3d_arrays_widthwise.mdl | 2 | 2 | yes | yes | yes |  |
| tests/subscript_aggregation/test_subscript_aggregation.mdl | 30 | 30 | yes | yes | no | max rel diff 4.81e-16 (complex_prod) |
| tests/subscript_constant_call/test_subscript_constant_call.mdl | 3 | 3 | yes | yes | yes |  |
| tests/subscript_constant_call/test_subscript_constant_call.xmile | 0 | 0 | n/a | n/a | n/a | Python PySD can't translate it: Rule 'expr_type' didn't match at '???' (line 1, column 1). |
| tests/subscript_copy/test_subscript_copy.mdl | 7 | 7 | yes | yes | yes |  |
| tests/subscript_copy/test_subscript_copy2.mdl | 7 | 7 | yes | yes | yes |  |
| tests/subscript_definition/test_subscript_definition.mdl | 12 | 12 | yes | yes | yes |  |
| tests/subscript_element_name/test_subscript_element_name.mdl | 3 | 3 | yes | yes | yes |  |
| tests/subscript_individually_defined_stocks/test_subscript_individually_defined_stocks.mdl | 4 | 4 | yes | yes | no |  |
| tests/subscript_logicals/test_subscript_logicals.mdl | 8 | 8 | yes | yes | yes |  |
| tests/subscript_mapping_simple/test_subscript_mapping_simple.mdl | 14 | 14 | yes | yes | yes |  |
| tests/subscript_mapping (the .mdl variant) | 7 | 7 | yes | yes | yes |  |
| tests/subscript_mixed_assembly/test_subscript_mixed_assembly.mdl | 2 | 2 | yes | yes | yes |  |
| tests/subscript_mixed_assembly/test_subscript_mixed_assembly.xmile | 0 | 0 | n/a | n/a | n/a | Python PySD can't translate it: Rule 'expr_type' didn't match at '???' (line 1, column 1). |
| tests/subscript_multiples/test_multiple_subscripts.mdl | 6 | 6 | yes | yes | yes |  |
| tests/subscript_multiples/test_multiple_subscripts.xmile | 0 | 0 | n/a | n/a | n/a | Python PySD can't translate it: Rule 'expr_type' didn't match at '???' (line 1, column 1). |
| tests/subscript_numeric_range/test_subscript_numeric_range.mdl | 5 | 5 | yes | yes | no |  |
| tests/subscript_subranges/test_subscript_subrange.mdl | 4 | 4 | yes | yes | yes |  |
| tests/subscript_subranges/test_subscript_subrange.xmile | 0 | 0 | n/a | n/a | n/a | Python PySD can't translate it: Rule 'expr_type' didn't match at '???' (line 1, column 1). |
| tests/subscript_subranges_equal/test_subscript_subrange_equal.mdl | 4 | 4 | yes | yes | yes |  |
| tests/subscript_subranges_equal/test_subscript_subrange_equal.xmile | 0 | 0 | n/a | n/a | n/a | Python PySD can't translate it: Rule 'expr_type' didn't match at '???' (line 1, column 1). |
| tests/subscript_transposition/test_subscript_transposition.mdl | 4 | 4 | yes | yes | yes |  |
| tests/subscript_updimensioning/test_subscript_updimensioning.mdl | 2 | 2 | yes | yes | yes |  |
| tests/subscript_updimensioning/test_subscript_updimensioning.xmile | 0 | 0 | n/a | n/a | n/a | Python PySD can't translate it: Rule 'expr_type' didn't match at '???' (line 1, column 1). |
| tests/subscripted_delays/test_subscripted_delays.mdl | 16 | 16 | yes | no | no | max rel diff 0.00311 (stock_delayn) |
| tests/subscripted_flows/test_subscripted_flows.mdl | 4 | 4 | yes | yes | yes |  |
| tests/subscripted_flows/test_subscripted_flows.xmile | 0 | 0 | n/a | n/a | n/a | Python PySD can't translate it: Rule 'expr_type' didn't match at '???' (line 1, column 1). |
| tests/subscripted_if_then_else/test_subscripted_if_then_else.mdl | 14 | 14 | yes | yes | yes |  |
| tests/subscripted_logicals/test_subscripted_logicals.mdl | 18 | 18 | yes | yes | yes |  |
| tests/subscripted_lookups/test_subscripted_lookups.mdl | 14 | 14 | yes | yes | yes |  |
| tests/subscripted_ramp_step/test_subscripted_ramp_step.mdl | 27 | 27 | yes | yes | yes |  |
| tests/subscripted_round/test_subscripted_round.mdl | 12 | 12 | yes | yes | yes | max rel diff 5.92e-15 (var_modulo) |
| tests/subscripted_smooth/test_subscripted_smooth.mdl | 10 | 10 | yes | yes | yes |  |
| tests/subscripted_trend/test_subscripted_trend.mdl | 4 | 4 | yes | yes | yes |  |
| tests/subscripted_trig/test_subscripted_trig.mdl | 39 | 39 | yes | yes | yes | max rel diff 2.22e-16 (stanh3) |
| tests/subscripted_trig/test_subscripted_trig.xmile | 39 | 39 | yes | yes | yes | max rel diff 2.22e-16 (stanh3) |
| tests/subscripted_xidz/test_subscripted_xidz.mdl | 19 | 19 | yes | yes | yes |  |
| tests/subset_duplicated_coord/test_subset_duplicated_coord.mdl | 3 | 3 | yes | yes | yes |  |
| tests/time/test_time.mdl | 4 | 4 | yes | yes | yes |  |
| tests/trend/test_trend.mdl | 4 | 4 | yes | yes | yes |  |
| tests/trig/test_trig.mdl | 8 | 8 | yes | yes | yes |  |
| tests/trig/test_trig.xmile | 8 | 8 | yes | yes | yes |  |
| tests/unchangeable_constant/test_unchangeable_constant.mdl | 2 | 2 | yes | yes | yes |  |
| tests/variable_ranges/test_variable_ranges.mdl | 15 | 15 | yes | yes | yes |  |
| tests/vector_order/test_vector_order.mdl | 36 | 36 | yes | yes | yes |  |
| tests/vector_select/test_vector_select.mdl | 101 | 101 | yes | yes | yes | max rel diff 6.67e-16 (fout2_1) |
| tests/with_lookup/test_with_lookup.mdl | 5 | 5 | yes | yes | yes |  |
| tests/zeroled_decimals/test_zeroled_decimals.mdl | 16 | 16 | yes | yes | yes |  |
| tests/zeroled_decimals/test_zeroled_decimals.xmile | 16 | 16 | yes | yes | yes |  |
| samples/Lotka_Volterra/Lotka_Volterra.mdl | 16 | 16 | yes | yes | yes |  |
| samples/Population/Subscripted Population Model.mdl | 6 | 6 | yes | yes | yes | max rel diff 4.35e-16 (deaths) |
| samples/Query_file/Query_file.mdl | 139 | 138 | n/a | n/a | n/a | `kwhperstoveperday`: `np.random` |
| samples/Roessler_Chaos/roessler_chaos.mdl | 9 | 9 | yes | yes | yes |  |
| samples/SIR/SIR.mdl | 8 | 8 | yes | yes | yes |  |
| samples/SIR/SIR.xmile | 8 | 8 | yes | yes | yes |  |
| samples/SIR/SIR_reciprocal-dt.xmile | 8 | 8 | yes | yes | yes |  |
| samples/Workforce/workforce.mdl | 25 | 25 | yes | yes | yes |  |
| samples/bpowers-hares_and_lynxes_modules/model.xmile | 0 | 0 | n/a | n/a | n/a | Python PySD can't translate it: Rule 'expr_type' didn't match at '{Enter equation for ' (line 1, column 1). |
| samples/pendulum/Single_Pendulum.mdl | 12 | 12 | yes | no | no | max rel diff Inf (the saved times differ (201 and 986)) |
| samples/simple_harmonic_oscillator/simple_harmonic_oscillator.mdl | 6 | 6 | yes | yes | yes |  |
| samples/teacup/teacup.mdl | 4 | 4 | yes | yes | yes |  |
| samples/teacup/teacup.xmile | 4 | 4 | yes | yes | yes |  |
| samples/teacup/teacup_mdl.mdl | 4 | 4 | yes | yes | yes |  |
| samples/teacup/teacup_w_diagram.xmile | 4 | 4 | yes | yes | yes |  |
