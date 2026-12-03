const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDeck, FateDeck, shuffle } = require('../lib/deck');
const { HL_EDGE, HL_MAX_MULTIPLIER } = require('../lib/constants');
const { startCard, resolveGuess, guessOdds } = require('../lib/highlow');
const {
	HANDS, PAYTABLE, classify, evaluate, payout, suggestHold, drawHand, compareHands, versusLabel,
} = require('../lib/poker');

const red = { joker: 'red' };
const black = { joker: 'black' };
const c = (rank, suit = 'Rams') => ({ suit, rank });

function seeded(seed) {
	let s = seed;
	return (n) => {
		s = (s * 1103515245 + 12345) % 2147483648;
		return Math.floor((s / 2147483648) * n);
	};
}

test('highlow: the start card is never a joker and the jokers stay in the deck', () => {
	for (let i = 0; i < 50; i++) {
		const deck = new FateDeck();
		const card = startCard(deck);
		assert.equal(card.joker, undefined);
		assert.equal(deck.cards.length, 53);
		assert.ok(deck.cards.some((x) => x.joker === 'red') && deck.cards.some((x) => x.joker === 'black'));
	}
});

test('highlow: guesses resolve with ties losing, the Red Joker winning and the Black Joker busting', () => {
	assert.equal(resolveGuess(c(7), c(9, 'Crows'), 'higher'), 'win');
	assert.equal(resolveGuess(c(7), c(9, 'Crows'), 'lower'), 'lose');
	assert.equal(resolveGuess(c(7), c(3, 'Crows'), 'lower'), 'win');
	assert.equal(resolveGuess(c(7), c(7, 'Crows'), 'higher'), 'lose');
	assert.equal(resolveGuess(c(7), c(7, 'Crows'), 'lower'), 'lose');
	assert.equal(resolveGuess(c(7), red, 'lower'), 'win');
	assert.equal(resolveGuess(c(7), red, 'higher'), 'win');
	assert.equal(resolveGuess(c(7), black, 'lower'), 'bust');
	assert.equal(resolveGuess(c(7), black, 'higher'), 'bust');
	assert.equal(resolveGuess(red, c(3), 'lower'), 'win');
	assert.equal(resolveGuess(red, c(3), 'higher'), 'lose');
});

test('highlow: odds come from the cards left, and no step is ever worth more than the House allows', () => {
	const rng = seeded(7);
	const all = buildDeck();
	for (let n = 0; n < 400; n++) {
		const current = all.filter((x) => !x.joker)[rng(52)];
		const rest = shuffle(all.filter((x) => x !== current), rng).slice(0, 5 + rng(48));
		for (const guess of ['higher', 'lower']) {
			const odds = guessOdds(rest, current, guess);
			if (!odds) continue;
			assert.ok(odds.chance > 0 && odds.chance <= 1);
			assert.ok(odds.chance * odds.factor <= 1 + 1e-9, `${guess} ${JSON.stringify(current)}`);
			assert.ok(odds.factor >= 1);
		}
	}
	const odds = guessOdds([c(9), c(10), c(2), c(7, 'Crows')], c(7), 'higher');
	assert.equal(odds.chance, 0.5);
	assert.ok(Math.abs(odds.factor - (1 - HL_EDGE) / 0.5) < 1e-9);
	assert.equal(guessOdds([c(2), c(3)], c(7), 'higher'), null);
});

test('highlow: climbing the ladder returns under the bet however you play it', () => {
	const rng = seeded(99);
	for (const stopAfter of [1, 2, 3, 5, 8]) {
		let returned = 0;
		const rounds = 30000;
		for (let r = 0; r < rounds; r++) {
			const deck = new FateDeck(rng);
			let current = startCard(deck);
			let mult = 1;
			let alive = true;
			for (let step = 0; step < stopAfter && alive; step++) {
				const options = ['higher', 'lower'].map((g) => [g, guessOdds(deck.cards, current, g)]).filter(([, o]) => o);
				const [guess, odds] = options.sort((a, b) => b[1].chance - a[1].chance)[0];
				const next = deck.draw();
				if (resolveGuess(current, next, guess) === 'win') {
					mult = Math.min(HL_MAX_MULTIPLIER, mult * odds.factor);
					current = next;
				}
				else {
					alive = false;
				}
			}
			returned += alive ? mult : 0;
		}
		assert.ok(returned / rounds < 1, `stop after ${stopAfter}: ${returned / rounds}`);
		assert.ok(returned / rounds > (1 - HL_EDGE) ** stopAfter - 0.06, `stop after ${stopAfter}: ${returned / rounds}`);
	}
});

