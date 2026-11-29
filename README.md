# Input Club Force Curve Archive

Interactive, buildless GitHub Pages site for historical Input Club force
plots and gauge recordings. Plotly is pinned and served with the site.

## View locally

Run `python3 -m http.server 8000 --directory docs` and open the address
printed by the server. Search by switch or source collection, open a graph,
and use the legend to toggle or isolate traces. Plotly provides zoom, pan,
reset and point inspection. Each graph can download PNG and SVG. Archived
press traces that cover 0–4 mm in gf can also export 256-point UForce CSVs.

## Data provenance

`scripts/import_archive.py ARCHIVE --commit` reads historical HTML and gzip
sources. The script extracts numerical data from the archived Plotly calls
without executing the HTML. It keeps the uploaded graph's plotted values
and trace visibility. Raw plots use ADC counts and a nominal 2560 ticks
per inch displacement scale. They are suitable for comparisons within a
capture. Raw graphs do not imply a calibrated gf measurement. Long traces
retain endpoints and per-bucket force extrema in the display. Exact
uncompressed gzip duplicates share a graph and are recorded in
`IMPORT_REPORT.json`, along with any unimported files.

Each graph has its own commit. The catalog commit lists all graph IDs.
Importing never writes to the source archive.

## Private GitHub Pages

The static site is in `docs/` with a `.nojekyll` marker. The intended Pages
source is `main` and `/docs`. Keep the repository private and enable Pages
only with private site access. GitHub Enterprise Cloud is required for
[private Pages publishing](https://docs.github.com/en/enterprise-cloud@latest/pages/getting-started-with-github-pages/about-privately-published-github-pages-sites).
