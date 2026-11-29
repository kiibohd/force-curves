#!/usr/bin/env python3
"""Add switch names and vendor provenance from the read-only source archive."""
import argparse
import hashlib
import json
import re
from collections import defaultdict
from pathlib import Path

from import_archive import DOCS, dump, raw_metadata, text

VENDOR_NAMES = {"ic": "Input Club", "zealios": "ZealPC", "modified cherry": "Cherry"}
UNATTRIBUTED = {"", "unknown", "modded", "fake", "top clack"}
CODE = re.compile(r"(?=.{3,29}$)(?=.*\d)[A-Za-z][A-Za-z0-9]*[A-Za-z0-9.-]*")
GENERIC = {"untitled archived plot", "ic", "cherry", "modded", "switch"}


def key(value):
    return re.sub(r"[^a-z0-9]", "", value.casefold())


def vendor(value):
    return "" if value.casefold() in UNATTRIBUTED else VENDOR_NAMES.get(value.casefold(), value)


def part_number(value):
    return value if CODE.fullmatch(value) and value.casefold() != "tmp" else ""


def clean_entry_name(value):
    value = re.sub(r"^IC(?=\s|$)", "Input Club", value, flags=re.I)
    return re.sub(r"\s+", " ", value.replace("`", "")).strip()


def archive_vendor(path):
    folder = path.parent.name
    return folder[:-len(" Switches")].strip() if folder.endswith(" Switches") else ""


def matching_sidecar(path, title, part, parent_index):
    direct = path.with_suffix(".json")
    if direct.is_file():
        try:
            data = json.loads(direct.read_text())
            if isinstance(data, dict) and "popular_name" in data:
                return data
        except (ValueError, OSError):
            pass
    scored = []
    folder_vendor = vendor(archive_vendor(path))
    for candidate in parent_index.get(path.parent.parent, []):
        brand = text(candidate.get("vendor"))
        if folder_vendor and vendor(brand) and key(folder_vendor) != key(vendor(brand)):
            continue
        model = text(candidate.get("popular_name"))
        code = text(candidate.get("part"))
        names = {key(clean_entry_name(f"{brand} {model}")), key(text(candidate.get("test_name")))}
        name_match = key(clean_entry_name(title)) in names
        part_match = bool(part and code and key(part) == key(code))
        score = 2 * name_match + 3 * part_match
        if score:
            scored.append((score, candidate))
    scored.sort(key=lambda item: item[0], reverse=True)
    if scored and (len(scored) == 1 or scored[0][0] > scored[1][0]):
        return scored[0][1]
    return {}


def signal_keys(graph):
    """Ignore axis alignment and compare exact non-calibration force samples."""
    return {
        hashlib.sha256(json.dumps(trace["y"], separators=(",", ":")).encode()).digest()
        for trace in graph["traces"]
        if re.match(r"^(press|release)\b", trace["name"], re.I) and len(trace["y"]) > 1
    }


