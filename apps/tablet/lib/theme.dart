import 'dart:math' as math;

import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';

import 'generated/design_tokens.dart';

/// 与电脑端「放映厅」共用的日场和夜场颜色。
class Palette {
  static final dark = ColorScheme.fromSeed(
    seedColor: DesignTokens.darkBrass,
    brightness: Brightness.dark,
    primary: DesignTokens.darkBrass,
    onPrimary: DesignTokens.darkOnBrass,
    primaryContainer: DesignTokens.darkBrass,
    onPrimaryContainer: DesignTokens.darkOnBrass,
    surface: DesignTokens.darkBg,
    onSurface: DesignTokens.darkInk,
    onSurfaceVariant: DesignTokens.darkInk2,
    surfaceContainerLowest: DesignTokens.darkDeep,
    surfaceContainerLow: DesignTokens.darkPanel,
    surfaceContainer: DesignTokens.darkPanel,
    surfaceContainerHigh: DesignTokens.darkHigh,
    surfaceContainerHighest: DesignTokens.darkHigh,
    outline: DesignTokens.darkInk2,
    outlineVariant: DesignTokens.darkLine,
    error: DesignTokens.darkWarn,
    onError: DesignTokens.darkDeep,
  );

  static final light = ColorScheme.fromSeed(
    seedColor: DesignTokens.lightBrass,
    brightness: Brightness.light,
    primary: DesignTokens.lightBrass,
    onPrimary: DesignTokens.lightOnBrass,
    primaryContainer: DesignTokens.lightBrass,
    onPrimaryContainer: DesignTokens.lightOnBrass,
    surface: DesignTokens.lightBg,
    onSurface: DesignTokens.lightInk,
    onSurfaceVariant: DesignTokens.lightInk2,
    surfaceContainerLowest: DesignTokens.lightPanel,
    surfaceContainerLow: DesignTokens.lightPanel,
    surfaceContainer: DesignTokens.lightBg,
    surfaceContainerHigh: DesignTokens.lightHigh,
    surfaceContainerHighest: DesignTokens.lightHigh,
    outline: DesignTokens.lightInk2,
    outlineVariant: DesignTokens.lightLine,
    error: DesignTokens.lightWarn,
    onError: DesignTokens.lightOnBrass,
  );

  /// 已认领角色牌锁徽章描边色：让暗色圆底在卡片底上也有 ≥ 3:1 的轮廓辨识度。
  static Color claimedBadgeBorder(ColorScheme s) =>
      s.brightness == Brightness.dark ? DesignTokens.darkInk3 : DesignTokens.lightInk3;

  /// 文字与背景的配对：设计里出现的每一对都在这里，测试逐对算对比度。
  static List<(String, Color, Color)> textPairs(ColorScheme s) => [
        ('正文 onSurface / surface', s.onSurface, s.surface),
        ('次要字 onSurfaceVariant / surface', s.onSurfaceVariant, s.surface),
        ('次要字 onSurfaceVariant / surfaceContainer', s.onSurfaceVariant, s.surfaceContainer),
        ('正文 onSurface / surfaceContainerHigh', s.onSurface, s.surfaceContainerHigh),
        ('强调字 primary / surface', s.primary, s.surface),
        ('强调字 primary / surfaceContainer', s.primary, s.surfaceContainer),
        ('角色牌「可以选」 primary / surfaceContainerHigh', s.primary, s.surfaceContainerHigh),
        ('角色牌「已被认领」 onSurfaceVariant / surfaceContainerLow', s.onSurfaceVariant, s.surfaceContainerLow),
        ('角色牌「已被认领」锁图标 onSurface / surfaceContainerHighest', s.onSurface, s.surfaceContainerHighest),
        ('角色牌「已被认领」锁图标对卡片底 onSurface / surfaceContainerLow', s.onSurface, s.surfaceContainerLow),
        ('阅读控件页码 onSurfaceVariant / surfaceContainerHigh', s.onSurfaceVariant, s.surfaceContainerHigh),
        ('按钮字 onPrimary / primary', s.onPrimary, s.primary),
        ('徽标字 onPrimaryContainer / primaryContainer', s.onPrimaryContainer, s.primaryContainer),
        ('错误字 error / surface', s.error, s.surface),
      ];

  /// 图形与边界的非文字配对（WCAG 1.4.11 要求 ≥ 3:1）。
  static List<(String, Color, Color)> graphicPairs(ColorScheme s) => [
        ('角色牌「已被认领」锁徽章描边 / surfaceContainerLow', claimedBadgeBorder(s), s.surfaceContainerLow),
      ];
}

/// WCAG 2.x 对比度。
double contrast(Color a, Color b) {
  double lum(Color c) {
    double ch(double v) => v <= 0.03928 ? v / 12.92 : math.pow((v + 0.055) / 1.055, 2.4).toDouble();
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
  }

  final la = lum(a), lb = lum(b);
  return (math.max(la, lb) + 0.05) / (math.min(la, lb) + 0.05);
}

ThemeData buildTheme(ColorScheme scheme) {
  final base = ThemeData(colorScheme: scheme, useMaterial3: true, fontFamily: DesignTokens.sharedFontSans);
  return base.copyWith(
    scaffoldBackgroundColor: scheme.surface,
    cardTheme: CardThemeData(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(DesignTokens.sharedRadiusLg.toDouble()))),
    dialogTheme: DialogThemeData(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(DesignTokens.sharedRadiusLg.toDouble()))),
    navigationRailTheme: NavigationRailThemeData(
      backgroundColor: scheme.surfaceContainerLow,
      indicatorColor: scheme.primaryContainer,
      selectedIconTheme: IconThemeData(color: scheme.onPrimaryContainer),
      labelType: NavigationRailLabelType.all,
      selectedLabelTextStyle: TextStyle(color: scheme.onSurface, fontSize: 13, fontWeight: FontWeight.w600),
      unselectedLabelTextStyle: TextStyle(color: scheme.onSurfaceVariant, fontSize: 13),
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: scheme.surfaceContainerLow,
      showDragHandle: true,
      // 盖住对话页最宽 760 的输入栏：它随 80 宽的导航栏右移 40，弹层居中时两边各需多 40，再留 20 不贴边。
      constraints: const BoxConstraints(maxWidth: 880),
    ),
    snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating, width: 420),
    pageTransitionsTheme: const PageTransitionsTheme(builders: {
      // iPad 上右滑返回；安卓用系统默认的预测返回转场。
      TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
      TargetPlatform.android: PredictiveBackPageTransitionsBuilder(),
    }),
  );
}
