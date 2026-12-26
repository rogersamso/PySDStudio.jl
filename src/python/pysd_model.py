"""
PySDStudio's helper for models translated by Python PySD (`.py` files).

    python pysd_model.py structure <model.py>             -> JSON on stdout
    python pysd_model.py run <model.py> <request.json> <results.json>
    python pysd_model.py convert <model.py> <folder>      -> JSON report on stdout

`structure` reads the model's code with `ast`, without importing or running
it: the `@component.add(...)` metadata of every component, the stateful
objects (Integ, Smooth, Delay...), lookups, `_subscript_dict` (written in the
file, or in `_subscripts_<name>.json`), `_control_vars`, and the modules of a
model split in views (`modules_<name>/_modules.json`). It needs only the
standard library. `run` loads the model with PySD and runs it. `convert`
writes the model in PySD.jl's DSL into a folder (`py2dsl.py`), without running it.

Exit codes: 2 = bad arguments or unreadable file, 3 = PySD can't be imported
(run only), 5 = the model failed to load or run (run only).
"""
import ast
import json
import math
import os
import sys

TIME_NAMES = ("initial_time", "final_time", "time_step", "saveper")


# ---------------------------------------------------------------------------
# structure

def _literal(node):
    """A Python literal of the code, with np.nan/np.inf as None."""
    if isinstance(node, ast.Attribute) and node.attr in ("nan", "inf", "NaN", "Inf"):
        return None
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        v = _literal(node.operand)
        return None if v is None else -v
    if isinstance(node, ast.Tuple) or isinstance(node, ast.List):
        return [_literal(e) for e in node.elts]
    if isinstance(node, ast.Dict):
        return {_literal(k): _literal(v) for k, v in zip(node.keys, node.values)}
    try:
        v = ast.literal_eval(node)
    except Exception:
        return ast.unparse(node)
    if isinstance(v, float) and not math.isfinite(v):
        return None
    return v


class _Readable(ast.NodeTransformer):
    """Expressions as a modeller reads them: `x()` -> `x` for the model's
    components, `__data["time"]()` and `__data["time"]` -> `time`."""

    def __init__(self, names):
        self.names = names

    @staticmethod
    def _is_time(node):
        return (isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name)
                and node.value.id.endswith("__data")
                and isinstance(node.slice, ast.Constant) and node.slice.value == "time")

    def visit_Call(self, node):
        if self._is_dataarray(node):
            # `xr.DataArray(x, coords, dims)`: x over the variable's dimensions
            return self.visit(node.args[0])
        if not node.args and not node.keywords:
            if isinstance(node.func, ast.Name) and node.func.id in self.names:
                return ast.copy_location(ast.Name(id=node.func.id, ctx=ast.Load()), node)
            if self._is_time(node.func):
                return ast.copy_location(ast.Name(id="time", ctx=ast.Load()), node)
        return self.generic_visit(node)

    @staticmethod
    def _is_dataarray(node):
        f = node.func
        return (isinstance(f, ast.Attribute) and f.attr == "DataArray"
                and isinstance(f.value, ast.Name) and f.value.id == "xr" and len(node.args) >= 1)

    def visit_Subscript(self, node):
        if self._is_time(node):
            return ast.copy_location(ast.Name(id="time", ctx=ast.Load()), node)
        return self.generic_visit(node)


def _readable(node, names):
    if isinstance(node, ast.Lambda):
        node = node.body
    import copy
    return ast.unparse(_Readable(names).visit(copy.deepcopy(node)))


def _terms(node, sign, out):
    """The plain +/- terms of a rate (`a() + b() - c()`), or False."""
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub)):
        return (_terms(node.left, sign, out)
                and _terms(node.right, sign if isinstance(node.op, ast.Add) else -sign, out))
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        return _terms(node.operand, -sign, out)
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.UAdd):
        return _terms(node.operand, sign, out)
    if isinstance(node, ast.Call) and not node.args and not node.keywords and isinstance(node.func, ast.Name):
        out.append((node.func.id, sign))
        return True
    if isinstance(node, ast.Name):
        out.append((node.id, sign))
        return True
    return False


