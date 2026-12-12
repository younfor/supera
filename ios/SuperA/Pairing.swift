import Foundation

enum PairingError: Error {
    case disconnected, refused
}

// Parse the exact form produced by mac/lan.mjs. Never hand the scanner's
// URL to a browser, a redirect handler or a platform URL opener.
struct Invitation {
    let endpoint: Endpoint
    private let secret: String

    init?(_ text: String) {
        guard text.utf8.count <= 100, text.utf8.allSatisfy({ (33...126).contains($0) }),
              let components = URLComponents(string: text),
              let address = components.host, let port = components.port, (1...65535).contains(port),
              let fragment = components.fragment, fragment.hasPrefix("pair=")
        else { return nil }

        let parts = address.split(separator: ".", omittingEmptySubsequences: false)
        let ip = parts.compactMap { UInt8($0) }
        guard parts.count == 4, ip.count == 4,
              ip.map({ String($0) }).joined(separator: ".") == address,
              ip[0] == 10 || (ip[0] == 172 && (16...31).contains(ip[1])) ||
              (ip[0] == 192 && ip[1] == 168)
        else { return nil }

        let key = String(fragment.dropFirst(5))
        let origin = "http://\(address):\(port)"
        guard validToken(key), text == "\(origin)/#pair=\(key)",
              let root = URL(string: origin + "/") else { return nil }
        endpoint = Endpoint(root: root, authority: "\(address):\(port)", cookieName: "supera_\(port)")
        secret = key
    }

    func request() -> URLRequest {
        var request = URLRequest(url: endpoint.root.appendingPathComponent("_pair"), timeoutInterval: 15)
        request.httpMethod = "POST"
        request.httpBody = Data(secret.utf8)
        request.setValue("http://" + endpoint.authority, forHTTPHeaderField: "Origin")
        request.setValue("text/plain", forHTTPHeaderField: "Content-Type")
        request.allowsCellularAccess = false
        return request
    }

    func exchange(using config: URLSessionConfiguration = .ephemeral) async throws -> Grant {
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForResource = 20
        config.allowsCellularAccess = false
        let session = URLSession(configuration: config, delegate: PairingDelegate(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let post = request()
        // Inspect headers only. Invalid servers cannot supply a large response body.
        let (_, response) = try await session.bytes(for: post)
        guard let http = response as? HTTPURLResponse, http.url == post.url,
              http.statusCode == 204, let cookie = endpoint.sessionCookie(http)
        else { throw PairingError.refused }
        return Grant(endpoint: endpoint, cookie: cookie)
    }
}

private func validToken(_ token: String) -> Bool {
    token.utf8.count == 43 && token.utf8.allSatisfy {
        (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95
    }
}

struct Grant {
    let endpoint: Endpoint
    let cookie: HTTPCookie
}

struct Endpoint {
    let root: URL
    let authority: String
    fileprivate let cookieName: String

    func sessionCookie(_ response: HTTPURLResponse) -> HTTPCookie? {
        guard let header = response.value(forHTTPHeaderField: "Set-Cookie") else { return nil }
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": header], for: root)
        let fields = header.lowercased().split(separator: ";").map { $0.trimmingCharacters(in: .whitespaces) }
        guard cookies.count == 1, let cookie = cookies.first, cookie.name == cookieName,
              cookie.domain == root.host, cookie.path == "/", cookie.isHTTPOnly, validToken(cookie.value),
              fields.contains("samesite=strict"), !fields.contains(where: { $0.hasPrefix("domain=") })
        else { return nil }
        return cookie
    }

    // WebKit checks these before making resource requests. Restrict both
    // schemes to the scanned host AND port, including terminal upgrades.
    func contentRules() throws -> String {
        let host = authority.replacingOccurrences(of: ".", with: "\\.")
        func rule(_ pattern: String, _ action: String) -> [String: [String: String]] {
            ["trigger": ["url-filter": pattern], "action": ["type": action]]
        }
        let rules = [
            rule(".*", "block"),
            rule("^http://" + host + "/", "ignore-previous-rules"),
            rule("^ws://" + host + "/", "ignore-previous-rules"),
            rule("^data:image/", "ignore-previous-rules")
        ]
        return String(decoding: try JSONSerialization.data(withJSONObject: rules), as: UTF8.self)
    }
}

private final class PairingDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        completionHandler(.cancelAuthenticationChallenge, nil)
    }
}
