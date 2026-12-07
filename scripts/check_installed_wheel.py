"""Build and smoke-test the wheel in a standalone installation."""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
INSTALLED_ASSETS = """
import sys
from pathlib import Path

import stock_predict_mailer
from stock_predict_mailer.control.server import CONSOLE_ASSETS, STATIC
from stock_predict_mailer.operations.schema_models import catalogue

package = Path(stock_predict_mailer.__file__).resolve().parent
assert package.is_relative_to(Path(sys.prefix).resolve()), package
assets = [STATIC / filename for filename, _ in CONSOLE_ASSETS.values()]
assets.extend([STATIC / "vendor" / "cobe-2.1.0.js", package / "web" / "index.html"])
for asset in assets:
    assert asset.is_file() and asset.stat().st_size, asset
assert catalogue()
"""


def smoke(folder: Path, *, offline: bool) -> None:
    excluded = {"PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV", "UV_PROJECT_ENVIRONMENT"}
    env = {name: value for name, value in os.environ.items()
           if name.upper() not in excluded and not name.upper().startswith(("STOCK_PREDICT_MAILER_", "SPM_"))}
    env.update(PYTHONUTF8="1", PYTHONNOUSERSITE="1")
    uv = ["uv", "--offline"] if offline else ["uv"]
    wheelhouse, install, demo = (folder / name for name in ("wheelhouse", "venv", "demo"))
    demo.mkdir()
    subprocess.run([*uv, "build", "--wheel", "--no-sources", "--out-dir", wheelhouse], cwd=ROOT, env=env, check=True)
    wheel, = wheelhouse.glob("*.whl")
    subprocess.run([*uv, "sync", "--locked", "--no-dev", "--no-install-project", "--python", sys.executable],
                   cwd=ROOT, env={**env, "UV_PROJECT_ENVIRONMENT": str(install)}, check=True)
    scripts = install / ("Scripts" if os.name == "nt" else "bin")
    suffix = ".exe" if os.name == "nt" else ""
    python = scripts / f"python{suffix}"
    subprocess.run([*uv, "pip", "install", "--no-deps", "--python", python, wheel], cwd=demo, env=env, check=True)

    def output(command, *args, code=0):
        completed = subprocess.run([scripts / (command + suffix), *args], cwd=demo, env=env,
                                   capture_output=True, text=True, encoding="utf-8", timeout=30)
        if completed.returncode != code:
            raise RuntimeError(f"{command} {args} exited {completed.returncode}:\n{completed.stdout}{completed.stderr}")
        return completed.stdout

    canonical, compatibility = "stock-research-workbench", "stock-predict-mailer"
    for variant in ("", "-crawler", "-crawler-verify", "-datamart"):
        for name in (canonical, compatibility):
            output(name + variant, "--help")
    version = output(canonical, "--version")
    assert version.startswith("Stock-Research-Workbench ")
    assert output(compatibility, "--version") == version

    config = json.loads(output(canonical, "init-config"))["config"]
    assert Path(config) == demo / "workbench.toml", config
    original = Path(config).read_bytes()
    collision = json.loads(output(compatibility, "init-config", code=2))
    assert collision["error"]["code"] == "CONFIG_EXISTS", collision
    assert Path(config).read_bytes() == original
    assert not (demo / "workspace").exists()
    run = json.loads(output(canonical, "--config", config, "run", "--send"))
    assert Path(run["report"]).is_file(), run
    assert run["mail"]["status"] == "simulated", run
    mail = json.loads(output(compatibility, "--config", config, "mail-status", run["mail"]["id"]))
    assert mail["status"] == "simulated", mail
    output("python", "-c", INSTALLED_ASSETS)
    print(f"Installed wheel passed: {wheel.name} ({version.strip()})")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="Use the local uv cache")
    args = parser.parse_args()
    with TemporaryDirectory(prefix="workbench-wheel-") as folder:
        smoke(Path(folder), offline=args.offline)


if __name__ == "__main__":
    main()
