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

function defaultForceRange(graph, working) {
  if (graph.kind === "archived plot" && graph.yaxis.range?.length === 2) {
    const [lower, upper] = graph.yaxis.range;
    if (upper > lower) return [Math.min(lower, 0), Math.min(upper, forceCeiling)];
  }

  working ??= strokeView(graph);
  const levels = [];
  for (const [index, trace] of graph.traces.entries()) {
    if (trace.visible === false || trace.visible === "legendonly" ||
        !/\b(?:press|release)(?: \d+)?$/i.test(trace.name)) {
      continue;
    }
    const x = working.coordinates[index];
    const travel = x.reduce((max, value) => Number.isFinite(value) ? Math.max(max, value) : max, 0);
    if (travel === 0) continue;
    // Use the working stroke to set the default scale. Force at the
    // mechanical stop is preserved and can be inspected by zooming out.
    const workingForce = traceForce(graph, trace)
      .filter((force, index) => Number.isFinite(force) && Number.isFinite(x[index]) &&
        x[index] >= 0 && x[index] <= .8 * travel)
      .sort((a, b) => a - b);
    if (workingForce.length) levels.push(workingForce[Math.floor(.75 * (workingForce.length - 1))]);
  }
  levels.sort((a, b) => a - b);
  const workingLevel = levels[Math.floor(.75 * levels.length)] ?? 0;
  const top = Math.ceil(workingLevel * 1.15 / 25) * 25;
  return [0, Math.min(forceCeiling, Math.max(defaultForceTop, top))];
}


const contactBin = .05;
const contactForce = 5;
const maximumPlottedForce = 600;

// Older plots are often too sparse for spatial bins. Use a sustained
// rise in acquisition order, walking the release backwards when unmatched.
function recordedContact(trace, gain, reverse) {
  const samples = trace.x.map((x, i) => [x, Number.isFinite(trace.y?.[i]) ? trace.y[i] / gain : NaN])
    .filter(([x, force]) => Number.isFinite(x) && Number.isFinite(force));
  if (reverse) samples.reverse();
  const index = samples.findIndex(([, force], i) => force >= contactForce &&
    samples.slice(i, i + 4).filter(([, value]) => value >= contactForce).length >= 3);
  return index < 0 ? null : samples[index][0];
}

function plottedForce(graph, trace, coordinates, contact, reversed) {
  return traceForce(graph, trace).map((force, i) => {
    const x = coordinates[i];
    const beforeContact = contact !== null && (reversed ? x > contact + 1e-9 : x < contact - 1e-9);
    return !Number.isFinite(x) || !Number.isFinite(force) || beforeContact || force > maximumPlottedForce
      ? null : force;
  });
}

function findContact(trace, gain = pressCountsPerGf, requireUnloaded = false) {
  const bins = new Map();
  for (let i = 0; i < trace.x.length; i++) {
    const x = trace.x[i];
    const adc = trace.y?.[i];
    if (!Number.isFinite(x) || !Number.isFinite(adc)) continue;
    const index = Math.floor(x / contactBin);
    const count = bins.get(index) ?? {samples: 0, loaded: 0};
    count.samples++;
    if (adc / gain >= contactForce) count.loaded++;
    bins.set(index, count);
  }
  const loaded = new Set([...bins].filter(([, count]) => count.loaded * 2 > count.samples)
    .map(([index]) => index));
  const start = [...loaded].sort((a, b) => a - b).find(index =>
    [0, 1, 2, 3].filter(offset => loaded.has(index + offset)).length >= 3);
  if (start === undefined || (requireUnloaded &&
      [...bins.keys()].filter(index => index < start && !loaded.has(index)).length < 3)) return null;
  return start * contactBin;
}

