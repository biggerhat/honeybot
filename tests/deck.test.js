const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDeck, shuffle, cardValue, formatCard, FateDeck, flip, bestOf } = require('../lib/deck');
const {
	resolveFlip, flipPayout, cheatCost, duelPayout, resolveDuel, dealOutcome, resolveHand, canRisk, resolveRisk, riskOffer,
} = require('../lib/games');

const red = { joker: 'red' };
const black = { joker: 'black' };
const card = (rank, suit = 'Rams') => ({ suit, rank });

test('the Fate deck has 54 unique cards including two jokers', () => {
	const deck = buildDeck();
	assert.equal(deck.length, 54);
	assert.equal(new Set(deck.map(formatCard)).size, 54);
	assert.equal(deck.filter((c) => c.joker).length, 2);
});

test('shuffle keeps every card and is deterministic for a given rng', () => {
	const ordered = buildDeck();
	const rng = (n) => n - 1;
	const a = shuffle(ordered, rng);
	assert.deepEqual(a, shuffle(ordered, rng));
	assert.equal(a.length, 54);
	assert.deepEqual([...a].map(formatCard).sort(), ordered.map(formatCard).sort());
});

test('jokers rank above and below every numbered card', () => {
	assert.equal(cardValue(red), 14);
	assert.equal(cardValue(black), 0);
	assert.equal(cardValue(card(13)), 13);
	assert.deepEqual(bestOf([card(3), red, card(13)]), red);
});

test('the deck reshuffles itself when it runs out', () => {
	const deck = new FateDeck();
	const seen = Array.from({ length: 60 }, () => deck.draw());
	assert.equal(seen.length, 60);
	assert.equal(deck.remaining, 48);
});

test('flips keep the best card on a positive modifier and the worst on a negative one', () => {
	const stacked = (cards) => ({ draw: () => cards.shift() });
	assert.deepEqual(flip(stacked([card(5), card(9)]), 1).chosen, card(9));
	assert.deepEqual(flip(stacked([card(5), card(9)]), -1).chosen, card(5));
	assert.equal(flip(stacked([card(5), card(9), card(2)]), 2).cards.length, 3);
	assert.deepEqual(flip(stacked([card(7)])).chosen, card(7));
});

test('flip outcomes and payouts', () => {
	assert.equal(resolveFlip(card(9), card(4)), 'win');
	assert.equal(resolveFlip(card(4), card(9)), 'lose');
	assert.equal(resolveFlip(card(6, 'Crows'), card(6, 'Tomes')), 'lose');
	assert.equal(resolveFlip(red, card(13)), 'win');
	assert.equal(resolveFlip(black, card(1)), 'lose');
	assert.equal(flipPayout('win', 50), 100);
	assert.equal(flipPayout('lose', 50), 0);
	assert.equal(flipPayout('lose', 50), 0);
});

test('cheating costs the configured share of the bet, rounded up and never less than one', () => {
	const { CHEAT_COST_RATIO } = require('../lib/constants');
	for (const bet of [1, 7, 100, 333]) assert.equal(cheatCost(bet), Math.max(1, Math.ceil(bet * CHEAT_COST_RATIO)));
});

test('flip has a house edge: with ties going to the House, even perfect use of Cheat Fate returns under 100%', () => {
	const bet = 100;
	const pay = (cards, house) => flipPayout(resolveHand(cards, house), bet);
	let returned = 0;
	let hands = 0;
	const deck = buildDeck();
	for (const player of deck) {
		for (const house of deck) {
			if (player === house) continue;
			const rest = deck.filter((c) => c !== player && c !== house);
			const dealt = dealOutcome(player, house);
			let best;
			if (dealt) {
				best = flipPayout(dealt, bet);
			}
			else {
				const cheat = rest.reduce((sum, c) => sum + pay([player, c], house), 0) / rest.length - cheatCost(bet);
				best = Math.max(pay([player], house), cheat);
			}
			returned += best;
			hands++;
		}
	}
	assert.ok(returned / hands / bet < 1, `return was ${returned / hands / bet}`);
	assert.ok(returned / hands / bet > 0.9);
});

test('duels burn a cut of the pot, re-flip ties and eventually draw', () => {
	assert.equal(duelPayout(200), 190);
	const stacked = (cards) => ({ draw: () => cards.shift() });
	const won = resolveDuel(stacked([card(4), card(4, 'Crows'), card(2), card(9)]));
	assert.equal(won.winner, 1);
	assert.equal(won.rounds.length, 2);
	const same = Array.from({ length: 12 }, (_, i) => card(5, i % 2 ? 'Rams' : 'Crows'));
	assert.equal(resolveDuel(stacked(same)).winner, null);
});

