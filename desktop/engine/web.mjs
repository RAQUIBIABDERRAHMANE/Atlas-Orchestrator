// Starts the website of Atlas inside the application. It goes away with it, even when the application is cut off.
const leave = () => process.exit();
process.stdin.on('data', leave).on('end', leave).on('error', leave);
await import('./web/apps/web/server.js');
