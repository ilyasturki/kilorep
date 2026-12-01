import 'fake-indexeddb/auto';

import { beforeEach, describe, expect, it } from 'vitest';

import { catalogById } from '#lib/catalog.ts';
import type { CustomDraft } from '#lib/domain/custom.ts';
import { MIN_REST_SECONDS } from '#lib/domain/rest.ts';
import type { Template } from '#lib/domain/template.ts';
import type { Workout, WorkoutSet } from '#lib/domain/workout.ts';
import type { WireRecord } from '#lib/sync/protocol.ts';

import { openDatabase } from './db.ts';
import { frequentFrom } from './derive.ts';
import { Store } from './store.ts';
import type { Snapshot } from './store.ts';

let counter = 0;

// A fixed moment to hand `setSyncedAt`; nothing reads it but the assertion that it came
// back, so its only job is being the same number in every test that checks the stamp.
const SYNCED = 1_700_000_000_000;

async function freshStore(): Promise<Store> {
	counter += 1;

	return new Store(await openDatabase(`kilorep-test-${counter}`));
}

let store: Store;

beforeEach(async () => {
	store = await freshStore();
});

type SetSpec = {
	weight: number;
	reps: number;
	type?: WorkoutSet['type'];
	completed?: boolean;
};

const set = (spec: SetSpec, id: string): WorkoutSet => ({
	id,
	type: spec.type ?? 'normal',
	plannedReps: null,
	weight: spec.weight,
	reps: spec.reps,
	rpe: null,
	completed: spec.completed ?? true
});

function workout(id: string, startedAt: number, exerciseId: string, sets: SetSpec[]): Workout {
	return {
		id,
		templateId: null,
		startedAt,
		entries: [
			{
				id: `${id}-entry`,
				exercises: [
					{
						id: `${id}-node`,
						exerciseId,
						sets: sets.map((spec, i) => set(spec, `${id}-set-${i}`))
					}
				]
			}
		]
	};
}

const wire = (
	id: string,
	updatedAt: number,
	payload: unknown,
	kind: WireRecord['kind'] = 'workout',
	deletedAt: number | null = null
): WireRecord => ({ id, kind, updatedAt, deletedAt, payload });

const finished = (w: Workout, finishedAt: number): unknown => ({
	id: w.id,
	templateId: w.templateId,
	startedAt: w.startedAt,
	entries: w.entries,
	finishedAt
});

const template = (id: string, createdAt: number, name = 'Push day'): Template => ({
	id,
	name,
	createdAt,
	entries: []
});

describe('workouts', () => {
	it('round-trips a finished workout', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8 }]), 200);

		const listed = await store.listWorkouts();

		expect(listed).toHaveLength(1);
		expect(listed[0].id).toBe('w1');
		expect(listed[0].finishedAt).toBe(200);
	});

	it('an optional exercise and a swap stand-in survive finishing', async () => {
		const ran = workout('w1', 100, 'dip', [{ weight: 0, reps: 8 }]);

		Object.assign(ran.entries[0].exercises[0], { optional: true, plannedAs: 'bench-dip' });

		await store.finishWorkout(ran, 200);

		const stored = await store.getWorkout('w1');

		expect(stored).toMatchObject({
			entries: [{ exercises: [{ optional: true, plannedAs: 'bench-dip' }] }]
		});
	});

	it('lists oldest first regardless of finish order', async () => {
		await store.finishWorkout(workout('late', 300, 'bench-press', []), 400);
		await store.finishWorkout(workout('early', 100, 'bench-press', []), 500);

		const listed = await store.listWorkouts();

		expect(listed.map((w) => w.id)).toEqual(['early', 'late']);
	});

	it('hides tombstoned workouts', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', []), 200);
		await store.applyRemote([wire('w1', 300, null, 'workout', 300)]);

		expect(await store.listWorkouts()).toEqual([]);
	});

	it('gets one workout by id, and null for unknown, deleted or wrong-kind ids', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', []), 200);
		await store.saveTemplate(template('t1', 100), 150);

		expect(await store.getWorkout('w1')).toMatchObject({ finishedAt: 200 });
		expect(await store.getWorkout('missing')).toBeNull();
		expect(await store.getWorkout('t1')).toBeNull();

		await store.deleteWorkout('w1', 300);

		expect(await store.getWorkout('w1')).toBeNull();
	});

	it('updates in place: new tree, same ending, dirty again', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8 }]), 200);
		await store.acknowledge([{ id: 'w1', updatedAt: 200 }]);

		const stored = (await store.getWorkout('w1'))!;

		stored.entries[0].exercises[0].sets[0].weight = 100;

		await store.updateWorkout(stored, 400);

		const listed = await store.listWorkouts();

		expect(listed[0].entries[0].exercises[0].sets[0].weight).toBe(100);
		expect(listed[0].finishedAt).toBe(200);
		expect(listed[0].startedAt).toBe(100);

		const dirty = await store.dirtyRecords();

		expect(dirty).toHaveLength(1);
		expect(dirty[0]).toMatchObject({ id: 'w1', updatedAt: 400, deletedAt: null });
	});

	it('a swapped exercise keeps the planned one it stood in for, through finish and update', async () => {
		const swapped = workout('w1', 100, 'dumbbell-bench-press', [{ weight: 30, reps: 10 }]);

		swapped.entries[0].exercises[0].plannedAs = 'bench-press';

		await store.finishWorkout(swapped, 200);

		const stored = (await store.getWorkout('w1'))!;

		expect(stored.entries[0].exercises[0].plannedAs).toBe('bench-press');

		stored.entries[0].exercises[0].sets[0].reps = 12;

		await store.updateWorkout(stored, 300);

		expect((await store.getWorkout('w1'))!.entries[0].exercises[0].plannedAs).toBe('bench-press');
	});

	it('an update never resurrects a tombstoned workout', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8 }]), 200);

		const stored = (await store.getWorkout('w1'))!;

		await store.applyRemote([wire('w1', 300, null, 'workout', 300)]);
		await store.updateWorkout(stored, 400);

		expect(await store.getWorkout('w1')).toBeNull();
		expect(await store.listWorkouts()).toEqual([]);
	});

	it('updating an unknown or wrong-kind id writes nothing', async () => {
		await store.saveTemplate(template('t1', 100), 150);
		await store.acknowledge([{ id: 't1', updatedAt: 150 }]);

		const absent = Object.assign(workout('missing', 100, 'bench-press', []), { finishedAt: 200 });
		const wrongKind = Object.assign(workout('t1', 100, 'bench-press', []), { finishedAt: 200 });

		await store.updateWorkout(absent, 400);
		await store.updateWorkout(wrongKind, 400);

		expect(await store.getWorkout('missing')).toBeNull();
		expect(await store.getTemplate('t1')).not.toBeNull();
		expect(await store.dirtyRecords()).toEqual([]);
	});

	it('deletes by tombstone: dirty, stamped, and gone from every read', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8 }]), 200);
		await store.acknowledge([{ id: 'w1', updatedAt: 200 }]);

		await store.deleteWorkout('w1', 300);

		expect(await store.listWorkouts()).toEqual([]);
		expect(await store.history()).toEqual({});

		const dirty = await store.dirtyRecords();

		expect(dirty).toHaveLength(1);
		expect(dirty[0]).toMatchObject({ id: 'w1', deletedAt: 300, updatedAt: 300 });
	});

	it('keeps a session note and a set type through a finish and an update', async () => {
		const done = workout('w1', 100, 'bench-press', [
			{ weight: 40, reps: 8, type: 'warmup' },
			{ weight: 80, reps: 8, type: 'failure' }
		]);
		done.entries[0].exercises[0].note = 'Seat 5';

		await store.finishWorkout(done, 200);

		const stored = (await store.getWorkout('w1'))!;

		stored.entries[0].exercises[0].sets[1].weight = 82.5;

		await store.updateWorkout(stored, 300);

		const updated = (await store.getWorkout('w1'))!;
		const [exercise] = updated.entries[0].exercises;
		const { notes } = await store.pickerData();

		expect(exercise.note).toBe('Seat 5');
		expect(exercise.sets.map((s) => s.type)).toEqual(['warmup', 'failure']);
		expect(notes).toEqual({ 'bench-press': 'Seat 5' });
	});

	it('deleting an unknown or wrong-kind id writes nothing', async () => {
		await store.saveTemplate(template('t1', 100), 150);
		await store.acknowledge([{ id: 't1', updatedAt: 150 }]);

		await store.deleteWorkout('missing', 300);
		await store.deleteWorkout('t1', 300);

		expect(await store.getTemplate('t1')).not.toBeNull();
		expect(await store.dirtyRecords()).toEqual([]);
	});
});

