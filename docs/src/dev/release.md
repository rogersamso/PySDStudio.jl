# Releases

A release of PySDStudio is two things:

- the **Julia package** at a version (`Project.toml`), installed with `Pkg`;
- its **release assets**: the built web interface (`ui/dist`) and the
  single-file MCP server (`pysdstudio-mcp.mjs`). They are built with Node.js,
  but users don't need Node.js: Julia downloads them.

This page explains how the assets reach an installed package, how versions
are kept in step, and the steps of a release, including registration in
Julia's General registry (blocked for now, see
[Registration](#Registration-in-the-General-registry)).

## How an installed package gets the web interface

`ui/dist` is built, not written: it isn't in git (`.gitignore`), so a package
installed with `Pkg` has no web interface of its own. It gets one as a
**lazy artifact**, Julia's standard way for a package to ship data that isn't
in its repository:

- each release builds the UI and the MCP server and packs them into one
  tarball, `pysdstudio-assets-X.Y.Z.tar.gz`, attached to a GitHub release;
- the package's `Artifacts.toml` names it `pysdstudio_assets`, with its
  download URL, its SHA-256 and its git tree hash, and `lazy = true`;
- the first `studio()` asks Pkg to install it: Pkg downloads the tarball,
  checks both hashes, unpacks it into `~/.julia/artifacts/<tree hash>/` and
  keeps it there. Later starts find it on disk and work offline.

The tarball holds:

```
ui/                              the built web interface (index.html, assets/…)
ui/THIRD_PARTY_LICENSES.txt      the licences of the npm packages built into it
mcp/pysdstudio-mcp.mjs           the MCP server, one file
mcp/THIRD_PARTY_LICENSES.txt     the licences of the npm packages bundled into it
LICENSE                          PySDStudio's licence (MIT)
VERSION                          the release, e.g. 0.1.0
```

### Licences of the bundled packages

The built interface and the MCP server file contain the code of their npm
dependencies (React, CodeMirror, elkjs, the MCP SDK, …), but not those
packages' licence files, which their licences (MIT, ISC, BSD, EPL) ask to go
with every copy. So `npm run build` in `ui/` and `npm run bundle` in `mcp/`
end by running `release/third_party_licenses.mjs`, which writes
`dist/THIRD_PARTY_LICENSES.txt`: every production dependency (what
`npm ls --omit=dev` lists; the bundler, tests and other dev tools aren't
shipped) with its version, licence, source and licence text. It stops the
build if a package states no licence. `release/make_assets.jl` refuses to
pack assets without both files, and the GitHub release attaches the MCP
server's next to the MCP server alone
(`pysdstudio-mcp-X.Y.Z-THIRD_PARTY_LICENSES.txt`).

A new dependency needs nothing more: the next build lists it. Before adding
one, check that its licence allows redistribution in a MIT-licensed project
(permissive licences such as MIT, ISC, BSD and Apache do).

### Where `studio()` looks

[`PySDStudio.find_ui`](@ref) decides, in this order:

1. the folder in the environment variable `PYSDSTUDIO_UI`, if it holds an
   `index.html` (to try another build without touching the package);
2. `ui/dist` of a source checkout, when it has been built (developers: what
   you build is what you see, even with an `Artifacts.toml` present);
3. the release assets: the artifact if it is on this computer, otherwise
   downloaded now.

When none is found (a checkout before the first release that was never
built, or a failed download), `studio()` still starts the engine (the MCP
server and the HTTP API work), prints a warning that says what to do in each
case, and the browser gets a page with the same advice instead of a bare
error. The server looks again on each page load, so building `ui/dist` and
reloading is enough. [`PySDStudio.mcp_server`](@ref) finds the MCP server the
same way: the checkout's `mcp/dist` first, then the release assets.

### Why a lazy artifact

| Option | Why not |
|---|---|
| Commit `ui/dist` to git | Megabytes of minified files in every commit's history, unreadable diffs, conflicts in every UI pull request, and a stale build whenever someone forgets to rebuild. |
| Build on install (`deps/build.jl` running npm) | Needs Node.js and network access to npm on every user's computer: exactly what a release should spare them. |
| Our own download on first run | Re-implements what Pkg already does well: checksums, caching by content, proxies, `Pkg.gc()` clean-up, offline use. |
| A JLL package (Yggdrasil, BinaryBuilder) | Made for compiled, per-platform binaries; a second package to register and release in step, for a platform-independent bundle of JavaScript. |
| An eager (non-lazy) artifact | Works too, and downloads at `Pkg.add` time. Lazy keeps `Pkg.add`, `Pkg.test` and CI of a checkout free of the download, and only users who start the editor fetch it. |

Pkg resolves an artifact by the hash of its contents, not by its URL, so a
tampered or truncated download is refused, and two releases with the same
UI share one copy on disk.

## The MCP server

The MCP server ships as a single JavaScript file bundled with rolldown
(`npm run bundle` in `mcp/` writes `mcp/dist/pysdstudio-mcp.mjs`, with its
dependencies inside). It travels in the same release assets, so:

- it is always the version that matches the engine;
- users get it with the web interface, without npm: `PySDStudio.mcp_config()`
  prints how to register it with Claude Code, Claude Desktop and Codex, with
  its path filled in;
- it is also attached to the assets release on its own
  (`pysdstudio-mcp-X.Y.Z.mjs`) for people who don't use Julia's copy.

It still needs Node.js 20 or newer to run. Publishing it on npm (`npx -y
pysdstudio-mcp`) would need an npm account and a second publishing step for
each release, and gains little over the file Julia already has; `package.json`
is ready for it (`bin`, `files`) if that changes. CI bundles it on every
change (`ci.yml`, job MCP) so a broken bundle shows up before a release.

## Versions

The version lives in several files that must agree:

| File | Field |
|---|---|
| `Project.toml` | `version` |
| `ui/package.json`, `ui/package-lock.json` | `version` (twice in the lock) |
| `mcp/package.json`, `mcp/package-lock.json` | `version` (twice in the lock) |
| `mcp/src/tools.ts` | `VERSION` (what the MCP server tells the assistant) |

`release/versions.jl` checks and sets them, with a bare `julia` (standard
libraries only):

```sh
julia release/versions.jl                 # do they agree?
julia release/versions.jl set 0.1.0       # write 0.1.0 everywhere
julia release/versions.jl check 0.1.0     # they are 0.1.0, a release (the release workflow runs this)
```

The Julia test suite (`test/test_release.jl`) fails when they disagree, and
when a dependency in `Project.toml` has no `[compat]` bound, so CI catches
both. Between releases the version carries a `-dev` suffix (`0.1.0-dev`,
then `0.1.1-dev` or `0.2.0-dev`), which Pkg orders before the release.

`NEWS.md` at the root of the repository tells users what changed, newest
release first.

## The release workflow

`.github/workflows/release.yml` ("Release assets") runs only when asked:
from the Actions tab (**Run workflow**, with the version), or by pushing a
tag `assets-vX.Y.Z`. Never on ordinary pushes or pull requests. It:

1. checks the versions (`release/versions.jl check X.Y.Z`);
2. builds the UI (`npm ci && npm run build` in `ui/`) and bundles the MCP
   server (`npm run bundle` in `mcp/`), and checks that the bundle starts on
   its own and reports version X.Y.Z;
3. packs the assets and binds them in `Artifacts.toml`
   (`release/make_assets.jl`);
4. publishes the GitHub release `assets-vX.Y.Z`, marked as a pre-release, with
   the tarball, the MCP server alone with its licences file, and
   `SHA256SUMS`, then downloads the
   tarball again and checks its SHA-256;
5. pushes the branch `release/assets-vX.Y.Z` with the new `Artifacts.toml`,
   and opens the pull request "Release X.Y.Z: bind the release assets". When
   the repository doesn't let GitHub Actions create pull requests (Settings →
   Actions → General, as here for 0.1.0), the run still succeeds and a notice
   gives the link to open it by hand.

