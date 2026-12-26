"""
PySDStudio's converter of Python PySD models (`.py`) to PySD.jl's DSL.

    python pysd_model.py convert <model.py> <folder>      -> JSON report on stdout

The model's code is read with `ast` (it is never imported or run) and every
component written in the DSL, as PySD's Julia DSL builder writes a model it
translates from the original: `Integ` objects become stocks (`∂t(x) ~ rate`,
`x(t₀) ~ initial`), the other stateful objects `smooth`, `delay`, `trend`,
`sample_if_true`, fixed delays (`x(t - τ; init)`) and `x(t₀)`;
`if_then_else` becomes `ifelse`, `HardcodedLookups` `piecewise_linear`, the
`Ext*` objects `constant`, `lookup` and `data` of a sheet, `_subscript_dict`
the dimensions, and numpy and xarray code its Julia equivalent (selections
`x[d = At(…)]`, renames `set(x, :a => :b)`, sums `sum_over`, ...).

What can't be converted becomes a placeholder, `python"<the Python code>"`,
on that variable: the folder is still a model PySDStudio opens, with an error
on each placeholder for the user to write it in Julia.

The folder gets `<name>.jl` (the Model), `dims.jl`, `inputs.jl`, one file per
module (`equations.jl` for a model in one file), `units.jl` when the model
uses units Unitful and PySD.jl don't know, and `names.tsv` (the original
names). The report: `{"main", "variables", "converted", "placeholders": [{id,
python, reason}], "notes"}`.

Units are translated with PySD's Julia builder (`translate_units`) when PySD
is installed; without it the units are left out (a note says so).
"""
import ast
import itertools
import math
import os
import re

import pysd_model as pm

try:  # the units as PySD's Julia translator writes them, when PySD is there
    from pysd.builders.julia.dsl_builder import translate_units as _translate_units
except Exception:  # pragma: no cover - depends on the installation
    _translate_units = None


class Unsupported(Exception):
    """An expression the converter can't write in the DSL (yet)."""


# ---------------------------------------------------------------------------
# names and literals (as PySD's Julia DSL builder writes them)

RESERVED = frozenset("""
    t t₀ Δt begin end for if else elseif while function return let local global
    const struct module using import export true false nothing in isa where do try
    catch finally quote macro abstract mutable primitive type baremodule
    smooth delay trend sample_if_true sum_over maximum_over minimum_over prod_over
    previous piecewise_linear zidz xidz constant lookup data excel set At Not I inv
    Model ifelse min max abs exp log sqrt sin cos tan asin acos atan sinh cosh tanh
    trunc floor ceil round mod length sum prod maximum minimum pi NoUnits
    """.split())

CONTROLS = ("initial_time", "final_time", "time_step", "saveper")


def clean(name):
    """The name PySD gives references: lowercase, non-alphanumerics as _."""
    return re.sub(r"_+", "_", re.sub(r"[^a-z0-9]", "_", str(name).lower())).strip("_")


def identifier(name, taken):
    ident = clean(name) or "_var"
    if ident[0].isdigit():
        ident = "_" + ident
    if ident in RESERVED:
        ident += "_var"
    base, i = ident, 1
    while ident in taken:
        ident = f"{base}_{i}"
        i += 1
    taken.add(ident)
    return ident


def label(element):
    """A subscript element as a Julia label (a Symbol)."""
    lab = clean(element)
    if lab and not lab[0].isdigit():
        return ":" + lab
    return f'Symbol("{lab}")'


def number(value):
    if isinstance(value, bool):
        return "true" if value else "false"
    value = float(value)
    if math.isnan(value):
        return "NaN"
    if math.isinf(value):
        return "Inf" if value > 0 else "-Inf"
    if value == int(value) and abs(value) < 1e15:
        return str(int(value))
    return repr(value)


def jl_string(s):
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"').replace("$", "\\$") + '"'


def units_of(text):
    """(Unitful text or None, unknown words) of a unit as PySD writes it."""
    if _translate_units is None:
        return None, []
    try:
        return _translate_units(text or "")
    except Exception:
        return None, []


def placeholder(python_text):
    """The DSL placeholder for Python code that isn't converted."""
    text = " ".join(str(python_text).split()).replace("\\", "").replace('"', "'")
    return f'python"{text}"'


# precedence: higher binds tighter (Julia's: & binds as *, | as +)
P_ATOM, P_POW, P_UNARY, P_MUL, P_ADD, P_CMP = 100, 90, 80, 70, 60, 50
P_AND, P_OR = P_MUL, P_ADD


class Code:
    """Julia code for a value: its text, its dimensions [(range, elements)] in
    order (Python's range names), its precedence, and whether it is a truth value."""
    __slots__ = ("text", "dims", "prec", "boolean", "virtual")

    def __init__(self, text, dims=(), prec=P_ATOM, boolean=False, virtual=()):
        self.text = text
        self.dims = list(dims)
        self.prec = prec
        self.boolean = boolean
        self.virtual = set(virtual)       # dims only Python has (`expand_dims`): the DSL broadcasts

    def wrap(self, prec):
        return f"({self.text})" if self.prec < prec else self.text


def _base(dim):
    """A range's name without the `!` of a sum (`"Region!"` → `"Region"`)."""
    return dim[:-1] if dim.endswith("!") else dim


def _union(*dims_lists):
    out = []
    names = set()
    for ds in dims_lists:
        for d in ds:
            if d[0] not in names:
                names.add(d[0])
                out.append(d)
    return out


def _dot(*codes):
    return "." if any(c.dims for c in codes) else ""


def _is_call(node, name=None):
    return (isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
            and (name is None or node.func.id == name))


def _attr_call(node, attr):
    return isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == attr


def _np(node, name):
    """`np.<name>` (or `numpy.<name>`)."""
    return (isinstance(node, ast.Attribute) and node.attr == name
            and isinstance(node.value, ast.Name) and node.value.id in ("np", "numpy"))


def _is_time_data(node):
    """`__data["time"]` (the model's time object)."""
    return (isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name)
            and node.value.id.endswith("__data") and isinstance(node.slice, ast.Constant)
            and node.slice.value == "time")


def _body(node):
    return node.body if isinstance(node, ast.Lambda) else node


def _same(a, b):
    return ast.dump(_body(a)) == ast.dump(_body(b))


# ---------------------------------------------------------------------------
# the model


class Element:
    """A component of the model, as it will be written."""

    def __init__(self, fn, meta, module, ident):
        self.fn = fn
        self.meta = meta
        self.module = module
        self.id = fn.name
        self.ident = ident
        self.name = meta.get("name", fn.name)
        self.dims = list(meta.get("subscripts") or [])        # Python range names
        self.type = meta.get("comp_type") or ""
        self.subtype = meta.get("comp_subtype") or ""
        self.kind = "variable"            # parameter, variable (stock: has a rate)
        self.timevarying = True
        self.declaration = ""
        self.lines = []
        self.placeholder = None           # (python, reason) when not converted
        self.nonnegative = False
        self.is_lookup = False
        self.is_data = False


