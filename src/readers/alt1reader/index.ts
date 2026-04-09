import { ImgRefData, Rect } from "alt1";
import * as OCR from "alt1/ocr";
import RightClickReader from "../rightclick";
import * as fs from "fs";
import * as electron from "electron";

const chatfonts: { name: TextResult["font"], font: OCR.FontDefinition }[] = [
	{ name: "10pt", font: require("alt1/fonts/chatbox/10pt.js") },
	{ name: "12pt", font: require("alt1/fonts/chatbox/12pt.js") },
	{ name: "14pt", font: require("alt1/fonts/chatbox/14pt.js") },
	{ name: "16pt", font: require("alt1/fonts/chatbox/16pt.js") },
	{ name: "18pt", font: require("alt1/fonts/chatbox/18pt.js") },
	{ name: "8px_digit", font: require("alt1/fonts/pixel_8px_digits.js") },
	{ name: "8px_allcaps", font: require("alt1/fonts/aa_8px_mono_allcaps.js") },
	{ name: "8px_mono", font: require("alt1/fonts/aa_8px_mono.js") },
	{ name: "8px", font: require("alt1/fonts/aa_8px.js") },
	{ name: "9px", font: require("alt1/fonts/aa_9px_mono_allcaps.js") },
	{ name: "10px", font: require("alt1/fonts/aa_10px_mono.js") },
	{ name: "12px", font: require("alt1/fonts/aa_12px_mono.js") },
];

type TextResult = {
	type: "text",
	font: "8px" | "8px_allcaps" | "8px_mono" | "8px_digit" | "10px" | "10pt" | "12pt" | "12px" | "9px" | "14pt" | "16pt" | "18pt",//larger than 18 has unreasonable perf cost
	line: ReturnType<typeof OCR["findReadLine"]>
}

type RightClickResult = {
	type: "rightclick",
	line: ReturnType<typeof OCR["findReadLine"]>,
	menu: ReturnType<InstanceType<typeof RightClickReader>["read"]>
}

function debugShowImage(img: ImageData) {
	const canvas = document.createElement("canvas");
	canvas.width = img.width;
	canvas.height = img.height;

	const ctx = canvas.getContext("2d")!;
	ctx.putImageData(img, 0, 0);

	canvas.style.border = "1px solid red";
	canvas.style.imageRendering = "pixelated"; // important
	document.body.appendChild(canvas);
}

function debugPoint(img: ImageData, x: number, y: number) {
	const canvas = document.createElement("canvas");
	canvas.width = img.width;
	canvas.height = img.height;

	const ctx = canvas.getContext("2d")!;
	ctx.putImageData(img, 0, 0);

	ctx.strokeStyle = "red";
	ctx.beginPath();
	ctx.arc(x, y, 2, 0, Math.PI * 2);
	ctx.stroke();

	document.body.appendChild(canvas);
}

function debugColorRect(img: ImageData, x: number, y: number, colorRect: Rect) {
	const canvas = document.createElement("canvas");
	canvas.width = img.width;
	canvas.height = img.height;

	const ctx = canvas.getContext("2d")!;
	ctx.putImageData(img, 0, 0);

	ctx.strokeStyle = "lime";
	ctx.strokeRect(colorRect.x, colorRect.y, colorRect.width, colorRect.height);

	document.body.appendChild(canvas);
}

//copied from alt1/chatbox
export const defaultcolors: OCR.ColortTriplet[] = [
	[0, 255, 0],
	[0, 255, 255],
	[0, 175, 255],
	[0, 0, 255],
	[255, 82, 86],
	[159, 255, 159],
	[0, 111, 0],
	[255, 143, 143],
	[255, 142, 31],
	[255, 111, 0],
	[255, 255, 0],
	//[239, 0, 0],//messes up broadcast detection [255,0,0]
	[239, 0, 175],
	[255, 79, 255],
	[175, 127, 255],
	//[48, 48, 48],//fuck this color, its unlegible for computers and people alike
	[191, 191, 191],
	[127, 255, 255],
	[128, 0, 0],
	[255, 255, 255],
	[127, 169, 255],
	[255, 140, 56], //orange drop received text
	[255, 0, 0], //red achievement world message
	[69, 178, 71], //blueish green friend broadcast
	[164, 153, 125], //brownish gray friends/fc/cc list name
	[215, 195, 119], //interface preset color
	[248, 213, 107] // Linux pale yellow
];

