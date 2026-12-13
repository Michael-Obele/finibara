declare module 'bun:test' {
	export const describe: (...args: unknown[]) => void;
	export const test: (...args: unknown[]) => void;
	export const expect: (v: unknown) => any;
}