class Converter:
    def __init__(self, model, out_dir):
        self.model = os.path.abspath(model)
        self.root = os.path.dirname(self.model)
        self.stem = os.path.splitext(os.path.basename(self.model))[0]
        self.out = os.path.abspath(out_dir)
        self.m = pm.read_model(self.model)
        self.notes = list(self.m["notes"])
        self.objects = self.m["objects"]
        self.adds = self.m["adds"]
        self.ranges = {k: [str(x) for x in v] for k, v in self.m["subscripts"].items()}
        self.taken = set()
        self.elements = {}
        self.order = []
        self.hidden = {}                   # view → declarations of helper variables
        self.sheets = {}                   # (file, tab) → name
        self.unknown_units = set()
        self.uses_parents = False
        self.uses_dates = False
        self.positions = {}                # range → name of its positions parameter
        self.missing_units = False
        self.control_lines = []            # the time settings that change during the run (Elements)
        names = set()
        for fn, meta, module in self.m["functions"]:
            if fn.name == "time" or fn.name in CONTROLS:
                continue
            names.add(fn.name)
        # identifiers: PySD's (already clean), with the DSL's reserved names suffixed
        for fn, meta, module in self.m["functions"]:
            if fn.name not in names or fn.name in self.elements:
                continue
            ident = fn.name if fn.name not in RESERVED else fn.name + "_var"
            while ident in self.taken:
                ident += "_"
            self.taken.add(ident)
            e = Element(fn, meta, module, ident)
            self.elements[fn.name] = e
            self.order.append(e)
        self.dimname = {r: identifier(r, self.taken) for r in self.ranges}
        self.elements_name = {r: self.dimname[r] + "_elements" for r in self.ranges}
        self._controls()
        self._kinds()
        self._time_dependence()

    # --- time settings ------------------------------------------------------------

    def _controls(self):
        """The time settings: numbers, or (changing during the run) expressions."""
        self.control = {}
        self.changing = {}
        node = self.m["control"]
        if not isinstance(node, ast.Dict):
            return
        exprs = {}
        for k, v in zip(node.keys, node.values):
            key = pm._literal(k)
            exprs[key] = _body(v)
        for key in CONTROLS:
            body = exprs.get(key)
            if body is None:
                continue
            lit = pm._literal(body)
            if isinstance(lit, (int, float)) and not isinstance(lit, bool):
                self.control[key] = float(lit)
            elif _is_call(body) and body.func.id in CONTROLS and not body.args:
                self.control[key] = ("ref", body.func.id)
            else:
                self.changing[key] = body
        for key, v in list(self.control.items()):
            if isinstance(v, tuple):
                other = v[1]
                if other in self.changing:
                    self.changing[key] = exprs[key]
                    del self.control[key]
                else:
                    self.control[key] = self.control.get(other, 1.0)

    def _setting(self, key, default):
        if key in self.changing:
            return ":" + key
        v = self.control.get(key, default)
        if v is None:
            raise Unsupported(f"the model has no {key}")
        return number(v)

    # --- kinds and time dependence ------------------------------------------------

    def _returned(self, e):
        return pm._returned(e.fn)

    def _object_of(self, node):
        """The object a call `_obj(...)` names, or None."""
        if _is_call(node) and node.func.id in self.objects:
            return node.func.id, self.objects[node.func.id]
        return None, None

    def _kinds(self):
        for e in self.order:
            ret = self._returned(e)
            args = [a.arg for a in e.fn.args.args]
            name, obj = self._object_of(ret) if ret is not None else (None, None)
            cls = obj.func.id if obj is not None else None
            if args and cls in ("HardcodedLookups", "ExtLookup"):
                e.kind, e.is_lookup = "parameter", True
            elif cls in ("ExtConstant", "ExtData") and (self.adds.get(name) or self._narrower(obj)):
                e.kind = "variable"          # read from several places, or for a part: one equation each
            elif cls == "ExtConstant":
                e.kind = "parameter"
            elif cls in ("ExtData", "TabData") or (e.type == "Data" and cls is not None):
                e.kind, e.is_data = "parameter", True
            elif e.type == "Constant" and self._literal_value(e) is not None:
                e.kind = "parameter"
            elif e.type == "Lookup" and args:
                e.kind, e.is_lookup = "parameter", True

    def _narrower(self, obj):
        """An Ext object whose coords are fewer elements than its final coords: it reads a part."""
        cls = obj.func.id
        pos = 3 if cls == "ExtConstant" else 5
        a = obj.args
        if len(a) <= pos + 2:
            return False
        try:
            return self.coords(a[pos], None) != self.coords(a[pos + 2], None)
        except Unsupported:
            return False

    def _deps(self, e):
        deps = set()
        meta = e.meta
        for k in (meta.get("depends_on") or {}):
            deps.add(k)
        for parts in (meta.get("other_deps") or {}).values():
            if isinstance(parts, dict):
                for part in parts.values():
                    if isinstance(part, dict):
                        deps.update(part.keys())
        return deps

    def _time_dependence(self):
        direct = {}
        deps = {}
        for e in self.order:
            d = self._deps(e)
            deps[e.id] = d
            direct[e.id] = (e.type in ("Stateful", "Data") or "time" in d
                            or any(x in self.objects for x in d))
        memo = {}

        def timed(k, seen=()):
            if k in memo:
                return memo[k]
            e = self.elements.get(k)
            if e is None:
                return False
            if e.kind == "parameter":
                return e.is_data
            if direct[k]:
                memo[k] = True
                return True
            if k in seen:
                return False
            memo[k] = any(timed(d, seen + (k,)) for d in deps[k])
            return memo[k]

        for e in self.order:
            e.timevarying = e.kind != "parameter" and timed(e.id)

    def changes(self, node):
        """Whether a Python expression changes with time (it uses time, or a
        component that does)."""
        for n in ast.walk(_body(node)):
            if _is_call(n):
                f = n.func.id
                if f == "time" or f in self.objects:
                    return True
                e = self.elements.get(f)
                if e is not None and (e.timevarying or e.is_data):
                    return True
                if f in CONTROLS and f in self.changing:
                    return True
            if _is_time_data(n):
                return True
        return False

    # --- literals ---------------------------------------------------------------

    def _array_literal(self, node):
        """A nested list of numbers (`[[1.0, 2.0], ...]`) as Python values, or None."""
        lit = pm._literal(node) if not isinstance(node, (ast.Name, ast.Call)) else None
        if node is not None and _np(node, "nan"):
            return float("nan")

        def ok(x):
            if isinstance(x, list):
                return all(ok(y) for y in x)
            return x is None or (isinstance(x, (int, float)) and not isinstance(x, bool))
        if lit is not None and ok(lit):
            return _nan(lit)
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
            v = self._array_literal(node.operand)
            return None if v is None or isinstance(v, list) else -v
        return None

    def _dataarray(self, node):
        """`xr.DataArray(value, coords, dims)`: (value node, [(range, elements)]), or None."""
        if not (_attr_call(node, "DataArray") and isinstance(node.func.value, ast.Name)
                and node.func.value.id == "xr" and len(node.args) >= 1):
            return None
        coords = node.args[1] if len(node.args) > 1 else None
        dims = node.args[2] if len(node.args) > 2 else None
        for k in node.keywords:
            if k.arg == "coords":
                coords = k.value
            elif k.arg == "dims":
                dims = k.value
        return node.args[0], self.coords(coords, dims)

    def int_value(self, node):
        """A whole number written with numbers, `len(_subscript_dict[…])`, + and -; else None."""
        lit = pm._literal(node)
        if isinstance(lit, int) and not isinstance(lit, bool):
            return lit
        if _is_call(node, "len") and len(node.args) == 1:
            try:
                return len(self.elements_of(node.args[0]))
            except Unsupported:
                return None
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub)):
            a, b = self.int_value(node.left), self.int_value(node.right)
            if a is None or b is None:
                return None
            return a + b if isinstance(node.op, ast.Add) else a - b
        return None

    def coords(self, coords, dims):
        """[(range, elements)] of a coords dict (and dims list) of the code."""
        out = {}
        if isinstance(coords, ast.Dict):
            for k, v in zip(coords.keys, coords.values):
                out[pm._literal(k)] = self.elements_of(v)
        names = pm._literal(dims) if dims is not None else list(out)
        if not isinstance(names, list):
            raise Unsupported("dimensions not given as a list")
        res = []
        for n in names:
            els = out.get(n)
            if els is None:
                els = self.ranges.get(_base(n))
                if els is None:
                    raise Unsupported(f"unknown dimension {n!r}")
            res.append((n, tuple(els)))
        return res

    def elements_of(self, node):
        """The elements a node names: `_subscript_dict["R"]` or a list of strings."""
        if (isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name)
                and node.value.id == "_subscript_dict"):
            r = pm._literal(node.slice)
            if r not in self.ranges:
                raise Unsupported(f"unknown subscript range {r!r}")
            return tuple(self.ranges[r])
        lit = pm._literal(node)
        if isinstance(lit, list) and all(isinstance(x, (str, int, float)) for x in lit):
            return tuple(str(x) for x in lit)
        if isinstance(lit, str):
            return (lit,)
        raise Unsupported("elements not given as a list")

    def _literal_value(self, e):
        """A constant's value: a number or nested lists (NaN where not given),
        when its code is made of literals only; else None."""
        body = e.fn.body
        stmts = [s for s in body if not (isinstance(s, ast.Expr) and isinstance(s.value, ast.Constant))]
        if len(stmts) == 1 and isinstance(stmts[0], ast.Return):
            v = stmts[0].value
            lit = self._array_literal(v)
            if lit is not None and not isinstance(lit, list):
                return lit
            try:
                da = self._dataarray(v)
            except Unsupported:
                return None
            if da is not None:
                val, dims = da
                lit = self._array_literal(val)
                if lit is None:
                    return None
                if not isinstance(lit, list):
                    return lit
                return _reshape(lit, [len(els) for _, els in dims])
            return None
        try:
            parts = self.parts(e)
        except Unsupported:
            return None
        grid = {}
        full = [self.ranges[d] for d in e.dims]
        for part in parts:
            sel, rhs = part[0], part[1]
            lit = self._array_literal(rhs)
            if lit is None:
                da = self._dataarray(rhs) if rhs is not None else None
                if da is None:
                    if _attr_value(rhs):
                        da = self._dataarray(rhs.value)
                    if da is None:
                        return None
                lit = self._array_literal(da[0])
                if lit is None:
                    return None
            chosen = [list(full[p]) if s is None else list(s) for p, s in enumerate(sel)]
            flat = _flatten(lit)
            combos = list(itertools.product(*chosen))
            if isinstance(lit, list) and len(flat) != len(combos):
                return None
            for k, combo in enumerate(combos):
                grid[combo] = flat[k] if isinstance(lit, list) else lit
        return _nested(full, grid)

    # --- parts of a component ---------------------------------------------------

    def parts(self, e):
        """A component's definition by parts: [(selection, value node)], a
        selection per position (None: all its elements, else the elements).
        One part `(None, …)` for a component defined at once."""
        stmts = [s for s in e.fn.body if not (isinstance(s, ast.Expr) and isinstance(s.value, ast.Constant))]
        if len(stmts) == 1 and isinstance(stmts[0], ast.Return):
            return [([None] * len(e.dims), stmts[0].value)]
        if not stmts or not isinstance(stmts[0], ast.Assign) or not _name_target(stmts[0], "value") \
                or not isinstance(stmts[-1], ast.Return) or not isinstance(stmts[-1].value, ast.Name) \
                or stmts[-1].value.id != "value":
            raise Unsupported("a component written as Python statements")
        full = [tuple(self.ranges[d]) for d in e.dims]
        masks = {}                       # name → {element combination: on}
        out = []
        for st in stmts[1:-1]:
            if len(getattr(st, "targets", [])) != 1:
                raise Unsupported("a component written as Python statements")
            t = st.targets[0]
            # except_subs = xr.ones_like(value, dtype=bool) (or zeros_like): a mask
            if isinstance(t, ast.Name):
                v = st.value
                if _attr_call(v, "ones_like") or _attr_call(v, "zeros_like"):
                    on = v.func.attr == "ones_like"
                    masks[t.id] = {c: on for c in itertools.product(*full)}
                    continue
                raise Unsupported("a component written as Python statements")
            # except_subs.loc[sel] = True/False
            if isinstance(t, ast.Subscript) and isinstance(t.value, ast.Attribute) and t.value.attr == "loc" \
                    and isinstance(t.value.value, ast.Name) and t.value.value.id in masks:
                mask = masks[t.value.value.id]
                sel = self._lhs_selection(t.slice, e)
                val = pm._literal(st.value)
                chosen = [full[p] if s is None else s for p, s in enumerate(sel)]
                for c in itertools.product(*chosen):
                    mask[c] = bool(val)
                continue
            # value.loc[sel] = rhs
            if isinstance(t, ast.Subscript) and _loc_of(t, "value"):
                sel = self._lhs_selection(t.slice, e)
                out.append((sel, _strip_values(st.value)))
                continue
            # value.values[except_subs.values] = rhs[except_subs.values]
            if isinstance(t, ast.Subscript) and _attr_value(t.value) and _is_name(t.value.value, "value"):
                m = t.slice
                name = m.value.id if _attr_value(m) and isinstance(m.value, ast.Name) else None
                if name not in masks:
                    raise Unsupported("a part of a component given by a mask")
                rhs = st.value
                if isinstance(rhs, ast.Subscript):          # x.values[except_subs.values]
                    rhs = rhs.value
                rhs = _strip_values(rhs)
                for sel in _rectangles(full, [c for c, on in masks[name].items() if on]):
                    out.append((sel, rhs, "mask"))
                continue
            raise Unsupported("a component written as Python statements")
        # the elements no part defines are NaN, as in Python (the DSL wants every element defined)
        covered = set()
        for part in out:
            chosen = [full[q] if x is None else x for q, x in enumerate(part[0])]
            cells = set(itertools.product(*chosen))
            if cells & covered:
                raise Unsupported("parts that define the same elements twice")
            covered |= cells
        rest = [c for c in itertools.product(*full) if c not in covered]
        for sel in _rectangles(full, rest):
            out.append((sel, ast.Attribute(value=ast.Name(id="np"), attr="nan")))
        return [(p[0], p[1]) if len(p) == 2 else p for p in out]

    def _lhs_selection(self, node, e):
        idx = node.elts if isinstance(node, ast.Tuple) else [node]
        if len(idx) != len(e.dims):
            raise Unsupported("a part that doesn't name every dimension")
        sel = []
        for p, x in enumerate(idx):
            if isinstance(x, ast.Slice) and x.lower is None and x.upper is None:
                sel.append(None)
                continue
            els = self.elements_of(x)
            full = tuple(self.ranges[e.dims[p]])
            sel.append(None if tuple(els) == full else tuple(els))
        return sel

    # --- labels ---------------------------------------------------------------

    def labels(self, elems, prefer=None):
        """Julia labels of elements: a range's `<dim>_elements` when they are
        exactly a range's elements, a label for one, else a vector."""
        elems = tuple(elems)
        if prefer is not None and tuple(self.ranges.get(prefer, ())) == elems:
            return self.elements_name[prefer]
        if len(elems) == 1:
            return label(elems[0])
        for r, els in self.ranges.items():
            if tuple(els) == elems:
                return self.elements_name[r]
        return "[" + ", ".join(label(x) for x in elems) + "]"

    def jdim(self, r):
        r = _base(r)
        if r not in self.dimname:
            raise Unsupported(f"unknown dimension {r!r}")
        return self.dimname[r]

    def selector(self, r, elems):
        """`d = At(…)` for the elements `elems` of the range `r` (None: all of them)."""
        if elems is None:
            return None
        return f"{self.jdim(r)} = At({self.labels(elems)})"

    def rename(self, code, renames):
        """`set(x, :a => :b, …)`: dims (range, elements) → (new range, new elements)."""
        parts = []
        for (old, oels), (new, nels) in renames:
            if self.jdim(old) == self.jdim(new) and tuple(oels) == tuple(nels):
                continue
            if tuple(oels) == tuple(nels):
                parts.append(f":{self.jdim(old)} => :{self.jdim(new)}")
            elif tuple(nels) == tuple(self.ranges.get(_base(new), ())):
                parts.append(f":{self.jdim(old)} => {self.jdim(new)}")
            else:
                parts.append(f":{self.jdim(old)} => Dim{{:{self.jdim(new)}}}({self.labels(nels)})")
        if not parts:
            return code.text
        return f"set({code.text}, {', '.join(parts)})"

    # --- sheets -----------------------------------------------------------------

    def sheet(self, file, tab):
        key = (file, tab)
        if key not in self.sheets:
            self.sheets[key] = identifier(os.path.splitext(os.path.basename(file))[0] + "_" + tab, self.taken)
        return self.sheets[key]

    # --- writing ----------------------------------------------------------------

    def hide(self, e, declaration):
        """A helper variable the converter adds (not in the original model)."""
        view = self.view_of(e)
        self.hidden.setdefault(view, []).append(declaration[:-1] + ", helper = true]")

    def view_of(self, e):
        return "/".join(e.module) if e.module else ""

    def unit_item(self, e):
        unit, unknown = units_of(e.meta.get("units"))
        self.unknown_units.update(unknown)
        return f'unit = {"NoUnits" if unit is None else "u" + jl_string(unit)}'

    def meta_text(self, e):
        items = [self.unit_item(e)]
        doc = " ".join((ast.get_docstring(e.fn) or "").split())
        if doc:
            items.append(f"description = {jl_string(doc)}")
        items.append(f"title = {jl_string(str(e.name))}")
        lim = e.meta.get("limits")
        if isinstance(lim, (list, tuple)) and any(x is not None for x in lim):
            lo = -math.inf if lim[0] is None else lim[0]
            hi = math.inf if len(lim) < 2 or lim[1] is None else lim[1]
            vals = [number(lo), number(hi)]
            if len(lim) > 2 and lim[2] is not None:
                vals.append(number(lim[2]))
            items.append("limits = (" + ", ".join(vals) + ")")
        if e.nonnegative:
            items.append("nonnegative = true")
        return "[" + ", ".join(items) + "]"

    def target(self, e):
        t = e.ident + ("(t)" if e.timevarying else "")
        if e.dims:
            t += "[" + ", ".join(self.jdim(d) for d in e.dims) + "]"
        return t

    def write_element(self, e):
        try:
            if e.kind == "parameter":
                value = self.parameter_value(e)
                e.declaration = f"{self.target(e)} = {value},\n    {self.meta_text(e)}"
                return
            self.write_variable(e)
            e.declaration = f"{self.target(e)}, {self.meta_text(e)}"
        except Unsupported as err:
            self.fail(e, str(err))
        except RecursionError:  # pragma: no cover - a very deep expression
            self.fail(e, "an expression too deep to convert")

    def fail(self, e, reason):
        ret = pm._returned(e.fn)
        names = set(self.elements) | {"time"} | set(CONTROLS)
        stmts = [st for st in e.fn.body if not (isinstance(st, ast.Expr) and isinstance(st.value, ast.Constant))]
        if len(stmts) == 1 and ret is not None:
            python = pm._readable(ret, names)
        else:
            python = "; ".join(pm._readable(st, names) for st in stmts)
        e.placeholder = (python, reason)
        e.lines = []
        if e.kind == "parameter":
            e.declaration = f"{self.target(e)} = {placeholder(python)},\n    {self.meta_text(e)}"
        else:
            obj = self._stock_object(e)
            if obj is not None:
                # a stock: its rate and initial value, each converted when it can be
                ctx = Context(self, e)
                rate = _try(lambda: ctx.visit(_body(obj.args[0])).text,
                            placeholder(pm._readable(obj.args[0], names)))
                init = _try(lambda: Context(self, e, initial=True).visit(_body(obj.args[1])).text,
                            placeholder(pm._readable(obj.args[1], names)))
                e.lines = [f"∂t({e.ident}) ~ {rate}", f"{e.ident}(t₀) ~ {init}"]
            else:
                e.lines = [f"{e.ident} ~ {placeholder(python)}"]
            e.declaration = f"{self.target(e)}, {self.meta_text(e)}"

    def _stock_object(self, e):
        ret = pm._returned(e.fn)
        _, obj = self._object_of(ret) if ret is not None else (None, None)
        if obj is not None and obj.func.id in ("Integ", "NonNegativeInteg") and len(obj.args) >= 2:
            return obj
        return None

    # parameters: numbers, arrays, lookups, sheets

    def parameter_value(self, e):
        if e.is_lookup:
            return self.lookup_value(e)
        ret = pm._returned(e.fn)
        _, obj = self._object_of(ret) if ret is not None else (None, None)
        cls = obj.func.id if obj is not None else None
        if cls == "ExtConstant":
            return self.ext_constant(e, obj)
        if cls == "ExtData":
            return self.ext_data(e, obj)
        if cls == "TabData" or (e.is_data and cls is not None):
            self.uses_parents = True
            return f"data(parents, :{e.ident})"
        lit = self._literal_value(e)
        if lit is None:
            raise Unsupported("a constant that isn't a number or an array of numbers")
        return _jl_array(lit)

    def lookup_value(self, e):
        ret = pm._returned(e.fn)
        name, obj = self._object_of(ret)
        cls = obj.func.id
        if cls == "ExtLookup":
            def text(c):
                file, tab, xs, cell = (pm._literal(x) for x in c.args[:4])
                return f"lookup({self.sheet(file, tab)}, {jl_string(str(xs))}, {jl_string(str(cell))})"
            if not self.adds.get(name):
                return text(obj)
            # one lookup per element of the leading dimensions (each over the others, read
            # whole): a vector (of vectors) of them, as PySD's Julia translator writes it
            full = [tuple(self.ranges[d]) for d in e.dims]
            calls = [obj] + self.adds[name]
            coords = [self.coords(c.args[4], None) if len(c.args) > 4 else [] for c in calls]
            if any(len(cs) != len(e.dims) for cs in coords):
                raise Unsupported("a lookup read from several places of a sheet, not one per element")
            k = 0
            while k < len(e.dims) and all(len(cs[k][1]) == 1 for cs in coords):
                k += 1
            if k == 0 or any(tuple(cs[q][1]) != full[q] for cs in coords for q in range(k, len(e.dims))):
                raise Unsupported("a lookup read from several places of a sheet, not one per element")
            grid = {tuple(cs[q][1][0] for q in range(k)): text(c) for c, cs in zip(calls, coords)}
            v = _nested(full[:k], grid, numbers=False)
            if v is None:
                raise Unsupported("a lookup read from a sheet that doesn't define every element")
            return _jl_array(v)
        # HardcodedLookups(x, y, coords, interp, final_coords, name) and .add(x, y, coords)
        calls = [obj] + self.adds.get(name, [])
        interp = pm._literal(obj.args[3]) if len(obj.args) > 3 else "interpolate"
        if interp not in ("interpolate", None):
            raise Unsupported(f"a lookup with {interp!r} interpolation")
        if not e.dims:
            if len(calls) > 1:
                raise Unsupported("a lookup in parts")
            return _piecewise(obj.args[0], obj.args[1])
        full = [tuple(self.ranges[d]) for d in e.dims]
        grid = {}
        for c in calls:
            coords = self.coords(c.args[2], None)
            names = [n for n, _ in coords]
            if [_base(n) for n in names] != [_base(d) for d in e.dims]:
                # coords of subranges: by position
                if len(names) != len(e.dims):
                    raise Unsupported("a lookup in parts over other dimensions")
            for combo in itertools.product(*(els for _, els in coords)):
                grid[combo] = _piecewise(c.args[0], c.args[1])
        if len(grid) != math.prod(len(f) for f in full):
            raise Unsupported("a subscripted lookup that doesn't define every element")
        return _jl_array(_nested(full, grid, numbers=False))

    def ext_constant(self, e, obj):
        return self._constant_text(obj)

    def _constant_text(self, call):
        """`constant(sheet, cells)` of an ExtConstant (or its `.add`): a cell is the
        block from it of the part's size (as Python PySD), columns along the last
        dimension (rows with `*`)."""
        a = call.args
        file, tab, cell = (pm._literal(x) for x in a[:3])
        coords = self.coords(a[3], None) if len(a) > 3 else []
        cell = str(cell)
        tr = cell.endswith("*")
        cell = cell.rstrip("*")
        shape = [len(els) for _, els in coords if len(els) > 1]
        if shape and re.fullmatch(r"[A-Za-z]{1,3}[0-9]+", cell):
            if len(shape) > 2:
                raise Unsupported("a constant of more than 2 dimensions read from a cell of a sheet")
            rows, cols = ([1] + shape)[-2:]
            if tr:
                rows, cols = cols, rows
            if rows * cols > 1:
                cell = f"{cell}:{_cell_offset(cell, rows - 1, cols - 1)}"
        return f"constant({self.sheet(file, tab)}, {jl_string(cell)}" + ("; transpose = true)" if tr else ")")

    def ext_data(self, e, obj):
        return self._data_text(obj)

    def _data_text(self, call):
        a = call.args
        file, tab, tcol, cell, interp = (pm._literal(x) for x in a[:5])
        method = {"interpolate": None, None: None, "hold_backward": ":hold_backward",
                  "look_forward": ":look_forward", "raw": ":raw"}.get(interp, "?")
        if method == "?":
            raise Unsupported(f"data with {interp!r} interpolation")
        m = f"; method = {method}" if method else ""
        return f"data({self.sheet(file, tab)}, {jl_string(str(tcol))}, {jl_string(str(cell))}{m})"

    def ext_parts(self, e, name, obj):
        """An ExtConstant or ExtData read from several places (`.add`): one
        equation per part; data through a parameter of its own per part."""
        cls = obj.func.id
        full = [tuple(self.ranges[d]) for d in e.dims]
        covered = set()
        for call in [obj] + self.adds.get(name, []):
            pos = 3 if cls == "ExtConstant" else 5
            coords = self.coords(call.args[pos], None) if len(call.args) > pos else []
            if [_base(n) for n, _ in coords] != [_base(d) for d in e.dims]:
                if len(coords) != len(e.dims):
                    raise Unsupported("a part read from a sheet over other dimensions")
            sel = [None if tuple(els) == tuple(self.ranges[e.dims[p]]) else tuple(els)
                   for p, (_, els) in enumerate(coords)]
            covered.update(itertools.product(*(full[p] if x is None else x for p, x in enumerate(sel))))
            lhs = e.ident + self.lhs_text(e, sel)
            if cls == "ExtConstant":
                e.lines.append(f"{lhs} ~ {self._constant_text(call)}")
                continue
            if any(s is not None and len(s) > 1 for s in sel):
                raise Unsupported("data read from a sheet for a part of a range")
            labels = [s[0] for s in sel if s is not None]
            helper = identifier("_".join([e.ident] + [clean(x) for x in labels]) if labels else e.ident + "_data",
                                self.taken)
            dims = [self.jdim(e.dims[p]) for p, s in enumerate(sel) if s is None]
            d = "[" + ", ".join(dims) + "]" if dims else ""
            self.hide(e, f"{helper}{d} = {self._data_text(call)},\n    [{self.unit_item(e)}, "
                         f"description = \"Data for {e.ident}.\"]")
            e.lines.append(f"{lhs} ~ {helper}(t)")
        # the elements no part reads are NaN, as in Python
        for sel in _rectangles(full, [c for c in itertools.product(*full) if c not in covered]):
            e.lines.append(f"{e.ident}{self.lhs_text(e, sel)} ~ NaN")

    # variables: equations

    def write_variable(self, e):
        name, obj = self._object_of(pm._returned(e.fn))
        if obj is not None and obj.func.id in ("ExtConstant", "ExtData") and (self.adds.get(name) or self._narrower(obj)):
            return self.ext_parts(e, name, obj)
        parts = self.parts(e)
        stock_parts = []
        for part in parts:
            sel, rhs = part[0], part[1]
            masked = len(part) > 2
            ctx = Context(self, e, sel, masked)
            lhs = e.ident + self.lhs_text(e, sel)
            name, obj = self._object_of(rhs) if rhs is not None else (None, None)
            cls = obj.func.id if obj is not None else None
            if cls in ("Integ", "NonNegativeInteg"):
                if len(obj.args) < 2:
                    raise Unsupported("a stock without a rate or an initial value")
                if cls == "NonNegativeInteg":
                    e.nonnegative = True
                rate = ctx.visit(_body(obj.args[0]))
                e.lines.append(f"∂t({lhs}) ~ {ctx.aligned(rate)}")
                ictx = Context(self, e, sel, masked, initial=True)
                init = ictx.visit(_body(obj.args[1]))
                stock_parts.append((self.lhs_text(e, sel), ictx.aligned(init), init, _body(obj.args[1])))
                continue
            if stock_parts:
                raise Unsupported("a stock defined in parts with other equations")
            if (_is_call(rhs, "active_initial") and len(rhs.args) == 3):
                a = ctx.visit(_body(rhs.args[1]))
                b = Context(self, e, sel, masked, initial=True).visit(_body(rhs.args[2]))
                e.lines.append(f"{lhs} ~ {ctx.aligned(a)}")
                e.lines.append(f"{e.ident}(t₀) ~ {b.text}")
                continue
            e.lines.append(f"{lhs} ~ {ctx.aligned(ctx.visit(rhs))}")
        if len(stock_parts) == 1 and not stock_parts[0][0]:
            e.lines.append(f"{e.ident}(t₀) ~ {stock_parts[0][1]}")
        elif stock_parts:
            inits = {p[1] for p in stock_parts}
            if len(inits) == 1 and not any(p[2].dims for p in stock_parts):
                e.lines.append(f"{e.ident}(t₀) ~ {next(iter(inits))}")
            else:
                # the initial value in parts: a variable of its own
                init = identifier(e.ident + "_initial", self.taken)
                d = "[" + ", ".join(self.jdim(x) for x in e.dims) + "]" if e.dims else ""
                timed = "(t)" if any(self.changes(p[3]) for p in stock_parts) else ""
                self.hide(e, f"{init}{timed}{d}, [{self.unit_item(e)}, description = "
                             f"\"The initial value of {e.ident}, by parts.\"]")
                e.lines += [f"{init}{p[0]} ~ {p[1]}" for p in stock_parts]
                e.lines.append(f"{e.ident}(t₀) ~ {init}")

    def lhs_text(self, e, sel):
        sels = [self.selector(e.dims[p], s) for p, s in enumerate(sel) if s is not None]
        return "[" + ", ".join(sels) + "]" if sels else ""

    # files

    def write(self):
        for e in self.order:
            self.write_element(e)
        # the time settings that change during the run: variables of their own, declared with
        # their unit (the first set's)
        fns = {fn.name: (fn, meta) for fn, meta, _ in self.m["functions"] if fn.name in CONTROLS}
        for key in CONTROLS:
            if key not in self.changing:
                continue
            fn, meta = fns.get(key) or (ast.parse(f"def {key}(): pass").body[0], {"name": key.upper()})
            e = Element(fn, meta, None, key)
            try:
                text = Context(self, e).visit(self.changing[key]).text
            except Unsupported:
                text = placeholder(pm._readable(self.changing[key], set(self.elements) | {"time"} | set(CONTROLS)))
                self.notes.append(f"the time setting {key} isn't converted")
            e.declaration = f"{key}(t), {self.meta_text(e)}"
            e.lines = [f"{key} ~ {text}"]
            self.control_lines.append(e)
        os.makedirs(self.out, exist_ok=True)
        files = []
        by_view = {}
        for e in self.order:
            by_view.setdefault(self.view_of(e), []).append(e)
        if not by_view:
            by_view[""] = []
        taken = set()
        views = list(by_view)
        for k, view in enumerate(views):
            els = by_view[view]
            path = view.split("/") if view else ["equations"]
            name = identifier("_".join(path), taken)
            folders = [identifier(p, set()) for p in path[:-1]]
            fname = "/".join(folders + [identifier(path[-1], set()) + ".jl"])
            files.append((name + "_view", fname))
            full = os.path.join(self.out, fname)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            extra = self.control_lines if k == 0 else []
            with open(full, "w", encoding="utf-8", newline="\n") as f:
                f.write(self.view_text(name + "_view", view, els, extra))
        with open(os.path.join(self.out, "dims.jl"), "w", encoding="utf-8", newline="\n") as f:
            f.write(self.dims_text())
        with open(os.path.join(self.out, "inputs.jl"), "w", encoding="utf-8", newline="\n") as f:
            f.write(self.inputs_text())
        tunit_text = self.time_unit_text()
        _, unknown = units_of(tunit_text)
        self.unknown_units.update(unknown)
        if self.unknown_units:
            with open(os.path.join(self.out, "units.jl"), "w", encoding="utf-8", newline="\n") as f:
                f.write(self.units_text())
        with open(os.path.join(self.out, "names.tsv"), "w", encoding="utf-8", newline="\n") as f:
            f.write("# the original names of the model's variables, for results and comparisons\n")
            f.write("original\tjulia\n")
            for e in self.order:
                f.write(f"{e.name}\t{e.ident}\n")
        main = os.path.join(self.out, identifier(self.stem, set()) + ".jl")
        with open(main, "w", encoding="utf-8", newline="\n") as f:
            f.write(self.main_text(files))
        if _translate_units is None:
            self.notes.append("units left out: PySD's Julia translator (PySD 3.15 or later) isn't installed")
        placeholders = [{"id": e.ident, "python": e.placeholder[0], "reason": e.placeholder[1]}
                        for e in self.order if e.placeholder is not None]
        return {"main": main, "variables": len(self.order),
                "converted": len(self.order) - len(placeholders),
                "placeholders": placeholders, "notes": self.notes}

    def view_text(self, value, view, els, extra):
        params = [e for e in els if e.kind == "parameter"]
        variables = [e for e in els if e.kind != "parameter"] + list(extra)
        hidden = self.hidden.get(view, [])
        hidden_params = [d for d in hidden if " = " in d.split(",")[0]]
        hidden_vars = [d for d in hidden if d not in hidden_params]
        if view:
            path = view.split("/")
            meta = f"title = {jl_string(_pretty(path[-1]))}"
            if len(path) > 1:
                meta += f" group = {jl_string('/'.join(_pretty(p) for p in path[:-1]))}"
            head = f"{value} = @equations {meta} begin"
            comment = f"# Module {'/'.join(path)!r}: {_count(len(els))}."
        else:
            head = f"{value} = @equations begin"
            comment = f"# The equations: {_count(len(els))}."
        out = [f"# {os.path.basename(self.model)}, converted from Python PySD's code by PySDStudio.",
               comment, "", head]
        if params or hidden_params:
            out.append("    @parameters begin")
            out += ["        " + e.declaration.replace("\n", "\n        ") for e in params]
            out += ["        " + d.replace("\n", "\n        ") for d in hidden_params]
            out.append("    end")
        if variables or hidden_vars:
            out.append("    @variables begin")
            out += ["        " + e.declaration for e in variables]
            out += ["        " + d for d in hidden_vars]
            out.append("    end")
        out.append("")
        for e in variables:
            out += ["    " + line.replace("\n", "\n    ") for line in e.lines]
        out.append("end")
        return "\n".join(out) + "\n"

    def dims_text(self):
        out = ["# Dimensions (the subscript ranges) and subsets: plain Julia values.",
               "using DimensionalData: Dim", ""]
        for r, d in self.dimname.items():
            labels = ", ".join(label(x) for x in self.ranges[r])
            out.append(f"const {self.elements_name[r]} = [{labels}]")
            out.append(f"const {d} = Dim{{:{d}}}({self.elements_name[r]})")
        return "\n".join(out) + "\n"

    def inputs_text(self):
        out = ["# Input sheets, given to Model by name; a different scenario is a different",
               "# sheet given to the run: run_model(model; inputs = (; name = excel(…)))."]
        entries = []
        for (file, tab), ident in self.sheets.items():
            rel = os.path.relpath(os.path.join(self.root, file), self.out).replace(os.sep, "/")
            entries.append(f"{ident} = excel(joinpath(@__DIR__, {jl_string(rel)}), {jl_string(str(tab))})")
        if self.uses_parents:
            out += ["# The data variables without an equation come from outside the model, by name:",
                    "# runs of other models or files of series, run_model(model; inputs = (; parents =",
                    "# (run_model(world),))) or (; parents = (series_file(\"world.tab\"),)))."]
            entries.append("parents = ()")
        out.append("inputs = (; " + ",\n            ".join(entries) + ")" if entries else "inputs = (;)")
        return "\n".join(out) + "\n"

    def units_text(self):
        out = ["# Units of the model that Unitful.jl and PySD.jl don't have: each its own dimension.",
               "import Unitful", "module ModelUnits", "using Unitful", "using Unitful: @dimension, @refunit", ""]
        for i, u in enumerate(sorted(self.unknown_units)):
            dim = f"𝐔{i}"
            out.append(f'@dimension {dim} "{u}" Dim{u}')
            out.append(f'@refunit {u} "{u}" Unit{u} {dim} false')
        out += ["", "const localfactors = copy(Unitful.basefactors)",
                "function __init__()", "    merge!(Unitful.basefactors, localfactors)",
                "    Unitful.register(ModelUnits)", "end", "end",
                "Unitful.register(ModelUnits)"]
        return "\n".join(out) + "\n"

    def time_unit_text(self):
        for fn, meta, _ in self.m["functions"]:
            if fn.name == "time_step" and meta.get("units"):
                return meta["units"]
        for fn, meta, _ in self.m["functions"]:
            if fn.name == "final_time" and meta.get("units"):
                return meta["units"]
        return ""

    def main_text(self, files):
        t0 = self._setting("initial_time", 0)
        tf = self._setting("final_time", None)
        dt = self._setting("time_step", 1)
        save = self._setting("saveper", None) if ("saveper" in self.control or "saveper" in self.changing) else dt
        tunit, _ = units_of(self.time_unit_text())
        tunit = tunit or "s"
        out = [f"# {os.path.basename(self.model)}, converted from Python PySD's code by PySDStudio.",
               "using PySD, DimensionalData" + (", Dates" if self.uses_dates else "")]
        if self.unknown_units:
            out.append('include("units.jl")')
        out += ['include("dims.jl")', 'include("inputs.jl")']
        out += [f'include("{f}")' for _, f in files]
        sets = ", ".join(v for v, _ in files)
        out += ["", f"{identifier(self.stem, set())} = Model({sets};",
                (f"    inputs, time = {t0}:{dt}:{tf}, saveat = {save}," if not self.changing else
                 f"    inputs, time = ({t0}, {tf}), dt = {dt}, saveat = {save},"),
                f'    time_unit = u"{tunit}", numerics = :python)']
        return "\n".join(out) + "\n"


