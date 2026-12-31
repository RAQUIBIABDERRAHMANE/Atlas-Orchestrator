// Starts the website of Atlas inside the application. It goes away with it, even when the application is cut off.
process.on('disconnect', () => process.exit());
await import('./web/apps/web/server.js');
