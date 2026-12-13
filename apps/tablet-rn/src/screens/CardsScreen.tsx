import React from 'react';
import { CardStage, CardTiming } from './CardStage';
import { timing } from '../theme/designEasing';

export { RollingCount } from './CardStage';

// 保留线索页在原有动效规范中的归属。3D 专用动效另见 APP_MOTION。
const motion = {
  arrival: timing('common.actRise'),
  flip: timing('common.spring380'),
  reset: timing('common.settle320'),
};

export function CardsScreen() {
  return <CardTiming.Provider value={motion}><CardStage /></CardTiming.Provider>;
}
