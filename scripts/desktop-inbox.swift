import AppKit
import SwiftUI
import Combine
import CryptoKit
import SQLite3

// No URL scheme, server or network endpoint. A read-only query only sees
// currently valid envelopes. Closing the window clears the displayed code.
struct Delivery: Decodable {
    var code: String
    var suffix: String
}

func currentMessage(in root: URL, now: Int64) -> (Delivery,Int64)? {
    let file = root.appendingPathComponent("trial.sqlite")
    guard let key = try? Data(contentsOf: root.appendingPathComponent("desktop.key")),
          key.count == 32, FileManager.default.fileExists(atPath: file.path) else { return nil }
    var connection: OpaquePointer?
    defer { sqlite3_close(connection) }
    guard sqlite3_open_v2(file.path, &connection, SQLITE_OPEN_READONLY, nil) == SQLITE_OK else { return nil }
    var statement: OpaquePointer?
    defer { sqlite3_finalize(statement) }
    let query = "SELECT ticket, envelope, expires FROM phone_codes WHERE expires>? ORDER BY created DESC, rowid DESC LIMIT 1"
    guard sqlite3_prepare_v2(connection, query, -1, &statement, nil) == SQLITE_OK,
          sqlite3_bind_int64(statement, 1, now) == SQLITE_OK, sqlite3_step(statement) == SQLITE_ROW,
          let id = sqlite3_column_text(statement, 0), let blob = sqlite3_column_blob(statement, 1) else { return nil }
    let bytes = Data(bytes: blob, count: Int(sqlite3_column_bytes(statement, 1)))
    let secret = HMAC<SHA256>.authenticationCode(for: Data("layerforge:desktop:v1".utf8), using: SymmetricKey(data: key))
    guard let box = try? AES.GCM.SealedBox(combined: bytes),
          let data = try? AES.GCM.open(box, using: SymmetricKey(data: secret),
                                      authenticating: Data(String(cString: id).utf8)),
          let msg = try? JSONDecoder().decode(Delivery.self, from: data),
          msg.code.count == 6, msg.suffix.count == 4 else { return nil }
    return (msg, sqlite3_column_int64(statement, 2))
}

struct Inbox: View {
    let directory: URL
    @State private var message: Delivery?
    @State private var left = 0
    private let mint = Color(red: 0, green: 0.45, blue: 0.37)
    private let ink = Color(red: 0.08, green: 0.19, blue: 0.22)
    private var heading: some View {
            HStack(spacing:9) {
                Image(systemName:"tray.fill").font(.system(size:17)).foregroundColor(mint)
                Text("验证码收件箱").font(.system(size:18,weight:.semibold)).foregroundColor(ink)
                Spacer()
                Text("本机体验").font(.system(size:12,weight:.medium)).padding(.horizontal,10)
                    .padding(.vertical,5).background(mint.opacity(0.1)).foregroundColor(mint).clipShape(Capsule())
            }
    }
    private func received(_ item: Delivery) -> some View {
        let label = "尾号 " + item.suffix + " 的登录验证码"
        let code = String(item.code.prefix(3)) + " " + String(item.code.suffix(3))
        let timer = String(format:"%d:%02d 后失效",left/60,left%60)
        return VStack(spacing:10) {
            Text(label).foregroundColor(ink)
            Text(code).font(.system(size:39,weight:.semibold,design:.monospaced))
               .foregroundColor(mint).textSelection(.enabled)
            Text(timer).monospacedDigit().foregroundColor(ink.opacity(0.78))
        }
    }
    private var waiting: some View {
        VStack(spacing:10) {
            Image(systemName:"ellipsis.message").font(.system(size:29,weight:.medium)).foregroundColor(mint)
            Text("等待验证码").font(.system(size:17,weight:.semibold)).foregroundColor(ink)
            Text("在小程序中点「发送验证码」并完成图形验证。")
                .font(.system(size:13)).foregroundColor(ink.opacity(0.8))
        }
    }
    private var panel: some View {
        ZStack {
            RoundedRectangle(cornerRadius:16).fill(Color.white)
            if let item = message { received(item) } else { waiting }
        }.frame(height:150).overlay(RoundedRectangle(cornerRadius:16).stroke(mint.opacity(0.13)))
    }
    private var footer: some View {
            HStack(spacing:6) {
                Image(systemName:"lock.shield").foregroundColor(mint)
                Text("只在这台 Mac 显示，手机不会收到短信。").font(.system(size:13)).foregroundColor(ink.opacity(0.87))
            }
    }
    var body: some View {
        VStack(alignment:.leading,spacing:16) {
           heading
           panel
           footer
        }
        .padding(22).frame(width:384,height:278)
        .background(LinearGradient(colors:[Color(red:0.90,green:0.98,blue:0.96),Color(red:0.96,green:0.98,blue:0.98)],
                                   startPoint:.topLeading,endPoint:.bottomTrailing))
        .onAppear { refresh() }
        .onReceive(Timer.publish(every:0.7,on:.main,in:.common).autoconnect()){ _ in refresh() }
    }
    func refresh() {
        let now=Int64(Date().timeIntervalSince1970*1000)
        if let (next,expires) = currentMessage(in:directory,now:now) {
            message=next
            left=Int((expires-now+999)/1000)
        } else {
            message=nil
            left=0
        }
    }
}
class AppDelegate: NSObject, NSApplicationDelegate {
    var window: NSWindow?
    func applicationDidFinishLaunching(_ notification: Notification) {
        let folder=Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("server/data/sms-preview",isDirectory:true)
        let frame=NSRect(x:0,y:0,width:384,height:278)
        let main=NSWindow(contentRect:frame,styleMask:[.titled,.closable,.miniaturizable],
                          backing:.buffered,defer:false)
        main.title="LayerForge"
        main.appearance=NSAppearance(named:.aqua)
        main.contentView=NSHostingView(rootView:Inbox(directory:folder))
        main.isReleasedWhenClosed=false
        main.setFrameAutosaveName("LayerForgeInbox")
        if !main.setFrameUsingName("LayerForgeInbox"), let screen=NSScreen.main {
            main.setFrameTopLeftPoint(NSPoint(x:screen.visibleFrame.maxX-frame.width-30,y:screen.visibleFrame.maxY-42))
        }
        main.makeKeyAndOrderFront(nil)
        self.window=main
        NSApp.activate(ignoringOtherApps:true)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication) -> Bool { true }
}
// This offline self-test takes only a private fixture directory. It never prints secret values.
if CommandLine.arguments.count == 3 && CommandLine.arguments[1] == "--self-check" {
    let base=URL(fileURLWithPath:CommandLine.arguments[2],isDirectory:true)
    let message=currentMessage(in:base,now:Int64(Date().timeIntervalSince1970*1000))
    exit(message == nil ? 1 : 0)
}
let app=NSApplication.shared
let delegate=AppDelegate()
app.delegate=delegate
app.setActivationPolicy(.regular)
app.run()
