// The contact form. It posts to /api/contact, which stores the message and
// mails it on when the site is set up to send.
//
// The two outside links live here, in one place. Leave a url empty and that
// card stays hidden, so the page never shows a dead link.

import { mountMenu } from './components/menu.js';
import { api, ApiError } from './api.js';

// The side drawer. One file holds the links, and marks this page.
mountMenu(document.getElementById('menu'));

const LINKS = {
    instagram: { handle: '@_maymala', url: 'https://instagram.com/_maymala' },
    commissions: { url: '' },
};

function showLink(id, url, fill) {
    const card = document.getElementById(id);
    if (!url) return;

    card.href = url;
    card.hidden = false;
    if (fill) fill(card);
}

showLink('instagram-link', LINKS.instagram.url, () => {
    document.getElementById('instagram-handle').textContent = LINKS.instagram.handle;
});

showLink('commissions-link', LINKS.commissions.url);

const form = document.getElementById('contact-form');
const submitButton = document.getElementById('contact-submit');
const status = document.getElementById('contact-status');

const nameInput = document.getElementById('name');
const emailInput = document.getElementById('email');
const subjectInput = document.getElementById('subject');
const messageInput = document.getElementById('message');

// A page may open this form on a subject, with /pages/contact?topic=NAME.
// The wording lives here, so one file holds every template. The field stays
// editable, because it is a start and not a form.
const TOPICS = {
    commission: {
        subject: 'Commission enquiry',
        message: `Hi Maya,

I would like to request a commission. Here are the details:

Type (Line Art, Flat colors, Render, Full Scene, or Special):

Number of characters:

Description of the piece:

Reference links:

Personal or commercial use:

Deadline, if any:

Thank you!
`,
    },
};

// Fills the form from the address bar, once, on arrival. An unknown topic
// fills nothing, so a bad link still shows a plain form.
function applyTopic() {
    const name = new URLSearchParams(window.location.search).get('topic');
    const template = TOPICS[String(name || '').toLowerCase()];
    if (!template) return;

    subjectInput.value = template.subject;
    messageInput.value = template.message;
}

applyTopic();

function setStatus(text, kind) {
    status.textContent = text;
    status.className = `form-status${kind ? ` is-${kind}` : ''}`;
}

function firstProblem() {
    if (!nameInput.value.trim()) return [nameInput, 'Give your name.'];
    if (!emailInput.value.trim()) return [emailInput, 'Give your email address.'];
    if (!emailInput.checkValidity()) return [emailInput, 'Check the email address.'];
    if (!messageInput.value.trim()) return [messageInput, 'Write a message.'];
    return null;
}

function markInvalid(element) {
    document.querySelectorAll('.is-invalid').forEach(node => node.classList.remove('is-invalid'));
    element.classList.add('is-invalid');
    element.focus();
}

form.addEventListener('input', event => event.target.classList.remove('is-invalid'));

form.addEventListener('submit', async event => {
    event.preventDefault();

    const problem = firstProblem();
    if (problem) {
        markInvalid(problem[0]);
        setStatus(problem[1], 'error');
        return;
    }

    submitButton.disabled = true;
    setStatus('Sending…');

    try {
        await api.sendMessage(new FormData(form));
        form.reset();
        setStatus('Thank you. Your message reached me, and I will answer soon.', 'ok');
    } catch (error) {
        const sentence =
            error instanceof ApiError
                ? error.message
                : 'The message did not go through. Try again.';
        setStatus(sentence, 'error');
    } finally {
        submitButton.disabled = false;
    }
});
