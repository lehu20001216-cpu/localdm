export interface MbtiAvatarEntry {
  readonly id: string;
  readonly label: string;
  readonly source: number;
}

/* eslint-disable @typescript-eslint/no-require-imports */
export const MBTI_AVATARS: readonly MbtiAvatarEntry[] = [
  // NT
  { id: 'INTJ-m', label: 'INTJ', source: require('../../assets/avatars/mbti/INTJ-m.jpg') },
  { id: 'INTJ-f', label: 'INTJ', source: require('../../assets/avatars/mbti/INTJ-f.jpg') },
  { id: 'INTP-m', label: 'INTP', source: require('../../assets/avatars/mbti/INTP-m.jpg') },
  { id: 'INTP-f', label: 'INTP', source: require('../../assets/avatars/mbti/INTP-f.jpg') },
  { id: 'ENTJ-m', label: 'ENTJ', source: require('../../assets/avatars/mbti/ENTJ-m.jpg') },
  { id: 'ENTJ-f', label: 'ENTJ', source: require('../../assets/avatars/mbti/ENTJ-f.jpg') },
  { id: 'ENTP-m', label: 'ENTP', source: require('../../assets/avatars/mbti/ENTP-m.jpg') },
  { id: 'ENTP-f', label: 'ENTP', source: require('../../assets/avatars/mbti/ENTP-f.jpg') },
  // NF
  { id: 'INFJ-m', label: 'INFJ', source: require('../../assets/avatars/mbti/INFJ-m.jpg') },
  { id: 'INFJ-f', label: 'INFJ', source: require('../../assets/avatars/mbti/INFJ-f.jpg') },
  { id: 'INFP-m', label: 'INFP', source: require('../../assets/avatars/mbti/INFP-m.jpg') },
  { id: 'INFP-f', label: 'INFP', source: require('../../assets/avatars/mbti/INFP-f.jpg') },
  { id: 'ENFJ-m', label: 'ENFJ', source: require('../../assets/avatars/mbti/ENFJ-m.jpg') },
  { id: 'ENFJ-f', label: 'ENFJ', source: require('../../assets/avatars/mbti/ENFJ-f.jpg') },
  { id: 'ENFP-m', label: 'ENFP', source: require('../../assets/avatars/mbti/ENFP-m.jpg') },
  { id: 'ENFP-f', label: 'ENFP', source: require('../../assets/avatars/mbti/ENFP-f.jpg') },
  // SJ
  { id: 'ISTJ-m', label: 'ISTJ', source: require('../../assets/avatars/mbti/ISTJ-m.jpg') },
  { id: 'ISTJ-f', label: 'ISTJ', source: require('../../assets/avatars/mbti/ISTJ-f.jpg') },
  { id: 'ISFJ-m', label: 'ISFJ', source: require('../../assets/avatars/mbti/ISFJ-m.jpg') },
  { id: 'ISFJ-f', label: 'ISFJ', source: require('../../assets/avatars/mbti/ISFJ-f.jpg') },
  { id: 'ESTJ-m', label: 'ESTJ', source: require('../../assets/avatars/mbti/ESTJ-m.jpg') },
  { id: 'ESTJ-f', label: 'ESTJ', source: require('../../assets/avatars/mbti/ESTJ-f.jpg') },
  { id: 'ESFJ-m', label: 'ESFJ', source: require('../../assets/avatars/mbti/ESFJ-m.jpg') },
  { id: 'ESFJ-f', label: 'ESFJ', source: require('../../assets/avatars/mbti/ESFJ-f.jpg') },
  // SP
  { id: 'ISTP-m', label: 'ISTP', source: require('../../assets/avatars/mbti/ISTP-m.jpg') },
  { id: 'ISTP-f', label: 'ISTP', source: require('../../assets/avatars/mbti/ISTP-f.jpg') },
  { id: 'ISFP-m', label: 'ISFP', source: require('../../assets/avatars/mbti/ISFP-m.jpg') },
  { id: 'ISFP-f', label: 'ISFP', source: require('../../assets/avatars/mbti/ISFP-f.jpg') },
  { id: 'ESTP-m', label: 'ESTP', source: require('../../assets/avatars/mbti/ESTP-m.jpg') },
  { id: 'ESTP-f', label: 'ESTP', source: require('../../assets/avatars/mbti/ESTP-f.jpg') },
  { id: 'ESFP-m', label: 'ESFP', source: require('../../assets/avatars/mbti/ESFP-m.jpg') },
  { id: 'ESFP-f', label: 'ESFP', source: require('../../assets/avatars/mbti/ESFP-f.jpg') },
] as const;
/* eslint-enable @typescript-eslint/no-require-imports */

const MBTI_BY_ID = new Map<string, MbtiAvatarEntry>(MBTI_AVATARS.map((item) => [item.id, item]));

export function findMbtiAvatar(id: string | null | undefined): MbtiAvatarEntry | undefined {
  if (!id) return undefined;
  return MBTI_BY_ID.get(id);
}

export function isKnownMbtiAvatarId(id: string | null | undefined): id is string {
  return Boolean(id && MBTI_BY_ID.has(id));
}
