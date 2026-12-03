const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDeck, shuffle, cardValue, formatCard, FateDeck, flip, bestOf } = require('../lib/deck');
const { resolveFlip, flipPayout, cheatCost, duelPayout, resolveDuel } = require('../lib/games');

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
	assert.equal(resolveFlip(card(6, 'Crows'), card(6, 'Tomes')), 'push');
	assert.equal(resolveFlip(red, card(13)), 'win');
	assert.equal(resolveFlip(black, card(1)), 'lose');
	assert.equal(flipPayout('win', 50), 100);
	assert.equal(flipPayout('push', 50), 50);
	assert.equal(flipPayout('lose', 50), 0);
});

test('cheating costs half the bet, never less than one', () => {
	assert.equal(cheatCost(100), 50);
	assert.equal(cheatCost(7), 4);
	assert.equal(cheatCost(1), 1);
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
