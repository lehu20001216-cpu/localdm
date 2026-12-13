import type { TabletApi } from '../src/data/api';
import {
  parseStoredAvatarChoice,
  shouldHealMyAvatar,
  uploadAvatarChoice,
} from '../src/data/avatarSync';
import {
  buildPublicMessagePresentations,
  computeWhisperShowHeaders,
  isAvatarChoiceValid,
  listBuiltinAvatarOptions,
  normalizeAvatarChoice,
  resolveHostAvatar,
  resolveMyAvatar,
  resolvePeerAvatar,
  resolvePublicSpeaker,
  shouldUseSeatPhotos,
  toRemoteAvatarToken,
  type AvatarChoice,
} from '../src/data/chatAvatar';
import type { PrivateMessage, PublicMessage, Role } from '../src/data/models';

const rolesWithPhotos: Role[] = [
  { roleId: 'r1', displayName: '林风', seatImage: 'a'.repeat(64) },
  { roleId: 'r2', displayName: '苏晴', seatImage: 'b'.repeat(64) },
  { roleId: 'r3', displayName: '周宁', seatImage: 'c'.repeat(64) },
];

const rolesWithoutAllPhotos: Role[] = [
  { roleId: 'r1', displayName: '林风', seatImage: 'a'.repeat(64) },
  { roleId: 'r2', displayName: '苏晴', seatImage: null },
];

