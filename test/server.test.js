import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.js';

const valid = { name: 'Visitor', email: 'visitor@example.com', subject: 'Hello', message: '<b>Hello</b>\nWorld', 'bot-field': '' };
async function fixture(t, options = {}) {
	const sent = [];
	const app = createApp({ recipient: 'owner@example.com', transport: { sendMail: async mail => sent.push(mail) }, ...options });
	const server = app.listen(0, '127.0.0.1');
	await once(server, 'listening');
	t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
	const base = `http://127.0.0.1:${server.address().port}`;
	const post = (body = valid, headers = {}) => fetch(base + '/send-email', {
		method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers }, body: JSON.stringify(body), redirect: 'manual',
	});
	return { sent, base, post };
}

test('valid submissions send only to the fixed owner with no visitor-controlled headers', async t => {
	const { post, sent } = await fixture(t);
	assert.equal((await post()).status, 200);
	assert.equal(sent.length, 1);
	assert.deepEqual(sent[0].envelope, { from: 'owner@example.com', to: ['owner@example.com'] });
	assert.equal(sent[0].to, 'owner@example.com');
	assert.equal(sent[0].from, 'owner@example.com');
	assert.equal(sent[0].subject, 'Website contact form');
	for (const field of ['replyTo', 'cc', 'bcc', 'html', 'attachments']) assert.equal(sent[0][field], undefined);
	assert.match(sent[0].text, /visitor@example.com/);
	assert.match(sent[0].text, /<b>Hello<\/b>/); // Literal text, never HTML.
	assert.equal(sent[0].disableFileAccess, true);
	assert.equal(sent[0].disableUrlAccess, true);
});

for (const [name, changes] of Object.entries({
	'header injection': { email: 'visitor@example.com\r\nBcc: victim@example.com' },
	'recipient list': { email: 'a@example.com,b@example.com' },
	'array address': { email: ['a@example.com'] },
	'object body field': { message: { path: '/etc/passwd' } },
	'blank field': { name: '   ' },
	'oversized message': { message: 'x'.repeat(501) },
	'oversized name': { name: 'x'.repeat(101) },
	'oversized subject': { subject: 'x'.repeat(201) },
	'injected subject': { subject: 'Hi\r\nBcc: victim@example.com' },
	'extra recipient': { to: 'victim@example.com' },
	'extra envelope': { envelope: { to: 'victim@example.com' } },
})) {
	test(`rejects ${name} without sending`, async t => {
		const { post, sent } = await fixture(t);
		assert.equal((await post({ ...valid, ...changes })).status, 400);
		assert.equal(sent.length, 0);
	});
}

test('honeypot submissions do not send mail', async t => {
	const { post, sent } = await fixture(t);
	assert.equal((await post({ ...valid, 'bot-field': 'spam' })).status, 200);
	assert.equal(sent.length, 0);
});

