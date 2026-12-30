import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
  private let preview = UITextView()
  private let status = UILabel()
  private let save = UIButton(type: .system)

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    status.text = "读取分享内容…"
    status.font = .preferredFont(forTextStyle: .headline)
    status.numberOfLines = 0
    preview.font = .preferredFont(forTextStyle: .body)
    preview.isEditable = false
    save.setTitle("保存到词境", for: .normal)
    save.isEnabled = false
    save.addTarget(self, action: #selector(store), for: .touchUpInside)
    let cancel = UIButton(type: .system)
    cancel.setTitle("取消", for: .normal)
    cancel.addTarget(self, action: #selector(close), for: .touchUpInside)
    let actions = UIStackView(arrangedSubviews: [cancel, save])
    actions.distribution = .equalSpacing
    let stack = UIStackView(arrangedSubviews: [status, preview, actions])
    stack.axis = .vertical
    stack.spacing = 12
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stack)
    let guide = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      stack.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 20),
      stack.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -20),
      stack.topAnchor.constraint(equalTo: guide.topAnchor, constant: 22),
      stack.bottomAnchor.constraint(equalTo: guide.bottomAnchor, constant: -16),
      actions.heightAnchor.constraint(equalToConstant: 48),
    ])
    let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
    let providers = items.flatMap { $0.attachments ?? [] }
    if let provider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) }) {
      provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { item, _ in
        let text = item as? String ?? (item as? NSAttributedString)?.string
          ?? (item as? Data).flatMap { String(data: $0, encoding: .utf8) }
        DispatchQueue.main.async { self.showText(text) }
      }
    } else {
      showText(items.first?.attributedContentText?.string)
    }
  }

  private func showText(_ text: String?) {
    guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      status.text = "请选择文章正文后再分享。"
      return
    }
    preview.text = text
    status.text = "保存后，打开词境校对并导入。"
    save.isEnabled = true
  }

  @objc private func store() {
    guard let folder = FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: "group.com.storyvocab.storyvocabFlutter") else {
      status.text = "无法共享，请复制正文到词境。"
      return
    }
    do {
      let file = folder.appendingPathComponent("shared-\(Date().timeIntervalSince1970)-\(UUID()).txt")
      try Data(preview.text.utf8).write(to: file, options: [.atomic, .completeFileProtection])
      close()
    } catch {
      status.text = "未能保存，请复制正文到词境。"
    }
  }

  @objc private func close() {
    extensionContext?.completeRequest(returningItems: nil)
  }
}
