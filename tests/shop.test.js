const test = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('../lib/db');
const { createEconomy, InsufficientFunds } = require('../lib/economy');
const { createShop, ShopError, CATALOG } = require('../lib/shop');
const inventory = require('../lib/inventory');
const { createProfiles } = require('../lib/profile');
const { JACKPOT_SEED, SHOP_MAX_STOCK, START_BALANCE, WIN_LINE_MAX } = require('../lib/constants');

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
	shop.unequip('g', 'u', 'title');
	assert.equal(shop.titleOf('g', 'u'), null);
});

test('titles are per server', () => {
	const { economy, shop } = setup();
	rich(economy, 900);
	shop.buy('g', 'u', 'collector');
	shop.equip('g', 'u', 'collector');
	assert.equal(shop.titleOf('other', 'u'), null);
});

test('each kind of cosmetic is worn independently', () => {
	const { economy, shop } = setup();
	rich(economy, 8_000);
	for (const id of ['collector', 'color-ocean', 'reels-gilded', 'back-rose']) {
		shop.buy('g', 'u', id);
		shop.equip('g', 'u', id);
	}
	shop.buy('g', 'u', 'color-crimson');
	shop.equip('g', 'u', 'color-crimson');
	const worn = shop.worn('g', 'u');
	assert.deepEqual([worn.title.id, worn.color.id, worn.reels.id, worn.cardback.id], ['collector', 'color-crimson', 'reels-gilded', 'back-rose']);
	assert.throws(() => shop.equip('g', 'u', 'shield'), { code: 'not-owned' });
});

test('consumables stack up to the limit and are used one at a time', () => {
	const { db, economy, shop } = setup();
	rich(economy, 1_000);
	for (let i = 0; i < SHOP_MAX_STOCK; i++) shop.buy('g', 'u', 'shield');
	assert.throws(() => shop.buy('g', 'u', 'shield'), { code: 'full' });
	assert.equal(shop.stock('g', 'u').shield, SHOP_MAX_STOCK);
	assert.equal(inventory.consume(db, 'g', 'u', 'shield'), true);
	assert.equal(shop.stock('g', 'u').shield, SHOP_MAX_STOCK - 1);
	assert.equal(inventory.consume(db, 'g', 'u', 'ticket'), false);
	assert.deepEqual(shop.owned('g', 'u'), []);
});

test('a streak shield saves a streak across one missed day, once', () => {
	const db = open(':memory:');
	let current = new Date('2026-12-01T12:00:00Z');
	const economy = createEconomy(db, () => current);
	const shop = createShop(db, { economy });
	economy.claimDaily('g', 'u');
	current = new Date('2026-12-02T12:00:00Z');
	assert.equal(economy.claimDaily('g', 'u').streak, 2);

	rich(economy, 500);
	shop.buy('g', 'u', 'shield');
	current = new Date('2026-12-04T12:00:00Z');
	const saved = economy.claimDaily('g', 'u');
	assert.deepEqual([saved.streak, saved.shielded], [3, true]);
	assert.equal(shop.stock('g', 'u').shield ?? 0, 0);

	current = new Date('2026-12-07T12:00:00Z');
	assert.equal(economy.claimDaily('g', 'u').streak, 1);
});

test('a shield does not cover a gap of two missed days', () => {
	const db = open(':memory:');
	let current = new Date('2026-12-01T12:00:00Z');
	const economy = createEconomy(db, () => current);
	const shop = createShop(db, { economy });
	economy.claimDaily('g', 'u');
	rich(economy, 500);
	shop.buy('g', 'u', 'shield');
	current = new Date('2026-12-05T12:00:00Z');
	const result = economy.claimDaily('g', 'u');
	assert.deepEqual([result.streak, result.shielded], [1, false]);
	assert.equal(shop.stock('g', 'u').shield, 1);
});

test('gifts move Soulstones, are ledgered both ways and are capped per day', () => {
	const { economy } = setup();
	rich(economy, 1_000);
	economy.transfer('g', 'u', 'v', 300, 500);
	assert.equal(economy.balance('g', 'v'), START_BALANCE + 300);
	assert.throws(() => economy.transfer('g', 'u', 'v', 250, 500), (err) => err.name === 'GiftLimit' && err.remaining === 200);
	economy.transfer('g', 'u', 'v', 200, 500);
	assert.throws(() => economy.transfer('g', 'u', 'u', 1, 500), RangeError);
	assert.throws(() => economy.transfer('g', 'v', 'w', 10_000, 20_000), InsufficientFunds);
});

