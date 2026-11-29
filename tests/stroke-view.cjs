const assert = require("node:assert/strict");
const fs = require("node:fs");
const {test} = require("node:test");
const {strokeView} = require("../docs/assets/graph.js");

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
  assert.ok(result.range[1] - result.range[0] <= 5);
});

test("retains archived asymmetric and reversed axes within the travel cap", () => {
  const x = [0, 3, 5];
  const result = strokeView({kind: "archived plot", xaxis: {range: [5, 0]}, traces: [{x}]});
  assert.deepEqual(result.range, [5, 0]);
  assert.equal(result.coordinates[0], x);
  assert.equal(result.aligned, false);
});

test("all catalog entries use a travel window no wider than 5 mm", () => {
  const catalog = JSON.parse(fs.readFileSync(new URL("../docs/catalog.json", `file://${__filename}`), "utf8"));
  for (const entry of catalog) {
    const path = new URL(`../docs/graphs/${entry.id}.json`, `file://${__filename}`);
    const graph = JSON.parse(fs.readFileSync(path, "utf8"));
    const view = strokeView(graph);
    assert.ok(Math.abs(view.range[1] - view.range[0]) <= 5, entry.source);
    assert.ok(view.coordinates.every((x, index) => x.length === graph.traces[index].x.length), entry.source);
  }
});
