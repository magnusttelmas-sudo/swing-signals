import type { NextConfig } from "next";
const config: NextConfig = {
  serverExternalPackages: ["pg", "web-push", "nodemailer"],
  poweredByHeader: false,
};
export default config;
