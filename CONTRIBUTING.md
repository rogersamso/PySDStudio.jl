# Contributing to PySDStudio

**A small editor that always works is worth more than a large one that
mostly works.** PySDStudio aims for few features, each one reliable and fast
on large models, so before writing code, please read
[Contributing](https://rogersamso.github.io/PySDStudio.jl/dev/dev/contributing/)
in the documentation ([source](docs/src/dev/contributing.md)). In short:

- Open an issue first for anything bigger than a bug fix, describing the
  problem rather than the feature.
- Prefer making an existing feature faster, clearer or more reliable over
  adding a new one. Defaults instead of settings; one way to do each thing.
- The model stays plain PySD.jl code, saved exactly; nothing about the model
  lives only in the editor.
- Model, run and data features go in [PySD.jl](https://github.com/SDXorg/PySD.jl);
  PySDStudio shows them.
- A pull request comes with tests (coverage at or above 85 % in every part),
  user documentation and a `NEWS.md` entry, and keeps large models as fast.
