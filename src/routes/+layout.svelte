<script lang="ts">
	import '../app.css';
	import { Tooltip } from 'bits-ui';
	import { afterNavigate, beforeNavigate } from '$app/navigation';
	import { loadAnalytics } from '#lib/app/analytics.ts';
	import { shortcutsReady, wireShortcuts } from '#lib/app/launcher.ts';
	import favicon from '#lib/assets/favicon.svg';
	import { closesOverlay } from '#lib/nav/go.ts';
	import { syncSystemBack, wireHardwareBack } from '#lib/nav/hardware-back.ts';
	import { recordEntry } from '#lib/nav/stack.svelte.ts';
	import { wireNativeFeel } from '#lib/ui/native.ts';

	let { children } = $props();

	$effect(() => wireHardwareBack());
	$effect(() => wireNativeFeel());
	$effect(() => wireShortcuts());
	$effect(() => loadAnalytics());

	beforeNavigate((navigation) => {
		if (navigation.shallow && navigation.type === 'goto') {
			return;
		}

		if (closesOverlay(navigation.type, navigation.type === 'popstate' ? navigation.delta : null)) {
			navigation.cancel();
		}
	});

	// Order matters: `syncSystemBack` reads the entry `recordEntry` has just written, and
	// tells Android whether the back press it is about to be offered belongs to the app. The
	// first of these is also the moment a launcher shortcut can finally be honoured — a cold
	// start from one arrives before the router exists to send anywhere.
	afterNavigate((navigation) => {
		if (navigation.shallow && navigation.type === 'goto') {
			return;
		}

		recordEntry(navigation.type);
		syncSystemBack();
		shortcutsReady();
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<Tooltip.Provider delayDuration={150}>
	{@render children()}
</Tooltip.Provider>
