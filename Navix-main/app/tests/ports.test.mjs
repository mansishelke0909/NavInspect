import { test } from "node:test";
import assert from "node:assert/strict";
import { PORT_COUNTRIES, chunk, countryOf, coverageLine, portCount, findCountries, groupByCountry, portMatches, sortPorts } from "../src/lib/port-countries.ts";

test("country list matches the UN/LOCODE file", () => {
  assert.equal(PORT_COUNTRIES.length, 232);
  assert.equal(PORT_COUNTRIES.reduce((n, c) => n + c[2], 0), 17520);
  assert.ok(PORT_COUNTRIES.every(([code]) => /^[A-Z]{2}$/.test(code)));
  assert.ok(!PORT_COUNTRIES.some(([, name]) => name.includes("(The)")));
});

test("findCountries ranks code, then start of name, then word, then anywhere", () => {
  assert.equal(findCountries("in")[0].code, "IN");
  assert.equal(findCountries("ind")[0].name, "India");
  assert.ok(findCountries("ind").some(c => c.name === "Indonesia"));
  assert.deepEqual(findCountries("korea").map(c => c.code).sort(), ["KP", "KR"]);
  assert.equal(findCountries("emirates")[0].code, "AE");
  assert.equal(findCountries("  ").length, 232);
  assert.deepEqual(findCountries("zzzz"), []);
});

test("portMatches finds by name or code, ignoring case and accents", () => {
  const p = { code: "BRSSZ", name: "Santos", country: "Brazil" };
  assert.ok(portMatches(p, "san"));
  assert.ok(portMatches(p, "brssz"));
  assert.ok(portMatches(p, ""));
  assert.ok(portMatches({ code: "FRMTX", name: "Montoir-de-Bretagne", country: "France" }, "montoir"));
  assert.ok(portMatches({ code: "ESACE", name: "Arrecife de Lanzarote", country: "Spain" }, "arrecife"));
  assert.ok(portMatches({ code: "PTFNC", name: "Funchal, Madeira", country: "Portugal" }, "funchal"));
  assert.ok(portMatches({ code: "PEXXX", name: "Callao", country: "Peru" }, "CALLAO"));
  assert.ok(portMatches({ code: "XXAAA", name: "Gävle", country: "Sweden" }, "gavle"));
  assert.ok(!portMatches(p, "rio"));
});

test("sortPorts puts major ports first", () => {
  const out = sortPorts([{ code: "INB", name: "B", country: "", is_major: false }, { code: "INZ", name: "Z", country: "", is_major: true }, { code: "INA", name: "A", country: "" }]);
  assert.deepEqual(out.map(p => p.name), ["Z", "A", "B"]);
});

test("groupByCountry and coverageLine", () => {
  const groups = groupByCountry([
    { code: "SGSIN", name: "Singapore", country: "Singapore" },
    { code: "INNSA", name: "Nhava Sheva", country: "India" },
    { code: "INBOM", name: "Mumbai", country: "India" },
  ]);
  assert.deepEqual(groups.map(g => g.code), ["IN", "SG"]);
  assert.deepEqual(groups[0].ports.map(p => p.code), ["INBOM", "INNSA"]);
  assert.equal(groups[0].total, 280);
  assert.equal(coverageLine(groups[0]), "India: 2 of 280 ports, Mumbai (INBOM), Nhava Sheva (INNSA)");
  assert.equal(coverageLine(groups[0], 1), "India: 2 of 280 ports, Mumbai (INBOM) and 1 more");
  const all = { ...groups[1], total: 1 };
  assert.equal(coverageLine(all), "Singapore: all 1 port");
  assert.equal(countryOf(" gbfxt"), "GB");
  assert.equal(portCount(2), "2 ports");
});

test("chunk splits into batches", () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 3), []);
});
