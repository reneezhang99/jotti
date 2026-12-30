import SwiftUI
import SwiftData
import CoreData
import WebKit
import WidgetKit
#if os(macOS)
import Carbon
#endif

@Model final class Entry {
    var key = ""
    var changed = Date()
    @Attribute(.externalStorage) var payload: Data?
    init(_ id: String) { key = id }
}
let group = jottiGroupName
let shared = UserDefaults(suiteName: group) ?? .standard

@main struct JottiApp: App {
    let container: ModelContainer
    init() {
        #if LOCAL
        let cloud: ModelConfiguration.CloudKitDatabase = .none
        #else
        let cloud: ModelConfiguration.CloudKitDatabase = .private("iCloud.com.example.jotti")
        #endif
        do {
            container = try ModelContainer(for: Entry.self, configurations: ModelConfiguration("Jotti",groupContainer:.none,cloudKitDatabase:cloud))
        } catch { fatalError("Could not open Jotti: \(error)") }
    }
    var body: some Scene {
        #if os(macOS)
        Window("Jotti",id:"main") { Root().frame(minWidth:380,minHeight:440) }
            .modelContainer(container).defaultSize(width:940,height:780)
            .commands {
                CommandGroup(replacing:.newItem) {
                    Button("New Note"){ Bridge.current?.run("newNote()") }.keyboardShortcut("n")
                    Button("Quick Add"){ Bridge.current?.run("quick()") }.keyboardShortcut("j",modifiers:[.command,.shift])
                }
            }
        #else
        WindowGroup { Root() }.modelContainer(container)
        #endif
    }
}
struct Root: View {
    @Environment(\.modelContext) var context
    @Environment(\.scenePhase) var phase
    @Query var records:[Entry]
    @StateObject var bridge = Bridge()
    var body: some View {
        Browser(b:bridge)
            #if os(iOS)
            .background((bridge.laurel ? Color.laurelPaper : Color(uiColor: bridge.screen == "editor" ? .systemBackground : .systemGroupedBackground)).ignoresSafeArea())
            .overlay {
                if !bridge.screen.isEmpty { PhoneControls(b:bridge).opacity(bridge.dialogOpen ? 0 : 1).allowsHitTesting(!bridge.dialogOpen).accessibilityHidden(bridge.dialogOpen) }
            }
            .preferredColorScheme(bridge.appearance)
            #endif
            .onAppear { bridge.context=context; bridge.refresh(records) }
            .onChange(of:records.map{ $0.changed }) { bridge.refresh(records) }
            .onChange(of:phase) {
                if phase == .active { bridge.refresh(records); bridge.inbox() }
                else { bridge.run("flush()") }
            }
            .onReceive(NotificationCenter.default.publisher(for: NSPersistentCloudKitContainer.eventChangedNotification).receive(on: RunLoop.main)) { note in
                guard let event = note.userInfo?[NSPersistentCloudKitContainer.eventNotificationUserInfoKey] as? NSPersistentCloudKitContainer.Event, event.endDate != nil else { return }
                let detail = event.type == .export ? "Export" : event.type == .import ? "Import" : "Setup"
                let result = event.succeeded ? " completed" : " failed"
                let message = detail + result + " · " + Date.now.formatted(date:.abbreviated,time:.shortened)
                UserDefaults.standard.set(message,forKey:"lastCloudEvent")
                bridge.call("syncStatus",message)
            }
            .onOpenURL { bridge.route($0) }
    }
}
#if os(macOS)
struct Browser:NSViewRepresentable {
    let b:Bridge
    func makeNSView(context:Context)->WKWebView { b.web }
    func updateNSView(_ v:WKWebView,context:Context){}
}
#else
// SwiftUI already provides the editing actions and keyboard dismissal.
private final class NoteWebView: WKWebView {
    override var inputAccessoryView: UIView? { nil }
}
struct Browser:UIViewRepresentable {
    let b:Bridge
    func makeUIView(context:Context)->WKWebView { b.web }
    func updateUIView(_ v:WKWebView,context:Context){}
}
#endif

