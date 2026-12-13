import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';

const root = new URL('../dist/public/', import.meta.url);
test('static pages render completely and local asset links resolve', async () => {
	for (const page of ['index.html', 'resume/index.html', '404.html', 'thanks/index.html']) {
		const html = await fs.readFile(new URL(page, root), 'utf8');
		assert.match(html, /<html lang="en">/);
		assert.doesNotMatch(html, /<%|currently work/);
		for (const [, link] of html.matchAll(/(?:href|src)="(\/[^"#?]*)/g)) {
			const asset = new URL('.' + link, root);
			const stat = await fs.stat(asset);
			if (stat.isDirectory()) await fs.access(new URL('./index.html', asset.href.replace(/\/?$/, '/')));
		}
	}
	assert.match(await fs.readFile(new URL('resume/index.html', root), 'utf8'), /December 2025 - August 2026/);
});

test('publish directory contains no server, credentials, or unrendered templates', async () => {
	const files = await fs.readdir(root, { recursive: true });
	assert.ok(files.includes('sitemap.xml'));
	assert.ok(files.includes('index.min.js'));
	for (const file of files) {
		assert.doesNotMatch(file, /(^|[/\\])\.|\.ejs$|server|package(?:-lock)?\.json|node_modules/);
	}
});

test('form posts to the server without JavaScript', async () => {
	const html = await fs.readFile(new URL('index.html', root), 'utf8');
	assert.match(html, /<form[^>]*name="contact"[^>]*method="POST"[^>]*action="\/send-email"/);
	assert.doesNotMatch(html, /data-netlify|netlify-honeypot/);
	for (const name of ['bot-field', 'name', 'email', 'subject', 'message']) {
		assert.ok(html.includes(`name="${name}"`));
	}
});

for (const outcome of ['success', 'http-error', 'network-error']) {
	test(`contact form handles ${outcome} and allows another submission`, async () => {
		let submit, reset = false, counterReset = false, sent;
		const classes = new Set();
		const status = { classList: { add: (...names) => names.forEach(name => classes.add(name)), remove: (...names) => names.forEach(name => classes.delete(name)) } };
		const button = { disabled: false };
		const form = { addEventListener: (_, handler) => { submit = handler; }, getAttribute: () => '/send-email', reset: () => { reset = true; } };
		const fields = [['bot-field', ''], ['name', 'Test'], ['email', 'test@example.com'], ['subject', 'A & B'], ['message', 'Hello\nWorld']];
		const context = vm.createContext({
			document: { getElementById: id => ({ contactForm: form, status, formButton: button })[id], addEventListener: () => {} },
			FormData: class { constructor() { return fields; } }, URLSearchParams,
			fetch: async (url, options) => { sent = { url, ...options }; if (outcome === 'network-error') throw new Error('offline'); return { ok: outcome === 'success' }; },
		});
		vm.runInContext(await fs.readFile(new URL('index.min.js', root), 'utf8'), context);
		context.initContactForm({ resetCounter: () => { counterReset = true; } });
		await submit({ preventDefault() {} });
		assert.equal(sent.url, '/send-email');
		assert.equal(sent.headers['Content-Type'], 'application/x-www-form-urlencoded');
		assert.deepEqual([...new URLSearchParams(sent.body)], fields);
		assert.equal(button.disabled, false);
		assert.equal(reset, outcome === 'success');
		assert.equal(counterReset, outcome === 'success');
		assert.ok(classes.has(outcome === 'success' ? 'success' : 'error'));
		assert.ok(classes.has('visible'));
	});
}

