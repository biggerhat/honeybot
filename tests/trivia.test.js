const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { open } = require('../lib/db');
const { createTrivia, scoreFor, present } = require('../lib/trivia');
const { TRIVIA_POINTS_PER_DIFFICULTY, TRIVIA_SPEED_BONUS } = require('../lib/constants');

const questions = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'questions.json'), 'utf8'));

function setup() {
	const db = open(':memory:');
	const trivia = createTrivia(db);
	trivia.seed(questions);
	return { db, trivia };
}

test('the bundled question set is well formed', () => {
	assert.ok(questions.length >= 10);
	for (const q of questions) {
		assert.ok(q.choices.length >= 2 && q.choices.length <= 5, q.text);
		assert.ok(q.answer_index >= 0 && q.answer_index < q.choices.length, q.text);
		assert.equal(new Set(q.choices).size, q.choices.length, `duplicate choices: ${q.text}`);
	}
	assert.equal(new Set(questions.map((q) => q.text)).size, questions.length);
});

test('seeding is idempotent and rejects malformed questions', () => {
	const { trivia } = setup();
	assert.equal(trivia.seed(questions), 0);
	assert.throws(() => trivia.seed([{ text: 'x', choices: ['a', 'b'], answer_index: 5 }]), /Bad answer_index/);
	assert.throws(() => trivia.seed([{ text: 'y', choices: ['only'], answer_index: 0 }]), /Bad choices/);
});

test('within a category a server cycles through every question before any repeats', () => {
	const { trivia } = setup();
	for (const category of trivia.categories()) {
		const size = questions.filter((q) => (q.category ?? 'general') === category).length;
		const ids = Array.from({ length: size }, () => trivia.ask('g', category).question.id);
		assert.equal(new Set(ids).size, size, category);
	}
});

test('with no category chosen, questions spread across categories', () => {
	const { trivia } = setup();
	const seen = new Set(Array.from({ length: 40 }, () => trivia.ask('g').question.category));
	assert.ok(seen.size >= 3);
});

test('category filter and unknown category', () => {
	const { trivia } = setup();
	assert.equal(trivia.ask('g', 'factions').question.category, 'factions');
	assert.equal(trivia.ask('g', 'no such category'), null);
	assert.ok(trivia.categories().includes('fate deck'));
});

test('only the first answer per person counts; stats and leaderboard follow', () => {
	const { trivia } = setup();
	const { askedId } = trivia.ask('g', 'factions');
	assert.equal(trivia.record(askedId, 'u1', true, 15), true);
	assert.equal(trivia.record(askedId, 'u1', false, 0), false);
	trivia.record(askedId, 'u2', false, 0);

	assert.deepEqual(
		{ ...trivia.stats('g', 'u1') },
		{ answered: 1, correct: 1, points: 15, accuracy: 1, bestCategory: 'factions' },
	);
	assert.equal(trivia.stats('g', 'u2').accuracy, 0);
	assert.equal(trivia.stats('other-guild', 'u1').answered, 0);
	assert.deepEqual(trivia.leaderboard('g').map((r) => r.user_id), ['u1', 'u2']);
});

test('scoring rewards difficulty and speed', () => {
	assert.equal(scoreFor(1, 0, 30000), TRIVIA_POINTS_PER_DIFFICULTY + TRIVIA_SPEED_BONUS);
	assert.equal(scoreFor(1, 30000, 30000), TRIVIA_POINTS_PER_DIFFICULTY);
	assert.equal(scoreFor(3, 15000, 30000), 3 * TRIVIA_POINTS_PER_DIFFICULTY + Math.round(TRIVIA_SPEED_BONUS / 2));
	assert.ok(scoreFor(2, 5000, 30000) > scoreFor(2, 25000, 30000));
});

test('presenting a question shuffles choices but tracks the right answer', () => {
	const q = { text: 'Q', choices: ['a', 'b', 'c', 'd'], answer_index: 2 };
	for (let i = 0; i < 25; i++) {
		const p = present(q);
		assert.equal(p.choices[p.correctIndex], 'c');
		assert.deepEqual([...p.choices].sort(), ['a', 'b', 'c', 'd']);
	}
});

const { buildQuestions, SOURCE } = require('../lib/generator');

