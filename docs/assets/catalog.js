"use strict";
async function main() {
  const response = await fetch("catalog.json");
  if (!response.ok) throw new Error("Could not load the archive catalog");
  const catalog = await response.json();
  const query = document.getElementById("query");
  const collection = document.getElementById("collection");
  const kind = document.getElementById("kind");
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
    graphs.replaceChildren(...filtered.map(entry => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      const description = document.createElement("small");
      link.href = `graph.html?id=${entry.id}`;
      link.textContent = entry.title;
      description.textContent = `${entry.collection} · ${entry.kind} · ${entry.traces} traces`;
      link.append(description);
      item.append(link);
      return item;
    }));
  }
  document.querySelector("form").addEventListener("submit", event => event.preventDefault());
  query.addEventListener("input", render);
  collection.addEventListener("change", render);
  kind.addEventListener("change", render);
  render();
}
main().catch(error => { document.getElementById("summary").textContent = error.message; });