# ---------------------------------------------------------------------------
# expressions

REDUCTIONS = {"sum": "sum_over", "prod": "prod_over", "vmax": "maximum_over", "vmin": "minimum_over"}
NP_FUNCTIONS = {"abs": "abs", "exp": "exp", "log": "log", "sqrt": "sqrt", "sin": "sin", "cos": "cos",
                "tan": "tan", "arcsin": "asin", "arccos": "acos", "arctan": "atan", "sinh": "sinh",
                "cosh": "cosh", "tanh": "tanh", "minimum": "min", "maximum": "max", "floor": "floor",
                "ceil": "ceil"}
FUNCTIONS = {"integer": "trunc", "modulo": "rem", "zidz": "zidz", "xidz": "xidz", "abs": "abs",
             "min": "min", "max": "max"}
# GET TIME VALUE(2, 0, measure): the computer's clock (Julia's Dates)
CLOCK = {1: ("year(now())", P_ATOM), 2: ("quarterofyear(now())", P_ATOM), 3: ("month(now())", P_ATOM),
         4: ("day(now())", P_ATOM), 5: ("dayofweek(now()) % 7", P_MUL),
         6: ("Dates.value(today() - Date(0))", P_ATOM), 7: ("hour(now())", P_ATOM),
         8: ("minute(now())", P_ATOM), 9: ("second(now()) + millisecond(now()) / 1000", P_ADD),
         10: ("mod(Dates.value(now() - DateTime(0)) ÷ 1000, 500_000)", P_ATOM)}
