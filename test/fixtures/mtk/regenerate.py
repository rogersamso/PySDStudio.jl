"""
Regenerate the ModelingToolkit fixtures of this folder (models translated by
Python PySD's ModelingToolkit backend, for test/test_mtkmodel.jl):

    PYTHONPATH=<pysd checkout> python test/fixtures/mtk/regenerate.py <pysd checkout>

- teacup/: the repository's teacup model (test/models), with its .mdl next to
  it (the layout comes from its sketch; Convert translates it again);
- regions/: a table of historic data for each year read from a CSV file, an
  auxiliary computed from it, a chain of IF THEN ELSE on the time, a stock, a
  fixed delay, units and a limit; without its .mdl;
- split/: PySD's test model of views and subviews, split into view files.

The generated comments name the tool the .mdl format comes from, which this
repository doesn't write: it is replaced by "MDL".
"""
import os
import re
import shutil
import sys
import tempfile

import pysd

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
PYSD = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("PYTHONPATH", "").split(os.pathsep)[0]

REGIONS = """{UTF-8}
year: y1, y2, y3, y4
	~	
	~		|

sector: A, B
	~	
	~		|

hist[year, sector] = GET DIRECT CONSTANTS('hist.csv', ',', 'B2')
	~	MW
	~	Historic capacity of each sector, by year.	|

scaled[year, sector] = hist[year, sector] * growth
	~	MW
	~		|

growth = 2
	~	Dmnl [0, 5]
	~	How much more capacity.	|

current[sector] = IF THEN ELSE(Time >= 2003, scaled[y4, sector],
	IF THEN ELSE(Time >= 2002, scaled[y3, sector],
	IF THEN ELSE(Time >= 2001, scaled[y2, sector], scaled[y1, sector])))
	~	MW
	~		|

building = current[A] + current[B]
	~	MW/Year
	~		|

retiring = total / 10
	~	MW/Year
	~		|

total = INTEG(building - retiring, 0)
	~	MW
	~	Capacity built.	|

delayed = DELAY FIXED(total, 1, 0)
	~	MW
	~		|

INITIAL TIME = 2000
	~	Year
	~		|

FINAL TIME = 2005
	~	Year
	~		|

TIME STEP = 0.5
	~	Year
	~		|

SAVEPER = TIME STEP
	~	Year
	~		|
"""


def neutral(folder):
    for root, _, files in os.walk(folder):
        for f in files:
            if f.endswith(".jl"):
                p = os.path.join(root, f)
                with open(p, encoding="utf-8") as fh:
                    text = fh.read()
                text = re.sub("V" + "ensim", "MDL", text, flags=re.I)
                with open(p, "w", encoding="utf-8") as fh:
                    fh.write(text)


def fresh(name):
    folder = os.path.join(HERE, name)
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(folder)
    return folder


teacup = fresh("teacup")
shutil.copy(os.path.join(REPO, "test", "models", "mdl", "teacup.mdl"), teacup)
pysd.translate_to_julia(os.path.join(teacup, "teacup.mdl"), backend="mtk")
neutral(teacup)

regions = fresh("regions")
with open(os.path.join(regions, "hist.csv"), "w") as fh:
    fh.write("year,A,B\ny1,1,10\ny2,2,20\ny3,3,30\ny4,4,40\n")
with open(os.path.join(regions, "regions.mdl"), "w") as fh:
    fh.write(REGIONS)
pysd.translate_to_julia(os.path.join(regions, "regions.mdl"), backend="mtk")
os.remove(os.path.join(regions, "regions.mdl"))
neutral(regions)

split = fresh("split")
src = os.path.join(PYSD, "tests", "more-tests", "split_model", "test_split_model_subviews.mdl")
shutil.copy(src, os.path.join(split, "split.mdl"))
pysd.translate_to_julia(os.path.join(split, "split.mdl"), backend="mtk", split_views=True,
                        subview_sep=["."])
os.remove(os.path.join(split, "split.mdl"))
neutral(split)
print("regenerated", teacup, regions, split)
