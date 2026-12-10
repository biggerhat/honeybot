const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { open } = require('../lib/db');
const { createEconomy } = require('../lib/economy');
const { createStakes } = require('../lib/stakes');
const { createShop } = require('../lib/shop');
const { createChallenges } = require('../lib/challenges');
const { createTitleGames } = require('../lib/titlegames');
const poker = require('../lib/titlepoker');
const {
	TITLE_PROTECT_MS, TITLE_COOLDOWN_MS, TITLE_ACCEPT_MS, TITLE_REMIND_BEFORE_MS, TITLE_POKER_MS,
} = require('../lib/constants');
const command = require('../commands/challenge');
const fights = require('../lib/titlechallenges');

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
	const titleGames = createTitleGames(db, { now });
	const fund = (id, n) => economy.adjust('g', id, n, 'test');
	return {
		db, economy, stakes, shop, challenges, titleGames, busy: new Set(), fund, advance: (ms) => { clock = new Date(clock.getTime() + ms); },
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


function run(t, { game = 'duel', bet = 100, sub = 'start' } = {}) {
	const people = { alice: person('alice'), bob: person('bob') };
	const [alice, bob] = [people.alice, people.bob];
	const table = new FakeCollector();
	const sent = [];
	const message = {
		id: 'm1', channelId: 'c', url: 'https://discord.test/m1', edit: async (p) => { sent.push(['edit', p]); },
	};
	const channel = {
		createMessageComponentCollector: () => table,
		send: async (p) => { sent.push(['send', p]); },
		messages: { fetch: async () => message },
	};
	const client = { users: { fetch: async (id) => people[id] ?? Promise.reject(new Error('unknown')) }, channels: { fetch: async () => channel } };
	const options = { title: 'champion', game };
	const replies = [];
	const interaction = {
		id: 'c1',
		guildId: 'g',
		user: bob,
		client,
		channel,
		options: { getSubcommand: () => sub, getString: (k) => options[k], getInteger: () => bet },
		reply: async (p) => { replies.push(p); return { resource: { message } }; },
	};
	const click = (user, customId) => {
		const updates = [];
		return {
			id: 'b1',
			guildId: 'g',
			user,
			customId,
			client,
			channel,
			message,
			updates,
			reply: async (p) => updates.push(p),
			update: async (p) => { updates.push(p); },
		};
	};
	const ctx = {
		economy: t.economy, stakes: t.stakes, busy: t.busy, shop: t.shop, challenges: t.challenges, titleGames: t.titleGames, db: t.db,
	};
	return {
		go: () => command.execute(interaction, ctx), ctx, client, table, sent, replies, click, alice, bob, message,
		press: async (user, action, id = 1) => {
			const c = click(user, `title:${id}:${action}`);
			await fights.handleButton(c, ctx);
			return c;
		},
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

test('starting a challenge stores it, pings the holder and stakes nothing yet', async () => {
	const t = seatedChampion();
	const before = t.economy.balance('g', 'bob');
	const r = run(t);
	await r.go();
	assert.equal(t.busy.size, 0);
	assert.equal(t.economy.balance('g', 'bob'), before);
	assert.equal(t.stakes.open().length, 0);
	const row = t.challenges.get(1);
	assert.deepEqual([row.challenger_id, row.holder_id, row.bet, row.message_id], ['bob', 'alice', 100, 'm1']);
	assert.equal(r.replies[0].content, '<@alice>');
	assert.equal(r.replies[0].components[0].components[0].data.custom_id, 'title:1:accept');
});

test('/challenge pending lists what is open for either side, with a link', async () => {
	const t = seatedChampion();
	await run(t).go();
	for (const [who, text] of [['alice', /challenges you/], ['bob', /You challenged/]]) {
		const r = run(t, { sub: 'pending' });
		const replies = [];
		await command.execute({
			guildId: 'g',
			user: person(who),
			client: { users: { fetch: async (id) => person(id) } },
			options: { getSubcommand: () => 'pending' },
			reply: async (p) => replies.push(p),
		}, r.ctx);
		assert.match(replies[0].content, text);
		assert.match(replies[0].content, /channels\/g\/c\/m1/);
	}
	const none = [];
	await command.execute({
		guildId: 'g', user: person('carol'), client: {}, options: { getSubcommand: () => 'pending' }, reply: async (p) => none.push(p),
	}, run(t).ctx);
	assert.match(none[0].content, /no open/);
});

test('the holder forfeiting by button gives the title away; strangers and the challenger cannot answer', async () => {
	const t = seatedChampion();
	const r = await run(t);
	await r.go();
	assert.match((await r.press(r.bob, 'accept')).updates[0].content, /Waiting on the holder/);
	assert.match((await r.press(person('carol'), 'decline')).updates[0].content, /not yours/);
	assert.equal(t.shop.holder('g', 'champion').userId, 'alice');
	const c = await r.press(r.alice, 'decline');
	assert.equal(t.shop.holder('g', 'champion').userId, 'bob');
	assert.equal(c.updates[0].embeds[0].data.title, 'Title forfeited');
	assert.equal(t.challenges.get(1), null);
	assert.match((await r.press(r.alice, 'decline')).updates[0].content, /already over/);
});

test('answering still works with nothing in memory: the button needs only the database row', async () => {
	const t = seatedChampion();
	await run(t).go();
	const fresh = run(t);
	const c = await fresh.press(fresh.alice, 'accept');
	assert.equal(t.busy.size, 0);
	assert.equal(t.stakes.open().length, 0);
	assert.ok(c.updates[0].embeds[0].data.title.startsWith('Title duel'));
});

test('an unanswered challenge forfeits when its day is up, and is untouched before', async () => {
	const t = seatedChampion();
	const r = run(t);
	await r.go();
	await fights.expireDue(r.client, r.ctx);
	assert.equal(t.shop.holder('g', 'champion').userId, 'alice');
	t.advance(TITLE_ACCEPT_MS);
	await fights.expireDue(r.client, r.ctx);
	assert.equal(t.shop.holder('g', 'champion').userId, 'bob');
	assert.equal(t.challenges.get(1), null);
	assert.equal(r.sent.find(([k]) => k === 'edit')[1].embeds[0].data.title, 'Title forfeited');
	assert.match(r.sent.find(([k]) => k === 'send')[1].content, /now holds/);
	await fights.expireDue(r.client, r.ctx);
	assert.equal(r.sent.filter(([k]) => k === 'edit').length, 1, 'only once');
});

test('the holder is reminded once, halfway to forfeiting', async () => {
	const t = seatedChampion();
	const r = run(t);
	await r.go();
	await fights.remindDue(r.client, r.ctx);
	assert.equal(r.sent.length, 0);
	t.advance(TITLE_ACCEPT_MS - TITLE_REMIND_BEFORE_MS);
	await fights.remindDue(r.client, r.ctx);
	await fights.remindDue(r.client, r.ctx);
	const pings = r.sent.filter(([k]) => k === 'send');
	assert.equal(pings.length, 1);
	assert.match(pings[0][1].content, /^<@alice>.*discord\.test\/m1/);
});

test('a challenge is void if the holder lost the title in the meantime', async () => {
	const t = seatedChampion();
	const r = run(t);
	await r.go();
	t.shop.transferTitle('g', 'champion', 'carol');
	t.advance(TITLE_ACCEPT_MS);
	await fights.expireDue(r.client, r.ctx);
	assert.equal(t.shop.holder('g', 'champion').userId, 'carol');
	assert.equal(r.sent.find(([k]) => k === 'edit')[1].embeds[0].data.title, 'Challenge void');
});

test('accepting stakes both sides then, and a challenger who went broke cancels it', async () => {
	const t = seatedChampion();
	const r = run(t);
	await r.go();
	t.economy.adjust('g', 'bob', -t.economy.balance('g', 'bob'), 'test');
	const c = await r.press(r.alice, 'accept');
	assert.equal(c.updates[0].embeds[0].data.title, 'Challenge cancelled');
	assert.equal(t.shop.holder('g', 'champion').userId, 'alice');
	assert.equal(t.busy.size, 0);
	assert.equal(t.stakes.open().length, 0);
});

test('a holder who cannot cover the bet can try again later; nothing is left staked', async () => {
	const t = seatedChampion();
	const r = run(t);
	await r.go();
	const keep = t.economy.balance('g', 'alice');
	t.economy.adjust('g', 'alice', -keep + 10, 'test');
	const c = await r.press(r.alice, 'accept');
	assert.match(c.updates[0].content, /only have/);
	assert.ok(t.challenges.get(1), 'still open');
	assert.equal(t.stakes.open().length, 0);
});

test('a duel decides the title: it moves only when the challenger wins, and money is conserved', async () => {
	const seen = new Set();
	for (let n = 0; n < 60 && seen.size < 2; n++) {
		const t = seatedChampion();
		const start = t.economy.balance('g', 'bob');
		const r = run(t);
		await r.go();
		const total = () => t.economy.balance('g', 'alice') + t.economy.balance('g', 'bob') + t.economy.jackpot('g');
		const before = total();
		await r.press(r.alice, 'accept');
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

function pokerPress(r, user, customId) {
	const c = r.click(user, customId);
	return poker.handleButton(c, r.ctx).then(() => c);
}

async function startPoker(t) {
	const r = run(t, { game: 'poker' });
	await r.go();
	const accept = await r.press(r.alice, 'accept');
	return { r, accept };
}

test('poker is async: accepting deals a saved game, stakes stay escrowed and nobody is locked', async () => {
	const t = seatedChampion();
	const before = t.economy.balance('g', 'bob');
	const { r, accept } = await startPoker(t);
	assert.equal(t.busy.size, 0);
	assert.equal(t.stakes.open().length, 2);
	assert.equal(t.economy.balance('g', 'bob'), before - 100);
	assert.equal(t.challenges.get(1), null);
	const game = t.titleGames.get(1);
	assert.deepEqual([game.challenger_id, game.holder_id, game.message_id], ['bob', 'alice', 'm1']);
	assert.equal(game.hands.length, 2);
	assert.equal(game.hands[0].length, 5);
	assert.equal(accept.updates[0].components[0].components[0].data.custom_id, 'tpk:1:show');
	assert.equal(t.titleGames.activeFor('g', 'champion'), true);
	assert.deepEqual(t.stakes.recover(t.titleGames.stakeIds()), [], 'a restart leaves saved games staked');
	assert.equal(t.stakes.open().length, 2);
	assert.ok(r);
});

test('each player draws on their own time, strangers cannot play, and the showdown settles once both have drawn', async () => {
	const seen = new Set();
	for (let n = 0; n < 60 && seen.size < 2; n++) {
		const t = seatedChampion();
		const { r } = await startPoker(t);
		const total = () => t.economy.balance('g', 'alice') + t.economy.balance('g', 'bob') + t.economy.jackpot('g') + t.stakes.open().reduce((a, x) => a + x.amount, 0);
		const before = total();
		assert.match((await pokerPress(r, person('carol'), 'tpk:1:show')).updates[0].content, /not yours/);
		const look = await pokerPress(r, r.bob, 'tpk:1:show');
		assert.equal(look.updates[0].components.length, 2);
		await pokerPress(r, r.bob, 'tpk:1:suggest');
		await pokerPress(r, r.bob, 'tpk:1:hold:0');
		await pokerPress(r, r.bob, 'tpk:1:draw');
		assert.match((await pokerPress(r, r.bob, 'tpk:1:draw')).updates[0].content, /already drew/);
		assert.equal(t.stakes.open().length, 2, 'still waiting on the holder');
		assert.equal(t.titleGames.get(1).drawn.join(), 'true,false');
		await pokerPress(r, r.alice, 'tpk:1:draw');
		assert.equal(t.titleGames.get(1), null);
		assert.equal(t.stakes.open().length, 0);
		assert.equal(total(), before);
		const text = r.sent.at(-1)[1].embeds[0].data.description;
		const holder = t.shop.holder('g', 'champion').userId;
		assert.equal(holder === 'bob', /takes/.test(text));
		seen.add(holder);
	}
	assert.equal(seen.size, 2);
});

test('at the deadline anyone who has not drawn stands pat and the game settles', async () => {
	const t = seatedChampion();
	const { r } = await startPoker(t);
	await poker.expireGames(r.client, r.ctx);
	assert.equal(t.stakes.open().length, 2, 'not yet');
	t.advance(TITLE_POKER_MS);
	await poker.expireGames(r.client, r.ctx);
	assert.equal(t.titleGames.get(1), null);
	assert.equal(t.stakes.open().length, 0);
	await poker.expireGames(r.client, r.ctx);
	assert.equal(r.sent.filter(([k]) => k === 'edit').length, 1);
});

test('a title that changed hands during the game stays put; a second game for the same title cannot start', async () => {
	const t = seatedChampion();
	const { r } = await startPoker(t);
	const again = run(t);
	await again.go();
	assert.equal(t.challenges.get(2), null, 'blocked while a game is open');
	t.shop.transferTitle('g', 'champion', 'carol');
	t.advance(TITLE_POKER_MS);
	await poker.expireGames(r.client, r.ctx);
	assert.equal(t.shop.holder('g', 'champion').userId, 'carol');
	assert.equal(t.stakes.open().length, 0);
});

test('refuses to start when the holder cannot cover the bet or someone is busy', async () => {
	const t = seatedChampion();
	t.economy.adjust('g', 'alice', -t.economy.balance('g', 'alice') + 50, 'test');
	let r = run(t);
	await r.go();
	assert.equal(t.challenges.get(1), null);
	t.economy.adjust('g', 'alice', 1_000, 'test');
	t.busy.add('g:alice');
	r = run(t);
	await r.go();
	assert.equal(t.challenges.get(1), null);
});
