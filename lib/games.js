const { cardValue } = require('./deck');
const { CHEAT_COST_RATIO, DUEL_CUT, DUEL_MAX_REFLIPS } = require('./constants');

// Pure game rules (no Discord, no database) so they are easy to test and tune.

/** Cheat Fate Flip: your card against the house's. Ties are a push. */
function resolveFlip(playerCard, houseCard) {
	const diff = cardValue(playerCard) - cardValue(houseCard);
	if (diff > 0) return 'win';
	if (diff < 0) return 'lose';
	return 'push';
}

/** Stake plus winnings handed back to the player (the bet is escrowed up front). */
function flipPayout(outcome, bet) {
	if (outcome === 'win') return bet * 2;
	if (outcome === 'push') return bet;
	return 0;
}

function cheatCost(bet) {
	return Math.max(1, Math.ceil(bet * CHEAT_COST_RATIO));
}

/** What the winner of a duel collects from the pot after the burned cut. */
function duelPayout(pot) {
	return Math.floor(pot * (1 - DUEL_CUT));
}

/**
 * Both players flip one card; the higher card wins. Ties re-flip a few times,
 * after which the duel is a draw (winner: null) and both stakes are refunded.
 */
function resolveDuel(deck) {
	const rounds = [];
	for (let i = 0; i <= DUEL_MAX_REFLIPS; i++) {
		const cards = [deck.draw(), deck.draw()];
		rounds.push(cards);
		const diff = cardValue(cards[0]) - cardValue(cards[1]);
		if (diff !== 0) return { rounds, winner: diff > 0 ? 0 : 1 };
	}
	return { rounds, winner: null };
}

module.exports = { resolveFlip, flipPayout, cheatCost, duelPayout, resolveDuel };
