import 'package:material_ui/material_ui.dart';

/// 词境色板：取自 StoryVocab Web 主题（米白纸面、深绿主色、克制描边）。
abstract final class AppColors {
  static const canvas = Color(0xFFF8F5EC);
  static const paper = Color(0xFFFFFDF7);
  static const inset = Color(0xFFF3F1E8);
  static const ink = Color(0xFF23352E);
  static const muted = Color(0xFF53665D);
  static const line = Color(0xFFDEDDD0);
  static const fieldLine = Color(0xFFB9C4B6);
  static const green = Color(0xFF23523F);
  static const greenHover = Color(0xFF193C2D);
  static const tint = Color(0xFFEAF0E5);
  static const accentLine = Color(0xFF92AD94);
  static const red = Color(0xFF932D2D);
  static const errorBg = Color(0xFFFBEAE6);
  static const errorLine = Color(0xFFD7A498);
  static const warning = Color(0xFF814908);
  static const highlight = Color(0xFFFFE59B);
}

abstract final class AppText {
  /// 阅读与品牌文字使用衬线字体，接近 Web 端的 Georgia / Songti SC。
  static const readingFamily = 'serif';
  static const readingFallback = <String>[
    'Georgia',
    'Songti SC',
    'Noto Serif CJK SC',
  ];
  static const uiFallback = <String>[
    'PingFang SC',
    'Noto Sans CJK SC',
    'Microsoft YaHei',
  ];
}

