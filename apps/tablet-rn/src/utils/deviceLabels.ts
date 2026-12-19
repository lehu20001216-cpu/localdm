import { Platform } from 'react-native';

export function selfDeviceLabel(platformOS: string = Platform.OS): string {
  return platformOS === 'ios' ? '我的 iPad' : '我的平板';
}

export function formatDevicePeers<T extends { id: string; isSelf?: boolean; online?: boolean }>(
  devices: readonly T[],
  platformOS: string = Platform.OS,
): Array<{ id: string; isSelf: boolean; label: string }> {
  let otherIndex = 1;
  return devices.map(d => {
    const isOnline = d.online !== false;
    if (d.isSelf) {
      return {
        id: d.id,
        isSelf: true,
        label: selfDeviceLabel(platformOS) + (isOnline ? '' : ' · 离线'),
      };
    }
    otherIndex += 1;
    return {
      id: d.id,
      isSelf: false,
      label: `平板 ${otherIndex}` + (isOnline ? '' : ' · 离线'),
    };
  });
}
