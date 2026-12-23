# Corpus round trip

Every model of `test/models` (PySD's test models, MIT): translated by Python PySD
(`translate_to_julia`, DSL backend), read into a document (`read_project`), written
back (`write_project`) and read again; the translated model and the written one are run
and their results compared (largest relative difference, tolerance 1.0e-9).

Made by `test/test_roundtrip_corpus.jl` (`CORPUS_WRITE=1 julia --project=. test/run_import_tests.jl corpus`)
on 2026-12-23, with the engine of branch agent/engine at 8dd3b68.

Totals: 33 models; translated 28, read 28, round trip equal 28, results equal 18.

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
| features/lookups/test_lookups_no-indirect.stmx | yes | yes | yes | n/a | translated model doesn't run: LoadError: ArgumentError: Model needs at least one set of @equations in expression starting at /tmp/jl_qDgjcW/test_lookups_no-indi… |
| features/lookups/test_lookups_no-indirect.xmile | yes | yes | yes | n/a | write/read/run: LoadError: UndefVarError: `Unitful` not defined in `Main.var"##corpus#391"` Suggestion: check for spelling errors or missing imports. Hint: Unit…; translated model runs |
| features/lookups/test_lookups_xpts_sep.xmile | yes | yes | yes | yes |  |
| features/lookups/test_lookups_xscale.xmile | yes | yes | yes | yes |  |
| features/lookups/test_lookups_ypts_sep.xmile | yes | yes | yes | yes |  |
| features/sample_if_true/test_sample_if_true.mdl | yes | yes | yes | yes |  |
| features/smooth/test_smooth.mdl | yes | yes | yes | yes |  |
| features/subscript_2d_arrays/test_subscript_2d_arrays.mdl | yes | yes | yes | yes |  |
| features/subscript_mapping_simple/test_subscript_mapping_simple.mdl | yes | yes | yes | n/a | write/read/run: LoadError: UndefVarError: `Unitful` not defined in `Main.var"##corpus#486"` Suggestion: check for spelling errors or missing imports. Hint: Unit…; translated model runs |
| features/subscript_subranges/test_subscript_subrange.mdl | yes | yes | yes | yes |  |
| features/subscript_subranges/test_subscript_subrange.stmx | no | n/a | n/a | n/a | PySD couldn't translate test_subscript_subrange.stmx: parsimonious.exceptions.ParseError: Rule 'expr_type' didn't match at '???' (line 1, column 1). |
| features/subscript_subranges/test_subscript_subrange.xmile | no | n/a | n/a | n/a | PySD couldn't translate test_subscript_subrange.xmile: parsimonious.exceptions.ParseError: Rule 'expr_type' didn't match at '???' (line 1, column 1). |
| features/subscripted_delays/test_subscripted_delays.mdl | yes | yes | yes | yes |  |
| features/trend/test_trend.mdl | yes | yes | yes | n/a | write/read/run: LoadError: UndefVarError: `Unitful` not defined in `Main.var"##corpus#525"` Suggestion: check for spelling errors or missing imports. Hint: Unit…; translated model runs |
| features/vector_order/test_vector_order.mdl | yes | yes | yes | yes |  |
| mdl/Lotka_Volterra.mdl | yes | yes | yes | n/a | write/read/run: LoadError: UndefVarError: `Unitful` not defined in `Main.var"##corpus#554"` Suggestion: check for spelling errors or missing imports. Hint: Unit…; translated model runs |
| mdl/SIR.mdl | yes | yes | yes | yes |  |
| mdl/subscripted_population.mdl | yes | yes | yes | yes |  |
| mdl/teacup.mdl | yes | yes | yes | yes |  |
| mdl/workforce.mdl | yes | yes | yes | n/a | write/read/run: LoadError: UndefVarError: `Unitful` not defined in `Main.var"##corpus#607"` Suggestion: check for spelling errors or missing imports. Hint: Unit…; translated model runs |
| xmile/SIR.stmx | yes | yes | yes | n/a | write/read/run: LoadError: UndefVarError: `Unitful` not defined in `Main.var"##corpus#618"` Suggestion: check for spelling errors or missing imports. Hint: Unit…; translated model runs |
| xmile/SIR.xmile | yes | yes | yes | n/a | write/read/run: LoadError: UndefVarError: `Unitful` not defined in `Main.var"##corpus#629"` Suggestion: check for spelling errors or missing imports. Hint: Unit…; translated model runs |
| xmile/hares_and_lynxes_modules/model.stmx | no | n/a | n/a | n/a | PySD couldn't translate model.stmx: parsimonious.exceptions.ParseError: Rule 'expr_type' didn't match at '{Enter equation for ' (line 1, column 1). |
| xmile/hares_and_lynxes_modules/model.xmile | no | n/a | n/a | n/a | PySD couldn't translate model.xmile: parsimonious.exceptions.ParseError: Rule 'expr_type' didn't match at '{Enter equation for ' (line 1, column 1). |
| xmile/hares_and_lynxes_modules/model_legacy.stmx | yes | yes | yes | n/a | translated model doesn't run: LoadError: ArgumentError: Model needs at least one set of @equations in expression starting at /tmp/jl_XSmBeM/model_legacy_dsl/mod… |

## Notes

- "Unitful not defined" (7 models): the written project's `units.jl` calls
  `Unitful.register(ModelUnits)` at top level without the `import Unitful` line
  the translator writes, so the written project only loads where `Unitful` is
  already imported (the engine's build does `using Unitful`; a plain
  `include` of the main file, as here, doesn't). The document round trip is
  equal; the written files need that line (engine, codegen.jl).
- Not translated: XMILE modules (`hares_and_lynxes_modules`) and two `.stmx`/
  `.xmile` files PySD's XMILE parser rejects: limits of Python PySD.
- `test_data_from_other_model` needs another model's run as input; two
  legacy `.stmx` files translate to an empty model: nothing to compare.