COMPARE = {ast.Eq: "==", ast.NotEq: "!=", ast.Lt: "<", ast.LtE: "≤", ast.Gt: ">", ast.GtE: "≥"}
ARITH = {ast.Add: ("+", P_ADD), ast.Sub: ("-", P_ADD), ast.Mult: ("*", P_MUL), ast.Div: ("/", P_MUL)}


class Context:
    """Converting one equation (or part) of a component: `sel` the part's
    selection per position (None: whole), `masked` when the part comes from an
    :EXCEPT: mask (references then take the part's elements)."""

    def __init__(self, conv, e, sel=None, masked=False, initial=False):
        self.c = conv
        self.e = e
        self.sel = sel if sel is not None else [None] * len(e.dims)
        self.masked = masked
        self.initial = initial
        # the dims the part keeps: (range, elements), in order
        self.part_dims = []
        # a part over the elements of another range (a subrange): that range is the declared
        # dimension here, with those elements (Python renames to it; the DSL selects)
        self.alias = {}
        for p, s in enumerate(self.sel):
            r = e.dims[p]
            if s is None:
                self.part_dims.append((r, tuple(conv.ranges[r])))
            elif len(s) > 1:
                self.part_dims.append((r, tuple(s)))
                for other, els in conv.ranges.items():
                    if other != r and tuple(els) == tuple(s):
                        self.alias[other] = r

    # the value of a part, lined up with it: by position, as Python's `.values`
    def aligned(self, code):
        if not code.dims:
            return code.text
        want = self.part_dims
        if [d for d, _ in code.dims] == [d for d, _ in want] or len(code.dims) != len(want):
            return code.text
        names = {_base(d) for d, _ in want}
        if all(_base(d) in names for d, _ in code.dims):
            return code.text                     # the same dimensions in another order
        return self.c.rename(code, [(a, b) for a, b in zip(code.dims, want)])

    # --- nodes ----------------------------------------------------------------

    def visit(self, node):
        if isinstance(node, ast.Constant):
            v = node.value
            if isinstance(v, bool):
                return Code("true" if v else "false", boolean=True)
            if isinstance(v, (int, float)):
                t = number(v)
                return Code(t, (), P_UNARY if t.startswith("-") else P_ATOM)
            raise Unsupported(f"the constant {v!r}")
        if isinstance(node, ast.Attribute):
            if _np(node, "pi"):
                return Code("π")
            if _np(node, "nan") or _np(node, "NaN"):
                return Code("NaN")
            if _np(node, "inf") or _np(node, "Inf"):
                return Code("Inf")
            if node.attr == "values":
                return self.visit(node.value)
            raise Unsupported(f"`{ast.unparse(node)}`")
        if isinstance(node, ast.UnaryOp):
            a = self.visit(node.operand)
            if isinstance(node.op, ast.USub):
                return Code(_dot(a) + "-" + a.wrap(P_UNARY), a.dims, P_UNARY)
            if isinstance(node.op, ast.UAdd):
                return a
            if isinstance(node.op, ast.Not):
                a = self.truth(a)
                return Code(_dot(a) + "!" + a.wrap(P_UNARY), a.dims, P_UNARY, True)
            raise Unsupported(f"`{ast.unparse(node)}`")
        if isinstance(node, ast.BinOp):
            return self.binop(node)
        if isinstance(node, ast.Compare):
            if len(node.ops) != 1 or type(node.ops[0]) not in COMPARE:
                raise Unsupported(f"`{ast.unparse(node)}`")
            a, b = self.visit(node.left), self.visit(node.comparators[0])
            self.check(a, b)
            op = COMPARE[type(node.ops[0])]
            return Code(f"{a.wrap(P_CMP + 1)} {_dot(a, b)}{op} {b.wrap(P_CMP + 1)}",
                        _union(a.dims, b.dims), P_CMP, True)
        if isinstance(node, ast.BoolOp):
            vals = [self.truth(self.visit(v)) for v in node.values]
            op, prec = ("&", P_AND) if isinstance(node.op, ast.And) else ("|", P_OR)
            out = vals[0]
            for b in vals[1:]:
                out = Code(f"{out.wrap(prec)} {_dot(out, b)}{op} {b.wrap(prec + 1)}",
                           _union(out.dims, b.dims), prec, True)
            return out
        if isinstance(node, ast.IfExp):
            return self.ifelse(node.test, node.body, node.orelse)
        if isinstance(node, ast.Subscript):
            return self.subscript(node)
        if isinstance(node, ast.Call):
            return self.call(node)
        if isinstance(node, ast.Lambda):
            return self.visit(node.body)
        raise Unsupported(f"`{ast.unparse(node)}`")

    def check(self, *codes):
        """Python sums over a range written with `!` while the same range stays
        elsewhere in the expression: two dimensions the DSL can't tell apart."""
        names = set()
        bangs = set()
        for c in codes:
            for d, _ in c.dims:
                (bangs if d.endswith("!") else names).add(_base(d))
        if names & bangs:
            raise Unsupported("a sum over a range that the expression also keeps")

    def truth(self, c):
        """A condition: Python takes a number as true when it isn't 0."""
        if c.boolean:
            return c
        return Code(f"{c.wrap(P_CMP + 1)} {_dot(c)}!= 0", c.dims, P_CMP, True)

    def binop(self, node):
        a, b = self.visit(node.left), self.visit(node.right)
        self.check(a, b)
        dims = _union(a.dims, b.dims)
        d = _dot(a, b)
        if isinstance(node.op, ast.Pow):
            return Code(f"{a.wrap(P_POW + 1)} {d}^ {b.wrap(P_POW)}", dims, P_POW)
        if isinstance(node.op, ast.Mod):
            return Code(f"mod{d}({a.text}, {b.text})", dims)
        if type(node.op) not in ARITH:
            raise Unsupported(f"`{ast.unparse(node)}`")
        op, prec = ARITH[type(node.op)]
        return Code(f"{a.wrap(prec)} {d}{op} {b.wrap(prec + 1)}", dims, prec)

    def ifelse(self, cond, a, b):
        c = self.truth(self.visit(_body(cond)))
        x, y = self.visit(_body(a)), self.visit(_body(b))
        self.check(c, x, y)
        return Code(f"ifelse{_dot(c, x, y)}({c.text}, {x.text}, {y.text})", _union(c.dims, x.dims, y.dims))

    # --- references -------------------------------------------------------------

    def reference(self, name):
        """A component by its Python name: the whole of it (a data series: its value now)."""
        e = self.c.elements[name]
        base = e.ident + ("(t)" if e.is_data else "")
        dims = [(d, tuple(self.c.ranges[d])) for d in e.dims]
        code = Code(base, dims)
        if self.masked:
            # an :EXCEPT: part: the part's elements of the arrays it uses
            sels, dims = [], []
            chosen = {self.e.dims[p]: s for p, s in enumerate(self.sel) if s is not None}
            for d, els in code.dims:
                s = chosen.get(d)
                if s is None:
                    dims.append((d, els))
                    continue
                sels.append(self.c.selector(d, s))
                if len(s) > 1:
                    dims.append((d, tuple(s)))
            code.dims = dims
            if sels:
                code.text += "[" + ", ".join(sels) + "]"
        return code

    def subscript(self, node):
        v = node.value
        if _is_time_data(node):
            return Code("t")
        if isinstance(v, ast.Attribute) and v.attr == "loc":
            return self.loc(self.visit(v.value), node.slice)
        raise Unsupported(f"`{ast.unparse(node)}`")

    def loc(self, code, index):
        """`x.loc[…]`: elements (the dimension goes), lists and ranges (it stays,
        with those elements), `:` (all)."""
        idx = index.elts if isinstance(index, ast.Tuple) else [index]
        if len(idx) > len(code.dims):
            raise Unsupported("a selection of more dimensions than the value has")
        sels, dims = [], []
        for k, (d, els) in enumerate(code.dims):
            x = idx[k] if k < len(idx) else None
            if x is None or (isinstance(x, ast.Slice) and x.lower is None and x.upper is None):
                dims.append((d, els))
                continue
            chosen = self.c.elements_of(x)
            if not set(chosen) <= set(els):
                raise Unsupported(f"a selection of elements {d!r} hasn't")
            if len(chosen) == 1:
                sels.append(f"{self.c.jdim(d)} = At({label(chosen[0])})")
                continue
            if tuple(chosen) != tuple(els):
                sels.append(f"{self.c.jdim(d)} = At({self.c.labels(chosen)})")
            dims.append((d, tuple(chosen)))
        if not sels:
            return Code(code.text, dims, code.prec)
        return Code(code.wrap(P_ATOM) + "[" + ", ".join(sels) + "]", dims)

    # --- calls ------------------------------------------------------------------

    def call(self, node):
        f = node.func
        if isinstance(f, ast.Name):
            name = f.id
            if name in self.c.elements:
                if not node.args:
                    return self.reference(name)
                return self.lookup_call(name, node.args[0])
            if name in self.c.objects:
                return self.stateful(name, self.c.objects[name])
            if name == "time" and not node.args:
                return Code("t")
            if name in CONTROLS and not node.args:
                return self.control(name)
            return self.function(name, node)
        if isinstance(f, ast.Attribute):
            if _is_time_data(f.value) and not node.args and f.attr in CONTROLS:
                return self.control(f.attr)
            if _is_time_data(f) and not node.args:
                return Code("t")
            if isinstance(f.value, ast.Name) and f.value.id in ("np", "numpy"):
                return self.numpy(f.attr, node)
            if isinstance(f.value, ast.Name) and f.value.id == "xr" and f.attr == "DataArray":
                return self.dataarray(node)
            return self.method(f.attr, self.visit(f.value), node)
        if _is_time_data(f):
            return Code("t")
        raise Unsupported(f"`{ast.unparse(node)}`")

    def control(self, name):
        if name in self.c.changing:
            return Code(name)
        if name == "time_step":
            return Code("Δt")
        if name == "initial_time":
            return Code("t₀")
        v = self.c.control.get(name)
        if v is None:
            raise Unsupported(f"the time setting {name}")
        return Code(number(v))

    def lookup_call(self, name, arg):
        e = self.c.elements[name]
        if not e.is_lookup:
            raise Unsupported(f"{name} called with an argument")
        x = self.visit(arg)
        dims = [(d, tuple(self.c.ranges[d])) for d in e.dims]
        if dims:
            return Code(f"{e.ident}({x.text})", _union(dims, x.dims))
        return Code(f"{e.ident}{_dot(x)}({x.text})", x.dims)

    def args(self, node, n=None):
        if node.keywords and n is None:
            raise Unsupported(f"`{ast.unparse(node)}`")
        return [self.visit(_body(a)) for a in node.args]

    def kwarg(self, node, key):
        for k in node.keywords:
            if k.arg == key:
                return k.value
        return None

    def function(self, name, node):
        a = node.args
        if name == "float" and len(a) == 1:
            return self.visit(a[0])
        if name == "if_then_else" and len(a) == 3:
            return self.ifelse(a[0], a[1], a[2])
        if name in FUNCTIONS:
            cs = self.args(node)
            self.check(*cs)
            dims = _union(*(c.dims for c in cs))
            return Code(f"{FUNCTIONS[name]}{_dot(*cs)}({', '.join(c.text for c in cs)})", dims)
        if name == "quantum" and len(a) == 2:
            x, q = self.args(node)
            dims = _union(x.dims, q.dims)
            d = _dot(x, q)
            steps = f"{q.wrap(P_MUL)} {d}* trunc{d}({x.wrap(P_MUL)} {d}/ {q.wrap(P_MUL + 1)})"
            lit = pm._literal(a[1])
            if isinstance(lit, (int, float)) and not dims:
                return x if lit < 1e-6 else Code(steps, (), P_MUL)
            return Code(f"ifelse{d}({q.wrap(P_CMP + 1)} {d}< 1e-6, {x.text}, {steps})", dims)
        if name == "step" and len(a) == 3 and _is_time_data(a[0]):
            h, t0 = self.visit(a[1]), self.visit(a[2])
            dims = _union(h.dims, t0.dims)
            ge = ".≥" if t0.dims else "≥"
            return Code(f"{h.wrap(P_MUL)} {'.*' if dims else '*'} (t {ge} {t0.text})", dims, P_MUL)
        if name == "ramp" and len(a) in (3, 4) and _is_time_data(a[0]):
            s, t0 = self.visit(a[1]), self.visit(a[2])
            t1 = self.visit(a[3]) if len(a) > 3 and not (isinstance(a[3], ast.Constant) and a[3].value is None) else None
            times = _union(t0.dims, t1.dims if t1 else [])
            sub = ".-" if times else "-"
            hi = f"{t1.wrap(P_ADD + 1)} {sub} {t0.wrap(P_ADD + 1)}" if t1 else "Inf"
            dims = _union(s.dims, times)
            clamp = f"clamp{'.' if times else ''}(t {sub} {t0.wrap(P_ADD + 1)}, 0, {hi})"
            return Code(f"{s.wrap(P_MUL)} {'.*' if dims else '*'} {clamp}", dims, P_MUL)
        if name == "pulse" and len(a) == 2 and _is_time_data(a[0]):
            start = self.visit(a[1])
            width, repeat, end = (self.kwarg(node, k) for k in ("width", "repeat_time", "end"))
            if self.kwarg(node, "magnitude") is not None or width is None:
                raise Unsupported("a PULSE with a magnitude")
            w = self.visit(width)
            if repeat is None:
                dims = _union(start.dims, w.dims)
                d = "." if dims else ""
                return Code(f"({start.text} {d}≤ t {d}< {start.wrap(P_ADD)} {d}+ {w.wrap(P_ADD + 1)})", dims)
            rep = self.visit(repeat)
            stop = self.visit(end) if end is not None else Code("Inf")
            dims = _union(start.dims, rep.dims, w.dims, stop.dims)
            d = "." if dims else ""
            return Code(f"({start.text} {d}≤ t {d}< {stop.wrap(P_CMP + 1)}) {d}& "
                        f"(mod{d}(t {d}- {start.wrap(P_ADD + 1)} {d}+ 1e-6, {rep.text}) {d}< "
                        f"{w.wrap(P_CMP + 1)})", dims, P_AND, True)
        if name in REDUCTIONS and len(a) == 1:
            x = self.visit(a[0])
            over = self.kwarg(node, "dim")
            if over is None:
                # of all the elements (XMILE's MIN and MAX of one argument)
                if not x.dims:
                    return x
                names = [d for d, _ in x.dims]
            else:
                names = pm._literal(over)
                if not isinstance(names, list):
                    raise Unsupported("a sum over dimensions not given as a list")
            dims = list(x.dims)
            summed = []
            for n in names:
                k = next((i for i, (d, _) in enumerate(dims) if d == n or _base(d) == _base(n)), None)
                if k is None:
                    raise Unsupported(f"a sum over {n!r}, which the value hasn't")
                summed.append(self.c.jdim(n))
                del dims[k]
            o = summed[0] if len(summed) == 1 else "(" + ", ".join(summed) + ")"
            return Code(f"{REDUCTIONS[name]}({x.text}, {o})", dims)
        if name == "len" and len(a) == 1:
            # ELMCOUNT: of a range (`len(_subscript_dict[…])`), or of an array (its first dimension)
            da = self.c._dataarray(a[0])
            if da is not None:
                a = [ast.Subscript(value=ast.Name(id="_subscript_dict"), slice=ast.Constant(value=_base(da[1][0][0])))] \
                    if da[1] and tuple(da[1][0][1]) == tuple(self.c.ranges.get(_base(da[1][0][0]), ())) else \
                    [ast.List(elts=[ast.Constant(value=x) for x in (da[1][0][1] if da[1] else ())])]
            if _attr_call(a[0], "array") and _np(a[0].func, "array") and a[0].args:
                a = [a[0].args[0]]
            if not (isinstance(a[0], ast.Subscript) and _is_name(a[0].value, "_subscript_dict")) and \
                    not isinstance(a[0], (ast.List, ast.Constant)):
                x = self.visit(a[0])
                if not x.dims:
                    raise Unsupported("the length of a value without dimensions")
                d, els = x.dims[0]
                if tuple(els) == tuple(self.c.ranges.get(_base(d), ())):
                    return Code(f"length({self.c.jdim(d)})")
                return Code(str(len(els)))
            if isinstance(a[0], ast.Subscript):
                r = pm._literal(a[0].slice)
                if r in self.c.ranges:
                    return Code(f"length({self.c.jdim(r)})")
            els = self.c.elements_of(a[0])
            for r, rels in self.c.ranges.items():
                if tuple(rels) == tuple(els):
                    return Code(f"length({self.c.jdim(r)})")
            return Code(str(len(els)))
        if name == "invert_matrix" and len(a) == 1:
            m = self.visit(a[0])
            if len(m.dims) != 2:
                raise Unsupported("INVERT MATRIX of an array that isn't a matrix")
            r, c = (self.c.jdim(d) for d, _ in m.dims)
            return Code(f"set(inv({m.text}), :{c} => {r}, :{r} => {c})", m.dims)
        if name == "get_time_value" and len(a) == 4 and _is_time_data(a[0]):
            rel, measure = pm._literal(a[1]), pm._literal(a[3])
            if rel in (0, 1) and measure == 0:
                o = self.visit(a[2])
                return Code(f"{'t' if rel == 0 else 't₀'} {'.+' if o.dims else '+'} {o.wrap(P_ADD + 1)}", o.dims, P_ADD)
            if rel == 2 and measure in CLOCK:
                # the computer's clock, with Julia's Dates (as PySD's Julia translator)
                self.c.uses_dates = True
                text, prec = CLOCK[measure]
                return Code(text, (), prec)
            raise Unsupported(f"GET TIME VALUE({rel}, …, {measure})")
        if name == "active_initial" and len(a) == 3:
            x, init = self.visit(_body(a[1])), Context(self.c, self.e, self.sel, self.masked, True).visit(_body(a[2]))
            helper = identifier(self.e.ident + "_active_initial", self.c.taken)
            dims = _union(x.dims, init.dims)
            d = "[" + ", ".join(self.c.jdim(n) for n, _ in dims) + "]" if dims else ""
            self.c.hide(self.e, f"{helper}(t){d}, [{self.c.unit_item(self.e)}, description = "
                                f"\"The ACTIVE INITIAL in {self.e.ident}.\"]")
            self.e.lines.append(f"{helper} ~ {x.text}")
            self.e.lines.append(f"{helper}(t₀) ~ {init.text}")
            return Code(helper, dims)
        if name == "allocate_by_priority" and len(a) == 4:
            req, prio, width, supply = (self.visit(x) for x in a)
            if not req.dims:
                raise Unsupported("ALLOCATE BY PRIORITY of a request without dimensions")
            along = req.dims[-1]
            if any(_base(d) == _base(along[0]) for d, _ in width.dims + supply.dims):
                raise Unsupported("ALLOCATE BY PRIORITY with a width or a supply along the allocation")
            dims = _union(req.dims, prio.dims, width.dims, supply.dims)
            return Code(f"allocate_by_priority({req.text}, {prio.text}, {width.text}, {supply.text}, "
                        f"{self.c.jdim(along[0])})", dims)
        if name == "allocate_available" and len(a) == 3:
            req, pp, avail = (self.visit(x) for x in a)
            if not req.dims or not pp.dims:
                raise Unsupported("ALLOCATE AVAILABLE of a request or profiles without dimensions")
            along, prof = req.dims[-1][0], pp.dims[-1][0]
            dims = _union(req.dims, [d for d in pp.dims if d[0] != prof], avail.dims)
            return Code(f"allocate_available({req.text}, {pp.text}, {avail.text}, {self.c.jdim(along)}, "
                        f"{self.c.jdim(prof)})", dims)
        if name in ("vector_sort_order", "vector_rank", "vector_reorder") and len(a) == 2:
            # along the last dimension of the (first) argument, as Python PySD
            x, y = self.visit(a[0]), self.visit(a[1])
            if not x.dims:
                raise Unsupported(f"{name.upper().replace('_', ' ')} of a value without dimensions")
            along = x.dims[-1][0]
            if name == "vector_reorder" and (not y.dims or _base(y.dims[-1][0]) != _base(along)):
                raise Unsupported("VECTOR REORDER with an order along another dimension")
            return Code(f"{name}({x.text}, {y.text}, {self.c.jdim(along)})", _union(x.dims, y.dims))
        if name == "vector_select" and len(a) == 6:
            return self.vector_select(node)
        raise Unsupported(f"the function {name}")

    def vector_select(self, node):
        """VECTOR SELECT(selection[d!], x[d!], missing, action, error): over the
        ranges with `!`; one also kept (in the other array or the variable) is
        renamed for the call."""
        a = node.args
        sel, x = self.visit(a[0]), self.visit(a[1])
        over = pm._literal(a[2])
        if not isinstance(over, list) or not over:
            raise Unsupported("VECTOR SELECT without the ranges to select over")
        over = [_base(o) for o in over]
        kept = {_base(d) for c in (sel, x) for d, _ in c.dims if not d.endswith("!") and d not in c.virtual}
        kept |= {_base(d) for d in self.e.dims}
        names, out = [], []
        for c in (sel, x):
            renames, dims = [], []
            for d, els in c.dims:
                b = _base(d)
                if d.endswith("!") and b in kept and d not in c.virtual:
                    renames.append(f":{self.c.jdim(b)} => :{self.c.jdim(b)}_selected")
                    continue
                if not d.endswith("!"):
                    dims.append((d, els))
            out.append((f"set({c.text}, {', '.join(renames)})" if renames else c.text, dims))
        for o in over:
            names.append(f":{self.c.jdim(o)}_selected" if o in kept else self.c.jdim(o))
        overs = names[0] if len(names) == 1 else "(" + ", ".join(names) + ")"
        rest = [self.visit(v).text for v in a[3:]]
        dims = _union(out[0][1], out[1][1])
        return Code(f"vector_select({out[0][0]}, {out[1][0]}, {overs}, {', '.join(rest)})", dims)

    def numpy(self, name, node):
        if name in NP_FUNCTIONS:
            cs = self.args(node)
            self.check(*cs)
            dims = _union(*(c.dims for c in cs))
            return Code(f"{NP_FUNCTIONS[name]}{_dot(*cs)}({', '.join(c.text for c in cs)})", dims)
        if name == "power" and len(node.args) == 2:
            a, b = self.args(node)
            return Code(f"{a.wrap(P_POW + 1)} {_dot(a, b)}^ {b.wrap(P_POW)}", _union(a.dims, b.dims), P_POW)
        if name in ("logical_and", "logical_or") and len(node.args) == 2:
            a, b = (self.truth(c) for c in self.args(node))
            op, prec = ("&", P_AND) if name == "logical_and" else ("|", P_OR)
            return Code(f"{a.wrap(prec)} {_dot(a, b)}{op} {b.wrap(prec + 1)}", _union(a.dims, b.dims), prec, True)
        if name == "logical_not" and len(node.args) == 1:
            a = self.truth(self.visit(node.args[0]))
            return Code(_dot(a) + "!" + a.wrap(P_UNARY), a.dims, P_UNARY, True)
        if name == "interp" and len(node.args) == 3:
            # an inline lookup (WITH LOOKUP): a parameter of its own, called
            x = self.visit(node.args[0])
            helper = identifier(self.e.ident + "_lookup", self.c.taken)
            self.c.hide(self.e, f"{helper} = {_piecewise(node.args[1], node.args[2])},\n    "
                                f"[{self.c.unit_item(self.e)}, description = \"The lookup of {self.e.ident}.\"]")
            return Code(f"{helper}{_dot(x)}({x.text})", x.dims)
        raise Unsupported(f"numpy's {name}")

    def dataarray(self, node):
        val, dims = self.c._dataarray(node)
        lit = self.c._array_literal(val)
        if isinstance(lit, list):
            # numbers over dimensions: those of one element go (as the parts' selections)
            lit = _reshape(lit, [len(els) for _, els in dims])
            keep = [len(els) > 1 for _, els in dims]
            lit = _squeeze(lit, keep)
            dims = [d for d, k in zip(dims, keep) if k]
            if len(dims) > 2:
                raise Unsupported("an array of numbers of more than 2 dimensions inside an expression")
            if [(_base(d), tuple(e)) for d, e in dims] == [(_base(d), tuple(e)) for d, e in self.part_dims]:
                return Code(_jl_array(lit), dims)
            ds = [self.c.jdim(d) if tuple(e) == tuple(self.c.ranges.get(_base(d), ())) else
                  f"Dim{{:{self.c.jdim(d)}}}({self.c.labels(e)})" for d, e in dims]
            if not ds:
                return Code(_jl_array(lit))
            return Code(f"DimArray({_jl_array(lit)}, {ds[0] if len(ds) == 1 else '(' + ', '.join(ds) + ')'})", dims)
        if isinstance(val, ast.Call) and (_np(val.func, "arange") or _np(val.func, "array")):
            return self.positions(dims, val)
        values = _attr_value(val)
        x = self.visit(val.value if values else val)
        if not x.dims:
            return x                             # a number over dimensions: broadcast
        if not values:
            return x
        # `xr.DataArray(x.values, coords, dims)`: x relabelled, by position (to the declared
        # dimension, for a subrange this part is over)
        dims = [(self.alias[_base(d)], els) if _base(d) in self.alias else (d, els) for d, els in dims]
        if len(x.dims) < len(dims):
            dims = [d for d in dims if len(d[1]) > 1]
        if len(x.dims) != len(dims):
            raise Unsupported("an array relabelled to another number of dimensions")
        return Code(self.c.rename(x, list(zip(x.dims, dims))), dims)

    def positions(self, dims, val):
        """A range used as a value: the positions of its elements, as Python PySD
        counts them (in the largest range that has them: 1, 2, … for a range of its own)."""
        if len(dims) != 1:
            raise Unsupported("positions over several dimensions")
        r, els = dims[0]
        r = _base(r)
        if tuple(self.c.ranges.get(r, ())) != tuple(els):
            raise Unsupported("the positions of a part of a range")
        n = len(els)
        if _np(val.func, "arange"):
            ends = [self.c.int_value(x) for x in val.args]
            if len(ends) != 2 or None in ends:
                raise Unsupported("positions not given as a range of numbers")
            pos = list(range(ends[0], ends[1]))   # np.arange(2, len(_subscript_dict[r]) + 2)
        else:
            pos = pm._literal(val.args[0]) if val.args else None
            if not (isinstance(pos, list) and all(isinstance(x, int) for x in pos)):
                raise Unsupported("positions not given as numbers")
        if len(pos) != n:
            raise Unsupported("positions of another length than the range")
        key = (r, tuple(pos))
        if key not in self.c.positions:
            name = identifier(r + " position", self.c.taken)
            self.c.positions[key] = name
            value = f"1:length({self.c.jdim(r)})" if pos == list(range(1, n + 1)) else \
                "[" + ", ".join(map(str, pos)) + "]"
            self.c.hide(self.e, f"{name}[{self.c.jdim(r)}] = {value},\n    [unit = NoUnits, "
                                f"description = \"The position of each element of {self.c.jdim(r)}.\"]")
        return Code(self.c.positions[key], [(r, tuple(els))])

    def method(self, name, x, node):
        if name == "rename" and len(node.args) == 1:
            mapping = pm._literal(node.args[0])
            if not isinstance(mapping, dict):
                raise Unsupported("a rename not given as a dict")
            renames, dims = [], []
            for d, els in x.dims:
                new = mapping.get(d)
                if new is None:
                    dims.append((d, els))
                    continue
                if _base(new) == _base(d):
                    dims.append((new, els))       # the `!` of a sum
                    continue
                if self.alias.get(_base(new)) == _base(d) and tuple(els) == tuple(self.c.ranges[_base(new)]):
                    dims.append((d, els))         # to the subrange this part is over: it stays
                    continue
                renames.append(((d, els), (_base(new), els)))
                dims.append((new, els))
            virtual = {mapping.get(v, v) for v in x.virtual}
            if not renames:
                return Code(x.text, dims, x.prec, x.boolean, virtual)
            return Code(self.c.rename(x, [r for r in renames if r[0][0] not in x.virtual]), dims, virtual=virtual)
        if name == "transpose":
            order = [pm._literal(a) for a in node.args]
            by = {d: (d, els) for d, els in x.dims}
            if sorted(order) != sorted(by):
                raise Unsupported("a transpose to other dimensions")
            return Code(x.text, [by[d] for d in order], x.prec, x.boolean, x.virtual)
        if name == "expand_dims" and node.args:
            new = self.c.coords(node.args[0], None)
            pos = pm._literal(node.args[1]) if len(node.args) > 1 else 0
            dims = list(x.dims)
            for k, d in enumerate(new):
                dims.insert(pos + k if isinstance(pos, int) else len(dims), d)
            return Code(x.text, dims, x.prec, x.boolean, x.virtual | {d for d, _ in new})
        if name == "reset_coords":
            return x
        if name in ("copy", "squeeze") and not node.args:
            return x
        raise Unsupported(f"xarray's .{name}")

    # --- stateful objects -------------------------------------------------------

    def stateful(self, name, obj):
        cls = obj.func.id
        a = obj.args
        if cls in ("Smooth", "Delay", "DelayN") and len(a) >= 4:
            kind = "smooth" if cls == "Smooth" else "delay"
            x, tau = self.visit(_body(a[0])), self.visit(_body(a[1]))
            kws = []
            order = pm._literal(_body(a[3]))
            if isinstance(order, (int, float)) and not isinstance(order, bool):
                if order != 1:
                    kws.append(f"order = {number(order)}")
            else:
                kws.append(f"order = {self.visit(_body(a[3])).text}")
            if not _same(a[2], a[0]):
                init = Context(self.c, self.e, self.sel, self.masked, True).visit(_body(a[2]))
                kws.append(f"init = {init.text}")
            if cls == "DelayN" and self.c.changes(a[1]):
                kws.append("lagged_times = true")
            text = f"{kind}({x.text}, {tau.text}" + (f"; {', '.join(kws)})" if kws else ")")
            return Code(text, _union(x.dims, tau.dims))
        if cls == "DelayFixed" and len(a) >= 3:
            tau = self.visit(_body(a[1]))
            init = Context(self.c, self.e, self.sel, self.masked, True).visit(_body(a[2]))
            inp = _body(a[0])
            ref = _plain_reference(inp)
            if ref is not None and ref in self.c.elements:
                e = self.c.elements[ref]
                x = self.visit(inp)
                init_text = e.ident if _same(a[2], a[0]) else init.text
                whole = f"{e.ident}(t - {tau.wrap(P_ADD + 1)}; init = {init_text})"
                return Code(x.text.replace(e.ident + ("(t)" if e.is_data else ""), whole, 1), x.dims)
            x = self.visit(inp)
            helper = identifier(self.e.ident + "_delayed_expression", self.c.taken)
            d = "[" + ", ".join(self.c.jdim(n) for n, _ in x.dims) + "]" if x.dims else ""
            self.c.hide(self.e, f"{helper}(t){d}, [{self.c.unit_item(self.e)}, description = "
                                f"\"The expression in DELAY FIXED in {self.e.ident}.\"]")
            self.e.lines.append(f"{helper} ~ {x.text}")
            return Code(f"{helper}(t - {tau.wrap(P_ADD + 1)}; init = {init.text})", _union(x.dims, init.dims))
        if cls == "Trend" and len(a) >= 3:
            x, tau = self.visit(_body(a[0])), self.visit(_body(a[1]))
            init = Context(self.c, self.e, self.sel, self.masked, True).visit(_body(a[2]))
            return Code(f"trend({x.text}, {tau.text}; init = {init.text})", x.dims)
        if cls == "Forecast" and len(a) >= 4:
            x, tau, h = (self.visit(_body(v)) for v in a[:3])
            init = Context(self.c, self.e, self.sel, self.masked, True).visit(_body(a[3]))
            dims = _union(x.dims, tau.dims, h.dims, init.dims)
            d = "." if dims else ""
            avg = f"smooth({x.text}, {tau.text}; init = {x.wrap(P_MUL)} {d}/ (1 {d}+ {init.wrap(P_ADD + 1)}))"
            return Code(f"{x.wrap(P_MUL)} {d}* (1 {d}+ zidz{d}({x.text} {d}- {avg}, {tau.wrap(P_MUL)} {d}* {avg}) "
                        f"{d}* {h.wrap(P_MUL)})", dims, P_MUL)
        if cls == "SampleIfTrue" and len(a) >= 3:
            cnd = self.truth(self.visit(_body(a[0])))
            x = self.visit(_body(a[1]))
            init = Context(self.c, self.e, self.sel, self.masked, True).visit(_body(a[2]))
            return Code(f"sample_if_true({cnd.text}, {x.text}; init = {init.text})",
                        _union(cnd.dims, x.dims, init.dims))
        if cls == "Initial" and len(a) >= 1:
            inp = _body(a[0])
            ref = _plain_reference(inp)
            if ref is not None and ref in self.c.elements:
                e = self.c.elements[ref]
                x = self.visit(inp)
                if not (e.timevarying or e.is_data):
                    return x
                base = e.ident + ("(t)" if e.is_data else "")
                return Code(x.text.replace(base, e.ident + "(t₀)", 1), x.dims)
            x = self.visit(inp)
            if not self.c.changes(inp):
                return x
            helper = identifier(self.e.ident + "_initial_expression", self.c.taken)
            d = "[" + ", ".join(self.c.jdim(n) for n, _ in x.dims) + "]" if x.dims else ""
            self.c.hide(self.e, f"{helper}(t){d}, [{self.c.unit_item(self.e)}, description = "
                                f"\"The expression in INITIAL in {self.e.ident}.\"]")
            self.e.lines.append(f"{helper} ~ {x.text}")
            return Code(f"{helper}(t₀)", x.dims)
        if cls in ("ExtConstant", "ExtData"):
            # read from a sheet in a part: a parameter of its own over the part's ranges
            if self.c.adds.get(name):
                raise Unsupported("a part read from several places of a sheet")
            pos = 3 if cls == "ExtConstant" else 5
            coords = self.c.coords(a[pos], None) if len(a) > pos else []
            dims = [(d, els) for d, els in coords if len(els) > 1]
            if any(tuple(els) != tuple(self.c.ranges.get(_base(d), ())) for d, els in dims):
                raise Unsupported("a part of a range read from a sheet")
            labels = [els[0] for _, els in coords if len(els) == 1]
            helper = identifier("_".join([self.e.ident] + [clean(x) for x in labels]) if labels else
                                self.e.ident + ("_input" if cls == "ExtConstant" else "_data"), self.c.taken)
            d = "[" + ", ".join(self.c.jdim(n) for n, _ in dims) + "]" if dims else ""
            text = self.c._constant_text(obj) if cls == "ExtConstant" else self.c._data_text(obj)
            what = "Read from a sheet for" if cls == "ExtConstant" else "Data for"
            self.c.hide(self.e, f"{helper}{d} = {text},\n    [{self.c.unit_item(self.e)}, "
                                f"description = \"{what} {self.e.ident}.\"]")
            return Code(helper + ("(t)" if cls == "ExtData" else ""), dims)
        raise Unsupported(f"PySD's {cls} object")


