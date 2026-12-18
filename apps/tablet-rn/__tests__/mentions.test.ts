import {
  HOST_MENTION,
  appendMentionAt,
  deleteMentionWhole,
  findMentionQuery,
  insertMention,
  mentionsHost,
  splitMentions,
} from '../src/data/mentions';

describe('mentions pure functions', () => {
  test('HOST_MENTION 与 mentionsHost 匹配半角与全角', () => {
    expect(HOST_MENTION).toBe('主持人');
    expect(mentionsHost('@主持人 你好')).toBe(true);
    expect(mentionsHost('你好＠主持人啊')).toBe(true);
    expect(mentionsHost('大家好')).toBe(false);
  });

  test('findMentionQuery 识别光标准备查询、拒绝邮箱与超长/空白', () => {
    expect(findMentionQuery('@', 1)).toEqual({ start: 0, query: '' });
    expect(findMentionQuery('＠主', 2)).toEqual({ start: 0, query: '主' });
    expect(findMentionQuery('你好 @林', 5)).toEqual({ start: 3, query: '林' });
    expect(findMentionQuery('a@b', 3)).toBeNull();
    expect(findMentionQuery('test9@host', 10)).toBeNull();
    expect(findMentionQuery('@林 晚', 4)).toBeNull();
    expect(findMentionQuery('@123456789012', 13)).toEqual({ start: 0, query: '123456789012' });
    expect(findMentionQuery('@1234567890123', 14)).toBeNull();
    expect(findMentionQuery('没有艾特', 4)).toBeNull();
  });

  test('insertMention 替换成 @名字 带空格并校验 300 字上限', () => {
    const q = findMentionQuery('你好 @主', 5)!;
    expect(insertMention('你好 @主', q, '主持人')).toEqual({
      text: '你好 @主持人 ',
      cursor: 8,
    });
    expect(insertMention('@林 后面', { start: 0, query: '林' }, '林晚')).toEqual({
      text: '@林晚  后面',
      cursor: 4,
    });
    const longText = '字'.repeat(298) + '@';
    expect(insertMention(longText, { start: 298, query: '' }, '主持人')).toBeNull();
  });

  test('appendMentionAt 补空格且不重复追加同一个 @', () => {
    expect(appendMentionAt('', 0, '林晚')).toEqual({ text: '@林晚 ', cursor: 4 });
    expect(appendMentionAt('你好', 2, '林晚')).toEqual({ text: '你好 @林晚 ', cursor: 7 });
    expect(appendMentionAt('你好 ', 3, '林晚')).toEqual({ text: '你好 @林晚 ', cursor: 7 });
    expect(appendMentionAt('你好 @林晚 ', 7, '林晚')).toEqual({ text: '你好 @林晚 ', cursor: 7 });
    expect(appendMentionAt('你好 @林晚', 6, '林晚')).toEqual({ text: '你好 @林晚', cursor: 6 });
    expect(appendMentionAt('字'.repeat(298), 298, '林晚')).toBeNull();
  });

  test('deleteMentionWhole 退格删到 @名字 或其后空格时整段删除，长名字优先', () => {
    const names = ['主持人', '小陈', '小陈陈'];
    expect(deleteMentionWhole('你好 @主持人 看看', '你好 @主持人看看', names)).toEqual({
      text: '你好 看看',
      cursor: 3,
    });
    expect(deleteMentionWhole('你好 @主持人', '你好 @主持', names)).toEqual({
      text: '你好 ',
      cursor: 3,
    });
    expect(deleteMentionWhole('@小陈陈 ', '@小陈陈', names)).toEqual({
      text: '',
      cursor: 0,
    });
    expect(deleteMentionWhole('@小陈陈', '@小陈', names)).toEqual({
      text: '',
      cursor: 0,
    });
    expect(deleteMentionWhole('你好', '你', names)).toBeNull();
  });

  test('splitMentions 切分普通段与提及段，长名字优先匹配', () => {
    expect(splitMentions('你好 @小陈陈 和 ＠主持人！', ['主持人', '小陈', '小陈陈'])).toEqual([
      { text: '你好 ', isMention: false },
      { text: '@小陈陈', isMention: true, name: '小陈陈' },
      { text: ' 和 ', isMention: false },
      { text: '＠主持人', isMention: true, name: '主持人' },
      { text: '！', isMention: false },
    ]);
    expect(splitMentions('纯文本', ['主持人'])).toEqual([{ text: '纯文本', isMention: false }]);
  });

  test('splitMentions 缓存命中时每次重置 lastIndex 且兼容临时单名数组与无 @ 快速路径', () => {
    const sharedNames = ['主持人', '林晚', '林晚秋'];
    const a = splitMentions('@林晚秋 问 ＠林晚 和 @主持人', sharedNames);
    const b = splitMentions('@林晚秋 问 ＠林晚 和 @主持人', sharedNames);
    expect(b).toEqual(a);
    expect(a.filter((s) => s.isMention).map((s) => s.name)).toEqual(['林晚秋', '林晚', '主持人']);

    // 临时新建的单名数组走 fallback 缓存同样不串状态
    expect(splitMentions('请 @林晚 回答', ['林晚']).filter((s) => s.isMention)).toEqual([
      { text: '@林晚', isMention: true, name: '林晚' },
    ]);
    expect(splitMentions('请 ＠林晚 回答', ['林晚']).filter((s) => s.isMention)).toEqual([
      { text: '＠林晚', isMention: true, name: '林晚' },
    ]);

    // 无 @ / ＠ 走快速路径
    expect(splitMentions('普通句子没有任何提及', sharedNames)).toEqual([
      { text: '普通句子没有任何提及', isMention: false },
    ]);
  });
});
