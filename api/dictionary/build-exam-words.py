"""Rebuild shared/exam-words.json from the pinned ECDICT CSV using Python 3."""
import csv
import gzip
import hashlib
import json
from pathlib import Path
import re
import sys

source = Path(sys.argv[1])
folder = Path(__file__).resolve().parent
revision = "39cfb9672c0906b63569e0453c2e6abfb9ab182a"
if hashlib.sha256(source.read_bytes()).hexdigest() != "d1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc":
    raise ValueError("Unexpected ECDICT revision")
with gzip.open(folder / "entries.json.gz") as data:
    entries = json.load(data)
terms = {}
with source.open(encoding="utf-8", newline="") as data:
    for row in csv.DictReader(data):
        word = row["word"].lower()
        tags = set(row["tag"].split()) & {"cet4", "cet6", "ky"}
        if tags and re.fullmatch("[a-z]+(?:[-'][a-z]+)*", word) and word in entries:
            terms.setdefault(word, set()).update(tags)

groups = {}
for word, tags in sorted(terms.items()):
    groups.setdefault(" ".join(sorted(tags)), []).append(word)
output = {
    "source": "https://github.com/skywind3000/ECDICT/tree/" + revision,
    "license": (folder / "LICENSE").read_text(encoding="utf-8"),
    "groups": {tags: " ".join(words) for tags, words in sorted(groups.items())},
}
(folder.parents[1] / "shared/exam-words.json").write_text(
    json.dumps(output, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
print(len(terms), {tag: sum(tag in tags for tags in terms.values()) for tag in ("cet4", "cet6", "ky")})
