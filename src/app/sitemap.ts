import type { MetadataRoute } from "next";
import { getAppUrl } from "@/lib/env";

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = getAppUrl();
  const lastModified = new Date();
  return ["/", "/login", "/about", "/privacy"].map((path) => ({
    url: new URL(path, baseUrl).toString(),
    lastModified,
    changeFrequency: "monthly",
    priority: path === "/login" ? 0.8 : 0.6,
  }));
}
