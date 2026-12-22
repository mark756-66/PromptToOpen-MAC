# Prompt Optimizer · macOS

[Prompt Optimizer](https://github.com/mark756-66/PromptToOpen) 的 macOS 版本：把原文交给所选模型，生成**保留原意、整理表达**的改写结果。

本仓库是独立的 macOS 实现，与 Windows 版**共享界面与 Node 网关**，桌面层用 **Swift + AppKit + WKWebView** 重写。

---

## 获取可运行版本

**Releases** → `Prompt Optimizer-macOS.dmg`（约 82 MB，内置 Node 24 双架构）

1. 打开 DMG，把「Prompt Optimizer」拖进「Applications」
2. 从「应用程序」启动
3. 点「设置密钥」，选择档案，填入自己的 API 密钥

> ⚠️ 当前使用 **ad-hoc 本地签名，未经 Apple 公证**。首次打开 macOS 会提示「无法验证开发者」。
> 确认来源后：右键应用 →「打开」，或到「系统设置 → 隐私与安全性」里单独允许。
> 详见 [docs/macOS-使用说明.md](docs/macOS-使用说明.md)。

---

## 系统要求

| 项目 | 要求 |
|---|---|
| macOS | **13.5（Ventura）及以上** |
| 芯片 | Apple Silicon（arm64）原生支持；Intel（x86_64）有构建但**未在真机验证** |
| 运行时 | 无需 Docker，无需 Homebrew；Node 24 已内置 |
| 界面 | 系统 WKWebView |

> 低于 13.5 的系统不在支持范围。Apple 芯片无需 Rosetta。

---

## 与 Windows 版的差异

| 项目 | macOS | Windows |
|---|---|---|
| 安装 | `.dmg` / `.app` | 解压 zip，双击 `.cmd` |
| 桌面层 | Swift + AppKit + WKWebView | Python + pywebview + WebView2 |
| 优化快捷键 | ⌘ Return | Ctrl + Enter |
| 配置位置 | `~/Library/Application Support/io.github.mark756-66.promptoptimizer/config/` | 便携包内的 `config/` |
| 密钥存储 | macOS 登录钥匙串（Keychain） | Windows DPAPI（`credentials.dpapi`） |

**共享部分**（与 Windows 版逐字节一致，见 `server.cjs` / `optimization.cjs` / `profiles.js`）：

- 模型协议适配（Responses / Chat Completions）
- 流式解析、取消、超时
- 配置结构与校验
- 全部单元测试

---

## 从源码构建

需要 macOS + Xcode Command Line Tools（提供 `swiftc`、`xcrun`、`lipo`、`codesign`）：

```sh
cd 源码
./macos/build.sh ../macOS
```

脚本会：

1. 下载 arm64 与 x86_64 两个版本的 Node 24.24.0，并做 SHA-256 校验
2. 用 `swiftc` 分别编译两种架构，再用 `lipo` 合并成通用二进制
3. 组装 `.app` 并做 ad-hoc 签名

输出：`macOS/Prompt Optimizer.app`

重新组装 DMG：

```sh
python3 ./源码/macos/package-dmg.py
```

### 网页预览（不构建 .app）

```sh
cd 源码
node server.cjs
# 打开 http://127.0.0.1:4173
```

---

## 跑测试

共享网关逻辑的测试可直接在任意平台运行：

```sh
cd 源码
node --test tests/profiles.test.cjs tests/optimization.test.cjs tests/optimization-service.test.cjs tests/desktop-service.test.cjs
```

全部使用本地模拟服务，不调用真实 API、不消耗额度。

---

## 目录结构

```
PromptToOpen-MAC/
├── LICENSE
├── README.md
├── docs/
│   └── macOS-使用说明.md      ← 面向使用者的详细说明
└── 源码/
    ├── macos/
    │   ├── PromptOptimizer.swift     AppKit 窗口、WKWebView、JS 桥接、菜单
    │   ├── DesktopSupport.swift      配置目录、Keychain、单实例锁、Node 子进程
    │   ├── Info.plist                应用元数据（最低 13.5）
    │   ├── build.sh                  通用包构建 + ad-hoc 签名
    │   └── package-dmg.py            DMG 组装
    ├── app.js / index.html / styles.css / config-ui.js / desktop.js
    ├── server.cjs / optimization.cjs / profiles.js / desktop-server.cjs
    ├── config/providers.json         默认档案
    └── tests/                        共享测试
```

---

## 安全设计

- API 密钥存 macOS **登录钥匙串**（`kSecClassGenericPassword`，按 bundle id 隔离），不落明文文件
- Node 子进程启动前清除 `NODE_OPTIONS` / `NODE_PATH`
- 密钥经 `PROMPT_OPTIMIZER_DESKTOP_KEYS` 传给网关，网关**读取后立即从环境变量中删除**
- 本地网关只监听 `127.0.0.1` 随机端口，带一次性桌面令牌
- WKWebView 使用 `nonPersistent` 数据存储；导航只允许本地 origin
- 提示词与结果不持久保存

---

## 已知限制

- 未做 Developer ID 签名与公证，Gatekeeper 会提示
- Intel 版未在真实 Intel Mac 上验证
- 无全局快捷键、不读取外部窗口
- Codex CLI 档案仅预留

---

## 许可证

[MIT](LICENSE)

---

## 相关仓库

- Windows 版：[mark756-66/PromptToOpen](https://github.com/mark756-66/PromptToOpen)