Why two tags: `Artifacts.toml` must be in the commit that becomes the
release, and must point to a tarball that can already be downloaded (assets
of a draft release can't). So the assets go out first, under their own tag
`assets-vX.Y.Z`; the package's own tag `vX.Y.Z` then goes on the commit that
binds them.

GitHub doesn't start other workflows for a pull request that a workflow
opened: run **CI** on the branch from the Actions tab (it has a manual
trigger), or close and reopen the pull request.

To try the packing locally (it doesn't publish anything):

```sh
(cd ui && npm ci && npm run build) && (cd mcp && npm ci && npm run bundle)
julia release/make_assets.jl 0.0.0 file:///tmp/pysdstudio-out/pysdstudio-assets-0.0.0.tar.gz /tmp/pysdstudio-out
git checkout Artifacts.toml      # or `git rm`/delete it: don't commit a file:// URL
```

## Release checklist

For a release while PySDStudio isn't registered (Release 1, 0.1.0). Each
step says who does it.

1. **Everything merged, CI green** on `main`: Julia (Linux, macOS, Windows),
   UI, MCP server, end-to-end, Docs.
2. **NEWS.md**: the section of the version, written for users, with the
   month of the release.
3. **Set the version** and commit it to `main`:

   ```sh
   julia release/versions.jl set 0.1.0
   git commit -am "Release 0.1.0"
   git push
   ```

   Don't merge anything else until step 6.
4. **Build the assets**: Actions → Release assets → Run workflow → version
   `0.1.0`. (Or `git tag assets-v0.1.0 && git push origin assets-v0.1.0`.)
5. **Merge the pull request** "Release 0.1.0: bind the release assets" once
   CI passes on it. Opened by the workflow, start its CI by hand (see above);
   opened by hand from the branch (the workflow's notice), CI starts by
   itself.
6. **Tag the package release** on that merge commit, and publish its GitHub
   release with the notes from NEWS.md:

   ```sh
   git pull
   git tag -a v0.1.0 -m "PySDStudio 0.1.0"
   git push origin v0.1.0
   gh release create v0.1.0 --title "PySDStudio 0.1.0" --notes "…the 0.1.0 section of NEWS.md…"
   ```

   The Docs workflow deploys the documentation of the tag. Users install it
   with `Pkg.add(url = "https://github.com/rogersamso/PySDStudio.jl", rev = "v0.1.0")`
   (the guide's [Getting started](../guide/getting-started.md) says so).
7. **Try it as a user**, in a fresh environment:

   ```julia
   using Pkg
   Pkg.activate(temp = true)
   Pkg.add(url = "https://github.com/SDXorg/PySD.jl", rev = "v0.14.12")
   Pkg.add(url = "https://github.com/rogersamso/PySDStudio.jl", rev = "v0.1.0")
   Pkg.add(["Unitful", "DimensionalData"])
   using PySDStudio
   studio()                    # downloads the assets, opens the editor
   PySDStudio.mcp_config()     # the MCP server's path is in ~/.julia/artifacts
   ```

8. **Back to development**: `julia release/versions.jl set 0.1.1-dev` (or
   `0.2.0-dev`), commit, push.
9. After the first release: switch the docs' `canonical` URL in
   `docs/make.jl` to `/stable`, and update the "Early development" note on the
   docs' home page and in the README.

## Dependency updates

CompatHelper (`.github/workflows/CompatHelper.yml`) runs every Monday and
opens a pull request when a dependency has a version that `[compat]`
excludes. Its pull requests start no CI by themselves (they are opened with
`GITHUB_TOKEN`): run CI from the Actions tab on the branch, or close and
reopen the pull request. It leaves PySD.jl alone until PySD.jl is
registered: bump `[compat] PySD` by hand with each PySD.jl release
PySDStudio needs.

## Registration in the General registry

Registration makes `Pkg.add("PySDStudio")` work. It is **blocked**: a
registered package may only depend on registered packages, and **PySD.jl is
not in the General registry**. Don't register PySDStudio before it is.

### Unblocking: PySD.jl first

1. PySD.jl's maintainers register it (`SDXorg/PySD.jl`). Its test models
   are no longer a git submodule (since 0.14.4 they are a lazy artifact), so
   `Pkg.add(url = …)` installs it and a registry install would too.
2. It needs `[compat]` bounds for all its dependencies and a 0.x version
   (it is at 0.14), then a `@JuliaRegistrator register` comment on its
   release commit, and three days of waiting for a new package.
3. Check that the UUID it is registered with is the one in PySDStudio's
   `Project.toml` (`[deps] PySD`).

### Then PySDStudio

1. Simplify CI: `ci.yml` adds PySD.jl from its URL (`PYSD_URL`,
   `PYSD_REF`) and `docs/Project.toml` pins it in `[sources]`; with PySD.jl
   registered, drop both: `Pkg.instantiate()` is enough. Keep `[compat] PySD` matching the registered versions.
2. Install the [Julia Registrator](https://github.com/JuliaRegistries/Registrator.jl)
   GitHub app on the repository. TagBot (`.github/workflows/TagBot.yml`,
   from the [TagBot README](https://github.com/JuliaRegistries/TagBot)) is
   in place already: each registered version gets its `vX.Y.Z` tag and
   GitHub release by itself. For the tag to start the Docs workflow, add a
   deploy key with write access and its private key as the `DOCUMENTER_KEY`
   secret (`DocumenterTools.genkeys`); CompatHelper's pull requests then
   start CI too.
3. Check what the registry's automatic merge requires: the name
   (`PySDStudio`: fine), a first version of 0.1.0 (fine, or the next one), an
   OSI licence (MIT: fine), `[compat]` for every dependency including the
   standard libraries and `julia` (checked by `test/test_release.jl`), and
   all dependencies registered.
4. Release as in the checklist above, but instead of tagging by hand in step
   6, comment `@JuliaRegistrator register` on the merge commit of step 5 (on
   GitHub, in a commit comment). After the waiting period the registry merges
   it and TagBot tags it.
5. If a version was already tagged by hand (0.1.0 before registration),
   register the next version instead, so the registered tree and the tag
   can't disagree.
6. Update the guide: `Pkg.add("PySDStudio")` instead of the GitHub URLs.
