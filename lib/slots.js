const { randomInt } = require('node:crypto');

// Three reels of weighted symbols. Suits are common, the Soulstone is rare, the Red Joker is the jackpot.
const SYMBOLS = [
	{ id: 'rams', emoji: '🐏', weight: 22 },
	{ id: 'crows', emoji: '🐦', weight: 22 },
	{ id: 'masks', emoji: '🎭', weight: 22 },
	{ id: 'tomes', emoji: '📖', weight: 22 },
	{ id: 'soulstone', emoji: '💎', weight: 8 },
	{ id: 'joker', emoji: '🃏', weight: 6 },
];
const TOTAL_WEIGHT = SYMBOLS.reduce((sum, s) => sum + s.weight, 0);

// Multipliers of the bet returned (stake included).
const PAYTABLE = {
	soulstoneTriple: 15,
	suitTriple: 5,
	pair: 1.3,
};

function spinReel(rng = randomInt) {
	let roll = rng(TOTAL_WEIGHT);
	for (const symbol of SYMBOLS) {
		if (roll < symbol.weight) return symbol;
		roll -= symbol.weight;
	}
	return SYMBOLS[SYMBOLS.length - 1];
}

const spin = (rng = randomInt) => [spinReel(rng), spinReel(rng), spinReel(rng)];

/** { kind, multiplier }; kind 'jackpot' has multiplier 0 because it pays out the pot instead. */
function evaluate(reels) {
	const ids = reels.map((s) => s.id);
	const [a, b, c] = ids;
	if (a === b && b === c) {
		if (a === 'joker') return { kind: 'jackpot', multiplier: 0 };
		if (a === 'soulstone') return { kind: 'triple-soulstone', multiplier: PAYTABLE.soulstoneTriple };
		return { kind: 'triple', multiplier: PAYTABLE.suitTriple };
	}
	if (a === b || b === c || a === c) return { kind: 'pair', multiplier: PAYTABLE.pair };
	return { kind: 'miss', multiplier: 0 };
}

const payout = (result, bet) => Math.floor(bet * result.multiplier);

/** Exact return-to-player over every possible spin, with the jackpot excluded. */
function returnToPlayer() {
	let expected = 0;
	for (const a of SYMBOLS) {
		for (const b of SYMBOLS) {
			for (const c of SYMBOLS) {
				const p = (a.weight * b.weight * c.weight) / TOTAL_WEIGHT ** 3;
				expected += p * evaluate([a, b, c]).multiplier;
			}
		}
	}
	return expected;
}

/** Chance of hitting the jackpot on one spin. */
const jackpotOdds = () => (SYMBOLS.find((s) => s.id === 'joker').weight / TOTAL_WEIGHT) ** 3;

module.exports = { SYMBOLS, PAYTABLE, spin, evaluate, payout, returnToPlayer, jackpotOdds };
