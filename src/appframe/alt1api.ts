//this import also imports global namespace alt1 passively
import type * as alt1types from "alt1";
import { ipcRenderer } from "electron";
import { FlatImageData, SyncResponse, OverlayCommand, RsClientState } from "../shared";
import { decodeImageString, findSubbuffer } from "alt1";

export type StatusDaemon = {
	url: string | null,
	state: string,
	timer: NodeJS.Timeout | null,
	lastDelay: number,
};

let daemon: StatusDaemon = {
	url: null as string | null,
	state: "" as string,
	timer: null as NodeJS.Timeout | null,
	lastDelay: 0,
};

let warningsTriggered: string[] = [];
function warn(key: string, message: string) {
	if (!warningsTriggered.includes(key)) {
		console.warn(message);
		warningsTriggered.push(key);
	}
}

function captureSync(x: number, y: number, w: number, h: number) {
	warn("captsync", "Synchonous capture is depricated");
	let img: SyncResponse<FlatImageData> = ipcRenderer.sendSync("capturesync", x, y, w, h);
	if (img.error != undefined) { throw new Error(img.error); }
	return img.value;
}

function imagedataToBase64(img: FlatImageData) {
	warn("base64capt", "This capture api is a backward port for compatibylity and is much slower");
	const btoachars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
	let str = "";
	let data = img.data;
	//flip rgba to bgra and convert into base64 in one pass
	//12 bytes = 3 pixels -> 16 chars repeating pattern
	//[bgra][bgra][bgra] -> [rgb][arg][bar][gba] (3 bytes encodes into 4 base64 chars)
	for (var a = 0; a + 3 < data.length; a += 12) {
		let b0 = data[a + 0], g0 = data[a + 1], r0 = data[a + 2], a0 = data[a + 3];
		let b1 = data[a + 4], g1 = data[a + 5], r1 = data[a + 6], a1 = data[a + 7];
		let b2 = data[a + 8], g2 = data[a + 9], r2 = data[a + 10], a2 = data[a + 11];
		str += btoachars[(r0 >> 2) & 0x3f] + btoachars[((r0 << 4) | (g0 >> 4)) & 0x3f] + btoachars[((g0 << 2) | (b0 >> 6)) & 0x3f] + btoachars[(b0) & 0x3f];
		str += btoachars[(a0 >> 2) & 0x3f] + btoachars[((a0 << 4) | (r1 >> 4)) & 0x3f] + btoachars[((r1 << 2) | (g1 >> 6)) & 0x3f] + btoachars[(g1) & 0x3f];
		str += btoachars[(b1 >> 2) & 0x3f] + btoachars[((b1 << 4) | (a1 >> 4)) & 0x3f] + btoachars[((a1 << 2) | (r2 >> 6)) & 0x3f] + btoachars[(r2) & 0x3f];
		str += btoachars[(g2 >> 2) & 0x3f] + btoachars[((g2 << 4) | (b2 >> 4)) & 0x3f] + btoachars[((b2 << 2) | (a2 >> 6)) & 0x3f] + btoachars[(a2) & 0x3f];
	}
	//use naive approach for left over bytes and let native btoa deal with ending bytes
	let endstr = "";
	for (; a < img.data.length; a++) {
		endstr += String.fromCharCode(data[a]);
	}
	str += btoa(endstr);
	return str;
}

let lastRsInfo: SyncResponse<RsClientState> = null!;
let lastRsInfoTime = 0;
function getRsInfo() {
	let info = lastRsInfo;
	if (lastRsInfoTime < Date.now() - 100) { // Decreased from 500ms to sync faster than plugin timers. Slightly experimental.
		info = ipcRenderer.sendSync("rsbounds");
		lastRsInfo = info;
		lastRsInfoTime = Date.now();
	}

	if (info.error != undefined) {
		// Retry permissions to rule out race conditions.
		// This shouldn't ever fail with a bound client, and won't run if the game isn't open.
		if (String(info.error).includes("no permitted RS Client") || String(info.error).includes("not bound")) {
			lastRsInfoTime = 0;
			let retry = ipcRenderer.sendSync("rsbounds");
			lastRsInfo = retry;
			lastRsInfoTime = Date.now();
			if (retry.error == undefined) return retry.value;
		}
		throw new Error(info.error);
	}

	return info.value;
}

