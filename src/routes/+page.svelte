<script lang="ts">
	import { onMount } from 'svelte';
	import {
		baseEl, baseFrame, cloneDoc, deleteElementFrom, duplicateElementIn, makeComponentFrom, moveElementIn, findElement, findFrame, resolveColor, resolveEl, template, uid,
		type Doc, type El, type ElementType, type Frame
	} from '../lib/model.js';
	import { componentsToSvelte, documentToHtml, frameToHtml, frameToSvelte } from '../lib/export.js';
	import { deleteDoc, listFiles, loadDoc, parseImport, saveDoc, type FileEntry } from '../lib/storage.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import { Slider } from '$lib/components/ui/slider/index.js';
	import { Switch } from '$lib/components/ui/switch/index.js';

	type Tool = 'select' | 'hand' | 'frame' | 'text' | 'box' | 'button' | 'image' | 'shape' | 'comment';
	type Sel = { kind: 'none' } | { kind: 'frame'; frameId: string } | { kind: 'el'; frameId: string; elId: string };
	interface Drag {
		kind: 'pan' | 'move-frame' | 'move-el' | 'resize' | 'rotate' | 'marquee';
		frameId?: string; elId?: string; corner?: string;
		startClientX: number; startClientY: number; startPtX: number; startPtY: number;
		origX: number; origY: number; origW: number; origH: number; origRot: number;
		centerX: number; centerY: number; moved: boolean;
	}

	let doc: Doc = $state(template('landing'));
	let view = $state({ x: 60, y: 40, zoom: 0.7 });
	let past: Doc[] = $state([]);
	let future: Doc[] = $state([]);
	let sel: Sel = $state({ kind: 'none' });
	let tool: Tool = $state('select');
	let rightTab: 'props' | 'comments' = $state('props');
	let editingId: string | undefined = $state();
	let editingMasterId: string | undefined = $state();
	let spaceDown = $state(false);
	let snapOn = $state(true);
	let gridSize = $state(8);
	let wheelTimer: ReturnType<typeof setTimeout> | undefined;
	let exportScope: 'frame' | 'doc' = $state('frame');
	let theme: 'system' | 'light' | 'dark' = $state('system');
	let osDark = $state(false);
	const isDark = $derived((theme as string) === 'dark' || (theme as string) === 'system' && osDark);
	let files: FileEntry[] = $state([]);
	let savedAt = $state('');
	let saveError = $state('');
	let fileMenuOpen = $state(false);
	let exportOpen = $state(false);
	let mcpOpen = $state(false);
	let exportFrameId = $state('');
	let exportFmt: 'html' | 'svelte' | 'json' = $state('svelte');
	let importError = $state('');
	let copied = $state('');
	let showResolved = $state(true);
	let commentDraft = $state('');
	let newTokenName = $state('');
	let newTokenValue = $state('#0f766e');
	let drag: Drag | undefined = $state();
	let marquee = $state<{ x1: number; y1: number; x2: number; y2: number } | undefined>();
	let wrapEl: HTMLElement | undefined = $state();
	let surfaceEl: HTMLElement | undefined = $state();
	let importInput: HTMLInputElement | undefined = $state();

	const selFrameObj: Frame | undefined = $derived(
		(sel as Sel).kind === 'frame' ? findFrame(doc, (sel as unknown as { frameId: string }).frameId) : (sel as Sel).kind === 'el' ? findFrame(doc, (sel as unknown as { frameId: string }).frameId) : doc.frames[0]
	);
	const selFound = $derived(
		editingMasterId
			? undefined
			: (sel as Sel).kind === 'el'
				? findElement(doc, (sel as unknown as { elId: string }).elId)
				: undefined
	);
	const selRaw: El | undefined = $derived(
		editingMasterId ? doc.components.find((c) => c.id === editingMasterId) : selFound?.el
	);
	const selEl: El | undefined = $derived(selRaw ? resolveEl(selRaw, doc) : undefined);
	const editingMaster: El | undefined = $derived(
		editingMasterId ? doc.components.find((c) => c.id === editingMasterId) : undefined
	);
	const selFrameForEl: Frame | undefined = $derived(selFound?.frame);
	const elementCount = $derived(doc.frames.reduce((n, f) => n + f.elements.length, 0) + doc.components.length);
	const visibleComments = $derived(
		doc.comments.filter((c) => (showResolved || !c.resolved) && (!selFrameObj || c.frameId === selFrameObj.id || sel.kind === 'none'))
	);
	const exportFrame: Frame | undefined = $derived(findFrame(doc, exportFrameId) ?? doc.frames[0]);
	const exportPreview = $derived.by(() => {
		if (!exportFrame) return '';
		if (exportFmt === 'html') return exportScope === 'doc' ? documentToHtml(doc) : frameToHtml(exportFrame, doc);
		if (exportFmt === 'svelte') return frameToSvelte(exportFrame, doc);
		return JSON.stringify(doc, null, 2);
	});

	const POS_FIELDS = new Set(['x', 'y', 'width', 'height', 'name']);

	function refreshFiles() { files = listFiles(); }
	function syncViewport() { doc.viewport = { ...view }; }
	function afterChange() {
		syncViewport();
		const r = saveDoc(doc);
		if (r.ok) { saveError = ''; savedAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
		else saveError = 'Could not save locally (' + r.error + '). Export JSON to keep this design.';
		refreshFiles();
	}
	function pushHistory() {
		past = [...past, cloneDoc(doc)];
		if (past.length > 80) past = past.slice(past.length - 80);
		future = [];
	}
	function commit(mut: () => void) { pushHistory(); mut(); afterChange(); }
	function undo() {
		const prev = past[past.length - 1];
		if (!prev) return;
		future = [...future, cloneDoc(doc)];
		past = past.slice(0, -1);
		doc = prev; view = { ...doc.viewport }; afterChange();
	}
	function redo() {
		const next = future[future.length - 1];
		if (!next) return;
		past = [...past, cloneDoc(doc)];
		future = future.slice(0, -1);
		doc = next; view = { ...doc.viewport }; afterChange();
	}

	function canvasPt(ev: { clientX: number; clientY: number }) {
		const rect = wrapEl?.getBoundingClientRect() ?? { left: 0, top: 0 };
		return { x: (ev.clientX - rect.left - view.x) / view.zoom, y: (ev.clientY - rect.top - view.y) / view.zoom };
	}
	function frameAt(pt: { x: number; y: number }): Frame | undefined {
		for (let i = doc.frames.length - 1; i >= 0; i--) {
			const f = doc.frames[i];
			if (pt.x >= f.x && pt.x <= f.x + f.width && pt.y >= f.y && pt.y <= f.y + f.height) return f;
		}
		return undefined;
	}
	function snapVal(v: number) { return snapOn ? Math.round(v / gridSize) * gridSize : Math.round(v); }

	function beginDrag(ev: PointerEvent, d: Partial<Drag> & { kind: Drag['kind'] }) {
		const pt = canvasPt(ev);
		drag = {
			startClientX: ev.clientX, startClientY: ev.clientY, startPtX: pt.x, startPtY: pt.y,
			origX: 0, origY: 0, origW: 0, origH: 0, origRot: 0, centerX: 0, centerY: 0, moved: false,
			...d
		};
		pushHistory();
		window.addEventListener('pointermove', onWinMove);
		window.addEventListener('pointerup', onWinUp, { once: true });
		window.addEventListener('pointercancel', onWinUp, { once: true });
	}
	function endDragListeners() {
		window.removeEventListener('pointermove', onWinMove);
		window.removeEventListener('pointercancel', onWinUp);
	}

	function onWinMove(ev: PointerEvent) {
		const d = drag;
		if (!d) return;
		if (Math.abs(ev.clientX - d.startClientX) + Math.abs(ev.clientY - d.startClientY) > 2) d.moved = true;
		const pt = canvasPt(ev);
		if (d.kind === 'pan') {
			view = { ...view, x: d.origX + (ev.clientX - d.startClientX), y: d.origY + (ev.clientY - d.startClientY) };
		} else if (d.kind === 'marquee') {
			marquee = { x1: d.startPtX, y1: d.startPtY, x2: pt.x, y2: pt.y };
		} else if (d.kind === 'move-frame' && d.frameId) {
			const f = findFrame(doc, d.frameId);
			if (f) { f.x = snapVal(d.origX + (pt.x - d.startPtX)); f.y = snapVal(d.origY + (pt.y - d.startPtY)); }
		} else if (d.kind === 'move-el' && d.frameId && d.elId) {
			const f = findFrame(doc, d.frameId);
			const found = f?.elements.find((e) => e.id === d.elId);
			if (f && found) {
				if (f.layout === 'none') {
					found.x = snapVal(d.origX + (pt.x - d.startPtX));
					found.y = snapVal(d.origY + (pt.y - d.startPtY));
				} else {
					reorderByPointer(f, found, ev);
				}
			}
		} else if (d.kind === 'resize' && d.frameId && d.elId && d.corner) {
			const found = findElement(doc, d.elId);
			if (found) {
				const el = found.el;
				let dx = pt.x - d.startPtX, dy = pt.y - d.startPtY;
				// un-rotate the canvas delta into element space so rotated elements resize along their own edges
				const rad = (-found.el.rotation * Math.PI) / 180;
				const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
				const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
				dx = lx; dy = ly;
				const c = d.corner;
				let nw = d.origW, nh = d.origH;
				if (c.includes('e')) nw = Math.max(8, d.origW + dx);
				if (c.includes('s')) nh = Math.max(8, d.origH + dy);
				if (c.includes('w')) nw = Math.max(8, d.origW - dx);
				if (c.includes('n')) nh = Math.max(8, d.origH - dy);
				if (ev.shiftKey && d.origW > 0 && d.origH > 0 && (c.length > 1)) {
					const ratio = Math.max(nw / d.origW, nh / d.origH);
					nw = d.origW * ratio; nh = d.origH * ratio;
				}
				el.width = Math.round(nw); el.height = Math.round(nh);
				if (c.includes('w')) el.x = Math.round(d.origX + (d.origW - nw));
				if (c.includes('n')) el.y = Math.round(d.origY + (d.origH - nh));
			}
		} else if (d.kind === 'rotate' && d.frameId && d.elId) {
			const found = findElement(doc, d.elId);
			if (found) {
				let deg = (Math.atan2(pt.y - d.centerY, pt.x - d.centerX) * 180) / Math.PI + 90;
				deg = ((deg % 360) + 360) % 360;
				found.el.rotation = ev.shiftKey ? Math.round(deg / 15) * 15 : Math.round(deg);
			}
		}
	}
	function reorderByPointer(frame: Frame, el: El, ev: PointerEvent) {
		const body = surfaceEl?.querySelector('[data-framebody="' + frame.id + '"]');
		if (!body) return;
		const kids = [...body.querySelectorAll<HTMLElement>('[data-elid]')];
		const vertical = frame.layout === 'vertical';
		let target = frame.elements.length;
		for (let i = 0; i < kids.length; i++) {
			const r = kids[i].getBoundingClientRect();
			const mid = vertical ? r.top + r.height / 2 : r.left + r.width / 2;
			const pos = vertical ? ev.clientY : ev.clientX;
			if (pos < mid) { target = i; break; }
		}
		const from = frame.elements.indexOf(el);
		if (from < 0) return;
		frame.elements.splice(from, 1);
		const at = Math.max(0, Math.min(frame.elements.length, target > from ? target - 1 : target));
		if (at === from) { frame.elements.splice(from, 0, el); return; }
		frame.elements.splice(at, 0, el);
	}
	function onWinUp() {
		endDragListeners();
		const d = drag;
		drag = undefined;
		if (d?.kind === 'marquee' && marquee) {
			const x1 = Math.min(marquee.x1, marquee.x2), x2 = Math.max(marquee.x1, marquee.x2);
			const y1 = Math.min(marquee.y1, marquee.y2), y2 = Math.max(marquee.y1, marquee.y2);
			let picked: Sel = { kind: 'none' };
			for (const f of doc.frames) {
				for (const e of f.elements) {
					if (e.x + f.x <= x2 && e.x + f.x + e.width >= x1 && e.y + f.y <= y2 && e.y + f.y + e.height >= y1) { picked = { kind: 'el', frameId: f.id, elId: e.id }; break; }
				}
				if (picked.kind !== 'none') break;
			}
			sel = picked;
		}
		marquee = undefined;
		if (d?.moved && d.kind !== 'marquee') afterChange();
		else if (d && !d.moved) { past = past.slice(0, -1); }
	}

	function placeAt(ev: PointerEvent) {
		const pt = canvasPt(ev);
		if (tool === 'frame') {
			commit(() => {
				const f = baseFrame({ name: 'Frame ' + (doc.frames.length + 1), x: Math.round(pt.x), y: Math.round(pt.y), width: 800, height: 520 });
				doc.frames.push(f);
				sel = { kind: 'frame', frameId: f.id };
			});
			tool = 'select';
			return;
		}
		const type = tool as ElementType;
		commit(() => {
			let f = frameAt(pt);
			if (!f) {
				f = baseFrame({ name: 'Frame ' + (doc.frames.length + 1), x: Math.round(pt.x - 400), y: Math.round(pt.y - 260), width: 800, height: 520, layout: 'vertical', padding: 32, gap: 14 });
				doc.frames.push(f);
			}
			const el = baseEl({ type, name: type[0].toUpperCase() + type.slice(1) });
			if (f.layout === 'none') { el.x = Math.round(pt.x - f.x - el.width / 2); el.y = Math.round(pt.y - f.y - el.height / 2); }
			f.elements.push(el);
			sel = { kind: 'el', frameId: f.id, elId: el.id };
		});
		tool = 'select';
	}

	function onSurfaceDown(ev: PointerEvent) {
		if (editingId) return;
		const pt = canvasPt(ev);
		if (tool === 'comment') {
			const f = frameAt(pt);
			if (!f) return;
			commit(() => {
				doc.comments.push({ id: uid('cm'), frameId: f.id, x: Math.round(pt.x - f.x), y: Math.round(pt.y - f.y), author: 'You', text: '', resolved: false, createdAt: new Date().toISOString() });
			});
			rightTab = 'comments';
			return;
		}
		if (tool === 'frame' || tool === 'text' || tool === 'box' || tool === 'button' || tool === 'image' || tool === 'shape') {
			placeAt(ev);
			return;
		}
		if (spaceDown || tool === 'hand' || ev.button === 1) {
			beginDrag(ev, { kind: 'pan', origX: view.x, origY: view.y });
			return;
		}
		const f = frameAt(pt);
		if (f) {
			sel = { kind: 'frame', frameId: f.id };
			beginDrag(ev, { kind: 'move-frame', frameId: f.id, origX: f.x, origY: f.y });
		} else {
			sel = { kind: 'none' };
			beginDrag(ev, { kind: 'marquee' });
		}
	}

	function onElDown(ev: PointerEvent, frame: Frame, el: El) {
		ev.stopPropagation();
		if (editingId === el.id) return;
		sel = { kind: 'el', frameId: frame.id, elId: el.id };
		if (spaceDown || tool === 'hand' || ev.button === 1) { beginDrag(ev, { kind: 'pan', origX: view.x, origY: view.y }); return; }
		if (tool === 'comment' || tool === 'frame' || tool === 'text' || tool === 'box' || tool === 'button' || tool === 'image' || tool === 'shape') { onSurfaceDown(ev); return; }
		if (el.locked) return;
		beginDrag(ev, { kind: 'move-el', frameId: frame.id, elId: el.id, origX: el.x, origY: el.y });
	}
	function onHandleDown(ev: PointerEvent, frame: Frame, el: El, corner: string) {
		ev.stopPropagation();
		ev.preventDefault();
		sel = { kind: 'el', frameId: frame.id, elId: el.id };
		if (corner === 'rotate') {
			const wrap = (ev.currentTarget as HTMLElement).closest('[data-elid]');
			const r = wrap?.getBoundingClientRect();
			const wr = wrapEl?.getBoundingClientRect();
			const cx = r && wr ? (r.left + r.width / 2 - wr.left - view.x) / view.zoom : frame.x + el.x + el.width / 2;
			const cy = r && wr ? (r.top + r.height / 2 - wr.top - view.y) / view.zoom : frame.y + el.y + el.height / 2;
			beginDrag(ev, { kind: 'rotate', frameId: frame.id, elId: el.id, centerX: cx, centerY: cy, origRot: el.rotation });
		} else {
			beginDrag(ev, { kind: 'resize', frameId: frame.id, elId: el.id, corner, origX: el.x, origY: el.y, origW: el.width, origH: el.height });
		}
	}
	function onElDbl(ev: MouseEvent, frame: Frame, el: El) {
		if (el.type !== 'text' && el.type !== 'button') return;
		ev.stopPropagation();
		sel = { kind: 'el', frameId: frame.id, elId: el.id };
		editingId = el.id;
		requestAnimationFrame(() => {
			const node = surfaceEl?.querySelector('[data-editing="' + el.id + '"]') as HTMLElement | null;
			node?.focus();
			const range = document.createRange();
			range.selectNodeContents(node ?? document.body);
			const s = window.getSelection();
			s?.removeAllRanges();
			s?.addRange(range);
		});
	}
	let cancelEdit = false;
	function commitTextEdit(ev: FocusEvent, el: El) {
		if (cancelEdit) { cancelEdit = false; editingId = undefined; return; }
		const text = (ev.currentTarget as HTMLElement).textContent ?? '';
		editingId = undefined;
		if (text !== el.text) updateElField('text', text);
	}

	function zoomAtCenter(factor: number) {
		if (!wrapEl) return;
		const rect = wrapEl.getBoundingClientRect();
		const center = { x: (rect.width / 2 - view.x) / view.zoom, y: (rect.height / 2 - view.y) / view.zoom };
		const nz = Math.min(4, Math.max(0.1, view.zoom * factor));
		const px = rect.width / 2, py = rect.height / 2;
		view = { zoom: nz, x: px - center.x * nz, y: py - center.y * nz };
		syncViewport();
	}
	function fitView() {
		if (!wrapEl || doc.frames.length === 0) return;
		const rect = wrapEl.getBoundingClientRect();
		const minX = Math.min(...doc.frames.map((f) => f.x)), minY = Math.min(...doc.frames.map((f) => f.y));
		const maxX = Math.max(...doc.frames.map((f) => f.x + f.width)), maxY = Math.max(...doc.frames.map((f) => f.y + f.height));
		const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
		const z = Math.min(1.5, (rect.width - 80) / bw, (rect.height - 80) / bh);
		view = { zoom: z, x: (rect.width - bw * z) / 2 - minX * z, y: (rect.height - bh * z) / 2 - minY * z };
		syncViewport();
	}

	function updateElField(field: string, value: string | number) {
		if (editingMasterId) {
			const m = doc.components.find((c) => c.id === editingMasterId);
			if (!m) return;
			commit(() => { (m as unknown as Record<string, unknown>)[field] = value; });
			return;
		}
		const found = selFound;
		if (!found) return;
		const raw = found.el;
		commit(() => {
			const rec = raw as unknown as Record<string, unknown>;
			if (raw.componentId && !POS_FIELDS.has(field)) {
				raw.overrides = { ...(raw.overrides ?? {}), [field]: value };
			} else {
				rec[field] = value;
			}
		});
	}
	function updateFrameField(field: string, value: string | number) {
		const f = selFrameObj;
		if (!f) return;
		commit(() => { (f as unknown as Record<string, unknown>)[field] = value; });
	}
	function num(ev: Event) { const v = parseFloat((ev.currentTarget as HTMLInputElement).value); return Number.isFinite(v) ? v : 0; }

	function duplicateSel() {
		if (sel.kind !== 'el') return;
		const found = findElement(doc, sel.elId);
		if (!found) return;
		commit(() => { const copy = duplicateElementIn(doc, found.el.id); if (copy) sel = { kind: 'el', frameId: found.frame.id, elId: copy.id }; });
	}
	function deleteSel() {
		if (sel.kind === 'el') {
			const found = findElement(doc, sel.elId);
			if (!found) return;
			commit(() => { deleteElementFrom(doc, found.el.id); sel = { kind: 'frame', frameId: found.frame.id }; });
		} else if (sel.kind === 'frame') {
			const idx = doc.frames.findIndex((f) => f.id === (sel as unknown as { frameId: string }).frameId);
			if (idx < 0) return;
			commit(() => { const gone = doc.frames[idx].id; doc.frames.splice(idx, 1); doc.comments = doc.comments.filter((c) => c.frameId !== gone); sel = { kind: 'none' }; });
		}
	}
	function makeComponent() {
		const found = selFound;
		if (!found || found.el.componentId) return;
		commit(() => { makeComponentFrom(doc, found.el.id); });
	}
	function detach() {
		const found = selFound;
		if (!found?.el.componentId) return;
		commit(() => {
			const resolved = resolveEl(found.el, doc);
			const keep = { id: found.el.id, x: found.el.x, y: found.el.y, width: found.el.width, height: found.el.height, visible: found.el.visible, locked: found.el.locked, name: found.el.name };
			Object.assign(found.el, resolved, keep);
			found.el.componentId = undefined;
			found.el.overrides = undefined;
		});
	}
	function alignEl(where: string) {
		const found = selFound;
		if (!found) return;
		const f = found.frame, el = found.el;
		commit(() => {
			if (where === 'left') el.x = f.padding;
			if (where === 'center') el.x = Math.round((f.width - el.width) / 2);
			if (where === 'right') el.x = f.width - f.padding - el.width;
			if (where === 'top') el.y = f.padding;
			if (where === 'middle') el.y = Math.round((f.height - el.height) / 2);
			if (where === 'bottom') el.y = f.height - f.padding - el.height;
		});
	}
	function moveInArray(frame: Frame, idx: number, dir: number) {
		const j = idx + dir;
		if (j < 0 || j >= frame.elements.length) return;
		commit(() => { moveElementIn(frame, idx, dir); });
	}

	function download(filename: string, content: string, mime = 'text/plain') {
		const url = URL.createObjectURL(new Blob([content], { type: mime }));
		const a = document.createElement('a');
		a.href = url; a.download = filename; a.click();
		setTimeout(() => URL.revokeObjectURL(url), 2000);
	}
	function slug(s: string) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'finibara'; }
	async function copyText(text: string, label: string) {
		try { await navigator.clipboard.writeText(text); }
		catch {
			const ta = document.createElement('textarea');
			ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
		}
		copied = label;
		setTimeout(() => (copied = ''), 1600);
	}
	function doExport() {
		if (!exportFrame) return;
		if (exportFmt === 'json') download(slug(doc.name) + '.finibara.json', JSON.stringify(doc, null, 2), 'application/json');
		else if (exportFmt === 'html') { if (exportScope === 'doc') download(slug(doc.name) + '.html', documentToHtml(doc), 'text/html'); else download(slug(exportFrame.name) + '.html', frameToHtml(exportFrame, doc), 'text/html'); }
		else {
			download(slug(exportFrame.name) + '.svelte', frameToSvelte(exportFrame, doc), 'text/plain');
			for (const c of componentsToSvelte(doc)) download(c.filename, c.content, 'text/plain');
		}
	}

	function newDoc(kind: 'blank' | 'landing' | 'dashboard' | 'mobile') {
		pushHistory();
		doc = template(kind);
		sel = doc.frames[0] ? { kind: 'frame', frameId: doc.frames[0].id } : { kind: 'none' };
		editingMasterId = undefined;
		view = { ...doc.viewport };
		fileMenuOpen = false;
		afterChange();
	}
	function openDoc(id: string) {
		const loaded = loadDoc(id);
		if (!loaded) { importError = 'That saved design could not be read. A backup copy was kept in browser storage.'; return; }
		pushHistory();
		doc = loaded;
		sel = { kind: 'none' };
		editingMasterId = undefined;
		view = { ...doc.viewport };
		fileMenuOpen = false;
		importError = '';
		afterChange();
	}
	function duplicateDoc() {
		const copy = cloneDoc(doc);
		copy.id = uid('doc'); copy.name = doc.name + ' copy';
		pushHistory();
		doc = copy;
		afterChange();
	}
	function removeCurrentDoc() {
		if (files.length <= 1) { importError = 'Keep at least one saved design. Create another first, then delete this one.'; return; }
		const id = doc.id;
		deleteDoc(id);
		const rest = listFiles();
		importError = '';
		if (rest[0]) openDoc(rest[0].id); else newDoc('blank');
		refreshFiles();
	}
	async function onImportFile(ev: Event) {
		const input = ev.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		if (file.size > 5_000_000) { importError = 'That file is over 5 MB. Finibara imports accept design JSON up to 5 MB.'; return; }
		const text = await file.text();
		const r = parseImport(text);
		if (!r.ok) { importError = 'Import rejected at ' + r.path + ': ' + r.message + '. Your current design is untouched.'; return; }
		pushHistory();
		if (listFiles().some((f) => f.id === r.doc.id)) r.doc.id = uid('doc');
		doc = r.doc;
		sel = { kind: 'none' };
		view = { ...doc.viewport };
		importError = '';
		afterChange();
	}
	async function onImageFile(ev: Event) {
		const input = ev.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file || !selFound) return;
		if (file.size > 2_000_000) { importError = 'That image is over 2 MB. Use a smaller file or an image URL.'; return; }
		if (!file.type.startsWith('image/')) { importError = 'That file is not an image. Choose an image file.'; return; }
		const reader = new FileReader();
		reader.onload = () => updateElField('src', String(reader.result ?? ''));
		reader.readAsDataURL(file);
	}

	function hexOf(value: string | undefined): string {
		const r = resolveColor(value, doc);
		if (r && /^#[0-9a-f]{6}$/i.test(r)) return r;
		if (r && /^#[0-9a-f]{3}$/i.test(r)) return '#' + r.slice(1).split('').map((c) => c + c).join('');
		return '#000000';
	}
	const shadows: El['shadow'][] = ['none', 'sm', 'md', 'lg'];
	const tools: { id: Tool; label: string; key: string }[] = [
		{ id: 'select', label: 'Select', key: 'V' },
		{ id: 'hand', label: 'Hand', key: 'H' },
		{ id: 'frame', label: 'Frame', key: 'F' },
		{ id: 'text', label: 'Text', key: 'T' },
		{ id: 'box', label: 'Box', key: 'B' },
		{ id: 'button', label: 'Button', key: '' },
		{ id: 'image', label: 'Image', key: '' },
		{ id: 'shape', label: 'Shape', key: '' },
		{ id: 'comment', label: 'Comment', key: '' }
	];
	const mcpSnippet = () =>
		'{\n  "mcpServers": {\n    "finibara": {\n      "command": "bun",\n      "args": ["run", "src/server.ts", "/absolute/path/to/design.finibara.json"],\n      "cwd": "<this-repo>/mcp",\n      "env": { "FINIBARA_FILE": "/absolute/path/to/design.finibara.json" }\n    }\n  }\n}';
	const mcpCommand = 'cd <this-repo>/mcp && bun install && FINIBARA_FILE=/absolute/path/to/design.finibara.json bun run src/server.ts';

	$effect(() => {
		const root = document.documentElement;
		root.classList.toggle('dark', isDark);
		if ((theme as string) === 'system') delete root.dataset.theme; else root.dataset.theme = theme as string;
		return () => { root.classList.remove('dark'); delete root.dataset.theme; };
	});
	const announce = $derived.by(() => {
		const name = editingMaster ? 'Component master ' + editingMaster.name : selEl ? selEl.name + ', ' + selEl.type : selFrameObj && (sel as Sel).kind !== 'none' ? selFrameObj.name : '';
		return name ? 'Selected ' + name : '';
	});

	onMount(() => {
		const existing = listFiles();
		if (existing[0]) {
			const loaded = loadDoc(existing[0].id);
			if (loaded) { doc = loaded; view = { ...doc.viewport }; }
		} else {
			doc = template('landing');
			view = { ...doc.viewport };
			saveDoc(doc);
		}
		if (doc.frames[0]) sel = { kind: 'frame', frameId: doc.frames[0].id };
		refreshFiles();
		savedAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
		const onKeyDown = (e: KeyboardEvent) => {
			const t = e.target as HTMLElement;
			const inEditable = t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable;
			if (e.key === ' ') { if (!inEditable && t.tagName !== 'BUTTON') { spaceDown = true; e.preventDefault(); } return; }
			if (inEditable) return;
			if ((t as HTMLElement).closest?.('[role="slider"]')) return;
			if (exportOpen || mcpOpen) return;
			const mod = e.metaKey || e.ctrlKey;
			if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
			if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
			if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSel(); return; }
			if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); afterChange(); return; }
			if (e.key === 'Delete' || e.key === 'Backspace') { deleteSel(); return; }
			if (e.key === 'Escape') { sel = { kind: 'none' }; tool = 'select'; editingMasterId = undefined; return; }
			const k = e.key.toLowerCase();
			const toolKeys: Record<string, Tool> = { v: 'select', h: 'hand', f: 'frame', t: 'text', b: 'box' };
			if (toolKeys[k] && !mod) { tool = toolKeys[k]; return; }
			if ((e.key === '+' || e.key === '=') ) { zoomAtCenter(1.2); return; }
			if (e.key === '-') { zoomAtCenter(1 / 1.2); return; }
			if (e.key.startsWith('Arrow') && selFound && !editingMasterId && !selFound.el.locked) {
				e.preventDefault();
				const step = e.shiftKey ? 10 : 1;
				const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
				const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
				if (!e.repeat) pushHistory();
				selFound.el.x += dx; selFound.el.y += dy;
				return;
			}
		};
		const onKeyUp = (e: KeyboardEvent) => {
			if (e.key === ' ') spaceDown = false;
			if (e.key.startsWith('Arrow')) afterChange();
		};
		const mq = window.matchMedia('(prefers-color-scheme: dark)');
		osDark = mq.matches;
		const onMq = (e: MediaQueryListEvent) => (osDark = e.matches);
		mq.addEventListener('change', onMq);
		window.addEventListener('keydown', onKeyDown);
		window.addEventListener('keyup', onKeyUp);
		return () => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp); mq.removeEventListener('change', onMq); };
	});

	$effect(() => {
		const el = wrapEl;
		if (!el) return;
		const handler = (e: WheelEvent) => {
			e.preventDefault();
			const pt = canvasPt(e);
			if (e.ctrlKey || e.metaKey) {
				const nz = Math.min(4, Math.max(0.1, view.zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
				view = { zoom: nz, x: pt.x * view.zoom + view.x - pt.x * nz, y: pt.y * view.zoom + view.y - pt.y * nz };
				// pt was computed with old zoom; anchor math: screen point stays fixed
				syncViewport();
			} else {
				view = { ...view, x: view.x - e.deltaX, y: view.y - e.deltaY };
				syncViewport();
			}
			clearTimeout(wheelTimer);
			wheelTimer = setTimeout(() => afterChange(), 600);
		};
		el.addEventListener('wheel', handler, { passive: false });
		return () => el.removeEventListener('wheel', handler);
	});

	const cornerPos: Record<string, string> = {
		nw: 'left:-7px;top:-7px;cursor:nwse-resize',
		n: 'left:50%;top:-7px;transform:translateX(-50%);cursor:ns-resize',
		e: 'right:-7px;top:50%;transform:translateY(-50%);cursor:ew-resize',
		s: 'left:50%;bottom:-7px;transform:translateX(-50%);cursor:ns-resize',
		w: 'left:-7px;top:50%;transform:translateY(-50%);cursor:ew-resize',
		ne: 'right:-7px;top:-7px;cursor:nesw-resize',
		sw: 'left:-7px;bottom:-7px;cursor:nesw-resize',
		se: 'right:-7px;bottom:-7px;cursor:nwse-resize'
	};
</script>

<div class="flex h-screen flex-col {isDark ? 'dark' : ''}" data-theme={theme === 'system' ? undefined : theme}>
	<header class="flex flex-wrap items-center gap-2 border-b px-3 py-2" style="background:var(--panel);border-color:var(--line)">
		<span class="text-lg font-extrabold tracking-tight">Finibara</span>
		<span class="sr-only">Design in real HTML and CSS, local first.</span>
		<input class="inp" style="width:190px" bind:value={doc.name} onchange={() => afterChange()} aria-label="Document name" />

		<div class="relative">
			<button class="btn" aria-haspopup="true" aria-expanded={fileMenuOpen} onclick={() => (fileMenuOpen = !fileMenuOpen)}>File</button>
			{#if fileMenuOpen}
				<div class="absolute left-0 top-full z-50 mt-1 w-64 rounded-xl border p-2 shadow-xl" style="background:var(--panel);border-color:var(--line)" role="menu">
					<button class="btn w-full justify-start" onclick={() => newDoc('blank')}>New blank design</button>
					<button class="btn w-full justify-start" onclick={() => newDoc('landing')}>New landing page</button>
					<button class="btn w-full justify-start" onclick={() => newDoc('dashboard')}>New dashboard</button>
					<button class="btn w-full justify-start" onclick={() => newDoc('mobile')}>New mobile screen</button>
					<p class="lbl px-1 pt-2">Open saved</p>
					{#each files as f (f.id)}
						<button class="btn w-full justify-start" onclick={() => openDoc(f.id)}>{f.name}</button>
					{/each}
					<button class="btn w-full justify-start" onclick={duplicateDoc}>Duplicate document</button>
					<button class="btn w-full justify-start" onclick={removeCurrentDoc}>Delete this document</button>
					<button class="btn w-full justify-start" onclick={() => importInput?.click()}>Import JSON file</button>
					<button class="btn w-full justify-start" onclick={() => { fileMenuOpen = false; download(slug(doc.name) + '.finibara.json', JSON.stringify(doc, null, 2), 'application/json'); }}>Export JSON</button>
				</div>
			{/if}
			<input bind:this={importInput} type="file" accept=".json,application/json" class="hidden" onchange={onImportFile} aria-label="Import JSON file" />
		</div>

		<button class="btn" onclick={undo} disabled={past.length === 0} aria-label="Undo">Undo</button>
		<button class="btn" onclick={redo} disabled={future.length === 0} aria-label="Redo">Redo</button>
		<span class="flex items-center gap-1">
			<button class="btn" onclick={() => zoomAtCenter(1 / 1.25)} aria-label="Zoom out">−</button>
			<span class="w-12 text-center text-sm" aria-label="Zoom level">{Math.round(view.zoom * 100)}%</span>
			<button class="btn" onclick={() => zoomAtCenter(1.25)} aria-label="Zoom in">+</button>
			<button class="btn" onclick={fitView}>Fit</button>
		</span>
		<span class="ml-auto flex items-center gap-2">
			{#if saveError}
				<span class="text-sm text-red-600" role="alert">{saveError}</span>
			{:else}
				<span class="text-sm" style="color:var(--mut)">{savedAt ? 'Saved locally · ' + savedAt : 'Not saved yet'}</span>
			{/if}
			<span class="flex items-center gap-2 text-sm">Snap <Switch bind:checked={snapOn} aria-label="Snap to grid" /></span>
			<select class="inp" style="width:64px" bind:value={gridSize} aria-label="Snap grid size in pixels"><option value={1}>1px</option><option value={4}>4px</option><option value={8}>8px</option><option value={16}>16px</option></select>
			<button class="btn" aria-pressed={rightTab === 'comments'} onclick={() => (rightTab = rightTab === 'comments' ? 'props' : 'comments')}>Comments ({doc.comments.filter((c) => !c.resolved).length})</button>
			<button class="btn" onclick={() => { exportFrameId = doc.frames[0]?.id ?? ''; exportOpen = true; }}>Export</button>
			<button class="btn" onclick={() => (mcpOpen = true)}>MCP</button>
			<button class="btn" onclick={() => (theme = theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system')} aria-label="Toggle colour theme">Theme: {theme}</button>
		</span>
	</header>

	{#if importError}
		<div class="border-b px-4 py-2 text-sm text-red-700" style="border-color:var(--line);background:var(--panel2)" role="alert">
			{importError} <button class="btn ml-2" onclick={() => (importError = '')}>Dismiss</button>
		</div>
	{/if}

	<div class="flex min-h-0 flex-1">
		<nav class="flex w-32 shrink-0 flex-col gap-1 border-r p-2" style="background:var(--panel);border-color:var(--line)" aria-label="Tools">
			{#each tools as t (t.id)}
				<button
					class="toolbtn rounded-lg px-2 py-2 text-left text-sm"
					style={tool === t.id ? 'background:var(--acc);color:var(--acc-ink)' : 'color:var(--ink)'}
					aria-current={tool === t.id ? 'true' : undefined}
					onclick={() => (tool = t.id)}
				>
					{t.label}{#if t.key}<span class="float-right opacity-60">{t.key}</span>{/if}
				</button>
			{/each}
			<p class="px-1 pt-3 text-xs leading-relaxed" style="color:var(--mut)">
				Wheel pans. Ctrl + wheel zooms. Double-click text to edit it. Space held down pans too.
			</p>
			<p class="px-1 text-xs" style="color:var(--mut)">{elementCount} elements · {doc.frames.length} frames</p>
		</nav>

		<main class="relative min-w-0 flex-1">
			<div
				bind:this={wrapEl}
				class="absolute inset-0 overflow-hidden"
				style="background:var(--canvas);cursor:{spaceDown || tool === 'hand' ? 'grab' : tool === 'select' ? 'default' : 'crosshair'}"
				role="application"
				aria-label="Design canvas"
				onpointerdown={onSurfaceDown}
				ondragover={(e) => e.preventDefault()}
				ondrop={async (e: DragEvent) => {
					e.preventDefault();
					const file = e.dataTransfer?.files?.[0];
					if (!file || !file.type.startsWith('image/')) return;
					if (file.size > 2_000_000) { importError = 'That image is over 2 MB. Use a smaller file or an image URL.'; return; }
					const reader = new FileReader();
					reader.onload = () => {
						const pt = canvasPt(e as unknown as PointerEvent);
						commit(() => {
							let f = frameAt(pt);
							if (!f) { f = baseFrame({ name: 'Frame ' + (doc.frames.length + 1), x: Math.round(pt.x - 400), y: Math.round(pt.y - 260), width: 800, height: 520, layout: 'vertical', padding: 32, gap: 14 }); doc.frames.push(f); }
							const el = baseEl({ type: 'image', name: 'Dropped image', src: String(reader.result ?? '') });
							if (f.layout === 'none') { el.x = Math.round(pt.x - f.x - 160); el.y = Math.round(pt.y - f.y - 100); }
							f.elements.push(el);
							sel = { kind: 'el', frameId: f.id, elId: el.id };
						});
					};
					reader.readAsDataURL(file);
				}}
			>
				<div
					bind:this={surfaceEl}
					class="absolute left-0 top-0"
					style="width:6000px;height:4000px;transform:translate({view.x}px,{view.y}px) scale({view.zoom});transform-origin:0 0"
				>
					{#each doc.frames as frame (frame.id)}
						{@const frameSel = sel.kind === 'frame' && sel.frameId === frame.id}
						<div
							class="absolute"
							style="left:{frame.x}px;top:{frame.y}px;width:{frame.width}px;height:{frame.height}px"
						>
							<div class="absolute -top-7 left-0 flex items-center gap-2 text-sm font-semibold" style="color:var(--mut)">
								<span style={frameSel ? 'color:var(--acc)' : ''}>{frame.name}</span>
								<span class="font-normal">{frame.width} × {frame.height}</span>
							</div>
							{#if frame.layout === 'none'}
								<div
									data-framebg={frame.id}
									data-framebody={frame.id}
									class="relative h-full w-full"
									style="background:{resolveColor(frame.fill, doc) ?? frame.fill};box-shadow:{frameSel ? '0 0 0 3px var(--sel)' : '0 1px 8px rgb(0 0 0 / 0.18)'}"
									role="button"
									tabindex="-1"
									aria-label="Frame {frame.name}"
								>
									{#each frame.elements as raw (raw.id)}
										{@const el = resolveEl(raw, doc)}
										{#if el.visible}
											{@render elementView(frame, raw, el, true)}
										{/if}
									{/each}
								</div>
							{:else}
								<div
									data-framebg={frame.id}
									data-framebody={frame.id}
									class="flex h-full w-full"
									style="background:{resolveColor(frame.fill, doc) ?? frame.fill};flex-direction:{frame.layout === 'vertical' ? 'column' : 'row'};gap:{frame.gap}px;padding:{frame.padding}px;box-sizing:border-box;box-shadow:{frameSel ? '0 0 0 3px var(--sel)' : '0 1px 8px rgb(0 0 0 / 0.18)'}"
									role="button"
									tabindex="-1"
									aria-label="Frame {frame.name}"
								>
									{#each frame.elements as raw (raw.id)}
										{@const el = resolveEl(raw, doc)}
										{#if el.visible}
											{@render elementView(frame, raw, el, false)}
										{/if}
									{/each}
								</div>
							{/if}
							{#each doc.comments.filter((c) => c.frameId === frame.id) as c (c.id)}
								<button
									class="absolute z-20 flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold shadow"
									style="left:{c.x - 14}px;top:{c.y - 14}px;background:{c.resolved ? 'var(--mut)' : 'var(--acc)'};color:var(--acc-ink)"
									aria-label="Comment: {c.text || 'empty comment'}"
									onclick={() => { rightTab = 'comments'; }}
								>{doc.comments.filter((x) => x.frameId === frame.id).indexOf(c) + 1}</button>
							{/each}
						</div>
					{/each}
					{#if marquee}
						<div class="absolute z-30 border" style="left:{Math.min(marquee.x1, marquee.x2)}px;top:{Math.min(marquee.y1, marquee.y2)}px;width:{Math.abs(marquee.x2 - marquee.x1)}px;height:{Math.abs(marquee.y2 - marquee.y1)}px;border-color:var(--acc);background:color-mix(in srgb, var(--acc) 12%, transparent)"></div>
					{/if}
					{#if doc.frames.length === 0}
						<div class="absolute left-24 top-24 max-w-sm rounded-2xl border p-5" style="background:var(--panel);border-color:var(--line)">
							<p class="font-bold">An empty canvas, ready when you are.</p>
							<p class="pt-1 text-sm" style="color:var(--mut)">Pick the Frame tool and click, or open File and start from a template.</p>
							<button class="btn acc mt-3" onclick={() => newDoc('landing')}>Start from the landing template</button>
						</div>
					{/if}
				</div>
			</div>
			<p class="sr-only" aria-live="polite">{announce}</p>
			<div class="pointer-events-none absolute bottom-3 left-3 rounded-lg border px-3 py-1 text-xs shadow" style="background:var(--panel);border-color:var(--line);color:var(--mut)">
				{tool === 'select' ? 'Drag frames and elements. Double-click text to edit.' : tool === 'hand' || spaceDown ? 'Drag to pan.' : 'Click on the canvas to place. Esc returns to Select.'} · {Math.round(view.zoom * 100)}%
			</div>
		</main>

		<aside class="flex w-80 shrink-0 flex-col border-l" style="background:var(--panel);border-color:var(--line)" aria-label="Inspector">
			<div class="flex gap-1 border-b p-2" style="border-color:var(--line)">
				<button class="btn" aria-pressed={rightTab === 'props'} onclick={() => (rightTab = 'props')}>Properties</button>
				<button class="btn" aria-pressed={rightTab === 'comments'} onclick={() => (rightTab = 'comments')}>Comments</button>
			</div>
			<div class="min-h-0 flex-1 overflow-y-auto p-3">
				{#if rightTab === 'comments'}
					<div class="flex flex-col gap-3">
						<p class="text-sm" style="color:var(--mut)">Use the Comment tool, then click a frame to pin a note. Pins travel inside the JSON file.</p>
						<label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={showResolved} /> Show resolved</label>
						{#each visibleComments as c (c.id)}
							{@const frame = findFrame(doc, c.frameId)}
							<div class="rounded-xl border p-3" style="border-color:var(--line);background:var(--panel2)">
								<p class="text-xs font-semibold">{frame?.name ?? 'Frame'} · {c.author}{c.resolved ? ' · resolved' : ''}</p>
								<input class="inp mt-2" value={c.text} placeholder="Write a comment…" aria-label="Comment text"
									onchange={(e) => commit(() => { c.text = (e.currentTarget as HTMLInputElement).value; })} />
								<div class="flex gap-2 pt-2">
									<button class="btn" onclick={() => commit(() => { c.resolved = !c.resolved; })}>{c.resolved ? 'Reopen' : 'Resolve'}</button>
									<button class="btn" onclick={() => commit(() => { doc.comments = doc.comments.filter((x) => x.id !== c.id); })}>Delete</button>
								</div>
							</div>
						{:else}
							<p class="text-sm" style="color:var(--mut)">No comments here yet.</p>
						{/each}
					</div>
				{:else}
					<div class="flex flex-col gap-4">
						{#if editingMaster}
							<div class="rounded-xl border p-3" style="border-color:var(--acc);background:var(--panel2)">
								<p class="text-sm font-bold">Editing component master: {editingMaster.name}</p>
								<p class="text-xs" style="color:var(--mut)">Instances on the canvas follow these fields. Position and size stay per instance.</p>
								<button class="btn mt-2" onclick={() => (editingMasterId = undefined)}>Done editing master</button>
							</div>
						{/if}

						<section aria-label="Layers">
							<h2 class="lbl">Layers</h2>
							<div class="flex flex-col gap-1 pt-2">
								{#each doc.frames as frame (frame.id)}
									<div class="flex items-center gap-1 rounded-lg px-1 py-1" style={sel.kind === 'frame' && sel.frameId === frame.id ? 'background:var(--panel2)' : ''}>
										<input class="inp font-semibold" value={frame.name} aria-label="Frame name (rename)" onfocus={() => { editingMasterId = undefined; sel = { kind: 'frame', frameId: frame.id }; }}
											onchange={(e) => commit(() => { frame.name = (e.currentTarget as HTMLInputElement).value || frame.name; })} />
									</div>
									{#each frame.elements as raw, i (raw.id)}
										{@const el = resolveEl(raw, doc)}
										<div class="flex items-center gap-1 rounded-lg py-0.5 pl-4 pr-1" style={sel.kind === 'el' && sel.elId === raw.id ? 'background:var(--panel2)' : ''}>
											<button class="min-w-0 flex-1 truncate text-left text-sm" onclick={() => { editingMasterId = undefined; sel = { kind: 'el', frameId: frame.id, elId: raw.id }; }}>
												{el.name}{raw.componentId ? ' ⧉' : ''}
											</button>
											<button class="btn" style="padding:.15rem .4rem" aria-label="Move {el.name} up" onclick={() => moveInArray(frame, i, -1)}>↑</button>
											<button class="btn" style="padding:.15rem .4rem" aria-label="Move {el.name} down" onclick={() => moveInArray(frame, i, 1)}>↓</button>
											<button class="btn" style="padding:.15rem .4rem" aria-label="Toggle visibility of {el.name}" aria-pressed={el.visible}
												onclick={() => commit(() => { raw.visible = !raw.visible; })}>{el.visible ? '◉' : '○'}</button>
											<button class="btn" style="padding:.15rem .4rem" aria-label="Toggle lock of {el.name}" aria-pressed={raw.locked}
												onclick={() => commit(() => { raw.locked = !raw.locked; })}>{raw.locked ? '🔒' : '🔓'}</button>
										</div>
									{/each}
								{/each}
								{#if doc.components.length > 0}
									<p class="lbl pt-3">Components</p>
									{#each doc.components as master (master.id)}
										<span class="flex gap-1">
										<button class="btn flex-1 justify-start" onclick={() => { editingMasterId = master.id; sel = { kind: 'none' }; }}>{master.name} · edit master</button>
										<button class="btn" aria-label="Add instance of {master.name}" onclick={() => commit(() => { const f = (sel as Sel).kind !== 'none' ? selFrameObj : doc.frames[0]; if (!f) return; const inst: El = { id: uid('el'), type: master.type, name: master.name + ' instance', x: f.layout === 'none' ? Math.min(48, Math.max(0, f.width - master.width - 16)) : 0, y: f.layout === 'none' ? Math.min(48, Math.max(0, f.height - master.height - 16)) : 0, width: master.width, height: master.height, rotation: 0, opacity: 1, visible: true, locked: false, componentId: master.id }; f.elements.push(inst); sel = { kind: 'el', frameId: f.id, elId: inst.id }; })}>+ Instance</button>
									</span>
									{/each}
								{/if}
							</div>
						</section>

						{#if selEl && selRaw}
							<section aria-label="Element properties" class="flex flex-col gap-3 border-t pt-3" style="border-color:var(--line)">
								<h2 class="lbl">Element · {selEl.type}</h2>
								<label class="lbl">Name <input class="inp mt-1" value={selEl.name} onchange={(e) => updateElField('name', (e.currentTarget as HTMLInputElement).value)} /></label>
								<div class="grid grid-cols-4 gap-2">
									<label class="lbl">X <input class="inp mt-1" type="number" value={selRaw.x} onchange={(e) => updateElField('x', num(e))} /></label>
									<label class="lbl">Y <input class="inp mt-1" type="number" value={selRaw.y} onchange={(e) => updateElField('y', num(e))} /></label>
									<label class="lbl">W <input class="inp mt-1" type="number" value={selRaw.width} onchange={(e) => updateElField('width', num(e))} /></label>
									<label class="lbl">H <input class="inp mt-1" type="number" value={selRaw.height} onchange={(e) => updateElField('height', num(e))} /></label>
								</div>
								<div class="grid grid-cols-2 gap-2">
									<label class="lbl">Rotate° <input class="inp mt-1" type="number" value={selRaw.rotation} onchange={(e) => updateElField('rotation', num(e))} /></label>
									<span class="lbl">Opacity
									{#key selRaw.id}<span class="mt-2 block px-1"><Slider type="single" min={0.1} max={1} step={0.05} value={selEl.opacity} onValueCommit={(v) => updateElField('opacity', v)} aria-label="Opacity" /></span>{/key}
								</span>
								</div>
								{#if selEl.type === 'text' || selEl.type === 'button'}
									<label class="lbl">Text <textarea class="inp mt-1" rows="2" value={selEl.text ?? ''} onchange={(e) => updateElField('text', (e.currentTarget as HTMLTextAreaElement).value)}></textarea></label>
									<div class="grid grid-cols-3 gap-2">
										<label class="lbl">Size <input class="inp mt-1" type="number" value={selEl.fontSize ?? 16} onchange={(e) => updateElField('fontSize', num(e))} /></label>
										<label class="lbl">Weight
											<select class="inp mt-1" value={String(selEl.fontWeight ?? 400)} onchange={(e) => updateElField('fontWeight', num(e))}>
												<option value="400">Regular</option><option value="600">Semi</option><option value="700">Bold</option><option value="800">Extra</option>
											</select>
										</label>
										<label class="lbl">Align
											<select class="inp mt-1" value={selEl.align ?? 'left'} onchange={(e) => updateElField('align', (e.currentTarget as HTMLSelectElement).value)}>
												<option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
											</select>
										</label>
									</div>
								{/if}
								{#if selEl.type === 'image'}
									<label class="lbl">Image URL <input class="inp mt-1" value={selEl.src ?? ''} placeholder="https://…" onchange={(e) => updateElField('src', (e.currentTarget as HTMLInputElement).value)} /></label>
									<label class="lbl">Or upload (max 2 MB) <input class="inp mt-1" type="file" accept="image/*" onchange={onImageFile} /></label>
								{/if}
								<div>
									<span class="lbl">Fill</span>
									<div class="flex items-center gap-2 pt-1">
										<input type="color" value={hexOf(selEl.fill)} aria-label="Fill colour" onchange={(e) => updateElField('fill', (e.currentTarget as HTMLInputElement).value)} />
										<input class="inp" value={selEl.fill ?? ''} placeholder="#0f766e or token name" aria-label="Fill value" onchange={(e) => updateElField('fill', (e.currentTarget as HTMLInputElement).value)} />
									</div>
									<span class="lbl pt-2 block">Text colour</span>
									<div class="flex items-center gap-2 pt-1">
										<input type="color" value={hexOf(selEl.color ?? '#1c1917')} aria-label="Text colour" onchange={(e) => updateElField('color', (e.currentTarget as HTMLInputElement).value)} />
										<input class="inp" value={selEl.color ?? ''} placeholder="#1c1917 or token name" aria-label="Text colour value" onchange={(e) => updateElField('color', (e.currentTarget as HTMLInputElement).value)} />
									</div>
								</div>
								<div class="grid grid-cols-2 gap-2">
									<label class="lbl">Radius <input class="inp mt-1" type="number" value={selEl.radius ?? 0} onchange={(e) => updateElField('radius', num(e))} /></label>
									<label class="lbl">Border <input class="inp mt-1" type="number" value={selEl.borderWidth ?? 0} onchange={(e) => updateElField('borderWidth', num(e))} /></label>
									<label class="lbl">Border colour <input class="inp mt-1" value={selEl.borderColor ?? ''} placeholder="#00000033" onchange={(e) => updateElField('borderColor', (e.currentTarget as HTMLInputElement).value)} /></label>
									<label class="lbl">Shadow
										<select class="inp mt-1" value={selEl.shadow ?? 'none'} onchange={(e) => updateElField('shadow', (e.currentTarget as HTMLSelectElement).value)}>
											{#each shadows as s (s)}<option value={s}>{s}</option>{/each}
										</select>
									</label>
								</div>
								<input class="inp" value={selEl.fontFamily ?? ''} placeholder="Font family (blank = default)" aria-label="Font family" onchange={(e) => updateElField('fontFamily', (e.currentTarget as HTMLInputElement).value)} />
								<div class="flex flex-wrap gap-1">
									<button class="btn" onclick={() => alignEl('left')}>Align left</button>
									<button class="btn" onclick={() => alignEl('center')}>Centre</button>
									<button class="btn" onclick={() => alignEl('right')}>Right</button>
									<button class="btn" onclick={() => alignEl('top')}>Top</button>
									<button class="btn" onclick={() => alignEl('middle')}>Middle</button>
									<button class="btn" onclick={() => alignEl('bottom')}>Bottom</button>
								</div>
								<div class="flex flex-wrap gap-1">
									<button class="btn" onclick={duplicateSel}>Duplicate</button>
									<button class="btn" onclick={deleteSel}>Delete</button>
									{#if !selRaw.componentId && !editingMaster}
										<button class="btn" onclick={makeComponent}>Make component</button>
									{/if}
									{#if selRaw.componentId}
										<button class="btn" onclick={detach}>Detach</button>
									{/if}
								</div>
							</section>
						{:else if selFrameObj && sel.kind === 'frame'}
							<section aria-label="Frame properties" class="flex flex-col gap-3 border-t pt-3" style="border-color:var(--line)">
								<h2 class="lbl">Frame</h2>
								<div class="grid grid-cols-4 gap-2">
									<label class="lbl">X <input class="inp mt-1" type="number" value={selFrameObj.x} onchange={(e) => updateFrameField('x', num(e))} /></label>
									<label class="lbl">Y <input class="inp mt-1" type="number" value={selFrameObj.y} onchange={(e) => updateFrameField('y', num(e))} /></label>
									<label class="lbl">W <input class="inp mt-1" type="number" value={selFrameObj.width} onchange={(e) => updateFrameField('width', num(e))} /></label>
									<label class="lbl">H <input class="inp mt-1" type="number" value={selFrameObj.height} onchange={(e) => updateFrameField('height', num(e))} /></label>
								</div>
								<label class="lbl">Fill
									<span class="flex items-center gap-2 pt-1">
										<input type="color" value={hexOf(selFrameObj.fill)} aria-label="Frame fill colour" onchange={(e) => updateFrameField('fill', (e.currentTarget as HTMLInputElement).value)} />
										<input class="inp" value={selFrameObj.fill} onchange={(e) => updateFrameField('fill', (e.currentTarget as HTMLInputElement).value)} />
									</span>
								</label>
								<label class="lbl">Layout
									<select class="inp mt-1" value={selFrameObj.layout} onchange={(e) => updateFrameField('layout', (e.currentTarget as HTMLSelectElement).value)}>
										<option value="none">None (free position)</option>
										<option value="vertical">Vertical stack</option>
										<option value="horizontal">Horizontal row</option>
									</select>
								</label>
								{#if selFrameObj.layout !== 'none'}
									<div class="grid grid-cols-2 gap-2">
										<label class="lbl">Gap <input class="inp mt-1" type="number" value={selFrameObj.gap} onchange={(e) => updateFrameField('gap', num(e))} /></label>
										<label class="lbl">Padding <input class="inp mt-1" type="number" value={selFrameObj.padding} onchange={(e) => updateFrameField('padding', num(e))} /></label>
									</div>
									<p class="text-xs" style="color:var(--mut)">In a layout frame, dragging an element reorders it instead of moving it freely.</p>
								{/if}
								<button class="btn" onclick={deleteSel}>Delete frame</button>
							</section>
						{:else}
							<p class="border-t pt-3 text-sm" style="border-color:var(--line);color:var(--mut)">Nothing selected. Click a frame border or an element, or pick from Layers above.</p>
						{/if}

						<section aria-label="Design tokens" class="border-t pt-3" style="border-color:var(--line)">
							<h2 class="lbl">Tokens</h2>
							<div class="flex flex-wrap gap-1 pt-2">
								{#each doc.tokens.filter((t) => t.kind === 'color') as t (t.name)}
									<button class="btn" title="{t.name}: {t.value}" onclick={() => { if ((sel as Sel).kind === 'el' && selEl) updateElField('fill', t.name); else if ((sel as Sel).kind === 'frame') updateFrameField('fill', t.name); }}>
										<span class="inline-block h-3 w-3 rounded-full border" style="background:{t.value}"></span>{t.name}
									</button>
								{/each}
							</div>
							<div class="flex gap-2 pt-2">
								<input class="inp" placeholder="token-name" bind:value={newTokenName} aria-label="New token name" />
								<input class="inp" placeholder="#000000 or oklch(…)" bind:value={newTokenValue} aria-label="New token value" />
								<button class="btn" onclick={() => { if (!newTokenName.trim()) return; commit(() => { const nm = newTokenName.trim(); const ex = doc.tokens.find((x) => x.name === nm); if (ex) { ex.value = newTokenValue.trim(); ex.kind = 'color'; } else doc.tokens.push({ name: nm, value: newTokenValue.trim(), kind: 'color' }); }); newTokenName = ''; }}>Add</button>
							</div>
							<p class="pt-1 text-xs" style="color:var(--mut)">Click a token with an element or frame selected to apply it as the fill. Export resolves names to CSS variables.</p>
						</section>
					</div>
				{/if}
			</div>
		</aside>
	</div>

	<Dialog.Root bind:open={exportOpen}>
			<Dialog.Content class="max-w-2xl" showCloseButton={false} aria-label="Export design">
				<Dialog.Title class="text-lg font-bold">Export</Dialog.Title>
				<Dialog.Description class="sr-only">Download this frame or document as HTML, a Svelte component, or JSON.</Dialog.Description>
				<div class="flex flex-wrap gap-2 pt-3">
					<label class="lbl">Frame
						<select class="inp mt-1" bind:value={exportFrameId}>
							{#each doc.frames as f (f.id)}<option value={f.id}>{f.name}</option>{/each}
						</select>
					</label>
					<span class="lbl">Scope
						<span class="mt-1 flex gap-1">
							<button class="btn" aria-pressed={exportScope === 'frame'} onclick={() => (exportScope = 'frame')}>Selected frame</button>
							<button class="btn" aria-pressed={exportScope === 'doc'} onclick={() => (exportScope = 'doc')}>Whole document</button>
						</span>
					</span>
				</div>
				<div class="flex gap-2 pt-3" role="group" aria-label="Format">
					<button class="btn" aria-pressed={exportFmt === 'html'} onclick={() => (exportFmt = 'html')}>HTML file</button>
					<button class="btn" aria-pressed={exportFmt === 'svelte'} onclick={() => (exportFmt = 'svelte')}>Svelte component</button>
					<button class="btn" aria-pressed={exportFmt === 'json'} onclick={() => (exportFmt = 'json')}>JSON file</button>
				</div>
				<textarea class="inp mt-3 font-mono text-xs" rows="12" readonly value={exportPreview} aria-label="Export preview"></textarea>
				<div class="flex gap-2 pt-3">
					<Button onclick={doExport}>Download</Button>
					<button class="btn" onclick={() => copyText(exportPreview, 'export')}>{copied === 'export' ? 'Copied' : 'Copy'}</button>
					<Button variant="outline" onclick={() => (exportOpen = false)}>Close</Button>
				</div>
				<p class="pt-2 text-xs" style="color:var(--mut)">Svelte export also downloads one file per component master. HTML export of a frame is a single standalone file.</p>
			</Dialog.Content>
		</Dialog.Root>

	<Dialog.Root bind:open={mcpOpen}>
			<Dialog.Content class="max-w-2xl" showCloseButton={false} aria-label="MCP server setup">
				<Dialog.Title class="text-lg font-bold">Let agents edit your designs</Dialog.Title>
				<Dialog.Description class="sr-only">Copy an MCP configuration for your editor, or download this design as JSON for the Finibara MCP server to edit.</Dialog.Description>
				<p class="pt-2 text-sm" style="color:var(--mut)">Export JSON first, then point the MCP server at that file. Agents can list frames, add and update elements, export a frame, and pin comments. Writes are atomic; the file is re-read on every call.</p>
				<p class="lbl pt-4">Run</p>
				<pre class="mt-1 overflow-x-auto rounded-lg border p-3 text-xs" style="border-color:var(--line);background:var(--panel2)">{mcpCommand}</pre>
				<p class="lbl pt-3">Host config</p>
				<pre class="mt-1 overflow-x-auto rounded-lg border p-3 text-xs" style="border-color:var(--line);background:var(--panel2)">{mcpSnippet()}</pre>
				<p class="lbl pt-3">VS Code (.vscode/mcp.json)</p>
				<pre class="mt-1 overflow-x-auto rounded-lg border p-3 text-xs" style="border-color:var(--line);background:var(--panel2)">{'{\n  "servers": {\n    "finibara": {\n      "type": "stdio",\n      "command": "bun",\n      "args": ["run", "<this-repo>/mcp/src/server.ts", "<design.finibara.json>"]\n    }\n  }\n}'}</pre>
				<p class="lbl pt-3">Codex (~/.codex/config.toml)</p>
				<pre class="mt-1 overflow-x-auto rounded-lg border p-3 text-xs" style="border-color:var(--line);background:var(--panel2)">{'[mcp_servers.finibara]\ncommand = "bun"\nargs = ["run", "<this-repo>/mcp/src/server.ts"]\n\n[mcp_servers.finibara.env]\nFINIBARA_FILE = "<design.finibara.json>"'}</pre>
				<div class="flex gap-2 pt-3">
					<button class="btn" onclick={() => copyText(mcpSnippet(), 'mcp')}>{copied === 'mcp' ? 'Copied' : 'Copy config'}</button>
					<button class="btn" onclick={() => download(slug(doc.name) + '.finibara.json', JSON.stringify(doc, null, 2), 'application/json')}>Download this design as JSON</button>
					<Button variant="outline" onclick={() => (mcpOpen = false)}>Close</Button>
				</div>
			</Dialog.Content>
		</Dialog.Root>
</div>

{#snippet elementView(frame: Frame, raw: El, el: El, absolute: boolean)}
	{@const isSel = sel.kind === 'el' && sel.elId === raw.id}
	{@const editing = editingId === raw.id}
	<div
		data-elid={raw.id}
		tabindex="-1"
		role="button"
		aria-label="{el.type} {el.name}"
		class="group/el"
		style="position:{absolute ? 'absolute' : 'relative'};{absolute ? 'left:' + raw.x + 'px;top:' + raw.y + 'px;' : ''}width:{raw.width}px;height:{raw.height}px;opacity:{raw.opacity};transform:rotate({raw.rotation}deg);flex:none;cursor:{raw.locked ? 'not-allowed' : 'move'}"
		onpointerdown={(e) => onElDown(e, frame, raw)}
		ondblclick={(e) => onElDbl(e, frame, raw)}
	>
		{#if el.type === 'image'}
			{#if el.src}
				<img alt="" src={el.src} draggable="false" class="h-full w-full object-cover" style="border-radius:{el.radius ?? 0}px;box-shadow:{el.shadow === 'sm' ? '0 1px 3px rgb(0 0 0 / .12)' : el.shadow === 'md' ? '0 4px 14px rgb(0 0 0 / .16)' : el.shadow === 'lg' ? '0 12px 32px rgb(0 0 0 / .22)' : 'none'}" />
			{:else}
				<div class="flex h-full w-full items-center justify-center border border-dashed text-sm" style="border-color:var(--line);border-radius:{el.radius ?? 0}px;background:{resolveColor(el.fill, doc) ?? '#e7e5e4'};color:var(--mut)">Image — set a URL in Properties</div>
			{/if}
		{:else if el.type === 'button'}
			<button
				type="button"
				class="flex h-full w-full items-center justify-center"
				style="background:{resolveColor(el.fill, doc) ?? '#0f766e'};color:{resolveColor(el.color, doc) ?? '#fff'};font-size:{el.fontSize ?? 15}px;font-weight:{el.fontWeight ?? 600};border-radius:{el.radius ?? 10}px;border:{el.borderWidth ? el.borderWidth + 'px solid ' + (el.borderColor ?? '#0003') : 'none'};padding:{el.padding ?? 10}px;box-shadow:{el.shadow === 'sm' ? '0 1px 3px rgb(0 0 0 / .12)' : el.shadow === 'md' ? '0 4px 14px rgb(0 0 0 / .16)' : el.shadow === 'lg' ? '0 12px 32px rgb(0 0 0 / .22)' : 'none'}"
				tabindex="-1"
				onclick={(e) => e.preventDefault()}
				onpointerdown={(e) => onElDown(e, frame, raw)}
				ondblclick={(e) => onElDbl(e, frame, raw)}
			>
				{#if editing}
					<span data-editing={raw.id} contenteditable="true" role="textbox" aria-label="Edit text" tabindex="0" class="outline-none" onblur={(e) => commitTextEdit(e, raw)} onkeydown={(e) => { if (e.key === 'Enter') (e.currentTarget as HTMLElement).blur(); if (e.key === 'Escape') { cancelEdit = true; (e.currentTarget as HTMLElement).textContent = el.text ?? ''; (e.currentTarget as HTMLElement).blur(); } }}>{el.text}</span>
				{:else}{el.text}{/if}
			</button>
		{:else if el.type === 'text'}
			<div
				class="h-full w-full overflow-hidden"
				style="color:{resolveColor(el.color, doc) ?? 'inherit'};font-size:{el.fontSize ?? 16}px;font-weight:{el.fontWeight ?? 400};font-family:{resolveColor(el.fontFamily, doc) ?? 'inherit'};text-align:{el.align ?? 'left'};line-height:1.35"
			>
				{#if editing}
					<span data-editing={raw.id} contenteditable="true" role="textbox" aria-label="Edit text" tabindex="0" class="block outline-none" onblur={(e) => commitTextEdit(e, raw)} onkeydown={(e) => { if (e.key === 'Enter') (e.currentTarget as HTMLElement).blur(); if (e.key === 'Escape') { cancelEdit = true; (e.currentTarget as HTMLElement).textContent = el.text ?? ''; (e.currentTarget as HTMLElement).blur(); } }}>{el.text}</span>
				{:else}{el.text}{/if}
			</div>
		{:else}
			<div
				class="h-full w-full"
				style="background:{resolveColor(el.fill, doc) ?? 'transparent'};border-radius:{el.radius ?? 0}px;border:{el.borderWidth ? el.borderWidth + 'px solid ' + (el.borderColor ?? '#0003') : 'none'};box-shadow:{el.shadow === 'sm' ? '0 1px 3px rgb(0 0 0 / .12)' : el.shadow === 'md' ? '0 4px 14px rgb(0 0 0 / .16)' : el.shadow === 'lg' ? '0 12px 32px rgb(0 0 0 / .22)' : 'none'};padding:{el.padding ?? 0}px"
			>
				{#if el.text}<span style="color:{resolveColor(el.color, doc) ?? 'inherit'};font-size:{el.fontSize ?? 14}px">{el.text}</span>{/if}
			</div>
		{/if}
		{#if isSel && !raw.locked}
			<div class="pointer-events-none absolute inset-0 z-10" style="box-shadow:0 0 0 2px var(--sel);outline:1px dashed var(--sel)"></div>
			{#each ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as corner (corner)}
				<div
					data-handle={corner}
					class="absolute z-20 h-3.5 w-3.5 rounded-full border-2 bg-white"
					style="{cornerPos[corner]};border-color:var(--sel);pointer-events:auto"
					onpointerdown={(e) => onHandleDown(e, frame, raw, corner)}
					role="button"
					tabindex="-1"
					aria-label="Resize {corner}"
				></div>
			{/each}
			<div
				data-handle="rotate"
				class="absolute -top-9 left-1/2 z-20 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-full border-2 bg-white text-[10px]"
				style="border-color:var(--sel);pointer-events:auto;cursor:grab;color:var(--sel)"
				onpointerdown={(e) => onHandleDown(e, frame, raw, 'rotate')}
				role="button"
				tabindex="-1"
				aria-label="Rotate"
			>↻</div>
		{:else if isSel}
			<div class="pointer-events-none absolute inset-0 z-10" style="box-shadow:0 0 0 2px var(--sel)"></div>
		{/if}
		{#if raw.componentId && editingMasterId}
			<div class="pointer-events-none absolute inset-0 z-10" style="box-shadow:0 0 0 2px dashed"></div>
		{/if}
	</div>
{/snippet}

<style>
	.toolbtn:hover { background: var(--panel2); }
</style>