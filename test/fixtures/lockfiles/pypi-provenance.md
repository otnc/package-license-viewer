# PyPI fixtures

Generated on 2026-12-02 with Python 3.14.8, `packaging` 26.4, uv 0.13.4, Poetry 2.5.2, PDM 2.29.8 and Pipenv 2026.12.2 (the last three run through `uvx`). The tests read these saved expectations; they never invoke Python or any of these tools.

## PEP 440 oracles

[`pypi-oracle.py`](pypi-oracle.py) writes all four files from the version and specifier lists at its top. Run it from this directory:

```sh
uv run --no-project --with packaging==26.4 python pypi-oracle.py
```

- `pypi-versions.tsv`: input and `str(Version(input))`, or `invalid` when `Version` raises.
- `pypi-compare.tsv`: two valid versions and `-1`, `0` or `1` from comparing them as `Version` objects, for every pair.
- `pypi-specifiers.tsv`: specifier set, version and `SpecifierSet(spec).contains(version, prereleases=True)` as `true` or `false`, or `invalid-specifier` / `invalid-version` when parsing raises. Prereleases are allowed here so the rows test membership alone; the empty specifier set is intentional.
- `pypi-select.tsv`: specifier set, comma-separated candidates and the highest candidate `SpecifierSet(spec).filter(candidates)` keeps under the default prerelease policy, or `none` when it keeps nothing.

When the oracle and a prose description disagree, the oracle wins. A newer `packaging` may change a row on purpose; regenerate, read the diff, and follow it in `spec.ts` only if PEP 440 or the packaging changelog says the behavior changed.

## Lockfile fixtures

Every lockfile was produced from one scratch project with this `pyproject.toml`:

```toml
[project]
name = "plv-fixtures"
version = "0.1.0"
requires-python = ">=3.9"
dependencies = ["six>=1.16", "packaging>=24"]

[dependency-groups]
dev = ["iniconfig"]
```

- `pypi.uv.lock`: `uv lock`. Because `requires-python` reaches below 3.10, uv forks the resolution, so the file holds two versions each of `iniconfig` (2.1.0 and 2.3.1) and `packaging` (26.3 and 26.4). That makes `selectLocked` see a lock that pins more than one version.
- `pypi.pylock.toml`: `uv export --format pylock.toml -o pylock.toml` from the same lock, so it carries the same split.
- `pypi.poetry.lock`: `poetry lock` in a copy of the project.
- `pypi.pdm.lock`: `pdm lock` in a copy of the project.

  Poetry and PDM pick one version for the whole `requires-python` range, so both pin `packaging` 26.3 and `iniconfig` 2.1.0, the newest releases that still support Python 3.9.
- `pypi.Pipfile.lock`: `pipenv lock` (with `PIPENV_VENV_IN_PROJECT=1`) for this Pipfile:

  ```toml
  [[source]]
  url = "https://pypi.org/simple"
  verify_ssl = true
  name = "pypi"

  [packages]
  six = ">=1.16"
  packaging = {version = ">=24"}

  [dev-packages]
  iniconfig = "*"
  ```

  Pipenv resolves for the running Python only, so it pins `packaging` 26.4 and `iniconfig` 2.3.1.

All five files are unmodified tool output, renamed to the `pypi.*` names.

## Installed metadata

`pypi-metadata/*.METADATA` are the `METADATA` files from `.venv/Lib/site-packages/<name>-<version>.dist-info/` after `uv sync` in the scratch project, renamed to `<name>-<version>.METADATA`. `six` 1.17.0 declares the older `License: MIT` together with the classifier `License :: OSI Approved :: MIT License`; `packaging` 26.4 (`Apache-2.0 OR BSD-2-Clause`) and `iniconfig` 2.3.1 (`MIT`) declare a PEP 639 `License-Expression`. Check a file before relying on which field it uses, since a new release may change it.
