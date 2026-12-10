const {
	START_BALANCE, DAILY_BASE, MIN_BET, MAX_BET, JACKPOT_MIN_BET, CHEAT_COST_RATIO, DUEL_CUT, GIVE_DAILY_CAP,
	SUBMISSION_REWARD, SEASON_PRIZES, SHOP_MAX_STOCK, TRIVIA_RATE_LIMIT, TRIVIA_RATE_WINDOW_MS, HL_MAX_MULTIPLIER,
} = require('./constants');

const REPO = 'https://github.com/biggerhat/honeybot';
const pct = (n) => `${Math.round(n * 100)}%`;

/**
 * Player help, one page per topic. A test checks every slash command is mentioned somewhere here,
 * so add a line when you add a command.
 */
const TOPICS = [
	{
		id: 'start',
		label: 'Getting started',
		emoji: '🍯',
		text: [
			'Welcome to the **Honeypot Casino**. Soulstones are play money: you can\'t buy them or cash them out.',
			`You start with **${START_BALANCE}**. Claim **${DAILY_BASE}+** every day with \`/daily\` (consecutive days build a streak bonus).`,
			'Earn more by winning games and answering trivia, then spend it in the shop.',
			'`/balance` shows your wallet and rank. `/stats` shows your record. `/leaderboard` shows the richest players; add `weekly:true` for this week\'s top earners.',
			`\`/give\` gifts Soulstones to someone (up to ${GIVE_DAILY_CAP} a day).`,
			'`/profile blurb` adds a line to your `/balance`, and `/profile show` posts a card with your title, color, wallet and look. `/profile bet` saves a **favorite bet**: leave the bet out of `/slots`, `/blackjack`, `/flip`, `/highlow` or solo `/poker` and it\'s used for you.',
		],
	},
	{
		id: 'casino',
		label: 'Casino games',
		emoji: '🎰',
		text: [
			`Bets run from ${MIN_BET} to ${MAX_BET.toLocaleString('en-US')} Soulstones. Games use the Malifaux **Fate deck**: the Red Joker is the best card, the Black Joker the worst.`,
			`**/slots** spins three reels. A pair pays a little, three of a kind a lot, and three Red Jokers on a bet of ${JACKPOT_MIN_BET}+ wins the whole server **jackpot**. \`/jackpot\` shows the pot and the pay table.`,
			'**/blackjack** is blackjack on the Fate deck: Hit, Stand or Double; blackjack pays 3:2. A 1 counts as 1 or 11, cards 11 to 13 count as 10, the Red Joker is a wild 1 (not an automatic win), and the Black Joker busts whoever draws it, the dealer included.',
			`**/flip** (Cheat Fate): beat the House's card (the House wins ties). Pay ${pct(CHEAT_COST_RATIO)} of your bet to flip a second card and keep the better one, or, while you're ahead, **Risk it** for the same price: you flip a new card and win a bigger payout (the button shows your net win and loss, and it is fair odds: no better or worse than standing on average) if it matches or beats the House's card, but lose everything if it doesn't. One extra flip per hand. Whoever flips the Black Joker loses on the spot.`,
			`**/highlow** is a ladder: a card shows, call the next one higher or lower, and every right call multiplies your bet (the button shows how much). Cash out any time, or keep climbing, but a wrong call loses it all. A tied rank loses, the Red Joker is always a right call, and the Black Joker busts you. It stops paying at ${HL_MAX_MULTIPLIER}x.`,
			'**/poker** is five-card draw on the Fate deck: toggle the cards you want to hold, Draw once, and the final hand is paid from the table on the card (a pair of 11s or better returns your bet). The Red Joker is wild, the Black Joker is a blank, and **Suggest holds** picks for you. Add `opponent` to play head to head: you both ante the bet, each sees only your own cards (press **Look at your hand**), you draw once, and the better hand takes the pot, with a tie returning both stakes and a small cut feeding the jackpot. Both hands come from one shared deck.',
			'**/challenge start** goes after a challenge title (only one player per server can hold each, see `/shop list`): pick the title, a game (Fate duel or head-to-head poker) and a bet. The holder has a day to defend (stakes are only taken once they accept), and declining or not answering forfeits the title. Beat them and the title is yours; a tie leaves it with them. A new holder is safe for an hour, and you can challenge for the same title once an hour. The holder is pinged, reminded halfway through the day, and can find their open challenges with `/challenge pending`; challenges survive bot restarts. Title poker is played at your own pace: after the holder defends, each of you presses **Look at your hand** and draws whenever you like within a day (anyone who has not drawn by then stands pat), so you never need to be online together. The stakes stay held until the showdown.',
			`**/duel** challenges another player: highest card takes the pot, and ${pct(DUEL_CUT)} feeds the jackpot. Ties re-flip.`,
			'You can play one game at a time. Your bet is held safely while you play, and refunded if the bot restarts mid-game.',
		],
	},
	{
		id: 'trivia',
		label: 'Trivia',
		emoji: '🧠',
		text: [
			'**/trivia play** asks a Malifaux question anyone can answer for 30 seconds. Harder and faster answers earn more points and Soulstones; pick a category or leave it random. A question won\'t be asked again in the same server for 24 hours.',
			`Correct answers pay out ${TRIVIA_RATE_LIMIT} times per ${TRIVIA_RATE_WINDOW_MS / 3_600_000} hour(s); after that you can still play, but it won't pay until the limit resets.`,
			'If your server has a daily question, it\'s posted once a day with answer buttons. You get **one try**, and answering correctly on consecutive days builds a **streak bonus**.',
			'**/trivia fifty** (a shop item) hides two wrong answers on today\'s daily question for half points.',
			`**/trivia submit** suggests a new question, with an optional difficulty from 1 (easy) to 3 (hard) that sets how much it pays when played. If an admin approves it, you earn **${SUBMISSION_REWARD}** Soulstones. Community questions come up in about half of random rounds.`,
			'`/trivia stats` and `/trivia leaderboard` show records.',
		],
	},
	{
		id: 'shop',
		label: 'Shop',
		emoji: '🛒',
		text: [
			'**/shop list** shows what\'s for sale. `/shop buy` purchases it (consumables take a `quantity`) and `/shop mine` shows what you own. Half of everything spent feeds the jackpot.',
			'**Cosmetics** (`/shop equip`, `/shop unequip`): titles beside your name, embed colors (they tint your game cards, `/profile show` and `/stats`; if you top the leaderboard, its stripe too), slot reel themes and blackjack card backs.',
			'**Victory line**: unlock it, then set it with `/profile winline`. It\'s shouted when you win big on slots.',
			`**Consumables** (hold up to ${SHOP_MAX_STOCK} of each): a **Streak shield** saves your \`/daily\` or daily-trivia streak across one missed day, used automatically; and a **Trivia 50/50**. Jackpot tickets are no longer sold; any you still hold work with \`/slots ticket:true\`.`,
			`**Weekly season:** each Monday the top ${SEASON_PRIZES.length} earners of the previous week win ${SEASON_PRIZES.join(' / ')} Soulstones.`,
		],
	},
	{
		id: 'admin',
		label: 'Server admins',
		emoji: '🛠️',
		adminOnly: true,
		text: [
			'These need the **Manage Server** permission.',
			'**/triviaadmin channel** sets where the daily question posts, and the hour in UTC. `off` stops it; `post-now` posts one immediately; `status` shows the setup.',
			'**/triviaadmin review** approves or rejects submitted questions. `disable` and `enable` take a question in or out of the pool by its Q# (shown in the footer). If the bot is set up with a main review server, those three only work there; a question approved there joins the pool for every server and pays its author in the server it came from.',
			'**/casinoadmin channel** limits slots, blackjack, flip, duel, highlow and poker to one channel; `anywhere` lifts that. `game` shows whether a player is stuck mid-game and `reset` refunds their open stake and frees them. `clear-profile` removes a player\'s blurb and victory line.',
		],
	},
];

const visibleTopics = (isAdmin) => TOPICS.filter((t) => !t.adminOnly || isAdmin);

module.exports = { TOPICS, REPO, visibleTopics };
