import SwiftUI
import WidgetKit

private struct Entry: TimelineEntry {
  let date = Date()
}

private struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> Entry { Entry() }
  func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
    completion(Entry())
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
    completion(Timeline(entries: [Entry()], policy: .never))
  }
}

private struct Shortcuts: View {
  private let paper = Color(red: 1, green: 0.992, blue: 0.969)

  private var shortcuts: some View {
    HStack(spacing: 16) {
      Link(destination: URL(string: "storyvocab://offline")!) {
        VStack(spacing: 12) {
          Image(systemName: "book").font(.title)
          Text("离线阅读")
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
      }
      Divider().padding(.vertical, 20)
      Link(destination: URL(string: "storyvocab://import")!) {
        VStack(spacing: 12) {
          Image(systemName: "camera").font(.title)
          Text("导入短文")
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .foregroundColor(Color(red: 0.14, green: 0.32, blue: 0.25))
    .font(.headline)
  }

  var body: some View {
    if #available(iOS 17.0, *) {
      shortcuts.containerBackground(for: .widget) { paper }
    } else {
      shortcuts.background(paper)
    }
  }
}

@main
struct StudyWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "StudyWidget", provider: Provider()) { _ in Shortcuts() }
      .configurationDisplayName("词境")
      .description("打开离线阅读或导入短文。")
      .supportedFamilies([.systemMedium])
  }
}
