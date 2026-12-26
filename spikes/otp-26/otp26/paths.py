"""Where the harness, the repository and the tool cache are."""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parents[1]


def cache_dir(env, home):
    configured = env.get("VELES_OTP26_CACHE")
    if not configured:
        return home / ".cache" / "veles-otp26"
    if not Path(configured).is_absolute():
        raise ValueError("VELES_OTP26_CACHE must be an absolute path")
    return Path(configured)
