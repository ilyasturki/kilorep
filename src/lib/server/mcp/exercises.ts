import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';

import { gripLabel } from '#lib/domain/grip.ts';
import { bodyweightShareOf, carriedOn } from '#lib/domain/load.ts';
import { REST_DEFAULT_ID, noteId, planRestId, restOverrideId } from '#lib/domain/preference.ts';
import { MAX_REST_SECONDS, MIN_REST_SECONDS, restSecondsFor } from '#lib/domain/rest.ts';
import { searchExercises } from '#lib/domain/search.ts';
import { estimated1Rm } from '#lib/domain/stats.ts';
import type { Workout } from '#lib/domain/workout.ts';

import type { Tools } from './context.ts';
import type { ToolReply } from './format.ts';
import { bestOf, failed, identify, iso, refused, reply, round, summarise } from './format.ts';
import { noSuchExercise } from './library.ts';

const SECONDS = z.number().int().min(MIN_REST_SECONDS).max(MAX_REST_SECONDS);

// The later occurrence wins where the exercise was trained twice that day, as the app reads it.
function sessionNote(workout: Workout | null, exerciseId: string): string | undefined {
	const said = (workout === null ? [] : workout.entries)
		.flatMap((entry) => entry.exercises)
		.filter((exercise) => exercise.exerciseId === exerciseId && exercise.note !== undefined);

	const last = said.at(-1);

	return last === undefined ? undefined : last.note;
}

function setPlanRest(
	{ library, write }: Pick<Tools, 'library' | 'write'>,
	planId: string,
	seconds: number | null | undefined
): ToolReply {
	if (library.template(planId) === null) {
		return reply({ error: `no plan ${planId}` });
	}

	const inherited = library.restSettings().seconds;

	if (seconds === undefined && !Object.hasOwn(library.planRests(), planId)) {
		return reply({ planId, inherits: true, restSeconds: inherited });
	}

	const outcome = write({
		id: planRestId(planId),
		kind: 'preference',
		payload: { seconds: seconds ?? null },
		expect: 'any',
		deleted: seconds === undefined
	});

	if (failed(outcome)) {
		return refused(outcome);
	}

	return reply({
		planId,
		inherits: seconds === undefined,
		restSeconds: seconds === undefined ? inherited : seconds
	});
}