# ---------------------------------------------------------------------------
# helpers

def _try(f, default):
    try:
        return f()
    except (Unsupported, RecursionError):
        return default


def _name_target(st, name):
    return len(st.targets) == 1 and isinstance(st.targets[0], ast.Name) and st.targets[0].id == name


def _is_name(node, name):
    return isinstance(node, ast.Name) and node.id == name


def _loc_of(sub, name):
    v = sub.value
    return isinstance(v, ast.Attribute) and v.attr == "loc" and _is_name(v.value, name)


def _attr_value(node):
    return isinstance(node, ast.Attribute) and node.attr == "values"


def _strip_values(node):
    return node.value if _attr_value(node) else node


def _plain_reference(node):
    """The component a reference names (`x()`, `x().loc[…]`, `x().rename(…)`), or None."""
    while True:
        if _is_call(node) and not node.args:
            return node.func.id
        if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Attribute) and node.value.attr == "loc":
            node = node.value.value
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and \
                node.func.attr in ("rename", "transpose", "expand_dims", "reset_coords"):
            node = node.func.value
        elif _is_call(node, "float") and len(node.args) == 1:
            node = node.args[0]
        else:
            return None


def _nan(x):
    if isinstance(x, list):
        return [_nan(y) for y in x]
    return float("nan") if x is None else x


