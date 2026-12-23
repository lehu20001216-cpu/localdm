import React, { useState } from 'react';
import { publicCoverRoute } from '../data/publicStoryCover';
import { playSfx } from '../utils/sfx';
import { type Ready, Wait } from '../v3/Lobby';
import { usePublicStoryCovers } from './usePublicStoryCovers';
import { useWaitingExtras } from './useWaitingExtras';
import { V2Screen } from './V2Screen';

export function WaitingScreen() {
  const { app, controls, bar, onGames, layers } = useWaitingExtras();
  const [tip, setTip] = useState('');
  const { storyTitle, storyState, generation, sessionId, roles, cards, publicCoverUrl } = app.catalog;
  const opened = app.online && (app.stage === 'opened' || (storyState === 'Ready' && !!storyTitle.trim() && roles.length > 0));
  // 服务器批量交付目录。未到的分类只能显示待准备，不能按秒表点亮或提前去选角。
  const ready: Ready = {
    role: app.online && roles.length > 0,
    cards: app.online && (cards?.length ?? 0) > 0,
    handbook: app.online && app.handbookPageCount > 0,
    truth: app.online && app.truthPageCount > 0,
  };

  // 直接使用当前公开开本投影，不用名称猜测同名包，不访问角色页。
  const route = opened ? publicCoverRoute(publicCoverUrl, generation) : null;
  const covers = usePublicStoryCovers(opened ? app.api : null, generation,
    'waiting:' + JSON.stringify([app.catalog.taskIdentity?.instanceId, sessionId, storyTitle]), [{route}]);

  const enter = () => {
    if (controls.settings.visible) return;
    if (!app.online) {
      setTip('和电脑断开了，连上再去选');
      return;
    }
    if (!opened || app.catalog.storyState !== 'Ready' ||
        generation !== app.catalog.generation || sessionId !== app.catalog.sessionId ||
        storyTitle !== app.catalog.storyTitle || !app.catalog.roles.length) {
      setTip('电脑上刚换了本，等一下');
      return;
    }
    setTip('');
    playSfx('tap');
    app.enterRolePick();
  };

  return (
    <V2Screen>
      <Wait bar={bar} state={!app.online ? 'reconnecting' : opened ? 'opened' : storyState === 'Preparing' ? 'preparing' : 'waiting'}
        title={storyTitle.trim()} cover={(route && covers.get(route)) || null} players={roles.length} ready={ready}
        failure={!app.online && app.linkFailure !== null ? app.linkFailureText : null}
        onPick={enter} onRetry={() => { void app.refreshNow(); }} onGames={onGames} tip={tip} onDismissTip={() => setTip('')} />
      {layers}
    </V2Screen>
  );
}
