import UIKit
import WebKit

enum ParentSite {
    static let home = URL(string: "https://yamogu-parent-170-168-15-222.sslip.io/parent/?login=1")!
    static let trial = URL(string: "https://yamogu-parent-170-168-15-222.sslip.io/parent/?setup=1&restart=1")!

    static func contains(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == "https" && url.host == home.host &&
            (url.port == nil || url.port == 443) && url.user == nil && url.password == nil
    }

    static func canDownload(_ url: URL) -> Bool {
        if contains(url) { return true }
        guard url.scheme == "blob" else { return false }
        return contains(URL(string: String(url.absoluteString.dropFirst("blob:".count))))
    }
}

final class ParentViewController: UIViewController, WKNavigationDelegate, WKDownloadDelegate, UIDocumentPickerDelegate {
    private let web: WKWebView

    private let initialURL: URL
    init(session: SessionEvents, trial: Bool = false) {
        initialURL = trial ? ParentSite.trial : ParentSite.home
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        web = WKWebView(frame: .zero, configuration: config)
        super.init(nibName: nil, bundle: nil)
        session.attach(to: web)
    }
    required init?(coder: NSCoder) { return nil }
    private let retry = UIButton(type: .system)
    private var navigation: WKNavigation?
    private var downloads: [ObjectIdentifier: URL] = [:]
    private var exportDirectory: URL?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        web.navigationDelegate = self
        if let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String,
           let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
           let encoded = try? JSONEncoder().encode(["build": build, "version": version]),
           let metadata = String(data: encoded, encoding: .utf8) {
            let source = """
            if (location.origin === 'https://yamogu-parent-170-168-15-222.sslip.io') {
                window.YamoguIOSBuild = \(metadata);
            }
            """
            web.configuration.userContentController.addUserScript(
                WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            )
        }
        retry.setTitle("Повторить загрузку «МОГУМИ»", for: .normal)
        retry.accessibilityHint = "Проверьте подключение к интернету и попробуйте снова."
        retry.addTarget(self, action: #selector(loadHome), for: .touchUpInside)
        retry.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        let stack = UIStackView(arrangedSubviews: [retry, web])
        stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: safe.topAnchor),
            stack.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            stack.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
        ])
        loadHome()
    }

    @objc private func loadHome() {
        retry.isHidden = true
        web.load(URLRequest(url: initialURL))
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if action.shouldPerformDownload && action.sourceFrame.isMainFrame && ParentSite.canDownload(url) {
            decisionHandler(.download)
        } else if ParentSite.contains(url), action.targetFrame != nil {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
            guard action.navigationType == .linkActivated, action.sourceFrame.isMainFrame else { return }
            if ParentSite.contains(url) {
                webView.load(action.request)
            } else if url.scheme == "https" && url.user == nil && url.password == nil {
                UIApplication.shared.open(url)
            }
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let url = response.response.url
        guard ParentSite.contains(url) else { decisionHandler(.cancel); return }
        if !response.canShowMIMEType && response.isForMainFrame {
            decisionHandler(.download)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        self.navigation = navigation
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if navigation === self.navigation { retry.isHidden = true }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showRetry(for: navigation, error: error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showRetry(for: navigation, error: error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { loadHome() }

    private func showRetry(for navigation: WKNavigation?, error: Error) {
        guard navigation === self.navigation, (error as NSError).code != NSURLErrorCancelled else { return }
        retry.isHidden = false
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard let url = response.url, ParentSite.canDownload(url) else { completionHandler(nil); return }
        let name = (suggestedFilename as NSString).lastPathComponent
        guard !name.isEmpty, name != ".", name != ".." else { completionHandler(nil); return }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.protectionKey: FileProtectionType.complete])
            let file = folder.appendingPathComponent(name)
            downloads[ObjectIdentifier(download)] = file
            completionHandler(file)
        } catch {
            completionHandler(nil)
            showDownloadError()
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        guard presentedViewController == nil else {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
            return
        }
        exportDirectory = file.deletingLastPathComponent()
        let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
        picker.delegate = self
        present(picker, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let file = downloads.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        if (error as NSError).code != NSURLErrorCancelled { showDownloadError() }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { cleanExport() }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { cleanExport() }

    private func cleanExport() {
        if let exportDirectory { try? FileManager.default.removeItem(at: exportDirectory) }
        exportDirectory = nil
    }

    private func showDownloadError() {
        guard presentedViewController == nil else { return }
        let alert = UIAlertController(title: "Не удалось сохранить файл", message: "Попробуйте скачать его ещё раз.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }
}
