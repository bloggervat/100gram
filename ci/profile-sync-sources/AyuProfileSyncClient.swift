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
    private var fetchingPeers = Set<Int64>()
    private var fetchedAt: [Int64: Date] = [:]
    private var actionObserver: NSObjectProtocol?

    private init() {
        self.actionObserver = NotificationCenter.default.addObserver(
            forName: Notification.Name("100gram.local.profile.actions.changed"),
            object: nil,
            queue: .main,
            using: { [weak self] notification in
                guard let self, let peerId = notification.userInfo?["peerId"] as? Int64 else { return }
                UserDefaults.standard.set(false, forKey: self.deletedKey(peerId: peerId))
                self.publishLocalProfile(peerId: peerId)
            }
        )
    }

    deinit {
        if let actionObserver = self.actionObserver {
            NotificationCenter.default.removeObserver(actionObserver)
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
        let oldEndpoint = UserDefaults.standard.string(forKey: Self.endpointKey)
        if oldEndpoint != url.absoluteString {
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: Self.keychainService
            ]
            SecItemDelete(query as CFDictionary)
        }
        UserDefaults.standard.set(url.absoluteString, forKey: Self.endpointKey)
        self.lock.lock()
        self.fetchedAt.removeAll()
        self.lock.unlock()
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
            guard let response = response as? HTTPURLResponse, let data else {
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
                      let botURL = URL(string: rawURL), botURL.scheme == "https" else {
                    completion(.failure(self.error("Сервер вернул некорректную ссылку.")))
                    return
                }
                completion(.success(Link(code: code, botURL: botURL)))
            }
        }
    }

    /// Returns true once the bot has verified this exact Telegram account and a token is saved.
    public func pollLink(code: String, expectedPeerId: Int64, completion: @escaping (Result<Bool, Error>) -> Void) {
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
                self.storeToken(token, peerId: expectedPeerId)
                UserDefaults.standard.set(false, forKey: self.deletedKey(peerId: expectedPeerId))
                self.publishLocalProfile(peerId: expectedPeerId)
                completion(.success(true))
            }
        }
    }

    /// Public reads are limited to one requested Telegram ID; the Worker exposes no user directory.
    public func fetch(peerId: Int64) {
        guard peerId > 0 else { return }
        if self.isConnected(peerId: peerId) {
            self.publishLocalProfile(peerId: peerId)
        }
        self.lock.lock()
        if self.fetchingPeers.contains(peerId) || self.fetchedAt[peerId].map({ Date().timeIntervalSince($0) < 60 }) == true {
            self.lock.unlock()
            return
        }
        self.fetchingPeers.insert(peerId)
        self.lock.unlock()
        self.request(path: "v1/profiles/\(peerId)", method: "GET") { result in
            self.lock.lock()
            self.fetchingPeers.remove(peerId)
            if case .success = result {
                self.fetchedAt[peerId] = Date()
            }
            self.lock.unlock()
            guard case let .success(value) = result else { return }
            var profile = value["profile"] as? [String: Any] ?? [:]
            let roles = (value["roles"] as? [[String: Any]]) ?? []
            let roleIds = Set(roles.compactMap { $0["id"] as? String })
            var roleLabels: [String] = []
            if roleIds.contains("donater") || roleIds.contains("sponsor") {
                roleLabels.append("Поддержал 100gram")
            }
            if roleIds.contains("tester") {
                roleLabels.append("Тестер 100gram")
            }
            if roleIds.contains("admin") {
                roleLabels.append("Администратор 100gram")
            }
            if !roleLabels.isEmpty {
                profile["label"] = ["kind": "roles", "text": roleLabels.joined(separator: " · ")]
            } else if let existing = profile["label"] as? [String: Any],
                      ["donor", "tester", "admin", "roles"].contains(existing["kind"] as? String ?? "") {
                profile.removeValue(forKey: "label")
            }
            func restoreCustomEmoji(_ raw: Any) -> Any {
                guard var badge = raw as? [String: Any], let id = badge["customEmojiId"] as? String else { return raw }
                if let numericId = Int64(id) { badge["documentId"] = numericId } else { badge["documentId"] = id }
                return badge
            }
            if let badge = profile["badge"] { profile["badge"] = restoreCustomEmoji(badge) }
            if let badges = profile["badges"] as? [Any] { profile["badges"] = badges.map(restoreCustomEmoji) }
            AyuSupportersManager.shared.applyLocalProfile(peerId: peerId, values: profile)
        }
    }

    /// Only decorative allow-listed fields are sent. Local phone/TON/rating placeholders and
    /// Telegram account credentials are deliberately excluded.
    public func publish(peerId: Int64, values: [String: Any], completion: ((Result<Void, Error>) -> Void)? = nil) {
        UserDefaults.standard.set(false, forKey: self.deletedKey(peerId: peerId))
        self.sendProfile(peerId: peerId, values: values, completion: completion)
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
        guard let token = self.readToken(peerId: peerId) else {
            completion?(.failure(self.error("Сначала подключи синхронизацию Telegram.")))
            return
        }
        self.request(path: "v1/profile/me", method: "DELETE", token: token) { result in
            if case .success = result {
                UserDefaults.standard.set(true, forKey: self.deletedKey(peerId: peerId))
            }
            completion?(result.map { _ in () })
        }
    }

    public func revoke(peerId: Int64, completion: ((Result<Void, Error>) -> Void)? = nil) {
        guard let token = self.readToken(peerId: peerId) else {
            self.deleteToken(peerId: peerId)
            completion?(.success(()))
            return
        }
        self.request(path: "v1/session", method: "DELETE", token: token) { result in
            self.deleteToken(peerId: peerId)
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

    private func storeToken(_ token: String, peerId: Int64) {
        self.deleteToken(peerId: peerId)
        var query = self.keychainQuery(peerId: peerId)
        query[kSecValueData as String] = Data(token.utf8)
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(query as CFDictionary, nil)
    }

    private func deleteToken(peerId: Int64) {
        SecItemDelete(self.keychainQuery(peerId: peerId) as CFDictionary)
    }
}
