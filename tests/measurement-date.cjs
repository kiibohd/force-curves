const assert = require("node:assert/strict");
const {test} = require("node:test");
const {sortByDate} = require("../docs/assets/catalog.js");

test("sorts dates in both directions, preserves ties, and puts unknown dates last", () => {
  const entries = [
    {id: "a", measured_on: "2018-05-03"},
    {id: "b", measured_on: null},
    {id: "c", measured_on: "2016-05-03"},
    {id: "d", measured_on: "2018-05-03"},
  ];
  assert.deepEqual(sortByDate(entries, "newest").map(entry => entry.id), ["a", "d", "c", "b"]);
  assert.deepEqual(sortByDate(entries, "oldest").map(entry => entry.id), ["c", "a", "d", "b"]);
  assert.deepEqual(entries.map(entry => entry.id), ["a", "b", "c", "d"]);
});