const ran = (id: string, startedAt: number, templateId: string | null): Workout =>
	Object.assign(workout(id, startedAt, 'bench-press', []), { templateId });

describe('plan offers', () => {
	it('an answer is remembered per plan, and the planless one apart from them all', async () => {
		await store.answerOffer('t1', 'w1', 100);
		await store.answerOffer(null, 'w9', 100);

		expect(await store.answeredOffer('t1')).toBe('w1');
		expect(await store.answeredOffer('t2')).toBeNull();
		expect(await store.answeredOffer(null)).toBe('w9');
	});

	it('a later answer replaces the earlier one', async () => {
		await store.answerOffer('t1', 'w1', 100);
		await store.answerOffer('t1', 'w2', 200);

		expect(await store.answeredOffer('t1')).toBe('w2');
	});

	it('an answer is a preference record, never a key on the plan', async () => {
		await store.saveTemplate(template('t1', 100), 50);
		await store.answerOffer('t1', 'w1', 100);

		const dirty = await store.dirtyRecords();

		expect(dirty.find((record) => record.id === 'plan-offer:t1')).toMatchObject({
			kind: 'preference',
			payload: { workoutId: 'w1' }
		});
		expect(JSON.stringify(await store.getTemplate('t1'))).not.toContain('w1');
	});

	it('the latest session is found per plan, and overall', async () => {
		await store.finishWorkout(ran('a1', 100, 'a'), 150);
		await store.finishWorkout(ran('a2', 300, 'a'), 350);
		await store.finishWorkout(ran('free', 400, null), 450);
		await store.finishWorkout(ran('b1', 200, 'b'), 250);

		const [a, b, c, any] = await Promise.all([
			store.latestWorkout('a'),
			store.latestWorkout('b'),
			store.latestWorkout('c'),
			store.latestWorkout()
		]);

		expect(a).toMatchObject({ id: 'a2' });
		expect(b).toMatchObject({ id: 'b1' });
		expect(c).toBeNull();
		expect(any).toMatchObject({ id: 'free' });
	});
});