test('profile text is trimmed, flattened and stripped of links', () => {
	const { db } = setup();
	const profiles = createProfiles(db);
	assert.equal(profiles.setBlurb('g', 'u', '  hello\n  world https://evil.example/x  '), 'hello world');
	assert.equal(profiles.get('g', 'u').blurb, 'hello world');
	assert.equal(profiles.setBlurb('g', 'u', '   '), null);
	assert.equal(profiles.setWinLine('g', 'u', 'x'.repeat(200)).length, WIN_LINE_MAX);
});

test('an admin can clear a player\'s profile text', () => {
	const { db } = setup();
	const profiles = createProfiles(db);
	profiles.setBlurb('g', 'u', 'hello');
	profiles.setWinLine('g', 'u', 'bye');
	assert.equal(profiles.clear('g', 'u'), true);
	assert.deepEqual(profiles.get('g', 'u'), { blurb: null, win_line: null, favorite_bet: null });
	assert.equal(profiles.clear('g', 'nobody'), false);
});

test('a worn color tints the card and an icon carries the outcome; without one the win/lose color stays', () => {
	const { accent, outcomeLook } = require('../lib/ui');
	const win = { color: 0x2ecc71, icon: '✅', title: 'You win' };
	assert.deepEqual(outcomeLook({}, win), { color: 0x2ecc71, title: 'You win' });
	const worn = { color: { color: 0x5ef2d6 } };
	assert.deepEqual(outcomeLook(worn, win), { color: 0x5ef2d6, title: '✅ You win' });
	assert.equal(accent(worn, 1), 0x5ef2d6);
	assert.equal(accent({}, 1), 1);
});

test('rare colors are in the shop, cost more than the basic ones and have unique ids and colors', () => {
	const colors = CATALOG.filter((i) => i.kind === 'color');
	assert.ok(colors.some((c) => c.id === 'color-brilliance'));
	assert.equal(new Set(colors.map((c) => c.color)).size, colors.length);
	const basic = Math.max(...colors.filter((c) => /crimson|ocean|emerald|violet/.test(c.id)).map((c) => c.price));
	for (const id of ['color-gold', 'color-brilliance', 'color-black-joker', 'color-red-joker']) {
		assert.ok(CATALOG.find((i) => i.id === id).price > basic, id);
	}
});

test('consumables can be bought in bulk, charged once, and respect the stock limit', () => {
	const { economy, shop } = setup();
	rich(economy, 1_000);
	const before = economy.balance('g', 'u');
	shop.buy('g', 'u', 'shield', 3);
	const price = shop.catalog.find((i) => i.id === 'shield').price;
	assert.equal(shop.stock('g', 'u').shield, 3);
	assert.equal(economy.balance('g', 'u'), before - price * 3);

	assert.throws(() => shop.buy('g', 'u', 'shield', SHOP_MAX_STOCK), { code: 'full', message: /already have 3, so you can buy 2 more/ });
	assert.equal(economy.balance('g', 'u'), before - price * 3);
	shop.buy('g', 'u', 'shield', SHOP_MAX_STOCK - 3);
	assert.equal(shop.stock('g', 'u').shield, SHOP_MAX_STOCK);
});

test('bulk orders reject bad quantities, cosmetics in bulk, and orders the player cannot afford', () => {
	const { economy, shop } = setup();
	rich(economy, 1_000);
	assert.throws(() => shop.buy('g', 'u', 'shield', 0), { code: 'quantity' });
	assert.throws(() => shop.buy('g', 'u', 'shield', 1.5), { code: 'quantity' });
	assert.throws(() => shop.buy('g', 'u', 'collector', 2), { code: 'single' });

	const broke = economy.balance('g', 'u');
	economy.adjust('g', 'u', -(broke - 100), 'test');
	assert.throws(() => shop.buy('g', 'u', 'shield', 5), InsufficientFunds);
	assert.equal(shop.stock('g', 'u').shield ?? 0, 0);
});