def _flatten(x):
    if isinstance(x, list):
        return [z for y in x for z in _flatten(y)]
    return [x]


def _reshape(lit, shape):
    """A flat or nested list in the shape of the dimensions."""
    flat = _flatten(lit)
    if math.prod(shape) != len(flat):
        return lit
    def build(k, s):
        if not s:
            return flat[k], k + 1
        out = []
        for _ in range(s[0]):
            v, k = build(k, s[1:])
            out.append(v)
        return out, k
    return build(0, list(shape))[0]


def _squeeze(lit, keep):
    """Nested lists without the levels of dimensions not kept (of one element)."""
    if not keep:
        return lit
    if not keep[0]:
        return _squeeze(lit[0], keep[1:])
    return [_squeeze(x, keep[1:]) for x in lit]


def _nested(full, grid, numbers=True):
    """Nested lists of the values of every combination of elements (NaN, or None
    for non-numbers, where not given)."""
    def build(prefix, k):
        if k == len(full):
            v = grid.get(prefix)
            return v if v is not None else (float("nan") if numbers else None)
        return [build(prefix + (x,), k + 1) for x in full[k]]
    out = build((), 0)
    if not numbers and any(v is None for v in _flatten(out)):
        return None
    return out


def _jl_array(v):
    """A number, a vector `[a, b]`, a matrix `[a b; c d]`, or a vector of
    those for more dimensions (the first dimension outermost)."""
    if not isinstance(v, list):
        return v if isinstance(v, str) else number(v)
    if not v:
        return "[]"
    if not isinstance(v[0], list):
        return "[" + ", ".join(_jl_array(x) for x in v) + "]"
    if not isinstance(v[0][0], list):
        return "[" + "; ".join(" ".join(_jl_array(x) for x in row) for row in v) + "]"
    return "[" + ", ".join(_jl_array(x) for x in v) + "]"


