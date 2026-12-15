import React from 'react';
import { ChatCore, type ChatCoreProps, type TalkRoleOption } from './ChatCore';

const EMPTY_ROLES: readonly TalkRoleOption[] = [];

export interface WhisperViewProps
  extends Omit<
    ChatCoreProps,
    | 'section'
    | 'allowHints'
    | 'onOpenHints'
    | 'roles'
    | 'hostMentionOnly'
    | 'advanceProposal'
    | 'topOverlay'
    | 'extraOverlay'
    | 'placeholderOverride'
  > {
  /** 正在等待主持私聊回复时可先起草，禁止并发重复发送 */
  pendingReply?: boolean;
  /** 默认「仅你可见」 */
  privateSubtitle?: string;
}

/** 第 2 页「私聊」界面（纯展示+回调组件，不含网络/存储/真实状态）。 */
export function WhisperView({ pendingReply, privateSubtitle, onSend, ...rest }: WhisperViewProps) {
  const placeholderOverride =
    pendingReply && rest.online && rest.voiceState === 'idle' ? '正在等待私聊回复，可先起草' : undefined;

  return (
    <ChatCore
      {...rest}
      section="whisper"
      sendLocked={pendingReply}
      roles={EMPTY_ROLES}
      allowHints={false}
      advanceProposal={null}
      privateSubtitle={privateSubtitle ?? '仅你可见'}
      placeholderOverride={placeholderOverride}
      onSend={() => {
        if (!pendingReply) onSend();
      }}
    />
  );
}
