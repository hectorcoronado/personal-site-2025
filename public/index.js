function initCharCounter() {
	const textAreaEl = document.getElementById('message');
	const charsLeftEl = document.getElementById('charsLeft');
	const charCountEl = document.getElementById('charCount');

	if (!textAreaEl || !charsLeftEl) return { resetCounter: () => {} };

	const totalChars = Number(textAreaEl.getAttribute('maxlength')) || 500;

	function updateCounter() {
		const charsLeft = Math.max(totalChars - textAreaEl.textLength, 0);
		charsLeftEl.textContent = String(charsLeft);

		charCountEl.classList.toggle(
			'limit-near',
			charsLeft <= 50 && charsLeft > 0,
		);
		charCountEl.classList.toggle('limit-exceeded', charsLeft <= 0);
	}

	updateCounter();
	textAreaEl.addEventListener('input', updateCounter);

	return { resetCounter: updateCounter };
}

function initContactForm({ resetCounter }) {
	const form = document.getElementById('contactForm');
	if (!form) return;
	const status = document.getElementById('status');
	const button = document.getElementById('formButton');
	form.addEventListener('submit', async (event) => {
		event.preventDefault();
		if (button.disabled) return;
		button.disabled = true;
		button.textContent = 'Sending...';
		status.classList.remove('success', 'error', 'visible', 'fade-out');
		status.textContent = '';
		try {
			const response = await fetch(form.getAttribute('action'), {
				method: 'POST',
				headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
				body: new URLSearchParams(new FormData(form)).toString(),
			});
			if (!response.ok) throw new Error('Submission failed');
			status.textContent = '💌 Message sent!';
			status.classList.add('success', 'visible');
			form.reset();
			resetCounter();
		} catch {
			status.textContent = 'Message could not be sent. Please try again.';
			status.classList.add('error', 'visible');
		} finally {
			button.disabled = false;
			button.textContent = 'Send Message';
		}
	});
}

function initInfiniteScroll() {
	const container = document.getElementById('scrollContainer');
	const list = document.getElementById('infiniteList');

	// Clone the items for seamless looping
	const items = Array.from(list.children);
	items.forEach((item) => {
		const clone = item.cloneNode(true);
		list.appendChild(clone);
	});

	let isResetting = false;
	let originalWidth;

	// Calculate the width of the original items
	function updateDimensions() {
		originalWidth = list.scrollWidth / 2;
	}

	// Wait a bit for the layout to settle
	setTimeout(() => {
		updateDimensions();

		// Scroll detection
		container.addEventListener('scroll', () => {
			if (isResetting) return;

			const scrollLeft = container.scrollLeft;

			// When reaching the end of duplicated items, jump to start
			if (scrollLeft >= originalWidth) {
				isResetting = true;
				container.scrollLeft = scrollLeft - originalWidth;
				setTimeout(() => {
					isResetting = false;
				}, 0);
			}

			// When scrolling past the beginning, jump to end
			if (scrollLeft <= 0) {
				isResetting = true;
				container.scrollLeft = originalWidth + scrollLeft;
				setTimeout(() => {
					isResetting = false;
				}, 0);
			}
		});

		// Add mouse wheel support for better scrolling
		container.addEventListener(
			'wheel',
			(e) => {
				e.preventDefault();
				container.scrollLeft += e.deltaY;
			},
			{ passive: true },
		);

		// Add touch support for mobile
		container.addEventListener(
			'touchstart',
			(e) => {
				container.style.scrollBehavior = 'auto';
			},
			{ passive: true },
		);

		container.addEventListener('touchend', (e) => {
			container.style.scrollBehavior = 'auto';
		});

		// Start at the beginning of the original items
		container.scrollLeft = 0;
	}, 200);
}

document.addEventListener('DOMContentLoaded', () => {
	const { resetCounter } = initCharCounter();
	initContactForm({ resetCounter });
	initInfiniteScroll();
});