describe('templates', () => {
	it('round-trips a template and re-saves in place', async () => {
		await store.saveTemplate(template('t1', 100), 150);
		await store.saveTemplate(template('t1', 100, 'Push day A'), 250);

		const listed = await store.listTemplates();

		expect(listed).toHaveLength(1);
		expect(listed[0].name).toBe('Push day A');
		expect(await store.getTemplate('t1')).not.toBeNull();
	});

	it('lists in creation order regardless of save order', async () => {
		await store.saveTemplate(template('late', 300), 400);
		await store.saveTemplate(template('early', 100), 500);

		const listed = await store.listTemplates();

		expect(listed.map((t) => t.id)).toEqual(['early', 'late']);
	});

	it('an explicit order outranks the birthday it stands in for', async () => {
		const placed = template('new', 300);

		placed.order = 50;

		await store.saveTemplate(template('old', 100), 400);
		await store.saveTemplate(placed, 600);

		const listed = await store.listTemplates();

		expect(listed.map((t) => t.id)).toEqual(['new', 'old']);
	});

	// `saveTemplate` builds its payload field by field; a field added to `Template`
	// but not there is silently dropped on the way to disk.
	it('persists the mark, the order and the archive stamp', async () => {
		const marked = template('t1', 100);

		marked.mark = { icon: 'push', colour: 'blue' };
		marked.order = 42;
		marked.archivedAt = 900;

		await store.saveTemplate(marked, 150);

		const stored = await store.getTemplate('t1');

		expect(stored).toMatchObject({
			mark: { icon: 'push', colour: 'blue' },
			order: 42,
			archivedAt: 900
		});
	});

	it('an archived template is still listed', async () => {
		const put = template('t1', 100);

		put.archivedAt = 900;

		await store.saveTemplate(put, 150);

		const listed = await store.listTemplates();

		expect(listed.map((t) => t.id)).toEqual(['t1']);
	});

	it('unarchiving clears the stamp rather than dropping the field', async () => {
		const put = template('t1', 100);
		const back = template('t1', 100);

		put.archivedAt = 900;
		back.archivedAt = null;

		await store.saveTemplate(put, 150);
		await store.saveTemplate(back, 250);

		const stored = await store.getTemplate('t1');

		expect(stored).toMatchObject({ archivedAt: null });
	});

	it('deletes as a tombstone that wins last-write-wins', async () => {
		await store.saveTemplate(template('t1', 100), 150);
		await store.deleteTemplate('t1', 300);

		expect(await store.listTemplates()).toEqual([]);
		expect(await store.getTemplate('t1')).toBeNull();

		const dirty = await store.dirtyRecords();
		const record = dirty.find((r) => r.id === 't1');

		expect(record).toMatchObject({ deletedAt: 300, updatedAt: 300 });
	});

	it('an edit never resurrects a deleted template, here or from another device', async () => {
		await store.saveTemplate(template('t1', 100), 150);
		await store.deleteTemplate('t1', 300);
		await store.applyRemote([wire('t2', 400, template('t2', 100), 'template', 400)]);
		await store.acknowledge([
			{ id: 't1', updatedAt: 300 },
			{ id: 't2', updatedAt: 400 }
		]);

		await store.saveTemplate(template('t1', 100, 'Revived'), 500);
		await store.saveTemplate(template('t2', 100, 'Revived'), 500);

		expect(await store.listTemplates()).toEqual([]);
		expect(await store.getTemplate('t1')).toBeNull();
		expect(await store.dirtyRecords()).toEqual([]);
	});

	it('still saves a template under an id nothing has used', async () => {
		await store.saveTemplate(template('fresh', 100), 150);

		expect(await store.getTemplate('fresh')).toMatchObject({ id: 'fresh' });
		expect(await store.templateDeleted('fresh')).toBe(false);
	});

	it('tells a deleted template from one that never existed', async () => {
		await store.saveTemplate(template('t1', 100), 150);
		await store.deleteTemplate('t1', 300);

		expect(await store.templateDeleted('t1')).toBe(true);
		expect(await store.templateDeleted('never')).toBe(false);
	});

	it('an optional exercise stays optional through a save', async () => {
		const planned = template('t1', 100);

		planned.entries = [
			{
				id: 'e1',
				exercises: [
					{ id: 'x1', exerciseId: 'dip', sets: [{ id: 's1', plannedReps: 8 }], optional: true }
				]
			}
		];

		await store.saveTemplate(planned, 150);

		const stored = await store.getTemplate('t1');

		expect(stored).toMatchObject({ entries: [{ exercises: [{ optional: true }] }] });
	});

	it('says when a plan was last written, and nothing for one deleted or never saved', async () => {
		await store.saveTemplate(template('t1', 100), 150);
		expect(await store.templateWrittenAt('t1')).toBe(150);

		await store.saveTemplate(template('t1', 100, 'Push day A'), 250);
		expect(await store.templateWrittenAt('t1')).toBe(250);

		await store.deleteTemplate('t1', 300);
		expect(await store.templateWrittenAt('t1')).toBeNull();
		expect(await store.templateWrittenAt('nope')).toBeNull();
	});

	it('keeps kinds isolated in the shared records box', async () => {
		await store.saveTemplate(template('t1', 100), 150);
		await store.finishWorkout(workout('w1', 100, 'bench-press', []), 200);

		await store.deleteTemplate('w1', 300);
		await store.deleteTemplate('t1', 300);

		expect(await store.listWorkouts()).toHaveLength(1);
		expect(await store.listTemplates()).toEqual([]);
	});
});

describe('body weight', () => {
	it('round-trips an entry and overwrites the same day in place', async () => {
		await store.saveBodyweight({ date: '2026-08-02', kg: 80.4 }, 100);
		await store.saveBodyweight({ date: '2026-08-02', kg: 80.1 }, 200);

		expect(await store.listBodyweight()).toEqual([{ date: '2026-08-02', kg: 80.1 }]);
	});

	it('lists oldest day first regardless of save order', async () => {
		await store.saveBodyweight({ date: '2026-08-02', kg: 80 }, 100);
		await store.saveBodyweight({ date: '2026-07-28', kg: 80.6 }, 200);

		const listed = await store.listBodyweight();

		expect(listed.map((entry) => entry.date)).toEqual(['2026-07-28', '2026-08-02']);
	});

	it('deletes as a tombstone that wins last-write-wins', async () => {
		await store.saveBodyweight({ date: '2026-08-02', kg: 80 }, 100);
		await store.deleteBodyweight('2026-08-02', 300);

		expect(await store.listBodyweight()).toEqual([]);

		const dirty = await store.dirtyRecords();
		const record = dirty.find((r) => r.id === 'bodyweight-2026-08-02');

		expect(record).toMatchObject({ deletedAt: 300, updatedAt: 300 });
	});

	it('re-logging a deleted day resurrects it, deliberately', async () => {
		await store.saveBodyweight({ date: '2026-08-02', kg: 80 }, 100);
		await store.deleteBodyweight('2026-08-02', 200);
		await store.saveBodyweight({ date: '2026-08-02', kg: 80.2 }, 300);

		expect(await store.listBodyweight()).toEqual([{ date: '2026-08-02', kg: 80.2 }]);
	});
});

describe('dropping the retired main variants', () => {
	it('buries every one as a tombstone the next sync carries', async () => {
		await store.applyRemote([
			wire('main-variant:squat', 50, { family: 'squat', main: 'front-squat' }, 'preference'),
			wire('main-variant:deadlift', 60, { family: 'deadlift', main: 'sumo-deadlift' }, 'preference')
		]);

		await store.dropMainVariants(900);

		expect(await store.dirtyRecords()).toEqual([
			{
				id: 'main-variant:deadlift',
				kind: 'preference',
				updatedAt: 900,
				deletedAt: 900,
				payload: { family: 'deadlift', main: 'sumo-deadlift' }
			},
			{
				id: 'main-variant:squat',
				kind: 'preference',
				updatedAt: 900,
				deletedAt: 900,
				payload: { family: 'squat', main: 'front-squat' }
			}
		]);
	});

	it('leaves every other preference alone', async () => {
		await store.setExertionScale('rir', 100);
		await store.dropMainVariants(900);

		expect(await store.exertionScale()).toBe('rir');
		expect(await store.dirtyRecords()).toMatchObject([{ id: 'exertion-scale', deletedAt: null }]);
	});

	it('is idempotent: a second pass re-stamps nothing', async () => {
		await store.applyRemote([
			wire('main-variant:squat', 50, { family: 'squat', main: 'front-squat' }, 'preference')
		]);

		await store.dropMainVariants(900);
		await store.dropMainVariants(1000);

		expect(await store.dirtyRecords()).toMatchObject([{ updatedAt: 900, deletedAt: 900 }]);
	});

	it('buries again a choice an old device pushed back with a fresher clock', async () => {
		await store.applyRemote([
			wire('main-variant:squat', 50, { family: 'squat', main: 'front-squat' }, 'preference')
		]);
		await store.dropMainVariants(900);

		await store.applyRemote([
			wire('main-variant:squat', 1500, { family: 'squat', main: 'front-squat' }, 'preference')
		]);
		await store.dropMainVariants(2000);

		expect(await store.dirtyRecords()).toMatchObject([{ updatedAt: 2000, deletedAt: 2000 }]);
	});
});

