// Builds the casino's custom emoji (colored badges that read on light and dark Discord themes) from the
// Malifaux symbol PNGs. The art belongs to its owners, so output goes to assets/emoji/ (gitignored), not git.
// Usage: npm run emoji:build -- [path/to/Symbols]   (default: ../biggerhat-v3/public/images/Symbols)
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

	const pad = 24;
	const sheet = (bg) => sharp({ create: { width: pad + BADGES.length * (SIZE + pad), height: SIZE + pad * 2, channels: 3, background: bg } })
		.composite(images.map((input, i) => ({ input, left: pad + i * (SIZE + pad), top: pad })))
		.png().toBuffer();
	fs.writeFileSync(path.join(out, 'preview-light.png'), await sheet('#ffffff'));
	fs.writeFileSync(path.join(out, 'preview-dark.png'), await sheet('#313338'));
})().catch((err) => {
	console.error(err.message);
	process.exit(1);
});
