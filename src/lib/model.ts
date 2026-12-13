import * as v from 'valibot';

export const SCHEMA_VERSION = 1;

export type ElementType = 'text' | 'box' | 'button' | 'image' | 'shape';
export type LayoutMode = 'none' | 'vertical' | 'horizontal';
export type Shadow = 'none' | 'sm' | 'md' | 'lg';

export interface El {
	id: string;
	type: ElementType;
	name: string;
	x: number; y: number; width: number; height: number;
	rotation: number; opacity: number;
	visible: boolean; locked: boolean;
	componentId?: string;
	overrides?: Record<string, string | number>;
	text?: string;
	src?: string;
	fill?: string;
	color?: string;
	fontFamily?: string;
	fontSize?: number;
	fontWeight?: number;
	align?: 'left' | 'center' | 'right';
	radius?: number;
	borderWidth?: number;
	borderColor?: string;
	padding?: number;
	shadow?: Shadow;
}

export interface Frame {
	id: string;
	name: string;
	x: number; y: number; width: number; height: number;
	fill: string;
	padding: number;
	layout: LayoutMode;
	gap: number;
	elements: El[];
}

export interface Token { name: string; value: string; kind: 'color' | 'font' | 'radius' | 'spacing' }
export interface CommentRec { id: string; frameId: string; x: number; y: number; author: string; text: string; resolved: boolean; createdAt: string }

export interface Doc {
	schema: number;
	id: string;
	name: string;
	tokens: Token[];
	components: El[];
	frames: Frame[];
	comments: CommentRec[];
	viewport: { x: number; y: number; zoom: number };
}

const elSchema = v.object({
	id: v.string(), type: v.picklist(['text', 'box', 'button', 'image', 'shape']), name: v.string(),
	x: v.number(), y: v.number(), width: v.number(), height: v.number(),
	rotation: v.number(), opacity: v.number(), visible: v.boolean(), locked: v.boolean(),
	componentId: v.optional(v.string()), overrides: v.optional(v.record(v.string(), v.union([v.string(), v.number()]))),
	text: v.optional(v.string()), src: v.optional(v.string()), fill: v.optional(v.string()), color: v.optional(v.string()),
	fontFamily: v.optional(v.string()), fontSize: v.optional(v.number()), fontWeight: v.optional(v.number()),
	align: v.optional(v.picklist(['left', 'center', 'right'])), radius: v.optional(v.number()),
	borderWidth: v.optional(v.number()), borderColor: v.optional(v.string()), padding: v.optional(v.number()),
	shadow: v.optional(v.picklist(['none', 'sm', 'md', 'lg']))
});
const frameSchema = v.object({
	id: v.string(), name: v.string(), x: v.number(), y: v.number(), width: v.number(), height: v.number(),
	fill: v.string(), padding: v.number(), layout: v.picklist(['none', 'vertical', 'horizontal']), gap: v.number(),
	elements: v.array(elSchema)
});
export const docSchema = v.object({
	schema: v.literal(1), id: v.string(), name: v.string(),
	tokens: v.array(v.object({ name: v.string(), value: v.string(), kind: v.picklist(['color', 'font', 'radius', 'spacing']) })),
	components: v.array(elSchema), frames: v.array(frameSchema),
	comments: v.array(v.object({ id: v.string(), frameId: v.string(), x: v.number(), y: v.number(), author: v.string(), text: v.string(), resolved: v.boolean(), createdAt: v.string() })),
	viewport: v.object({ x: v.number(), y: v.number(), zoom: v.number() })
});


