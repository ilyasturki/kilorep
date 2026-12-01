<script lang="ts">
	import { dateFormat } from '#lib/format/locale.ts';
	import { planOffer } from '#lib/domain/drift.ts';
	import type { Exercise } from '#lib/domain/exercise.ts';
	import type { Template } from '#lib/domain/template.ts';
	import type { Workout } from '#lib/domain/workout.ts';
	import { exerciseCatalog } from '#lib/exercises/catalog.svelte.ts';
	import { changesLine, swapLabel } from '#lib/templates/offer.ts';
	import { templateTitle } from '#lib/templates/plan.ts';
	import Button from '#lib/ui/Button.svelte';
	import Switch from '#lib/ui/Switch.svelte';

	type Props = {
		workout: Workout;
		/** Null offers to save the workout as a new plan instead. */
		template: Template | null;
		/** The record names the plan; the plan's own editor names the session. */
		where: 'record' | 'plan';
		onupdate?: (swaps: string[]) => Promise<void> | void;
		onsave?: () => Promise<void> | void;
		ondismiss: () => Promise<void> | void;
	};

	let { workout, template, where, onupdate, onsave, ondismiss }: Props = $props();

	const lookup = (id: string): Exercise | undefined => exerciseCatalog.current.byId[id];

	const offer = $derived(template === null ? null : planOffer(template, workout, lookup));

	let answer = $state<'open' | 'updated' | 'dismissed'>('open');
	let busy = $state(false);
	let chosen = $state<string[]>([]);

	const name = $derived(template === null ? '' : templateTitle(template));

	const when = dateFormat({
		weekday: 'short',
		day: 'numeric',
		month: 'short'
	});

	const heading = $derived(
		where === 'record' ? `This workout differed from ${name}` : 'Your last session differed'
	);

	const line = $derived.by(() => {
		const changes = offer === null ? '' : changesLine(offer.changes, lookup);

		return where === 'record' || changes === ''
			? changes
			: `${when.format(workout.startedAt)}: ${changes}`;
	});

	const shown = $derived(
		answer === 'open' && (offer === null || offer.changes.length > 0 || offer.swaps.length > 0)
	);

	let failed = $state(false);

	async function act(run: () => Promise<void> | void, after: typeof answer) {
		busy = true;
		failed = false;

		try {
			await run();
			answer = after;
		} catch {
			failed = true;
		} finally {
			busy = false;
		}
	}
</script>

{#if answer === 'updated'}
	<p role="status" class="px-1 text-md font-bold text-ink-muted">
		{where === 'record' ? `${name} updated.` : 'Plan updated.'}
	</p>
{:else if shown}
	<section
		aria-label={template === null ? 'Save as a plan' : 'Update the plan'}
		class="flex flex-col gap-3 rounded-2xl bg-surface p-3"
	>
		<div class="flex flex-col gap-0.5 px-1">
			{#if offer === null}
				<h2 class="text-base font-extrabold text-ink">
					{workout.templateId === null ? 'Not from a plan' : 'Its plan was deleted'}
				</h2>
				<p class="text-sm font-bold text-ink-muted">
					Save it as a new plan, at the end of your rotation.
				</p>
			{:else}
				<h2 class="text-base font-extrabold text-ink">{heading}</h2>
				{#if line !== ''}
					<p class="text-sm font-bold text-ink-muted">{line}</p>
				{/if}
			{/if}
		</div>

		{#if offer !== null}
			{#each offer.swaps as swap (swap.legId)}
				<Switch
					label={swapLabel(swap, lookup)}
					bind:checked={
						() => chosen.includes(swap.legId),
						(on) => {
							chosen = on
								? [...chosen, swap.legId]
								: chosen.filter((legId) => legId !== swap.legId);
						}
					}
					class="px-1"
				/>
			{/each}
		{/if}

		<div class="flex gap-2">
			{#if offer === null}
				<Button
					variant="primary"
					class="flex-1 sm:flex-none"
					disabled={busy}
					onclick={() => onsave !== undefined && void act(onsave, 'dismissed')}
				>
					Save as a new plan
				</Button>
			{:else}
				<Button
					variant="primary"
					class="min-w-0 flex-1 sm:flex-none"
					disabled={busy || (offer.changes.length === 0 && chosen.length === 0)}
					onclick={() =>
						onupdate !== undefined && void act(() => onupdate($state.snapshot(chosen)), 'updated')}
				>
					<span class="truncate">{where === 'record' ? `Update ${name}` : 'Update plan'}</span>
				</Button>
			{/if}

			<Button variant="secondary" disabled={busy} onclick={() => void act(ondismiss, 'dismissed')}>
				Dismiss
			</Button>
		</div>

		{#if failed}
			<p role="alert" class="px-1 text-sm font-bold text-danger">Couldn't save. Try again.</p>
		{/if}
	</section>
{/if}