test('rejects large bodies, malformed JSON, and duplicate URL-encoded fields', async t => {
	const { post, sent, base } = await fixture(t);
	assert.equal((await post({ ...valid, message: 'x'.repeat(9000) })).status, 413);
	assert.equal((await fetch(base + '/send-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })).status, 400);
	const body = new URLSearchParams(valid); body.append('email', 'victim@example.com');
	assert.equal((await fetch(base + '/send-email', { method: 'POST', body })).status, 400);
	assert.equal(sent.length, 0);
});

test('native form submission redirects only after successful delivery', async t => {
	const { base, sent } = await fixture(t);
	const response = await fetch(base + '/send-email', { method: 'POST', headers: { Accept: 'text/html' }, body: new URLSearchParams(valid), redirect: 'manual' });
	assert.equal(response.status, 303);
	assert.equal(response.headers.get('location'), '/thanks/');
	assert.equal(sent.length, 1);
});

test('forwarded headers cannot bypass the default per-client limit', async t => {
	const { post, sent } = await fixture(t);
	for (let i = 0; i < 5; i++) assert.equal((await post(valid, { 'X-Forwarded-For': `192.0.2.${i}` })).status, 200);
	assert.equal((await post(valid, { 'X-Forwarded-For': '198.51.100.1' })).status, 429);
	assert.equal(sent.length, 5);
});

test('global budget limits requests across clients behind an explicitly trusted proxy', async t => {
	const { post, sent } = await fixture(t, { trustProxy: 'loopback' });
	for (let i = 1; i <= 20; i++) assert.equal((await post(valid, { 'X-Forwarded-For': `192.0.2.${i}` })).status, 200);
	assert.equal((await post(valid, { 'X-Forwarded-For': '192.0.2.21' })).status, 429);
	assert.equal(sent.length, 20);
});

test('missing credentials fail closed and SMTP failures do not leak internals', async t => {
	const missing = await fixture(t, { transport: undefined });
	assert.equal((await missing.post()).status, 503);
	const failure = await fixture(t, { transport: { sendMail: async () => { throw new Error('secret SMTP detail'); } } });
	const response = await failure.post();
	assert.equal(response.status, 502);
	assert.doesNotMatch(await response.text(), /secret SMTP detail/);
});

test('pages, assets, status codes and security headers work on the production server', async t => {
	const { base } = await fixture(t);
	for (const url of ['/', '/resume/', '/thanks/', '/sitemap.xml', '/style.css', '/index.min.js']) {
		const response = await fetch(base + url);
		assert.equal(response.status, 200, url);
		assert.match(response.headers.get('content-security-policy'), /form-action 'self'/);
		assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
	}
	for (const url of ['/missing', '/.env', '/server.js', '/package.json']) assert.equal((await fetch(base + url)).status, 404, url);
	assert.equal((await fetch(base + '/send-email')).status, 405);
});

for (const mode of ['source', 'packaged', 'legacy']) {
const sourceMode = mode === 'source';
test(`${mode} server starts and serves the correct assets without SMTP credentials`, async t => {
	const { spawn } = await import('node:child_process');
	const { fileURLToPath } = await import('node:url');
	const { readFile } = await import('node:fs/promises');
	const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
	const args = mode === 'legacy' ? manifest.scripts['build:prod'].split(' ').slice(1)
		: sourceMode ? ['server.js', '--source'] : ['server.min.js'];
	const child = spawn(process.execPath, args, {
		cwd: fileURLToPath(new URL(mode === 'packaged' ? '../dist/' : '../', import.meta.url)),
		env: { ...process.env, PORT: '0', EMAIL_USER: '', EMAIL_PASS: '', DOTENV_CONFIG_PATH: '/dev/null' },
		stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
	});
	t.after(() => new Promise(resolve => { if (child.exitCode !== null) return resolve(); child.once('exit', resolve); child.kill(); }));
	const port = await new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error('Packaged server did not start')), 5000);
		child.once('error', error => { clearTimeout(timer); reject(error); });
		child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited: ${code}`)); });
		child.stdout.on('data', data => {
			const match = data.toString().match(/Website server listening on port (\d+)/);
			if (match) { clearTimeout(timer); resolve(match[1]); }
		});
	});
	const homepage = await fetch(`http://127.0.0.1:${port}/`);
	assert.equal(homepage.status, 200);
	const html = await homepage.text();
	assert.ok(html.includes(sourceMode ? 'src="index.js"' : 'src="/index.min.js"'));
	assert.equal((await fetch(`http://127.0.0.1:${port}/resume/`)).status, 200);
});
}

test('a blocked client cannot consume the remaining global quota', async t => {
	const { post, sent } = await fixture(t, { trustProxy: 'loopback' });
	for (let i = 0; i < 5; i++) assert.equal((await post(valid, { 'X-Forwarded-For': '192.0.2.1' })).status, 200);
	for (let i = 0; i < 20; i++) assert.equal((await post(valid, { 'X-Forwarded-For': '192.0.2.1' })).status, 429);
	assert.equal((await post(valid, { 'X-Forwarded-For': '192.0.2.2' })).status, 200);
	assert.equal(sent.length, 6);
});

test('source templates keep stylesheet URLs valid on nested routes', async t => {
	const { fileURLToPath } = await import('node:url');
	const { base } = await fixture(t, { publicDir: fileURLToPath(new URL('../public/', import.meta.url)) });
	for (const route of ['/resume/', '/missing/nested']) {
		const response = await fetch(base + route);
		assert.equal(response.status, route === '/resume/' ? 200 : 404);
		const html = await response.text();
		for (const [, href] of html.matchAll(/href="([^"\s]+\.css)"/g)) {
			const asset = new URL(href, base + route);
			assert.equal((await fetch(asset)).status, 200, asset.href);
		}
	}
});
