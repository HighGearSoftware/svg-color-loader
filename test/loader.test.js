const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const chroma = require("chroma-js");
const loader = require("..");

/**
 * Runs the loader the way webpack's loader-runner would, with a minimal context.
 * Resolves with { error, output, cacheableCalls }. Fails if the loader neither
 * calls back nor rejects, or if it rejects without calling back (which would
 * hang a real webpack build, because loader-runner ignores the returned promise
 * once this.async() has been called).
 */
function runLoader(svg, query, { cacheable = true, resourcePath = "/icons/test.svg" } = {}) {
	return new Promise((resolve, reject) => {
		let cacheableCalls = 0;
		const context = {
			resourceQuery: query,
			resourcePath,
			async() {
				return (error, output) => resolve({ error, output, cacheableCalls });
			},
		};
		if (cacheable) {
			context.cacheable = () => { cacheableCalls++; };
		}

		const timer = setTimeout(() => reject(new Error("Loader never called back")), 2000);
		Promise.resolve(loader.call(context, Buffer.from(svg)))
			.catch((e) => reject(new Error("Loader rejected without calling back: " + e.message)))
			.finally(() => clearTimeout(timer));
	});
}

async function recolor(svg, query) {
	const { error, output } = await runLoader(svg, query);
	assert.equal(error, null, error && error.message);
	assert.equal(typeof output, "string");
	return output;
}

/** Returns the fill attribute of every element named `tag`, in document order. */
function fillsOf(output, tag) {
	const re = new RegExp(`<${tag}\\b[^>]*>`, "g");
	return (output.match(re) || []).map((el) => {
		const m = el.match(/\sfill="([^"]*)"/);
		return m ? m[1] : null;
	});
}

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const svg = (body, attrs = "") => `<svg ${NS} ${attrs}>${body}</svg>`;

describe("loader module", () => {
	test("is marked raw so webpack passes a Buffer", () => {
		assert.equal(loader.raw, true);
	});

	test("exports a function", () => {
		assert.equal(typeof loader, "function");
	});
});

describe("loader context", () => {
	test("marks the result cacheable", async () => {
		const { cacheableCalls } = await runLoader(svg('<path d="M0 0h1v1H0z"/>'), "?fill=0|0|0");
		assert.equal(cacheableCalls, 1);
	});

	test("works when the context has no cacheable function", async () => {
		const { error, output } = await runLoader(svg('<path d="M0 0h1v1H0z"/>'), "?fill=0|0|0", { cacheable: false });
		assert.equal(error, null);
		assert.match(output, /<svg/);
	});

	test("accepts a string as well as a Buffer", async () => {
		const result = await new Promise((resolve) => {
			loader.call({
				resourceQuery: "?fill=255|0|0",
				resourcePath: "x.svg",
				async: () => (error, output) => resolve({ error, output }),
			}, svg('<path d="M0 0h1v1H0z"/>'));
		});
		assert.equal(result.error, null);
		assert.deepEqual(fillsOf(result.output, "path"), ["#ff0000"]);
	});
});

describe("errors", () => {
	test("reports a missing fill parameter with the resource path", async () => {
		const { error, output } = await runLoader(svg(""), "?other=1", { resourcePath: "/icons/missing.svg" });
		assert.ok(error instanceof Error);
		assert.match(error.message, /No fill parameter/);
		assert.match(error.message, /\/icons\/missing\.svg/);
		assert.equal(output, undefined);
	});

	test("reports an empty fill parameter", async () => {
		const { error } = await runLoader(svg(""), "?fill=");
		assert.match(error.message, /No fill parameter/);
	});

	test("reports an empty query string", async () => {
		const { error } = await runLoader(svg(""), "");
		assert.match(error.message, /No fill parameter/);
	});

	test("reports an unparseable color through the callback", async () => {
		const { error } = await runLoader(svg(""), "?fill=notacolor");
		assert.ok(error instanceof Error);
	});

	test("reports a color with too few channels through the callback", async () => {
		const { error } = await runLoader(svg(""), "?fill=255");
		assert.ok(error instanceof Error);
	});

	for (const fill of ["1|2", "1|2|3|4", "|0|0", "1| |3", "a|b|c", "255|0|x"]) {
		test(`rejects malformed fill "${fill}" with a descriptive error`, async () => {
			const { error, output } = await runLoader(svg(""), "?fill=" + fill, { resourcePath: "/icons/bad.svg" });
			assert.ok(error instanceof Error);
			assert.match(error.message, /Invalid fill parameter/);
			assert.match(error.message, /\/icons\/bad\.svg/);
			assert.equal(output, undefined);
		});
	}

	test("reports malformed SVG through the callback", async () => {
		const { error, output } = await runLoader("<svg><path", "?fill=0|0|0");
		assert.ok(error instanceof Error);
		assert.equal(output, undefined);
	});

	test("reports an invalid existing fill color through the callback", async () => {
		const { error } = await runLoader(svg('<path d="M0 0h1v1H0z" fill="bogus"/>'), "?fill=0|0|0");
		assert.ok(error instanceof Error);
	});
});

