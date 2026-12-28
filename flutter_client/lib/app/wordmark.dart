import 'package:material_ui/material_ui.dart';

import 'theme.dart';

/// 品牌字标：衬线「词境」，与 Web 端阅读字体气质一致。
class Wordmark extends StatelessWidget {
  const Wordmark({super.key, this.fontSize = 40});

  final double fontSize;

  @override
  Widget build(BuildContext context) {
    return Text(
      '词境',
      style: TextStyle(
        fontFamily: AppText.readingFamily,
        fontFamilyFallback: AppText.readingFallback,
        fontSize: fontSize,
        fontWeight: FontWeight.w600,
        letterSpacing: fontSize * 0.1,
        height: 1.1,
        color: AppColors.ink,
      ),
    );
  }
}