describe('chatAvatar pure logic', () => {
  it('resolves public speaker from unique displayName, ALL, duplicate names, and speakerRoleId without mutating input', () => {
    const rawMsg: PublicMessage = {
      sequence: 1,
      author: 'Player',
      kind: 'PlayerSpeech',
      text: '【苏晴】大家好',
      blocks: [
        { kind: 'text', text: '【苏晴】大家好' },
        { kind: 'text', text: '第二段【苏晴】不动' },
      ],
      createdAt: new Date(0),
    };

    const peerRes = resolvePublicSpeaker(rawMsg, { roles: rolesWithPhotos, mine: 'r1', online: true });
    expect(peerRes.side).toBe('peer');
    expect(peerRes.roleId).toBe('r2');
    expect(peerRes.speakerName).toBe('苏晴');
    expect(peerRes.displayText).toBe('大家好');
    expect(peerRes.displayBlocks?.[0]).toEqual({ kind: 'text', text: '大家好' });
    expect(peerRes.displayBlocks?.[1]).toEqual({ kind: 'text', text: '第二段【苏晴】不动' });
    // 不改原始消息
    expect(rawMsg.text).toBe('【苏晴】大家好');
    expect((rawMsg.blocks?.[0] as { text: string }).text).toBe('【苏晴】大家好');

    // 我的角色放右边
    const mineRes = resolvePublicSpeaker(rawMsg, { roles: rolesWithPhotos, mine: 'r2', online: true });
    expect(mineRes.side).toBe('me');
    expect(mineRes.roleId).toBe('r2');

    // 「全体」放左边并去前缀
    const allRes = resolvePublicSpeaker(
      { sequence: 2, author: 'Player', kind: 'PlayerSpeech', text: '【全体】收到', createdAt: new Date(0) },
      { roles: rolesWithPhotos, mine: 'r1', online: true },
    );
    expect(allRes.side).toBe('peer');
    expect(allRes.isAll).toBe(true);
    expect(allRes.speakerName).toBe('全体');
    expect(allRes.displayText).toBe('收到');

    // 重名不猜
    const dupRoles: Role[] = [
      { roleId: 'x1', displayName: '重名', seatImage: null },
      { roleId: 'x2', displayName: '重名', seatImage: null },
    ];
    const dupRes = resolvePublicSpeaker(
      { sequence: 3, author: 'Player', kind: 'PlayerSpeech', text: '【重名】你好', createdAt: new Date(0) },
      { roles: dupRoles, mine: 'x1', online: true },
    );
    expect(dupRes.side).toBe('peer-anonymous');
    expect(dupRes.speakerName).toBeNull();
    expect(dupRes.displayText).toBe('【重名】你好');

    // 无前缀：连线时在左无名无头像，离线演示或 pending 在右
    const noPrefixOnline = resolvePublicSpeaker(
      { sequence: 4, author: 'Player', kind: 'PlayerSpeech', text: '大家好', createdAt: new Date(0) },
      { roles: rolesWithPhotos, mine: 'r1', online: true },
    );
    expect(noPrefixOnline.side).toBe('peer-anonymous');

    const noPrefixOffline = resolvePublicSpeaker(
      { sequence: 5, author: 'Player', kind: 'PlayerSpeech', text: '大家好', createdAt: new Date(0) },
      { roles: rolesWithPhotos, mine: 'r1', online: false },
    );
    expect(noPrefixOffline.side).toBe('me');

    const pendingMsg = resolvePublicSpeaker(
      { sequence: 6, author: 'Player', kind: 'PlayerSpeech', text: '待发消息', pending: true, createdAt: new Date(0) },
      { roles: rolesWithPhotos, mine: 'r1', online: true },
    );
    expect(pendingMsg.side).toBe('me');

    // 已带 speakerRoleId 以它为准
    const explicitRole = resolvePublicSpeaker(
      { sequence: 7, author: 'Player', kind: 'PlayerSpeech', text: '【苏晴】其实是我', speakerRoleId: 'r1', createdAt: new Date(0) },
      { roles: rolesWithPhotos, mine: 'r1', online: true },
    );
    expect(explicitRole.side).toBe('me');
    expect(explicitRole.roleId).toBe('r1');
  });

  it('groups consecutive messages and breaks grouping on FlowEvent', () => {
    const msgs: PublicMessage[] = [
      { sequence: 1, author: 'Host', kind: 'HostReply', text: '第一句', createdAt: new Date(0) },
      { sequence: 2, author: 'Host', kind: 'HostReply', text: '第二句', createdAt: new Date(0) },
      { sequence: 3, author: 'System', kind: 'FlowEvent', text: '下一幕', createdAt: new Date(0) },
      { sequence: 4, author: 'Host', kind: 'HostReply', text: '幕后第一句', createdAt: new Date(0) },
      { sequence: 5, author: 'Player', kind: 'PlayerSpeech', text: '【苏晴】你好', createdAt: new Date(0) },
      { sequence: 6, author: 'Player', kind: 'PlayerSpeech', text: '【苏晴】收到', createdAt: new Date(0) },
      { sequence: 7, author: 'Player', kind: 'PlayerSpeech', text: '【林风】好的', createdAt: new Date(0) },
    ];
    const presented = buildPublicMessagePresentations(msgs, {
      roles: rolesWithPhotos,
      mine: 'r1',
      online: true,
    });
    expect(presented.map((p) => p.showHeader)).toEqual([true, false, true, true, true, false, true]);

    const whisperMsgs: PrivateMessage[] = [
      { sequence: 1, role: 'user', text: 'a', createdAt: new Date(0) },
      { sequence: 2, role: 'user', text: 'b', createdAt: new Date(0) },
      { sequence: 3, role: 'assistant', text: 'c', createdAt: new Date(0) },
      { sequence: 4, role: 'assistant', text: 'd', createdAt: new Date(0) },
    ];
    expect(computeWhisperShowHeaders(whisperMsgs)).toEqual([true, false, true, false]);
  });

  it('enforces avatar choice validity across sessions, roles, and photo availability', () => {
    const roleChoice: AvatarChoice = {
      kind: 'role',
      roleId: 'r2',
      sessionId: 's1',
      generation: 1,
      ownerRoleId: 'r1',
    };
    expect(
      isAvatarChoiceValid(roleChoice, {
        target: 'me',
        sessionId: 's1',
        generation: 1,
        myRoleId: 'r1',
        roles: rolesWithPhotos,
        useSeatPhotos: true,
      }),
    ).toBe(true);

    // 换角色失效
    expect(
      normalizeAvatarChoice(roleChoice, {
        target: 'me',
        sessionId: 's1',
        generation: 1,
        myRoleId: 'r3',
        roles: rolesWithPhotos,
        useSeatPhotos: true,
      }),
    ).toEqual({ kind: 'default' });

    // 换局失效
    expect(
      normalizeAvatarChoice(roleChoice, {
        target: 'me',
        sessionId: 's2',
        generation: 1,
        myRoleId: 'r1',
        roles: rolesWithPhotos,
        useSeatPhotos: true,
      }),
    ).toEqual({ kind: 'default' });

    // codex 和 photo 跨局有效
    const photoChoice: AvatarChoice = { kind: 'photo', localUri: 'file:///a.jpg', sha256: 'f'.repeat(64) };
    expect(
      isAvatarChoiceValid(photoChoice, {
        target: 'me',
        sessionId: 's2',
        generation: 9,
        myRoleId: 'r3',
        roles: rolesWithoutAllPhotos,
        useSeatPhotos: false,
      }),
    ).toBe(true);
    expect(
      isAvatarChoiceValid({ kind: 'codex' }, {
        target: 'host',
        sessionId: 's2',
        generation: 9,
        myRoleId: null,
        roles: rolesWithoutAllPhotos,
        useSeatPhotos: false,
      }),
    ).toBe(true);
  });

  it('resolves host, mine, peer, ALL, and nameplate avatars according to seatImage completeness', () => {
    expect(shouldUseSeatPhotos(rolesWithPhotos)).toBe(true);
    expect(shouldUseSeatPhotos(rolesWithoutAllPhotos)).toBe(false);

    expect(resolveHostAvatar({ kind: 'default' }, rolesWithPhotos, true)).toEqual({ kind: 'codex' });
    expect(resolveMyAvatar({ kind: 'default' }, rolesWithPhotos[0], rolesWithPhotos, true)).toEqual({
      kind: 'seatImage',
      key: 'a'.repeat(64),
      fallbackLabel: '林风',
    });
    expect(resolveMyAvatar({ kind: 'default' }, rolesWithoutAllPhotos[0], rolesWithoutAllPhotos, false)).toEqual({
      kind: 'nameplate',
      label: '林风',
    });

    expect(
      resolvePeerAvatar({
        isAll: true,
        roles: rolesWithPhotos,
        useSeatPhotos: true,
      }),
    ).toEqual({ kind: 'nameplate', label: '全体' });

    const sha = 'd'.repeat(64);
    expect(
      resolvePeerAvatar({
        roleId: 'r2',
        roles: rolesWithPhotos,
        catalogAvatars: { r2: sha },
        useSeatPhotos: true,
      }),
    ).toEqual({ kind: 'remotePhoto', sha256: sha, fallbackLabel: '苏晴' });

    const builtins = listBuiltinAvatarOptions({
      target: 'me',
      sessionId: 's1',
      generation: 1,
      myRoleId: 'r1',
      roles: rolesWithoutAllPhotos,
    });
    expect(builtins.map((b) => b.id)).toEqual(['codex', 'role:r1']);
  });

  it('handles upload failure without overwriting, 404 legacy fallback, and self-healing check', async () => {
    const fakeFailApi = {
      setAvatarBuiltin: jest.fn().mockResolvedValue({ status: 500, text: async () => '' }),
      uploadAvatarPhoto: jest.fn().mockResolvedValue({ status: 413, text: async () => '' }),
    } as unknown as TabletApi;

    const failBuiltin = await uploadAvatarChoice(fakeFailApi, { kind: 'codex' });
    expect(failBuiltin.ok).toBe(false);

    const fake404Api = {
      setAvatarBuiltin: jest.fn().mockResolvedValue({ status: 404, text: async () => '' }),
      uploadAvatarPhoto: jest.fn().mockResolvedValue({ status: 404, text: async () => '' }),
    } as unknown as TabletApi;
    const legacyOk = await uploadAvatarChoice(fake404Api, { kind: 'codex' });
    expect(legacyOk).toEqual({ ok: true, legacyUnsupported: true });

    expect(parseStoredAvatarChoice(JSON.stringify({ kind: 'codex' }))).toEqual({ kind: 'codex' });
    expect(parseStoredAvatarChoice('not-json')).toEqual({ kind: 'default' });

    const ctx = {
      target: 'me' as const,
      sessionId: 's1',
      generation: 1,
      myRoleId: 'r1',
      roles: rolesWithPhotos,
      useSeatPhotos: true,
    };
    expect(
      shouldHealMyAvatar({
        online: true,
        myRoleId: 'r1',
        meChoice: { kind: 'codex' },
        catalogAvatars: {},
        ctx,
      }),
    ).toBe(true);
    expect(
      shouldHealMyAvatar({
        online: true,
        myRoleId: 'r1',
        meChoice: { kind: 'codex' },
        catalogAvatars: { r1: 'codex' },
        ctx,
      }),
    ).toBe(false);
  });

  test('MBTI 头像：校验、token、跨局保留、同桌解析与未知 id 回落默认', () => {
    const testRoles = [
      { roleId: 'r1', displayName: '林晚', seatImage: 'seat1' },
      { roleId: 'r2', displayName: '沈秋', seatImage: 'seat2' },
    ];
    const mbtiChoice = { kind: 'mbti' as const, id: 'INFJ-m' };
    const otherSessionCtx = {
      target: 'me' as const,
      sessionId: 's-other',
      generation: 99,
      myRoleId: 'r2',
      roles: testRoles,
      useSeatPhotos: true,
    };
    expect(isAvatarChoiceValid(mbtiChoice, otherSessionCtx)).toBe(true);
    expect(isAvatarChoiceValid({ kind: 'mbti', id: 'XXXX-m' }, otherSessionCtx)).toBe(false);
    expect(toRemoteAvatarToken(mbtiChoice)).toBe('mbti:INFJ-m');
    expect(resolveHostAvatar(mbtiChoice, testRoles, true)).toEqual({ kind: 'mbti', id: 'INFJ-m' });
    expect(resolveMyAvatar(mbtiChoice, testRoles[0], testRoles, true)).toEqual({ kind: 'mbti', id: 'INFJ-m' });
    expect(
      resolvePeerAvatar({
        roleId: 'r2',
        roles: testRoles,
        catalogAvatars: { r2: 'mbti:ENTP-f' },
        useSeatPhotos: true,
      }),
    ).toEqual({ kind: 'mbti', id: 'ENTP-f' });
    expect(
      resolvePeerAvatar({
        roleId: 'r2',
        roles: testRoles,
        catalogAvatars: { r2: 'mbti:UNKNOWN-m' },
        useSeatPhotos: true,
      }),
    ).toEqual({ kind: 'seatImage', key: 'seat2', fallbackLabel: '沈秋' });
  });
});
