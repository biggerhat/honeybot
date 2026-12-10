const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { open } = require('../lib/db');
const { createEconomy } = require('../lib/economy');
const { createStakes } = require('../lib/stakes');
const { createShop } = require('../lib/shop');
const { createChallenges } = require('../lib/challenges');
const { TITLE_PROTECT_MS, TITLE_COOLDOWN_MS } = require('../lib/constants');
const command = require('../commands/challenge');

class FakeCollector extends EventEmitter {
	stop(reason) {
		this.emit('end', [], reason);
	}
}

const person = (id) => ({
	id, bot: false, displayName: id, toString: () => `<@${id}>`,
});

function setup() {
	let clock = new Date('2026-01-01T00:00:00Z');
	const now = () => clock;
	const db = open(':memory:');
	const economy = createEconomy(db);
	const stakes = createStakes(db, economy);
	const shop = createShop(db, { economy, now });
	const challenges = createChallenges(db, { shop, now });
	const fund = (id, n) => economy.adjust('g', id, n, 'test');
	return {
		db, economy, stakes, shop, challenges, busy: new Set(), fund, advance: (ms) => { clock = new Date(clock.getTime() + ms); },
	};
}

test('a challenge title has one holder: the first buyer gets it and nobody else can buy it', () => {
	const t = setup();
	t.fund('alice', 30_000);
	t.fund('bob', 30_000);
	t.shop.buy('g', 'alice', 'champion');
	assert.equal(t.shop.holder('g', 'champion').userId, 'alice');
	assert.throws(() => t.shop.buy('g', 'bob', 'champion'), { code: 'held' });
	assert.equal(t.shop.holder('h', 'champion'), null, 'servers are independent');
});

test('transferTitle moves the title and wears it, replacing the winner\'s old title', () => {
	const t = setup();
	t.fund('alice', 30_000);
	t.fund('bob', 30_000);
	t.shop.buy('g', 'alice', 'champion');
	t.shop.buy('g', 'bob', 'collector');
	assert.equal(t.shop.transferTitle('g', 'champion', 'bob'), true);
	assert.equal(t.shop.holder('g', 'champion').userId, 'bob');
	assert.equal(t.shop.titleOf('g', 'bob').id, 'champion');
	assert.equal(t.shop.titleOf('g', 'alice'), null);
	assert.deepEqual(t.shop.owned('g', 'alice'), []);
	assert.ok(t.shop.owned('g', 'bob').includes('collector'));
	assert.equal(t.shop.transferTitle('g', 'champion', 'bob'), false);
	assert.throws(() => t.shop.transferTitle('g', 'collector', 'bob'), { code: 'unknown' });
});

test('challenge checks: vacant, self, new-holder protection and the challenger cooldown', () => {
	const t = setup();
	assert.equal(t.challenges.check('g', 'champion', 'bob').ok, false);
	t.fund('alice', 30_000);
	t.shop.buy('g', 'alice', 'champion');
	assert.match(t.challenges.check('g', 'champion', 'alice').reason, /already hold/);
	assert.match(t.challenges.check('g', 'champion', 'bob').reason, /protected/);
	t.advance(TITLE_PROTECT_MS);
	assert.deepEqual(t.challenges.check('g', 'champion', 'bob'), { ok: true, holderId: 'alice' });
	t.challenges.record('g', 'champion', 'bob', 'alice', 'duel');
	assert.match(t.challenges.check('g', 'champion', 'bob').reason, /again/);
	assert.equal(t.challenges.check('g', 'champion', 'carol').ok, true);
	t.advance(TITLE_COOLDOWN_MS);
	assert.equal(t.challenges.check('g', 'champion', 'bob').ok, true);
});

function run(t, { game = 'duel', bet = 100, rig } = {}) {
	const [alice, bob] = [person('alice'), person('bob')];
	const collector = new FakeCollector();
	const table = new FakeCollector();
	const edits = [];
	const message = {
		createMessageComponentCollector: () => collector,
		edit: async (p) => { edits.push(p); },
	};
	const options = { title: 'champion', game };
	const interaction = {
		id: 'c1',
		guildId: 'g',
		user: bob,
		client: { users: { fetch: async () => alice } },
		channel: { createMessageComponentCollector: () => table },
		options: {
			getString: (k) => options[k],
			getInteger: () => bet,
		},
		reply: async (p) => { edits.push(p); return { resource: { message } }; },
	};
	const click = (user, customId) => {
		const updates = [];
		return {
			user, customId, updates, reply: async (p) => updates.push(p), update: async (p) => { updates.push(p); edits.push(p); },
		};
	};
	const ctx = {
		economy: t.economy, stakes: t.stakes, busy: t.busy, shop: t.shop, challenges: t.challenges,
	};
	return {
		go: () => command.execute(interaction, ctx), collector, table, edits, click, alice, bob, rig,
	};
}

