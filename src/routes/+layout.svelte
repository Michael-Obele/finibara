<script lang="ts">
	import '../app.css';
	import type { LayoutProps } from './$types';
	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<title>Finibara — design in real HTML and CSS</title>
	<meta name="description" content="A local-first design canvas where every element is real HTML and CSS, and AI agents can edit your files through MCP." />
</svelte:head>

{@render children()}
