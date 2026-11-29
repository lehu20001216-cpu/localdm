/**
 * 停录音与临时文件清理始终执行；其后的上传、识别、动画及落稿只允许原任务身份。
 * 调用方在开始录音时捕获身份，所有等待均通过注入操作完成，便于确定性测试。
 */
export async function finishVoiceInputTask<TRecording, TInsertion>(steps: {
  isCurrent: () => boolean;
  stopAndRead: () => Promise<TRecording | null>;
  transcribe: (recording: TRecording) => Promise<TInsertion | null>;
  reveal: (insertion: TInsertion) => Promise<void>;
  commit: (insertion: TInsertion) => void;
}): Promise<void> {
  const recording = await steps.stopAndRead();
  if (recording === null || !steps.isCurrent()) return;
  const insertion = await steps.transcribe(recording);
  if (insertion === null || !steps.isCurrent()) return;
  await steps.reveal(insertion);
  if (steps.isCurrent()) steps.commit(insertion);
}
