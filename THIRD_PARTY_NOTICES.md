# 第三方组件

本项目的 macOS 版使用以下组件：

| 组件 | 版本 | 许可证 | 用途 |
|---|---|---|---|
| [Node.js](https://nodejs.org/) | 24.24.0 | MIT 及其第三方许可证 | 内置本地网关运行时（arm64 + x86_64，`lipo` 合并） |
| Swift / AppKit / WebKit | 随 Xcode CLT | Apple 各自许可 | 原生窗口、WKWebView |
| [GitHub Actions](https://github.com/features/actions) | — | 仅构建流程 | 当前离线构建不使用 |

## 关于 Node.js

`macos/build.sh` 在构建时从 <https://nodejs.org/dist/> 下载对应架构的 Node.js，并用脚本内固定的 SHA-256 校验，随后：

- 把两个架构的 `node` 用 `lipo` 合并为通用二进制
- 把 Node.js 的 `LICENSE` 复制到应用包内的 `Contents/Resources/licenses/Node.txt`

因此**每一个分发出去的 `.app` / `.dmg` 都自带完整的 Node.js 许可证文本**，无需额外附带。

Node.js 的完整许可证集合见其发行包中的 `LICENSE` 以及源码树内的 `deps/` 目录。

## 共享代码

macOS 版与 [Windows 版](https://github.com/mark756-66/PromptToOpen) 共享以下文件（逐字节一致）：

- `server.cjs`、`optimization.cjs`、`profiles.js`
- `tests/*.test.cjs`

这些文件属于本项目原创代码，其第三方依赖与 Windows 版相同，见 Windows 仓库的 `THIRD_PARTY_NOTICES.md` 与 `源码/licenses/`。
