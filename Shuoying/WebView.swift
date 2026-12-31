import SwiftUI
import UIKit
import WebKit

struct ContentView: View {
    private let paper = Color(red: 0.960784, green: 0.945098, blue: 0.905882)

    var body: some View {
        ShuoyingWebView()
            .background(paper.ignoresSafeArea())
            .preferredColorScheme(.light)
    }
}

struct ShuoyingWebView: UIViewRepresentable {
    func makeCoordinator() -> WebViewCoordinator {
        WebViewCoordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let coordinator = context.coordinator
        let controller = WKUserContentController()
        coordinator.installBootstrapScript(on: controller)
        controller.add(coordinator, name: WebViewCoordinator.stateMessageName)

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.userContentController = controller
        let schemeHandler = BundleSchemeHandler()
        coordinator.schemeHandler = schemeHandler
        configuration.setURLSchemeHandler(
            schemeHandler,
            forURLScheme: BundleSchemeHandler.scheme
        )

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.isOpaque = false
        let paper = UIColor(red: 0.960784, green: 0.945098, blue: 0.905882, alpha: 1)
        webView.backgroundColor = paper
        webView.scrollView.backgroundColor = paper
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.scrollView.keyboardDismissMode = .onDrag
        webView.navigationDelegate = coordinator

        webView.load(URLRequest(url: BundleSchemeHandler.startURL))
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        // Everything is bundled and local; there is no SwiftUI state to push.
    }
}

/// Receives state snapshots from the bundled web UI through a WKScriptMessageHandler.
///
/// WKWebView's local storage can be unreliable for custom URL schemes, so the App
/// also persists every state snapshot in UserDefaults and injects the latest
/// snapshot at document start on every launch/reload. The web UI still uses
/// localStorage for the browser PWA, and its own sanitizer validates this snapshot.
final class WebViewCoordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    static let stateMessageName = "shuoyingState"
    private static let stateDefaultsKey = "shuoying.state.v1"

    var schemeHandler: BundleSchemeHandler?

    func installBootstrapScript(on controller: WKUserContentController) {
        controller.addUserScript(
            WKUserScript(
                source: Self.bootstrapSource(),
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true
            )
        )
    }

    private static func bootstrapSource() -> String {
        let encoded = UserDefaults.standard.data(forKey: stateDefaultsKey)?.base64EncodedString() ?? ""
        return """
        window.__SHUOYING_NATIVE__ = true;
        window.__SHUOYING_NATIVE_STATE_B64__ = "\(encoded)";
        """
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == Self.stateMessageName,
              let json = message.body as? String,
              let data = json.data(using: .utf8) else {
            return
        }
        UserDefaults.standard.set(data, forKey: Self.stateDefaultsKey)

        // Refresh the document-start snapshot too. If iOS later discards and
        // recreates the web content process, the next load starts with the newest
        // state rather than the snapshot captured when the App was launched.
        userContentController.removeAllUserScripts()
        userContentController.addUserScript(
            WKUserScript(
                source: Self.bootstrapSource(),
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true
            )
        )
    }

    // MARK: - WKNavigationDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url,
              url.scheme == BundleSchemeHandler.scheme else {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }
}
