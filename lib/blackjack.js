// Blackjack on the Fate deck. Ranks 2-10 are face value, ranks 11-13 count as 10 and a 1 is 1 or 11.
// House rules from the deck: the Red Joker is a wild 1 (counts 1 or 11), the Black Joker busts whoever draws it
// (for the dealer too, so it is fair to both sides).

function baseValue(card) {
	if (card.joker === 'red') return 11;
	if (card.joker === 'black') return 0;
	if (card.rank === 1) return 11;
	return Math.min(card.rank, 10);
}

const isAce = (card) => card.joker === 'red' || card.rank === 1;

function handValue(cards) {
	if (cards.some((c) => c.joker === 'black')) return { total: 22, soft: false, bust: true, blackjack: false, cursed: true };

	let total = cards.reduce((sum, c) => sum + baseValue(c), 0);
	let aces = cards.filter(isAce).length;
	while (total > 21 && aces > 0) {
		total -= 10;
		aces--;
	}
	return { total, soft: aces > 0 && total <= 21, bust: total > 21, blackjack: cards.length === 2 && total === 21, cursed: false };
}

/** Dealer draws to 17 and stands on every 17. */
function dealerPlay(deck, hand) {
	while (!handValue(hand).bust && handValue(hand).total < 17) hand.push(deck.draw());
	return hand;
}

/** 'blackjack' pays 3:2, 'win' 1:1, 'push' returns the stake, 'lose' loses it. */
function settle(player, dealer) {
	const p = handValue(player);
	const d = handValue(dealer);
	if (p.bust) return 'lose';
	if (p.blackjack && !d.blackjack) return 'blackjack';
	if (d.blackjack && !p.blackjack) return 'lose';
	if (d.bust) return 'win';
	if (p.total > d.total) return 'win';
	if (p.total < d.total) return 'lose';
	return 'push';
}

/** Stake plus winnings handed back to the player. */
function payout(outcome, bet) {
	if (outcome === 'blackjack') return Math.floor(bet * 2.5);
	if (outcome === 'win') return bet * 2;
	if (outcome === 'push') return bet;
	return 0;
}

module.exports = { handValue, dealerPlay, settle, payout };