const character = (name, faction, extra = {}) => ({
	game_mode_type: 'standard', display_name: name, slug: name.toLowerCase(), faction_label: faction,
	second_faction_label: null, station: 'minion', health: 5, defense: 5, willpower: 4, speed: 6, cost: 4, ...extra,
});
const roster = [
	character('Alpha', 'Guild'), character('Beta', 'Arcanists'), character('Gamma', 'Neverborn'),
	character('Delta', 'Outcasts', { station: 'master', cost: null }), character('Beta', 'Guild'),
	character('Skip Me', 'Guild', { is_unhirable: true }), character('Dual', 'Guild', { second_faction_label: 'Outcasts' }),
];

test('generated questions are valid, deterministic and skip unusable characters', () => {
	const qs = buildQuestions(roster);
	assert.deepEqual(qs, buildQuestions(roster));
	assert.equal(new Set(qs.map((q) => q.text)).size, qs.length);
	assert.ok(!qs.some((q) => /Skip Me|Dual/.test(q.text)));
	assert.equal(qs.filter((q) => /Beta/.test(q.text) && /faction/.test(q.text)).length, 1);
	for (const q of qs) {
		assert.equal(q.source, SOURCE);
		assert.equal(new Set(q.choices).size, q.choices.length);
		assert.ok(q.answer_index >= 0 && q.answer_index < q.choices.length);
	}
	const faction = qs.find((q) => q.text === 'Which faction does Alpha belong to?');
	assert.equal(faction.choices[faction.answer_index], 'Guild');
	assert.equal(faction.choices.length, 4);
});

test('stat questions put the true value among nearby numbers, never negative', () => {
	const qs = buildQuestions([character('Low', 'Guild', { health: 0, defense: null, willpower: null, speed: null, cost: null }), ...roster], [], { skip: [] });
	const q = qs.find((x) => x.text.includes('Health of Low'));
	assert.equal(q.choices[q.answer_index], '0');
	assert.ok(q.choices.every((c) => Number(c) >= 0));
});

test('sync adds new generated questions and retires ones that disappear, keeping history', () => {
	const { trivia } = setup();
	const first = buildQuestions(roster);
	assert.equal(trivia.sync(SOURCE, first).added, first.length);
	assert.equal(trivia.sync(SOURCE, first).added, 0);

	const result = trivia.sync(SOURCE, first.slice(1));
	assert.equal(result.retired, 1);
	assert.equal(trivia.sync(SOURCE, first).revived, 1);
	assert.ok(trivia.ask('g'));
});

test('keyword, master, totem and upgrade questions are well formed and never offer a false answer as true', () => {
	const kw = (name) => ({ game_mode_type: 'standard', name });
	const cast = [
		character('Boss', 'Guild', { station: 'master', slug: 'boss', keywords: [kw('Gamin'), kw('Witch')], totem_slug: 'pet' }),
		character('Pet', 'Guild', { slug: 'pet', keywords: [kw('Beast')] }),
		character('Grunt', 'Guild', { slug: 'grunt', keywords: [kw('Soldier')] }),
		character('Mook', 'Guild', { slug: 'mook', keywords: [kw('Hired')] }),
		character('Drone', 'Guild', { slug: 'drone', keywords: [kw('Guild Guard')] }),
		character('Other', 'Outcasts', { slug: 'other', station: 'master', keywords: [kw('Mercenary')] }),
		character('Ghost', 'Neverborn', { slug: 'ghost' }),
		character('Frog', 'Bayou', { slug: 'frog' }),
	];
	const upgrades = ['Guild', 'Outcasts', 'Neverborn', 'Bayou'].map((f, i) => ({ game_mode_type: 'standard', name: `Up ${i}`, faction_label: f, type_label: ['Gear', 'Aspect', 'Style', 'Luxury'][i] }));
	const qs = buildQuestions(cast, upgrades, { skip: [] });

	const keyword = qs.find((q) => q.text === 'Which of these is a keyword of Boss?');
	assert.ok(['Gamin', 'Witch'].includes(keyword.choices[keyword.answer_index]));
	assert.equal(keyword.choices.filter((c) => ['Gamin', 'Witch'].includes(c)).length, 1);

	const master = qs.find((q) => q.text === 'Which of these is a Master of the Guild faction?');
	assert.equal(master.choices[master.answer_index], 'Boss');
	assert.ok(qs.some((q) => q.text === 'Which model is the Totem of Boss?') === false, 'needs 3 other totems');

	const upgrade = qs.find((q) => q.text === 'Which faction can use the upgrade Up 1?');
	assert.equal(upgrade.choices[upgrade.answer_index], 'Outcasts');
	assert.ok(qs.some((q) => q.text === 'What type of upgrade is Up 2?'));
	assert.deepEqual(qs, buildQuestions(cast, upgrades, { skip: [] }));
	assert.equal(new Set(qs.map((q) => q.text)).size, qs.length);
});

