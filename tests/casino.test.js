const test = require('node:test');
const assert = require('node:assert/strict');
const { SYMBOLS, spin, evaluate, payout: slotPayout, returnToPlayer, jackpotOdds } = require('../lib/slots');
const { handValue, dealerPlay, settle, payout: bjPayout } = require('../lib/blackjack');
const { open } = require('../lib/db');
const { createEconomy } = require('../lib/economy');
const { JACKPOT_SEED } = require('../lib/constants');

const sym = (id) => SYMBOLS.find((s) => s.id === id);
const card = (rank, suit = 'Rams') => ({ suit, rank });
const red = { joker: 'red' };
const black = { joker: 'black' };

test('slots: outcomes', () => {
	assert.equal(evaluate([sym('joker'), sym('joker'), sym('joker')]).kind, 'jackpot');
	assert.equal(evaluate([sym('soulstone'), sym('soulstone'), sym('soulstone')]).kind, 'triple-soulstone');
	assert.equal(evaluate([sym('rams'), sym('rams'), sym('rams')]).kind, 'triple');
	assert.equal(evaluate([sym('rams'), sym('crows'), sym('rams')]).kind, 'pair');
	assert.equal(evaluate([sym('rams'), sym('crows'), sym('masks')]).kind, 'miss');
	assert.equal(slotPayout({ multiplier: 1.3 }, 10), 13);
	assert.equal(slotPayout({ multiplier: 1.3 }, 1), 1);
});

test('slots: the house keeps an edge but the game is not a rip-off', () => {
	const rtp = returnToPlayer();
	assert.ok(rtp > 0.8 && rtp < 0.95, `base return ${rtp}`);
	const odds = 1 / jackpotOdds();
	assert.ok(odds > 1000 && odds < 20000, `jackpot 1 in ${odds}`);
});

test('slots: spin follows the rng and weights', () => {
	assert.deepEqual(spin(() => 0).map((s) => s.id), ['rams', 'rams', 'rams']);
	assert.deepEqual(spin((n) => n - 1).map((s) => s.id), ['joker', 'joker', 'joker']);
});

test('blackjack: hand values, aces, face cards', () => {
	assert.deepEqual(handValue([card(1), card(13)]), { total: 21, soft: true, bust: false, blackjack: true, cursed: false });
	assert.equal(handValue([card(1), card(1), card(9)]).total, 21);
	assert.equal(handValue([card(12), card(11), card(5)]).bust, true);
	assert.equal(handValue([card(10), card(6)]).soft, false);
	assert.equal(handValue([card(1), card(6)]).soft, true);
});

test('blackjack: Red Joker is a wild Ace, Black Joker busts its holder', () => {
	assert.equal(handValue([red, card(13)]).blackjack, true);
	assert.equal(handValue([red, red, card(9)]).total, 21);
	const cursed = handValue([card(2), black]);
	assert.equal(cursed.bust, true);
	assert.equal(cursed.cursed, true);
});

test('blackjack: dealer draws to 17 and stands on soft 17', () => {
	const stacked = (cards) => ({ draw: () => cards.shift() });
	const busted = handValue(dealerPlay(stacked([card(5), card(10)]), [card(5), card(4)]));
	assert.deepEqual([busted.total, busted.bust], [24, true]);
	assert.equal(dealerPlay(stacked([card(9)]), [card(10), card(5)]).length, 3);
	assert.equal(dealerPlay(stacked([]), [card(1), card(6)]).length, 2);
});

test('blackjack: settling and payouts', () => {
	assert.equal(settle([card(10), card(9)], [card(10), card(8)]), 'win');
	assert.equal(settle([card(10), card(7)], [card(10), card(8)]), 'lose');
	assert.equal(settle([card(10), card(8)], [card(10), card(8)]), 'push');
	assert.equal(settle([card(10), card(9), card(5)], [card(10), card(8)]), 'lose');
	assert.equal(settle([card(10), card(9)], [card(10), card(6), card(9)]), 'win');
	assert.equal(settle([card(1), card(13)], [card(10), card(9)]), 'blackjack');
	assert.equal(settle([card(1), card(13)], [card(1), card(12)]), 'push');
	assert.equal(settle([card(10), card(10)], [card(1), card(12)]), 'lose');
	assert.equal(settle([card(10), card(9)], [card(4), black]), 'win');
	assert.equal(bjPayout('blackjack', 10), 25);
	assert.equal(bjPayout('win', 10), 20);
	assert.equal(bjPayout('push', 10), 10);
	assert.equal(bjPayout('lose', 10), 0);
});

test('jackpot: seeded, fed, and reseeded after a win', () => {
	const db = open(':memory:');
	const economy = createEconomy(db);
	assert.equal(economy.jackpot('g'), JACKPOT_SEED);
	economy.feedJackpot('g', 50);
	economy.feedJackpot('g', 0);
	assert.equal(economy.jackpot('g'), JACKPOT_SEED + 50);
	assert.equal(economy.jackpot('other'), JACKPOT_SEED);

	const before = economy.balance('g', 'u');
	assert.equal(economy.winJackpot('g', 'u'), JACKPOT_SEED + 50);
	assert.equal(economy.balance('g', 'u'), before + JACKPOT_SEED + 50);
	assert.equal(economy.jackpot('g'), JACKPOT_SEED);
});
