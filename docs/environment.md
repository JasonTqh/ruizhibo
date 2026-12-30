# 前端环境配置

管理后台和两个小程序在本地开发模式下默认使用以下地址。

```text
http://localhost:3000/api
```

小程序 API 地址需包含协议和 `/api` 路径。管理后台生产构建默认使用同源 `/api`。修改环境文件后需要重新启动对应开发进程。

## 管理后台

```powershell
Copy-Item apps/admin-web/.env.example apps/admin-web/.env.local
```

配置项：

```text
VITE_API_BASE_URL=http://localhost:3000/api
```

## 教师小程序

```powershell
Copy-Item apps/teacher-miniapp/.env.example apps/teacher-miniapp/.env.local
```

配置项：

```text
TARO_APP_API_BASE_URL=http://localhost:3000/api
```

## 家长小程序

```powershell
Copy-Item apps/parent-miniapp/.env.example apps/parent-miniapp/.env.local
```

配置项：

```text
TARO_APP_API_BASE_URL=http://localhost:3000/api
```

## 真机联调

手机不能通过 `localhost` 访问电脑。把两个小程序的地址改为电脑局域网 IP，例如：

```text
TARO_APP_API_BASE_URL=http://192.168.1.20:3000/api
```

同时保证手机与电脑处于同一网络，Windows 防火墙允许访问 3000 端口，API 服务监听可被局域网访问的地址。

## 测试与生产

两个小程序的微信发布构建默认使用 `https://api.ruizhibo.com/api` 和微信登录。教师端发布地址由构建配置固定。家长端可显式指定其他 HTTPS 联调地址，发布构建会拒绝 HTTP 或开发登录。请勿沿用本地开发的环境变量。开发调试使用各自的 `dev:weapp` 或本机验收启动器。

两个小程序构建完成后，执行 `pnpm verify:miniapp-release` 检查正式域名体验包。命令只读核对两个 `dist` 中的项目配置、实际登录模式、地址、页面及脚本，不会上传。Taro 升级后如无法识别编译常量，请先核对输出并更新校验规则。

测试和生产环境应使用已备案并配置到微信公众平台的 HTTPS 域名，例如：

```text
VITE_API_BASE_URL=https://test-api.example.com/api
TARO_APP_API_BASE_URL=https://test-api.example.com/api
```

不要把 `.env.local`、真实域名凭据或密钥提交到 Git；仓库只提交 `.env.example`。
