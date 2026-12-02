namespace LocalDm.Core.Ports;

public sealed record SentencePlaybackProgress(int Index, string Text, int StartOffset);