describe('exertion scale', () => {
	it('is RPE for an account that has never said, without writing a record', async () => {
		expect(await store.exertionScale()).toBe('rpe');
		expect(await store.dirtyRecords()).toEqual([]);
	});

	it('round-trips a choice as a record born dirty and syncable', async () => {
		await store.setExertionScale('rir', 100);

		expect(await store.exertionScale()).toBe('rir');

		expect(await store.dirtyRecords()).toEqual([
			wire('exertion-scale', 100, { scale: 'rir' }, 'preference')
		]);
	});

	it('re-choosing overwrites in place: there is only ever one', async () => {
		await store.setExertionScale('rir', 100);
		await store.setExertionScale('rpe', 200);

		expect(await store.exertionScale()).toBe('rpe');
		expect(await store.dirtyRecords()).toHaveLength(1);
	});

	it('falls back rather than widening to a scale it cannot render', async () => {
		await store.applyRemote([wire('exertion-scale', 50, { scale: 'borg' }, 'preference')]);

		expect(await store.exertionScale()).toBe('rpe');
	});

	it('reads a tombstoned choice as never chosen', async () => {
		await store.applyRemote([wire('exertion-scale', 50, { scale: 'rir' }, 'preference', 60)]);

		expect(await store.exertionScale()).toBe('rpe');
	});
});

describe('exercise notes', () => {
	it('is empty for an exercise nobody has written about, without writing a record', async () => {
		expect(await store.exerciseNote('bench-press')).toBe('');
		expect(await store.dirtyRecords()).toEqual([]);
	});

	it('round-trips a note as a record born dirty and syncable', async () => {
		await store.setExerciseNote('bench-press', 'Seat 4', 100);

		expect(await store.exerciseNote('bench-press')).toBe('Seat 4');

		expect(await store.dirtyRecords()).toEqual([
			wire('note:bench-press', 100, { text: 'Seat 4' }, 'preference')
		]);
	});

	it('rewriting overwrites in place: there is only ever one per exercise', async () => {
		await store.setExerciseNote('bench-press', 'Seat 4', 100);
		await store.setExerciseNote('bench-press', 'Seat 5', 200);

		expect(await store.exerciseNote('bench-press')).toBe('Seat 5');
		expect(await store.dirtyRecords()).toHaveLength(1);
	});

	it('keeps one exercise clear of another', async () => {
		await store.setExerciseNote('bench-press', 'Seat 4', 100);
		await store.setExerciseNote('cable-fly', 'Pin 3', 200);

		expect(await store.exerciseNote('bench-press')).toBe('Seat 4');
		expect(await store.exerciseNote('cable-fly')).toBe('Pin 3');
	});

	it('does not read as a rest override, nor a rest override as a note', async () => {
		await store.setExerciseNote('bench-press', 'Seat 4', 100);
		await store.setRestOverride('bench-press', 150, 200);

		const settings = await store.restSettings();

		expect(settings.overrides).toEqual({ 'bench-press': 150 });
		expect(await store.exerciseNote('bench-press')).toBe('Seat 4');
	});

	it('clearing tombstones rather than storing an empty note', async () => {
		await store.setExerciseNote('bench-press', 'Seat 4', 100);
		await store.clearExerciseNote('bench-press', 300);

		expect(await store.exerciseNote('bench-press')).toBe('');

		const dirty = await store.dirtyRecords();
		expect(dirty).toHaveLength(1);
		expect(dirty[0]).toMatchObject({ id: 'note:bench-press', deletedAt: 300, updatedAt: 300 });
	});

	it('reads a tombstoned note as no note', async () => {
		await store.applyRemote([wire('note:bench-press', 50, { text: 'Seat 4' }, 'preference', 60)]);

		expect(await store.exerciseNote('bench-press')).toBe('');
	});

	it('falls back rather than rendering a payload it cannot read as text', async () => {
		await store.applyRemote([wire('note:bench-press', 50, { text: 4 }, 'preference')]);

		expect(await store.exerciseNote('bench-press')).toBe('');
	});
});

describe("a plan's default rest", () => {
	it('round-trips, settled, and lists by plan', async () => {
		await store.setPlanRest('t1', 5, 100);
		await store.setPlanRest('t2', null, 100);

		expect(await store.planRest('t1')).toBe(MIN_REST_SECONDS);
		expect(await store.planRest('t2')).toBeNull();
		expect(await store.planRest('t3')).toBeUndefined();
		expect(await store.planRests()).toEqual({ t1: MIN_REST_SECONDS, t2: null });
	});

	it('survives a save of the plan it belongs to', async () => {
		await store.saveTemplate(template('t1', 100), 150);
		await store.setPlanRest('t1', 90, 200);
		await store.saveTemplate(template('t1', 100, 'Push day A'), 250);

		expect(await store.planRest('t1')).toBe(90);
	});

	it('is neither a rest override nor read as one', async () => {
		await store.setPlanRest('bench-press', 90, 100);

		const settings = await store.restSettings();

		expect(settings.overrides).toEqual({});
	});

	it('clearing tombstones it back to no default', async () => {
		await store.setPlanRest('t1', 90, 100);
		await store.clearPlanRest('t1', 200);

		expect(await store.planRest('t1')).toBeUndefined();
		expect(await store.planRests()).toEqual({});
	});
});

