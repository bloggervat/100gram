import Foundation
import Security
import TelegramCore

/// Optional cross-user profile sync. The Telegram bot verifies the real sender ID before
/// the Worker issues a token; the app never submits an arbitrary ID as its identity.
public final class AyuProfileSyncClient {
    public struct Link: Equatable {
        public let code: String
        public let botURL: URL
    }

    public static let shared = AyuProfileSyncClient()
    private static let endpointKey = "100gram.profileSync.endpoint"
    private static let defaultEndpoint = "https://100gram-profile-sync.catgor88.workers.dev"
    private static let keychainService = "one.100gram.profile-sync"
    private static let allowedFields: Set<String> = [
        "nameStyle", "badge", "badges", "tags", "frame", "frameScale", "giftActions",
        "messageFrame", "usernames", "nfts", "label", "labelKind", "labelText"
    ]

    private let lock = NSLock()
    private var generations: [Int64: UUID] = [:]
    private var fetchingPeers = Set<Int64>()
    private var fetchedAt: [Int64: Date] = [:]
    private var extras: [Int64: [String]] = [:]
    private var verifiedRoles: [Int64: Set<String>] = [:]
    private var retryAfter: [Int64: Date] = [:]
    private var actionObserver: NSObjectProtocol?

    private init() {
        self.actionObserver = NotificationCenter.default.addObserver(
            forName: Notification.Name("100gram.local.profile.actions.changed"),
            object: nil,
            queue: .main,
            using: { [weak self] notification in
                guard let self, let peerId = notification.userInfo?["peerId"] as? Int64 else { return }
                self.publishLocalProfile(peerId: peerId)
            }
        )
    }

    deinit {
        if let actionObserver = self.actionObserver {
            NotificationCenter.default.removeObserver(actionObserver)
        }
    }

    private func generation(_ id: Int64) -> UUID? {
        self.lock.lock()
        defer { self.lock.unlock() }
        return self.generations[id]
    }

    public func logout(peerId: Int64) {
        self.lock.lock()
        self.generations[peerId] = UUID()
        self.verifiedRoles.removeValue(forKey: peerId)
        self.extras.removeValue(forKey: peerId)
        self.retryAfter.removeValue(forKey: peerId)
        self.fetchedAt.removeValue(forKey: peerId)
        let token = self.readToken(peerId: peerId)
        self.deleteToken(peerId: peerId)
        self.lock.unlock()
        for key in ["100gram.profile.local.\(peerId)", "100gram.local.actions.\(peerId)", self.deletedKey(peerId: peerId)] {
            UserDefaults.standard.removeObject(forKey: key)
        }
        if let token {
            self.request(path: "v1/session", method: "DELETE", token: token) { _ in }
        }
        DispatchQueue.main.async {
            AyuSupportersManager.shared.applyLocalProfile(peerId: peerId, values: [:])
        }
    }

    private func publishLocalProfile(peerId: Int64) {
        var values = UserDefaults.standard.dictionary(forKey: "100gram.profile.local.\(peerId)") ?? [:]
        let actions = UserDefaults.standard.dictionary(forKey: "100gram.local.actions.\(peerId)") ?? [:]
        if !actions.isEmpty {
            values["giftActions"] = actions
        }
        self.publish(peerId: peerId, values: values)
    }

    public var endpoint: String? {
        return UserDefaults.standard.string(forKey: Self.endpointKey) ?? Self.defaultEndpoint
    }

    @discardableResult
    public func setEndpoint(_ value: String) -> Bool {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let components = URLComponents(string: trimmed),
              components.scheme?.lowercased() == "https",
              let host = components.host, !host.isEmpty,
              components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil,
              let url = components.url else {
            return false
        }
        let oldEndpoint = self.endpoint
        guard oldEndpoint != url.absoluteString else { return true }
        self.lock.lock()
        do {
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: Self.keychainService
            ]
            let status = SecItemDelete(query as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else {
                self.lock.unlock()
                return false
            }
        }
        UserDefaults.standard.set(url.absoluteString, forKey: Self.endpointKey)
        let stale = Array(self.fetchedAt.keys)
        self.fetchedAt.removeAll()
        self.retryAfter.removeAll()
        self.verifiedRoles.removeAll()
        self.extras.removeAll()
        self.lock.unlock()
        DispatchQueue.main.async {
            for id in stale {
                let local = UserDefaults.standard.dictionary(forKey: "100gram.profile.local.\(id)") ?? [:]
                AyuSupportersManager.shared.applyLocalProfile(peerId: id, values: local)
            }
        }
        return true
    }

