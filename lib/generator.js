// Builds trivia questions from BiggerHat character data (https://biggerhat.net/api/v1/characters).
// Pure and deterministic: the same data always produces the same questions, so re-importing is idempotent.

const SOURCE = 'biggerhat';
const EDITION = 'M4E';

// The kinds of question the generator can build. The default set leaves out the two that read as noise:
// raw stat numbers (nobody can know a model's Willpower from memory, and the wrong answers sit next to it)
// and upgrade types (the labels mix real types with faction-specific ones, so several answers look right).
const KINDS = ['faction', 'stat', 'keyword', 'master', 'totem', 'upgrade-faction', 'upgrade-type'];
const DEFAULT_SKIP = ['stat', 'upgrade-type'];

// The import keeps only this share of the generated questions so community submissions carry the pool.
const DEFAULT_KEEP_PERCENT = 10;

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

/** "Anya Lycarayen, Rail Magnate" -> "Anya Lycarayen": versions of a model share a base name and differ in the title. */
const baseName = (name) => name.split(',')[0].trim();
const isTitled = (name) => name.includes(',');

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

const pick = (list, seed, count) => [...list].sort(byHash(seed)).slice(0, count);

function withAnswer(text, correct, wrong, extra) {
	const choices = [correct, ...wrong].sort();
	return { text, choices, answer_index: choices.indexOf(correct), ...extra };
}

/** "Which of these is a keyword of X?": the keyword is real, the other three are keywords X does not have. */
function keywordQuestion(character, allKeywords) {
	const own = (character.keywords ?? []).filter((k) => k.game_mode_type === 'standard' && k.name).map((k) => k.name);
	if (own.length === 0) return null;
	const answer = own.slice().sort(byHash(`${character.display_name}kw`))[0];
	const wrong = pick(allKeywords.filter((k) => !own.includes(k)), `${character.display_name}kwd`, 3);
	if (wrong.length < 3) return null;
	return withAnswer(`Which of these is a keyword of ${character.display_name}?`, answer, wrong, { category: 'keywords', difficulty: 2 });
}

/**
 * "Which of these is a Master?": one real Master of a faction against three of its non-Masters. Masters carry a
 * title ("Colette Du Bois, Star of the Show"), so a titled Master is only offered against titled models; otherwise
 * the title alone gives the answer away.
 */
function masterQuestion(faction, masters, others) {
	if (masters.length === 0) return null;
	const master = pick(masters, `${faction}master`, 1)[0];
	const candidates = isTitled(master.display_name) ? others.filter((c) => isTitled(c.display_name)) : others;
	if (candidates.length < 3) return null;
	return withAnswer(`Which of these is a Master of the ${faction} faction?`, master.display_name, pick(candidates, `${faction}others`, 3).map((c) => c.display_name), { category: 'masters', difficulty: 2 });
}

/**
 * The other versions of the same Master have their own totems, so those go in the list first: they are the
 * tempting wrong answers. A model that is the same character under another title as the answer is never offered
 * (Chompy and Ikiryo would both be right).
 */
function totemQuestion(master, totemName, allTotems, siblingTotems = []) {
	const clash = (t) => baseName(t) === baseName(totemName);
	const siblings = [...new Set(siblingTotems)].filter((t) => !clash(t)).sort(byHash(`${master.display_name}sib`));
	const rest = pick(allTotems.filter((t) => !clash(t) && !siblings.includes(t)), `${master.display_name}totem`, 3);
	const wrong = [...siblings, ...rest].slice(0, 3);
	if (wrong.length < 3) return null;
	return withAnswer(`Which model is the Totem of ${master.display_name}?`, totemName, wrong, { category: 'masters', difficulty: 3 });
}

function upgradeQuestions(upgrades, factions) {
	const tag = (kind, q) => ({ ...q, kind });
	const usable = upgrades.filter((u) => u.game_mode_type === 'standard' && u.name);
	const seen = new Set();
	const unique = usable.filter((u) => (seen.has(u.name) ? false : seen.add(u.name)));
	const types = [...new Set(unique.map((u) => u.type_label).filter(Boolean))].sort();
	const out = [];
	for (const u of unique) {
		if (u.faction_label && factions.includes(u.faction_label) && factions.length >= 4) {
			out.push(tag('upgrade-faction', withAnswer(`Which faction can use the upgrade ${u.name}?`, u.faction_label, pick(factions.filter((f) => f !== u.faction_label), u.name, 3), { category: 'upgrades', difficulty: 2 })));
		}
		if (u.type_label && types.length >= 4) {
			out.push(tag('upgrade-type', withAnswer(`What type of upgrade is ${u.name}?`, u.type_label, pick(types.filter((t) => t !== u.type_label), `${u.name}type`, 3), { category: 'upgrades', difficulty: 3 })));
		}
	}
	return out;
}

/** A stable sample: a question is kept when its text hashes into the first `percent` of 100, so re-imports never reshuffle it. */
const sampled = (q, percent) => percent >= 100 || hash(`keep|${q.text}`) % 100 < percent;

/**
 * `skip` lists the kinds to leave out (see KINDS) and `keep` is the percentage of the rest to keep (default all).
 * Anything left out is retired by the next sync, not deleted.
 */
function buildQuestions(characters, upgrades = [], { skip = DEFAULT_SKIP, keep = 100 } = {}) {
	const tag = (kind, q) => (q ? { ...q, kind } : q);
	const pool = eligible(characters);
	const factions = [...new Set(pool.map((c) => c.faction_label))].sort();
	const allKeywords = [...new Set(pool.flatMap((c) => (c.keywords ?? []).filter((k) => k.game_mode_type === 'standard').map((k) => k.name)).filter(Boolean))].sort();
	const nameBySlug = new Map(characters.filter((c) => c.slug && c.display_name).map((c) => [c.slug, c.display_name]));
	const totems = [...new Set(pool.map((c) => nameBySlug.get(c.totem_slug)).filter(Boolean))].sort();

	const questions = [];
	for (const character of pool) {
		if (factions.length >= 2) questions.push(tag('faction', factionQuestion(character, factions)));
		questions.push(tag('stat', statQuestion(character)), tag('keyword', keywordQuestion(character, allKeywords)));
		const totemName = nameBySlug.get(character.totem_slug);
		if (character.station === 'master' && totemName) {
			const siblings = pool
				.filter((m) => m !== character && m.station === 'master' && baseName(m.display_name) === baseName(character.display_name))
				.map((m) => nameBySlug.get(m.totem_slug))
				.filter(Boolean);
			questions.push(tag('totem', totemQuestion(character, totemName, totems, siblings)));
		}
	}
	for (const faction of factions) {
		const members = pool.filter((c) => c.faction_label === faction);
		questions.push(tag('master', masterQuestion(faction, members.filter((c) => c.station === 'master'), members.filter((c) => c.station !== 'master'))));
	}
	questions.push(...upgradeQuestions(upgrades, factions));

	const seen = new Set();
	return questions
		.filter((q) => q && !skip.includes(q.kind) && q.choices.length >= 2 && new Set(q.choices).size === q.choices.length && !seen.has(q.text) && seen.add(q.text) && sampled(q, keep))
		.map((q) => {
			const out = { ...q, edition: EDITION, source: SOURCE };
			delete out.kind;
			return out;
		});
}

module.exports = {
	buildQuestions, SOURCE, KINDS, DEFAULT_SKIP, DEFAULT_KEEP_PERCENT,
};