class AppTheme {
  static ThemeData light() {
    final scheme =
        ColorScheme.fromSeed(
          seedColor: AppColors.green,
          brightness: Brightness.light,
        ).copyWith(
          primary: AppColors.green,
          onPrimary: AppColors.paper,
          primaryContainer: AppColors.tint,
          onPrimaryContainer: AppColors.ink,
          secondary: AppColors.green,
          onSecondary: AppColors.paper,
          surface: AppColors.paper,
          onSurface: AppColors.ink,
          surfaceContainerHighest: AppColors.inset,
          onSurfaceVariant: AppColors.muted,
          outline: AppColors.fieldLine,
          outlineVariant: AppColors.line,
          error: AppColors.red,
          onError: AppColors.paper,
          errorContainer: AppColors.errorBg,
          onErrorContainer: AppColors.red,
          shadow: Colors.transparent,
          scrim: const Color(0x33172E25),
        );

    final base = ThemeData(
      useMaterial3: true,
      brightness: Brightness.light,
      colorScheme: scheme,
      scaffoldBackgroundColor: AppColors.canvas,
      fontFamilyFallback: AppText.uiFallback,
      visualDensity: VisualDensity.standard,
    );

    final text = base.textTheme
        .apply(bodyColor: AppColors.ink, displayColor: AppColors.ink)
        .copyWith(
          headlineLarge: base.textTheme.headlineLarge?.copyWith(
            fontSize: 30,
            fontWeight: FontWeight.w600,
            height: 1.25,
            letterSpacing: -0.4,
            color: AppColors.ink,
          ),
          headlineMedium: base.textTheme.headlineMedium?.copyWith(
            fontSize: 24,
            fontWeight: FontWeight.w600,
            height: 1.3,
            color: AppColors.ink,
          ),
          titleLarge: base.textTheme.titleLarge?.copyWith(
            fontSize: 20,
            fontWeight: FontWeight.w600,
            height: 1.35,
            color: AppColors.ink,
          ),
          titleMedium: base.textTheme.titleMedium?.copyWith(
            fontSize: 16,
            fontWeight: FontWeight.w600,
            height: 1.4,
            color: AppColors.ink,
          ),
          bodyLarge: base.textTheme.bodyLarge?.copyWith(
            fontSize: 16,
            height: 1.55,
            color: AppColors.ink,
          ),
          bodyMedium: base.textTheme.bodyMedium?.copyWith(
            fontSize: 15,
            height: 1.55,
            color: AppColors.ink,
          ),
          bodySmall: base.textTheme.bodySmall?.copyWith(
            fontSize: 13,
            height: 1.5,
            color: AppColors.muted,
          ),
          labelLarge: base.textTheme.labelLarge?.copyWith(
            fontSize: 15,
            fontWeight: FontWeight.w600,
            letterSpacing: 0,
          ),
        );

    const controlRadius = BorderRadius.all(Radius.circular(8));

    return base.copyWith(
      textTheme: text,
      splashFactory: NoSplash.splashFactory,
      highlightColor: AppColors.tint,
      hoverColor: AppColors.tint,
      dividerTheme: const DividerThemeData(
        color: AppColors.line,
        thickness: 1,
        space: 1,
      ),
      cardTheme: const CardThemeData(
        color: AppColors.paper,
        elevation: 0,
        margin: EdgeInsets.zero,
        shadowColor: Colors.transparent,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.all(Radius.circular(12)),
          side: BorderSide(color: AppColors.line),
        ),
      ),
      appBarTheme: const AppBarTheme(
        backgroundColor: AppColors.canvas,
        foregroundColor: AppColors.ink,
        elevation: 0,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        centerTitle: false,
        titleTextStyle: TextStyle(
          fontSize: 18,
          fontWeight: FontWeight.w600,
          color: AppColors.ink,
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: AppColors.paper,
        isDense: true,
        contentPadding: const EdgeInsets.symmetric(
          horizontal: 14,
          vertical: 14,
        ),
        border: const OutlineInputBorder(
          borderRadius: controlRadius,
          borderSide: BorderSide(color: AppColors.line),
        ),
        enabledBorder: const OutlineInputBorder(
          borderRadius: controlRadius,
          borderSide: BorderSide(color: AppColors.line),
        ),
        focusedBorder: const OutlineInputBorder(
          borderRadius: controlRadius,
          borderSide: BorderSide(color: AppColors.green, width: 1.5),
        ),
        errorBorder: const OutlineInputBorder(
          borderRadius: controlRadius,
          borderSide: BorderSide(color: AppColors.red),
        ),
        focusedErrorBorder: const OutlineInputBorder(
          borderRadius: controlRadius,
          borderSide: BorderSide(color: AppColors.red, width: 1.5),
        ),
        hintStyle: TextStyle(
          color: AppColors.muted.withValues(alpha: 0.72),
          fontSize: 15,
        ),
        labelStyle: const TextStyle(color: AppColors.muted, fontSize: 15),
        floatingLabelStyle: const TextStyle(
          color: AppColors.green,
          fontSize: 14,
        ),
        errorStyle: const TextStyle(color: AppColors.red, fontSize: 12.5),
        helperStyle: const TextStyle(color: AppColors.muted, fontSize: 12.5),
        prefixIconColor: AppColors.muted,
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ButtonStyle(
          backgroundColor: WidgetStateProperty.resolveWith((states) {
            if (states.contains(WidgetState.disabled)) {
              return AppColors.fieldLine;
            }
            if (states.contains(WidgetState.pressed)) {
              return AppColors.greenHover;
            }
            return AppColors.green;
          }),
          foregroundColor: const WidgetStatePropertyAll(AppColors.paper),
          overlayColor: const WidgetStatePropertyAll(Colors.transparent),
          elevation: const WidgetStatePropertyAll(0),
          shadowColor: const WidgetStatePropertyAll(Colors.transparent),
          minimumSize: const WidgetStatePropertyAll(Size.fromHeight(48)),
          padding: const WidgetStatePropertyAll(
            EdgeInsets.symmetric(horizontal: 20, vertical: 12),
          ),
          shape: const WidgetStatePropertyAll(
            RoundedRectangleBorder(borderRadius: controlRadius),
          ),
          textStyle: const WidgetStatePropertyAll(
            TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: ButtonStyle(
          foregroundColor: const WidgetStatePropertyAll(AppColors.ink),
          backgroundColor: WidgetStateProperty.resolveWith((states) {
            if (states.contains(WidgetState.pressed)) {
              return AppColors.tint;
            }
            return AppColors.paper;
          }),
          side: WidgetStateProperty.resolveWith((states) {
            if (states.contains(WidgetState.disabled)) {
              return const BorderSide(color: AppColors.line);
            }
            return const BorderSide(color: AppColors.fieldLine);
          }),
          elevation: const WidgetStatePropertyAll(0),
          minimumSize: const WidgetStatePropertyAll(Size.fromHeight(48)),
          padding: const WidgetStatePropertyAll(
            EdgeInsets.symmetric(horizontal: 20, vertical: 12),
          ),
          shape: const WidgetStatePropertyAll(
            RoundedRectangleBorder(borderRadius: controlRadius),
          ),
          textStyle: const WidgetStatePropertyAll(
            TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
          ),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: ButtonStyle(
          foregroundColor: const WidgetStatePropertyAll(AppColors.green),
          overlayColor: const WidgetStatePropertyAll(AppColors.tint),
          minimumSize: const WidgetStatePropertyAll(Size(44, 44)),
          padding: const WidgetStatePropertyAll(
            EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          ),
          shape: const WidgetStatePropertyAll(
            RoundedRectangleBorder(borderRadius: controlRadius),
          ),
          textStyle: const WidgetStatePropertyAll(
            TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
          ),
        ),
      ),
      snackBarTheme: const SnackBarThemeData(
        backgroundColor: AppColors.ink,
        contentTextStyle: TextStyle(color: AppColors.paper, fontSize: 14),
        behavior: SnackBarBehavior.floating,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.all(Radius.circular(8)),
        ),
      ),
      progressIndicatorTheme: const ProgressIndicatorThemeData(
        color: AppColors.green,
        linearTrackColor: AppColors.tint,
      ),
      textSelectionTheme: const TextSelectionThemeData(
        cursorColor: AppColors.green,
        selectionColor: AppColors.tint,
        selectionHandleColor: AppColors.green,
      ),
    );
  }
}

const readingStyle = TextStyle(
  fontFamily: AppText.readingFamily,
  fontFamilyFallback: AppText.readingFallback,
  fontSize: 20,
  height: 1.75,
  color: AppColors.ink,
);
