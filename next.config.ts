import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: [
    "xjyysmt7qp-3000.agent37.app",
    "pv-1362e786a2ca-a37l-fb0a15b6-bee4-40f3-9a00-6e4764e63a6d.freebuff.site",
    "iseiui2zgj-3000.agent37.app",
    "j2mdpd5um3-3000.agent37.app",
    "pv-8ae4fdde1e9b-a37l-dc77271a-77d9-49de-8a4f-648e5cad2760.freebuff.site",
    "pv-9306be17654d-a37l-eccbc497-8bc9-4ef2-8243-29c8661fd0d1.freebuff.site",
  ],
  images: {
    // unoptimized: true,
    formats: ["image/avif", "image/webp"],
    qualities: [75, 90],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "api.builder.io",
      },
    ],
  },
  turbopack: {
    rules: {
      "*.svg": {
        loaders: [
          {
            loader: "@svgr/webpack",
            options: {
              icon: true,
            },
          },
        ],
        as: "*.js",
      },
    },
  },
};

export default nextConfig;