describe('history derivation', () => {
	it('counts completed working sets only', async () => {
		await store.finishWorkout(
			workout('w1', 100, 'bench-press', [
				{ weight: 40, reps: 10, type: 'warmup' },
				{ weight: 80, reps: 8 },
				{ weight: 80, reps: 6, completed: false },
				{ weight: 77.5, reps: 8 }
			]),
			200
		);

		const history = await store.history();

		expect(history['bench-press']).toEqual([
			{ weight: 80, reps: 8, rpe: null, grip: 'standard' },
			{ weight: 77.5, reps: 8, rpe: null, grip: 'standard' }
		]);
	});

	it('keeps the earlier session when a later workout completed nothing', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8 }]), 150);
		await store.finishWorkout(
			workout('w2', 200, 'bench-press', [{ weight: 85, reps: 5, completed: false }]),
			250
		);

		const history = await store.history();

		expect(history['bench-press']).toEqual([{ weight: 80, reps: 8, rpe: null, grip: 'standard' }]);
	});

	it('reads a record written before ratings existed as unrated', async () => {
		const legacy = workout('legacy', 100, 'bench-press', [{ weight: 80, reps: 8 }]);
		const legacySet: Partial<WorkoutSet> = legacy.entries[0].exercises[0].sets[0];

		delete legacySet.rpe;

		await store.applyRemote([wire('legacy', 100, finished(legacy, 150))]);

		const history = await store.history();

		expect(history['bench-press']).toEqual([{ weight: 80, reps: 8, rpe: null, grip: 'standard' }]);
	});
});

describe('last performed', () => {
	it('dates the last session by its start, not its finish', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8 }]), 150);

		expect(await store.lastPerformed()).toEqual({
			'bench-press': {
				date: 100,
				workoutId: 'w1',
				position: 1,
				sets: [{ weight: 80, reps: 8, rpe: null, grip: 'standard' }]
			}
		});
	});

	it('recalls the last workout that performed the exercise, whatever order they arrived in', async () => {
		await store.finishWorkout(workout('w2', 200, 'bench-press', [{ weight: 85, reps: 5 }]), 250);
		await store.finishWorkout(workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8 }]), 150);

		const last = await store.lastPerformed();

		expect(last['bench-press']).toEqual({
			date: 200,
			workoutId: 'w2',
			position: 1,
			sets: [{ weight: 85, reps: 5, rpe: null, grip: 'standard' }]
		});
	});

	it('is absent for an exercise with nothing completed, the shape a row reads as never trained', async () => {
		await store.finishWorkout(
			workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8, completed: false }]),
			200
		);

		expect(await store.lastPerformed()).toEqual({});
	});
});

describe('past sessions', () => {
	it('returns one exercise, oldest first, dated by session start', async () => {
		await store.finishWorkout(workout('w2', 200, 'bench-press', [{ weight: 82.5, reps: 6 }]), 250);
		await store.finishWorkout(workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8 }]), 150);
		await store.finishWorkout(workout('w3', 300, 'cable-fly', [{ weight: 20, reps: 12 }]), 350);

		const past = await store.pastSessions('bench-press');

		expect(past).toEqual([
			{
				date: 100,
				workoutId: 'w1',
				position: 1,
				sets: [{ weight: 80, reps: 8, rpe: null, grip: 'standard' }]
			},
			{
				date: 200,
				workoutId: 'w2',
				position: 1,
				sets: [{ weight: 82.5, reps: 6, rpe: null, grip: 'standard' }]
			}
		]);
	});

	it('counts the ordinal across every exercise the workout holds, performed or not', async () => {
		const w = workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8 }]);
		w.entries.push(
			{
				id: 'w1-entry-2',
				exercises: [
					{
						id: 'w1-node-2',
						exerciseId: 'cable-fly',
						sets: [set({ weight: 20, reps: 12, completed: false }, 'w1-fly-1')]
					}
				]
			},
			{
				id: 'w1-entry-3',
				exercises: [
					{
						id: 'w1-node-3',
						exerciseId: 'pec-deck',
						sets: [set({ weight: 50, reps: 10 }, 'w1-pec-1')]
					}
				]
			}
		);
		await store.finishWorkout(w, 150);

		expect(await store.pastSessions('pec-deck')).toEqual([
			{ date: 100, workoutId: 'w1', position: 3, sets: [{ weight: 50, reps: 10, rpe: null }] }
		]);

		const projected = await store.lastPerformed();

		expect(projected['pec-deck']!.position).toBe(3);
	});
});

function sessionWith(id: string, startedAt: number, exerciseIds: string[], done = true): Workout {
	return {
		id,
		templateId: null,
		startedAt,
		entries: exerciseIds.map((exerciseId, i) => ({
			id: `${id}-entry-${i}`,
			exercises: [
				{
					id: `${id}-node-${i}`,
					exerciseId,
					sets: [set({ weight: 80, reps: 8, completed: done }, `${id}-set-${i}`)]
				}
			]
		}))
	};
}

describe('frequent exercises', () => {
	it('ranks by how many sessions hold the exercise, most first', async () => {
		await store.finishWorkout(sessionWith('w1', 100, ['bench-press', 'cable-fly']), 150);
		await store.finishWorkout(sessionWith('w2', 200, ['bench-press', 'pec-deck']), 250);
		await store.finishWorkout(sessionWith('w3', 300, ['bench-press']), 350);

		expect(frequentFrom(await store.listWorkouts(), catalogById)).toEqual([
			'bench-press',
			'pec-deck',
			'cable-fly'
		]);
	});

	it('breaks a tie towards the more recent', async () => {
		await store.finishWorkout(sessionWith('w1', 100, ['cable-fly']), 150);
		await store.finishWorkout(sessionWith('w2', 200, ['pec-deck']), 250);

		expect(frequentFrom(await store.listWorkouts(), catalogById)).toEqual([
			'pec-deck',
			'cable-fly'
		]);
	});

	it('counts an exercise performed twice in one session once', async () => {
		await store.finishWorkout(sessionWith('w1', 100, ['bench-press', 'bench-press']), 150);
		await store.finishWorkout(sessionWith('w2', 200, ['cable-fly']), 250);

		expect(frequentFrom(await store.listWorkouts(), catalogById)).toEqual([
			'cable-fly',
			'bench-press'
		]);
	});

	it('ignores an exercise nothing was completed on', async () => {
		await store.finishWorkout(sessionWith('w1', 100, ['bench-press'], false), 150);
		await store.finishWorkout(sessionWith('w2', 200, ['cable-fly']), 250);

		expect(frequentFrom(await store.listWorkouts(), catalogById)).toEqual(['cable-fly']);
	});

	it('looks ten sessions back and no further', async () => {
		await store.finishWorkout(sessionWith('w0', 100, ['cable-fly']), 150);

		for (let i = 1; i <= 10; i += 1) {
			await store.finishWorkout(
				sessionWith(`w${i}`, 100 + i * 100, ['bench-press']),
				150 + i * 100
			);
		}

		expect(frequentFrom(await store.listWorkouts(), catalogById)).toEqual(['bench-press']);
	});

	it('shelves nothing on a fresh install', async () => {
		expect(frequentFrom(await store.listWorkouts(), catalogById)).toEqual([]);
	});

	it('caps the shelf', async () => {
		await store.finishWorkout(sessionWith('w1', 100, ['a', 'b', 'c']), 150);

		expect(frequentFrom(await store.listWorkouts(), catalogById, 2)).toEqual(['a', 'b']);
	});
});

