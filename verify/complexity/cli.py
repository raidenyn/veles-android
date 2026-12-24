"""The cognitive complexity check: `python3 -I verify/complexity/cli.py <command>`."""
import os
import sys
from pathlib import Path

FOLDER = Path(__file__).resolve().parent
sys.path.insert(0, str(FOLDER))

import toolbox  # noqa: E402
from baseline import TOOL_ORDER, InputError  # noqa: E402


def install(env, out):
    box = toolbox.real_toolbox(FOLDER, env)
    for tool in TOOL_ORDER:
        out("{} {} at {}".format(tool, box.version(tool), box.install(tool)))
    return 0


def main(argv=None, env=None, out=print) -> int:
    argv = sys.argv[1:] if argv is None else argv
    env = os.environ if env is None else env
    try:
        if argv == ["install"]:
            return install(env, out)
        raise InputError("usage: cli.py install")
    except InputError as error:
        out("complexity: ERROR {}".format(error))
        return 2


if __name__ == "__main__":
    sys.exit(main())
