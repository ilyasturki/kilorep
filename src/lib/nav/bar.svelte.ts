import { getContext, setContext } from 'svelte';

import Barbell from '#lib/ui/icons/Barbell.svelte';
import BarbellFill from '#lib/ui/icons/BarbellFill.svelte';
import ChartBar from '#lib/ui/icons/ChartBar.svelte';
import ChartBarFill from '#lib/ui/icons/ChartBarFill.svelte';
import Gauge from '#lib/ui/icons/Gauge.svelte';
import GaugeFill from '#lib/ui/icons/GaugeFill.svelte';
import Gear from '#lib/ui/icons/Gear.svelte';
import Stack from '#lib/ui/icons/Stack.svelte';

import { activeWorkout } from '#lib/workout/active.svelte.ts';

import type { ReadonlyURL } from '$app/state';
import type { Component, Snippet } from 'svelte';

export type NavIcon = Component<{ size?: number; class?: string }>;

export type NavTab = {
	href: string;
	label: string;
	icon: NavIcon;
	iconActive?: NavIcon;
	live?: boolean;
	owns?: readonly string[];
};

export function navTabs(): NavTab[] {
	return [
		{
			href: '/train',
			label: 'Train',
			icon: Barbell,
			iconActive: BarbellFill,
			live: activeWorkout.session !== null,
			owns: ['/train/live']
		},
		{ href: '/plan/templates', label: 'Plan', icon: Stack, owns: ['/plan/exercises'] },
		{ href: '/progress', label: 'Progress', icon: ChartBar, iconActive: ChartBarFill },
		{ href: '/bodyweight', label: 'Weight', icon: Gauge, iconActive: GaugeFill },
		{ href: '/settings', label: 'Settings', icon: Gear }
	];
}

export function covers(pathname: string, root: string): boolean {
	return pathname === root || pathname.startsWith(`${root}/`);
}

function rootsOf(tab: NavTab): string[] {
	return [tab.href, ...(tab.owns ?? [])];
}

export function isActive(pathname: string, tab: NavTab): boolean {
	return rootsOf(tab).some((root) => covers(pathname, root));
}

export function tabRoots(): string[] {
	return navTabs().flatMap((tab) => rootsOf(tab));
}

const LIVE = '/train/live';
const HOME = '/train';

// The live session's entry is the fallback for when nothing of ours is behind it.
const PARENTS: Record<string, string> = {
	'/history': '/progress',
	[LIVE]: HOME
};

export function parentOf(pathname: string): string | null {
	const named = PARENTS[pathname];

	if (named !== undefined) {
		return named;
	}

	const roots = tabRoots();

	if (roots.includes(pathname)) {
		return null;
	}

	const up = pathname.slice(0, pathname.lastIndexOf('/'));
	const known = [...roots, ...Object.keys(PARENTS)];

	return up !== '' && known.some((root) => covers(up, root)) ? up : null;
}

function ours(address: string): boolean {
	const [pathname] = address.split('?');

	return tabRoots().includes(pathname) || parentOf(pathname) !== null;
}

/** How a link says where it was opened from, so the screen it opens can walk back to it. */
const FROM = 'from';

/**
 * Where `‹` walks from an address. The hierarchy is the answer everywhere it is the whole
 * story — but a lifter who taps an exercise's name mid-set is asking what it is, not asking
 * to leave the session, and the browse list it is filed under is not where they came from.
 * A link that opens a screen out of its own branch says so, and `‹` reads that first.
 */
export function backTo(url: ReadonlyURL, behind: string | null = null): string | null {
	const from = url.searchParams.get(FROM);

	// An address of ours and nothing else: one slash, and the character after it neither a
	// slash nor a backslash. `//host` is protocol-relative, and a browser folds `/\` to `//`
	// before it resolves, so both spellings leave the app — as does anything with a scheme.
	// A browser also drops every tab and newline before it resolves, so `/<tab>/host` is
	// `//host`: none may appear anywhere.
	// `‹` is a plain anchor, and `from` arrives from whatever URL was opened.
	if (from !== null && /^\/(?![/\\])[^\t\n\r]*$/u.test(from)) {
		return from;
	}

	const behindLive = behind !== null && behind.split('?')[0] === LIVE;

	if (url.pathname === LIVE) {
		return behind !== null && ours(behind) && !behindLive ? behind : HOME;
	}

	// A tab glanced at mid-session answers to the session it was opened from.
	if (behindLive && activeWorkout.session !== null && tabRoots().includes(url.pathname)) {
		return LIVE;
	}

	return parentOf(url.pathname);
}

/** `href` with the way back written into it — `from` absent, a plain address. */
export function openedFrom(href: string, from: string | null | undefined): string {
	return from === null || from === undefined ? href : `${href}?${FROM}=${encodeURIComponent(from)}`;
}

export class AppBarSlot {
	public title: string | null = $state(null);
	// Sits where the panel it opens comes from, beside back rather than instead of it: a live
	// session owes the lifter both the way out and the way into its own session list, and the
	// list being one tap away on a phone is the only thing standing in for the desktop rail.
	public leading: Snippet | null = $state(null);
	// Stands where the title would on a phone; a desk keeps the tabs there.
	public heading: Snippet | null = $state(null);
	public action: Snippet | null = $state(null);
}

const key = Symbol('app-bar');

export function createAppBarSlot(): AppBarSlot {
	const slot = new AppBarSlot();
	setContext(key, slot);

	return slot;
}

export function appBarSlot(): AppBarSlot {
	return getContext<AppBarSlot>(key);
}

const EMPTY = { title: null, leading: null, heading: null, action: null };

export function fillAppBar(carried: () => Partial<AppBarSlot>): void {
	const slot = appBarSlot();

	$effect(() => {
		Object.assign(slot, EMPTY, carried());

		return () => {
			Object.assign(slot, EMPTY);
		};
	});
}
