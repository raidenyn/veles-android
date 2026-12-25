"""A deliberately small NSIS interpreter used ONLY to run the installer script's result-handling functions in tests.

Why this exists: there is no ``makensis`` on a Linux development host, so the Windows frontend's decision logic
(what a report means, when "Done." may be shown) could be checked only by searching its text. This module
executes the REAL ``Function`` bodies of ``windows/installer.nsi`` over a closed subset of NSIS so behavioural
fixtures (damaged inspect, successful uninstall with leftovers, ...) can assert the outcome.

What it is NOT: NSIS. It supports exactly the instructions the result-handling functions use and raises on
anything else, so a script change that leaves the subset fails loudly instead of being silently skipped. It does
not model the page flow, plug-ins, the registry or the file system, and its string semantics are a reading of
the NSIS documentation, never checked against ``makensis`` output. Native NSIS execution remains NOT RUN.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

SUPPORTED = (
    "StrCpy", "StrLen", "IntOp", "IntCmp", "StrCmp", "StrCmpS", "Call", "Return", "Goto", "Pop", "Push", "DetailPrint",
    "MessageBox", "SetErrorLevel", "DeleteRegKey",
)
_TOKEN = re.compile(r'"((?:[^"\\]|\\.)*)"|\'((?:[^\'\\]|\\.)*)\'|`((?:[^`\\]|\\.)*)`|(\S+)')
_LABEL = re.compile(r"[A-Za-z_][\w.]*:")
_BLOCK_WORDS = ("${If}", "${Else}", "${EndIf}")


class NsisError(Exception):
    """The script left the supported subset (or is malformed)."""


def _tokens(line: str) -> list[str]:
    out = []
    for match in _TOKEN.finditer(line):
        out.append(next(group for group in match.groups() if group is not None))
    return out


@dataclass
class Machine:
    functions: dict[str, list[str]]
    variables: dict[str, str] = field(default_factory=dict)
    stack: list[str] = field(default_factory=list)
    details: list[str] = field(default_factory=list)
    boxes: list[str] = field(default_factory=list)
    error_level: int | None = None
    registry_deleted: list[str] = field(default_factory=list)

    # -- strings ------------------------------------------------------------------------------
    def expand(self, text: str) -> str:
        for name in sorted(self.variables, key=len, reverse=True):
            text = text.replace(f"${name}", self.variables[name])
        return text

    def value(self, token: str) -> str:
        return self.expand(token)

    def set(self, token: str, value: str) -> None:
        if not token.startswith("$"):
            raise NsisError(f"not a variable: {token}")
        self.variables[token[1:]] = value

    # -- execution ----------------------------------------------------------------------------
    def call(self, name: str) -> None:
        if name not in self.functions:
            raise NsisError(f"unknown function {name}")
        self.run(self.functions[name])

    def run(self, body: list[str]) -> None:
        labels = {line[:-1]: index for index, line in enumerate(body) if _LABEL.fullmatch(line)}
        blocks = _if_blocks(body)
        pc = 0
        steps = 0
        while pc < len(body):
            steps += 1
            if steps > 200_000:
                raise NsisError("runaway script")
            line = body[pc]
            pc += 1
            if _LABEL.fullmatch(line):
                continue
            words = _tokens(line)
            head = words[0]
            if head in _BLOCK_WORDS:
                pc = self._block_target(words, blocks, pc)
                continue
            if head not in SUPPORTED:
                raise NsisError(f"unsupported instruction: {line}")
            if head == "Return":
                return
            if head in _TARGETS:
                pc = self._jump(labels, _TARGETS[head](self, words), pc)
            else:
                _EFFECTS[head](self, words)

    def _block_target(self, words: list[str], blocks: dict[int, dict], pc: int) -> int:
        """Where execution goes on after the ``${If}``, ``${Else}`` or ``${EndIf}`` before ``pc``."""
        if words[0] == "${Else}":
            return blocks[_owner(blocks, pc - 1)]["end"] + 1
        if words[0] == "${EndIf}" or self._condition(words[1:]):
            return pc
        block = blocks[pc - 1]
        return block["else"] + 1 if block["else"] is not None else block["end"] + 1

    # -- jumps: the label an instruction names ------------------------------------------------
    def _goto(self, words: list[str]) -> str:
        return words[1]

    def _int_cmp(self, words: list[str]) -> str:
        left, right = int(self.value(words[1])), int(self.value(words[2]))
        return words[3] if left == right else words[4] if left < right else words[5]

    def _str_cmp(self, words: list[str]) -> str:
        # NSIS StrCmp ignores case, StrCmpS does not; the script uses the exact form for its closed vocabulary.
        left, right = self.value(words[1]), self.value(words[2])
        equal = left == right if words[0] == "StrCmpS" else left.lower() == right.lower()
        return words[3] if equal else (words[4] if len(words) > 4 else "0")

    # -- effects ------------------------------------------------------------------------------
    def _str_cpy(self, words: list[str]) -> None:
        text = self.value(words[2])
        if len(words) > 3:
            length = int(self.value(words[3]))
            start = int(self.value(words[4])) if len(words) > 4 else 0
            text = text[start:start + length] if length >= 0 else text[start:length]
        self.set(words[1], text)

    def _str_len(self, words: list[str]) -> None:
        self.set(words[1], str(len(self.value(words[2]))))

    def _int_op(self, words: list[str]) -> None:
        left, right = int(self.value(words[2])), int(self.value(words[4]))
        if words[3] not in ("+", "-"):
            raise NsisError(f"unsupported IntOp {words[3]}")
        self.set(words[1], str(left + right if words[3] == "+" else left - right))

    def _call_function(self, words: list[str]) -> None:
        self.call(words[1])

    def _pop(self, words: list[str]) -> None:
        self.set(words[1], self.stack.pop())

    def _push(self, words: list[str]) -> None:
        self.stack.append(self.value(words[1]))

    def _detail_print(self, words: list[str]) -> None:
        self.details.append(self.value(words[1]))

    def _message_box(self, words: list[str]) -> None:
        self.boxes.append(self.value(words[2]))

    def _set_error_level(self, words: list[str]) -> None:
        self.error_level = int(self.value(words[1]))

    def _delete_reg_key(self, words: list[str]) -> None:
        self.registry_deleted.append(self.value(words[-1]))

    def _jump(self, labels: dict[str, int], target: str, pc: int) -> int:
        if target in ("0", ""):
            return pc
        if target not in labels:
            raise NsisError(f"unknown label {target}")
        return labels[target]

    def _condition(self, words: list[str]) -> bool:
        if len(words) != 3 or words[1] not in ("==", "!="):
            raise NsisError(f"unsupported condition: {' '.join(words)}")
        equal = self.value(words[0]) == self.value(words[2])
        return equal if words[1] == "==" else not equal


# SUPPORTED without ``Return``: an instruction either names the label to go on at, or has an effect only.
_TARGETS = {
    "Goto": Machine._goto, "IntCmp": Machine._int_cmp, "StrCmp": Machine._str_cmp, "StrCmpS": Machine._str_cmp,
}
_EFFECTS = {
    "StrCpy": Machine._str_cpy, "StrLen": Machine._str_len, "IntOp": Machine._int_op, "Call": Machine._call_function,
    "Pop": Machine._pop, "Push": Machine._push, "DetailPrint": Machine._detail_print,
    "MessageBox": Machine._message_box, "SetErrorLevel": Machine._set_error_level,
    "DeleteRegKey": Machine._delete_reg_key,
}


def _owner(blocks: dict[int, dict], index: int) -> int:
    for start, block in blocks.items():
        if block["else"] == index:
            return start
    raise NsisError("stray ${Else}")


def _if_blocks(body: list[str]) -> dict[int, dict]:
    blocks: dict[int, dict] = {}
    stack: list[int] = []
    for index, line in enumerate(body):
        word = line.split()[0] if line.split() else ""
        if word == "${If}":
            blocks[index] = {"else": None, "end": None}
            stack.append(index)
        elif word == "${Else}":
            blocks[stack[-1]]["else"] = index
        elif word == "${EndIf}":
            blocks[stack.pop()]["end"] = index
    if stack:
        raise NsisError("unterminated ${If}")
    return blocks


# -- loading ----------------------------------------------------------------------------------


def _strip(line: str) -> str:
    in_quote = ""
    for index, char in enumerate(line):
        if in_quote:
            if char == in_quote:
                in_quote = ""
        elif char in "\"'`":
            in_quote = char
        elif char == ";":
            return line[:index].strip()
    return line.strip()


def _split_macros(lines: list[str]) -> tuple[dict[str, tuple[list[str], list[str]]], list[str]]:
    """The ``!macro`` definitions as ``name -> (parameters, body)``, and the lines outside them."""
    macros: dict[str, tuple[list[str], list[str]]] = {}
    plain: list[str] = []
    index = 0
    while index < len(lines):
        line = lines[index]
        if line.startswith("!macro "):
            words = line.split()
            body = []
            index += 1
            while lines[index] != "!macroend":
                body.append(lines[index])
                index += 1
            macros[words[1]] = (words[2:], body)
        else:
            plain.append(line)
        index += 1
    return macros, plain


def _expand_macro(line: str, macros: dict[str, tuple[list[str], list[str]]]) -> list[str]:
    """The body an ``!insertmacro`` line stands for, with its arguments filled in."""
    words = _tokens(line)
    name = words[1]
    if name not in macros:
        return []  # library macros (GetParameters, MUI pages, ...) are outside the subset
    params, body = macros[name]
    expanded = []
    for text in body:
        for param, argument in zip(params, words[2:]):
            text = text.replace(f"${{{param}}}", argument)
        expanded.append(text)
    return expanded


def _function_bodies(lines: list[str]) -> dict[str, list[str]]:
    functions: dict[str, list[str]] = {}
    current: str | None = None
    for line in lines:
        if line.startswith("Function "):
            current = line.split()[1]
            functions[current] = []
        elif line == "FunctionEnd":
            current = None
        elif current is not None and line:
            functions[current].append(line)
    return functions


def load(source: str) -> Machine:
    """Parse ``Function`` bodies, expanding ``!macro`` blocks, from the script text."""
    lines = [_strip(raw) for raw in source.splitlines()]
    macros, plain = _split_macros(lines)
    expanded: list[str] = []
    for line in plain:
        expanded.extend(_expand_macro(line, macros) if line.startswith("!insertmacro ") else [line])
    functions = _function_bodies(expanded)
    variables = {name: "" for name in re.findall(r"^Var\s+/GLOBAL\s+(\w+)", "\n".join(lines), re.M)}
    return Machine(functions=functions, variables=variables)