test('rateStatus counts paid answers in a rolling window and reports when it resets', () => {
	let clock = new Date('2026-01-01T00:00:00Z');
	const db = open(':memory:');
	const trivia = createTrivia(db, () => clock);
	trivia.seed(questions);
	const limit = { limit: 2, windowMs: 60_000 };

	assert.deepEqual(trivia.rateStatus('g', 'u', limit), { used: 0, remaining: 2, resetMs: 0 });

	for (let i = 0; i < 2; i++) {
		trivia.record(trivia.ask('g').askedId, 'u', true, 10);
		clock = new Date(clock.getTime() + 10_000);
	}
	trivia.record(trivia.ask('g').askedId, 'u', false, 0);
	trivia.record(trivia.ask('g').askedId, 'other', true, 10);
	trivia.record(trivia.ask('h').askedId, 'u', true, 10);

	assert.deepEqual(trivia.rateStatus('g', 'u', limit), { used: 2, remaining: 0, resetMs: 40_000 });

	clock = new Date(clock.getTime() + 45_000);
	assert.deepEqual(trivia.rateStatus('g', 'u', limit), { used: 1, remaining: 1, resetMs: 0 });
});

test('answers recorded with zero points do not count toward the limit', () => {
	const { trivia } = setup();
	for (let i = 0; i < 5; i++) trivia.record(trivia.ask('g').askedId, 'u', true, 0);
	assert.equal(trivia.rateStatus('g', 'u').used, 0);
});

test('a tiny category is not asked as often as a huge one, so its question does not keep repeating', () => {
	let seed = 12345;
	const rng = (n) => {
		seed = (seed * 1103515245 + 12345) % 2147483648;
		return Math.floor((seed / 2147483648) * n);
	};
	const db = open(':memory:');
	const trivia = createTrivia(db, () => new Date(), rng);
	const make = (category, i) => ({ text: `${category} ${i}`, choices: ['a', 'b'], answer_index: 0, category });
	trivia.seed([make('tiny', 0), ...Array.from({ length: 400 }, (_, i) => make('huge', i))]);

	const picks = Array.from({ length: 2000 }, () => trivia.ask('g').question.category);
	const tinyShare = picks.filter((c) => c === 'tiny').length / picks.length;
	assert.ok(tinyShare > 0.01 && tinyShare < 0.1, `tiny share was ${tinyShare}`);
});

function cooldownSetup() {
	let clock = new Date('2026-01-01T00:00:00Z');
	const db = open(':memory:');
	const trivia = createTrivia(db, () => clock);
	trivia.seed([
		{ text: 'only', choices: ['a', 'b'], answer_index: 0, category: 'geography' },
		{ text: 'one', choices: ['a', 'b'], answer_index: 0, category: 'big' },
		{ text: 'two', choices: ['a', 'b'], answer_index: 0, category: 'big' },
	]);
	return { trivia, advance: (ms) => { clock = new Date(clock.getTime() + ms); } };
}

test('a question is on a 24 hour cooldown per server once asked', () => {
	const { trivia, advance } = cooldownSetup();
	assert.equal(trivia.ask('g', 'geography').question.text, 'only');

	advance(3_600_000);
	const blocked = trivia.ask('g', 'geography');
	assert.equal(blocked.cooldown, true);
	assert.equal(blocked.resetMs, 23 * 3_600_000);
	assert.equal(trivia.ask('other', 'geography').question.text, 'only');

	advance(23 * 3_600_000);
	assert.equal(trivia.ask('g', 'geography').question.text, 'only');
	assert.equal(trivia.ask('g', 'no such category'), null);
});

