const { cardValue } = require('./deck');

// Five-card draw poker on the Fate deck: ranks 1 to 13 in four suits, the Red Joker is wild and the Black Joker is
// a blank (it never pairs, never makes a straight or a flush). One draw, then the hand is paid by the table below.

const HANDS = ['nothing', 'pair', 'two-pair', 'three', 'straight', 'flush', 'full-house', 'four', 'straight-flush', 'five', 'royal'];

const LABELS = {
	nothing: 'Nothing',
	pair: 'Pair of 11s or better',
	'two-pair': 'Two pair',
	three: 'Three of a kind',
	straight: 'Straight',
	flush: 'Flush',
	'full-house': 'Full house',
	four: 'Four of a kind',
	'straight-flush': 'Straight flush',
	five: 'Five of a kind',
	royal: 'Royal Fate (9 to 13 straight flush)',
};

/** Total paid per 1 bet, including the stake (a pair pays 1, so the bet is returned). */
const PAYTABLE = {
	nothing: 0,
	pair: 1,
	'two-pair': 2,
	three: 2,
	straight: 3,
	flush: 4,
	'full-house': 5,
	four: 10,
	'straight-flush': 25,
	five: 50,
	royal: 100,
};

const MIN_PAIR_RANK = 11;

const isWild = (card) => card.joker === 'red';
const isBlank = (card) => card.joker === 'black';

/** The category of five concrete cards (no wild). A blank counts as a card that fits nothing. `minPair` is the lowest pair that counts. */
function classify(cards, minPair = MIN_PAIR_RANK) {
	const ranks = cards.map((c) => (isBlank(c) ? null : c.rank));
	const counts = new Map();
	for (const r of ranks) if (r !== null) counts.set(r, (counts.get(r) ?? 0) + 1);
	const groups = [...counts.values()].sort((a, b) => b - a);

	const clean = !cards.some(isBlank);
	const flush = clean && new Set(cards.map((c) => c.suit)).size === 1;
	const sorted = ranks.filter((r) => r !== null).sort((a, b) => a - b);
	const straight = clean && new Set(sorted).size === 5 && sorted[4] - sorted[0] === 4;

	if (groups[0] === 5) return 'five';
	if (flush && straight) return sorted[0] === 9 ? 'royal' : 'straight-flush';
	if (groups[0] === 4) return 'four';
	if (groups[0] === 3 && groups[1] === 2) return 'full-house';
	if (flush) return 'flush';
	if (straight) return 'straight';
	if (groups[0] === 3) return 'three';
	if (groups[0] === 2 && groups[1] === 2) return 'two-pair';
	if (groups[0] === 2) {
		const [paired] = [...counts.entries()].find(([, n]) => n === 2);
		return paired >= minPair ? 'pair' : 'nothing';
	}
	return 'nothing';
}

const SUITS = ['Rams', 'Crows', 'Masks', 'Tomes'];

/** The best category of a five-card hand; the Red Joker becomes whichever card helps most. */
function evaluate(cards) {
	const wildAt = cards.findIndex(isWild);
	if (wildAt === -1) return classify(cards);
	let best = 'nothing';
	for (const suit of SUITS) {
		for (let rank = 1; rank <= 13; rank++) {
			const trial = cards.map((c, i) => (i === wildAt ? { suit, rank } : c));
			const hand = classify(trial);
			if (HANDS.indexOf(hand) > HANDS.indexOf(best)) best = hand;
		}
	}
	return best;
}

const payout = (hand, bet) => PAYTABLE[hand] * bet;

/** Ranks of a concrete hand, most numerous group first and highest first within a group: the tiebreaker order. */
function tiebreak(cards) {
	const counts = new Map();
	for (const c of cards) if (!isBlank(c)) counts.set(c.rank, (counts.get(c.rank) ?? 0) + 1);
	return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]).map(([rank]) => rank);
}

const compareScores = (a, b) => {
	for (let i = 0; i < Math.max(a.length, b.length); i++) {
		const d = (a[i] ?? 0) - (b[i] ?? 0);
		if (d !== 0) return d;
	}
	return 0;
};

/** For head-to-head play: [category, ...tiebreak ranks], where any pair counts and the Red Joker becomes the best card. */
function score(cards) {
	const wildAt = cards.findIndex(isWild);
	const one = (hand) => [HANDS.indexOf(classify(hand, 0)), ...tiebreak(hand)];
	if (wildAt === -1) return one(cards);
	let best = null;
	for (const suit of SUITS) {
		for (let rank = 1; rank <= 13; rank++) {
			const trial = one(cards.map((c, i) => (i === wildAt ? { suit, rank } : c)));
			if (best === null || compareScores(trial, best) > 0) best = trial;
		}
	}
	return best;
}

/** Positive when hand `a` beats hand `b`, negative when it loses, 0 for a tie. */
const compareHands = (a, b) => compareScores(score(a), score(b));

/** 'High card' and 'Pair' for head-to-head play, where any pair counts. */
const versusLabel = (cards) => {
	const hand = HANDS[score(cards)[0]];
	if (hand === 'nothing') return 'High card';
	return hand === 'pair' ? 'Pair' : LABELS[hand];
};

/** Which positions of a dealt hand to keep, by simple video-poker priorities (it is a suggestion, not perfect play). */
function suggestHold(cards) {
	const made = evaluate(cards);
	if (HANDS.indexOf(made) >= HANDS.indexOf('straight')) return cards.map(() => true);

	const keep = cards.map(isWild);
	const byRank = new Map();
	cards.forEach((c, i) => {
		if (c.rank === undefined) return;
		if (!byRank.has(c.rank)) byRank.set(c.rank, []);
		byRank.get(c.rank).push(i);
	});
	const groups = [...byRank.values()].sort((a, b) => b.length - a.length);
	const wild = keep.some(Boolean);

	if (made === 'three' || made === 'two-pair') {
		for (const g of groups) if (g.length >= 2) g.forEach((i) => { keep[i] = true; });
		return keep;
	}
	const pairs = groups.filter((g) => g.length >= 2);
	if (pairs.length > 0) {
		pairs[0].forEach((i) => { keep[i] = true; });
		return keep;
	}
	if (wild) {
		const high = cards.map((c, i) => [c.rank ?? 0, i]).sort((a, b) => b[0] - a[0])[0];
		if (high[0] >= MIN_PAIR_RANK) keep[high[1]] = true;
		return keep;
	}
	for (const suit of SUITS) {
		const same = cards.map((c, i) => [c.suit, i]).filter(([s]) => s === suit).map(([, i]) => i);
		if (same.length >= 4) {
			same.forEach((i) => { keep[i] = true; });
			return keep;
		}
	}
	cards.forEach((c, i) => {
		if (c.rank !== undefined && c.rank >= MIN_PAIR_RANK) keep[i] = true;
	});
	return keep;
}

/** Deals five cards, redraws the ones not held and returns the final hand. */
function drawHand(deck, hand, held) {
	return hand.map((card, i) => (held[i] ? card : deck.draw()));
}

module.exports = {
	HANDS, LABELS, PAYTABLE, evaluate, classify, payout, suggestHold, drawHand, cardValue, score, compareHands, versusLabel,
};
