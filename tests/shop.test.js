const test = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('../lib/db');
const { createEconomy, InsufficientFunds } = require('../lib/economy');
const { createShop, ShopError } = require('../lib/shop');
const { JACKPOT_SEED } = require('../lib/constants');

function setup() {
	const db = open(':memory:');
	const economy = createEconomy(db);
	return { db, economy, shop: createShop(db, { economy }) };
}

const rich = (economy, amount) => economy.adjust('g', 'u', amount, 'test');

test('buying takes the price, feeds half to the jackpot and records ownership', () => {
	const { economy, shop } = setup();
	rich(economy, 900);
	const before = economy.balance('g', 'u');
	shop.buy('g', 'u', 'collector');
	assert.equal(economy.balance('g', 'u'), before - 500);
	assert.equal(economy.jackpot('g'), JACKPOT_SEED + 250);
	assert.deepEqual(shop.owned('g', 'u'), ['collector']);
});

test('buying fails cleanly when broke, unknown or already owned', () => {
	const { economy, shop } = setup();
	assert.throws(() => shop.buy('g', 'u', 'fatemaster'), InsufficientFunds);
	assert.deepEqual(shop.owned('g', 'u'), []);
	assert.equal(economy.jackpot('g'), JACKPOT_SEED);
	assert.throws(() => shop.buy('g', 'u', 'nope'), { code: 'unknown' });
	rich(economy, 2_000);
	shop.buy('g', 'u', 'collector');
	const after = economy.balance('g', 'u');
	assert.throws(() => shop.buy('g', 'u', 'collector'), { code: 'owned' });
	assert.equal(economy.balance('g', 'u'), after);
});

test('only one title is worn at a time and it must be owned', () => {
	const { economy, shop } = setup();
	rich(economy, 2_000);
	shop.buy('g', 'u', 'collector');
	shop.buy('g', 'u', 'regular');
	shop.equip('g', 'u', 'collector');
	shop.equip('g', 'u', 'regular');
	assert.equal(shop.titleOf('g', 'u').id, 'regular');
	assert.throws(() => shop.equip('g', 'u', 'fatemaster'), ShopError);
	assert.equal(shop.titleOf('g', 'u').id, 'regular');
	shop.equip('g', 'u', null);
	assert.equal(shop.titleOf('g', 'u'), null);
});

test('titles are per server', () => {
	const { economy, shop } = setup();
	rich(economy, 900);
	shop.buy('g', 'u', 'collector');
	shop.equip('g', 'u', 'collector');
	assert.equal(shop.titleOf('other', 'u'), null);
});
