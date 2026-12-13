import UIKit
import WebKit

/// Only three fixed events can leave the authenticated main frame. Neither cookies
/// nor a password, child code, or session token pass through this interface.
@MainActor
final class SessionEvents: NSObject, WKScriptMessageHandler {
    enum Event: String { case entered, left, choose }
    let role: FamilyRole
    private let receive: (SessionEvents, Event) -> Void
    private weak var browser: WKWebView?
    private static let name = "mogumiSession"

    init(role: FamilyRole, receive: @escaping (SessionEvents, Event) -> Void) {
        self.role = role
        self.receive = receive
    }

    func attach(to web: WKWebView) {
        browser = web
        guard let url = Bundle.main.url(forResource: "FamilySession", withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8) else {
            assertionFailure("Missing FamilySession.js")
            return
        }
        let controller = web.configuration.userContentController
        controller.add(self, name: Self.name)
        controller.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    func detach() {
        browser?.configuration.userContentController.removeScriptMessageHandler(forName: Self.name)
        browser = nil
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard let browser, message.webView === browser, message.name == Self.name,
              message.frameInfo.isMainFrame, origin.protocol == "https",
              origin.host == role.host, [0, 443].contains(origin.port),
              role.owns(browser.url), role.owns(message.frameInfo.request.url),
              let value = message.body as? String, let event = Event(rawValue: value) else { return }
        receive(self, event)
    }
}

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    private let preference = RolePreference()
    private var current: SessionEvents?
    private var sharing: LocationSharing?
    private lazy var reminders = TaskReminders()

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        if preference.saved == .child { startChildService() }
        if options?[.location] == nil { presentInitialScreen() }
        return true
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        presentInitialScreen()
        if preference.saved == .child { sharing?.resumeForeground() }
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        if preference.saved == .child { sharing?.flushPendingLocation() }
    }

    private func presentInitialScreen() {
        guard window == nil else { return }
        let main = UIWindow(frame: UIScreen.main.bounds)
        window = main
        if let saved = preference.saved { open(saved) } else { chooseRole() }
        main.makeKeyAndVisible()
    }

    private func chooseRole() {
        let picker = FamilyStartController()
        picker.choose = { [weak self, weak picker] role, trial in
            guard let self, let picker, self.window?.rootViewController === picker else { return }
            self.open(role, trial: trial)
        }
        window?.rootViewController = picker
    }

    @discardableResult
    private func startChildService() -> LocationSharing {
        if let sharing { return sharing }
        let service = LocationSharing()
        service.reconcileColdLaunch()
        sharing = service
        return service
    }

    private func open(_ role: FamilyRole, trial: Bool = false) {
        guard current == nil else { return }
        let events = SessionEvents(role: role) { [weak self] source, event in
            self?.receive(source, event)
        }
        current = events
        switch role {
        case .child:
            let service = sharing ?? LocationSharing()
            sharing = service
            window?.rootViewController = ChildViewController(service, reminders: reminders, session: events)
        case .parent:
            // A phone upgrading from the child-only app must never publish as a child in parent mode.
            endChildServices()
            window?.rootViewController = ParentViewController(session: events, trial: trial)
        }
    }

    private func endChildServices() {
        if let sharing {
            sharing.stop { _ in }
            self.sharing = nil
        } else {
            LocationSharing.stopPreviousInstallationIfNeeded()
        }
        if TaskReminders.hasBinding { reminders.clear() }
    }

    private func receive(_ source: SessionEvents, _ event: SessionEvents.Event) {
        guard source === current else { return }
        switch event {
        case .entered:
            let restoringChild = source.role == .child && preference.saved == nil
            preference.didEnter(source.role)
            if restoringChild, let sharing, sharing.active == nil {
                sharing.reconcileColdLaunch()
                sharing.resumeForeground()
            }
        case .choose, .left:
            source.detach()
            current = nil
            preference.clear()
            if let child = window?.rootViewController as? ChildViewController {
                child.closeForRoleChange()
                endChildServices()
            }
            chooseRole()
        }
    }
}

/// Reuse the live seasonal /start/ welcome page. It never gets a signed-in cookie or a device bridge.
private final class FamilyStartController: UIViewController, WKNavigationDelegate {
    var choose: ((FamilyRole, Bool) -> Void)?
    private let web: WKWebView = {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        // The previous welcome page shares a single route between both buttons.
        let route = """
        function setTrialRoute() {
          const link = document.querySelector('.family-start a.trial116');
          if (link) link.href = '/parent/?setup=1&restart=1';
        }
        setTrialRoute();
        document.addEventListener('DOMContentLoaded', setTrialRoute, {once:true});
        """
        config.userContentController.addUserScript(WKUserScript(source: route, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        return WKWebView(frame: .zero, configuration: config)
    }()
    private let retry = UIButton(type: .system)
    private var isChoosing = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .white
        web.navigationDelegate = self
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        retry.translatesAutoresizingMaskIntoConstraints = false
        retry.setTitle("Повторить загрузку МОГУМИ", for: .normal)
        retry.addTarget(self, action: #selector(start), for: .touchUpInside)
        view.addSubview(retry)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.topAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            retry.centerXAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerXAnchor),
            retry.centerYAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerYAnchor),
            retry.heightAnchor.constraint(greaterThanOrEqualToConstant: 48)
        ])
        start()
    }
    @objc private func start() {
        guard let url = URL(string: "https://\(FamilyRole.parent.host)/start/") else { return }
        retry.isHidden = true
        web.isHidden = false
        web.load(URLRequest(url: url))
    }

    private func isWelcome(_ url: URL?) -> Bool {
        guard let url else { return false }
        return FamilyRole.parent.owns(url) && ["/start", "/start/"].contains(url.path)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, action.targetFrame?.isMainFrame == true else {
            decisionHandler(.cancel); return
        }
        if isWelcome(url) { decisionHandler(.allow); return }
        decisionHandler(.cancel)
        guard action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
              isWelcome(webView.url), !isChoosing else { return }
        if url == ParentSite.trial {
            isChoosing = true
            choose?(.parent, true)
        } else if let role = FamilyRole.choice(for: url) {
            isChoosing = true
            choose?(role, false)
        } else if FamilyRole.parent.owns(url) && url.path.hasPrefix("/design/") {
            UIApplication.shared.open(url)
        }
    }
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let code = (response.response as? HTTPURLResponse)?.statusCode ?? 0
        if isWelcome(response.response.url), (200..<300).contains(code) { decisionHandler(.allow) }
        else { decisionHandler(.cancel); failed() }
    }
    private func failed() { web.isHidden = true; retry.isHidden = false }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed() }
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed() }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { failed() }
}
