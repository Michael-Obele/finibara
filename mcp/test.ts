import { template, validateDoc } from '../src/lib/model.js';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'finibara-mcp-'));
const file = join(dir, 'design.finibara.json');
await Bun.write(file, JSON.stringify(template('blank', 'MCP test'), null, 2));

const proc = spawn('bun', ['run', 'src/server.ts', file], { cwd: import.meta.dir, stdio: ['pipe', 'pipe', 'pipe'] });
let buf = '';
const waiters = new Map<number, (v: any) => void>();
proc.stdout.on('data', (chunk: Buffer) => {
	buf += chunk.toString();
	for (const [id, resolve] of [...waiters]) {
		const lines = buf.split('\n');
		for (const line of lines) {
			try {
				const msg = JSON.parse(line);
				if (msg.id === id) { waiters.delete(id); resolve(msg); }
			} catch { /* partial line */ }
		}
	}
});
let nextId = 1;
function send(method: string, params: unknown = {}) {
	const id = nextId++;
	proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
	return new Promise<any>((resolve, reject) => {
		waiters.set(id, resolve);
		setTimeout(() => reject(new Error('timeout waiting for ' + method + ' id=' + id + ' buf=' + buf.slice(-400))), 10000);
	});
}
function callText(msg: any): string {
	return msg?.result?.content?.map((c: any) => c.text).join('\n') ?? JSON.stringify(msg);
}
try {
	const init = await send('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'finibara-test', version: '0' } });
	console.log('initialize ok:', JSON.stringify(init.result?.serverInfo ?? init).slice(0, 160));
	proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
	const list = await send('tools/list');
	const toolNames = (list.result?.tools ?? []).map((t: any) => t.name);
	console.log('tools:', toolNames.join(','));
	if (!toolNames.includes('finibara_canvas')) throw new Error('finibara_canvas missing');

	const got = await send('tools/call', { name: 'finibara_canvas', arguments: { action: 'get' } });
	const doc = JSON.parse(callText(got));
	console.log('get frames:', doc.frames.length);
	const frameId = doc.frames[0].id;

	const added = await send('tools/call', { name: 'finibara_canvas', arguments: { action: 'add_element', frameId, type: 'text', text: 'Added by MCP', x: 24, y: 24, fontSize: 28 } });
	const el = JSON.parse(callText(added));
	console.log('added element:', el.id, el.type, el.text);

	const updated = await send('tools/call', { name: 'finibara_canvas', arguments: { action: 'update_element', elId: el.id, text: 'Edited by MCP', fill: '#123456' } });
	console.log('updated:', JSON.parse(callText(updated)).text);

	const exp = await send('tools/call', { name: 'finibara_canvas', arguments: { action: 'export_frame', frameId, format: 'html' } });
	const html = callText(exp);
	console.log('export html has text:', html.includes('Edited by MCP'), '| has doctype:', html.startsWith('<!doctype'));

	const onDisk = JSON.parse(readFileSync(file, 'utf8'));
	const valid = validateDoc(onDisk);
	console.log('file validates:', valid.ok);
	if (!valid.ok) throw new Error('file invalid: ' + valid.path);
	if (!html.includes('Edited by MCP')) throw new Error('export missing edited text');

	// Phase 2: launch exactly as editors do (foreign cwd, argv/env per client shape)
	const serverAbs = join(import.meta.dir, 'src', 'server.ts');
	async function runShape(name: string, args: string[], env: Record<string, string>) {
		const f2 = join(dir, name + '.finibara.json');
		await Bun.write(f2, JSON.stringify(template('blank', 'Shape ' + name), null, 2));
		const p = spawn('bun', args, { cwd: '/tmp', env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
		let b2 = '';
		const waiters2 = new Map<number, (v: any) => void>();
		p.stdout.on('data', (chunk: Buffer) => {
			b2 += chunk.toString();
			for (const [id2, resolve2] of [...waiters2]) {
				for (const line of b2.split('\n')) {
					try { const msg = JSON.parse(line); if (msg.id === id2) { waiters2.delete(id2); resolve2(msg); } } catch { /* partial */ }
				}
			}
		});
		let id2 = 100;
		const send2 = (method: string, params: unknown = {}) => new Promise<any>((resolve2, reject2) => {
			const myId = ++id2;
			waiters2.set(myId, resolve2);
			p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: myId, method, params }) + '\n');
			setTimeout(() => reject2(new Error(name + ' timeout on ' + method)), 10000);
		});
		try {
			await send2('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'shape-' + name, version: '0' } });
			p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
			const frameId2 = JSON.parse(readFileSync(f2, 'utf8')).frames[0].id;
			const added2 = await send2('tools/call', { name: 'finibara_canvas', arguments: { action: 'add_element', frameId: frameId2, type: 'button', text: 'From ' + name } });
			const el2 = JSON.parse(callText(added2));
			const onDisk2 = JSON.parse(readFileSync(f2, 'utf8'));
			const ok2 = validateDoc(onDisk2).ok && onDisk2.frames[0].elements.some((e: any) => e.id === el2.id);
			console.log('shape', name, ok2 ? 'OK' : 'FAILED');
			if (!ok2) throw new Error('shape ' + name + ' failed');
		} finally { p.kill(); }
	}
	await runShape('claude-cursor', ['run', serverAbs, join(dir, 'claude-cursor.finibara.json')], {});
	await runShape('vscode', ['run', serverAbs, join(dir, 'vscode.finibara.json')], {});
	await runShape('codex', ['run', serverAbs], { FINIBARA_FILE: join(dir, 'codex.finibara.json') });
	console.log('EDITOR SHAPE TESTS PASS');
	console.log('MCP TEST PASS');
} finally {
	proc.kill();
}
