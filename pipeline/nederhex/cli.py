"""`nederhex` command line. Subcommands are auto-discovered.

Any module in the nederhex package that defines `register(subparsers)` gets to add
its own subcommand(s); each subparser must `set_defaults(func=callable(args))`.
"""

import argparse
import importlib
import pkgutil
import sys
import types

import nederhex

ALL_ORDER = ("admin", "grid", "landuse", "lbm", "elevation", "build", "checks", "export")


def _step_modules() -> list[types.ModuleType]:
    mods = []
    for info in pkgutil.iter_modules(nederhex.__path__):
        if info.name == "cli":
            continue
        mod = importlib.import_module(f"nederhex.{info.name}")
        if callable(getattr(mod, "register", None)):
            mods.append(mod)
    return mods


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="nederhex", description="Nederhex data pipeline")
    sub = parser.add_subparsers(dest="command", required=True)
    for mod in _step_modules():
        mod.register(sub)
    p_all = sub.add_parser("all", help="run every available step in order")
    p_all.set_defaults(func=lambda args: _run_all(parser))
    return parser


def _run_all(parser: argparse.ArgumentParser) -> int:
    choices = parser._subparsers._group_actions[0].choices
    for name in ALL_ORDER:
        if name not in choices:
            print(f"[nederhex] skip {name}: step not available")
            continue
        print(f"[nederhex] {name}")
        args = parser.parse_args([name])
        code = _code(args.func(args))
        if code != 0:
            print(f"[nederhex] {name} failed with exit code {code}; stopping")
            return code
    return 0


def _code(result) -> int:
    return result if isinstance(result, int) else 0


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return _code(args.func(args))


if __name__ == "__main__":
    sys.exit(main())
