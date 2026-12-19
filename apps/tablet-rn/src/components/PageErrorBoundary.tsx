import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { recordErrorLog } from '../data/errorLog';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/fonts';

export interface PageErrorBoundaryProps {
  scope: string;
  /** 变化时自动清除旧错误状态（例如切换卡片或页面身份） */
  resetKey?: string | number | null;
  onReload?: () => void;
  children: React.ReactNode;
}

interface PageErrorBoundaryState {
  hasError: boolean;
  reloadCount: number;
}

function ErrorFallback({
  scope,
  onReload,
}: {
  scope: string;
  onReload: () => void;
}) {
  const palette = useTheme();
  return (
    <View
      testID={`page-error-fallback-${scope}`}
      accessibilityRole="alert"
      style={[styles.wrap, { backgroundColor: palette.bg }]}
    >
      <View
        style={[
          styles.card,
          {
            backgroundColor: palette.panel,
            borderColor: palette.line,
          },
        ]}
      >
        <Text
          testID={`page-error-title-${scope}`}
          style={[styles.title, { color: palette.ink }]}
        >
          这页出了点问题
        </Text>
        <Pressable
          testID={`page-error-reload-${scope}`}
          accessibilityRole="button"
          accessibilityLabel="重新载入"
          onPress={onReload}
          style={({ pressed }) => [
            styles.button,
            {
              backgroundColor: palette.brass ?? palette.ink,
              opacity: pressed ? 0.82 : 1,
            },
          ]}
        >
          <Text style={[styles.buttonText, { color: palette.bg }]}>
            重新载入
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * 单页/浮层错误边界：出错时仅隔离当前区域，显示「这页出了点问题」+「重新载入」，
 * 点击重新载入后会重新挂载子树，不影响其他标签页或主壳交互。
 */
export class PageErrorBoundary extends React.Component<
  PageErrorBoundaryProps,
  PageErrorBoundaryState
> {
  state: PageErrorBoundaryState = {
    hasError: false,
    reloadCount: 0,
  };

  static getDerivedStateFromError(): Partial<PageErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    recordErrorLog(this.props.scope, error, info.componentStack);
  }

  componentDidUpdate(prevProps: PageErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      (prevProps.scope !== this.props.scope || prevProps.resetKey !== this.props.resetKey)
    ) {
      this.setState({ hasError: false });
    }
  }

  private handleReload = (): void => {
    this.setState(prev => ({
      hasError: false,
      reloadCount: prev.reloadCount + 1,
    }));
    this.props.onReload?.();
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return <ErrorFallback scope={this.props.scope} onReload={this.handleReload} />;
    }
    return (
      <React.Fragment key={this.state.reloadCount}>
        {this.props.children}
      </React.Fragment>
    );
  }
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  card: {
    minWidth: 260,
    maxWidth: 360,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 28,
    paddingVertical: 24,
    alignItems: 'center',
    gap: 18,
  },
  title: {
    fontFamily: FONT.serif,
    fontSize: 20,
    fontWeight: '600',
    textAlign: 'center',
  },
  button: {
    minWidth: 120,
    minHeight: 44,
    borderRadius: 22,
    paddingHorizontal: 24,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontFamily: FONT.sans,
    fontSize: 15,
    fontWeight: '600',
  },
});
