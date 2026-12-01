<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Dialog } from 'bits-ui';
	import { Drawer } from 'vaul-svelte';
	import Button from '#lib/ui/Button.svelte';
	import { drawerSlop } from '#lib/ui/drawer-slop.ts';
	import { dockSheet } from '#lib/ui/keyboard.ts';
	import { registerOverlay } from '#lib/ui/overlays.ts';
	import { wideViewport } from '#lib/ui/viewport.ts';

	type Props = {
		open?: boolean;
		title: string;
		description?: string;
		action?: Snippet;
		children: Snippet;
		footer?: Snippet;
		/** The field the sheet opens on, if any; absent, the overlay places focus itself. */
		initialFocus?: () => HTMLElement | null;
	};

	let {
		open = $bindable(false),
		title,
		description,
		action,
		children,
		footer,
		initialFocus
	}: Props = $props();

	function claimFocus(event: Event) {
		const target = initialFocus === undefined ? null : initialFocus();

		if (target !== null) {
			event.preventDefault();
			target.focus();
		}
	}

	$effect(() => (open ? registerOverlay(() => (open = false)) : undefined));

	let panel = $state<HTMLElement | null>(null);

	const slop = drawerSlop();

	// Vaul's own `repositionInputs` is the bug this replaces: it writes an inline height
	// measured against a lazily captured, never-cleared value, restoring a stale size.
	$effect(() => (open && panel !== null ? dockSheet(panel) : undefined));
</script>

{#snippet header(closable: boolean)}
	<div class="flex items-start justify-between gap-3 px-4 pt-4 pb-0.5">
		<div class="min-w-0">
			<Dialog.Title class="title-panel">{title}</Dialog.Title>
			{#if description}
				<Dialog.Description class="text-sm font-bold text-ink-faint">
					{description}
				</Dialog.Description>
			{/if}
		</div>
		<div class="flex shrink-0 items-center gap-1">
			{#if action}
				{@render action()}
			{/if}

			{#if closable}
				<Dialog.Close>
					{#snippet child({ props })}
						<Button {...props} variant="chrome" caps>CLOSE</Button>
					{/snippet}
				</Dialog.Close>
			{/if}
		</div>
	</div>
{/snippet}

{#snippet body()}
	<div class="min-h-0 flex-1 overflow-y-auto px-4 pt-1.5 pb-4">
		{@render children()}
	</div>

	{#if footer}
		<div class="shrink-0 border-t border-line-soft px-4 pt-3">
			{@render footer()}
		</div>
	{/if}
{/snippet}

{#if wideViewport.current}
	<Dialog.Root bind:open>
		<Dialog.Portal>
			<Dialog.Overlay class="overlay-scrim" />

			<Dialog.Content class="overlay-panel overlay-sheet" onOpenAutoFocus={claimFocus}>
				{@render header(true)}
				{@render body()}
			</Dialog.Content>
		</Dialog.Portal>
	</Dialog.Root>
{:else}
	<Drawer.Root bind:open repositionInputs={false}>
		<Drawer.Portal>
			<Drawer.Overlay class="overlay-scrim-drawer" />

			<Drawer.Content
				bind:ref={panel}
				class="overlay-panel overlay-drawer"
				onOpenAutoFocus={claimFocus}
				{...slop}
			>
				<Drawer.Handle class="mt-3" />
				{@render header(false)}
				{@render body()}
			</Drawer.Content>
		</Drawer.Portal>
	</Drawer.Root>
{/if}