export function readAnything(img: ImageData, x: number, y: number, fontname?: string, color?: OCR.ColortTriplet) {
	//TODO: parse fontname
	let reader = new RightClickReader();
	if (reader.find(new ImgRefData(img))) {
		let menu = reader.read(img);
		return { type: "rightclick", line: menu.hoveredText, menu } as RightClickResult;
	}

	// Re-order fonts to prioritize standard item name sizes (12pt, 10pt)
	const prioritizedFonts = [
		chatfonts.find(f => f.name === "12pt")!,
		chatfonts.find(f => f.name === "10pt")!,
		chatfonts.find(f => f.name === "14pt")!,
		chatfonts.find(f => f.name === "12px")!,
		chatfonts.find(f => f.name === "10px")!,
		...chatfonts.filter(f => !["10pt", "12pt", "14pt", "12px", "10px", "8px_mono", "8px_allcaps"].includes(f.name)),
		chatfonts.find(f => f.name === "8px_mono")!,
		chatfonts.find(f => f.name === "8px_allcaps")!
	];

	const targetColors: OCR.ColortTriplet[] = [
		[248, 213, 107], // Linux Gold (Rarity)
		[191, 191, 191], // Linux Gray-White (Common)
		[150, 150, 150], 	// [Audit code removed for performance]
	];

	// Adaptive Contrast Pass: Binarize based on local median brightness
	// Sample a 20x20 area around the center to find the background brightness
	let sampleSum = 0;
	let sampleCount = 0;
	for (let sy = y - 10; sy < y + 10; sy++) {
		for (let sx = x - 10; sx < x + 10; sx++) {
			const idx = (sy * img.width + sx) * 4;
			if (idx >= 0 && idx < img.data.length) {
				sampleSum += 0.299 * img.data[idx] + 0.587 * img.data[idx + 1] + 0.114 * img.data[idx + 2];
				sampleCount++;
			}
		}
	}
	const medianLuma = sampleCount > 0 ? sampleSum / sampleCount : 50;
	// Highlight Boost: If the background is already bright (hovered), increase the gap required for text
	const isHighlighted = medianLuma > 120;
	// Threshold Guard: Cap at 150 to prevent blinding the OCR
	const threshold = Math.min(150, medianLuma + (isHighlighted ? 60 : 45)); 

	const contrastPixels = new Uint8ClampedArray(img.data.length);
	for (let i = 0; i < img.data.length; i += 4) {
		const luma = 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
		const isBright = luma > threshold;
		const val = isBright ? 255 : 0;
		contrastPixels[i] = contrastPixels[i + 1] = contrastPixels[i + 2] = val;
		contrastPixels[i + 3] = 255;
	}
	const contrastImg = { width: img.width, height: img.height, data: contrastPixels } as ImageData;

	// Binarized Sweep: Fast search on the high-contrast image
	const white: OCR.ColortTriplet = [255, 255, 255];
	
	let bestRes: TextResult | null = null;
	let bestScore = 0;

	// Use our high-quality prioritized fonts
	for (const font of prioritizedFonts) {
		// Search in a sensible 10px radius with 2px step
		for (let dy = -10; dy <= 10; dy += 2) {
			for (let dx = -4; dx <= 4; dx += 2) {
				let res = OCR.findReadLine(contrastImg, font.font, [white], x + dx, y + dy);
				if (res.text.length < 3) continue;

				// Space-Resilient Alphanumeric Filter
				const letters = res.text.match(/[A-Za-z0-9]/g) || [];
				const letterRatio = letters.length / res.text.length;
				if (letterRatio < 0.6) continue;

				const isQualityFont = ["10pt", "12pt", "14pt", "10px", "12px"].includes(font.name);
				let score = letters.length * (isQualityFont ? 2 : 1);

				if (score > bestScore) {
					bestScore = score;
					bestRes = { type: "text", font: font.name, line: res } as TextResult;
					if (isQualityFont && letters.length >= 8) return bestRes; // Instant Lock
				}
			}
		}
	}

	return bestRes;
}
