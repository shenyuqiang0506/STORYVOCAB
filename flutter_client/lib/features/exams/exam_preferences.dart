import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// 仅记录本机的显示偏好，作答内容仍由 AttemptController 管理。
class ExamPreferences extends ChangeNotifier {
  ExamPreferences([this._storage])
    : _split = _storage?.getBool(_splitKey) ?? true,
      _fill = _storage?.getBool(_fillKey) ?? true;

  static const _splitKey = 'exam.splitView';
  static const _fillKey = 'exam.fillSelectedWords';
  final SharedPreferences? _storage;
  bool _split, _fill;

  bool get split => _split;
  bool get fill => _fill;

  Future<bool> setSplit(bool value) {
    _split = value;
    return _save(_splitKey, value);
  }

  Future<bool> setFill(bool value) {
    _fill = value;
    return _save(_fillKey, value);
  }

  Future<bool> _save(String key, bool value) async {
    notifyListeners();
    try {
      return await _storage?.setBool(key, value) ?? true;
    } catch (_) {
      return false;
    }
  }
}