@MainActor final class Bridge:NSObject,ObservableObject,WKScriptMessageHandler,WKNavigationDelegate,WKUIDelegate {
    #if os(iOS)
    @Published var screen = ""
    @Published var writing = false
    @Published var dialogOpen = false
    @Published var hideChecked = false
    @Published var appearance: ColorScheme?
    @Published var laurel = false
    @Published var pinned: [PinnedNote] = []
    #endif
    static weak var current:Bridge?
    var context:ModelContext?
    var seen=[String:Date]()
    var ready=false
    var pending:URL?
    lazy var web:WKWebView = {
        let config=WKWebViewConfiguration()
        config.userContentController.add(self,name:"jotti")
        #if os(iOS)
        config.userContentController.addUserScript(WKUserScript(source:"window.phoneControls=true",injectionTime:.atDocumentStart,forMainFrameOnly:true))
        let v=NoteWebView(frame:.zero,configuration:config)
        #else
        let v=WKWebView(frame:.zero,configuration:config)
        #endif
        v.navigationDelegate=self
        v.uiDelegate=self
        let u=Bundle.main.url(forResource:"index",withExtension:"html")!
        v.loadFileURL(u,allowingReadAccessTo:u.deletingLastPathComponent())
        Bridge.current=self
        #if os(macOS)
        InstallEventHandler(GetApplicationEventTarget(),{ _,_,_ in
            DispatchQueue.main.async {
                NSApp.activate(ignoringOtherApps:true)
                Bridge.current?.web.window?.makeKeyAndOrderFront(nil)
                Bridge.current?.run("quick()")
            }
            return noErr
        },1,&eventType,nil,nil)
        RegisterEventHotKey(UInt32(kVK_ANSI_J),UInt32(optionKey|cmdKey),EventHotKeyID(signature:1234,id:1),GetApplicationEventTarget(),0,&hot)
        #endif
        return v
    }()
    #if os(macOS)
    var hot:EventHotKeyRef?
    var eventType=EventTypeSpec(eventClass:OSType(kEventClassKeyboard),eventKind:UInt32(kEventHotKeyPressed))
    func webView(_ webView:WKWebView,runOpenPanelWith parameters:WKOpenPanelParameters,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping ([URL]?)->Void){
        let p=NSOpenPanel()
        p.allowsMultipleSelection=true
        p.allowedContentTypes=[.image]
        p.begin { completionHandler($0 == .OK ? p.urls : nil) }
    }
    #endif
    func run(_ code:String){ if ready { web.evaluateJavaScript(code,completionHandler:nil) } }
    func call(_ name:String,_ value:Any){
        guard let data=try? JSONSerialization.data(withJSONObject:[value]),let json=String(data:data,encoding:.utf8) else{return}
        run("\(name)(...\(json))")
    }
    func route(_ url:URL){
        guard ready else {pending=url; return}
        call("route",[url.host ?? "",url.lastPathComponent])
    }
    func refresh(_ rows:[Entry], initial:Bool=false){
        guard ready else{return}
        var changes=[Any]()
        let latest = Dictionary(grouping:rows,by:{$0.key}).compactMap { _, copies in
            copies.max(by: { $0.changed < $1.changed })
        }
        for r in latest where seen[r.key] != r.changed {
            if let d=r.payload,let item=try? JSONSerialization.jsonObject(with:d) {
                changes.append(item); seen[r.key]=r.changed
            }
        }
        if initial || !changes.isEmpty { call(initial ? "start" : "merge",changes) }
    }
    func inbox(){
        guard ready else{return}
        if let queue=shared.dictionary(forKey:"inbox"),!queue.isEmpty {call("incoming",queue)}
    }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView){ ready=false; webView.reload() }
    func userContentController(_ control:WKUserContentController,didReceive message:WKScriptMessage){
        guard message.frameInfo.isMainFrame,let m=message.body as? [String:Any],let context else{return}
        do {
            #if os(iOS)
            if let page=m["screen"] as? String {
                screen=page
                writing=m["writing"] as? Bool ?? false
                dialogOpen=m["dialog"] as? Bool ?? false
                hideChecked=m["hidden"] as? Bool ?? false
                laurel = m["theme"] as? String == "laurel"
                switch m["theme"] as? String {
                case "light", "laurel": appearance = .light
                case "dark": appearance = .dark
                default: appearance = nil
                }
                return
            }
            #endif
            if m["ready"] != nil {
                ready=true; seen.removeAll()
                refresh(try context.fetch(FetchDescriptor<Entry>()),initial:true)
                #if LOCAL
                call("syncStatus","Local testing · iCloud off")
                #else
                call("syncStatus",UserDefaults.standard.string(forKey:"lastCloudEvent") ?? "Waiting for the first iCloud event")
                #endif
                inbox()
                if let u=pending {pending=nil;route(u)}
            } else if let rows=m["pins"] as? [[String:String]] {
                #if os(iOS)
                pinned = rows.compactMap { row in
                    guard let id = row["id"] else { return nil }
                    return PinnedNote(id:id, title:[row["icon"],row["title"]].compactMap{$0}.joined(separator:" "))
                }
                #endif
                if !NSArray(array:rows).isEqual(to:shared.array(forKey:"pins") ?? []) {
                    shared.set(rows,forKey:"pins");WidgetCenter.shared.reloadAllTimelines()
                }
            } else if let key=m["id"] as? String {
                let req=FetchDescriptor<Entry>(predicate:#Predicate { $0.key == key })
                let r=try context.fetch(req).max(by: { $0.changed < $1.changed }) ?? Entry(key)
                if r.modelContext == nil {context.insert(r)}
                r.payload=try JSONSerialization.data(withJSONObject:m)
                r.changed=Date()
                try context.save()
                seen[key]=r.changed
                if let ids=m["received"] as? [String] {
                    var q=shared.dictionary(forKey:"inbox") ?? [:]
                    ids.forEach { q.removeValue(forKey:$0) }; shared.set(q,forKey:"inbox")
                }
            }
        } catch { call("notice","Save or load failed: "+error.localizedDescription) }
    }
    func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
        guard let url=action.request.url else {decisionHandler(.cancel);return}
        if url.isFileURL && url.lastPathComponent=="index.html" {decisionHandler(.allow);return}
        if action.navigationType == .linkActivated && ["http","https"].contains(url.scheme ?? "") {
            #if os(macOS)
            NSWorkspace.shared.open(url)
            #else
            UIApplication.shared.open(url)
            #endif
        }
        decisionHandler(.cancel)
    }
}

