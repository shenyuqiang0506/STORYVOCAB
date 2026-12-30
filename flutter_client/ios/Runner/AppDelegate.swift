import AVFoundation
import Flutter
import PDFKit
import UIKit
import UniformTypeIdentifiers

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  private let examFiles = ExamFiles()

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    if #available(iOS 26.0, *) {
      engineBridge.applicationRegistrar.register(
        StudyTabsFactory(messenger: engineBridge.applicationRegistrar.messenger()),
        withId: "storyvocab/study-tabs")
    }
    MobileBridge.shared.register(engineBridge.applicationRegistrar.messenger())
    let channel = FlutterMethodChannel(
      name: "storyvocab/exam_files",
      binaryMessenger: engineBridge.applicationRegistrar.messenger())
    channel.setMethodCallHandler { [weak self] call, result in
      self?.examFiles.handle(call, result)
    }
  }
}

private final class ExamFiles: NSObject, UIDocumentPickerDelegate {
  private var reply: FlutterResult?
  private var kind = ""
  private var player: AVAudioPlayer?
  private var audioURL: URL?

  func handle(_ call: FlutterMethodCall, _ result: @escaping FlutterResult) {
    switch call.method {
    case "text", "image", "audio":
      guard reply == nil, let root = UIApplication.shared.connectedScenes
        .compactMap({ $0 as? UIWindowScene })
        .first(where: { $0.activationState == .foregroundActive })?
        .windows.first(where: { $0.isKeyWindow })?.rootViewController,
        root.presentedViewController == nil
      else {
        result(FlutterError(code: "busy", message: "暂时无法打开文件选择器。", details: nil))
        return
      }
      kind = call.method
      reply = result
      let types: [UTType] = kind == "audio" ? [.audio] :
        kind == "image" ? [.jpeg, .png] :
        [.plainText, .pdf, UTType(filenameExtension: "md") ?? .text]
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: false)
      picker.delegate = self
      root.present(picker, animated: true)
    case "stop":
      if kind == "audio" { finish(nil) }
      closeAudio()
      result(nil)
    default:
      guard let audio = player else {
        result(FlutterError(code: "audio", message: "请重新选择音频。", details: nil))
        return
      }
      switch call.method {
      case "play":
        if audio.currentTime >= audio.duration { audio.currentTime = 0 }
        audio.play()
      case "pause": audio.pause()
      case "seek": audio.currentTime = Double(call.arguments as? Int ?? 0) / 1000
      case "status": break
      default: result(FlutterMethodNotImplemented); return
      }
      result(status(audio))
    }
  }

  private func status(_ audio: AVAudioPlayer) -> [String: Any] {
    ["duration": Int(audio.duration * 1000), "position": Int(audio.currentTime * 1000),
     "playing": audio.isPlaying]
  }

  private func closeAudio() {
    player?.stop()
    player = nil
    audioURL?.stopAccessingSecurityScopedResource()
    audioURL = nil
  }

  private func finish(_ value: Any?) {
    let callback = reply
    reply = nil
    callback?(value)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    finish(nil)
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    guard reply != nil, let url = urls.first else { finish(nil); return }
    let scoped = url.startAccessingSecurityScopedResource()
    if kind == "audio" {
      closeAudio()
      if scoped { audioURL = url }
      do {
        let audio = try AVAudioPlayer(contentsOf: url)
        player = audio
        finish(status(audio))
      } catch {
        closeAudio()
        finish(FlutterError(code: "audio", message: "无法读取音频。", details: nil))
      }
      return
    }
    let image = kind == "image"
    DispatchQueue.global(qos: .userInitiated).async {
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
      let value: Any
      do {
        value = try Self.read(url, image: image)
      } catch {
        value = FlutterError(code: "file", message: error.localizedDescription, details: nil)
      }
      DispatchQueue.main.async { self.finish(value) }
    }
  }

  private static func read(_ url: URL, image: Bool) throws -> [String: Any] {
    func invalid(_ message: String) -> NSError {
      NSError(domain: "ExamFiles", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
    let name = url.lastPathComponent
    let ext = url.pathExtension.lowercased()
    if !image && ext == "pdf" {
      guard let pdf = PDFDocument(url: url), !pdf.isLocked, pdf.pageCount <= 60 else {
        throw invalid("请选择未加密、最多 60 页的文字版 PDF。")
      }
      var text = ""
      for i in 0..<pdf.pageCount {
        guard let page = pdf.page(at: i)?.string, !page.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else { throw invalid("第 \(i + 1) 页没有文字，扫描件请先转为文本。") }
        text += page + "\n"
        if text.utf16.count > 60000 { throw invalid("文字过长，请分篇导入。") }
      }
      return ["name": name, "text": text]
    }
    let limit = image ? 4 * 1024 * 1024 : 512 * 1024
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    guard let data = try handle.read(upToCount: limit + 1), data.count <= limit else {
      throw invalid("文件为空或过大，请分开导入。")
    }
    if image {
      guard ["png", "jpg", "jpeg"].contains(ext) else { throw invalid("请选择 PNG 或 JPG 图片。") }
      return ["name": name, "bytes": FlutterStandardTypedData(bytes: data)]
    }
    guard let text = String(data: data, encoding: .utf8) else {
      throw invalid("请选择 UTF-8 编码的文本。")
    }
    return ["name": name, "text": text.trimmingCharacters(in: CharacterSet(charactersIn: "\u{FEFF}"))]
  }
}
