import Foundation
import WebKit

/// Serves the bundled web UI over a private custom scheme.
///
/// A custom scheme gives the bundled page a real, stable origin so fetch() works
/// for data/vocab.json, unlike file:// pages whose fetch requests are blocked.
/// Only files inside the WebAssets bundle folder can be read.
final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "shuoying"
    static let startURL = URL(string: "shuoying://localhost/index.html")!

    private let root: URL?

    override init() {
        root = Bundle.main.url(forResource: "WebAssets", withExtension: nil)?.standardizedFileURL
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: any WKURLSchemeTask) {
        guard let root = root, let requestURL = urlSchemeTask.request.url else {
            fail(urlSchemeTask, code: 500, message: "The bundled web resources were not found.")
            return
        }

        var relativePath = requestURL.path
        while relativePath.hasPrefix("/") {
            relativePath.removeFirst()
        }
        if relativePath.isEmpty {
            relativePath = "index.html"
        }

        let fileURL = root.appendingPathComponent(relativePath).standardizedFileURL
        let rootPrefix = root.path.hasSuffix("/") ? root.path : root.path + "/"
        var isDirectory: ObjCBool = false
        guard !relativePath.contains("\0"),
              fileURL.path.hasPrefix(rootPrefix),
              FileManager.default.fileExists(atPath: fileURL.path, isDirectory: &isDirectory),
              !isDirectory.boolValue else {
            fail(urlSchemeTask, code: 404, message: "Bundled web resource not found.")
            return
        }

        do {
            let data = try Data(contentsOf: fileURL)
            let mimeType = Self.mimeType(for: fileURL.pathExtension)
            let response = URLResponse(
                url: requestURL,
                mimeType: mimeType,
                expectedContentLength: Int64(data.count),
                textEncodingName: Self.isText(mimeType) ? "utf-8" : nil
            )
            urlSchemeTask.didReceive(response)
            urlSchemeTask.didReceive(data)
            urlSchemeTask.didFinish()
        } catch {
            fail(urlSchemeTask, code: 500, message: "The bundled web resource could not be read.")
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: any WKURLSchemeTask) {
        // Reads are synchronous and complete before WebKit can ask us to stop.
    }

    private func fail(_ task: any WKURLSchemeTask, code: Int, message: String) {
        let error = NSError(
            domain: "ShuoyingBundle",
            code: code,
            userInfo: [NSLocalizedDescriptionKey: message]
        )
        task.didFailWithError(error)
    }

    private static func mimeType(for pathExtension: String) -> String {
        switch pathExtension.lowercased() {
        case "html", "htm":
            return "text/html"
        case "css":
            return "text/css"
        case "js":
            return "text/javascript"
        case "json":
            return "application/json"
        case "webmanifest":
            return "application/manifest+json"
        case "svg":
            return "image/svg+xml"
        case "png":
            return "image/png"
        case "ico":
            return "image/x-icon"
        default:
            return "application/octet-stream"
        }
    }

    private static func isText(_ mimeType: String) -> Bool {
        mimeType.hasPrefix("text/") || mimeType == "application/json" ||
            mimeType == "application/manifest+json" || mimeType == "image/svg+xml"
    }
}
