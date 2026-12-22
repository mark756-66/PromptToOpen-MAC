"""Package the built macOS app, documentation, and a clean source snapshot."""

import argparse
import filecmp
import shutil
import subprocess
import tempfile
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[1]
PROJECT = SOURCE.parent
APP_NAME = "Prompt Optimizer.app"
GUIDE_NAME = "macOS-使用说明.md"
IMAGE_NAME = "Prompt Optimizer-macOS.dmg"
ASSETS = (
    "index.html", "styles.css", "app.js", "profiles.js", "config-ui.js",
    "desktop.js", "server.cjs", "optimization.cjs", "desktop-server.cjs",
)
SOURCE_FILES = ASSETS + (
    "assets/app.png",
    "macos/build.sh",
    "macos/package-dmg.py",
    "macos/Info.plist",
    "macos/PromptOptimizer.swift",
    "macos/DesktopSupport.swift",
    "macos/default-providers.json",
    "tests/profiles.test.cjs",
    "tests/optimization.test.cjs",
    "tests/optimization-service.test.cjs",
    "tests/desktop-service.test.cjs",
    "tests/config-service.test.cjs",
)


def check(*args):
    subprocess.run(args, check=True)


def copy_file(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, target)


def snapshot_source(destination):
    for name in SOURCE_FILES:
        copy_file(SOURCE / name, destination / name)
    license_file = next(path for path in (SOURCE / "LICENSE", PROJECT / "LICENSE") if path.is_file())
    copy_file(license_file, destination / "LICENSE")
    copy_file(SOURCE / "macos/default-providers.json", destination / "config/providers.json")


def package(output):
    app = output / APP_NAME
    check("codesign", "--verify", "--deep", "--strict", app)
    for asset in ASSETS:
        if not filecmp.cmp(SOURCE / asset, app / "Contents/Resources/assets" / asset, shallow=False):
            raise SystemExit(f"应用内的 {asset} 与当前源码不一致。请先重新构建应用。")

    with tempfile.TemporaryDirectory(prefix=".dmg-build-", dir=output) as temporary:
        stage = Path(temporary)
        content = stage / "content"
        source_snapshot = content / "源码"
        snapshot_source(source_snapshot)
        copy_file(PROJECT / GUIDE_NAME, content / GUIDE_NAME)
        check("ditto", app, content / APP_NAME)
        (content / "Applications").symlink_to("/Applications", target_is_directory=True)

        image = stage / IMAGE_NAME
        check("hdiutil", "create", "-srcfolder", content, "-volname", "Prompt Optimizer",
              "-format", "UDZO", "-imagekey", "zlib-level=6", image)
        check("hdiutil", "verify", image)
        mount = stage / "mount"
        mount.mkdir()
        check("hdiutil", "attach", image, "-readonly", "-nobrowse", "-mountpoint", mount)
        try:
            check("codesign", "--verify", "--deep", "--strict", mount / APP_NAME)
            if (mount / "Applications").readlink() != Path("/Applications"):
                raise ValueError("DMG 中的 Applications 链接无效。")
            for original in [content / GUIDE_NAME, *source_snapshot.rglob("*")]:
                if original.is_file() and not filecmp.cmp(original, mount / original.relative_to(content), shallow=False):
                    raise ValueError(f"DMG 中的文件与打包内容不一致：{original.name}")
        finally:
            check("hdiutil", "detach", mount)

        if (output / "源码").resolve() != SOURCE:
            shutil.copytree(source_snapshot, output / "源码", dirs_exist_ok=True)
        if (output / GUIDE_NAME).resolve() != (PROJECT / GUIDE_NAME).resolve():
            copy_file(content / GUIDE_NAME, output / GUIDE_NAME)
        image.replace(output / IMAGE_NAME)
    print(output / IMAGE_NAME)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=PROJECT / "macOS",
                        help="包含已构建 .app 的发布目录")
    package(parser.parse_args().output.resolve())
