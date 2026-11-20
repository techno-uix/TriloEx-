import type { MetadataRoute } from "next";
import { getAppUrl } from "@/lib/env";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = getAppUrl();
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/login", "/about", "/privacy"],
      disallow: ["/dashboard", "/job-cards", "/expenses", "/users", "/api/"],
    },
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
