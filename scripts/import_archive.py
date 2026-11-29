#!/usr/bin/env python3
"""Import historical plots and gauge recordings without writing to the archive."""
import argparse
import gzip
import hashlib
import html
import json
import math
import re
import subprocess
from collections import Counter
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
TICK_MM = 25.4 / 2560
DATA = re.compile(rb"^ForceCurve(DataPoint|CalibrationPoint)\(")
FIELD = re.compile(rb"(?:\(|, )(distance|force_adc|direction)=(\d+)")
TAG = re.compile(r"<[^>]*>")


def text(value):
    if isinstance(value, dict):
        value = value.get("text", "")
    return TAG.sub("", str(value or "")).strip()


def annotation_lines(value):
    # Old Plotly exports use both <br> and </br> for visual breaks.
    value = re.sub(r"<\s*/?\s*br\s*/?\s*>", "\n", str(value or ""), flags=re.I)
    value = html.unescape(TAG.sub("", value))
    value = re.sub(r"haata\s*@\s*input\.club", "haata@kiibohd.com", value, flags=re.I)
    return [line.strip() for line in value.splitlines() if line.strip()]


def axis(layout, key, default):
    value = layout.get(key, {})
    result = {"title": text(value.get("title")) or default}
    limits = value.get("range")
    if isinstance(limits, list) and len(limits) == 2 and all(isinstance(x, (int, float)) for x in limits):
        result["range"] = limits
    return result


def archived_plot(path):
    source = path.read_text(encoding="utf-8")
    marker = "Plotly.newPlot("
    start = source.rfind(marker)
    if start == -1:
        raise ValueError("missing Plotly call")
    args = source[start + len(marker):]
    first = re.match(r"""\s*(['"])[^'"]*\1\s*,\s*""", args)
    if first is None:
        raise ValueError("unexpected Plotly target")
    decoder = json.JSONDecoder()
    traces, end = decoder.raw_decode(args[first.end():])
    layout, _ = decoder.raw_decode(args[first.end() + end:].lstrip()[1:].lstrip())
    output = []
    for trace in traces:
        x, y = trace.get("x"), trace.get("y")
        if not isinstance(x, list) or not isinstance(y, list) or len(x) != len(y):
            raise ValueError("unpaired archived coordinates")
        if any(value is not None and not isinstance(value, (int, float)) for value in x + y):
            raise ValueError("non-numeric archived coordinates")
        row = {
            "name": text(trace.get("name")),
            "x": x, "y": y,
            "mode": trace.get("mode", "lines"),
            "axis": trace.get("yaxis", "y"),
            "visible": trace.get("visible", True),
            "dash": trace.get("line", {}).get("dash", "solid"),
        }
        output.append(row)
    annotations = []
    credits = []
    for annotation in layout.get("annotations", []):
        lines = annotation_lines(annotation.get("text"))
        if any(re.search(r"\bhaata\b", line, flags=re.I) or line == "@input.club" for line in lines):
            credits.extend(line for line in lines if line != "@input.club")
            continue
        x, y = annotation.get("x"), annotation.get("y")
        if isinstance(x, (int, float)) and isinstance(y, (int, float)):
            annotations.append({"x": x, "y": y, "text": "\n".join(lines),
                                "ax": annotation.get("ax", 0), "ay": annotation.get("ay", -32),
                                "xref": annotation.get("xref", "x"), "yref": annotation.get("yref", "y"),
                                "showarrow": annotation.get("showarrow", True)})
    return {
        "title": text(layout.get("title")) or path.stem.strip() or "Untitled archived plot",
        "kind": "archived plot",
        "xaxis": axis(layout, "xaxis", "Distance (mm)"),
        "yaxis": axis(layout, "yaxis", "Force (gf)"),
        "traces": output,
        "annotations": annotations,
        "credits": credits,
        "samples": sum(len(line["x"]) for line in output),
    }


