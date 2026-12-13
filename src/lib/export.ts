import { resolveColor, resolveEl, type Doc, type El, type Frame } from './model.js';

export const esc = (s: string) =>
	s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Style values must never break out of a declaration: drop CSS structural characters. */
export const cleanCss = (s: string) => s.replace(/[;{}<>]/g, '').trim();

const shadows: Record<string, string> = {
	none: 'none',
	sm: '0 1px 3px rgb(0 0 0 / 0.12)',
	md: '0 4px 14px rgb(0 0 0 / 0.16)',
	lg: '0 12px 32px rgb(0 0 0 / 0.22)'
};

function styleOf(el: El, doc: Doc): string {
	const p: string[] = [];
	const fill = resolveColor(el.fill, doc);
	if (fill && el.type !== 'text') p.push('background:' + cleanCss(fill));
	if (el.color) p.push('color:' + cleanCss(resolveColor(el.color, doc) ?? el.color));
	else if (el.type === 'text') p.push('color:#1c1917');
	if (el.fontSize) p.push('font-size:' + el.fontSize + 'px');
	if (el.fontWeight) p.push('font-weight:' + el.fontWeight);
	if (el.fontFamily) p.push('font-family:' + cleanCss(resolveColor(el.fontFamily, doc) ?? el.fontFamily));
	if (el.align) p.push('text-align:' + el.align);
	if (el.radius != null) p.push('border-radius:' + el.radius + 'px');
	if (el.borderWidth) p.push('border:' + el.borderWidth + 'px solid ' + cleanCss(el.borderColor ?? '#00000033'));
	if (el.padding != null) p.push('padding:' + el.padding + 'px');
	if (el.shadow && el.shadow !== 'none') p.push('box-shadow:' + shadows[el.shadow]);
	if (el.opacity != null && el.opacity < 1) p.push('opacity:' + el.opacity);
	if (el.rotation) p.push('transform:rotate(' + el.rotation + 'deg)');
	return p.join(';');
}

const pascal = (s: string) => s.replace(/[^A-Za-z0-9]+(.)/g, (_m, c: string) => c.toUpperCase()).replace(/^./, (c) => c.toUpperCase()) || 'Component';
const compImportName = (c: El) => pascal(c.name) + '_' + c.id.replace(/[^A-Za-z0-9]/g, '').slice(-4);

function elText(el: El, svelte: boolean): string {
	const t = el.text ?? '';
	return svelte ? esc(t).replace(/\{/g, '&#123;').replace(/\}/g, '&#125;') : esc(t);
}

function elBlock(raw: El, doc: Doc, frame: Frame, svelte: boolean): string {
	const el = resolveEl(raw, doc);
	const st = styleOf(el, doc);
	const size = ';width:' + el.width + 'px;height:' + el.height + 'px';
	if (el.type === 'image') {
		return '    <img alt="" src="' + esc(cleanCss(el.src ?? '')) + '" style="' + esc(st + size + ';object-fit:cover') + '" />';
	}
	const pos = frame.layout === 'none' ? ';position:absolute;left:' + el.x + 'px;top:' + el.y + 'px' : ';flex:none';
	if (svelte && raw.componentId) {
		const master = doc.components.find((c) => c.id === raw.componentId);
		if (master) {
			return '    <div style="' + esc(st + size + pos) + '"><' + compImportName(master) + ' ' + 'style="width:100%;height:100%" /></div>';
		}
	}
	const tag = el.type === 'button' ? 'button' : 'div';
	return '    <' + tag + ' style="' + esc(st + size + pos) + '">' + elText(el, svelte) + '</' + tag + '>';
}

export function visibleElements(frame: Frame): El[] {
	return frame.elements.filter((e) => e.visible);
}

function frameInner(frame: Frame, doc: Doc, svelte: boolean): string {
	const fill = cleanCss(resolveColor(frame.fill, doc) ?? frame.fill);
	const base = 'position:relative;width:' + frame.width + 'px;height:' + frame.height + 'px;background:' + fill;
	const els = visibleElements(frame).map((e) => elBlock(e, doc, frame, svelte)).join('\n');
	if (frame.layout === 'none') {
		return '<div style="' + esc(base) + '">\n' + els + '\n</div>';
	}
	const dir = frame.layout === 'vertical' ? 'column' : 'row';
	const wrap = base + ';display:flex;flex-direction:' + dir + ';gap:' + frame.gap + 'px;padding:' + frame.padding + 'px;box-sizing:border-box';
	return '<div style="' + esc(wrap) + '">\n' + els + '\n</div>';
}

function rootVars(doc: Doc): string {
	return doc.tokens
		.filter((t) => /^[A-Za-z][A-Za-z0-9_-]*$/.test(t.name))
		.map((t) => '--' + t.name + ':' + cleanCss(t.value))
		.join(';');
}

export function frameToHtml(frame: Frame, doc: Doc): string {
	return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>' + esc(frame.name + ' — ' + doc.name) + '</title><style>:root{' + rootVars(doc) + '}body{margin:0;font-family:Inter,system-ui,sans-serif}</style></head><body>\n' + frameInner(frame, doc, false) + '\n</body></html>\n';
}

export function documentToHtml(doc: Doc): string {
	const body = doc.frames.map((f) => frameInner(f, doc, false)).join('\n');
	return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>' + esc(doc.name) + '</title><style>:root{' + rootVars(doc) + '}body{margin:0;font-family:Inter,system-ui,sans-serif;display:flex;gap:48px;padding:48px;flex-wrap:wrap;background:#eee}</style></head><body>\n' + body + '\n</body></html>\n';
}

export function frameToSvelte(frame: Frame, doc: Doc): string {
	const used = doc.components.filter((c) => visibleElements(frame).some((e) => e.componentId === c.id));
	const imports = used.map((c) => "import " + compImportName(c) + " from './" + pascal(c.name) + ".svelte';").join('\n');
	const script = imports ? '<script lang="ts">\n' + imports + '\n</script>\n\n' : '';
	return script + frameInner(frame, doc, true) + '\n';
}

export function componentsToSvelte(doc: Doc): { filename: string; content: string }[] {
	return doc.components.map((c) => {
		const st = styleOf(c, doc) + ';width:' + c.width + 'px;height:' + c.height + 'px';
		const tag = c.type === 'button' ? 'button' : 'div';
		const content = c.type === 'image'
			? '<img alt="" src="' + esc(cleanCss(c.src ?? '')) + '" style="' + esc(st + ';object-fit:cover') + '" />\n'
			: '<' + tag + ' style="' + esc(st) + '">' + elText(c, true) + '</' + tag + '>\n';
		return { filename: pascal(c.name) + '.svelte', content };
	});
}
