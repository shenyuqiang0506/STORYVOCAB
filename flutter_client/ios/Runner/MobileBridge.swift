import AVFoundation
import Flutter
import PhotosUI
import UIKit
import UserNotifications
import Vision

final class MobileBridge: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate,
                          PHPickerViewControllerDelegate {
  static let shared = MobileBridge()
  private let voice = AVSpeechSynthesizer()
  private let notifications = UNUserNotificationCenter.current()
  private let identifier = "storyvocab.daily"
  private var channel: FlutterMethodChannel?
  private var action: String?
  private var scanReply: FlutterResult?

  func register(_ messenger: FlutterBinaryMessenger) {
    channel = FlutterMethodChannel(name: "storyvocab/mobile", binaryMessenger: messenger)
    channel?.setMethodCallHandler { [weak self] call, result in self?.handle(call, result) }
    NotificationCenter.default.addObserver(self, selector: #selector(stop),
      name: UIApplication.didEnterBackgroundNotification, object: nil)
  }

  @objc private func stop() {
    voice.stopSpeaking(at: .immediate)
  }

  @discardableResult
  func open(_ contexts: Set<UIOpenURLContext>) -> Bool {
    guard let url = contexts.first?.url, url.scheme == "storyvocab",
          let host = url.host, ["import", "offline"].contains(host) else { return false }
    action = host
    channel?.invokeMethod("incoming", arguments: nil)
    return true
  }

  private func takeIncoming() -> [String: String]? {
    if let kind = action {
      action = nil
      return ["kind": kind]
    }
    let files = FileManager.default
    guard let root = files.containerURL(
      forSecurityApplicationGroupIdentifier: "group.com.storyvocab.storyvocabFlutter"),
      let urls = try? files.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
    else { return nil }
    for url in urls.sorted(by: { $0.lastPathComponent < $1.lastPathComponent })
      where url.lastPathComponent.hasPrefix("shared-") && url.pathExtension == "txt" {
      guard let text = try? String(contentsOf: url, encoding: .utf8) else { continue }
      do {
        try files.removeItem(at: url)
        return ["kind": "share", "text": text]
      } catch { continue }
    }
    return nil
  }

  private func handle(_ call: FlutterMethodCall, _ result: @escaping FlutterResult) {
    switch call.method {
    case "openAccountLink":
      guard let address = call.arguments as? String, let url = URL(string: address),
            url.scheme == "https", url.user == nil, url.password == nil,
            url.query == nil, url.fragment == nil,
            ["momo.nifawh.xyz", "open.maimemo.com"].contains(url.host ?? "") else {
        result(false)
        return
      }
      UIApplication.shared.open(url, options: [:]) { opened in result(opened) }
    case "supportsStudyTabs":
      if #available(iOS 26.0, *) {
        result(!UIAccessibility.isReduceTransparencyEnabled &&
               !UIAccessibility.isDarkerSystemColorsEnabled)
      } else {
        result(false)
      }
    case "takeIncoming": result(takeIncoming())
    case "speak":
      guard let args = call.arguments as? [String: Any], let text = args["text"] as? String,
            let english = AVSpeechSynthesisVoice(language: "en-US") else {
        result(FlutterError(code: "voice", message: nil, details: nil))
        return
      }
      stop()
      let speech = AVSpeechUtterance(string: text)
      speech.voice = english
      speech.rate = (args["slow"] as? Bool == true) ? 0.36 : 0.49
      voice.speak(speech)
      result(nil)
    case "stop": stop(); result(nil)
    case "reminder":
      notifications.getNotificationSettings { settings in
        self.notifications.getPendingNotificationRequests { pending in
          let trigger = pending.first { $0.identifier == self.identifier }?.trigger
            as? UNCalendarNotificationTrigger
          DispatchQueue.main.async {
            if settings.authorizationStatus != .denied,
               let h = trigger?.dateComponents.hour, let m = trigger?.dateComponents.minute {
              result(h * 60 + m)
            } else { result(nil) }
          }
        }
      }
    case "setReminder": schedule(call.arguments as? Int ?? -1, result)
    case "scan", "photo": pick(camera: call.method == "scan", result)
    default: result(FlutterMethodNotImplemented)
    }
  }

  private func schedule(_ minutes: Int, _ result: @escaping FlutterResult) {
    if minutes < 0 {
      notifications.removePendingNotificationRequests(withIdentifiers: [identifier])
      notifications.removeDeliveredNotifications(withIdentifiers: [identifier])
      result(nil)
      return
    }
    notifications.requestAuthorization(options: [.alert, .sound]) { allowed, _ in
      guard allowed else {
        DispatchQueue.main.async { result(FlutterError(code: "denied", message: nil, details: nil)) }
        return
      }
      let content = UNMutableNotificationContent()
      content.title = "词境"
      content.body = "到了阅读时间，继续今天的学习。"
      content.sound = .default
      let time = DateComponents(hour: minutes / 60, minute: minutes % 60)
      let trigger = UNCalendarNotificationTrigger(dateMatching: time, repeats: true)
      let request = UNNotificationRequest(identifier: self.identifier, content: content, trigger: trigger)
      self.notifications.add(request) { error in
        DispatchQueue.main.async {
          if error != nil { result(FlutterError(code: "schedule", message: nil, details: nil)) }
          else { result(nil) }
        }
      }
    }
  }

  private func pick(camera: Bool, _ result: @escaping FlutterResult) {
    guard scanReply == nil, let root = UIApplication.shared.connectedScenes
      .compactMap({ $0 as? UIWindowScene }).first(where: { $0.activationState == .foregroundActive })?
      .windows.first(where: { $0.isKeyWindow })?.rootViewController,
      root.presentedViewController == nil else {
      result(FlutterError(code: "busy", message: nil, details: nil))
      return
    }
    scanReply = result
    if camera {
      guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
        finish(error: "unavailable")
        return
      }
      AVCaptureDevice.requestAccess(for: .video) { granted in
        DispatchQueue.main.async {
          guard granted else { self.finish(error: "denied"); return }
          let picker = UIImagePickerController()
          picker.sourceType = .camera
          picker.delegate = self
          root.present(picker, animated: true)
        }
      }
    } else {
      var configuration = PHPickerConfiguration()
      configuration.filter = .images
      configuration.selectionLimit = 1
      let picker = PHPickerViewController(configuration: configuration)
      picker.delegate = self
      root.present(picker, animated: true)
    }
  }

  private func finish(_ text: String? = nil, error: String? = nil) {
    let reply = scanReply
    scanReply = nil
    if let code = error { reply?(FlutterError(code: code, message: nil, details: nil)) }
    else { reply?(text) }
  }

  func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
    picker.dismiss(animated: true)
    finish()
  }

  func imagePickerController(_ picker: UIImagePickerController,
                             didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
    picker.dismiss(animated: true)
    recognize(info[.originalImage] as? UIImage)
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    guard let provider = results.first?.itemProvider else { finish(); return }
    provider.loadObject(ofClass: UIImage.self) { item, _ in
      self.recognize(item as? UIImage)
    }
  }

  private func recognize(_ image: UIImage?) {
    DispatchQueue.global(qos: .userInitiated).async {
      do {
        guard let image, let pixels = image.cgImage else { throw CocoaError(.fileReadCorruptFile) }
        let orientation: CGImagePropertyOrientation
        switch image.imageOrientation {
        case .right: orientation = .right
        case .left: orientation = .left
        case .down: orientation = .down
        case .upMirrored: orientation = .upMirrored
        case .rightMirrored: orientation = .rightMirrored
        case .leftMirrored: orientation = .leftMirrored
        case .downMirrored: orientation = .downMirrored
        default: orientation = .up
        }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["en-US", "zh-Hans"]
        try VNImageRequestHandler(cgImage: pixels, orientation: orientation).perform([request])
        let text = request.results?.compactMap { $0.topCandidates(1).first?.string }
          .joined(separator: "\n") ?? ""
        DispatchQueue.main.async { self.finish(text) }
      } catch {
        DispatchQueue.main.async { self.finish(error: "ocr") }
      }
    }
  }
}

