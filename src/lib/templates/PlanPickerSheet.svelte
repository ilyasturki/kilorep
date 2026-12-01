<script lang="ts">
	import { exerciseCatalog } from '#lib/exercises/catalog.svelte.ts';
	import { drawableMark, isArchived } from '#lib/domain/template.ts';
	import type { Template } from '#lib/domain/template.ts';
	import { planLine, templateTitle } from '#lib/templates/plan.ts';
	import TemplateMark from '#lib/templates/TemplateMark.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import ListRow from '#lib/ui/ListRow.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';

	type Props = {
		open?: boolean;
		title: string;
		templates: Template[];
		/** The plan this already names, marked in the list — and what `onclear` takes back. */
		currentId?: string | null;
		onpick: (template: Template) => void;
		onclear?: () => void;
	};

	let {
		open = $bindable(false),
		title,
		templates,
		currentId = null,
		onpick,
		onclear
	}: Props = $props();

	function choose(template: Template) {
		onpick(template);
		open = false;
	}

	function clear() {
		onclear?.();
		open = false;
	}
</script>

<Sheet bind:open {title}>
	<div class="flex flex-col gap-2">
		<div class="list-group">
			{#each templates as template (template.id)}
				{#snippet tile()}
					<TemplateMark mark={drawableMark(template)} />
				{/snippet}

				{#snippet flag()}
					{#if template.id === currentId}
						<Badge tone="accent">Linked</Badge>
					{:else if isArchived(template)}
						<Badge>Archived</Badge>
					{/if}
				{/snippet}

				<ListRow
					title={templateTitle(template)}
					meta={planLine(template, exerciseCatalog.current.byId)}
					stacked
					chevron={false}
					leading={tile}
					badge={flag}
					onclick={() => choose(template)}
				/>
			{/each}
		</div>

		{#if onclear !== undefined}
			<div class="list-group">
				<ListRow
					title="No plan"
					meta="Named by its own exercises"
					stacked
					chevron={false}
					weight="bold"
					onclick={clear}
				/>
			</div>
		{/if}
	</div>
</Sheet>
