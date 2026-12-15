import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.rachit.pocket",
  appName: "Expense Studio",
  webDir: "mobile-dist",
  server: {
    androidScheme: "https",
  },
};

export default config;
