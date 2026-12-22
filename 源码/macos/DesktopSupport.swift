import Foundation
import Security

struct DesktopError: LocalizedError {
    let errorDescription: String?

    init(_ message: String) {
        errorDescription = message
    }
}

final class DesktopStorage {
    let root: URL
    let config: URL
    private let identifier: String
    private var lock: FileHandle?

    init(identifier: String, defaults: URL) throws {
        self.identifier = identifier
        let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                  appropriateFor: nil, create: true)
        root = support.appendingPathComponent(identifier, isDirectory: true)
        config = root.appendingPathComponent("config", isDirectory: true)
        try FileManager.default.createDirectory(at: config, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        let descriptor = open(config.appendingPathComponent("desktop.lock").path,
                              O_RDWR | O_CREAT | O_CLOEXEC, 0o600)
        guard descriptor >= 0 else { throw DesktopError("无法打开本地配置目录。") }
        let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        guard flock(descriptor, LOCK_EX | LOCK_NB) == 0 else {
            throw DesktopError("Prompt Optimizer 已经在运行。")
        }
        lock = handle

        let providers = config.appendingPathComponent("providers.json")
        if !FileManager.default.fileExists(atPath: providers.path) {
            try Data(contentsOf: defaults).write(to: providers, options: .atomic)
        }
    }

    private var keychainQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: identifier,
         kSecAttrAccount as String: "api-credentials"]
    }

    func loadKeys() throws -> [String: String] {
        var query = keychainQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return [:] }
        guard status == errSecSuccess, let data = result as? Data else { throw keychainError(status) }
        do {
            return try JSONDecoder().decode([String: String].self, from: data)
        } catch {
            throw DesktopError("无法读取钥匙串中的 API 密钥。")
        }
    }

    func saveKeys(_ keys: [String: String]) throws {
        let query = keychainQuery
        if keys.isEmpty {
            let status = SecItemDelete(query as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw keychainError(status) }
            return
        }
        let data = try JSONEncoder().encode(keys)
        let status = SecItemUpdate(query as CFDictionary, [kSecValueData: data] as CFDictionary)
        if status == errSecSuccess { return }
        guard status == errSecItemNotFound else { throw keychainError(status) }
        var item = query
        item[kSecValueData as String] = data
        let inserted = SecItemAdd(item as CFDictionary, nil)
        guard inserted == errSecSuccess else { throw keychainError(inserted) }
    }

    private func keychainError(_ status: OSStatus) -> DesktopError {
        DesktopError("无法访问 macOS 钥匙串（\(status)）。请检查登录钥匙串权限。")
    }

    func read(_ name: String) -> [String: Any] {
        let file = config.appendingPathComponent(name)
        guard let data = try? Data(contentsOf: file),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return [:] }
        return object
    }

    func write(_ name: String, _ value: [String: Any]) throws {
        let file = config.appendingPathComponent(name)
        try JSONSerialization.data(withJSONObject: value).write(to: file, options: .atomic)
    }

    func saveBackground(_ image: Any?) throws -> Bool {
        if image is NSNull {
            let file = config.appendingPathComponent("background.json")
            if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
            return true
        }
        guard let image = image as? String, image.utf8.count <= 21 * 1024 * 1024,
              let separator = image.firstIndex(of: ","),
              ["data:image/png;base64", "data:image/jpeg;base64", "data:image/webp;base64", "data:image/gif;base64"]
                .contains(String(image[..<separator])),
              let data = Data(base64Encoded: String(image[image.index(after: separator)...])),
              data.count <= 15 * 1024 * 1024
        else { return false }
        try write("background.json", ["image": image])
        return true
    }
}

@MainActor
final class Gateway {
    private let token = UUID().uuidString + UUID().uuidString
    private let process = Process()
    private let input = Pipe()
    private let output = Pipe()
    private var startup = Data()
    private let session: URLSession
    private(set) var origin: URL?

    init(resources: URL, node: URL, root: URL, keys: [String: String]) throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 10
        configuration.connectionProxyDictionary = [:]
        session = URLSession(configuration: configuration)
        process.executableURL = node
        process.arguments = [resources.appendingPathComponent("assets/desktop-server.cjs").path]
        process.currentDirectoryURL = root
        var environment = ProcessInfo.processInfo.environment
        environment.removeValue(forKey: "NODE_OPTIONS")
        environment.removeValue(forKey: "NODE_PATH")
        environment["PROMPT_OPTIMIZER_DESKTOP_TOKEN"] = token
        environment["PROMPT_OPTIMIZER_PROJECT_ROOT"] = root.path
        environment["PROMPT_OPTIMIZER_DESKTOP_KEYS"] = String(decoding: try JSONEncoder().encode(keys), as: UTF8.self)
        process.environment = environment
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
    }

    func start(ready: @escaping @MainActor (URL?) -> Void,
               exited: @escaping @MainActor () -> Void) throws {
        let handle = output.fileHandleForReading
        handle.readabilityHandler = { [weak self] file in
            let data = file.availableData
            if data.isEmpty { file.readabilityHandler = nil }
            DispatchQueue.main.async {
                guard let self, self.origin == nil else { return }
                self.startup.append(data)
                if let newline = self.startup.firstIndex(of: 10) {
                    let line = self.startup[..<newline]
                    if let object = try? JSONSerialization.jsonObject(with: line) as? [String: Int],
                       let port = object["port"], (1...65535).contains(port) {
                        self.origin = URL(string: "http://127.0.0.1:\(port)")
                    }
                    ready(self.origin)
                } else if data.isEmpty || self.startup.count > 1024 {
                    ready(nil)
                }
            }
        }
        process.terminationHandler = { _ in DispatchQueue.main.async { exited() } }
        try process.run()
    }

    func stop() {
        output.fileHandleForReading.readabilityHandler = nil
        process.terminationHandler = nil
        try? input.fileHandleForWriting.close()
        session.invalidateAndCancel()
    }

    func request(_ path: String, payload: [String: String]? = nil) async throws -> [String: Any] {
        guard let origin else { throw DesktopError("本地服务尚未就绪。") }
        var request = URLRequest(url: origin.appendingPathComponent(path))
        if let payload {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            request.httpBody = try JSONEncoder().encode(payload)
        }
        let (data, response) = try await session.data(for: request)
        guard let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let response = response as? HTTPURLResponse
        else { throw DesktopError("本地服务返回了无效的数据。") }
        guard response.statusCode == 200 else {
            throw DesktopError(result["error"] as? String ?? "本地服务请求失败。")
        }
        return result
    }
}
