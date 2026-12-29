// Atlas sends nothing outside this machine by default (NFR-008).
process.env.NEXT_TELEMETRY_DISABLED = '1';

/** @type {import('next').NextConfig} */
export default {
  poweredByHeader: false,
  // The smoke test builds elsewhere, so it never disturbs a running Atlas.
  distDir: process.env.ATLAS_DIST_DIR ?? '.next',
  // The browser only talks to the web server; the API checks where requests come from.
  rewrites: async () => [{ source: '/api/:path*', destination: `http://127.0.0.1:${process.env.ATLAS_API_PORT ?? 4610}/api/:path*` }],
};
