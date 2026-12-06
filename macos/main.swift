import Cocoa
import UniformTypeIdentifiers
import WebKit

// Gaji — a thin native shell. The mind map itself is the web bundle in
// Resources/web; this file gives it a window, a menu bar and a folder of
// Markdown files to live in.

let canvasColor = NSColor(name: nil) { appearance in
    appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        ? NSColor(srgbRed: 0.086, green: 0.086, blue: 0.090, alpha: 1)
        : NSColor(srgbRed: 0.969, green: 0.969, blue: 0.961, alpha: 1)
}

// MARK: - Documents on disk

final class Store {
    private let fm = FileManager.default
    private let key = "folder"

    var folder: URL {
        get {
            if let path = UserDefaults.standard.string(forKey: key) { return URL(fileURLWithPath: path) }
            return fm.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("Gaji")
        }
        set { UserDefaults.standard.set(newValue.path, forKey: key) }
    }

    private func url(_ id: String) -> URL { folder.appendingPathComponent(id + ".md") }

    /// Only files that declare `mindmap: true` are ours, so the folder can be shared with other notes.
    func list() -> [[String: Any]] {
        let files = (try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        return files.filter { $0.pathExtension == "md" }.compactMap { file in
            guard let handle = try? FileHandle(forReadingFrom: file) else { return nil }
            defer { try? handle.close() }
            let head = String(decoding: handle.readData(ofLength: 200), as: UTF8.self)
            guard head.hasPrefix("---"), head.contains("mindmap: true") else { return nil }
            let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
            let name = file.deletingPathExtension().lastPathComponent
            return ["id": name, "title": name, "modified": modified.timeIntervalSince1970 * 1000]
        }
    }

    func read(_ id: String) throws -> String {
        try String(contentsOf: url(id), encoding: .utf8)
    }

    /// Saves the document under a file named after its title, renaming when the title changes.
    func write(id: String, markdown: String, title: String) throws -> String {
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        let illegal = CharacterSet(charactersIn: "/\\:*?\"<>|#^[]").union(.newlines).union(.controlCharacters)
        var wanted = title.components(separatedBy: illegal).joined(separator: " ")
            .trimmingCharacters(in: CharacterSet.whitespaces.union(CharacterSet(charactersIn: ".")))
        if wanted.isEmpty { wanted = "제목 없음" }
        wanted = String(wanted.prefix(80))

        var name = id
        if id.isEmpty || id != wanted {
            var candidate = wanted
            var n = 2
            while candidate != id && fm.fileExists(atPath: url(candidate).path) {
                candidate = "\(wanted) \(n)"
                n += 1
            }
            if !id.isEmpty && candidate != id && fm.fileExists(atPath: url(id).path) {
                try fm.moveItem(at: url(id), to: url(candidate))
            }
            name = candidate
        }
        try markdown.write(to: url(name), atomically: true, encoding: .utf8)
        return name
    }

    // MARK: Opening any Markdown file

    private static let frontmatter = "---\nmindmap: true\n---\n\n"

    static func isMindMap(_ text: String) -> Bool {
        text.hasPrefix("---") && String(text.prefix(200)).contains("mindmap: true")
    }

    /// Turns a plain note into a mind map outline. `lossy` is true when the note holds
    /// something an outline cannot keep (prose, other frontmatter), which saving would drop.
    static func outline(from text: String, title: String) -> (markdown: String, lossy: Bool) {
        var body = text.replacingOccurrences(of: "\r\n", with: "\n")
        var lossy = false
        if body.hasPrefix("---\n"), let close = body.range(of: "\n---", range: body.index(body.startIndex, offsetBy: 3)..<body.endIndex) {
            let inside = body[body.index(body.startIndex, offsetBy: 4)..<close.lowerBound]
            if !inside.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { lossy = true }
            let rest = body[close.upperBound...]
            body = String(rest.drop { $0 != "\n" }.dropFirst())
        }
        var hasTitle = false
        for line in body.components(separatedBy: "\n") {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty { continue }
            if line.range(of: "^#{1,6}\\s+", options: .regularExpression) != nil {
                if line.hasPrefix("# ") { hasTitle = true }
            } else if line.range(of: "^[ \\t]*[-*+]\\s+", options: .regularExpression) == nil {
                lossy = true
            }
        }
        let trimmedBody = body.trimmingCharacters(in: .whitespacesAndNewlines)
        var out = frontmatter
        if !hasTitle { out += "# \(title)\n\n" }
        if !trimmedBody.isEmpty { out += trimmedBody + "\n" }
        return (out, lossy)
    }

    /// A free file name next to `file` for the mind map copy of a note.
    func copyURL(for file: URL) -> URL {
        let dir = file.deletingLastPathComponent()
        let base = file.deletingPathExtension().lastPathComponent + " 마인드맵"
        var candidate = dir.appendingPathComponent(base + ".md")
        var n = 2
        while fm.fileExists(atPath: candidate.path) {
            candidate = dir.appendingPathComponent("\(base) \(n).md")
            n += 1
        }
        return candidate
    }

    // MARK: Recent files

    private let recentKey = "recentFiles"

    var recent: [URL] {
        (UserDefaults.standard.stringArray(forKey: recentKey) ?? [])
            .map { URL(fileURLWithPath: $0) }
            .filter { fm.fileExists(atPath: $0.path) }
    }

    func noteRecent(_ file: URL) {
        var paths = (UserDefaults.standard.stringArray(forKey: recentKey) ?? []).filter { $0 != file.path }
        paths.insert(file.path, at: 0)
        UserDefaults.standard.set(Array(paths.prefix(12)), forKey: recentKey)
    }

    func clearRecent() { UserDefaults.standard.removeObject(forKey: recentKey) }

    /// Deleting moves the file to the Trash, so it can always be put back.
    func remove(_ id: String) throws {
        try fm.trashItem(at: url(id), resultingItemURL: nil)
    }
}

// MARK: - Serving the bundled web app from gaji://app/

final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    private let root = Bundle.main.resourceURL!.appendingPathComponent("web")

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let requested = task.request.url else { return }
        let path = requested.path.isEmpty || requested.path == "/" ? "/index.html" : requested.path
        let file = root.appendingPathComponent(path).standardizedFileURL
        guard file.path.hasPrefix(root.standardizedFileURL.path), let data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let mime = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let response = HTTPURLResponse(url: requested, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
            "Content-Type": mime.hasPrefix("text/") || mime.contains("javascript") ? "\(mime); charset=utf-8" : mime,
            "Content-Length": String(data.count),
        ])!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, WKScriptMessageHandlerWithReply {
    private let store = Store()
    private var window: NSWindow!
    private var webView: WKWebView!
    /// The page has asked for its first document, so it can be told to switch from now on.
    private var pageReady = false
    /// A file opened before the page was ready (launching by opening a file).
    private var launchDoc = ""
    private let recentMenu = NSMenu(title: "최근 문서 열기")

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(BundleSchemeHandler(), forURLScheme: "gaji")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "gaji")

        webView = WKWebView(frame: .zero, configuration: config)
        webView.setValue(false, forKey: "drawsBackground")
        webView.allowsMagnification = false

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1180, height: 760),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered, defer: false)
        window.title = "가지"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.backgroundColor = canvasColor
        window.minSize = NSSize(width: 560, height: 400)
        window.contentView = webView
        window.center()
        window.setFrameAutosaveName("GajiMain")
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(webView)

        NSApp.mainMenu = buildMenu()
        applyAppearance(UserDefaults.standard.string(forKey: appearanceKey) ?? "auto")
        NSApp.activate(ignoringOtherApps: true)
        webView.load(URLRequest(url: URL(string: "gaji://app/index.html")!))
    }

    // MARK: Opening files (Finder "Open With", a drop on the Dock icon, `open -a Gaji note.md`)

    func application(_ application: NSApplication, open urls: [URL]) {
        if let url = urls.first(where: { $0.pathExtension.lowercased() == "md" }) { openFile(url) }
    }

    /// Shows any Markdown file as a mind map: the app moves to that file's folder and opens it.
    /// A note that is not a mind map yet is turned into one; when that would lose text, a copy is made instead.
    private func openFile(_ picked: URL) {
        var file = picked.standardizedFileURL
        do {
            let text = try String(contentsOf: file, encoding: .utf8)
            if !Store.isMindMap(text) {
                let name = file.deletingPathExtension().lastPathComponent
                let converted = Store.outline(from: text, title: name)
                if converted.lossy {
                    let alert = NSAlert()
                    alert.messageText = "‘\(name)’에는 마인드맵으로 옮길 수 없는 내용이 있어요"
                    alert.informativeText = "가지는 제목과 목록만 가지로 보여 줍니다. 원본은 그대로 두고, 제목과 목록만 담은 복사본을 같은 폴더에 만들어 엽니다."
                    alert.addButton(withTitle: "복사본으로 열기")
                    alert.addButton(withTitle: "취소")
                    guard alert.runModal() == .alertFirstButtonReturn else { return }
                    file = store.copyURL(for: file)
                    let copy = Store.outline(from: text, title: file.deletingPathExtension().lastPathComponent)
                    try copy.markdown.write(to: file, atomically: true, encoding: .utf8)
                } else {
                    try converted.markdown.write(to: file, atomically: true, encoding: .utf8)
                }
            }
        } catch {
            let alert = NSAlert()
            alert.messageText = "파일을 열 수 없어요"
            alert.informativeText = error.localizedDescription
            alert.runModal()
            return
        }

        store.noteRecent(file)
        let folder = file.deletingLastPathComponent()
        let id = file.deletingPathExtension().lastPathComponent
        guard pageReady else {
            store.folder = folder
            launchDoc = id
            return
        }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        webView.callAsyncJavaScript("await window.gaji?.flush()", in: nil, in: .page) { [self] _ in
            store.folder = folder
            webView.callAsyncJavaScript("await window.gaji?.openDoc(id)", arguments: ["id": id], in: nil, in: .page) { _ in }
        }
    }

    @objc private func openDocument() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowedContentTypes = [UTType(filenameExtension: "md") ?? .plainText]
        panel.directoryURL = store.folder
        panel.prompt = "열기"
        panel.message = "마인드맵으로 열 마크다운 노트를 고르세요. ⌘⇧G로 경로를 붙여 넣을 수 있어요."
        panel.beginSheetModal(for: window) { [self] response in
            guard response == .OK, let url = panel.url else { return }
            openFile(url)
        }
    }

    @objc private func openRecent(_ sender: NSMenuItem) {
        if let url = sender.representedObject as? URL { openFile(url) }
    }

    @objc private func clearRecent() { store.clearRecent() }

    func menuNeedsUpdate(_ menu: NSMenu) {
        guard menu === recentMenu else { return }
        menu.removeAllItems()
        let files = store.recent
        for file in files {
            let item = menu.addItem(withTitle: file.deletingPathExtension().lastPathComponent, action: #selector(openRecent(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = file
            item.toolTip = file.path
        }
        if files.isEmpty {
            menu.addItem(withTitle: "최근 문서 없음", action: nil, keyEquivalent: "")
        } else {
            menu.addItem(.separator())
            menu.addItem(withTitle: "목록 지우기", action: #selector(clearRecent), keyEquivalent: "").target = self
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    /// Let the page write any pending change before the process goes away.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        var replied = false
        let finish = {
            if !replied {
                replied = true
                NSApp.reply(toApplicationShouldTerminate: true)
            }
        }
        webView.callAsyncJavaScript("await window.gaji?.flush()", in: nil, in: .page) { _ in finish() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: finish)
        return .terminateLater
    }

    // MARK: Bridge

    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard let body = message.body as? [String: Any], let op = body["op"] as? String else {
            return replyHandler(nil, "bad message")
        }
        let id = body["id"] as? String ?? ""
        do {
            switch op {
            case "launch":
                pageReady = true
                replyHandler(launchDoc, nil)
                launchDoc = ""
            case "list": replyHandler(store.list(), nil)
            case "read": replyHandler(try store.read(id), nil)
            case "write":
                replyHandler(try store.write(id: id, markdown: body["markdown"] as? String ?? "", title: body["title"] as? String ?? ""), nil)
            case "remove":
                try store.remove(id)
                replyHandler(true, nil)
            case "openURL":
                // Only hand web and Obsidian links to the system.
                if let url = URL(string: body["url"] as? String ?? ""),
                   ["http", "https", "obsidian"].contains(url.scheme?.lowercased() ?? "") {
                    NSWorkspace.shared.open(url)
                }
                replyHandler(true, nil)
            default: replyHandler(nil, "unknown op \(op)")
            }
        } catch {
            replyHandler(nil, error.localizedDescription)
        }
    }

    // MARK: Appearance

    private let appearanceKey = "appearance"
    private var appearanceItems: [String: NSMenuItem] = [:]

    /// "auto" follows the system; "light" and "dark" pin the whole app, page included.
    private func applyAppearance(_ mode: String) {
        switch mode {
        case "light": NSApp.appearance = NSAppearance(named: .aqua)
        case "dark": NSApp.appearance = NSAppearance(named: .darkAqua)
        default: NSApp.appearance = nil
        }
        UserDefaults.standard.set(mode, forKey: appearanceKey)
        for (key, item) in appearanceItems { item.state = key == mode ? .on : .off }
    }

    @objc private func chooseAppearance(_ sender: NSMenuItem) {
        applyAppearance(sender.representedObject as? String ?? "auto")
    }

    // MARK: Menu

    private func buildMenu() -> NSMenu {
        let main = NSMenu()
        func submenu(_ title: String) -> NSMenu {
            let item = NSMenuItem()
            let menu = NSMenu(title: title)
            item.submenu = menu
            main.addItem(item)
            return menu
        }
        func add(_ menu: NSMenu, _ title: String, _ action: Selector?, _ key: String = "", target: AnyObject? = nil) {
            let item = menu.addItem(withTitle: title, action: action, keyEquivalent: key)
            item.target = target
        }

        let app = submenu("가지")
        add(app, "가지에 관하여", #selector(NSApplication.orderFrontStandardAboutPanel(_:)))
        app.addItem(.separator())
        add(app, "가지 가리기", #selector(NSApplication.hide(_:)), "h")
        add(app, "가지 종료", #selector(NSApplication.terminate(_:)), "q")

        let file = submenu("파일")
        add(file, "새 마인드맵", #selector(newDocument), "n", target: self)
        add(file, "열기…", #selector(openDocument), "o", target: self)
        let recentItem = file.addItem(withTitle: "최근 문서 열기", action: nil, keyEquivalent: "")
        recentItem.submenu = recentMenu
        recentMenu.delegate = self
        file.addItem(.separator())
        add(file, "저장 폴더 바꾸기…", #selector(chooseFolder), target: self)
        add(file, "Finder에서 폴더 보기", #selector(revealFolder), target: self)
        file.addItem(.separator())
        add(file, "윈도우 닫기", #selector(NSWindow.performClose(_:)), "w")

        // Undo/redo live in the menu so ⌘Z works under any input source; the page
        // decides whether that means the text being typed or the map itself.
        let edit = submenu("편집")
        add(edit, "실행 취소", #selector(undoInPage), "z", target: self)
        add(edit, "실행 복귀", #selector(redoInPage), "Z", target: self)
        edit.addItem(.separator())
        add(edit, "오려두기", #selector(NSText.cut(_:)), "x")
        add(edit, "복사하기", #selector(NSText.copy(_:)), "c")
        add(edit, "붙여넣기", #selector(NSText.paste(_:)), "v")
        add(edit, "전체 선택", #selector(NSText.selectAll(_:)), "a")

        let view = submenu("보기")
        for (mode, title, key) in [("auto", "시스템 설정 따르기", "0"), ("light", "라이트 모드", "1"), ("dark", "다크 모드", "2")] {
            let item = view.addItem(withTitle: title, action: #selector(chooseAppearance(_:)), keyEquivalent: key)
            item.keyEquivalentModifierMask = [.command, .option]
            item.target = self
            item.representedObject = mode
            appearanceItems[mode] = item
        }

        let windowMenu = submenu("윈도우")
        add(windowMenu, "최소화", #selector(NSWindow.performMiniaturize(_:)), "m")
        add(windowMenu, "확대/축소", #selector(NSWindow.performZoom(_:)))
        NSApp.windowsMenu = windowMenu
        return main
    }

    @objc private func undoInPage() {
        webView.evaluateJavaScript("void window.gaji?.undo()")
    }

    @objc private func redoInPage() {
        webView.evaluateJavaScript("void window.gaji?.redo()")
    }

    @objc private func newDocument() {
        webView.evaluateJavaScript("void window.gaji?.newDoc()")
    }

    @objc private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.directoryURL = store.folder
        panel.prompt = "이 폴더에 저장"
        panel.message = "마인드맵을 저장할 폴더를 고르세요. 옵시디언 볼트 안의 폴더를 고르면 볼트에서 바로 보입니다."
        panel.beginSheetModal(for: window) { [self] response in
            guard response == .OK, let url = panel.url else { return }
            webView.callAsyncJavaScript("await window.gaji?.flush()", in: nil, in: .page) { [self] _ in
                store.folder = url
                webView.evaluateJavaScript("void window.gaji?.reload()")
            }
        }
    }

    @objc private func revealFolder() {
        try? FileManager.default.createDirectory(at: store.folder, withIntermediateDirectories: true)
        NSWorkspace.shared.open(store.folder)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