function seatedChampion() {
	const t = setup();
	t.fund('alice', 30_000);
	t.fund('bob', 1_000);
	t.shop.buy('g', 'alice', 'champion');
	t.advance(TITLE_PROTECT_MS);
	return t;
}

test('the holder declining forfeits the title and refunds the challenger', async () => {
	const t = seatedChampion();
	const before = t.economy.balance('g', 'bob');
	const r = run(t);
	await r.go();
	assert.equal(t.busy.size, 0, 'nobody is locked while the holder decides');
	assert.equal(t.economy.balance('g', 'bob'), before, 'nothing is staked until the holder accepts');
	r.collector.emit('collect', r.click(r.alice, 'title:decline'));
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(t.shop.holder('g', 'champion').userId, 'bob');
	assert.equal(t.economy.balance('g', 'bob'), before);
	assert.equal(t.busy.size, 0);
	assert.equal(t.stakes.open().length, 0);
});

test('an unanswered challenge expires into a forfeit', async () => {
	const t = seatedChampion();
	const r = run(t);
	await r.go();
	r.collector.stop('time');
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(t.shop.holder('g', 'champion').userId, 'bob');
	assert.equal(t.busy.size, 0);
	assert.equal(t.stakes.open().length, 0);
});

test('a duel decides the title: it moves only when the challenger wins, and money is conserved', async () => {
	const seen = new Set();
	for (let n = 0; n < 40 && seen.size < 2; n++) {
		const t = seatedChampion();
		const start = t.economy.balance('g', 'bob');
		const r = run(t);
		await r.go();
		const total = () => t.economy.balance('g', 'alice') + t.economy.balance('g', 'bob') + t.economy.jackpot('g');
		const before = total();
		r.collector.emit('collect', r.click(r.alice, 'title:accept'));
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal(t.busy.size, 0);
		assert.equal(t.stakes.open().length, 0);
		assert.equal(total(), before);
		const holder = t.shop.holder('g', 'champion').userId;
		const bobWon = t.economy.balance('g', 'bob') > start;
		const draw = t.economy.balance('g', 'bob') === start;
		assert.equal(holder, bobWon ? 'bob' : 'alice');
		if (!draw) seen.add(holder);
	}
	assert.equal(seen.size, 2, 'both outcomes occur');
});

test('refuses when the holder cannot cover the bet or someone is busy', async () => {
	const t = seatedChampion();
	t.economy.adjust('g', 'alice', -t.economy.balance('g', 'alice') + 50, 'test');
	let r = run(t);
	await r.go();
	assert.equal(t.busy.size, 0);
	assert.equal(t.stakes.open().length, 0);
	t.economy.adjust('g', 'alice', 1_000, 'test');
	t.busy.add('g:alice');
	r = run(t);
	await r.go();
	assert.equal(t.stakes.open().length, 0);
});

test('a poker challenge settles through the table and only a challenger win moves the title', async () => {
	const seen = new Set();
	for (let n = 0; n < 60 && seen.size < 2; n++) {
		const t = seatedChampion();
		const r = run(t, { game: 'poker' });
		await r.go();
		r.collector.emit('collect', r.click(r.alice, 'title:accept'));
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal(t.busy.size, 2, 'still locked while they play');
		r.table.emit('collect', r.click(r.alice, 'pkv:c1:draw'));
		r.table.emit('collect', r.click(r.bob, 'pkv:c1:draw'));
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal(t.busy.size, 0);
		assert.equal(t.stakes.open().length, 0);
		const text = r.edits.at(-1).embeds[0].data.description;
		const holder = t.shop.holder('g', 'champion').userId;
		assert.equal(holder === 'bob', /takes/.test(text));
		seen.add(holder);
	}
	assert.equal(seen.size, 2);
});

test('a pending challenge is void if the holder lost the title in the meantime', async () => {
	const t = seatedChampion();
	const r = run(t);
	await r.go();
	t.shop.transferTitle('g', 'champion', 'carol');
	r.collector.stop('time');
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(t.shop.holder('g', 'champion').userId, 'carol');
	assert.equal(r.edits.at(-1).embeds[0].data.title, 'Challenge void');
});

test('accepting stakes both sides then, and a challenger who went broke cancels it', async () => {
	const t = seatedChampion();
	const r = run(t);
	await r.go();
	t.economy.adjust('g', 'bob', -t.economy.balance('g', 'bob'), 'test');
	r.collector.emit('collect', r.click(r.alice, 'title:accept'));
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(t.shop.holder('g', 'champion').userId, 'alice');
	assert.equal(t.busy.size, 0);
	assert.equal(t.stakes.open().length, 0);
});