def _decorator_kwargs(fn):
    for d in fn.decorator_list:
        if (isinstance(d, ast.Call) and isinstance(d.func, ast.Attribute)
                and d.func.attr == "add" and isinstance(d.func.value, ast.Name)
                and d.func.value.id == "component"):
            return {k.arg: _literal(k.value) for k in d.keywords if k.arg}
    return None


def _returned(fn):
    for st in fn.body:
        if isinstance(st, ast.Return) and st.value is not None:
            return st.value
    return None


def _read_file(path, module, out):
    """Components, objects, subscripts and control variables of one file."""
    with open(path, encoding="utf-8") as f:
        tree = ast.parse(f.read(), filename=path)
    for st in tree.body:
        if isinstance(st, ast.FunctionDef):
            meta = _decorator_kwargs(st)
            if meta is None:
                continue
            out["functions"].append((st, meta, module))
        elif isinstance(st, ast.Assign) and len(st.targets) == 1:
            t = st.targets[0]
            if isinstance(t, ast.Name):
                if t.id == "_subscript_dict":
                    out["subscripts"] = _literal(st.value)
                elif t.id == "_control_vars":
                    out["control"] = st.value
                elif t.id == "__pysd_version__":
                    out["version"] = _literal(st.value)
                elif isinstance(st.value, ast.Call) and isinstance(st.value.func, ast.Name):
                    out["objects"][t.id] = st.value
            elif isinstance(t, ast.Tuple) and isinstance(st.value, ast.Call):
                fn = st.value.func
                if isinstance(fn, ast.Name) and fn.id == "load_model_data":
                    out["split"] = True
        elif (isinstance(st, ast.Expr) and isinstance(st.value, ast.Call)
              and isinstance(st.value.func, ast.Attribute) and st.value.func.attr == "add"
              and isinstance(st.value.func.value, ast.Name)):
            # `_ext_constant_x.add(...)`, `_hardcodedlookup_x.add(...)`: more parts of an object
            out["adds"].setdefault(st.value.func.value.id, []).append(st.value)


def _module_files(tree, folder, path=()):
    """(module path, file) for every module of `_modules.json`, in order."""
    for key, value in tree.items():
        if isinstance(value, dict):
            yield from _module_files(value, os.path.join(folder, key), path + (key,))
        else:
            yield path + (key,), os.path.join(folder, key + ".py")


def _lookup_value(call):
    """`piecewise_linear(x1 => y1, ...)` for a HardcodedLookups of plain lists."""
    if len(call.args) >= 2:
        xs, ys = _literal(call.args[0]), _literal(call.args[1])
        if (isinstance(xs, list) and isinstance(ys, list) and len(xs) == len(ys)
                and all(isinstance(v, (int, float)) for v in xs + ys)):
            return "piecewise_linear(" + ", ".join(f"{x} => {y}" for x, y in zip(xs, ys)) + ")"
    return None


OPERATORS = {"Smooth": "smooth", "Delay": "delay", "DelayN": "delay", "DelayFixed": "delay",
             "Trend": "trend", "SampleIfTrue": "sample_if_true", "Forecast": "forecast"}


def read_model(model):
    """The model's code, read: `functions` [(FunctionDef, metadata, module path)],
    `objects` {name: Call}, `adds` {name: [Call]}, `subscripts`, `control` (the
    `_control_vars` node), `version`, `modules` (the `_modules.json` tree or
    None) and `notes`."""
    model = os.path.abspath(model)
    root = os.path.dirname(model)
    name = os.path.splitext(os.path.basename(model))[0]
    out = {"functions": [], "objects": {}, "adds": {}, "subscripts": None, "control": None,
           "version": None, "split": False}
    _read_file(model, None, out)
    modules = None
    notes = []
    if out["split"]:
        sub = os.path.join(root, "_subscripts_" + name + ".json")
        if os.path.isfile(sub):
            with open(sub, encoding="utf-8") as f:
                out["subscripts"] = json.load(f)
        mods = os.path.join(root, "modules_" + name, "_modules.json")
        if os.path.isfile(mods):
            with open(mods, encoding="utf-8") as f:
                modules = json.load(f)
            for path, file in _module_files(modules, os.path.join(root, "modules_" + name)):
                if os.path.isfile(file):
                    _read_file(file, list(path), out)
                else:
                    notes.append("module file missing: " + os.path.relpath(file, root))
        else:
            notes.append("modules_" + name + "/_modules.json is missing")
    out["modules"] = modules
    out["notes"] = notes
    out["subscripts"] = out["subscripts"] or {}
    return out


