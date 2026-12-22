# Prompt Optimizer macOS 版

Prompt Optimizer 将原文交给所选模型，生成保留原意的改写结果。应用提供可编辑的原文和结果、流式输出、取消、复制、多个模型档案和外观设置。支持 DeepSeek 和兼容 Responses 或 Chat Completions 的接口。Codex CLI 档案目前为预留入口。

## 系统版本与芯片

打开苹果菜单  →「关于本机」，查看 **macOS 版本**和「芯片」或「处理器」。

| 环境 | 当前版本的兼容性 |
| --- | --- |
| macOS Ventura 13.5 及以上 | 构建目标。应用主程序、内置 Node.js 的两个架构以及应用的最低版本声明均为 13.5。 |
| Ventura 13.0–13.4、Monterey 12 及更早版本 | 低于最低版本。请先确认设备能否升级到 13.5 或更高版本。 |
| Apple 芯片（arm64） | 通用包可原生启动。已在 macOS 27.3 的 Apple 芯片 Mac 上实测。 |
| Intel（x86_64） | 主程序和内置网关都有 Intel 构建。尚未在 Intel 真机验证。 |

macOS 13.5 是最低构建目标，其他系统版本尚未逐一实测。应用内置 Node.js 24.24.0，并使用系统的 WKWebView。普通安装无需 Xcode、Homebrew、Python 或另装 Node.js，无需借助 Rosetta 运行 Apple 芯片版本。

## 安装与首次使用

1. 打开 `Prompt Optimizer-macOS.dmg`，将「Prompt Optimizer」拖到「Applications」，再从「应用程序」打开。若手头已有完整的 `.app`，也可以直接双击。
2. 点击工作区底部的「设置密钥」，选择模型档案，输入自己的 API 密钥后点击「保存配置」。
3. 返回工作区，输入原文，点击「优化」或按 **⌘ Return**。生成期间可点击「取消」。

