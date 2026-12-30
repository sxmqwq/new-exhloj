#!/usr/bin/env python3
"""Build and verify an installation ZIP from the current userscript and documentation."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile, ZipInfo


def install_entries(root, version):
    script = (root / "dist/exhloj.user.js").read_bytes()
    version_text = (
        f"Extend HLOJ\nVersion: {version}\n"
        "Modules: core, ui, captcha, remote-problem, contest-helper, juan-monitor, user\n"
        f"Script SHA-256: {hashlib.sha256(script).hexdigest()}\n"
        "User data and Rating: local only; no special administrator UID\n"
        "Automatic registration: disabled by default\n"
    )
    guide = (root / "docs/INSTALL.zh-CN.txt").read_bytes()
    if not guide.startswith(f"Extend HLOJ {version}\n".encode()):
        raise ValueError("INSTALL.zh-CN.txt and package.json versions differ.")
    return {
        f"exhloj-{version}.user.js": script,
        "INSTALL.txt": guide,
        "VERSION.txt": version_text.encode(),
        "THIRD_PARTY_NOTICES.txt": (root / "THIRD_PARTY_NOTICES.txt").read_bytes(),
    }


def verify_installation(path, entries):
    with ZipFile(path) as archive:
        if archive.testzip() is not None or sorted(archive.namelist()) != sorted(entries):
            raise ValueError("Installation ZIP is corrupt or contains unexpected files.")
        for name, content in entries.items():
            if archive.read(name) != content:
                raise ValueError(f"Installation ZIP has stale {name}.")


def package_installation(root, version, check_only=False):
    output = root / "release" / f"exhloj-{version}.zip"
    entries = install_entries(root, version)
    if not check_only:
        output.parent.mkdir(exist_ok=True)
        for previous in output.parent.glob("exhloj-*.zip"):
            if previous != output and re.fullmatch(r"exhloj-\d+\.\d+\.\d+\.zip", previous.name):
                previous.unlink()
        with ZipFile(output, "w", ZIP_DEFLATED, compresslevel=9) as archive:
            for name, content in entries.items():
                info = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                info.compress_type = ZIP_DEFLATED
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                archive.writestr(info, content, compresslevel=9)
    if any(previous != output for previous in output.parent.glob("exhloj-*.zip")):
        raise ValueError("Obsolete installation ZIPs remain in release/; run npm run package.")
    verify_installation(output, entries)
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--verify-installation", metavar="ZIP", type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parent.parent
    version = json.loads((root / "package.json").read_text(encoding="utf-8"))["version"]
    try:
        if args.verify_installation:
            verify_installation(args.verify_installation, install_entries(root, version))
            print(f"Verified installation ZIP for {version}.")
            return
        subprocess.run(["node", "scripts/build.cjs", *(["--check"] if args.check else [])], cwd=root, check=True)
        output = package_installation(root, version, args.check)
    except (ValueError, OSError, BadZipFile) as error:
        raise SystemExit(str(error)) from error
    print(f"Checked {output.relative_to(root)}" if args.check else f"Packaged {output.relative_to(root)}")


if __name__ == "__main__":
    main()
