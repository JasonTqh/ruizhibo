const fs = require("node:fs");
const path = require("node:path");
const { ROOT, LOCAL, cleanEnv, apiUrl, url, run } = require("./settings.cjs");
function buildWeb(app, staged = path.join(LOCAL, app)) {
  const target = path.join(LOCAL, "web-" + app);
  const toolkit = path.join(ROOT, "apps/teacher-miniapp");
  fs.mkdirSync(target, { recursive: true });
  fs.mkdirSync(path.join(target, "config"), { recursive: true });
  // Use the teacher workspace's installed Taro H5 plugin for both clients.
  if (!fs.existsSync(path.join(target, "node_modules")))
    fs.symlinkSync(
      path.join(toolkit, "node_modules"),
      path.join(target, "node_modules"),
      "dir",
    );
  for (const file of ["babel.config.js", "tsconfig.json", "package.json"])
    fs.copyFileSync(path.join(toolkit, file), path.join(target, file));
  fs.cpSync(path.join(staged, "src"), path.join(target, "src"), {
    recursive: true,
  });
  if (app === "teacher") {
    const file = path.join(target, "src/pages/workflow/index.tsx");
    const source = fs.readFileSync(file, "utf8");
    const page = source.replace(
      "const schedule = workflowSchedule(",
      "const schedule = usePreviewSchedule(",
    );
    if (page === source) throw Error("未找到一日流程的时间展示入口");
    fs.copyFileSync(
      path.join(__dirname, "miniapps/workflow-preview.ts"),
      path.join(target, "src/workflow-preview.ts"),
    );
    fs.writeFileSync(
      file,
      page + '\nimport { usePreviewSchedule } from "../../workflow-preview";\n',
    );
  }
  // H5 renders disabled=false as a present attribute on Taro custom elements.
  // Remove that single serialization artifact so enabled controls keep their own colors.
  const bridge = `<style>
    html{font-size:min(5.333333vw,23px)!important}
    body{font-family:-apple-system,"PingFang SC",sans-serif}
    /* The H5 tab bar overlays the viewport. Native tabs sit outside it. */
    .workflow-page .operation-mask{bottom:50px}
    .onboarding-home taro-button-core:is(.onboarding-refresh,.onboarding-academy){
      width:auto!important;flex:0 0 auto!important;white-space:nowrap;margin:0!important
    }
    .onboarding-home .home-topbar > taro-view-core:first-child{min-width:0;flex:1}
  </style>
  <script>
    const cleanButton = el=>{ if(el.matches?.('taro-button-core[disabled="false"]'))el.removeAttribute("disabled") };
    new MutationObserver(items=>items.forEach(item=>{
      cleanButton(item.target);
      for(const node of item.addedNodes){cleanButton(node);node.querySelectorAll?.('taro-button-core[disabled="false"]').forEach(cleanButton)}
    })).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});
  </script>`;
  // There is no native WeChat navigation bar in the embedded H5 build.
  fs.appendFileSync(
    path.join(target, "src/app.tsx"),
    `
    import LocalTaro from "@tarojs/taro";
    import { simulateNetwork } from "./api";
    ${app === "teacher" ? 'import { setWorkflowTime } from "./workflow-preview";' : ""}
    window.addEventListener("message", event => {
      if(event.origin !== ${JSON.stringify(url("home"))} || event.source !== window.parent) return;
      if(event.data?.type === "trial-network") return simulateNetwork(event.data.mode);
      ${app === "teacher" ? 'if(event.data?.type === "trial-workflow-time") return setWorkflowTime(event.data.time);' : ""}
      if(event.data !== "trial-back") return;
      if(LocalTaro.getCurrentPages().length > 1) LocalTaro.navigateBack({delta:1});
      else LocalTaro.showToast({title:"已在首页",icon:"none"});
    });
  `,
  );
  fs.writeFileSync(
    path.join(target, "src/index.html"),
    fs
      .readFileSync(path.join(toolkit, "src/index.html"), "utf8")
      .replace("</head>", bridge + "</head>")
      .replace(
        "锐之博托管企业端",
        app === "teacher" ? "企业端 · 本地验收" : "家长端 · 本地验收",
      ),
  );
  let config = fs.readFileSync(path.join(staged, "config/index.ts"), "utf8");
  // pnpm can resolve two peer variants of Taro React. Hooks and renderer must share PageContext.
  config = config.replace(
    "alias: {",
    'alias: {\n    "@tarojs/plugin-framework-react": resolve(__dirname, "../node_modules/@tarojs/plugin-framework-react"),',
  );
  fs.writeFileSync(path.join(target, "config/index.ts"), config);
  const output = run(
    path.join(target, "node_modules/.bin/taro"),
    ["build", "--type", "h5"],
    {
      cwd: target,
      env: {
        ...cleanEnv,
        TARO_APP_API_BASE_URL: apiUrl,
        TARO_APP_AUTH_MODE: "dev",
      },
    },
  );
  const dist = path.join(target, "dist");
  if (!fs.existsSync(path.join(dist, "index.html")))
    throw Error("浏览器版本编译失败 " + output.slice(-750));
  return dist;
}
if (require.main === module) buildWeb(process.argv[2], process.argv[3]);
module.exports = buildWeb;
