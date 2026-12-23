import React from 'react';
import { View } from 'react-native';
import { Button, Dialog, T, TextTap } from './kit';

/** 换电脑（t47）：所有「换电脑」和安卓返回键都先问这一句。 */
export function Leave({ visible, onLeave, onStay }: { visible: boolean; onLeave: () => void; onStay: () => void }) {
  return (
    <Dialog visible={visible} title="离开这台主持电脑？" width={560} testID="disconnect-confirm-modal" onClose={onStay}>
      <T song bold size={30} style={{ lineHeight: 42 }}>离开这台主持电脑？</T>
      <T size={18} dim={2} style={{ lineHeight: 32, marginTop: 14, marginBottom: 30 }}>你存好的本子和写的字都还在，回来接着看。</T>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 22 }}>
        <Button testID="disconnect-confirm-leave" label="离开" onPress={onLeave} />
        <TextTap testID="disconnect-confirm-stay" label="留下" onPress={onStay} />
      </View>
    </Dialog>
  );
}
