const assert = require("node:assert/strict");
const fs = require("node:fs");
const {test} = require("node:test");
const {strokeView, plottedForce} = require("../docs/assets/graph.js");

test("aligns a press and release after long unloaded travel and ignores a force spike", () => {
  const x = [0, .05, .10, 2, 4, 7.01, 7.06, 7.11, 7.16, 9, 11];
  const press = {name: "Press 1", x, y: [0, 400, 0, 1, 1, 390, 420, 430, 450, 780, 1500]};
  const release = {name: "Release 1", x: [11, 7, 0]};
  const result = strokeView({kind: "raw recording", xaxis: {}, traces: [press, release]});
  assert.equal(result.aligned, true);
  assert.ok(Math.abs(result.coordinates[0][5]) < .02);
  assert.equal(result.coordinates[1][1], 0);
  assert.equal(press.x[5], 7.01);
  assert.ok(result.range[0] < 0 && result.range[1] >= 4);
  assert.ok(result.range[1] >= Math.max(...result.coordinates[0]));
});

test("retains archived asymmetric and reversed axis bounds", () => {
  const x = [0, 3, 5];
  const result = strokeView({kind: "archived plot", xaxis: {range: [5, 0]}, traces: [{x}]});
  assert.deepEqual(result.range, [5, 0]);
  assert.equal(result.coordinates[0], x);
  assert.equal(result.aligned, false);
});

test("joins archived cycles at the recorded handoff without stretching either branch", () => {
  const press = {name: "Press 1", x: [0, 2, 4], y: [0, 40, 120]};
  const release = {name: "Release 1", x: [4.5, 2.5, .5], y: [150, 30, 0]};
  const unmatched = {name: "Release 2", x: [4.7, 2.7, .7]};
  const view = strokeView({
    kind: "archived plot", xaxis: {range: [0, 5]}, traces: [press, release, unmatched],
  });
  assert.equal(view.releaseAligned, true);
  assert.equal(view.contactAligned, false);
  assert.deepEqual(view.coordinates, [press.x, [4, 2, 0], unmatched.x]);
  assert.deepEqual(release.x, [4.5, 2.5, .5]);
  assert.deepEqual(release.y, [150, 30, 0]);
});

test("matches each signal on reversed legacy plots and leaves their press coordinates intact", () => {
  const traces = [
    {name: "RS232 (Cal) Press", x: [8, 4, 0]},
    {name: "Analog (Cal) Press", x: [7, 4, -.5]},
    {name: "Analog (Cal) Release", x: [12, 14, 18]},
    {name: "RS232 (Cal) Release", x: [1, 3, 7]},
  ];
  const view = strokeView({kind: "archived plot", xaxis: {range: [5, 0]}, traces});
  assert.deepEqual(view.range, [5, 0]);
  assert.deepEqual(view.coordinates, [traces[0].x, traces[1].x, [-.5, 1.5, 5.5], [0, 2, 6]]);
});

test("Topre 30g aligns both ends of travel and retains overtravel", () => {
  const graph = require("../docs/graphs/1cd3ce468cbad5dd.json");
  const view = strokeView(graph);
  const [press, release] = view.coordinates;
  assert.equal(press.at(-1), release[0]);
  assert.ok(Math.max(...release) - press.at(-1) > .2);
  assert.ok(view.range[1] >= Math.max(...release));
  assert.equal(view.contactMatched, true);
  for (const [index, trace] of graph.traces.entries()) {
    if (!trace.name.startsWith("Release ")) continue;
    const nearContact = view.coordinates[index].findLast((x, sample) =>
      x > -.15 && trace.y[sample] >= 5 * 36.634);
    assert.ok(Math.abs(nearContact) < .06, trace.name);
  }
  assert.equal(view.contactAligned, true);
});

