const { cardValue } = require('./deck');
const { HL_EDGE } = require('./constants');

// High-Low ladder on the Fate deck. Guess whether the next card is higher or lower than the one showing; every
// correct guess multiplies the ladder and you can cash out at any time. The Black Joker busts you, the Red Joker
// counts as a win for either guess and a tied rank loses. Each step pays from the real odds of the cards still in
// the deck, so no sequence of guesses can beat the House.

const isRank = (card) => card.joker === undefined;

/** Takes the first non-joker card off the deck as the starting card, leaving the Jokers in play. */
function startCard(deck) {
	const at = deck.cards.findIndex(isRank);
	return deck.cards.splice(at, 1)[0];
}

/** 'win', 'lose' or 'bust' (the Black Joker). */
function resolveGuess(current, next, guess) {
	if (next.joker === 'black') return 'bust';
	if (next.joker === 'red') return 'win';
	const diff = cardValue(next) - cardValue(current);
	if (diff === 0) return 'lose';
	return (guess === 'higher') === (diff > 0) ? 'win' : 'lose';
}

/** The chance and per-step multiplier for a guess, or null when no card left could win it. */
function guessOdds(remaining, current, guess) {
	const winners = remaining.filter((c) => resolveGuess(current, c, guess) === 'win').length;
	if (winners === 0) return null;
	const chance = winners / remaining.length;
	return { chance, factor: Math.max(1, (1 - HL_EDGE) / chance) };
}

module.exports = { startCard, resolveGuess, guessOdds };
