"use strict";

const colors = ["#81bbd7", "#e8ae5a", "#92c88c", "#caacef", "#e99496", "#7cd3c5", "#d9d480", "#ed9bc8"];
const escape = value => String(value).replace(/[&<>]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character]);

// The last legacy fcv.py plotter release uses these two gains.
const pressCountsPerGf = 37.98400556328233;
const releaseCountsPerGf = pressCountsPerGf - 1.35;
const forceCeiling = 350;
const defaultForceTop = 120;

function traceForce(graph, trace) {
  if (graph.kind === "archived plot") return trace.y;
  const gain = /^release\b/i.test(trace.name) ? releaseCountsPerGf : pressCountsPerGf;
  return trace.y.map(value => value === null ? null : value / gain);
}

function defaultForceRange(graph) {
  if (graph.kind === "archived plot" && graph.yaxis.range?.length === 2) {
    const [lower, upper] = graph.yaxis.range;
    if (upper > lower) return [Math.min(lower, 0), Math.min(upper, forceCeiling)];
  }

  const levels = [];
  for (const trace of graph.traces) {
    if (trace.visible === false || trace.visible === "legendonly" || !/^(press|release)\b/i.test(trace.name)) {
      continue;
    }
    const travel = trace.x.reduce((max, value) => Number.isFinite(value) ? Math.max(max, value) : max, 0);
    if (travel === 0) continue;
    // Use the working stroke to set the default scale. Force at the
    // mechanical stop is preserved and can be inspected by zooming out.
    const workingForce = traceForce(graph, trace)
      .filter((force, index) => Number.isFinite(force) && Number.isFinite(trace.x[index]) &&
        trace.x[index] >= 0 && trace.x[index] <= .8 * travel)
      .sort((a, b) => a - b);
    if (workingForce.length) levels.push(workingForce[Math.floor(.75 * (workingForce.length - 1))]);
  }
  levels.sort((a, b) => a - b);
  const workingLevel = levels[Math.floor(levels.length / 2)] ?? 0;
  const top = Math.ceil(workingLevel * 1.15 / 25) * 25;
  return [0, Math.min(forceCeiling, Math.max(defaultForceTop, top))];
}


const maxViewTravel = 5;
const contactBin = .05;
const contactForce = 5;

function findContact(trace) {
  const bins = new Map();
  for (let i = 0; i < trace.x.length; i++) {
    const x = trace.x[i];
    const adc = trace.y[i];
    if (!Number.isFinite(x) || !Number.isFinite(adc)) continue;
    const index = Math.floor(x / contactBin);
    const count = bins.get(index) ?? {samples: 0, loaded: 0};
    count.samples++;
    if (adc / pressCountsPerGf >= contactForce) count.loaded++;
    bins.set(index, count);
  }
  const loaded = new Set([...bins].filter(([, count]) => count.loaded * 2 > count.samples)
    .map(([index]) => index));
  const start = [...loaded].sort((a, b) => a - b).find(index =>
    [0, 1, 2, 3].filter(offset => loaded.has(index + offset)).length >= 3);
  return start === undefined ? null : start * contactBin;
}

