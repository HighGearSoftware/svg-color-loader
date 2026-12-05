const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseQueryString } = require("../util");

test("parses a single parameter", () => {
	assert.deepEqual(parseQueryString("?fill=255|0|0"), { fill: "255|0|0" });
});

test("parses multiple parameters", () => {
	assert.deepEqual(parseQueryString("?fill=1|2|3&size=24"), { fill: "1|2|3", size: "24" });
});

test("lowercases parameter names but not values", () => {
	assert.deepEqual(parseQueryString("?FiLL=AbC"), { fill: "AbC" });
});

test("treats a parameter with no value as an empty string", () => {
	assert.deepEqual(parseQueryString("?flag"), { flag: "" });
});

test("treats a parameter with an empty value as an empty string", () => {
	assert.deepEqual(parseQueryString("?fill="), { fill: "" });
});

test("unescapes percent-encoded values", () => {
	assert.deepEqual(parseQueryString("?fill=255%7C0%7C0"), { fill: "255|0|0" });
	assert.deepEqual(parseQueryString("?name=a%20b"), { name: "a b" });
});

test("later duplicate parameters override earlier ones", () => {
	assert.deepEqual(parseQueryString("?fill=1|1|1&fill=2|2|2"), { fill: "2|2|2" });
});

test("duplicates differing only in case collapse to one key", () => {
	assert.deepEqual(parseQueryString("?fill=1|1|1&FILL=2|2|2"), { fill: "2|2|2" });
});

test("an empty query string yields only an empty key", () => {
	// Documents current behavior: "" splits into [""], producing { "": "" }
	assert.deepEqual(parseQueryString(""), { "": "" });
	assert.equal(parseQueryString("").fill, undefined);
});

test("a bare ? yields no fill parameter", () => {
	assert.equal(parseQueryString("?").fill, undefined);
});

test("only the first = separates name from value", () => {
	// Documents current behavior: anything after a second "=" is dropped
	assert.deepEqual(parseQueryString("?a=b=c"), { a: "b" });
});