describe("recoloring", () => {
	test("fills shapes that have no fill with the requested color", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z"/>'), "?fill=255|0|0");
		assert.deepEqual(fillsOf(out, "path"), ["#ff0000"]);
	});

	test("the fill parameter name is case-insensitive", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z"/>'), "?FILL=0|0|255");
		assert.deepEqual(fillsOf(out, "path"), ["#0000ff"]);
	});

	test("accepts a percent-encoded pipe separator", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z"/>'), "?fill=0%7C128%7C0");
		assert.deepEqual(fillsOf(out, "path"), ["#008000"]);
	});

	test("ignores other query parameters", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z"/>'), "?v=2&fill=255|0|0&inline");
		assert.deepEqual(fillsOf(out, "path"), ["#ff0000"]);
	});

	test("clamps out-of-range channels", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z"/>'), "?fill=300|-5|0");
		assert.deepEqual(fillsOf(out, "path"), ["#ff0000"]);
	});

	test("accepts channels with surrounding whitespace", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z"/>'), "?fill=%20255|0|0%20");
		assert.deepEqual(fillsOf(out, "path"), ["#ff0000"]);
	});

	test("black becomes exactly the requested color", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z" fill="#000"/>'), "?fill=18|52|86");
		assert.deepEqual(fillsOf(out, "path"), ["#123456"]);
	});

	test("white stays white", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z" fill="#fff"/>'), "?fill=18|52|86");
		assert.deepEqual(fillsOf(out, "path"), ["#ffffff"]);
	});

	test("50% gray becomes a 50% tint of the requested color", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z" fill="#808080"/>'), "?fill=255|0|0");
		assert.deepEqual(fillsOf(out, "path"), ["#ff8080"]);
	});

	test("lighter grays produce lighter tints, preserving order", async () => {
		const grays = ["#000000", "#404040", "#808080", "#c0c0c0", "#ffffff"];
		const body = grays.map((g) => `<path d="M0 0h1v1H0z" fill="${g}"/>`).join("");
		const out = await recolor(svg(body), "?fill=0|100|200");
		const lightness = fillsOf(out, "path").map((f) => chroma(f).hsl()[2]);
		assert.equal(lightness.length, grays.length);
		for (let i = 1; i < lightness.length; i++) {
			assert.ok(lightness[i] > lightness[i - 1], `expected ${lightness} to be increasing`);
		}
	});

	test("tints keep the hue of the requested color", async () => {
		const requested = chroma(30, 160, 90);
		const out = await recolor(svg('<path d="M0 0h1v1H0z" fill="#999"/>'), "?fill=30|160|90");
		const [hue] = chroma(fillsOf(out, "path")[0]).hsl();
		assert.ok(Math.abs(hue - requested.hsl()[0]) < 2, `hue ${hue} vs ${requested.hsl()[0]}`);
	});

	test("matches the documented lightness formula", async () => {
		const requested = chroma(200, 50, 120);
		const [h, s, l] = requested.hsl();
		const grayL = chroma("#5a5a5a").hsl()[2];
		const expected = chroma.hsl(h, s, 1 - (1 - l) * (1 - grayL)).hex();
		const out = await recolor(svg('<path d="M0 0h1v1H0z" fill="#5a5a5a"/>'), "?fill=200|50|120");
		assert.deepEqual(fillsOf(out, "path"), [expected]);
	});

	const shapes = {
		circle: '<circle cx="5" cy="5" r="2"/>',
		ellipse: '<ellipse cx="5" cy="5" rx="2" ry="3"/>',
		line: '<line x1="0" y1="0" x2="5" y2="5"/>',
		polygon: '<polygon points="0,0 5,0 5,5"/>',
		polyline: '<polyline points="0,0 5,0 5,5"/>',
		rect: '<rect x="1" y="1" width="3" height="4"/>',
		path: '<path d="M0 0h1v1H0z"/>',
	};
	for (const [name, markup] of Object.entries(shapes)) {
		test(`recolors <${name}>`, async () => {
			const out = await recolor(svg(markup, 'viewBox="0 0 10 10"'), "?fill=255|0|0");
			// svgo may convert the shape to a path; whatever survives must be recolored
			const fills = Object.keys(shapes).flatMap((tag) => fillsOf(out, tag));
			assert.equal(fills.length, 1, out);
			assert.equal(fills[0], "#ff0000", out);
		});
	}

	test("does not add a fill to non-shape elements", async () => {
		const out = await recolor(svg('<g><text x="0" y="10">Hi</text><path d="M0 0h1v1H0z"/></g>'), "?fill=255|0|0");
		assert.deepEqual(fillsOf(out, "text"), [null]);
		assert.deepEqual(fillsOf(out, "path"), ["#ff0000"]);
	});

	test("recolors fills declared in a style attribute", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z" style="fill:#000"/>'), "?fill=0|0|255");
		assert.deepEqual(fillsOf(out, "path"), ["#0000ff"]);
		assert.doesNotMatch(out, /style=/);
	});

	test("recolors fills declared in a <style> element", async () => {
		const out = await recolor(
			svg('<style>.a{fill:#808080}</style><path class="a" d="M0 0h1v1H0z"/>'),
			"?fill=255|0|0"
		);
		assert.deepEqual(fillsOf(out, "path"), ["#ff8080"]);
	});

	test("recolors named-color fills", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z" fill="black"/><rect width="1" height="1" fill="white"/>'), "?fill=0|128|0");
		// rect is converted to a path by svgo
		assert.deepEqual(fillsOf(out, "path"), ["#008000", "#ffffff"]);
	});

	test("each shape is recolored independently", async () => {
		const out = await recolor(
			svg('<path d="M0 0h1v1H0z" fill="#000"/><path d="M2 2h1v1H2z" fill="#fff"/><path d="M4 4h1v1H4z" fill="#808080"/>'),
			"?fill=255|0|0"
		);
		assert.deepEqual(fillsOf(out, "path"), ["#ff0000", "#ffffff", "#ff8080"]);
	});
});