#if os(macOS)
private let jottiGroupName = "YOURTEAMID.com.example.jotti"
#else
private let jottiGroupName = "group.com.example.jotti"
#endif

#if os(iOS)
private extension View {
    @ViewBuilder func noteGlass() -> some View {
        if #available(iOS 26.0, *) {
            self.glassEffect(.regular, in: Capsule())
        } else {
            self.background(.regularMaterial, in: Capsule())
        }
    }
}

private struct SharedText: Identifiable {
    let id = UUID()
    let text: String
}
private struct ShareNote: UIViewControllerRepresentable {
    let text: String
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [text], applicationActivities: nil)
    }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}

private extension Color {
    static let laurelPaper = Color(red:1,green:1,blue:241/255)
    static let laurelInk = Color(red:55/255,green:55/255,blue:39/255)
}
struct PinnedNote: Identifiable {
    let id: String
    let title: String
}
private struct PinOrderSheet: View {
    @ObservedObject var b: Bridge
    @State var rows: [PinnedNote]
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            List {
                ForEach(rows) { note in
                    Text(note.title).lineLimit(1)
                        .listRowBackground(b.laurel ? Color.laurelPaper : Color(uiColor:.secondarySystemGroupedBackground))
                }
                .onMove { rows.move(fromOffsets:$0,toOffset:$1) }
            }
            .scrollContentBackground(.hidden)
            .background(b.laurel ? Color.laurelPaper : Color(uiColor:.systemGroupedBackground))
            .environment(\.editMode,.constant(.active))
            .navigationTitle("Reorder Pinned Notes")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement:.cancellationAction) { Button("Cancel"){ dismiss() } }
                ToolbarItem(placement:.confirmationAction) {
                    Button("Done"){ b.call("reorderPins",rows.map(\.id)); dismiss() }
                }
            }
        }
        .foregroundStyle(b.laurel ? Color.laurelInk : Color.primary)
    }
}

private struct PhoneControls: View {
    @ObservedObject var b: Bridge
    @State private var sharedText: SharedText?
    @State private var query = ""
    @State private var sorting = false
    @FocusState private var searching: Bool
    private var editing: Bool { b.screen == "editor" }

