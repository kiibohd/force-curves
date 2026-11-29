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

async function main() {
  const response = await fetch("catalog.json");
  if (!response.ok) throw new Error("Could not load the archive catalog");
  const catalog = await response.json();
  const query = document.getElementById("query");
  const collection = document.getElementById("collection");
  const kind = document.getElementById("kind");
  const sort = document.getElementById("sort");
  const graphs = document.getElementById("graphs");
  for (const [select, key] of [[collection, "collection"], [kind, "kind"]]) {
    for (const value of [...new Set(catalog.map(entry => entry[key]))].sort()) {
      select.add(new Option(value, value));
    }
  }
  function render() {
    const words = query.value.toLowerCase().trim().split(/\s+/);
    const filtered = catalog.filter(entry =>
      (!collection.value || collection.value === entry.collection) &&
      (!kind.value || kind.value === entry.kind) &&
      words.every(word => [entry.title, entry.source].join(" ").toLowerCase().includes(word))
    );
    document.getElementById("summary").textContent = `${filtered.length} of ${catalog.length} graphs`;
    graphs.replaceChildren(...sortByDate(filtered, sort.value).map(entry => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      const description = document.createElement("small");
      link.href = `graph.html?id=${entry.id}`;
      link.textContent = entry.title;
      description.textContent = `${entry.collection} · ${entry.kind} · ${entry.traces} traces`;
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
  render();
}
if (typeof document !== "undefined") {
  main().catch(error => { document.getElementById("summary").textContent = error.message; });
}
if (typeof module !== "undefined") module.exports = {sortByDate};
