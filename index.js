var { optimize } = require("svgo");
var chroma = require("chroma-js");
var { parseQueryString } = require('./util')

var SHAPE_ELEMENTS = new Set(["circle", "ellipse", "line", "path", "polygon", "polyline", "rect"]);
var VIEWBOX_AT_ORIGIN = /^0\s0\s([\-+]?\d*\.?\d+([eE][\-+]?\d+)?)\s([\-+]?\d*\.?\d+([eE][\-+]?\d+)?)$/;

// Parses "r|g|b" into a chroma color. The channels must be converted to numbers
// here: chroma-js 3.3+ silently turns an array of strings (or NaN) into black.
function parseFill(fill, resourcePath) {
	var channels = fill.split("|").map((part) => part.trim() === "" ? NaN : Number(part));
	if (channels.length !== 3 || !channels.every(Number.isFinite)) {
		throw new Error("Invalid fill parameter \"" + fill + "\" for SVG: " + resourcePath + " (expected r|g|b)");
	}
	return chroma(channels);
}

module.exports = async function(content) {
	this.cacheable && this.cacheable()
	var callback = this.async()

	var params = parseQueryString(this.resourceQuery)

	// Assert that we have a fill parameter
	if (!params.fill) {
		callback(new Error("No fill parameter provided for SVG: " + this.resourcePath))
		return 
	}
	
	try {
		// Inside the try: an invalid color throws, and the callback must still be called
		var fillColor = parseFill(params.fill, this.resourcePath);

		var result = optimize(content.toString(), {
			plugins: [
				{ 
					name: "preset-default",
					overrides: {
						inlineStyles: {
							onlyMatchedOnce: false,
						},
					}
				},
				// The next three keep the output the same as with svgo 2:
				// svgo 3+ keeps non-empty <desc> by default, and svgo 4 dropped
				// removeTitle and removeViewBox from preset-default
				{
					name: "removeDesc",
					params: {
						removeAny: true,
					},
				},
				{
					name: "removeTitle",
				},
				{
					name: "removeViewBox",
				},
				{
					name: "convertStyleToAttrs",
				},
				{
					name: "ReFillColors",
					fn: () => ({
						element: {
							enter: (node) => {
								if (!SHAPE_ELEMENTS.has(node.name)) {
									return;
								}

								const currValue = node.attributes.fill;
								let computed = fillColor;

								if (!!currValue) {
									const [h,s,l] = fillColor.hsl()
									const currColorLightness = chroma(currValue).hsl()[2];

									// Take the hue and saturation values from the requested color and then calculate the correct lightness.
									// To do that, we need to invert the lightness value (which is 0.0 - 1.0) so that has the correct multiplicative properties:
									//   - we want black -> color requested (identity property)
									//   - we want white -> white (zero multiplication property)
									// However, this requires inverting the scale because it's normally black = 0, white = 1 and we want black = 1, white = 0.
									// Since we've inverted the scale, we have to undo that again as the final step as well.
									computed = chroma.hsl(h, s, 1 - ((1 - l) * (1 - currColorLightness)));
								}

								node.attributes.fill = computed.hex();
							}
						}
					})
				},
				{
					name: "ViewBoxToWidthHeight",
					fn: () => ({
						element: {
							enter: (node) => {
								//A lot of code here came from: https://github.com/svg/svgo/blob/master/plugins/removeViewBox.js
								if (node.name !== "svg" || node.attributes.viewBox == null) {
									return;
								}

								var match = node.attributes.viewBox.match(VIEWBOX_AT_ORIGIN);
								if (match) {
									node.attributes.width = match[1];
									node.attributes.height = match[3];
									delete node.attributes.viewBox;
								}
							}
						}
					})
				},
			]
		})
	
		callback(null, result.data)
	} catch (e) {
		callback(e)
	}
}

module.exports.raw = true;
