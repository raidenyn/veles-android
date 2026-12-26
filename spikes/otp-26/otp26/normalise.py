"""Removes what identifies the machine from evidence."""

import re


def _word(name):
    # A leading "/" at the start of an absolute path is a system folder such as /dev, not a name.
    return rf"(?<!\w)(?<!(?<![\w.>])/){re.escape(name)}(?!\w)"


def scrub(text, repo, cache, home, user, host):
    paths = ((repo, "<repo>"), (cache, "<cache>"), (home, "<home>"))
    for path, label in sorted(paths, key=lambda pair: len(pair[0]), reverse=True):
        text = text.replace(path, label) if path else text
    for name, label in ((user, "<user>"), (host, "<host>")):
        text = re.sub(_word(name), label, text) if name else text
    return text
