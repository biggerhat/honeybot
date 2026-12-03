// Builds the casino's custom emoji (colored badges that read on light and dark Discord themes) from the
// Malifaux symbol PNGs. The art belongs to its owners, so output goes to assets/emoji/ (gitignored), not git.
// The joker badges use game-icons.net art by Delapouite (CC BY 3.0, see README), kept in assets/game-icons/.
// Usage: npm run emoji:build -- [path/to/Symbols]   (default: ../biggerhat-v3/public/images/Symbols)
// JOKER_ICON=card|hat picks which joker art becomes hb_redjoker / hb_blackjoker (default card); both are
// always written to assets/emoji/options/ with a preview sheet, which `emoji:upload` ignores.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const SIZE = 128;
const GLYPH = 68;

// Mid-tone colors with a white glyph (contrast 3:1 or better) and a light ring, so they show on white and dark backgrounds.
const BADGES = [
	{ name: 'hb_rams', file: 'M4E-Symbol_Ram-White.png', color: '#c8382d' },
	{ name: 'hb_crows', file: 'M4E-Symbol_Crow-White.png', color: '#6f42c1' },
	{ name: 'hb_masks', file: 'M4E-Symbol_Mask-White.png', color: '#13816b' },
	{ name: 'hb_tomes', file: 'M4E-Symbol_Tome-White.png', color: '#2563b8' },
	{ name: 'hb_soulstone', file: 'M4E-Symbol_Soulstone-White.png', color: '#b36b00' },
];

const JOKER_ICONS = { card: 'card-joker.svg', hat: 'jester-hat.svg' };
const JOKERS = [
	{ name: 'redjoker', color: '#d71920' },
	{ name: 'blackjoker', color: '#2b2b33' },
];

const background = (color) => Buffer.from(`
	<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}">
		<circle cx="64" cy="64" r="63" fill="rgba(0,0,0,0.45)"/>
		<circle cx="64" cy="64" r="61" fill="#f4f4f4"/>
		<circle cx="64" cy="64" r="56" fill="${color}"/>
	</svg>`);

async function badge(dir, { file, color }) {
	const glyph = await sharp(path.join(dir, file))
		.trim()
		.resize({ width: GLYPH, height: GLYPH, fit: 'inside' })
		.toBuffer();
	return sharp(background(color)).composite([{ input: glyph, gravity: 'center' }]).png().toBuffer();
}

const svgGlyph = (file) => {
	const svg = fs.readFileSync(path.join(__dirname, '..', 'assets', 'game-icons', file), 'utf8').replace('<path d="M0 0h512v512H0z"/>', '');
	return sharp(Buffer.from(svg), { density: 192 }).trim().resize({ width: GLYPH, height: GLYPH, fit: 'inside' }).toBuffer();
};

async function jokerBadge(icon, { color }) {
	return sharp(background(color)).composite([{ input: await svgGlyph(JOKER_ICONS[icon]), gravity: 'center' }]).png().toBuffer();
}

const sheetOf = (images, bg) => {
	const pad = 24;
	return sharp({ create: { width: pad + images.length * (SIZE + pad), height: SIZE + pad * 2, channels: 3, background: bg } })
		.composite(images.map((input, i) => ({ input, left: pad + i * (SIZE + pad), top: pad })))
		.png().toBuffer();
};

(async () => {
	const dir = path.resolve(process.argv[2] || process.env.SYMBOLS_DIR || path.join(__dirname, '..', '..', 'biggerhat-v3', 'public', 'images', 'Symbols'));
	const out = path.join(__dirname, '..', 'assets', 'emoji');
	fs.mkdirSync(out, { recursive: true });

	const images = [];
	for (const b of BADGES) {
		const png = await badge(dir, b);
		fs.writeFileSync(path.join(out, `${b.name}.png`), png);
		images.push(png);
		console.log(`${b.name}.png (${png.length} bytes)`);
	}

	const chosen = process.env.JOKER_ICON || 'card';
	if (!JOKER_ICONS[chosen]) throw new Error(`JOKER_ICON must be one of: ${Object.keys(JOKER_ICONS).join(', ')}`);
	fs.mkdirSync(path.join(out, 'options'), { recursive: true });
	const options = [];
	for (const icon of Object.keys(JOKER_ICONS)) {
		for (const joker of JOKERS) {
			const png = await jokerBadge(icon, joker);
			fs.writeFileSync(path.join(out, 'options', `${icon}-${joker.name}.png`), png);
			options.push(png);
			if (icon === chosen) {
				fs.writeFileSync(path.join(out, `hb_${joker.name}.png`), png);
				images.push(png);
				console.log(`hb_${joker.name}.png (${png.length} bytes, ${icon} art)`);
			}
		}
	}

	fs.writeFileSync(path.join(out, 'preview-light.png'), await sheetOf(images, '#ffffff'));
	fs.writeFileSync(path.join(out, 'preview-dark.png'), await sheetOf(images, '#313338'));
	fs.writeFileSync(path.join(out, 'options', 'preview-light.png'), await sheetOf(options, '#ffffff'));
	fs.writeFileSync(path.join(out, 'options', 'preview-dark.png'), await sheetOf(options, '#313338'));
})().catch((err) => {
	console.error(err.message);
	process.exit(1);
});
