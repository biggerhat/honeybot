// Generates trivia questions from the BiggerHat character API and syncs them into the database.
// Usage: npm run import:questions [-- --skip=kind,kind] [--keep=percent] [--all]
// By default some kinds are left out (DEFAULT_SKIP) and only DEFAULT_KEEP_PERCENT of the rest is kept (both in
// lib/generator.js). --all builds everything; --skip= replaces the kind list; --keep= sets the percentage.
require('dotenv').config({ quiet: true });
const { open } = require('../lib/db');
const { createTrivia } = require('../lib/trivia');
const {
	buildQuestions, SOURCE, KINDS, DEFAULT_KEEP_PERCENT,
} = require('../lib/generator');

const API = `${process.env.API_BASE_URL || 'https://biggerhat.net'}/api/v1`;

async function fetchAll(endpoint) {
	const rows = [];
	for (let page = 1, last = 1; page <= last; page++) {
		const res = await fetch(`${API}/${endpoint}?per_page=100&page=${page}`);
		if (!res.ok) throw new Error(`API error ${res.status} on page ${page}`);
		const json = await res.json();
		last = json.meta?.last_page ?? 1;
		rows.push(...(json.data ?? []));
	}
	return rows;
}

function skipFromArgs(args) {
	if (args.includes('--all')) return [];
	const flag = args.find((a) => a.startsWith('--skip='));
	if (!flag) return undefined;
	const skip = flag.slice('--skip='.length).split(',').filter(Boolean);
	const unknown = skip.filter((k) => !KINDS.includes(k));
	if (unknown.length) throw new Error(`Unknown kind(s): ${unknown.join(', ')}. Kinds: ${KINDS.join(', ')}`);
	return skip;
}

function keepFromArgs(args) {
	if (args.includes('--all')) return 100;
	const flag = args.find((a) => a.startsWith('--keep='));
	if (!flag) return DEFAULT_KEEP_PERCENT;
	const keep = Number(flag.slice('--keep='.length));
	if (!Number.isInteger(keep) || keep < 0 || keep > 100) throw new Error('--keep must be a whole number from 0 to 100');
	return keep;
}

(async () => {
	const characters = await fetchAll('characters');
	const upgrades = await fetchAll('upgrades');
	const questions = buildQuestions(characters, upgrades, { skip: skipFromArgs(process.argv.slice(2)), keep: keepFromArgs(process.argv.slice(2)) });
	if (questions.length === 0) throw new Error('No questions generated; refusing to retire the existing set.');

	const db = open();
	const result = createTrivia(db).sync(SOURCE, questions);
	console.log(`${characters.length} characters, ${upgrades.length} upgrades -> ${questions.length} questions: ${result.added} added, ${result.retired} retired, ${result.revived} revived.`);
	db.close();
})().catch((err) => {
	console.error(err);
	process.exit(1);
});
