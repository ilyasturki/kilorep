// SvelteKit's own stamp in `history.state`, holding a counter a push moves up by one and a replace leaves.
export const HISTORY_METADATA = 'sveltekit:metadata';
export const HISTORY_INDEX = 'historyIndex';

export type EnterReason = 'navigate' | 'reload' | 'back_forward' | 'prerender';

export type Step = 'fresh' | 'push' | 'replace' | 'traverse';

/** The address each history entry of ours holds, by SvelteKit's index for it. */
export type Entries = Record<number, string>;

export function addressOf({ pathname, search }: { pathname: string; search: string }): string {
	return `${pathname}${search}`;
}

export function stepOf(
	type: string,
	reason: EnterReason,
	previous: number | null,
	index: number
): Step {
	if (type === 'enter') {
		return reason === 'navigate' ? 'fresh' : 'traverse';
	}

	if (type === 'popstate') {
		return 'traverse';
	}

	return previous !== null && index > previous ? 'push' : 'replace';
}

export function entriesAfter(
	entries: Entries,
	index: number,
	address: string,
	step: Step
): Entries {
	if (step === 'fresh') {
		return { [index]: address };
	}

	const kept =
		step === 'push'
			? Object.fromEntries(Object.entries(entries).filter(([at]) => Number(at) < index))
			: entries;

	return Object.fromEntries([...Object.entries(kept), [index, address]]);
}

export function behindOf(entries: Entries, index: number): string | null {
	return entries[index - 1] ?? null;
}
