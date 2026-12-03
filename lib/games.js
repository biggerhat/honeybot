const { cardValue } = require('./deck');
const {
	CHEAT_COST_RATIO, DUEL_CUT, DUEL_MAX_REFLIPS, RISK_EDGE, RISK_MAX_MULTIPLIER,
} = require('./constants');

// Pure game rules (no Discord, no database) so they are easy to test and tune.

/** Cheat Fate Flip: your card against the house's. Ties are a push. */
function resolveFlip(playerCard, houseCard) {
	const diff = cardValue(playerCard) - cardValue(houseCard);
	if (diff > 0) return 'win';
	if (diff < 0) return 'lose';
	return 'push';
}

const isBlackJoker = (card) => card.joker === 'black';

/** The Black Joker loses for whoever flips it, with no chance to cheat or flip again. Null while the deal is still open. */
function dealOutcome(playerCard, houseCard) {
	if (isBlackJoker(playerCard)) return 'lose';
	if (isBlackJoker(houseCard)) return 'win';
	return null;
}

/** The hand so far: any Black Joker the player flipped (including a cheat flip) loses it, otherwise the best card against the House. */
function resolveHand(playerCards, houseCard) {
	if (playerCards.some(isBlackJoker)) return 'lose';
	if (isBlackJoker(houseCard)) return 'win';
	return resolveFlip(playerCards.reduce((best, c) => (cardValue(c) > cardValue(best) ? c : best)), houseCard);
}

/** Risk it is only offered to a player who is currently winning. */
const canRisk = (playerCards, houseCard) => resolveHand(playerCards, houseCard) === 'win';

/** The new card has to match or beat the House's card (a tie goes to the player); the Black Joker loses. */
function resolveRisk(newCard, houseCard) {
	if (isBlackJoker(newCard)) return 'lose';
	return cardValue(newCard) >= cardValue(houseCard) ? 'win' : 'lose';
}

/**
 * What Risk it offers, from the cards still in the deck. The payout is sized so risking is worth
 * RISK_EDGE less than standing (2x the bet back), so a low House card can't be farmed; null if no card could win.
 */
function riskOffer(remainingCards, houseCard, bet) {
	const winners = remainingCards.filter((c) => resolveRisk(c, houseCard) === 'win').length;
	if (winners === 0) return null;
	const chance = winners / remainingCards.length;
	const cost = cheatCost(bet);
	const multiplier = Math.min(RISK_MAX_MULTIPLIER, (2 * (1 - RISK_EDGE) + cost / bet) / chance);
	return {
		chance, cost, multiplier, payout: Math.floor(bet * multiplier),
	};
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

module.exports = {
	resolveFlip, flipPayout, cheatCost, duelPayout, resolveDuel, dealOutcome, resolveHand, canRisk, resolveRisk, riskOffer,
};