def identify(entry, graph, path, parent_index):
    title = clean_entry_name(graph["title"])
    note_lines = graph.get("credits", [])
    model = ""
    date = entry.get("measured_on")
    if entry["kind"] == "archived plot":
        source_vendor = archive_vendor(path)
        stem = path.stem.strip()
        code_tail = stem.split()[-1] if stem else ""
        part = next((line for line in note_lines if part_number(line)), "")
        if not part and key(stem) != key(title) and any(c.isdigit() for c in code_tail):
            # A filename that appends a model code is more precise than the chart title.
            if key(stem).startswith(key(title)) and part_number(code_tail):
                part = code_tail
        meta = matching_sidecar(path, title, part, parent_index)
    else:
        _, meta = raw_metadata(path)
        source_vendor = text(meta.get("vendor"))
        part = ""
    if text(meta.get("vendor")):
        source_vendor = text(meta.get("vendor"))
        origin = "Companion capture metadata"
    elif source_vendor:
        origin = "Vendor folder in the historical graph archive"
    else:
        origin = None
    brand = vendor(source_vendor)
    model = text(meta.get("popular_name"))
    part = part_number(text(meta.get("part"))) or part
    if model and (
        entry["kind"] != "archived plot" or len(title.split()) <= 1 or
        title.endswith(" Switch") and title.removesuffix(" Switch").islower()
    ):
        title = clean_entry_name(" ".join(filter(None, (source_vendor, model))))

    if path.parent.name == "halo_p3":
        variant = re.fullmatch(r"halo_p3_(\d+(?:\.\d+)?)_(jp|lb)_(\d+)(?:_bad)?\.raw\.gz", path.name)
        if variant and not model:
            length, group, sample = variant.groups()
            brand, origin = "Input Club", "Matching Halo P3 prototype series in the archive"
            title = f"Input Club Halo P3 {length} mm {group.upper()} #{sample}"
    if entry["collection"] == "silo_2019" and brand == "Input Club" and "silo" not in title.casefold():
        title = title.replace("Input Club ", "Input Club Silo ", 1)
        if "tactile_click" in path.name and title == "Input Club Silo Clicky":
            title = "Input Club Silo Tactile Clicky"

    # Retain clearly attributable details for the compact graph header.
    description = text(meta.get("info_box_desc"))
    if isinstance(meta.get("description"), list):
        additional = [text(value) for value in meta["description"]]
        description = " ".join(filter(None, (description, *additional)))
    if not brand:
        explicit = re.match(r"^(ITT|Topre|Alps|IBM)\b", title, re.I)
        if explicit:
            brand = {"itt": "ITT", "topre": "Topre", "alps": "Alps", "ibm": "IBM"}[explicit[1].casefold()]
            origin = "Vendor named in the original chart or capture label"
    replacements = {
        "pta 80 Switch": "PTA 80 Switch",
        "Modded": "Holy Sky (modified)",
        "ic": "Input Club prototype",
        "itt elt18 2": "ITT ELT18, sample 2",
        "topre30g Switch": "Topre 30 gf",
        "topre45g Switch": "Topre 45 gf",
        "topre55g Switch": "Topre 55 gf",
        "cherry mx1a-11nn black Switch": "Cherry MX Black",
    }
    if graph["title"] == "Modded" and not any("Sky 63g spring" in line for line in note_lines):
        replacements.pop("Modded")
    title = replacements.get(title, replacements.get(graph["title"], title))
    if title == "Input Club":
        title = "Input Club prototype"
    if graph["source"].endswith("modelm89_1394540.html"):
        part = "1394540"  # Model number in the archived label.
    if graph["source"].endswith("Cherry MX Black.html"):
        part = "MX1A-11NN"
    if part and key(part) not in key(title):
        title += f" ({part})"
    if title.casefold() in GENERIC:
        title = f"Unidentified switch, {entry['collection'].replace('_', ' ')}"
        if date:
            title += f" ({date})"
    return {"title": title, "vendor": brand or None, "vendor_source": origin if brand else None,
            "part": part or None, "description": description or None}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    archive = args.archive.resolve(strict=True)
    if DOCS.resolve().is_relative_to(archive):
        parser.error("output must be outside the source archive")
    catalog_path = DOCS / "catalog.json"
    catalog = json.loads(catalog_path.read_text())
    parent_index = defaultdict(list)
    for path in sorted(archive.rglob("*.json")):
        if path.name.endswith("-info.json"):
            continue
        try:
            data = json.loads(path.read_text())
        except (OSError, ValueError):
            continue
        if isinstance(data, dict) and isinstance(data.get("test_name"), str):
            parent_index[path.parent].append(data)

    matched = defaultdict(list)
    untitled = []
    for entry in catalog:
        graph = json.loads((DOCS / "graphs" / (entry["id"] + ".json")).read_text())
        entry.update(identify(entry, graph, archive / entry["source"], parent_index))
        if entry["kind"] != "archived plot":
            continue
        signature = signal_keys(graph)
        if graph["title"].casefold() in GENERIC:
            untitled.append((entry, signature))
        else:
            matched[entry["collection"]].append((entry, signature))
    for entry, signature in untitled:
        matches = sorted(
            ((len(signature & candidate_signature), candidate)
             for candidate, candidate_signature in matched[entry["collection"]]),
            key=lambda item: item[0], reverse=True,
        )
        if matches and matches[0][0] >= 2 and (len(matches) == 1 or matches[0][0] > matches[1][0]):
            count, candidate = matches[0]
            entry.update({key: candidate[key] for key in ("title", "vendor", "part")})
            entry["title"] += " · alternate archived plot"
            entry["vendor_source"] = candidate["vendor_source"]
            entry["description"] = f"Identified by {count} matching force traces in {candidate['source']}."
    catalog.sort(key=lambda entry: (entry["collection"].casefold(), entry["title"].casefold(), entry["source"]))
    dump(catalog_path, catalog)
    print(f"Enriched {len(catalog)} graphs. {sum(bool(entry['vendor']) for entry in catalog)} attributed vendors.")


if __name__ == "__main__":
    main()