@available(iOS 26.0, *)
final class StudyTabsFactory: NSObject, FlutterPlatformViewFactory {
  private let messenger: FlutterBinaryMessenger
  init(messenger: FlutterBinaryMessenger) { self.messenger = messenger }

  func createArgsCodec() -> FlutterMessageCodec & NSObjectProtocol {
    FlutterStandardMessageCodec.sharedInstance()
  }

  func create(withFrame frame: CGRect, viewIdentifier id: Int64, arguments args: Any?) -> FlutterPlatformView {
    StudyTabs(frame: frame, id: id, messenger: messenger, selection: args as? Int ?? 0)
  }
}

@available(iOS 26.0, *)
private final class StudyTabs: NSObject, FlutterPlatformView, UITabBarDelegate {
  private let bar: UITabBar
  private let channel: FlutterMethodChannel

  init(frame: CGRect, id: Int64, messenger: FlutterBinaryMessenger, selection: Int) {
    bar = UITabBar(frame: frame)
    channel = FlutterMethodChannel(name: "storyvocab/study-tabs/\(id)", binaryMessenger: messenger)
    super.init()
    let entries = [("首页", "house"), ("阅读", "book"), ("词库", "bookmark"),
                   ("考试", "doc.text"), ("我的", "person")]
    bar.items = entries.enumerated().map { index, entry in
      let item = UITabBarItem(title: entry.0, image: UIImage(systemName: entry.1),
                              selectedImage: UIImage(systemName: entry.1 + ".fill"))
      item.tag = index
      return item
    }
    bar.tintColor = UIColor(red: 35/255, green: 82/255, blue: 63/255, alpha: 1)
    bar.overrideUserInterfaceStyle = .light
    bar.delegate = self
    select(selection)
    channel.setMethodCallHandler { [weak self] call, reply in
      guard let self, call.method == "select", let index = call.arguments as? Int else {
        reply(FlutterMethodNotImplemented)
        return
      }
      self.select(index)
      reply(self.bar.selectedItem?.tag == index)
    }
    for name in [UIAccessibility.reduceTransparencyStatusDidChangeNotification,
                 UIAccessibility.darkerSystemColorsStatusDidChangeNotification] {
      NotificationCenter.default.addObserver(self, selector: #selector(accessibilityChanged),
                                             name: name, object: nil)
    }
  }

  @objc private func accessibilityChanged() {
    if UIAccessibility.isReduceTransparencyEnabled || UIAccessibility.isDarkerSystemColorsEnabled {
      channel.invokeMethod("fallback", arguments: nil)
    }
  }

  private func select(_ index: Int) {
    guard let items = bar.items, items.indices.contains(index) else { return }
    bar.selectedItem = items[index]
  }

  func view() -> UIView { bar }

  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    channel.invokeMethod("selected", arguments: item.tag)
  }

  deinit {
    channel.setMethodCallHandler(nil)
    NotificationCenter.default.removeObserver(self)
  }
}
