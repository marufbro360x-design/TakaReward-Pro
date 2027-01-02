/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    unoptimized: true,
  },
  async rewrites() {
    return [
      { source: "/api/notik-postback", destination: "/api/postback?net=notik" },
      { source: "/api/pubscale-postback", destination: "/api/postback?net=pubscale" },
      { source: "/api/offerzy-postback", destination: "/api/postback?net=offerzy" },
      { source: "/api/cointo-postback", destination: "/api/postback?net=cointo" },
      { source: "/api/gaintwall-postback", destination: "/api/postback?net=gaintwall" },
      { source: "/api/timewall", destination: "/api/postback?net=timewall" },
      { source: "/api/offerwall", destination: "/api/postback?net=offerwall" },
      { source: "/api/cpx-postback", destination: "/api/postback?net=cpx" },
      { source: "/api/ayet-postback", destination: "/api/postback?net=ayet" },
      { source: "/api/pixylabs-postback", destination: "/api/postback?net=pixylabs" },
    ];
  },
};

export default nextConfig;
