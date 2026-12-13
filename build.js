import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cssnano from 'cssnano';
import advanced from 'cssnano/presets/advanced';
import { minify } from 'terser';
import ejs from 'ejs';
import { marked } from 'marked';

const root = path.dirname(fileURLToPath(import.meta.url));
const source = path.join(root, 'public');
const distribution = path.join(root, 'dist');
const output = path.join(distribution, 'public');

// Publish only generated pages and explicitly selected public assets.
await fs.rm(distribution, { recursive: true, force: true });
await fs.mkdir(output, { recursive: true });
await fs.cp(path.join(source, 'assets'), path.join(output, 'assets'), { recursive: true });
for (const file of ['favicon.ico', 'manifest.json']) {
	await fs.copyFile(path.join(source, file), path.join(output, file));
}
await fs.copyFile(path.join(root, 'sitemap.xml'), path.join(output, 'sitemap.xml'));

const processor = cssnano({ preset: advanced });
for (const file of ['reset.css', 'style.css', '404.css', 'resume.css']) {
	const from = path.join(source, file);
	const to = path.join(output, file);
	const result = await processor.process(await fs.readFile(from, 'utf8'), { from, to });
	await fs.writeFile(to, result.css);
}
const javascript = await minify(await fs.readFile(path.join(source, 'index.js'), 'utf8'));
await fs.writeFile(path.join(output, 'index.min.js'), javascript.code);

// The Markdown is maintained in this repository, not supplied by visitors.
const content = marked.parse(await fs.readFile(path.join(source, 'assets/resume.md'), 'utf8'));
for (const [input, destination, data] of [
	['index.html', 'index.html', {}],
	['resume.ejs', 'resume/index.html', { content }],
	['404.ejs', '404.html', {}],
	['thanks.html', 'thanks/index.html', {}],
]) {
	let html = ejs.render(await fs.readFile(path.join(source, input), 'utf8'), data);
	// Root-relative URLs also work on /resume/ and nested 404 paths.
	html = html.replace(/\b(href|src)="(?![a-z]+:|\/|#)([^"]+)"/gi, '$1="/$2"');
	html = html.replaceAll('/index.js"', '/index.min.js"');
	const target = path.join(output, destination);
	await fs.mkdir(path.dirname(target), { recursive: true });
	await fs.writeFile(target, html);
}
// Keep DigitalOcean's existing dist/server.min.js entry point and npm start.
const server = await minify(await fs.readFile(path.join(root, 'server.js'), 'utf8'), { module: true });
await fs.writeFile(path.join(distribution, 'server.min.js'), server.code);
const manifest = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const production = { ...manifest, main: 'server.min.js', scripts: { start: 'node server.min.js', 'start:prod': 'node server.min.js' } };
delete production.devDependencies;
await fs.writeFile(path.join(distribution, 'package.json'), JSON.stringify(production, null, 2) + '\n');
// Preserve resolved runtime versions when installing the standalone artifact.
const lock = JSON.parse(await fs.readFile(path.join(root, 'package-lock.json'), 'utf8'));
lock.packages[''] = { ...lock.packages[''], ...production };
delete lock.packages[''].devDependencies;
await fs.writeFile(path.join(distribution, 'package-lock.json'), JSON.stringify(lock, null, 2) + '\n');
console.log('DigitalOcean app built in dist/ (public assets in dist/public/)');
