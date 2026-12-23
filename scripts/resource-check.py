"""Validate one local release sample. This checks structure, not translation quality."""
import codecs
import json
from pathlib import Path
import re
import sys
from xml.parsers import expat

MAX_BYTES = 2 * 1024 * 1024
MAX_ENTRIES = 50_000


def require(condition):
    if not condition:
        raise ValueError("Unsupported or malformed resource")


def strings(text):
    # Brave's iOS files use quoted OpenStep key/value pairs with C comments.
    # Decode escaped keys before checking uniqueness. Unknown syntax fails closed.
    keys = set()
    pos = 0
    escapes = {'"': '"', "'": "'", "\\": "\\", "n": "\n", "r": "\r", "t": "\t",
               "a": "\a", "b": "\b", "f": "\f", "v": "\v"}

    def skip():
        nonlocal pos
        while pos < len(text):
            if text[pos] in " \t\r\n":
                pos += 1
            elif text.startswith("//", pos):
                end = text.find("\n", pos + 2)
                pos = len(text) if end < 0 else end + 1
            elif text.startswith("/*", pos):
                end = text.find("*/", pos + 2)
                require(end >= 0)
                pos = end + 2
            else:
                break

    def consume(symbol):
        nonlocal pos
        skip()
        require(text.startswith(symbol, pos))
        pos += 1

    def quoted():
        nonlocal pos
        consume('"')
        result = []
        while pos < len(text):
            char = text[pos]
            pos += 1
            if char == '"':
                # A pair of UTF-16 escapes may stand for a single character.
                value = "".join(result).encode("utf-16-le", "surrogatepass").decode("utf-16-le")
                require(value.strip() and "\0" not in value)
                return value
            require(char not in "\r\n")
            if char == "\\":
                require(pos < len(text))
                escape = text[pos]
                pos += 1
                if escape in "uU":
                    digits = text[pos:pos + 4]
                    require(re.fullmatch(r"[0-9a-fA-F]{4}", digits))
                    char = chr(int(digits, 16))
                    pos += 4
                else:
                    require(escape in escapes)
                    char = escapes[escape]
            result.append(char)
        raise ValueError("Unclosed string")

    skip()
    while pos < len(text):
        key = quoted()
        require(len(keys) < MAX_ENTRIES and len(key) <= 4096 and key not in keys)
        consume("=")
        quoted()
        consume(";")
        keys.add(key)
        skip()
    return len(keys)


def xtb(text, encoding):
    # Accept the inert <!DOCTYPE translationbundle> used by GRIT. Abort at
    # the start of any internal subset or external declaration, before use.
    parser = expat.ParserCreate()
    ids = set()
    stack = []
    has_value = False

    def reject(*_args):
        raise ValueError("Unsupported XML directive")

    def doctype(name, system, public, internal):
        require(name == "translationbundle" and system is None and public is None and not internal)

    def declaration(version, declared, _standalone):
        require(version == "1.0" and (not declared or declared.lower() == encoding))

    def start(tag, attrs):
        nonlocal has_value
        if not stack:
            require(tag == "translationbundle" and set(attrs) == {"lang"})
            require(re.fullmatch(r"[a-zA-Z]{2,3}(?:[-_][a-zA-Z0-9]{1,8})*", attrs["lang"]))
        elif len(stack) == 1:
            require(tag == "translation" and set(attrs) == {"id"})
            key = attrs["id"]
            require(re.fullmatch(r"0|[1-9][0-9]{0,18}", key))
            require(key not in ids and len(ids) < MAX_ENTRIES)
            ids.add(key)
            has_value = False
        else:
            require(len(stack) == 2 and tag == "ph" and set(attrs) == {"name"})
            require(re.fullmatch(r"[a-zA-Z0-9_]{1,256}", attrs["name"]))
            has_value = True
        stack.append(tag)

    def characters(data):
        nonlocal has_value
        if data.strip():
            require(len(stack) == 2)
            has_value = True

    def end(tag):
        if tag == "translation":
            require(has_value)
        stack.pop()

    parser.XmlDeclHandler = declaration
    parser.StartDoctypeDeclHandler = doctype
    parser.EntityDeclHandler = reject
    parser.ExternalEntityRefHandler = reject
    parser.ProcessingInstructionHandler = reject
    parser.StartElementHandler = start
    parser.CharacterDataHandler = characters
    parser.EndElementHandler = end
    parser.Parse(text, True)
    return len(ids)


def check(path):
    require(path.suffix in {".strings", ".xtb"} and not path.is_symlink() and path.is_file())
    with path.open("rb") as stream:
        data = stream.read(MAX_BYTES + 1)
    require(0 < len(data) <= MAX_BYTES)
    utf16 = data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE))
    text = data.decode("utf-16" if utf16 else "utf-8-sig")
    require(not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufeff]", text))
    count = strings(text) if path.suffix == ".strings" else xtb(text, "utf-16" if utf16 else "utf-8")
    require(count > 0)
    return count


if __name__ == "__main__":
    try:
        require(len(sys.argv) == 2)
        print(json.dumps({"entries": check(Path(sys.argv[1]))}))
    except (ValueError, OSError, expat.ExpatError):
        sys.exit("Unsupported or malformed resource")
