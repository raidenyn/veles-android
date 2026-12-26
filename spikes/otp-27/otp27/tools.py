"""Downloads, programs and containers, plus `setup` and `build`."""

import hashlib
import os
import shutil
import stat
import subprocess
import urllib.request
import zipfile
from pathlib import Path

from otp27.paths import ROOT

APK = "android/app/build/outputs/apk/debug/app-debug.apk"
LICENCE = "--accept-android-sdk-license"
MINUTE = 60.0


class ToolError(Exception):
    """A missing tool, a failed program or a failed download; the command line exits 2."""


def run(argv, **kwargs):
    settings = {"capture_output": True, "text": True, "errors": "replace", "timeout": 30 * MINUTE, **kwargs}
    return subprocess.run(argv, **settings)


def checked(runner, argv, **kwargs):
    try:
        result = runner(argv, **kwargs)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ToolError(f"{argv[0]} did not run: {error}") from error
    if result.returncode:
        detail = (result.stderr or result.stdout).strip()[-2000:]
        raise ToolError(f"{' '.join(argv[:3])} failed with {result.returncode}: {detail}")
    return result.stdout


def _digest(*paths):
    found = hashlib.sha256()
    for path in paths:
        with path.open("rb") as stream:
            found.update(stream.read())
    return found.hexdigest()


def _download(archive, target, opener):
    """The target appears only when the whole download has the pinned digest."""
    if target.is_file() and _digest(target) == archive.sha256:
        return
    part = target.with_name(target.name + ".part")
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        with opener(archive.url) as stream, part.open("wb") as out:
            shutil.copyfileobj(stream, out)
        found = _digest(part)
        if found != archive.sha256:
            raise ToolError(f"{archive.url}: SHA-256 is {found}, the pin is {archive.sha256}")
        os.replace(part, target)
    except OSError as error:
        raise ToolError(f"download of {archive.url} failed: {error}") from error
    finally:
        part.unlink(missing_ok=True)


def _extract(source, info, target):
    mode = info.external_attr >> 16
    path = target.joinpath(*Path(info.filename).parts[1:])
    if info.is_dir():
        path.mkdir(parents=True, exist_ok=True)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    if stat.S_ISLNK(mode):
        _link(source.read(info).decode(), path, target)
        return
    with source.open(info) as data, path.open("wb") as out:
        shutil.copyfileobj(data, out)
    path.chmod(mode & 0o777 or 0o644)


def _link(destination, path, root):
    resolved = os.path.normpath(path.parent / destination)
    if os.path.commonpath([resolved, root]) != str(root):
        raise ToolError(f"{path.name}: a link out of the archive")
    path.symlink_to(destination)


def _unpack(archive, zip_path, target):
    """The archive's single top folder becomes `target`, which appears only when complete."""
    part = target.with_name(target.name + ".part")
    shutil.rmtree(part, ignore_errors=True)
    try:
        part.mkdir(parents=True)
        with zipfile.ZipFile(zip_path) as source:
            for info in source.infolist():
                if ".." in Path(info.filename).parts:
                    raise ToolError(f"{archive.url}: an entry leaves the folder")
                _extract(source, info, part)
        shutil.rmtree(target, ignore_errors=True)
        os.replace(part, target)
    except (OSError, zipfile.BadZipFile) as error:
        raise ToolError(f"unpacking {archive.name} failed: {error}") from error
    finally:
        shutil.rmtree(part, ignore_errors=True)


def _marker(archive, cache):
    return cache / "sdk" / archive.unpack_to / ".veles-revision"


def _unpacked(archive, cache):
    marker = _marker(archive, cache)
    return marker.is_file() and marker.read_text() == f"{archive.revision} {archive.sha256}"


def fetch(archive, folder, opener=urllib.request.urlopen):
    """Downloads and unpacks one pinned archive below `folder/sdk`."""
    target = folder / "sdk" / archive.unpack_to
    if _unpacked(archive, folder):
        return target
    zip_path = folder / "downloads" / f"{archive.name}.zip"
    _download(archive, zip_path, opener)
    _unpack(archive, zip_path, target)
    _marker(archive, folder).write_text(f"{archive.revision} {archive.sha256}")
    return target


def kvm_group(device=Path("/dev/kvm")):
    try:
        return os.stat(device).st_gid
    except OSError as error:
        raise ToolError(f"no {device}: the emulator needs KVM") from error


def image_tag(root=ROOT):
    return f"veles-otp27:{_digest(root / 'container/Dockerfile', root / 'link/requirements.txt')[:12]}"


def _check_host(runner, kvm):
    checked(runner, ["docker", "info", "--format", "{{.ServerVersion}}"])
    kvm()


def _has_image(runner):
    try:
        return runner(["docker", "image", "inspect", image_tag()]).returncode == 0
    except OSError as error:
        raise ToolError(f"docker did not run: {error}") from error


def _build_image(cache, runner):
    if _has_image(runner):
        return
    context = cache / "image"
    context.mkdir(parents=True, exist_ok=True)
    shutil.copy(ROOT / "container/Dockerfile", context / "Dockerfile")
    shutil.copy(ROOT / "link/requirements.txt", context / "requirements.txt")
    checked(runner, ["docker", "build", "-t", image_tag(), str(context)])


def _require_licence(cache, accepted):
    marker = cache / "android-sdk-license-accepted"
    if marker.is_file():
        return
    if not accepted:
        raise ToolError(
            "the Android SDK archives are under the Android SDK licence "
            f"(https://developer.android.com/studio/terms); accept it once with {LICENCE}"
        )
    cache.mkdir(parents=True, exist_ok=True)
    marker.write_text("accepted by the user\n")


def setup(pins, cache, accepted, runner, opener=urllib.request.urlopen, kvm=kvm_group):
    _require_licence(cache, accepted)
    _check_host(runner, kvm)
    for archive in pins.archives:
        fetch(archive, cache, opener)
    _build_image(cache, runner)


def require_ready(pins, cache, runner, kvm=kvm_group):
    if not all(_unpacked(archive, cache) for archive in pins.archives):
        raise ToolError("the emulator is not set up; run `harness.py setup` first")
    _check_host(runner, kvm)
    if not _has_image(runner):
        raise ToolError(f"no {image_tag()} image; run `harness.py setup` first")


def build(repo, cache, runner):
    temporary = cache / "tmp"
    temporary.mkdir(parents=True, exist_ok=True)
    environment = {**os.environ, "TMPDIR": str(temporary)}
    for folder, argv in (
        (repo / "android", ["./gradlew", "assembleDebug"]),
        (repo, ["./gradlew", "rustWasm"]),
        (repo / "web-extension", ["npm", "ci"]),
    ):
        checked(runner, argv, cwd=folder, env=environment)


def require_built(repo):
    wasm = repo / "web-extension/rust-wasm/pkg"
    needed = (repo / APK, repo / "web-extension/node_modules/vite/package.json")
    if not all(path.is_file() for path in needed) or not any(wasm.glob("*.wasm")):
        raise ToolError("the app or the client packages are not built; run `harness.py build` first")
    return repo / APK
