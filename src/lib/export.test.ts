import { describe, expect, test } from 'bun:test';
import { frameToHtml, frameToSvelte, documentToHtml } from './export.js';
import { baseEl, baseFrame, template, validateDoc } from './model.js';
import type { Doc } from './model.js';

function fixed(): Doc {
	const d = template('blank', 'Fixed');
	const f = baseFrame({ name: 'Hero', width: 600, height: 200, layout: 'vertical', padding: 20, gap: 10 });
	f.elements.push(baseEl({ type: 'text', name: 'H', text: 'A <b> & "q"', fontSize: 32, fontWeight: 700, width: 560, height: 40 }));
	f.elements.push(baseEl({ type: 'button', name: 'B', text: 'Go', fill: 'brand', width: 160, height: 44 }));
	d.frames = [f];
	return d;
}

describe('export', () => {
	test('html escapes text and resolves tokens to vars', () => {
		const d = fixed();
		const html = frameToHtml(d.frames[0], d);
		expect(html).toContain('A &lt;b&gt; &amp; &quot;q&quot;');
		expect(html).toContain('--brand:#0f766e');
		expect(html).toContain('display:flex;flex-direction:column');
		expect(html).toContain('<button');
	});
	test('svelte output has no doctype and keeps structure', () => {
		const d = fixed();
		const s = frameToSvelte(d.frames[0], d);
		expect(s).not.toContain('<!doctype');
		expect(s).toContain('Go');
	});
	test('document html contains every frame', () => {
		const d = template('landing');
		const html = documentToHtml(d);
		expect(html).toContain('Design in real HTML and CSS.');
		expect(html).toContain('Same words, phone width.');
	});
	test('validateDoc rejects a broken document with a path', () => {
		const r = validateDoc({ schema: 1, id: 'x' });
		expect(r.ok).toBe(false);
		if (!r.ok) expect(r.path.length).toBeGreaterThan(0);
	});
	test('validateDoc accepts a template', () => {
		expect(validateDoc(template('dashboard')).ok).toBe(true);
	});
});

describe('golden export', () => {
	test('frame html is byte-stable for a fixed document', () => {
		const d = fixed();
		const expected = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Hero — Fixed</title><style>:root{--brand:#0f766e;--ink:#1c1917;--paper:#ffffff;--accent:oklch(0.72 0.16 160);--body:Inter, system-ui, sans-serif}body{margin:0;font-family:Inter,system-ui,sans-serif}</style></head><body>\n<div style="position:relative;width:600px;height:200px;background:#ffffff;display:flex;flex-direction:column;gap:10px;padding:20px;box-sizing:border-box">\n    <div style="color:#1c1917;font-size:32px;font-weight:700;width:560px;height:40px;flex:none">A &lt;b&gt; &amp; &quot;q&quot;</div>\n    <button style="background:#0f766e;color:#ffffff;font-size:15px;text-align:center;border-radius:10px;padding:10px;width:160px;height:44px;flex:none">Go</button>\n</div>\n</body></html>\n';
		expect(frameToHtml(d.frames[0], d)).toBe(expected);
	});
	test('invisible elements are skipped and braces escaped in svelte', () => {
		const d = fixed();
		d.frames[0].elements[1].visible = false;
		d.frames[0].elements[0].text = '{evil()}';
		const html = frameToHtml(d.frames[0], d);
		expect(html).not.toContain('Go');
		const svelte = frameToSvelte(d.frames[0], d);
		expect(svelte).toContain('&#123;evil()&#125;');
	});
});