describe("viewBox handling", () => {
	test("replaces a zero-origin viewBox with width and height", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z"/>', 'viewBox="0 0 24 16"'), "?fill=0|0|0");
		assert.match(out, /\swidth="24"/);
		assert.match(out, /\sheight="16"/);
		assert.doesNotMatch(out, /viewBox/);
	});

	test("handles decimal viewBox dimensions", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z"/>', 'viewBox="0 0 12.5 8.25"'), "?fill=0|0|0");
		assert.match(out, /\swidth="12\.5"/);
		assert.match(out, /\sheight="8\.25"/);
		assert.doesNotMatch(out, /viewBox/);
	});

	test("keeps a viewBox whose origin is not zero", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z"/>', 'viewBox="2 2 24 24"'), "?fill=0|0|0");
		assert.match(out, /viewBox="2 2 24 24"/);
	});

	test("leaves an svg without a viewBox alone", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z"/>', 'width="10" height="10"'), "?fill=0|0|0");
		assert.doesNotMatch(out, /viewBox/);
		assert.match(out, /\swidth="10"/);
	});
});

describe("optimization", () => {
	test("strips comments and editor metadata", async () => {
		const out = await recolor(
			`<?xml version="1.0"?><!-- a comment --><svg ${NS}><metadata>junk</metadata><title>t</title><path d="M0 0h1v1H0z"/></svg>`,
			"?fill=0|0|0"
		);
		assert.doesNotMatch(out, /<!--/);
		assert.doesNotMatch(out, /<\?xml/);
		assert.doesNotMatch(out, /metadata/);
	});

	test("strips <title> and <desc>", async () => {
		const out = await recolor(
			svg('<title>Icon</title><desc>A description</desc><path d="M0 0h1v1H0z"/>'),
			"?fill=0|0|0"
		);
		assert.doesNotMatch(out, /<title/);
		assert.doesNotMatch(out, /<desc/);
	});

	test("removes a viewBox that matches width and height", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z"/>', 'width="24" height="24" viewBox="0 0 24 24"'), "?fill=0|0|0");
		assert.doesNotMatch(out, /viewBox/);
		assert.match(out, /\swidth="24"/);
		assert.match(out, /\sheight="24"/);
	});

	test("produces a single svg root", async () => {
		const out = await recolor(svg('<path d="M0 0h1v1H0z"/>'), "?fill=0|0|0");
		assert.match(out, /^<svg[\s>]/);
		assert.match(out, /<\/svg>$/);
	});
});
