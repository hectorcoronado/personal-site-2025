import express from 'express';
import nodemailer from 'nodemailer';
import { rateLimit } from 'express-rate-limit';
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';

const directory = path.dirname(fileURLToPath(import.meta.url));
const mailbox = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/;
const publicDirectory = !process.argv.includes('--source') && fs.existsSync(path.join(directory, 'dist/public/index.html'))
	? path.join(directory, 'dist/public') : path.join(directory, 'public');

export function createApp({ transport, recipient, publicDir = publicDirectory, trustProxy = false } = {}) {
	if (recipient && (!mailbox.test(recipient) || recipient.length > 254)) {
		throw new Error('EMAIL_USER must be a single plain email address');
	}
	const app = express();
	app.disable('x-powered-by');
	// Default does not trust visitor-supplied X-Forwarded-For. Only configure
	// actual proxy IPs/CIDRs after verifying the deployment's proxy topology.
	app.set('trust proxy', trustProxy);
	app.set('view engine', 'ejs');
	app.set('views', publicDir);
	app.use((req, res, next) => {
		res.set({
			'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; img-src 'self'; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'",
			'X-Content-Type-Options': 'nosniff',
			'Referrer-Policy': 'strict-origin-when-cross-origin',
		});
		next();
	});

	const perClient = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, validate: { xForwardedForHeader: trustProxy !== false }, standardHeaders: 'draft-8', legacyHeaders: false });
	const total = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, keyGenerator: () => 'contact', standardHeaders: 'draft-8', legacyHeaders: false });
	app.post('/send-email', perClient, total,
		express.json({ limit: '8kb', inflate: false }),
		express.urlencoded({ extended: false, limit: '8kb', parameterLimit: 10, inflate: false }),
		async (req, res) => {
			res.set('Cache-Control', 'no-store');
			const body = req.body;
			if (!body || typeof body !== 'object' || Array.isArray(body)) return res.status(400).json({ error: 'Invalid form' });
			const allowed = ['name', 'email', 'subject', 'message', 'bot-field'];
			if (Object.keys(body).some(key => !allowed.includes(key))) return res.status(400).json({ error: 'Unexpected form field' });
			if (body['bot-field'] !== undefined && typeof body['bot-field'] !== 'string') return res.status(400).json({ error: 'Invalid form' });
			const success = () => req.accepts(['html', 'json']) === 'html'
				? res.redirect(303, '/thanks/') : res.json({ message: 'Message sent' });
			if (body['bot-field']) return success();
			for (const [field, max] of [['name', 100], ['email', 254], ['subject', 200], ['message', 500]]) {
				if (typeof body[field] !== 'string' || !body[field].trim() || body[field].length > max ||
					(field !== 'message' && /[\r\n\x00-\x1f\x7f]/.test(body[field]))) {
					return res.status(400).json({ error: 'Invalid form fields' });
				}
			}
			if (!mailbox.test(body.email)) return res.status(400).json({ error: 'Invalid email address' });
			if (!transport || !recipient) return res.status(503).json({ error: 'Contact form temporarily unavailable' });
			try {
				await transport.sendMail({
					// Never derive delivery, reply, or subject headers from visitor input.
					envelope: { from: recipient, to: [recipient] },
					from: recipient, to: recipient, subject: 'Website contact form',
					text: `Name: ${body.name}\nEmail: ${body.email}\nSubject: ${body.subject}\n\n${body.message}`,
					disableFileAccess: true, disableUrlAccess: true,
				});
				return success();
			} catch {
				console.error('Contact email delivery failed');
				return res.status(502).json({ error: 'Message could not be sent. Please try again later.' });
			}
		});
	app.all('/send-email', (req, res) => res.set('Allow', 'POST').status(405).end());
	app.use(express.static(publicDir, { dotfiles: 'deny' }));
	// Source-mode routes; the production build contains pre-rendered pages.
	app.get('/resume', (req, res) => {
		const content = marked.parse(fs.readFileSync(path.join(publicDir, 'assets/resume.md'), 'utf8'));
		res.render('resume', { content });
	});
	app.get('/thanks/', (req, res) => res.sendFile(path.join(publicDir, 'thanks.html')));
	app.get('/sitemap.xml', (req, res) => res.sendFile(path.join(directory, 'sitemap.xml')));
	app.use((req, res) => {
		res.status(404);
		if (fs.existsSync(path.join(publicDir, '404.html'))) return res.sendFile(path.join(publicDir, '404.html'));
		return res.render('404');
	});
	app.use((error, req, res, next) => {
		const status = [400, 413, 415].includes(error.status) ? error.status : 500;
		res.status(status).json({ error: status === 500 ? 'Internal server error' : 'Invalid request body' });
	});
	return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const recipient = process.env.EMAIL_USER;
	const transport = recipient && process.env.EMAIL_PASS ? nodemailer.createTransport({
		service: 'gmail',
		auth: { user: recipient, pass: process.env.EMAIL_PASS },
		disableFileAccess: true, disableUrlAccess: true,
		connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
	}) : undefined;
	const trustProxy = process.env.TRUSTED_PROXIES ? process.env.TRUSTED_PROXIES.split(',').map(value => value.trim()) : false;
	const server = createApp({ transport, recipient, trustProxy }).listen(Number(process.env.PORT || 3000), '0.0.0.0', () => {
		console.log(`Website server listening on port ${server.address().port}`);
	});
}
