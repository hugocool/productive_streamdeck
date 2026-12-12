"""Reproduce the installed AeroSpace mouse-up behavior without launching a GUI."""

import subprocess
import sys
import tempfile
import tomllib
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASE = "1a8128c53b231bac7e46917468d50b4f15ad30f7"
HANDLER = Path("Sources/AppBundle/GlobalObserver.swift")


def simulate(root: Path) -> int:
    """Compile the callback verbatim against simulated monitors and run it."""
    src = (root / HANDLER).read_text()
    start = src.index("        NSEvent.addGlobalMonitorForEvents(matching: .leftMouseUp)")
    end = src.rindex("\n    }\n}")
    fixture = (HERE / "test.swift").read_text()
    suite = root / "combined.swift"
    suite.write_text(fixture.replace("// CALLBACK", src[start:end]))
    exe = root / "check"
    subprocess.run(
        ["swiftc", "-module-cache-path", str(root / "cache"), "-parse-as-library",
         str(suite), "-o", str(exe)], check=True
    )
    return subprocess.run([str(exe)]).returncode


def main(upstream: Path) -> None:
    """Compare the exact stock revision and the patch in a disposable tree."""
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        path = root / HANDLER
        path.parent.mkdir(parents=True)
        path.write_bytes(subprocess.check_output(
            ["git", "-C", str(upstream), "show", f"{BASE}:{HANDLER}"]
        ))
        print("Original callback", flush=True)
        if simulate(root) != 1:
            raise SystemExit("Expected the original callback to fail the regression")
        subprocess.run(["git", "apply", str(HERE / "manual-focus.patch")], cwd=root, check=True)
        print("Patched callback", flush=True)
        if simulate(root) != 0:
            raise SystemExit("Patched callback failed")
    config = tomllib.loads((HERE.parents[1] / "config/trial-aerospace.toml").read_text())
    if config.get("after-startup-command") != ["enable off"] or config["start-at-login"]:
        raise SystemExit("Deck trial must start with management off")
    print("Trial profile starts with management off")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
