"use strict";

function sortByDate(entries, order) {
  if (order !== "newest" && order !== "oldest") return entries;
  return [...entries].sort((a, b) => {
    if (!a.measured_on || !b.measured_on) return Number(Boolean(b.measured_on)) - Number(Boolean(a.measured_on));
    return order === "newest"
      ? b.measured_on.localeCompare(a.measured_on)
      : a.measured_on.localeCompare(b.measured_on);
  });
}

const labels = new Intl.Collator("en", {numeric: true, sensitivity: "base"});
const unknownVendor = "__unknown__";

function sortByVendor(entries) {
  return [...entries].sort((a, b) => {
    if (Boolean(a.vendor) !== Boolean(b.vendor)) return a.vendor ? -1 : 1;
    return labels.compare(a.vendor || "", b.vendor || "") || labels.compare(a.title, b.title);
  });
}

async function main() {
  const response = await fetch("catalog.json");
  if (!response.ok) throw new Error("Could not load the archive catalog");
  const catalog = await response.json();
  const query = document.getElementById("query");
  const collection = document.getElementById("collection");
  const kind = document.getElementById("kind");
  const sort = document.getElementById("sort");
  const vendor = document.getElementById("vendor");
  const graphs = document.getElementById("graphs");
  for (const [select, key] of [[collection, "collection"], [kind, "kind"]]) {
    for (const value of [...new Set(catalog.map(entry => entry[key]))].sort()) {
      select.add(new Option(value, value));
    }
  }
  for (const name of [...new Set(catalog.map(entry => entry.vendor).filter(Boolean))].sort(labels.compare)) {
    vendor.add(new Option(name, name));
  }
  if (catalog.some(entry => !entry.vendor)) vendor.add(new Option("Vendor not recorded", unknownVendor));
  function render() {
    const words = query.value.toLowerCase().trim().split(/\s+/);
    const filtered = catalog.filter(entry =>
      (!collection.value || collection.value === entry.collection) &&
      (!kind.value || kind.value === entry.kind) &&
      (!vendor.value || vendor.value === (entry.vendor || unknownVendor)) &&
      words.every(word => [entry.title, entry.vendor, entry.part, entry.source].join(" ").toLowerCase().includes(word))
    );
    document.getElementById("summary").textContent = `${filtered.length} of ${catalog.length} graphs`;
    const ordered = sort.value === "vendor" ? sortByVendor(filtered) : sortByDate(filtered, sort.value);
    graphs.replaceChildren(...ordered.map(entry => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      const description = document.createElement("small");
      link.href = `graph.html?id=${entry.id}`;
      link.textContent = entry.title;
      description.textContent = `${entry.vendor || "Vendor not recorded"} · ${entry.collection} · ${entry.kind} · ${entry.traces} traces`;
      if (entry.measured_on) {
        const date = document.createElement("time");
        date.dateTime = entry.measured_on;
        date.textContent = entry.measured_on;
        date.title = entry.date_source;
        description.append(" · ", date);
      }
      link.append(description);
      item.append(link);
      return item;
    }));
  }
  document.querySelector("form").addEventListener("submit", event => event.preventDefault());
  query.addEventListener("input", render);
  collection.addEventListener("change", render);
  kind.addEventListener("change", render);
  sort.addEventListener("change", render);
  vendor.addEventListener("change", render);
  render();
}
if (typeof document !== "undefined") {
  main().catch(error => { document.getElementById("summary").textContent = error.message; });
}
if (typeof module !== "undefined") module.exports = {sortByDate, sortByVendor};
