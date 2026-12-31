const problem = new URLSearchParams(location.search).get('problem');
document.body.className = problem ? '' : 'waits';
if (problem) {
  document.querySelector('h1').textContent = 'Atlas n’est pas ouvert';
  document.querySelector('p').textContent = problem;
  document.querySelector('div').hidden = false;
}
document.getElementById('retry').onclick = () => window.atlasDesktop.retry();
document.getElementById('logs').onclick = () => window.atlasDesktop.openLogs();