当前应用使用本地临时签名，尚未进行 Apple 公证。下载或接收文件后，Gatekeeper 可能提示无法验证开发者。确认镜像来源后，可按 Apple 的说明在「系统设置 → 隐私与安全性」单独处理此应用。托管设备若未提供该选项，请联系设备管理员。[Apple 的应用打开与安全提示说明](https://support.apple.com/zh-cn/102445)

## macOS 与 Windows 的区别

| 项目 | macOS | Windows |
| --- | --- | --- |
| 安装入口 | `.dmg` 或 `.app` | `启动 Prompt Optimizer.cmd` 或 `app/Prompt Optimizer.exe`，需保留配套运行文件 |
| 桌面界面 | Swift、AppKit 和系统 WKWebView | Python、pywebview 和 Microsoft Edge WebView2 |
| 窗口与快捷键 | 左上角系统窗口按钮，⌘ Return 优化，⌘ Q 退出并关闭本地网关 | 应用内窗口按钮，Ctrl+Enter 优化，关闭窗口结束网关 |
| 模型档案与外观 | 当前账户的 Application Support 目录 | 便携包的 `config/` |
| API 密钥 | 当前账户的登录钥匙串 | Windows DPAPI 加密后的 `config/credentials.dpapi` |

macOS 版的配置目录是 `~/Library/Application Support/io.github.mark756-66.promptoptimizer/config/`。首次运行会在这里生成 `providers.json`，外观及自定义背景分别保存在 `appearance.json` 和 `background.json`。可在 Finder 按 **⇧⌘G** 打开这个目录。应用移到别处或替换新版本后，同一账户仍使用该位置。

### 从 Windows 迁移

1. 先在 Mac 上启动一次应用以生成配置目录，再按 ⌘ Q 退出。
2. 备份 Mac 上的 `providers.json`，再把 Windows 版的同名文件复制到 Mac 的配置目录。需要保留两边档案时，可以在应用内逐个新增。
3. 在 Mac 上重新打开应用，为各档案重新输入密钥。Windows 的 `credentials.dpapi` 绑定 Windows 账户，macOS 版从登录钥匙串读取密钥。

点击「优化」后，原文会发送到当前档案的 API 地址。提示词和结果不持久保存。移除 `.app` 后，配置目录和钥匙串条目仍保留，便于下次安装时恢复。

## 常见问题

| 现象 | 排查方式 |
| --- | --- |
| 系统提示版本过低 | 在「关于本机」核对是否达到 **13.5**。符合条件的设备可在「软件更新」中升级。 |
| Finder 提示无法验证开发者，或应用无法打开 | 先把应用完整复制到「应用程序」并核对来源。对照上方的 Apple 指南处理 Gatekeeper 提示。文件在传输中损坏时，请从可信来源重新取得完整镜像。 |
| 提示应用已在运行 | 从 Dock 切回已有窗口，或按 ⌘ Q 退出后再打开。应用按当前账户的配置目录限制单实例，`desktop.lock` 文件在退出后可以留在原处。 |
| 提示无法访问钥匙串，或显示尚未设置密钥 | 使用之前保存密钥的 macOS 登录账户，确认「登录」钥匙串可访问。更换电脑、账户或从 Windows 迁移后，请在应用里重新输入。 |
| 已配置密钥但优化失败 | 「已配置」仅表示本机检测到了密钥。再检查模型名、基础地址、协议和服务商额度。公司代理或 VPN 也可能影响 Node 网关访问服务商。 |
| 白屏或本地服务启动失败 | 退出并重新打开完整的 `.app`，确认当前账户能写入上述配置目录。应用的网关使用随机本机端口，源码网页预览才使用固定端口 4173。 |

本机验证覆盖窗口启动、钥匙串保存与移除、模拟模型流式输出、剪贴板、外观恢复和退出清理。真实模型调用由使用者自己的密钥、网络和服务商账户决定，本次发布验证使用本地模拟服务。

## 源码与重新构建

项目根目录的 `源码/` 是维护入口。macOS 发布目录和 DMG 内的 `源码/` 包含 Mac 桌面代码、共享界面、Node 网关、默认配置、测试与许可证。若从 DMG 取源码，请先把整个 `源码` 文件夹复制到可写目录。

| 路径 | 内容 |
| --- | --- |
| `源码/macos/PromptOptimizer.swift` | AppKit 窗口、WKWebView 与桌面桥接 |
| `源码/macos/DesktopSupport.swift` | 本地配置、钥匙串、单实例锁和 Node 子进程 |
| `源码/macos/Info.plist`、`macos/build.sh` | 应用元数据、通用包构建与本地签名 |
| `源码/app.js`、`desktop.js`、`config-ui.js` | 工作区、桌面桥接前端和设置页面 |
| `源码/server.cjs`、`optimization.cjs`、`profiles.js` | 本地 API、模型协议适配及档案校验 |

在装有支持 arm64 和 x86_64 的 macOS SDK 的 Mac 上安装 Xcode Command Line Tools。构建需要网络下载两种架构的 Node.js，并校验下载文件。使用终端进入 `源码` 所在目录后运行：

```sh
./源码/macos/build.sh ./macOS
```

输出为 `macOS/Prompt Optimizer.app`。若要从完整项目用现有的签名应用重新组装 DMG 和源码副本，可在项目根目录运行：

```sh
python3 ./源码/macos/package-dmg.py
```

可使用 `lipo -archs` 检查架构，使用 `xcrun vtool -show-build` 检查最低系统版本。对外发布前，应在最低支持版本和 Intel 实机上补测，并完成 Developer ID 签名及公证。

离线预览可进入 `源码`，用 Node.js 20+ 运行 `node server.cjs`，然后打开 `http://127.0.0.1:4173`。该入口适合调试网页和网关。更换 Node 或编译目标后，应同时核对应用主程序、Node 二进制以及 `Info.plist` 的最低系统版本。
