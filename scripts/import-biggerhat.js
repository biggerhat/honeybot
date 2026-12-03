// Generates trivia questions from the BiggerHat character API and syncs them into the database.
// Usage: npm run import:questions [-- --skip=kind,kind | --all]
// Kinds left out by default are listed in lib/generator.js (DEFAULT_SKIP); --all builds every kind, --skip= replaces the list.
require('dotenv').config();
const { open } = require('../lib/db');
const { createTrivia } = require('../lib/trivia');
const { buildQuestions, SOURCE, KINDS } = require('../lib/generator');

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

(async () => {
	const characters = await fetchAll('characters');
	const upgrades = await fetchAll('upgrades');
	const questions = buildQuestions(characters, upgrades, { skip: skipFromArgs(process.argv.slice(2)) });
	if (questions.length === 0) throw new Error('No questions generated; refusing to retire the existing set.');

	const db = open();
	const result = createTrivia(db).sync(SOURCE, questions);
	console.log(`${characters.length} characters, ${upgrades.length} upgrades -> ${questions.length} questions: ${result.added} added, ${result.retired} retired, ${result.revived} revived.`);
	db.close();
})().catch((err) => {
	console.error(err);
	process.exit(1);
});