def structure(model):
    """The model's structure as a dict (see the module's docstring)."""
    model = os.path.abspath(model)
    name = os.path.splitext(os.path.basename(model))[0]
    out = read_model(model)
    modules, notes = out["modules"], out["notes"]
    names = {fn.name for fn, _, _ in out["functions"]}
    objects = out["objects"]

    time = {}
    if isinstance(out["control"], ast.Dict):
        for k, v in zip(out["control"].keys, out["control"].values):
            key = _literal(k)
            body = v.body if isinstance(v, ast.Lambda) else v
            lit = _literal(body)
            time[key] = lit if isinstance(lit, (int, float)) else _readable(body, names)
    units = {}

    components = []
    for fn, meta, module in out["functions"]:
        if fn.name == "time" or fn.name in TIME_NAMES:
            if fn.name in TIME_NAMES and meta.get("units"):
                units[fn.name] = meta["units"]
            continue
        c = {"id": fn.name, "name": meta.get("name", fn.name),
             "units": meta.get("units"), "limits": meta.get("limits"),
             "subscripts": meta.get("subscripts") or [],
             "type": meta.get("comp_type"), "subtype": meta.get("comp_subtype"),
             "module": module, "doc": ast.get_docstring(fn)}
        deps = meta.get("depends_on") or {}
        other = meta.get("other_deps") or {}
        flat = []
        for k in deps:
            if k == "__lookup__" or k == "__external__":
                continue
            if k in other:
                for part in other[k].values():
                    flat.extend(part.keys() if isinstance(part, dict) else [])
            else:
                flat.append(k)
        c["deps"] = sorted(set(d for d in flat if d in names and d != fn.name))
        ret = _returned(fn)
        c["equation"] = _readable(ret, names) if ret is not None else ""
        # the object the function returns (`_integ_x()`, `_smooth_x()`, `_hardcodedlookup_x(x, ...)`)
        objname = None
        if isinstance(ret, ast.Call) and isinstance(ret.func, ast.Name) and ret.func.id in objects:
            objname = ret.func.id
        if isinstance(deps.get("__lookup__"), str):
            objname = deps["__lookup__"]
        if isinstance(deps.get("__external__"), str):
            objname = deps["__external__"]
        obj = objects.get(objname) if objname else None
        if obj is not None:
            cls = obj.func.id
            c["object"] = cls
            args = [_readable(a, names) for a in obj.args]
            if cls in ("Integ", "NonNegativeInteg") and len(obj.args) >= 2:
                c["rate"] = args[0]
                c["initial"] = args[1]
                terms = []
                body = obj.args[0].body if isinstance(obj.args[0], ast.Lambda) else obj.args[0]
                if _terms(body, 1, terms):
                    c["inflows"] = [n for n, s in terms if s > 0]
                    c["outflows"] = [n for n, s in terms if s < 0]
                if cls == "NonNegativeInteg":
                    c["nonnegative"] = True
            elif cls == "Initial" and obj.args:
                c["equation"] = args[0]
            elif cls == "HardcodedLookups":
                v = _lookup_value(obj)
                c["equation"] = v or ("lookup(" + ", ".join(args[:2]) + ")")
            elif cls in OPERATORS:
                c["operator"] = OPERATORS[cls]
                c["equation"] = OPERATORS[cls] + "(" + ", ".join(
                    a for a in args if not (a.startswith("'") or a.startswith('"'))
                    and a != "time_step") + ")"
            else:
                # external data, constants and lookups (Excel), and anything else: the call as written
                c["equation"] = cls + "(" + ", ".join(
                    a for a in args if not (a.startswith("'_") or a.startswith('"_'))) + ")"
        components.append(c)

    return {"name": name, "file": model, "pysdVersion": out["version"],
            "time": time, "timeUnits": units, "subscripts": out["subscripts"],
            "modules": modules, "components": components, "notes": notes}