let boundImage: FlatImageData & { x: number, y: number } | null = null;
let overlayDebounceCommands: OverlayCommand[] = [];
let overlayFlushTimer: NodeJS.Timeout | null = null;

function queueOverlayCommand(command: OverlayCommand) {
	overlayDebounceCommands.push(command);

	if (!overlayFlushTimer) {
		overlayFlushTimer = setTimeout(() => {
			sendOverlayQueue();
			overlayFlushTimer = null;
		}, 16); // ~1 frame at 60Hz
	}
}

function sendOverlayQueue() {
	if (overlayDebounceCommands.length === 0) return;

	ipcRenderer.send("overlay", overlayDebounceCommands);
	overlayDebounceCommands = [];
}

function setTooltip(text: string) {
	ipcRenderer.send("settooltip", text);
}

async function runDaemon() {
	if (!daemon.url) return;

	try {
		const res = await fetch(daemon.url, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ state: daemon.state }),
		});
		if (!res.ok) throw new Error("POST to " + daemon.url + " failed: " + res.status);

		const result = await res.json();
		const now = typeof result.now === "number" ? result.now : Date.now();

		if (typeof result.state === "string") {
			daemon.state = result.state;
		}

		if (typeof result.nextRun === "number" && result.nextRun !== 0) {
			const calculatedDelay = result.nextRun - now;
			daemon.lastDelay = Math.max(0, calculatedDelay);
		}
		ipcRenderer.send("daemonrun", result);
	} catch (e) {
		console.error("Daemon fetch failed:", e);
		if (daemon.lastDelay === 0) daemon.lastDelay = 10_000;
	} finally {
		daemon.timer = setTimeout(runDaemon, daemon.lastDelay);
	}
}

function subImageData(img: FlatImageData, x: number, y: number, w: number, h: number) {
	if (x == 0 && y == 0 && w == img.width && h == img.height) {
		return img;
	}
	let newdata = new Uint8ClampedArray(w * h * 4);
	let data = img.data;
	let imgwidth = img.width;
	for (let dy = 0; dy < h; dy++) {
		let i = x * 4 + (y + dy) * 4 * imgwidth;
		newdata.set(data.subarray(i, i + w * 4), dy * 4 * w);
	}
	return { data: newdata, width: w, height: h } as FlatImageData;
}

let getters: PropertyDescriptorMap = {
	rsX: { get() { return getRsInfo().clientRect.x; } },
	rsY: { get() { return getRsInfo().clientRect.y; } },
	rsWidth: { get() { return getRsInfo().clientRect.width; } },
	rsHeight: { get() { return getRsInfo().clientRect.height; } },
	rsActive: { get() { return true; } }, // Force ACTIVE so the Wiki app doesn't sleep
	rsLastActive: { get() { return 0; } },
	rsPing: { get() { return 10; } },
	rsScaling: { get() { return 1.0; } },
	rsLinked: { get() { return true; } }, // Always linked
	captureMethod: { get() { return "desktop"; } },
	mousePosition: { get() { return getRsInfo().mousePosition; } },
	currentWorld: { get() { return 1; } },
	lastWorldHop: { get() { return 0; } },
	permissionGameState: { get() { return true; } },
	permissionInstalled: { get() { return true; } },
	permissionOverlay: { get() { return true; } },
	permissionPixel: { get() { return true; } }
};

