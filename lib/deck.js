const { randomInt } = require('node:crypto');

// The Malifaux Fate deck: 4 suits x 13 ranks plus a Red and a Black Joker (54 cards).
const SUITS = ['Rams', 'Crows', 'Masks', 'Tomes'];
const SUIT_EMOJI = { Rams: '🐏', Crows: '🐦', Masks: '🎭', Tomes: '📖' };
const RANK_NAMES = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };

const RED_JOKER_VALUE = 14;
const BLACK_JOKER_VALUE = 0;

function buildDeck() {
	const cards = [];
	for (const suit of SUITS) {
		for (let rank = 1; rank <= 13; rank++) cards.push({ suit, rank });
	}
	cards.push({ joker: 'red' }, { joker: 'black' });
	return cards;
}

/** Fisher-Yates with a cryptographic RNG (`rng(n)` returns an integer in [0, n)). */
function shuffle(cards, rng = randomInt) {
	const out = [...cards];
	for (let i = out.length - 1; i > 0; i--) {
		const j = rng(i + 1);
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

/** Red Joker beats everything (14); Black Joker loses to everything (0). */
function cardValue(card) {
	if (card.joker === 'red') return RED_JOKER_VALUE;
	if (card.joker === 'black') return BLACK_JOKER_VALUE;
	return card.rank;
}

function formatCard(card) {
	if (card.joker === 'red') return '🃏 Red Joker';
	if (card.joker === 'black') return '🃏 Black Joker';
	return `${RANK_NAMES[card.rank] ?? card.rank} ${SUIT_EMOJI[card.suit]} ${card.suit}`;
}

function bestOf(cards) {
	return cards.reduce((best, c) => (cardValue(c) > cardValue(best) ? c : best));
}

class FateDeck {
	constructor(rng = randomInt) {
		this.rng = rng;
		this.cards = shuffle(buildDeck(), rng);
	}

	draw() {
		if (this.cards.length === 0) this.cards = shuffle(buildDeck(), this.rng);
		return this.cards.pop();
	}

	get remaining() {
		return this.cards.length;
	}
}

/**
 * A Malifaux flip: a positive modifier flips extra cards and keeps the best,
 * a negative one keeps the worst.
 */
function flip(deck, modifier = 0) {
	const cards = Array.from({ length: 1 + Math.abs(modifier) }, () => deck.draw());
	const sorted = [...cards].sort((a, b) => cardValue(a) - cardValue(b));
	const chosen = modifier < 0 ? sorted[0] : sorted[sorted.length - 1];
	return { cards, chosen };
}

module.exports = {
	SUITS,
	buildDeck,
	shuffle,
	cardValue,
	formatCard,
	bestOf,
	FateDeck,
	flip,
};
