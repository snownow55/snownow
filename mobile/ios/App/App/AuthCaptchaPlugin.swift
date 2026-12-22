import UIKit
import WebKit
import Capacitor
import HCaptcha

@objc(AuthCaptchaPlugin)
final class AuthCaptchaPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "AuthCaptchaPlugin"
    let jsName = "AuthCaptcha"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "solve", returnType: CAPPluginReturnPromise)
    ]

    private var challenge: HCaptcha?
    private weak var challengeView: WKWebView?

    @objc func solve(_ call: CAPPluginCall) {
        guard let siteKey = call.getString("siteKey"), UUID(uuidString: siteKey) != nil else {
            call.reject("Invalid CAPTCHA configuration")
            return
        }

        guard let language = call.getString("language"), ["ja", "en", "zh-CN", "zh-TW"].contains(language) else {
            call.reject("Invalid CAPTCHA language")
            return
        }
        let development = call.getBool("development") == true
        DispatchQueue.main.async { [weak self] in
            guard let self else {
                call.reject("CAPTCHA is unavailable")
                return
            }
            self.presentChallenge(siteKey: siteKey, development: development, language: language, call: call)
        }
    }

    @MainActor
    private func presentChallenge(siteKey: String, development: Bool, language: String, call: CAPPluginCall) {
        guard challenge == nil, let view = bridge?.viewController?.view else {
            call.reject("CAPTCHA is unavailable")
            return
        }

        do {
            let origin = development
                ? "https://snownow-git-feat-guest-post-isolation-snownow2.vercel.app"
                : "https://snowviking.jp"
            let captcha = try HCaptcha(apiKey: siteKey, baseURL: URL(string: origin)!, locale: Locale(identifier: language))
            challenge = captcha
            captcha.configureWebView { [weak self, weak view] webView in
                webView.frame = view?.bounds ?? .zero
                webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                self?.challengeView = webView
            }
            captcha.validate(on: view, resetOnError: false) { [weak self] result in
                DispatchQueue.main.async { [weak self] in
                    defer {
                        self?.challengeView?.removeFromSuperview()
                        self?.challengeView = nil
                        self?.challenge = nil
                    }
                    do {
                        let token = try result.dematerialize()
                        call.resolve(["token": token])
                    } catch {
                        call.reject("CAPTCHA verification did not complete")
                    }
                }
            }
        } catch {
            call.reject("CAPTCHA could not start")
        }
    }
}

final class SnowBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(AuthCaptchaPlugin())
        #if SV_DEV_PREVIEW
        bridge?.registerPluginInstance(GuestPreviewPlugin())
        #endif
    }
}

#if SV_DEV_PREVIEW
// Keep Vercel credentials out of the JS bridge, Keychain, and shared cookie jar.
private final class PreviewRedirectGuard: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@objc(GuestPreviewPlugin)
final class GuestPreviewPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "GuestPreviewPlugin"
    let jsName = "GuestPreview"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise)
    ]
    private let endpoint = URL(string: "https://snownow-git-feat-guest-post-isolation-snownow2.vercel.app/api/guest/posts")!
    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.timeoutIntervalForRequest = 20
        return URLSession(configuration: config, delegate: PreviewRedirectGuard(), delegateQueue: nil)
    }()
    @MainActor private var access: Task<String, Error>?
    @MainActor private var expires = Date.distantPast

    @objc func request(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String == "SNOW VIKING DEV",
                  let method = call.getString("method"), ["GET","POST","PATCH","DELETE"].contains(method),
                  let key = call.getString("key"), key.count == 64,
                  key.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else {
                call.reject("Invalid development request")
                return
            }
            do {
                if expires <= Date() { access = nil }
                if access == nil {
                    expires = Date().addingTimeInterval(900)
                    access = Task { @MainActor in try await self.authorize() }
                    let deadline = expires
                    DispatchQueue.main.asyncAfter(deadline: .now() + 900) { [weak self] in
                        if self?.expires == deadline { self?.access = nil }
                    }
                }
                guard let access else { throw URLError(.userAuthenticationRequired) }
                let cookie = try await access.value
                var req = URLRequest(url: endpoint)
                req.httpMethod = method
                req.setValue(cookie, forHTTPHeaderField: "Cookie")
                req.setValue("Guest " + key, forHTTPHeaderField: "Authorization")
                req.setValue("capacitor://localhost", forHTTPHeaderField: "Origin")
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                if method != "GET" { req.httpBody = call.getString("body")?.data(using: .utf8) }
                let (data, response) = try await session.data(for: req)
                guard let http = response as? HTTPURLResponse, http.url == endpoint,
                      http.mimeType == "application/json", !(300...399).contains(http.statusCode),
                      let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    throw URLError(.badServerResponse)
                }
                call.resolve(["status": http.statusCode, "data": json])
            } catch {
                access = nil
                call.reject("Development Preview access unavailable")
            }
        }
    }

    @MainActor private func authorize() async throws -> String {
        guard let controller = bridge?.viewController, controller.presentedViewController == nil else {
            throw URLError(.cannotConnectToHost)
        }
        let token: String = await withCheckedContinuation { continuation in
            let alert = UIAlertController(title: "SNOW VIKING DEV", message: "Vercel Preview · _vercel_share", preferredStyle: .alert)
            alert.addTextField { field in
                field.isSecureTextEntry = true
                field.autocapitalizationType = .none
                field.autocorrectionType = .no
            }
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in continuation.resume(returning: "") })
            alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in
                continuation.resume(returning: alert?.textFields?.first?.text ?? "")
            })
            controller.present(alert, animated: true)
        }
        guard token.range(of: "^[A-Za-z0-9_-]{20,128}$", options: .regularExpression) != nil,
              var parts = URLComponents(url: endpoint, resolvingAgainstBaseURL: false) else {
            throw URLError(.cancelled)
        }
        parts.queryItems = [URLQueryItem(name: "_vercel_share", value: token)]
        guard let url = parts.url else { throw URLError(.badURL) }
        // Redeem only on an empty GET. Never redirect a guest key or a post body.
        let (_, response) = try await session.data(from: url)
        guard let http = response as? HTTPURLResponse, http.statusCode == 307,
              http.value(forHTTPHeaderField: "Location") == endpoint.path,
              let raw = http.value(forHTTPHeaderField: "Set-Cookie"),
              let cookie = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie":raw], for: endpoint)
                .first(where: { $0.name == "_vercel_jwt" && $0.isSecure && !$0.value.isEmpty }) else {
            throw URLError(.userAuthenticationRequired)
        }
        return "_vercel_jwt=" + cookie.value
    }
}
#endif
