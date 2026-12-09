import { morphText } from './goo-morph.js';

if (['#prediction-history', '#prediction-evaluation'].includes(location.hash)) {
  location.replace(`/chart${location.hash}`);
} else {
  const headline = document.querySelector('.intro-morph');
  await morphText(headline, document.getElementById('intro-tagline'), document.getElementById('intro-brand'));
  document.querySelector('.intro-content').setAttribute('data-intro-ready', '');
}
