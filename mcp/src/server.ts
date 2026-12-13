import { McpServer } from 'tmcp';
import { ValibotJsonSchemaAdapter } from '@tmcp/adapter-valibot';
import { StdioTransport } from '@tmcp/transport-stdio';
import * as v from 'valibot';
import { rename, writeFile } from 'node:fs/promises';
import { baseEl, baseFrame, findElement, findFrame, template, uid, validateDoc, type Doc, type ElementType } from '../../src/lib/model.js';
import { frameToHtml, frameToSvelte } from '../../src/lib/export.js';

const filePath = process.argv[2] ?? process.env.FINIBARA_FILE ?? './untitled.finibara.json';

async function loadFresh(): Promise<Doc> {
	const f = Bun.file(filePath);
	if (!(await f.exists())) return template('blank', 'Untitled design');
	let parsed: unknown;
	try { parsed = JSON.parse(await f.text()); } catch { throw new Error('invalid document at root: not valid JSON in ' + filePath); }
	const r = validateDoc(parsed);
	if (!r.ok) throw new Error('invalid document at ' + r.path + ': ' + r.message);
	return r.doc;
}
async function saveAtomic(doc: Doc) {
	const v = validateDoc(doc);
	if (!v.ok) throw new Error('invalid document at ' + v.path + ': ' + v.message);
	const tmp = filePath + '.tmp-' + process.pid;
	await writeFile(tmp, JSON.stringify(doc, null, 2));
	await rename(tmp, filePath);
}
const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });
function need(cond: unknown, field: string): asserts cond {
	if (!cond) throw new Error('missing or invalid field: ' + field);
}

const schema = v.object({
	action: v.picklist(['get', 'list_frames', 'add_frame', 'add_element', 'update_element', 'delete_element', 'export_frame', 'add_comment']),
	frameId: v.optional(v.string()),
	elId: v.optional(v.string()),
	name: v.optional(v.string()),
	type: v.optional(v.picklist(['text', 'box', 'button', 'image', 'shape'])),
	x: v.optional(v.number()), y: v.optional(v.number()), width: v.optional(v.number()), height: v.optional(v.number()),
	text: v.optional(v.string()), fill: v.optional(v.string()), color: v.optional(v.string()), src: v.optional(v.string()),
	fontSize: v.optional(v.number()), fontWeight: v.optional(v.number()), fontFamily: v.optional(v.string()), align: v.optional(v.picklist(['left', 'center', 'right'])), radius: v.optional(v.number()), borderWidth: v.optional(v.number()), borderColor: v.optional(v.string()), padding: v.optional(v.number()), rotation: v.optional(v.number()), opacity: v.optional(v.number()), shadow: v.optional(v.picklist(['none', 'sm', 'md', 'lg'])), format: v.optional(v.picklist(['html', 'svelte'])), author: v.optional(v.string())
});

const server = new McpServer(
	{ name: 'finibara', version: '0.1.0', description: 'Read and edit Finibara design files (real HTML/CSS canvas documents). Re-reads the file on every call and writes atomically after mutations. Prefer get before update_element, and export_frame before assuming CSS support.' },
	{ adapter: new ValibotJsonSchemaAdapter(), capabilities: { tools: { listChanged: true } } }
);

let queue: Promise<unknown> = Promise.resolve();
server.tool({ name: 'finibara_canvas', description: 'Operate on a Finibara JSON design file: get, list_frames, add_frame, add_element, update_element, delete_element, export_frame, add_comment.', schema }, async (args) => {
	const run = queue.then(() => handle(args));
	queue = run.catch(() => undefined);
	return run;
});
async function handle(args: v.InferOutput<typeof schema>) {
	const doc = await loadFresh();
	switch (args.action) {
		case 'get': {
			if (args.frameId) {
				const f = findFrame(doc, args.frameId);
				need(f, 'frameId');
				return text(f);
			}
			return text(doc);
		}
		case 'list_frames':
			return text(doc.frames.map((f) => ({ id: f.id, name: f.name, width: f.width, height: f.height, elements: f.elements.length })));
		case 'add_frame': {
			const f = baseFrame({ name: args.name ?? 'Frame', x: args.x ?? 0, y: args.y ?? 0, width: args.width ?? 800, height: args.height ?? 520 });
			doc.frames.push(f);
			await saveAtomic(doc);
			return text(f);
		}
		case 'add_element': {
			need(args.frameId, 'frameId');
			need(args.type, 'type');
			const f = findFrame(doc, args.frameId);
			need(f, 'frameId');
			const el = baseEl({
				type: args.type as ElementType,
				name: args.name, x: args.x, y: args.y, width: args.width, height: args.height,
				text: args.text, fill: args.fill, color: args.color, src: args.src, fontSize: args.fontSize, fontWeight: args.fontWeight, fontFamily: args.fontFamily, align: args.align, radius: args.radius, borderWidth: args.borderWidth, borderColor: args.borderColor, padding: args.padding, rotation: args.rotation, opacity: args.opacity, shadow: args.shadow
			});
			f.elements.push(el);
			await saveAtomic(doc);
			return text(el);
		}
		case 'update_element': {
			need(args.elId, 'elId');
			const found = findElement(doc, args.elId);
			need(found, 'elId');
			const rec = found!.el as unknown as Record<string, unknown>;
			for (const k of ['name', 'x', 'y', 'width', 'height', 'text', 'fill', 'color', 'src', 'fontSize', 'fontWeight', 'fontFamily', 'align', 'radius', 'borderWidth', 'borderColor', 'padding', 'rotation', 'opacity', 'shadow'] as const) {
				if (args[k] !== undefined) rec[k] = args[k];
			}
			await saveAtomic(doc);
			return text(found!.el);
		}
		case 'delete_element': {
			need(args.elId, 'elId');
			const found = findElement(doc, args.elId);
			need(found, 'elId');
			found!.frame.elements.splice(found!.index, 1);
			await saveAtomic(doc);
			return text({ deleted: args.elId });
		}
		case 'export_frame': {
			need(args.frameId, 'frameId');
			const f = findFrame(doc, args.frameId);
			need(f, 'frameId');
			return text(args.format === 'svelte' ? frameToSvelte(f!, doc) : frameToHtml(f!, doc));
		}
		case 'add_comment': {
			need(args.frameId, 'frameId');
			need(args.text, 'text');
			need(findFrame(doc, args.frameId), 'frameId');
			const c = { id: uid('cm'), frameId: args.frameId, x: args.x ?? 0, y: args.y ?? 0, author: args.author ?? 'agent', text: args.text, resolved: false, createdAt: new Date().toISOString() };
			doc.comments.push(c);
			await saveAtomic(doc);
			return text(c);
		}
	}
	throw new Error('unknown action: ' + String(args.action));
}

new StdioTransport(server).listen();
