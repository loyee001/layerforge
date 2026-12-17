# LayerForge

LayerForge is a 3D printing request manager with a native WeChat Mini Program, a Next.js backend and SQLite. Members can sign in, earn daily rewards, request prints and appeal decisions. An administrator can create and manage subaccounts and review requests from the same queue.

## 在微信开发者工具中运行

使用 Node.js 22.13 或更新版本，并安装微信开发者工具。下载源码后，在项目根目录执行以下命令。

```sh
node scripts/local-init.mjs
cd server
npm ci
npm run build
npm start
```

保持服务运行。在微信开发者工具中导入项目根目录，选择小程序项目，使用游客模式编译。根目录包含 `project.config.json`，其中 `miniprogramRoot` 指向原生客户端。Mac 用户也可以从根目录执行 `bash 启动LayerForge小程序.command`。如果开发者工具未开启命令行服务，请直接在工具的最近项目列表中打开 LayerForge。

初次在新目录运行初始化脚本时，它会创建独立的本地配置和随机初始密码。已有配置会保留。每个部署管理自己的账号，公开仓库不附带任何真实用户密码或数据库。

## 使用管理员账号

1. 在「打印申请」或「我的申请」点「登录 / 注册」。独立版管理员的用户名是 `admin`，初始密码保存在本机 `.local/initial-admin.txt` 中。连接已有工坊时请使用该工坊的管理员凭据。
2. 登录后进入「我的申请 → 账号设置」，修改初始密码并生成找回码。找回码只显示一次。修改密码后，原来的找回码和其他设备上的登录会失效。
3. 打开「子账号管理 → 新建子账号」，输入用户名和初始密码。子账号可以自行登录、修改密码、签到、申请和申诉，只能查看本人的记录。
4. 在子账号列表中按用户名搜索，可停用、重新启用或重置密码。停用或重置密码会让现有会话失效，之前的记录与余额保留。管理员只能管理自己创建的子账号，不能接管其他人注册的账号。
5. 打开「审核申请」处理待审核记录。选择不通过时填写原因。申请人可以发起申诉，管理员切换到「申诉待复审」后可选「复审通过」或「复审不通过」。历次意见都保存在审核记录中。

## 提交和签到

- 阅读并同意 100 条规则后，填写物品名称，选择一种颜色和打印速度。点击规则名称可以查看对应条款。无需上传图片或模型。
- 速度有 66%、100%、124% 和 166%。选择后两档需要确认打印质量风险。
- 每个账号前 3 次申请免成长值，从第 4 次起每次成功提交扣 5 点。申诉和重复发送同一笔申请不重复计费。未通过的申请也计入次数。
- 按北京时间每天可签到一次，首次获得 4 点，以后每次增加 1 点，第 12 天起固定为 15 点。按累计次数计算，漏签不清零。
- 申请和审核只记录需求，实际建模、开机打印和费用确认另行安排。默认关闭在线收款。

## 数据和部署

| 目录 | 用途 |
| --- | --- |
| `miniprogram/` | 原生 WXML、WXSS、JavaScript、图标和本地 3D 预览 |
| `server/app/api/mini/` | Next.js 原生客户端接口 |
| `server/lib/` | 账号、权限、SQLite、成长值、审核和可选支付适配器 |
| `server/app/` | Next.js 路由及电脑端申请和审核界面 |
| `scripts/` | 初始化和生成正式小程序工程 |
| `tests/`、`server/tests/` | 客户端、接口、权限和跨端测试 |

默认独立版将数据保存在 `server/data/print.sqlite`。在这套部署中，电脑端和小程序用同一工坊账号登录。电脑端审核入口 `/inbox` 使用独立的负责人凭据，小程序用 `admin` 账号。

如需接入已经运行的工坊，参见[上线与同步配置](上线配置.md)。同步模式将小程序请求转发到既有工坊的受信任接口。既有工坊负责保存业务记录和电脑端审核。网络异常时不会切换到另一套数据。

## 验证

先完成构建，再从项目根目录运行测试。

```sh
cd server
npm run check
npm test
cd ..
node tests/mini.cjs --integration
```

`npm test` 使用临时数据库，覆盖管理员权限、子账号、跨端登录与签到、成长值、提交、申诉、复审和密码变更。小程序页面逻辑测试使用模拟的微信网络接口连接真实 Next.js 进程。微信界面布局仍需在开发者工具或真机检查。

另可在 `server` 中安装 Playwright 并使用本机 Chrome 执行 `npm run test:ui`。可选支付集成测试 `node tests/payments.mjs` 需要独立的 Loyee Pay 源码，请用 `LOYEE_PAY_SOURCE_DIR` 指定目录。测试不发起真实付款。
