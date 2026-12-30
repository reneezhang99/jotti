import WidgetKit
import SwiftUI
import AppIntents
struct Pick:WidgetConfigurationIntent {
    static var title:LocalizedStringResource = "Pinned note"
    @Parameter(title:"Position in pinned notes",default:1) var position:Int
}
struct Snapshot:TimelineEntry {
    let date=Date()
    var rows:[[String:String]]
}
struct Provider:AppIntentTimelineProvider {
    func placeholder(in context:Context)->Snapshot { Snapshot(rows:[]) }
    func snapshot(for configuration:Pick,in context:Context) async ->Snapshot {
        let pins=UserDefaults(suiteName:jottiGroupName)?.array(forKey:"pins") as? [[String:String]] ?? []
        return Snapshot(rows:Array(pins.dropFirst(max(1,configuration.position)-1).prefix(3)))
    }
    func timeline(for configuration:Pick,in context:Context) async ->Timeline<Snapshot>{
        Timeline(entries:[await snapshot(for:configuration,in:context)],policy:.never)
    }
}
struct Tile:View {
    @Environment(\.widgetFamily) var family
    var entry:Snapshot
    var compact:Bool {
        #if os(iOS)
        return family == .accessoryCircular
        #else
        return false
        #endif
    }
    var body:some View {
        let id=entry.rows.first?["id"] ?? ""
        VStack(alignment:.leading,spacing:10){
            if compact {Image(systemName:"square.and.pencil")}
            else if entry.rows.isEmpty { Label("New note",systemImage:"square.and.pencil") }
            else if family == .systemSmall {
                Text(entry.rows[0]["icon"] ?? "✎").font(.largeTitle)
                Text(entry.rows[0]["title"] ?? "").font(.headline).lineLimit(3)
            } else {
                ForEach(entry.rows.indices,id:\.self){ i in
                    let row=entry.rows[i]
                    let key=row["id"] ?? ""
                    HStack {
                        Link((row["icon"] ?? "")+" "+(row["title"] ?? ""),destination:URL(string:"jotti://open/"+key)!).lineLimit(1)
                        Spacer()
                        Link(destination:URL(string:"jotti://quick/"+key)!){Image(systemName:"plus.circle")}
                    }
                }
            }
        }.frame(maxWidth:.infinity,alignment:.leading).containerBackground(.background,for:.widget)
        .widgetURL(URL(string:id.isEmpty ? "jotti://new" : "jotti://open/"+id))
    }
}
@main struct JottiWidget:Widget {
    var body:some WidgetConfiguration {
        AppIntentConfiguration(kind:"Jotti",intent:Pick.self,provider:Provider()){Tile(entry:$0)}
        .configurationDisplayName("Jotti").description("Open a pinned note.")
        #if os(iOS)
        .supportedFamilies([.systemSmall,.systemMedium,.accessoryCircular])
        #else
        .supportedFamilies([.systemSmall,.systemMedium])
        #endif
    }
}

#if os(macOS)
private let jottiGroupName = "YOURTEAMID.com.example.jotti"
#else
private let jottiGroupName = "group.com.example.jotti"
#endif
