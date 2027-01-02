export const OFFERWALL_KEYS = {
  PUBSCALE_APP_ID: "73908721",
  PIXYLABS_PID: "620",
  NOTIK_API_KEY: "TlhbWNUrVKVnmWUIF1Rim3Sc6CunTh7m",
  NOTIK_PUB_ID: "CuAPUx",
  NOTIK_APP_ID: "CID5mMhWxN",
  AYET_ADSLOT_ID: "32206",
  CPX_APP_ID: "37617",
  TIMEWALL_PLACEMENT_ID: "22db97d7a055bb22",
  GAINTWALL_API_KEY: "VaWkdoWdrn57UEbbm0Fdt2oCAJYXUbRn",
  OFFERZY_PUBLIC_KEY: "ofzy_live_98c8b36e8e4e41fad945150cbafa5f23",
  COINTO_PUBLIC_KEY: "Dv0Ou9",
  OFFERWALL_GG_PUBLIC_KEY: "7495f3f6d2e6b19774fc1b67a4eecfa6",
  MONETAG_DIRECT_AD_LINK: "https://uplcm.com/4/12077628",
};

export const OFFERWALL_PARTNERS = [
  {
    id: "notik",
    name: "NoTik",
    tag: "Top Payouts",
    badge: "+25% Bonus",
    accent: "from-orange-500 to-amber-500",
    category: "offers",
    description: "High-paying mobile games, apps & instant tasks.",
    buildUrl: (uid) =>
      `https://notik.me/coins?api_key=${encodeURIComponent(OFFERWALL_KEYS.NOTIK_API_KEY)}&pub_id=${encodeURIComponent(OFFERWALL_KEYS.NOTIK_PUB_ID)}&app_id=${encodeURIComponent(OFFERWALL_KEYS.NOTIK_APP_ID)}&user_id=${encodeURIComponent(uid)}`,
  },
  {
    id: "pubscale",
    name: "PubScale",
    tag: "Games & Apps",
    badge: "Hot",
    accent: "from-indigo-500 to-blue-600",
    category: "offers",
    description: "Popular Android & iOS game milestones with fast tracking.",
    buildUrl: (uid) =>
      `https://wow.pubscale.com?app_id=${encodeURIComponent(OFFERWALL_KEYS.PUBSCALE_APP_ID)}&user_id=${encodeURIComponent(uid)}`,
  },
  {
    id: "ayet",
    name: "ayeT-Studios",
    tag: "Verified",
    badge: "Popular",
    accent: "from-emerald-500 to-teal-600",
    category: "offers",
    description: "Global app installs, multi-step games & reward offers.",
    buildUrl: (uid) =>
      `https://offerwall.ayet.io/offers?adSlot=${encodeURIComponent(OFFERWALL_KEYS.AYET_ADSLOT_ID)}&externalIdentifier=${encodeURIComponent(uid)}`,
  },
  {
    id: "pixylabs",
    name: "PixyLabs",
    tag: "Fast Credit",
    badge: "New",
    accent: "from-fuchsia-500 to-purple-600",
    category: "offers",
    description: "Curated gaming offers and quick app trials worldwide.",
    buildUrl: (uid) =>
      `https://offerwall.pixylabs.co?pid=${encodeURIComponent(OFFERWALL_KEYS.PIXYLABS_PID)}&uid=${encodeURIComponent(uid)}`,
  },
  {
    id: "gaintwall",
    name: "GaintWall",
    tag: "Offers & Clicks",
    badge: "Active",
    accent: "from-sky-500 to-cyan-600",
    category: "offers",
    description: "Wide mix of web signups, games and daily tasks.",
    buildUrl: (uid) =>
      `https://gaintwall.com/offerwall?apiKey=${encodeURIComponent(OFFERWALL_KEYS.GAINTWALL_API_KEY)}&userId=${encodeURIComponent(uid)}`,
  },
  {
    id: "offerzy",
    name: "Offerzy",
    tag: "Global Wall",
    badge: "Active",
    accent: "from-rose-500 to-pink-600",
    category: "offers",
    description: "High-converting CPA tasks, signups & mobile apps.",
    buildUrl: (uid) =>
      `https://offerwall.offerzy.io/?placement_id=${encodeURIComponent(OFFERWALL_KEYS.OFFERZY_PUBLIC_KEY)}&user_id=${encodeURIComponent(uid)}`,
  },
  {
    id: "cointo",
    name: "Cointo Media",
    tag: "Micro Tasks",
    badge: "Fast",
    accent: "from-amber-500 to-yellow-600",
    category: "offers",
    description: "Quick clicks, short offers & daily coin tasks.",
    buildUrl: (uid) =>
      `https://cointomedia.com/offer/${encodeURIComponent(OFFERWALL_KEYS.COINTO_PUBLIC_KEY)}/${encodeURIComponent(uid)}`,
  },
  {
    id: "offerwall_gg",
    name: "Offerwall.GG",
    tag: "Gamer Wall",
    badge: "Active",
    accent: "from-violet-500 to-indigo-600",
    category: "offers",
    description: "Gaming tasks, traffic offers and community rewards.",
    buildUrl: (uid) =>
      `https://offerwall.gg/wall/${encodeURIComponent(OFFERWALL_KEYS.OFFERWALL_GG_PUBLIC_KEY)}?userId=${encodeURIComponent(uid)}`,
  },
  {
    id: "cpx",
    name: "CPX Research",
    tag: "Paid Surveys",
    badge: "Best Surveys",
    accent: "from-teal-500 to-emerald-600",
    category: "surveys",
    description: "Highest-paying market research surveys available 24/7.",
    buildUrl: (uid, user) => {
      const uname = encodeURIComponent(user?.displayName || "Member");
      const uemail = encodeURIComponent(user?.email || "");
      return `https://offers.cpx-research.com/index.php?app_id=${encodeURIComponent(OFFERWALL_KEYS.CPX_APP_ID)}&ext_user_id=${encodeURIComponent(uid)}&username=${uname}&email=${uemail}`;
    },
  },
  {
    id: "timewall",
    name: "TimeWall",
    tag: "Surveys & Tasks",
    badge: "Instant",
    accent: "from-blue-500 to-indigo-600",
    category: "surveys",
    description: "Micro-tasks, clicks and high-approval surveys with instant credit.",
    buildUrl: (uid, _user, tab = "surveys") =>
      `https://timewall.io/users/login?oid=${encodeURIComponent(OFFERWALL_KEYS.TIMEWALL_PLACEMENT_ID)}&uid=${encodeURIComponent(uid)}&tab=${encodeURIComponent(tab)}`,
  },
];

export const SURVEY_PARTNERS = OFFERWALL_PARTNERS.filter(
  (p) => p.category === "surveys" || p.id === "notik" || p.id === "ayet"
);
