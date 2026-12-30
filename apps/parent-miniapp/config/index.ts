import { resolve } from "node:path";

const taroSharedPath = resolve(
  __dirname,
  "../../../node_modules/.pnpm/@tarojs+shared@4.2.0/node_modules/@tarojs/shared",
);
const productionApiBaseUrl = "https://api.ruizhibo.com/api";
const isDevelopmentBuild =
  process.env.NODE_ENV === "development" || process.argv.includes("--watch");
const apiBaseUrl =
  process.env.TARO_APP_API_BASE_URL?.trim() ||
  (isDevelopmentBuild ? "http://localhost:3000/api" : productionApiBaseUrl);
const authMode =
  process.env.TARO_APP_AUTH_MODE?.trim() || (isDevelopmentBuild ? "dev" : "wechat");

if (!isDevelopmentBuild && (!apiBaseUrl.startsWith("https://") || authMode !== "wechat")) {
  throw new Error("家长端发布构建需要 HTTPS 地址和微信登录。本地开发请使用 dev:weapp。");
}

export default {
  projectName: "parent-miniapp",
  date: "2026-06-16",
  designWidth: 750,
  deviceRatio: {
    640: 2.34 / 2,
    750: 1,
    828: 1.81 / 2,
  },
  sourceRoot: "src",
  outputRoot: "dist",
  framework: "react",
  compiler: {
    type: "webpack5",
    prebundle: {
      enable: false,
    },
  },
  alias: {
    "@tarojs/shared": taroSharedPath,
  },
  env: {
    TARO_APP_API_BASE_URL: JSON.stringify(apiBaseUrl),
    TARO_APP_AUTH_MODE: JSON.stringify(authMode),
  },
  mini: {},
  h5: {},
};
