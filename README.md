# Input Club Force Curve Archive

Interactive, buildless GitHub Pages site for historical Input Club force
plots and gauge recordings. Plotly is pinned and served with the site.

## View locally

Run `python3 -m http.server 8000 --directory docs` and open the address
printed by the server. Search by switch or source collection, open a graph,
sort the catalog by vendor or measurement date, and use the legend to toggle or isolate traces. Plotly provides zoom, pan,
reset and point inspection. PNG and SVG exports include the graph permalink and contact email. Use
**Download raw plot data (JSON)** for the graph's underlying samples and
metadata. The file contains the original plot coordinates and force
values before viewer alignment, with ADC counts for recordings and gf
for archived plots. Recording datasets use the archive's reduced sample
sets. Archived
press traces that cover 0–4 mm in gf can also export 256-point UForce CSVs.

The default travel view spans the retained stroke, including long-travel
switches. For raw recordings, it sets the
travel origin from estimated press contact. It also shifts matched releases
horizontally so each begins where its press trace ends. The stand can
travel farther after the release command, so the deepest sample is not
used as the alignment anchor. This applies to
raw and archived plots, including plots with reversed travel axes. Force readings are preserved. For raw cycles with a measurable unloaded
release tail and comparable stroke lengths, the working view also normalizes
release displacement between estimated contact and the handoff. Use
**Show original travel coordinates** to turn off alignment. Both views
omit unloaded approach before estimated contact and samples above 600 gf.
The raw JSON download retains the underlying samples. Profile
CSVs retain their original coordinates.

## Data provenance

`scripts/import_archive.py ARCHIVE --commit` reads historical HTML and gzip
sources. The script extracts numerical data from the archived Plotly calls
without executing the HTML. It keeps the uploaded graph's plotted values
and trace visibility. Raw plots retain the original ADC counts and a nominal 2560 ticks per
inch displacement scale. The viewer estimates gf using the historical
[force plotter's ADC gains](https://github.com/kiibohd/force/blob/f564cfc/fcv.py),
37.984 counts/gf on press and 36.634 counts/gf on release. This gives
the same nominal force scale as the legacy viewer. It is not a
per-recording calibration. The original ADC value remains available in
the hover readout. The initial y-axis generally ends at 120 gf and never
exceeds 350 gf. The initial scale uses force samples within the displayed
working stroke. Use **Show full plotted force range** to inspect retained values up to 600 gf. Long traces
retain endpoints and per-bucket force extrema in the display. Exact
uncompressed gzip duplicates share a graph and are recorded in
`IMPORT_REPORT.json`, along with any unimported files.

Regenerate display names, vendor attribution, part numbers and description
with `python3 scripts/enrich_catalog.py ARCHIVE` after importing. The catalog
uses the names attributed in companion capture metadata or the historical
vendor folders. Brands without factory information retain the archive's
attribution. Unattributed switches and community modifications appear in
the **Vendor not recorded** group. Unnamed alternate plots are matched
only when at least two exact press/release force traces identify a unique
named plot in the same source collection.

Dates come from the capture's companion `created` metadata or the first
standalone date printed on an archived plot. The viewer labels the source
of each date. File modification and archive export dates are excluded.

Each graph has its own commit. The catalog commit lists all graph IDs.
Importing never writes to the source archive.

## GitHub Pages

The [public Force Curve Archive](https://kiibohd.github.io/force-curves/) is served
from `main:/docs`. The directory is buildless and includes a `.nojekyll`
marker. It uses the kiibohd.com palette and locally hosted Source Sans Pro,
with its license in `docs/assets/`.
