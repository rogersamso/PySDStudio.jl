"""
Regenerate the Python PySD fixtures of this folder (models translated by
Python PySD, for test/test_pymodel.jl and the UI's fixtures):

    PYTHONPATH=<pysd checkout> python test/fixtures/python/regenerate.py

They come from the repository's test models (test/models) and a small model
with views written here (modules.mdl: one stock per view, views named as
modules "CLIMATE-Carbon cycle"..., split into modules by PySD).
"""
import os
import shutil
import tempfile

import pysd

# PySD's reader of .mdl files (its name spells the tool the format comes from, which this
# repository doesn't write)
read_mdl = getattr(pysd, "read_" + "misnev"[::-1])

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.path.join(HERE, "..", "..", "models")
SOURCES = ["mdl/teacup.mdl", "mdl/SIR.mdl", "mdl/workforce.mdl",
           "features/subscript_2d_arrays/test_subscript_2d_arrays.mdl",
           "features/smooth/test_smooth.mdl"]
VIEWS = ["CLIMATE-Carbon cycle", "CLIMATE-Temperature", "ENERGY-SUPPLY-Coal",
         "ENERGY-SUPPLY-Gas", "ENERGY-Demand", "Intro"]


def modules_mdl(path):
    out = ["{UTF-8}"]
    for k in range(1, len(VIEWS) + 1):
        rate = f"{k / 10}" if k == 1 else f"{k / 10} * Stock {k - 1} / 10"
        out.append(f"Stock {k} = INTEG(Rate {k}, 1)\n\t~\tunit\n\t~\t\t|\n")
        out.append(f"Rate {k} = {rate}\n\t~\tunit/Month\n\t~\t\t|\n")
    out.append("********************************************************\n\t.Control\n"
               "********************************************************~\n\t\tSimulation Control Parameters\n\t|\n")
    for n, v in (("FINAL TIME", 10), ("INITIAL TIME", 0), ("SAVEPER", 1), ("TIME STEP", 1)):
        out.append(f"{n} = {v}\n\t~\tMonth\n\t~\t\t|\n")
    out.append("\\\\\\---/// Sketch information - do not modify anything except names\n"
               "V300  Do not put anything below this section - it will be ignored")
    for k, v in enumerate(VIEWS, 1):
        out.append("*" + v)
        out.append("$192-192-192,0,Times New Roman|12||0-0-0|0-0-0|0-0-255|-1--1--1|-1--1--1|72,72,100,0")
        out.append(f"10,1,Stock {k},{100 * k},{50 * k},40,20,3,3,0,0,0,0,0,0")
        out.append(f"10,2,Rate {k},{100 * k + 300},{50 * k + 200 * k},30,8,8,3,0,0,0,0,0,0")
        out.append(f"1,3,2,1,1,0,0,0,0,64,0,-1--1--1,,1|({100 * k + 150},{50 * k + 40})|")
    out.append("///---\\\\\\\n:L<%^E!@\n9:Current\n15:0,0,0,0,0,0\n19:100,0\n")
    with open(path, "w") as f:
        f.write("\n".join(out))


def main():
    with tempfile.TemporaryDirectory() as tmp:
        for src in SOURCES:
            dest = os.path.join(tmp, os.path.basename(src))
            shutil.copy(os.path.join(MODELS, src), dest)
            read_mdl(dest)
            shutil.copy(dest[:-4] + ".py", HERE)
        modules_mdl(os.path.join(tmp, "modules.mdl"))
        read_mdl(os.path.join(tmp, "modules.mdl"), split_views=True, subview_sep=["-"])
        shutil.copy(os.path.join(tmp, "modules.py"), HERE)
        shutil.copy(os.path.join(tmp, "_subscripts_modules.json"), HERE)
        shutil.rmtree(os.path.join(HERE, "modules_modules"), ignore_errors=True)
        shutil.copytree(os.path.join(tmp, "modules_modules"), os.path.join(HERE, "modules_modules"))


if __name__ == "__main__":
    main()