describe('the active session snapshot', () => {
	it('round-trips and clears', async () => {
		const snapshot = {
			workout: workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8, completed: false }]),
			activeSetId: 'w1-set-0',
			rest: null,
			muted: false,
			dismissed: null
		};

		expect(await store.loadSnapshot()).toBeNull();

		await store.saveSnapshot(snapshot);
		expect(await store.loadSnapshot()).toEqual(snapshot);

		await store.clearSnapshot();
		expect(await store.loadSnapshot()).toBeNull();
	});

	it('keeps a skipped rest, named, beside the workout', async () => {
		const workoutInFlight = workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8 }]);
		const skipped = { endsAt: 9000, seconds: 120, exerciseId: 'bench-press', name: 'Bench Press' };

		await store.saveSnapshot({
			workout: workoutInFlight,
			activeSetId: null,
			rest: null,
			muted: false,
			dismissed: null
		});
		await store.saveRest({ rest: null, muted: true, dismissed: skipped });

		expect(await store.loadSnapshot()).toMatchObject({
			dismissed: skipped,
			muted: true,
			workout: { id: 'w1' }
		});
	});

	it('reads a snapshot written before the rest state existed', async () => {
		const workoutInFlight = workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8 }]);

		counter += 1;

		const db = await openDatabase(`kilorep-test-${counter}`);

		await db.put('meta', { workout: workoutInFlight, activeSetId: null }, 'active-session');

		expect(await new Store(db).loadSnapshot()).toMatchObject({
			rest: null,
			muted: false,
			dismissed: null
		});
	});
});

describe('sync bookkeeping', () => {
	it('exposes dirty records in wire shape, without the flag', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', []), 200);

		const dirty = await store.dirtyRecords();

		expect(dirty).toHaveLength(1);
		expect(dirty[0].id).toBe('w1');
		expect(dirty[0].updatedAt).toBe(200);
		expect('dirty' in dirty[0]).toBe(false);
	});

	it('acknowledge settles only the exact version that was pushed', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', []), 200);
		await store.finishWorkout(workout('w1', 100, 'bench-press', []), 300);

		await store.acknowledge([{ id: 'w1', updatedAt: 200 }]);
		expect(await store.dirtyRecords()).toHaveLength(1);

		await store.acknowledge([{ id: 'w1', updatedAt: 300 }]);
		expect(await store.dirtyRecords()).toEqual([]);
	});

	it('applyRemote lets a newer remote overwrite and an older one bounce', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8 }]), 200);
		await store.acknowledge([{ id: 'w1', updatedAt: 200 }]);

		const older = workout('w1', 100, 'bench-press', [{ weight: 70, reps: 8 }]);
		await store.applyRemote([wire('w1', 150, finished(older, 150))]);

		let listed = await store.listWorkouts();
		expect(listed[0].finishedAt).toBe(200);

		const newer = workout('w1', 100, 'bench-press', [{ weight: 85, reps: 8 }]);
		await store.applyRemote([wire('w1', 400, finished(newer, 400))]);

		listed = await store.listWorkouts();
		expect(listed[0].finishedAt).toBe(400);
		expect(await store.dirtyRecords()).toEqual([]);
	});

	it('applyRemote settles a tie clean — the superseded-push echo', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', []), 200);

		const echo = finished(workout('w1', 100, 'bench-press', []), 200);
		await store.applyRemote([wire('w1', 200, echo)]);

		expect(await store.dirtyRecords()).toEqual([]);
	});

	it('keeps a strictly newer local record over a remote echo', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', []), 300);

		const echo = finished(workout('w1', 100, 'bench-press', []), 250);
		await store.applyRemote([wire('w1', 250, echo)]);

		const listed = await store.listWorkouts();
		expect(listed[0].finishedAt).toBe(300);
		expect(await store.dirtyRecords()).toHaveLength(1);
	});

	it('watermark defaults to zero and round-trips', async () => {
		expect(await store.watermark()).toBe(0);

		await store.setWatermark(42);
		expect(await store.watermark()).toBe(42);
	});

	it('counts what is waiting, and stops counting once it is acknowledged', async () => {
		expect(await store.pendingCount()).toBe(0);

		await store.finishWorkout(workout('w1', 100, 'bench-press', []), 200);
		await store.finishWorkout(workout('w2', 300, 'squat', []), 400);

		expect(await store.pendingCount()).toBe(2);

		await store.acknowledge([{ id: 'w1', updatedAt: 200 }]);

		expect(await store.pendingCount()).toBe(1);
	});

	it('counts a deletion as something still to send', async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', []), 200);
		await store.acknowledge([{ id: 'w1', updatedAt: 200 }]);

		expect(await store.pendingCount()).toBe(0);

		await store.deleteWorkout('w1', 500);

		expect(await store.pendingCount()).toBe(1);
	});

	it('the last-synced stamp starts empty and round-trips', async () => {
		expect(await store.syncedAt()).toBeNull();

		await store.setSyncedAt(SYNCED);
		expect(await store.syncedAt()).toBe(SYNCED);
	});

	it('claimOwner claims once and refuses a different account', async () => {
		expect(await store.claimOwner('user-a')).toBe(true);
		expect(await store.claimOwner('user-a')).toBe(true);
		expect(await store.claimOwner('user-b')).toBe(false);
	});

	it('owner reports the stamp without making one', async () => {
		expect(await store.owner()).toBeNull();
		expect(await store.owner()).toBeNull();

		await store.claimOwner('user-a');
		expect(await store.owner()).toBe('user-a');
	});
});

