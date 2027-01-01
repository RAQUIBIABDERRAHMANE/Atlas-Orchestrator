const asked = new URLSearchParams(location.search);
const problem = asked.get('problem');
const english = asked.get('lang') === 'en';
if (english) {
  document.documentElement.lang = 'en';
  document.querySelector('h1').textContent = 'Atlas is starting…';
  document.getElementById('retry').textContent = 'Try again';
  document.getElementById('logs').textContent = 'Open the log';
}
document.body.className = problem ? '' : 'waits';
if (problem) {
  document.querySelector('h1').textContent = english ? 'Atlas is not open' : 'Atlas n’est pas ouvert';
  document.querySelector('p').textContent = problem;
  document.querySelector('div').hidden = false;
}
document.getElementById('retry').onclick = () => window.atlasDesktop.retry();
document.getElementById('logs').onclick = () => window.atlasDesktop.openLogs();
