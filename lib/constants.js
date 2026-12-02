// Everything tunable about the casino and trivia lives here.
module.exports = {
	CURRENCY: 'Soulstones',
	CURRENCY_EMOJI: '💎',

	// Wallets are per server.
	START_BALANCE: 100,
	DAILY_BASE: 50,
	DAILY_STREAK_STEP: 10,
	DAILY_STREAK_CAP: 7,

	MIN_BET: 1,
	MAX_BET: 10000,

	// Cheat Fate costs this share of the bet (rounded up, minimum 1).
	CHEAT_COST_RATIO: 0.5,
	// Share of a duel pot that is burned (a Soulstone sink).
	DUEL_CUT: 0.05,
	DUEL_MAX_REFLIPS: 5,

	GAME_TIMEOUT_MS: 45_000,
	DUEL_ACCEPT_MS: 60_000,
	TRIVIA_TIMEOUT_MS: 30_000,
	COOLDOWN_MS: 2_000,

	// Points = difficulty * this, plus up to TRIVIA_SPEED_BONUS for answering quickly.
	TRIVIA_POINTS_PER_DIFFICULTY: 10,
	TRIVIA_SPEED_BONUS: 5,

	COLORS: {
		gold: 0xd4a017,
		win: 0x2ecc71,
		lose: 0xe74c3c,
		push: 0x95a5a6,
		trivia: 0x9b59b6,
	},
};
