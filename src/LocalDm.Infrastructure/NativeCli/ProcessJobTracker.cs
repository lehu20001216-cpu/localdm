using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using LocalDm.Core.Diagnostics;

namespace LocalDm.Infrastructure.NativeCli;

/// <summary>将托管外部子进程绑定到生命周期追踪器（防止宿主异常崩溃时留下孤儿进程）。</summary>
public interface IProcessJobTracker : IDisposable
{
    bool Attach(Process process);
}

/// <summary>
/// Windows Job Object 追踪器（设置 JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE）：
/// 只要当前宿主进程退出或崩溃，系统内核自动关闭 Job 句柄并终止其下全部子进程。
/// </summary>
public sealed class WindowsProcessJobTracker : IProcessJobTracker
{
    private const int JobObjectExtendedLimitInformation = 9;
    private const uint JobObjectLimitKillOnJobClose = 0x00002000;

    private readonly object _gate = new();
    private IntPtr _jobHandle;
    private bool _disposed;

    public bool Attach(Process process)
    {
        ArgumentNullException.ThrowIfNull(process);
        if (!OperatingSystem.IsWindows())
        {
            return false;
        }

        lock (_gate)
        {
            if (_disposed || process.HasExited)
            {
                return false;
            }

            if (_jobHandle == IntPtr.Zero && !TryCreateJobLocked())
            {
                return false;
            }

            try
            {
                if (!AssignProcessToJobObject(_jobHandle, process.Handle))
                {
                    var err = Marshal.GetLastWin32Error();
                    RunLog.Write("ProcessJob", $"AssignProcessToJobObject 失败：Win32Error={err}");
                    return false;
                }

                return true;
            }
            catch (Exception ex) when (ex is InvalidOperationException or Win32Exception)
            {
                return false;
            }
        }
    }

    private bool TryCreateJobLocked()
    {
        var handle = CreateJobObjectW(IntPtr.Zero, null);
        if (handle == IntPtr.Zero)
        {
            RunLog.Write("ProcessJob", $"CreateJobObjectW 失败：Win32Error={Marshal.GetLastWin32Error()}");
            return false;
        }

        var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            BasicLimitInformation = new JOBOBJECT_BASIC_LIMIT_INFORMATION
            {
                LimitFlags = JobObjectLimitKillOnJobClose,
            },
        };

        var size = (uint)Marshal.SizeOf<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>();
        if (!SetInformationJobObject(handle, JobObjectExtendedLimitInformation, ref info, size))
        {
            var err = Marshal.GetLastWin32Error();
            CloseHandle(handle);
            RunLog.Write("ProcessJob", $"SetInformationJobObject 失败：Win32Error={err}");
            return false;
        }

        _jobHandle = handle;
        return true;
    }

    public void Dispose()
    {
        lock (_gate)
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            if (_jobHandle != IntPtr.Zero)
            {
                CloseHandle(_jobHandle);
                _jobHandle = IntPtr.Zero;
            }
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObjectW(IntPtr lpJobAttributes, string? lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetInformationJobObject(
        IntPtr hJob,
        int jobObjectInfoClass,
        ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION lpJobObjectInfo,
        uint cbJobObjectInfoLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CloseHandle(IntPtr hObject);
}
