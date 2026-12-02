"""Regenerate the PEP 440 oracles the PyPI provider's tests read.

Run from this directory with `packaging` available, e.g.:

    uv run --no-project --with packaging==<version> python pypi-oracle.py

It overwrites pypi-versions.tsv, pypi-compare.tsv, pypi-specifiers.tsv and
pypi-select.tsv. See pypi-provenance.md for what each file records.
"""

from itertools import product

from packaging.specifiers import InvalidSpecifier, SpecifierSet
from packaging.version import InvalidVersion, Version

VERSIONS = [
    "0.9",
    "1",
    "1.0",
    "1.0.0",
    "1.0.0.0",
    "1.01",
    "01.1",
    "v1.0",
    "1.0.dev0",
    "1.0-dev",
    "1.0a1.dev1",
    "1.0a1",
    "1.0_alpha_1",
    "1.0b2",
    "1.0c1",
    "1.0preview2",
    "1.0rc1",
    "1.0.0-rc.1",
    "1.0.post1.dev1",
    "1.0.post1",
    "1.0-1",
    "1.0r1",
    "1.0.post",
    "1.0+local",
    "1.0+abc.5",
    "1.0+5",
    "1.0.1",
    "1.1",
    "1.1.0",
    "1.2.3",
    "1.2.4",
    "1.3",
    "2.0.dev1",
    "2.0rc1",
    "2.0",
    "2.0.post1",
    "2.2.post3",
    "2.3",
    "2.32.3",
    "3.0",
    "1!0.5",
    "1!1.0",
    "1.0.x",
    "abc",
    "1.0+",
    "",
]

SPECIFIERS = [
    "",
    ">=1.0",
    ">= 1.0",
    ">1.0",
    ">1.0.dev0",
    ">1.0.post1",
    ">=1.0a1",
    "<2.0",
    "<1.0",
    "<1.0rc1",
    "<=1.0",
    "<=2.0.dev1",
    "==1.0",
    "== 2.32.3",
    "==1.0.0.0",
    "==1.0.*",
    "==1.*",
    "==1.0+local",
    "==1.0+abc.5",
    "==1!1.0",
    "!=1.0",
    "!=1.0.*",
    "~=1.0",
    "~=1.0.0",
    "~=1.0a1",
    "~=2.2.post3",
    "===1.0",
    ">=1!0",
    ">=2.0rc1",
    ">=1.0,<2.0",
    ">=1.0, !=1.1, <3",
    "~=1",
    ">1.0+local",
    "==1.0.*.*",
    "=>1.0",
    "1.0",
]

# Candidate lists for `SpecifierSet.filter` with the default prerelease policy:
# the version a tool picks is the highest one this yields.
SELECTIONS = [
    (">=1.0", ["1.0", "1.1", "2.0rc1"]),
    (">=1.0", ["2.0rc1", "2.0.dev1"]),
    (">=1.0rc1", ["1.0rc1", "1.0rc2", "0.9"]),
    ("<2.0", ["1.0", "2.0rc1"]),
    ("", ["1.0", "2.0a1"]),
    ("", ["2.0a1"]),
    ("==2.0a1", ["2.0a1", "1.0"]),
    ("~=1.0", ["1.0", "1.5", "1.9b1", "2.0"]),
    ("!=1.1", ["1.0", "1.1", "1.2a1"]),
]


def version_or_none(text):
    try:
        return Version(text)
    except InvalidVersion:
        return None


with open("pypi-versions.tsv", "w", encoding="utf-8", newline="\n") as out:
    for text in VERSIONS:
        version = version_or_none(text)
        out.write(f"{text}\t{version if version is not None else 'invalid'}\n")

valid = [text for text in VERSIONS if version_or_none(text) is not None]
with open("pypi-compare.tsv", "w", encoding="utf-8", newline="\n") as out:
    for a, b in product(valid, valid):
        left, right = Version(a), Version(b)
        out.write(f"{a}\t{b}\t{(left > right) - (left < right)}\n")

with open("pypi-specifiers.tsv", "w", encoding="utf-8", newline="\n") as out:
    for spec, text in product(SPECIFIERS, VERSIONS):
        try:
            specifiers = SpecifierSet(spec)
        except InvalidSpecifier:
            result = "invalid-specifier"
        else:
            version = version_or_none(text)
            if version is None:
                result = "invalid-version"
            else:
                result = str(specifiers.contains(version, prereleases=True)).lower()
        out.write(f"{spec}\t{text}\t{result}\n")

with open("pypi-select.tsv", "w", encoding="utf-8", newline="\n") as out:
    for spec, candidates in SELECTIONS:
        allowed = list(SpecifierSet(spec).filter(candidates))
        best = max(allowed, key=Version) if allowed else "none"
        out.write(f"{spec}\t{','.join(candidates)}\t{best}\n")
