import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
typealias Controller=UIViewController
#else
typealias Controller=NSViewController
#endif
class ShareController:Controller {
    let defaults=UserDefaults(suiteName:jottiGroupName)!
    override func loadView(){
        let panel=SharePanel(rows:defaults.array(forKey:"pins") as? [[String:String]] ?? [],finish:{ [weak self] in self?.finish($0) })
        #if os(iOS)
        let host=UIHostingController(rootView:panel)
        addChild(host);view=host.view;host.didMove(toParent:self)
        #else
        let host=NSHostingController(rootView:panel)
        addChild(host);view=host.view
        #endif
    }
    func imageData(_ provider:NSItemProvider) async -> Data? {
        await withCheckedContinuation { c in
            _ = provider.loadDataRepresentation(forTypeIdentifier:UTType.image.identifier){ data,_ in c.resume(returning:data) }
        }
    }
    func finish(_ id:String?){
        guard let id else {extensionContext?.cancelRequest(withError:CancellationError());return}
        Task {
            var items=[String]()
            for input in extensionContext?.inputItems as? [NSExtensionItem] ?? [] {
                for p in input.attachments ?? [] {
                    if p.hasItemConformingToTypeIdentifier(UTType.image.identifier),let data=await imageData(p) {
                        #if os(iOS)
                        let jpg=UIImage(data:data)?.jpegData(compressionQuality:0.72)
                        #else
                        let jpg=NSBitmapImageRep(data:data)?.representation(using:.jpeg,properties:[.compressionFactor:0.72])
                        #endif
                        if let jpg {items.append("data:image/jpeg;base64,"+jpg.base64EncodedString())}
                    } else if let u=try? await p.loadItem(forTypeIdentifier:UTType.url.identifier) as? URL { items.append(u.absoluteString) }
                    else if let s=try? await p.loadItem(forTypeIdentifier:UTType.plainText.identifier) as? String {items.append(s)}
                }
            }
            guard !items.isEmpty else {extensionContext?.cancelRequest(withError:CocoaError(.fileReadUnknown));return}
            var queue=defaults.dictionary(forKey:"inbox") ?? [:]
            queue[UUID().uuidString]=["target":id,"items":items] as [String:Any]
            defaults.set(queue,forKey:"inbox")
            extensionContext?.completeRequest(returningItems:nil)
        }
    }
}
struct SharePanel:View {
    let rows:[[String:String]]
    var finish:(String?)->Void
    var body:some View {
        VStack(alignment:.leading,spacing:16){
            Text("Add to Jotti").font(.title2.bold())
            Button("New note"){finish("")}
            ScrollView {VStack(alignment:.leading,spacing:14){
                ForEach(rows.indices,id:\.self){ i in
                    Button(rows[i]["title"] ?? "Note"){finish(rows[i]["id"])}
                }
            }}
            Button("Cancel"){finish(nil)}
        }.padding(24).frame(minWidth:280,minHeight:260)
    }
}

#if os(macOS)
private let jottiGroupName = "YOURTEAMID.com.example.jotti"
#else
private let jottiGroupName = "group.com.example.jotti"
#endif
