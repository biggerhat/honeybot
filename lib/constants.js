// Everything tunable about the casino and trivia lives here.
module.exports = {
	CURRENCY: 'Soulstones',
	CURRENCY_EMOJI: '💎',

	// Wallets are per server.
	START_BALANCE: 100,
	DAILY_BASE: 50,
	DAILY_STREAK_STEP: 10,
	DAILY_STREAK_CAP: 7,

	// Shared per-server jackpot: reseeded after a win, fed by slots, cheat fees and the duel cut.
	JACKPOT_SEED: 100,
	JACKPOT_SLOT_RATE: 0.08,
	JACKPOT_MIN_BET: 10,
	// A Jackpot ticket plays one free spin at this bet, which must be enough to win the jackpot.
	TICKET_BET: 10,
	SLOT_REEL_DELAY_MS: 700,

	MIN_BET: 1,
	MAX_BET: 10000,

	// Cheat Fate costs this share of the bet (rounded up, minimum 1).
	CHEAT_COST_RATIO: 1,
	// Risk it: the payout is worked out from the real odds so it is worth this much less than standing, capped at the multiplier.
	RISK_EDGE: 0,
	RISK_MAX_MULTIPLIER: 25,
	// High-Low ladder: each step pays from the real odds, this much under fair, and the ladder pays out at the cap.
	HL_EDGE: 0.04,
	HL_MAX_MULTIPLIER: 25,
	// Head-to-head poker: how long both players have to draw before undecided hands stand pat.
	POKER_VERSUS_MS: 120_000,
	// Share of a duel pot that goes to the jackpot.
	DUEL_CUT: 0.05,
	DUEL_MAX_REFLIPS: 5,

	GAME_TIMEOUT_MS: 45_000,
	DUEL_ACCEPT_MS: 60_000,
	// Challenge titles: how long the holder has to answer before forfeiting, how long a new holder is safe, and each challenger's wait between challenges.
	TITLE_ACCEPT_MS: 86_400_000,
	TITLE_REMIND_BEFORE_MS: 43_200_000,
	// Title poker is played at each player's own pace: how long they have to draw before they stand pat.
	TITLE_POKER_MS: 86_400_000,
	TITLE_PROTECT_MS: 3_600_000,
	TITLE_COOLDOWN_MS: 3_600_000,
	TRIVIA_TIMEOUT_MS: 30_000,
	COOLDOWN_MS: 2_000,

	// Points = difficulty * this, plus up to TRIVIA_SPEED_BONUS for answering quickly.
	// Daily trivia: posted once a day (UTC hour, per server); a correct-answer streak adds a bonus.
	DAILY_TRIVIA_DEFAULT_HOUR: 18,
	DAILY_TRIVIA_STREAK_STEP: 5,
	DAILY_TRIVIA_STREAK_CAP: 10,

	// Community-submitted questions.
	SUBMISSION_REWARD: 250,
	SUBMISSION_MAX_PENDING: 25,

	SEASON_PRIZES: [200, 100, 50],
	SHOP_JACKPOT_SHARE: 0.5,
	SHOP_MAX_STOCK: 5,
	GIVE_DAILY_CAP: 500,
	BLURB_MAX: 100,
	WIN_LINE_MAX: 80,

	TRIVIA_POINTS_PER_DIFFICULTY: 7,
	TRIVIA_SPEED_BONUS: 5,

	// /trivia play pays at most this many correct answers per person per rolling window.
	TRIVIA_RATE_LIMIT: 10,
	TRIVIA_RATE_WINDOW_MS: 3_600_000,

	// Share of random picks (no category chosen) that go to community-submitted questions when any are available.
	TRIVIA_COMMUNITY_PERCENT: 50,

	// A question that was asked in a server can't be asked there again for this long.
	TRIVIA_QUESTION_COOLDOWN_MS: 86_400_000,

	COLORS: {
		gold: 0xd4a017,
		win: 0x2ecc71,
		lose: 0xe74c3c,
		push: 0x95a5a6,
		trivia: 0x9b59b6,
	},
};