const STYLE_BAD = /[;{}<>]/;
const TOKEN_NAME_OK = /^[A-Za-z][A-Za-z0-9_-]*$/;
function semanticCheck(doc: Doc): { path: string; message: string } | undefined {
	const seen = new Set<string>();
	const dup = (id: string, path: string) => { if (seen.has(id)) return { path, message: 'duplicate id ' + id }; seen.add(id); return undefined; };
	for (const t of doc.tokens) {
		if (!TOKEN_NAME_OK.test(t.name)) return { path: 'tokens', message: 'invalid token name ' + t.name };
		if (STYLE_BAD.test(t.value)) return { path: 'tokens.' + t.name, message: 'token value contains forbidden CSS characters' };
	}
	const styleFields = ['fill', 'color', 'fontFamily', 'borderColor', 'src'] as const;
	const checkEl = (el: El, path: string) => {
		for (const f of ['x', 'y', 'width', 'height', 'rotation', 'opacity'] as const) {
			if (!Number.isFinite(el[f])) return { path: path + '.' + f, message: 'non-finite number' };
		}
		if (el.opacity < 0 || el.opacity > 1) return { path: path + '.opacity', message: 'opacity out of range 0..1' };
		if (el.width < 0 || el.height < 0) return { path: path + '.width', message: 'negative size' };
		for (const f of styleFields) {
			const val = el[f];
			if (typeof val === 'string' && STYLE_BAD.test(val)) return { path: path + '.' + f, message: 'style field contains forbidden CSS characters' };
		}
		return undefined;
	};
	for (const c of doc.components) {
		const d = dup(c.id, 'components'); if (d) return d;
		const bad = checkEl(c, 'components.' + c.id); if (bad) return bad;
	}
	const frameIds = new Set<string>();
	for (const f of doc.frames) {
		const d = dup(f.id, 'frames'); if (d) return d;
		frameIds.add(f.id);
		if (STYLE_BAD.test(f.fill)) return { path: 'frames.' + f.id + '.fill', message: 'style field contains forbidden CSS characters' };
		for (const el of f.elements) {
			const dd = dup(el.id, 'frames.' + f.id); if (dd) return dd;
			const bad = checkEl(el, 'frames.' + f.id + '.' + el.id); if (bad) return bad;
			if (el.componentId && !doc.components.some((c) => c.id === el.componentId)) return { path: 'frames.' + f.id + '.' + el.id + '.componentId', message: 'dangling component reference' };
		}
	}
	for (const c of doc.comments) {
		if (!frameIds.has(c.frameId)) return { path: 'comments', message: 'comment references missing frame ' + c.frameId };
	}
	return undefined;
}

export function validateDoc(input: unknown): { ok: true; doc: Doc } | { ok: false; path: string; message: string } {
	const r = v.safeParse(docSchema, input);
	if (r.success) {
		const bad = semanticCheck(r.output as Doc);
		if (bad) return { ok: false, path: bad.path, message: bad.message };
		return { ok: true, doc: r.output as Doc };
	}
	const issue = r.issues[0];
	const path = issue?.path?.map((p) => String(p.key)).join('.') || 'root';
	return { ok: false, path, message: issue?.message ?? 'invalid document' };
}

export const uid = (p = 'id') => p + '_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function baseEl(partial: Partial<El> & { type: ElementType }): El {
	const d: Record<ElementType, Partial<El>> = {
		text: { width: 320, height: 40, text: 'Double-click to edit', fontSize: 20, color: '#1c1917' },
		box: { width: 200, height: 120, fill: '#99f6e4' },
		button: { width: 160, height: 44, text: 'Get started', fill: '#0f766e', color: '#ffffff', radius: 10, fontSize: 15, align: 'center', padding: 10 },
		image: { width: 320, height: 200, src: '', fill: '#e7e5e4', radius: 8 },
		shape: { width: 160, height: 160, fill: '#f59e0b', radius: 80 }
	};
	const clean: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(partial)) if (v !== undefined) clean[k] = v;
	return {
		id: uid('el'), name: partial.type, x: 0, y: 0, rotation: 0, opacity: 1, visible: true, locked: false,
		...d[partial.type], ...clean
	} as El;
}

export function baseFrame(partial: Partial<Frame>): Frame {
	return { id: uid('fr'), name: 'Frame', x: 0, y: 0, width: 1200, height: 800, fill: '#ffffff', padding: 0, layout: 'none', gap: 16, elements: [], ...partial };
}

export const defaultTokens: Token[] = [
	{ name: 'brand', value: '#0f766e', kind: 'color' },
	{ name: 'ink', value: '#1c1917', kind: 'color' },
	{ name: 'paper', value: '#ffffff', kind: 'color' },
	{ name: 'accent', value: 'oklch(0.72 0.16 160)', kind: 'color' },
	{ name: 'body', value: 'Inter, system-ui, sans-serif', kind: 'font' }
];

