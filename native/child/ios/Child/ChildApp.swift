import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    let sharing = LocationSharing()
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let locationWake = options?[.location] != nil
        sharing.reconcileColdLaunch()
        if !locationWake { showChild() }
        return true
    }
    func applicationDidBecomeActive(_ application: UIApplication) {
        showChild()
        sharing.resumeForeground()
    }
    private func showChild() {
        guard window == nil else { return }
        let root = ChildViewController(sharing)
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = root
        self.window = window
        window.makeKeyAndVisible()
    }
}

final class ChildViewController: UIViewController, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    private let sharing: LocationSharing
    private var web: WKWebView!
    private let stopButton = UIButton(type: .system)
    private let movementButton = UIButton(type: .system)
    private let closureWarning = UILabel()
    private let retryButton = UIButton(type: .system)
    private var committed: URL?
    private var navigation: WKNavigation?
    private var document: UInt64 = 0
    private var lastId: Int64 = 0
    private var identity: (session:String,kid:String)?
    private var operation: String?
    private var authorized = false
    private static var used = Set<String>()
    init(_ sharing: LocationSharing) { self.sharing = sharing; super.init(nibName:nil,bundle:nil) }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.userContentController.addScriptMessageHandler(self, contentWorld:.page, name:"yamoguLocationV1")
        web = WKWebView(frame:.zero,configuration:config)
        web.navigationDelegate = self
        closureWarning.text = "Устройство остановило передачу. Удаление прежней точки не подтверждено. Семья может видеть её до 15 минут после измерения."
        closureWarning.font = .preferredFont(forTextStyle:.footnote)
        closureWarning.numberOfLines = 0
        let stack = UIStackView(arrangedSubviews:[closureWarning,stopButton,movementButton,retryButton,web])
        stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo:view.safeAreaLayoutGuide.topAnchor),
            stack.bottomAnchor.constraint(equalTo:view.safeAreaLayoutGuide.bottomAnchor),
            stack.leadingAnchor.constraint(equalTo:view.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo:view.trailingAnchor)
        ])
        stopButton.setTitle("Местоположение передаётся · Остановить", for:.normal)
        stopButton.addTarget(self,action:#selector(stopTapped),for:.touchUpInside)
        movementButton.titleLabel?.numberOfLines = 0
        movementButton.addTarget(self,action:#selector(movementTapped),for:.touchUpInside)
        retryButton.setTitle("Не удалось загрузить страницу. Попробовать снова",for:.normal)
        retryButton.addTarget(self,action:#selector(reloadChild),for:.touchUpInside)
        sharing.onInvalidated = { [weak self] in self?.invalidateOperation() }
        sharing.onChanged = { [weak self] in self?.updateStatus() }
        updateStatus()
        reloadChild()
    }
    private func updateStatus() {
        stopButton.isHidden = sharing.active == nil
        movementButton.isHidden = sharing.active == nil
        movementButton.isEnabled = !sharing.movementEnabled
        movementButton.setTitle(sharing.movementEnabled ? "Передача при перемещении включена"
          : sharing.movementRequested ? "Геопозиция «Всегда» · открыть настройки"
          : "Передавать при значительном перемещении", for:.normal)
        closureWarning.isHidden = !sharing.closureUnknown
    }
    @objc private func movementTapped() {
        if sharing.movementRequested {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            return
        }
        let alert = UIAlertController(title:"Делиться после закрытия?",
            message:"Если iPhone разрешит, семья может получить новую точку при значительном перемещении даже после закрытия «Ямогу». Выбери доступ к геопозиции «Всегда». Чтобы прекратить передачу, нажми «Остановить».",
            preferredStyle:.alert)
        alert.addAction(UIAlertAction(title:"Отмена",style:.cancel))
        alert.addAction(UIAlertAction(title:"Разрешить",style:.default) { [weak self] _ in
            do { try self?.sharing.enableMovement() }
            catch {
                let error = UIAlertController(title:"Режим недоступен",message:"Обычная фоновая передача доступна.",preferredStyle:.alert)
                error.addAction(UIAlertAction(title:"Понятно",style:.default))
                self?.present(error,animated:true)
            }
        })
        present(alert,animated:true)
    }
    @objc private func reloadChild() {
        retryButton.isHidden = true
        web.load(URLRequest(url:ChildSite.origin))
    }
    @objc private func stopTapped() {
        sharing.stop { [weak self] confirmed in
            guard let self, !confirmed, self.view.window != nil else { return }
            let alert = UIAlertController(title:"Передача остановлена",message:"Последняя точка может быть видна ещё до 15 минут.",preferredStyle:.alert)
            alert.addAction(UIAlertAction(title:"Понятно",style:.default))
            self.present(alert, animated:true)
        }
    }
    private func invalidateOperation() { operation = nil; authorized = false }
    private func resetDocument() {
        document &+= 1; committed = nil; identity = nil; lastId = 0
        invalidateOperation()
        sharing.cancelPermission()
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        guard ChildSite.trusted(url), action.targetFrame != nil else {
            if action.navigationType == .linkActivated && action.sourceFrame.isMainFrame &&
                ["https","http"].contains(url.scheme?.lowercased() ?? "") { UIApplication.shared.open(url) }
            decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(ChildSite.trusted(response.response.url) ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        resetDocument(); self.navigation = navigation
    }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if navigation === self.navigation && ChildSite.trusted(webView.url) { committed = webView.url }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if navigation === self.navigation { resetDocument(); retryButton.isHidden = false }
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if navigation === self.navigation { resetDocument(); retryButton.isHidden = false }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { resetDocument(); reloadChild() }
    private func number(_ value: Any?) throws -> Int64 {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue >= 1,
              n.doubleValue <= 9007199254740991, Double(n.int64Value) == n.doubleValue else { throw Failure.unavailable }
        return n.int64Value
    }
    private func pattern(_ text: String, _ pattern: String) -> Bool {
        guard let range = text.range(of:pattern,options:.regularExpression) else { return false }
        return range == text.startIndex..<text.endIndex
    }
    private func status(_ grant: Grant?) -> [String:Any] {
        guard let g = grant else { return ["active":false,"sessionId":NSNull(),"kidId":NSNull(),"generation":NSNull()] }
        return ["active":true,"sessionId":g.sessionId,"kidId":g.kidId,"generation":g.generation]
    }
    private func matches(_ s: String,_ k: String) -> Bool { identity?.session == s && identity?.kid == k }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard message.name == "yamoguLocationV1", message.webView === web, message.frameInfo.isMainFrame,
              origin.protocol.lowercased() == "https", origin.host.lowercased() == ChildSite.host, [0,443].contains(origin.port),
              ChildSite.trusted(committed), ChildSite.trusted(web.url), ChildSite.trusted(message.frameInfo.request.url),
              let request = message.body as? [String:Any], let id = try? number(request["id"]) else {
            replyHandler(nil,"UNAVAILABLE"); return
        }
        func fail() { replyHandler(["v":1,"id":id,"ok":false,"error":"UNAVAILABLE"],nil) }
        func ok(_ result: [String:Any]) { replyHandler(["v":1,"id":id,"ok":true,"result":result],nil) }
        guard id > lastId else { fail(); return }
        lastId = id
        do {
            guard Set(request.keys) == ["v","id","method","args"], try number(request["v"]) == 1,
                  let method = request["method"] as? String, let args = request["args"] as? [String:Any] else { throw Failure.unavailable }
            func keys(_ expected: String...) throws {
                guard Set(args.keys) == Set(expected) else { throw Failure.unavailable }
            }
            if method == "ready" { try keys(); ok(["version":1]); return }
            if method == "stop" { try keys(); sharing.stop { ok(["confirmed":$0]) }; return }
            guard let s = args["sessionId"] as? String, pattern(s,"[a-f0-9]{64}"),
                  let k = args["kidId"] as? String, pattern(k,"[A-Za-z0-9][A-Za-z0-9_:.-]{0,127}"),
                  !["__proto__","constructor","prototype"].contains(k) else { throw Failure.unavailable }
            if method == "bind" {
                try keys("sessionId","kidId")
                if let g = sharing.active, g.sessionId != s || g.kidId != k { sharing.stop { _ in } }
                if !matches(s,k) { invalidateOperation(); sharing.cancelPermission(); identity = (s,k) }
                sharing.bind(s,k); ok(["ok":true]); return
            }
            guard matches(s,k) else { throw Failure.unavailable }
            if method == "status" { try keys("sessionId","kidId"); ok(status(sharing.active)); return }
            guard let op = args["operation"] as? String, UUID(uuidString:op) != nil,
                  view.window != nil, UIApplication.shared.applicationState == .active else { throw Failure.unavailable }
            if method == "permissions" {
                try keys("sessionId","kidId","operation")
                guard Self.used.insert(op).inserted else { throw Failure.unavailable }
                invalidateOperation(); sharing.cancelPermission()
                operation = op
                let current = document
                sharing.ask { allowed in
                    let valid = self.document == current && self.matches(s,k) && self.operation == op &&
                        self.view.window != nil && UIApplication.shared.applicationState != .background
                    if valid { self.authorized = allowed }
                    ok(["allowed":valid && allowed])
                }
                return
            }
            if method == "start" {
                try keys("sessionId","kidId","operation","credential","generation","expires")
                guard authorized, op == operation, let credential = args["credential"] as? String, pattern(credential,"[A-Za-z0-9_-]{43}"),
                      let generation = args["generation"] as? String, UUID(uuidString:generation) != nil else { throw Failure.unavailable }
                let grant = Grant(sessionId:s,kidId:k,credential:credential,generation:generation,expires:try number(args["expires"]))
                invalidateOperation()
                try sharing.start(grant)
                ok(status(grant)); return
            }
            throw Failure.unavailable
        } catch { fail() }
    }
}
