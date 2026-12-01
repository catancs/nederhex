import types

from nederhex import cli


def test_cli_discovers_register(monkeypatch):
    calls = []
    fake = types.ModuleType("nederhex.fake_step")

    def register(subparsers):
        p = subparsers.add_parser("admin")
        p.set_defaults(func=lambda args: calls.append("admin"))

    fake.register = register
    monkeypatch.setattr(cli, "_step_modules", lambda: [fake])
    assert cli.main(["admin"]) == 0
    assert calls == ["admin"]
    calls.clear()
    assert cli.main(["all"]) == 0
    assert calls == ["admin"]


def test_cli_real_discovery_runs():
    parser = cli.build_parser()
    assert "all" in parser._subparsers._group_actions[0].choices


def test_all_stops_on_nonzero(monkeypatch):
    calls = []
    fake = types.ModuleType("nederhex.fake_steps")

    def register(subparsers):
        a = subparsers.add_parser("admin")
        a.set_defaults(func=lambda args: calls.append("admin") or 3)
        g = subparsers.add_parser("grid")
        g.set_defaults(func=lambda args: calls.append("grid"))

    fake.register = register
    monkeypatch.setattr(cli, "_step_modules", lambda: [fake])
    assert cli.main(["all"]) == 3
    assert calls == ["admin"]
