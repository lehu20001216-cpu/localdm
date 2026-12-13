import type { ModalProps } from 'react-native';

// Keep native presentations aligned with Expo's unrestricted orientation mask.
export const MODAL_ORIENTATIONS: NonNullable<ModalProps['supportedOrientations']> = [
  'portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right',
];
