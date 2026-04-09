import { ImageData, ImgRef, Rect, RectLike } from "alt1";
import { ImageDetect } from "alt1";
import * as OCR from "alt1/ocr";

let rightclickfont = require("./imgs/rightclick.fontmeta.json");

let imgs = ImageDetect.webpackImages({
	topleft: require("./imgs/topleft.data.png"),
	botleft: require("./imgs/botleft.data.png"),
	topright: require("./imgs/topright.data.png")
});

export function mapRightclickColorSpace(src: ImageData, rect: RectLike) {
	let dest = new ImageData(rect.width, rect.height);
	let srcdata = src.data;
	let destdata = dest.data;
	for (let dy = 0; dy < rect.height; dy++) {
		for (let dx = 0; dx < rect.width; dx++) {
			let isrc = (dy + rect.y) * src.width * 4 + (dx + rect.x) * 4;
			let idest = dy * dest.width * 4 + dx * 4;
			// Broadened for Linux
			let hoverdiff = Math.abs(srcdata[isrc + 0] - 40) + Math.abs(srcdata[isrc + 1] - 89) + Math.abs(srcdata[isrc + 2] - 112);
			let bgdiff = Math.abs(srcdata[isrc + 0] - 10) + Math.abs(srcdata[isrc + 1] - 29) + Math.abs(srcdata[isrc + 2] - 38);
			let blackdiff = srcdata[isrc + 0] + srcdata[isrc + 1] + srcdata[isrc + 2];
			let col = (blackdiff <= 50 ? 0 : hoverdiff < 60 || bgdiff < 60 ? 128 : 255);
			destdata[idest + 0] = col;
			destdata[idest + 1] = col;
			destdata[idest + 2] = col;
			destdata[idest + 3] = 255;
		}
	}
	return dest;
}

function fuzzyCompare(haystack: ImageData, hx: number, hy: number, needle: ImageData) {
	if (hx < 0 || hy < 0 || hx + needle.width > haystack.width || hy + needle.height > haystack.height) return false;
	for (let y = 0; y < needle.height; y++) {
		for (let x = 0; x < needle.width; x++) {
			let nidx = (y * needle.width + x) * 4;
			if (needle.data[nidx + 3] < 50) continue; // Skip transparency
			let hidx = ((hy + y) * haystack.width + (hx + x)) * 4;
			let diff = Math.abs(haystack.data[hidx] - needle.data[nidx]) +
				Math.abs(haystack.data[hidx + 1] - needle.data[nidx + 1]) +
				Math.abs(haystack.data[hidx + 2] - needle.data[nidx + 2]);
			if (diff > 150) return false; // Highly fuzzy for Linux X11 variations
		}
	}
	return true;
}

export default class RightClickReader {
	pos: RectLike | null = null;
	find(imgRef: ImgRef) {
		const img = imgRef.toData();
		// Manually sweep for the topleft corner
		let topleft: { x: number, y: number } | null = null;
		for (let y = 0; y < img.height - imgs.topleft.height; y++) {
			for (let x = 0; x < img.width - imgs.topleft.width; x++) {
				if (fuzzyCompare(img, x, y, imgs.topleft)) {
					topleft = { x, y };
					break;
				}
			}
			if (topleft) break;
		}
		if (!topleft) return null;

		// Scan for topright and botleft relative to topleft
		let topright: { x: number, y: number } | null = null;
		for (let x = topleft.x + 10; x < img.width - imgs.topright.width; x++) {
			if (fuzzyCompare(img, x, topleft.y, imgs.topright)) {
				topright = { x, y: topleft.y };
				break;
			}
		}

		let botleft: { x: number, y: number } | null = null;
		for (let y = topleft.y + 10; y < img.height - imgs.botleft.height; y++) {
			if (fuzzyCompare(img, topleft.x, y, imgs.botleft)) {
				botleft = { x: topleft.x, y };
				break;
			}
		}

		if (!topright && !botleft) return null;

		if (!topright) {
			console.log("[Zero-G] Menu snapped? Using estimated width.");
			// Determine dynamic width by assuming a standard menu width
			topright = { x: topleft.x + 500, y: topleft.y };
		}

		if (!botleft) {
			console.log("[Zero-G] Menu snapped? Using estimated height.");
			botleft = { x: topleft.x, y: topleft.y + 400 };
		}

		this.pos = {
			x: topleft.x,
			y: topleft.y - 1,
			width: topright.x - topleft.x + 3,
			height: botleft.y - topleft.y + 9
		};
		return this.pos;
	}
	read(buf: ImageData) {
		if (!this.pos) { throw new Error("not found yet"); }
		const lineheight = 16;
		let nlines = Math.round((this.pos.height - 18 - 3) / lineheight);
		let line0y = this.pos.y + 18;
		let linex = this.pos.x + 3;
		let hoveredText: ReturnType<typeof OCR.readLine> | null = null;
		for (let a = 0; a < nlines; a++) {
			let liney = line0y + lineheight * a;
			let hoverlum = buf.getPixelValueSum(linex, liney);
			if (hoverlum > 140) { // Slightly lower for Linux
				let subbuf = mapRightclickColorSpace(buf, new Rect(linex, liney, this.pos.width - 6, 19));
				hoveredText = OCR.readLine(subbuf, rightclickfont, [255, 255, 255], 0, 12, true);
			}
		}
		return { hoveredText, nlines };
	}
}