    func icon(_ name: String, width: CGFloat = 44, size: CGFloat = 21) -> some View {
        Image(systemName: name).font(.system(size: size, weight: b.laurel ? .regular : .medium))
            .frame(width: width, height: width == 44 ? 44 : 48)
            .contentShape(Rectangle())
    }
    func action(_ title: String, _ name: String, _ command: String, width: CGFloat = 44, size: CGFloat = 21) -> some View {
        Button { searching = false; b.run(command) } label: {
            icon(name, width: width, size: size)
        }.accessibilityLabel(title)
    }
    func item(_ title: String, _ symbol: String, _ command: String) -> some View {
        Button(title, systemImage: symbol) { searching = false; b.run(command) }
    }
    var more: some View {
        Menu {
            if editing {
                ControlGroup {
                    item("Undo","arrow.uturn.backward","historyMove(undo,redo)")
                    item("Redo","arrow.uturn.forward","historyMove(redo,undo)")
                }
                item("Quick Add","plus","quick(current)")
                item("Insert Date","calendar","datePicker()")
                item("Choose Emoji","face.smiling","emojiPicker(current)")
                item("Collapse All","chevron.up","collapse(true)")
                item("Expand All","chevron.down","collapse(false)")
                item(b.hideChecked ? "Show Checked Items" : "Hide Checked Items","checklist","toggleChecked()")
                item("Section Options","list.bullet.indent","sectionMenu()")
                item("Pin, Archive & More","pin","menu(current)")
            } else {
                if b.screen == "Notes" && b.pinned.count > 1 {
                    Button("Reorder Pinned Notes",systemImage:"arrow.up.arrow.down") {
                        searching=false
                        sorting=true
                    }
                }
                item("Quick Add","plus","quick()")
                item("Archived Notes","archivebox","home('Archive')")
                item("Recently Deleted","trash","home('Trash')")
                item("Settings","gear","settings()")
            }
        } label: { icon("ellipsis") }.accessibilityLabel("More")
    }
    var navigation: some View {
        HStack(spacing: 10) {
            if b.screen == "Notes" {
                action("Library","books.vertical","home('Library')").noteGlass()
            } else {
                action("Back","chevron.left", editing ? "home()" : "home('Notes')").noteGlass()
            }
            Spacer()
            if editing && b.writing {
                action("Undo","arrow.uturn.backward","historyMove(undo,redo)",size:18).noteGlass()
            }
            HStack(spacing: 10) {
                if editing {
                    Button {
                        b.web.evaluateJavaScript("shareNoteText()") { result, _ in
                            if let text=result as? String, !text.isEmpty { sharedText=SharedText(text:text) }
                        }
                    } label: { icon("square.and.arrow.up") }.accessibilityLabel("Share Text")
                }
                more
            }.padding(.horizontal,editing ? 2 : 0).noteGlass()
            if editing && b.writing {
                action("Done","checkmark","document.activeElement.blur()").noteGlass()
            }
        }.padding(.horizontal,16).padding(.top,3)
    }
    var attachment: some View {
        Menu {
            item("Photos","photo","addPhotos()")
            item("Table","tablecells","addTable()")
            item("My Things","bag","chooseThings()")
            item("Outfits","tshirt","browse('outfit')")
            item("Saved Section","text.badge.plus","browse('section')")
            item("Previous Note","note.text","browse('note')")
        } label: { icon("paperclip",width:52,size:22) }.accessibilityLabel("Insert")
    }
    var formatting: some View {
        Menu {
            item("Bold","bold","bold()")
            item("Bullets","list.bullet","styleLine('bullet')")
            item("Toggle Heading","chevron.down","toggleList()")
            item("My Things","bag","chooseThings()")
            item("Section Options","list.bullet.indent","sectionMenu()")
            item("Date","calendar","datePicker()")
            item("More Formatting","textformat","formatMenu()")
        } label: { icon("textformat",width:52,size:20) }.accessibilityLabel("Formatting")
    }
    var bottom: some View {
        HStack(spacing: 10) {
            if editing {
                HStack(spacing: 2) {
                    action("Checklist","checklist","styleLine('check')",width:52,size:22)
                    attachment
                    formatting
                    if b.writing {
                        action("Toggle Heading","chevron.down","toggleList()",width:46,size:17)
                        action("My Things","bag","chooseThings()",width:46,size:19)
                    }
                }.padding(.horizontal,3).noteGlass()
                if !b.writing { Spacer(minLength:0) }
            } else {
                HStack(spacing:9) {
                    Image(systemName:"magnifyingglass").font(.system(size:19,weight:.medium))
                    TextField("Search",text:$query).focused($searching)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .submitLabel(.search).onSubmit { searching=false }
                        .onChange(of:query) { b.call("phoneSearch",query) }
                    if !query.isEmpty {
                        Button { query="" } label: { Image(systemName:"xmark.circle.fill").foregroundStyle(.secondary) }.accessibilityLabel("Clear search")
                    }
                }.padding(.horizontal,18).frame(height:48).noteGlass()
            }
            if !b.writing && !searching {
                action("New Note","square.and.pencil","newNote()",width:48,size:22).noteGlass()
            } else if searching {
                Button { searching=false; query="" } label: { icon("xmark",width:48,size:18) }.noteGlass().accessibilityLabel("Cancel Search")
            }
        }.padding(.horizontal,b.writing ? 12 : 28).padding(.bottom,b.writing || searching ? 7 : 0)
    }
    var body: some View {
        VStack(spacing:0) {
            navigation
            Spacer(minLength:0)
            bottom
        }
        .buttonStyle(.plain).foregroundStyle(b.laurel ? Color.laurelInk : Color.primary)
        .tint(b.laurel ? Color.laurelInk : Color.accentColor)
        .sheet(isPresented:$sorting) { PinOrderSheet(b:b,rows:b.pinned) }
        .onChange(of:b.screen) { query=""; searching=false }
        .sheet(item:$sharedText) { ShareNote(text:$0.text) }
    }
}
#endif
