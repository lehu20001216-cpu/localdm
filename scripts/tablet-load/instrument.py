"""临时打点：给 TabletSpikeState.TryGetCardImage 记录等锁/持锁/总耗时。只改 scratchpad 下的临时 worktree。"""
import sys, pathlib

root = pathlib.Path(sys.argv[1])
f = root / "src/LocalDm.Tablet/TabletSpikeState.cs"
s = f.read_text(encoding="utf-8").replace("\r\n", "\n")

sig_old = "    public bool TryGetCardImage(\n        string? sessionKey,"
assert s.count(sig_old) == 1, "signature"
wrapper = '''    [ThreadStatic] private static long __acq;
    [ThreadStatic] private static long __rel;
    private static readonly System.IO.StreamWriter __log = new(System.IO.File.Open(
        Environment.GetEnvironmentVariable("LOCKSTAT_FILE") ?? "lockstat.txt",
        System.IO.FileMode.Create, System.IO.FileAccess.Write, System.IO.FileShare.Read)) { AutoFlush = true };

    public bool TryGetCardImage(string? sessionKey, string cardId, TabletCardSide side,
        out byte[] bytes, out string contentType, out TabletQueryFailure failure)
    {
        var start = System.Diagnostics.Stopwatch.GetTimestamp();
        __acq = 0; __rel = 0;
        var ok = TryGetCardImageCore(sessionKey, cardId, side, out bytes, out contentType, out failure);
        var end = System.Diagnostics.Stopwatch.GetTimestamp();
        var rel = __rel == 0 ? end : __rel;
        double ms(long a, long b) => (b - a) * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
        lock (__log) __log.WriteLine($"{ms(start, __acq):F2} {ms(__acq, rel):F2} {ms(start, end):F2}");
        return ok;
    }

    private bool TryGetCardImageCore(
        string? sessionKey,'''
s = s.replace(sig_old, wrapper)

i = s.index("private bool TryGetCardImageCore(")
lock_old = "        lock (_claimGate)\n        {\n"
j = s.index(lock_old, i)
s = s[:j] + lock_old + "            __acq = System.Diagnostics.Stopwatch.GetTimestamp();\n" + s[j + len(lock_old):]

rel_old = "\n        if (activeContent is null)\n"
k = s.find(rel_old, j)
end_of_method = s.index("\n    }\n", j)
if k != -1 and k < end_of_method:  # 锁外读卡版本：出锁时刻
    s = s[:k] + "\n        __rel = System.Diagnostics.Stopwatch.GetTimestamp();" + s[k:]
    print("outside-lock shape")
else:
    print("inside-lock shape")
f.write_text(s, encoding="utf-8")