def reduce_trace(points, goal=1800):
    if len(points) <= goal:
        return points
    stride = math.ceil(len(points) / ((goal - 2) // 4))
    reduced = [points[0]]
    for start in range(1, len(points) - 1, stride):
        end = min(start + stride, len(points) - 1)
        by_force = lambda i: points[i][1]
        keep = {start, end - 1, min(range(start, end), key=by_force),
                max(range(start, end), key=by_force)}
        reduced.extend(points[i] for i in sorted(keep))
    reduced.append(points[-1])
    return reduced


def raw_metadata(path):
    base = re.split(r"\.raw(?:\.|$)", path.name, maxsplit=1)[0]
    metadata = path.with_name(base + ".json")
    if metadata.is_file():
        try:
            data = json.loads(metadata.read_text())
            if isinstance(data, dict):
                return base, data
        except (UnicodeError, ValueError):
            pass
    return base, {}


def measurement_date(path, graph):
    if graph["kind"] == "archived plot":
        candidates = graph.get("credits", [])
        source = "First standalone date printed on the archived plot"
    else:
        _, metadata = raw_metadata(path)
        candidates = [metadata.get("created")]
        source = "Creation date in the capture's companion metadata"
    for candidate in candidates:
        if not isinstance(candidate, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", candidate):
            continue
        try:
            return {"measured_on": date.fromisoformat(candidate).isoformat(), "date_source": source}
        except ValueError:
            continue
    return {"measured_on": None, "date_source": None}


def raw_plot(path):
    digest = hashlib.sha256()
    segments = []
    calibration = []
    samples = 0
    skipped = 0
    motion = None
    complete = 0
    with gzip.open(path, "rb") as raw:
        for line in raw:
            digest.update(line)
            if line.strip() in {b"Starting Test/Calibration", b"Next Test Starting", b"Test Complete"}:
                motion = None
                complete += line.strip() == b"Test Complete"
                continue
            match = DATA.match(line)
            if not match:
                continue
            fields = {key: int(value) for key, value in FIELD.findall(line)}
            if b"distance" not in fields or b"force_adc" not in fields:
                skipped += 1
                continue
            point = (fields[b"distance"], fields[b"force_adc"])
            if match[1] == b"CalibrationPoint":
                calibration.append(point)
                continue
            direction = fields.get(b"direction")
            if direction not in (1, 2):
                skipped += 1
                continue
            if direction != motion:
                segments.append((direction, []))
                motion = direction
            segments[-1][1].append(point)
            samples += 1
    if not samples and not calibration:
        raise ValueError("no recognized force records")
    traces = []
    origin = None
    press = 0
    orphan = 0

    def add(name, points, reference, dash, visible=True):
        points = reduce_trace(points)
        traces.append({"name": name, "x": [round((reference - z) * TICK_MM, 6) for z, _ in points],
                       "y": [force for _, force in points], "mode": "lines+markers" if len(points) == 1 else "lines",
                       "axis": "y", "dash": dash, "visible": visible})

    for direction, points in segments:
        if direction == 2:
            press += 1
            origin = points[0][0]
            add(f"Press {press}", points, origin, "solid")
        else:
            if origin is None:
                orphan += 1
                add(f"Release without press {orphan}", points, max(z for z, _ in points), "dash")
            else:
                add(f"Release {press}", points, origin, "dash")
    if calibration:
        add("Calibration ADC", calibration, calibration[0][0], "dot", "legendonly" if samples else True)
    base, metadata = raw_metadata(path)
    name = " ".join(filter(None, (text(metadata.get("vendor")), text(metadata.get("popular_name")))))
    title = name or text(metadata.get("test_name")) or base.replace("_", " ")
    kind = "raw revision" if path.name.endswith(".old.gz") else "raw recording"
    return {
        "title": title, "kind": kind,
        "xaxis": {"title": "Displacement (mm, nominal)"},
        "yaxis": {"title": "Force sensor (ADC counts)"},
        "traces": traces, "annotations": [],
        "samples": samples + len(calibration), "skipped_samples": skipped,
        "calibration_samples": len(calibration), "complete_runs": complete,
        "content_sha256": digest.hexdigest(),
    }


def dump(path, data):
    path.write_text(json.dumps(data, ensure_ascii=True, separators=(",", ":"), allow_nan=False) + "\n")


def commit(paths, subject, body):
    subprocess.run(["git", "add", "--", *[str(path.relative_to(ROOT)) for path in paths]], cwd=ROOT, check=True)
    subprocess.run(["git", "commit", "--quiet", "-m", subject, "-m", body], cwd=ROOT, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--commit", action="store_true", help="commit each graph, then commit its catalog")
    args = parser.parse_args()
    source = args.archive.resolve(strict=True)
    if ROOT.is_relative_to(source):
        parser.error("the output repository must be outside the input archive")
    catalog, duplicates, failures = [], [], []
    raw_seen = {}
    files = sorted(path for path in source.rglob("*") if path.suffix in {".html", ".gz"} and path.is_file())
    for index, path in enumerate(files, 1):
        relative = path.relative_to(source).as_posix()
        try:
            data = archived_plot(path) if path.suffix == ".html" else raw_plot(path)
            if not data["traces"] or not any(trace["x"] for trace in data["traces"]):
                raise ValueError("plot has no samples")
            # Validate before adding a catalog entry or writing a graph.
            json.dumps(data, allow_nan=False)
        except (OSError, ValueError, IndexError, AttributeError) as error:
            failures.append({"source": relative, "reason": str(error)})
            continue
        identifier = hashlib.sha256(relative.encode()).hexdigest()[:16]
        key = data.get("content_sha256")
        if key and key in raw_seen:
            duplicates.append({"source": relative, "graph": raw_seen[key]})
            continue
        if key:
            raw_seen[key] = identifier
        data.update({"source": relative, "collection": relative.split("/")[0], "id": identifier})
        filename = DOCS / "graphs" / (identifier + ".json")
        dump(filename, data)
        catalog.append({field: data[field] for field in ("id", "title", "source", "collection", "kind", "samples")}
                       | {"traces": len(data["traces"])} | measurement_date(path, data))
        if args.commit:
            detail = f"Archive source: {relative}\n\n{len(data['traces'])} traces; {data['samples']:,} source samples."
            if key:
                detail += (f" {data['calibration_samples']:,} calibration records; {data['skipped_samples']:,} skipped motion records."
                           f"\nPreserve ADC counts and nominal travel, retaining first, last and force-extreme display points."
                           f"\nUncompressed SHA-256: {key}")
            else:
                detail += "\nPreserve the archived plotted coordinates, axes, annotations, and initial trace visibility."
            commit([filename], f"data(curves): add {text(data['title'])} ({data['kind']})", detail)
        if index % 25 == 0:
            print(f"{index}/{len(files)} files checked, {len(catalog)} graphs", flush=True)
    catalog.sort(key=lambda item: (item["collection"].casefold(), item["title"].casefold(), item["source"]))
    catalog_path, audit_path = DOCS / "catalog.json", ROOT / "IMPORT_REPORT.json"
    dump(catalog_path, catalog)
    dump(audit_path, {"source_files": len(files), "graphs_by_kind": dict(Counter(item["kind"] for item in catalog)),
                      "duplicate_raw_recordings": duplicates, "unimported": failures})
    if args.commit:
        commit([catalog_path, audit_path], "data(curves): index the archive and report import coverage",
               f"Index {len(catalog)} individually committed graphs. Report {len(duplicates)} exact raw duplicates and {len(failures)} inputs requiring review.")
    print(f"Imported {len(catalog)} graphs; {len(duplicates)} duplicates; {len(failures)} requiring review.", flush=True)


if __name__ == "__main__":
    main()