test("the Key Tronic latch graph shows the abrupt onset in both travel groups", () => {
  const graph = require("../docs/graphs/9622a806b5195b27.json");
  const view = strokeView(graph);
  const turnarounds = [];
  for (const [index, trace] of graph.traces.entries()) {
    if (!trace.name.startsWith("Press ") || trace.x.length < 2) continue;
    const x = view.coordinates[index];
    const onset = x.find((_, i) => trace.y[i] >= 100 * 38);
    assert.ok(Math.abs(onset) < .2, trace.name);
    const release = graph.traces.findIndex(t => t.name === trace.name.replace("Press", "Release"));
    assert.equal(view.strokeKeys[index], view.strokeKeys[release]);
    assert.equal(x.at(-1), view.coordinates[release][0]);
    turnarounds.push(x.at(-1));
  }
  assert.equal(turnarounds.length, 6);
  assert.ok(Math.max(...turnarounds) - Math.min(...turnarounds) > 2);
});

test("Cherry 01APBSW keeps the full loaded travel in its default view", () => {
  const graph = require("../docs/graphs/5fcffc30b841d68f.json");
  const view = strokeView(graph);
  assert.ok(view.range[1] >= 10);
  assert.ok(view.range[0] > -.25);
  assert.ok(view.forces[0].includes(null));
  assert.ok(view.forces[0].some((force, i) => force !== null && view.coordinates[0][i] > 9));
});

test("trims approach in either axis direction and discards force strictly above 600 gf", () => {
  const graph = {kind: "archived plot"};
  const trace = {name: "Press", y: [0, 600, 601, 30]};
  assert.deepEqual(plottedForce(graph, trace, [-1, 0, 1, 2], 0, false), [null, 600, null, 30]);
  assert.deepEqual(plottedForce(graph, trace, [2, 1, 0, -1], 1, true), [null, 600, null, 30]);
  assert.deepEqual(trace.y, [0, 600, 601, 30]);
});

test("all catalog entries cover their retained strokes and respect the force cutoff", () => {
  const catalog = JSON.parse(fs.readFileSync(new URL("../docs/catalog.json", `file://${__filename}`), "utf8"));
  let matched = 0;
  let shifted = 0;
  for (const entry of catalog) {
    const path = new URL(`../docs/graphs/${entry.id}.json`, `file://${__filename}`);
    const graph = JSON.parse(fs.readFileSync(path, "utf8"));
    const view = strokeView(graph);
    const [left, right] = [...view.range].sort((a, b) => a - b);
    assert.ok(Number.isFinite(left) && Number.isFinite(right) && right > left, entry.source);
    for (const [index, trace] of graph.traces.entries()) {
      for (const [sample, force] of view.forces[index].entries()) {
        if (force === null) continue;
        assert.ok(force <= 600, entry.source);
        const x = view.coordinates[index][sample];
        const cutoff = view.cutoffs[index];
        if (cutoff !== null) assert.ok(view.reversed ? x <= cutoff + 1e-9 : x >= cutoff - 1e-9, entry.source);
        if (trace.visible !== false && trace.visible !== "legendonly" && trace.x.length > 1 && view.strokeKeys[index]) {
          assert.ok(x >= left && x <= right, entry.source);
        }
      }
    }
    assert.ok(view.coordinates.every((x, index) => x.length === graph.traces[index].x.length), entry.source);
    shifted += Number(view.releaseAligned);
    for (const [index, trace] of graph.traces.entries()) {
      if (!/\brelease(?: \d+)?$/i.test(trace.name)) continue;
      const peer = trace.name.replace(/\brelease(?= \d+$|$)/i, "press").toLowerCase();
      const press = graph.traces.findIndex(t => t.axis === trace.axis && t.name.toLowerCase() === peer);
      if (press < 0 || trace.x.length < 2 || graph.traces[press].x.length < 2) continue;
      const pressEnd = view.coordinates[press].findLast(Number.isFinite);
      const releaseStart = view.coordinates[index].find(Number.isFinite);
      if (!Number.isFinite(pressEnd) || !Number.isFinite(releaseStart)) continue;
      assert.ok(Math.abs(pressEnd - releaseStart) < 1e-8, `${entry.source} ${trace.name}`);
      matched++;
    }

  }
  assert.ok(matched > 0);
  assert.ok(shifted > 0);
});