test('poker: hands are classified, with the Red Joker wild and the Black Joker a blank', () => {
	assert.equal(classify([c(5), c(5, 'Crows'), c(9), c(2), c(13)]), 'nothing');
	assert.equal(classify([c(11), c(11, 'Crows'), c(9), c(2), c(13)]), 'pair');
	assert.equal(classify([c(11), c(11, 'Crows'), c(9), c(9, 'Tomes'), c(13)]), 'two-pair');
	assert.equal(classify([c(4), c(4, 'Crows'), c(4, 'Masks'), c(9), c(13)]), 'three');
	assert.equal(classify([c(3), c(4, 'Crows'), c(5), c(6), c(7)]), 'straight');
	assert.equal(classify([c(1), c(4, 'Crows'), c(5), c(6), c(13)]), 'nothing');
	assert.equal(classify([c(1), c(4), c(5), c(6), c(13)]), 'flush');
	assert.equal(classify([c(2), c(2, 'Crows'), c(2, 'Masks'), c(9), c(9, 'Tomes')]), 'full-house');
	assert.equal(classify([c(8), c(8, 'Crows'), c(8, 'Masks'), c(8, 'Tomes'), c(2)]), 'four');
	assert.equal(classify([c(3), c(4), c(5), c(6), c(7)]), 'straight-flush');
	assert.equal(classify([c(9), c(10), c(11), c(12), c(13)]), 'royal');

	assert.equal(evaluate([red, c(3), c(9), c(2), c(5, 'Crows')]), 'nothing');
	assert.equal(evaluate([red, c(12), c(9), c(2), c(5, 'Crows')]), 'pair');
	assert.equal(evaluate([red, c(8), c(8, 'Crows'), c(8, 'Masks'), c(8, 'Tomes')]), 'five');
	assert.equal(evaluate([red, c(10), c(11), c(12), c(13)]), 'royal');
	assert.equal(evaluate([red, c(2), c(2, 'Crows'), c(9), c(9, 'Tomes')]), 'full-house');

	assert.equal(evaluate([black, c(10), c(11), c(12), c(13)]), 'nothing');
	assert.equal(evaluate([black, c(11), c(11, 'Crows'), c(11, 'Masks'), c(5)]), 'three');
	assert.equal(evaluate([black, red, c(11), c(11, 'Crows'), c(5)]), 'three');
});

test('poker: the table is ordered, pays a pair back as the bet and holds cards through the draw', () => {
	const order = HANDS.map((h) => PAYTABLE[h]);
	assert.deepEqual(order, [...order].sort((a, b) => a - b));
	assert.equal(payout('pair', 40), 40);
	assert.equal(payout('nothing', 40), 0);

	const deck = { draw: () => c(1, 'Tomes') };
	const hand = [c(2), c(3), c(4), c(5), c(6)];
	assert.deepEqual(drawHand(deck, hand, [true, false, true, false, true]), [c(2), c(1, 'Tomes'), c(4), c(1, 'Tomes'), c(6)]);
	assert.deepEqual(drawHand(deck, hand, [true, true, true, true, true]), hand);

	assert.deepEqual(suggestHold([c(2), c(3), c(4), c(5), c(6)]), [true, true, true, true, true]);
	assert.deepEqual(suggestHold([c(7), c(7, 'Crows'), c(2), c(9, 'Masks'), c(13, 'Tomes')]), [true, true, false, false, false]);
	assert.deepEqual(suggestHold([c(1), c(2, 'Crows'), c(4, 'Masks'), c(6, 'Tomes'), c(8)]), [false, false, false, false, false]);
});

test('poker: the House keeps an edge, even holding the cards the game itself suggests', () => {
	const rng = seeded(2026);
	let returned = 0;
	const hands = 120000;
	for (let i = 0; i < hands; i++) {
		const deck = new FateDeck(rng);
		const hand = Array.from({ length: 5 }, () => deck.draw());
		returned += PAYTABLE[evaluate(drawHand(deck, hand, suggestHold(hand)))];
	}
	const rtp = returned / hands;
	assert.ok(rtp < 0.97, `return was ${rtp}`);
	assert.ok(rtp > 0.85, `return was ${rtp}`);
});

test('poker head to head: higher categories win, then the tiebreakers, and identical hands tie', () => {
	const pairOf = (r, ...rest) => [c(r), c(r, 'Crows'), ...rest];
	const lowPair = pairOf(3, c(9), c(2), c(13, 'Tomes'));
	const highCard = [c(1), c(4, 'Crows'), c(9, 'Masks'), c(2, 'Tomes'), c(13)];
	assert.ok(compareHands(lowPair, highCard) > 0, 'any pair beats a high card');
	assert.ok(compareHands(highCard, lowPair) < 0);

	assert.ok(compareHands(pairOf(9, c(4), c(2), c(1, 'Tomes')), pairOf(8, c(13), c(12), c(11, 'Tomes'))) > 0, 'higher pair wins');
	assert.ok(compareHands(pairOf(9, c(4), c(2), c(13, 'Tomes')), [c(9, 'Masks'), c(9, 'Tomes'), c(4, 'Crows'), c(2, 'Masks'), c(12, 'Tomes')]) > 0, 'kicker decides');
	assert.equal(compareHands(pairOf(9, c(4), c(2), c(13, 'Tomes')), [c(9, 'Masks'), c(9, 'Tomes'), c(4, 'Crows'), c(2, 'Masks'), c(13, 'Masks')]), 0);

	const trips = [c(5), c(5, 'Crows'), c(5, 'Masks'), c(2), c(9, 'Tomes')];
	const twoPair = [c(13), c(13, 'Crows'), c(12), c(12, 'Crows'), c(11, 'Tomes')];
	assert.ok(compareHands(trips, twoPair) > 0);
	assert.ok(compareHands([c(3), c(4), c(5), c(6), c(7)], [c(2), c(2, 'Crows'), c(2, 'Masks'), c(9), c(9, 'Tomes')]) > 0, 'straight flush beats a full house');
	assert.ok(compareHands([c(4), c(5, 'Crows'), c(6), c(7), c(8)], [c(3), c(4, 'Crows'), c(5), c(6), c(7)]) > 0, 'higher straight wins');

	assert.ok(compareHands([red, c(4), c(5), c(9), c(2, 'Crows')], [c(8), c(8, 'Crows'), c(3), c(2), c(1, 'Tomes')]) > 0, 'a wild pair of 9s beats a pair of 8s');
	assert.ok(compareHands([black, c(10), c(11), c(12), c(13)], [c(1), c(1, 'Crows'), c(3), c(5), c(9, 'Tomes')]) < 0);
	assert.equal(compareHands(highCard, [...highCard].reverse()), 0);

	assert.equal(versusLabel(lowPair), 'Pair');
	assert.equal(versusLabel(highCard), 'High card');
});
