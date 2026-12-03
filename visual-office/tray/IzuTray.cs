using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Management;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class Program
{
    internal const string LauncherPath = @"visual-office\Start-VisualOffice.ps1";

    [STAThread]
    private static int Main(string[] args)
    {
        if (Array.IndexOf(args, "--self-test") >= 0) return SelfTest.Run();

        try
        {
            string repo;
            if (!TryGetRepo(args, out repo))
            {
                const string error = "--repo phải trỏ đến một thư mục chứa visual-office\\Start-VisualOffice.ps1.";
                if (Console.OpenStandardError() != Stream.Null || Native.AttachConsole(uint.MaxValue)) Console.Error.WriteLine(error);
                else MessageBox.Show(error, "Izu Office", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
            bool show = Array.IndexOf(args, "--show") >= 0;

            // Create the signal first so a second launch can signal during primary startup.
            using (var showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\IzuOffice.TrayApp.Show"))
            using (var mutex = new Mutex(false, @"Local\IzuOffice.TrayApp"))
            {
                bool ownsMutex;
                try { ownsMutex = mutex.WaitOne(0); }
                catch (AbandonedMutexException) { ownsMutex = true; }
                if (!ownsMutex)
                {
                    if (show) showSignal.Set();
                    return 0;
                }

                try
                {
                    Native.SetProcessDPIAware();
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    using (var app = new TrayApp(repo, showSignal))
                    {
                        if (show) app.ShowPopup();
                        Application.Run(app);
                    }
                }
                finally { mutex.ReleaseMutex(); }
            }
            return 0;
        }
        catch (Exception)
        {
            MessageBox.Show("Không thể khởi động IzuTray.exe.", "Izu Office", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    internal static bool TryGetRepo(string[] args, out string repo)
    {
        repo = null;
        int index = Array.IndexOf(args, "--repo");
        if (index >= 0 && (index + 1 == args.Length || string.IsNullOrWhiteSpace(args[index + 1]) ||
            args[index + 1].StartsWith("-", StringComparison.Ordinal) ||
            Array.IndexOf(args, "--repo", index + 1) >= 0)) return false;
        try
        {
            string path = Path.GetFullPath(index < 0
                ? Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "..")
                : args[index + 1]);
            if (!Directory.Exists(path) || !File.Exists(Path.Combine(path, LauncherPath))) return false;
            repo = path;
            return true;
        }
        catch (ArgumentException) { return false; }
        catch (NotSupportedException) { return false; }
        catch (IOException) { return false; }
    }
}

internal static class Json
{
    internal const int Limit = 1024 * 1024;
    internal static JavaScriptSerializer Serializer()
    {
        return new JavaScriptSerializer { MaxJsonLength = Limit, RecursionLimit = 32 };
    }

    internal static Dictionary<string, object> Map(object value)
    {
        return value as Dictionary<string, object>;
    }

    internal static object Get(Dictionary<string, object> map, string key)
    {
        object value;
        return map != null && map.TryGetValue(key, out value) ? value : null;
    }

    internal static string Text(Dictionary<string, object> map, string key)
    {
        return Get(map, key) as string ?? "";
    }

    internal static object[] ArrayOf(Dictionary<string, object> map, string key)
    {
        return Get(map, key) as object[] ?? new object[0];
    }

    internal static DateTimeOffset? Date(Dictionary<string, object> map, string key)
    {
        DateTimeOffset date;
        return DateTimeOffset.TryParse(Text(map, key), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out date)
            ? date.ToUniversalTime() : (DateTimeOffset?)null;
    }
}

internal sealed class AgentRow
{
    internal readonly string Key, Project, Label, Focus, Role;
    internal readonly DateTimeOffset? Started;

    internal AgentRow(string key, string project, string label, string focus, string role, DateTimeOffset? started)
    {
        Key = key;
        Project = project;
        Label = label;
        Focus = focus;
        Role = role;
        Started = started;
    }

    internal long Elapsed(DateTimeOffset now)
    {
        return Started.HasValue ? Math.Max(0, (long)(now - Started.Value).TotalSeconds) : -1;
    }

    public override string ToString()
    {
        return Project + " · " + Label + " · " + Focus;
    }
}

internal sealed class Snapshot
{
    private static readonly Dictionary<string, string> ProjectNames = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        { "izu", "Izu Office" }, { "cotk", "COTK" }, { "auto", "COTK Auto Bot" },
        { "hoc", "Hốc List" }, { "davinci", "Davinci-edit" }, { "ocr", "OCR" }
    };

    private static readonly HashSet<string> FocusLabels = new HashSet<string>(StringComparer.Ordinal)
    {
        "Đang điều phối", "Đang kiểm chứng", "Đang khảo sát", "Đang soạn thảo", "Đang xử lý",
        "Đang đọc mã", "Đang sửa mã", "Đang chạy lệnh", "Đang gọi tác nhân", "Đang audit"
    };

    // Catalog and registered agent names are display metadata. Reject path, URL, shell and token-shaped values.
    private static readonly Regex DisplayName = new Regex(@"^[\p{L}\p{M}\p{Nd}][\p{L}\p{M}\p{Nd} ._+·()\-]{0,47}$");
    private static readonly Regex SecretShape = new Regex(
        @"(?:\b(?:sk|ghp|gho|github_pat|xox[baprs])[ _-]|\b(?:AKIA|ASIA)[A-Z\d]{16}\b|[A-Za-z0-9_-]{24,}|\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b)",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    internal readonly List<AgentRow> Agents = new List<AgentRow>();
    internal readonly int Projects;
    internal int Gates { get; private set; }

    private Snapshot(int projects) { Projects = projects; }

    private static string SafeName(string name, string fallback)
    {
        return DisplayName.IsMatch(name) && !SecretShape.IsMatch(name) ? name : fallback;
    }

    internal static Snapshot Parse(string json, JavaScriptSerializer serializer)
    {
        var root = Json.Map(serializer.DeserializeObject(json));
        var projects = Json.Map(Json.Get(root, "projects"));
        if (projects == null) throw new FormatException("Missing projects.");

        var names = new Dictionary<string, string>(ProjectNames, StringComparer.Ordinal);
        foreach (object item in Json.ArrayOf(root, "catalog"))
        {
            var project = Json.Map(item);
            string id = Json.Text(project, "id");
            if (id.Length > 0 && !names.ContainsKey(id))
                names[id] = SafeName(Json.Text(project, "name"), "Dự án");
        }

        var snapshot = new Snapshot(projects.Count);
        foreach (var pair in projects.OrderBy(item => item.Key, StringComparer.Ordinal))
        {
            var project = Json.Map(pair.Value);
            var roles = Json.Map(Json.Get(project, "roles"));
            var brain = Json.Map(Json.Get(project, "sharedBrain"));
            snapshot.Gates += Json.ArrayOf(brain, "gates").Length;

            string name;
            if (!names.TryGetValue(pair.Key, out name)) name = SafeName(pair.Key, "Dự án");
            string prefix = pair.Key + "\0";
            var lanes = new Dictionary<string, AgentRow>(StringComparer.Ordinal);
            var extraNames = new Dictionary<string, string>(StringComparer.Ordinal);
            snapshot.AddLane(lanes, prefix, name, "neon", "Antigravity · Neon", Json.Map(Json.Get(roles, "neon")));
            var claude = Json.Map(Json.Get(roles, "claude"));
            string claudeLabel = Json.Text(claude, "model").IndexOf("opus", StringComparison.OrdinalIgnoreCase) >= 0
                ? "Claude · Opus" : "Claude · Sonnet";
            snapshot.AddLane(lanes, prefix, name, "claude", claudeLabel, claude);
            snapshot.AddLane(lanes, prefix, name, "codex", "Codex · Sol", Json.Map(Json.Get(roles, "codex")));
            foreach (object item in Json.ArrayOf(roles, "extras"))
            {
                var extra = Json.Map(item);
                string id = Json.Text(extra, "id");
                if (id.Length == 0 || id == "neon" || id == "claude" || id == "codex" || extraNames.ContainsKey(id)) continue;
                string label = SafeName(Json.Text(extra, "name"), "Tác nhân ngoài");
                extraNames.Add(id, label);
                snapshot.AddLane(lanes, prefix, name, id, label, extra);
            }

            var delegationKeys = new HashSet<string>(StringComparer.Ordinal);
            foreach (object item in Json.ArrayOf(project, "delegations"))
            {
                var delegation = Json.Map(item);
                if (Json.Text(delegation, "state") != "running") continue;
                string target = Json.Text(delegation, "target");
                if (target == "sol") target = "codex";
                var started = Json.Date(delegation, "startedAt");
                AgentRow lane;
                // A worker lane may already represent this exact delegation.
                if (started.HasValue && lanes.TryGetValue(target, out lane) && lane.Started == started) continue;

                string label;
                if (target == "codex") label = "Codex · Sol";
                else if (target == "claude") label = claudeLabel;
                else if (!extraNames.TryGetValue(target, out label)) label = "Tác nhân được giao";
                string id = Json.Text(delegation, "id");
                bool knownLane = target == "codex" || target == "claude" || extraNames.ContainsKey(target);
                string key = started.HasValue && knownLane ? LaneKey(prefix, target, started)
                    : prefix + "delegation\0" + (id.Length == 0 ? target : id) + "\0" + Stamp(started);
                if (delegationKeys.Add(key))
                    snapshot.Agents.Add(new AgentRow(key, name, label, "Đang thực hiện việc được giao", "delegation", started));
            }
        }
        return snapshot;
    }

    private void AddLane(Dictionary<string, AgentRow> lanes, string prefix, string project, string role, string label,
        Dictionary<string, object> data)
    {
        object workers = Json.Get(data, "workers");
        if (!Equals(Json.Get(data, "active"), true) && (!(workers is int) || (int)workers <= 0)) return;
        var started = Json.Date(data, "startedAt");
        string focus = Json.Text(data, "focus");
        if (!FocusLabels.Contains(focus)) focus = Json.Text(data, "activity");
        if (!FocusLabels.Contains(focus)) focus = "Đang xử lý";
        var row = new AgentRow(LaneKey(prefix, role, started), project, label, focus, role, started);
        lanes.Add(role, row);
        Agents.Add(row);
    }

    private static string LaneKey(string prefix, string role, DateTimeOffset? started) { return prefix + role + "\0" + Stamp(started); }
    private static long Stamp(DateTimeOffset? started) { return started.HasValue ? started.Value.UtcTicks : 0; }
}

internal sealed class AlertLedger
{
    private readonly HashSet<string> watchdog = new HashSet<string>(StringComparer.Ordinal);
    private bool occupied;
    private int stops;
    internal bool HasWatchdog { get { return watchdog.Count > 0; } }

    internal List<string> Update(Snapshot snapshot, ServerMode mode, int unexpectedStops, DateTimeOffset now, bool muted)
    {
        var alerts = new List<string>();
        if (mode != ServerMode.Unknown)
        {
            if (mode == ServerMode.Occupied && !occupied) alerts.Add("Cổng 4173 đang bận.");
            occupied = mode == ServerMode.Occupied;
        }
        if (unexpectedStops != stops) alerts.Add("Máy chủ Izu Office đã dừng đột ngột.");
        stops = unexpectedStops;

        if (snapshot != null)
        {
            var overdue = snapshot.Agents.Where(row => row.Role != "neon" && row.Elapsed(now) >= 300).ToList();
            watchdog.IntersectWith(overdue.Select(row => row.Key));
            int fresh = overdue.Count(row => watchdog.Add(row.Key));
            if (fresh == 1) alerts.Add("Có tác nhân chạy quá 5 phút. Bấm để mở Izu Office.");
            if (fresh > 1) alerts.Add(fresh + " tác nhân chạy quá 5 phút. Bấm để mở Izu Office.");
        }
        if (muted) alerts.Clear();
        return alerts;
    }
}

internal static class TrayState
{
    internal static bool Read(string path)
    {
        try { return Equals(Json.Get(Json.Map(Json.Serializer().DeserializeObject(File.ReadAllText(path))), "muted"), true); }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
        catch (ArgumentException) { return false; }
        catch (InvalidOperationException) { return false; }
    }

    internal static void Write(string path, bool muted)
    {
        string temp = path + ".tmp";
        try
        {
            File.WriteAllText(temp, muted ? "{\"muted\":true}" : "{\"muted\":false}", new UTF8Encoding(false));
            const int replaceExisting = 1;
            if (!Native.MoveFileEx(temp, path, replaceExisting)) throw new IOException("Cannot replace tray state.");
        }
        finally { File.Delete(temp); }
    }
}

internal enum ServerMode { Unknown, Off, Running, Occupied, Starting }
internal enum ServerAction { None, Start, Stop, Restart, StopAndExit }

internal static class Native
{
    [DllImport("user32.dll")]
    internal static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    internal static extern bool DestroyIcon(IntPtr icon);

    [DllImport("iphlpapi.dll")]
    internal static extern uint GetExtendedTcpTable(IntPtr table, ref int size, bool order, int family, int tableClass, uint reserved);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    internal static extern IntPtr CommandLineToArgvW(string command, out int count);

    [DllImport("kernel32.dll")]
    internal static extern IntPtr LocalFree(IntPtr memory);

    [DllImport("kernel32.dll")]
    internal static extern bool TerminateProcess(IntPtr process, uint exitCode);

    [DllImport("kernel32.dll")]
    internal static extern bool AttachConsole(uint processId);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    internal static extern bool MoveFileEx(string source, string target, int flags);
}

internal sealed class Listener
{
    private static readonly Regex AbsoluteWindowsPath = new Regex(
        @"\A(?:[A-Za-z]:[\\/]|\\\\(?!\.{1,2}\\)[^\\/?*:]+\\(?!\.{1,2}(?:[\\/]|\z))[^\\/?*:]+(?=[\\/]|\z))");

    internal readonly ServerMode Mode;
    internal readonly int Pid;

    internal Listener(ServerMode mode, int pid = 0) { Mode = mode; Pid = pid; }

    internal static Listener Inspect(string vite)
    {
        var bound = ReadPort();
        if (bound.Pid != 0 && IsVite(bound.Pid, vite)) return new Listener(ServerMode.Running, bound.Pid);
        return new Listener(bound.Mode);
    }

    internal static bool Stop(int expectedPid, string vite, Action terminating)
    {
        var bound = ReadPort();
        if (bound.Mode == ServerMode.Off) return true;
        if (expectedPid == 0 || bound.Pid != expectedPid) return false;
        using (var process = Process.GetProcessById(bound.Pid))
        {
            // A held process handle pins the original process object through the WMI and listener rechecks.
            IntPtr handle = process.Handle;
            if (process.HasExited || !IsVite(bound.Pid, vite) || ReadPort().Pid != bound.Pid) return false;
            if (!Native.TerminateProcess(handle, 1)) return false;
            terminating();
            return process.WaitForExit(2500);
        }
    }

    internal static bool IsViteCommand(string name, string command, string vite)
    {
        if (!string.Equals(name, "node.exe", StringComparison.OrdinalIgnoreCase) || string.IsNullOrWhiteSpace(command)) return false;
        int count;
        IntPtr argv = Native.CommandLineToArgvW(command, out count);
        if (argv == IntPtr.Zero) return false;
        try
        {
            if (count < 4) return false;
            string script = Argument(argv, 1);
            if (!IsFullyQualifiedWindowsPath(script) || !string.Equals(Path.GetFullPath(script), vite, StringComparison.OrdinalIgnoreCase))
                return false;

            int portOptions = 0;
            for (int i = 2; i < count; i++)
            {
                string arg = Argument(argv, i);
                if (arg == "--") break;
                if (arg.StartsWith("--port=", StringComparison.Ordinal)) return false;
                if (arg != "--port") continue;
                if (++portOptions > 1 || ++i == count || Argument(argv, i) != "4173") return false;
            }
            return portOptions == 1;
        }
        catch (ArgumentException) { return false; }
        catch (NotSupportedException) { return false; }
        catch (IOException) { return false; }
        finally { Native.LocalFree(argv); }
    }

    internal static bool IsFullyQualifiedWindowsPath(string path)
    {
        return path != null && AbsoluteWindowsPath.IsMatch(path);
    }

    private static string Argument(IntPtr argv, int i)
    {
        return Marshal.PtrToStringUni(Marshal.ReadIntPtr(argv, i * IntPtr.Size));
    }

    private static bool IsVite(int pid, string vite)
    {
        var options = new EnumerationOptions { Timeout = TimeSpan.FromSeconds(2), ReturnImmediately = true };
        using (var search = new ManagementObjectSearcher(new ManagementScope(@"root\cimv2"),
            new ObjectQuery("SELECT Name, CommandLine FROM Win32_Process WHERE ProcessId=" + pid), options))
        using (var results = search.Get())
        {
            foreach (ManagementBaseObject item in results)
                using (item) return IsViteCommand(item["Name"] as string, item["CommandLine"] as string, vite);
        }
        return false;
    }

    internal static Listener ReadPort(int port = 4173)
    {
        var exact = new HashSet<int>();
        bool wildcard = CollectListeners(2, port, exact) | CollectListeners(23, port, exact);
        if (exact.Count == 1) return new Listener(ServerMode.Occupied, exact.First());
        return new Listener(exact.Count > 0 || wildcard ? ServerMode.Occupied : ServerMode.Off);
    }

    private static bool CollectListeners(int family, int port, HashSet<int> exact)
    {
        // TCP_TABLE_OWNER_PID_LISTENER = 3. Native rows have only byte arrays and 32-bit fields.
        const uint insufficientBuffer = 122;
        int size = 0;
        uint result = Native.GetExtendedTcpTable(IntPtr.Zero, ref size, false, family, 3, 0);
        while (result == insufficientBuffer && size >= 4 && size <= 16 * 1024 * 1024)
        {
            IntPtr table = Marshal.AllocHGlobal(size);
            try
            {
                result = Native.GetExtendedTcpTable(table, ref size, false, family, 3, 0);
                if (result != 0) continue;
                bool wildcard = false;
                bool v4 = family == 2;
                int stride = v4 ? 24 : 56;
                int count = Marshal.ReadInt32(table);
                for (int row = 4, i = 0; i < count && row <= size - stride; i++, row += stride)
                {
                    int portOffset = row + (v4 ? 8 : 20);
                    int localPort = (Marshal.ReadByte(table, portOffset) << 8) | Marshal.ReadByte(table, portOffset + 1);
                    if (localPort != port) continue;

                    if (v4)
                    {
                        int address = Marshal.ReadInt32(table, row + 4);
                        if (address == 0x0100007f) exact.Add(Marshal.ReadInt32(table, row + 20));
                        if (address == 0) wildcard = true;
                    }
                    else
                    {
                        long first = Marshal.ReadInt64(table, row);
                        long second = Marshal.ReadInt64(table, row + 8);
                        if (first == 0 && (second == 0 || second == 0x00000000ffff0000L || second == 0x0100007fffff0000L))
                            wildcard = true;
                    }
                }
                return wildcard;
            }
            finally { Marshal.FreeHGlobal(table); }
        }
        if (family == 23 && result == 50) return false; // IPv6 support can be disabled.
        throw new InvalidOperationException("Unable to check port ownership.");
    }
}

internal sealed class ServerReading
{
    internal readonly ServerMode Mode;
    internal readonly int UnexpectedStops;
    internal readonly string Notice;

    internal ServerReading(ServerMode mode, int unexpectedStops, string notice)
    {
        Mode = mode;
        UnexpectedStops = unexpectedStops;
        Notice = notice;
    }
}

internal sealed class ServerMonitor : IDisposable
{
    internal const string StartFailure = "Không khởi động được máy chủ. Xem desktop-control.err.log trong thư mục lab.";
    private readonly string repo, vite;
    private readonly Func<Listener> inspect;
    private readonly Telemetry telemetry;
    private readonly Thread thread;
    private readonly object sync = new object();
    private readonly AutoResetEvent wake = new AutoResetEvent(false);
    private volatile bool closing;
    private int command;
    private Process launcher;
    private Stopwatch launching;
    private bool wasRunning;
    private int unexpectedStops;
    private string notice = "";
    internal volatile bool ExitRequested;
    internal volatile ServerReading Reading = new ServerReading(ServerMode.Unknown, 0, "");

    internal ServerMonitor(string repo, Telemetry telemetry, Func<Listener> inspect = null)
    {
        this.repo = repo;
        this.telemetry = telemetry;
        vite = Path.Combine(repo, @"runs\phase3a-lab\app\node_modules\vite\bin\vite.js");
        this.inspect = inspect ?? delegate { return Listener.Inspect(vite); };
        thread = new Thread(Work) { IsBackground = true, Name = "Izu server control" };
        thread.Start();
    }

    internal bool Busy { get { return Volatile.Read(ref command) != 0; } }

    internal void Request(ServerAction action)
    {
        lock (sync)
            if (!closing && Interlocked.CompareExchange(ref command, (int)action, 0) == 0) wake.Set();
    }

    internal Listener Inspect()
    {
        try { return inspect(); }
        catch (Exception) { return new Listener(ServerMode.Unknown); }
    }

    private void Work()
    {
        try
        {
            while (!closing)
            {
                var action = (ServerAction)Volatile.Read(ref command);
                var mode = Observe(action);
                if (action != ServerAction.None) Interlocked.Exchange(ref command, 0);
                wake.WaitOne(mode == ServerMode.Starting ? 750 : 3000);
            }
        }
        finally
        {
            if (launcher != null) launcher.Dispose();
            lock (sync) wake.Dispose();
        }
    }

    private ServerMode Observe(ServerAction action)
    {
        if (action != ServerAction.None)
        {
            notice = "";
            try { Act(action); }
            catch (Exception) { notice = "Không thể điều khiển máy chủ. Vui lòng thử lại."; }
        }

        Listener bound = Inspect();

        ServerMode mode = bound.Mode;
        if (bound.Mode == ServerMode.Off && wasRunning)
        {
            unexpectedStops++;
            wasRunning = false;
        }
        else if (bound.Mode == ServerMode.Running) wasRunning = true;
        else if (bound.Mode == ServerMode.Occupied) wasRunning = false;

        if (launcher != null)
        {
            if (bound.Mode == ServerMode.Running || launcher.HasExited)
            {
                if (bound.Mode != ServerMode.Running)
                    notice = StartFailure;
                launcher.Dispose();
                launcher = null;
            }
            else if (bound.Mode == ServerMode.Off)
            {
                mode = ServerMode.Starting;
                if (launching.ElapsedMilliseconds >= 30000) notice = "Máy chủ đang khởi động lâu hơn dự kiến.";
            }
        }
        telemetry.SetServer(bound.Pid);
        Reading = new ServerReading(mode, unexpectedStops, notice);
        return mode;
    }

    private void Act(ServerAction action)
    {
        if (launcher != null || closing) return;
        if (action == ServerAction.Start)
        {
            Start();
            return;
        }

        var current = Inspect();
        if (current.Mode == ServerMode.Off && action == ServerAction.Restart)
        {
            notice = "Máy chủ đã tắt. Dùng Bật server để mở lại.";
            return;
        }
        if (current.Mode != ServerMode.Off &&
            (current.Mode != ServerMode.Running ||
            !Listener.Stop(current.Pid, vite, delegate { wasRunning = false; telemetry.SetServer(0); })))
        {
            notice = "Chưa xác nhận máy chủ Izu Office đã dừng.";
            return;
        }
        wasRunning = false;
        if (action == ServerAction.Restart) Start();
        if (action == ServerAction.StopAndExit) ExitRequested = true;
    }

    private void Start()
    {
        if (closing) return;
        if (Inspect().Mode != ServerMode.Off)
        {
            notice = "Chỉ có thể bật máy chủ khi cổng 4173 trống.";
            return;
        }
        try
        {
            launcher = StartLauncher(repo);
            launching = Stopwatch.StartNew();
        }
        catch (Exception) { notice = StartFailure; }
    }

    internal static Process StartLauncher(string repo)
    {
        string lab = Path.Combine(repo, @"runs\phase3a-lab");
        Directory.CreateDirectory(lab);
        // Redirect native handles so Windows PowerShell does not turn native stderr into terminating errors.
        // The shell and its descendants own the handles independently of the tray.
        const string script = "$ErrorActionPreference = 'Stop'; Set-Location -LiteralPath $env:IZU_TRAY_LAUNCH_REPO; " +
            "& $env:IZU_TRAY_LAUNCH_SCRIPT; exit $LASTEXITCODE";
        var start = new ProcessStartInfo
        {
            FileName = Path.Combine(Environment.SystemDirectory, "cmd.exe"),
            Arguments = "/d /v:off /s /c \"\"%IZU_TRAY_LAUNCH_PS%\" -NoProfile -NonInteractive -Command \"" +
                script + "\" 1>\"%IZU_TRAY_LAUNCH_LOGS%\\desktop-control.out.log\" 2>\"%IZU_TRAY_LAUNCH_LOGS%\\desktop-control.err.log\"\"",
            WorkingDirectory = Environment.SystemDirectory,
            UseShellExecute = false,
            CreateNoWindow = true
        };
        start.EnvironmentVariables["IZU_TRAY_LAUNCH_PS"] =
            Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
        start.EnvironmentVariables["IZU_TRAY_LAUNCH_REPO"] = repo;
        start.EnvironmentVariables["IZU_TRAY_LAUNCH_SCRIPT"] = Path.Combine(repo, Program.LauncherPath);
        start.EnvironmentVariables["IZU_TRAY_LAUNCH_LOGS"] = lab;
        return Process.Start(start);
    }

    public void Dispose()
    {
        lock (sync)
        {
            if (closing) return;
            closing = true;
            wake.Set();
        }
        thread.Join(3500);
    }
}

internal sealed class Telemetry : IDisposable
{
    internal const string BaseUrl = "http://127.0.0.1:4173";
    private readonly object sync = new object();
    private readonly AutoResetEvent wake = new AutoResetEvent(false);
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private readonly string baseUrl;
    private readonly int sseStaleMilliseconds;
    private readonly JavaScriptSerializer serializer = Json.Serializer();
    private readonly Thread thread;
    private HttpWebRequest request;
    private bool closing;
    private int serverPid, generation;
    private Snapshot snapshot;
    private long receivedAt;

    internal Telemetry(string baseUrl = BaseUrl, int sseStaleMilliseconds = 15000)
    {
        this.baseUrl = baseUrl;
        this.sseStaleMilliseconds = sseStaleMilliseconds;
        thread = new Thread(Work) { IsBackground = true, Name = "Izu telemetry" };
        thread.Start();
    }

    internal Snapshot Latest
    {
        get { lock (sync) return clock.ElapsedMilliseconds - receivedAt <= 20000 ? snapshot : null; }
    }

    internal void SetServer(int pid)
    {
        HttpWebRequest abort;
        lock (sync)
        {
            if (closing || serverPid == pid) return;
            serverPid = pid;
            generation++;
            snapshot = null;
            abort = request;
            wake.Set();
        }
        if (abort != null) abort.Abort();
    }

    private void Work()
    {
        try { Watch(); }
        finally { lock (sync) wake.Dispose(); }
    }

    private void Watch()
    {
        var backoff = new[] { 3000, 5000, 10000 };
        while (true)
        {
            int epoch, pid;
            lock (sync)
            {
                if (closing) return;
                epoch = generation;
                pid = serverPid;
            }
            if (pid == 0)
            {
                wake.WaitOne();
                continue;
            }

            int attempt = 0;
            long retryAt = 0, pollAt = 0;
            while (IsCurrent(epoch))
            {
                long now = clock.ElapsedMilliseconds;
                if (now >= retryAt)
                {
                    bool sawSnapshot = false;
                    Fetch(epoch, true, ref sawSnapshot);
                    if (sawSnapshot) attempt = 0;
                    retryAt = clock.ElapsedMilliseconds + backoff[attempt];
                    attempt = Math.Min(attempt + 1, backoff.Length - 1);
                }
                else if (now >= pollAt)
                {
                    bool sawSnapshot = false;
                    pollAt = now + 3000;
                    Fetch(epoch, false, ref sawSnapshot);
                }
                else wake.WaitOne((int)(Math.Min(retryAt, pollAt) - now));
            }
        }
    }

    private bool IsCurrent(int epoch)
    {
        lock (sync) return !closing && generation == epoch;
    }

    private bool Publish(int epoch, string payload)
    {
        var parsed = Snapshot.Parse(payload, serializer);
        lock (sync)
        {
            if (closing || generation != epoch) return false;
            snapshot = parsed;
            receivedAt = clock.ElapsedMilliseconds;
            return true;
        }
    }

    private void Fetch(int epoch, bool stream, ref bool sawSnapshot)
    {
        var http = (HttpWebRequest)WebRequest.Create(baseUrl + (stream ? "/__izu/stream" : "/__izu/watch"));
        http.Proxy = null;
        http.KeepAlive = true;
        http.AllowAutoRedirect = false;
        http.Timeout = 3000;
        http.ReadWriteTimeout = stream ? 15000 : 3000;
        http.Accept = stream ? "text/event-stream" : "application/json";
        lock (sync)
        {
            if (closing || generation != epoch) return;
            request = http;
        }

        try
        {
            using (var response = (HttpWebResponse)http.GetResponse())
            {
                if (response.StatusCode != HttpStatusCode.OK ||
                    !response.ContentType.StartsWith(http.Accept, StringComparison.OrdinalIgnoreCase)) return;
                using (var reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                {
                    if (stream) ReadStreamWithDeadline(http, reader, epoch, ref sawSnapshot);
                    else sawSnapshot = Publish(epoch, ReadPayload(reader));
                }
            }
        }
        catch (WebException ex) { if (ex.Response != null) ex.Response.Dispose(); }
        catch (IOException) { }
        catch (FormatException) { }
        catch (ArgumentException) { }
        catch (InvalidOperationException) { }
        finally
        {
            lock (sync) request = null;
        }
    }

    private void ReadStreamWithDeadline(HttpWebRequest http, StreamReader reader, int epoch, ref bool sawSnapshot)
    {
        long startedAt = clock.ElapsedMilliseconds;
        System.Threading.Timer deadline = null;
        deadline = new System.Threading.Timer(delegate
        {
            lock (sync)
            {
                if (deadline == null || closing || generation != epoch) return;
                long remaining = sseStaleMilliseconds - (clock.ElapsedMilliseconds - Math.Max(startedAt, receivedAt));
                if (remaining > 0)
                {
                    deadline.Change((int)remaining, Timeout.Infinite);
                    return;
                }
            }
            http.Abort();
        }, null, Timeout.Infinite, Timeout.Infinite);
        try
        {
            deadline.Change(sseStaleMilliseconds, Timeout.Infinite);
            ReadStream(reader, epoch, ref sawSnapshot);
        }
        finally
        {
            lock (sync)
            {
                deadline.Dispose();
                deadline = null;
            }
            http.Abort();
        }
    }

    private static string ReadPayload(StreamReader reader)
    {
        var text = new StringBuilder();
        var chunk = new char[4096];
        int count;
        while ((count = reader.Read(chunk, 0, chunk.Length)) > 0)
        {
            if (text.Length + count > Json.Limit) throw new FormatException("Telemetry is too large.");
            text.Append(chunk, 0, count);
        }
        return text.ToString();
    }

    private void ReadStream(StreamReader reader, int epoch, ref bool sawSnapshot)
    {
        var chunk = new char[4096];
        var line = new StringBuilder();
        var data = new StringBuilder();
        string eventName = "";
        bool skipLf = false;
        int count;
        while (IsCurrent(epoch) && (count = reader.Read(chunk, 0, chunk.Length)) > 0)
        {
            int offset = 0;
            while (offset < count)
            {
                if (skipLf)
                {
                    skipLf = false;
                    if (chunk[offset] == '\n') { offset++; continue; }
                }

                int start = offset;
                while (offset < count && chunk[offset] != '\r' && chunk[offset] != '\n') offset++;
                int length = offset - start;
                if (line.Length + length > Json.Limit) throw new FormatException("SSE line is too large.");
                line.Append(chunk, start, length);
                if (offset == count) break;
                skipLf = chunk[offset++] == '\r';

                if (line.Length == 0)
                {
                    if (data.Length > 0 && (eventName == "snapshot" || eventName.Length == 0))
                        sawSnapshot |= Publish(epoch, data.ToString());
                    data.Clear();
                    eventName = "";
                    continue;
                }

                string field = line.ToString(0, Math.Min(6, line.Length));
                if (field == "event:") eventName = line.ToString(6, line.Length - 6).Trim();
                else if (field.StartsWith("data:", StringComparison.Ordinal))
                {
                    int valueStart = field == "data: " ? 6 : 5;
                    int valueLength = line.Length - valueStart;
                    int separator = data.Length == 0 ? 0 : 1;
                    if (data.Length + separator + valueLength > Json.Limit) throw new FormatException("SSE event is too large.");
                    if (separator != 0) data.Append('\n');
                    data.Append(line.ToString(valueStart, valueLength));
                }
                line.Clear();
            }
        }
    }

    public void Dispose()
    {
        HttpWebRequest abort;
        lock (sync)
        {
            if (closing) return;
            closing = true;
            abort = request;
            wake.Set();
        }
        if (abort != null) abort.Abort();
        thread.Join(3500);
    }
}

internal static class Theme
{
    internal static readonly Color Background = Color.FromArgb(0x0D, 0x11, 0x17);
    internal static readonly Color Card = Color.FromArgb(0x16, 0x1B, 0x22);
    internal static readonly Color Border = Color.FromArgb(0x26, 0x2C, 0x36);
    internal static readonly Color Primary = Color.FromArgb(0xE6, 0xED, 0xF3);
    internal static readonly Color Muted = Color.FromArgb(0x8B, 0x94, 0x9E);
    internal static readonly Color Slate = Color.FromArgb(0x6E, 0x76, 0x81);
    internal static readonly Color Green = Color.FromArgb(0x3F, 0xB9, 0x50);
    internal static readonly Color Blue = Color.FromArgb(0x58, 0xA6, 0xFF);
    internal static readonly Color Purple = Color.FromArgb(0xD2, 0xA8, 0xFF);
    internal static readonly Color Amber = Color.FromArgb(0xF0, 0x88, 0x3E);
    internal static readonly Color Red = Color.FromArgb(0xF8, 0x51, 0x49);

    internal static string Status(ServerMode mode)
    {
        switch (mode)
        {
            case ServerMode.Running: return "Đang chạy · :4173";
            case ServerMode.Off: return "Đã tắt";
            case ServerMode.Occupied: return "Cổng 4173 đang bận";
            case ServerMode.Starting: return "Đang khởi động…";
            default: return "Chưa rõ trạng thái";
        }
    }

    internal static string Tooltip(ServerMode mode, int active, bool overdue)
    {
        string title = "Izu Office · " + Status(mode);
        if (active > 0) title += " · " + active + " tác nhân";
        if (overdue) title += " · 5p+";
        return title.Length <= 63 ? title : title.Substring(0, 63);
    }

    internal static Color Tone(ServerMode mode, bool active, bool overdue)
    {
        if (mode == ServerMode.Occupied) return Red;
        if (overdue || mode == ServerMode.Starting) return Amber;
        if (mode == ServerMode.Running) return active ? Blue : Green;
        return Slate;
    }
}

internal sealed class TrayIconImage : IDisposable
{
    private readonly IntPtr handle;
    internal readonly Icon Icon;
    private int disposed;

    internal TrayIconImage(Color tone, int size)
    {
        using (var bitmap = new Bitmap(size, size))
        using (var graphics = Graphics.FromImage(bitmap))
        using (var fill = new SolidBrush(Theme.Background))
        using (var pen = new Pen(tone, 1.3f))
        {
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.ScaleTransform(size / 16f, size / 16f);
            graphics.FillEllipse(fill, 0.75f, 0.75f, 14.5f, 14.5f);
            graphics.DrawEllipse(pen, 1.4f, 1.4f, 13.2f, 13.2f);
            pen.StartCap = LineCap.Round;
            pen.EndCap = LineCap.Round;
            pen.LineJoin = LineJoin.Round;
            graphics.DrawLines(pen, new[] { new PointF(3.8f, 8.5f), new PointF(6, 8.5f),
                new PointF(7.7f, 5.5f), new PointF(9.1f, 10.6f), new PointF(10.4f, 8), new PointF(12.2f, 8) });
            handle = bitmap.GetHicon();
        }

        try { Icon = Icon.FromHandle(handle); }
        catch
        {
            Native.DestroyIcon(handle);
            throw;
        }
    }

    public void Dispose()
    {
        if (Interlocked.Exchange(ref disposed, 1) != 0) return;
        try { Icon.Dispose(); }
        finally { Native.DestroyIcon(handle); }
    }
}

internal sealed class Popup : Form
{
    private readonly Font bodyFont = new Font("Segoe UI", 9f);
    private readonly Font boldFont = new Font("Segoe UI", 9f, FontStyle.Bold);
    private readonly Font titleFont = new Font("Segoe UI", 13f, FontStyle.Bold);
    private readonly Label header, status, summary, empty, notice;
    private readonly Button mute, map, power, restart;
    private readonly ListBox rows;
    private readonly float zoom;
    private Snapshot displayed;
    private DateTimeOffset now;
    private long deactivatedAt = -1000;
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private int disposed;

    internal Popup(Action toggleMute, Action openMap, Action togglePower, Action restartServer)
    {
        using (var graphics = Graphics.FromHwnd(IntPtr.Zero)) zoom = graphics.DpiX / 96f;
        AutoScaleMode = AutoScaleMode.None;
        Text = "Izu Office";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        BackColor = Theme.Background;
        Font = bodyFont;
        DoubleBuffered = true;

        SuspendLayout();
        header = MakeLabel("IZU OFFICE", Theme.Primary);
        header.Font = titleFont;
        status = MakeLabel("", Theme.Muted);
        status.BackColor = Theme.Card;
        status.TextAlign = ContentAlignment.MiddleCenter;
        status.Font = boldFont;
        mute = MakeButton("Tắt chuông", toggleMute);
        summary = MakeLabel("", Theme.Muted);
        empty = MakeLabel("", Theme.Muted);
        empty.BackColor = Theme.Card;
        empty.TextAlign = ContentAlignment.MiddleCenter;
        notice = MakeLabel("", Theme.Amber);
        rows = new ListBox
        {
            DrawMode = DrawMode.OwnerDrawFixed, ItemHeight = Scale(50), IntegralHeight = false,
            BackColor = Theme.Background, ForeColor = Theme.Primary, BorderStyle = BorderStyle.None,
            AccessibleName = "Tác nhân đang hoạt động"
        };
        rows.DrawItem += DrawRow;
        map = MakeButton("Mở Sơ đồ", openMap);
        map.ForeColor = Theme.Blue;
        power = MakeButton("Bật server", togglePower);
        restart = MakeButton("Khởi động lại", restartServer);
        Controls.AddRange(new Control[] { header, status, mute, summary, empty, rows, notice, map, power, restart });
        ResumeLayout(false);
        Deactivate += delegate
        {
            if (!Visible) return;
            deactivatedAt = clock.ElapsedMilliseconds;
            Hide();
        };
    }

    // Explorer can deactivate the popup just before delivering the tray mouse event.
    internal bool WasVisibleOnTrayClick { get { return Visible || clock.ElapsedMilliseconds - deactivatedAt < 180; } }

    private int Scale(int px) { return (int)Math.Round(px * zoom); }

    private static Label MakeLabel(string text, Color color)
    {
        return new Label { Text = text, ForeColor = color, TextAlign = ContentAlignment.MiddleLeft, AutoEllipsis = true };
    }

    private static Button MakeButton(string label, Action click)
    {
        var button = new Button
        {
            Text = label, FlatStyle = FlatStyle.Flat, BackColor = Theme.Card, ForeColor = Theme.Primary,
            UseVisualStyleBackColor = false
        };
        button.FlatAppearance.BorderColor = Theme.Border;
        button.FlatAppearance.MouseOverBackColor = Theme.Border;
        button.Click += delegate { click(); };
        return button;
    }

    internal void Render(ServerReading state, Snapshot snapshot, DateTimeOffset clock, bool muted, bool busy)
    {
        now = clock;
        ServerMode mode = state.Mode;
        int count = snapshot == null ? 0 : snapshot.Agents.Count;
        status.Text = Theme.Status(mode);
        status.ForeColor = Theme.Tone(mode, false, false);
        mute.Text = muted ? "Bật chuông" : "Tắt chuông";
        summary.Text = snapshot == null ? "— dự án  ·  — tác nhân  ·  — cổng chờ"
            : snapshot.Projects + " dự án  ·  " + count + " tác nhân  ·  " + snapshot.Gates + " cổng chờ";
        empty.Text = mode == ServerMode.Off ? "Bật server để theo dõi tác nhân."
            : mode == ServerMode.Occupied ? "Cổng đang được tiến trình khác sử dụng."
            : mode == ServerMode.Running && snapshot != null ? "Chưa có tác nhân đang chạy."
            : "Chưa nhận được dữ liệu theo dõi.";
        notice.Text = state.Notice;
        power.Text = mode == ServerMode.Running ? "Tắt server" : "Bật server";
        power.Enabled = !busy && (mode == ServerMode.Off || mode == ServerMode.Running);
        restart.Enabled = !busy && mode == ServerMode.Running;
        map.Enabled = mode == ServerMode.Running;

        if (!ReferenceEquals(displayed, snapshot))
        {
            int top = rows.TopIndex;
            var selected = rows.SelectedItem as AgentRow;
            rows.BeginUpdate();
            try
            {
                rows.Items.Clear();
                if (count > 0)
                {
                    rows.Items.AddRange(snapshot.Agents.ToArray());
                    if (selected != null) rows.SelectedIndex = snapshot.Agents.FindIndex(row => row.Key == selected.Key);
                    rows.TopIndex = Math.Min(top, count - 1);
                }
            }
            finally { rows.EndUpdate(); }
            displayed = snapshot;
        }
        rows.Visible = count > 0;
        empty.Visible = count == 0;
        notice.Visible = notice.Text.Length > 0;
        rows.Invalidate();
    }

    internal void Place(Rectangle work)
    {
        int padding = Scale(14);
        int width = Math.Max(Scale(350), Math.Min(Scale(470), work.Width - padding * 2));
        int content = width - padding * 2;
        int headerHeight = Scale(30);
        int buttonHeight = Scale(34);
        int summaryHeight = Scale(30);
        int offset = padding + headerHeight + summaryHeight;
        int noticeHeight = notice.Text.Length > 0 ? Scale(24) : 0;
        int fixedHeight = offset + padding * 2 + noticeHeight + buttonHeight;
        int availableRows = Math.Max(1, (work.Height - fixedHeight - padding * 2) / rows.ItemHeight);
        int rowHeight = rows.ItemHeight * Math.Max(1, Math.Min(rows.Items.Count, Math.Min(6, availableRows)));
        int height = fixedHeight + rowHeight;
        int muteWidth = Scale(88);
        int badgeWidth = Scale(148);
        int spacing = Scale(8);
        int buttonWidth = (content - 2 * spacing) / 3;

        SuspendLayout();
        Size = new Size(width, height);
        Location = new Point(work.Right - width - padding, work.Bottom - height - padding);
        header.SetBounds(padding, padding, content - muteWidth - badgeWidth - spacing * 2, headerHeight);
        status.SetBounds(width - padding - muteWidth - spacing - badgeWidth, padding, badgeWidth, headerHeight);
        mute.SetBounds(width - padding - muteWidth, padding, muteWidth, headerHeight);
        summary.SetBounds(padding, padding + headerHeight, content, summaryHeight);
        rows.SetBounds(padding, offset, content, rowHeight);
        empty.SetBounds(padding, offset, content, rowHeight);
        notice.SetBounds(padding, offset + rowHeight, content, noticeHeight);
        int footer = height - padding - buttonHeight;
        map.SetBounds(padding, footer, buttonWidth, buttonHeight);
        power.SetBounds(padding + buttonWidth + spacing, footer, buttonWidth, buttonHeight);
        restart.SetBounds(padding + 2 * (buttonWidth + spacing), footer, buttonWidth, buttonHeight);
        ResumeLayout(false);
    }

    private void DrawRow(object sender, DrawItemEventArgs e)
    {
        if (e.Index < 0 || e.Index >= rows.Items.Count) return;
        var row = (AgentRow)rows.Items[e.Index];
        var bounds = e.Bounds;
        bounds.Height -= Scale(3);
        Color card = (e.State & DrawItemState.Selected) != 0 ? Theme.Border : Theme.Card;
        using (var brush = new SolidBrush(card)) e.Graphics.FillRectangle(brush, bounds);

        int left = bounds.X + Scale(10);
        int y = bounds.Y + Scale(4);
        int h = Scale(20);
        int timerWidth = Scale(80);
        int timerX = bounds.Right - timerWidth - Scale(10);
        var main = new Rectangle(left, y, Math.Max(1, timerX - left), h);
        var focus = new Rectangle(left, y + h, main.Width, h);
        var timer = new Rectangle(timerX, bounds.Y, timerWidth, bounds.Height);
        var flags = TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.VerticalCenter;
        long seconds = row.Elapsed(now);
        Color accent = row.Role == "claude" ? Theme.Purple : row.Role == "neon" ? Theme.Green : Theme.Blue;
        TextRenderer.DrawText(e.Graphics, row.Project + " · " + row.Label, boldFont, main, Theme.Primary, flags);
        TextRenderer.DrawText(e.Graphics, row.Focus, bodyFont, focus, Theme.Muted, flags);
        TextRenderer.DrawText(e.Graphics, ElapsedText(seconds), boldFont, timer,
            seconds >= 300 ? Theme.Amber : accent, flags | TextFormatFlags.Right);
        e.DrawFocusRectangle();
    }

    internal static string ElapsedText(long seconds)
    {
        return seconds < 0 ? "—" : string.Format(CultureInfo.InvariantCulture, "{0:00}p {1:00}s", seconds / 60, seconds % 60);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        using (var pen = new Pen(Theme.Border)) e.Graphics.DrawRectangle(pen, 0, 0, ClientSize.Width - 1, ClientSize.Height - 1);
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData != Keys.Escape) return base.ProcessCmdKey(ref msg, keyData);
        Hide();
        return true;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && Interlocked.Exchange(ref disposed, 1) != 0) return;
        base.Dispose(disposing);
        if (disposing)
        {
            bodyFont.Dispose();
            boldFont.Dispose();
            titleFont.Dispose();
        }
    }
}

internal sealed class TrayMenuColors : ProfessionalColorTable
{
    public override Color ToolStripDropDownBackground { get { return Theme.Card; } }
    public override Color MenuBorder { get { return Theme.Border; } }
    public override Color MenuItemBorder { get { return Theme.Border; } }
    public override Color MenuItemSelected { get { return Theme.Border; } }
    public override Color ImageMarginGradientBegin { get { return Theme.Card; } }
    public override Color ImageMarginGradientMiddle { get { return Theme.Card; } }
    public override Color ImageMarginGradientEnd { get { return Theme.Card; } }
    public override Color CheckBackground { get { return Theme.Blue; } }
    public override Color CheckSelectedBackground { get { return Theme.Blue; } }
    public override Color SeparatorDark { get { return Theme.Border; } }
    public override Color SeparatorLight { get { return Theme.Card; } }
}

internal sealed class TrayApp : ApplicationContext
{
    private const string Map = "/?view=map&theme=dark";
    private const string Board = "/?view=board&theme=dark";
    private readonly string statePath;
    private readonly NotifyIcon tray;
    private readonly ContextMenuStrip menu;
    private readonly Popup popup;
    private readonly ToolStripMenuItem power, restart, mute, stopExit;
    private readonly System.Windows.Forms.Timer tick, singleClick;
    private readonly EventWaitHandle showSignal;
    private readonly Telemetry telemetry;
    private readonly ServerMonitor monitor;
    private readonly AlertLedger alerts = new AlertLedger();
    private TrayIconImage icon;
    private Color iconTone;
    private bool muted, popupBeforeClick;
    private string popupNotice = "";
    private Rectangle work;
    private int disposed;

    internal TrayApp(string repo, EventWaitHandle showSignal, bool showIcon = true, Func<Listener> inspect = null)
    {
        this.showSignal = showSignal;
        statePath = Path.Combine(repo, @"runs\phase3a-lab\izu-tray-state.json");
        muted = TrayState.Read(statePath);
        popup = new Popup(ToggleMute, delegate { Open(Map); }, TogglePower, delegate { Request(ServerAction.Restart); });
        menu = new ContextMenuStrip { Renderer = new ToolStripProfessionalRenderer(new TrayMenuColors()) };
        AddItem("Mở bảng nhanh", TogglePopup);
        AddItem("Mở Sơ đồ luồng (Dark)", delegate { Open(Map); });
        AddItem("Mở Bảng công việc", delegate { Open(Board); });
        menu.Items.Add(new ToolStripSeparator());
        power = AddItem("Bật máy chủ :4173", TogglePower);
        restart = AddItem("Khởi động lại máy chủ", delegate { Request(ServerAction.Restart); });
        menu.Items.Add(new ToolStripSeparator());
        mute = AddItem("Tắt cảnh báo (Mute)", ToggleMute);
        AddItem("Thoát khay (giữ máy chủ)", ExitThread);
        stopExit = AddItem("Tắt máy chủ & Thoát", delegate { Request(ServerAction.StopAndExit); });
        menu.Opening += delegate { UpdateMenu(); };

        tray = new NotifyIcon { ContextMenuStrip = menu };
        singleClick = new System.Windows.Forms.Timer { Interval = SystemInformation.DoubleClickTime + 40 };
        singleClick.Tick += delegate
        {
            singleClick.Stop();
            if (popupBeforeClick) popup.Hide(); else ShowPopup();
        };
        tray.MouseDown += delegate(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left && !singleClick.Enabled) popupBeforeClick = popup.WasVisibleOnTrayClick;
        };
        tray.MouseClick += delegate(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left && e.Clicks == 1) singleClick.Start();
        };
        tray.MouseDoubleClick += delegate(object sender, MouseEventArgs e)
        {
            if (e.Button != MouseButtons.Left) return;
            singleClick.Stop();
            Open(Map);
        };
        tray.BalloonTipClicked += delegate { Open(Map); };

        telemetry = new Telemetry();
        monitor = new ServerMonitor(repo, telemetry, inspect);
        tick = new System.Windows.Forms.Timer { Interval = 1000 };
        tick.Tick += delegate { Update(); };
        tray.Visible = showIcon;
        Update();
        tick.Start();
    }

    private ToolStripMenuItem AddItem(string text, Action click)
    {
        var item = new ToolStripMenuItem(text) { ForeColor = Theme.Primary };
        item.Click += delegate { click(); };
        menu.Items.Add(item);
        return item;
    }

    internal void ShowPopup()
    {
        work = Screen.FromPoint(Cursor.Position).WorkingArea;
        RenderPopup();
        popup.Show();
        popup.Activate();
    }

    private void TogglePopup()
    {
        if (popup.Visible) popup.Hide(); else ShowPopup();
    }

    private void UpdateMenu()
    {
        var mode = monitor.Reading.Mode;
        bool running = mode == ServerMode.Running;
        power.Text = running ? "Tắt máy chủ :4173" : "Bật máy chủ :4173";
        power.Enabled = !monitor.Busy && (running || mode == ServerMode.Off);
        stopExit.Enabled = restart.Enabled = !monitor.Busy && running;
        mute.Checked = muted;
    }

    private void Update()
    {
        if (monitor.ExitRequested) { ExitThread(); return; }
        var reading = monitor.Reading;
        var snapshot = reading.Mode == ServerMode.Running ? telemetry.Latest : null;
        int count = snapshot == null ? 0 : snapshot.Agents.Count;
        var messages = alerts.Update(snapshot, reading.Mode, reading.UnexpectedStops, DateTimeOffset.UtcNow, muted);
        bool watchdog = alerts.HasWatchdog && snapshot != null;
        Color tone = Theme.Tone(reading.Mode, count > 0, watchdog);
        if (icon == null || iconTone != tone)
        {
            int size = SystemInformation.SmallIconSize.Width > 16 ? 32 : 16;
            var next = new TrayIconImage(tone, size);
            try { tray.Icon = next.Icon; }
            catch { next.Dispose(); throw; }
            if (icon != null) icon.Dispose();
            icon = next;
            iconTone = tone;
        }
        string tooltip = Theme.Tooltip(reading.Mode, count, watchdog);
        if (tray.Text != tooltip) tray.Text = tooltip;
        if (messages.Count > 0 && tray.Visible)
            tray.ShowBalloonTip(4500, "Izu Office", string.Join(Environment.NewLine, messages), ToolTipIcon.Warning);

        if (showSignal.WaitOne(0)) ShowPopup();
        else if (popup.Visible) RenderPopup();
    }

    private void RenderPopup()
    {
        var reading = monitor.Reading;
        var snapshot = reading.Mode == ServerMode.Running ? telemetry.Latest : null;
        var display = popupNotice.Length == 0 ? reading : new ServerReading(reading.Mode, reading.UnexpectedStops, popupNotice);
        popup.Render(display, snapshot, DateTimeOffset.UtcNow, muted, monitor.Busy);
        popup.Place(work);
    }

    internal void Request(ServerAction action)
    {
        popupNotice = "";
        monitor.Request(action);
        if (popup.Visible) RenderPopup();
    }

    private void TogglePower()
    {
        var mode = monitor.Reading.Mode;
        if (mode == ServerMode.Running) Request(ServerAction.Stop);
        else if (mode == ServerMode.Off) Request(ServerAction.Start);
    }

    private void ToggleMute()
    {
        try
        {
            TrayState.Write(statePath, !muted);
            muted = !muted;
            popupNotice = "";
        }
        catch (IOException) { popupNotice = "Không lưu được cài đặt chuông."; }
        catch (UnauthorizedAccessException) { popupNotice = "Không lưu được cài đặt chuông."; }
        if (popup.Visible) RenderPopup();
        UpdateMenu();
    }

    private void Open(string page)
    {
        OpenWhenRunning(monitor.Inspect().Mode, delegate { OpenBrowser(page); }, ShowPopup);
    }

    internal static void OpenWhenRunning(ServerMode mode, Action openBrowser, Action showPopup)
    {
        if (mode == ServerMode.Running) openBrowser();
        else showPopup();
    }

    private void OpenBrowser(string page)
    {
        popup.Hide();
        try
        {
            using (Process.Start(new ProcessStartInfo(Telemetry.BaseUrl + page) { UseShellExecute = true })) { }
        }
        catch (System.ComponentModel.Win32Exception)
        {
            popupNotice = "Không mở được trình duyệt.";
            ShowPopup();
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && Interlocked.Exchange(ref disposed, 1) != 0) return;
        if (disposing)
        {
            tick.Dispose();
            singleClick.Dispose();
            tray.Visible = false;
            tray.Icon = null;
            tray.Dispose();
            if (icon != null) icon.Dispose();
            menu.Dispose();
            popup.Dispose();
            monitor.Dispose();
            telemetry.Dispose();
        }
        base.Dispose(disposing);
    }
}

internal static class SelfTest
{
    internal static int Run()
    {
        if (!Console.IsOutputRedirected) Native.AttachConsole(uint.MaxValue);
        var serializer = Json.Serializer();
        var passed = new List<string>();
        try
        {
            var now = new DateTimeOffset(2026, 12, 3, 8, 5, 0, TimeSpan.Zero);
            const string payload = @"{
              ""observedAt"":""2026-12-03T08:05:00Z"",
              ""catalog"":[{""id"":""lab"",""name"":""Lab thử"",""brain"":""Ignore"",""root"":""C:\\private""}],
              ""projects"":{
                ""izu"":{""sharedBrain"":{""status"":""open"",""gates"":[""One"",""Two""]},""roles"":{
                  ""neon"":{""active"":true,""startedAt"":""2026-12-03T07:45:00Z"",""focus"":""Đang điều phối""},
                  ""claude"":{""active"":true,""model"":""claude-sonnet-5-5"",""startedAt"":""2026-12-03T08:01:00Z""},
                  ""codex"":{""active"":false,""workers"":1,""startedAt"":""2026-12-03T08:01:00Z"",""activity"":""Đang kiểm chứng""}
                }, ""delegations"":[
                  {""id"":""same"",""target"":""sol"",""state"":""running"",""startedAt"":""2026-12-03T08:01:00Z""},
                  {""id"":""running"",""target"":""secret"",""state"":""running"",""startedAt"":""2026-12-03T08:00:00Z"",""label"":""C:\\private\\token""},
                  {""id"":""done"",""target"":""sol"",""state"":""ended"",""startedAt"":""2026-12-03T07:50:00Z""}
                ]},
                ""lab"":{""sharedBrain"":{""gates"":null},""roles"":{
                  ""claude"":{""active"":true,""model"":""claude-opus-5-5"",""startedAt"":""2026-12-03T08:02:00Z""},
                  ""extras"":[
                    {""id"":""luna"",""name"":""Codex · Luna"",""active"":true,""startedAt"":""2026-12-03T08:00:00Z"",""focus"":""Đang sửa mã""},
                    {""id"":""unsafe"",""name"":""sk-fake-secret"",""active"":true,""focus"":""C:\\private""}
                  ]
                }}
              }
            }";
            var snapshot = Snapshot.Parse(payload, serializer);
            Check(snapshot.Projects == 2 && snapshot.Gates == 2 && snapshot.Agents.Count == 7, "snapshot totals");
            Check(snapshot.Agents.Any(row => row.Label == "Antigravity · Neon" && row.Focus == "Đang điều phối"), "Neon focus");
            Check(snapshot.Agents.Any(row => row.Label == "Claude · Sonnet" && row.Project == "Izu Office"), "Sonnet role");
            Check(snapshot.Agents.Any(row => row.Label == "Claude · Opus" && row.Project == "Lab thử"), "Opus catalog");
            Check(snapshot.Agents.Count(row => row.Label == "Codex · Sol" && row.Focus == "Đang kiểm chứng") == 1, "Codex worker folding");
            Check(snapshot.Agents.Any(row => row.Label == "Codex · Luna" && row.Focus == "Đang sửa mã"), "extra role");
            Check(snapshot.Agents.Any(row => row.Label == "Tác nhân ngoài" && row.Focus == "Đang xử lý" && row.Elapsed(now) == -1)
                && snapshot.Agents.Any(row => row.Role == "delegation" && row.Label == "Tác nhân được giao"), "redacted metadata");
            passed.Add("snapshot");

            var ledger = new AlertLedger();
            Check(ledger.Update(snapshot, ServerMode.Running, 0, now.AddSeconds(-1), false).Count == 0, "watchdog before threshold");
            Check(ledger.Update(snapshot, ServerMode.Running, 0, now, false).Single().Contains("2 tác nhân"), "watchdog at threshold");
            Check(ledger.Update(snapshot, ServerMode.Running, 0, now, false).Count == 0, "watchdog deduplication");
            ledger.Update(null, ServerMode.Running, 0, now, false);
            ledger.Update(null, ServerMode.Off, 0, now, false);
            Check(ledger.Update(snapshot, ServerMode.Running, 0, now, false).Count == 0, "watchdog after telemetry loss");
            ledger.Update(Snapshot.Parse("{\"projects\":{}}", serializer), ServerMode.Running, 0, now, false);
            Check(ledger.Update(snapshot, ServerMode.Running, 0, now, false).Count == 1, "watchdog rearmed");
            var privateProject = Snapshot.Parse(@"{""catalog"":[{""id"":""fixture"",""name"":""Private Project""}],
                ""projects"":{""fixture"":{""roles"":{""codex"":{""active"":true,""startedAt"":""2026-12-03T08:00:00Z""}}}}}", serializer);
            Check(privateProject.Agents.Single().Project == "Private Project" &&
                new AlertLedger().Update(privateProject, ServerMode.Running, 0, now, false).Single() ==
                    "Có tác nhân chạy quá 5 phút. Bấm để mở Izu Office.", "fixed OS notification text");
            Check(new AlertLedger().Update(snapshot, ServerMode.Occupied, 1, now, true).Count == 0, "mute");
            var conflicts = new AlertLedger();
            Check(conflicts.Update(null, ServerMode.Occupied, 0, now, false).Count == 1, "occupied alert");
            Check(conflicts.Update(null, ServerMode.Occupied, 0, now, false).Count == 0, "occupied deduplication");
            Check(conflicts.Update(null, ServerMode.Off, 1, now, false).Count == 1, "unexpected stop");
            Check(conflicts.Update(null, ServerMode.Off, 1, now, false).Count == 0, "stop deduplication");
            passed.Add("alerts");

            Check(Popup.ElapsedText(300) == "05p 00s" && Popup.ElapsedText(-1) == "—", "elapsed text");
            foreach (ServerMode mode in Enum.GetValues(typeof(ServerMode)))
                Check(Theme.Tooltip(mode, int.MaxValue, true).Length <= 63, "tooltip length");
            passed.Add("tooltip");

            foreach (Color tone in new[] { Theme.Slate, Theme.Green, Theme.Blue, Theme.Amber, Theme.Red })
                foreach (int size in new[] { 16, 32 })
                    using (var image = new TrayIconImage(tone, size))
                        Check(image.Icon.Width == size && image.Icon.Height == size, "icon dimensions");
            passed.Add("icons");

            string state = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "izu-tray-test-" + Guid.NewGuid().ToString("N") + ".json");
            try
            {
                Check(!TrayState.Read(state), "missing state");
                TrayState.Write(state, true);
                Check(TrayState.Read(state), "mute saved");
                TrayState.Write(state, false);
                Check(!TrayState.Read(state) && !File.Exists(state + ".tmp"), "unmute saved");
                File.WriteAllText(state, "{");
                Check(!TrayState.Read(state), "invalid state");
            }
            finally { File.Delete(state); }
            passed.Add("state");

            const string expectedVite = @"C:\Lab Space\runs\phase3a-lab\app\node_modules\vite\bin\vite.js";
            const string command = @"""C:\Program Files\nodejs\node.exe"" ""C:\Lab Space\runs\phase3a-lab\app\node_modules\.bin\..\vite\bin\vite.js"" --host 127.0.0.1 --port 4173 --strictPort";
            Check(Listener.IsViteCommand("node.exe", command, expectedVite), "owned Vite command");
            Check(!Listener.IsViteCommand("other.exe", command, expectedVite)
                && !Listener.IsViteCommand("node.exe", command.Replace("4173", "41730"), expectedVite)
                && !Listener.IsViteCommand("node.exe", command.Replace("Lab Space", "Other Lab"), expectedVite)
                && !Listener.IsViteCommand("node.exe", command + " --port 9000", expectedVite)
                && !Listener.IsViteCommand("node.exe", @"node.exe C:\other.js " + command.Substring(command.IndexOf(" \"C:\\Lab")), expectedVite),
                "foreign commands");
            Check(Listener.IsFullyQualifiedWindowsPath(expectedVite) && Listener.IsFullyQualifiedWindowsPath("G:/lab/vite.js") &&
                Listener.IsFullyQualifiedWindowsPath(@"\\server\share") && !Listener.IsFullyQualifiedWindowsPath(@"\\server") &&
                !Listener.IsFullyQualifiedWindowsPath(@"\\?\G:\lab\vite.js"), "fully qualified Windows paths");
            foreach (string relativeVite in new[] {
                @"\AI-Workstation\Izu Office\runs\phase3a-lab\app\node_modules\vite\bin\vite.js",
                @"G:runs\phase3a-lab\app\node_modules\vite\bin\vite.js" })
            {
                Check(!Listener.IsViteCommand("node.exe", "node.exe \"" + relativeVite + "\" --port 4173",
                    Path.GetFullPath(relativeVite)), "reject drive-relative Vite path");
            }
            passed.Add("server-identity");

            CheckTransport();
            passed.Add("transport");

            CheckFixture(passed);
            CheckBrowserGuard();
            passed.Add("browser-guard");

            Console.WriteLine(serializer.Serialize(new { result = "PASS", checks = passed }));
            return 0;
        }
        catch (Exception ex)
        {
            Console.WriteLine(serializer.Serialize(new { result = "FAIL", checks = passed, error = ex.Message }));
            return 1;
        }
    }

    private static void Check(bool success, string check)
    {
        if (!success) throw new InvalidOperationException(check);
    }

    private static void CheckFixture(List<string> passed)
    {
        string repo = Path.Combine(Path.GetTempPath(), "Izu Tray & %PATH% ! fixture " + Guid.NewGuid().ToString("N"));
        string launcher = Path.Combine(repo, Program.LauncherPath);
        string lab = Path.Combine(repo, @"runs\phase3a-lab");
        string stdout = Path.Combine(lab, "desktop-control.out.log");
        string stderr = Path.Combine(lab, "desktop-control.err.log");
        Directory.CreateDirectory(Path.GetDirectoryName(launcher));
        try
        {
            string parsed;
            Check(!Program.TryGetRepo(new[] { "--repo" }, out parsed) &&
                !Program.TryGetRepo(new[] { "--repo", "--show" }, out parsed) &&
                !Program.TryGetRepo(new[] { "--repo", repo }, out parsed), "invalid repo arguments");
            File.WriteAllText(launcher, "$ErrorActionPreference = 'Stop'\r\nWrite-Host 'fixture host output'\r\n"
                + "cmd.exe /d /c 'echo fixture native stderr 1>&2'\r\nWrite-Output 'fixture stdout'\r\nthrow 'fixture stderr'\r\n");
            Check(Program.TryGetRepo(new[] { "--repo", repo, "--show" }, out parsed) && parsed == repo, "valid repo argument");
            Check(!Program.TryGetRepo(new[] { "--repo", repo, "--repo" }, out parsed), "duplicate repo argument");
            passed.Add("repo-arguments");

            using (var child = ServerMonitor.StartLauncher(repo))
            {
                if (!child.WaitForExit(5000))
                {
                    child.Kill();
                    child.WaitForExit(2000);
                    throw new InvalidOperationException("launcher failed to exit");
                }
                Check(child.ExitCode == 1, "launcher exit code");
            }
            string output = File.ReadAllText(stdout);
            string error = File.ReadAllText(stderr);
            Check(output.Contains("fixture stdout") && output.Contains("fixture host output") &&
                error.Contains("fixture stderr") && error.Contains("fixture native stderr") &&
                !output.Contains("fixture stderr") && !output.Contains("fixture native stderr") &&
                ServerMonitor.StartFailure.Contains("desktop-control.err.log"), "launcher logs");
            passed.Add("launcher-logs");

            CheckTeardown(repo);
            passed.Add("teardown");
        }
        finally
        {
            File.Delete(launcher);
            Directory.Delete(Path.GetDirectoryName(launcher));
            if (Directory.Exists(lab))
            {
                File.Delete(stdout);
                File.Delete(stderr);
                Directory.Delete(lab);
                Directory.Delete(Path.GetDirectoryName(lab));
            }
            Directory.Delete(repo);
        }
    }

    private static void CheckTeardown(string repo)
    {
        using (var image = new TrayIconImage(Theme.Green, 16))
            image.Dispose();
        using (var telemetry = new Telemetry())
        {
            telemetry.Dispose();
            telemetry.SetServer(1);
        }
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        foreach (bool stop in new[] { false, true })
        {
            using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset))
            using (var app = new TrayApp(repo, signal, false, delegate { return new Listener(ServerMode.Off); }))
            using (var timer = new System.Windows.Forms.Timer { Interval = stop ? 4000 : 1 })
            {
                bool timedOut = false;
                timer.Tick += delegate
                {
                    timer.Stop();
                    timedOut = stop;
                    app.ExitThread();
                };
                if (stop) app.Request(ServerAction.StopAndExit);
                timer.Start();
                Application.Run(app);
                app.Dispose();
                Check(!timedOut, "stop and exit teardown");
            }
        }
    }

    private static void CheckBrowserGuard()
    {
        foreach (ServerMode mode in Enum.GetValues(typeof(ServerMode)))
        {
            bool opened = false, showedPopup = false;
            TrayApp.OpenWhenRunning(mode, delegate { opened = true; }, delegate { showedPopup = true; });
            Check(opened == (mode == ServerMode.Running) && showedPopup != opened, "browser route for " + mode);
        }
    }

    private static void CheckTransport()
    {
        // Use an ephemeral loopback port. The live lab and interactive tray are never contacted.
        var server = new TcpListener(IPAddress.Loopback, 0);
        server.Start();
        try
        {
            int port = ((IPEndPoint)server.LocalEndpoint).Port;
            using (var process = Process.GetCurrentProcess())
                Check(Listener.ReadPort(port).Pid == process.Id, "IPv4 listener owner");
            using (var telemetry = new Telemetry("http://127.0.0.1:" + port))
            {
                telemetry.SetServer(1);
                using (var first = Accept(server, "stream", port))
                    WriteResponse(first, "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");

                const string poll = "{\"projects\":{\"fixture\":{}}}";
                using (var fallback = Accept(server, "watch", port))
                    WriteResponse(fallback, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: "
                        + poll.Length + "\r\n\r\n" + poll);
                Check(SpinWait.SpinUntil(delegate
                {
                    var current = telemetry.Latest;
                    return current != null && current.Projects == 1;
                }, 1500), "watch fallback");

                using (var retry = Accept(server, "stream", port))
                {
                    WriteResponse(retry, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
                        + ": heartbeat\r\nevent: snapshot\r\ndata: {\"projects\":{}}\r\n\r\n");
                    Check(SpinWait.SpinUntil(delegate
                    {
                        var current = telemetry.Latest;
                        return current != null && current.Projects == 0;
                    }, 1500), "SSE recovery");
                    telemetry.SetServer(0);
                    Check(telemetry.Latest == null, "discard snapshot after ownership changes");
                }
            }
        }
        finally { server.Stop(); }

        CheckStreamFallback("SSE heartbeat without snapshot", 800, delegate(TcpClient stream, TcpListener listener)
        {
            var waiting = Stopwatch.StartNew();
            while (waiting.ElapsedMilliseconds < 1500 && !listener.Server.Poll(0, SelectMode.SelectRead))
            {
                WriteResponse(stream, ": heartbeat\n\n");
                if (listener.Server.Poll(100000, SelectMode.SelectRead)) break;
            }
        });
        CheckStreamFallback("oversized unterminated SSE line", 15000, delegate(TcpClient stream, TcpListener listener)
        {
            WriteResponse(stream, ":" + new string('x', Json.Limit + 4096));
        });
        CheckStreamFallback("oversized SSE event", 15000, delegate(TcpClient stream, TcpListener listener)
        {
            string line = "data: " + new string('x', Json.Limit / 2) + "\n";
            WriteResponse(stream, line + line);
        });
        CheckStreamFallback("deadline after the last valid SSE snapshot", 1200, delegate(TcpClient stream, TcpListener listener)
        {
            for (int i = 0; i < 5; i++)
            {
                WriteResponse(stream, "event: snapshot\r\ndata: {\"projects\":{}}\r\n\r\n");
                Check(!listener.Server.Poll(350000, SelectMode.SelectRead), "valid snapshots must refresh the deadline");
            }
        });
    }

    private static void CheckStreamFallback(string check, int staleMilliseconds, Action<TcpClient, TcpListener> send)
    {
        var server = new TcpListener(IPAddress.Loopback, 0);
        server.Start();
        try
        {
            int port = ((IPEndPoint)server.LocalEndpoint).Port;
            using (var telemetry = new Telemetry("http://127.0.0.1:" + port, staleMilliseconds))
            {
                telemetry.SetServer(1);
                using (var stream = Accept(server, "stream", port))
                {
                    stream.SendTimeout = 2000;
                    WriteResponse(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n");
                    try { send(stream, server); }
                    catch (IOException) { } // The client can abort while the fixture is still writing.
                    Check(server.Server.Poll(3000000, SelectMode.SelectRead), check + " never fell back to watch");
                    const string poll = "{\"projects\":{\"fixture\":{}}}";
                    using (var fallback = Accept(server, "watch", port))
                        WriteResponse(fallback, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: "
                            + poll.Length + "\r\n\r\n" + poll);
                    Check(SpinWait.SpinUntil(delegate
                    {
                        var current = telemetry.Latest;
                        return current != null && current.Projects == 1;
                    }, 1500), check + " watch snapshot");
                }
            }
        }
        finally { server.Stop(); }
    }

    private static TcpClient Accept(TcpListener server, string endpoint, int port)
    {
        Check(server.Server.Poll(5000000, SelectMode.SelectRead), "request for " + endpoint);
        var client = server.AcceptTcpClient();
        try
        {
            var stream = client.GetStream();
            stream.ReadTimeout = 2000;
            using (var reader = new StreamReader(stream, Encoding.ASCII, false, 1024, true))
            {
                Check(reader.ReadLine() == "GET /__izu/" + endpoint + " HTTP/1.1", "request path");
                bool host = false, origin = false;
                string line;
                while (!string.IsNullOrEmpty(line = reader.ReadLine()))
                {
                    host |= string.Equals(line, "Host: 127.0.0.1:" + port, StringComparison.OrdinalIgnoreCase);
                    origin |= line.StartsWith("Origin:", StringComparison.OrdinalIgnoreCase);
                }
                Check(host && !origin, "loopback request headers");
            }
            return client;
        }
        catch
        {
            client.Dispose();
            throw;
        }
    }

    private static void WriteResponse(TcpClient client, string response)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(response);
        client.GetStream().Write(bytes, 0, bytes.Length);
    }
}