function strokeView(graph) {
  const archivedRange = graph.xaxis?.range;
  const reversed = archivedRange?.[0] > archivedRange?.[1];
  const strokes = graph.traces.map(trace => {
    const match = trace.name?.match(/^(?:(.*?)\s+)?(press|release)(?:\s+(\d+))?$/i);
    if (!match) return null;
    const [, series = "", direction, cycle = ""] = match;
    const key = JSON.stringify([trace.axis ?? "y", series.toLowerCase(), cycle]);
    // Segments are stored in acquisition order. The stand can travel
    // deeper after the release command, so the deepest sample can occur
    // well after the handoff between the two recorded branches.
    const press = direction.toLowerCase() === "press";
    const handoff = press ? trace.x.findLast(Number.isFinite) : trace.x.find(Number.isFinite);
    return {key, press, handoff};
  });

  const presses = new Map();
  for (const [index, stroke] of strokes.entries()) {
    if (!stroke?.press || graph.traces[index].x.length < 2 || presses.has(stroke.key)) continue;
    presses.set(stroke.key, {
      handoff: stroke.handoff,
      contact: graph.kind === "archived plot" ? null : findContact(graph.traces[index]),
      recordedContact: graph.kind === "archived plot" ? recordedContact(graph.traces[index], 1, false) : null,
    });
  }

  const strokeKeys = strokes.map(stroke => stroke?.key);
  let first = Infinity;
  let last = -Infinity;
  let contactAligned = false;
  let releaseAligned = false;
  let contactMatched = false;
  const cutoffs = [];
  const forces = [];
  const coordinates = graph.traces.map((trace, index) => {
    const stroke = strokes[index];
    const press = stroke && presses.get(stroke.key);
    let offset = press?.contact ?? 0;
    let scale = 1;
    if (press?.contact !== null && press?.contact !== undefined) contactAligned = true;
    if (press && !stroke.press && trace.x.length > 1 && Number.isFinite(press.handoff) && Number.isFinite(stroke.handoff)) {
      const shift = stroke.handoff - press.handoff;
      if (Math.abs(shift) > 1e-9) {
        offset += shift;
        releaseAligned = true;
      }
      if (press.contact !== null) {
        const releaseContact = findContact(trace, releaseCountsPerGf, true);
        if (releaseContact !== null) {
          const pressSpan = press.handoff - press.contact;
          const releaseSpan = stroke.handoff - releaseContact;
          const factor = pressSpan / releaseSpan;
          // An unloaded tail and comparable strokes support matching both
          // anchors. Leave ambiguous or incomplete releases at handoff only.
          if (pressSpan >= .5 && factor >= .8 && factor <= 1.2 &&
              Math.abs(pressSpan - releaseSpan) >= contactBin) {
            scale = factor;
            offset = releaseContact;
            contactMatched = true;
          }
        }
      }
    }
    const x = offset === 0 && scale === 1 ? trace.x
      : trace.x.map(value => Number.isFinite(value) ? (value - offset) * scale : value);
    const release = /\brelease\b/i.test(trace.name ?? "");
    const gain = graph.kind === "archived plot" ? 1 : (release ? releaseCountsPerGf : pressCountsPerGf);
    const isStroke = stroke || /^release without press\b/i.test(trace.name ?? "");
    const contact = press?.contact !== null && press?.contact !== undefined
      ? 0
      : press?.recordedContact ?? (isStroke ? recordedContact({...trace, x}, gain, release) : null);
    cutoffs.push(contact);
    const force = trace.y ? plottedForce(graph, trace, x, contact, reversed) : [];
    forces.push(force);
    if (isStroke && trace.x.length > 1 && trace.visible !== false && trace.visible !== "legendonly") {
      for (const [i, value] of x.entries()) {
        if (Number.isFinite(force[i]) && Number.isFinite(value)) {
          first = Math.min(first, value);
          last = Math.max(last, value);
        }
      }
    }
    return x;
  });

  const left = Math.min(0, first);
  const right = Number.isFinite(last) ? Math.max(.8, Math.ceil((last + .05) * 4) / 4) : 4.5;
  let range = [left - .2, right];
  if (graph.kind === "archived plot" && archivedRange?.length === 2) {
    const [low, high] = [...archivedRange].sort((a, b) => a - b);
    range = [Math.min(low, first), Math.max(high, last)];
  }
  if (reversed) range.reverse();
  return {coordinates, forces, range, strokeKeys, cutoffs, reversed,
    aligned: contactAligned || releaseAligned || contactMatched, contactAligned, releaseAligned, contactMatched};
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
  const dataPath = `graphs/${id}.json`;
  const [response, catalogResponse] = await Promise.all([
    fetch(dataPath), fetch("catalog.json"),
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
  const pairColors = new Map();
  const maskedX = (x, index) => x.map((value, i) => working.forces[index][i] === null ? null : value);
  const traces = graph.traces.map((trace, index) => {
    const placeholder = estimated && /^press \d+$/i.test(trace.name) &&
      trace.x.length === 1 && trace.x[0] === 0;
    const key = working.strokeKeys[index] ?? index;
    if (!placeholder && !pairColors.has(key)) pairColors.set(key, colors[pairColors.size % colors.length]);
    const color = pairColors.get(key) ?? colors[0];
    return {type: "scatter", x: maskedX(working.coordinates[index], index),
      y: working.forces[index],
      connectgaps: false, mode: trace.mode,
      name: escape(trace.name || `Trace ${index + 1}`), visible: placeholder ? false : trace.visible, showlegend: !placeholder, yaxis: trace.axis,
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
  const workingForceRange = defaultForceRange(graph, working);
  const contactLine = {type: "line", x0: 0, x1: 0, y0: 0, y1: 1, yref: "paper",
    layer: "below", line: {color: "#81bbd7", dash: "dot", width: 1}};
  const workingShapes = working.contactAligned ? [contactLine] : [];
  const permalink = `https://kiibohd.github.io/force-curves/graph.html?id=${id}`;
  const email = "haata@kiibohd.com";
  // Keep the chart header readable at phone widths and in standalone images.
  const titleLines = title.match(/.{1,34}(?:\s|$)|\S+/g).map(line => escape(line.trim()));
  const sourceFile = graph.source.split("/").pop();
  const sourceLines = `Source file: ${sourceFile}`.match(/.{1,43}/g).map(escape);
  const measured = entry?.measured_on ? `Measured ${entry.measured_on}` : "Measurement date unrecorded";
  const attribution = {
    xref: "paper", yref: "paper", x: 0, y: 1, xshift: -43, yshift: 10,
    xanchor: "left", yanchor: "bottom", align: "left", showarrow: false,
    text: `<span style="font-size:15px;color:#f6f6f6"><b>${titleLines.join("<br>")}</b></span><br>` +
      `${escape(measured)}<br>${sourceLines.join("<br>")}<br>` +
      `<a href="${permalink}">${permalink.replace("https://", "")}</a><br>` +
      `<a href="mailto:${email}">${email}</a>`,
    font: {size: 10, color: "#b6dff2"},
  };
  const layout = {height: 500, margin: {l: 65, r: 20, t: 94 + 17 * (titleLines.length - 1) + 13 * (sourceLines.length - 1), b: 115},
    paper_bgcolor: "#2d2d2d", plot_bgcolor: "#252525", font: {family: "Source Sans Pro, system-ui, sans-serif", color: "#f6f6f6"},
    xaxis: axis({
      title: working.contactAligned ? "Displacement from contact (mm, nominal)" : graph.xaxis.title,
      range: working.range,
    }),
    yaxis: axis({title: estimated ? "Force (gf, estimated)" : "Force (gf)", range: workingForceRange}),
    shapes: workingShapes,
    hovermode: "closest",
    annotations: [...graph.annotations.map(item => ({...item, text: escape(item.text).replace(/\n/g, "<br>")})), attribution],
    legend: {orientation: "h", y: -.2}};
  await Plotly.newPlot(plot, traces, layout, {responsive: true, scrollZoom: true, displaylogo: false,
    modeBarButtonsToRemove: ["sendDataToCloud"]});
  const note = document.getElementById("note");
  note.textContent = estimated
    ? "Force estimated using the legacy gauge conversion. Hover for original ADC counts. Use the legend to compare traces or zoom out to inspect bottom-out peaks."
    : "Archived force in gf. Use the legend to compare traces or zoom out to inspect peaks beyond the initial scale.";
  note.textContent += " Plotted strokes exclude unloaded approach and samples above 600 gf.";
  const status = document.getElementById("status");
  if (working.contactAligned) note.textContent += " The dotted line at 0 mm marks estimated press contact.";
  if (working.releaseAligned || working.contactMatched) note.textContent += " Matched releases join the press at the recorded handoff.";
  if (working.contactMatched) note.textContent += " Where both contact points can be estimated, release travel is normalized to match the press at contact as well.";
  const travel = document.getElementById("travel");
  let fullTravel = false;
  travel.onclick = async () => {
    travel.disabled = true;
    const nextFull = !fullTravel;
    try {
      if (working.aligned) {
        await Plotly.restyle(plot, {x: (nextFull ? graph.traces.map(trace => trace.x) : working.coordinates).map(maskedX)});
      }
      const reversed = working.range[0] > working.range[1];
      await Plotly.relayout(plot, nextFull
        ? {"xaxis.autorange": reversed ? "reversed" : true, "xaxis.title.text": graph.xaxis.title, shapes: []}
        : {"xaxis.autorange": false, "xaxis.range": working.range, shapes: workingShapes,
          "xaxis.title.text": working.contactAligned ? "Displacement from contact (mm, nominal)" : graph.xaxis.title});
      fullTravel = nextFull;
      travel.textContent = fullTravel ? "Show working stroke" : "Show original travel coordinates";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      travel.disabled = false;
    }
  };
  const forceRange = document.getElementById("force-range");
  let fullForce = false;
  forceRange.onclick = async () => {
    forceRange.disabled = true;
    try {
      await Plotly.relayout(plot, fullForce
        ? {"yaxis.autorange": false, "yaxis.range": workingForceRange}
        : {"yaxis.autorange": true});
      fullForce = !fullForce;
      forceRange.textContent = fullForce ? "Restore working force range" : "Show full plotted force range";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      forceRange.disabled = false;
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
  const rawData = document.getElementById("raw-data");
  if (rawData) {
    rawData.onclick = () => {
      const link = document.createElement("a");
      link.href = dataPath;
      link.download = `force-${id}-raw.json`;
      link.click();
    };
    rawData.hidden = false;
  }
  document.getElementById("actions").hidden = false;
}

if (typeof document !== "undefined") {
  main().catch(error => { document.getElementById("status").textContent = error.message; });
}
if (typeof module !== "undefined") module.exports = {profile, traceForce, defaultForceRange, strokeView, plottedForce};
