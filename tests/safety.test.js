const test = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('../lib/db');
const { createEconomy, InsufficientFunds } = require('../lib/economy');
const { createStakes } = require('../lib/stakes');
const { createSettings } = require('../lib/settings');
const { createSeasons, weekStart } = require('../lib/seasons');
const { createStats } = require('../lib/stats');
const { createAlerts } = require('../lib/alerts');
const { START_BALANCE, SEASON_PRIZES } = require('../lib/constants');

function setup(start = '2026-12-09T12:00:00Z') {
	let current = new Date(start);
	const db = open(':memory:');
	const economy = createEconomy(db, () => current);
	return {
		db, economy,
		stakes: createStakes(db, economy, () => current),
		seasons: createSeasons(db, economy, () => current),
		setNow: (iso) => (current = new Date(iso)),
	};
}

test('a settled stake pays once; an unfinished one is refunded on restart', () => {
	const { economy, stakes } = setup();
	const won = stakes.take('g', 'a', 40, 'slots:bet');
	assert.equal(economy.balance('g', 'a'), START_BALANCE - 40);
	assert.equal(stakes.settle(won, 100, 'slots:win'), true);
	assert.equal(stakes.settle(won, 100, 'slots:win'), false);
	assert.equal(economy.balance('g', 'a'), START_BALANCE + 60);

	stakes.take('g', 'b', 30, 'blackjack:bet');
	const unfinished = stakes.take('g', 'b', 20, 'flip:bet');
	assert.equal(economy.balance('g', 'b'), START_BALANCE - 50);
	assert.equal(stakes.recover().length, 2);
	assert.equal(economy.balance('g', 'b'), START_BALANCE);
	assert.equal(stakes.open().length, 0);
	assert.equal(stakes.settle(unfinished, 99, 'flip:win'), false);
	assert.equal(economy.balance('g', 'b'), START_BALANCE);
});

test('a stake that cannot be covered records nothing, and a top-up is refunded too', () => {
	const { economy, stakes } = setup();
	assert.throws(() => stakes.take('g', 'a', START_BALANCE + 1, 'slots:bet'), InsufficientFunds);
	assert.equal(stakes.open().length, 0);

	const id = stakes.take('g', 'a', 40, 'blackjack:bet');
	stakes.topUp(id, 40, 'blackjack:double');
	assert.equal(economy.balance('g', 'a'), START_BALANCE - 80);
	stakes.recover();
	assert.equal(economy.balance('g', 'a'), START_BALANCE);
});

test('the casino channel is per server and can be cleared', () => {
	const { db } = setup();
	const settings = createSettings(db);
	assert.equal(settings.casinoChannel('g'), null);
	settings.setCasinoChannel('g', 'chan');
	assert.equal(settings.casinoChannel('g'), 'chan');
	assert.equal(settings.casinoChannel('other'), null);
	settings.setCasinoChannel('g', null);
	assert.equal(settings.casinoChannel('g'), null);
});

test('weeks start on Monday 00:00 UTC', () => {
	assert.equal(weekStart(new Date('2026-12-09T12:00:00Z')).toISOString(), '2026-12-07T00:00:00.000Z');
	assert.equal(weekStart(new Date('2026-12-07T00:00:00Z')).toISOString(), '2026-12-07T00:00:00.000Z');
	assert.equal(weekStart(new Date('2026-12-13T23:59:00Z')).toISOString(), '2026-12-07T00:00:00.000Z');
});

test('weekly standings count winnings but not gifts, shop spending or the welcome grant', () => {
	const { economy, seasons, setNow } = setup('2026-12-08T10:00:00Z');
	economy.adjust('g', 'a', 300, 'slots:win');
	economy.adjust('g', 'b', 100, 'trivia');
	economy.adjust('g', 'b', -40, 'slots:bet');
	economy.adjust('g', 'c', 900, 'gift:in:x');
	economy.adjust('g', 'a', -50, 'shop:collector');
	setNow('2026-12-09T10:00:00Z');
	const board = seasons.current('g');
	assert.deepEqual(board.map((r) => [r.user_id, r.net]), [['a', 300], ['b', 60]]);
});

test('last week\'s prizes are paid once, to the top earners, only for servers with a channel', () => {
	const { db, economy, seasons, setNow } = setup('2026-12-08T10:00:00Z');
	createSettings(db).setCasinoChannel('g', 'chan');
	economy.adjust('g', 'a', 500, 'slots:win');
	economy.adjust('g', 'b', 300, 'slots:win');
	economy.adjust('g', 'c', 100, 'slots:win');
	economy.adjust('g', 'd', 50, 'slots:win');

	assert.equal(seasons.due().length, 1);
	setNow('2026-12-14T00:05:00Z');
	assert.equal(seasons.due().length, 1);
	const winners = seasons.close('g');
	assert.deepEqual(winners.map((w) => [w.user_id, w.prize]), [['a', SEASON_PRIZES[0]], ['b', SEASON_PRIZES[1]], ['c', SEASON_PRIZES[2]]]);
	assert.equal(economy.balance('g', 'a'), START_BALANCE + 500 + SEASON_PRIZES[0]);
	assert.equal(economy.balance('g', 'd'), START_BALANCE + 50);
	assert.equal(seasons.due().length, 0);

	setNow('2026-12-21T00:05:00Z');
	assert.equal(seasons.due().length, 1);
	assert.deepEqual(seasons.close('g'), []);
});

test('stats add up wagers, returns and the biggest win per game from the ledger', () => {
	const { db, economy, stakes } = setup();
	const stats = createStats(db);
	stakes.settle(stakes.take('g', 'u', 50, 'slots:bet'), 0, 'slots:win');
	stakes.settle(stakes.take('g', 'u', 50, 'slots:bet'), 200, 'slots:win');
	stakes.settle(stakes.take('g', 'u', 100, 'blackjack:bet'), 250, 'blackjack:blackjack');
	economy.adjust('g', 'u', 400, 'jackpot');
	economy.adjust('g', 'u', 90, 'trivia');

	const record = stats.player('g', 'u');
	const slots = record.games.find((g) => g.game === 'slots');
	assert.deepEqual([slots.rounds, slots.wagered, slots.returned, slots.best], [2, 100, 600, 400]);
	assert.deepEqual([record.rounds, record.wagered, record.returned], [3, 200, 850]);
	assert.deepEqual(record.best, { amount: 400, game: 'slots' });
	assert.equal(record.jackpots, 1);
	assert.equal(stats.player('g', 'nobody').best, null);
});

test('alerts do nothing without a channel and are rate limited per topic', async () => {
	const sent = [];
	const client = { channels: { fetch: async () => ({ send: async (m) => sent.push(m) }) } };
	let clock = 1_000_000;
	assert.equal(await createAlerts(client, undefined).error('x', new Error('boom')), false);

	const alerts = createAlerts(client, 'chan', () => clock);
	assert.equal(await alerts.error('/slots', new Error('boom')), true);
	assert.equal(await alerts.error('/slots', new Error('boom')), false);
	assert.equal(await alerts.error('/flip', new Error('boom')), true);
	clock += 61_000;
	assert.equal(await alerts.error('/slots', new Error('boom')), true);
	assert.equal(sent.length, 3);
});
