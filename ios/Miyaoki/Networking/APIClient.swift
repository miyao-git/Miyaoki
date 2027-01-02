import Foundation

enum APIError: LocalizedError {
    case badBaseURL(String)
    case http(Int, String)
    case transport(String)
    case decoding(String)

    var errorDescription: String? {
        switch self {
        case .badBaseURL(let s): return "サーバーURLが不正です：\(s)"
        case .http(_, let body): return body.isEmpty ? "サーバーエラー" : body
        case .transport(let msg): return "接続に失敗しました：\(msg)"
        case .decoding(let msg): return "読み込みに失敗しました：\(msg)"
        }
    }
}

/// 唯一的外部数据入口：base URL 只在这里解析一次，内部代码拿到的都是已确定的 URL/已解码的值。
/// 地址存在设置里（UserDefaults），默认本机开发服 127.0.0.1:8765；真机上改成 VPS 的内网地址。
struct APIClient {
    static let baseURLKey = "serverBaseURL"
    static let defaultBaseURL = "http://127.0.0.1:8765"

    static var baseURLString: String {
        let raw = UserDefaults.standard.string(forKey: baseURLKey) ?? ""
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? defaultBaseURL : trimmed
    }

    static func setBaseURLString(_ value: String) {
        UserDefaults.standard.set(value.trimmingCharacters(in: .whitespacesAndNewlines), forKey: baseURLKey)
    }

    static func url(forPath path: String) throws -> URL {
        let base = baseURLString
        guard let baseURL = URL(string: base),
              let scheme = baseURL.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              baseURL.host != nil else {
            throw APIError.badBaseURL(base)
        }
        let cleaned = path.hasPrefix("/") ? String(path.dropFirst()) : path
        guard let url = URL(string: cleaned, relativeTo: baseURL)?.absoluteURL else {
            throw APIError.badBaseURL(base + "/" + cleaned)
        }
        return url
    }

    /// 补齐 /api/... 或 audio/... 这种相对路径到完整 URL；已经是绝对 URL 的原样返回
    static func absoluteURL(forServerPath path: String?) -> URL? {
        guard let path, !path.isEmpty else { return nil }
        if path.hasPrefix("http://") || path.hasPrefix("https://") { return URL(string: path) }
        return try? url(forPath: path)
    }

    private static func request(path: String, method: String, body: (some Encodable)?) throws -> URLRequest {
        var req = URLRequest(url: try url(forPath: path), timeoutInterval: 30)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            req.httpBody = try JSONEncoder().encode(body)
        }
        return req
    }

    static func get<T: Decodable>(_ path: String) async throws -> T {
        try await perform(request(path: path, method: "GET", body: nil as EmptyBody?))
    }

    static func post<T: Decodable, B: Encodable>(_ path: String, body: B) async throws -> T {
        try await perform(request(path: path, method: "POST", body: body))
    }

    private struct EmptyBody: Encodable {}

    private static func perform<T: Decodable>(_ req: URLRequest) async throws -> T {
        let data: Data
        let resp: URLResponse
        do {
            (data, resp) = try await URLSession.shared.data(for: req)
        } catch {
            throw APIError.transport(error.localizedDescription)
        }
        guard let http = resp as? HTTPURLResponse else {
            throw APIError.transport("不明な応答")
        }
        guard (200..<300).contains(http.statusCode) else {
            throw APIError.http(http.statusCode, String(data: data, encoding: .utf8) ?? "")
        }
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw APIError.decoding(error.localizedDescription)
        }
    }
}

extension APIClient {
    /// /api/ask 流式响应（NDJSON 一行一个 AskEvent）
    static func askStream(_ body: AskRequest) throws -> AsyncThrowingStream<AskEvent, Error> {
        var req = try request(path: "/api/ask", method: "POST", body: body)
        req.setValue("application/x-ndjson", forHTTPHeaderField: "Accept")
        req.timeoutInterval = 300

        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let (bytes, resp) = try await URLSession.shared.bytes(for: req)
                    guard let http = resp as? HTTPURLResponse else {
                        throw APIError.transport("不明な応答")
                    }
                    guard (200..<300).contains(http.statusCode) else {
                        var text = ""
                        for try await line in bytes.lines { text += line + "\n" }
                        throw APIError.http(http.statusCode, text.trimmingCharacters(in: .whitespacesAndNewlines))
                    }
                    for try await line in bytes.lines {
                        if Task.isCancelled { break }
                        guard let data = line.data(using: .utf8),
                              let event = try? JSONDecoder().decode(AskEvent.self, from: data) else { continue }
                        continuation.yield(event)
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    static func delete(_ path: String) async throws {
        let _: OkResponse = try await perform(request(path: path, method: "DELETE", body: nil as EmptyBody?))
    }
}
