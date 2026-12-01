<script lang="ts">
	import { dateFormat, decimal } from '#lib/format/locale.ts';
	import { page } from '$app/state';

	import { fillAppBar, openedFrom } from '#lib/nav/bar.svelte.ts';
	import { addressOf } from '#lib/nav/entries.ts';
	import { leave, leaveFor } from '#lib/nav/go.ts';
	import type { Exercise } from '#lib/domain/exercise.ts';
	import { bodyweightShareOf, carriedFrom, carriedOn } from '#lib/domain/load.ts';
	import { restLabel } from '#lib/domain/rest.ts';
	import { bestEstimate, rawPr } from '#lib/domain/stats.ts';
	import { addExercise, drawableMark, PLANNED_SET_COUNT, plansWith } from '#lib/domain/template.ts';
	import type { Template } from '#lib/domain/template.ts';
	import { gripLabel, musclesOf } from '#lib/domain/grip.ts';
	import type { PerformedSet } from '#lib/domain/workout.ts';
	import type { CustomDraft } from '#lib/domain/custom.ts';
	import { kin } from '#lib/exercises/browse.ts';
	import { exerciseCatalog } from '#lib/exercises/catalog.svelte.ts';
	import CustomExerciseSheet from '#lib/exercises/CustomExerciseSheet.svelte';
	import GripSheet from '#lib/exercises/GripSheet.svelte';
	import EstimatedMax from '#lib/exercises/EstimatedMax.svelte';
	import ExerciseIllustration from '#lib/exercises/ExerciseIllustration.svelte';
	import {
		lastSetLabel,
		lastSinceLabel,
		loadLabel,
		loadModeNote,
		ordinal,
		setFigures
	} from '#lib/exercises/label.ts';
	import { restSettings } from '#lib/settings/rest.svelte.ts';
	import RestDurationField from '#lib/settings/RestDurationField.svelte';
	import { narrowTo } from '#lib/store/derive.ts';
	import { getStore } from '#lib/store/store.ts';
	import { syncSoon } from '#lib/sync/client.ts';
	import { planLine, templateTitle } from '#lib/templates/plan.ts';
	import PlanPickerSheet from '#lib/templates/PlanPickerSheet.svelte';
	import TemplateMark from '#lib/templates/TemplateMark.svelte';
	import AddRow from '#lib/ui/AddRow.svelte';
	import AlertDialog from '#lib/ui/AlertDialog.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Chip from '#lib/ui/Chip.svelte';
	import ChipGroup from '#lib/ui/ChipGroup.svelte';
	import ListRow from '#lib/ui/ListRow.svelte';
	import Switch from '#lib/ui/Switch.svelte';
	import Textarea from '#lib/ui/Textarea.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { press } from '#lib/ui/press.ts';
	import Pencil from '#lib/ui/icons/Pencil.svelte';
	import Plus from '#lib/ui/icons/Plus.svelte';
	import { activeWorkout } from '#lib/workout/active.svelte.ts';
	import { persistSession } from '#lib/workout/persist.svelte.ts';

	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// Live rather than loaded, so an edit or a grip added here redraws without a reload.
	const exercise = $derived(exerciseCatalog.current.byId[data.exercise.id] ?? data.exercise);

	fillAppBar(() => ({ title: exercise.name }));

	const here = $derived(addressOf(page.url));

	const cameFrom = $derived(page.url.searchParams.get('from'));

	const family = $derived(kin(exerciseCatalog.current.exercises, exercise));

	const axis = $derived(exercise.grips);

	// The chip value standing for All. Never a grip: it narrows nothing and no set can hold it.
	const ALL = '*';

	// A pull re-runs the load with the same grip: settling on the value keeps a tapped chip.
	const asked = $derived(data.grip);

	// `null` is All. Reset by navigation, so a neighbour's grip never lands on this exercise.
	let chip = $derived<string | null>(asked);

	const muscles = $derived(chip === null ? exercise.muscles : musclesOf(exercise, chip));

	const past = $derived(chip === null ? data.past : narrowTo(data.past, chip));

	const sessions = $derived(past.toReversed());

	const scope = $derived.by(() => {
		if (axis === undefined) {
			return 'on this exercise';
		}

		return chip === null ? 'on this exercise, any grip' : `with this ${axis.label.toLowerCase()}`;
	});

	const carried = $derived(carriedFrom(data.bodyweight, () => exercise));

	const on = $derived(carriedOn(carried, exercise.id));

	const pr = $derived(rawPr(past, on));

	// A lift the body is part of cannot call its record the heaviest: the heaviest day on a
	// pull-up is the day the scale read highest, which is the one thing the record is now
	// careful not to rank. Where the belt was empty the reps are what won, and the tile names
	// them.
	const carries = $derived(bodyweightShareOf(exercise) > 0);

	const repRecord = $derived(carries && pr !== null && pr.set.weight === 0);

	const recordName = $derived(repRecord ? 'Most reps' : 'Heaviest ever');

	const recordNote = $derived(
		repRecord
			? `With nothing on the belt, the most reps you have ever held ${scope}. The kilos are ` +
					'your body on the day, stated but never ranked — a heavier morning is not a record. ' +
					'Put something on the belt and that leads again.'
			: `The heaviest you have ever moved ${scope}, body weight included. What you lifted, ` +
					'not a formula.'
	);

	// The heaviest day and the strongest day are two questions, and the same list answers both.
	const best = $derived(bestEstimate(past, on));

	const marksNote = $derived(
		`PR marks the set behind ${recordName}. Top e1RM marks the set that estimates the ` +
			'highest one-rep max, which can be a lighter set done for more reps. Often both land on ' +
			'the same set.'
	);

	// In All, a row says which grip it was done with; narrowed, the chip above already does.
	function gripsIn(sets: PerformedSet[]): string | null {
		if (axis === undefined || chip !== null) {
			return null;
		}

		const names = [...new Set(sets.map((set) => set.grip))].map(
			(grip) => gripLabel(exercise, grip) ?? grip
		);

		return names.join(', ');
	}

	const loadNote = $derived(loadModeNote(exercise.loadMode));

	const day = dateFormat({ day: 'numeric', month: 'short' });

	// Uneven widths: a row of identical blocks reads as a page still loading.
	const GHOST_SETS = ['w-18', 'w-16', 'w-16'];

	const now = Date.now();

	// Tri-state: `undefined` = no override, the Settings default applies;
	// `null` = never rest on this exercise; a number = its own duration.
	const override = $derived(restSettings.overrideFor(exercise.id));

	const rests = $derived(override !== null);
	const effective = $derived(override ?? restSettings.current.seconds);

	const defaultLabel = $derived(restLabel(restSettings.current.seconds * 1000));

	async function write(seconds: number | null | undefined) {
		const store = await getStore();

		await (seconds === undefined
			? restSettings.clearOverride(store, exercise.id)
			: restSettings.setOverride(store, exercise.id, seconds));

		if (data.user) {
			syncSoon(data.user.id);
		}
	}

	const live = $derived(activeWorkout.session);

	const account = $derived(data.user?.id ?? null);

	let gripsOpen = $state(false);

	const ownGrips = $derived((axis?.values ?? []).some((value) => value.custom === true));

	let editOpen = $state(false);
	let deleteAsk = $state(false);

	const stated = $derived<CustomDraft>({
		name: exercise.name,
		equipment: exercise.equipment,
		loadMode: exercise.loadMode,
		muscles: exercise.muscles,
		variantOf: exercise.variantOf ?? null
	});

	// Named by history, a plan or the session running, a custom is archived rather than erased.
	const named = $derived(
		data.named ||
			(live !== null &&
				live.workout.entries.some((entry) =>
					entry.exercises.some((leg) => leg.exerciseId === exercise.id)
				))
	);

	async function removeCustom() {
		const outcome = await exerciseCatalog.remove(exercise.id, account, named);

		if (outcome === 'deleted') {
			await leave('/plan/exercises');
		}
	}

	let planOpen = $state(false);
	let planned = $state<Template | null>(null);

	const programmedIn = $derived(
		planned === null ? data.programmedIn : plansWith(data.plans, exercise.id)
	);

	async function addToWorkout() {
		const session = activeWorkout.session;

		if (session === null) {
			return;
		}

		const store = await getStore();

		// The workout screen's autosave effect is not mounted, so the write is this page's.
		session.addExercises([
			chip === null ? { exerciseId: exercise.id } : { exerciseId: exercise.id, grip: chip }
		]);
		persistSession(store, session);

		await leaveFor('/train/live');
	}

	async function addToPlan(template: Template) {
		const store = await getStore();

		addExercise(
			template,
			exercise.id,
			{
				entry: crypto.randomUUID(),
				exercise: crypto.randomUUID(),
				sets: Array.from({ length: PLANNED_SET_COUNT }, () => crypto.randomUUID())
			},
			chip ?? undefined
		);

		await store.saveTemplate(template, Date.now());

		if (data.user) {
			syncSoon(data.user.id);
		}

		planned = template;
	}

	// svelte-ignore state_referenced_locally
	const initial = data.note;

	let draft = $state(initial);

	let writing = $state(initial !== '');

	let saved = initial;

	// Long enough that a typed word is one record, short enough to beat a back gesture.
	const SETTLE_MS = 600;

	// `saved` moves before the first `await`: the settle timer and the unmount
	// flush race on every navigation, and the loser must see its write claimed.
	async function commit(text: string) {
		const settled = text.trim();

		if (settled === saved) {
			return;
		}

		saved = settled;

		const store = await getStore();

		await (settled === ''
			? store.clearExerciseNote(exercise.id, Date.now())
			: store.setExerciseNote(exercise.id, settled, Date.now()));

		if (data.user) {
			syncSoon(data.user.id);
		}
	}

	$effect(() => {
		const text = draft;

		if (text.trim() === saved) {
			return;
		}

		const timer = setTimeout(() => void commit(text), SETTLE_MS);

		return () => clearTimeout(timer);
	});

	$effect(() => () => {
		void commit(draft);
	});

	// A plain variable so the `caret` attachment tracks nothing: a reactive read
	// would re-run it on every keystroke and steal the caret to the end.
	let claiming = false;

	function open() {
		claiming = true;
		writing = true;
	}

	function caret(node: HTMLTextAreaElement) {
		if (claiming) {
			claiming = false;
			node.focus();
		}
	}