# ---------------------------------------------------------------------------
# run

def _labels(coords, dims):
    """Element labels "a,b" in order, first dimension slowest."""
    import itertools
    return [",".join(str(x) for x in combo) for combo in itertools.product(*(coords[d] for d in dims))]


def run(model, request_file, results_file):
    with open(request_file, encoding="utf-8") as f:
        req = json.load(f)
    try:
        import numpy as np
        import pysd
        import xarray as xr
    except Exception as e:
        print("PySD can't be imported:", repr(e), file=sys.stderr)
        return 3
    try:
        m = pysd.load(model)
        params = {}
        for key, value in (req.get("params") or {}).items():
            if isinstance(value, list):
                coords, dims = m.get_coords(key)
                shape = [len(coords[d]) for d in dims]
                params[key] = xr.DataArray(np.array(value, dtype=float).reshape(shape),
                                           {d: coords[d] for d in dims}, dims)
            else:
                params[key] = value
        t = req.get("time") or {}
        kw = {}
        if isinstance(t.get("stop"), (int, float)):
            kw["final_time"] = t["stop"]
        if isinstance(t.get("dt"), (int, float)):
            kw["time_step"] = t["dt"]
        if isinstance(t.get("saveat"), (int, float)):
            kw["saveper"] = t["saveat"]
        if isinstance(t.get("start"), (int, float)):
            kw["initial_condition"] = (t["start"], {})
        ids = req.get("ids") or []
        # original names: the columns PySD returns
        namespace = m.namespace
        byid = {v: k for k, v in namespace.items()}
        cols = [byid[i] for i in ids if i in byid]
        df = m.run(params=params, return_columns=cols or None, flatten_output=False, **kw)
        out = {"time": [float(x) for x in df.index], "variables": []}
        for col in df.columns:
            pyid = namespace.get(col)
            if pyid is None or pyid in TIME_NAMES or pyid == "time":
                continue
            values = df[col].values
            first = values[0] if len(values) else None
            if isinstance(first, xr.DataArray):
                dims = list(first.dims)
                coords = {d: [str(x) for x in first.coords[d].values] for d in dims}
                labels = _labels(coords, dims)
                series = [[] for _ in labels]
                for v in values:
                    flat = np.asarray(v.transpose(*dims).values, dtype=float).ravel()
                    for k, x in enumerate(flat):
                        series[k].append(x if math.isfinite(x) else None)
                out["variables"].append({"id": pyid, "dims": dims, "elements": labels, "values": series})
            else:
                try:
                    ys = [float(v) for v in values]
                except (TypeError, ValueError):
                    continue
                out["variables"].append({"id": pyid, "dims": [], "elements": [""],
                                         "values": [[y if math.isfinite(y) else None for y in ys]]})
    except Exception as e:
        import traceback
        traceback.print_exc()
        print("the model failed:", repr(e), file=sys.stderr)
        return 5
    with open(results_file, "w", encoding="utf-8", newline="\n") as f:
        json.dump(out, f)
    return 0


def main(argv):
    if len(argv) >= 2 and argv[0] == "structure":
        try:
            s = structure(argv[1])
        except (OSError, SyntaxError) as e:
            print("can't read the model:", e, file=sys.stderr)
            return 2
        json.dump(s, sys.stdout)
        return 0
    if len(argv) >= 3 and argv[0] == "convert":
        import py2dsl
        try:
            report = py2dsl.convert(argv[1], argv[2])
        except (OSError, SyntaxError, py2dsl.Unsupported) as e:
            print("can't convert the model:", e, file=sys.stderr)
            return 2
        json.dump(report, sys.stdout)
        return 0
    if len(argv) >= 4 and argv[0] == "run":
        return run(argv[1], argv[2], argv[3])
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
