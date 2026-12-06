import './launcher.css';
import { EXPERIENCES } from './data/experiences.js';

const destinations = document.getElementById('destinations');
const count = document.getElementById('destination-count');
const filters = document.querySelector('.filters');

for (const experience of EXPERIENCES) {
  const card = document.createElement('article');
  card.className = 'destination-card';
  card.dataset.category = experience.category;

  const artwork = document.createElement('div');
  artwork.className = `destination-art art-${experience.artwork}`;
  artwork.setAttribute('aria-hidden', 'true');
  const orbit = document.createElement('span');
  orbit.className = 'art-orbit';
  artwork.append(orbit);
  card.append(artwork);

  const content = document.createElement('div');
  content.className = 'card-content';
  const label = document.createElement('p');
  label.className = 'overline';
  label.textContent = experience.label;
  const title = document.createElement('h3');
  title.textContent = experience.title;
  const description = document.createElement('p');
  description.className = 'card-description';
  description.textContent = experience.description;
  const detail = document.createElement('p');
  detail.className = 'card-detail';
  detail.textContent = experience.detail;
  const link = document.createElement('a');
  link.className = 'launch-link';
  link.href = experience.href;
  link.setAttribute('aria-label', `${experience.action}: ${experience.title}`);
  link.textContent = `${experience.action} \u2192`;
  content.append(label, title, description, detail, link);
  card.append(content);
  destinations.append(card);
}

function filterDestinations(category) {
  let visible = 0;
  for (const card of destinations.children) {
    card.hidden = category !== 'all' && card.dataset.category !== category;
    if (!card.hidden) visible += 1;
  }
  for (const button of filters.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.filter === category));
  }
  count.textContent = `${visible} ${visible === 1 ? 'destination' : 'destinations'} ready to explore`;
}

for (const button of filters.querySelectorAll('button')) {
  button.addEventListener('click', () => filterDestinations(button.dataset.filter));
}
filterDestinations('all');
filters.hidden = false;
