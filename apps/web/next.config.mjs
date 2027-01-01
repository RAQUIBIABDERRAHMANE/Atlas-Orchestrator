import path from 'node:path';

// Atlas sends nothing outside this machine by default (NFR-008).
process.env.NEXT_TELEMETRY_DISABLED = '1';

/** @type {import('next').NextConfig} */
export default {
  // For the desktop application: a website that carries what it needs, and runs without the rest of the project.
  ...(process.env.ATLAS_STANDALONE && { output: 'standalone', outputFileTracingRoot: path.resolve(import.meta.dirname, '../..') }),
  poweredByHeader: false,
  // The smoke test builds elsewhere, so it never disturbs a running Atlas.
  distDir: process.env.ATLAS_DIST_DIR ?? '.next',
  // No page may show Atlas inside itself, not even the website of a project: a hidden button could be clicked.
  headers: async () => [{ source: '/:path*', headers: [{ key: 'Content-Security-Policy', value: "frame-ancestors 'none'" }] }],
  redirects: async () => [
    { source: '/conversations', destination: '/projects', permanent: false },
    { source: '/projects/:id/tasks/board', destination: '/projects/:id/tasks', permanent: false },
  ],
  // The browser only talks to the web server; the API checks where requests come from.
  rewrites: async () => [{ source: '/api/:path*', destination: `http://127.0.0.1:${process.env.ATLAS_API_PORT ?? 4610}/api/:path*` }],
};