export function registerExercises(server: McpServer, { library, write }: Tools): void {
	server.registerTool(
		'search_exercises',
		{
			title: 'Search exercises',
			description:
				'Find exercises by name or alias: the catalogue that ships with the app and the lifter’s own, marked `custom`, which they add in the app. Omit the query to list them all. Nothing here adds to either, and a movement absent from both is planned as the nearest one present. Use this to resolve a movement the lifter named in prose into the id every other tool takes. Rows carry identity only unless you ask for `detail`; one exercise’s history belongs to the `exercise` tool.',
			inputSchema: z.object({
				query: z.string().optional().describe('name or alias, fuzzy-matched; omit to list all'),
				limit: z.number().int().min(1).max(100).default(20),
				trainedOnly: z.boolean().default(false).describe('keep only exercises with logged history'),
				detail: z
					.boolean()
					.default(false)
					.describe(
						'add last trained, the last sets and the personal best to every row — several times the payload, and worth it only when comparing history across a handful of movements'
					)
			}),
			annotations: { readOnlyHint: true }
		},
		({ query, limit, trainedOnly, detail }) => {
			const matched = searchExercises(library.catalog().exercises, query ?? '');

			// Asked for per exercise rather than up front: the whole history is derived to answer
			// this, and the lean row — the default, and the reason this tool is called at all —
			// never looks at it. `pastSessions` shares the same memo, so `detail` still pays once.
			const pool = trainedOnly
				? matched.filter((exercise) => library.pastSessions(exercise.id).length > 0)
				: matched;

			const shown = pool
				.slice(0, limit)
				.map((exercise) => (detail ? summarise(exercise, library) : identify(exercise)));

			return reply({
				matched: pool.length,
				returned: shown.length,
				exercises: shown,
				note:
					pool.length === 0 && query !== undefined
						? `nothing matches "${query}". Exercises are added in the app, not here — plan the nearest movement there is, and say the lifter can add it in the app.`
						: undefined
			});
		}
	);

	server.registerTool(
		'exercise',
		{
			title: 'Exercise detail',
			description:
				'Everything the app knows about one exercise: its catalogue entry, the standing note, the rest duration in force, the raw personal best, the estimated-1RM trend and recent sessions set by set, each with the note said about the exercise that day. History and the best read across every grip; each set names the grip it was done with.',
			inputSchema: z.object({
				id: z
					.string()
					.describe('exercise id, e.g. "bench-press" or a custom one — from search_exercises'),
				sessions: z.number().int().min(0).max(50).default(8).describe('how many recent sessions')
			}),
			annotations: { readOnlyHint: true }
		},
		({ id, sessions: wanted }) => {
			const exercise = library.exercise(id);

			if (exercise === undefined) {
				return reply({ error: noSuchExercise(id) });
			}

			const past = library.pastSessions(id);
			const carried = carriedOn(library.carried(), id);
			// slice(-0) is slice(0), which is the whole history — the one value meaning none.
			const recent = wanted === 0 ? [] : past.slice(-wanted);

			return reply({
				id: exercise.id,
				name: exercise.name,
				aliases: exercise.aliases,
				equipment: exercise.equipment,
				loadMode: exercise.loadMode,
				bodyweightShare: bodyweightShareOf(exercise) === 0 ? undefined : exercise.bodyweightShare,
				muscles: exercise.muscles,
				variantOf: exercise.variantOf,
				pattern: exercise.pattern,
				custom: exercise.custom,
				archived: exercise.archived,
				// The one axis this movement varies on, if any: history and bests read across it,
				// but a caller writing sets has to know which ids it may name.
				grips:
					exercise.grips === undefined
						? undefined
						: {
								label: exercise.grips.label,
								default: exercise.grips.default,
								values: exercise.grips.values
							},
				note: library.noteOf(id),
				restSeconds: restSecondsFor(id, library.restSettings()),
				trainedSessions: past.length,
				pr: bestOf(past, carried),
				sessions: recent.map((session) => ({
					date: iso(session.date),
					workoutId: session.workoutId,
					note: sessionNote(library.workout(session.workoutId), id),
					est1rm: round(
						Math.max(0, ...session.sets.map((set) => estimated1Rm(set, carried(session.date))))
					),
					sets: session.sets.map((set) => ({
						weight: set.weight,
						reps: set.reps,
						rpe: set.rpe,
						grip: gripLabel(exercise, set.grip)
					}))
				}))
			});
		}
	);

	server.registerTool(
		'set_exercise_note',
		{
			title: 'Write an exercise note',
			description:
				'The standing note on an exercise — the seat number, the grip, the pin that always sticks. It lives on the exercise’s own screen and is never shown while logging, so it is a reminder for next time rather than a cue mid-set. Empty text clears it.',
			inputSchema: z.object({
				id: z.string().describe('exercise id — from search_exercises'),
				text: z.string().max(2000).describe('the note; pass "" to clear it')
			}),
			annotations: { idempotentHint: true }
		},
		({ id, text }) => {
			if (library.exercise(id) === undefined) {
				return reply({ error: noSuchExercise(id) });
			}

			const trimmed = text.trim();
			const before = library.noteOf(id);

			if (trimmed === '' && before === null) {
				return reply({ note: null, replaced: null });
			}

			const outcome = write({
				id: noteId(id),
				kind: 'preference',
				payload: { text: trimmed },
				expect: 'any',
				deleted: trimmed === ''
			});

			if (failed(outcome)) {
				return refused(outcome);
			}

			return reply({ note: trimmed === '' ? null : trimmed, replaced: before });
		}
	);

	server.registerTool(
		'set_rest',
		{
			title: 'Set a rest duration',
			description:
				'The rest timer between working sets. Called with no arguments at all it writes nothing and answers with the standing default — read it that way before overriding it, since the default is the number a plan or an exercise is then departing from. With no exerciseId it sets that default; with one it is that exercise’s own override — a number of seconds, or null to never rest on it. With a planId it is that plan’s own default, for every exercise in it that has neither a planned duration nor an override of its own (null: never rest in this plan); plans reads it back as `defaultRestSeconds`. Careful: an exerciseId or a planId with no seconds is not a read, it drops what was stated and inherits again; the duration in force on one exercise is a field on `exercise`. A planned exercise can also carry its own duration, written through save_plan, which wins over all of them.',
			inputSchema: z.object({
				exerciseId: z
					.string()
					.optional()
					.describe(
						'omit to set the default that every exercise inherits, or omit everything to read it'
					),
				seconds: SECONDS.nullable()
					.optional()
					.describe(
						'seconds; null means never rest here; omit alongside exerciseId or planId to inherit'
					),
				planId: z
					.string()
					.optional()
					.describe('a plan id from plans, to set that plan’s own default instead'),
				enabled: z.boolean().optional().describe('the default only — false turns rest off entirely')
			}),
			annotations: { idempotentHint: true }
		},
		({ exerciseId, seconds, planId, enabled }) => {
			const settings = library.restSettings();

			if (planId !== undefined) {
				return exerciseId === undefined && enabled === undefined
					? setPlanRest({ library, write }, planId, seconds)
					: reply({
							error:
								'a plan’s default stands alone — a planned exercise’s own duration is written through save_plan, and enabled belongs to the standing default'
						});
			}

			if (exerciseId === undefined) {
				if (seconds === null) {
					return reply({
						error:
							'null seconds says "never rest here", which only an exercise can say — pass enabled: false to turn rest off entirely'
					});
				}

				// Naming neither is a question, not an edit: rewriting the record with its own
				// values would stamp it afresh and push a change that changed nothing.
				if (seconds === undefined && enabled === undefined) {
					return reply({ default: { enabled: settings.enabled, seconds: settings.seconds } });
				}

				const next = {
					enabled: enabled ?? settings.enabled,
					seconds: seconds ?? settings.seconds
				};

				const outcome = write({
					id: REST_DEFAULT_ID,
					kind: 'preference',
					payload: next,
					expect: 'any'
				});

				return failed(outcome) ? refused(outcome) : reply({ default: next });
			}

			if (library.exercise(exerciseId) === undefined) {
				return reply({ error: noSuchExercise(exerciseId) });
			}

			if (enabled !== undefined) {
				return reply({ error: 'enabled belongs to the default; drop the exerciseId to set it' });
			}

			const had = Object.hasOwn(settings.overrides, exerciseId);

			if (seconds === undefined && !had) {
				return reply({ exerciseId, restSeconds: restSecondsFor(exerciseId, settings) });
			}

			const outcome = write({
				id: restOverrideId(exerciseId),
				kind: 'preference',
				payload: { seconds: seconds ?? null },
				expect: 'any',
				deleted: seconds === undefined
			});

			if (failed(outcome)) {
				return refused(outcome);
			}

			// Cleared, the exercise inherits again; set, the override is what it now rests for.
			return reply({
				exerciseId,
				inherits: seconds === undefined,
				restSeconds: seconds === undefined ? settings.seconds : seconds
			});
		}
	);
}
