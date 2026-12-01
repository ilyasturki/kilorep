import { describe, expect, test } from 'vitest';

import { catalog, catalogById } from '#lib/catalog.ts';
import {
	completedSetCount,
	exerciseCount,
	formatSince,
	elapsedLabel,
	formatWhen,
	lastedLabel,
	trainedWhen,
	workoutTitle
} from '#lib/history/label.ts';
import type { Workout, WorkoutSet } from '#lib/domain/workout.ts';

const [first, second] = catalog;

type SetSpec = {
	type?: WorkoutSet['type'];
	completed?: boolean;
	weight?: number | null;
	reps?: number | null;
};

const set = (spec: SetSpec, id: string): WorkoutSet => ({
	id,
	type: spec.type ?? 'normal',
	plannedReps: null,
	weight: spec.weight === undefined ? 100 : spec.weight,
	reps: spec.reps === undefined ? 5 : spec.reps,
	rpe: null,
	completed: spec.completed ?? true
});

function workout(templateId: string | null, exerciseIds: string[], sets: WorkoutSet[]): Workout {
	return {
		id: 'w',
		templateId,
		startedAt: 0,
		entries: exerciseIds.map((exerciseId, i) => ({
			id: `entry-${i}`,
			exercises: [{ id: `ex-${i}`, exerciseId, sets: i === 0 ? sets : [] }]
		}))
	};
}

describe('workoutTitle', () => {
	const templates = [
		{ id: 't1', name: 'Push day', createdAt: 0, entries: [] },
		{ id: 't2', name: '   ', createdAt: 0, entries: [] }
	];

	test('a live template names the workout', () => {
		expect(workoutTitle(workout('t1', [first.id], []), templates, catalogById)).toBe('Push day');
	});

	test('a nameless template reads Untitled, like the Start list', () => {
		expect(workoutTitle(workout('t2', [first.id], []), templates, catalogById)).toBe('Untitled');
	});

	test('a gone template falls back to what was done', () => {
		expect(workoutTitle(workout('gone', [first.id], []), templates, catalogById)).toBe(first.name);
		expect(workoutTitle(workout(null, [first.id, second.id], []), templates, catalogById)).toBe(
			`${first.name} + 1 more`
		);
	});

	test('nothing to name is still a workout', () => {
		expect(workoutTitle(workout(null, [], []), templates, catalogById)).toBe('Workout');
	});
});

describe('completedSetCount', () => {
	test('counts completed working sets only', () => {
		const sets = [
			set({}, 's1'),
			set({ type: 'warmup' }, 's2'),
			set({ completed: false, weight: null, reps: null }, 's3'),
			set({ type: 'drop' }, 's4')
		];

		expect(completedSetCount(workout(null, [first.id], sets))).toBe(2);
	});
});

describe('exerciseCount', () => {
	test('counts every block, superset legs and repeats included', () => {
		const paired: Workout = {
			id: 'w',
			templateId: null,
			startedAt: 0,
			entries: [
				{
					id: 'e0',
					exercises: [
						{ id: 'x0', exerciseId: first.id, sets: [] },
						{ id: 'x1', exerciseId: second.id, sets: [] }
					]
				},
				{ id: 'e1', exercises: [{ id: 'x2', exerciseId: first.id, sets: [] }] }
			]
		};

		expect(exerciseCount(paired)).toBe(3);
	});

	test('an exercise with nothing logged still counts', () => {
		const sets = [set({ completed: false, weight: null, reps: null }, 's1')];

		expect(exerciseCount(workout(null, [first.id], sets))).toBe(1);
		expect(completedSetCount(workout(null, [first.id], sets))).toBe(0);
	});

	test('an emptied record counts nothing', () => {
		expect(exerciseCount(workout(null, [], []))).toBe(0);
	});
});

describe('formatSince', () => {
	const DAY = 86_400_000;
	const since = (days: number): string => formatSince(0, days * DAY);

	test('anything inside the day is today', () => {
		expect(since(0)).toBe('today');
		expect(formatSince(0, DAY - 1)).toBe('today');
		expect(since(1)).toBe('1d');
	});

	test('days to a fortnight, then weeks, then months', () => {
		expect(since(13)).toBe('13d');
		expect(since(14)).toBe('2w');
		expect(since(62)).toBe('8w');
		expect(since(63)).toBe('2mo');
		expect(since(365)).toBe('12mo');
	});

	test('the scale never steps backwards at a seam', () => {
		expect(since(56)).toBe('8w');
		expect(since(60)).toBe('8w');
	});

	test('a clock-skewed future timestamp reads as today, never negative', () => {
		expect(formatSince(10 * DAY, 0)).toBe('today');
	});
});

