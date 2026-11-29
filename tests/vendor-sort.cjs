const assert = require("node:assert/strict");
const fs = require("node:fs");
const {test} = require("node:test");
const {sortByVendor} = require("../docs/assets/catalog.js");

test("sorts vendors and title variants naturally and puts unattributed switches last", () => {
  const entries = [
    {id: "a", vendor: "Topre", title: "Topre 45 gf"},
    {id: "b", vendor: null, title: "Unidentified switch"},
    {id: "c", vendor: "Alps", title: "Model 10"},
    {id: "d", vendor: "Alps", title: "Model 2"},
  ];
  assert.deepEqual(sortByVendor(entries).map(entry => entry.id), ["d", "c", "a", "b"]);
  assert.deepEqual(entries.map(entry => entry.id), ["a", "b", "c", "d"]);
});

test("catalog preserves identifiable titles and attributes vendor names with provenance", () => {
  const catalog = JSON.parse(fs.readFileSync(new URL("../docs/catalog.json", `file://${__filename}`), "utf8"));
  assert.equal(catalog.length, 504);
  assert.equal(new Set(catalog.map(entry => entry.id)).size, 504);
  assert.ok(catalog.every(entry => entry.title && entry.title !== "Untitled archived plot"));
  assert.ok(catalog.filter(entry => entry.vendor).every(entry => entry.vendor_source));
  const cherry = catalog.find(entry => entry.source.endsWith("Cherry  MX3A-L1xx.html"));
  assert.equal(cherry.vendor, "Cherry");
  assert.match(cherry.title, /Silent Red.*MX3A-L1xx/);
  assert.ok(catalog.filter(entry => entry.title.includes("alternate archived plot")).length >= 6);
});
