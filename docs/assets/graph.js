"use strict";

const colors = ["#087d75", "#3c5fba", "#bc4a27", "#7648a0", "#606a16", "#a7356b", "#327888", "#98562a"];
const escape = value => String(value).replace(/[&<>]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character]);

function profile(trace) {
  const points = trace.x.map((x, i) => [x, trace.y[i]])
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
    .sort((a, b) => a[0] - b[0])
    .filter((point, index, all) => index === 0 || point[0] !== all[index - 1][0]);
  if (points.length < 2 || points[0][0] > 0 || points.at(-1)[0] < 4) return null;
  const rows = ["z_mm,force_gf"];
  let upper = 1;
  for (let step = 0; step < 256; step++) {
    const x = step * 4 / 255;
    while (points[upper][0] < x) upper++;
    const [left, right] = [points[upper - 1], points[upper]];
    const y = left[1] + (right[1] - left[1]) * (x - left[0]) / (right[0] - left[0]);
    rows.push(`${x.toFixed(9)},${y.toFixed(6)}`);
  }
  return rows.join("\n") + "\n";
}

async function main() {
  const id = new URLSearchParams(location.search).get("id");
  if (!/^[0-9a-f]{16}$/.test(id || "")) throw new Error("Choose a graph from the archive.");
  const response = await fetch(`graphs/${id}.json`);
  if (!response.ok) throw new Error("Graph could not be loaded.");
  const graph = await response.json();
  document.title = `${graph.title} · Force Curve Archive`;
  document.getElementById("title").textContent = graph.title;
  document.getElementById("kind").textContent = graph.kind;
  document.getElementById("source").textContent = graph.source;
  if (graph.credits?.length) {
    const items = graph.credits.map(line => {
      const item = document.createElement("li");
      if (line === "haata@kiibohd.com") {
        const link = document.createElement("a");
        link.href = "mailto:haata@kiibohd.com";
        link.textContent = line;
        item.append(link);
      } else {
        item.textContent = line;
      }
      return item;
    });
    document.getElementById("credit-lines").replaceChildren(...items);
    document.getElementById("credits").hidden = false;
  }
  const plot = document.getElementById("plot");
  const traces = graph.traces.map((trace, index) => {
    const color = colors[Math.floor(index / 2) % colors.length];
    return {type: "scatter", x: trace.x, y: trace.y, mode: trace.mode,
      name: escape(trace.name || `Trace ${index + 1}`), visible: trace.visible, yaxis: trace.axis,
      line: {color, dash: trace.dash === "solid" && /^release/i.test(trace.name) ? "dash" : trace.dash, width: 2},
      marker: {color, size: 5},
      hovertemplate: "%{x:.3f} mm<br>%{y:.2f}<extra>%{fullData.name}</extra>"};
  });
  const axis = value => ({title: {text: escape(value.title)}, range: value.range,
    gridcolor: "#e1eeea", zerolinecolor: "#a6bdb9", automargin: true});
  const layout = {height: 500, margin: {l: 65, r: 20, t: 18, b: 115},
    paper_bgcolor: "#fff", plot_bgcolor: "#fff", font: {family: "system-ui, sans-serif", color: "#18343e"},
    xaxis: axis(graph.xaxis), yaxis: axis(graph.yaxis), hovermode: "closest",
    annotations: graph.annotations.map(item => ({...item, text: escape(item.text).replace(/\n/g, "<br>")})),
    legend: {orientation: "h", y: -.2}};
  await Plotly.newPlot(plot, traces, layout, {responsive: true, scrollZoom: true, displaylogo: false});
  const note = document.getElementById("note");
  note.textContent = graph.kind === "archived plot"
    ? "Archived coordinates and units. Select legend entries to compare individual presses and releases."
    : "Raw force sensor counts. Travel uses the nominal gauge scale and each press origin. Display sampling retains force extremes. Select legend entries to compare individual traces.";
  const status = document.getElementById("status");
  for (const format of ["png", "svg"]) {
    document.getElementById(format).onclick = () => Plotly.downloadImage(plot, {
      format, filename: `force-${id}`, height: 720, width: 1100
    }).catch(error => { status.textContent = error.message; });
  }
  const select = document.getElementById("trace");
  const csv = document.getElementById("csv");
  const exports = new Map();
  if (graph.kind === "archived plot" && /\bgf\b/i.test(graph.yaxis.title)) {
    graph.traces.forEach((trace, index) => {
      if (!/^press\b/i.test(trace.name) || trace.axis !== "y") return;
      const data = profile(trace);
      if (!data) return;
      exports.set(String(index), data);
      select.add(new Option(trace.name, index));
    });
  }
  if (!exports.size) {
    document.getElementById("csv-option").hidden = true;
    csv.hidden = true;
  }
  csv.onclick = () => {
    const url = URL.createObjectURL(new Blob([exports.get(select.value)], {type: "text/csv"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = `force-${id}-press-${Number(select.value) + 1}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  document.getElementById("actions").hidden = false;
}

if (typeof document !== "undefined") {
  main().catch(error => { document.getElementById("status").textContent = error.message; });
}
if (typeof module !== "undefined") module.exports = {profile};