test('random picks skip categories that are cooling down, and still find something when everything is', () => {
	const { trivia } = cooldownSetup();
	trivia.ask('g', 'geography');
	trivia.ask('g', 'big');
	trivia.ask('g', 'big');
	const picks = Array.from({ length: 5 }, () => trivia.ask('g'));
	assert.ok(picks.every((p) => p && p.question));

	const fresh = cooldownSetup().trivia;
	fresh.ask('g', 'geography');
	const next = Array.from({ length: 30 }, () => fresh.ask('g').question.category);
	assert.equal(next.slice(0, 2).includes('geography'), false);
});

test('by default the generator leaves out raw stat questions and upgrade-type questions', () => {
	const kw = (name) => ({ game_mode_type: 'standard', name });
	const cast = ['Guild', 'Outcasts', 'Neverborn', 'Bayou'].map((f, i) => character(`Model${i}`, f, { slug: `m${i}`, keywords: [kw(`K${i}`)] }));
	const upgrades = ['Guild', 'Outcasts', 'Neverborn', 'Bayou'].map((f, i) => ({ game_mode_type: 'standard', name: `Up ${i}`, faction_label: f, type_label: ['Gear', 'Aspect', 'Style', 'Luxury'][i] }));

	const kept = buildQuestions(cast, upgrades);
	assert.ok(!kept.some((q) => /^What is the (Health|Defense|Willpower|Speed|Cost) of/.test(q.text)));
	assert.ok(!kept.some((q) => q.text.startsWith('What type of upgrade')));
	assert.ok(kept.some((q) => q.text.startsWith('Which faction does')));
	assert.ok(kept.some((q) => q.text.startsWith('Which faction can use the upgrade')));
	assert.ok(kept.every((q) => !('kind' in q)));

	const all = buildQuestions(cast, upgrades, { skip: [] });
	assert.ok(all.some((q) => q.text.startsWith('What is the')));
	assert.ok(all.some((q) => q.text.startsWith('What type of upgrade')));
});

test('dropping a kind retires its questions on the next sync, and bringing it back revives them', () => {
	const { trivia } = setup();
	const cast = [character('A', 'Guild'), character('B', 'Arcanists'), character('C', 'Neverborn'), character('D', 'Outcasts')];
	const everything = buildQuestions(cast, [], { skip: [] });
	const trimmed = buildQuestions(cast);
	assert.ok(trimmed.length < everything.length);

	trivia.sync(SOURCE, everything);
	const result = trivia.sync(SOURCE, trimmed);
	assert.equal(result.retired, everything.length - trimmed.length);
	assert.equal(trivia.sync(SOURCE, everything).revived, everything.length - trimmed.length);
});

test('a question an admin disabled stays disabled across a sync, until they enable it again', () => {
	const { db, trivia } = setup();
	const generated = buildQuestions([character('A', 'Guild'), character('B', 'Arcanists'), character('C', 'Neverborn'), character('D', 'Outcasts')]);
	trivia.sync(SOURCE, generated);
	const row = db.prepare('SELECT id FROM trivia_questions WHERE text = ?').get(generated[0].text);

	trivia.setActive(row.id, false);
	trivia.sync(SOURCE, generated.slice(1));
	assert.equal(trivia.sync(SOURCE, generated).revived, 0);
	assert.equal(db.prepare('SELECT active FROM trivia_questions WHERE id = ?').get(row.id).active, 0);

	trivia.setActive(row.id, true);
	assert.equal(db.prepare('SELECT active, blocked FROM trivia_questions WHERE id = ?').get(row.id).active, 1);
});

test('a titled Master is only offered against titled models, so the title does not give it away', () => {
	const cast = [
		character('Boss, The Big One', 'Guild', { station: 'master', slug: 'boss' }),
		character('Plain Guy', 'Guild', { slug: 'a' }),
		character('Plain Gal', 'Guild', { slug: 'b' }),
		character('Plain Kid', 'Guild', { slug: 'c' }),
		character('Henchman, The Hired', 'Guild', { slug: 'd' }),
		character('Other, The Second', 'Guild', { slug: 'e' }),
		character('Third, The Last', 'Guild', { slug: 'f' }),
		character('Fourth, The Odd', 'Neverborn', { slug: 'g' }),
	];
	const q = buildQuestions(cast, [], { skip: [] }).find((x) => x.text === 'Which of these is a Master of the Guild faction?');
	assert.ok(q);
	assert.equal(q.choices[q.answer_index], 'Boss, The Big One');
	assert.ok(q.choices.every((c) => c.includes(',')), q.choices.join(' | '));

	const few = cast.filter((c) => !/Other|Third/.test(c.display_name));
	assert.ok(!buildQuestions(few, [], { skip: [] }).some((x) => x.text.startsWith('Which of these is a Master')));
});

