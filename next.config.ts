import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The worker samples video frames with a bundled FFmpeg build (src/lib/ad-researcher/evidence.ts), found on disk at
  // runtime, and resizes pictures with sharp: both stay as installed packages rather than being bundled.
  serverExternalPackages: ["sharp", "@ffmpeg-installer/ffmpeg"],
  // Uploaded creatives go to their own route (src/app/api/ad-researcher/upload), never through a server action.
  devIndicators: false,
};

export default nextConfig;