    public func isConnected(peerId: Int64) -> Bool {
        return self.readToken(peerId: peerId) != nil
    }

    private func baseURL() -> URL? {
        guard let value = self.endpoint, var url = URL(string: value) else { return nil }
        if !url.absoluteString.hasSuffix("/") {
            url.appendPathComponent("")
        }
        return url
    }

    private func url(path: String, query: [URLQueryItem] = []) -> URL? {
        guard var result = self.baseURL() else { return nil }
        for component in path.split(separator: "/") {
            result.appendPathComponent(String(component))
        }
        guard !query.isEmpty, var components = URLComponents(url: result, resolvingAgainstBaseURL: false) else {
            return result
        }
        components.queryItems = query
        return components.url
    }

    private func error(_ message: String, code: Int = 1) -> NSError {
        return NSError(domain: "AyuProfileSync", code: code, userInfo: [NSLocalizedDescriptionKey: message])
    }

    private func request(path: String, method: String, query: [URLQueryItem] = [], body: [String: Any]? = nil, token: String? = nil, completion: @escaping (Result<[String: Any], Error>) -> Void) {
        guard let url = self.url(path: path, query: query) else {
            completion(.failure(self.error("Укажи HTTPS-адрес сервера синхронизации.")))
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.timeoutInterval = 15.0
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token {
            request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        }
        if let body {
            guard JSONSerialization.isValidJSONObject(body), let data = try? JSONSerialization.data(withJSONObject: body) else {
                completion(.failure(self.error("Не удалось подготовить данные профиля.")))
                return
            }
            request.httpBody = data
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        URLSession.shared.dataTask(with: request) { data, response, networkError in
            if let networkError {
                completion(.failure(networkError))
                return
            }
            guard let response = response as? HTTPURLResponse, response.url == url, let data else {
                completion(.failure(self.error("Сервер не вернул ответ.")))
                return
            }
            let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
            guard (200 ... 299).contains(response.statusCode), object["ok"] as? Bool == true else {
                completion(.failure(self.error(object["error"] as? String ?? "Ошибка сервера (\(response.statusCode)).", code: response.statusCode)))
                return
            }
            completion(.success(object))
        }.resume()
    }

    public func startLink(completion: @escaping (Result<Link, Error>) -> Void) {
        self.request(path: "v1/link/start", method: "POST") { result in
            switch result {
            case let .failure(error):
                completion(.failure(error))
            case let .success(value):
                guard let code = value["code"] as? String,
                      let rawURL = value["botUrl"] as? String,
                      let botURL = URL(string: rawURL), botURL.scheme == "https",
                      botURL.host?.lowercased() == "t.me", botURL.user == nil, botURL.password == nil,
                      self.endpoint != Self.defaultEndpoint || botURL.path.lowercased() == "/stogramtg_bot" else {
                    completion(.failure(self.error("Сервер вернул некорректную ссылку.")))
                    return
                }
                completion(.success(Link(code: code, botURL: botURL)))
            }
        }
    }

    /// Returns true once the bot has verified this exact Telegram account and a token is saved.
    public func pollLink(code: String, expectedPeerId: Int64, completion: @escaping (Result<Bool, Error>) -> Void) {
        let origin = self.endpoint
        let generation = self.generation(expectedPeerId)
        self.request(path: "v1/link/poll", method: "GET", query: [URLQueryItem(name: "code", value: code)]) { result in
            switch result {
            case let .failure(error):
                completion(.failure(error))
            case let .success(value):
                if value["pending"] as? Bool == true {
                    completion(.success(false))
                    return
                }
                guard let token = value["token"] as? String,
                      let rawId = value["telegramId"] as? String,
                      Int64(rawId) == expectedPeerId else {
                    completion(.failure(self.error("Бот подтвердил другой Telegram-аккаунт. Токен не сохранён.", code: 403)))
                    return
                }
                self.lock.lock()
                let stored = origin == self.endpoint && generation == self.generations[expectedPeerId]
                    && self.storeToken(token, peerId: expectedPeerId)
                self.lock.unlock()
                guard stored else {
                    completion(.failure(self.error("Keychain unavailable")))
                    return
                }
                if UserDefaults.standard.dictionary(forKey: "100gram.profile.local.\(expectedPeerId)") != nil ||
                    UserDefaults.standard.dictionary(forKey: "100gram.local.actions.\(expectedPeerId)") != nil {
                    self.publishLocalProfile(peerId: expectedPeerId)
                }
                completion(.success(true))
            }
        }
    }

    private static func details(_ profile: [String: Any]) -> [String] {
        var rows = (profile["tags"] as? [String] ?? []).prefix(8).map { "#" + String($0.prefix(24)) }
        for nft in (profile["nfts"] as? [[String: Any]] ?? []).prefix(32) {
            if let title = nft["title"] as? String { rows.append("💎 " + String(title.prefix(48))) }
        }
        return rows
    }

    public func decorations(peerId: Int64) -> [String] {
        if let local = UserDefaults.standard.dictionary(forKey: "100gram.profile.local.\(peerId)") {
            return Self.details(local)
        }
        self.lock.lock()
        defer { self.lock.unlock() }
        return self.extras[peerId] ?? []
    }

    public func roleTitles(peerId: Int64, russian: Bool) -> [(id: String, title: String)] {
        self.lock.lock()
        defer { self.lock.unlock() }
        guard let time = self.fetchedAt[peerId], Date().timeIntervalSince(time) < 300,
              let ids = self.verifiedRoles[peerId] else { return [] }
        var result: [(String, String)] = []
        if ids.contains("donater") || ids.contains("sponsor") {
            result.append(("donor", russian ? "Поддержал 100gram" : "100gram supporter"))
        }
        if ids.contains("tester") {
            result.append(("tester", russian ? "Тестер 100gram" : "100gram tester"))
        }
        if ids.contains("admin") {
            result.append(("admin", russian ? "Администратор 100gram" : "100gram administrator"))
        }
        return result
    }

    public func fetch(peerId: Int64) {
        guard peerId > 0 else { return }
        self.lock.lock()
        if self.fetchingPeers.contains(peerId) || (self.retryAfter[peerId] ?? .distantPast) > Date()
            || self.fetchedAt[peerId].map({ Date().timeIntervalSince($0) < 60 }) == true {
            self.lock.unlock()
            return
        }
        self.fetchingPeers.insert(peerId)
        let generation = self.generations[peerId]
        let origin = self.endpoint
        self.lock.unlock()
        let key = "100gram.profile.local.\(peerId)"
        if let local = UserDefaults.standard.dictionary(forKey: key) {
            DispatchQueue.main.async {
                if let current = UserDefaults.standard.dictionary(forKey: key), NSDictionary(dictionary: current).isEqual(to: local) {
                    AyuSupportersManager.shared.applyLocalProfile(peerId: peerId, values: current)
                }
            }
        }
        self.request(path: "v1/profiles/\(peerId)", method: "GET") { result in
            self.lock.lock()
            self.fetchingPeers.remove(peerId)
            guard origin == self.endpoint, generation == self.generations[peerId] else {
                self.lock.unlock()
                return
            }
            guard case let .success(value) = result, value["telegramId"] as? String == String(peerId) else {
                self.retryAfter[peerId] = Date().addingTimeInterval(15)
                let expired = self.fetchedAt[peerId].map { Date().timeIntervalSince($0) >= 300 } ?? false
                if expired {
                    self.fetchedAt.removeValue(forKey: peerId)
                    self.verifiedRoles.removeValue(forKey: peerId)
                    self.extras.removeValue(forKey: peerId)
                }
                self.lock.unlock()
                if expired {
                    DispatchQueue.main.async {
                        let local = UserDefaults.standard.dictionary(forKey: key) ?? [:]
                        AyuSupportersManager.shared.applyLocalProfile(peerId: peerId, values: local)
                    }
                }
                return
            }
            self.fetchedAt[peerId] = Date()
            self.retryAfter.removeValue(forKey: peerId)
            self.extras[peerId] = Self.details(value["profile"] as? [String: Any] ?? [:])
            let roles = value["roles"] as? [[String: Any]] ?? []
            self.verifiedRoles[peerId] = origin == Self.defaultEndpoint ? Set(roles.compactMap { $0["id"] as? String }) : []
            self.lock.unlock()
            var profile = value["profile"] as? [String: Any] ?? [:]
            if let text = profile["label"] as? String {
                profile["label"] = ["kind": "custom", "text": text]
            } else {
                profile.removeValue(forKey: "label")
            }
            func restoreCustomEmoji(_ raw: Any) -> Any {
                guard var badge = raw as? [String: Any], let id = badge["customEmojiId"] as? String else { return raw }
                if let numericId = Int64(id) { badge["documentId"] = numericId } else { badge["documentId"] = id }
                return badge
            }
            if let badge = profile["badge"] { profile["badge"] = restoreCustomEmoji(badge) }
            if let badges = profile["badges"] as? [Any] { profile["badges"] = badges.map(restoreCustomEmoji) }
            if let badge = profile["badge"] as? [String: Any] {
                profile["documentId"] = badge["customEmojiId"]
                profile["title"] = badge["text"]
            }
            let remote = profile
            DispatchQueue.main.async {
                guard origin == self.endpoint, generation == self.generation(peerId) else { return }
                let current = UserDefaults.standard.dictionary(forKey: key) ?? remote
                AyuSupportersManager.shared.applyLocalProfile(peerId: peerId, values: current)
            }
        }
    }

    /// Only decorative allow-listed fields are sent. Local phone/TON/rating placeholders and
    /// Telegram account credentials are deliberately excluded.
    public func publish(peerId: Int64, values: [String: Any], completion: ((Result<Void, Error>) -> Void)? = nil) {
        self.enqueue(peerId: peerId, values: values, completion: completion)
    }

    private struct Edit {
        let token: String
        let origin: String?
        let values: [String: Any]?
        let completion: ((Result<Void, Error>) -> Void)?
    }
    // Only one write per account can be in flight. A later save replaces a waiting snapshot.
    private var writing = Set<Int64>()
    private var pending: [Int64: Edit] = [:]

    private func enqueue(peerId: Int64, values: [String: Any]?, completion: ((Result<Void, Error>) -> Void)?) {
        guard let token = self.readToken(peerId: peerId) else {
            completion?(.failure(self.error("Telegram account is not connected.")))
            return
        }
        let edit = Edit(token: token, origin: self.endpoint, values: values, completion: completion)
        DispatchQueue.main.async {
            if self.writing.insert(peerId).inserted {
                self.perform(edit, peerId: peerId, attempt: 0)
            } else {
                let previous = self.pending.updateValue(edit, forKey: peerId)
                previous?.completion?(.failure(URLError(.cancelled)))
            }
        }
    }

    private func perform(_ edit: Edit, peerId: Int64, attempt: Int) {
        let finish: (Result<Void, Error>) -> Void = { result in
            DispatchQueue.main.async {
                if case let .failure(error) = result, attempt < 2, self.pending[peerId] == nil {
                    let e = error as NSError
                    if (e.domain == NSURLErrorDomain && e.code != NSURLErrorCancelled) ||
                        (e.domain == "AyuProfileSync" && (500 ... 599).contains(e.code)) {
                        DispatchQueue.main.asyncAfter(deadline: .now() + (attempt == 0 ? 2.0 : 8.0)) {
                            self.perform(edit, peerId: peerId, attempt: attempt + 1)
                        }
                        return
                    }
                }
                edit.completion?(result)
                if let next = self.pending.removeValue(forKey: peerId) {
                    self.perform(next, peerId: peerId, attempt: 0)
                } else {
                    self.writing.remove(peerId)
                }
            }
        }
        guard edit.origin == self.endpoint, edit.token == self.readToken(peerId: peerId),
              attempt == 0 || self.pending[peerId] == nil else {
            finish(.failure(URLError(.cancelled)))
            return
        }
        if let values = edit.values {
            self.sendProfile(peerId: peerId, values: values, completion: finish)
        } else {
            self.request(path: "v1/profile/me", method: "DELETE", token: edit.token) { result in
                finish(result.map { _ in () })
            }
        }
    }

    private func sendProfile(peerId: Int64, values: [String: Any], completion: ((Result<Void, Error>) -> Void)? = nil) {
        guard let token = self.readToken(peerId: peerId) else {
            completion?(.failure(self.error("Сначала подключи синхронизацию Telegram.")))
            return
        }
        var safe = values.filter { Self.allowedFields.contains($0.key) }
        let actions = UserDefaults.standard.dictionary(forKey: "100gram.local.actions.\(peerId)") ?? [:]
        if !actions.isEmpty { safe["giftActions"] = actions }
        if safe["messageFrame"] == nil, let frame = values["bubbleFrame"] as? Bool {
            safe["messageFrame"] = frame
        }
        if let id = values["documentId"] as? String {
            var badge = ["customEmojiId": id]
            if let title = values["title"] as? String, !title.isEmpty {
                badge["text"] = String(decoding: title.utf16.prefix(48), as: UTF16.self)
            }
            safe["badge"] = badge
        }
        if let label = values["label"] as? [String: Any] {
            safe["label"] = (label["text"] as? String).map { String(decoding: $0.utf16.prefix(48), as: UTF16.self) }
        }
        func normalizeBadge(_ value: Any) -> Any {
            guard var badge = value as? [String: Any] else { return value }
            if badge["customEmojiId"] == nil, let id = badge["documentId"] {
                badge["customEmojiId"] = String(describing: id)
            }
            badge.removeValue(forKey: "documentId")
            return badge
        }
        if let badge = safe["badge"] { safe["badge"] = normalizeBadge(badge) }
        if let badges = safe["badges"] as? [Any] { safe["badges"] = badges.map(normalizeBadge) }
        self.request(path: "v1/profile/me", method: "PUT", body: ["profile": safe], token: token) { result in
            completion?(result.map { _ in () })
        }
    }

    public func deletePublishedProfile(peerId: Int64, completion: ((Result<Void, Error>) -> Void)? = nil) {
        self.enqueue(peerId: peerId, values: nil, completion: completion)
    }

    public func revoke(peerId: Int64, completion: ((Result<Void, Error>) -> Void)? = nil) {
        guard let token = self.readToken(peerId: peerId) else {
            self.deleteToken(peerId: peerId)
            completion?(.success(()))
            return
        }
        self.deleteToken(peerId: peerId)
        self.request(path: "v1/session", method: "DELETE", token: token) { result in
            completion?(result.map { _ in () })
        }
    }

    private func deletedKey(peerId: Int64) -> String {
        return "100gram.profileSync.deleted.\(peerId)"
    }

    private func keychainQuery(peerId: Int64) -> [String: Any] {
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.keychainService,
            kSecAttrAccount as String: String(peerId)
        ]
    }

    private func readToken(peerId: Int64) -> String? {
        var query = self.keychainQuery(peerId: peerId)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func storeToken(_ token: String, peerId: Int64) -> Bool {
        self.deleteToken(peerId: peerId)
        var query = self.keychainQuery(peerId: peerId)
        query[kSecValueData as String] = Data(token.utf8)
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(query as CFDictionary, nil) == errSecSuccess
    }

    private func deleteToken(peerId: Int64) {
        SecItemDelete(self.keychainQuery(peerId: peerId) as CFDictionary)
    }
}