export function resolveColor(value: string | undefined, doc: Doc): string | undefined {
	if (!value) return undefined;
	const t = doc.tokens.find((x) => x.name === value);
	return t ? t.value : value;
}

/** Instance renders master fields with instance overrides applied; position and size stay on the instance. */
export function resolveEl(el: El, doc: Doc): El {
	if (!el.componentId) return el;
	const master = doc.components.find((c) => c.id === el.componentId);
	if (!master) return el;
	const merged: El = { ...master };
	for (const [k, val] of Object.entries(el)) {
		if (k === 'componentId' || k === 'overrides') continue;
		(merged as unknown as Record<string, unknown>)[k] = val;
	}
	// Instances created by makeComponent carry only identity/position fields, so master
	// fields show through. Explicit per-instance overrides win last, including
	// rotation/opacity/visible/locked when the panel sets them on an instance.
	const ov = el.overrides ?? {};
	for (const [k, val] of Object.entries(ov)) (merged as unknown as Record<string, unknown>)[k] = val;
	merged.id = el.id;
	merged.componentId = el.componentId;
	merged.overrides = el.overrides;
	if (!('name' in ov)) merged.name = el.name;
	return merged;
}

export function findFrame(doc: Doc, frameId: string) { return doc.frames.find((f) => f.id === frameId); }
export function findElement(doc: Doc, elId: string): { frame: Frame; el: El; index: number } | undefined {
	for (const frame of doc.frames) {
		const index = frame.elements.findIndex((e) => e.id === elId);
		if (index >= 0) return { frame, el: frame.elements[index], index };
	}
	return undefined;
}
export function findAnyEl(doc: Doc, id: string): El | undefined {
	return doc.components.find((c) => c.id === id) ?? findElement(doc, id)?.el;
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
export const cloneDoc = (d: Doc): Doc => clone(d);

export function template(kind: 'blank' | 'landing' | 'dashboard' | 'mobile', name?: string): Doc {
	const doc: Doc = {
		schema: SCHEMA_VERSION, id: uid('doc'), name: name ?? 'Untitled design',
		tokens: clone(defaultTokens), components: [], frames: [], comments: [],
		viewport: { x: 60, y: 40, zoom: 0.7 }
	};
	if (kind === 'blank') {
		doc.frames.push(baseFrame({ name: 'Page 1', width: 1200, height: 800 }));
	} else if (kind === 'mobile') {
		const f = baseFrame({ name: 'Mobile', width: 390, height: 780, layout: 'vertical', padding: 24, gap: 16 });
		f.elements.push(baseEl({ type: 'text', name: 'Title', text: 'Hello phone', fontSize: 28, fontWeight: 700, width: 342, height: 36 }));
		f.elements.push(baseEl({ type: 'text', name: 'Body', text: 'A calm stack that reflows like real CSS.', width: 342, height: 48, fontSize: 16 }));
		f.elements.push(baseEl({ type: 'button', name: 'CTA', text: 'Continue', width: 342, height: 48 }));
		doc.frames.push(f);
	} else if (kind === 'dashboard') {
		const f = baseFrame({ name: 'Dashboard', width: 1280, height: 800, fill: '#f5f5f4' });
		f.elements.push(baseEl({ type: 'text', name: 'Heading', text: 'Good morning', x: 40, y: 32, fontSize: 28, fontWeight: 700 }));
		for (let i = 0; i < 3; i++) {
			f.elements.push(baseEl({ type: 'box', name: 'Card ' + (i + 1), x: 40 + i * 400, y: 110, width: 360, height: 160, fill: '#ffffff', radius: 16, shadow: 'sm' }));
			f.elements.push(baseEl({ type: 'text', name: 'Card label ' + (i + 1), text: ['Active users', 'Revenue', 'Tasks'][i], x: 64 + i * 400, y: 140, fontSize: 15, color: '#78716c', width: 300 }));
			f.elements.push(baseEl({ type: 'text', name: 'Card value ' + (i + 1), text: ['12,408', '$48.2k', '97%'][i], x: 64 + i * 400, y: 172, fontSize: 32, fontWeight: 700, width: 300 }));
		}
		doc.frames.push(f);
	} else {
		const f = baseFrame({ name: 'Landing', width: 1200, height: 800, layout: 'vertical', padding: 64, gap: 20, fill: '#ffffff' });
		f.elements.push(baseEl({ type: 'text', name: 'Eyebrow', text: 'FINIBARA', fontSize: 13, fontWeight: 700, color: 'brand', width: 1072, height: 20 }));
		f.elements.push(baseEl({ type: 'text', name: 'Headline', text: 'Design in real HTML and CSS.', fontSize: 52, fontWeight: 800, width: 1072, height: 64 }));
		f.elements.push(baseEl({ type: 'text', name: 'Subhead', text: 'Drag it, style it, export it. Your agents can edit the same file through MCP.', fontSize: 19, color: '#57534e', width: 760, height: 56 }));
		f.elements.push(baseEl({ type: 'button', name: 'Primary', text: 'Start designing', width: 220, height: 52, fontSize: 16 }));
		doc.frames.push(f);
		const m = baseFrame({ name: 'Mobile hero', x: 1300, y: 0, width: 390, height: 800, layout: 'vertical', padding: 28, gap: 16 });
		m.elements.push(baseEl({ type: 'text', name: 'M headline', text: 'Same words, phone width.', fontSize: 30, fontWeight: 800, width: 334, height: 80 }));
		m.elements.push(baseEl({ type: 'button', name: 'M CTA', text: 'Start', width: 334, height: 50 }));
		doc.frames.push(m);
	}
	return doc;
}

export function addFrameTo(doc: Doc, frame: Frame): Frame { doc.frames.push(frame); return frame; }
export function addElementTo(doc: Doc, frameId: string, el: El): El | undefined {
	const f = findFrame(doc, frameId);
	if (!f) return undefined;
	f.elements.push(el);
	return el;
}
export function updateElementIn(doc: Doc, elId: string, patch: Partial<El>): El | undefined {
	const found = findElement(doc, elId);
	const target = found?.el ?? doc.components.find((c) => c.id === elId);
	if (!target) return undefined;
	for (const [k, val] of Object.entries(patch)) {
		if (val !== undefined) (target as unknown as Record<string, unknown>)[k] = val;
	}
	return target;
}
export function deleteElementFrom(doc: Doc, elId: string): boolean {
	const found = findElement(doc, elId);
	if (!found) return false;
	found.frame.elements.splice(found.index, 1);
	return true;
}
export function moveElementIn(frame: Frame, index: number, dir: number): boolean {
	const j = index + dir;
	if (j < 0 || j >= frame.elements.length) return false;
	const [it] = frame.elements.splice(index, 1);
	frame.elements.splice(j, 0, it);
	return true;
}
export function duplicateElementIn(doc: Doc, elId: string): El | undefined {
	const found = findElement(doc, elId);
	if (!found) return undefined;
	const copy: El = JSON.parse(JSON.stringify(found.el)) as El;
	copy.id = uid('el');
	copy.x += 20; copy.y += 20;
	found.frame.elements.splice(found.index + 1, 0, copy);
	return copy;
}
/** Turn an element into a component master plus a bare instance (master fields stripped from the instance). */
export function makeComponentFrom(doc: Doc, elId: string): string | undefined {
	const found = findElement(doc, elId);
	if (!found || found.el.componentId) return undefined;
	const el = found.el;
	const master: El = JSON.parse(JSON.stringify(el)) as El;
	master.id = uid('cmp');
	delete master.componentId;
	delete master.overrides;
	doc.components.push(master);
	const bare: El = {
		id: el.id, type: el.type, name: el.name + ' instance',
		x: el.x, y: el.y, width: el.width, height: el.height,
		rotation: el.rotation, opacity: el.opacity, visible: el.visible, locked: el.locked,
		componentId: master.id
	};
	found.frame.elements[found.index] = bare;
	return master.id;
}