const at = (y: number, m: number, d: number, h = 12): number => new Date(y, m - 1, d, h).getTime();

describe('formatWhen', () => {
	const now = at(2026, 8, 4);

	test('the two nearest days are words at both widths', () => {
		expect(formatWhen(at(2026, 8, 4, 8), now)).toEqual({ short: 'Today', long: 'Today' });
		expect(formatWhen(at(2026, 8, 3), now)).toEqual({ short: 'Yesterday', long: 'Yesterday' });
	});

	test('the counted days spell out only where there is room', () => {
		expect(formatWhen(at(2026, 8, 2), now)).toEqual({ short: '2d', long: '2 days ago' });
		expect(formatWhen(at(2026, 7, 29), now)).toEqual({ short: '6d', long: '6 days ago' });
	});

	test('the short count borrows formatSince, so the app has one spelling', () => {
		expect(formatWhen(at(2026, 8, 2), now).short).toBe(formatSince(at(2026, 8, 2), now));
	});

	test('a week back the date takes over, weekday only where there is room', () => {
		expect(formatWhen(at(2026, 7, 28), now)).toEqual({
			short: '28 Jul',
			long: 'Tue, 28 Jul'
		});
	});

	test('the year rides along only when it is not this one', () => {
		expect(formatWhen(at(2026, 1, 12), now)).toEqual({ short: '12 Jan', long: 'Mon, 12 Jan' });
		expect(formatWhen(at(2025, 12, 3), now)).toEqual({
			short: '3 Dec 2025',
			long: 'Wed, 3 Dec 2025'
		});
	});

	test('the calendar decides, not the clock', () => {
		expect(formatWhen(at(2026, 8, 3, 23), at(2026, 8, 4, 1)).short).toBe('Yesterday');
		expect(formatWhen(at(2026, 8, 4, 1), at(2026, 8, 4, 23)).short).toBe('Today');
	});

	test('a clock-skewed future timestamp reads as Today, never counts backwards', () => {
		expect(formatWhen(at(2026, 8, 9), now).short).toBe('Today');
	});
});

describe('trainedWhen', () => {
	const DAY = 86_400_000;

	test('a plan nobody trained says so at both widths', () => {
		expect(trainedWhen(null, 0)).toEqual({ short: 'Never', long: 'Never trained' });
	});

	test('inside the day is today', () => {
		expect(trainedWhen(0, DAY - 1)).toEqual({ short: 'Today', long: 'Trained today' });
	});

	test('the count is formatSince, read as an age', () => {
		expect(trainedWhen(0, 3 * DAY)).toEqual({ short: '3d ago', long: 'Trained 3d ago' });
		expect(trainedWhen(0, 21 * DAY)).toEqual({ short: '3w ago', long: 'Trained 3w ago' });
		expect(trainedWhen(0, 90 * DAY)).toEqual({ short: '3mo ago', long: 'Trained 3mo ago' });
	});
});

describe('elapsedLabel', () => {
	const MIN = 60_000;

	test('the first minute has no count', () => {
		expect(elapsedLabel(0, 59_999)).toBe('Just started');
	});

	test('minutes, then hours and minutes', () => {
		expect(elapsedLabel(0, 42 * MIN)).toBe('42 min');
		expect(elapsedLabel(0, 60 * MIN)).toBe('1 h');
		expect(elapsedLabel(0, 95 * MIN)).toBe('1 h 35 min');
	});

	test('a clock-skewed start reads as just started, never negative', () => {
		expect(elapsedLabel(10 * MIN, 0)).toBe('Just started');
	});
});

describe('lastedLabel', () => {
	test('minutes under the hour, hours and minutes past it', () => {
		expect(lastedLabel(45 * 60_000)).toBe('45 min');
		expect(lastedLabel(72 * 60_000)).toBe('1 h 12 min');
		expect(lastedLabel(120 * 60_000)).toBe('2 h');
		expect(lastedLabel(59.6 * 60_000)).toBe('1 h');
	});

	test('a length of nothing says nothing', () => {
		expect(lastedLabel(0)).toBeNull();
		expect(lastedLabel(20_000)).toBeNull();
	});
});
