import type { MetadataRoute } from "next";

const BASE = "https://orthex.xyz";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${BASE}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${BASE}/install`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE}/docs`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE}/terminal`, changeFrequency: "monthly", priority: 0.6 },
  ];
}
