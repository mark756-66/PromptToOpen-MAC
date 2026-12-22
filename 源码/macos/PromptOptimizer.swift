import AppKit
import WebKit

@main
@MainActor
final class PromptOptimizer: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    private var window: NSWindow?
    private var gateway: Gateway?
    private var storage: DesktopStorage?
    private var keys: [String: String]?
    private var savingKey = false
    private var starting = true
    private var failed = false

    static func main() {
        let application = NSApplication.shared
        let delegate = PromptOptimizer()
        application.delegate = delegate
        application.setActivationPolicy(.regular)
        application.run()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMenu()
        NSApp.activate(ignoringOtherApps: true)
        do {
            guard let resources = Bundle.main.resourceURL,
                  let identifier = Bundle.main.bundleIdentifier,
                  let executable = Bundle.main.executableURL else {
                throw DesktopError("应用资源不完整，请重新构建应用。")
            }
            let node = executable.deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("Helpers/node")
            let storage = try DesktopStorage(identifier: identifier,
                                             defaults: resources.appendingPathComponent("default-providers.json"))
            self.storage = storage
            do { keys = try storage.loadKeys() }
            catch { showAlert(error.localizedDescription) }

            let gateway = try Gateway(resources: resources, node: node, root: storage.root, keys: keys ?? [:])
            self.gateway = gateway
            try gateway.start(ready: { [weak self] origin in
                guard let self, self.starting, !self.failed else { return }
                guard let origin else { self.fail("本地服务未能启动。"); return }
                self.starting = false
                self.showWindow(origin: origin)
            }, exited: { [weak self] in
                self?.fail("本地服务已停止，请重新打开 Prompt Optimizer。")
            })
            DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
                if self?.starting == true { self?.fail("等待本地服务启动超时。") }
            }
        } catch {
            fail((error as? DesktopError)?.localizedDescription ?? "无法启动应用，请检查应用资源和配置目录。")
        }
    }

    private func showWindow(origin: URL) {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        let controller = configuration.userContentController
        controller.addScriptMessageHandler(self, contentWorld: .page, name: "promptOptimizer")
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        view.uiDelegate = self

        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 720, height: 680),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.title = "Prompt Optimizer"
        window.contentMinSize = NSSize(width: 620, height: 600)
        window.isReleasedWhenClosed = false
        window.contentView = view
        window.center()
        self.window = window
        window.makeKeyAndOrderFront(nil)

        guard var address = URLComponents(url: origin, resolvingAgainstBaseURL: false) else {
            fail("本地服务地址无效。")
            return
        }
        address.queryItems = [URLQueryItem(name: "desktop", value: "1")]
        if let url = address.url { view.load(URLRequest(url: url)) }
    }

    private func isLocal(_ url: URL?) -> Bool {
        guard let url, let origin = gateway?.origin else { return false }
        return url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        decisionHandler(navigationAction.targetFrame?.isMainFrame == true && isLocal(navigationAction.request.url)
                        ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail("无法加载应用界面。") }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        guard frame.isMainFrame, isLocal(frame.request.url), let window else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.allowedContentTypes = [.png, .jpeg, .webP, .gif]
        panel.beginSheetModal(for: window) { result in completionHandler(result == .OK ? panel.urls : nil) }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, isLocal(message.frameInfo.request.url),
              let payload = message.body as? [String: Any], let method = payload["method"] as? String,
              let args = payload["args"] as? [Any] else {
            replyHandler(nil, "无效的桌面请求。")
            return
        }
        Task {
            do { replyHandler(try await call(method, args), nil) }
            catch { replyHandler(nil, (error as? DesktopError)?.localizedDescription ?? "桌面操作未能完成。") }
        }
    }

    private func call(_ method: String, _ args: [Any]) async throws -> Any {
        guard let storage, let window else { throw DesktopError("桌面窗口尚未就绪。") }
        switch method {
        case "load_appearance":
            var appearance = storage.read("appearance.json")
            appearance["image"] = storage.read("background.json")["image"]
            return appearance
        case "save_appearance":
            guard let value = args.first as? [String: Any], let theme = value["theme"] as? String,
                  ["light", "dark"].contains(theme), let background = value["background"] as? String,
                  ["mist", "dusk", "plain", "custom"].contains(background),
                  let opacity = value["opacity"] as? Double, (55...100).contains(opacity) else { return false }
            try storage.write("appearance.json", ["theme": theme, "opacity": opacity, "background": background])
            return true
        case "save_background":
            return try storage.saveBackground(args.first)
        case "read_clipboard":
            let value = NSPasteboard.general.string(forType: .string) ?? ""
            guard value.utf16.count <= 50000 else { throw DesktopError("剪贴板内容过长。") }
            return value
        case "copy_text":
            guard let value = args.first as? String, value.utf16.count <= 200000 else {
                throw DesktopError("复制内容无效。")
            }
            NSPasteboard.general.clearContents()
            guard NSPasteboard.general.setString(value, forType: .string) else { throw DesktopError("无法写入剪贴板。") }
            return true
        case "set_pinned":
            let pinned = args.first as? Bool ?? false
            window.level = pinned ? .floating : .normal
            return pinned
        case "key_status":
            let variable = try await credentialIdentifier(for: args.first)
            return ["configured": variable.flatMap { keys?[$0] }?.isEmpty == false, "supported": variable != nil]
        case "save_key":
            guard args.count == 2, let profileID = args[0] as? String, let raw = args[1] as? String else {
                throw DesktopError("密钥格式无效。")
            }
            return try await saveKey(profileID: profileID, raw: raw, storage: storage)
        default:
            throw DesktopError("不支持的桌面操作。")
        }
    }

    private func credentialIdentifier(for id: Any?) async throws -> String? {
        guard let id = id as? String, let gateway else { return nil }
        let config = try await gateway.request("/api/config")
        let profiles = config["profiles"] as? [[String: Any]] ?? []
        let credential = profiles.first { $0["id"] as? String == id }?["credential"] as? [String: String]
        return credential?["envVar"]
    }

    private func saveKey(profileID: String, raw: String, storage: DesktopStorage) async throws -> [String: Bool] {
        guard !savingKey else { throw DesktopError("正在保存密钥，请稍候。") }
        guard raw.utf16.count <= 4096, !raw.unicodeScalars.contains(where: { $0.value < 32 }) else {
            throw DesktopError("密钥格式无效。")
        }
        savingKey = true
        defer { savingKey = false }
        let previous = try keys ?? storage.loadKeys()
        guard let gateway, let variable = try await credentialIdentifier(for: profileID) else {
            throw DesktopError("请选择已保存的 API 档案。")
        }
        let key = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        var updated = previous
        updated[variable] = key.isEmpty ? nil : key
        try storage.saveKeys(updated)
        do {
            _ = try await gateway.request("/api/desktop/key", payload: ["profileId": profileID, "key": key])
            keys = updated
        } catch {
            do { try storage.saveKeys(previous) }
            catch {
                keys = updated
                throw DesktopError("密钥已写入钥匙串，请重新打开应用加载新密钥。")
            }
            throw error
        }
        return ["ok": true, "configured": !key.isEmpty]
    }

    private func installMenu() {
        let menu = NSMenu()
        func addMenu(_ title: String) -> NSMenu {
            let item = NSMenuItem()
            menu.addItem(item)
            let submenu = NSMenu(title: title)
            item.submenu = submenu
            return submenu
        }
        addMenu("Prompt Optimizer").addItem(withTitle: "退出 Prompt Optimizer", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = addMenu("编辑")
        edit.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        let windows = addMenu("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = windows
        NSApp.mainMenu = menu
    }

    private func showAlert(_ message: String) {
        let alert = NSAlert()
        alert.messageText = "Prompt Optimizer"
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        alert.runModal()
    }

    private func fail(_ message: String) {
        guard !failed else { return }
        failed = true
        gateway?.stop()
        showAlert(message)
        NSApp.terminate(nil)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) { gateway?.stop() }
}