function strokeView(graph) {
  const archivedRange = graph.xaxis.range;
  if (graph.kind === "archived plot" && archivedRange?.length === 2 &&
      Math.abs(archivedRange[1] - archivedRange[0]) <= maxViewTravel) {
    return {coordinates: graph.traces.map(trace => trace.x), range: archivedRange, aligned: false};
  }

  const contacts = new Map();
  if (graph.kind !== "archived plot") {
    for (const trace of graph.traces) {
      const match = trace.name.match(/^press (\d+)$/i);
      if (match) {
        const contact = findContact(trace);
        if (contact !== null) contacts.set(match[1], contact);
      }
    }
  }

  let furthest = 0;
  const coordinates = graph.traces.map(trace => {
    const match = trace.name.match(/^(press|release) (\d+)$/i);
    const offset = match ? contacts.get(match[2]) : undefined;
    const x = offset === undefined || offset === 0
      ? trace.x
      : trace.x.map(value => Number.isFinite(value) ? value - offset : value);
    if (match && trace.visible !== false && trace.visible !== "legendonly") {
      for (const value of x) {
        if (Number.isFinite(value)) furthest = Math.max(furthest, value);
      }
    }
    return x;
  });
  const left = -.2;
  const right = furthest > 0 ? Math.max(.8, Math.ceil((furthest + .05) * 4) / 4) : 4.5;
  const range = [left, Math.min(left + maxViewTravel, right)];
  if (archivedRange?.[0] > archivedRange?.[1]) range.reverse();
  return {coordinates, range, aligned: contacts.size > 0};
}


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
  const [response, catalogResponse] = await Promise.all([
    fetch(`graphs/${id}.json`), fetch("catalog.json"),
  ]);
  if (!response.ok) throw new Error("Graph could not be loaded.");
  const graph = await response.json();
  let entry;
  if (catalogResponse.ok) {
    const catalog = await catalogResponse.json();
    entry = catalog.find(item => item.id === id);
    if (entry?.measured_on) {
      const measurement = document.getElementById("measurement");
      const date = document.createElement("time");
      date.dateTime = entry.measured_on;
      date.textContent = entry.measured_on;
      measurement.append("Measured ", date, ` · ${entry.date_source}`);
      measurement.hidden = false;
    }
  }
  const title = entry?.title ?? graph.title;
  document.title = `${title} · Force Curve Archive`;
  document.getElementById("title").textContent = title;
  if (entry) {
    const details = document.getElementById("model-details");
    const vendor = entry.vendor ? `Vendor: ${entry.vendor}` : "Vendor not recorded";
    details.textContent = [vendor, entry.part ? `Part: ${entry.part}` : ""].filter(Boolean).join(" · ");
    if (entry.vendor_source) details.title = entry.vendor_source;
    details.hidden = false;
  }
  document.getElementById("kind").textContent = graph.kind;
  document.getElementById("source").textContent = graph.source;
  const lines = [...new Set([...(graph.credits || []), entry?.description].filter(Boolean))];
  if (lines.length) {
    const items = lines.map(line => {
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
  const estimated = graph.kind !== "archived plot";
  const working = strokeView(graph);
  const traces = graph.traces.map((trace, index) => {
    const color = colors[Math.floor(index / 2) % colors.length];
    return {type: "scatter", x: working.coordinates[index], y: traceForce(graph, trace), mode: trace.mode,
      name: escape(trace.name || `Trace ${index + 1}`), visible: trace.visible, yaxis: trace.axis,
      line: {color, dash: trace.dash === "solid" && /^release/i.test(trace.name) ? "dash" : trace.dash, width: 2},
      marker: {color, size: 5},
      customdata: estimated ? trace.y : undefined,
      hovertemplate: estimated
        ? "%{x:.3f} mm<br>%{y:.2f} gf (estimated)<br>%{customdata} ADC counts<extra>%{fullData.name}</extra>"
        : "%{x:.3f} mm<br>%{y:.2f} gf<extra>%{fullData.name}</extra>"};
  });
  await document.fonts.load('400 14px "Source Sans Pro"');
  const axis = value => ({title: {text: escape(value.title)}, range: value.range,
    gridcolor: "#424242", zerolinecolor: "#777", automargin: true});
  const layout = {height: 500, margin: {l: 65, r: 20, t: 18, b: 115},
    paper_bgcolor: "#2d2d2d", plot_bgcolor: "#252525", font: {family: "Source Sans Pro, system-ui, sans-serif", color: "#f6f6f6"},
    xaxis: axis({
      title: working.aligned ? "Displacement from contact (mm, nominal)" : graph.xaxis.title,
      range: working.range,
    }),
    yaxis: axis({title: estimated ? "Force (gf, estimated)" : "Force (gf)", range: defaultForceRange(graph)}),
    hovermode: "closest",
    annotations: graph.annotations.map(item => ({...item, text: escape(item.text).replace(/\n/g, "<br>")})),
    legend: {orientation: "h", y: -.2}};
  await Plotly.newPlot(plot, traces, layout, {responsive: true, scrollZoom: true, displaylogo: false,
    modeBarButtonsToRemove: ["sendDataToCloud"]});
  const note = document.getElementById("note");
  note.textContent = estimated
    ? "Force estimated using the legacy gauge conversion. Hover for original ADC counts. Use the legend to compare traces or zoom out to inspect bottom-out peaks."
    : "Archived force in gf. Use the legend to compare traces or zoom out to inspect peaks beyond the initial scale.";
  const status = document.getElementById("status");
  if (working.aligned) note.textContent += " The working view aligns each press and release at estimated contact.";
  const travel = document.getElementById("travel");
  let fullTravel = false;
  travel.onclick = async () => {
    travel.disabled = true;
    const nextFull = !fullTravel;
    try {
      if (working.aligned) {
        await Plotly.restyle(plot, {x: nextFull ? graph.traces.map(trace => trace.x) : working.coordinates});
      }
      const reversed = working.range[0] > working.range[1];
      await Plotly.relayout(plot, nextFull
        ? {"xaxis.autorange": reversed ? "reversed" : true, "xaxis.title.text": graph.xaxis.title}
        : {"xaxis.autorange": false, "xaxis.range": working.range,
          "xaxis.title.text": working.aligned ? "Displacement from contact (mm, nominal)" : graph.xaxis.title});
      fullTravel = nextFull;
      travel.textContent = fullTravel ? "Show working stroke" : "Show full recorded travel";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      travel.disabled = false;
    }
  };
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
if (typeof module !== "undefined") module.exports = {profile, traceForce, defaultForceRange, strokeView};
