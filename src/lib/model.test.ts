import { describe, expect, test } from 'bun:test';
import {
	addElementTo, baseEl, baseFrame, deleteElementFrom, duplicateElementIn, findFrame,
	makeComponentFrom, moveElementIn, resolveEl, template, updateElementIn, validateDoc
} from './model.js';
import { loadDoc, parseImport, saveDoc } from './storage.js';

function withText() {
	const d = template('blank', 'T');
	const f = d.frames[0];
	const el = baseEl({ type: 'text', name: 'H', text: 'Hello', x: 10, y: 10 });
	addElementTo(d, f.id, el);
	return { d, f, el };
}

describe('validateDoc', () => {
	test('accepts templates', () => {
		for (const k of ['blank', 'landing', 'dashboard', 'mobile'] as const) expect(validateDoc(template(k)).ok).toBe(true);
	});
	test('rejects wrong schema version', () => {
		const d = withText().d as unknown as Record<string, unknown>;
		d.schema = 99;
		expect(validateDoc(d).ok).toBe(false);
	});
	test('rejects duplicate ids', () => {
		const { d, f, el } = withText();
		f.elements.push({ ...el });
		const r = validateDoc(d);
		expect(r.ok).toBe(false);
	});
	test('rejects dangling component reference', () => {
		const { d, el } = withText();
		el.componentId = 'cmp_missing';
		expect(validateDoc(d).ok).toBe(false);
	});
	test('rejects CSS injection in style fields', () => {
		const { d, el } = withText();
		el.fill = 'red;}</style><script>alert(1)</script>';
		const r = validateDoc(d);
		expect(r.ok).toBe(false);
		if (!r.ok) expect(r.path).toContain('fill');
	});
	test('rejects bad token names', () => {
		const { d } = withText();
		d.tokens.push({ name: 'bad name!', value: '#fff', kind: 'color' });
		expect(validateDoc(d).ok).toBe(false);
	});
});

describe('mutation helpers', () => {
	test('update, duplicate, move, delete round-trip', () => {
		const { d, f, el } = withText();
		updateElementIn(d, el.id, { text: 'Changed' });
		expect(f.elements[0].text).toBe('Changed');
		const copy = duplicateElementIn(d, el.id);
		expect(copy?.id).not.toBe(el.id);
		expect(f.elements.length).toBe(2);
		expect(moveElementIn(f, 0, 1)).toBe(true);
		expect(deleteElementFrom(d, copy!.id)).toBe(true);
		expect(f.elements.length).toBe(1);
	});
	test('makeComponent strips master fields so instances inherit edits', () => {
		const { d, f, el } = withText();
		el.fill = '#111111';
		const masterId = makeComponentFrom(d, el.id);
		expect(masterId).toBeTruthy();
		const inst = f.elements[0];
		expect(inst.componentId).toBe(masterId);
		expect(inst.fill).toBeUndefined();
		updateElementIn(d, masterId!, { fill: '#222222', text: 'Master text' });
		const resolved = resolveEl(inst, d);
		expect(resolved.fill).toBe('#222222');
		expect(resolved.text).toBe('Master text');
		// instance override wins over master
		inst.overrides = { fill: '#333333' };
		expect(resolveEl(inst, d).fill).toBe('#333333');
	});
});

describe('storage', () => {
	const store = new Map<string, string>();
	(globalThis as unknown as { localStorage: unknown }).localStorage = {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => { store.set(k, v); },
		removeItem: (k: string) => { store.delete(k); }
	};
	test('save/load round-trip and corrupt backup retained', () => {
		const { d } = withText();
		expect(saveDoc(d).ok).toBe(true);
		expect(loadDoc(d.id)?.name).toBe('T');
		store.set('finibara:doc:' + d.id, '{broken json');
		expect(loadDoc(d.id)).toBeUndefined();
		expect(store.get('finibara:doc:' + d.id + ':backup')).toBe('{broken json');
	});
	test('parseImport rejects invalid JSON with path', () => {
		const r = parseImport('{"schema":1}');
		expect(r.ok).toBe(false);
	});
	test('findFrame locates template frame', () => {
		const d = template('landing');
		expect(findFrame(d, d.frames[0].id)?.name).toBe('Landing');
		expect(baseFrame({}).width).toBe(1200);
	});
});
