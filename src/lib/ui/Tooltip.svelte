<script lang="ts" module>
	const trigger =
		'focus-ring inline-grid size-6 shrink-0 place-items-center rounded-full align-middle ' +
		'text-ink-faint hover:text-ink-muted';

	export const bubble =
		'z-50 max-w-64 rounded-xl border border-line bg-surface px-3 py-2 ' +
		'text-sm font-bold text-ink shadow-lg';
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ClassValue } from 'svelte/elements';
	import { Popover, Tooltip } from 'bits-ui';
	import Info from '#lib/ui/icons/Info.svelte';
	import { registerOverlay } from '#lib/ui/overlays.ts';
	import { coarsePointer } from '#lib/ui/pointer.ts';

	type Props = {
		text: string;
		children: Snippet;
		class?: ClassValue;
	};

	let { text, children, class: klass }: Props = $props();

	let open = $state(false);

	$effect(() => (open ? registerOverlay(() => (open = false)) : undefined));
</script>

<span class={['inline-flex items-center gap-1', klass]}>
	{@render children()}

	{#if coarsePointer}
		<Popover.Root bind:open>
			<Popover.Trigger class={trigger} aria-label="More information">
				<Info size={16} />
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Content sideOffset={6} class={bubble}>{text}</Popover.Content>
			</Popover.Portal>
		</Popover.Root>
	{:else}
		<Tooltip.Root>
			<Tooltip.Trigger class={trigger} aria-label="More information">
				<Info size={16} />
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Content sideOffset={6} class={bubble}>{text}</Tooltip.Content>
			</Tooltip.Portal>
		</Tooltip.Root>
	{/if}
</span>