</script>

<svelte:head>
	<title>{exercise.name} | Kilorep</title>
</svelte:head>

{#snippet familyRow(entry: Exercise)}
	{@const last = data.lastPerformed[entry.id]}
	{@const since = lastSinceLabel(last, now)}

	{#snippet recency()}{since}{/snippet}

	{#snippet thumb()}
		<span class="size-11 shrink-0">
			<ExerciseIllustration id={entry.id} name={entry.name} class="size-full" />
		</span>
	{/snippet}

	<ListRow
		title={entry.name}
		meta={lastSetLabel(entry, last)}
		leading={thumb}
		trailing={since === undefined ? undefined : recency}
		href={openedFrom(`/plan/exercises/${entry.id}`, cameFrom)}
	/>
{/snippet}

<main class="column-content flex min-h-full flex-col gap-5 px-3 pt-3 pb-4">
	{#if exercise.archived === true}
		<section class="flex flex-col gap-3 rounded-2xl bg-surface p-3">
			<p class="text-md font-bold text-ink-faint">
				Deleted. Its history stays here, and nothing offers it until it is back.
			</p>

			<Button
				variant="secondary"
				onclick={() => void exerciseCatalog.restore(exercise.id, account)}
			>
				Restore
			</Button>
		</section>
	{/if}

	<header class="flex flex-col gap-2">
		<div class="flex items-center justify-between gap-4 px-1">
			<div class="flex min-w-0 flex-col gap-2">
				<h1 class="hidden text-xl font-extrabold tracking-tight text-ink lg:block">
					{exercise.name}
				</h1>

				{#if loadNote}
					<p class="text-md font-bold text-ink-faint">{loadNote}</p>
				{/if}

				<div class="flex flex-wrap gap-1.5">
					<Badge tone="accent">{muscles.primary}</Badge>
					{#each muscles.secondary as muscle (muscle)}
						<Badge>{muscle}</Badge>
					{/each}
				</div>
			</div>

			<ExerciseIllustration
				id={exercise.id}
				grip={chip}
				name={exercise.name}
				class="size-36 shrink-0"
			/>
		</div>

		{#if axis !== undefined}
			<!-- All, or one grip narrowing everything below: the best, the estimate, the sessions.
			     A grip nothing has been logged on yet still gets a chip — an empty history is an
			     answer, and hiding it would say the gym has no bar. -->
			<div class="flex flex-col gap-2 px-1">
				<span class="label-caps">{axis.label}</span>

				<!-- The scrollport clips what leans out of it, and the selected chip's ring and focus
				     outline both do: without the room the first chip loses its left stroke. Padding
				     back out by the same 6px keeps the row flush with the label above. -->
				<div class="flex items-center gap-2">
					<ChipGroup
						layout="row"
						class="-mx-1.5 min-w-0 flex-1 px-1.5"
						label={axis.label}
						bind:value={
							() => chip ?? ALL,
							(next) => {
								if (typeof next === 'string' && next !== '') {
									chip = next === ALL ? null : next;
								}
							}
						}
					>
						<Chip value={ALL}>All</Chip>
						{#each axis.values as value (value.id)}
							<Chip value={value.id}>{value.label}</Chip>
						{/each}
					</ChipGroup>

					{#if exercise.archived !== true}
						<button
							type="button"
							aria-label={ownGrips
								? `Edit your ${axis.label.toLowerCase()}s`
								: `Add a ${axis.label.toLowerCase()}`}
							onclick={() => (gripsOpen = true)}
							class="grid min-h-chip w-12 shrink-0 place-items-center rounded-xl border-[1.5px]
							border-dashed border-line text-ink-muted focus-ring press:bg-surface-2"
							{@attach press()}
						>
							{#if ownGrips}
								<Pencil size={16} />
							{:else}
								<Plus size={16} />
							{/if}
						</button>
					{/if}
				</div>
			</div>
		{/if}

		{#if pr !== null}
			<div class="flex w-fit flex-wrap items-baseline gap-x-2 rounded-xl bg-surface px-3 py-2">
				<Tooltip text={recordNote}>
					<span class="label-caps">{recordName}</span>
				</Tooltip>
				<span class="text-md font-extrabold tracking-tight">
					{loadLabel(pr.load)} × {pr.set.reps}
				</span>

				<!-- `0 added` is a number saying nothing twice: on a bar it is the load again, and on a
				     pull-up it is the whole of what was lifted named as an absence. A load that is the
				     added weight again is also how a missing weigh-in shows: before the first one the body
				     reads as zero, and the line would either repeat the belt or say the lifter weighs
				     nothing. -->
				{#if carries && pr.load !== pr.set.weight}
					<span class="text-sm font-bold text-ink-faint">
						{pr.set.weight === 0 ? 'body weight' : `${decimal(pr.set.weight)} added`}
					</span>
				{/if}
			</div>
		{/if}
	</header>

	<EstimatedMax {exercise} {past} carried={on} {now} />

	{#if restSettings.current.enabled}
		<section class="flex flex-col gap-3">
			<h2 class="px-3 label-caps">Rest</h2>

			<div class="flex flex-col gap-3 px-3">
				<Switch
					label="Rest on this exercise"
					description={rests
						? 'A countdown starts when a working set is logged'
						: 'No countdown. This one is never timed'}
					bind:checked={() => rests, (next) => void write(next ? effective : null)}
				/>

				{#if rests}
					<RestDurationField
						label="Duration"
						description={override === undefined
							? `The ${defaultLabel} default`
							: 'This exercise only'}
						seconds={effective}
						onchange={(next) => void write(next)}
					/>

					{#if override !== undefined}
						<Button variant="secondary" onclick={() => void write(undefined)}>
							Use the default ({defaultLabel})
						</Button>
					{/if}
				{/if}
			</div>
		</section>
	{/if}

	<section class="flex flex-col px-3">
		{#if writing}
			<Textarea
				label="Note"
				placeholder="Seat 4 · pin 3 · narrow handles"
				bind:value={draft}
				onblur={() => void commit(draft)}
				{@attach caret}
			/>
		{:else}
			<AddRow label="Add note" icon={Pencil} onclick={open} />
		{/if}
	</section>

	{#if axis === undefined && exercise.archived !== true}
		<section class="-mt-2 flex flex-col px-3">
			<AddRow label="Add grip" onclick={() => (gripsOpen = true)} />
		</section>
	{/if}

	{#if programmedIn.length > 0}
		<section class="flex flex-col gap-2">
			<h2 class="px-3 label-caps">Programmed in</h2>
			<div class="list-group">
				{#each programmedIn as template (template.id)}
					{@const mark = drawableMark(template)}

					{#snippet tile()}
						{#if mark !== null}
							<TemplateMark {mark} />
						{/if}
					{/snippet}

					<ListRow
						title={templateTitle(template)}
						meta={planLine(template, exerciseCatalog.current.byId)}
						stacked
						leading={mark === null ? undefined : tile}
						href={openedFrom(`/plan/templates/${template.id}`, here)}
					/>
				{/each}
			</div>
		</section>
	{/if}

	{#if family.length > 0}
		<section class="flex flex-col gap-2">
			<h2 class="px-3 label-caps">Variants</h2>
			<!-- A variant takes this one's place: both answer to the same back. -->
			<div class="list-group" data-sveltekit-replacestate>
				{#each family as variant (variant.id)}
					{@render familyRow(variant)}
				{/each}
			</div>
		</section>
	{/if}

	<section class="flex flex-col gap-2">
		<h2 class="px-3">
			{#if sessions.length > 0}
				<Tooltip text={marksNote}>
					<span class="label-caps">History</span>
				</Tooltip>
			{:else}
				<span class="label-caps">History</span>
			{/if}
		</h2>

		{#if sessions.length === 0 && data.past.length > 0}
			<p class="px-3 text-md font-bold text-ink-faint">Nothing logged {scope} yet.</p>
		{:else if sessions.length === 0}
			<div
				class="flex flex-col gap-4 rounded-2xl border-[1.5px] border-dashed border-line
					bg-surface px-3 py-4"
			>
				<div aria-hidden="true" class="flex flex-col gap-2">
					<span class="block h-3 w-28 rounded-full bg-sunken"></span>

					<div class="flex flex-wrap gap-1.5">
						{#each GHOST_SETS as width, index (index)}
							<span class="h-9 rounded-lg bg-sunken {width}"></span>
						{/each}
					</div>
				</div>

				<div class="flex flex-col gap-1">
					<p class="title-panel">No history yet</p>
					<p class="text-md font-bold text-ink-faint">
						The first set you log lands here, and the hints stay silent until it does.
					</p>
				</div>

				{#if exercise.archived === true}
					<!-- Nothing to add it to: it is offered nowhere until it is restored. -->
				{:else if live !== null}
					<Button variant="secondary" class="w-full" onclick={() => void addToWorkout()}>
						Add to this workout
					</Button>
				{:else if planned !== null}
					<Button
						variant="secondary"
						class="w-full"
						href={openedFrom(`/plan/templates/${planned.id}`, here)}
					>
						Added to {templateTitle(planned)}
					</Button>
				{:else if data.plans.length > 0}
					<Button variant="secondary" class="w-full" onclick={() => (planOpen = true)}>
						Add to a plan
					</Button>
				{/if}
			</div>

			<PlanPickerSheet
				bind:open={planOpen}
				title="Add to a plan"
				templates={data.plans}
				onpick={(template) => void addToPlan(template)}
			/>
		{:else}
			<div class="list-group">
				{#each sessions as session (session.workoutId)}
					<!-- Both marks are the winning set found in this row rather than a date matched
					     against it: two sessions can share a day, and only one of them set it. -->
					{@const heaviest = pr !== null && session.sets.includes(pr.set)}
					{@const strongest = best !== null && session.sets.includes(best.set)}
					{@const gripped = gripsIn(session.sets)}

					<a
						href={openedFrom(`/history/${session.workoutId}`, here)}
						data-list-row
						class={[
							'flex press-sink flex-col gap-2 border-l-2 px-3 py-2.5 focus-ring',
							'hover:bg-hover pointer-fine:transition-[background-color]',
							'pointer-fine:duration-100 press:bg-surface-2',
							// Side-scoped: `border-accent` would repaint the hairline `list-group` rules
							// the rows above and below draw with, and the mark would leak into them.
							heaviest
								? 'border-l-accent'
								: strongest
									? 'border-l-ink-faint'
									: 'border-l-transparent'
						]}
						{@attach press()}
					>
						<div class="flex items-center gap-2">
							<span class="text-sm font-bold text-ink-faint">
								{day.format(session.date)} · {ordinal(session.position)} exercise{gripped === null
									? ''
									: ` · ${gripped}`}
							</span>
							{#if heaviest}
								<Badge tone="accent">PR</Badge>
							{/if}
							{#if strongest}
								<Badge>Top e1RM</Badge>
							{/if}
							<span aria-hidden="true" class="ml-auto text-xl leading-none text-ink-faint">
								›
							</span>
						</div>

						<div class="flex flex-wrap gap-1.5">
							{#each session.sets as set, index (index)}
								<!-- The badge names the day and the chip names the set that earned it: on a
								     day whose heaviest single is not its best estimate, the two land apart. -->
								{@const claimed = set === pr?.set ? 'pr' : set === best?.set ? 'best' : null}
								{@const figures = setFigures(exercise, set.weight, set.reps)}

								<!-- The heavier claim is filled and the other is ringed. `surface-2` was the
								     first try and it inverts by theme: lighter than `sunken` on a white card,
								     which drew the marked chip as the quiet one. -->
								<span
									class={[
										'inline-flex items-baseline gap-1 rounded-lg bg-sunken px-2.5 py-1.5',
										claimed === 'pr' && 'bg-accent-soft text-accent-text',
										claimed === 'best' && 'ring-2 ring-ink-faint ring-inset'
									]}
								>
									<span class="text-md font-extrabold tracking-tight">
										{figures.load ?? figures.reps}
									</span>
									<span
										class={[
											'text-sm font-bold',
											claimed === 'pr'
												? 'text-accent-text'
												: claimed === 'best'
													? 'text-ink-muted'
													: 'text-ink-faint'
										]}
									>
										{figures.load === null ? 'reps' : `×${figures.reps}`}
									</span>
								</span>
							{/each}
						</div>
					</a>
				{/each}
			</div>
		{/if}
	</section>

	{#if exercise.custom === true && exercise.archived !== true}
		<section class="flex gap-2 px-3">
			<Button variant="secondary" class="flex-1" onclick={() => (editOpen = true)}>
				Edit exercise
			</Button>
			<Button variant="destructive" class="flex-1" onclick={() => (deleteAsk = true)}>
				Delete
			</Button>
		</section>
	{/if}
</main>

<GripSheet
	bind:open={gripsOpen}
	{exercise}
	{account}
	onremove={(gripId) => {
		if (chip === gripId) {
			chip = null;
		}
	}}
/>

{#if exercise.custom === true}
	<CustomExerciseSheet
		bind:open={editOpen}
		self={exercise.id}
		initial={stated}
		onsave={(next) => exerciseCatalog.edit(exercise.id, next, account)}
	/>

	<AlertDialog
		bind:open={deleteAsk}
		title="Delete {exercise.name}?"
		description={named
			? 'It leaves your lists. The sessions and plans that hold it keep it, under this name.'
			: 'Nothing has been logged on it and no plan holds it, so it goes for good.'}
		confirmLabel="Delete"
		onconfirm={() => void removeCustom()}
	/>
{/if}