test('cards are shown by number, never as A, J, Q or K', () => {
	const names = buildDeck().filter((c) => !c.joker).map(formatCard);
	assert.ok(names.every((n) => /^\d{1,2} /.test(n)));
	assert.ok(names.includes('1 🐏 Rams') && names.includes('13 📖 Tomes'));
});

test('custom emoji replace the unicode fallbacks once loaded, and only hb_ names count', () => {
	const emoji = require('../lib/emoji');
	assert.equal(emoji.get('rams'), '🐏');
	assert.equal(emoji.load([{ id: '123', name: 'hb_rams' }, { id: '9', name: 'other' }, { id: '5', name: 'hb_soulstone', animated: true }]), 2);
	assert.equal(emoji.get('rams'), '<:hb_rams:123>');
	assert.equal(emoji.get('soulstone'), '<a:hb_soulstone:5>');
	assert.equal(emoji.get('crows'), '🐦');
	assert.equal(formatCard({ suit: 'Rams', rank: 7 }), '7 <:hb_rams:123> Rams');
	emoji.load([]);
	assert.equal(emoji.get('rams'), '🐏');
});

test('jokers use their own custom emoji, with the slots symbol aliased to the Red Joker', () => {
	const emoji = require('../lib/emoji');
	assert.equal(emoji.get('joker'), '🃏');
	assert.equal(formatCard({ joker: 'black' }), '🃏 Black Joker');

	emoji.load([{ id: '1', name: 'hb_redjoker' }, { id: '2', name: 'hb_blackjoker' }]);
	assert.equal(emoji.get('joker'), '<:hb_redjoker:1>');
	assert.equal(formatCard({ joker: 'red' }), '<:hb_redjoker:1> Red Joker');
	assert.equal(formatCard({ joker: 'black' }), '<:hb_blackjoker:2> Black Joker');

	emoji.load([]);
});

test('flip: the Black Joker loses for whoever flips it, with no second chance', () => {
	assert.equal(dealOutcome(black, card(1)), 'lose');
	assert.equal(dealOutcome(card(13), black), 'win');
	assert.equal(dealOutcome(card(5), card(9)), null);
	assert.equal(dealOutcome(red, card(13)), null);

	assert.equal(resolveHand([card(3), black], card(1)), 'lose');
	assert.equal(resolveHand([card(3), card(9)], card(5)), 'win');
	assert.equal(resolveHand([card(5)], card(5, 'Crows')), 'lose');
});

test('flip: Risk it is only for a player who is winning, and a tie on the new card wins', () => {
	assert.equal(canRisk([card(9)], card(4)), true);
	assert.equal(canRisk([card(4)], card(4, 'Crows')), false);
	assert.equal(canRisk([card(3)], card(9)), false);
	assert.equal(canRisk([card(9), black], card(4)), false);

	assert.equal(resolveRisk(card(7, 'Crows'), card(7)), 'win');
	assert.equal(resolveRisk(card(8), card(7)), 'win');
	assert.equal(resolveRisk(card(6), card(7)), 'lose');
	assert.equal(resolveRisk(red, card(13)), 'win');
	assert.equal(resolveRisk(black, card(1)), 'lose');
});

test('flip: the Risk it payout reflects the real odds and is never worth more than standing', () => {
	const deckWithout = (...gone) => buildDeck().filter((c) => !gone.some((g) => g.joker === c.joker && g.suit === c.suit && g.rank === c.rank));

	assert.equal(riskOffer([card(2), card(3), black], card(13), 100), null);

	const house = card(5);
	const rest = deckWithout(house, card(9));
	const offer = riskOffer(rest, house, 100);
	const winners = rest.filter((c) => resolveRisk(c, house) === 'win').length;
	assert.equal(offer.chance, winners / rest.length);
	assert.equal(offer.cost, cheatCost(100));
	assert.ok(offer.payout > 200);

	for (const h of [card(1), card(4), card(8), card(11), card(12), black]) {
		for (const bet of [1, 2, 7, 10, 100, 10_000]) {
			const o = riskOffer(deckWithout(h, card(13, 'Crows')), h, bet);
			if (!o) continue;
			assert.ok(o.chance * o.payout - o.cost <= 2 * bet + 1e-9, `${JSON.stringify(h)} bet ${bet}`);
			assert.ok(o.multiplier <= 10);
		}
	}
	const longShot = riskOffer([card(13), ...Array(40).fill(card(1))], card(12), 100);
	assert.equal(longShot.multiplier, 10);
	assert.equal(longShot.payout, 1000);
});