test('a Jackpot ticket spin is big enough to win the jackpot', () => {
	const { TICKET_BET, JACKPOT_MIN_BET } = require('../lib/constants');
	assert.ok(TICKET_BET >= JACKPOT_MIN_BET);
});

test('a retired item is hidden from the shop and cannot be bought, but holders can still see and use it', () => {
	const { db, economy, shop } = setup();
	rich(economy, 1_000);
	assert.ok(!shop.catalog.some((i) => i.id === 'ticket'));
	assert.equal(shop.find('ticket').id, 'ticket');
	assert.throws(() => shop.buy('g', 'u', 'ticket'), { code: 'retired' });

	inventory.add(db, 'g', 'u', 'ticket', 2);
	assert.equal(shop.stock('g', 'u').ticket, 2);
	assert.equal(inventory.consume(db, 'g', 'u', 'ticket'), true);
});

test('a favorite bet is saved within the game limits, survives a profile clear and can be removed', () => {
	const { db } = setup();
	const { MIN_BET, MAX_BET } = require('../lib/constants');
	const profiles = createProfiles(db);
	assert.equal(profiles.favoriteBet('g', 'u'), null);
	assert.equal(profiles.setFavoriteBet('g', 'u', 30), 30);
	assert.equal(profiles.favoriteBet('g', 'u'), 30);
	assert.equal(profiles.favoriteBet('g', 'other'), null);
	assert.equal(profiles.favoriteBet('other', 'u'), null);

	profiles.clear('g', 'u');
	assert.equal(profiles.favoriteBet('g', 'u'), 30);

	assert.equal(profiles.setFavoriteBet('g', 'u', MAX_BET + 1), null);
	assert.equal(profiles.favoriteBet('g', 'u'), null);
	assert.equal(profiles.setFavoriteBet('g', 'u', MIN_BET), MIN_BET);
	assert.equal(profiles.setFavoriteBet('g', 'u', 2.5), null);
	assert.equal(profiles.setFavoriteBet('g', 'u', null), null);
});

test('solo games use the bet given, else the favorite, else ask for one', async () => {
	const { resolveBet } = require('../lib/casino');
	const { db } = setup();
	const profiles = createProfiles(db);
	const replies = [];
	const ask = (given) => ({
		guildId: 'g', user: { id: 'u' }, options: { getInteger: () => given }, reply: async (p) => replies.push(p),
	});

	assert.equal(await resolveBet(ask(50), { profiles }), 50);
	assert.equal(await resolveBet(ask(null), { profiles }), null);
	assert.match(replies[0].content, /\/profile bet/);

	profiles.setFavoriteBet('g', 'u', 30);
	assert.equal(await resolveBet(ask(null), { profiles }), 30);
	assert.equal(await resolveBet(ask(75), { profiles }), 75);
});

test('the Witch Skin Hat title is the most expensive item in the shop and can be worn', () => {
	const { economy, shop } = setup();
	const hat = CATALOG.find((i) => i.id === 'witch-hat');
	assert.equal(hat.kind, 'title');
	assert.equal(hat.name, 'Owns a Witch Skin Hat (Probably Cursed)');
	assert.ok(CATALOG.filter((i) => i.id !== hat.id).every((i) => i.price < hat.price));

	rich(economy, hat.price);
	shop.buy('g', 'u', 'witch-hat');
	shop.equip('g', 'u', 'witch-hat');
	assert.equal(shop.titleOf('g', 'u').name, hat.name);
});

test('the Regular Human Bartender title is a pricey title below the Witch Skin Hat and can be worn', () => {
	const { economy, shop } = setup();
	const item = CATALOG.find((i) => i.id === 'bartender');
	assert.equal(item.kind, 'title');
	assert.equal(item.name, 'Regular Human Bartender');
	assert.ok(item.price > CATALOG.find((i) => i.id === 'red-joker').price);
	assert.ok(item.price < CATALOG.find((i) => i.id === 'witch-hat').price);

	rich(economy, item.price);
	shop.buy('g', 'u', 'bartender');
	shop.equip('g', 'u', 'bartender');
	assert.equal(shop.titleOf('g', 'u').name, item.name);
});