describe('changing hands', () => {
	beforeEach(async () => {
		await store.finishWorkout(workout('w1', 100, 'bench-press', [{ weight: 80, reps: 8 }]), 200);
		await store.acknowledge([{ id: 'w1', updatedAt: 200 }]);
		await store.setWatermark(42);
		await store.setSyncedAt(SYNCED);
		await store.claimOwner('user-a');
	});

	it('adopt keeps the records, re-dirties them, and re-stamps the owner from zero', async () => {
		expect(await store.dirtyRecords()).toEqual([]);
		expect(await store.claimOwner('user-b')).toBe(false);

		await store.adopt('user-b');

		const dirty = await store.dirtyRecords();
		expect(dirty).toHaveLength(1);
		expect(dirty[0].id).toBe('w1');

		expect(await store.listWorkouts()).toHaveLength(1);
		expect(await store.owner()).toBe('user-b');
		expect(await store.watermark()).toBe(0);
		expect(await store.claimOwner('user-b')).toBe(true);
		expect(await store.claimOwner('user-a')).toBe(false);
	});

	// The stamp answers "when did this phone last reach the server", and the arriving
	// account's server has never seen it. Keeping it would date somebody else's sync.
	it('adopt, disown and wipe all drop the last-synced stamp', async () => {
		await store.adopt('user-b');
		expect(await store.syncedAt()).toBeNull();

		await store.setSyncedAt(SYNCED);
		await store.disown();
		expect(await store.syncedAt()).toBeNull();

		await store.setSyncedAt(SYNCED);
		await store.wipe('user-c');
		expect(await store.syncedAt()).toBeNull();
	});

	it('wipe empties the device, snapshot included', async () => {
		await store.saveSnapshot({
			workout: workout('live', 900, 'squat', [{ weight: 100, reps: 5 }]),
			activeSetId: null,
			rest: null,
			muted: false,
			dismissed: null
		});

		await store.wipe('user-b');

		expect(await store.listWorkouts()).toEqual([]);
		expect(await store.dirtyRecords()).toEqual([]);
		expect(await store.loadSnapshot()).toBeNull();
		expect(await store.watermark()).toBe(0);
		expect(await store.owner()).toBe('user-b');
	});

	it('disown keeps the records and leaves the store claimable by anyone', async () => {
		await store.disown();

		const dirty = await store.dirtyRecords();
		expect(dirty).toHaveLength(1);
		expect(dirty[0].id).toBe('w1');

		expect(await store.listWorkouts()).toHaveLength(1);
		expect(await store.owner()).toBeNull();
		expect(await store.watermark()).toBe(0);

		expect(await store.claimOwner('user-b')).toBe(true);
	});

	it('wipe with no owner leaves an empty store nobody has claimed', async () => {
		await store.wipe(null);

		expect(await store.listWorkouts()).toEqual([]);
		expect(await store.owner()).toBeNull();
		expect(await store.claimOwner('user-b')).toBe(true);
	});
});

const snapshotOf = (w: Workout): Snapshot => ({
	workout: w,
	activeSetId: null,
	rest: null,
	muted: false,
	dismissed: null
});

const benched = (id: string, at: number, weight: number): unknown =>
	finished(workout(id, at, 'bench-press', [{ weight, reps: 5 }]), at);

describe('backup contents', () => {
	it('exports the live records as stored, without the sync flag or the tombstones', async () => {
		const chinUps = workout('w1', 100, 'chin-up', [{ weight: 0, reps: 8 }]);

		await store.applyRemote([
			wire('w1', 10, finished(chinUps, 200)),
			wire('w2', 20, benched('w2', 300, 80), 'workout', 20)
		]);
		await store.saveBodyweight({ date: '2026-08-01', kg: 80 }, 30);

		const { records, session } = await store.exportContents();

		expect(records.map((record) => record.id).toSorted()).toEqual(['bodyweight-2026-08-01', 'w1']);
		expect(records.every((record) => !('dirty' in record))).toBe(true);
		expect(records.find((record) => record.id === 'w1')).toMatchObject({
			payload: { entries: [{ exercises: [{ exerciseId: 'chin-up' }] }] }
		});
		expect(session).toBeNull();
	});

	it('exports the session in flight', async () => {
		const snapshot = snapshotOf(workout('live', 500, 'bench-press', [{ weight: 60, reps: 5 }]));

		await store.saveSnapshot(snapshot);

		const { session } = await store.exportContents();

		expect(session).toEqual(snapshot);
	});

	it('takes an imported record that is newer, keeps a local one as new or newer', async () => {
		await store.applyRemote([
			wire('older', 10, benched('older', 100, 80)),
			wire('tie', 20, benched('tie', 200, 80)),
			wire('newer', 30, benched('newer', 300, 80))
		]);

		const outcome = await store.importContents(
			{
				records: [
					wire('older', 11, benched('older', 100, 90)),
					wire('tie', 20, benched('tie', 200, 90)),
					wire('newer', 29, benched('newer', 300, 90)),
					wire('fresh', 40, benched('fresh', 400, 90))
				],
				session: null
			},
			1000
		);

		expect(outcome).toEqual({ written: 2, kept: 2, session: 'none' });

		const workouts = await store.listWorkouts();
		const dirty = await store.dirtyRecords();

		expect(
			Object.fromEntries(workouts.map((w) => [w.id, w.entries[0].exercises[0].sets[0].weight]))
		).toEqual({ older: 90, tie: 80, newer: 80, fresh: 90 });
		expect(dirty.map((record) => record.id).toSorted()).toEqual(['fresh', 'older']);
	});

	it('leaves a record deleted after the backup was made deleted', async () => {
		await store.applyRemote([wire('gone', 10, benched('gone', 100, 80))]);
		await store.deleteWorkout('gone', 50);

		const outcome = await store.importContents(
			{ records: [wire('gone', 10, benched('gone', 100, 80))], session: null },
			1000
		);

		expect(outcome.written).toBe(0);
		expect(await store.getWorkout('gone')).toBeNull();
	});

	it('restores the session only where none runs and its workout is not a record', async () => {
		const backed = snapshotOf(workout('backed', 500, 'bench-press', [{ weight: 60, reps: 5 }]));
		const other = snapshotOf(workout('other', 600, 'bench-press', [{ weight: 70, reps: 5 }]));

		const into = async (session: Snapshot): Promise<string> => {
			const outcome = await store.importContents({ records: [], session }, 1000);

			return outcome.session;
		};

		expect(await into(backed)).toBe('restored');
		expect(await store.loadSnapshot()).toEqual(backed);

		expect(await into(other)).toBe('kept');
		expect(await store.loadSnapshot()).toMatchObject({ workout: { id: 'backed' } });

		await store.clearSnapshot();
		await store.finishWorkout(other.workout, 700);

		expect(await into(other)).toBe('kept');
		expect(await store.loadSnapshot()).toBeNull();
	});

	it('keeps the session out when one is open in memory without a snapshot', async () => {
		const backed = snapshotOf(workout('backed', 500, 'bench-press', [{ weight: 60, reps: 5 }]));

		const outcome = await store.importContents({ records: [], session: backed }, 1000, true);

		expect(outcome.session).toBe('kept');
		expect(await store.loadSnapshot()).toBeNull();
	});

	it('drops a retired main variant the backup carried', async () => {
		await store.importContents(
			{ records: [wire('main-variant:row', 10, { id: 'row' }, 'preference')], session: null },
			1000
		);

		const { records } = await store.exportContents();

		expect(records).toEqual([]);
	});
});

