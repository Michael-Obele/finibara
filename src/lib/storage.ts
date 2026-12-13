import { validateDoc, type Doc } from './model.js';

export interface FileEntry { id: string; name: string; updatedAt: number }
const INDEX_KEY = 'finibara:index';
const docKey = (id: string) => 'finibara:doc:' + id;

export function listFiles(): FileEntry[] {
	try {
		const raw = localStorage.getItem(INDEX_KEY);
		if (!raw) return [];
		const arr = JSON.parse(raw) as FileEntry[];
		return Array.isArray(arr) ? arr : [];
	} catch { return []; }
}
function writeIndex(files: FileEntry[]) { localStorage.setItem(INDEX_KEY, JSON.stringify(files)); }

export function saveDoc(doc: Doc): { ok: true } | { ok: false; error: string } {
	try {
		localStorage.setItem(docKey(doc.id), JSON.stringify(doc));
		const files = listFiles().filter((f) => f.id !== doc.id);
		files.unshift({ id: doc.id, name: doc.name, updatedAt: Date.now() });
		writeIndex(files);
		return { ok: true };
	} catch (e) {
		return { ok: false, error: e instanceof Error ? e.message : 'storage full' };
	}
}

export function loadDoc(id: string): Doc | undefined {
	try {
		const raw = localStorage.getItem(docKey(id));
		if (!raw) return undefined;
		const parsed: unknown = JSON.parse(raw);
		const v = validateDoc(parsed);
		if (v.ok) return v.doc;
		localStorage.setItem(docKey(id) + ':backup', raw);
		return undefined;
	} catch {
		try { const raw = localStorage.getItem(docKey(id)); if (raw) localStorage.setItem(docKey(id) + ':backup', raw); } catch { /* storage unavailable */ }
		return undefined;
	}
}

export function deleteDoc(id: string) {
	localStorage.removeItem(docKey(id));
	writeIndex(listFiles().filter((f) => f.id !== id));
}

export function parseImport(text: string): { ok: true; doc: Doc } | { ok: false; path: string; message: string } {
	let parsed: unknown;
	try { parsed = JSON.parse(text); } catch { return { ok: false, path: 'root', message: 'not valid JSON' }; }
	const v = validateDoc(parsed);
	return v.ok ? { ok: true, doc: v.doc } : { ok: false, path: v.path, message: v.message };
}
