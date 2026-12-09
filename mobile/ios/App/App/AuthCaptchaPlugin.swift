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

        DispatchQueue.main.async { [weak self] in
            guard let self else {
                call.reject("CAPTCHA is unavailable")
                return
            }
            self.presentChallenge(siteKey: siteKey, call: call)
        }
    }

    @MainActor
    private func presentChallenge(siteKey: String, call: CAPPluginCall) {
        guard challenge == nil, let view = bridge?.viewController?.view else {
            call.reject("CAPTCHA is unavailable")
            return
        }

        do {
            let captcha = try HCaptcha(
                apiKey: siteKey,
                baseURL: URL(string: "https://snowviking.jp")!
            )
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
    }
}
