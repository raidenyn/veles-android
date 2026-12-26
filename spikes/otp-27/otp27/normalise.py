"""Removes from evidence what identifies the machine or a peer."""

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


def redact_probe(text):
    """The app's probe lines name the synthetic codes and a prefix of the peer's id."""
    text = re.sub(r"markers=([^\s]+)", lambda found: f"markers=<{len(found[1].split(','))}>", text)
    return re.sub(r"peer=[0-9a-f]+", "peer=<peer>", text)