test('totem questions offer the other versions\' totems and never the same character under another title', () => {
	const totem = (name, slug) => character(name, 'Guild', { slug, station: 'totem' });
	const cast = [
		character('Anya, Rail Magnate', 'Guild', { station: 'master', slug: 'anya-1', totem_slug: 'bull' }),
		character('Anya, The Resolute', 'Guild', { station: 'master', slug: 'anya-2', totem_slug: 'sovereign' }),
		character('Hat, One', 'Guild', { station: 'master', slug: 'hat-1', totem_slug: 'chompy' }),
		character('Hat, Two', 'Guild', { station: 'master', slug: 'hat-2', totem_slug: 'ikiryo' }),
		character('Extra, One', 'Guild', { station: 'master', slug: 'x1', totem_slug: 'w' }),
		character('More, Two', 'Guild', { station: 'master', slug: 'x2', totem_slug: 'r' }),
		totem('The Brass Bull', 'bull'), totem('Sovereign', 'sovereign'),
		totem('Chompy, Hungry', 'chompy'), totem('Chompy, Fed', 'ikiryo'),
		totem('Wendigo', 'w'), totem('Wretch', 'r'),
	];
	const ask = (name) => buildQuestions(cast, [], { skip: [] }).find((x) => x.text === `Which model is the Totem of ${name}?`);

	const anya = ask('Anya, Rail Magnate');
	assert.equal(anya.choices[anya.answer_index], 'The Brass Bull');
	assert.ok(anya.choices.includes('Sovereign'), anya.choices.join(' | '));

	const hat = ask('Hat, One');
	assert.equal(hat.choices[hat.answer_index], 'Chompy, Hungry');
	assert.ok(!hat.choices.includes('Chompy, Fed'), hat.choices.join(' | '));
});

test('community questions get a guaranteed share of random picks even next to a huge generated pool', () => {
	let seed = 99;
	const rng = (n) => {
		seed = (seed * 1103515245 + 12345) % 2147483648;
		return Math.floor((seed / 2147483648) * n);
	};
	const db = open(':memory:');
	const trivia = createTrivia(db, () => new Date(), rng, 0);
	const make = (i, source) => ({ text: `${source} question ${i}`, choices: ['a', 'b'], answer_index: 0, category: source === 'community' ? 'community' : 'characters', source });
	trivia.seed([...Array.from({ length: 5 }, (_, i) => make(i, 'community')), ...Array.from({ length: 1000 }, (_, i) => make(i, 'biggerhat'))]);

	const picks = Array.from({ length: 1000 }, () => trivia.ask('g').question.source);
	const share = picks.filter((s) => s === 'community').length / picks.length;
	assert.ok(share > 0.4 && share < 0.6, `community share was ${share}`);
	assert.equal(trivia.ask('g', 'characters').question.source, 'biggerhat');
});

test('keep takes a stable percentage of the generated questions and the rest retire on sync', () => {
	const { trivia } = setup();
	const factions = ['Guild', 'Arcanists', 'Neverborn', 'Outcasts'];
	const cast = Array.from({ length: 200 }, (_, i) => character(`Model ${i}`, factions[i % 4], { slug: `m${i}` }));

	const all = buildQuestions(cast, [], { skip: [] });
	const tenth = buildQuestions(cast, [], { skip: [], keep: 10 });
	assert.deepEqual(tenth, buildQuestions(cast, [], { skip: [], keep: 10 }));
	assert.ok(tenth.length > all.length * 0.05 && tenth.length < all.length * 0.15, `${tenth.length} of ${all.length}`);
	assert.ok(tenth.every((q) => all.some((a) => a.text === q.text)));
	assert.deepEqual(buildQuestions(cast, [], { skip: [], keep: 100 }), all);
	assert.equal(buildQuestions(cast, [], { skip: [], keep: 0 }).length, 0);

	trivia.sync(SOURCE, all);
	assert.equal(trivia.sync(SOURCE, tenth).retired, all.length - tenth.length);
});