// Use a Proxy as the final bridge to ensure any missing property accesses from the legacy 
// Official Alt1 Library don't throw errors and crash the plugin.
var alt1api_base: any = {
	// Pre-initialize known event slots for the official alt1lib which expects them to exist
	events: {
		alt1pressed: [],
		daemonrun: [],
		menuchanged: [],
		xpcounter: []
	} as any,
	on: function (type: string, handler: (...args: any[]) => void) {
		if (!(this as any).events[type]) (this as any).events[type] = [];
		(this as any).events[type].push(handler);
	},
	off: function (type: string, handler: (...args: any[]) => void) {
		if (!(this as any).events[type]) return;
		(this as any).events[type] = (this as any).events[type].filter((h: any) => h !== handler);
	},
	identifyAppUrl: (url: string) => ipcRenderer.send("identifyapp", url),
	captureInterval: 100,
	maxtransfer: 100e6,
	openInfo: '{"openMethod":"systray"}',
	skinName: "default",
	version: "1.5.1",
	versionint: 1005001,
	openBrowser: (url: string) => { window.open(url, "_blank"); return true; },
	getRegion: (x: number, y: number, w: number, h: number) => {
		let img = captureSync(x, y, w, h);
		return imagedataToBase64(img);
	},
	getRegionMulti: (rectsjson: string) => {
		const rects: { x: number, y: number, w: number, h: number }[] = JSON.parse(rectsjson);
		const images = rects.map(rect => captureSync(rect.x, rect.y, rect.w, rect.h));
		const totalLength = images.reduce((sum, img) => sum + img.data.length, 0);
		const combined = new Uint8ClampedArray(totalLength);
		let offset = 0;
		for (const img of images) {
			combined.set(img.data, offset);
			offset += img.data.length;
		}
		return imagedataToBase64({ data: combined, width: 0, height: 0 });
	},
	bindRegion(x: number, y: number, w: number, h: number) {
		const captured = captureSync(x, y, w, h);
		boundImage = { x, y, ...captured };
		return 1;
	},
	bindGetPixel(id: number, x: number, y: number) {
		if (!boundImage || id != 1) { return 0; }
		let i = boundImage.width * 4 * y + 4 * x;
		return (boundImage.data[i + 0] << 24) | (boundImage.data[i + 1] << 16) | (boundImage.data[i + 2] << 8) | boundImage.data[i + 3];
	},
	bindGetRegion(id: number, x: number, y: number, w: number, h: number) {
		if (!boundImage || id != 1) { return ""; }
		return imagedataToBase64(subImageData(boundImage, x, y, w, h));
	},
	overLayLine(color: number, linewidth: number, x1: number, y1: number, x2: number, y2: number, time: number) {
		queueOverlayCommand({ command: "draw", time, action: { type: "line", x1, y1, x2, y2, color, linewidth } });
		return true;
	},
	overLayRect(color: number, x: number, y: number, width: number, height: number, time: number, linewidth: number) {
		queueOverlayCommand({ command: "draw", time, action: { type: "rect", x, y, width, height, color, linewidth } });
		return true;
	},
	overLayTextEx(text: string, color: number, size: number, x: number, y: number, time: number, font: string, center: boolean, shadow: boolean) {
		queueOverlayCommand({ command: "draw", time, action: { type: "text", x, y, font, text, center, shadow, color, size } });
		return true;
	},
	overLayText(text: string, color: number, size: number, x: number, y: number, time: number) {
		return (alt1api_base as any).overLayTextEx(text, color, size, x, y, time, "", false, true);
	},
	overLayImage(x: number, y: number, imgstr: string, imgwidth: number, time: number) {
		const raw = atob(imgstr);
		var height = raw.length / 4 / imgwidth;
		var sprite = new ImageData(imgwidth, height);
		decodeImageString(imgstr, sprite, 0, 0, imgwidth, height);
		queueOverlayCommand({ command: "draw", time, action: { type: "sprite", x, y, sprite: { data: sprite.data, width: imgwidth, height: height } } });
		return true;
	},
	overLaySetGroup(groupid: string) { queueOverlayCommand({ command: "setgroup", groupid }); },
	overLaySetGroupZIndex(groupid: string, zindex: number) { queueOverlayCommand({ command: "setgroupzindex", groupid, zindex }); },
	overLayClearGroup(groupid: string) { queueOverlayCommand({ command: "cleargroup", groupid }); },
	setTooltip(str: string) { setTooltip(str); return true; },
	clearTooltip() { setTooltip(""); },
	registerStatusDaemon(serverUrl: string, state: string) {
		if (daemon.timer) clearTimeout(daemon.timer);
		if (!serverUrl) { daemon = { url: null, state: "", timer: null, lastDelay: 0 }; return; }
		daemon.url = serverUrl; daemon.state = state ?? ""; daemon.lastDelay = 500; runDaemon();
	},
	getStatusDaemonState() { return daemon.state ?? ""; },
	capture(x: number, y: number, width: number, height: number) { return captureSync(x, y, width, height).data; },
	async captureAsync(area: any) { return await ipcRenderer.invoke("capture", area); },
	closeApp() { window.close(); },
	userResize(left: number, top: number, right: number, bot: number) { ipcRenderer.sendSync("dragwindow", left, top, right, bot); },
	setTitleBarText(text: string) { console.log("[Alt1API Preload] Title: ", text); },
	
	// Fidelity Stubs (Prevents Official Alt1 Library from crashing on load)
	getGameState: () => ({ status: "ready" }),
	setParameters: () => true,
	simulateKey: () => false,
	getMousePos: () => getRsInfo().mousePosition,
	getBounds: () => getRsInfo().clientRect,
	
	// Legacy Event Dispatches (Forces search if the plugin is on an old version)
	search: (text: string) => {
		if ((window as any).search) (window as any).search(text);
	}
};