def _piecewise(xs_node, ys_node):
    xs, ys = pm._literal(xs_node), pm._literal(ys_node)
    if not (isinstance(xs, list) and isinstance(ys, list) and len(xs) == len(ys)
            and all(isinstance(v, (int, float)) for v in xs + ys)):
        raise Unsupported("a lookup whose points aren't numbers")
    return "piecewise_linear(" + ", ".join(f"{number(x)} => {number(y)}" for x, y in zip(xs, ys)) + ")"


def _rectangles(full, cells):
    """The cells (element combinations) as rectangular parts: a selection per
    position (None: all the elements, else a tuple of them)."""
    cells = set(cells)
    if not cells:
        return []
    if not full:
        return [[]]
    head, rest = full[0], full[1:]
    groups = {}
    for x in head:
        sub = frozenset(c[1:] for c in cells if c[0] == x)
        if sub:
            groups.setdefault(sub, []).append(x)
    out = []
    for sub, xs in groups.items():
        for r in _rectangles(rest, sub):
            first = None if tuple(xs) == tuple(head) else tuple(xs)
            out.append([first] + r)
    return out


def _cell_offset(cell, drow, dcol):
    m = re.fullmatch(r"([A-Za-z]{1,3})([0-9]+)", cell)
    col, row = m.group(1).upper(), int(m.group(2))
    n = 0
    for ch in col:
        n = n * 26 + (ord(ch) - 64)
    n += dcol
    letters = ""
    while n > 0:
        n, r = divmod(n - 1, 26)
        letters = chr(65 + r) + letters
    return f"{letters}{row + drow}"


def _count(n):
    return f"{n} variable" + ("" if n == 1 else "s")


def _pretty(s):
    return s[:1].upper() + s[1:].replace("_", " ")


def convert(model, out_dir):
    """Convert the Python PySD model `model` into a DSL project in `out_dir`;
    the report (see the module's docstring). Raises `Unsupported` for a file
    that isn't a model PySD translated (no time settings)."""
    return Converter(model, out_dir).write()