describe('custom exercises', () => {
	const landmine: CustomDraft = {
		name: 'Landmine Press',
		equipment: 'Barbell',
		loadMode: 'total',
		muscles: { primary: 'Shoulders', secondary: ['Triceps'] },
		variantOf: null
	};

	it('join the catalog as a preference record that syncs', async () => {
		await store.saveCustomExercise('custom_lm', landmine, 100);

		const { exercises, byId } = await store.catalog();

		expect(byId.custom_lm).toMatchObject({ name: 'Landmine Press', custom: true });
		expect(exercises.map((exercise) => exercise.id)).toContain('custom_lm');
		expect(await store.dirtyRecords()).toEqual([
			expect.objectContaining({ id: 'exercise:custom_lm', kind: 'preference', updatedAt: 100 })
		]);
	});

	it('an edit keeps the id, restates the fields and leaves the archive stamp alone', async () => {
		await store.saveCustomExercise('custom_lm', landmine, 100);
		await store.archiveCustomExercise('custom_lm', 150, 150);
		await store.saveCustomExercise(
			'custom_lm',
			Object.assign(structuredClone(landmine), { name: 'One-arm Landmine' }),
			200
		);

		const { byId } = await store.catalog();

		expect(byId.custom_lm).toMatchObject({ name: 'One-arm Landmine', archived: true });
	});

	it('archived, it leaves every list and still names its history; restored, it comes back', async () => {
		await store.saveCustomExercise('custom_lm', landmine, 100);
		await store.finishWorkout(workout('w1', 1000, 'custom_lm', [{ weight: 40, reps: 8 }]), 2000);
		await store.archiveCustomExercise('custom_lm', 3000, 3000);

		const archived = await store.catalog();

		expect(archived.exercises.map((exercise) => exercise.id)).not.toContain('custom_lm');
		expect(archived.byId.custom_lm.name).toBe('Landmine Press');
		expect(await store.pastSessions('custom_lm')).toHaveLength(1);

		await store.archiveCustomExercise('custom_lm', null, 4000);

		const restored = await store.catalog();

		expect(restored.exercises.map((exercise) => exercise.id)).toContain('custom_lm');
	});

	it('deleted, it is tombstoned with its grips, so the deletion syncs', async () => {
		const wide = { exerciseId: 'bench-press', label: 'Wide', createdAt: 1 };

		await store.saveCustomExercise('custom_lm', landmine, 100);
		await store.saveCustomGrip(
			'custom_g',
			{ exerciseId: 'custom_lm', label: 'One', createdAt: 1 },
			100
		);
		await store.saveCustomGrip('custom_w', wide, 100);
		await store.deleteCustomExercise('custom_lm', 500);

		const { byId } = await store.catalog();
		const dirty = await store.dirtyRecords();
		const gone = dirty.filter((record) => record.deletedAt === 500).map((record) => record.id);

		expect(byId.custom_lm).toBeUndefined();
		expect(gone.toSorted()).toEqual(['exercise:custom_lm', 'grip:custom_g']);
		expect(byId['bench-press'].grips!.values.map((grip) => grip.id)).toContain('custom_w');
	});

	it('an edit never revives a custom another device deleted', async () => {
		const deleted = Object.assign(structuredClone(landmine), { archivedAt: null });

		await store.applyRemote([wire('exercise:custom_lm', 500, deleted, 'preference', 500)]);

		await store.saveCustomExercise('custom_lm', landmine, 600);

		const { byId } = await store.catalog();

		expect(byId.custom_lm).toBeUndefined();
	});

	it('a custom grip stays on the sets that carry it, and reads as the default once deleted', async () => {
		await store.saveCustomGrip(
			'custom_w',
			{ exerciseId: 'bench-press', label: 'Wide', createdAt: 1 },
			100
		);

		const lift = workout('w1', 1000, 'bench-press', [{ weight: 80, reps: 5 }]);
		lift.entries[0].exercises[0].sets[0].grip = 'custom_w';
		await store.finishWorkout(lift, 2000);

		const [kept] = await store.pastSessions('bench-press');

		expect(kept.sets[0].grip).toBe('custom_w');

		await store.deleteCustomGrip('custom_w', 3000);

		const [settled] = await store.pastSessions('bench-press');

		expect(settled.sets[0].grip).toBe('standard');
	});

	it('a store that never heard of a custom still reads the session naming it', async () => {
		await store.finishWorkout(
			workout('w1', 1000, 'custom_elsewhere', [{ weight: 40, reps: 8 }]),
			2000
		);

		const history = await store.history();
		const { byId } = await store.catalog();

		expect(await store.listWorkouts()).toHaveLength(1);
		expect(history.custom_elsewhere).toEqual([{ weight: 40, reps: 8, rpe: null }]);
		expect(byId.custom_elsewhere).toBeUndefined();
	});

	it('travel in a backup, and land in a fresh store as customs again', async () => {
		await store.saveCustomExercise('custom_lm', landmine, 100);
		await store.saveCustomGrip(
			'custom_w',
			{ exerciseId: 'bench-press', label: 'Wide', createdAt: 1 },
			100
		);

		const contents = await store.exportContents();
		const fresh = await freshStore();

		await fresh.importContents(contents, 1000);

		const { byId } = await fresh.catalog();

		expect(byId.custom_lm.name).toBe('Landmine Press');
		expect(byId['bench-press'].grips!.values.at(-1)).toMatchObject({
			id: 'custom_w',
			label: 'Wide'
		});
	});
});
