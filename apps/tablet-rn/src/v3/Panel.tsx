import React, { useId } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { useAndroidBack } from '../components/androidSystemUi';
import { WEB_NON_FOCUSABLE_PROPS } from '../components/webAria';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { V3IconButton } from './Button';
import { V3_FONTS, V3_LAYERS, useV3 } from './theme';

export interface V3PanelProps extends ViewProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * 第三版弹出面板（对应 屏.css .pop）。
 * 严格遵循 INVARIANTS V4：底色始终使用不透明 c.sf，不受「玻璃」设置影响。
 */
export function V3Panel({ children, style, ...rest }: V3PanelProps) {
  const { c } = useV3();
  return (
    <View
      {...rest}
      style={[
        styles.panel,
        { backgroundColor: c.sf, borderColor: c.ln },
        Platform.OS === 'web' ? ({ boxShadow: c.sh } as unknown as ViewStyle) : null,
        style,
      ]}
    >
      {children}
    </View>
  );
}

export interface V3ModalProps {
  visible: boolean;
  title?: string;
  onClose: () => void;
  width?: number;
  testID?: string;
  showCloseButton?: boolean;
  children: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
}

/**
 * 第三版居中弹窗（对应 屏.css .dlg + .veil）。
 * 严格遵循 INVARIANTS V4：弹窗底色固定为不透明 c.sf，不随玻璃透明度设置变化。
 */
export function V3Modal({
  visible,
  title,
  onClose,
  width = 620,
  testID,
  showCloseButton = true,
  children,
  contentStyle,
}: V3ModalProps) {
  const { c } = useV3();
  const titleId = useId();
  useAndroidBack(60, visible, () => {
    onClose();
    return true;
  });

  if (!visible) return null;

  return (
    <WebDialogContainer
      accessibilityViewIsModal
      onClose={onClose}
      labelledBy={title ? titleId : undefined}
      accessibilityLabel={title ?? '弹窗'}
      style={[StyleSheet.absoluteFill, styles.modalCenter, { zIndex: V3_LAYERS.modal }]}
    >
      <Pressable
        testID={testID ? `${testID}-backdrop` : undefined}
        accessibilityRole="button"
        accessibilityLabel="关闭弹窗"
        {...WEB_NON_FOCUSABLE_PROPS}
        onPress={onClose}
        style={[StyleSheet.absoluteFill, { backgroundColor: c.veil }]}
      />
      <View
        testID={testID}
        style={[
          styles.dialog,
          { width, maxWidth: '90%', backgroundColor: c.sf, borderColor: c.ln },
          Platform.OS === 'web' ? ({ boxShadow: c.sh } as unknown as ViewStyle) : null,
          contentStyle,
        ]}
      >
        {title || showCloseButton ? (
          <View style={styles.headerRow}>
            {title ? (
              <Text
                id={titleId}
                nativeID={titleId}
                accessibilityRole="header"
                style={[styles.dialogTitle, { color: c.fg }]}
              >
                {title}
              </Text>
            ) : <View style={styles.flex} />}
            {showCloseButton ? (
              <V3IconButton
                testID={testID ? `${testID}-close` : undefined}
                icon="x"
                label="关闭"
                onPress={onClose}
              />
            ) : null}
          </View>
        ) : null}
        {children}
      </View>
    </WebDialogContainer>
  );
}

export interface V3DrawerProps {
  visible: boolean;
  title?: string;
  onClose: () => void;
  width?: number;
  testID?: string;
  children: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
}

/**
 * 第三版右侧抽屉（对应 t41 带本 / t44 设置）。
 * 严格遵循 INVARIANTS V4：抽屉底色固定为不透明 c.sf，不受玻璃设置影响。
 */
export function V3Drawer({
  visible,
  title,
  onClose,
  width = 560,
  testID,
  children,
  contentStyle,
}: V3DrawerProps) {
  const { c, dt, db, dr } = useV3();
  const titleId = useId();
  useAndroidBack(60, visible, () => {
    onClose();
    return true;
  });

  if (!visible) return null;

  return (
    <WebDialogContainer
      accessibilityViewIsModal
      onClose={onClose}
      labelledBy={title ? titleId : undefined}
      accessibilityLabel={title ?? '抽屉'}
      style={[StyleSheet.absoluteFill, { zIndex: V3_LAYERS.drawer }]}
    >
      <Pressable
        testID={testID ? `${testID}-backdrop` : undefined}
        accessibilityRole="button"
        accessibilityLabel="关闭抽屉"
        {...WEB_NON_FOCUSABLE_PROPS}
        onPress={onClose}
        style={[StyleSheet.absoluteFill, { backgroundColor: c.veil }]}
      />
      <View
        testID={testID}
        style={[
          styles.drawer,
          {
            width,
            maxWidth: '92%',
            backgroundColor: c.sf,
            borderLeftColor: c.ln,
            paddingTop: 24 + dt,
            paddingBottom: 24 + db,
            paddingRight: 34 + dr,
          },
          Platform.OS === 'web' ? ({ boxShadow: c.sh } as unknown as ViewStyle) : null,
          contentStyle,
        ]}
      >
        {title ? (
          <View style={styles.headerRow}>
            <Text
              id={titleId}
              nativeID={titleId}
              accessibilityRole="header"
              style={[styles.dialogTitle, { color: c.fg }]}
            >
              {title}
            </Text>
            <V3IconButton
              testID={testID ? `${testID}-close` : undefined}
              icon="x"
              label="关闭"
              onPress={onClose}
            />
          </View>
        ) : null}
        {children}
      </View>
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
  },
  modalCenter: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialog: {
    borderRadius: 24,
    borderWidth: 1,
    paddingVertical: 32,
    paddingHorizontal: 36,
  },
  drawer: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    borderLeftWidth: 1,
    paddingLeft: 34,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
    gap: 12,
  },
  dialogTitle: {
    fontFamily: V3_FONTS.song,
    fontSize: 30,
    fontWeight: '700',
    flex: 1,
  },
  flex: {
    flex: 1,
  },
});
