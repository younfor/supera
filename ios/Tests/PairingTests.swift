import Foundation

private let pickup = String(repeating: "aA_0-", count: 8) + "end"
private let sessionKey = String(repeating: "X", count: 43)
private let origin = "http://192.168.3.27:54321"

private func cookieHeader(_ port: Int, extra: String = "") -> String {
    "supera_\(port)=\(sessionKey); HttpOnly; SameSite=Strict; Path=/; Max-Age=3600" + extra
}

// All requests are served in process. No Wi-Fi, desktop instance or account.
private final class PairServer: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        precondition(request.url?.absoluteString == origin + "/_pair")
        precondition(request.httpMethod == "POST")
        precondition(request.value(forHTTPHeaderField: "Origin") == origin)
        precondition(request.value(forHTTPHeaderField: "Cookie") == nil)
        let rejected = request.value(forHTTPHeaderField: "Test-Reject") != nil
        let response = HTTPURLResponse(url: request.url!, statusCode: rejected ? 403 : 204,
                                       httpVersion: "HTTP/1.1",
                                       headerFields: ["Set-Cookie": cookieHeader(54321)])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

@main
private struct PairingTests {
    static func main() async throws {
        for address in ["10.0.0.1", "10.255.1.2", "172.16.0.1", "172.31.255.254", "192.168.3.27"] {
            precondition(Invitation("http://\(address):65535/#pair=" + pickup) != nil)
        }
        for bad in ["127.0.0.1", "localhost", "192.168.1.1.example.com", "169.254.0.1", "172.15.1.1",
                    "172.32.1.1", "192.169.0.1", "8.8.8.8", "::1", "[::ffff:192.168.0.1]", "10.00.1.3",
                    "10.1", "10.256.0.3", "0x0a.0.0.1", "10.0.1.1@192.168.1.2", "user:pass@10.0.0.1"] {
            precondition(Invitation("http://\(bad):3210/#pair=" + pickup) == nil)
        }
        for bad in ["", ":", ":0", ":0001", ":65536", ":80/.", ":222/..", ":123//", ":123/%2e",
                    ":123/other", ":123/?ping", ":123/#fragment", ":123\n"] {
            precondition(Invitation("http://10.0.0.1" + bad + "/#pair=" + pickup) == nil)
        }
        for bad in [pickup + "x", String(pickup.dropLast()), pickup + "\n", "+" + pickup.dropLast(),
                    "%41" + pickup.dropLast(), String(repeating: "汉", count: 43)] {
            precondition(Invitation(origin + "/#pair=" + bad) == nil)
        }
        precondition(Invitation("https://10.0.0.1:3000/#pair=" + pickup) == nil)
        let invite = Invitation(origin + "/#pair=" + pickup)!
        let request = invite.request()
        precondition(request.httpBody == Data(pickup.utf8))
        precondition(request.url?.absoluteString == origin + "/_pair")
        precondition(request.value(forHTTPHeaderField: "Content-Type") == "text/plain")
        precondition(!request.allowsCellularAccess)
        let endpoint = invite.endpoint
        precondition(endpoint.root.absoluteString == origin + "/")
        let json = try endpoint.contentRules()
        precondition(!json.contains(pickup) && !json.contains(sessionKey))
        let rules = try JSONSerialization.jsonObject(with: Data(json.utf8)) as! [[String: [String: String]]]
        precondition(rules.first?["action"]?["type"] == "block")
        let allow = try rules.dropFirst().map { try NSRegularExpression(pattern: $0["trigger"]!["url-filter"]!) }
        func permits(_ s: String) -> Bool {
            allow.contains { $0.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil }
        }
        precondition(permits(origin + "/api/sessions"))
        precondition(permits("ws://192.168.3.27:54321/terminal?sessionId=t1"))
        for forbidden in [origin + "0/", "http://192.168.3.28:54321/", "https://example.org", "ws://192.168.3.27:443/",
                          "http://192x168x3x27:54321/", origin + "@example.org/"] {
            precondition(!permits(forbidden))
        }
        for header in [cookieHeader(54320), cookieHeader(54321, extra: "; Domain=192.168.3.27"),
                       "supera_54321=x; HttpOnly; SameSite=Strict; Path=/",
                       "supera_54321=\(sessionKey); Path=/; SameSite=Strict"] {
            let http = HTTPURLResponse(url: request.url!, statusCode: 204, httpVersion: "HTTP/1.1",
                                       headerFields: ["Set-Cookie": header])!
            precondition(endpoint.sessionCookie(http) == nil)
        }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [PairServer.self]
        let grant = try await invite.exchange(using: config)
        precondition(grant.cookie.value == sessionKey && grant.cookie.isHTTPOnly)
        precondition(grant.endpoint.root.fragment == nil && config.urlCredentialStorage == nil)
        config.httpAdditionalHeaders = ["Test-Reject": "true"]
        do {
            _ = try await invite.exchange(using: config)
            preconditionFailure("Expected denial")
        } catch PairingError.refused {}
        print("Passed private IPv4, canonical URL, WebKit policy, pairing, cookie scoping and refusal checks.")
    }
}
