const assert = require("node:assert/strict");
const fs = require("node:fs");
const {test} = require("node:test");
const {defaultForceRange, traceForce} = require("../docs/assets/graph.js");

test("raw press and release use their historical gains without modifying ADC data", () => {
  const graph = {kind: "raw recording"};
  const press = {name: "Press 1", y: [0, 3798.400556328233, null]};
  const release = {name: "Release 1", y: [3663.400556328233]};
  assert.equal(traceForce(graph, press)[1].toFixed(6), "100.000000");
  assert.equal(traceForce(graph, release)[0].toFixed(6), "100.000000");
  assert.equal(traceForce(graph, press)[2], null);
  assert.equal(press.y[1], 3798.400556328233);
});

test("isolated bottom-out peaks do not raise the default scale", () => {
  const graph = {kind: "raw recording", traces: [
    {name: "Press 1", x: [0, 1, 2, 3, 4], y: [0, 1000, 2000, 3000, 50000]},
  ]};
  assert.deepEqual(defaultForceRange(graph), [0, 120]);
  assert.ok(traceForce(graph, graph.traces[0]).at(-1) > 350);
});

test("archived calibrated data is preserved and only the view is capped", () => {
  const graph = {kind: "archived plot", yaxis: {range: [0, 500]}};
  const trace = {y: [1, 54, 600]};
  assert.deepEqual(defaultForceRange(graph), [0, 350]);
  assert.deepEqual(traceForce(graph, trace), [1, 54, 600]);
});

test("the Key Tronic latch graph scales from its loaded strokes", () => {
  const graph = require("../docs/graphs/9622a806b5195b27.json");
  assert.deepEqual(defaultForceRange(graph), [0, 350]);
});

test("all catalog entries have a valid default range within the cap", () => {
  const catalog = JSON.parse(fs.readFileSync(new URL("../docs/catalog.json", `file://${__filename}`), "utf8"));
  for (const entry of catalog) {
    const path = new URL(`../docs/graphs/${entry.id}.json`, `file://${__filename}`);
    const graph = JSON.parse(fs.readFileSync(path, "utf8"));
    const [low, high] = defaultForceRange(graph);
    assert.ok(Number.isFinite(low) && low < high && high <= 350, entry.source);
  }
});
