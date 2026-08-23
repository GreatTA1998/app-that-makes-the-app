<script lang="ts">
	import '../app.css';
	import favicon from '$lib/assets/favicon.svg';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';

	let { children } = $props();

	const links = [
		{ href: '/', label: 'Overview' },
		{ href: '/database-migration', label: 'Database Migration' },
		{ href: '/error-logs', label: 'Error Logs' }
	] as const;
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<div class="min-h-screen text-[15px] text-neutral-900">
	<nav class="border-b border-neutral-200 px-4">
		<div class="flex gap-5">
			{#each links as link (link.href)}
				<a
					href={resolve(link.href)}
					class={[
						'py-2.5 border-b-2 -mb-px',
						page.url.pathname === link.href
							? 'border-neutral-900 font-medium text-neutral-900'
							: 'border-transparent text-neutral-500 hover:text-neutral-800'
					]}
				>
					{link.label}
				</a>
			{/each}
		</div>
	</nav>

	<div class="p-4">
		{@render children()}
	</div>
</div>
