// Generates trivia questions from the BiggerHat character API and syncs them into the database.
// Usage: npm run import:questions
require('dotenv').config({ quiet: true });
const { open } = require('../lib/db');
const { createTrivia } = require('../lib/trivia');
const { buildQuestions, SOURCE } = require('../lib/generator');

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

(async () => {
	const characters = await fetchAll('characters');
	const upgrades = await fetchAll('upgrades');
	const questions = buildQuestions(characters, upgrades);
	if (questions.length === 0) throw new Error('No questions generated; refusing to retire the existing set.');

	const db = open();
	const result = createTrivia(db).sync(SOURCE, questions);
	console.log(`${characters.length} characters, ${upgrades.length} upgrades -> ${questions.length} questions: ${result.added} added, ${result.retired} retired, ${result.revived} revived.`);
	db.close();
})().catch((err) => {
	console.error(err);
	process.exit(1);
});