// Apply standard getters
Object.defineProperties(alt1api_base, getters);

// Create the High-Fidelity Proxy
const alt1api = new Proxy(alt1api_base, {
	get: (target, prop) => {
		if (prop in target) return target[prop];
		console.warn(`[Alt1API Preload] Unsupported property accessed: ${String(prop)}`);
		// Return a generic stub for functions, null for values to prevent "is not a function" errors
		return (prop.toString().startsWith("get") || prop.toString().startsWith("is")) ? (() => null) : null;
	}
});

(window as any).alt1 = alt1api;

ipcRenderer.on("appevent", <T extends keyof alt1types.Alt1EventType>(e, type: T, appevent: alt1types.Alt1EventType[T]) => {
	console.log(`[Alt1API Preload] Received event: ${type}`);
	try {
		if (type == "alt1pressed" && (window as any).alt1onrightclick) {
			console.log("[Alt1API Preload] Dispatching to window.alt1onrightclick");
			(window as any).alt1onrightclick(appevent);
		}
		const events = (alt1api as any).events;
		if (events && Array.isArray(events[type])) {
			const handlers = events[type];
			console.log(`[Alt1API Preload] Dispatching to ${handlers.length} registered handlers for ${type}`);
			for (let handler of handlers) {
				handler(appevent);
			}
			
			// Nuclear Fallback: If no handlers are listening, this app is likely broken or waiting.
			// Force-feed the DOM if it looks like a Wiki search page.
			if (type == "alt1pressed" && handlers.length === 0) {
				const searchTerm = (appevent as any).text;
				console.log("[Alt1API Preload] Fallback: Brute-forcing DOM search for: ", searchTerm);

				// Zero-Reload Strategy: Call the native RuneApps search function if it exists
				if (typeof (window as any).loadobject === "function") {
					console.log("[Alt1API Preload] Fallback: Found loadobject(), calling directly.");
					(window as any).loadobject(searchTerm);
					return;
				}
				
				// Standard RS Wiki and general search box selectors
				const selectors = [
					'input#nameinput',   // RuneApps Wiki
					'input#search',
					'input#searchInput', // Official RS Wiki selector
					'input[name="search"]',
					'input[placeholder*="search"i]',
					'.searchbox input',
					'#search-input'
				];
				
				let searchInput: HTMLInputElement | null = null;
				for (const selector of selectors) {
					searchInput = document.querySelector(selector) as HTMLInputElement;
					if (searchInput) break;
				}

				if (searchInput) {
					searchInput.value = searchTerm;
					searchInput.dispatchEvent(new Event('input', { bubbles: true }));
					searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
					console.log("[Alt1API Preload] Fallback: Enter triggered on observed input");
				} else if (window.location.host.includes("runescape.wiki")) {
					// Hard Fallback: If on a wiki but no input found, navigate directly
					console.log("[Alt1API Preload] Fallback: No input found on Wiki, navigating directly...");
					const query = encodeURIComponent(searchTerm).replace(/'/g, "%27");
					window.location.href = `https://runescape.wiki/w/Special:Search?search=${query}`;
				}
			}
		} else {
			console.log(`[Alt1API Preload] No registered handlers found for ${type}`);
		}
	} catch (e) {
		console.error("[Alt1API Preload] Error in event dispatcher:", e);
	}
});
