import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // content-based-recommender (and its natural/underscore stack) is CommonJS
  // that breaks when bundled into Turbopack's ESM interop
  // (`require('underscore')._` becomes undefined inside natural tokenizers).
  // Loading it at runtime via Node's require keeps the TF-IDF engine working.
  serverExternalPackages: ['content-based-recommender'],
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'img.youtube.com',
        port: '',
        pathname: '/**',
      },
    ],
  },
};

export default nextConfig;
