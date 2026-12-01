export type ExerciseIds = { exercise: string; sets: string[] };

export type NewExerciseIds = ExerciseIds & { entry: string };

type Entry<E> = { id: string; exercises: E[] };
type Tree<E> = { entries: Entry<E>[] };

export function exerciseIn<E extends { id: string }>(tree: Tree<E>, exerciseId: string): E | null {
	return tree.entries.flatMap((entry) => entry.exercises).find((e) => e.id === exerciseId) ?? null;
}

export function addExerciseTo<E extends { id: string }>(
	tree: Tree<E>,
	entryId: string,
	ids: ExerciseIds,
	make: (ids: ExerciseIds) => E
): E | null {
	const entry = tree.entries.find((e) => e.id === entryId);

	if (entry === undefined || ids.sets.length === 0) {
		return null;
	}

	const exercise = make(ids);

	entry.exercises.push(exercise);

	return exercise;
}

export function joinEntry<E extends { id: string }>(
	tree: Tree<E>,
	entryId: string,
	exerciseId: string
): boolean {
	const target = tree.entries.find((e) => e.id === entryId);

	if (target === undefined) {
		return false;
	}

	for (const [at, entry] of tree.entries.entries()) {
		const index = entry.exercises.findIndex((e) => e.id === exerciseId);

		if (index === -1) {
			continue;
		}

		if (entry === target) {
			return false;
		}

		const [exercise] = entry.exercises.splice(index, 1);

		target.exercises.push(exercise);

		if (entry.exercises.length === 0) {
			tree.entries.splice(at, 1);
		}

		return true;
	}

	return false;
}

export function supersetWith<E extends { id: string; exerciseId: string }>(
	tree: Tree<E>,
	entryId: string,
	catalogId: string,
	ids: ExerciseIds,
	make: (ids: ExerciseIds) => E
): boolean {
	const target = tree.entries.find((entry) => entry.id === entryId);

	if (target === undefined || target.exercises.some((leg) => leg.exerciseId === catalogId)) {
		return false;
	}

	const standing = tree.entries
		.filter((entry) => entry.id !== entryId)
		.flatMap((entry) => entry.exercises)
		.find((exercise) => exercise.exerciseId === catalogId);

	if (standing !== undefined) {
		return joinEntry(tree, entryId, standing.id);
	}

	return addExerciseTo(tree, entryId, ids, make) !== null;
}

export function splitEntry<E>(tree: Tree<E>, entryId: string, mint: () => string): boolean {
	const at = tree.entries.findIndex((e) => e.id === entryId);

	if (at === -1 || tree.entries[at].exercises.length < 2) {
		return false;
	}

	const entry = tree.entries[at];
	const [first, ...rest] = entry.exercises;

	entry.exercises = [first];

	tree.entries.splice(
		at + 1,
		0,
		...rest.map((exercise) => ({ id: mint(), exercises: [exercise] }))
	);

	return true;
}

// The first leg steps out ahead of the entry, so a pair split this way keeps its lifting order.
export function leaveEntry<E extends { id: string }>(
	tree: Tree<E>,
	exerciseId: string,
	mint: () => string
): boolean {
	for (const [at, entry] of tree.entries.entries()) {
		const index = entry.exercises.findIndex((e) => e.id === exerciseId);

		if (index === -1) {
			continue;
		}

		if (entry.exercises.length < 2) {
			return false;
		}

		const [exercise] = entry.exercises.splice(index, 1);

		tree.entries.splice(index === 0 ? at : at + 1, 0, { id: mint(), exercises: [exercise] });

		return true;
	}

	return false;
}

export function removeExercise<E extends { id: string }>(
	tree: Tree<E>,
	exerciseId: string
): boolean {
	for (const [at, entry] of tree.entries.entries()) {
		const index = entry.exercises.findIndex((e) => e.id === exerciseId);

		if (index === -1) {
			continue;
		}

		entry.exercises.splice(index, 1);

		if (entry.exercises.length === 0) {
			tree.entries.splice(at, 1);
		}

		return true;
	}

	return false;
}

export function removeSet(tree: Tree<{ sets: { id: string }[] }>, setId: string): boolean {
	for (const entry of tree.entries) {
		for (const exercise of entry.exercises) {
			const at = exercise.sets.findIndex((s) => s.id === setId);

			if (at === -1) {
				continue;
			}

			if (exercise.sets.length === 1) {
				return false;
			}

			exercise.sets.splice(at, 1);

			return true;
		}
	}

	return false;
}

export function moveExercise<E extends { id: string }>(
	tree: Tree<E>,
	exerciseId: string,
	towards: -1 | 1
): boolean {
	for (const entry of tree.entries) {
		const at = entry.exercises.findIndex((e) => e.id === exerciseId);

		if (at === -1) {
			continue;
		}

		const to = at + towards;

		if (to < 0 || to >= entry.exercises.length) {
			return false;
		}

		const moved = entry.exercises[at];
		entry.exercises[at] = entry.exercises[to];
		entry.exercises[to] = moved;

		return true;
	}

	return false;
}

export function moveEntry<E>(tree: Tree<E>, entryId: string, toIndex: number): boolean {
	const from = tree.entries.findIndex((e) => e.id === entryId);

	if (from === -1) {
		return false;
	}

	const to = Math.min(Math.max(toIndex, 0), tree.entries.length - 1);

	if (to === from) {
		return false;
	}

	const [entry] = tree.entries.splice(from, 1);
	tree.entries.splice(to, 0, entry);

	return true;
}
