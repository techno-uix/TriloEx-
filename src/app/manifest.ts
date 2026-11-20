import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Garage Workshop Management",
    short_name: "GarageOS",
    description: "Private staff portal for workshop operations",
    start_url: "/",
    display: "standalone",
    background_color: "#060d1b",
    theme_color: "#1768ff",
    icons: [
      {
        src: "/favicon.ico",
        sizes: "48x48",
        type: "image/x-icon",
      },
    ],
  };
}
