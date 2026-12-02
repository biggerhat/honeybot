// Builds trivia questions from BiggerHat character data (https://biggerhat.net/api/v1/characters).
// Pure and deterministic: the same data always produces the same questions, so re-importing is idempotent.

const SOURCE = 'biggerhat';
const EDITION = 'M4E';

const STATS = [
	{ key: 'health', label: 'Health' },
	{ key: 'defense', label: 'Defense' },
	{ key: 'willpower', label: 'Willpower' },
	{ key: 'speed', label: 'Speed' },
	{ key: 'cost', label: 'Cost' },
];

/** FNV-1a: a small stable hash so "random" picks never change between runs. */
function hash(text) {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h;
}

const byHash = (seed) => (a, b) => hash(`${seed}|${a}`) - hash(`${seed}|${b}`);

function eligible(characters) {
	const seen = new Set();
	return characters.filter((c) => {
		if (c.game_mode_type !== 'standard' || c.is_beta || c.is_unhirable) return false;
		if (!c.display_name || !c.faction_label || c.second_faction_label) return false;
		if (seen.has(c.display_name)) return false;
		seen.add(c.display_name);
		return true;
	});
}

function factionQuestion(character, factions) {
	const others = factions.filter((f) => f !== character.faction_label).sort(byHash(character.display_name)).slice(0, 3);
	const choices = [character.faction_label, ...others].sort();
	return {
		text: `Which faction does ${character.display_name} belong to?`,
		choices,
		answer_index: choices.indexOf(character.faction_label),
		category: 'characters',
		difficulty: character.station === 'master' ? 1 : 2,
	};
}

function statQuestion(character) {
	const available = STATS.filter((s) => Number.isInteger(character[s.key]));
	if (available.length === 0) return null;

	const stat = available[hash(character.slug ?? character.display_name) % available.length];
	const value = character[stat.key];
	const nearby = [value - 3, value - 2, value - 1, value + 1, value + 2, value + 3].filter((n) => n >= 0);
	const choices = [value, ...nearby.sort(byHash(`${character.display_name}${stat.key}`)).slice(0, 3)].sort((a, b) => a - b);
	return {
		text: `What is the ${stat.label} of ${character.display_name}?`,
		choices: choices.map(String),
		answer_index: choices.indexOf(value),
		category: 'characters',
		difficulty: 3,
	};
}

function buildQuestions(characters) {
	const pool = eligible(characters);
	const factions = [...new Set(pool.map((c) => c.faction_label))].sort();
	const questions = [];
	for (const character of pool) {
		if (factions.length >= 2) questions.push(factionQuestion(character, factions));
		const stat = statQuestion(character);
		if (stat) questions.push(stat);
	}
	return questions.filter((q) => q.choices.length >= 2).map((q) => ({ ...q, edition: EDITION, source: SOURCE }));
}

module.exports = { buildQuestions, SOURCE };
